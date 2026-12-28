"""Create a self-contained static replay from the actual packaged inspection model."""

import argparse
import json
import os
import shutil
import tempfile
from pathlib import Path

from edge_inspect.api import STATIC
from edge_inspect.inference import MODEL, Inspector
from edge_inspect.protocol import PROFILES
from edge_inspect.simulation import Shop
from edge_inspect.storage import Archive, Outbox


def build(folder: Path, revision: str) -> None:
    folder.mkdir(parents=True, exist_ok=True)
    shutil.copytree(STATIC, folder, dirs_exist_ok=True)

    # Keep the established release manifest. The API serves the two scripts separately.
    controller = folder / "controller.js"
    app = folder / "app.js"
    app.write_bytes(controller.read_bytes() + b"\n" + app.read_bytes())
    controller.unlink()
    html = folder / "index.html"
    contents = (
        html.read_text(encoding="utf8")
        .replace('    <script defer src="./controller.js"></script>\n', "")
        .replace('data-mode="local"', 'data-mode="recorded"')
        .replace('data-revision="local"', f'data-revision="{revision}"')
    )
    html.write_text(contents, encoding="utf8")
    data = folder / "data"
    data.mkdir(exist_ok=True)
    shutil.copyfile(MODEL / "report.json", data / "report.json")
    with tempfile.TemporaryDirectory() as tmp:
        shop = Shop(
            Inspector(), Outbox(Path(tmp) / "station.db"), Archive(Path(tmp) / "archive.db")
        )
        for profile in PROFILES:
            result = shop.run(profile, 27)
            (data / f"{profile}.json").write_text(
                json.dumps(result, separators=(",", ":")), encoding="utf8"
            )
            print(profile, len(result["tickets"]), "records reconciled")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", type=Path, default=Path("dist/site"))
    args = parser.parse_args()
    build(args.out, os.getenv("GITHUB_SHA", "preview"))
