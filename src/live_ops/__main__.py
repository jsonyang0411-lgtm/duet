"""``python -X utf8 -m src.live_ops [--config PATH] [--check]`` 入口。"""

from .watch import main

if __name__ == "__main__":
    raise SystemExit(main())
