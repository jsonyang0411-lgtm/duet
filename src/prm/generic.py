"""万能工具 (2026-12-03): the draft model reads platform facts itself and proposes ONE platform write itself.

The owner: 「重点是要让他真正地灵活判断，能用什么工具直接去用，不要被我们的自动化流程给限死」.  Every fixed action of
platforms.py takes its inputs from one fixed source; a reasonable case outside that shape was refused (2026-12-03: a
creator who bought a hat herself asked for a 小红书 口令; the operator made the plan by hand from the CLI).  This module is
the general capability, in two parts with a switch each (both off by default; off, nothing here is used anywhere):

Part A, reads (worker only: config.json ``platforms.generic.reads``): curated READ VIEWS (``VIEWS``), each a fixed CLI
command, the arguments it takes with a named check each, and a projection of the answer's SAFE fields (no phone, ID
card, address or receiver; a phone anywhere else a fixed token; a 口令 〈口令〉; other creators' rows out where the view
is about her; ANSWER_CHARS at most).  tools/claude_relay/platform_read.py serves them to the drafting model as two MCP
tools; a budget per job and in ten minutes; exit 76 / 77 / 79 stops every read of the job; a provenance log per job
(0600: the argv and the ids each answer held).  Any draft whose job read carries ``hold`` (never sent by itself).

Part B, the write ``cli.run`` (bot ``PRM_PLATFORM_GENERIC`` + worker ``platforms.generic.families``): an action
``{"action": "cli.run", "family", "argv", "then", "about"}`` held to a FAMILY (``FAMILIES``): the CLI and command path,
fixed flags, the flags allowed (a named check each), required and forbidden ones, identity flags the worker appends, the
creator ids (provenance), the product ids (catalogue + 独享款), guard reads, the preview and result adapters, read-back
recipes.  Limits are checked twice (the flags, and the body the preview would write: both must agree), the preview's
digest of that body is what the approval holds (drift at execution: NOT_RUN), a write runs once per approval (the
ledger), only after the owner's 「执行」.

Standard library only, Python 3.9: platforms.py loads it (``platforms.generic``) both in the bot and, by path, in the
worker and the read server; ``P`` is that platforms module (set by it).
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import time
from decimal import Decimal
from pathlib import Path
from typing import Optional

P = None            # the platforms module that loaded this one (platforms.py sets it)

CLI_RUN = "cli.run"
FEATURE = f"{CLI_RUN}:1"
FAMILIES = ("xhs.plan_create", "xhs.plan_item_add", "dy.designated")
SERVER = "platform"                          # the MCP server's name in --mcp-config: its tools are mcp__platform__*
READ_TOOL, HELP_TOOL = "platform_read", "platform_help"
TOOL_NAMES = (f"mcp__{SERVER}__{READ_TOOL}", f"mcp__{SERVER}__{HELP_TOOL}")
READ_ENV = "PRM_PLATFORM_READ"               # set ("1") for the guard hook of a draft whose job may read
LABEL = "平台操作（万能工具 cli.run）"


def family_feature(family: str) -> str:
    """What the bot announces of one family it knows (GET /relay/health ``features``)."""
    return f"{CLI_RUN}/{family}:1"


def features(families=FAMILIES) -> list:
    return [FEATURE, *(family_feature(f) for f in families)]


# ── the worker's switch: config.json platforms.generic ──────────────────────────────────────────────────────────

READS_PER_JOB = 8
READ_TIMEOUT_SEC = 90.0
READS_PER_10MIN = 12
COOLDOWN_SEC = 3600                          # a CLI that answered 76 / 77 / 79 is not read again for this long (any job)
DEADLINE_MARGIN_SEC = 90                     # the reads end this long before the drafting job's own timeout
READ_LOCK_WAIT_SEC = 60.0
ANSWER_CHARS = 7000
READ_KEEP_DAYS = 7
HELP_TIMEOUT_SEC = 20.0


def settings_of(settings: dict) -> dict:
    """config.json's ``platforms.generic`` checked: ``{"reads": bool, "families": tuple, "reads_per_10min": int,
    "problems": [one line per wrong value, naming its key, never its value]}``.  Missing, empty, or wrong: off."""
    plats = settings.get("platforms") if isinstance(settings, dict) and isinstance(settings.get("platforms"), dict) else {}
    raw = plats.get("generic")
    out = {"reads": False, "families": (), "reads_per_10min": READS_PER_10MIN, "problems": []}
    if raw is None or raw == {} or raw == "":
        return out
    if not isinstance(raw, dict):
        out["problems"].append("platforms.generic is not an object ({reads, families}): off")
        return out
    reads = raw.get("reads")
    if reads is True:
        out["reads"] = True
    elif reads not in (None, False):
        out["problems"].append("platforms.generic.reads is not true or false: reads off")
    fams = raw.get("families")
    if isinstance(fams, list) and all(isinstance(f, str) for f in fams):
        known = [f for f in FAMILIES if f in fams]
        if len(set(fams)) != len(known):
            out["problems"].append("platforms.generic.families names a family this worker does not know: those are left out")
        out["families"] = tuple(known)
    elif fams not in (None, []):
        out["problems"].append("platforms.generic.families is not a list of family names: no family")
    rate = raw.get("reads_per_10min")
    if isinstance(rate, int) and not isinstance(rate, bool) and 1 <= rate <= 200:
        out["reads_per_10min"] = rate
    elif rate is not None:
        out["problems"].append("platforms.generic.reads_per_10min is not a whole number 1-200: the default is used")
    for key in raw:
        if key not in ("reads", "families", "reads_per_10min"):
            out["problems"].append(f"platforms.generic.{str(key)[:30]} is not a key it takes: left out")
    return out


def check_line(gen: dict) -> str:
    """``--check``'s line of the switch."""
    fams = ", ".join(gen.get("families") or ()) or "none"
    return (f"platform generic (platforms.generic): reads {'on' if gen.get('reads') else 'off'}; families: {fams}; "
            f"read budget {READS_PER_JOB} a job, {int(READ_TIMEOUT_SEC)} s each, {gen.get('reads_per_10min')} in 10 min; "
            "identity flags: jst --expect-uid, dy --expect-shop-id, xhs has none (its CLI takes no identity flag)")


# ── small checks (named validators) ─────────────────────────────────────────────────────────────────────────────────

_FLAG = re.compile(r"^--([a-z][a-z0-9-]*)(?:=(.*))?$", re.S)
_ANY_CONTROL = re.compile("[\x00-\x1f\x7f-\x9f  ]")
_RATE_DY = re.compile(r"^[1-9][0-9]?$")
_ITEM_RATE = re.compile(r"^([0-9A-Za-z]{24}):([0-9]+(?:\.[0-9]+)?)$")
GLOBAL_FORBIDDEN = ("--execute", "--out", "--raw", "--session-file", "--transport", "--http-acceptance", "--no-sign",
                    "--agreement", "--spec", "--body-file", "--pages", "--all")


def _err(code: str, text: str):
    return P.ActionError(code, text)


def _one_line(value, what: str, limit: int) -> str:
    if not isinstance(value, str):
        raise _err("bad_value", f"{what}要是文字")
    text = value.strip()
    if not text or _ANY_CONTROL.search(text) or text.startswith("-") or P._u16(text) > limit:
        raise _err("bad_value", f"{what}要是 1–{limit} 个字的一行字（不能有控制字符、不能以 - 开头）")
    return text


def v_plan_name(value, ctx) -> dict:
    return {"name": _one_line(value, "计划名（--name）", P.PLAN_NAME_MAX)}


def v_buyer(value, ctx) -> dict:
    text = str(value or "").strip()
    if not P._HEX24.match(text):
        raise _err("bad_buyer", "--buyer-id 要是一位买手的 24 位 userId（只能一个；先用 xhs.find_buyer 查到她）")
    return {"buyer_id": text}


def v_group(value, ctx) -> dict:
    text = str(value or "").strip()
    if not P._HEX24.match(text):
        raise _err("bad_group", "--group-id 要是 24 位的计划 ID（先用 xhs.plans 查她的计划）")
    return {"group_id": text}


def _rate_ok(rate: Decimal, ctx, what: str) -> None:
    lim = P._limits(ctx.get("limits"))
    if not (Decimal(0) < rate <= Decimal(P.COMMISSION_CAP)) or rate > Decimal(str(lim["max_commission_rate"])):
        raise _err("over_limit", f"{what}要大于 0、最多 {P._plain(Decimal(str(lim['max_commission_rate'])))}%，收到 {P._plain(rate)}")


def v_items(value, ctx) -> dict:
    text = str(value or "").strip()
    parts = [p.strip() for p in text.split(",")] if text else []
    if not parts or len(parts) > P.PLAN_ITEMS_MAX:
        raise _err("bad_items", f"--item 要写 1–{P.PLAN_ITEMS_MAX} 个「商品ID:佣金」，逗号隔开")
    items, seen = [], set()
    for part in parts:
        m = _ITEM_RATE.match(part)
        if not m:
            raise _err("bad_items", f"--item 的一项不是「24 位商品ID:佣金」：{part[:40]}（佣金只写一个数，不写 n/m）")
        item = m.group(1)
        rate = P._decimal(m.group(2), "bad_rate", "佣金率", 1)
        _rate_ok(rate, ctx, f"商品 {item[-4:]} 的佣金率")
        if item in seen:
            raise _err("bad_items", f"商品 {item[-4:]} 写了两次")
        seen.add(item)
        if ctx.get("catalog") is not None and P.catalog_item(ctx["catalog"], "xhs", item) is None:
            raise _err("not_in_catalog", f"商品 {item} 不在小红书的商品目录里（kb/products.md）")
        items.append({"item_id": item, "rate": P._plain(rate)})
    return {"items": items}


def v_dy_item(value, ctx) -> dict:
    text = str(value or "").strip()
    if not P._DIGITS.match(text):
        raise _err("bad_item", "--id 要是一个抖店商品 ID（一串数字，只能一个）")
    if ctx.get("catalog") is not None and P.catalog_item(ctx["catalog"], "dy", text) is None:
        raise _err("not_in_catalog", f"商品 {text} 不在抖音的商品目录里（kb/products.md）")
    return {"items": [{"item_id": text}]}


def v_uid(value, ctx) -> dict:
    text = str(value or "").strip()
    if not P._DIGITS.match(text):
        raise _err("bad_uid", "--uid 要是一位达人的抖音 UID（一串数字，只能一个）")
    return {"uid": text}


