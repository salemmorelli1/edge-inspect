"""Procedural ink on paper. Stripes carry no encoded data."""

from __future__ import annotations

import base64
from io import BytesIO

import numpy as np
from numpy.typing import NDArray
from PIL import Image

LABELS = ("Clean", "Void", "Smear", "Skew")
SIZE = 32
Y, X = np.mgrid[:SIZE, :SIZE]
Pixels = NDArray[np.uint8]


def proof(kind: int, seed: int) -> Pixels:
    """0–3 are known classes, 4, 5, 8 and 9 are training exposures, 6–7 are unseen textures."""
    rng = np.random.default_rng(seed)
    if not 0 <= kind <= 9:
        raise ValueError("unknown proof family")
    x, y = rng.integers(2, 6, 2)
    ink = np.zeros((SIZE, SIZE), dtype=bool)
    while x < 28:
        width = int(rng.integers(1, 4))
        ink[y : int(rng.integers(26, 30)), x : x + width] = True
        x += width + int(rng.integers(1, 4))
    row, col = rng.integers(8, 21, 2)
    if kind == 1:
        ink[row : row + rng.integers(1, 7), col - 4 : col + rng.integers(2, 10)] = False
    elif kind == 2:
        ink[row : row + rng.integers(1, 7), col - 4 : col + rng.integers(2, 10)] = True
    elif kind == 3:
        dx = np.rint((Y - 16) * rng.choice([-1, 1]) * rng.uniform(0.045, 0.34)).astype(int)
        ink = ink[Y, np.clip(X - dx, 0, SIZE - 1)]
    elif kind == 4:
        ink[:] = rng.random() < 0.3
    elif kind == 5:
        ink = ink.T
    elif kind == 6:
        ink = ((X + int(col)) % 5 < 2) & ((Y + int(row)) % 5 < 2)
    elif kind == 7:
        ink = (Y // 3 + X // 3 + col) % 2 == 0
    elif kind == 8:
        cells = int(rng.integers(1, 6))
        ink = rng.random((SIZE, SIZE))[Y // cells, X // cells] < rng.uniform(0.12, 0.69)
    elif kind == 9:
        # Textured ink swatches at varied scales, phase and orientation.
        a, b = rng.uniform(0.45, 2.3, 2)
        u, v = rng.uniform(-0.3, 0.3, 2)
        ink = np.sin(a * X + u * Y + col) * np.cos(b * Y + v * X + row) > rng.uniform(-0.22, 0.64)
    image = np.where(ink, rng.uniform(10, 80), rng.uniform(185, 249))
    image = image + rng.normal(0, rng.uniform(4, 28), image.shape)
    if rng.random() < 0.35:
        image = (2 * image + np.roll(image, 1, axis=1) + np.roll(image, -1, axis=1)) / 4
    return np.asarray(np.clip(image, 0, 255), dtype=np.uint8)


def tensor(images: list[Pixels]) -> NDArray[np.float32]:
    return np.asarray(np.stack(images)[:, None], dtype=np.float32) / np.float32(255)


def thumbnail(pixels: Pixels) -> str:
    data = BytesIO()
    Image.fromarray(pixels).save(data, format="PNG")
    return base64.b64encode(data.getvalue()).decode("ascii")
