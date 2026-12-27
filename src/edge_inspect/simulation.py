"""Simulated shop clock. No sleeps, background services, or hardware dependencies."""

from __future__ import annotations

from threading import Lock
from typing import Any, Protocol

import httpx
from pydantic import TypeAdapter

from .inference import Inspector
from .proofs import proof, thumbnail
from .protocol import Profile, Ticket, channel, encode_batch, event_id, select, tick
from .storage import Outbox

KINDS = (0, 0, 1, 0, 0, 2, 0, 0, 3, 0, 6, 0, 0, 1, 2, 0, 0, 7, 0, 0)


class Receiver(Protocol):
    def accept(self, batch: list[Ticket]) -> list[str]: ...
    def ids(self, shift: str) -> set[str]: ...


class HttpArchive:
    def __init__(self, url: str) -> None:
        self.url = url.rstrip("/")
        # A local Compose service or loopback peer stays on the local network.
        self.trust_env = httpx.URL(url).host not in {"localhost", "127.0.0.1", "::1", "archive"}

    def accept(self, batch: list[Ticket]) -> list[str]:
        response = httpx.post(
            self.url + "/tickets",
            content=encode_batch(batch),
            headers={"Content-Type": "application/json"},
            timeout=5,
            trust_env=self.trust_env,
        )
        response.raise_for_status()
        return TypeAdapter(list[str]).validate_json(response.content)

    def ids(self, shift: str) -> set[str]:
        reply = httpx.get(f"{self.url}/tickets/{shift}", timeout=5, trust_env=self.trust_env)
        reply.raise_for_status()
        return TypeAdapter(set[str]).validate_json(reply.content)


class Shop:
    """One writer per edge database. A simulated minute is committed after each receipt."""

    def __init__(self, model: Inspector, queue: Outbox, archive: Receiver) -> None:
        self.model = model
        self.queue = queue
        self.archive = archive
        self.lock = Lock()

    def shift_id(self, profile: Profile, seed: int) -> str:
        return f"v1-{profile}-{seed}-{self.model.revision}"

    def _stage(self, shift: str, seed: int, minute: int) -> None:
        items = self.queue.tickets(shift)
        last = items[-1].clock if items else (0, 0)
        arrivals = []
        for number in range(len(items) + 1, min(60, minute * 4) + 1):
            pixels = proof(KINDS[(number - 1) % len(KINDS)], 100000 + seed * 100 + number)
            last = tick(last, minute * 60000)
            arrivals.append(
                Ticket(
                    id=event_id(shift, number),
                    shift=shift,
                    number=number,
                    clock=last,
                    finding=self.model.inspect(pixels),
                    png=thumbnail(pixels),
                )
            )
        if arrivals:
            self.queue.stage(arrivals)

    def _step(self, shift: str, profile: Profile, seed: int, minute: int) -> None:
        self._stage(shift, seed, minute)
        waiting = self.queue.tickets(shift, pending=True)
        window = channel(profile, minute, seed)
        batch = select(waiting, window)
        size = len(encode_batch(batch))
        if size > window.budget:
            raise RuntimeError("payload cap exceeded")
        ack: list[str] = []
        outcome = "Idle" if window.budget else "Offline"
        if batch:
            if window.drop == "request":
                outcome = "Request lost"
            else:
                receipt = self.archive.accept(batch)
                if sorted(receipt) != sorted(str(t.id) for t in batch):
                    raise ValueError("incomplete or invalid receipt")
                if window.drop == "receipt":
                    outcome = "Receipt lost"
                else:
                    ack = receipt
                    outcome = "Delivered"
        total = min(60, minute * 4)
        queued = len(waiting) - len(ack)
        frame = dict(
            minute=minute,
            status=window.status,
            budget=window.budget,
            used=size,
            outcome=outcome,
            total=total,
            queued=queued,
            confirmed=total - queued,
            sent=[t.number for t in batch],
            ack=[t.number for t in batch] if ack else [],
        )
        self.queue.record(shift, minute, ack, frame)

    def run(self, profile: Profile = "outage", seed: int = 27, until: int = 18) -> dict[str, Any]:
        if not (0 <= seed <= 9999 and 1 <= until <= 18):
            raise ValueError("invalid simulation bounds")
        shift = self.shift_id(profile, seed)
        with self.lock:
            start = len(self.queue.frames(shift))
            for minute in range(start + 1, until + 1):
                self._step(shift, profile, seed, minute)
            frames = self.queue.frames(shift)[:until]
            tickets = self.queue.tickets(shift)[: frames[-1]["total"]]
            reconciled = False
            if until == 18:
                reconciled = frames[-1]["queued"] == 0 and self.archive.ids(shift) == {
                    str(t.id) for t in tickets
                }
                if not reconciled:
                    raise RuntimeError("receipt audit failed")
            return dict(
                shift=shift,
                profile=profile,
                seed=seed,
                frames=frames,
                tickets=[t.model_dump(mode="json") for t in tickets],
                reconciled=reconciled,
            )
