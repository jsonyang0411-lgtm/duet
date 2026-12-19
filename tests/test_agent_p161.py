"""Offline contract for dual-model catalogue updates. No deployed kit or platform required."""
import json
import shutil
import sqlite3
import time
from pathlib import Path
from types import SimpleNamespace

import pytest

from src.agent import hat_sync as sync, settings as agent_settings, sheetseen, watch
from src.agent.tools import assist_tools
from tools.assistant import hat_build_v2 as builder, hat_refresh as store, hat_runtime
from tools.claude_relay import draft_context


def kit(root):
    for name in store.V2_BASE:
        (root / name).write_bytes(b"fixture")
    (root / "hat_match.py").write_text("def second_index(): pass\ndef cmd_match_json(): pass\ndef entry_scores(): pass")
    store.atomic(root / "config.json", {"sure": dict(score=1.945, lead=.0925)})
    store.atomic(root / "styles.json", {"pages": {"1": [dict(style="A72", name="old", category="帽子", pic="old")]}})
    store.atomic(root / "skus.json", {"A72": [dict(code="OLD", colour="白", spec="M", pic="sku")]})
    (root / store.V2).mkdir()


def api(kind, arg):
    if kind == "goods":
        items = [dict(styleCode=s, category="帽子", name=s, pic="main", created=s)
                 for s in ["A72"] + ["A72%03d" % i for i in range(100)]]
        return dict(total=101, rows=items[(arg-1)*100:arg*100])
    if kind == "detail":
        skus = [dict(itemCode=arg + "-M", spec="M", colour="白", pic="changed")]
        if arg == "A72":
            skus += [dict(itemCode=arg + "-L", spec="L", colour="白", pic="changed"),
                     dict(itemCode="GREEN", spec="M", colour="绿", pic="green")]
        return dict(styleCode=arg, skus=skus)
    return dict(complete=True, rows=[dict(productId="123", itemCode="GREEN", title="other", image="shop")])


def test_full_paging_change_colour_size_and_exact_shop_code(tmp_path):
    kit(tmp_path)
    db = sqlite3.connect(":memory:")
    plan, stats = sync.collect(tmp_path, "full", api, lambda n: None, db)
    assert stats["added"] == 100 and stats["codes"] == 103 and stats["updated"] == 101
    styles, skus = plan["styles"], plan["skus"]
    assert "A72099" in styles
    rows = [r for r in builder.product_rows(styles, skus) if r["style"] == "A72"]
    assert [r["url"] for r in rows] == ["main", "changed", "green"]
    assert rows[1]["codes"] == ["A72-L", "A72-M"]
    assert "OLD" not in str(rows)
    shops = list(builder.listings([], plan["shops"] + [dict(itemCode="BAD")], styles, skus))
    assert len(shops) == 1 and shops[0]["style"] == "A72" and shops[0]["codes"] == ["GREEN"]
    assert shops[0]["colour"] is None
    assert stats["recent"][0].startswith("A72099")


def test_resume_without_overwriting_catalogue(tmp_path):
    kit(tmp_path)
    db = sqlite3.connect(":memory:")
    calls = []

    def flaky(kind, arg):
        if kind == "detail":
            calls.append(arg)
            if len(calls) == 10:
                raise sync.Pause
        return api(kind, arg)
    with pytest.raises(sync.Pause):
        sync.collect(tmp_path, "full", flaky, lambda n: None, db)
    assert store.active_v2(tmp_path) == tmp_path
    assert sync.catalogue(tmp_path)[1]["A72"][0]["code"] == "OLD"
    first = calls[0]
    sync.collect(tmp_path, "full", flaky, lambda n: None, db)
    assert calls.count(first) == 1
    db.close()


