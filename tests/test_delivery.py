from itertools import combinations

import pytest
from fastapi.testclient import TestClient

from edge_inspect.api import archive_app, station_app
from edge_inspect.inference import Inspector
from edge_inspect.protocol import PROFILES, Window, channel, encode_batch, select, tick
from edge_inspect.simulation import Shop
from edge_inspect.storage import Archive, Conflict, Outbox


@pytest.fixture()
def shop(tmp_path):
    return Shop(Inspector(), Outbox(tmp_path / "edge.db"), Archive(tmp_path / "archive.db"))


def test_clock_rollback_and_merge():
    assert tick((22, 3), 21) == (22, 4)
    assert tick((22, 3), 20, (22, 7)) == (22, 8)
    assert tick((22, 3), 32, (28, 0)) == (32, 0)
    assert tick((22, 3), 18, (26, 4)) == (26, 5)


@pytest.mark.parametrize("profile", PROFILES)
def test_profiles(shop, profile):
    result = shop.run(profile)
    assert result["reconciled"] and len(result["tickets"]) == 60
    assert len(shop.archive.ids(result["shift"])) == 60
    assert shop.queue.tickets(result["shift"], pending=True) == []
    assert shop.run(profile) == result
    assert [t["number"] for t in result["tickets"]] == list(range(1, 61))
    assert len({t["id"] for t in result["tickets"]}) == 60
    tickets = shop.queue.tickets(result["shift"])
    assert len({t.clock for t in tickets}) == 60
    for f in result["frames"]:
        assert f["queued"] + f["confirmed"] == f["total"]
        sent = [tickets[i - 1] for i in f["sent"]]
        assert len(encode_batch(sent)) == f["used"] <= f["budget"]
        if f["status"] == "Limited":
            assert all(t.finding.decision != "Pass" for t in sent)


def test_restart_after_lost_receipt(shop, tmp_path):
    partial = shop.run(until=13)
    frames = partial["frames"]
    assert frames[10]["queued"] == 40
    assert all(f["used"] == 0 for f in frames[1:11])
    assert frames[12]["outcome"] == "Receipt lost"
    assert len(shop.archive.ids(partial["shift"])) > frames[12]["confirmed"]
    resumed = Shop(Inspector(), Outbox(tmp_path / "edge.db"), Archive(tmp_path / "archive.db"))
    final = resumed.run()
    assert final["frames"][:13] == frames
    assert set(frames[12]["sent"]) <= set(final["frames"][13]["ack"])
    assert final["reconciled"]
    assert len(resumed.archive.ids(partial["shift"])) == 60


def test_reordering_idempotency_and_atomic_conflict(shop, tmp_path):
    result = shop.run(until=1)
    a, b, c, d = shop.queue.tickets(result["shift"])
    archive = Archive(tmp_path / "second.db")
    archive.accept([b, a, b])
    archive.accept([a, b])
    changed = a.model_copy(update={"clock": (0, 1)})
    with pytest.raises(Conflict):
        archive.accept([d, c, changed])
    assert archive.ids(result["shift"]) == {str(a.id), str(b.id)}
    with pytest.raises(Conflict):
        shop.queue.stage([changed])


def test_optimal_limited_batch(shop):
    run = shop.run(until=4)
    tickets = shop.queue.tickets(run["shift"])
    items = [t for t in tickets if t.finding.decision != "Pass"]
    assert len(items) >= 3

    def score(batch):
        return sum(3 if t.finding.decision == "Review" else 2 for t in batch)

    for budget in (
        0,
        1,
        len(encode_batch(items[:1])) - 1,
        len(encode_batch(items[:1])),
        3100,
        4750,
    ):
        chosen = select(tickets, Window("Limited", budget))
        assert len(encode_batch(chosen)) <= budget
        assert score(chosen) == max(
            score(group)
            for n in range(len(items) + 1)
            for group in combinations(items, n)
            if len(encode_batch(list(group))) <= budget
        )


def test_seeded_link():
    counts = [channel("patchy", i, 27).drop for i in range(1, 16)]
    assert "request" in counts
    assert "none" in counts
    assert channel("patchy", 16, 41).drop == "none"


def test_real_disconnect_does_not_consume_local_records(shop):
    class BadReceipt:
        def accept(self, batch):
            return []

        def ids(self, shift):
            return set()

    receiver = shop.archive
    shop.archive = BadReceipt()
    with pytest.raises(ValueError, match="receipt"):
        shop.run()
    shift = shop.shift_id("outage", 27)
    assert len(shop.queue.tickets(shift, pending=True)) == 4
    assert shop.queue.frames(shift) == []
    shop.archive = receiver
    assert shop.run()["reconciled"]


def test_routes(tmp_path):
    with TestClient(station_app(tmp_path)) as client:
        assert client.get("/healthz").status_code == 200
        assert client.get("/api/report.json").json()["int8"]["bytes"] > 0
        assert client.post("/api/shifts/outage?seed=10000").status_code == 422
        assert client.post("/api/shifts/invalid").status_code == 422
        result = client.post("/api/shifts/outage?seed=42").json()
        assert result["reconciled"]
        assert client.get("/api/queue/outage?seed=42").json()["pending"] == []
    with TestClient(archive_app(tmp_path / "other")) as receiver:
        ticket = result["tickets"][0]
        assert receiver.post("/tickets", json=[ticket, ticket]).status_code == 200
        assert receiver.get("/tickets/" + result["shift"]).json() == [ticket["id"]]
        assert receiver.post("/tickets", json=[dict(ticket, clock=[0, 7])]).status_code == 409
        assert receiver.post("/tickets", json=[dict(ticket, number=2)]).status_code == 422
        assert receiver.post("/tickets", json=[]).status_code == 422


def test_loopback_archive_failure_keeps_tickets(tmp_path, monkeypatch):
    import httpx

    from edge_inspect.simulation import HttpArchive

    assert HttpArchive("http://archive:8002").trust_env is False
    assert HttpArchive("http://127.0.0.1:8003").trust_env is False

    def unavailable(*args, **kwargs):
        assert kwargs["trust_env"] is False
        raise httpx.ConnectError("archive offline")

    monkeypatch.setattr(httpx, "post", unavailable)
    with TestClient(station_app(tmp_path, "http://127.0.0.1:8003")) as client:
        assert client.post("/api/shifts/outage").status_code == 503
        pending = client.get("/api/queue/outage").json()
        assert pending["pending"] == [1, 2, 3, 4]
        assert pending["frames"] == []


def test_simultaneous_requests_share_one_writer(tmp_path):
    from concurrent.futures import ThreadPoolExecutor

    with TestClient(station_app(tmp_path)) as client, ThreadPoolExecutor(max_workers=3) as workers:
        replies = list(workers.map(lambda _: client.post("/api/shifts/outage").json(), range(3)))
    assert replies[0] == replies[1] == replies[2]
    assert replies[0]["reconciled"]
