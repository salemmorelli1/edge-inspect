# Edge Inspect

[**Open the interactive shift**](https://salemmorelli1.github.io/edge-inspect/) · [Windows setup](scripts/03-edge-inspect.sh) · [Measurement record](src/edge_inspect/model/report.json) · [Checks](https://github.com/salemmorelli1/edge-inspect/actions/workflows/ci.yml) · [Published files](https://github.com/salemmorelli1/edge-inspect/tree/gh-pages)

A print operator has to decide which labels to pass, review or reprint while the shop’s archive is offline. Edge Inspect runs a small vision model on the station, saves decisions to SQLite and reconciles receipts when the connection returns. The synthetic stripes carry no encoded information.

## Try a failure in under a minute

1. Open the [replay](https://salemmorelli1.github.io/edge-inspect/). It starts at **minute 13**. The archive has accepted a batch, but the station lost its receipt. Those tickets are still in the queue.
2. Move the slider back to **minute 11**. The station has stored 40 unconfirmed proofs over ten minutes without a connection.
3. Go to **minute 14**. The station resends the batch. The archive recognizes each ID and returns a receipt.
4. Select **Finish**. The audit compares all 60 IDs. Filter the log to **Review**, select a proof and export that subset as CSV.

The public site replays recorded outputs from the Python pipeline for seed 27. Run the local app for new seeds and real ONNX inference. Both views include the same measured model report.

## Nintendo Switch Pro

Pair the controller or plug in a USB data cable. Open the dashboard over HTTPS or localhost, focus the tab, then press and release a button. Look for **Switch Pro** in the header. The first press wakes the controller without starting playback.

| Switch Pro | Inspection station |
| --- | --- |
| A / B | Play or pause / pause or return from the model report |
| L / R | Switch the connection profile |
| ZL / ZR | Step backward or forward one minute. Hold to scrub. |
| D-pad up / down | Select the previous or next proof across pages |
| D-pad left / right | Move one page in the filtered log |
| X / Y | Toggle the model report / cycle proof filters |
| Left stick | Move horizontally to scrub or vertically to select a proof |
| Right stick | Scroll the page or pan a wide log |
| Press left / right stick | Center the selected proof / finish the shift |

Press **−** or click the controller icon to check the live inputs. If the buttons are reversed, choose **Nintendo Switch Pro** or **Standard** under **Button layout**. Select a binding and press a button or move a stick in the indicated direction to change it. Rest both sticks before using **Center sticks**. Increase the dead zone if there is still drift.

Preferences stay in this browser for this dashboard. Switching tabs, opening settings or disconnecting the pad pauses playback. The [Chromium checks](scripts/controller_smoke.py) simulate both standard and raw input. Physical button ordering can vary by browser and connection.

## Run locally

### Git Bash on Windows

Install Git and a 64-bit Python 3.12. The script also supports Python 3.11 and 3.13. If you have downloaded [03-edge-inspect.sh](https://github.com/salemmorelli1/edge-inspect/raw/refs/heads/main/scripts/03-edge-inspect.sh) into Downloads, run

```bash
bash "$HOME/Downloads/03-edge-inspect.sh"
```

Or run the copy in the repository.

```bash
mkdir -p "$HOME/GitHub" && cd "$HOME/GitHub"
if [ ! -e edge-inspect ]; then
  git clone https://github.com/salemmorelli1/edge-inspect.git
fi
cd edge-inspect && bash scripts/03-edge-inspect.sh
```

Open [localhost:8002](http://127.0.0.1:8002/) when Uvicorn starts. Leave the terminal running while you explore. Press **Ctrl+C** to stop it. The script reuses an existing checkout without pulling changes. Supply `download` to clone only, `setup` to install and test, or `test` to check the current installation without starting the server.

### Python

From the repository root in an activated virtual environment, run

```bash
python -m pip install -e ".[dev]"
python -m pytest -q
edge-inspect simulate --profile outage --seed 27
edge-inspect serve
```

The service uses a single writer and two SQLite databases under `var/`. The packaged runtime needs no training stack. Open the [local API explorer](http://127.0.0.1:8002/docs) or use a second terminal.

```bash
curl -fsS -X POST 'http://127.0.0.1:8002/api/shifts/patchy?seed=812' -o shift.json
curl -fsS 'http://127.0.0.1:8002/api/queue/patchy?seed=812'
```

### Two services with Docker Compose

```bash
docker compose build archive
docker compose up --no-build --pull never --wait
docker compose ps
# After exploring the station at http://127.0.0.1:8002/
docker compose down
```

Both services share one non-root image. The archive is internal to Compose. Each service has a 1 CPU and 512 MB limit and its own persistent volume. A simulated link controls application payloads and receipt loss. Repeating a shift reuses its durable history.

## How the system works

```mermaid
flowchart TD
  A["Generate a 32 × 32 print proof"] --> B["Run the INT8 model"]
  B --> C{"Familiar and confident?"}
  C -->|Yes| D["Suggest pass or reprint"]
  C -->|No| E["Request review"]
  D --> F["Commit immutable ticket to SQLite"]
  E --> F
  F --> G{"Connection"}
  G -->|Offline| H["Retain queue"]
  G -->|Limited| I["Pack review and reprint tickets"]
  G -->|Online| J["Send oldest tickets first"]
  I --> K["Archive by unique ID"]
  J --> K
  K -->|Receipt lost| H
  K -->|Receipt confirmed| L["Record acknowledgment"]
  H -->|Next minute| G
```

## Measured trade-offs

The model has 11,656 trainable parameters. A separate selection sample chose Dirichlet calibration for both graphs. We measured classification on 1,200 balanced synthetic proofs before rejecting uncertain items.

| Metric | FP32 | INT8 |
|---|---:|---:|
| ONNX graph size | 48,696 B | 21,161 B |
| Calibrated accuracy | 99.33% | 99.33% |
| Multiclass Brier score | 0.01470 | 0.01469 |
| Top-label calibration error | 1.58% | 1.54% |
| Median graph call | 57.59 µs | 51.15 µs |
| 95th percentile graph call | 86.69 µs | 77.81 µs |
| Highest sampled inference RSS | 65.30 MB | 65.37 MB |
| Unfamiliar textures flagged, n = 400 | 95.75% | 96.50% |

**Decision.** Ship the 56.5% smaller INT8 graph. Its sampled process memory was about the same. Of 1,200 known proofs, the INT8 policy automated 1,184 decisions and got four of those wrong. Fourteen unfamiliar examples passed the energy screen. That is a reason to measure failure cases before trusting this policy on a real line.

The timing sample used one ONNX Runtime thread on an AMD EPYC Linux host. It excludes image generation, calibration, storage and HTTP. No physical printer, embedded board or power draw was measured. See [quantization and calibration](docs/ADR-001-quantization.md), [delivery semantics](docs/ADR-002-delivery.md) and the [benchmark protocol](docs/benchmark.md).

## Rebuild and verify

The optional training environment exports and validates the FP32 and quantized graphs, fits calibrators, and measures each graph in an isolated process. It writes candidates under `artifacts/`, leaving the packaged model untouched.

```bash
python -m pip install torch==2.9.1 --index-url https://download.pytorch.org/whl/cpu
python -m pip install -e ".[dev,train,browser]"
python scripts/train.py
python -m playwright install chromium
python scripts/build_pages.py
python scripts/browser_smoke.py
python scripts/browser_smoke.py --api
ruff check .
ruff format --check .
mypy src
python -m pytest -q
```

The workflow runs package checks on Python 3.11–3.13, Windows Git Bash, CPU retraining, a two-container restart and browser checks. On main it also compares all eight public assets with the current `gh-pages` branch and repeats the browser tests on the live URL.

## Publish a new replay

GitHub Pages serves the root of `gh-pages`. A push to `main` tests the candidate and preserves the current public release. To update the demo, download the `verified-replay` artifact from a successful main run, extract the ZIP, and run the command below from a current checkout. Use the folder that contains `index.html`. The script checks the source revision, stages only the eight site files and `.nojekyll`, and pushes a regular commit to `gh-pages`. GitHub then builds the site from that branch.

```bash
bash scripts/release-pages.sh "$HOME/Downloads/verified-replay"
```

Check [Pages deployments](https://github.com/salemmorelli1/edge-inspect/actions) and run the verification workflow again to check the new public version.

**Scope.** This is a single-station educational simulator. The local API has no authentication and should stay on loopback or a private Compose network. The public demo has no upload service. Real deployment would require representative data, access control, retention rules, disk-pressure handling and device-specific validation.