def test_empty_repeated_and_missing_data_rejected(tmp_path):
    kit(tmp_path)
    with pytest.raises(sync.Problem, match="空响应"):
        list(sync.pages(lambda *_: {"rows": []}, "goods", print))
    with pytest.raises(sync.Problem, match="分页重复"):
        list(sync.pages(lambda *_: {"rows": [1], "total": 2}, "goods", print))
    with pytest.raises(sync.Problem):
        sync.detail(lambda k, v: dict(styleCode=v, skus=[]), "A72", [{"code": "OLD"}], "ctrl")
    with pytest.raises(ValueError):
        builder.picture(tmp_path, "http://127.0.0.1/a", None, False, False)


def test_single_writer_hot_switch_stale_and_corrupt_candidate(tmp_path):
    kit(tmp_path)
    folder = tmp_path / store.V2
    lock = sync.TryLock(folder / "writer.lock")
    assert lock.acquire()
    try:
        assert not sync.TryLock(folder / "writer.lock").acquire()
    finally:
        lock.release()
    opts = draft_context.options({"draft_context": {"hat_index": str(tmp_path)}})
    before = store.command(opts, {})
    assert "index_warning" in opts and opts["photo_min_score"] >= 1.945
    dest = folder / "gen-12345678"
    dest.mkdir()
    plan = dict(source=tmp_path.name, base=store.stamp(tmp_path, store.V2_BASE))
    store.atomic(dest / "plan.json", plan)
    for name in store.V2_FILES:
        (dest / name).write_bytes(b"new")
    info = dict(entries=1, encoded=1, reused=0, pictured=1, base=plan["base"], files=store.stamp(dest, store.V2_FILES))
    store.atomic(dest / "manifest.json", info)
    (dest / "vectors-dinos.npy").write_bytes(b"truncated")
    with pytest.raises(sync.Problem):
        sync.publish(tmp_path, dest, plan)
    assert store.active_v2(tmp_path) == tmp_path
    info["files"] = store.stamp(dest, store.V2_FILES)
    store.atomic(dest / "manifest.json", info)
    sync.publish(tmp_path, dest, plan)
    store.atomic(folder / "state.json", dict(generation=dest.name, success=time.time(), full=time.time()))
    after = store.command(opts, {})
    assert Path(before[4]) == tmp_path and Path(after[4]) == dest and "index_warning" not in opts
    store.atomic(folder / "state.json", dict(generation=dest.name, success=1))
    assert json.loads(store.command(opts, {})[-1])["stale"]
    assert not (tmp_path / store.STORE).exists()


def test_reader_pins_both_models_without_moving_weights(tmp_path):
    h = SimpleNamespace(DIR=tmp_path, local_path=str)
    h.load_catalogue = lambda: h.DIR
    m = SimpleNamespace(H=h, load_index=lambda: h.DIR, load_colours=lambda _: h.DIR, second_index=lambda: h.DIR)
    gen = tmp_path / "gen"
    hat_runtime.pin(m, tmp_path, gen)
    assert m.load_index() == m.second_index() == m.load_colours([]) == h.load_catalogue() == gen
    assert h.DIR == tmp_path and h.local_path("images/photo") == str(tmp_path / "images/photo")


def service(tmp_path):
    settings = SimpleNamespace(workspace=tmp_path, hat_auto_refresh=True, hat_sync_minutes=agent_settings.Settings.hat_sync_minutes, hat_sync_gap_sec=3)
    return sync.Service(settings, tmp_path, "python", lambda: False)


