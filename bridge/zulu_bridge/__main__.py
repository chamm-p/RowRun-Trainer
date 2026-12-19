"""Start: ``python -m zulu_bridge --config config.yaml``"""

import argparse
import asyncio
import logging

from .bridge import Bridge
from .config import load


def main() -> None:
    ap = argparse.ArgumentParser(prog="zulu_bridge", description="Bluetooth-Bridge für RowRun Trainer")
    ap.add_argument("--config", default="config.yaml")
    ap.add_argument("--debug", action="store_true")
    args = ap.parse_args()
    logging.basicConfig(
        level=logging.DEBUG if args.debug else logging.INFO,
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
    )
    logging.getLogger("bleak").setLevel(logging.WARNING)
    try:
        asyncio.run(Bridge(load(args.config)).run())
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
