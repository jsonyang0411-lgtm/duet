"""Shared, stdlib-only screenshot limits. The desktop gateway never imports agent settings."""
from __future__ import annotations

DEFAULTS = dict(chat_screenshot_enabled=False, chat_screenshot_per_turn=2,
                chat_screenshot_interval_sec=10, chat_screenshot_per_hour=20)


def limits(section: dict) -> dict:
    if not isinstance(section, dict):
        raise ValueError("config.json 的 agent 要是对象")
    values = {key: section.get(key, default) for key, default in DEFAULTS.items()}
    if not isinstance(values["chat_screenshot_enabled"], bool):
        raise ValueError("agent.chat_screenshot_enabled 要是 true 或 false")
    for key, low, high in (("chat_screenshot_per_turn", 1, 2), ("chat_screenshot_interval_sec", 10, 60),
                           ("chat_screenshot_per_hour", 1, 60)):
        if type(values[key]) is not int or not low <= values[key] <= high:
            raise ValueError(f"agent.{key} 要是 {low} 到 {high} 的整数")
    return values