def test_low_confidence_retry_is_one_shot_deduplicated_and_bounded(tmp_path, monkeypatch):
    worker = service(tmp_path)
    p = tmp_path / "hat.jpg"
    p.write_bytes(b"image")
    ctx = SimpleNamespace(settings=worker.settings, focus="", workspace=tmp_path, hat_retry=worker.retry)
    spec = SimpleNamespace(name="hat_match", build=lambda *_: ["match", p.name])
    monkeypatch.setattr(assist_tools, "run_command", lambda *_: SimpleNamespace(text="没把握"))
    assert "排队补查" in assist_tools.seen_run(ctx, spec, {}).text
    assert "排队补查" not in assist_tools.seen_run(ctx, spec, {}).text
    calls = []
    def match(settings, paths, timeout):
        calls.append((paths, timeout))
        return [{"n": 1, "candidates": [{"colours": [{"codes": ["ABC-F"]}]}]}]

    monkeypatch.setattr(sync, "_matches", match)
    job = worker.pending[0]
    worker.replay()
    worker.replay()
    assert calls == [([str(p.resolve())], 180)] and len(worker.reviews) == 1
    assert "ABC-F" in worker.reviews[0][0]["line"]
    job.expires = 0
    worker.pending = [job]
    worker.replay()
    assert len(calls) == 1 and len(worker.reviews) == 1


def test_default_sync_waits_twelve_hours_but_manual_and_night_checks_still_run(tmp_path, monkeypatch):
    config = tmp_path / "config.json"
    section = {"provider": {"key_file": "offline.txt"}}
    store.atomic(config, {"agent": section})
    settings = agent_settings.load(config)
    interval = sync.Service(settings, tmp_path, "python", lambda: False).interval
    assert interval == 12 * 3600
    monkeypatch.setattr(sync, "night", lambda now: False)
    now = time.time()
    state = {"success": now}
    assert not sync.due(state, now + 2 * 3600, interval, set())
    assert not sync.due(state, now + interval - 1, interval, set())
    assert sync.due(state, now + interval, interval, set()) == "quick"
    assert sync.due(state, now + 60, interval, {"quick"}) == "quick"
    monkeypatch.setattr(sync, "night", lambda now: True)
    assert sync.due(state, now + 60, interval, set()) == "full"
    store.atomic(config, {"agent": dict(section, hat_sync_minutes=120)})
    assert agent_settings.load(config).hat_sync_minutes == 120


def test_schedule_age_and_login_backoff(tmp_path, monkeypatch):
    kit(tmp_path)
    worker = service(tmp_path)
    now = time.time()
    monkeypatch.setattr(sync, "night", lambda now: True)
    assert sync.due({"success": now}, now, 7200, set()) == "full"
    assert sync.due({"success": now-7200}, now, 7200, set()) == "quick"
    assert sync.due({"success": now, "full": now}, now, 7200, set()) == ""
    def failed(_):
        raise sync.Problem(sync.ERRORS[77])
    monkeypatch.setattr(sync, "query", failed)
    worker.run("quick", {})
    worker.run("quick", store.status(tmp_path))
    state = store.status(tmp_path)
    assert sync.due(state, now, 7200, {"quick"}) == ""
    assert len(worker.replies) == 1 and "登录失效" in worker.reply("status")
    assert store.active_v2(tmp_path) == tmp_path


@pytest.mark.parametrize("phrase,action", [("帮我同步一下新品", "quick"), ("检查漏款", "full"),
                                          ("最近新品有哪些？", "recent"), ("重新识别", "again"), ("查看图库状态", "status")])
def test_owner_command_is_standalone(phrase, action):
    assert sync.command(phrase) == action and watch._is_approval_line(dict(kind="text", text=phrase))
    assert not sync.command("请发送" + phrase + "给客户")