def v_dy_rate(value, ctx) -> dict:
    text = str(value or "").strip()
    if "/" in text:
        raise _err("bad_rate", "--to 只能是一个整数百分比：双佣金（n/m）这里不做")
    if not _RATE_DY.match(text):
        raise _err("bad_rate", "--to 要是整数百分比（1 到上限），不带小数和 %")
    _rate_ok(Decimal(text), ctx, "佣金率（--to）")
    return {"rate": text}


def v_flag(value, ctx) -> dict:
    return {}


# ── the families (Part B) ───────────────────────────────────────────────────────────────────────────────────────────

RECIPES = {"xhs.plan_code": "读回这个计划的口令（只读）"}

FAMILY_TABLE = {
    "xhs.plan_create": {
        "cli": "xhs", "command": ("direct-plan", "--action=create"), "fixed": (),
        "allowed": {"--name": v_plan_name, "--buyer-id": v_buyer, "--item": v_items, "--long-term": v_flag},
        "booleans": ("--long-term",),
        "required": ("--name", "--buyer-id", "--item", "--long-term"),
        "forbidden": ("--start", "--end", "--group-id", "--action"),
        "creators": ("--buyer-id",), "canonical": "xhs.direct_plan", "recipes": ("xhs.plan_code",),
        "label": "小红书 · 新建定向计划（专属佣金，口令就是它的邀请码）",
        "risk": "她（买手）看得到，对店铺有约束力：她带来的每一单都按这个佣金结算",
        "undo": "撤不回：只能在千帆把计划停掉，停掉以后不能恢复",
    },
    "xhs.plan_item_add": {
        "cli": "xhs", "command": ("direct-plan", "--action=item-add"), "fixed": (),
        "allowed": {"--group-id": v_group, "--item": v_items},
        "booleans": (),
        "required": ("--group-id", "--item"),
        "forbidden": ("--name", "--buyer-id", "--long-term", "--start", "--end", "--action"),
        "creators": (), "canonical": "xhs.direct_plan", "recipes": ("xhs.plan_code",),
        "label": "小红书 · 往她在跑的定向计划里加商品",
        "risk": "她看得到，加进去的商品按这个佣金结算",
        "undo": "要撤只能在千帆把这几款从计划里移除",
    },
    "dy.designated": {
        "cli": "dy", "command": ("buyin", "promotion-strategy-create-designated"), "fixed": ("--end=long",),
        "allowed": {"--id": v_dy_item, "--uid": v_uid, "--to": v_dy_rate},
        "booleans": (),
        "required": ("--id", "--uid", "--to"),
        "forbidden": ("--ladder-bar", "--ladder-to", "--ad-requirement", "--platform", "--end", "--agreement",
                      "--no-open"),
        "creators": ("--uid",), "canonical": "dy.designated_commission", "recipes": (),
        "label": "抖音百应 · 指定达人专属佣金",
        "risk": "只对这位达人生效（页面说提交后次日 0 点生效），长期有效",
        "undo": "撤不回：只能在百应关闭或删除这条策略",
    },
}
QUIET_FAMILIES = ("dy.designated",)           # its reply may be empty (as dy.designated_commission's)
SCHEMA_EXTRA = {
    "family": {"type": "string"},
    "argv": {"type": "array", "items": {"type": "string"}},
    "then": {"type": "array", "items": {"type": "object", "properties": {"read": {"type": "string"}},
                                        "required": ["read"], "additionalProperties": False}},
    "about": {"type": "string"},
}
ABOUT_MAX = 80
ARGV_MAX = 12


def action_schema(base: dict, families) -> dict:
    """``base`` (platforms.ACTION_SCHEMA) with ``cli.run`` and its fields (``families`` the ones on): only for a draft
    whose worker has families and whose bot announces FEATURE."""
    props = dict(base["properties"])
    props["action"] = {"type": "string", "enum": [*props["action"]["enum"], CLI_RUN]}
    for key, value in SCHEMA_EXTRA.items():
        props[key] = value
    props["family"] = {"type": "string", "enum": [f for f in FAMILIES if f in families]}
    props["then"] = {"type": "array", "items": {"type": "object", "properties": {
        "read": {"type": "string", "enum": list(RECIPES)}}, "required": ["read"], "additionalProperties": False}}
    return {**base, "properties": props}


def _parse_argv(argv, spec: dict) -> dict:
    """``{flag: value}`` of ``argv`` (a list of ``--name=value`` / a boolean ``--name``), every rule of the family's: one
    write per action (the command path is the family's, never in ``argv``)."""
    if not isinstance(argv, list) or not argv or len(argv) > ARGV_MAX:
        raise _err("bad_argv", f"argv 要是 1–{ARGV_MAX} 个参数的列表（每个是「--名字=值」，不是一整行命令）")
    flags: dict = {}
    for arg in argv:
        if not isinstance(arg, str) or len(arg) > 2000:
            raise _err("bad_argv", "argv 的每一项要是文字")
        if _ANY_CONTROL.search(arg):
            raise _err("bad_argv", "argv 里不能有换行、控制字符")
        m = _FLAG.match(arg)
        if not m:
            raise _err("bad_argv", f"「{arg[:30]}」不是「--名字=值」：位置参数、别的横线（—、－）都不行")
        flag, value = "--" + m.group(1), m.group(2)
        if flag in GLOBAL_FORBIDDEN or flag.startswith("--expect-") or flag in spec["forbidden"]:
            raise _err("forbidden_flag", f"{flag} 不能用（系统自己加、或者这一类不做）")
        if flag not in spec["allowed"]:
            raise _err("unknown_flag", f"{flag} 不是这一类能用的参数（能用：{'、'.join(spec['allowed'])}）")
        if flag in flags:
            raise _err("repeated_flag", f"{flag} 写了两次")
        if flag in spec["booleans"]:
            if value is not None:
                raise _err("bad_argv", f"{flag} 不带值")
        elif value is None or not value.strip():
            raise _err("bad_argv", f"{flag} 要写成「{flag}=值」")
        flags[flag] = value
    missing = [f for f in spec["required"] if f not in flags]
    if missing:
        raise _err("missing_flag", f"缺少参数：{'、'.join(missing)}")
    return flags


def parsed(action: dict, *, catalog=None, limits=None) -> dict:
    """What the family's checks read of a checked action's argv: ``name``, ``buyer_id``, ``group_id``, ``items``
    ([{item_id, rate}]), ``uid``, ``rate``."""
    spec = FAMILY_TABLE[action["family"]]
    flags = _parse_argv(action["argv"], spec)
    ctx = {"catalog": catalog, "limits": limits}
    out: dict = {}
    for flag, value in flags.items():
        out.update(spec["allowed"][flag](value, ctx))
    if action["family"] == "dy.designated":
        out["items"] = [{**i, "rate": out.get("rate")} for i in out.get("items") or []]
    return out


def check_run(raw: dict, *, catalog=None, limits=None, families=()) -> dict:
    """The ``cli.run`` action as it will be run (``platforms.check_action``'s for this name, only with ``families``):
    the family on, its argv held to every rule of it, ``then`` the family's recipes, ``about`` one line."""
    allowed = {"action", "family", "argv", "then", "about", "note"}
    extra = sorted(k for k in raw if k not in allowed)
    if extra:
        raise _err("extra_param", f"{CLI_RUN} 不接受这些参数：{'、'.join(map(str, extra))}")
    family = raw.get("family")
    if family not in FAMILY_TABLE or family not in tuple(families or ()):
        raise _err("unknown_family", f"不认识（或这台电脑没开）的 {CLI_RUN} 类别：{str(family)[:40]}")
    spec = FAMILY_TABLE[family]
    out = {"action": CLI_RUN, "family": family, "argv": list(raw.get("argv") or [])}
    parsed(out if isinstance(raw.get("argv"), list) else {**out, "argv": raw.get("argv")}, catalog=catalog, limits=limits)
    then = raw.get("then") or []
    if not isinstance(then, list) or len(then) > 2:
        raise _err("bad_then", "then 要是读回步骤的列表（最多 2 个）")
    reads = []
    for entry in then:
        if not isinstance(entry, dict) or set(entry) != {"read"} or entry.get("read") not in spec["recipes"]:
            raise _err("bad_then", f"then 只能是这一类的读回：{'、'.join(spec['recipes']) or '（没有）'}")
        if entry["read"] in reads:
            raise _err("bad_then", "then 的读回写了两次")
        reads.append(entry["read"])
    out["then"] = [{"read": r} for r in reads]
    out["about"] = mask_text(_one_line(raw.get("about"), "about（一句话说要做什么）", ABOUT_MAX))
    return P._with_note(out, raw)


def recipes_of(action: dict) -> list:
    return [t["read"] for t in action.get("then") or [] if isinstance(t, dict)]


def check_plan(action: dict, plan) -> dict:
    """What an approval of a ``cli.run`` runs (the preview's ``run``): the steps, its ONE command (``argv`` exactly the
    action's), the digest of what it would write, its read-backs (⊆ ``then``), where each creator id came from."""
    if not isinstance(plan, dict):
        raise _err("bad_plan", "批准里没有执行步骤")
    recipes = recipes_of(action)
    steps = list(plan.get("steps") or ())
    if steps != (["write", "readback"] if recipes else ["write"]):
        raise _err("bad_plan", f"{CLI_RUN} 不能这样执行：{'、'.join(map(str, steps))}")
    spec = FAMILY_TABLE[action["family"]]
    commands = plan.get("commands")
    if (not isinstance(commands, list) or len(commands) != 1 or not isinstance(commands[0], dict)
            or commands[0].get("cli") != spec["cli"] or commands[0].get("argv") != action["argv"]):
        raise _err("bad_plan", "批准的命令和动作的 argv 对不上")
    digest = str(plan.get("would_write") or "")
    if not re.fullmatch(r"[0-9a-f]{64}", digest):
        raise _err("bad_plan", "批准里没有预览算出的写入摘要")
    if not isinstance(plan.get("recipes"), list) or not set(plan["recipes"]) <= set(recipes):
        raise _err("bad_plan", "批准里的读回不是动作的 then")
    out = {"steps": steps, "commands": [{"cli": spec["cli"], "argv": list(action["argv"])}], "would_write": digest,
           "recipes": [r for r in recipes if r in plan["recipes"]], "sources": _sources(plan.get("sources"))}
    if plan.get("buyer_id") not in (None, ""):
        out["buyer_id"] = P._text_id(plan.get("buyer_id"), P._HEX24, "bad_plan", "买手 userId")
    return out


