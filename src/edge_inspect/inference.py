"""CPU inference on one print proof. No PyTorch import at the inspection station."""

from __future__ import annotations

import base64
import hashlib
import json
from pathlib import Path
from typing import Any, Literal

import numpy as np
import onnxruntime as ort
from pydantic import BaseModel, ConfigDict, Field

from .calibration import Mapping, Matrix, energy
from .proofs import LABELS, SIZE, Pixels, tensor

MODEL = Path(__file__).with_name("model")
Decision = Literal["Pass", "Review", "Reprint"]


class Finding(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True, allow_inf_nan=False)
    label: Literal["Clean", "Void", "Smear", "Skew", "Unknown"]
    confidence: float = Field(ge=0, le=1)
    energy: float
    decision: Decision
    reason: Literal["typical", "defect", "uncertain", "unfamiliar"]


def session(model: bytes) -> Any:
    opts = ort.SessionOptions()
    opts.intra_op_num_threads = opts.inter_op_num_threads = 1
    return ort.InferenceSession(model, sess_options=opts, providers=["CPUExecutionProvider"])


def predict(engine: Any, images: np.ndarray[Any, Any]) -> Matrix:
    return np.asarray(engine.run(["logits"], {"proof": images})[0], dtype=np.float64)


def decide(probabilities: Matrix, value: float, limit: float, threshold: float) -> Finding:
    winner = int(np.argmax(probabilities))
    confidence = float(probabilities[winner])
    unknown = value > limit
    uncertain = confidence < threshold
    return Finding(
        label="Unknown" if unknown else LABELS[winner],  # type: ignore[arg-type]
        confidence=round(confidence, 6),
        energy=round(value, 5),
        decision="Review" if unknown or uncertain else ("Reprint" if winner else "Pass"),
        reason="unfamiliar"
        if unknown
        else "uncertain"
        if uncertain
        else "defect"
        if winner
        else "typical",
    )


class Inspector:
    def __init__(self, folder: Path = MODEL) -> None:
        artifact = json.loads((folder / "int8.json").read_text(encoding="utf-8"))
        data = base64.b64decode(artifact["onnx"], validate=True)
        self.digest = hashlib.sha256(data).hexdigest()
        if self.digest != artifact["sha256"]:
            raise ValueError("corrupt ONNX file")
        self.engine = session(data)
        self.mapping = Mapping.model_validate(artifact["mapping"])
        self.limit = float(artifact["energy_limit"])
        self.threshold = float(artifact["confidence_floor"])
        self.revision = hashlib.sha256((folder / "int8.json").read_bytes()).hexdigest()[:16]

    def inspect(self, image: Pixels) -> Finding:
        if image.shape != (SIZE, SIZE) or image.dtype != np.uint8:
            raise ValueError("expected a single 32x32 grayscale proof (uint8)")
        z = predict(self.engine, tensor([image]))
        return decide(self.mapping.transform(z)[0], float(energy(z)[0]), self.limit, self.threshold)
