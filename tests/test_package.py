import json
from pathlib import Path
from subprocess import check_output
from sys import executable

from fastapi.testclient import TestClient

from edge_inspect.api import station_app
from edge_inspect.inference import Inspector
from edge_inspect.proofs import proof
from edge_inspect.protocol import PROFILES
from edge_inspect.simulation import Shop
from edge_inspect.storage import Archive, Outbox


def test_packaged_assets(tmp_path):
    with TestClient(station_app(tmp_path)) as client:
        assert 'data-mode="local"' in client.get("/").text
        for file in ("mark.svg", "style.css", "app.js", "controller.js"):
            assert client.get("/" + file).status_code == 200
        assert client.get("/model/int8.json").status_code == 404


def test_static_replay_matches_real_run(tmp_path, monkeypatch):
    site = tmp_path / "site"
    monkeypatch.setenv("GITHUB_SHA", "local-verify")
    check_output(
        [executable, str(Path(__file__).parents[1] / "scripts/build_pages.py"), "--out", str(site)]
    )
    html = (site / "index.html").read_text(encoding="utf8")
    assert 'data-revision="local-verify"' in html and 'data-mode="recorded"' in html
    shop = Shop(Inspector(), Outbox(tmp_path / "station.db"), Archive(tmp_path / "other.db"))
    for profile in PROFILES:
        replay = json.loads((site / "data" / f"{profile}.json").read_text())
        assert replay == shop.run(profile)
    assert 'src="./controller.js"' not in html
    assert b"window.dashboardPad =" in (site / "app.js").read_bytes()
    assert not (site / "controller.js").exists()
    assert not list(site.rglob("*.db"))
    assert not list(site.rglob("int8.json"))


def test_custom_seed_is_isolated(tmp_path):
    shop = Shop(Inspector(), Outbox(tmp_path / "station.db"), Archive(tmp_path / "other.db"))
    left = shop.run("patchy", 12)
    right = shop.run("patchy", 13)
    assert left["shift"] != right["shift"]
    assert left["tickets"][0]["png"] != right["tickets"][0]["png"]
    assert shop.archive.ids(left["shift"]).isdisjoint(shop.archive.ids(right["shift"]))


def test_recovered_receipt_after_process_interruption(tmp_path):
    receiver = Archive(tmp_path / "other.db")

    class Interrupted:
        def accept(self, batch):
            receiver.accept(batch)
            raise ConnectionError("no receipt")

    queue = Outbox(tmp_path / "station.db")
    shop = Shop(Inspector(), queue, Interrupted())
    import pytest

    with pytest.raises(ConnectionError):
        shop.run()
    shift = shop.shift_id("outage", 27)
    assert len(queue.tickets(shift, pending=True)) == len(receiver.ids(shift)) == 4
    resumed = Shop(Inspector(), Outbox(tmp_path / "station.db"), receiver)
    assert resumed.run()["reconciled"]
    assert len(receiver.ids(shift)) == 60


def test_explicit_rejection_of_bad_family():
    import pytest

    with pytest.raises(ValueError):
        proof(10, 24)
