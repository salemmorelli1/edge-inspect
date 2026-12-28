"""Exercise actual UI controls against the packaged API, a static build, or Pages."""

import argparse
import csv
import json
import os
import tempfile
import threading
from contextlib import contextmanager, nullcontext
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from time import monotonic, sleep

from controller_smoke import controller
from playwright.sync_api import expect, sync_playwright


@contextmanager
def website(api):
    if api:
        import uvicorn

        from edge_inspect.api import station_app

        with tempfile.TemporaryDirectory() as tmp:
            server = uvicorn.Server(
                uvicorn.Config(
                    station_app(Path(tmp)), host="127.0.0.1", port=0, log_level="warning"
                )
            )
            worker = threading.Thread(target=server.run, daemon=True)
            worker.start()
            try:
                deadline = monotonic() + 15
                while not server.started:
                    if monotonic() > deadline or not worker.is_alive():
                        raise RuntimeError("Server failed to start")
                    sleep(0.02)
                port = server.servers[0].sockets[0].getsockname()[1]
                yield f"http://127.0.0.1:{port}/"
            finally:
                server.should_exit = True
                worker.join(10)
    else:
        with ThreadingHTTPServer(
            ("127.0.0.1", 0), partial(SimpleHTTPRequestHandler, directory="dist/site")
        ) as server:
            worker = threading.Thread(target=server.serve_forever, daemon=True)
            worker.start()
            try:
                yield f"http://127.0.0.1:{server.server_port}/"
            finally:
                server.shutdown()
                worker.join(5)


def check(url, api):
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv("EDGE_CHROMIUM"), headless=True)
        page = browser.new_page()
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.on(
            "response", lambda r: errors.append(f"{r.url}: {r.status}") if r.status >= 400 else None
        )
        page.goto(url, timeout=30000)
        find = page.locator
        expect(find("#event")).to_have_text("Receipt lost", timeout=15000)
        expect(find("#total")).to_have_text("52")
        expect(find("#proof")).to_be_visible()
        assert find("#proof").evaluate("el => el.complete && el.naturalWidth===32")
        expect(find("#mode")).to_contain_text("Local simulation" if api else "Recorded replay")
        for width in [1440, 390, 320]:
            page.set_viewport_size({"width": width, "height": 900})
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
            find("#minute").press("Home")
            expect(find("#total")).to_have_text("4")
            find("#minute").fill("11")
            expect(find("#queued")).to_have_text("40")
            find("#minute").fill("13")
            expect(find("#event")).to_have_text("Receipt lost")
            find("#minute").press("ArrowRight")
            expect(find("#event")).to_have_text("Retry confirmed")
            find("#end").click()
            expect(find("#queued")).to_have_text("0")
            expect(find("#confirmed")).to_have_text("60")
            expect(find("#event")).to_have_text("All 60 receipts verified")
            find("#toModel").click()
            expect(find("#metrics")).to_contain_text("99.33%")
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
            find("#toReplay").click()
        find("#next").click()
        find("#rows button").first.click()
        expect(find("#number")).to_have_text("P-054")
        find("#prev").click()
        find("#filter").select_option("Review")
        with page.expect_download() as result:
            find("#csv").click()
        with result.value.path().open(encoding="utf8") as file:
            rows = list(csv.DictReader(file))
            assert rows and all(r["decision"] == "Review" for r in rows)
        find("#toModel").click()
        with page.expect_download() as result:
            find("#download").click()
        assert json.loads(result.value.path().read_text())["int8"]["bytes"] == 21161
        find("#toReplay").click()
        find("#profile").select_option("online")
        expect(find("#status")).to_have_text("Online")
        expect(find("#total")).to_have_text("60")
        find("#profile").select_option("patchy")
        expect(find("#replay")).to_have_attribute("aria-busy", "false")
        find("#minute").fill("4")
        expect(find("#event")).to_have_text("Request lost")
        if api:
            find("#seed").fill("812")
            find("#seed").press("Tab")
            expect(find("#mode")).to_contain_text("812")
        find("#end").click()
        find("#play").click()
        expect(find("#time")).to_contain_text("Min 02")
        find("#play").click()
        expect(find("#play")).to_have_text("Play")
        assert not errors, errors
        # The production branch can trail the local build during release verification.
        if not url.startswith("https://") or find("#padOpen").count():
            controller(browser.new_page(), url)
        browser.close()
        print(
            "Verified all three replays, receipts, filters, downloads, model view and 3 screen widths at",
            url,
        )


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    args = parser.add_mutually_exclusive_group()
    args.add_argument("--url")
    args.add_argument("--api", action="store_true")
    opts = parser.parse_args()
    with nullcontext(opts.url) if opts.url else website(opts.api) as origin:
        check(origin, opts.api)