def _sources(value) -> list:
    out = []
    for entry in (value if isinstance(value, list) else [])[:4]:
        if isinstance(entry, dict) and entry.get("from") in ("read", "context") \
                and re.fullmatch(r"[0-9A-Za-z_.-]{4,64}", str(entry.get("id") or "")):
            item = {"id": str(entry["id"]), "from": entry["from"]}
            if isinstance(entry.get("nick"), str):
                item["nick"] = P._clip(_ANY_CONTROL.sub("", entry["nick"]), 30)
            if isinstance(entry.get("fans"), int) and not isinstance(entry.get("fans"), bool):
                item["fans"] = entry["fans"]
            if isinstance(entry.get("view"), str) and entry["view"] in VIEWS:
                item["view"] = entry["view"]
            if entry.get("kind") in KINDS:
                item["kind"] = entry["kind"]
            out.append(item)
    return out


def creator_ids(action: dict) -> list:
    """The creator ids of a ``cli.run``'s argv (each must be accounted for: a read of this job, or the bot's context)."""
    spec = FAMILY_TABLE.get(action.get("family"), {})
    flags = _parse_argv(action["argv"], spec) if spec else {}
    return [str(flags[f]).strip() for f in spec.get("creators", ()) if f in flags]


def provenance_problem(action: dict, run: dict, known) -> str:
    """The bot's check of a ready preview: every creator id of the argv came from an identity field of a read of the
    drafting job (the worker's ``sources``: the family's kind of id, with the platform's nickname for it), or from what
    the bot told it (``known``: ``context_ids``) with a nickname read for it; "" when so."""
    known = {str(k).lower() for k in known or ()}
    sources = {s["id"].lower(): s for s in _sources((run or {}).get("sources"))}
    spec = FAMILY_TABLE.get(action.get("family"), {})
    kinds = {f: FLAG_KINDS.get(f, ()) for f in spec.get("creators", ())}
    flags = _parse_argv(action["argv"], spec) if spec else {}
    for flag, allowed in kinds.items():
        src = sources.get(str(flags.get(flag) or "").strip().lower())
        if src is None or src.get("kind") not in allowed:
            return NO_SOURCE
        if src["from"] == "context" and src["id"].lower() not in known:
            return NO_SOURCE
        if not src.get("nick"):
            return NO_NICK
    return ""


NO_SOURCE = "这个号是哪里来的：起草时没查到（平台上没读到，机器人也没给过），不能用"
NO_NICK = "平台上没读到这个号的昵称：先用 xhs.find_buyer / jst.lookup 查到她（卡片上要写她的昵称给运营核对）"
KINDS = ("buyer", "uid", "account")
# Which identity field of which read vouches for a creator flag (``who_in``'s kinds)
FLAG_KINDS = {"--buyer-id": ("buyer",), "--uid": ("uid",)}


def context_ids(meta) -> set:
    """Her ids the bot gave the drafting job (``meta.creator``, the card ``meta.card_accounts``, the premise's
    ``meta.premise_accounts``), lower case."""
    out = set()
    meta = meta if isinstance(meta, dict) else {}
    creator = meta.get("creator") if isinstance(meta.get("creator"), dict) else {}
    for value in [*(creator.get("douyin_ids") or [] if isinstance(creator.get("douyin_ids"), list) else []),
                  creator.get("uid")]:
        if isinstance(value, (str, int)) and str(value).strip():
            out.add(str(value).strip().lower())
    for item in meta.get("card_accounts") or [] if isinstance(meta.get("card_accounts"), list) else []:
        if isinstance(item, dict):
            for key in ("no", "uid"):
                if isinstance(item.get(key), (str, int)) and str(item[key]).strip():
                    out.add(str(item[key]).strip().lower())
    premise = meta.get("premise_accounts")
    if isinstance(premise, dict):
        for value in premise.values():
            value = value.get("no") if isinstance(value, dict) else value
            if isinstance(value, (str, int)) and str(value).strip():
                out.add(str(value).strip().lower())
    return out


def targets(action: dict, preview: Optional[dict] = None) -> tuple:
    """``(canonical, items, creators)`` of a ``cli.run`` for the once-only check (``PrmService._opened_before``): the
    fixed action it stands for, its product ids, her ids (the argv's, the preview's buyer)."""
    family = action.get("family")
    spec = FAMILY_TABLE.get(family)
    if spec is None or not isinstance(action.get("argv"), list):
        return "", set(), set()
    try:
        got = parsed(action)
    except Exception:
        return spec["canonical"], set(), set()
    items = {i["item_id"] for i in got.get("items") or []}
    creators = {str(got[k]).lower() for k in ("buyer_id", "uid") if got.get(k)}
    run = (preview or {}).get("run") if isinstance(preview, dict) else None
    if isinstance(run, dict) and run.get("buyer_id"):
        creators.add(str(run["buyer_id"]).lower())
    for src in _sources((run or {}).get("sources")):
        creators.add(src["id"].lower())
    return spec["canonical"], items, creators


def same_target(a: tuple, b: tuple) -> bool:
    """Do two ``(canonical, items, creators)`` open the same thing for the same creator (``items`` empty: any)?"""
    return bool(a[0]) and a[0] == b[0] and bool(a[2] & b[2]) and (not a[1] or not b[1] or bool(a[1] & b[1]))


def reply_fields(action: dict) -> dict:
    """The placeholders a ``cli.run``'s reply may say: by its read-backs ({口令} …), none without."""
    if "xhs.plan_code" in recipes_of(action):
        return {P.CODE: "invite_code", "{计划名}": "plan_name", "{计划ID}": "group_id"}
    return {}


def describe(action: dict) -> list:
    """The console's line of a ``cli.run``: its family (the code's words; the preview's facts say the rest, the model's
    ``about`` last of them, masked: ``render``; the exact argv is the step's command)."""
    spec = FAMILY_TABLE.get(action.get("family"), {})
    return [{"label": "类别", "value": f"{spec.get('label', action.get('family'))}（{action.get('family')}）"}]


_LONG_ID = re.compile(r"(?<![0-9A-Za-z_])(?=[0-9A-Za-z_]*\d)[0-9A-Za-z_]{8,64}(?![0-9A-Za-z_])")


def mask_text(text) -> str:
    """The model's words for a person: a phone the token, any id-like token (8 characters or more with a digit) only
    its last 4 (「…1234」).  Running it again changes nothing."""
    text = _PHONE.sub(PHONE_TOKEN, str(text or ""))
    return _LONG_ID.sub(lambda m: "…" + m.group(0)[-4:], text)


def red_text(action: dict, outcome: str, why: str, created: dict, state: str) -> str:
    """Why a ``cli.run``'s reply did not go: names the family and what to look at on the platform."""
    spec = FAMILY_TABLE.get(action.get("family"), {})
    where = {"xhs": "千帆「商品合作 › 定向计划」", "dy": "百应「推广管理 › 已推广商品」的策略"}.get(spec.get("cli"), "平台后台")
    made = ""
    if created.get("group_id"):
        made = f"（计划 ID 尾号 {str(created['group_id'])[-4:]}）"
    head = ("没有写平台" if state == "not_done" else "平台上可能已经写了")
    return (f"万能工具「{spec.get('label', action.get('family'))}」没有核验成功（{outcome}：{P.outcome_text(outcome)}"
            + (f"：{why}" if why else "") + f"），{head}{made}，回复没有发出。请到{where}核对后自己处理；"
            "不要再批一份同样的：系统不会重试")[:500]


# ── Part A: the read views ─────────────────────────────────────────────────────────────────────────────────────────

def r_who(value) -> str:
    return _one_line(value, "who（小红书号或昵称）", 40)


def r_hex24(value) -> str:
    text = str(value or "").strip()
    if not P._HEX24.match(text):
        raise _err("bad_arg", "要是 24 位的 ID")
    return text


def r_digits(value) -> str:
    text = str(value or "").strip()
    if not P._DIGITS.match(text):
        raise _err("bad_arg", "要是一串数字的 ID")
    return text


def r_xhs_items(value) -> list:
    ids = value if isinstance(value, list) else str(value or "").split(",")
    ids = [str(i).strip() for i in ids if str(i).strip()]
    if not ids or len(ids) > 5 or any(not P._XHS_ID.match(i) for i in ids):
        raise _err("bad_arg", "item_ids 要是 1–5 个 24 位小红书商品 ID")
    return list(dict.fromkeys(ids))


def r_platform(value) -> str:
    text = str(value or "").strip().upper()
    if text not in ("XHS", "DY"):
        raise _err("bad_arg", "platform 要是 XHS 或 DY")
    return text


def r_account(value) -> str:
    text = str(value or "").strip()
    if not P._CREATOR_NO.match(text):
        raise _err("bad_arg", "要是一个抖音号 / 小红书号")
    return text


def r_query(value) -> str:
    return _one_line(value, "query", 40)


def r_waybills(value) -> list:
    given = value if isinstance(value, list) else [value]
    out = []
    for w in given[:6]:
        text = re.sub(r"[\s-]", "", str(w or "")).upper()
        if not P._RETURN_WAYBILL.match(text):
            raise _err("bad_arg", "waybills 要是运单号（8–30 位字母数字）")
        out.append(text)
    if not out or len(out) > 5:
        raise _err("bad_arg", "waybills 要是 1–5 个运单号")
    return list(dict.fromkeys(out))


def r_shop(value) -> str:
    text = str(value or "").strip().lower()
    if text not in ("dy", "xhs"):
        raise _err("bad_arg", "platform 要是 dy 或 xhs")
    return text


def r_text20(value) -> str:
    if value in (None, ""):
        return ""
    return _one_line(value, "query", 20)


_SENSITIVE = re.compile(r"phone|mobile|tel$|receiver|address|addr$|idcard|id_card|identity|certificate|wechat|weixin|"
                        r"email|realname|real_name", re.I)
_PHONE = re.compile(r"(?<!\d)(?:\+?86[-\s]?)?1[3-9]\d(?:[-\s]?\d){8}(?!\d)")
PHONE_TOKEN = "〈手机号〉"
CODE_TOKEN = "〈口令〉"


def safe(value, depth: int = 0):
    """``value`` with nothing it must not carry: keys of a phone / address / receiver / ID card / contact dropped, an
    invite code 〈口令〉, a phone number in a text the token, lists cut to 30, depth 6."""
    if depth > 6:
        return None
    if isinstance(value, dict):
        out = {}
        for key, item in value.items():
            k = str(key)
            if _SENSITIVE.search(k):
                continue
            if k.lower() in ("invitecode", "invite_code") and isinstance(item, (str, int)) and item not in ("", None):
                out[k] = CODE_TOKEN
                continue
            out[k] = safe(item, depth + 1)
        return out
    if isinstance(value, list):
        return [safe(v, depth + 1) for v in value[:30]]
    if isinstance(value, str):
        return _PHONE.sub(PHONE_TOKEN, value)[:300]
    return value


