"""The agent's tools.  Each module here has ``register(registry, settings)``; ``all_tools`` calls the ones that exist."""

from __future__ import annotations

import importlib

from ..base import Registry

MODULES = ("local_tools", "assist_tools", "platform_tools", "dossier_tools", "office_tools", "handcard_tools", "deck_tools", "site_tools", "write_tools", "stock_tools", "wechat_tools",
           "explore_tools", "sandbox_tools")


def all_tools(settings) -> Registry:
    registry = Registry()
    for name in MODULES:
        try:
            module = importlib.import_module(f"{__name__}.{name}")
        except ModuleNotFoundError as e:
            if e.name == f"{__name__}.{name}":
                continue   # that part is not built (yet)
            raise
        module.register(registry, settings)
    return registry
