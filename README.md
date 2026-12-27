# Edge Inspect

A print shop can keep inspecting labels even when its central archive goes offline. Edge Inspect runs an INT8 vision model locally, holds uncertain proofs for review and records every decision in SQLite. A simulated shift shows how the station recovers from a ten-minute outage and a lost delivery receipt.

The images are synthetic. Their stripes carry no data. The bundled model runs on CPU with ONNX Runtime.

## Run the simulation

Use Python 3.11–3.13 in a virtual environment.

```bash
python -m pip install -e ".[dev]"
python -m pytest -q
edge-inspect simulate --profile outage
```

The full shift contains 60 print proofs. Each recorded minute reports queued, sent and acknowledged tickets with the payload size. The final step compares both sets of IDs. Try `patchy` or `online` to compare the same proofs.

## Reproduce the model

Install the CPU build of PyTorch, then run the training pipeline. Its default output directory is `artifacts/`. The station uses the checked-in model until you deliberately replace it.

```bash
python -m pip install torch==2.9.1 --index-url https://download.pytorch.org/whl/cpu
python -m pip install -e ".[train]"
python scripts/train.py
```

See the [measurement record](src/edge_inspect/model/report.json) for test accuracy, outlier rejection, calibration, process memory and timing on the reference host.