def p_find_buyer(data, args) -> dict:
    buyers = [b for b in data.get("buyers") or [] if isinstance(b, dict)] if isinstance(data, dict) else []
    return {"matches": data.get("matches") if isinstance(data, dict) else None,
            "buyers": [{"user_id": str(b.get("user_id") or ""), "nick": P._clip(b.get("nick_name") or "", 30),
                        "fans": b.get("fan_cnt"), "notes": b.get("note_cnt")} for b in buyers[:10]],
            **({"refusal": P._clip(data.get("refusal"), 100)} if isinstance(data, dict) and data.get("refusal") else {})}


def p_plans(data, args) -> dict:
    groups = data.get("groups") if isinstance(data, dict) and isinstance(data.get("groups"), list) else []
    hers = []
    for row in groups:
        if not isinstance(row, dict):
            continue
        buyers = row.get("distrbutor_infos") if isinstance(row.get("distrbutor_infos"), list) else []
        ids = [str(b.get("user_id")) for b in buyers if isinstance(b, dict)]
        if args["buyer_id"] not in ids:
            continue                                     # (another buyer's plan: not hers, never shown)
        status = row.get("status")
        hers.append({"group_id": str(row.get("group_id") or ""), "name": P._clip(row.get("name") or "", 40),
                     "status": status, "status_label": P.PLAN_LIVE.get(status, "已结束 / 已关闭"),
                     "items": row.get("all_item_num"), "buyers": len(ids)})
    return {"complete": data.get("complete") is True if isinstance(data, dict) else False,
            "her_plans": hers, "live": sum(1 for g in hers if g["status"] in P.PLAN_LIVE)}


def p_plan(data, args) -> dict:
    head = data.get("group") if isinstance(data, dict) and isinstance(data.get("group"), dict) else {}
    rows = P._plan_rows(data) if isinstance(data, dict) else {}
    return {"group": {k: head.get(k) for k in ("groupId", "name", "status", "statusLabel", "longTerm", "buyers",
                                                "hasInviteCode")},
            "items": [{"item_id": i, "rate": r["rate"], "coupons": r["coupons"]} for i, r in rows.items()]}


def p_item(data, args) -> dict:
    entries = P._item_entries(data, args["item_ids"])
    return {"items": {i: {"title": e.get("title"), "min_yuan": (e["min"] / 100 if e.get("min") else None),
                          "max_yuan": (e["max"] / 100 if e.get("max") else None), "buyable": e.get("buyable"),
                          **({"not_found": True} if e.get("gone") else {})} for i, e in entries.items()}}


def p_coupons(data, args) -> dict:
    rows = data.get("coupons") if isinstance(data, dict) and isinstance(data.get("coupons"), list) else []
    out = []
    for raw in rows[:20]:
        if isinstance(raw, dict):
            c = P._coupon_view(raw)
            out.append({"names": sorted(c["names"]), "status": c["status"], "threshold_fen": c["threshold"],
                        "discount_fen": c["discount"], "items": c["items"][:5]})
    return {"complete": data.get("complete") is not False if isinstance(data, dict) else False, "coupons": out}


def p_rows(keys):
    def project(data, args) -> dict:
        rows = P._rows(data, "items") or P._rows(data, "rows")
        return {"rows": [{k: r.get(k) for k in keys if k in r} for r in rows[:20]]}
    return project


def p_find(data, args) -> dict:
    rows = data.get("rows") if isinstance(data, dict) and isinstance(data.get("rows"), list) else []
    found = [P.find_candidate(r, args["platform"]) for r in rows if isinstance(r, dict)]
    return {"candidates": [c for c in found if c][:10]}


def p_lookup(data, args) -> dict:
    row = data.get("daren") if isinstance(data, dict) and isinstance(data.get("daren"), dict) else (
        data if isinstance(data, dict) else {})
    found = P.find_candidate(row, args["platform"]) if row else None
    return {"found": bool(found), **({"daren": found} if found else {})}


def p_samples(data, args) -> dict:
    rows = data.get("rows") if isinstance(data, dict) and isinstance(data.get("rows"), list) else []
    mine = []
    for row in rows:
        info = P.mine_sample_info(row, items=True) if isinstance(row, dict) else None
        if info is None or str((info.get("daren") or {}).get("platform_no") or "").lower() != args["account"].lower():
            continue                                     # (another creator's order: never shown)
        mine.append({k: info.get(k) for k in ("order_no", "status", "status_label", "items", "ships", "applied_at")
                     if k in info})
    return {"orders": mine[:10]}


def p_returns(data, args) -> dict:
    """Her 退样单 of these waybills only (its 号 one of hers: ``_hers``), the creator by nickname only."""
    rows = data.get("rows") if isinstance(data, dict) and isinstance(data.get("rows"), list) else []
    hers = args.get("_hers") or set()
    out = []
    for r in rows:
        if not isinstance(r, dict) or not set(P._return_lids(r)) & set(args["waybills"]):
            continue
        if str(r.get("platformNo") or "").strip().lower() not in hers:
            continue                                     # (another creator's: never shown)
        view = P._return_row_view(r)
        daren = r.get("daren")
        view["daren"] = P._clip((daren.get("nickName") or daren.get("nickname") or "") if isinstance(daren, dict)
                                else daren or "", 30)
        out.append(view)
    return {"returns": out[:5]}


VIEWS = {
    "xhs.find_buyer": {"cli": "xhs", "command": ("direct-plans",), "args": {"who": r_who}, "required": ("who",),
                       "build": lambda a: [f"--find-buyer={a['who']}", "--raw"], "project": p_find_buyer,
                       "about": "千帆：按小红书号 / 昵称找买手（userId、昵称、粉丝）"},
    "xhs.plans": {"cli": "xhs", "command": ("direct-plans",), "args": {"buyer_id": r_hex24}, "required": ("buyer_id",),
                  "build": lambda a: ["--all", "--raw"], "project": p_plans,
                  "about": "千帆：这位买手（userId）的定向计划（在跑的、结束的；别人的不给）"},
    "xhs.plan": {"cli": "xhs", "command": ("direct-plans",), "args": {"group_id": r_hex24}, "required": ("group_id",),
                 "build": lambda a: [f"--group-id={a['group_id']}"], "project": p_plan,
                 "about": "千帆：一个定向计划里的商品、佣金、券数（不给口令和买手名单）"},
    "xhs.item": {"cli": "xhs", "command": ("item",), "args": {"item_ids": r_xhs_items}, "required": ("item_ids",),
                 "build": lambda a: ["--item-id=" + ",".join(a["item_ids"]), "--raw"], "project": p_item,
                 "about": "千帆：商品现在的标题、售价、能不能买"},
    "xhs.coupons": {"cli": "xhs", "command": ("coupons",), "args": {"nick": r_who}, "required": ("nick",),
                    "build": lambda a: ["--channel=57", f"--name={a['nick']}", "--all", "--raw"], "project": p_coupons,
                    "about": "千帆：按她的昵称找买手专属券"},
    "dy.strategies": {"cli": "dy", "command": ("buyin", "promotion-strategy-state"), "args": {"item_id": r_digits},
                      "required": ("item_id",), "build": lambda a: [f"--product={a['item_id']}"],
                      "project": p_rows(("strategyId", "status", "statusName", "kind", "kindName", "ratio", "cosRatio",
                                         "commission", "startTime", "endTime")),   # (the real answer: commission.ratio)
                      "about": "百应：一个商品的佣金策略（生效中、待生效…）"},
    "dy.channel_goods": {"cli": "dy", "command": ("fxg", "channel-goods-list"),
                         "args": {"item_id": r_digits, "uid": r_digits}, "required": ("item_id", "uid"),
                         "build": lambda a: [f"--product-id={a['item_id']}", f"--uid={a['uid']}"],
                         "project": p_rows(("mainProductId", "channelId", "saleChannel", "statusName", "longTerm",
                                            "link")),
                         "about": "抖店：她绑着的这个商品的渠道品（专属链接）"},
    "jst.find": {"cli": "jst", "command": ("find",), "args": {"platform": r_platform, "query": r_query},
                 "required": ("platform", "query"),
                 "build": lambda a: [f"--platform={a['platform']}", f"--query={a['query']}", "--page=1", "--pages=1"],
                 "project": p_find, "about": "聚水潭达人广场：按昵称 / 号找达人（号、UID、粉丝）"},
    "jst.lookup": {"cli": "jst", "command": ("lookup",), "args": {"platform": r_platform, "no": r_account},
                   "required": ("platform", "no"),
                   "build": lambda a: [f"--platform={a['platform']}", f"--no={a['no']}"],
                   "project": p_lookup, "about": "聚水潭：按抖音号 / 小红书号查一位达人（号要一模一样）"},
    "jst.samples": {"cli": "jst", "command": ("samples",), "args": {"account": r_account}, "required": ("account",),
                    "build": lambda a: ["--mine", "--status=" + ",".join(P.SAMPLES_MINE_STATUSES),
                                        f"--page-size={P.SAMPLES_MINE_PAGE}"],
                    "project": p_samples, "about": "聚水潭：这个号的寄样单（我们子账号建的；别人的不给）"},
    "jst.returns": {"cli": "jst", "command": ("returns",), "args": {"waybills": r_waybills}, "required": ("waybills",),
                    "build": lambda a: ["--lid=" + ",".join(a["waybills"])], "project": p_returns,
                    "about": "聚水潭：按退回运单号找退样单"},
    "catalog": {"cli": "", "command": (), "args": {"platform": r_shop, "query": r_text20}, "required": ("platform",),
                "build": None, "project": None, "about": "这台电脑同步的商品目录：标题、商品 ID、SKU、编码、价格（不联网）"},
}
VIEW_NAMES = tuple(VIEWS)


def check_read(view, args) -> tuple:
    """``(view, args)`` checked: a known view, only its arguments, each by its check.  ActionError otherwise."""
    if view not in VIEWS:
        raise _err("unknown_view", f"没有这个查询：{str(view)[:40]}（能查的：{'、'.join(VIEW_NAMES)}）")
    spec = VIEWS[view]
    args = args if isinstance(args, dict) else {}
    extra = [k for k in args if k not in spec["args"]]
    if extra:
        raise _err("bad_arg", f"{view} 不接受这些参数：{'、'.join(map(str, extra))[:80]}")
    out = {}
    for key, check in spec["args"].items():
        if args.get(key) in (None, "", []):
            if key in spec["required"]:
                raise _err("bad_arg", f"{view} 缺少参数：{key}")
            continue
        out[key] = check(args[key])
    return view, out


