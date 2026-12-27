# ADR 001 · Ship a small, calibrated CPU graph

**Status** Accepted for the simulator

## Decision

Use a three-stage convolutional network with batch normalization, ReLU, max pooling and global average pooling. Export a dynamic batch dimension through ONNX opset 17. Run shape inference and apply per-channel post-training static QDQ quantization with signed eight-bit weights and activations. Confirm an INT8 convolution weight and explicit quantization operators exist. Compare FP32 ONNX logits with PyTorch before considering the smaller graph.

The station loads the base64 graph from [int8.json](../src/edge_inspect/model/int8.json) and verifies its SHA-256 checksum. The checksum catches accidental corruption. Authenticity still depends on the source of the bundle. Keeping the mapping and thresholds beside the graph makes it possible to deploy without a training environment. IDs include a revision computed from the complete bundle.

## Separate fitting and evaluation

Samples use independent deterministic seed ranges. A proof is a 32 × 32 grayscale array with variable bar spacing, contrast, noise and blur. Voids remove ink, smears bridge bars, and skew displaces rows. The generator can create ambiguous cases.

| Purpose | Start seed | Count |
|---|---:|---:|
| Supervised training | 0 | 4,800 |
| Outlier exposure during training | 10,000 | 2,400 |
| Quantizer range estimation | 20,000 | 256 |
| PyTorch to ONNX parity | 23,000 | 16 |
| Calibration fitting and known energy cutoff | 30,000 | 1,000 |
| Calibration selection and policy threshold | 40,000 | 800 |
| Final four-class evaluation | 70,000 | 1,200 |
| Final unfamiliar texture evaluation | 80,000 | 400 |

Development used separate samples at 50,000 and 60,000. The final textures use fresh images from the dot and checker families examined during development. Training exposures comprise blank or solid sheets, turned proofs, random blocks and sinusoidal swatches. Deployment simulations start above 100,000.

## Probability and abstention

Fit temperature scaling by optimizing log temperature against negative log likelihood. Also fit a regularized affine map on log probabilities, followed by softmax, using an identity-centered penalty. This Dirichlet mapping can change the winning class. Compare both candidates with raw softmax on the 800-item selection set. Minimize the mean sum of squared probability errors across all four classes. Do not divide by four.

For the compact graph, selection Brier scores were 0.02478 raw, 0.02246 temperature-scaled and 0.01880 Dirichlet. Temperature scaling had slightly lower selection ECE. Brier was the prespecified selection criterion. ECE is an auxiliary summary of top-label accuracy versus confidence in 15 equal-width bins.

Energy is negative log-sum-exp of the raw logits. A margin term discourages high energy on known proofs and low energy on exposure examples. Above the 99th percentile of known calibration energy, the station requests review and hides the class confidence. Otherwise it compares confidence with a floor selected from 0.60 to 0.99 in steps of 0.01. Choose the lowest floor with at least 100 automatic decisions and empirical error at most 2% on the selection sample. If none qualifies, abstain on all. The shipped floor is 0.60.

These are empirical screening rules. They provide no guaranteed risk bound. The selected mapping reduced final INT8 Brier from 0.02089 to 0.01469. The energy screen rejected 386 of 400 unfamiliar textures and 6 of 1,200 familiar proofs. A high softmax value alone cannot establish familiarity.

## Consequences

Both graphs scored 1,192 correct out of 1,200 after calibration. The test set and synthetic generator limit any claim of equality on other data. INT8 cut graph size, with little change in resident process memory. Production qualification would require camera and printer diversity, device-specific measurements, independent shift-level splits and a clear cost for each error.
