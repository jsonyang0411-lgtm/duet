"""The ``WRITE`` tools: each one PREVIEWS (read-only) and files a proposal on the operator's confirmation card.

Nothing here changes anything outside this computer.  A tool writes the order file / the plan file into the work
folder (the only place it writes), previews through the guards that already exist (``platforms.preview`` under the CLI
lock, ``assist.py preview`` / the dry run of ``doc fill``) and, when the preview is ready, files it with
``ctx.proposals.propose``.  What happens next is up to the operator's own line (``执行 12``), read by code in
``Proposals.operator_line``; no tool here can approve, execute or settle anything.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import secrets
import time
import unicodedata
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from .. import cooperation, courier, picks, price_scope, pricecheck, sample_orders, shared_channel, sheetseen
from .. import proposals as P
from ..phones import phone_in
from ..base import WRITE, Ctx, Registry, Tool, ToolError, ToolResult

_CODE = re.compile(r"^[0-9A-Za-z][0-9A-Za-z_-]{2,63}$")
_ACCOUNT = re.compile(r"^[0-9A-Za-z_.][0-9A-Za-z_.-]{0,39}$")
_LINK = re.compile(r"^https://docs\.qq\.com/sheet/[A-Za-z0-9_-]{1,64}(\?tab=[A-Za-z0-9_-]{1,40})?$")
_CONTROL = re.compile(r"[\x00-\x1f\x7f-\x9f\u061c\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]")   # (and bidi marks, line separators)
_CELL_CONTROL = re.compile(r"[\x00-\x09\x0b-\x1f\x7f-\x9f\u061c\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]")  # (a cell may hold \n)
PLAN_KEYS = ("brand", "brand_col", "header_row", "style", "number_formats", "rows")        # tdocs.load_plan reads these
ROW_KEYS = ("sheet_row", "row", "name", "cells", "pictures", "links")
STYLE_KEYS = ("bold", "font_size", "horizontal_align", "vertical_align", "wrap_text",
              "font_color", "bg_color", "font_family", "italic", "strike_through", "underline")
CELL_MAX = 300                  # characters of one cell (or name, or link text); the card shows it in full
URL_MAX = 500
RECEIVER_KEYS = ("name", "phone", "province", "city", "district", "address")
LOAN_KEYS = ("studio", "asked_by", "for", "return_by")
PLATFORM_FIELDS = {
    shared_channel.ACTION: ("item_id", "creator_platform_id", "additional_uids", "title_prefix", "sku_ids",
                            "commission_rate", "channel_price", "wx_creator_ids", "wx_item_id"),
    "dy.designated_commission": ("item_id", "creator_platform_id", "commission_rate"),
    "dy.channel_goods": ("item_id", "creator_platform_id", "title_prefix", "sku_ids"),
    "dy.campaign_apply": ("channel_id", "creator_platform_id"),
    "xhs.direct_plan": ("creator_platform_id", "items_from", "item_id", "commission_rate", "styles"),
    "xhs.coupon_replace": ("creator_platform_id", "item_id"),
    "wx.designated_commission": ("item_id", "creator_platform_id", "commission_rate", "extra_item_ids"),
    "wx.exclusive_price": ("item_id", "creator_platform_id", "extra_item_ids"),
}
NOTHING_YET = "现在什么都没有做：要等店主自己回「执行 <编号>」才会做。"
UNKNOWN_CREATOR = "先用 find_creator / platform_read / dossier_read 找到这位达人，再提议"


def _need(ctx: Ctx):
    if ctx.proposals is None:
        raise ToolError("这次运行没有开确认卡（没有 Proposals）：不能提议，什么都没做。")
    return ctx.proposals


def _known(ctx: Ctx, creator: Any) -> None:
    """The creator's id must be one this session's reads have shown (``ctx.known``): an id the model made up, took from
    a chat line or read off a picture is not a reason to write to a platform or ship a parcel."""
    text = str(creator or "").strip()
    known = ctx.known
    if text and (text in known or text.lower() in {str(k).strip().lower() for k in known}):
        return
    raise ToolError(f"这位达人（{P.tail(text)}）这次对话里还没有查到过，不能提议：{UNKNOWN_CREATOR}。")


def _text(value: Any, what: str, limit: int = 200, one_line: bool = True) -> str:
    if not isinstance(value, str) or not value.strip():
        raise ToolError(f"{what} 要写，是一段文字。")
    text = value.strip()
    if len(text) > limit or (one_line and _CONTROL.search(text)):
        raise ToolError(f"{what} 写一行，最多 {limit} 个字。")
    return text


def _only(args: dict, allowed) -> None:
    extra = sorted(set(args) - set(allowed))
    if extra:
        raise ToolError("不认识这些参数：" + "、".join(map(str, extra)))


def _inside(ctx: Ctx, rel: str) -> str:
    """A file the model names, as a path inside the work folder (never outside, never through a link out)."""
    root = Path(ctx.workspace).resolve()
    try:
        real = (root / rel).resolve(strict=True)
        real.relative_to(root)
    except (OSError, ValueError, RuntimeError):
        raise ToolError(f"图片 {rel} 不在工作目录里（或者不存在）：只能用工作目录里的文件。")
    return str(real.relative_to(root)).replace(os.sep, "/")


def _write(ctx: Ctx, folder: str, value: dict) -> Tuple[str, str]:
    """The order / plan file: new, private (0600), inside the work folder.  ``(relative path, sha256)``."""
    root = Path(ctx.workspace).resolve()
    where = root / folder
    where.mkdir(parents=True, exist_ok=True)
    try:
        where.resolve().relative_to(root)
    except ValueError:
        raise ToolError(f"工作目录里的「{folder}」指到了别处：不写。")
    name = f"agent-{time.strftime('%Y%m%d-%H%M%S')}-{secrets.token_hex(3)}.json"
    data = json.dumps(value, ensure_ascii=False, indent=1).encode("utf-8")
    fd = os.open(str(where / name), os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, "wb") as f:
        f.write(data)
    return f"{folder}/{name}", hashlib.sha256(data).hexdigest()


def _file_proposal(ctx: Ctx, kind: P.Kind, rel: str, payload: dict) -> ToolResult:
    """Keep an unverified courier draft locally. Remove other rejected order files."""
    keep = False
    try:
        pv = P.preview_now(kind, payload)
        if not pv.ok:
            reason = P.refusal(pv)
            keep = "快递代码或服务名称未核实" in reason and payload.get("action") in ("jst.sample_order", "jst.loan_order")
            raise ToolError(reason + (f"（草稿 {rel}）" if keep else ""), untrusted=True)
        payload = {**payload, **pv.payload}
        return ToolResult(ctx.proposals.propose(ctx, kind.name, kind.title(payload), pv.lines, payload, run=pv.run,
                                                images=pv.images))
    except BaseException:
        if keep:
            raise
        try:
            (Path(ctx.workspace) / rel).unlink()
        except OSError:
            pass
        raise


# ── orders: a sample order, a loan, a return order ───────────────────────────────────────────────────────────────

def _receiver(value: Any) -> dict:
    if not isinstance(value, dict) or set(value) - set(RECEIVER_KEYS):
        raise ToolError("receiver 要写这几项：" + "、".join(RECEIVER_KEYS))
    out = {k: _text(value.get(k), f"receiver.{k}", 200) for k in RECEIVER_KEYS}
    if len(out["phone"]) > 20:
        raise ToolError("receiver.phone 写聊天里读到的〈手机N〉，或者手机号。")
    return out


def _hats(ctx: Ctx, value: Any) -> list:
    if not isinstance(value, list) or not 1 <= len(value) <= 10:
        raise ToolError("hats 要列出寄哪几顶（1 到 10 顶）：每顶写编码。")
    out = []
    for hat in value:
        hat = {"code": hat} if isinstance(hat, str) else hat
        if not isinstance(hat, dict) or set(hat) - {"code", "photo", "sku_id", "qty", "item_id", "title", "reference"}:
            raise ToolError("hats 的每一顶写成编码，或者 {code, photo, sku_id, qty}；实时店铺商品另带 item_id、title。")
        code = _text(hat.get("code"), "hats.code", 64).upper()
        if not _CODE.match(code):
            raise ToolError(f"「{code}」不像聚水潭的编码。")
        one: Dict[str, Any] = {"code": code}
        if "reference" in hat:
            ref = hat["reference"]
            if not isinstance(ref, dict):
                raise ToolError("reference 要写原商品的核对依据。")
            _only(ref, ("link", "shop_id", "item_id", "sku_id", "properties", "pic"))
            one["reference"] = {k: _text(v, k, 1000) for k, v in ref.items()}
        if hat.get("photo") not in (None, ""):
            one["photo"] = _inside(ctx, _text(hat["photo"], "hats.photo", 300))
        if hat.get("sku_id") not in (None, ""):
            one["sku_id"] = _text(hat["sku_id"], "hats.sku_id", 40)
        if hat.get("item_id") not in (None, "") or hat.get("title") not in (None, ""):
            one["item_id"] = _text(hat.get("item_id"), "hats.item_id", 64)
            one["title"] = _text(hat.get("title"), "hats.title", 100)
            if not one.get("sku_id"):
                raise ToolError("实时店铺商品的每一顶要同时写 item_id、title、sku_id（照 shop_goods 的选中结果）。")
        if hat.get("qty") is not None:
            if isinstance(hat["qty"], bool) or not isinstance(hat["qty"], int) or not 1 <= hat["qty"] <= 5:
                raise ToolError("hats.qty 是 1 到 5 的整数（预览会按规矩再查一遍）。")
            one["qty"] = hat["qty"]
        out.append(one)
    return out


def _selected_hats(ctx, hats):
    """An answer may confirm the same colour in several cells. Count it once and keep its first number."""
    selection = getattr(ctx, "sample_selection", None)
    if not selection:
        return hats
    m = selection["map"]
    pairs, why = picks.chosen_of(m, selection["picks"])
    if why or set(n for n, _ in pairs) != set(m["pictures"]):
        raise ToolError("还有图片未确认，先核齐所有图色再整单预览。")
    chosen = {}
    for n, letter in sorted(pairs, key=lambda pair: int(pair[0])):
        code = picks.letters_of(m, n)[letter]["code"].upper()
        photo = _inside(ctx, m["pictures"][n])
        if not m["shas"].get(n) or sheetseen.file_sha(Path(ctx.workspace) / photo) != m["shas"][n]:
            raise ToolError(f"第 {n} 张原图已变化，请重新对图。")
        chosen.setdefault(code, []).append(photo)
    wanted = {}
    for hat in hats:
        code = hat["code"]
        if code not in chosen or hat.get("photo", chosen[code][0]) not in chosen[code]:
            raise ToolError("与本次确认的图色不符，不能扩选色卡或替换原图。")
        normalized = dict(hat, photo=chosen[code][0])
        if code in wanted and normalized != wanted[code]:
            raise ToolError(f"{code} 重复且规格或数量不一致，请核对。")
        wanted[code] = normalized
    if wanted.keys() != chosen.keys():
        raise ToolError("未包含全部确认图色，请核齐整批再预览，不拆单。")
    return [wanted[c] for c in chosen]


def _sample(settings, ctx: Ctx, args: dict) -> ToolResult:
    _need(ctx)
    _only(args, ("creator_platform", "creator_account", "creator_uid", "shop", "cost_shop", "hats", "receiver", "logistics",
                 "again", "loan", "allow_repeat"))
    if args.get("again") is not None and not isinstance(args["again"], bool):
        raise ToolError("again 只能是 true 或 false。")
    if args.get("allow_repeat") is not None and not isinstance(args["allow_repeat"], bool):
        raise ToolError("allow_repeat 只能是 true 或 false。")
    again, repeat = args.get("again") is True, args.get("allow_repeat") is True
    spec: Dict[str, Any] = {}
    loan = args.get("loan")
    if loan is not None:                                    # a 借样单: the boss's own word only (rules/寄样.md)
        if again or repeat or any(args.get(k) for k in ("creator_platform", "creator_account", "creator_uid", "shop", "cost_shop")):
            raise ToolError("借样单不挂达人的平台号、没有「再寄一张」和 allow_repeat：loan 里写借给谁，别的都不写。")
        if not isinstance(loan, dict) or set(loan) != set(LOAN_KEYS):
            raise ToolError("loan 要写这几项（一项不多、一项不少）：" + "、".join(LOAN_KEYS))
        spec["loan"] = {k: _text(loan[k], f"loan.{k}", 30 if k == "studio" else 120) for k in LOAN_KEYS}
        action, creator = "jst.loan_order", spec["loan"]["studio"]
    else:
        platform = args.get("creator_platform")
        if platform not in ("dy", "xhs"):
            raise ToolError("creator_platform 写她带货的平台：dy（抖音）或 xhs（小红书）。不知道就先问店主，不建线下单。")
        given = [k for k in ("creator_account", "creator_uid") if args.get(k) not in (None, "")]
        if len(given) != 1:
            raise ToolError("她的号只写一个：creator_account（抖音号 / 小红书号）或 creator_uid（UID）。")
        creator = _text(args[given[0]], given[0], 40)
        if not _ACCOUNT.match(creator):
            raise ToolError(f"{given[0]} 不像一个号（只有字母、数字、下划线、点、横线）。")
        _known(ctx, creator)
        spec.update(creator_platform=platform, **{given[0]: creator})
        if args.get("shop") not in (None, ""):
            if args["shop"] not in ("dy", "xhs", "tb", "erp"):
                raise ToolError("shop 只能是 dy、xhs、tb 或 erp（整单商家编码）；达人平台不随它改变。")
            spec["shop"] = args["shop"]
        if args.get("cost_shop") not in (None, ""):
            if args["cost_shop"] not in ("dy", "xhs", "tb"):
                raise ToolError("cost_shop 是独立的归属成本店铺，只能是 dy、xhs 或 tb。")
            spec["cost_shop"] = args["cost_shop"]
        if repeat:                                          # (P11: she was sent one of these before: 聚水潭 is told allowRepeat)
            spec["allow_repeat"] = True
        action = "jst.sample_order"
    spec["hats"] = _hats(ctx, args.get("hats"))
    if spec.get("shop") == "erp" and any(k in h for h in spec["hats"] for k in ("sku_id", "item_id", "title")):
        raise ToolError("整单 ERP 选货只写 code、photo、qty，不能混入店铺商品。")
    if loan is not None and any(k in h for h in spec["hats"] for k in ("sku_id", "item_id", "title", "reference")):
        raise ToolError("借样单的 hats 不收 sku_id / item_id / title（只有 code、photo、qty）。")
    spec["receiver"] = _receiver(args.get("receiver"))
    note = ""
    if args.get("logistics") not in (None, ""):
        spec["logistics"] = _text(args["logistics"], "logistics", 30).upper()
    elif loan is None:                                      # (P8.6: nobody named a courier: ``agent.sample_logistics`` does; a loan keeps its own default)
        code, note = courier.choose(settings, platform, creator, ctx.sales.get(f"{platform}:{creator.lower()}"))
        if code:
            spec["logistics"] = code
    if loan is None:
        spec["hats"] = _selected_hats(ctx, spec["hats"])
        sample_orders.complete_batch(ctx, spec)
        agreement = cooperation.prepare(ctx, creator, spec["hats"])
    rel, sha = _write(ctx, "寄样单", spec)
    service = spec.get("logistics", "ZTO" if loan is not None else "")
    allowed = courier.allowed_codes(settings)
    configured = (getattr(settings, "config", {}) or {}).get("platforms") or {}
    if not service or ("jst_logistics" in configured and service not in allowed):
        why = note or f"缺少 {service}（{courier.SERVICES.get(service, '指定快递')}）"
        raise ToolError(f"{why}。草稿保留在 {rel}，未生成执行卡。")
    payload = {"spec": rel, "spec_sha256": sha, "command": "create-again" if again else "create", "loan": loan is not None,
               "action": action, "creator": creator}
    if action == sample_orders.SAMPLE:
        payload.update(agreement)
        payload["sample_spec"] = sample_orders.describe(spec)
        if ctx.sample_selection:
            payload["recognition_only"] = True
    if note:
        payload["courier_note"] = note                      # (shown on the card under the courier: why this one)
    if repeat:
        payload["allow_repeat"] = True                      # (the card says so; ``autonomy`` never makes such an order alone)
    result = _file_proposal(ctx, P.OrderKind(settings), rel, payload)
    if loan is None:
        sample_orders.remember_batch(ctx, spec)
    return result


def _return_number(value):
    """Validate model-transcribed numbers before a preview can reach the order CLI."""
    raw = _text(value, "waybills", 40)
    number = re.sub(r"[\s\-—–]", "", unicodedata.normalize("NFKC", raw)).upper()
    shape = (r"SF[0-9]{12,15}|JD(?:V[A-Z]?|X)?[0-9]{10,15}|YT[0-9]{10,15}"
             if number.startswith(("SF", "JD", "YT")) else r"[A-Z]{2,4}[0-9]{9,16}|[0-9]{12,15}")
    if phone_in(raw) or phone_in(number) or not re.fullmatch(shape, number):
        raise ToolError("退回运单号格式不对或像手机号。请核对原文或封面，不猜、不补位。")
    return number


def _return(settings, ctx: Ctx, args: dict) -> ToolResult:
    _need(ctx)
    _only(args, ("creator_platform_id", "waybills", "comments"))
    creator = _text(args.get("creator_platform_id"), "creator_platform_id", 40)
    if not _ACCOUNT.match(creator):
        raise ToolError("creator_platform_id 写她的抖音号或小红书号（不是昵称，不是 UID）。")
    _known(ctx, creator)
    waybills = args.get("waybills")
    if not isinstance(waybills, list) or not 1 <= len(waybills) <= 5:
        raise ToolError("waybills 写她寄回的运单号，1 到 5 个，照她发的抄。")
    spec: Dict[str, Any] = {"action": "jst.return_order", "creator_platform_id": creator,
                            "waybills": [_return_number(w) for w in waybills]}
    if args.get("comments") not in (None, ""):
        spec["comments"] = _text(args["comments"], "comments", 200)
    rel, sha = _write(ctx, "寄样单", spec)
    payload = {"spec": rel, "spec_sha256": sha, "command": "create", "loan": False, "action": "jst.return_order",
               "creator": creator}
    return _file_proposal(ctx, P.OrderKind(settings), rel, payload)


# ── a platform action ────────────────────────────────────────────────────────────────────────────────────────────

def _platform(settings, ctx: Ctx, args: dict) -> ToolResult:
    _need(ctx)
    name = args.get("action")
    if name not in P.PLATFORM_ACTIONS:
        raise ToolError("action 只能是：" + "、".join(P.PLATFORM_ACTIONS))
    _only(args, ("action", *PLATFORM_FIELDS[name]))
    if name == shared_channel.ACTION:
        raw = shared_channel.request(ctx, args)
        for ident in [*raw["uids"], *raw["wx_ids"]]:
            _known(ctx, ident)
        return _file_proposal_platform(settings, ctx, raw)
    if name.startswith(("dy.", "wx.")) and shared_channel.requested(ctx.shared_request):
        raise ToolError("店主要共链，请核齐大小号后一张卡提议 dy.shared_channel，不拆成单号办理。")
    if args.get("items_from") not in (None, "samples", "named"):
        raise ToolError("items_from 只能是 samples（按寄样单挑款）或 named（点名 1–6 款合并）。")
    if args.get("items_from") == "named":
        styles = args.get("styles")
        if not isinstance(styles, list) or not 1 <= len(styles) <= 6 or any(not isinstance(s, str) or not s.strip() for s in styles):
            raise ToolError("items_from = named 时 styles 要写 1–6 个款式编码；同编码对应多个小红书商品时可直接写小红书 24 位商品 ID（不写 item_id）。")
        if args.get("item_id") not in (None, ""):
            raise ToolError("items_from = named 时不写 item_id：商品按 styles 里的编码或小红书 24 位商品 ID 找。")
    raw = {k: v for k, v in args.items() if v not in (None, "", [])}
    if name == "dy.channel_goods":
        prefixes = re.findall(r"(?:标题)?前缀[\s:：用为是改成写]*[「“]?(【[^】\n]+】)", ctx.shared_request or "")
        if prefixes and raw.get("title_prefix") != prefixes[-1]:
            raise ToolError("请原样采用指定标题前缀，禁止改写。")
    _known(ctx, raw.get("creator_platform_id"))
    return _file_proposal_platform(settings, ctx, raw)


def _file_proposal_platform(settings, ctx: Ctx, raw: dict) -> ToolResult:
    kind = P.PlatformKind(settings)
    request = {"action": raw}
    if raw.get("action") in pricecheck.ACTIONS:
        price_scope.remember(ctx, raw, None)
        scope = price_scope.for_action(ctx, raw)
        if scope:
            request["price_scope"] = scope
    try:
        pv = P.preview_now(kind, request)
    except ToolError as e:                      # (P11: a computer without the platform module is not 「做不了」 to her)
        if str(e) == P.NO_MODULE:
            raise ToolError(P.NO_MODULE + P.NOT_SET_UP + "。") from None
        raise
    if not pv.ok:
        reason = P.refusal(pv)
        if raw.get("action") in pricecheck.ACTIONS and "买手核价未通过" in reason:
            if not any(s in reason for s in ("限流", "登录", "账号与配置不符")):
                if pv.payload.get("price_question"):
                    price_scope.remember(ctx, raw, pv.payload["price_question"])
                    reason += ("。先查档案和关联聊天。仍缺账号只问店主该买手是否有对应平台账号。"
                               "店主明确没有时，用原买手重做预览，勿填假号或让店主手工建计划。")
                else:
                    reason += ("。先查达人档案和关联聊天，按需用 platform_read 的 jst.find、dy.channel_goods 交叉核实。"
                               "只有新增可信证据才重做预览。缺专属价不能拿公开价代替，禁绕过核价或发送待定手卡。")
        raise ToolError(reason, untrusted=True)
    payload = dict(pv.payload)
    return ToolResult(ctx.proposals.propose(ctx, kind.name, kind.title(payload), pv.lines, payload, run=pv.run))


# ── an agency's online sheet ─────────────────────────────────────────────────────────────────────────────────────

def _plan_text(value: Any, what: str, limit: int = CELL_MAX, newline: bool = False) -> str:
    """One string of a plan: no control characters (a cell may hold a newline when ``newline``), at most ``limit`` long."""
    if not isinstance(value, str):
        raise ToolError(f"plan 里 {what} 要是文字。")
    if (_CELL_CONTROL if newline else _CONTROL).search(value):
        raise ToolError(f"plan 里 {what} 有控制字符" + ("（换行只有格子里的字能有）" if not newline else "（单元格里只能有换行，别的控制字符不行）") + "：不收。")
    if len(value) > limit:
        raise ToolError(f"plan 里 {what} 有 {len(value)} 个字，最多 {limit} 个（卡片上要让店主看全）：拆短，或者请店主自己填。")
    return value


def _plan_cells(where: str, value: Any, row_cols: Any) -> None:
    if not isinstance(value, dict):
        raise ToolError(f"{where} 的 {row_cols} 要是一个对象（列 → 值）。")
    for col, cell in value.items():
        if not isinstance(col, (str, int)) or isinstance(col, bool) or len(str(col)) > 3:
            raise ToolError(f"{where} 的列「{str(col)[:10]}」看不懂：写列字母（D）或接口列号（3）。")
        if isinstance(cell, dict):
            extra = sorted(set(cell) - {"value", "type"})
            if extra or "value" not in cell:
                raise ToolError(f"{where} {col} 列：写成文字、数字，或者 {{\"value\": …, \"type\": \"STRING\" | \"NUMBER\"}}。")
            if cell.get("type") not in (None, "STRING", "NUMBER", "string", "number"):
                raise ToolError(f"{where} {col} 列：type 只能是 STRING 或 NUMBER。")
            cell = cell["value"]
        if isinstance(cell, bool) or not isinstance(cell, (str, int, float)):
            raise ToolError(f"{where} {col} 列：值只能是文字或数字。")
        if isinstance(cell, str):
            _plan_text(cell, f"{where} {col} 列", newline=True)


def _plan_check(plan: Any) -> None:
    """The plan the model wrote, before any file is made: only the keys ``tdocs.load_plan`` reads, no control characters
    in any string, no cell longer than the card can show.  (What the values MEAN is ``load_plan``'s and the dry run's.)"""
    if not isinstance(plan, dict) or not isinstance(plan.get("rows"), list) or not 1 <= len(plan["rows"]) <= 100:
        raise ToolError("plan 要是一个对象：brand、brand_col、rows（1 到 100 行），样子照填表规则里的。")
    extra = sorted(set(map(str, plan)) - set(PLAN_KEYS))
    if extra:
        raise ToolError("plan 里不认识这些项：" + "、".join(e[:20] for e in extra) + "。能写的：" + "、".join(PLAN_KEYS))
    if not str(plan.get("brand") or "").strip() or "brand_col" not in plan:
        raise ToolError("plan 要是一个对象：brand、brand_col、rows（1 到 100 行），样子照填表规则里的。")
    _plan_text(plan["brand"], "brand", 60)
    if isinstance(plan["brand_col"], str):
        _plan_text(plan["brand_col"], "brand_col", 3)
    elif isinstance(plan["brand_col"], bool) or not isinstance(plan["brand_col"], int):
        raise ToolError("plan 里 brand_col 写列字母（D）或接口列号。")
    if "header_row" in plan and (isinstance(plan["header_row"], bool) or not isinstance(plan["header_row"], int)):
        raise ToolError("plan 里 header_row 要是整数（表头在页面上的行号）。")
    style = plan.get("style")
    if style is not None:
        if not isinstance(style, dict) or set(map(str, style)) - set(STYLE_KEYS):
            raise ToolError("plan 里 style 要是一个对象，只能有：" + "、".join(STYLE_KEYS))
        for k, v in style.items():
            if not isinstance(v, (bool, int, float, str)) or (isinstance(v, str) and (len(v) > 40 or _CONTROL.search(v))):
                raise ToolError(f"plan 里 style.{k} 的值不对。")
    formats = plan.get("number_formats")
    if formats is not None:
        if not isinstance(formats, dict):
            raise ToolError("plan 里 number_formats 要是一个对象（列 → 格式）。")
        for k, v in formats.items():
            _plan_text(str(k), "number_formats 的列", 3)
            _plan_text(v, f"number_formats {k} 列", 40)
    for i, row in enumerate(plan["rows"], 1):
        where = f"rows 第 {i} 条"
        if not isinstance(row, dict) or set(map(str, row)) - set(ROW_KEYS):
            raise ToolError(f"plan 里 {where} 要是一个对象，只能有：" + "、".join(ROW_KEYS))
        if "name" in row:
            _plan_text(row["name"] or "", f"{where} 的 name", CELL_MAX)
        _plan_cells(f"plan 里 {where}", row.get("cells") or {}, "cells")
        if not isinstance(row.get("pictures") or {}, dict) or not isinstance(row.get("links") or {}, dict):
            raise ToolError(f"plan 里 {where} 的 pictures、links 要是对象（列 → …）。")
        for col, path in (row.get("pictures") or {}).items():
            _plan_text(path, f"{where} {col} 列的图片路径", 300)
        for col, link in (row.get("links") or {}).items():
            url, text = (link, link) if isinstance(link, str) else ((link.get("url"), link.get("text") or link.get("url"))
                                                                  if isinstance(link, dict) and set(link) <= {"url", "text"} else (None, None))
            if not isinstance(url, str) or not re.match(r"^https?://\S+$", url):
                raise ToolError(f"plan 里 {where} {col} 列的链接要以 http:// 或 https:// 开头（一个字符串，或者 {{url, text}}）。")
            _plan_text(url, f"{where} {col} 列的链接", URL_MAX)
            _plan_text(text, f"{where} {col} 列的链接文字", CELL_MAX)


def _doc(settings, ctx: Ctx, args: dict) -> ToolResult:
    _need(ctx)
    _only(args, ("link", "plan"))
    link = _text(args.get("link"), "link", 200)
    if not _LINK.match(link):
        raise ToolError("link 要是腾讯文档在线表格：https://docs.qq.com/sheet/<文件ID>?tab=<子表ID>（只认这种）。")
    plan = args.get("plan")
    _plan_check(plan)
    rel, sha = _write(ctx, "填表", plan)
    payload = {"spec": rel, "spec_sha256": sha, "link": link, "rows": len(plan["rows"])}
    return _file_proposal(ctx, P.DocKind(settings), rel, payload)


# ── the tools ────────────────────────────────────────────────────────────────────────────────────────────────────

def _str(about: str, **more) -> dict:
    return {"type": "string", "description": about, **more}


RECEIVER_SCHEMA = {"type": "object", "description": "收件信息，一项都不能少；东莞、中山这类不设区县的市，district 写镇或街道。"
                   "phone 写聊天里读到的〈手机N〉，不要自己写号码。",
                   "properties": {k: {"type": "string"} for k in RECEIVER_KEYS}, "required": list(RECEIVER_KEYS),
                   "additionalProperties": False}
HATS_SCHEMA = {"type": "array", "minItems": 1, "maxItems": 10, "description": "寄哪几顶：每顶写聚水潭编码；对过图的写 photo。实时店铺商品照 shop_goods 选中结果同时写 item_id、title、sku_id。",
               "items": {"type": "object", "properties": {"code": _str("聚水潭编码"), "photo": _str("工作目录里她的图，比如 图片/1.jpg"),
                                                          "sku_id": _str("指定店铺规格时填写，实时商品必填。小红书同码仅发货档不同且未指定来源时留空"),
                                                          "item_id": _str("shop_goods 选中商品的 productId"),
                                                          "title": _str("shop_goods 选中商品的完整标题"),
                                                          "reference": {"type": "object", "description": "原商品核对依据，保留原链接、店铺和规格，不凭标题选货",
                                                                        "properties": {k: {"type": "string"} for k in
                                                                                       ("link", "shop_id", "item_id", "sku_id", "properties", "pic")},
                                                                        "additionalProperties": False},
                                                          "qty": {"type": "integer", "minimum": 1, "maximum": 5}},
                         "required": ["code"], "additionalProperties": False}}
SAMPLE_SCHEMA = {
    "type": "object",
    "properties": {
        "creator_platform": _str("她带货的平台：dy 抖音 / xhs 小红书（借样单不写）", enum=["dy", "xhs"]),
        "creator_account": _str("她的抖音号 / 小红书号（不是昵称）；和 creator_uid 二选一"),
        "creator_uid": _str("她的 UID；和 creator_account 二选一"),
        "shop": _str("指定商品来源才写 dy / xhs / tb 或 erp。省略时先用达人平台店，纯编码缺款或小红书同码仅发货档不同，自动整单按 ERP 编码预览", enum=["dy", "xhs", "tb", "erp"]),
        "cost_shop": _str("独立归属成本店铺：dy / xhs / tb；config.json 里要配对应聚水潭店铺 ID。不写沿用来源店，ERP 默认达人平台店", enum=["dy", "xhs", "tb"]),
        "hats": HATS_SCHEMA, "receiver": RECEIVER_SCHEMA,
        "logistics": _str("快递代码；一般不写：程序按配置自动选（抖音高销量核心达人顺丰配送、抖音普通达人顺丰速运电商、小红书中通），预览卡上写着选了哪个、为什么。店主点名了快递才写"),
        "again": {"type": "boolean", "description": "她 7 天内已经有寄样单、店主明说再寄一张（补寄、多寄）才写 true"},
        "allow_repeat": {"type": "boolean", "description": "她确实寄过其中的同款（补寄别的颜色、店主明说重寄）才写 true："
                                                          "聚水潭照建不拦；卡上会标出来，一定等店主回执行"},
        "loan": {"type": "object", "description": "借样单（线下单）：只有老板亲口要借给造型工作室 / 明星 / 剧组才写；写了就不写 creator_*、shop、again",
                 "properties": {"studio": _str("借给谁（30 字以内）"), "asked_by": _str("谁要借的，在哪儿说的"),
                                "for": _str("借去做什么"), "return_by": _str("哪天前寄回 YYYY-MM-DD")},
                 "required": list(LOAN_KEYS), "additionalProperties": False}},
    "required": ["hats", "receiver"], "additionalProperties": False}
RETURN_SCHEMA = {
    "type": "object",
    "properties": {"creator_platform_id": _str("她的抖音号或小红书号（不是 UID、不是昵称）"),
                   "waybills": {"type": "array", "minItems": 1, "maxItems": 5, "items": {"type": "string"},
                                "description": "她寄回的运单号，照她发的抄；我们寄给她的运单号不建退样单"},
                   "comments": _str("寄回了哪几件（她说了才写）")},
    "required": ["creator_platform_id", "waybills"], "additionalProperties": False}
PLATFORM_SCHEMA = {
    "type": "object",
    "properties": {
        "action": _str("要做的动作", enum=list(P.PLATFORM_ACTIONS)),
        "item_id": _str("商品 ID（抖店：数字；小红书 24 位；微信小店：商品目录里的）"),
        "creator_platform_id": _str("达人的号：dy.* 写她的抖音 UID（数字）；xhs 写小红书号 / userId；wx.* 写她的视频号带货 ID（wx 加 16 位）"),
        "additional_uids": {"type": "array", "items": {"type": "string"}, "description": "dy.shared_channel 其他抖音 UID。主号和小号都可照本轮 dossier_read 写 …加末四位"},
        "wx_creator_ids": {"type": "array", "items": {"type": "string"}, "description": "共链要求视频号对齐时，已核实的每个带货 ID"},
        "wx_item_id": _str("共链对齐的微信小店商品 ID"),
        "channel_price": {"type": "number", "description": "仅限本轮店主明示的抖音渠道价，否则省略"},
        "commission_rate": {"type": "number", "minimum": 1, "maximum": 30, "description": "佣金率 %：标准 25；25 以上（最高 30）店主明说了才写；抖音是整数"},
        "extra_item_ids": {"type": "array", "items": {"type": "string"}, "maxItems": 4, "description": "wx.* 同时开的其他商品"},
        "title_prefix": _str("达人指定标题前缀必须原样采用，未指定才用【某某专属】。新消息补充前缀或款色，重读后更新未批卡。"),
        "channel_id": _str("dy.campaign_apply：要报大促的渠道品 ID（数字，建渠道品的结果里有）"),
        "sku_ids": {"type": "array", "items": {"type": "string"}, "description": "dy.channel_goods 只做这几个颜色（SKU）；不写就是全部"},
        "items_from": _str("xhs.direct_plan：samples 按未退寄样挑款和补券；named 仅按明确点名的 1–6 款合并", enum=["samples", "named"]),
        "styles": {"type": "array", "items": {"type": "string"}, "maxItems": 6,
                   "description": "items_from = named 时写 1–6 个款式编码；同编码对应多个小红书商品时可直接写小红书 24 位商品 ID（不写 item_id）"}},
    "required": ["action", "creator_platform_id"], "additionalProperties": False}
DOC_SCHEMA = {
    "type": "object",
    "properties": {"link": _str("腾讯文档在线表格的链接 https://docs.qq.com/sheet/<文件ID>?tab=<子表ID>"),
                   "plan": {"type": "object", "description": "填表的 plan：brand、brand_col、header_row、rows（每行 sheet_row 和 cells：列→值，可加 name、links、pictures），"
                            "可加 style、number_formats。只能写这些项；每个字符串最多 300 个字（链接 500），不能有控制字符（格子里的字可以换行）。",
                            "properties": {"brand": {"type": "string"}, "brand_col": {}, "header_row": {"type": "integer"},
                                           "style": {"type": "object"}, "number_formats": {"type": "object"},
                                           "rows": {"type": "array", "minItems": 1, "maxItems": 100,
                                                    "items": {"type": "object", "properties": {
                                                        "sheet_row": {"type": "integer"}, "row": {"type": "integer"},
                                                        "name": {"type": "string"}, "cells": {"type": "object"},
                                                        "links": {"type": "object"}, "pictures": {"type": "object"}},
                                                        "additionalProperties": False}}},
                            "required": ["brand", "brand_col", "rows"], "additionalProperties": False}},
    "required": ["link", "plan"], "additionalProperties": False}


def register(registry: Registry, settings) -> None:
    tools = (
        ("propose_sample_order", _sample, SAMPLE_SCHEMA,
         "为店主列一张寄样单（或借样单）的确认卡。预览会查：号和平台、每一顶的编码、收件信息、7 天内她有没有寄样单、"
         "机器人和聚水潭里有没有在建的、对图、独享款。预览通过才列进卡里；不通过会告诉你原因。"
         "只是预览：现在什么都没有建，要等店主自己回「执行 <编号>」。你不能替他回，也别说已经建了。"),
        ("propose_return_order", _return, RETURN_SCHEMA,
         "为店主列一张退样单的确认卡（她寄回了样品、发了运单号）。预览会查她的寄样单、运单号是不是我们寄给她的、聚水潭里有没有已经登记。"
         "只是预览：什么都没有建，要等店主自己回「执行 <编号>」。你不能替他回，也别说已经建了。"),
        ("propose_platform_action", _platform, PLATFORM_SCHEMA,
         "为店主列一个平台动作的确认卡：dy.designated_commission 抖音专属佣金（item_id、creator_platform_id、commission_rate）；"
         "dy.shared_channel 仅店主明确同达人大小号共链，主号 creator_platform_id 加 additional_uids、item_id、title_prefix、commission_rate，"
         "共享主库存，按店主要求报名和对齐 wx_item_id、wx_creator_ids；"
         "dy.channel_goods 抖音专属链接（item_id、creator_platform_id、title_prefix，可加 sku_ids；这台电脑设了大促时，建好绑好后同一张卡接着报名）；"
         "dy.campaign_apply 把已有的渠道品补报进这台电脑设的大促（channel_id、creator_platform_id）；"
         "xhs.direct_plan 小红书定向计划 / 口令（creator_platform_id 加 items_from=samples，或 named + styles（款式编码或小红书 24 位商品 ID）合并 1–6 款，或单款 item_id）；"
         "小红书定向与换券默认核同达人三平台到手价。店主明确说该买手没有某平台账号，照原参数再预览，程序仅排除已确认无号的平台，仍须手动审批。缺报整款直降须单独请店主批准，生效复查再提。xhs.coupon_replace 小红书换券：按现在的价（单品直降期间按活动价）重算她计划里的买手专属券，不对的先结束旧券再建新券（creator_platform_id 写小红书号，可加 item_id 只换一款）；"

         "wx.designated_commission 微信小店专属佣金（item_id、creator_platform_id、commission_rate，可加 extra_item_ids）；"
         "wx.exclusive_price 微信小店专属价（item_id、creator_platform_id，可加 extra_item_ids）。"
         "预览会查：店铺和账号、独享款、佣金（标准 25%，上限 30%）、价格底线、平台登录和风控。预览通过才列进卡里。"
         "只是预览：平台上什么都没有动，要等店主自己回「执行 <编号>」。你不能替他回，也别说已经做了。"),
        ("propose_doc_fill", _doc, DOC_SCHEMA,
         "为店主列一次填机构腾讯文档在线表格的确认卡：你给 plan，先演练（什么都不写），列出每一格写什么、现在是什么。"
         "确认卡上每一格写什么（全文）、现在是什么都列出来，每个字符串最多 300 个字。"
         "只是演练：表格里什么都没有写。店主要先在页面上看那几行，再自己回「执行 <编号>」，回了才写。你不能替他回。"),
    )
    for name, run, schema, about in tools:
        registry.add(Tool(name=name, about=about, schema=schema, kind=WRITE,
                          run=lambda ctx, args, _run=run: _run(settings, ctx, args)))
