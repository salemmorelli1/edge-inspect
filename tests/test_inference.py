import json

import numpy as np
import pytest
from pydantic import ValidationError

from edge_inspect.calibration import Mapping, energy, scores, softmax
from edge_inspect.inference import MODEL, Inspector, decide, predict
from edge_inspect.proofs import proof, tensor


@pytest.mark.parametrize("kind", range(10))
def test_procedural_samples(kind):
    x = proof(kind, 102)
    assert x.shape == (32, 32) and x.dtype == np.uint8
    assert np.array_equal(x, proof(kind, 102))
    assert not np.array_equal(x, proof(kind, 103))


def test_probability_scores_and_exact_bin_boundary():
    p = np.array([[1.0, 0.0], [0.5, 0.5], [0.75, 0.25]])
    measures = scores(p, np.array([0, 1, 0]), 2)
    assert measures["accuracy"] == pytest.approx(2 / 3)
    assert measures["brier"] == pytest.approx(0.625 / 3)
    assert measures["ece"] == pytest.approx(0.25 / 3)
    with pytest.raises(ValueError):
        scores(p * 2, np.array([0, 1, 0]))


def test_stable_calibration():
    z = np.array([[1000.0, 1001.0], [-994.0, -995.0]])
    assert np.isfinite(energy(z)).all()
    assert np.allclose(softmax(z).sum(axis=1), 1)
    assert Mapping(temperature=2).transform(z).max() < softmax(z).max()
    assert np.allclose(Mapping(weights=[[1, 0], [0, 1]], bias=[0, 0]).transform(z), softmax(z))
    with pytest.raises(ValidationError):
        Mapping(temperature=0)


def test_review_precedence():
    p = np.array([0.0, 1.0, 0.0, 0.0])
    assert decide(p, -1, -3, 0.9).reason == "unfamiliar"
    assert decide(p, -4, -3, 0.9).decision == "Reprint"
    assert decide(np.array([0.65, 0.35, 0, 0]), -4, -3, 0.91).decision == "Review"
    assert decide(np.array([1.0, 0, 0, 0]), -3, -3, 0.9).decision == "Pass"


def test_replays_packaged_model():
    model = Inspector()
    print("Inference session", model.engine.get_session_options().graph_optimization_level)
    report = json.loads((MODEL / "report.json").read_text())
    q = report["int8"]
    assert model.digest == q["sha256"]
    assert q["bytes"] < report["fp32"]["bytes"]
    assert q["test"]["accuracy"] >= report["fp32"]["test"]["accuracy"] - 0.03
    assert q["test"]["ece"] <= report["fp32"]["test"]["ece"] + 0.04
    assert q["selection"][model.mapping.name]["brier"] == min(
        m["brier"] for m in q["selection"].values()
    )
    x = tensor([proof(i % 4, 70000 + i) for i in range(1200)])
    result = scores(model.mapping.transform(predict(model.engine, x)), np.arange(len(x)) % 4)
    assert result["accuracy"] >= 0.85
    for key in ("accuracy", "brier", "ece"):
        assert result[key] == pytest.approx(q["test"][key], abs=0.02)
    unseen = tensor([proof(6 + i % 2, 80000 + i) for i in range(400)])
    assert (energy(predict(model.engine, unseen)) > model.limit).mean() >= 0.80
    with pytest.raises(ValueError):
        model.inspect(np.zeros((1, 1), dtype=np.uint8))


def test_reject_invalid_graph(tmp_path):
    meta = json.loads((MODEL / "int8.json").read_text())
    meta["onnx"] = "YWJj"
    (tmp_path / "int8.json").write_text(json.dumps(meta))
    with pytest.raises(ValueError, match="corrupt"):
        Inspector(tmp_path)


@pytest.mark.parametrize("drift", [True, False])
def test_optimization_guard(monkeypatch, drift):
    from edge_inspect import inference

    class Engine:
        def __init__(self, basic):
            self.basic = basic

        def run(self, outputs, inputs):
            result = np.zeros((len(inputs["proof"]), 4))
            if drift and not self.basic and len(result) == 1:
                result[0, 0] = 1.0
            return [result]

    monkeypatch.setattr(inference, "_engine", lambda model, basic: Engine(basic))
    assert inference.session(b"QuantizeLinear").basic is drift
    assert inference.session(b"ordinary graph").basic is False