def help_allowed(cli, command) -> tuple:
    """The (cli, command parts) ``platform_help`` may show the ``--help`` of: a view's command or a family's."""
    words = tuple(str(command or "").split())
    allowed = {(v["cli"], tuple(v["command"])) for v in VIEWS.values() if v["cli"]}
    allowed |= {(f["cli"], tuple(f["command"][:1] if f["cli"] == "xhs" else f["command"])) for f in FAMILY_TABLE.values()}
    if (str(cli or ""), words) not in allowed:
        raise _err("not_allowed", "只能看这些命令的 --help：" + "、".join(f"{c} {' '.join(w)}" for c, w in sorted(allowed)))
    return str(cli), words


def identity_flags(cfg: dict, cli: str) -> list:
    """The identity flags the worker appends (never the model): jst's sub-account, dy's shop; xhs has none."""
    if cli == "jst" and cfg.get("jst_expect_uid"):
        return [f"--expect-uid={cfg['jst_expect_uid']}"]
    if cli == "dy" and cfg.get("dy_expect_shop_id"):
        return [f"--expect-shop-id={cfg['dy_expect_shop_id']}"]
    return []


def read_argv(cfg: dict, view: str, args: dict) -> list:
    spec = VIEWS[view]
    argv = [cfg["node"], P.CLI_FILES[spec["cli"]], *spec["command"], *spec["build"](args), *identity_flags(cfg, spec["cli"])]
    if any(a in ("--execute", "--execute=true") for a in argv):
        raise _err("bad_view", "查询带了 --execute")          # (never: a view is a fixed read)
    return argv


def catalog_answer(catalog, args: dict) -> dict:
    items = ((((catalog or {}).get("platforms") or {}).get(args["platform"]) or {}).get("items") or [])
    query = (args.get("query") or "").lower()
    out = []
    for item in items:
        if not isinstance(item, dict):
            continue
        title = str(item.get("title") or "")
        skus = [s for s in item.get("skus") or [] if isinstance(s, dict)]
        if query and query not in title.lower() and query not in str(item.get("id") or "").lower() and not any(
                query in str(s.get("code") or "").lower() or query in str(s.get("name") or "").lower() for s in skus):
            continue
        out.append({"id": item.get("id"), "title": P._clip(title, 60), "price": item.get("price"),
                    "skus": [{k: s.get(k) for k in ("id", "name", "code", "price")} for s in skus[:30]]})
    return {"synced_at": (catalog or {}).get("synced_at"), "items": out[:30], "more": max(0, len(out) - 30)}


def fit(answer) -> str:
    """The answer as the model reads it: JSON, ANSWER_CHARS at most (lists cut from the end, said)."""
    text = json.dumps(answer, ensure_ascii=False)
    if len(text) <= ANSWER_CHARS:
        return text
    for key in ("items", "her_plans", "orders", "rows", "candidates", "coupons", "buyers", "returns"):
        while isinstance(answer, dict) and isinstance(answer.get(key), list) and len(text) > ANSWER_CHARS and answer[key]:
            answer[key] = answer[key][:-1]
            answer["cut"] = True
            text = json.dumps(answer, ensure_ascii=False)
    return text if len(text) <= ANSWER_CHARS else text[:ANSWER_CHARS - 20] + "…（太长，截掉了）"


_ID_TOKEN = re.compile(r"^[0-9A-Za-z_.-]{4,64}$")


def ids_in(value, out=None) -> list:
    """The ids an answer holds (buyer ids, UIDs, 号, item / group ids, order numbers: any token with a digit)."""
    out = [] if out is None else out
    if isinstance(value, dict):
        for item in value.values():
            ids_in(item, out)
    elif isinstance(value, list):
        for item in value:
            ids_in(item, out)
    elif isinstance(value, (str, int)) and not isinstance(value, bool):
        text = str(value).strip()
        if _ID_TOKEN.match(text) and any(c.isdigit() for c in text) and text not in out:
            out.append(text)
    return out


def who_in(view: str, answer: dict) -> dict:
    """``{id: {"nick", "fans", "kind"}}``: the identity fields a read found (``kind``: buyer — 千帆's userId of a
    xhs.find_buyer; uid / account — 聚水潭's of a jst.find / jst.lookup), the nickname shown on the owner's card
    (「请核对是不是她」).  Nothing else an answer holds ever vouches for a creator flag (``FLAG_KINDS``)."""
    out = {}
    if view == "xhs.find_buyer":
        for b in answer.get("buyers") or []:
            if b.get("user_id"):
                out[b["user_id"]] = {"nick": b.get("nick") or "", "fans": b.get("fans"), "kind": "buyer"}
    elif view in ("jst.find", "jst.lookup"):
        rows = answer.get("candidates") or ([answer["daren"]] if answer.get("daren") else [])
        for c in rows:
            for key in ("uid", "account"):
                if c.get(key):
                    out[c[key]] = {"nick": c.get("nickname") or "", "fans": c.get("fans"), "kind": key}
    return out


# ── the provenance log of a job's reads (Part A) ─────────────────────────────────────────────────────────────────

def reads_dir(home) -> Path:
    return Path(home) / "platform" / "reads"


def log_path(home, job_id) -> Path:
    return reads_dir(home) / f"job-{int(job_id)}.jsonl"


def log_entries(home, job_id) -> list:
    try:
        lines = log_path(home, job_id).read_text(encoding="utf-8").splitlines()
    except (OSError, ValueError, TypeError):
        return []
    out = []
    for line in lines:
        try:
            entry = json.loads(line)
        except ValueError:
            continue
        if isinstance(entry, dict):
            out.append(entry)
    return out


def log_write(home, job_id, entry: dict) -> None:
    path = log_path(home, job_id)
    path.parent.mkdir(parents=True, exist_ok=True)
    fd = os.open(str(path), os.O_WRONLY | os.O_CREAT | os.O_APPEND, 0o600)
    try:
        os.chmod(str(path), 0o600)
    except OSError:
        pass
    with os.fdopen(fd, "a", encoding="utf-8") as f:
        f.write(json.dumps(entry, ensure_ascii=False) + "\n")


def reads_used(home, job_id) -> int:
    return sum(1 for e in log_entries(home, job_id) if e.get("view"))


def log_ids(entries) -> dict:
    """``{id lower: {"view", "nick", "fans", "kind"}}`` of the identity fields the job's reads found (``who_in``): a
    creator flag is vouched for only by these, never by any other token of an answer."""
    out = {}
    for e in entries:
        who = e.get("who") if isinstance(e.get("who"), dict) else {}
        for ident, info in who.items():
            if isinstance(info, dict) and info.get("kind") in KINDS and info.get("nick"):
                out[str(ident).lower()] = {"view": e.get("view"), "nick": info.get("nick"), "fans": info.get("fans"),
                                           "kind": info["kind"]}
    return out


def prune_reads(home, now: Optional[float] = None) -> int:
    """The provenance logs older than READ_KEEP_DAYS (and the rate file's old entries go with each read)."""
    now = time.time() if now is None else now
    gone = 0
    try:
        for path in reads_dir(home).glob("job-*.jsonl"):
            try:
                if now - path.stat().st_mtime > READ_KEEP_DAYS * 86400:
                    path.unlink()
                    gone += 1
            except OSError:
                continue
    except OSError:
        pass
    return gone


def _rate_take(home, limit: int, now: float) -> bool:
    """One read of the global budget (READS_PER_10MIN in ten minutes), taken under the CLI lock."""
    path = reads_dir(home) / "rate.json"
    try:
        stamps = [t for t in json.loads(path.read_text(encoding="utf-8")) if isinstance(t, (int, float))]
    except (OSError, ValueError, TypeError):
        stamps = []
    stamps = [t for t in stamps if now - t < 600]
    if len(stamps) >= limit:
        return False
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps([*stamps, now]), encoding="utf-8")
    return True


STOPPED = {76: "平台要验证码或限流（退出码 76）", 77: "平台没登录或登录失效（退出码 77）", 79: "登录的不是指定的账号（退出码 79）"}
BUSY = "另一个平台命令在跑，等了 {sec} 秒还没轮到：过一会儿再查（或者先不查，照已经知道的起草）"


DAY_BUSY = "批量邀约（invite.py day）正在用平台命令行：这会儿不查平台，照已经知道的起草"
COOLDOWN = "{cli}刚才停在{why}：一小时里谁都不再查它（{until} 以后再查），照已经知道的起草，needs_attention 设为 true"
LATE = "这个任务快到时限了：不再查平台，照已经知道的起草"
NOT_HERS = "{what} 不是机器人给过的她的号，也不是这个任务查到的：只能查她的（先用 xhs.find_buyer / jst.find / jst.lookup 找到她）"
# The views whose argument names a creator: allowed only for one of hers (the job's context, or this job's own finds)
OWN_ARGS = {"xhs.plans": "buyer_id", "dy.channel_goods": "uid", "jst.samples": "account", "xhs.coupons": "nick"}


def _cooldown_path(home) -> Path:
    return reads_dir(home) / "cooldown.json"


def cooldown_of(home, cli: str, now: float) -> tuple:
    """``(until, why)`` of a CLI's cool-down after a 76 / 77 / 79 (any job's): every job's reads of it wait."""
    try:
        data = json.loads(_cooldown_path(home).read_text(encoding="utf-8"))
        entry = data.get(cli) if isinstance(data, dict) else None
    except (OSError, ValueError):
        entry = None
    if isinstance(entry, dict) and isinstance(entry.get("until"), (int, float)) and entry["until"] > now:
        return float(entry["until"]), str(entry.get("why") or "")
    return 0.0, ""


def _cool_down(home, cli: str, why: str, now: float) -> None:
    path = _cooldown_path(home)
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        data = data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        data = {}
    data[cli] = {"until": now + COOLDOWN_SEC, "why": why}
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")


def day_running(day_lock) -> bool:
    """Is the batch invite's day run (``invite.py day``) running: its ``day.lock`` held by another process?"""
    if not day_lock or not Path(day_lock).exists():
        return False
    try:
        handle = P.oscompat.open_lock(Path(day_lock))
    except OSError:
        return False
    try:
        return not P.oscompat.try_lock(handle)
    except Exception:
        return False
    finally:
        handle.close()


def _hers(view: str, args: dict, known, entries: list) -> str:
    """"" when a view's creator argument is one of hers (``known``: the job's context; or found by this job's reads)."""
    key = OWN_ARGS.get(view)
    if not key:
        return ""
    value = str(args.get(key) or "").strip().lower()
    found = log_ids(entries)
    nicks = {str(i.get("nick") or "").strip().lower() for i in found.values() if i.get("nick")}
    ok = value in {str(k).lower() for k in known or ()} or value in found or (key == "nick" and value in nicks)
    return "" if ok else NOT_HERS.format(what=key)


