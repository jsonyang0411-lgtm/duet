"""The creator-picking site as three small tools: status, a configurable tier recommendation, and a personal link.

Only ``site_make_link`` changes anything (one link through the site's management API).  It never sends a WeChat message:
the fixed wording comes back for the model to put through the ordinary send proposal.
"""

from __future__ import annotations

import re

from ...influencer import tiers
from ..base import LOCAL, READ, Ctx, Registry, Tool, ToolError, ToolResult
from ..dossier import Dossiers, DossierError
from .local_tools import one_line
from tools.claude_relay import sample_site as site_api

STR = {"type": "string"}
DEFAULT_RULES = {
    "dy": {"low_max_sales": 250000, "mid_max_sales": 1000000, "low_items": 3, "mid_items": 5, "high_items": 10},
    "xhs": {"low_max_sales": 500000, "mid_max_sales": 1000000, "low_items": 3, "mid_items": 5, "high_items": 10},
    "default_items": 3,
}
METRICS = {"dy": ("sales30d", "近 30 日销售总额"), "xhs": ("liveAvg", "直播场均销售额")}


def _client(settings):
    try:
        return site_api.client_of(settings.config)
    except site_api.SiteError as e:
        raise ToolError(str(e))


def _number(value, fallback: float) -> float:
    return float(value) if isinstance(value, (int, float)) and not isinstance(value, bool) and value >= 0 else fallback


def _rules(settings, platform: str) -> dict:
    block = (settings.config.get("agent") or {}).get("site_tiers")
    if block is not None and not isinstance(block, dict):
        raise ToolError("agent.site_tiers 要是一个对象。")
    block = block or {}
    base = DEFAULT_RULES[platform]
    own = block.get(platform) or {}
    if not isinstance(own, dict):
        raise ToolError(f"agent.site_tiers.{platform} 要是一个对象。")
    return {**base, **own, "default_items": block.get("default_items", 3)}


def _dossier(settings, ref: str):
    if not ref:
        return None, ""
    store = Dossiers(settings.agent_home / "dossiers.db")
    try:
        cid = store.resolve(ref, strict=False)
        return store, store.read(cid)
    except DossierError as e:
        raise ToolError(str(e))


def _items(value, fallback: int) -> int:
    return int(value) if isinstance(value, (int, float)) and not isinstance(value, bool) and 1 <= value <= 30 else fallback


def _status(ctx: Ctx, args: dict) -> ToolResult:
    client, conf = _client(ctx.settings)
    try:
        value = client.status()
    except site_api.SiteError as e:
        raise ToolError(str(e))
    catalog = value.get("catalog") or {}
    submissions = value.get("submissions") or {}
    return ToolResult(
        f"选款网站已连接（owner {conf['owner']}，目录来源 {conf['catalog'].get('source') or '未配'}）。"
        f"目录第 {catalog.get('version', '—')} 版，{catalog.get('styles', 0)} 款；待拉取提交 {submissions.get('new', 0)} 份，"
        f"已取未回执 {submissions.get('taken', 0)} 份。")


def _tier(ctx: Ctx, args: dict) -> ToolResult:
    platform = str(args.get("platform") or "").lower()
    if platform not in METRICS:
        raise ToolError("platform 只能写 dy 或 xhs。")
    ref = str(args.get("creator_ref") or "").strip()
    store, profile = _dossier(ctx.settings, ref)
    account = str(args.get("account") or "").strip()
    if not account and store is not None:
        cid = store.resolve(ref, strict=False)
        rows = [r for r in store.accounts(cid) if r.get("kind") == {"dy": "dy_no", "xhs": "xhs_no"}[platform]
                and r.get("state") != "rejected"]
        if len(rows) == 1:
            account = str(rows[0]["value"])
    if not account:
        raise ToolError("没有她的平台账号：写 account，或先在档案里记一个唯一、未拒绝的账号。")
    try:
        data = tiers.run_jst_cli("lookup", "--platform", platform.upper(), "--no", account)
    except tiers.ERPNotReadyError as e:
        raise ToolError(f"聚水潭查不了：{e}")
    if not isinstance(data, dict) or not data.get("found"):
        return ToolResult("聚水潭没有查到这位买手：先核对平台和账号，不按猜测派高档链接。", untrusted=True)
    daren = data.get("daren") if isinstance(data.get("daren"), dict) else {}
    metric, label = METRICS[platform]
    band = daren.get(metric) or {}
    rules = _rules(ctx.settings, platform)
    available = (isinstance(band, dict) and band.get("available")
                 and isinstance(band.get("min"), (int, float)) and not isinstance(band.get("min"), bool))
    if not available:
        most = _items(rules.get("default_items"), 3)
        text = f"{label}没有可用数据：建议先按 {most} 顶（tier_level=0），由店主决定是否提高。"
    else:
        sales = float(band["min"])
        low = _number(rules.get("low_max_sales"), DEFAULT_RULES[platform]["low_max_sales"])
        mid = _number(rules.get("mid_max_sales"), DEFAULT_RULES[platform]["mid_max_sales"])
        if low > mid:
            raise ToolError("agent.site_tiers 的 low_max_sales 不能大于 mid_max_sales。")
        band_name = "low" if sales < low else "mid" if sales < mid else "high"
        most = _items(rules.get(f"{band_name}_items"), 3)
        level = {"low": 0, "mid": 1, "high": 2}[band_name]
        tier_label = str(rules.get(f"{band_name}_label") or {"low": "C档", "mid": "B档", "high": "A档"}[band_name])
        text = (f"{label}区间下限 {sales:g}：推荐 {tier_label}（tier_level={level}），最多 {most} 顶；"
                f"site_make_link 写 max_items={most}、tier_level={level}、tier_label={tier_label!r}。")
    if profile:
        text += "\n档案也已读到（其中若有老板另定的合作条件，先给店主看）：\n" + profile[:600]
    return ToolResult(text, untrusted=bool(profile))


