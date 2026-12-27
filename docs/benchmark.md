# Measurement protocol

[Reference output](../src/edge_inspect/model/report.json) · [Training script](../scripts/train.py) · [Isolated timing harness](../scripts/profile_runtime.py)

## Environment

The reference run used Linux x86-64, AMD EPYC 9V74, Python 3.12, PyTorch 2.9.1 CPU, NumPy 2.3.5, ONNX 1.20.1 and ONNX Runtime 1.24.4. Training uses seed 27 and one Torch thread. Runtime tests use one intra-op and one inter-op thread on the CPU execution provider.

Follow the training steps in the [README](../README.md). Compare the output in `artifacts/report.json` with the reference. The graph hashes, floating point results and timings may vary by processor, library version and host load. The committed model and measurements stay paired. A CI retraining run produces an independent candidate report.

## What the numbers include

- The graph byte count measures decoded ONNX bytes. The JSON wrapper, base64 expansion, Python environment and container are extra.
- Each graph gets a fresh Python subprocess. The harness prepares 64 images, warms up with 100 calls and records 1,000 single-image calls. Times include ONNX execution and output conversion. Timing excludes camera capture, synthetic image generation, preprocessing, calibration, queue writes and delivery.
- RSS is the highest observed resident memory of that process, sampled before timing and every ten calls. It is neither a continuous peak measurement nor a bound for a running API or the larger training process. The 250 MB gate applies to sampled inference RSS only.
- The deployment configuration sets a 1 CPU quota and a 512 MB memory limit per container. These settings do not measure energy use. No watts, battery lifetime, physical dimensions or physical edge-board measurements are available.

## Acceptance checks

A fresh candidate must pass the ONNX checker, FP32 logit parity and quantized graph checks. INT8 must be smaller, achieve at least 85% calibrated accuracy, lose no more than three percentage points of accuracy, increase ECE by no more than four points, automate at least 60% of known decisions, flag at least 80% of the unfamiliar sample and stay under the sampled memory cap. Latency is reported separately because shared CI hardware varies.

The normal test suite also loads the exact shipped graph, checks its digest and evaluates the same seed ranges. Tolerance for metric variation across runtime builds is documented in [the replay test](../tests/test_inference.py). The independent ID audit, browser tests and two-process integration checks cover failures outside the model.

## CPU portability

During cross-platform validation, two runners scored 95.17% with the default ONNX execution plan while other runners reproduced 99.33%. The packaged QDQ graph now compares optimized logits with basic graph execution on 32 separate proofs and eight single-image calls at startup. If either comparison exceeds the numerical tolerance, the station uses the basic session for all requests. The two sessions use the same weights, calibration and review rules. The basic path may execute dequantized operations and be slower. The local health endpoint reports the chosen optimization level.

The reference timing and memory sample predates this startup check and represents the optimized path. It does not include the temporary second session. New candidate reports record the selected execution mode. The test suite still requires the shipped model to meet the same held-out metric bounds on every platform.