def do_read(view, args, *, cfg: dict, gen: dict, home, job_id, catalog=None, lock=None, run_one=None,
            now=time.time, known=(), deadline: Optional[float] = None, day_lock=None,
            budget: Optional[int] = None) -> tuple:
    """One read for the drafting model: ``(text, is_error)``.  The view and its args checked (a creator argument only
    one of hers); a CLI cooling down after any job's 76 / 77 / 79, the job's deadline, the batch invite's day run, this
    job's budget and an earlier stop of it, the global rate; the CLI under the shared lock (``lock(wait)``: a context
    manager, held by the CLI too until it exits; busy: BUSY; the budget looked at again inside), never --execute; the
    answer projected (``safe``, ``fit``; a 退样单 only hers) and logged (argv, ids, who).  ``budget`` (the replay's
    PRM_READ_BUDGET, tools/claude_relay/generic_replay.py; never set by a drafting job): a lower per-job budget than
    READS_PER_JOB."""
    try:
        view, args = check_read(view, args)
    except Exception as e:
        return f"查不了：{e}", True
    spec = VIEWS[view]
    limit = READS_PER_JOB if budget is None else max(0, min(READS_PER_JOB, int(budget)))
    if deadline is not None and now() > deadline:
        return LATE, True
    if spec["cli"]:
        until, why = cooldown_of(home, spec["cli"], now())
        if until:
            return COOLDOWN.format(cli=P.PLATFORMS.get(spec["cli"], spec["cli"]), why=why,
                                   until=time.strftime("%H:%M", time.localtime(until))), True
        if day_running(day_lock):
            return DAY_BUSY, True
    entries = log_entries(home, job_id)

    def spent(rows) -> str:
        stop = next((e["stop"] for e in rows if e.get("stop")), None)
        if stop:
            return f"这个任务的平台查询已经停了：{stop}。不要再查，照已经知道的起草（needs_attention 设为 true）"
        if sum(1 for e in rows if e.get("view")) >= limit:
            return f"这个任务最多查 {limit} 次，已经查满了：照已经知道的起草"
        return ""

    if spent(entries):
        return spent(entries), True
    mine = _hers(view, args, known, entries)
    if mine:
        return mine, True
    if not spec["cli"]:                                    # (the local catalogue: no CLI, no lock)
        answer = safe(catalog_answer(catalog, args))
        log_write(home, job_id, {"at": now(), "view": view, "argv": [], "ids": ids_in(answer)[:200]})
        return fit(answer), False
    if spec["cli"] not in (cfg.get("dirs") or {}):
        return f"这台电脑没配{P.PLATFORMS.get(spec['cli'], spec['cli'])}的命令行：查不了", True
    argv = read_argv(cfg, view, args)
    left = (deadline - now()) if deadline is not None else None
    wait = READ_LOCK_WAIT_SEC if left is None else max(1.0, min(READ_LOCK_WAIT_SEC, left - 5))
    timeout = READ_TIMEOUT_SEC if left is None else max(5.0, min(READ_TIMEOUT_SEC, left))
    try:
        with lock(wait) as held:
            rows = log_entries(home, job_id)            # (again, inside the lock: two calls at once count both)
            if spent(rows):
                return spent(rows), True
            if not _rate_take(home, int(gen.get("reads_per_10min") or READS_PER_10MIN), now()):
                return "这 10 分钟里平台查得太多了：过一会儿再查（或者照已经知道的起草）", True
            run = (run_one or _run)(cfg, spec["cli"], argv, timeout, held)
            if run.exit_code in STOPPED:
                log_write(home, job_id, {"at": now(), "view": view, "argv": argv[1:], "ids": [],
                                         "stop": STOPPED[run.exit_code]})
                _cool_down(home, spec["cli"], STOPPED[run.exit_code], now())
                return f"{STOPPED[run.exit_code]}：一小时里不再查它。照已经知道的起草，needs_attention 设为 true", True
            data = P.parse_json(run.stdout)
            if run.exit_code != 0 or data is None or run.error or run.stopped:
                log_write(home, job_id, {"at": now(), "view": view, "argv": argv[1:], "ids": [], "failed": True})
                return "没查成：" + P._clip(P._exit_problem(run), 200), True
            allowed = {str(k).lower() for k in known or ()} | set(log_ids(rows))
            answer = safe(spec["project"](data, {**args, "_hers": allowed}))
            log_write(home, job_id, {"at": now(), "view": view, "argv": argv[1:], "ids": ids_in(answer)[:200],
                                     "who": who_in(view, answer)})
    except TimeoutError:
        return BUSY.format(sec=int(wait)), True
    return fit(answer), False


SECRET_ENV = re.compile(r"^(ANTHROPIC_|CLAUDE_CODE_|OPENAI_|DEEPSEEK_)|(_KEY|_TOKEN|_SECRET|_PASSWORD|_PASS)$", re.I)


def read_env(cfg: dict) -> dict:
    """The CLIs' environment for a read (``cli_env``) without any key or token of this process's (the drafting model's
    provider key reaches the read server through Claude Code): only ``platforms.env`` of config.json may set one."""
    own = set((cfg.get("env") or {}).keys())
    return {k: v for k, v in P.cli_env(cfg).items() if k in own or not SECRET_ENV.search(k)}


def _run(cfg: dict, cli: str, argv: list, timeout: float = READ_TIMEOUT_SEC, held=None):
    """A read's CLI: in this process's group (a stop of the drafting claude's group stops it too) and, on POSIX, with
    the CLI lock's descriptor (the lock stays held until the CLI exits, whatever happens to this server)."""
    fd = getattr(getattr(held, "handle", None), "fileno", None)
    fds = (fd(),) if fd is not None and not P.oscompat.IS_WINDOWS else ()
    return P.run_cli(argv, cfg["dirs"][cli], timeout=timeout, env=read_env(cfg), interruptible=True,
                     new_group=False, pass_fds=fds)


def do_help(cli, command, *, cfg: dict, run_one=None) -> tuple:
    """``--help`` of an allowed command (local, nothing sent): ``(text, is_error)``."""
    try:
        cli, words = help_allowed(cli, command)
    except Exception as e:
        return str(e), True
    if cli not in (cfg.get("dirs") or {}):
        return f"这台电脑没配 {cli} 的命令行", True
    argv = [cfg["node"], P.CLI_FILES[cli], *words, "--help"]
    run = (run_one or (lambda c, a: P.run_cli(a, cfg["dirs"][c], timeout=HELP_TIMEOUT_SEC, env=read_env(cfg),
                                               interruptible=True, new_group=False)))(cli, argv)
    text = (run.stdout or run.stderr or "").strip()
    return (text[:ANSWER_CHARS] or "（没有输出）"), run.exit_code not in (0, None) and not text


# ── Part B: preview and execution (the worker) ───────────────────────────────────────────────────────────────────

LIVE_PLAN = "她已经有在跑的定向计划：用加款（xhs.plan_item_add 往那个计划里加商品）"
DRIFT = "预览以后平台变了（要写的内容和批准时不一样），没有执行，平台没有动：点「重新预览」再看"


def _plain_step(name: str, label: str, verdict: str, problems=(), facts=()) -> dict:
    return {"name": name, "label": label, "execute": False, "command": "", "exit_code": None, "seconds": 0,
            "verdict": verdict, "outcome": "", "problems": list(problems), "facts": list(facts), "raw": ""}


def _guard_xhs_create(cfg, run_one, block_or_record, buyer_id) -> str:
    """She has no live plan (by her userId): "" when so; LIVE_PLAN or why it could not be told."""
    groups = P._plan_groups(cfg, run_one, block_or_record, "plans")
    step = block_or_record["steps"][-1]
    step["name"], step["label"] = "guard", "核对：她有没有在跑的定向计划（只读）"
    if groups is None:
        return "查不到她有没有在跑的定向计划：" + "；".join(step["problems"][-1:])
    hers = P._her_live(groups, buyer_id)
    if hers:
        step["verdict"] = "blocked"
        step["problems"].append(LIVE_PLAN)
        return LIVE_PLAN
    step["facts"] = []
    return ""


def _guard_xhs_group(cfg, run_one, block_or_record, group_id) -> tuple:
    """The plan group is live; ``(buyer ids, problem)``."""
    run = run_one([cfg["node"], P.CLI_FILES["xhs"], "direct-plans", f"--group-id={group_id}", "--raw"], "xhs", False)
    data = P.parse_json(run.stdout)
    rec = P._step("guard", "核对：这个定向计划还在跑、指定的买手是谁（只读）", run, False)
    rec["raw"] = ""
    block_or_record["steps"].append(rec)
    group = data.get("group") if isinstance(data, dict) else None
    raw = data.get("raw") if isinstance(data, dict) else None
    if run.exit_code != 0 or not isinstance(group, dict) or group.get("groupId") != group_id or not isinstance(raw, dict):
        rec["verdict"] = P._EXIT_VERDICT.get(run.exit_code) or "error"
        why = "这个定向计划没读成：" + (P._exit_problem(run) if run.exit_code or run.error or run.stopped else "读到的不是它")
        rec["problems"].append(why)
        return [], why
    if group.get("status") not in P.PLAN_LIVE:
        rec["verdict"] = "blocked"
        why = "这个定向计划不在推广中了，不能往里加"
        rec["problems"].append(why)
        return [], why
    rec["verdict"] = "ready"
    return [str(b) for b in raw.get("buyerIds") or []], ""