def test_real_node_adapter_offline(tmp_path):
    node = shutil.which("node")
    if not node:
        pytest.skip("Node missing")
    (tmp_path / "src").mkdir()
    (tmp_path / "src/cli.mjs").write_text("""
export const COMMANDS = ['goods','goods-detail','shop-goods'].map(name => ({
  name, run:async ({client})=>{
    const route = name==='goods' ? 'erpGoods/queryErpSpuPageForDaren' :
      name==='goods-detail' ? 'erpGoods/queryErpItemDetailInfo' : 'shopManage/queryShopItemSpuListForDaren';
    const {data} = await client.post('/api/goods/'+route,{pageNum:1});
    if(name==='shop-goods') return {page:data};
    return name==='goods' ? {rows:[{styleCode:'H'}]} : {skus:[{itemCode:'I'}]};
  }
}));
export async function main([name,uid]){
  if(uid!=='--expect-uid=123') return 79;
  const client = {post:async(route,body)=>({data:route.includes('SpuPage') ? [{styleCode:'H',pic:'main'}] :
    route.includes('Detail') ? {itemSkuList:[{itemCode:'I',pic:'sku'}]} : body.pageNum})};
  console.log(JSON.stringify({rows:[],...await COMMANDS.find(c=>c.name===name).run({client})}));
  return 0;
}
""", encoding="utf-8")
    (tmp_path / "bin").mkdir()
    (tmp_path / "bin/jst.mjs").touch()
    cfg = dict(jst=str(tmp_path), node_bin=node, jst_expect_uid="123")
    settings = SimpleNamespace(home=tmp_path, config={"platforms": cfg})
    read = sync.query(settings)
    assert read("goods", "3")["rows"][0]["pic"] == "main"
    assert read("detail", "H")["skus"][0]["pic"] == "sku"
    assert read("TB", "17")["page"] == 17
    cfg["jst_expect_uid"] = "456"
    with pytest.raises(sync.Problem, match="账号不符"):
        sync.query(settings)("goods", 1)


def test_quick_rechecks_old_candidate_and_missing_picture_fails_closed(tmp_path):
    kit(tmp_path)
    items = api("goods", 1)["rows"]
    styles = [dict(style=i["styleCode"], name=i["name"], category="帽子", pic="main", created=i["created"]) for i in items]
    store.atomic(tmp_path / "styles.json", {"pages": {"1": styles}})
    store.atomic(tmp_path / "skus.json", {s["style"]: api_skus(s["style"]) for s in styles})
    requests = []

    def read(kind, arg):
        if kind == "goods":
            return dict(total=len(items), rows=items)
        requests.append(arg)
        return api(kind, arg)

    db = sqlite3.connect(":memory:")
    plan, _ = sync.collect(tmp_path, "quick", read, print, db, priority=["A72-M"])
    assert requests[0] == "A72" and len(requests) == 6
    assert "green" in plan["checks"] and plan["changed"]
    items[0]["pic"] = None
    with pytest.raises(sync.Problem, match="模特图"):
        sync.collect(tmp_path, "quick", read, print, db)
    db.close()


def api_skus(style):
    return [dict(code=style + "-M", spec="M", colour="白", pic="changed")]


def test_service_state_unchanged_and_silent(tmp_path, monkeypatch):
    kit(tmp_path)
    worker = service(tmp_path)
    worker.settings.hat_sync_gap_sec = 0
    monkeypatch.setattr(sync, "query", lambda _: api)

    def unchanged(root, python, plan, stop, progress):
        return dict(entries=111, encoded=0, pictured=103, reused=111, generation=root.name)

    monkeypatch.setattr(sync, "build", unchanged)
    worker.reply("quick")
    worker.run("quick", {})
    assert not worker.requests and not worker.replies
    assert "103/103" in worker.reply("status")
    assert "A72099" in worker.reply("recent")
    assert store.fresh_v2(tmp_path, tmp_path)
    worker.reply("full")
    worker.run("full", store.status(tmp_path))
    assert store.status(tmp_path)["full"] and not worker.requests


def test_owner_rerun_selects_only_own_prior_image(tmp_path, monkeypatch):
    got = []
    lines = [dict(id=i, kind="image", who="me" if i == 2 else "owner") for i in range(5)]
    lines[3]["kind"] = "text"
    fake = SimpleNamespace(settings=None, _admin_lines=lambda: lines, tell=lambda *v: got.append(v),
                           _fetch=lambda item: (str(item["id"]), None, "full"))
    monkeypatch.setattr(sync, "recognise", lambda s, pics: ("checked", pics))
    watch.Watcher._hat_command(fake, "again", lines[3])
    assert got == [("checked", ["1"])]
