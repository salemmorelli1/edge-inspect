"""Rebuild the print classifier, quantize it, select calibration, and score once."""

import argparse
import base64
import hashlib
import json
import platform
import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np
import onnx
import onnxruntime as ort
import torch
from onnxruntime.quantization import CalibrationDataReader, QuantFormat, QuantType, quantize_static
from onnxruntime.quantization.shape_inference import quant_pre_process
from scipy.optimize import minimize, minimize_scalar
from torch import nn
from torch.nn import functional as F

from edge_inspect.calibration import Mapping, energy, scores, softmax
from edge_inspect.inference import predict, session
from edge_inspect.proofs import proof, tensor

SEED = 27


def samples(start, size, kinds=(0, 1, 2, 3)):
    labels = np.resize(np.array(kinds, dtype=np.int64), size)
    return tensor([proof(int(k), start + i) for i, k in enumerate(labels)]), labels


def train():
    torch.manual_seed(SEED)
    torch.set_num_threads(1)
    model = nn.Sequential(
        nn.Conv2d(1, 12, 3, padding=1, bias=False),
        nn.BatchNorm2d(12),
        nn.ReLU(),
        nn.MaxPool2d(2),
        nn.Conv2d(12, 24, 3, padding=1, bias=False),
        nn.BatchNorm2d(24),
        nn.ReLU(),
        nn.MaxPool2d(2),
        nn.Conv2d(24, 40, 3, padding=1, bias=False),
        nn.BatchNorm2d(40),
        nn.ReLU(),
        nn.AdaptiveAvgPool2d(1),
        nn.Flatten(),
        nn.Linear(40, 4),
    )
    x, y = map(torch.from_numpy, samples(0, 4800))
    out = torch.from_numpy(samples(10000, 2400, (4, 5, 8, 9))[0])
    optimizer = torch.optim.AdamW(model.parameters(), lr=0.003)
    for epoch in range(18):
        model.train()
        for idx in torch.randperm(len(x)).split(96):
            unknown = out[torch.randint(len(out), (32,))]
            logits = model(torch.cat([x[idx], unknown]))
            e = -torch.logsumexp(logits, dim=1)
            margin = (
                F.relu(e[: len(idx)] + 6).square().mean()
                + F.relu(0 - e[len(idx) :]).square().mean()
            )
            loss = F.cross_entropy(logits[: len(idx)], y[idx]) + 0.15 * margin
            optimizer.zero_grad()
            loss.backward()
            optimizer.step()
        if epoch == 11:
            optimizer.param_groups[0]["lr"] = 0.001
        print(f"Epoch {epoch + 1:02d} / 18   last training loss {loss.item():.4f}", flush=True)
    return model.eval()


class Reader(CalibrationDataReader):
    def __init__(self):
        self.batches = iter(np.split(samples(20000, 256)[0], 16))

    def get_next(self):
        batch = next(self.batches, None)
        return None if batch is None else {"proof": batch}


def export(model, folder):
    raw, fp, q = [folder / f"{name}.onnx" for name in ("raw", "fp32", "int8")]
    torch.onnx.export(
        model,
        torch.zeros(1, 1, 32, 32),
        str(raw),
        dynamo=False,
        input_names=["proof"],
        output_names=["logits"],
        opset_version=17,
        dynamic_axes={"proof": {0: "batch"}, "logits": {0: "batch"}},
    )
    quant_pre_process(str(raw), str(fp))
    quantize_static(
        str(fp),
        str(q),
        Reader(),
        quant_format=QuantFormat.QDQ,
        per_channel=True,
        activation_type=QuantType.QInt8,
        weight_type=QuantType.QInt8,
    )
    for graph in (fp, q):
        onnx.checker.check_model(str(graph))
    quantized = onnx.load(str(q)).graph
    assert any(n.op_type == "QuantizeLinear" for n in quantized.node)
    assert any(
        t.data_type == onnx.TensorProto.INT8 and len(t.dims) == 4 for t in quantized.initializer
    )
    examples, _ = samples(23000, 16)
    with torch.inference_mode():
        np.testing.assert_allclose(
            model(torch.from_numpy(examples)).numpy(),
            predict(session(fp.read_bytes()), examples),
            atol=1e-4,
            rtol=1e-4,
        )
    return fp, q