def _link(ctx: Ctx, args: dict) -> ToolResult:
    ref = one_line(args.get("creator_ref"), "creator_ref", 64)
    if not re.fullmatch(r"[0-9A-Za-z:_-]{1,64}", ref):
        raise ToolError("creator_ref 只能是字母、数字、冒号、下划线或横线（不要写昵称）。")
    platform = str(args.get("platform") or "").lower()
    if platform not in METRICS:
        raise ToolError("platform 只能写 dy 或 xhs。")
    client, conf = _client(ctx.settings)
    most = args.get("max_items", conf["max_items"])
    days = args.get("expires_days", conf["expires_days"])
    level = args.get("tier_level", 0)
    for value, low, high, name in ((most, 1, 30, "max_items"), (days, 1, 90, "expires_days"), (level, 0, 3, "tier_level")):
        if isinstance(value, bool) or not isinstance(value, int) or not low <= value <= high:
            raise ToolError(f"{name} 要是 {low}–{high} 的整数。")
    label = args.get("tier_label", "")
    if not isinstance(label, str) or len(label.strip()) > 40 or any(ord(c) < 32 for c in label):
        raise ToolError("tier_label 最多 40 个字，不能有控制字符。")
    ask = args.get("ask_account", False)
    if not isinstance(ask, bool):
        raise ToolError("ask_account 只能写 true 或 false。")
    try:
        made = client.create_link(ref=ref, owner=conf["owner"], max_items=most, expires_days=days, ask_account=ask,
                                  platform=platform, tier_level=level, tier_label=label.strip())
    except site_api.SiteError as e:
        raise ToolError(str(e))
    url = str(made["url"])
    wording = conf["link_text"].replace("{url}", url)
    auto = "true" if most <= 5 else "false"
    note = "常规顶数，私信自动开启时可带 auto_ok=true。" if most <= 5 else "6 顶以上先留 auto_ok=false，请店主看条件。"
    return ToolResult(f"专属选款链接已建好（{platform}，{label.strip() or '未标档位'}，最多 {most} 顶）：{url}\n"
                      f"建议 auto_ok={auto}：{note}\n标准话术（用 propose_wechat_send 发出，别改 URL）：\n{wording}")


def register(registry: Registry, settings) -> None:
    registry.add(Tool("site_status", "查选款网站连接、目录版本/款数和待拉取提交数。",
                      {"type": "object", "properties": {}, "required": []}, READ, _status))
    registry.add(Tool("site_tier_check",
                      "按达人平台账号的聚水潭只读数据、档案和 agent.site_tiers 配置，推荐链接档位、最多选几顶。不写死业务阈值。",
                      {"type": "object", "properties": {"creator_ref": STR, "platform": {"type": "string", "enum": ["dy", "xhs"]},
                                                        "account": STR}, "required": ["platform"]}, READ, _tier))
    registry.add(Tool("site_make_link",
                      "为达人建专属选款链接，返回 URL 和标准话术；不直接发微信。参数与网站一致，大主播 6 顶以上先给店主看。",
                      {"type": "object", "properties": {"creator_ref": STR, "platform": {"type": "string", "enum": ["dy", "xhs"]},
                                                        "max_items": {"type": "integer", "minimum": 1, "maximum": 30},
                                                        "tier_level": {"type": "integer", "minimum": 0, "maximum": 3},
                                                        "tier_label": STR, "ask_account": {"type": "boolean"},
                                                        "expires_days": {"type": "integer", "minimum": 1, "maximum": 90}},
                       "required": ["creator_ref", "platform"]}, LOCAL, _link))
