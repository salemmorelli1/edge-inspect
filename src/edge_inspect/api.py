"""Local API for one inspection station and an optional standalone receipt service."""

from __future__ import annotations

import json
import os
from functools import lru_cache
from pathlib import Path
from typing import Annotated, Any

import httpx
from fastapi import FastAPI, HTTPException, Query
from fastapi.staticfiles import StaticFiles

from .inference import MODEL, Inspector
from .protocol import Profile, Ticket
from .simulation import HttpArchive, Shop
from .storage import Archive, Conflict, Outbox

STATIC = Path(__file__).with_name("static")


def archive_app(folder: Path) -> FastAPI:
    app = FastAPI(title="Print archive", version="1.0")

    @lru_cache
    def archive() -> Archive:
        return Archive(folder / "archive.sqlite")

    @app.get("/healthz")
    def health() -> dict[str, str]:
        archive()
        return {"status": "ready"}

    @app.post("/tickets")
    def accept(batch: list[Ticket]) -> list[str]:
        if not 1 <= len(batch) <= 60:
            raise HTTPException(422, "Expected 1–60 tickets")
        try:
            return archive().accept(batch)
        except Conflict as exc:
            raise HTTPException(409, "Ticket ID has different content") from exc

    @app.get("/tickets/{shift}")
    def received(shift: str) -> list[str]:
        return sorted(archive().ids(shift))

    return app


def station_app(folder: Path, archive_url: str | None = None) -> FastAPI:
    app = FastAPI(title="Edge Inspect", version="1.0")

    @lru_cache
    def station() -> Shop:
        receiver = HttpArchive(archive_url) if archive_url else Archive(folder / "archive.sqlite")
        return Shop(Inspector(), Outbox(folder / "station.sqlite"), receiver)

    @app.get("/healthz")
    def health() -> dict[str, str]:
        return {"status": "ready", "model": station().model.revision}

    @app.get("/api/report.json")
    def report() -> Any:
        return json.loads((MODEL / "report.json").read_text(encoding="utf8"))

    @app.post("/api/shifts/{profile}")
    def run(profile: Profile, seed: Annotated[int, Query(ge=0, le=9999)] = 27) -> dict[str, Any]:
        try:
            return station().run(profile, seed)
        except httpx.HTTPError as exc:
            raise HTTPException(503, "Archive unavailable. Retry this shift to resume.") from exc
        except Conflict as exc:
            raise HTTPException(409, "Ticket identity conflict") from exc

    @app.get("/api/queue/{profile}")
    def queue(profile: Profile, seed: Annotated[int, Query(ge=0, le=9999)] = 27) -> dict[str, Any]:
        shop = station()
        shift = shop.shift_id(profile, seed)
        return {
            "shift": shift,
            "pending": [t.number for t in shop.queue.tickets(shift, pending=True)],
            "frames": shop.queue.frames(shift),
        }

    if (STATIC / "index.html").exists():
        app.mount("/", StaticFiles(directory=STATIC, html=True), name="dashboard")
    return app


def station() -> FastAPI:
    return station_app(Path(os.getenv("EDGE_DATA", "var")), os.getenv("ARCHIVE_URL"))


def archive() -> FastAPI:
    return archive_app(Path(os.getenv("EDGE_DATA", "var")))
