"""Read-only opening checks. Persist only timestamps and the four verdicts."""
from __future__ import annotations

import json
import threading
import time
from pathlib import Path

NAMES = {"dy": "抖店/百应", "jst": "聚水潭", "xhs": "小红书", "site": "选款站"}
RESULT = "opening.json"
REQUEST = "opening.request"


def probe(settings, key):
    if key == "site":
        from tools.claude_relay import sample_site
        try:
            client, _ = sample_site.client_of(settings.config)
            client.timeout = 5
            client.status()
        except sample_site.SiteError as exc:
            return {"unconfigured": "unconfigured", "unauthorized": "login_expired"}.get(exc.verdict, "offline")
        return "ok"
    from .settings import WORKER_FILE, load_module
    worker = load_module("webot_agent_worker", WORKER_FILE)
    api = getattr(worker, "platforms", None)
    if not api or Path(worker.HOME_DIR).resolve() != Path(settings.home).resolve():
        return "unconfigured"
    cfg = api.config({**worker.DEFAULTS, **settings.config})
    if key not in cfg.get("dirs", {}) or not cfg.get("node") or (key == "jst" and not cfg.get("jst_expect_uid")):
        return "unconfigured"
    if key == "dy":
        # One identity GET per site. No catalogue, feed or implicit tab opening.
        argv = [cfg["node"], api.CLI_FILES["dy"], "session", "identity", "--site=fxg,buyin", "--no-open"]
        if cfg.get("dy_expect_shop_id"):
            argv.append(f"--expect-shop-id={cfg['dy_expect_shop_id']}")
    else:
        argv = api.samples_mine_argv(cfg) if key == "jst" else api.login_check_argv(cfg, key)
    with api.CliLock(api.cli_lock_path(settings.home, key), wait=1):
        result = api.run_cli(argv, cfg["dirs"][key], timeout=8 if key == "dy" else 4, env=api.cli_env(cfg))
    if result.exit_code in (77, 79):
        return "login_expired"
    return "ok" if result.exit_code == 0 and not result.stopped and not result.error else "offline"


def catalogue(settings):
    try:
        root = Path(settings.config["prm_workspace"]).expanduser()
        data = json.loads((root / "kb/products.json").read_text(encoding="utf-8"))
        part = data["platforms"]["dy"]
        stamp = int(part.get("synced_at") or (0 if part.get("stale") else data["synced_at"]))
        return stamp, bool(part.get("stale") or part.get("ok") is False)
    except (KeyError, AttributeError, TypeError, ValueError, OSError, OverflowError):
        return 0, True


def check(settings, read=probe, clock=time.time):
    end = time.monotonic() + 29
    statuses = {}

    catalog = []

    def one(key, result):
        try:
            if key == "dy":
                catalog.append(catalogue(settings))
            result.append(read(settings, key))
        except Exception:
            pass

    for key in NAMES:
        result = []
        task = threading.Thread(target=one, args=(key, result), daemon=True)
        task.start()
        task.join(max(0, min(10 if key == "dy" else 6, end - time.monotonic())))
        statuses[key] = result[0] if result and result[0] in ("ok", "unconfigured", "login_expired") else "offline"
    synced, stale = catalog[0] if catalog else (0, True)
    now = clock()
    return dict(statuses=statuses, checked_at=now, synced_at=synced,
                stale=stale or not synced or not 0 <= now - synced <= settings.catalog_fresh_hours * 3600)


def summary(row):
    problems = []
    for code, instruction in (("login_expired", "请先在调试 Chrome 补登或切换账号 "), ("offline", "离线 "),
                              ("unconfigured", "未配置 ")):
        labels = [name for k, name in NAMES.items() if row["statuses"].get(k) == code]
        if labels:
            problems.append(instruction + "、".join(labels))
    if row.get("stale", True):
        problems.append("抖店目录过期或未核实")
    return "🔴 " + "，".join(problems) if problems else "🟢 平台登录全绿"


def load(settings):
    try:
        data = json.loads((settings.agent_home / RESULT).read_text(encoding="utf-8"))
        if isinstance(data, dict) and isinstance(data.get("statuses"), dict) and type(data.get("checked_at")) in (int, float):
            return data
    except (OSError, ValueError):
        pass
    return {}


def today(settings, now):
    data = load(settings)
    if (data and 0 <= now - data["checked_at"] <= 86400
            and time.strftime("%Y%m%d%H%M", time.localtime(data["checked_at"])) >= time.strftime("%Y%m%d0859", time.localtime(now))):
        return data
    return {}


def tick(w):
    if w.stopping or not w.admin_ref or "opening" in w._in_flight_probes:
        return
    now, s = w.clock(), w.settings
    flag = s.agent_home / REQUEST
    hm = time.strftime("%H%M", time.localtime(now))
    daily = "0859" <= hm < "1200" and not today(s, now)
    if not daily and not flag.exists():
        return

    def run():
        flag.unlink(missing_ok=True)
        row = check(s, clock=w.clock)
        path = s.agent_home / RESULT
        tmp = path.with_suffix(".tmp")
        tmp.write_text(json.dumps(row), encoding="utf-8")
        tmp.replace(path)
        if daily and (not w.pipeline or not w.pipeline.cfg["morning"]) and summary(row).startswith("🔴"):
            w.tell(summary(row))

    w._submit_task(run, w._in_flight_probes, "opening", background=True)
