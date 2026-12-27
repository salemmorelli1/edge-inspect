"""Each store owns a separate SQLite file. Only confirmed receipts drain the outbox."""

from __future__ import annotations

import json
import sqlite3
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import Any

from .protocol import Ticket, tick


class Conflict(Exception):
    """An existing ID was reused with different data."""


class Database:
    def __init__(self, path: Path, schema: str) -> None:
        self.path = path
        path.parent.mkdir(exist_ok=True, parents=True)
        with self.connect() as db:
            db.execute("PRAGMA journal_mode=WAL")
            db.executescript(schema)

    @contextmanager
    def connect(self) -> Iterator[sqlite3.Connection]:
        conn = sqlite3.connect(self.path, timeout=10)
        try:
            with conn:
                conn.execute("PRAGMA synchronous=FULL")
                yield conn
        finally:
            conn.close()


class Archive(Database):
    def __init__(self, path: Path) -> None:
        super().__init__(
            path,
            """
        CREATE TABLE IF NOT EXISTS received(
            id TEXT PRIMARY KEY, shift TEXT NOT NULL, payload BLOB NOT NULL);
        CREATE INDEX IF NOT EXISTS by_shift ON received(shift);
        CREATE TABLE IF NOT EXISTS clocks(
            shift TEXT PRIMARY KEY, stamp INTEGER NOT NULL, counter INTEGER NOT NULL);
        """,
        )

    def accept(self, batch: list[Ticket]) -> list[str]:
        receipt = []
        with self.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            for item in batch:
                uid = str(item.id)
                old = db.execute("SELECT payload FROM received WHERE id=?", (uid,)).fetchone()
                if old is None:
                    db.execute(
                        "INSERT INTO received VALUES(?,?,?)", (uid, item.shift, item.encode())
                    )
                    prev = db.execute(
                        "SELECT stamp,counter FROM clocks WHERE shift=?", (item.shift,)
                    ).fetchone()
                    next_clock = tick(prev or (0, 0), item.clock[0], item.clock)
                    db.execute(
                        "INSERT OR REPLACE INTO clocks VALUES(?,?,?)", (item.shift, *next_clock)
                    )
                elif old[0] != item.encode():
                    raise Conflict(uid)
                receipt.append(uid)
        return receipt

    def ids(self, shift: str) -> set[str]:
        with self.connect() as db:
            return {row[0] for row in db.execute("SELECT id FROM received WHERE shift=?", (shift,))}


class Outbox(Database):
    def __init__(self, path: Path) -> None:
        super().__init__(
            path,
            """
        CREATE TABLE IF NOT EXISTS local(
            id TEXT PRIMARY KEY, shift TEXT NOT NULL, seq INTEGER NOT NULL,
            payload BLOB NOT NULL, ack INTEGER, UNIQUE(shift,seq));
        CREATE TABLE IF NOT EXISTS frames(
            shift TEXT NOT NULL, minute INTEGER NOT NULL, body TEXT NOT NULL, PRIMARY KEY(shift,minute));
        """,
        )

    def stage(self, items: list[Ticket]) -> None:
        with self.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            for t in items:
                row = db.execute("SELECT payload FROM local WHERE id=?", (str(t.id),)).fetchone()
                if row is None:
                    db.execute(
                        "INSERT INTO local(id,shift,seq,payload) VALUES(?,?,?,?)",
                        (str(t.id), t.shift, t.number, t.encode()),
                    )
                elif row[0] != t.encode():
                    raise Conflict(str(t.id))

    def tickets(self, shift: str, pending: bool = False) -> list[Ticket]:
        with self.connect() as db:
            rows = db.execute(
                """SELECT payload FROM local WHERE shift=?
                              AND (?=0 OR ack IS NULL) ORDER BY seq""",
                (shift, int(pending)),
            )
            return [Ticket.model_validate_json(row[0]) for row in rows]

    def record(self, shift: str, minute: int, ack: list[str], frame: dict[str, Any]) -> None:
        with self.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            for uid in ack:
                result = db.execute(
                    "UPDATE local SET ack=? WHERE shift=? AND id=? AND ack IS NULL",
                    (minute, shift, uid),
                )
                if result.rowcount != 1:
                    raise ValueError("receipt does not match a waiting ticket")
            db.execute("INSERT INTO frames VALUES(?,?,?)", (shift, minute, json.dumps(frame)))

    def frames(self, shift: str) -> list[dict[str, Any]]:
        with self.connect() as db:
            return [
                json.loads(row[0])
                for row in db.execute(
                    "SELECT body FROM frames WHERE shift=? ORDER BY minute", (shift,)
                )
            ]