def _xhs_preview(cfg, run_one, block, action, spec) -> tuple:
    """The dry run (``tools/dry-execute.mjs``: reads, nothing sent) of the family's command: ``(body, step)``."""
    dry = (cfg["dirs"]["xhs"] / P.XHS_DRY_RUN).is_file()
    if not dry:
        rec = _plain_step("preview", "演练：没有只读演练工具（tools/dry-execute.mjs）", "unavailable",
                          ["这台电脑的小红书命令行里没有只读演练工具：万能工具不做没演练过的写"])
        block["steps"].append(rec)
        return None, rec
    run = run_one([cfg["node"], P.XHS_DRY_RUN, *spec["command"], *action["argv"]], "xhs", False)
    data = P.parse_json(run.stdout)
    rows = P._rows(data)
    rec = P._step("preview", f"演练：{spec['label']}（只读，不发送）", run, False)
    block["steps"].append(rec)
    refused = re.search(r"writes refused:\s*(\d+)", str(run.stderr or ""))
    code = P._code_of(data, run.stderr)
    if run.error or run.stopped or not rows:
        rec["verdict"] = P._code_verdict(code) or P._EXIT_VERDICT.get(run.exit_code) or "error"
        rec["problems"].append(P._exit_problem(run) if run.exit_code or run.error or run.stopped else "演练没有输出结果")
        return None, rec
    body, verdict = None, "ready"
    if len(rows) != 1 or not refused or int(refused.group(1)) != 1:
        # (ONE write: exactly one row, exactly one write the dry run refused to send)
        rec["verdict"] = "error"
        rec["problems"].append(f"演练里不是正好一个写（{len(rows)} 行、拦下 {refused.group(1) if refused else 0} 个写）："
                               "核对不了，不能批准")
        return None, rec
    for row in rows:
        outcome = row.get("outcome")
        if outcome == "INDETERMINATE":
            req = row.get("request") if isinstance(row.get("request"), dict) else {}
            body = req.get("body") if isinstance(req.get("body"), dict) else body
            continue
        verdict = "blocked" if outcome in ("STATE_CONFLICT", "NO_CHANGE_NEEDED") else (P._code_verdict(code) or "blocked")
        if outcome == P.VERIFIED:
            verdict = "error"
            rec["problems"].append("只读演练居然报告写成功了：先到千帆看一眼")
        rec["problems"].append(P._clip(f"{outcome}：{row.get('detail') or ''}", 500))
    if verdict == "ready" and body is None:
        verdict = "error"
        rec["problems"].append("演练没给出要写的内容（request.body）：核对不了，不能批准")
    state = data.get("state") if isinstance(data, dict) else None             # (the page's own words, as the fixed
    for warning in (state or {}).get("warnings") or [] if isinstance(state, dict) else []:   # action shows them)
        rec["facts"].append(P._fact("页面提示", warning))
    window = data.get("window") if isinstance(data, dict) else None
    if isinstance(window, dict):
        rec["facts"].append(P._fact("有效期", f"{window.get('start')} 起，{window.get('end')}"))
    _mask_step(rec)
    rec["verdict"] = verdict
    return body, rec


def _mask_step(rec: dict) -> None:
    """A step's facts and problems as the owner sees them: ids by their last 4 (``mask_text``)."""
    rec["facts"] = [P._fact(mask_text(f.get("label")), mask_text(f.get("value"))) for f in rec["facts"]]
    rec["problems"] = [mask_text(p) for p in rec["problems"]]


def _dy_preview(cfg, run_one, block, action, spec) -> tuple:
    """The CLI's own preview (no --execute): ``(description, step)``; it must say executed false, platformWrites 0."""
    argv = [cfg["node"], P.CLI_FILES["dy"], *spec["command"], *action["argv"], *spec["fixed"], *identity_flags(cfg, "dy")]
    run = run_one(argv, "dy", False)
    data = P.parse_json(run.stdout)
    rows = P._rows(data)
    rec = P._step("preview", f"预览：{spec['label']}（不带 --execute）", run, False)
    block["steps"].append(rec)
    if rows and all(r.get("unlocated") and P._NEEDS_PROMOTION in str(r.get("detail") or "") for r in rows):
        rec["verdict"] = "blocked"
        rec["problems"].append("这个商品还没在百应推广：万能工具不建推广，用现成的专属佣金动作（dy.designated_commission）")
        return None, rec
    rec["verdict"] = P._preview_verdict(run, data, rows, rec)
    if isinstance(data, dict):
        P._dy_facts("designated", data, rec, {})       # (策略变更提醒, 不能加 and why, 低佣金规则: kept)
        if data.get("executed") is not False or data.get("platformWrites") not in (0, None):
            rec["verdict"] = "error"
            rec["problems"].append("预览说它写了平台（executed / platformWrites 不是 false / 0）：先到百应看一眼")
    if rec["verdict"] != "ready":
        _mask_step(rec)
        return None, rec
    if len(rows) != 1:
        rec["verdict"] = "error"
        rec["problems"].append(f"预览里不是正好一个商品（{len(rows)} 行）：核对不了，不能批准")
        return None, rec
    row = rows[0]
    m = re.search(r"fixed commission (\d+)%", str(row.get("detail") or ""))
    verdicts = (((data.get("creators") or {}).get("check") or {}).get("verdicts") or []) if isinstance(data, dict) else []
    uids = sorted(str(v.get("uid")) for v in verdicts if isinstance(v, dict) and v.get("uid"))
    desc = {"product": str(row.get("targetId") or ""), "rate": m.group(1) if m else None, "uids": uids,
            "end": "long" if "长期有效" in str(row.get("detail") or "") or "ends never" in str(row.get("detail") or "") else None}
    _mask_step(rec)
    return desc, rec


def _would_write(family: str, body) -> tuple:
    """``(canonical, problem)``: the stable parts of what the preview would write (xhs: the body's name, buyers, items
    and rates; dy: product, rate, creators, end), in a fixed order; a problem when they cannot be read."""
    if family == "dy.designated":
        if not isinstance(body, dict) or not body.get("product") or body.get("rate") is None or not body.get("uids"):
            return None, "预览没说清要写什么（商品、佣金、达人）：核对不了，不能批准"
        return {"items": [[body["product"], body["rate"]]], "creators": body["uids"], "end": body.get("end")}, ""
    if not isinstance(body, dict):
        return None, "演练没给出要写的内容：核对不了，不能批准"
    infos = body.get("plan_infos")
    if not isinstance(infos, list) or not infos:
        return None, "要写的内容里没有商品（plan_infos）：核对不了，不能批准"
    items = []
    for info in infos:
        if not isinstance(info, dict) or not P._XHS_ID.match(str(info.get("item_id") or "")):
            return None, "要写的内容里有一行看不懂：核对不了，不能批准"
        items.append([str(info["item_id"]), str(info.get("distributor_rate"))])
    group = body.get("group_info") if isinstance(body.get("group_info"), dict) else {}
    buyers = group.get("distributor_ids")
    out = {"items": sorted(items), "name": group.get("name"),
           "creators": sorted(str(b) for b in buyers) if isinstance(buyers, list) else None,
           "group": body.get("group_id")}
    return out, ""


def digest(canonical) -> str:
    return hashlib.sha256(json.dumps(canonical, sort_keys=True, ensure_ascii=False).encode("utf-8")).hexdigest()


def _limits_agree(family: str, got: dict, canonical: dict, cfg: dict) -> str:
    """The numbers checked a second time on what would be written: every rate within the cap, and the same as the
    flags'; "" when they agree."""
    want = sorted([i["item_id"], i["rate"]] for i in got.get("items") or [])
    seen = []
    for item, rate in canonical["items"]:
        try:
            value = Decimal(str(rate))
        except Exception:
            return "要写的佣金率读不懂：不能批准"
        lim = P._limits(cfg.get("limits"))
        if not (Decimal(0) < value <= Decimal(P.COMMISSION_CAP)) or value > Decimal(str(lim["max_commission_rate"])):
            return f"要写的佣金率 {rate}% 超过上限（{lim['max_commission_rate']}%）：不能批准"
        seen.append([item, P._plain(value)])
    if sorted(seen) != sorted([i, P._plain(Decimal(r))] for i, r in want):
        return "要写的商品和佣金和参数对不上：不能批准"
    if family == "xhs.plan_create":
        if canonical.get("creators") != [got["buyer_id"]] or canonical.get("name") != got.get("name"):
            return "要写的买手或计划名和参数对不上：不能批准"
    if family == "dy.designated" and canonical.get("creators") != [got["uid"]]:
        return "要核对的达人和参数对不上：不能批准"
    return ""


def _title(catalog, platform: str, item: str) -> str:
    entry = P.catalog_item(catalog, platform, item) or {}
    return P._clip(entry.get("title") or "（目录里没有标题）", 24)


def render(action: dict, got: dict, sources: list, cfg: dict, catalog, reads: list) -> list:
    """The owner's lines (3–6 and what was read while drafting): what, for whom (her nickname and fans as the platform
    has them, 「请核对是不是她」), which styles and price, the rate, what happens after 执行, what cannot be undone.  Only
    the last 4 of any id."""
    family = action["family"]
    spec = FAMILY_TABLE[family]
    who = next((s for s in sources if s.get("nick")), sources[0] if sources else {})
    whom = (f"{who.get('nick') or '（没读到昵称）'}" + (f"（粉丝 {who['fans']}）" if who.get("fans") is not None else "")
            + (f"，ID 尾号 {who['id'][-4:]}" if who.get("id") else "") + "：请核对是不是她")
    platform = spec["cli"] if spec["cli"] != "dy" else "dy"
    items = got.get("items") or []
    goods = "；".join(f"{_title(catalog, platform, i['item_id'])}（尾号 {i['item_id'][-4:]}）"
                     + (f" {i['rate']}%" if i.get("rate") else "") for i in items[:6])
    if len(items) > 6:
        goods += f"；还有 {len(items) - 6} 款"
    lines = [P._fact("给谁", whom), P._fact("什么款、佣金", goods)]
    if family == "xhs.plan_create":
        lines.append(P._fact("计划", f"「{got.get('name')}」，长期有效"))
        after = "建好计划，读回它的口令填进回复（{口令}），核验成功才把回复发给她"
        if cfg.get("xhs_plan_coupons"):
            lines.append(P._fact("专属券", "专属券要手动建（万能工具这一版不建券）"))
    elif family == "xhs.plan_item_add":
        lines.append(P._fact("计划", f"她在跑的计划（ID 尾号 {got['group_id'][-4:]}）"))
        after = "把这几款加进她的计划，读回口令；核验成功才把回复发给她"
    else:
        after = "百应建一条指定达人佣金策略（长期有效），核验成功才把回复发给她"
        lines.append(P._fact("没核对的", "没查邀约台账：发过邀约卡（卡上开过佣金）的达人先在百应看一眼"))
    lines.append(P._fact("执行以后", after))
    lines.append(P._fact("撤不撤得回", spec["undo"]))
    views = list(dict.fromkeys(e.get("view") for e in reads if e.get("view")))
    if views:
        lines.append(P._fact("起草时查了", "、".join(VIEWS[v]["about"].split("：")[0] + "·" + v for v in views if v in VIEWS)[:300]))
    lines.append(P._fact("模型写的说明", mask_text(action.get("about"))))     # (the model's words: last, masked)
    return lines


