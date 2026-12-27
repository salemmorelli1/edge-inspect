"""Calibration and selective classification, without training dependencies."""

from __future__ import annotations

import numpy as np
from numpy.typing import NDArray
from pydantic import BaseModel, ConfigDict, Field

Matrix = NDArray[np.float64]


def softmax(z: Matrix) -> Matrix:
    exp = np.exp(z - z.max(axis=1, keepdims=True))
    return np.asarray(exp / exp.sum(axis=1, keepdims=True), dtype=np.float64)


def energy(z: Matrix) -> Matrix:
    center = z.max(axis=1)
    return np.asarray(-center - np.log(np.exp(z - center[:, None]).sum(axis=1)), dtype=np.float64)


class Mapping(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)
    name: str = "raw"
    temperature: float = Field(default=1, gt=0)
    weights: list[list[float]] | None = None
    bias: list[float] | None = None

    def transform(self, z: Matrix) -> Matrix:
        p = softmax(z / self.temperature)
        if self.weights is not None:
            return softmax(np.log(p.clip(1e-12)) @ np.asarray(self.weights) + np.asarray(self.bias))
        return p


def scores(p: Matrix, labels: NDArray[np.int64], bins: int = 15) -> dict[str, float]:
    """Multiclass summed Brier, top-label ECE with equal-width bins and log loss."""
    if len(p) == 0 or len(p) != len(labels) or bins < 1:
        raise ValueError("incompatible calibration sample")
    if (p < 0).any() or not np.allclose(p.sum(axis=1), 1):
        raise ValueError("invalid probabilities")
    conf = p.max(axis=1)
    correct = p.argmax(axis=1) == labels
    index = np.minimum((conf * bins).astype(int), bins - 1)
    gap = sum(abs(float((conf - correct)[index == b].sum())) for b in range(bins))
    return dict(
        accuracy=float(correct.mean()),
        brier=float(((p - np.eye(p.shape[1])[labels]) ** 2).sum(axis=1).mean()),
        ece=gap / len(p),
        nll=float(-np.log(p[np.arange(len(p)), labels].clip(1e-12)).mean()),
    )
