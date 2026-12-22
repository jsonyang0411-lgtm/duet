"""Only the explicitly managed child accepts display and quiet-hour overrides."""
import json

import pytest

from src.agent import settings, autonomy


def test_desktop_never_persists_or_elevates(tmp_path, monkeypatch):
    cfg = tmp_path / "config.json"
    base = {"agent": {"autonomy": {"mode": "manual", "quiet_hours": {"jitter_sec": [10, 20]}}}}
    cfg.write_text(json.dumps(base))
    monkeypatch.setenv("CLAUDE_RELAY_HOME", str(tmp_path))
    monkeypatch.setenv("WEBOT_CARD_STYLE", "clean")
    monkeypatch.setenv("WEBOT_QUIET_HOURS", json.dumps(dict(enabled=True, start="21:00", end="07:00")))
    monkeypatch.delenv("WEBOT_WATCH_LAUNCH", raising=False)
    assert settings.load().card_style == "compact"
    monkeypatch.setenv("WEBOT_WATCH_LAUNCH", "desktop_supervisor")
    assert settings.load(cfg).card_style == "compact"
    result = settings.load()
    assert result.card_style == "clean"
    effective = autonomy.effective(result, {})
    assert effective["mode"] == "manual"
    assert effective["quiet_hours"]["start"] == "21:00"
    assert effective["quiet_hours"]["jitter_sec"] == [10, 20]
    own = {"autonomy": {"quiet_start": "22:00", "quiet_end": "08:00"}}
    assert autonomy.effective(result, own)["quiet_hours"]["start"] == "22:00"
    monkeypatch.setenv("WEBOT_QUIET_HOURS", '{"mode":"full"}')
    with pytest.raises(settings.SettingsError):
        settings.load()
    assert cfg.read_text() == json.dumps(base)