def preview(action: dict, cfg: dict, catalog, run_one, block: dict, context: dict) -> None:
    """The ``cli.run`` preview, into ``block``: 独享款, provenance, guard reads, the adapter's preview, the numbers again on
    the body, the digest; ``block["run"]`` what an approval runs; the owner's lines (``render``) the block's facts."""
    family = action["family"]
    spec = FAMILY_TABLE[family]
    got = parsed(action, catalog=catalog, limits=cfg.get("limits"))
    reads = context.get("reads") or []
    found = log_ids(reads)
    known = {str(k).lower() for k in context.get("known") or ()}
    given = {s["id"].lower(): s for s in _sources(context.get("sources"))}
    held = reserved_line(action, got, cfg, catalog, context.get("douyin_ids") or ())
    if held:
        block["steps"].append(P._reserved_step(held))
        return
    sources = []
    flags = _parse_argv(action["argv"], spec)
    for flag in spec["creators"]:
        ident = str(flags[flag]).strip()
        key, allowed = ident.lower(), FLAG_KINDS.get(flag, ())
        src = found.get(key) if (found.get(key) or {}).get("kind") in allowed else None
        if src is not None:
            sources.append({"id": ident, "from": "read", **{k: v for k, v in src.items() if v is not None}})
        elif (given.get(key) or {}).get("kind") in allowed and given[key].get("nick"):
            sources.append(given[key])                   # (the execution: the approval's, the bot checked them)
        else:
            why = NO_NICK if key in known else NO_SOURCE
            block["steps"].append(_plain_step("provenance", "核对：这个号是哪里来的", "blocked", [why]))
            return
    extra = {}
    if family == "xhs.plan_create":
        if _guard_xhs_create(cfg, run_one, block, got["buyer_id"]):
            return
    elif family == "xhs.plan_item_add":
        buyers, why = _guard_xhs_group(cfg, run_one, block, got["group_id"])
        if why:
            return
        hers = [b for b in buyers if (found.get(b.lower()) or given.get(b.lower()) or {}).get("kind") == "buyer"]
        if len(buyers) != 1 or not hers:
            block["steps"][-1]["verdict"] = "blocked"
            block["steps"][-1]["problems"].append(
                "这个计划指定的买手不是起草时查到的她（或者不止一位）：不往里加" if buyers else "这个计划没有指定买手")
            return
        extra["buyer_id"] = hers[0]
        src = found.get(hers[0].lower()) or given.get(hers[0].lower()) or {}
        sources.append({"id": hers[0], "from": "read",
                        **{k: v for k, v in src.items() if k in ("nick", "fans", "view", "kind") and v is not None}})
    body, rec = (_dy_preview if spec["cli"] == "dy" else _xhs_preview)(cfg, run_one, block, action, spec)
    if body is None:
        return
    canonical, problem = _would_write(family, body)
    problem = problem or _limits_agree(family, got, canonical, cfg)
    if problem:
        rec["verdict"] = "error"
        rec["problems"].append(problem)
        return
    recipes = recipes_of(action)
    block["facts"].extend(rec["facts"])                  # (the platform's own lines first, the model's words last)
    rec["facts"] = []
    block["run"] = {"steps": ["write", "readback"] if recipes else ["write"],
                    "commands": [{"cli": spec["cli"], "argv": list(action["argv"])}],
                    "would_write": digest(canonical), "recipes": recipes, "sources": sources, **extra}
    block["facts"].extend(render(action, got, sources, cfg, catalog, reads))


def reserved_line(action: dict, got: dict, cfg: dict, catalog, ids=()) -> str:
    """独享款 on the fixed action the family stands for (``platforms.reserved_problem``)."""
    spec = FAMILY_TABLE[action["family"]]
    items = [i["item_id"] for i in got.get("items") or []]
    fixed = {"action": spec["canonical"], "item_id": items[0] if items else "",
             "creator_platform_id": got.get("buyer_id") or got.get("uid") or ""}
    return P.reserved_problem(fixed, cfg, catalog, ids=ids, items=items)


def execute(raw, cfg: dict, *, plan, key: str, ledger, catalog, run_one, context: Optional[dict] = None,
            cancelled=None) -> dict:
    """A ``cli.run``, approved (inside the CLI lock): checked again, 独享款 and the guard reads again, previewed AGAIN and
    its digest compared (drift: NOT_RUN), the cancel asked, the key claimed (ALREADY_RUN), the ONE write with the
    identity flags and --execute, its result, the read-backs."""
    out = P.record("NOT_RUN")
    out["key"] = str(key)
    try:
        action = P.check_action(raw, catalog=catalog, limits=cfg.get("limits"), families=(cfg.get("generic") or {}).get(
            "families") or ())
        approved = P.check_plan(action, plan)
        if catalog is None:
            raise _err("no_catalog", "这台电脑上没有商品目录了，不执行")
    except P.ActionError as e:
        out["problems"].append(f"没有执行：{e}")
        return out
    family = action["family"]
    spec = FAMILY_TABLE[family]
    if spec["cli"] not in cfg.get("dirs", {}):
        out["problems"].append(f"没有执行：这台电脑没有配置{P.PLATFORMS[spec['cli']]}的命令行项目")
        return out
    context = context or {}
    again = {"version": 1, "action": action, "verdict": "ready", "problems": [], "facts": [], "steps": [], "run": {}}
    preview(action, cfg, catalog, run_one, again, {**context, "sources": approved.get("sources"), "reads": [],
                                                   "known": ()})
    out["steps"].extend(again["steps"])
    ready = all((s.get("verdict") or "error") == "ready" for s in again["steps"]) and again["run"]
    if not ready:
        why = "；".join(p for s in again["steps"] for p in s.get("problems") or []) or "预览没通过"
        out["problems"].append(f"没有执行：执行之前再核对了一次，没通过（{P._clip(why, 300)}），平台没有动")
        return out
    if again["run"]["would_write"] != approved["would_write"]:
        out["problems"].append(DRIFT)
        return out
    if approved.get("buyer_id") and again["run"].get("buyer_id") != approved["buyer_id"]:
        out["problems"].append(DRIFT)
        return out
    if cancelled is not None and P._says_cancel(cancelled):
        out["problems"].append("没有执行：任务在开始写平台之前被取消了，平台没有动")
        return out
    kept = {k: v for k, v in context.items() if k in P.LEDGER_CONTEXT}
    try:
        earlier = P.claim(ledger, key, {"key": key, "status": "started", "started_at": time.time(), "action": action,
                                        "run": approved, **kept})
    except (P.ActionError, OSError) as e:
        out["problems"].append(f"没有执行：执行台账写不了（{e}）")
        return out
    if earlier is not None:
        out["outcome"] = "ALREADY_RUN"
        out["problems"].append("这次批准已经执行过（或者执行到一半中断了），不会再执行；结果以平台后台为准")
        return out
    try:
        argv = [cfg["node"], P.CLI_FILES[spec["cli"]], *spec["command"], *action["argv"], *spec["fixed"],
                *identity_flags(cfg, spec["cli"]), "--execute"]
        run = run_one(argv, spec["cli"], True)
        data = P.parse_json(run.stdout)
        rec = P._step("write", f"执行：{spec['label']}（只发一次）", run, True)
        rec["outcome"] = P._execute_outcome(run, data, P._rows(data), rec)
        out["steps"].append(rec)
        outcome = rec["outcome"]
        got = parsed(action, catalog=catalog, limits=cfg.get("limits"))
        if spec["cli"] == "xhs":
            out["created"].update(P._xhs_created(data, "xhs.direct_plan"))
            if family == "xhs.plan_item_add":
                out["created"]["group_id"] = got["group_id"]
        if outcome in P._DONE and approved["recipes"]:
            group = out["created"].get("group_id")
            buyer = got.get("buyer_id") or approved.get("buyer_id")
            if not group or not buyer:
                out["problems"].append("写好了，但没读回计划 ID：口令读不了，请到千帆「定向计划」里找到它，把口令复制给她")
                outcome = "PARTIAL"
            else:
                P._read_code(cfg, run_one, out, group, {"buyer_id": buyer, "name": got.get("name") or "",
                                                        "items": got.get("items") or []}, existing=False)
                back = out["steps"][-1]
                back["name"] = "readback"
                if back.get("outcome") not in P._DONE:
                    outcome = "PARTIAL"
        out["outcome"] = P.VERIFIED if outcome in P._DONE else outcome
    except Exception as e:                               # a bug here: what the CLI did is not known
        out["outcome"] = "INDETERMINATE"
        out["problems"].append(f"执行出错：{P._clip(e, 200)}；先到平台后台核对")
    finally:
        out["finished_at"] = time.time()
        try:
            P.settle(ledger, key, {"key": key, "status": "done", "action": action, "run": approved,
                                   "finished_at": out["finished_at"],
                                   "record": {k: v for k, v in P.without_code(out).items() if k != "steps"}, **kept})
        except Exception:
            pass
    return out


# ── the prompt (Part A's note; Part B's note) ────────────────────────────────────────────────────────────────────

READ_NOTE = (
    "\n【查平台 platform_read】这台电脑让你自己查平台（只读，不会改任何东西）：工具 " + TOOL_NAMES[0] + "（view + args）和 "
    + TOOL_NAMES[1] + "（看一条命令的 --help）。能查的 view：" + "；".join(
        f"{name}（{spec['about']}；args：{'、'.join(spec['args'])}）" for name, spec in VIEWS.items())
    + "。要填平台动作（尤其 cli.run）以前，先查清楚她的号、商品、她现在的计划，不要猜；一个任务最多查 "
    + str(READS_PER_JOB) + " 次。查到的号、ID 只用在平台动作里，回复里不要写她的任何号码或 ID。"
    "查了平台的草稿一律等运营看过再发。"
)


def write_note(families) -> str:
    """Part B's note: the families on and how to write a ``cli.run``."""
    lines = []
    for family in families:
        spec = FAMILY_TABLE[family]
        lines.append(f"  · {family}：{spec['label']}；argv 要有 {'、'.join(spec['required'])}，能用 "
                     f"{'、'.join(spec['allowed'])}；读回：{'、'.join(spec['recipes']) or '没有'}")
    return (
        "\n【万能工具 cli.run】现成的平台动作办不了、可平台上确实该办的事（比如她没寄样、自己买的款要口令），可以填 platform_action = "
        "{\"action\": \"cli.run\", \"family\": 类别, \"argv\": [\"--名字=值\", …], \"then\": [{\"read\": 读回}], \"about\": "
        "\"一句话说要做什么（80 字以内）\"}。argv 是参数列表、不是一整行命令；命令本身、--execute、账号核对由系统加，写了就拒。"
        "一次只做一件写。能用的类别：\n" + "\n".join(lines) + "\n"
        "先用 platform_read 查清楚她的号（userId / UID 必须是查到的，或者系统给过的）、商品（kb/products.md 里的）、她现在的计划"
        "（xhs.plan_create 要她没有在跑的计划；有就用 xhs.plan_item_add 往那个计划里加）；佣金率按 kb/ 的规则、不超过上限。"
        "现成的动作能办的用现成的。reply_draft 写成执行成功以后发给她的话（读回口令的可以写 {口令}）。系统先预览，运营「执行」以后才真的写。"
    )
