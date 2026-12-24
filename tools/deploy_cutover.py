"""Phase 2. A separate, reboot-safe cutover journal. Never restore a database in place."""
from __future__ import annotations

import json
import math
import os
import socket
import tempfile
import time
from pathlib import Path

from src.agent.filelock import TryLock
from tools import agent_snapshot as snap, deploy_audit as audit, deploy_release as rel, snapshot_refs
from tools.deploy_apply import (digest, encoded, file_info, git, require, revision, validate_report, verify)
from tools.deploy_runtime import Runtime, ui_digest
from tools.deploy_prm import Controller, progressed

HEALTH_INTERVAL = 60
DESKTOP_WAIT = 180


def save(folder, name, data):
    """Publish a complete JSON file before performing the next irreversible operation."""
    payload = encoded({"payload": data, "sha256": rel.fingerprint(data)})
    with tempfile.NamedTemporaryFile(dir=folder, delete=False) as f:
        f.write(payload)
        f.flush()
        os.fsync(f.fileno())
    os.replace(f.name, folder / name)


def load(folder, name):
    data = json.loads(rel.local(folder / name).read_bytes())
    require(data["sha256"] == rel.fingerprint(data["payload"]), "本机切换记录损坏")
    return data["payload"]


def inspect_data(site, *, caught_up=False, waiting_since=None):
    data = audit.audit(Path(site["home"]), Path(site["relay_db"]), Path(site["gateway_config"]),
                       Path(site["assistant"]), gateway_root=Path(site["live_exe"]).parent,
                       local_env=Path(site["local_env"]) if site.get("local_env") else None, waiting_since=waiting_since)
    if caught_up:
        require(data["cursor"] == data["last"], "有未消费事件，待旧服务自然收尾")
    return data


def attachment_state(site):
    home = Path(site["home"])
    paths = snapshot_refs.roots(home)
    if site.get("assets"):
        paths["assets"] = Path(site["assets"])
    with snap.readonly(home / "agent/agent.db") as db:
        db.execute("BEGIN")
        result = snapshot_refs.scan(db, paths, snap.digest)
    summary = snapshot_refs.summary(result)
    require(summary["missing"] == 0, "存在未核实的附件")
    return summary["token"], {r["saved"]: r["sha256"] for r in result["entries"]}


def frozen(site):
    home, relay = Path(site["home"]), Path(site["relay_db"])
    refs, files = attachment_state(site)
    return dict(databases=audit.frozen(home, relay), refs=refs, attachments=rel.fingerprint(files),
                state={k: snap.digest(home / "agent" / k) for k in snap.STATE if (home / "agent" / k).exists()},
                ledger=rel.fingerprint(snap.inventory(home / "platform/ledger")),
                uploads=rel.fingerprint(snap.inventory(relay.with_name("agent_send_uploads"))))


def check_copy(site, folder, freeze):
    snap.verify(folder, full=True)
    point = json.loads((folder / "machine/point.json").read_bytes())
    require(point["databases"] == 6 and "retire_proposed" not in point, "快照必须完整且不迁移旧卡")
    require(audit.frozen(folder, folder / "gateway/relay.db") == freeze["databases"], "六库试还原数据不一致")
    require(snap.digest(folder / "machine/config.json") == snap.digest(Path(site["config"])), "配置与快照不一致")
    for name, expected in freeze["state"].items():
        require(snap.digest(folder / "agent" / name) == expected, "状态与快照不一致")
    require(rel.fingerprint(snap.inventory(folder / "platform/ledger")) == freeze["ledger"]
            and rel.fingerprint(snap.inventory(folder / "gateway/agent_send_uploads")) == freeze["uploads"],
            "执行账或上传内容漂移")
    refs, files = attachment_state(site)
    require(refs == freeze["refs"] and all(snap.digest(folder / "agent" / name) == sha for name, sha in files.items()),
            "快照附件不一致")


def backup(site, folder, freeze):
    source, review = folder / "snapshot", folder / "review"
    home = Path(site["home"])
    snap.snapshot(home, source, workspace=Path(site["workspace"]),
                  assets=Path(site["assets"]) if site.get("assets") else None,
                  sheets=Path(site["sheets"]), relay_db=Path(site["relay_db"]))
    snap.restore(source, review, full=True)
    sha = snap.digest(source / "manifest.json")
    require(sha == snap.digest(review / "manifest.json"), "隔离试还原清单不一致")
    check_copy(site, review, freeze)
    require(frozen(site) == freeze, "快照或试还原期间有新写入")
    return sha


