"""Immutable inspection records and byte-bounded batches for a mock print shop."""

from __future__ import annotations

from dataclasses import dataclass
from random import Random
from typing import Literal
from uuid import NAMESPACE_URL, UUID, uuid5

from pydantic import BaseModel, ConfigDict, Field, model_validator

from .inference import Finding

Profile = Literal["outage", "patchy", "online"]
PROFILES: tuple[Profile, ...] = ("outage", "patchy", "online")


def event_id(shift: str, number: int) -> UUID:
    return uuid5(NAMESPACE_URL, f"edge-inspect/v1/{shift}/{number}")


def tick(last: tuple[int, int], wall_ms: int, remote: tuple[int, int] = (0, 0)) -> tuple[int, int]:
    """Hybrid clock. The simulation uses elapsed milliseconds on each shift's clock."""
    stamp = max(wall_ms, last[0], remote[0])
    counter = max(last[1] if stamp == last[0] else -1, remote[1] if stamp == remote[0] else -1) + 1
    return stamp, counter


class Ticket(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)
    id: UUID
    shift: str = Field(pattern=r"^[a-z0-9-]{1,64}$")
    number: int = Field(ge=1, le=60)
    clock: tuple[int, int]
    finding: Finding
    png: str = Field(min_length=1, max_length=2400, pattern=r"^[A-Za-z0-9+/]+=*$")

    @model_validator(mode="after")
    def check_identity(self) -> Ticket:
        if self.id != event_id(self.shift, self.number) or min(self.clock) < 0:
            raise ValueError("invalid ticket identity or clock")
        return self

    def encode(self) -> bytes:
        return self.model_dump_json().encode("utf8")


def encode_batch(items: list[Ticket]) -> bytes:
    return b"[" + b",".join(i.encode() for i in items) + b"]" if items else b""


@dataclass(frozen=True)
class Window:
    status: Literal["Online", "Limited", "Offline"]
    budget: int
    drop: Literal["none", "request", "receipt"] = "none"


def channel(profile: Profile, minute: int, seed: int) -> Window:
    """Seeded two-state failure process, or a reproducible scripted outage."""
    if profile == "outage":
        if 2 <= minute <= 11:
            return Window("Offline", 0)
        if 12 <= minute <= 14:
            return Window("Limited", 8200, "receipt" if minute == 13 else "none")
    if profile == "patchy" and minute <= 15:
        rng = Random(seed)
        bad = False
        for _ in range(minute):
            bad = rng.random() < (0.64 if bad else 0.32)
        if bad:
            return Window("Limited", 6300, "request" if rng.random() < 0.65 else "receipt")
        return Window("Online", 10500)
    return Window("Online", 32000)


def select(waiting: list[Ticket], window: Window) -> list[Ticket]:
    """Limited windows carry exceptions only. Maximize review work under the JSON body cap."""
    if window.budget < 2 or window.status == "Offline":
        return []
    eligible = sorted(waiting, key=lambda t: (t.clock, t.number))
    if window.status == "Online":
        batch = []
        used = 1
        for ticket in eligible:
            used += len(ticket.encode()) + 1
            if used > window.budget:
                break
            batch.append(ticket)
        return batch
    # 0-1 knapsack over reachable byte totals, including brackets and commas.
    # At equal utility prefer the oldest set of proof numbers.
    states: dict[int, tuple[int, tuple[int, ...]]] = {1: (0, ())}
    for i, t in enumerate(eligible):
        value = {"Pass": 0, "Review": 3, "Reprint": 2}[t.finding.decision]
        if not value:
            continue
        weight = len(t.encode()) + 1
        for used, (score, indices) in list(states.items()):
            new = used + weight
            if new > window.budget:
                continue
            candidate = (score + value, indices + (i,))
            previous = states.get(new)
            if previous is None or (-candidate[0], candidate[1]) < (-previous[0], previous[1]):
                states[new] = candidate
    _, chosen = min(states.values(), key=lambda p: (-p[0], p[1]))
    return [eligible[i] for i in chosen]
