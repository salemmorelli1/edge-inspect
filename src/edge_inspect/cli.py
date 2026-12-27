"""Command-line entry point for the local, single-writer demo."""

import argparse
import json
from pathlib import Path

import uvicorn

from .inference import Inspector
from .protocol import PROFILES
from .simulation import Shop
from .storage import Archive, Outbox


def main() -> None:
    parser = argparse.ArgumentParser(prog="edge-inspect")
    parser.add_argument(
        "mode", choices=("serve", "archive", "simulate"), nargs="?", default="serve"
    )
    parser.add_argument("--profile", choices=PROFILES, default="outage")
    parser.add_argument("--seed", type=int, choices=None, default=27)
    parser.add_argument("--port", type=int)
    args = parser.parse_args()
    if not 0 <= args.seed <= 9999:
        parser.error("seed must be between 0 and 9999")
    if args.mode == "simulate":
        shop = Shop(
            Inspector(), Outbox(Path("var/station.sqlite")), Archive(Path("var/archive.sqlite"))
        )
        result = shop.run(args.profile, args.seed)
        print(json.dumps({k: v for k, v in result.items() if k != "tickets"}, indent=2))
    else:
        archive = args.mode == "archive"
        uvicorn.run(
            "edge_inspect.api:" + ("archive" if archive else "station"),
            factory=True,
            host="127.0.0.1",
            port=args.port or (8003 if archive else 8002),
        )


if __name__ == "__main__":
    main()