def desktop(wait_for, message):
    # No UI automation or process killing. Only needed for a coordinated EXE replacement.
    print(message, flush=True)
    end = time.monotonic() + DESKTOP_WAIT
    while True:
        try:
            if wait_for():
                return
        except (OSError, ValueError):
            pass
        require(time.monotonic() < end, "桌面人工交接超时，停止后续操作")
        time.sleep(1)


def manual_launch(site):
    launcher = Path(site["live_exe"]).parent / "data/launcher.json"
    require(json.loads(launcher.read_text("utf-8-sig")).get("auto_start_agent") is False,
            "整套更换 EXE 须先核实已关闭助手随桌面自动启动，工具不会代改设置")


def passive(runtime):
    s = runtime.inspect()
    return not s["gateway"] and not s["agent"]


class Deployment:
    def __init__(self, args):
        self.args = args
        self.site = rel.site_for(args)
        self.repo = Path(self.site["repo"])
        self.folder = rel.local(args.state_dir, exists=False)
        self.package = args.manifest.resolve(strict=True).parent
        rel.isolate(self.site, self.folder, self.package)
        raw = args.manifest.read_bytes()
        require(digest(raw) == args.manifest_sha256, "交接单摘要不符")
        self.m = m = json.loads(raw)
        require(m["host"].casefold() == socket.gethostname().casefold(), "设备名不符")
        require(m["scope"] in ("worker", "full"), "范围不明")
        self.full = m["scope"] == "full"
        if self.full:
            require(m.get("desktop"), "整套切换缺少同版已验 EXE，仅可隔离验收")
            manual_launch(self.site)
        pinned = m["expected_live_exe_sha256"] if args.command == "cutover" else file_info(Path(self.site["live_exe"]))["sha256"]
        self.runtime = Runtime(dict(self.site, expected_live_exe_sha256=pinned))
        self.prm = Controller(self.site, m, self.save_prm) if "prm_python" in self.site else None
        self.runtime.prm = self.prm
        self.key = dict(manifest=args.manifest_sha256, host=socket.gethostname(),
                        site=rel.fingerprint(self.site), folder=str(self.folder))
        self.started = time.monotonic()
        self.stopped_at = None
        self.offline = False

    def mark(self, step, **fields):
        self.journal.update(fields, step=step)
        save(self.folder, "deployment.json", self.journal)
        print("部署进度", step, flush=True)

    def save_prm(self, state):
        self.mark(self.journal.get("step", "stopping"), prm=state)

    def compare(self, before, after, **kwargs):
        return audit.compare(before, after, allow_prm_polls=self.prm is not None, **kwargs)

    def stable(self):
        require(rel.configuration(self.site) == self.journal["configuration"], "配置或启动来源变化")

    def identity(self, health, *, original=False):
        before, now = self.journal["identity"], health["identity"]
        keys = ("source_sha256", "paths_sha256", "port", "relay_port")
        require(all(now[k] == before[k] for k in keys), "账号、事件源、端口或启动路径变化")
        if not self.full:
            require(now == before, "原桌面实例发生变化")
        expected = self.journal["original" if original else "candidate"]
        require(now["exe_sha256"] == expected["exe"]["sha256"], "实际运行 EXE 不符")
        ui = before["ui_sha256"] if original or not self.full else ui_digest(self.folder / "candidate")
        require(now["ui_sha256"] == ui, "实际加载 UI 不符")

    def stop(self, status):
        if self.prm:
            self.stable()
            self.prm.pause(status)
            self.stable()
            # A final long poll can complete before the worker releases its lock.
            # Re-check the receipts and the original instance before stopping the desktop.
            if status and status["agent"]:
                live = self.runtime.healthy()
                require(live["identity"] == status["identity"] and live["pid"] == status["pid"]
                        and live["instance"] == status["instance"] and live["idle"], "PRM 交接期间原助手变化")
                drained = inspect_data(self.site, caught_up=True)
                if self.args.command == "cutover":
                    self.compare(self.journal["baseline"], drained)
        self.stopped_at = time.monotonic()
        if not status:
            return
        if status["agent"] or status["gateway"]:
            self.mark(self.journal.get("step", "stopping"), stop_started=time.time())
        if status["agent"]:
            self.runtime.stop_agent()
        if status["gateway"]:
            inspect_data(self.site, caught_up=True)
            self.runtime.stop_gateway()
        self.runtime.stopped()
        self.stable()

    def offline_desktop(self):
        if self.full and not self.offline:
            desktop(self.runtime.offline, "助手与网关已停。请正常退出已核实的原桌面，不要强杀进程。")
            self.offline = True

    def frozen_guard(self, token):
        self.stable()
        if self.offline:
            require(self.runtime.offline(), "桌面未退出")
        else:
            self.runtime.stopped()
        require(frozen(self.site) == token, "冻结后状态漂移，重新核验")

    def takeover(self, branch, data, *, original, case, token=None):
        commit = self.m["base" if original else "target"]
        expected = self.journal["original" if original else "candidate"]
        self.stable()
        rel.checkout(self.site, branch, commit)
        require(rel.surface(self.site) == expected, "版本未成套")
        if self.offline:
            self.runtime = Runtime(dict(self.site, expected_live_exe_sha256=expected["exe"]["sha256"]))
            self.runtime.prm = self.prm
            desktop(lambda: passive(self.runtime), "程序成套复核通过。请从原位置打开桌面一次，保持助手和网关停止。")
            self.offline = False
        status = self.runtime.inspect()
        self.identity(status, original=original)
        if not status["gateway"]:
            require(not status["agent"], "助手在网关前启动")
            if token:
                self.frozen_guard(token)
            status = self.runtime.start_gateway()
        self.identity(status, original=original)
        rel.check_setup(self.site, self.repo)
        if self.prm:
            self.stable()
            self.prm.resume(status)
        observed = inspect_data(self.site)
        if original and case == "A":
            for ident, op in self.journal.get("waiting_prm", {}).items():
                require(observed.get("prm_poll_ops", {}).get(ident) == op, "暂停期间新到的 PRM 轮询未按原单核清")
        compare = self.compare(data, observed)
        if not status["agent"]:
            self.stable()
            self.runtime.start_agent()
        points = []
        for idx in range(2):
            if idx:
                time.sleep(HEALTH_INTERVAL)
            status = self.runtime.healthy()
            stamp = time.monotonic()
            self.identity(status, original=original)
            self.stable()
            require(status["version"] == commit[:7], "运行助手版本错误")
            require(rel.surface(self.site) == expected, "接管后程序漂移")
            rel.checkout(self.site, branch, commit)
            attachment_state(self.site)
            observed = inspect_data(self.site, caught_up=bool(idx))
            compare = self.compare(data, observed)
            if idx:
                first = points[0]
                require(stamp - first["at"] >= HEALTH_INTERVAL and status["pid"] == first["pid"]
                        and status["identity"] == first["identity"] and status["instance"] == first["instance"]
                        and status["heartbeat"] > first["heartbeat"] and status["poll"] > first["poll"],
                        "接管实例变化或心跳、轮询未推进")
                if self.prm:
                    progressed(first["prm"], status["prm"])
                self.compare(first_data, observed)
            else:
                first_data = observed
                if self.stopped_at is not None:
                    down = round(stamp - self.stopped_at, 3)
                elif "stop_started" in self.journal:
                    down = round(time.time() - self.journal["stop_started"], 3)
                else:
                    down = None
            points.append(dict(status, at=stamp, utc=time.time()))
        result = dict(ok=True, case=case, commit=commit, branch=branch, changes=compare,
                      operator_seconds=self.args.operator_seconds, verify_seconds=self.journal["verify_seconds"],
                      stop_to_first_health_seconds=down, health_gap_seconds=round(points[1]["at"] - points[0]["at"], 3),
                      restore_seconds=round(time.monotonic()-self.started, 3) if original else None)
        if self.prm:
            state = self.journal["prm"]
            result["prm"] = dict(restored=True, polling_advanced=True, pid=points[-1]["prm"]["pid"],
                                 pause_seconds=round(state["resumed"] - state["requested"], 3)
                                 if state.get("resumed") and state.get("requested") else None)
        self.mark("restored" if original else "installed", result=result, health=points)
        return result

    def cutover(self):
        a, m = self.args, self.m
        a.check_report = a.check_report or self.package / "verify-report.json"
        report = verify(a)
        require(report["identity"].get("site") == rel.binding(a), "须用 --site 重新隔离验收")
        first = self.runtime.healthy()
        require(first["idle"] and first["version"] == m["base"][:7]
                and first["identity"]["exe_sha256"] == m["expected_live_exe_sha256"],
                "原实例版本与清单不符")
        baseline = inspect_data(self.site, caught_up=True)
        attachment_state(self.site)
        managed = self.prm.preflight() if self.prm else None
        if not a.confirm_cutover:
            return dict(ok=True, preflight_only=True, summary=baseline["summary"], verify_seconds=report["seconds"],
                        prm=managed)
        self.folder.mkdir(mode=0o700)
        old, new = rel.prepare(self.site, m, self.folder, self.package, a.asset_cache)
        self.journal = dict(key=self.key, identity=first["identity"], configuration=report["identity"]["site"]["settings"],
                            original=old, candidate=new, verify_seconds=report["seconds"], baseline=baseline)
        # The first check did not grant indefinite authority. Revalidate the original report immediately before stop.
        require(verify(a) == report and old == rel.surface(self.site), "停写前现场或报告变化")
        status = self.runtime.healthy()
        require(status["idle"] and first["pid"] == status["pid"] and first["instance"] == status["instance"],
                "原助手已变化或仍有在途任务")
        self.identity(status, original=True)
        pre = inspect_data(self.site, caught_up=True)
        self.compare(baseline, pre)
        self.journal["baseline"] = pre
        self.stop(status)
        self.offline_desktop()
        stopped = inspect_data(self.site, caught_up=True)
        self.compare(pre, stopped)
        token = frozen(self.site)
        self.mark("snapshot", baseline=stopped, freeze=token)
        sha = backup(self.site, self.folder, token)
        self.mark("prepared", snapshot_sha256=sha)
        rel.verify_backup(self.site, self.folder, old)
        require(rel.surface(self.site) == old, "切换前原程序有变动")
        self.frozen_guard(token)
        validate_report(report, report["identity"], time.time())
        rel.checkout(self.site, m["branch"], m["base"])
        git(self.repo, "merge", "--ff-only", "--no-overwrite-ignore", m["target"])
        require(rel.checkout(self.site, m["branch"], m["target"]) == m["tree"], "安装树不一致")
        self.mark("advanced")
        if self.full:
            self.frozen_guard(token)
            rel.install_assets(self.site, self.folder, old, new, restore=False)
        self.frozen_guard(token)
        self.mark("starting")
        return self.takeover(m["branch"], stopped, original=False, case="cutover", token=token)

    def check_snapshot(self, root, sha):
        for name in ("snapshot", "review"):
            directory = rel.local(root / name)
            require(snap.digest(directory / "manifest.json") == sha, "快照清单已变")
            snap.verify(directory, full=True)

    def increment(self, token):
        """First call only captures evidence. Reusing an approval after any drift is impossible."""
        saved = self.journal.get("increment")
        if not saved or saved["freeze"] != token:
            path = Path(tempfile.mkdtemp(prefix="increment-", dir=self.folder))
            sha = backup(self.site, path, token)
            proof = rel.fingerprint([self.key, self.journal["snapshot_sha256"], token, sha, path.name])
            sends = inspect_data(self.site)["records"]["sends"]
            added = sorted(sends.keys() - self.journal["baseline"]["records"]["sends"].keys())
            self.mark("review-increment", increment=dict(name=path.name, freeze=token, sha256=sha, proof=proof,
                                                        new_send_ids_sha256=added))
            raise ValueError("态 C 已停写并留存增量。请隔离核对旧版兼容性及新增回执，再确认 " + proof)
        path = rel.local(self.folder / checked_increment(saved["name"]))
        proof = rel.fingerprint([self.key, self.journal["snapshot_sha256"], token, saved["sha256"], path.name])
        require(saved["proof"] == proof == self.args.accept_compatibility, "态 C 需要本次增量兼容确认 " + proof)
        self.check_snapshot(path, saved["sha256"])
        check_copy(self.site, path / "review", token)

    def restore(self):
        self.journal = j = load(self.folder, "deployment.json")
        require(j["key"] == self.key, "切换记录不属于此设备、配置或版本")
        require(("prm" in j) == bool(self.prm), "PRM 交接范围与原记录不符")
        if self.prm:
            self.prm.bind(j["prm"])
        self.stable()
        m = self.m
        recovery = "webot-restore-" + m["base"][:7] + "-" + rel.fingerprint(self.key)[:8]
        head = revision(self.repo, "HEAD")
        require(head in (m["base"], m["target"]), "当前提交不属于本次切换")
        early = head == m["base"] and j["step"] in ("stopping", "snapshot", "prepared")
        branch = m["branch"] if early or head == m["target"] else recovery
        if j["step"] == "restored":
            branch = j["result"]["branch"]
            rel.checkout(self.site, branch, m["base"])
            require(rel.surface(self.site) == j["original"], "已恢复的程序有变化")
            self.identity(self.runtime.healthy(), original=True)
            return dict(j["result"], already_restored=True)
        rel.checkout(self.site, branch, head)
        rel.verify_backup(self.site, self.folder, j["original"])
        files = rel.surface(self.site)
        old = files == j["original"]
        if early or not self.full:
            require(old, "原版外部资源已变化")
        else:
            require(files["exe"] in (j["original"]["exe"], j["candidate"]["exe"])
                    and all(v in (None, j["original"]["trees"][k], j["candidate"]["trees"][k])
                            for k, v in files["trees"].items()), "发现未知程序版本")
        if not early:
            self.check_snapshot(self.folder, j["snapshot_sha256"])
        try:
            status = self.runtime.inspect()
        except (ValueError, OSError):
            if not self.full or not self.runtime.offline():
                raise
            self.offline = True
            status = None
        if status:
            self.identity(status, original=old)
            require(status["idle"] and (not status["agent"] or status["version"] == head[:7]),
                    "存在在途任务或助手版本不匹配")
        baseline = j["baseline"]
        # Never permit outstanding work at freeze. A restore of the unchanged original program
        # can bring back its own consumer for strictly identified, never-claimed periodic polls.
        waiting = (j["prm"].get("requested") if early and self.prm and j["prm"].get("phase") == "held"
                   and status and not status.get("prm") else None)
        current = inspect_data(self.site, waiting_since=waiting)
        if not self.args.confirm_restore:
            return dict(ok=True, preflight_only=True, step=j["step"], commit=head, summary=current["summary"],
                        case="A" if early else "B/C 待停写核对", compatibility=j.get("increment", {}).get("proof"))
        if early:
            self.compare(baseline, current)
            if self.prm and not (status and status.get("prm")):
                self.prm.pause(status)
                if current.get("waiting_prm"):
                    self.mark(j["step"], waiting_prm=current["waiting_prm"])
            return self.takeover(branch, baseline, original=True, case="A")
        if self.prm or (status and (status["agent"] or status["gateway"])):
            self.stop(status)
        if status:
            self.offline_desktop()
        token = frozen(self.site)
        if token == j["freeze"]:
            require("increment" not in j, "已记录的增量消失，须排查数据来源")
            check_copy(self.site, self.folder / "review", token)
            case = "B"
        else:
            self.increment(token)
            case = "C"
        current = inspect_data(self.site)
        reviewed = self.args.reviewed_send if case == "C" else ()
        changes = self.compare(baseline, current, reviewed_sends=reviewed)
        self.mark("recovering", case=case, reviewed=changes)
        self.frozen_guard(token)
        rel.restore_branch(self.site, m, recovery)
        if self.full:
            self.frozen_guard(token)
            rel.install_assets(self.site, self.folder, j["original"], j["candidate"], restore=True)
        self.frozen_guard(token)
        return self.takeover(recovery, current, original=True, case=case, token=token)


def checked_increment(name):
    require(name.startswith("increment-") and Path(name).name == name, "增量目录名错误")
    return name


def run(args):
    require(args.operator_seconds is None or math.isfinite(args.operator_seconds) and args.operator_seconds >= 0,
            "人工操作秒数错误")
    require(not args.accept_compatibility or args.confirm_restore, "增量确认仅用于确认恢复")
    dep = Deployment(args)
    operation = dep.cutover if args.command == "cutover" else dep.restore
    if not (args.confirm_cutover or args.confirm_restore):
        return operation()
    lock = TryLock(rel.local(Path(dep.site["home"]) / "agent/deploy.lock", exists=False))
    require(lock.acquire(), "另一部署操作仍在进行")
    try:
        return operation()
    finally:
        try:
            if dep.prm:
                dep.prm.close()
        finally:
            lock.release()