def fit(z, labels):
    # Regularize toward the identity transform to limit overfit on small samples.
    target = np.eye(4)[labels]

    def temp(log_t):
        return -np.mean(np.sum(target * np.log(softmax(z / np.exp(log_t)).clip(1e-12)), 1))

    opt = minimize_scalar(temp, bounds=(-3, 3), method="bounded")
    assert opt.success
    temperature = Mapping(name="temperature", temperature=float(np.exp(opt.x)))
    design = np.column_stack([np.log(softmax(z).clip(1e-12)), np.ones(len(z))])
    initial = np.vstack([np.eye(4), np.zeros(4)])

    def objective(w):
        distance = w.reshape(5, 4) - initial
        probs = softmax(design @ w.reshape(5, 4))
        loss = -np.mean(np.sum(target * np.log(probs.clip(1e-12)), 1)) + 0.01 * np.sum(distance**2)
        gradient = design.T @ (probs - target) / len(z) + 0.02 * distance
        return loss, gradient.ravel()

    result = minimize(
        objective, initial.ravel(), method="L-BFGS-B", jac=True, options={"maxiter": 800}
    )
    if not result.success:
        raise RuntimeError(result.message)
    w = result.x.reshape(5, 4)
    return [
        Mapping(),
        temperature,
        Mapping(name="dirichlet", weights=w[:4].tolist(), bias=w[4].tolist()),
    ]


def measure(graph):
    engine = session(graph.read_bytes())

    def split(start, n, kinds=(0, 1, 2, 3)):
        x, y = samples(start, n, kinds)
        return predict(engine, x), y

    z_fit, y_fit = split(30000, 1000)
    limit = float(np.quantile(energy(z_fit), 0.99))
    candidates = fit(z_fit, y_fit)
    z_sel, y_sel = split(40000, 800)
    selection = {m.name: scores(m.transform(z_sel), y_sel) for m in candidates}
    best = min(candidates, key=lambda m: selection[m.name]["brier"])
    prob = best.transform(z_sel)
    known = energy(z_sel) <= limit
    floor = 1.01
    for threshold in np.arange(60, 100) / 100:
        mask = (prob.max(1) >= threshold) & known
        if mask.sum() >= 100 and (prob[mask].argmax(1) != y_sel[mask]).mean() <= 0.02:
            floor = float(threshold)
            break
    z, y = split(70000, 1200)
    unknown, _ = split(80000, 400, (6, 7))
    p = best.transform(z)
    auto = (p.max(1) >= floor) & (energy(z) <= limit)
    test = scores(p, y)
    raw = scores(softmax(z), y)
    profile = json.loads(
        subprocess.check_output(
            [sys.executable, str(Path(__file__).with_name("profile_runtime.py")), str(graph)]
        )
    )
    data = graph.read_bytes()
    params = dict(
        sha256=hashlib.sha256(data).hexdigest(),
        mapping=best.model_dump(),
        energy_limit=limit,
        confidence_floor=floor,
    )
    summary = dict(
        **params,
        **profile,
        bytes=len(data),
        test=test,
        raw=raw,
        selection=selection,
        rejected_unknown=float((energy(unknown) > limit).mean()),
        rejected_known=float((energy(z) > limit).mean()),
        coverage=float(auto.mean()),
        auto_n=int(auto.sum()),
        auto_errors=int((p[auto].argmax(1) != y[auto]).sum()),
    )
    print(graph.stem, json.dumps(summary, indent=2), flush=True)
    return summary, dict(**params, onnx=base64.b64encode(data).decode("ascii"))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", type=Path, default=Path("artifacts"))
    args = parser.parse_args()
    model = train()
    with tempfile.TemporaryDirectory() as tmp:
        fp, q = export(model, Path(tmp))
        baseline, _ = measure(fp)
        small, artifact = measure(q)
    assert small["bytes"] < baseline["bytes"]
    assert small["rss_mb"] < 250 and small["test"]["accuracy"] >= 0.85
    assert small["test"]["accuracy"] >= baseline["test"]["accuracy"] - 0.03
    assert small["test"]["ece"] <= baseline["test"]["ece"] + 0.04
    assert small["coverage"] >= 0.6 and small["rejected_unknown"] >= 0.80
    cpu = platform.processor() or platform.machine()
    if Path("/proc/cpuinfo").exists():
        cpu = next(
            (
                line.split(":", 1)[1].strip()
                for line in Path("/proc/cpuinfo").read_text().splitlines()
                if line.startswith("model name")
            ),
            cpu,
        )
    results = dict(
        seed=SEED,
        host=f"{platform.system()} / {cpu}",
        parameters=sum(t.numel() for t in model.parameters()),
        torch=torch.__version__,
        onnxruntime=ort.__version__,
        fp32=baseline,
        int8=small,
    )
    args.out.mkdir(parents=True, exist_ok=True)
    for name, value in [("report", results), ("int8", artifact)]:
        (args.out / f"{name}.json").write_text(
            json.dumps(value, indent=2, allow_nan=False) + "\n", encoding="utf8"
        )


if __name__ == "__main__":
    main()
