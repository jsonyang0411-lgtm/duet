"""Only the operator can select rows from their latest scan. No model-supplied IDs on a write."""
from __future__ import annotations

from ..base import READ, WRITE, Tool, ToolError, ToolResult
from ..inventory import LABELS, SOURCES, StockKind, check, scan
from ..proposals import preview_now, refusal


def _owner(ctx):
    check(ctx.by in ("", "operator") and not ctx.focus, "库存巡查、调库仅供店主私信使用")


def _scan(ctx, args):
    _owner(ctx)
    previous, ctx.stock_scan = ctx.stock_scan, {}
    snapshot, text = scan(ctx.settings, args, previous)
    ctx.stock_scan = snapshot
    return ToolResult(text, untrusted=True)


def _propose(ctx, args):
    _owner(ctx)
    snapshot = ctx.stock_scan
    check(ctx.proposals is not None and snapshot and set(args) == {"scan", "numbers", "mode", "delta"}
          and args["scan"] == snapshot["scan"], "请先用 stock_scan 查询，再给出本次查询号和行号")
    numbers = args["numbers"]
    check(isinstance(numbers, list) and numbers and all(type(n) is int and 1 <= n <= len(snapshot["rows"]) for n in numbers)
          and len(set(numbers)) == len(numbers), "只能选当前查询列出的行号，不重复")
    payload = {"shop": snapshot["shop"], "source": snapshot["source"], "mode": args["mode"], "delta": args["delta"],
               "rows": [snapshot["rows"][i-1] for i in sorted(numbers)]}
    kind = StockKind(ctx.settings)
    pv = preview_now(kind, payload)
    if not pv.ok:
        raise ToolError(refusal(pv), untrusted=True)
    return ToolResult(ctx.proposals.propose(ctx, kind.name, kind.title(payload), pv.lines, payload, run=pv.run))


def register(registry, settings):
    query = {"source": {"type": "string", "enum": list(SOURCES)},
             "product_id": {"type": "string"}, "creator_id": {"type": "string"},
             "below": {"type": "integer", "minimum": 0}, "offset": {"type": "integer", "minimum": 0}}
    change = {"scan": {"type": "string"}, "mode": {"type": "string", "enum": list(LABELS)},
              "numbers": {"type": "array", "items": {"type": "integer"}, "minItems": 1, "uniqueItems": True},
              "delta": {"type": "integer"}}
    registry.add(Tool("stock_scan",
                      "店主私信查库存。dy_links 查在售达人渠道的每个规格，wx_links 查生效专属营销对应的商品库存，可按 product_id 或 creator_id"
                      "（抖音 UID / 微信带货 ID）筛选。dy_main / wx_main 查主商品，必填 product_id。below 严格小于，缺货填1，沿用筛选条件和 offset 翻页。"
                      "新查询替换旧查询。按平台、达人、款色尺码确认目标。微信活动额度与商品库存分开报。",
                      {"type": "object", "properties": query, "required": ["source"], "additionalProperties": False},
                      READ, _scan, parallel_safe=False))
    registry.add(Tool("propose_stock",
                      "仅店主明确要求调库存时，用 stock_scan 最新查询号 scan 和行号数组 numbers 提议。delta 每行增减件数，减为负。"
                      "抖音 pre 7天预售、spot 现货（独立渠道正数会先补主商品再分配），channel 仅调独立渠道额度。wx 改微信商品库存，影响所有共享链接。"
                      "不猜发货期限、数量、规格，不拿填表数补货。只预览，店主回「执行 <编号>」才做。",
                      {"type": "object", "properties": change, "required": list(change), "additionalProperties": False},
                      WRITE, _propose))
