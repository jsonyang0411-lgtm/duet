"""Platform actions of a creator deal: the platform CLIs on the Mac (小红书, 抖音, 淘宝, 聚水潭, 微信小店).

When Claude and a creator have agreed in WeChat (the platform, the product, the
commission or the exclusive price, the creator's platform account), the draft may
carry ``platform_action``: one of ``ACTIONS`` with typed parameters, never a command
line.  The drafting Claude stays locked down (no Bash); this module is what runs, on
the Mac (tools/claude_relay/worker.py), in two phases:

1. preview, with the draft: ``check_action`` (types, ranges, limits, and that the
   product is in the catalogue kb/products.json that ``sync_catalog`` wrote), then the
   CLI WITHOUT ``--execute``: it reads the platform and says what it would write and
   what stops it.  The verdict (``ready`` or why not) goes back with the draft; the
   console's 待审批 page shows it, and a platform action is always reviewed.
2. execute, after an operator's 批准并执行: the same CLI WITH ``--execute``, once per
   approval (a ledger file per approval key on the Mac; never retried).  Only
   ``VERIFIED_SUCCESS`` lets the reply go out, with the link filled in
   (``fill_reply``); anything else (ACCEPTED_UNVERIFIED, INDETERMINATE, FAILED,
   STATE_CONFLICT, exit 76 / 77 / 79 …) stops it and the console marks it red.

The CLIs (xiaohongshu-engineering ``node bin/xhs.mjs``, douyin-engineering ``node
bin/dy.mjs``, campaign-engineering ``node bin/oc.mjs``, jushuitan-engineering ``node
bin/jst.mjs``: 聚水潭's sample orders) share one discipline: a write
is a preview unless ``--execute``; it is sent once, read back, and every target gets
an ``outcome``; the result is JSON on stdout.  They run here with an argv list (no
shell), every value as ``--name=value`` and checked first, so nothing the model or a
creator wrote can become an option.

Standard library only, Python 3.9: the Mac worker loads this file by its path with
macOS's /usr/bin/python3; the bot imports it as src.prm.platforms (the console, the
packets, the reply).
"""

from __future__ import annotations

import importlib.util
import json
import logging
import os
import re
import subprocess
import sys
import threading
import time
import unicodedata
from datetime import datetime, timedelta, timezone
from decimal import ROUND_CEILING, ROUND_FLOOR, Decimal, InvalidOperation
from pathlib import Path
from typing import Callable, Optional

_log = logging.getLogger(__name__)   # (invite_match's warnings when the worker hands it none of its own)

LINK = "{链接}"            # in a reply: the link the platform made, filled in after VERIFIED_SUCCESS
# 小红书 口令 (2026-11-20): a xhs.direct_plan with ``items_from`` "samples" (``plan_from_samples``) reads the plan's
# invite code back after it is made (or of the plan she has already): a reply says it as {口令}, and {款数} how many of
# her sampled products are in it.  Only that shape fills them (``reply_fields``).
CODE = "{口令}"
COUNT = "{款数}"
# 直播价券 (2026-11-25): with the coupons on, the 口令 shape also makes her plan's 买手专属券; {直播价} is the live price read
# back from the coupon, only when her plan has one item (``_execute_coupons``: never a price nobody verified).
LIVE = "{直播价}"
# 微信小店 (2026-12-09): the 优选联盟 「推广」 popover's link of a product is the text 「weixinstore/<商品ID>」: she pastes it into
# 「微信小店带货助手 → 商品管理」 to add the product.  A reply of a 微信小店 action says it as {带货链接}: after VERIFIED_SUCCESS
# each product of the action, one a line (``created.wx_links``, ``wx_links``); nothing the platform made, nothing asked.
WX_LINK = "{带货链接}"
WX_LINK_PREFIX = "weixinstore/"
PLAN_FROM_SAMPLES = "samples"      # xhs.direct_plan's ``items_from``: the products are hers by her sample orders
# ... and "named" (2026-12-03, ``plan_named``): the products are the styles the action names (``styles``: SKU-code
# prefixes or whole codes, each one 小红书 product of the catalogue): one she bought herself, one on her picture, the
# admin's 「建链接 <名字> <编码…> 小红书」
PLAN_NAMED = "named"
NAMED_MAX = 6                       # styles one named 口令 names at most
_BRACED = re.compile(r"\{[^{}\s]{1,12}\}")
# What a reply may name, per action: placeholder -> the field of the execution's ``created``
# that replaces it after VERIFIED_SUCCESS.
REPLY_FIELDS = {
    "xhs.direct_plan": {"{计划名}": "plan_name", "{计划ID}": "group_id", CODE: "invite_code", COUNT: "item_count",
                        LIVE: "live_price"},
    "xhs.channel_item": {"{渠道商品ID}": "item_id"},
    "dy.designated_commission": {},
    "dy.channel_goods": {LINK: "link", "{渠道品ID}": "channel_id"},
    "dy.creator_invite": {},
    "tb.campaign": {"{计划名}": "plan_name", "{计划ID}": "campaign_id"},
    "jst.sample_order": {"{寄样单号}": "sample_order_no"},
    "jst.return_order": {},             # (her reply is the kb's 「收到」: nothing of the 退样单 goes to her)
    # 微信小店 (2026-12-09): no link a platform makes, no 口令: {带货链接} is 「weixinstore/<商品ID>」 of each product
    "wx.designated_commission": {WX_LINK: "wx_links"},
    "wx.exclusive_price": {WX_LINK: "wx_links"},
}
PLACEHOLDER_LABELS = {LINK: "专属推广链接", "{渠道品ID}": "抖店渠道品 ID", "{渠道商品ID}": "小红书渠道商品 ID",
                      "{计划名}": "计划名", "{计划ID}": "计划 ID", "{寄样单号}": "聚水潭寄样单号",
                      CODE: "小红书定向计划的口令", COUNT: "计划里她寄样拿过的款数",
                      LIVE: "读回核验过的直播价（元；她的计划只有一款时才有）",
                      WX_LINK: "微信小店带货链接（weixinstore/商品ID，一款一行：她粘贴到「微信小店带货助手 → 商品管理」）"}

PLATFORMS = {"xhs": "小红书", "dy": "抖音", "tb": "淘宝", "jst": "聚水潭", "wx": "微信小店"}
CLI_FILES = {"xhs": "bin/xhs.mjs", "dy": "bin/dy.mjs", "tb": "bin/oc.mjs", "jst": "bin/jst.mjs", "wx": "bin/wx.mjs"}
# The platforms whose products make the catalogue (聚水潭 sends the 抖店 / 小红书 shops' products).  微信小店 (wx,
# 2026-12-07) came into the catalogue first; its two actions (专属佣金, 专属价: WX_ACTIONS) followed on 2026-12-09; no
# sample order is sent from it.
CATALOG_PLATFORMS = ("xhs", "dy", "tb", "wx")

# Outcomes of a write, as the CLIs say them (one per target), and what this module adds.
VERIFIED = "VERIFIED_SUCCESS"
OUTCOMES = {
    VERIFIED: "写入成功，读回核验通过",
    "NO_CHANGE_NEEDED": "平台上已经是这样，不用写",
    "OBSERVED_DESIRED_STATE": "回执不干净，但读回看到了想要的状态",
    "ACCEPTED_UNVERIFIED": "平台接受了，但读回没证实",
    "CHANGED_WITH_SIDE_EFFECT": "写入了，但有别的变化",
    "INDETERMINATE": "发出了，结果未知",
    "FAILED": "平台拒绝了，或者没有发出",
    "STATE_CONFLICT": "发送前复核发现情况变了，没有发",
    # Not the CLIs' words: what happened when no target outcome was read.
    "PARTIAL": "做了一部分：前面的步骤成功了，后面的没有做（或者缺了回复要用的结果）",
    "NOT_RUN": "没有执行",
    "ALREADY_RUN": "这次批准已经执行过，不再执行",
    "UNKNOWN": "不知道执行了没有",
}
# Outcomes that let the step after it (and the reply) go on.
_DONE = (VERIFIED, "NO_CHANGE_NEEDED")
# The worst first: a run's outcome is the worst of its targets' (and its steps').
_RANK = ("INDETERMINATE", "UNKNOWN", "ACCEPTED_UNVERIFIED", "CHANGED_WITH_SIDE_EFFECT", "OBSERVED_DESIRED_STATE",
         "PARTIAL", "FAILED", "STATE_CONFLICT", "NOT_RUN", "ALREADY_RUN", "NO_CHANGE_NEEDED", VERIFIED)

# What a preview says.
VERDICTS = {
    "ready": "预览通过，可以批准执行",
    "blocked": "平台或工具拦下了，不能执行",
    "invalid": "参数不对，没有预览",
    "unavailable": "这台 Mac 不能做这个动作",
    "login": "平台没登录或登录失效（退出码 77）",
    "wall": "平台要验证码或限流（退出码 76）",
    "wrong_account": "登录的不是指定的账号（退出码 79）",
    "error": "预览出错",
}
EXIT_CODES = {
    0: "完成", 1: "失败或结果未知", 2: "参数错误或发送前被拒绝（什么都没发）",
    76: "验证码或限流：立刻停下，到浏览器里处理", 77: "登录失效：回调试 Chrome 重新登录",
    79: "登录的不是指定的账号（子账号）", 130: "被打断：写命令可能已经发出，先读回再说",
    # campaign-engineering (OpenCLI): a command that did not start
    69: "uv 没能启动", 75: "整条命令超时", 78: "不在完整的仓库检出里运行",
}
_EXIT_VERDICT = {77: "login", 76: "wall", 79: "wrong_account"}


class ActionError(ValueError):
    """A platform action that cannot be used as given (``code``; the message is Chinese)."""

    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code


class ActionRefused(ActionError):
    """``check_block``: the Mac's preview is well formed, but its action does not pass the bot's own
    check (``FORM_LIMITS``: say a Mac whose config.json raised max_crowds or max_sku_prices past
    them).  The draft's reply is kept, without the action (``result.parse_draft``)."""


# ── the actions ───────────────────────────────────────────────────────────

ACTIONS = {
    "xhs.direct_plan": {
        # ``items_from`` "samples" (the 口令 shape, ``plan_from_samples``): no item_id, the products are hers by her
        # 聚水潭 sample orders, the rate the standard (25) unless given; required then only creator_platform_id (``check_action``)
        "platform": "xhs", "label": "小红书 · 定向计划（给达人专属佣金）",
        "required": ("item_id", "creator_platform_id", "commission_rate"), "optional": ("items_from", "coupon_discount"),
        # the named shape's own key (``items_from`` "named", 2026-12-03): only in the schema of a job that may name styles
        # (``NAMED_ACTION_SCHEMA``), so the others' schema stays as it was
        "named": ("styles",),
        "link": False,
        "effect": "新建一个长期有效的定向计划：指定这位买手带这个商品，按这个佣金率结算（买手可见，对买手有约束力；停止后不能恢复）。"
                  "要口令时（items_from）商品由系统按她的小红书寄样单挑、全放进一个计划，执行后读出口令填进回复；"
                  "她已经有在跑的计划包含这些商品时不新建，只读出它的口令。这台电脑开了直播价券时，同一次批准还给她计划里"
                  "还没有券的每款建一张买手专属券（直播价，默认 9 折），已经有券的不动；每张都读回核验",
        "caveat": "",
    },
    # 换券 (2026-12-16, ``_preview_coupon_replace``): her plan's 买手专属券 made right at the price of now
    "xhs.coupon_replace": {
        "platform": "xhs", "label": "小红书 · 换她的买手专属券（结束旧券再建新券）",
        "required": ("creator_platform_id",), "optional": ("item_id", "coupon_discount"),
        "link": False,
        "effect": "按现在的价（单品直降期间按活动价）重算她在跑的定向计划里每款的买手专属券（默认 9 折：满价减到 9 折、取整到元）："
                  "已经对的不动；不对的先结束旧券（结束后不能恢复），再建一张新的；没有券的直接建；每张都读回核验",
        "caveat": "结束券这条写命令还没在真实平台上跑过：第一次执行后请到千帆「买手专属券」核对；结束旧券到新券建好之间有几秒她没有券",
    },
    # 大促报名 (2026-12-16, ``_dy_campaign_run``): a 渠道品 made earlier into the boss's 大促 (``platforms.dy_campaign``)
    "dy.campaign_apply": {
        "platform": "dy", "label": "抖店 · 把渠道品报进大促（立减）",
        "required": ("channel_id",), "optional": ("creator_platform_id",),
        "link": False,
        "effect": "把这个渠道品报进这台电脑设的大促（platforms.dy_campaign：活动、立减比例）：每个 SKU 按页面默认的报名价，"
                  "立减同一个比例；报名要平台审核（最长 48 小时）；活动期间买家到手价按立减算",
        "caveat": "报名以后要撤回用 fxg campaign-cancel（活动开始前撤回不用审核，开始后要审核）",
    },
    "xhs.channel_item": {
        "platform": "xhs", "label": "小红书 · 渠道商品（专属价）",
        "required": ("item_id",), "optional": ("sku_prices", "title", "short_title"),
        "link": False,
        "effect": "从主商品建一个渠道商品，审核通过后立即上架开售；专属价只改渠道商品，不动主商品；这条命令不产生链接",
        "caveat": "小红书工具对渠道商品的创建，就算成功读回也只能给 ACCEPTED_UNVERIFIED（「表单常量」「复制的表单」两项永远核验不了），"
                  "按规则回复不会自动发出：执行后请在千帆核对渠道商品，再自己回达人",
    },
    "dy.designated_commission": {
        "platform": "dy", "label": "抖音百应 · 指定达人专属佣金",
        "required": ("item_id", "creator_platform_id", "commission_rate"), "optional": (),
        "link": False,
        "effect": "在百应给这个商品建一条「指定达人佣金」策略（长期有效），只对这位达人生效（页面说提交后次日 0 点生效）",
        "caveat": "商品还没在百应推广时，会先建推广（buyin promotion-create）：这条写命令还没在真实平台上跑过",
    },
    "dy.channel_goods": {
        "platform": "dy", "label": "抖店 · 达人专属链接（渠道品）并绑定达人",
        "required": ("item_id", "creator_platform_id"),
        "optional": ("title_prefix", "exclusive", "sku_ids", "price", "stock_per_sku"),
        "internal": ("convention",),           # set by check_action, never written by a draft (not in ACTION_SCHEMA)
        "link": True,
        "effect": "照店里的做法从主商品建一个渠道品：专属达人带货（只绑这一位达人，库存不共享）、标题前缀「【某某专属】」、"
                  "渠道价是每个 SKU 日常价的 9 折取整到元、每个颜色 100 件库存（主商品可分的不够就全分）、长期有效；"
                  "再把这位达人绑上去（她要先有这个商品的专属佣金）；两步都核验通过才把推广链接发给达人",
        "caveat": "",
    },
    "dy.creator_invite": {
        "platform": "dy", "label": "抖音百应 · 达人广场邀约带货（给达人发邀约卡片）",
        "required": ("item_id", "creator_douyin_id", "invite_text"), "optional": ("extra_item_ids", "rights"),
        "link": False,
        "effect": "在百应「达人广场」给这位达人发一张「邀约带货」卡片（精选联盟私信）：邀约信息、专属权益、这台 Mac 配的联系方式"
                  "和 1–5 个推荐商品；达人马上收到，发出去收不回，占这个店铺每周的邀约次数",
        "caveat": "这条写命令还没在真实平台上发过；达人如果已经在和店铺私信（按钮不是「邀约带货」），发出后读回证实不了，"
                  "结果只会是 ACCEPTED_UNVERIFIED，回复不会自动发：执行后到百应 › 消息核对",
    },
    "tb.campaign": {
        "platform": "tb", "label": "淘宝万相台 · 精准人群推广计划（建完立即暂停）",
        "required": ("item_id", "crowd_ids", "bid_target", "day_budget"), "optional": (),
        "link": False,
        "effect": "在万相台从零新建一个精准人群推广（自定义）计划：建成即投放，命令确认新计划后马上暂停（中间有几秒在投放、可能产生消耗）",
        "caveat": "到目前为止这条命令的真实运行读回都是 ACCEPTED_UNVERIFIED（父资源位读回暂停且锁定等），按规则回复不会自动发出：执行后请在万相台核对",
    },
    "jst.sample_order": {
        "platform": "jst", "label": "聚水潭 · 达人寄样单",
        "required": ("shop", "creator_platform"),
        "optional": ("items", "item_id", "skus", "creator_uid", "creator_account", "receiver", "logistics"),
        # Assistant/agent-only: the legacy drafting schema and old workers keep their previous contract.
        "internal": ("cost_shop", "allow_repeat"),
        "link": False,
        "effect": "在聚水潭建一张寄样单：这位达人、收货地址、快递、同一来源店的商品和 SKU，或整单 ERP 编码、数量；"
                  "归属成本店铺可由助手 / Agent 独立选择，商品来源和成本店铺可以不同，达人平台不变；"
                  "达人不在达人库先加入并认领到这台 Mac 登录的子账号，新地址存到达人名下。建好后在聚水潭寄样管理审核，仓库发货",
        "caveat": "建寄样单这条写命令还没在真实账号上提交过：第一次执行后请到聚水潭寄样管理核对；"
                  "已经归别的账号跟进、或者寄过这个商品的达人，命令会拦下不建",
    },
    "jst.return_order": {
        # 退样单 (2026-11-20): she sent her samples back and said the waybill; her nickname and platform in 聚水潭 the
        # preview reads off her sample orders by her number (``_preview_return``), never the draft
        "platform": "jst", "label": "聚水潭 · 退样单（达人寄回样品）",
        "required": ("creator_platform_id", "waybills"), "optional": ("comments",),
        # (2026-12-08: her names, for an offline (SELF) creator record found by its nickname; set by the worker that
        # fills a 退样单 the brain decided, never written by a draft: not in ACTION_SCHEMA)
        "internal": ("creator_names",),
        "link": False,
        "effect": "在聚水潭「退样管理」给这位达人建一张退样单（有快递单号、一达人一包裹）：填她寄回的运单号和备注；"
                  "退回的商品不用填，仓库扫描入库后平台自动显示、绑回原寄样单。建单只发一次、不重试，"
                  "建好后按运单号读回，拿到退样单号和状态；核验成功才把回复发给她",
        "caveat": "建退样单这条写命令还没在真实账号上提交过：第一次执行后请到聚水潭「退样管理」核对",
    },
    # 微信小店 (weixinshop, node bin/wx.mjs; 2026-12-09): the creator is her 视频号「带货 ID」 (``creator_platform_id``: wx
    # and 16 of 0-9 a-f, ``wx_creator``), the products the wx catalogue's (``item_id`` and up to WX_MAX_ITEMS - 1 more)
    "wx.designated_commission": {
        "platform": "wx", "label": "微信小店 · 专属佣金（指定带货者的定向计划）",
        "required": ("item_id", "creator_platform_id", "commission_rate"), "optional": ("extra_item_ids",),
        "link": False,
        "effect": "在微信小店（优选联盟）给这几个商品建「指定带货者」定向计划：只对这位带货者、普通佣金率、长期有效，"
                  "提交即生效，不用她同意；回复里的 {带货链接} 换成每款的「weixinstore/商品ID」，她粘贴到「微信小店带货助手 → "
                  "商品管理」就能加这款",
        "caveat": "这条写命令在 webot 里还没在真实店铺上执行过：第一次执行后请到微信小店「优选联盟 › 推广计划」按商品核对",
    },
    "wx.exclusive_price": {
        "platform": "wx", "label": "微信小店 · 专属价（专属营销）",
        "required": ("item_id", "creator_platform_id"), "optional": ("extra_item_ids",),
        "link": False,
        "effect": "给这位带货者的每个商品建一条专属营销：每个 SKU 的专属价让她在微信的到手价和抖音的到手价一样（抖音同一编码的"
                  "日常价 9 折取整，大促时再减；微信减掉跨店满减以后等于它），有效期从执行起 180 天，不改标题、不设专属库存；"
                  "平台先审核（一两分钟），执行后系统隔一分钟读一次列表，读到「生效中」才算核验成功",
        "caveat": "她要先有这个商品的专属佣金（定向计划），平台才让建；三次读回都还在审核中的，结果是「平台接受了，但读回没证实」，"
                  "回复不会自动发：到微信小店「专属营销」看它生效了没有，不要再建一条",
    },
}
ACTION_NAMES = tuple(ACTIONS)
# (2026-12-16) 大促报名 and 换券 are the WeChat assistant's (src/agent/kinds.py PLATFORM_ACTIONS): an old bot's draft
# schema keeps its choices of before (that bot would refuse them)
AGENT_ACTIONS = ("dy.campaign_apply", "xhs.coupon_replace")
PARAM_LABELS = {
    "item_id": "商品 ID", "creator_platform_id": "达人平台账号", "creator_names": "她的名字（找线下达人用）",
    "commission_rate": "佣金率（%）",
    "sku_prices": "SKU 专属价（元）", "title": "商品标题", "short_title": "导购短标题", "price": "渠道价（元）",
    "sku_ids": "SKU", "stock": "渠道库存", "exclusive": "专属达人带货", "crowd_ids": "达摩盘人群包",
    "title_prefix": "标题前缀", "stock_per_sku": "每个颜色的库存（件）",
    "creator_douyin_id": "达人抖音号", "invite_text": "邀约信息", "extra_item_ids": "其他推荐商品", "rights": "专属权益",
    "bid_target": "出价目标", "day_budget": "日预算（元）", "note": "说明",
    "shop": "商品来源店铺", "cost_shop": "归属成本店铺", "items": "寄样商品：SKU × 数量", "skus": "寄样 SKU × 数量", "creator_platform": "达人平台",
    "creator_uid": "达人 UID",
    "creator_account": "达人号码（抖音号 / 小红书号）", "receiver": "收货信息", "logistics": "快递",
    "items_from": "商品", "coupon_discount": "直播价券的折扣",
    "waybills": "她寄回的运单号", "comments": "退样单备注（写进聚水潭）",
    "styles": "点名的款（编码）", "channel_id": "渠道品 ID",
}
# ... a 微信小店 action's own words for two of them (``describe``)
WX_LABELS = {"creator_platform_id": "她的视频号带货 ID", "extra_item_ids": "同时开的其他商品"}
# What the console's card says a named 口令 does (``effect_of``; the action's own ``effect`` stays the other shapes')
NAMED_EFFECT = ("按点名的款（编码）在商品目录里找到小红书的商品：她还没有在跑的定向计划就新建一个（长期有效，每款按公司定的标准佣金），"
                "执行后读出口令填进回复；她已经有在跑的计划，含这几款就只读出口令，缺哪几款就先把缺的加进去（加商品，读回核验），"
                "再读出口令。这台电脑开了直播价券时，同一次批准还给计划里还没有券的每款建一张买手专属券；每一步都读回核验")
SHOPS = ("dy", "xhs")                                   # creator platforms; the legacy draft schema stays unchanged
SAMPLE_SHOPS = ("dy", "xhs", "tb")                     # assistant/agent may select a live 聚水潭 shop product
RECEIVER_KEYS = ("name", "phone", "province", "city", "district", "address")
BID_TARGETS = {"display_pay": "成交", "display_cart": "加购", "display_click": "点击"}
# The 专属权益 of a 邀约带货 card, in the page's order: the word of a draft -> (the CLI's word, the page's name).
INVITE_RIGHTS = {"high_commission": ("high-commission", "专属高佣"), "free_sample": ("free-sample", "免费申样"),
                 "video_material": ("video-material", "视频素材支持"), "video_boost": ("video-boost", "优质视频投放")}
INVITE_TEXT_MAX = 150                                 # the 邀约信息 field's own limit
INVITE_MAX_ITEMS = 5                                  # the drawer's 专属推荐商品: item_id and up to 4 more

_SKUS_SCHEMA = {"type": "array", "items": {
    "type": "object",
    "properties": {"sku_id": {"type": "string"}, "qty": {"type": "integer"}},
    "required": ["sku_id", "qty"], "additionalProperties": False}}
MAX_ORDER_SKUS = 50                     # 聚水潭: SKUs in one sample order (the CLI refuses more)

# The JSON schema of ``platform_action`` (the draft's optional field; result.SCHEMA and the
# worker's PRM_SCHEMA carry it).  Which parameters an action takes is checked in
# ``check_action``: the schema keeps every one optional but the action and the item.
ACTION_SCHEMA = {
    "type": "object",
    "properties": {
        # (微信小店's two, 2026-12-09, only in the schema of a job that may name them: ``wx_schema``)
        "action": {"type": "string", "enum": [n for n in ACTION_NAMES if not n.startswith("wx.") and n not in AGENT_ACTIONS]},
        "item_id": {"type": "string"},
        "creator_platform_id": {"type": "string"},
        "commission_rate": {"type": "number"},
        "sku_prices": {"type": "array", "items": {
            "type": "object",
            "properties": {"sku_id": {"type": "string"}, "price": {"type": "string"}},
            "required": ["sku_id", "price"], "additionalProperties": False}},
        "title": {"type": "string"},
        "short_title": {"type": "string"},
        "price": {"type": "string"},
        "sku_ids": {"type": "array", "items": {"type": "string"}},
        "title_prefix": {"type": "string"},
        "stock_per_sku": {"type": "integer"},
        "exclusive": {"type": "boolean"},
        "creator_douyin_id": {"type": "string"},
        "invite_text": {"type": "string"},
        "extra_item_ids": {"type": "array", "items": {"type": "string"}},
        "rights": {"type": "array", "items": {"type": "string", "enum": list(INVITE_RIGHTS)}},
        "crowd_ids": {"type": "array", "items": {"type": "string"}},
        "bid_target": {"type": "string", "enum": list(BID_TARGETS)},
        "day_budget": {"type": "integer"},
        "shop": {"type": "string", "enum": list(SHOPS)},
        "items": {"type": "array", "items": {
            "type": "object",
            "properties": {"item_id": {"type": "string"}, "skus": _SKUS_SCHEMA},
            "required": ["item_id", "skus"], "additionalProperties": False}},
        "skus": _SKUS_SCHEMA,
        "creator_platform": {"type": "string", "enum": list(SHOPS)},
        "creator_uid": {"type": "string"},
        "creator_account": {"type": "string"},
        "receiver": {"type": "object",
                     "properties": {k: {"type": "string"} for k in RECEIVER_KEYS},
                     "required": ["name", "phone", "province", "city", "address"], "additionalProperties": False},
        "logistics": {"type": "string"},
        "items_from": {"type": "string", "enum": [PLAN_FROM_SAMPLES]},
        "coupon_discount": {"type": "string", "enum": ["9", "8.5"]},
        "waybills": {"type": "array", "items": {"type": "string"}},
        "comments": {"type": "string"},
        "note": {"type": "string"},
    },
    "required": ["action"],              # the item: each action's own (a sample order may name several)
    "additionalProperties": False,
}
# ... and the schema of a draft job that may name a 口令's styles (the worker's ``named_ok``: the Mac has 小红书's CLI, the
# bot announces PLAN_NAMED_FEATURE, the job asks for a 口令: the brain's ``xhs_code``, the admin's 建链接 小红书 编码):
# ``items_from`` "named" and ``styles`` too.  Every other job's schema is ACTION_SCHEMA, as before.
NAMED_ACTION_SCHEMA = {
    **ACTION_SCHEMA,
    "properties": {**ACTION_SCHEMA["properties"],
                   "items_from": {"type": "string", "enum": [PLAN_FROM_SAMPLES, PLAN_NAMED]},
                   "styles": {"type": "array", "items": {"type": "string"}}},
}

# 公司定的专属佣金上限（handoff D5、D37：抖音、小红书都是 25%；2026-12-16 老板放到 30%）。Mac 的 config.json 只能往低调，
# 调不高；机器人这一侧也按它查。标准佣金还是 25%（COMMISSION_STANDARD：口令没写佣金率时用它，达人问佣金也说它），
# 25% 以上要老板明确说了才写（自动执行的上限另在 agent.allow_auto_platform.max_commission_rate，默认 25）。
COMMISSION_CAP = 30
COMMISSION_STANDARD = 25

# The limits an action is held to besides the platform's own (the Mac's config.json
# "platforms" may lower or raise them; the commission rate only lower, see COMMISSION_CAP).
DEFAULT_LIMITS = {
    "max_commission_rate": COMMISSION_CAP,      # percent
    "standard_commission_rate": COMMISSION_STANDARD,   # percent: a 口令's rate when the draft names none (≤ the max)
    "max_day_budget": 300,          # yuan a day
    "min_price_ratio": 0.5,         # an exclusive price at least this share of the catalogue price
    "max_sku_prices": 20,
    "max_crowds": 10,
    "max_sample_skus": 10,          # SKUs in one sample order
    "max_sample_qty": 2,            # pieces of one SKU in it
}
# What the bot holds a Mac's action to: the form, the platforms' own ranges and the
# commission cap (the Mac's other limits are the Mac's: it may have raised them).
FORM_LIMITS = {**DEFAULT_LIMITS, "max_day_budget": 100_000_000,
               "max_sample_skus": 50, "max_sample_qty": 99}

_DIGITS = re.compile(r"^[1-9]\d{3,31}$")              # dy / tb ids (no leading zero)
_LIVE_SKU_ID = re.compile(r"^[0-9A-Za-z][0-9A-Za-z_-]{0,63}$")  # live TB shop SKU id, checked again by 聚水潭
_LIVE_ITEM_CODE = re.compile(r"^[0-9A-Z][0-9A-Z_-]{2,63}$")    # ERP item code used for the actual JST SKU match
_HEX24 = re.compile(r"^[0-9A-Za-z]{24}$")              # a 千帆 user id
_XHS_ID = re.compile(r"^[0-9A-Za-z]{24}$")             # an item / SKU id of 千帆
_KEY = re.compile(r"^[0-9a-f]{32}$")
_CONTROL = re.compile(r"[\x00-\x1f\x7f]")
_CREATOR_NO = re.compile(r"^[0-9A-Za-z_.][0-9A-Za-z_.-]{0,39}$")   # an 抖音号 / 小红书号 / UID (聚水潭 looks it up)
_LOGISTICS = re.compile(r"^[A-Za-z0-9_.-]{1,30}$")     # a courier code of 聚水潭 (SF, SF.COLLECT, ZTO …)
_JST_SHOP = re.compile(r"^\d{1,20}$")                  # a shop id / account id of 聚水潭
_WX_APPID = re.compile(r"^wx[0-9a-f]{16}$")             # a 微信小店's AppID, as weixinshop's --expect-shop takes it
_WX_APPID_IN = re.compile(r"(?<![0-9A-Za-z])wx[0-9a-f]{16}(?![0-9A-Za-z])")   # one in a line of the CLI's
PHONE_TOKEN = re.compile(r"^〈手机\d+〉$")               # the draft's stand-in for a creator's number (pii.py)
_MOBILE = re.compile(r"^1[3-9]\d{9}$")
_ORDER_NO = re.compile(r"^YP[0-9A-Za-z]{6,30}$")
_DOUYIN_ID = re.compile(r"^[A-Za-z0-9_.][A-Za-z0-9_.-]{1,63}$")  # an 抖音号, as douyin-engineering takes it
_INVITE_PHONE = re.compile(r"^1[2-9]\d{9}$")                    # the invite drawer's 手机号 pattern
_INVITE_WECHAT = re.compile(r"^[a-zA-Z_-][a-zA-Z\d_-]{5,19}$")  # and its 微信号 pattern

# 专属链接 the shop's way (dy.channel_goods, 2026-11-09: Claude read the shop's 59 channel products and made 8 by hand;
# douyin-engineering VALIDATION 第八十节): 专属达人带货, one creator bound, a stock of its own; the title prefix
# 「【某某专属】」; the channel price the 直播价, 9 折 of each SKU's daily price floored to the yuan (kb §6); 100 a colour
# (the user's 「每色 100 件（店里习惯）」), a colour the main product cannot spare that many of gets all it has; 长期有效.
LIVE_PRICE_RATIO = Decimal("0.9")
CHANNEL_STOCK_PER_SKU = 100
MAX_CHANNEL_STOCK = 1_000_000
MAX_CHANNEL_SKUS = 200                  # SKUs of one agreement the bot keeps (the CLI takes 500)
# The page's prefix limit when its config names none (title_rule.name_prefix_max_length; the CLI's
# NAME_PREFIX_MAX_DEFAULT), counted like the title: a Han character 2, anything else its UTF-16 length.  A product's own
# limit is its config's: the CLI checks it and says it (``channelGoods.title.prefixMax``); a draft is held only to
# TITLE_PREFIX_CAP here (review 2026-11-09 #8: not a hard-coded 12).
TITLE_PREFIX_MAX = 12
TITLE_PREFIX_CAP = 30
NO_ASSIGNABLE = "主商品这个颜色没有可分的库存"
# A dy.channel_goods action made the shop's way carries ``convention``: a worker or a bot from before 2026-11-09 refuses
# the key (``extra_param``), so neither runs a new approval the old way (price following the main product, shared stock).
CHANNEL_CONVENTION = 1
# Script=Han as \p{sc=Han} (the page's counter; Unicode 15.1's ranges): standard library, Python 3.9.
_HAN = re.compile("[\u2e80-\u2e99\u2e9b-\u2ef3\u2f00-\u2fd5\u3005\u3007\u3021-\u3029\u3038-\u303b\u3400-\u4dbf"
                  "\u4e00-\u9fff\uf900-\ufa6d\ufa70-\ufad9\U00016fe2\U00016fe3\U00016ff0\U00016ff1"
                  "\U00020000-\U0002a6df\U0002a700-\U0002b739\U0002b740-\U0002b81d\U0002b820-\U0002cea1"
                  "\U0002ceb0-\U0002ebe0\U0002ebf0-\U0002ee5d\U0002f800-\U0002fa1d\U00030000-\U0003134a"
                  "\U00031350-\U000323af]")
# Brackets and quotes a draft may write a prefix in: the pair becomes 【】 (the shop's).
_PREFIX_PAIRS = {"[": "]", "［": "］", "「": "」", "『": "』", "(": ")", "（": "）", "〔": "〕", "〖": "〗",
                 "<": ">", "《": "》", "〈": "〉", "“": "”", "‘": "’", '"': '"', "'": "'", "＂": "＂", "＇": "＇"}
PREFIX_PAIRS = _PREFIX_PAIRS                   # (the bot reads a deal's slot with them: service.link_wish)
# Its closing bracket or quote -> the opening ones (a quote or bracket alone at an end goes: ``_unwrapped``).
_PREFIX_OPENERS = {close: [o for o, c in _PREFIX_PAIRS.items() if c == close] for close in set(_PREFIX_PAIRS.values())}
# A prefix that reads like contact details (buyers see it), looked for in its NFKC form (full-width letters and digits
# as ASCII): 微信 (with a space in it too, 「微 信」), wx / vx / V 号, a run of five digits or more (spaces or dashes
# between them too).
_CONTACT_LIKE = re.compile(r"[微薇威]\s*信|(?<![a-z])(?:[vw]\s*x|v\s*信|v\s*[:：]|v\s*\d)|加\s*v|[+＋]\s*v|\d(?:[\s-]*\d){4,}",
                           re.I)
# What a prefix never has: the C0 and C1 controls and the two Unicode line separators (the CLI refuses \p{Cc}; U+2028 and
# U+2029 break the line wherever the prefix is shown: review 2026-11-09 F7).
_PREFIX_CONTROL = re.compile("[\x00-\x1f\x7f-\x9f\u2028\u2029]")
# The start of a preview's problem with a prefix above its product's own limit (``_dy_read``): the bot sees that a
# preview stopped at its prefix (``prefix_stopped``).
PREFIX_LONG = "标题前缀太长"
# What the bot announces to the Mac workers (GET /relay/health ``features``): it knows dy.channel_goods the shop's way
# (``CHANNEL_CONVENTION``).  A worker puts no dy.channel_goods into a draft for a bot that does not say so (an older
# one would keep the reply with {链接} and let it be sent as it is: review 2026-11-09 F5).
CHANNEL_FEATURE = f"dy.channel_goods:{CHANNEL_CONVENTION}"
# ... and that it knows the 口令 shape of xhs.direct_plan (``items_from``, 2026-11-20): a worker puts none into a draft for
# a bot that does not say so (an older bot refuses the action and keeps the reply with {口令} as a plain draft).
PLAN_FEATURE = "xhs.direct_plan:2"
# ... and that it knows the 口令's 直播价券 (2026-11-25: the run's ``coupons`` step, ``coupon_discount``, {直播价}, the record's
# ``live_price``): a worker with the coupons on puts no 口令 into a draft for a bot that does not say so (an older bot
# refuses such a preview whole, ``check_plan``, and would lose the draft), and previews none with coupons for it.
PLAN_COUPON_FEATURE = "xhs.direct_plan:3"
# ... and that it knows the 口令 of named styles (``items_from`` "named", 2026-12-03: ``styles``, the run's ``add`` step,
# the console's 「对过图了」 for it): a worker puts none into a draft for a bot that does not say so (an older bot refuses
# the action and keeps the reply with {口令} as a plain draft).  A bot that says it knows the coupons too.
PLAN_NAMED_FEATURE = "xhs.direct_plan:4"
# ... and that it knows jst.return_order (退样单, 2026-11-20): a worker puts none into a draft for a bot that does not say
# so (an older bot refuses the action and keeps the reply as a plain draft: her waybill would go unregistered); the
# draft then waits for a person, the waybills in its reason.
RETURN_ACTION = "jst.return_order"
RETURN_FEATURE = f"{RETURN_ACTION}:1"
# ... and that it knows a 退样单 of an offline (SELF) creator found by her names (2026-12-08: ``creator_names``, a plan of
# platform SELF): a worker fills none with names for a bot that does not say so (an older bot refuses the parameter)
RETURN_NAMES_FEATURE = f"{RETURN_ACTION}:2"
# 大促报名 (2026-12-16, ``_dy_campaign_run``): a 渠道品 into the boss's 大促 (``platforms.dy_campaign``) by its id
CAMPAIGN_APPLY = "dy.campaign_apply"
# Actions without a product: no catalogue needed to preview or run them.
NO_CATALOG_ACTIONS = (RETURN_ACTION, CAMPAIGN_APPLY)
# 换券 (2026-12-16, ``_preview_coupon_replace``): her plan's 买手专属券 ended and made again at the price of now
COUPON_REPLACE = "xhs.coupon_replace"
# 微信小店 (weixinshop, 2026-12-09): 专属佣金 (`wx plan-add`) and 专属价 (`wx ex-add`).  A worker puts neither into a draft
# for a bot that does not announce WX_FEATURE (an older bot refuses the action and keeps the reply as a plain draft);
# a worker that can run them (its CLI, a valid ``wx_expect_shop``: ``wx_ready``) says so with WX_OP in X-Relay-Ops (the
# bot's 「大脑」 offers its wx tool only then).
WX_COMMISSION = "wx.designated_commission"
WX_PRICE = "wx.exclusive_price"
WX_ACTIONS = (WX_COMMISSION, WX_PRICE)
WX_FEATURE = "wx.actions:1"
WX_OP = "wx_actions"
WX_MAX_ITEMS = 5                        # products of one action (the CLI's plan-add takes 5 a run, MAX_SPUS_PER_REQUEST)
WX_RATE_MAX = 90                        # the platform's range of a 指定带货者 plan (the company's cap is lower: COMMISSION_CAP)
# 专属价 (the user's rule, 2026-12-07 / 12-09): her 微信 到手价 is her 抖音 到手价, SKU by SKU (``wx_parity``).  抖音: the
# main SKU of the same 聚水潭 SKU code in the dy catalogue, its 直播价 floor(× 0.9) (``live_price``), minus the 年终大促's
# 立减 while it runs (ceil(× percent) to the yuan: 359 − 54 = 305).  微信: the 跨店满减 the platform takes off the 专属价 while
# its activity runs (single item: ≥ 200 −25, ≥ 480 −60, ≥ 1000 −120).  The 专属价 is the smallest P with P − step(P) = T,
# found by trying each band (``wx_exclusive_for``).  Both periods are config (``platforms.wx_price``, ``wx_price_of``): a
# layer without its end, or past it, is off.
WX_DAYS = 180                           # its window from the execution (the page's longest: half a year)
WX_RECHECK_SEC = (60, 120, 180)         # after the last ex-add, `wx ex-list` read at these seconds while one is 审核中
WX_PLAN_GAP_SEC = 5.0                   # before an unconfirmed plan-add is read back (`wx plan-list`)
WX_LIVE_STATUS = 3                      # ex-list's 生效中 (11 审核中, 13 审核不通过)
WX_REJECTED_STATUS = 13
# ex-list's statuses a write of this execution can have when its window's begin is not known (a write killed before it
# printed): 1 未生效, 3 生效中, 11 审核中, 12 审核通过 (never 2 已结束, 4 已删除, 13 审核不通过: an earlier one's)
WX_OPEN_STATUSES = (1, 3, 11, 12)
CLI_HOLD = "cli_lock"                   # the execution's context key of the worker's held CliLock (let go while waiting)


def plan_from_samples(action) -> bool:
    """Is this the 口令 shape of xhs.direct_plan (``items_from`` "samples": the system picks her products)?"""
    return (isinstance(action, dict) and action.get("action") == "xhs.direct_plan"
            and action.get("items_from") == PLAN_FROM_SAMPLES)


def plan_named(action) -> bool:
    """Is this the named shape of xhs.direct_plan (``items_from`` "named": the products are the styles it names)?"""
    return (isinstance(action, dict) and action.get("action") == "xhs.direct_plan"
            and action.get("items_from") == PLAN_NAMED)


def system_items(action) -> bool:
    """A 口令 of xhs.direct_plan whose products the system finds (her samples, or the styles named): its 口令 is read
    back and said to her ({口令}, {款数}); never the old shape of one product the draft names."""
    return plan_from_samples(action) or plan_named(action)


def effect_of(action) -> str:
    """What the console's card says the action does (its ``effect``; a named 口令's NAMED_EFFECT)."""
    if plan_named(action):
        return NAMED_EFFECT
    name = action.get("action") if isinstance(action, dict) else action
    return (ACTIONS.get(name) or {}).get("effect", "")


def _err(code: str, message: str) -> ActionError:
    return ActionError(code, message)


def _text_id(value, pattern, code: str, what: str) -> str:
    if isinstance(value, bool) or not isinstance(value, (str, int)):
        raise _err(code, f"{what}要是文字")
    text = str(value).strip()
    if not pattern.match(text):
        raise _err(code, f"{what}格式不对：{text[:40]}")
    return text


def _decimal(value, code: str, what: str, places: int) -> Decimal:
    if isinstance(value, bool) or not isinstance(value, (str, int, float)):
        raise _err(code, f"{what}要是数字")
    try:
        number = Decimal(str(value).strip())
    except (InvalidOperation, ValueError):
        raise _err(code, f"{what}不是数字：{str(value)[:20]}") from None
    if not number.is_finite():
        raise _err(code, f"{what}不是数字")
    if number != number.quantize(Decimal(1).scaleb(-places)):
        raise _err(code, f"{what}最多 {places} 位小数：{value}")
    return number


def _plain(number: Decimal) -> str:
    """12.50 -> "12.5", 20.0 -> "20": the shortest exact text of a number."""
    text = format(number.normalize(), "f")
    return text


def _limits(limits: Optional[dict]) -> dict:
    out = dict(DEFAULT_LIMITS)
    for key, value in (limits or {}).items():
        if key in out and isinstance(value, (int, float)) and not isinstance(value, bool) and value > 0:
            out[key] = min(value, COMMISSION_CAP) if key in _RATE_LIMITS else value
    out["standard_commission_rate"] = min(out["standard_commission_rate"], out["max_commission_rate"])
    return out


_RATE_LIMITS = ("max_commission_rate", "standard_commission_rate")


def _free_text(value, code: str, what: str, limit: int) -> str:
    if not isinstance(value, str):
        raise _err(code, f"{what}要是文字")
    text = value.strip()
    if not text or len(text) > limit:
        raise _err(code, f"{what}要 1–{limit} 个字")
    if _CONTROL.search(text) or text.startswith("-") or "{" in text or "}" in text:
        raise _err(code, f"{what}里不能有换行、控制字符、花括号，也不能以 - 开头")
    return text


def check_action(raw, *, catalog: Optional[dict] = None, limits: Optional[dict] = None, families=None) -> dict:
    """The action as it will be run: ``{"action": name, <its parameters, normalised>}``.

    ``raw`` is what the draft says.  Unknown actions and parameters, missing ones, a wrong
    type, an id that is not one, a number out of range (the platform's own and
    ``limits``) are refused with ``ActionError``.  With ``catalog`` (``load_catalog``)
    the item must be one of the platform's listed products, and SKUs and prices are
    held to it; without it only the form is checked (the bot does that).  ``families`` (万能工具, 2026-12-03: the
    ``cli.run`` families on, ``generic.check_run``): without them a ``cli.run`` is no action (as before).
    """
    if not isinstance(raw, dict):
        raise _err("not_object", "平台动作要是一个对象")
    name = raw.get("action")
    if name == generic.CLI_RUN and families:
        return generic.check_run(raw, catalog=catalog, limits=limits, families=families)
    if name not in ACTIONS:
        raise _err("unknown_action", f"不认识的平台动作：{str(name)[:40]}")
    spec = ACTIONS[name]
    allowed = {"action", "note", *spec["required"], *spec["optional"], *spec.get("internal", ()),
               *spec.get("named", ())}
    extra = sorted(k for k in raw if k not in allowed)
    if extra:
        raise _err("extra_param", f"{name} 不接受这些参数：{'、'.join(extra)}")
    sampled = name == "xhs.direct_plan" and raw.get("items_from") not in (None, "")
    named = sampled and raw.get("items_from") == PLAN_NAMED
    required = ("creator_platform_id",) if sampled else spec["required"]
    if name == RETURN_ACTION and raw.get("creator_platform_id") in (None, "") and raw.get("creator_names") not in (
            None, "", []):
        required = ("waybills",)                # (2026-12-08: an offline creator by her names: ``_return_order``)
    missing = [k for k in required if raw.get(k) in (None, "", [])]
    if missing:
        raise _err("missing_param", f"{name} 缺少参数：{'、'.join(PARAM_LABELS.get(k, k) for k in missing)}")
    lim = _limits(limits)
    platform = spec["platform"]
    out: dict = {"action": name}
    if named:                                   # the named shape: the styles the draft names (``_named_plan``)
        out.update(_named_plan(raw, lim))
        return _with_note(out, raw)
    if raw.get("styles") not in (None, "", []):
        raise _err("bad_styles", "styles 只跟 items_from = \"named\"（点名的款）一起写")
    if sampled:                                 # the 口令 shape: no product of the draft's (``_sampled_plan``)
        out.update(_sampled_plan(raw, lim))
        return _with_note(out, raw)
    if name == RETURN_ACTION:                   # 退样单: her number and waybills, no product (``_return_order``)
        out.update(_return_order(raw))
        return _with_note(out, raw)
    if name == COUPON_REPLACE:                  # 换券: her 小红书号, at most one item of her plan (``_coupon_replace_action``)
        out.update(_coupon_replace_action(raw, lim))
        return _with_note(out, raw)
    if name == CAMPAIGN_APPLY:                  # 大促报名: the 渠道品's id (her UID only to name the card)
        out["channel_id"] = _text_id(raw["channel_id"], _DIGITS, "bad_channel", "渠道品 ID（数字）")
        if raw.get("creator_platform_id") not in (None, ""):
            out["creator_platform_id"] = _text_id(raw["creator_platform_id"], _DIGITS, "bad_creator", "达人的抖音 UID（数字）")
        return _with_note(out, raw)
    if name == "jst.sample_order" and raw.get("shop") == "erp":
        out["shop"] = "erp"
        out.update(_sample_order(raw, "erp", lim, catalog))
        return _with_note(out, raw)
    if platform == "jst":
        if raw.get("shop") not in SAMPLE_SHOPS:
            raise _err("bad_shop", "商品来源店铺（shop）只能是 dy（抖店）、xhs（小红书店）或 tb（淘宝店）")
        out["shop"] = raw["shop"]
        platform = raw["shop"]                  # the products are that shop's (its catalogue, its id format)
        raw = {**raw, "item_id": _first_item(raw)}     # the first product stands for the order (title, catalogue)
    if platform == "xhs":
        out["item_id"] = _text_id(raw["item_id"], _XHS_ID, "bad_item", "商品 ID")
    else:
        out["item_id"] = _text_id(raw["item_id"], _DIGITS, "bad_item", "商品 ID")
    # A live shop product selected by the assistant/agent is checked by 聚水潭 itself in the read-only preview.
    # Its item_id/title/SKU must not be rejected merely because the offline catalogue has no DY link or no TB row.
    item = catalog_item(catalog, platform, out["item_id"]) if catalog is not None and name != "jst.sample_order" else None
    if catalog is not None and item is None and name != "jst.sample_order":
        raise _err("not_in_catalog", f"商品 {out['item_id']} 不在{PLATFORMS[platform]}的商品目录里（kb/products.md），"
                                     "先在 Mac 上同步商品目录，或者换目录里的商品")
    if name == "xhs.direct_plan":
        if raw.get("coupon_discount") not in (None, ""):
            raise _err("bad_coupon", "直播价券只跟要口令的写法（items_from = \"samples\"）一起建：只给一款单独开的计划不建券")
        # A user id (24 characters) is used as it is; a 小红书号 or nickname is looked up in the preview.
        out["creator_platform_id"] = _free_text(raw["creator_platform_id"], "bad_creator",
                                                "达人的小红书 userId、小红书号或昵称", 40)
        rate = _decimal(raw["commission_rate"], "bad_rate", "佣金率", 1)
        if not (Decimal(0) < rate <= Decimal(80)):
            raise _err("bad_rate", f"小红书定向计划的佣金率要大于 0、最多 80（%），收到 {_plain(rate)}")
        _cap_rate(rate, lim)
        out["commission_rate"] = _plain(rate)
    elif name == "xhs.channel_item":
        prices = raw.get("sku_prices") or []
        if not isinstance(prices, list) or len(prices) > lim["max_sku_prices"]:
            raise _err("bad_prices", f"SKU 专属价要是列表，最多 {lim['max_sku_prices']} 个")
        seen, normal = set(), []
        for entry in prices:
            if not isinstance(entry, dict) or set(entry) - {"sku_id", "price"}:
                raise _err("bad_prices", "每个 SKU 专属价写成 {sku_id, price}")
            sku = _text_id(entry.get("sku_id"), _XHS_ID, "bad_sku", "SKU ID")
            if sku in seen:
                raise _err("bad_prices", f"SKU {sku} 写了两次")
            seen.add(sku)
            price = _price(entry.get("price"), "SKU 专属价")
            _hold_price(item, sku, price, lim)
            normal.append({"sku_id": sku, "price": _plain_price(price)})
        if normal:
            out["sku_prices"] = normal
        for key, limit in (("title", 60), ("short_title", 24)):
            if raw.get(key) not in (None, ""):
                out[key] = _free_text(raw[key], "bad_title", PARAM_LABELS[key], limit)
    elif name == "dy.designated_commission":
        out["creator_platform_id"] = _text_id(raw["creator_platform_id"], _DIGITS, "bad_creator", "达人的抖音 UID（数字）")
        rate = _decimal(raw["commission_rate"], "bad_rate", "佣金率", 0)
        if not (Decimal(1) <= rate <= Decimal(80)):
            raise _err("bad_rate", f"百应指定达人佣金是整数百分比，1–80，收到 {_plain(rate)}")
        _cap_rate(rate, lim)
        out["commission_rate"] = _plain(rate)
    elif name == "dy.channel_goods":
        # the shop's way by default (2026-11-09): 专属达人带货 with a 「【某某专属】」 prefix; the price and the stock
        # the preview works out per SKU (9 折, 100 a colour) unless the draft names them
        out["creator_platform_id"] = _text_id(raw["creator_platform_id"], _DIGITS, "bad_creator", "达人的抖音 UID（数字）")
        if raw.get("convention", CHANNEL_CONVENTION) != CHANNEL_CONVENTION or isinstance(raw.get("convention"), bool):
            raise _err("bad_convention", "专属链接的做法版本不对（convention）：重新起草")
        exclusive = raw.get("exclusive", True)
        if not isinstance(exclusive, bool):
            raise _err("bad_exclusive", "exclusive 要是 true 或 false")
        if raw.get("title_prefix") not in (None, ""):
            out["title_prefix"] = title_prefix_of(raw["title_prefix"])
        elif exclusive:
            raise _err("missing_prefix", _NO_PREFIX)
        out["exclusive"] = exclusive
        skus = raw.get("sku_ids") or []
        if not isinstance(skus, list) or len(skus) > lim["max_sku_prices"]:
            raise _err("bad_sku", f"SKU 要是列表，最多 {lim['max_sku_prices']} 个")
        clean = []
        for sku in skus:
            sku = _text_id(sku, _DIGITS, "bad_sku", "SKU ID")
            if sku in clean:
                raise _err("bad_sku", f"SKU {sku} 写了两次")
            if item is not None and item.get("skus") and sku not in {s.get("id") for s in item["skus"]}:
                raise _err("bad_sku", f"SKU {sku} 不是商品 {out['item_id']} 的（商品目录里没有）")
            clean.append(sku)
        if clean:
            out["sku_ids"] = clean
        if raw.get("price") not in (None, ""):            # every SKU at this price instead of its 9 折
            price = _price(raw["price"], "渠道价")
            for sku in clean or [s.get("id") for s in (item or {}).get("skus") or []] or [None]:
                _hold_price(item, sku, price, lim)
            out["price"] = _plain_price(price)
        stock = raw.get("stock_per_sku")                  # instead of 100 a colour (still capped at what it can spare)
        if stock is not None:
            if isinstance(stock, bool) or not isinstance(stock, int) or not (1 <= stock <= MAX_CHANNEL_STOCK):
                raise _err("bad_stock", f"每个颜色的库存（stock_per_sku）要是 1–{MAX_CHANNEL_STOCK} 的整数")
            out["stock_per_sku"] = stock
        out["convention"] = CHANNEL_CONVENTION
    elif name == "dy.creator_invite":
        out["creator_douyin_id"] = _text_id(raw["creator_douyin_id"], _DOUYIN_ID, "bad_creator", "达人的抖音号")
        out["invite_text"] = _free_text(raw["invite_text"], "bad_text", "邀约信息", INVITE_TEXT_MAX)
        if len(out["invite_text"].encode("utf-16-le")) // 2 > INVITE_TEXT_MAX:      # the page counts UTF-16 units (an emoji is 2)
            raise _err("bad_text", f"邀约信息超过 {INVITE_TEXT_MAX} 个字（表情符号算 2 个）")
        extra = raw.get("extra_item_ids") or []
        if not isinstance(extra, list) or len(extra) > INVITE_MAX_ITEMS - 1:
            raise _err("bad_item", f"其他推荐商品（extra_item_ids）要是列表，最多 {INVITE_MAX_ITEMS - 1} 个（加上 item_id 一共 {INVITE_MAX_ITEMS} 个）")
        more = []
        for other in extra:
            other = _text_id(other, _DIGITS, "bad_item", "商品 ID")
            if other == out["item_id"] or other in more:
                raise _err("bad_item", f"商品 {other} 写了两次")
            if catalog is not None and catalog_item(catalog, "dy", other) is None:
                raise _err("not_in_catalog", f"商品 {other} 不在抖音的商品目录里（kb/products.md）")
            more.append(other)
        if more:
            out["extra_item_ids"] = more
        rights = raw.get("rights") or []
        if not isinstance(rights, list) or any(r not in INVITE_RIGHTS for r in rights) or len(set(rights)) != len(rights):
            raise _err("bad_rights", f"专属权益（rights）只能是这几个、每个最多一次：{'、'.join(INVITE_RIGHTS)}")
        if rights:
            out["rights"] = [r for r in INVITE_RIGHTS if r in rights]
    elif name == "tb.campaign":
        crowds = raw.get("crowd_ids")
        if not isinstance(crowds, list) or not crowds or len(crowds) > lim["max_crowds"]:
            raise _err("bad_crowd", f"达摩盘人群包要是 1–{lim['max_crowds']} 个 ID 的列表")
        clean = []
        for crowd in crowds:
            crowd = _text_id(crowd, _DIGITS, "bad_crowd", "人群包 ID")
            if crowd not in clean:
                clean.append(crowd)
        out["crowd_ids"] = clean
        if raw.get("bid_target") not in BID_TARGETS:
            raise _err("bad_bid_target", f"出价目标只能是 {'、'.join(BID_TARGETS)}")
        out["bid_target"] = raw["bid_target"]
        budget = raw.get("day_budget")
        if isinstance(budget, bool) or not isinstance(budget, int) or budget < 1:
            raise _err("bad_budget", "日预算要是正整数（元/天）")
        if budget > lim["max_day_budget"]:
            raise _err("over_limit", f"日预算 {budget} 元超过这台 Mac 设的上限 {lim['max_day_budget']} 元")
        out["day_budget"] = budget
    elif name == "jst.sample_order":
        out.update(_sample_order(raw, platform, lim, catalog))
    elif name in WX_ACTIONS:
        out["creator_platform_id"] = wx_creator(raw["creator_platform_id"])
        extra = raw.get("extra_item_ids") or []
        if not isinstance(extra, list) or len(extra) > WX_MAX_ITEMS - 1:
            raise _err("bad_item", f"其他商品（extra_item_ids）要是列表，最多 {WX_MAX_ITEMS - 1} 个"
                                   f"（加上 item_id 一共 {WX_MAX_ITEMS} 个）")
        more = []
        for other in extra:
            other = _text_id(other, _DIGITS, "bad_item", "商品 ID")
            if other == out["item_id"] or other in more:
                raise _err("bad_item", f"商品 {other} 写了两次")
            if catalog is not None and catalog_item(catalog, "wx", other) is None:
                raise _err("not_in_catalog", f"商品 {other} 不在微信小店的商品目录里（kb/products.md）")
            more.append(other)
        if more:
            out["extra_item_ids"] = more
        if name == WX_COMMISSION:
            rate = _decimal(raw["commission_rate"], "bad_rate", "佣金率", 0)
            if not (Decimal(1) <= rate <= Decimal(WX_RATE_MAX)):
                raise _err("bad_rate", f"微信小店定向计划的佣金率是整数百分比，1–{WX_RATE_MAX}，收到 {_plain(rate)}")
            _cap_rate(rate, lim)
            out["commission_rate"] = _plain(rate)
    return _with_note(out, raw)


WX_NOT_SPH = ("这是视频号 ID（sph 开头），不是带货 ID：要她视频号的「带货 ID」（wx 开头、后面 16 位数字和 a–f），"
              "微信小店只认这个")


def wx_creator(value) -> str:
    """Her 视频号「带货 ID」 as weixinshop's ``--appid`` takes it: ``wx`` and 16 of 0-9 a-f (``_WX_APPID``; upper case
    and full-width written by a person taken as the lower-case ASCII it is).  A 视频号 ID (``sph…``), a name, a 微信号:
    ``ActionError`` (the CLI refuses them).  The same shape as a shop's AppID: ``wx_ready`` keeps the shop's own out."""
    if isinstance(value, bool) or not isinstance(value, str):
        raise _err("bad_creator", "她的带货 ID 要是文字")
    text = unicodedata.normalize("NFKC", value).strip()
    if _WX_APPID.match(text.lower()):
        return text.lower()
    if text.lower().startswith("sph"):
        raise _err("bad_creator", WX_NOT_SPH)
    raise _err("bad_creator", f"她的带货 ID 格式不对：{text[:40]}（要 wx 开头、后面 16 位数字和 a–f，一共 18 位）")


def wx_schema(base: dict) -> dict:
    """``base`` (ACTION_SCHEMA, NAMED_ACTION_SCHEMA or 万能工具's) with the 微信小店 actions in its enum: only for a draft
    job whose worker can run them and whose bot announces WX_FEATURE (the worker's ``wx_ok``); any other job's schema as
    before, byte for byte."""
    props = dict(base["properties"])
    props["action"] = {**props["action"], "enum": [*props["action"]["enum"],
                                                   *(n for n in WX_ACTIONS if n not in props["action"]["enum"])]}
    return {**base, "properties": props}


_WX_LINK_LINE = re.compile(r"^weixinstore/[1-9]\d{3,31}$")


def wx_links(items) -> str:
    """{带货链接}'s text of these products: 「weixinstore/<商品ID>」 a line (a product id that is not one: left out)."""
    return "\n".join(WX_LINK_PREFIX + str(i) for i in items or () if _DIGITS.match(str(i)))


WX_PRICE_KEYS = ("dy_campaign_percent", "dy_campaign_until", "wx_full_reduction", "wx_full_reduction_until")
WX_PRICE_STEPS_MAX = 10


def _wx_until(value) -> tuple:
    """``(epoch or None, problem)`` of a period's end: an ISO date-time (no zone: Beijing; 「Z」 too), or a day
    「YYYY-MM-DD」 (through its 23:59:59, Beijing).  None / "": no end (the layer is off)."""
    if value in (None, ""):
        return None, ""
    if not isinstance(value, str):
        return None, "不是日期"
    text = value.strip()
    try:
        if re.fullmatch(r"\d{4}-\d{2}-\d{2}", text):
            day = datetime.strptime(text, "%Y-%m-%d").replace(tzinfo=timezone(timedelta(hours=8)))
            return (day + timedelta(days=1)).timestamp() - 1, ""
        at = datetime.fromisoformat(text[:-1] + "+00:00" if text.endswith("Z") else text)
    except ValueError:
        return None, "不是日期"
    if at.tzinfo is None:
        at = at.replace(tzinfo=timezone(timedelta(hours=8)))
    return at.timestamp(), ""


def _wx_money(value) -> Optional[Decimal]:
    """A positive amount of at most 2 decimals (a number or its text), or None."""
    number = _amount(value)
    return number if number is not None and number == number.quantize(Decimal("0.01")) else None


def _is_zero(value) -> bool:
    """0 written as a number or its text ("0", "0.0")."""
    try:
        return Decimal(str(value).strip()) == 0
    except (InvalidOperation, ValueError):
        return False


def wx_price_of(raw) -> dict:
    """config.json's ``platforms.wx_price``, checked: ``{"dy_percent": "15" | "", "dy_until": epoch | None, "steps":
    [["200", "25"], …] (thresholds rising), "steps_until": epoch | None, "problems": ["…"]}``.  Missing or ``{}``: every
    layer off, no problem.  A value that is not one (a percent outside 0–100, a date that is none, a step that is no
    [threshold, minus] with 0 < minus < threshold, thresholds not rising) is a problem: the 专属价 is then not previewed
    (never a price matched through a layer quietly dropped)."""
    out = {"dy_percent": "", "dy_until": None, "steps": [], "steps_until": None, "problems": []}
    if raw is None or raw == {}:
        return out
    if not isinstance(raw, dict):
        out["problems"].append("platforms.wx_price 要是一个对象（{\"dy_campaign_percent\": …}）")
        return out
    extra = sorted(str(k) for k in raw if k not in WX_PRICE_KEYS)
    if extra:
        out["problems"].append(f"platforms.wx_price 不认识这些键：{'、'.join(extra)}")
    pct = raw.get("dy_campaign_percent")
    if pct not in (None, ""):
        zero = not isinstance(pct, bool) and isinstance(pct, (str, int, float)) and _is_zero(pct)
        number = _wx_money(pct) if not isinstance(pct, bool) and not zero else None
        if zero:                                 # (0: the layer off, as not written)
            pass
        elif number is None or not number < 100:
            out["problems"].append("platforms.wx_price.dy_campaign_percent 要是 0 到 100 之间的数（最多两位小数），比如 15")
        else:
            out["dy_percent"] = _plain(number)
    for key, field in (("dy_campaign_until", "dy_until"), ("wx_full_reduction_until", "steps_until")):
        at, why = _wx_until(raw.get(key))
        if why:
            out["problems"].append(f"platforms.wx_price.{key} {why}（写成 2026-12-31T23:59:59+08:00 或 2026-12-31）")
        out[field] = at
    steps = raw.get("wx_full_reduction")
    if steps not in (None, "", []):
        clean = []
        ok = isinstance(steps, list) and len(steps) <= WX_PRICE_STEPS_MAX
        for pair in steps if ok else []:
            if not (isinstance(pair, list) and len(pair) == 2 and not any(isinstance(x, bool) for x in pair)):
                ok = False
                break
            thr, minus = _wx_money(pair[0]), _wx_money(pair[1])
            if thr is None or minus is None or not minus < thr:
                ok = False
                break
            clean.append((thr, minus))
        if ok and any(b[0] <= a[0] for a, b in zip(clean, clean[1:])):
            ok = False
        if not ok:
            out["problems"].append("platforms.wx_price.wx_full_reduction 要写成 [[满多少, 减多少], …]（门槛从小到大，"
                                   f"减的比门槛小，最多 {WX_PRICE_STEPS_MAX} 档），比如 [[200, 25], [480, 60], [1000, 120]]")
        else:
            out["steps"] = [[_plain(t), _plain(m)] for t, m in clean]
    return out


_wx_clock = time.time                   # (the 专属价's periods are judged by it; a test puts its own here)


def wx_price_layers(cfg: dict, now: Optional[float] = None) -> dict:
    """The layers on now (``platforms.wx_price``): ``{"dy_percent": Decimal | None, "dy_until": epoch | None, "steps":
    [(threshold, minus)], "steps_until": epoch | None}``; a layer without its end, or past it, is off (None / [])."""
    p = cfg.get("wx_price") if isinstance(cfg.get("wx_price"), dict) else {}
    now = _wx_clock() if now is None else float(now)
    dy_on = bool(p.get("dy_percent")) and p.get("dy_until") is not None and now <= float(p["dy_until"])
    steps_on = bool(p.get("steps")) and p.get("steps_until") is not None and now <= float(p["steps_until"])
    return {"dy_percent": Decimal(p["dy_percent"]) if dy_on else None, "dy_until": p.get("dy_until") if dy_on else None,
            "steps": [(Decimal(t), Decimal(m)) for t, m in p["steps"]] if steps_on else [],
            "steps_until": p.get("steps_until") if steps_on else None}


def wx_step(price: Decimal, steps) -> Decimal:
    """What the 跨店满减 takes off one item at ``price``: the band's minus of the highest threshold it reaches, else 0."""
    off = Decimal(0)
    for threshold, minus in steps or ():
        if price >= threshold:
            off = minus
    return off


def dy_got(main, percent: Optional[Decimal]) -> Optional[Decimal]:
    """Her 抖音 到手价 of a main SKU price: its 直播价 (``live_price``: floor(× 0.9)), minus ceil(× ``percent`` / 100) to
    the yuan while the 年终大促 runs (359 → 359 − 54 = 305); None without a price."""
    live = live_price(main)
    if live is None:
        return None
    if not percent:
        return live
    return live - (live * percent / 100).to_integral_value(rounding=ROUND_CEILING)


def wx_exclusive_for(target: Decimal, steps) -> Optional[Decimal]:
    """The smallest 专属价 P with P − step(P) = ``target``, found by trying each band: P = target (under the lowest
    threshold), target + its minus for each band (it must land in that band: 455 + 25 = 480 is the next band's, so 455's
    is 515).  None when no band gives it."""
    fits = [c for c in [target, *(target + minus for _, minus in steps or ())]
            if c > 0 and c - wx_step(c, steps) == target]
    return min(fits) if fits else None


def _wx_yuan(value: Decimal) -> str:
    return _plain(value) if value == value.to_integral_value() else format(value.quantize(Decimal("0.01")), "f")


def wx_parity(item_id: str, cfg: dict, catalog, now: Optional[float] = None) -> tuple:
    """``(skus, problems)`` of one product's 专属价 (the user's rule: 微信 到手价 = 抖音 到手价): each SKU of the wx catalogue's
    product ``{"sku_id", "code", "spec", "wx_price", "dy_price", "dy_got", "p", "wx_got"}`` (Decimals of yuan); a problem
    line for a SKU without a 商家编码, without exactly one 抖音 price of that code in the dy catalogue (none, or two
    different ones: never a guess), whose 专属价 would not be below its 微信 price (the platform refuses that), or when
    the product has no SKU in the catalogue."""
    layers = wx_price_layers(cfg, now)
    wx_item = catalog_item(catalog, "wx", item_id) or {}
    skus = [s for s in wx_item.get("skus") or [] if isinstance(s, dict) and _DIGITS.match(str(s.get("id") or ""))]
    if not skus:
        return [], [f"商品目录里微信小店的商品 {item_id} 没有 SKU：先同步商品目录（--sync-products --platforms wx,dy）"]
    dy_prices: dict = {}
    for item in ((catalog or {}).get("platforms") or {}).get("dy", {}).get("items") or []:
        for sku in (item.get("skus") or []) if isinstance(item, dict) else []:
            code = str((sku or {}).get("code") or "").strip().upper() if isinstance(sku, dict) else ""
            price = _amount(sku.get("price")) if code else None
            if price is not None:
                dy_prices.setdefault(code, set()).add(price)
    out, problems = [], []
    for sku in skus:
        code = str(sku.get("code") or "").strip()
        spec = _clip(sku.get("name") or "", 20)
        what = f"SKU {code or sku['id']}" + (f"（{spec}）" if spec else "")
        wx_price = _amount(sku.get("price"))
        found = sorted(dy_prices.get(code.upper(), ())) if code else []
        if not code:
            problems.append(f"{what} 在微信小店的商品目录里没有商家编码：找不到抖音的同一款，对不齐抖音到手价（不猜）")
            continue
        if not found:
            problems.append(f"{what} 在抖音的商品目录里找不到同一个商家编码：对不齐抖音到手价（不猜），先同步抖音的商品目录")
            continue
        if len(found) > 1:
            problems.append(f"{what} 在抖音的商品目录里有 {len(found)} 个价（{'、'.join(_wx_yuan(f) for f in found)} 元）："
                            "不知道按哪个算抖音到手价（不猜）")
            continue
        got = dy_got(found[0], layers["dy_percent"])
        target = wx_exclusive_for(got, layers["steps"]) if got is not None else None
        if got is None or target is None or wx_price is None:
            problems.append(f"{what} 算不出专属价（抖音价 {_wx_yuan(found[0])} 元、微信价 {_clip(sku.get('price'), 12)} 元）")
            continue
        row = {"sku_id": str(sku["id"]), "code": code, "spec": spec, "wx_price": wx_price, "dy_price": found[0],
               "dy_got": got, "p": target, "wx_got": target - wx_step(target, layers["steps"])}
        if not target < wx_price:
            problems.append(f"{what}：要和抖音到手价 {_wx_yuan(got)} 元一样，微信专属价得是 {_wx_yuan(target)} 元，可微信现价只有 "
                            f"{_wx_yuan(wx_price)} 元（专属价必须低于现价，平台也会拒绝）：这一款对不齐")
            continue
        out.append(row)
    return out, problems


def wx_parity_line(row: dict) -> str:
    """One SKU's prices as the preview shows them: 抖音价 → 抖音到手 → 微信专属价 → 微信到手."""
    return (f"抖音 {_wx_yuan(row['dy_price'])} 元 → 抖音到手 {_wx_yuan(row['dy_got'])} 元 → 微信专属价 {_wx_yuan(row['p'])} 元 "
            f"→ 微信到手 {_wx_yuan(row['wx_got'])} 元")


def wx_layers_line(cfg: dict, now: Optional[float] = None) -> str:
    """What the 专属价 is matched through now (the preview's fact, --check): the 大促 and the 满减, each with its end, or
    that it is off."""
    layers = wx_price_layers(cfg, now)

    def end(at) -> str:
        return datetime.fromtimestamp(float(at), timezone(timedelta(hours=8))).strftime("%m-%d %H:%M")
    dy = (f"抖音大促立减 {_plain(layers['dy_percent'])}%（到 {end(layers['dy_until'])}）" if layers["dy_percent"]
          else "抖音没有大促立减（到手价 = 日常价 9 折取整到元）")
    wx = ("微信跨店满减 " + "、".join(f"满 {_wx_yuan(t)} 减 {_wx_yuan(m)}" for t, m in layers["steps"])
          + f"（到 {end(layers['steps_until'])}）" if layers["steps"] else "微信没有跨店满减")
    return f"{dy}；{wx}"


def wx_items(action) -> list:
    """The products of a 微信小店 action, in its order: ``item_id`` and its ``extra_item_ids``."""
    if not isinstance(action, dict):
        return []
    out = [str(action.get("item_id") or "")] + [str(i) for i in action.get("extra_item_ids") or []]
    return [i for i in out if i]


def _with_note(out: dict, raw: dict) -> dict:
    """``out`` and the draft's ``note`` (one line, 200 characters at most)."""
    if raw.get("note") not in (None, ""):
        if not isinstance(raw["note"], str):
            raise _err("bad_note", "说明要是文字")
        out["note"] = " ".join(raw["note"].split())[:200]
    return out


def _sampled_plan(raw: dict, lim: dict) -> dict:
    """The parameters of xhs.direct_plan's 口令 shape (``items_from`` "samples"): her 小红书号 (the system finds her
    sample orders by it, so never a 24-character userId), the rate (the standard, ``_standard_rate``, unless the draft
    names one, at most the cap).  No product: an ``item_id`` with it is refused (the system picks them, never the model)."""
    if raw.get("items_from") != PLAN_FROM_SAMPLES:
        raise _err("bad_items_from", f"items_from 只能是 {PLAN_FROM_SAMPLES}（系统按她的小红书寄样单挑商品）")
    if raw.get("item_id") not in (None, ""):
        raise _err("bad_items", "写了 items_from 就不写 item_id：商品由系统按她的寄样单挑")
    who = _text_id(raw["creator_platform_id"], _CREATOR_NO, "bad_creator", "达人的小红书号")
    if _HEX24.match(who):
        raise _err("bad_creator", "items_from 要写她的小红书号（不是 24 位的 userId）：系统按小红书号找她的寄样单")
    if raw.get("commission_rate") in (None, ""):
        rate = _standard_rate(lim)
    else:
        rate = _decimal(raw["commission_rate"], "bad_rate", "佣金率", 1)
    if not (Decimal(0) < rate <= Decimal(80)):
        raise _err("bad_rate", f"小红书定向计划的佣金率要大于 0、最多 80（%），收到 {_plain(rate)}")
    _cap_rate(rate, lim)
    out = {"creator_platform_id": who, "items_from": PLAN_FROM_SAMPLES, "commission_rate": _plain(rate)}
    ratio = coupon_ratio_of(raw.get("coupon_discount"), lim)
    if ratio != COUPON_DEFAULT:                 # (the default 9 折 is not written: the action stays as it was)
        out["coupon_discount"] = ratio
    return out


# A style a named 口令 names: a SKU-code prefix of a style (at least 8 characters, as 独享款's), a whole SKU code, or
# the 小红书 product's own 24-character hexadecimal item id.
_NAMED_STYLE = re.compile(r"^[0-9A-Z][0-9A-Z_-]{7,63}$")
_NAMED_ITEM_ID = re.compile(r"^[0-9A-F]{24}$")


def named_styles(value) -> list:
    """A named 口令's ``styles`` as the action keeps them: 1–NAMED_MAX texts, each a SKU-code prefix or code (upper
    case, 8–64 letters, digits, - or _) or a 24-character hexadecimal 小红书 item id, each once; else ``ActionError``
    (``bad_styles``)."""
    if isinstance(value, str):
        value = [value]
    if not isinstance(value, list) or not (1 <= len(value) <= NAMED_MAX):
        raise _err("bad_styles", f"点名的款（styles）要是 1–{NAMED_MAX} 个编码或小红书 24 位商品 ID 的列表")
    out: list = []
    for one in value:
        text = str(one).strip().upper() if isinstance(one, str) else ""
        if not _NAMED_STYLE.match(text):
            raise _err("bad_styles", f"「{_clip(one, 30)}」不是款的编码或小红书商品 ID（要照商品目录写：一整款的编码、"
                                     "带颜色的 SKU 编码，或小红书 24 位商品 ID）")
        if text in out:
            raise _err("bad_styles", f"编码 / 商品 ID {text} 写了两次")
        out.append(text)
    return out


def _named_plan(raw: dict, lim: dict) -> dict:
    """The parameters of xhs.direct_plan's named shape (``items_from`` "named", 2026-12-03): her 小红书号 (her buyer is
    found by it, as the 口令 shape's: never a 24-character userId), the styles (``named_styles``; each is resolved
    through the catalogue to one 小红书 product in the preview, ``named_products``), the rate (the standard unless named), the
    coupons' 折 as the 口令 shape's.  No ``item_id``: the products are the styles'."""
    if raw.get("item_id") not in (None, ""):
        raise _err("bad_items", "写了 items_from = \"named\" 就不写 item_id：商品按 styles 里的编码在商品目录里找")
    who = _text_id(raw["creator_platform_id"], _CREATOR_NO, "bad_creator", "达人的小红书号")
    if _HEX24.match(who):
        raise _err("bad_creator", "items_from = \"named\" 要写她的小红书号（不是 24 位的 userId）：系统按小红书号找她的买手")
    styles = named_styles(raw.get("styles"))
    if raw.get("commission_rate") in (None, ""):
        rate = _standard_rate(lim)
    else:
        rate = _decimal(raw["commission_rate"], "bad_rate", "佣金率", 1)
    if not (Decimal(0) < rate <= Decimal(80)):
        raise _err("bad_rate", f"小红书定向计划的佣金率要大于 0、最多 80（%），收到 {_plain(rate)}")
    _cap_rate(rate, lim)
    out = {"creator_platform_id": who, "items_from": PLAN_NAMED, "styles": styles, "commission_rate": _plain(rate)}
    ratio = coupon_ratio_of(raw.get("coupon_discount"), lim)
    if ratio != COUPON_DEFAULT:
        out["coupon_discount"] = ratio
    return out


def coupon_ratio_of(value, lim: Optional[dict] = None) -> str:
    """A 口令's ``coupon_discount`` as the shop takes it: "9" (9 折, the default: also when not given) or "8.5"; anything
    else, a lower one above all, is refused (``bad_coupon``), and so is one below the Mac's ``min_price_ratio`` (the floor
    the other prices are held to: ``over_limit``)."""
    if value in (None, ""):
        return COUPON_DEFAULT
    text = str(value).strip().rstrip("折").strip() if isinstance(value, (str, int, float)) and not isinstance(value, bool) else ""
    try:
        number = Decimal(text)
    except (InvalidOperation, ValueError):
        number = None
    ratio = next((k for k, v in COUPON_RATIOS.items() if number is not None and number.is_finite()
                  and number == Decimal(k)), None)
    if ratio is None:
        raise _err("bad_coupon", f"直播价券只能 9 折（默认，不用写）或 8.5 折（coupon_discount = \"8.5\"，老板或运营明说的才用），"
                                 f"收到 {_clip(value, 20)}；比 8.5 折更低的不做")
    floor = Decimal(str((lim or DEFAULT_LIMITS)["min_price_ratio"]))
    if COUPON_RATIOS[ratio] < floor:
        raise _err("over_limit", f"{ratio} 折的直播价低于这台电脑设的最低价比例 {_plain(floor)}（min_price_ratio），不能用")
    return ratio


def _return_order(raw: dict) -> dict:
    """The parameters of jst.return_order: her 抖音号 / 小红书号 (the preview finds her 聚水潭 nickname and platform by it,
    off her sample orders), the waybills she sent (each one as the CLI takes it: 8–30 letters or digits, the spaces and
    dashes she typed between them out, full-width ones as ASCII, upper case; each once, RETURN_WAYBILLS_MAX at most; one
    that is not a waybill refuses the action, never dropped), an optional 备注 (``_return_comments``).  2026-12-08:
    ``creator_names`` (the worker's, ``_return_names``): her names as the bot holds them, for her offline (SELF) record
    in 聚水潭 found by its nickname exactly (``_preview_return``), alone when her number is not known."""
    names = _return_names(raw.get("creator_names"))
    who = (_text_id(raw["creator_platform_id"], _CREATOR_NO, "bad_creator", "她的抖音号 / 小红书号")
           if raw.get("creator_platform_id") not in (None, "") else "")
    given = raw.get("waybills")
    if isinstance(given, (str, int)) and not isinstance(given, bool):
        given = [given]
    if not isinstance(given, list) or not given:
        raise _err("bad_waybill", "退回运单号（waybills）要是列表：照她发来的抄，几个包裹写几个")
    waybills: list = []
    for value in given:
        if isinstance(value, bool) or not isinstance(value, (str, int)):
            raise _err("bad_waybill", "退回运单号要是文字")
        text = return_waybill(value)
        if not text:
            raise _err("bad_waybill", f"「{_clip(value, 30)}」不像快递运单号（要 8–30 位字母或数字）：照她发来的退回单号抄；"
                                      "她没发单号就不填平台动作")
        if text not in waybills:
            waybills.append(text)
    if len(waybills) > RETURN_WAYBILLS_MAX:
        raise _err("bad_waybill", f"退回运单号最多 {RETURN_WAYBILLS_MAX} 个（一张退样单）：多的请运营在「退样管理」页面建")
    out = {"creator_platform_id": who, "waybills": waybills} if who else {"waybills": waybills}
    if names:
        out["creator_names"] = names
    comments = _return_comments(raw.get("comments"))
    if comments:
        out["comments"] = comments
    return out


def _return_names(value) -> list:
    """A 退样单's ``creator_names`` (2026-12-08): her names, each one line (no control character, no line break, kept as
    written but for the spaces at its ends: 聚水潭's nickname is compared exactly), RETURN_NICK_MAX at most, each once,
    RETURN_NAMES_MAX of them; [] for none.  Anything else refuses the action."""
    if value in (None, "", []):
        return []
    if not isinstance(value, list) or len(value) > RETURN_NAMES_MAX:
        raise _err("bad_creator", f"她的名字（creator_names）要是列表，最多 {RETURN_NAMES_MAX} 个")
    out: list = []
    for name in value:
        if not isinstance(name, str) or not name.strip() or len(name.strip()) > RETURN_NICK_MAX or _CONTROL.search(name):
            raise _err("bad_creator", "她的名字（creator_names）每个要是一行字、不超过 60 个字")
        if name.strip() not in out:
            out.append(name.strip())
    return out


def return_waybill(value) -> str:
    """One 退回运单号 as the CLI takes it (``--lid``; ``_return_order``'s rule): the spaces and dashes typed between its
    parts out, full-width characters as ASCII, upper case; "" when it is not 8–30 letters or digits then, or not text
    (卡片上的运单号, src/prm/card_waybill.py: a number found on a courier card is one only when it passes this too)."""
    if isinstance(value, bool) or not isinstance(value, (str, int)):
        return ""
    text = re.sub(r"[\s\-－—–]", "", unicodedata.normalize("NFKC", str(value))).upper()
    return text if _RETURN_WAYBILL.match(text) else ""


def _return_comments(value) -> str:
    """A 退样单's 备注 as the CLI takes it (``--comments``, 500 at most: counted as UTF-16 units, as its own check): one
    line (control characters and line breaks become spaces, runs of spaces one), cut at RETURN_COMMENTS_MAX; ""
    when there is none."""
    if value in (None, ""):
        return ""
    if not isinstance(value, str):
        raise _err("bad_comments", "退样单备注（comments）要是文字")
    text = " ".join(_CONTROL.sub(" ", value).split())
    out, used = [], 0
    for ch in text:
        used += _u16(ch)
        if used > RETURN_COMMENTS_MAX:
            break
        out.append(ch)
    return "".join(out).strip()


def _first_item(raw: dict):
    """A sample order's first product: of ``items``, or the old single ``item_id``."""
    items = raw.get("items")
    if items not in (None, []):
        first = items[0].get("item_id") if isinstance(items, list) and isinstance(items[0], dict) else None
        if raw.get("item_id") not in (None, "") and str(raw["item_id"]).strip() != str(first).strip():
            raise _err("bad_items", "写了 items 就不要另写 item_id（写了就要和第一个商品一样）")
        return first
    if raw.get("item_id") in (None, ""):
        raise _err("missing_param", "jst.sample_order 缺少商品：写 items（每项 {item_id, skus}），或者 item_id + skus")
    return raw["item_id"]


def _sample_order(raw: dict, shop: str, lim: dict, catalog: Optional[dict]) -> dict:
    """The parameters of jst.sample_order besides the source shop, checked: its products (``items``, or the
    old single ``item_id`` + ``skus``). Legacy entries belong to the offline catalogue; an assistant/agent live
    selection also carries the title and is verified by 聚水潭's own preview. At most ``max_sample_skus`` SKUs
    (and 聚水潭's 50); the creator stays on her real platform; ``cost_shop`` is independent."""
    out: dict = {}
    if raw.get("items") not in (None, []):
        if raw.get("skus") not in (None, []):
            raise _err("bad_items", "items 和 skus 只写一种：几个商品写 items（每项 {item_id, skus}）")
        entries = raw["items"]
        if not isinstance(entries, list):
            raise _err("bad_items", "items 要是列表，每项 {item_id, skus}")
    else:
        entries = [{"item_id": raw.get("item_id"), "skus": raw.get("skus")}]
    cap = min(lim["max_sample_skus"], MAX_ORDER_SKUS)
    items, count = [], 0
    if shop == "erp" and (not raw.get("cost_shop") or "skus" in raw or "item_id" in raw):
        raise _err("bad_items", "整单 ERP 选货需要归属成本店铺，不可混入店铺商品")
    for entry in entries:
        if shop == "erp":
            if not isinstance(entry, dict) or set(entry) - {"code", "qty"}:
                raise _err("bad_items", "整单 ERP 选货只接受商家编码和数量")
            code = entry.get("code")
            if not isinstance(code, str) or not _LIVE_ITEM_CODE.fullmatch(code.strip().upper()):
                raise _err("bad_sku", "ERP 商家编码不正确")
            code = code.strip().upper()
            if any(i["code"] == code for i in items):
                raise _err("bad_sku", f"ERP 编码 {code} 写了两次")
            qty = entry.get("qty", 1)
            if type(qty) is not int or not 1 <= qty <= min(99, lim["max_sample_qty"]):
                raise _err("bad_qty", f"ERP 编码 {code} 数量不正确或超过寄样上限")
            items.append({"code": code, "qty": qty})
            count += 1
            continue
        if not isinstance(entry, dict) or set(entry) - {"item_id", "skus", "title"}:
            raise _err("bad_items", "items 的每项写成 {item_id, skus}；助手按聚水潭实时选中的商品可另带 title")
        item_id = _text_id(entry.get("item_id"), _XHS_ID if shop == "xhs" else _DIGITS, "bad_item", "商品 ID")
        if any(i["item_id"] == item_id for i in items):
            raise _err("bad_items", f"商品 {item_id} 写了两次：它的 SKU 写在一项里")
        listed_item = catalog_item(catalog, shop, item_id) if catalog is not None else None
        live_title = ""
        if entry.get("title") not in (None, ""):
            live_title = _free_text(entry["title"], "bad_item", "聚水潭商品标题", 100)
        if catalog is not None and listed_item is None and not live_title:
            raise _err("not_in_catalog", f"商品 {item_id} 不在{PLATFORMS[shop]}的商品目录里（kb/products.md）；"
                                         "可先用 shop-goods 按编码跨平台查并选中实时商品，不要只按抖店链接判断")
        skus = entry.get("skus")
        if not isinstance(skus, list) or not skus:
            raise _err("bad_sku", f"商品 {item_id} 要写寄哪些 SKU：[{{sku_id, qty}}]")
        listed = {s.get("id") for s in (listed_item or {}).get("skus") or []}
        clean = []
        for sku_entry in skus:
            if not isinstance(sku_entry, dict) or set(sku_entry) - {"sku_id", "qty", "code"}:
                raise _err("bad_sku", "每个寄样 SKU 写成 {sku_id, qty}；实时选择可另带 ERP 编码 code")
            sku_pattern = _XHS_ID if shop == "xhs" else _LIVE_SKU_ID if shop == "tb" and live_title else _DIGITS
            sku = _text_id(sku_entry.get("sku_id"), sku_pattern, "bad_sku", "SKU ID")
            if any(c["sku_id"] == sku for c in clean):
                raise _err("bad_sku", f"SKU {sku} 写了两次：数量写在一处")
            if listed and sku not in listed:
                raise _err("bad_sku", f"SKU {sku} 不是商品 {item_id} 的（商品目录里没有）")
            qty = sku_entry.get("qty", 1)
            if isinstance(qty, bool) or not isinstance(qty, int) or not (1 <= qty <= 99):
                raise _err("bad_qty", "每个 SKU 的数量要是 1–99 的整数")
            if qty > lim["max_sample_qty"]:
                raise _err("over_limit", f"SKU {sku} 寄 {qty} 件，超过这台 Mac 设的上限 {lim['max_sample_qty']} 件")
            code = ""
            if sku_entry.get("code") not in (None, ""):
                if not live_title or not isinstance(sku_entry["code"], str) \
                        or not _LIVE_ITEM_CODE.match(sku_entry["code"].strip().upper()):
                    raise _err("bad_sku", "实时商品的 code 要是 3–64 位 ERP 商品编码（字母、数字、-、_）")
                code = sku_entry["code"].strip().upper()
            clean.append({"sku_id": sku, "qty": qty, **({"code": code} if code else {})})
        count += len(clean)
        items.append({"item_id": item_id, "skus": clean, **({"title": live_title} if live_title else {})})
    if count > cap:
        raise _err("over_limit", f"这张寄样单有 {count} 个 SKU，超过上限 {cap} 个（这台 Mac 的 max_sample_skus，"
                                 f"聚水潭一张单最多 {MAX_ORDER_SKUS} 个）：分成几张单")
    out["items"] = items
    if raw.get("creator_platform") not in SHOPS:
        raise _err("bad_creator", "达人平台（creator_platform）只能是 dy（抖音）或 xhs（小红书）")
    out["creator_platform"] = raw["creator_platform"]
    if raw.get("cost_shop") not in (None, ""):
        if raw["cost_shop"] not in SAMPLE_SHOPS:
            raise _err("bad_shop", "归属成本店铺（cost_shop）只能是 dy、xhs 或 tb（config.json 里配了对应聚水潭店铺 ID）")
        out["cost_shop"] = raw["cost_shop"]
    if raw.get("allow_repeat") not in (None, False):
        if raw["allow_repeat"] is not True:
            raise _err("bad_repeat", "allow_repeat 只能是 true（她寄过同款、确实要再寄）")
        out["allow_repeat"] = True
    given = [k for k in ("creator_uid", "creator_account") if raw.get(k) not in (None, "")]
    if len(given) != 1:
        raise _err("bad_creator", "达人的 UID（creator_uid）和号码（creator_account，抖音号 / 小红书号）给一个")
    out[given[0]] = _text_id(raw[given[0]], _CREATOR_NO, "bad_creator", PARAM_LABELS[given[0]])
    if raw.get("receiver") not in (None, {}):
        out["receiver"] = _receiver(raw["receiver"])
    if raw.get("logistics") not in (None, ""):
        out["logistics"] = _text_id(raw["logistics"], _LOGISTICS, "bad_logistics", "快递代码（如 SF）")
    return out


def _receiver(raw) -> dict:
    """A sample order's address.  The phone is a number or the draft's 〈手机N〉 (the bot puts the
    number in only when the action goes to the Mac to be executed).  聚水潭新增地址时省市区都要有
    （2026-10-27 联调：区县空着被拒「省市区不能为空」，而这时已经认领了达人）；东莞、中山这类不设区县的市
    填镇、街道或新区（如「滨海湾新区」，聚水潭收）。"""
    if not isinstance(raw, dict) or set(raw) - set(RECEIVER_KEYS):
        raise _err("bad_receiver", "收货信息写成 {name, phone, province, city, district, address}")
    out = {}
    for key, what, limit, required in (("name", "收货人", 30, True), ("phone", "", 0, True),
                                       ("province", "省", 20, True), ("city", "市", 20, True),
                                       ("district", "区县", 20, True), ("address", "详细地址", 120, True)):
        if key == "phone":
            out["phone"] = phone_of(raw.get("phone"))
            continue
        value = raw.get(key)
        if value in (None, ""):
            if required:
                raise _err("bad_receiver", f"收货信息缺{what}" + (
                    "（聚水潭省市区都要填；东莞、中山这类不设区县的市填镇、街道或新区，如「滨海湾新区」）"
                    if key == "district" else ""))
            out[key] = ""
            continue
        out[key] = _free_text(value, "bad_receiver", what, limit)
    return out


def phone_of(value) -> str:
    """A receiver's phone as an action carries it: 11 digits, or a 〈手机N〉 placeholder."""
    text = str(value if isinstance(value, (str, int)) and not isinstance(value, bool) else "").strip()
    if PHONE_TOKEN.match(text):
        return text
    digits = re.sub(r"^\+?86(?=1\d{10}$)", "", re.sub(r"[\s-]", "", text))
    if not _MOBILE.match(digits):
        raise _err("bad_receiver", "收件电话要是 11 位手机号（或草稿里的〈手机N〉占位符）")
    return digits


def creator_account_ok(value) -> bool:
    """Is this a creator's 抖音号 / 小红书号 / UID as 聚水潭 takes one (``_CREATOR_NO``)?"""
    return isinstance(value, str) and bool(_CREATOR_NO.match(value.strip()))


def catalog_platform(action: dict) -> str:
    """Whose catalogue an action's item is in: its platform's; a sample order's, its shop's."""
    platform = ACTIONS[action["action"]]["platform"]
    return action.get("shop", "") if platform == "jst" else platform


def _cap_rate(rate: Decimal, lim: dict) -> None:
    if rate > Decimal(str(lim["max_commission_rate"])):
        raise _err("over_limit", f"佣金率 {_plain(rate)}% 超过上限 {lim['max_commission_rate']}%"
                                 f"（公司定的最高 {COMMISSION_CAP}%，这台电脑只能往低调）")


def _standard_rate(lim: dict) -> Decimal:
    """The rate a 口令 gets when the draft names none: the standard (``standard_commission_rate``, 25 unless the
    config.json says otherwise), never above the max, to 0.1."""
    rate = min(Decimal(str(lim.get("standard_commission_rate", COMMISSION_STANDARD))),
               Decimal(str(lim["max_commission_rate"])))
    return rate.quantize(Decimal("0.1"), rounding=ROUND_FLOOR)


def _price(value, what: str) -> Decimal:
    price = _decimal(value, "bad_price", what, 2)
    if not (Decimal("0.01") <= price <= Decimal("9999999.99")):
        raise _err("bad_price", f"{what}要在 0.01–9999999.99 元之间，收到 {value}")
    return price


def _plain_price(price: Decimal) -> str:
    return format(price.quantize(Decimal("0.01")), "f")


def _hold_price(item: Optional[dict], sku: Optional[str], price: Decimal, lim: dict) -> None:
    """An exclusive price is not below ``min_price_ratio`` of the catalogue's (a decimal point
    in the wrong place costs money); a SKU the catalogue does not list is refused."""
    if item is None:
        return
    skus = {s.get("id"): s for s in item.get("skus") or []}
    if sku is not None and skus and sku not in skus:
        raise _err("bad_sku", f"SKU {sku} 不是商品 {item.get('id')} 的（商品目录里没有）")
    listed = (skus.get(sku) or {}).get("price") if sku is not None else item.get("price")
    if listed in (None, ""):
        listed = item.get("price")
    try:
        listed = Decimal(str(listed)) if listed not in (None, "") else None
    except InvalidOperation:
        listed = None
    if listed is not None and listed > 0 and price < listed * Decimal(str(lim["min_price_ratio"])):
        raise _err("price_too_low", f"专属价 {_plain_price(price)} 元低于目录价 {_plain_price(listed)} 元的 "
                                    f"{int(Decimal(str(lim['min_price_ratio'])) * 100)}%，按这台 Mac 的设置不能用")


# ── 专属链接 the shop's way (dy.channel_goods): the prefix, the price ────────

_NO_PREFIX = ("专属链接要写标题前缀（title_prefix）：店里的做法是「【某某专属】」，按达人或老板说的填，"
              "比如她说「前缀：小美专属」就写「【小美专属】」")


def title_length(text) -> int:
    """The page's count of a title or a title prefix (the CLI's ``titleLength``): a Han character counts 2,
    anything else its UTF-16 length (an emoji 2, 【 and 】 1 each), so 「【三个字专属】」 is 12."""
    return sum(2 if _HAN.match(ch) or ord(ch) > 0xFFFF else 1 for ch in str(text or ""))


def title_prefix_of(value) -> str:
    """A channel product's title prefix the shop's way, 「【小美专属】」: zero-width and other format characters and
    the spaces at its ends go; one written in another pair of brackets or quotes ([] 「」 （） “” …) gets 【】
    instead, one without brackets gets them, a quote or bracket alone at an end goes (``_unwrapped``).  Refused
    (``bad_prefix``, the message says why): not text, a control character (C0, C1, U+2028 / U+2029:
    ``_PREFIX_CONTROL``) or a brace, a 【 or 】 inside, one that reads like contact details (``_CONTACT_LIKE``:
    buyers see it), and one above ``TITLE_PREFIX_CAP`` counted by ``title_length`` (the brackets too; the count is
    said: a product's own limit, 12 unless its config says otherwise, is the CLI's to check at the preview).  Empty:
    ``missing_prefix``."""
    if not isinstance(value, str):
        raise _err("bad_prefix", "标题前缀（title_prefix）要是文字，比如「【小美专属】」")
    text = "".join(ch for ch in value if unicodedata.category(ch) != "Cf").strip()     # zero-width, BOM, bidi marks
    if not text:
        raise _err("missing_prefix", _NO_PREFIX)
    if _PREFIX_CONTROL.search(text) or "{" in text or "}" in text:
        raise _err("bad_prefix", "标题前缀里不能有换行、控制字符、花括号")
    if _CONTACT_LIKE.search(unicodedata.normalize("NFKC", text)):
        raise _err("bad_prefix", f"标题前缀「{_clip(text, 30)}」像联系方式（微信、V 号、一串数字）：前缀买家看得到，只写「【某某专属】」")
    text = _unwrapped(text)
    if not text:
        raise _err("missing_prefix", _NO_PREFIX)
    if "【" in text or "】" in text:
        raise _err("bad_prefix", f"标题前缀「{_clip(value, 30)}」里的【】不成对：写成「【某某专属】」")
    prefix = f"【{text}】"
    counted = title_length(prefix)
    if counted > TITLE_PREFIX_CAP:
        raise _err("bad_prefix", f"标题前缀「{_clip(prefix, 30)}」是 {counted} 个字符（汉字算 2 个，【】各算 1 个），"
                                 f"太长了（一般的商品最多 {TITLE_PREFIX_MAX} 个）：少写几个字（比如名字只留两三个字）")
    return prefix


def _unwrapped(text: str) -> str:
    """A prefix without what is around it: 【】 or a pair of ``_PREFIX_PAIRS`` (a few deep), and a quote or bracket of
    them alone at an end (「"小美专属」: review 2026-11-09 F7).  A 【 or 】 alone stays (``title_prefix_of`` refuses it)."""
    for _ in range(4):
        before = text
        if text[:1] in _PREFIX_PAIRS and _PREFIX_PAIRS[text[0]] not in text[1:]:
            text = text[1:].strip()
        if text[-1:] in _PREFIX_OPENERS and not any(o in text[:-1] for o in _PREFIX_OPENERS[text[-1]]):
            text = text[:-1].strip()
        if len(text) >= 2 and ((text[0] == "【" and text[-1] == "】") or _PREFIX_PAIRS.get(text[0]) == text[-1]):
            text = text[1:-1].strip()
        if text == before:
            break
    return text


def short_prefix(prefix: str, limit: int = TITLE_PREFIX_MAX) -> str:
    """A prefix cut to ``limit`` (``title_length``) the shop's way: the name's first characters and 专属
    (「【小美美呀专属】」 → 「【小美美专属】」); "" when not even one character of the name fits."""
    inner = prefix[1:-1] if len(prefix) >= 2 and prefix[0] == "【" and prefix[-1] == "】" else prefix
    name = inner.replace("专属", "").strip()
    for end in range(len(name), 0, -1):
        cut = f"【{name[:end].strip()}专属】"
        if title_length(cut) <= limit:
            return cut
    return ""


def prefix_stopped(block) -> bool:
    """Did this dy.channel_goods preview stop at its title prefix: above the usual ``TITLE_PREFIX_MAX``, or above its
    product's own limit (a problem that starts with ``PREFIX_LONG``)?  The bot asks again for a product whose link
    draft was dropped so, once the deal has a prefix that fits (review 2026-11-09 F1)."""
    if not isinstance(block, dict) or block.get("verdict") == "ready":
        return False
    action = block.get("action") if isinstance(block.get("action"), dict) else {}
    if action.get("action") != "dy.channel_goods":
        return False
    if title_length(action.get("title_prefix") or "") > TITLE_PREFIX_MAX:
        return True
    texts = [*(block.get("problems") or []),
             *(p for s in block.get("steps") or [] if isinstance(s, dict) for p in s.get("problems") or [])]
    return any(str(t).startswith(PREFIX_LONG) for t in texts)


def _amount(value) -> Optional[Decimal]:
    """A price as the CLI prints it ("315.00") as a positive Decimal; None when it is not one."""
    if isinstance(value, bool) or not isinstance(value, (str, int, float, Decimal)):
        return None
    try:
        number = Decimal(str(value).strip())
    except (InvalidOperation, ValueError):
        return None
    return number if number.is_finite() and number > 0 else None


def live_price(main) -> Optional[Decimal]:
    """The 直播价 of a daily price (``LIVE_PRICE_RATIO``: 9 折) floored to the yuan: 315 → 283, 290 → 261,
    399 → 359, 188 → 169, 269 → 242.  None when the daily price is not a positive amount, or its 9 折 is
    under 1 yuan."""
    main = _amount(main)
    if main is None:
        return None
    price = (main * LIVE_PRICE_RATIO).to_integral_value(rounding=ROUND_FLOOR)
    return price if price >= 1 else None


# ── the catalogue (kb/products.json, written by ``sync_catalog``) ─────────

CATALOG_JSON = "kb/products.json"
CATALOG_MD = "kb/products.md"


def load_catalog(workspace) -> Optional[dict]:
    """The catalogue the last sync wrote, or None when there is none (or it cannot be read)."""
    try:
        data = json.loads((Path(workspace) / CATALOG_JSON).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    return data if isinstance(data, dict) and isinstance(data.get("platforms"), dict) else None


def catalog_item(catalog: Optional[dict], platform: str, item_id: str) -> Optional[dict]:
    if not catalog:
        return None
    for item in ((catalog.get("platforms") or {}).get(platform) or {}).get("items") or []:
        if isinstance(item, dict) and str(item.get("id")) == str(item_id):
            return item
    return None


# ── replies ───────────────────────────────────────────────────────────────

# A 专属佣金 may go without a word: a creator sent several products is told once, with the last
# one (kb/合作政策.md); so may a sample order (2026-11-28, the user: 「批准并执行」 with the reply emptied makes and
# audits the order and sends her nothing: PrmService ``_platform_finished``); every other action says something when
# it is done (the 口令 shape of xhs.direct_plan too: the code is what she asked for).
QUIET_ACTIONS = ("dy.designated_commission", "xhs.direct_plan", "jst.sample_order", "wx.designated_commission")


def reply_fields(action, run=None) -> dict:
    """The placeholders a reply with this action may say (``REPLY_FIELDS``; ``action`` the action or its name):
    {口令}, {款数} and {直播价} only with xhs.direct_plan's 口令 shape (``plan_from_samples``: nothing else reads a code or
    a coupon back); with ``run`` (the preview's: what an approval runs) {直播价} only when it makes the coupons."""
    name = action.get("action") if isinstance(action, dict) else action
    if name == generic.CLI_RUN:                 # (万能工具: by its read-backs)
        return generic.reply_fields(action) if isinstance(action, dict) else {}
    fields = dict(REPLY_FIELDS.get(name, {}))
    if name == "xhs.direct_plan" and not system_items(action):
        for key in (CODE, COUNT, LIVE):
            fields.pop(key, None)
    if isinstance(run, dict) and not coupon_run(run):
        fields.pop(LIVE, None)
    return fields


def coupon_run(run) -> bool:
    """Does this approval (a preview's ``run``) make the 口令's 直播价券 (its ``coupons`` step)?"""
    return isinstance(run, dict) and "coupons" in (run.get("steps") or ())


def repair_run(run) -> bool:
    """Is this the 口令's repair (``("code", "coupons")``: her plan is there, only its missing coupons are made): its reply
    needs no {口令} (she has it; she asked for the live price)."""
    return isinstance(run, dict) and list(run.get("steps") or ()) == ["code", "coupons"]


# What a reply is that says nothing at all (2026-12-01): only white space and invisible marks (a zero-width space, a
# BOM: the console counts them as nothing too, so a reply of them shows as empty there and must be empty here)
_BLANK = re.compile(r"[\s\u200b-\u200f\u2060-\u2064\ufeff]+")


def blank_reply(text) -> bool:
    """Is ``text`` nothing to send (white space and invisible marks only)?"""
    return not _BLANK.sub("", str(text or ""))


def reply_problems(text: str, action: Optional[dict], run=None) -> list:
    """Why this reply cannot go with this action ([] = it can): it says something (a
    ``QUIET_ACTIONS`` one may be empty, never the 口令 shape), its placeholders are the action's own
    (``reply_fields``; with ``run``, the approval's: {直播价} only when it makes the coupons), and the 口令 shape's says
    {口令} (the code is what she asked for) unless the approval is the coupons' repair (``repair_run``)."""
    text = str(text or "")
    out = []
    name = (action or {}).get("action")
    sampled = system_items(action)              # (the 口令 shape and the named one alike, 2026-12-03)
    quiet = name in QUIET_ACTIONS or (name == generic.CLI_RUN and (action or {}).get("family") in generic.QUIET_FAMILIES)
    if blank_reply(text) and (not quiet or sampled):
        out.append("回复是空的：执行成功以后要发给达人的话要写上")
    fields = reply_fields(action or name, run)
    others = sorted({m.group(0) for m in _BRACED.finditer(text)} - set(fields))
    if others:
        allowed = "、".join(fields) or "没有"
        why = ("（这一份不建直播价券：{直播价} 没有值）" if LIVE in others and sampled else "")
        out.append(f"回复里有{label(name)}用不了的占位符：{'、'.join(others)}（能用的：{allowed}）{why}")
    if sampled and text.strip() and CODE not in text and not repair_run(run):
        out.append(f"回复里要有 {CODE}：执行成功以后系统把读到的口令填进去发给她（比如「老师，口令是 {CODE}，{COUNT} 款都加进去了～」）")
    count = coupon_count(run)
    if sampled and LIVE in text and count is not None and count != 1:
        out.append(f"她的计划有 {count} 款：{LIVE} 只有一款时才有值（几款的直播价不一样），回复里改成不带价格的话，"
                   "比如「直播价都设好啦」")
    return out


def coupon_count(run) -> Optional[int]:
    """How many items of her plan an approval's 直播价券 are about (made, there, not made), or None (it has none)."""
    spec = run.get("coupons") if coupon_run(run) and isinstance(run.get("coupons"), dict) else None
    if spec is None:
        return None
    return sum(len(spec.get(k) or []) for k in ("make", "have", "skip"))


def fill_reply(text: str, action: dict, created: Optional[dict]) -> tuple:
    """The reply as it goes out after VERIFIED_SUCCESS and the placeholders that had no value:
    ``(text, missing)``.  Each placeholder of the action becomes what the platform made
    (``{链接}`` the link, ``{计划名}`` the plan's name …); an action that makes a link gets it
    appended when the reply has no ``{链接}``."""
    text = str(text or "")
    created = created or {}
    name = (action or {}).get("action")
    had_link = LINK in text
    missing = []
    for placeholder, key in reply_fields(action or name).items():
        if placeholder not in text:
            continue
        value = str(created.get(key) or "").strip()
        if value:
            text = text.replace(placeholder, value)
        else:
            missing.append(placeholder)
    link = str(created.get("link") or "")
    if (ACTIONS.get(name) or {}).get("link") and link and not had_link:
        text = f"{text.rstrip()}\n{link}"
    return text, missing


def describe(action: Optional[dict], catalog_entry: Optional[dict] = None) -> list:
    """``[{"label", "value"}]``: the action's parameters for a person (the console)."""
    if not action:
        return []
    if action.get("action") == generic.CLI_RUN:         # (万能工具: its preview's facts say the rest)
        return generic.describe(action)
    out = []
    for key, value in action.items():
        if key in ("action", "convention") or (key == "item_id" and "items" in action):    # (a sample order lists its products)
            continue
        if key == "sku_prices":
            value = "；".join(f"{p['sku_id']}：{p['price']} 元" for p in value)
        elif key in ("sku_ids", "crowd_ids", "extra_item_ids", "waybills", "creator_names"):
            value = "、".join(value)
        elif key == "rights":
            value = "、".join(INVITE_RIGHTS[r][1] for r in value)
        elif key == "exclusive":
            value = ("是（专属达人带货：只绑这一位达人，库存不共享）" if value else
                     "否（达人带货" + ("" if "stock_per_sku" in action else "，共用主商品库存") + "）")
        elif key == "title_prefix":
            value = f"{value}（{title_length(value)} 个字符，汉字算 2 个；这个商品最多几个看预览）"
        elif key == "stock_per_sku":
            value = f"{value} 件（主商品这个颜色可分的不够就全分）"
        elif key == "bid_target":
            value = f"{BID_TARGETS.get(value, value)}（{value}）"
        elif key == "commission_rate":
            value = f"{value}%"
        elif key == "skus":
            value = "；".join(f"{s['sku_id']} × {s['qty']}" for s in value)
        elif key == "items" and action.get("shop") == "erp":
            value = "；".join(f"{i['code']} × {i['qty']}" for i in value)
        elif key == "items":
            value = "；".join(f"{i['item_id']}：" + "、".join(f"{s['sku_id']} × {s['qty']}" for s in i["skus"])
                             for i in value)
        elif key == "receiver":
            value = (f"{value.get('name')} {value.get('phone')} "
                     f"{value.get('province')}{value.get('city')}{value.get('district') or ''} {value.get('address')}")
        elif key in ("shop", "creator_platform"):
            value = f"{PLATFORMS.get(value, value)}（{value}）"
        elif key == "items_from" and value == PLAN_NAMED:
            value = "点名的款：按编码在商品目录里找小红书的商品（每款是哪个商品、新建还是加进她的计划，预览里列出来）"
        elif key == "items_from":
            value = "系统按她的小红书寄样单挑，选出的商品见本次预览"
        elif key == "styles":
            value = "、".join(value)
        elif key == "coupon_discount":
            value = f"{value} 折（直播价券；平常是 9 折）"
        labels = WX_LABELS if action.get("action") in WX_ACTIONS else PARAM_LABELS
        out.append({"label": labels.get(key) or PARAM_LABELS.get(key, key), "value": str(value)})
    if action.get("action") == "dy.channel_goods":        # what the shop's way fills in (the preview has the numbers)
        if "price" not in action:
            out.append({"label": PARAM_LABELS["price"], "value": "每个 SKU 日常价的 9 折，取整到元（每个 SKU 的数在预览里）"})
        if "stock_per_sku" not in action and action.get("exclusive", True):
            out.append({"label": PARAM_LABELS["stock_per_sku"],
                        "value": f"{CHANNEL_STOCK_PER_SKU} 件（主商品这个颜色可分的不够就全分）"})
        out.append({"label": "有效期", "value": "长期有效"})
    if action.get("action") == RETURN_ACTION and "comments" not in action:
        out.append({"label": PARAM_LABELS["comments"], "value": "（没有）"})
    if action.get("action") == WX_PRICE:                  # what the shop's way fills in (the preview has each SKU's)
        out.append({"label": "专属价", "value": "每个 SKU 对齐她的抖音到手价（抖音价 → 抖音到手 → 微信专属价 → 微信到手，"
                                                 "每个 SKU 的数在预览里）"})
        out.append({"label": "有效期", "value": f"从执行起 {WX_DAYS} 天"})
    elif action.get("action") == WX_COMMISSION:
        out.append({"label": "有效期", "value": "长期有效"})
    if catalog_entry and catalog_entry.get("title"):
        title = str(catalog_entry["title"])[:80]
        if len(action.get("items") or []) > 1:
            title += f"（等 {len(action['items'])} 款）"
        out.insert(0, {"label": "商品", "value": title})
    return out


def label(name: str) -> str:
    if name == generic.CLI_RUN:
        return generic.LABEL
    return (ACTIONS.get(name) or {}).get("label", name)


def outcome_text(outcome: str) -> str:
    return OUTCOMES.get(outcome, outcome)


# The results of an execution that wrote nothing on the platform, when no step of it wrote either.
NOT_WRITTEN = ("FAILED", "STATE_CONFLICT", "NOT_RUN")


def written_state(execution: Optional[dict], packet_outcome: str = "") -> str:
    """What an execution (its record) left on the platform: "verified" (VERIFIED_SUCCESS); "not_done"
    (FAILED, STATE_CONFLICT or NOT_RUN, and no step of it that ran with --execute wrote: the platform
    refused, nothing was sent, nothing ran); else "uncertain": it may be there (ACCEPTED_UNVERIFIED,
    INDETERMINATE, UNKNOWN, PARTIAL, OBSERVED_DESIRED_STATE, ALREADY_RUN …, or a step that wrote before a later one
    failed: a 渠道品 made, its binding refused).  No record at all is NOT_RUN only for a job that never
    reached the Mac (``platform_not_run``).  The bot's (src/prm/service.py ``written_state``) and the assistant tool's
    (tools/assistant/assist.py) reading of a draft's result: one function (moved here 2026-12-01)."""
    execution = execution or {}
    outcome = execution.get("outcome") or ("NOT_RUN" if packet_outcome == "platform_not_run" else "UNKNOWN")
    if outcome == VERIFIED:
        return "verified"
    wrote = any(isinstance(step, dict) and step.get("execute") and step.get("outcome") not in NOT_WRITTEN
                for step in execution.get("steps") or [])
    return "not_done" if outcome in NOT_WRITTEN and not wrote else "uncertain"


def worst(outcomes) -> str:
    """The worst of several outcomes (``UNKNOWN`` when there are none)."""
    found = [o for o in outcomes if o]
    if not found:
        return "UNKNOWN"
    return min(found, key=lambda o: _RANK.index(o) if o in _RANK else 0)


# ── the Mac: settings, running a CLI, the ledger ─────────────────────────

def _load_oscompat():
    """src/prm/oscompat.py (what differs between macOS and Windows: the CLI lock, a command's process group): as
    src.prm.oscompat in the bot, by its path next to this file when the worker loaded this one by its path (one module
    for both, ``sys.modules["webot_oscompat"]``)."""
    try:
        from . import oscompat as module
        return module
    except ImportError:
        pass
    known = sys.modules.get("webot_oscompat")
    if known is not None:
        return known
    spec = importlib.util.spec_from_file_location("webot_oscompat", str(Path(__file__).resolve().parent / "oscompat.py"))
    module = importlib.util.module_from_spec(spec)
    sys.modules["webot_oscompat"] = module
    try:
        spec.loader.exec_module(module)
    except BaseException:
        sys.modules.pop("webot_oscompat", None)
        raise
    return module


oscompat = _load_oscompat()

PREVIEW_TIMEOUT_SEC = 300
EXECUTE_TIMEOUT_SEC = 900
STOP_GRACE_SEC = 20
MAX_RAW_CHARS = 20000                   # a CLI's JSON kept with a preview / an execution


def find_node(configured: str = "") -> Optional[str]:
    """The node executable: ``node_bin`` of the settings, PATH, then the usual places."""
    import shutil

    candidates = [configured] if configured else []
    candidates += [shutil.which("node") or "", str(Path.home() / ".local/bin/node"),
                   "/opt/homebrew/bin/node", "/usr/local/bin/node"]
    for c in candidates:
        path = os.path.expanduser(c) if c else ""
        if path and os.path.isfile(path) and os.access(path, os.X_OK):
            return path
    return None


def config(settings: dict) -> dict:
    """The Mac's ``platforms`` settings (config.json), checked::

        {"node": "/…/node" | None, "dirs": {"xhs": Path, …}, "missing": {"dy": "why"},
         "limits": {…}, "env": {…}, "dy_expect_shop_id": "…", "dy_invite_phone": "…", "dy_invite_wechat": "…",
         "tb_shop": "…", "wx_expect_shop": "wx…", "wx_expect_shop_invalid": False, "wx_price": {…},
         "jst_expect_uid": "…", "jst_shops": {"dy": "…", "xhs": "…"}, "jst_logistics": ["SF", …],
         "xhs_plan_coupons": False, "xhs_price_activity": {…}, "reserved": [{…}], "reserved_problems": ["…"],
         "preview_timeout_sec": 300, "execute_timeout_sec": 900}

    ``xhs_plan_coupons`` (default off; only a JSON ``true`` turns it on): the 口令 shape of xhs.direct_plan also makes
    her plan's 直播价券 (``_coupon_spec`` / ``_execute_coupons``); off, it is the 口令 as before 2026-11-25, and an
    approval made with coupons is not run (switched off since its preview).  ``xhs_price_activity``
    (``xhs_price_activity_of``, 2026-12-16): the 单品直降 the shop's 小红书 items are in, set by the boss for each activity:
    while it runs, a coupon's threshold is the item's activity price (``_coupon_bases``).

    ``reserved`` (独享款, 2026-12-03; ``reserved_of``): the styles the boss keeps for one creator (or for nobody yet), the
    entries that are usable; ``reserved_problems`` one line for each entry not used (the worker says them once a start).
    Missing, empty or ``[]``: both empty, and nothing of it happens anywhere.

    聚水潭 (jst): several people send samples from one company account, each with a sub-account
    of their own and their own shops; ``jst_shops`` are this Mac's (聚水潭's shop ids, not the
    platforms'), ``jst_expect_uid`` the sub-account the CLI must be logged in as (else exit 79),
    ``jst_logistics`` the couriers a sample order may use (the first one when the draft names none).

    微信小店 (wx, 2026-12-07: the catalogue, ``_sync_wx``; 2026-12-09: the writes of WX_ACTIONS): ``wx_expect_shop`` the
    shop's AppID (``_WX_APPID``) the CLI must be logged in as (else exit 79, nothing read or written); set but not an
    AppID: ``wx_expect_shop_invalid`` and the catalogue refuses to read (never quietly unchecked).  A write runs only with a
    valid one (``wx_ready``: missing is refused too; the catalogue still reads unchecked then, as before).  ``wx_price``
    (``wx_price_of``): the 抖音 年终大促's 立减 and the 微信 跨店满减 a 专属价 is matched through, each with its end.

    A platform is usable when its folder holds its CLI (``bin/xhs.mjs`` …) and node is
    found; ``enabled`` says whether any is.
    """
    raw = settings.get("platforms") if isinstance(settings.get("platforms"), dict) else {}
    out = {"node": None, "dirs": {}, "missing": {}, "limits": _limits(raw), "env": {},
           "dy_expect_shop_id": "", "dy_invite_phone": "", "dy_invite_wechat": "", "dy_invite_invalid": [],
           "dy_invite_ledger": "",
           "tb_shop": "", "wx_expect_shop": "", "wx_expect_shop_invalid": False,
           "jst_expect_uid": "", "jst_shops": {}, "jst_logistics": [],
           "xhs_plan_coupons": raw.get("xhs_plan_coupons") is True,      # 口令's 直播价券 (2026-11-25): only a plain true
           "preview_timeout_sec": PREVIEW_TIMEOUT_SEC, "execute_timeout_sec": EXECUTE_TIMEOUT_SEC}
    for key in ("preview_timeout_sec", "execute_timeout_sec"):
        value = raw.get(key)
        if isinstance(value, (int, float)) and not isinstance(value, bool) and 30 <= value <= 3600:
            out[key] = float(value)
    if isinstance(raw.get("env"), dict):
        out["env"] = {str(k): str(v) for k, v in raw["env"].items()
                      if re.match(r"^[A-Z][A-Z0-9_]{1,63}$", str(k)) and isinstance(v, (str, int))}
    shop = str(raw.get("dy_expect_shop_id") or "").strip()
    if shop and _DIGITS.match(shop):
        out["dy_expect_shop_id"] = shop
    # the waits before a 专属佣金's delayed read-back (``dy_recheck_waits``: a list, one number, 0 / [] for none)
    out["dy_commission_recheck_sec"] = list(dy_recheck_waits(raw.get("dy_commission_recheck_sec", DY_COMMISSION_RECHECK_SEC)))
    # the contact a 邀约带货 card shows the creator: the shop's, set on the Mac, never from a draft
    for key, pattern in (("dy_invite_phone", _INVITE_PHONE), ("dy_invite_wechat", _INVITE_WECHAT)):
        value = str(raw.get(key) or "").strip()
        if pattern.match(value):
            out[key] = value
        elif value:
            out["dy_invite_invalid"].append(key)          # set, but not in the drawer's format: said, never used
    ledger = str(raw.get("dy_invite_ledger") or "").strip()
    if ledger and not _CONTROL.search(ledger):
        out["dy_invite_ledger"] = os.path.expanduser(ledger)
    tb_shop = str(raw.get("tb_shop") or "").strip()
    if tb_shop and not tb_shop.startswith("-") and not _CONTROL.search(tb_shop) and len(tb_shop) <= 40:
        out["tb_shop"] = tb_shop
    wx_shop = str(raw.get("wx_expect_shop") or "").strip()
    if _WX_APPID.match(wx_shop):
        out["wx_expect_shop"] = wx_shop
    elif wx_shop:
        out["wx_expect_shop_invalid"] = True           # (dropped, the check would be off: _sync_wx refuses instead)
    # (2026-12-09: the 专属价 matches her 抖音 到手价: the two periods of the price, ``wx_price_of``)
    out["wx_price"] = wx_price_of(raw.get("wx_price"))
    # (2026-12-16: the 单品直降 the 直播价券 are priced on, ``xhs_price_activity_of``)
    out["xhs_price_activity"] = xhs_price_activity_of(raw.get("xhs_price_activity"))
    # (2026-12-16: the 大促 a new 渠道品 is registered into, ``dy_campaign_of``)
    out["dy_campaign"] = dy_campaign_of(raw.get("dy_campaign"), out["limits"])
    uid = str(raw.get("jst_expect_uid") or "").strip()
    if _JST_SHOP.match(uid):
        out["jst_expect_uid"] = uid
    shops = raw.get("jst_shops") if isinstance(raw.get("jst_shops"), dict) else {}
    out["jst_shops"] = {k: str(v).strip() for k, v in shops.items()
                        if k in SAMPLE_SHOPS and isinstance(v, (str, int)) and _JST_SHOP.match(str(v).strip())}
    couriers = raw.get("jst_logistics")
    couriers = [couriers] if isinstance(couriers, str) else couriers if isinstance(couriers, list) else []
    out["jst_logistics"] = [c for c in couriers if isinstance(c, str) and _LOGISTICS.match(c)][:10]
    # 独享款 (2026-12-03): the styles kept for one creator (``reserved_of``); a wrong entry is not used, said once a start
    out["reserved"], out["reserved_problems"] = reserved_of(raw.get("reserved"))
    out["node"] = find_node(str(raw.get("node_bin") or ""))
    for platform, cli in CLI_FILES.items():
        folder = str(raw.get(platform) or "").strip()
        if not folder:
            continue
        path = Path(os.path.realpath(os.path.expanduser(folder)))
        if not (path / cli).is_file():
            out["missing"][platform] = f"{path} 里没有 {cli}"
            continue
        out["dirs"][platform] = path
    if out["dirs"] and out["node"] is None:
        out["missing"].update({p: "找不到 node（在 platforms.node_bin 里写上它的路径）" for p in out["dirs"]})
        out["dirs"] = {}
    out["enabled"] = bool(out["dirs"])
    # 万能工具 (2026-12-03, ``platforms.generic``): its reads and families; off (missing, empty, wrong): no key at all
    gen = generic.settings_of(settings)
    if gen["reads"] or gen["families"] or gen["problems"]:
        out["generic"] = gen
    return out


def cli_env(cfg: dict) -> dict:
    """The CLIs' environment: this process's, node's folder and ~/.local/bin first on PATH
    (the taobao CLI starts uv), plus ``platforms.env`` of the settings."""
    env = dict(os.environ)
    first = [str(Path(cfg["node"]).parent)] if cfg.get("node") else []
    first.append(str(Path.home() / ".local/bin"))
    env["PATH"] = os.pathsep.join([*first, env.get("PATH", "")])
    env.update(cfg.get("env") or {})
    env.setdefault("NO_COLOR", "1")
    return env


class CliRun:
    """One run of a platform CLI: what it printed and how it ended."""

    def __init__(self, argv: list, exit_code: Optional[int], stdout: str, stderr: str, seconds: float,
                 stopped: str = "", error: str = ""):
        self.argv, self.exit_code, self.stdout, self.stderr = argv, exit_code, stdout, stderr
        self.seconds, self.stopped, self.error = seconds, stopped, error

    def command(self) -> str:
        """The command line for a person (node's path shortened to "node")."""
        parts = ["node", *self.argv[1:]] if self.argv else []
        return " ".join(p if re.match(r"^[\w@%+=:,./-]+$", p) else json.dumps(p, ensure_ascii=False) for p in parts)


# The CLI commands this process runs now (``run_cli``): each in a process group of its own, which a signal to this
# process does not reach; ``stop_running`` stops them (``--sync-products`` told to stop).
_RUNNING: set = set()
_RUNNING_LOCK = threading.RLock()     # (re-entrant: ``stop_running`` runs in a signal handler, maybe inside run_cli's
                                      # own add or remove on the same thread)


def stop_running(grace: float = 3.0) -> int:
    """Stop every platform CLI this process runs now: SIGINT to each one's group, SIGKILL to whatever still runs after
    ``grace`` seconds (Windows: each one's tree ends at once, ``oscompat.signal_group``).  How many there were."""
    with _RUNNING_LOCK:
        procs = list(_RUNNING)
    for proc in procs:
        _signal_group(proc, "interrupt")
    deadline = time.monotonic() + grace
    while procs and time.monotonic() < deadline and any(p.poll() is None for p in procs):
        time.sleep(0.1)
    for proc in procs:
        if proc.poll() is None:
            _signal_group(proc, "kill")
    return len(procs)


def _signal_group(proc: subprocess.Popen, how: str) -> None:
    try:
        _signal_of(proc)(proc, how)
    except (OSError, ProcessLookupError):
        pass


def _stop(proc: subprocess.Popen) -> None:
    """SIGINT to the command's group (it ends its request cleanly), SIGKILL if it stays (Windows: its whole tree ends
    at once: no clean interrupt there, ``oscompat.signal_group``)."""
    for how in ("interrupt", "kill"):
        try:
            _signal_of(proc)(proc, how)
        except (OSError, ProcessLookupError):
            return
        try:
            proc.wait(timeout=STOP_GRACE_SEC)
            return
        except subprocess.TimeoutExpired:
            continue


def _signal_of(proc):
    """How a running CLI is signalled: its own group (``run_cli``'s default), or itself alone (``new_group`` False)."""
    return oscompat.signal_group if getattr(proc, "webot_own_group", True) else oscompat.signal_child


def run_cli(argv: list, cwd, *, timeout: float, env: Optional[dict] = None,
            heartbeat: Optional[Callable[[], bool]] = None, every: float = 30.0,
            interruptible: bool = False, new_group: bool = True, pass_fds: tuple = ()) -> CliRun:
    """Run one CLI command (an argv list, no shell) to its end.

    ``heartbeat()`` is called every ``every`` seconds meanwhile (the relay job stays
    alive); it returns True when the job is cancelled, and only an ``interruptible`` run
    (a preview: it only reads) is stopped for that.  A write is stopped only at
    ``timeout`` (then its outcome is unknown: the CLI may have sent it).  ``new_group`` False (万能工具's reads): the
    command stays in this process's group (a stop of the group this process is in stops it too) and is signalled
    alone; ``pass_fds``: descriptors it inherits (the CLI lock's: held until the command exits).
    """
    started = time.monotonic()
    try:
        proc = subprocess.Popen([str(a) for a in argv], cwd=str(cwd), stdin=subprocess.DEVNULL,
                                stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=env,
                                **(oscompat.new_group() if new_group else {}),
                                **({"pass_fds": tuple(pass_fds)} if pass_fds else {}))
    except OSError as e:
        return CliRun(argv, None, "", "", 0.0, error=f"启动不了：{e}")
    proc.webot_own_group = new_group
    with _RUNNING_LOCK:
        _RUNNING.add(proc)
    try:
        return _run_to_end(proc, argv, started, timeout, heartbeat, every, interruptible)
    finally:
        with _RUNNING_LOCK:
            _RUNNING.discard(proc)


def _run_to_end(proc: subprocess.Popen, argv: list, started: float, timeout: float, heartbeat, every: float,
                interruptible: bool) -> CliRun:
    """``run_cli``'s wait for one started command."""
    chunks = {"out": b"", "err": b""}

    def read(name, stream):
        chunks[name] = stream.read()

    readers = [threading.Thread(target=read, args=("out", proc.stdout), daemon=True),
               threading.Thread(target=read, args=("err", proc.stderr), daemon=True)]
    for t in readers:
        t.start()
    deadline = started + float(timeout)
    stopped = ""
    while True:
        try:
            proc.wait(timeout=max(0.05, min(every, deadline - time.monotonic())))
            break
        except subprocess.TimeoutExpired:
            pass
        if time.monotonic() >= deadline:
            stopped = "timeout"
            break
        if heartbeat is not None:
            try:
                cancel = bool(heartbeat())
            except Exception:
                cancel = False
            if cancel and interruptible:
                stopped = "cancelled"
                break
    if stopped:
        _stop(proc)
    for t in readers:
        t.join(timeout=STOP_GRACE_SEC)
    return CliRun(argv, proc.returncode, chunks["out"].decode("utf-8", "replace"),
                  chunks["err"].decode("utf-8", "replace"), round(time.monotonic() - started, 1), stopped)


class Cancelled(Exception):
    """The job was cancelled before its command started (``CliLock`` while it waited): nothing ran."""


CLI_LOCK_PLATFORMS = ("dy", "xhs", "jst", "wx")


def cli_lock_path(home, cli: str = "") -> Path:
    """One lock family per browser/tool platform.  Unknown legacy families keep the old shared lock, never no lock."""
    name = str(cli or "").strip().lower()
    return Path(home) / "platform" / (f"cli-{name}.lock" if name in CLI_LOCK_PLATFORMS else "cli.lock")


def action_cli_names(action: dict) -> tuple:
    """Lock families an action touches.  Samples-based XHS plans read JST before using XHS: both, in a fixed order."""
    action = action if isinstance(action, dict) else {}
    name = str(action.get("action") or "")
    platform = str((ACTIONS.get(name) or {}).get("platform") or "").lower()
    if name == "xhs.direct_plan" and action.get("items_from") == "samples":
        return ("jst", "xhs")
    return (platform,) if platform in CLI_LOCK_PLATFORMS else ("",)


class CliLock:
    """One platform CLI at a time on this Mac (the worker and ``--sync-products`` share the
    browser tabs): an flock on ``path``, waited for up to ``wait`` seconds (``heartbeat()``
    every ``every`` seconds meanwhile: the relay job stays alive).  A heartbeat that says the
    job is cancelled ends the wait with ``Cancelled``: nothing has run yet, so nothing runs
    (mac review C#1: the cancel used to be ignored and the write went ahead).  A real lock on Windows too
    (``oscompat.try_lock``: msvcrt); a system without one raises ``oscompat.LockUnavailable`` and nothing runs (it used
    to be no lock at all there)."""

    def __init__(self, path, wait: float = 600.0, heartbeat: Optional[Callable[[], bool]] = None,
                 every: float = 30.0, on_wait: Optional[Callable[[], None]] = None):
        self.path, self.wait, self.handle, self.heartbeat = Path(path), wait, None, heartbeat
        self.every = every
        self.on_wait = on_wait           # called once when the lock is taken and the wait begins

    def __enter__(self):
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.handle = oscompat.open_lock(self.path)
        deadline = time.monotonic() + self.wait
        beat = time.monotonic()
        waiting = False
        while True:
            try:
                taken = oscompat.try_lock(self.handle)
            except oscompat.LockUnavailable:
                self.handle.close()
                raise
            if taken:
                return self
            else:
                if not waiting and self.on_wait is not None:
                    self.on_wait()
                waiting = True
                if time.monotonic() >= deadline:
                    self.handle.close()
                    raise TimeoutError(f"等了 {int(self.wait)} 秒，另一个平台命令还在跑（{self.path}）")
                if self.heartbeat is not None and time.monotonic() - beat >= self.every:
                    beat = time.monotonic()
                    if _says_cancel(self.heartbeat):
                        self.handle.close()
                        raise Cancelled("任务在等另一个平台命令跑完的时候被取消了，平台没有动")
                time.sleep(min(0.5, max(0.01, self.every / 4)))

    def __exit__(self, *exc):
        if self.handle is not None:
            self.handle.close()
            self.handle = None
        return False

    def release(self) -> None:
        """Let the lock go for a while (a write's read-back waits minutes for the platform: a job waiting for the lock
        runs meanwhile); ``reacquire`` takes it again."""
        if self.handle is not None:
            self.handle.close()
            self.handle = None

    def reacquire(self) -> None:
        """Take the lock again after ``release``: waited for as ``__enter__`` (TimeoutError, ``Cancelled``,
        ``oscompat.LockUnavailable`` when it cannot be had: the lock is then not held)."""
        if self.handle is not None:
            return
        try:
            self.__enter__()
        except BaseException:
            self.handle = None
            raise


def _says_cancel(heartbeat) -> bool:
    """A heartbeat's answer: True when the job is cancelled (one that fails says nothing)."""
    try:
        return bool(heartbeat())
    except Exception:
        return False


def claim(ledger: Path, key: str, record: dict) -> Optional[dict]:
    """Take the approval ``key`` for one execution: None when it is taken now (``record``
    is written first, mode 0600, created exclusively); the earlier entry when this key
    was taken before (the action is then NOT run again)."""
    if not _KEY.match(str(key)):
        raise _err("bad_key", "批准编号不对")
    ledger = Path(ledger)
    ledger.mkdir(parents=True, exist_ok=True)
    path = ledger / f"{key}.json"
    try:
        fd = os.open(str(path), os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    except FileExistsError:
        try:
            earlier = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            earlier = {}
        return earlier if isinstance(earlier, dict) and earlier else {"status": "unreadable"}
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        json.dump(record, f, ensure_ascii=False)
        f.flush()
        os.fsync(f.fileno())
    return None


def claimed(ledger, key: str) -> bool:
    """Is the approval ``key`` in the ledger: taken by a run that may have written to the platform
    (the worker's answer for an execution that broke on the way: UNKNOWN, never NOT_RUN)."""
    return bool(_KEY.match(str(key))) and (Path(ledger) / f"{key}.json").exists()


def settle(ledger: Path, key: str, record: dict) -> None:
    """Write the end of an execution into its ledger entry (in place, atomically)."""
    path = Path(ledger) / f"{key}.json"
    part = path.with_name(path.name + ".part")
    part.write_text(json.dumps(record, ensure_ascii=False), encoding="utf-8")
    os.chmod(str(part), 0o600)
    os.replace(str(part), str(path))


# ── reading what a CLI printed ────────────────────────────────────────────

def parse_json(text: str):
    """The JSON document a CLI printed on stdout (None when there is none)."""
    text = str(text or "").strip()
    if not text:
        return None
    try:
        return json.loads(text)
    except ValueError:
        pass
    starts = [i for i in (text.find("{"), text.find("[")) if i > 0]
    for start in sorted(starts):
        try:
            return json.loads(text[start:])
        except ValueError:
            continue
    return None


def _clip(value, limit: int = 300) -> str:
    text = " ".join(str(value if value is not None else "").split())
    return text if len(text) <= limit else text[:limit] + "…"


def _stderr_line(stderr: str) -> str:
    """The first ``[CODE] message`` line of stderr (or its first line)."""
    lines = [l.strip() for l in str(stderr or "").splitlines() if l.strip()]
    for line in lines:
        if re.match(r"^\[[A-Z][A-Z_]+\]", line):
            return _clip(line)
    return _clip(lines[0]) if lines else ""


def _may_have_sent(run: CliRun) -> bool:
    """Did a run without a result perhaps send its write?  Interrupted, timed out, or the
    CLI says so (``a write request … may have reached the platform`` / ``in flight``)."""
    text = str(run.stderr or "").lower()
    return (run.exit_code == 130 or run.stopped == "timeout" or run.exit_code is None
            or "may have reached" in text or "in flight" in text or "outcome_unknown" in text)


def _raw(run: CliRun) -> str:
    text = run.stdout if str(run.stdout or "").strip() else run.stderr
    text = str(text or "")
    return text if len(text) <= MAX_RAW_CHARS else text[:MAX_RAW_CHARS] + "\n…（太长，后面截掉了）"


def _exit_problem(run: CliRun) -> str:
    if run.error:
        return run.error
    if run.stopped == "timeout":
        return "命令超时，被停下了"
    if run.stopped == "cancelled":
        return "任务被取消，预览停下了"
    meaning = EXIT_CODES.get(run.exit_code, "")
    line = _stderr_line(run.stderr)
    return _clip(f"退出码 {run.exit_code}{'（' + meaning + '）' if meaning else ''}{'：' + line if line else ''}", 400)


def _masked(command: str) -> str:
    """A command line as the console shows it: an invitation's phone (the shop's) with its middle four digits hidden,
    a 微信小店's AppID (``--expect-shop=``) not at all."""
    command = re.sub(r"(--expect-shop=)\S+", r"\1（这台电脑配的店铺）", command)
    return re.sub(r"(--phone=\d{3})\d{4}(\d{4})", r"\1****\2", command)


def _step(name: str, label_: str, run: CliRun, execute: bool) -> dict:
    return {"name": name, "label": label_, "execute": execute, "command": _masked(run.command()), "exit_code": run.exit_code,
            "seconds": run.seconds, "verdict": "", "outcome": "", "problems": [], "facts": [], "raw": _raw(run)}


def _fact(label_: str, value) -> dict:
    return {"label": _clip(label_, 40), "value": _clip(value, 400)}


def _rows(data, key: str = "items") -> list:
    rows = data.get(key) if isinstance(data, dict) else None
    return [r for r in rows if isinstance(r, dict)] if isinstance(rows, list) else []


def _preview_verdict(run: CliRun, data, rows: list, step: dict) -> str:
    """ready / blocked / login / wall / wrong_account / error of a write command's preview whose
    targets are ``rows`` (``outcome`` PREVIEW; ``blocked`` or ``unlocated`` say what stops it)."""
    if run.exit_code in _EXIT_VERDICT and data is None:
        step["problems"].append(_exit_problem(run))
        return _EXIT_VERDICT[run.exit_code]
    if data is None or run.error or run.stopped:
        step["problems"].append(_exit_problem(run) if (run.exit_code or run.error or run.stopped)
                                else "命令没有输出 JSON")
        return "error"
    if not rows:
        step["problems"].append("预览结果里没有目标行")
        return "error"
    verdict = "ready"
    for row in rows:
        if row.get("blocked") or row.get("unlocated") or row.get("outcome") in ("FAILED", "STATE_CONFLICT"):
            step["problems"].append(_clip(f"{row.get('targetId', '')}：{row.get('detail') or row.get('outcome')}", 500))
            verdict = "blocked"
        elif row.get("detail"):
            step["facts"].append(_fact("将写入", row["detail"]))
    if run.exit_code in _EXIT_VERDICT:
        step["problems"].append(_exit_problem(run))
        return _EXIT_VERDICT[run.exit_code]
    return verdict


def _execute_outcome(run: CliRun, data, rows: list, step: dict) -> str:
    """The outcome of an executed write: the worst of its targets'; without a result, FAILED
    when the CLI stopped before it could send (usage, wall, login, account), else INDETERMINATE."""
    if data is None:
        step["problems"].append(_exit_problem(run))
        if run.exit_code in (2, 76, 77, 79) and not _may_have_sent(run):
            return "FAILED"
        return "INDETERMINATE"
    if not rows:
        step["problems"].append("结果里没有目标行")
        return "INDETERMINATE"
    for row in rows:
        if row.get("outcome") not in _DONE:
            step["problems"].append(_clip(f"{row.get('targetId', '')}：{row.get('outcome')} {row.get('detail') or ''}", 500))
    stop = (data.get("stop") or data.get("stopped")) if isinstance(data, dict) else None
    if isinstance(stop, dict):
        kind = "验证码/限流" if stop.get("kind") == "wall" or stop.get("code") in _WALL_CODES else "登录" \
            if stop.get("kind") == "login" or stop.get("code") in _LOGIN_CODES else "错误"
        step["problems"].append(_clip(f"停在{kind}：{stop.get('message', '')}"))
    outcome = worst(row.get("outcome") for row in rows)
    if outcome not in OUTCOMES:
        step["problems"].append(f"不认识的结果 {outcome}")
        return "INDETERMINATE"
    return outcome


# ── 抖音 (douyin-engineering, node bin/dy.mjs) ─────────────────────────────

DY_STEPS = {
    "designated": ("百应 · 建指定达人佣金策略", ("buyin", "promotion-strategy-create-designated")),
    "promotion": ("百应 · 给商品建推广（还没推广时）", ("buyin", "promotion-create")),
    "bound": ("抖店 · 查她是不是已经绑在这个商品的渠道品上", ("fxg", "channel-goods-list")),
    "leftover": ("抖店 · 查上次建好、没绑上她的渠道品还在不在", ("fxg", "channel-goods-list")),
    "read": ("抖店 · 读主商品的 SKU、日常价和可分库存", ("fxg", "channel-goods-create")),
    "create": ("抖店 · 按约定建渠道品", ("fxg", "channel-goods-create")),
    "bind": ("抖店 · 渠道品绑定达人", ("fxg", "channel-goods-bind")),
    "invite": ("百应 · 达人广场邀约带货", ("buyin", "author-invite")),
    "recheck": ("百应 · 过几秒再读回专属佣金策略", ("buyin", "promotion-strategy-state")),
    "campaign": ("抖店 · 把渠道品报进大促（立减，报名要平台审核）", ("fxg", "campaign-apply")),
}
_NEEDS_PROMOTION = "create its promotion first"
# 专属佣金 (dy.designated_commission) 的延迟复核 (P8.1): the write answered with the new strategy's id but its own read-back did
# not confirm it (ACCEPTED_UNVERIFIED; 百应's list lags a few seconds behind the write).  The strategy list of the product
# (`buyin promotion-strategy-state`, read only) is read again after each of these waits; the id found there as a
# strategy that is live or about to be: VERIFIED_SUCCESS.  config.json ``platforms.dy_commission_recheck_sec``: a list of
# seconds (at most DY_RECHECK_MAX_READS reads, each wait 0–DY_RECHECK_MAX_SEC), one number (that wait, then twice it),
# or 0 / [] for none.  Nothing is ever written again.
DY_COMMISSION_RECHECK_SEC = (3.0, 6.0)
DY_RECHECK_MAX_READS = 5
DY_RECHECK_MAX_SEC = 60.0
DY_STRATEGY_LIVE = ("1", "4")           # the strategy drawer's status: 1 生效中, 4 待生效 (2 已结束 and 3 已失效 are no success)
DY_STRATEGY_DESIGNATED = "2"            # validKolRange: 指定达人
_dy_sleep = time.sleep                  # (the waits before a re-read; a test puts its own here)
NO_INVITE_CONTACT = ("这台 Mac 没配邀约卡片上给达人看的联系方式：在 ~/.claude-relay/config.json 的 platforms 里写 "
                     "dy_invite_phone（11 位手机号）或 dy_invite_wechat（微信号），至少一个")


def _no_contact(cfg: dict) -> str:
    bad = cfg.get("dy_invite_invalid") or []
    return NO_INVITE_CONTACT + (f"（填了但格式不对：{'、'.join(bad)}）" if bad else "")


def _contact_problem(cfg: dict) -> str:
    """Why the card's contact cannot go as configured ("" = it can): none set, or one set in the wrong format (it would be dropped)."""
    if not (cfg.get("dy_invite_phone") or cfg.get("dy_invite_wechat")):
        return _no_contact(cfg)
    bad = cfg.get("dy_invite_invalid") or []
    if bad:
        return (f"config.json 的 platforms 里 {'、'.join(bad)} 填了但格式不对（手机号 11 位、第二位 2–9；微信号 6–20 位字母数字 _ -，不以数字开头），"
                "照现在的配置它会被丢掉、卡片上缺这一项：改好再预览")
    return ""
_LINK_HOSTS = {"dy": (".jinritemai.com", ".douyin.com", ".snssdk.com"),
               "xhs": (".xiaohongshu.com", ".xhslink.com")}


def _dy_argv(cfg: dict, step: str, action: dict, *, execute: bool, channel_id: str = "", expect: Optional[dict] = None,
             agreement_file: str = "") -> list:
    a = action
    if step == "designated":
        opts = [f"--id={a['item_id']}", f"--uid={a['creator_platform_id']}", f"--to={a['commission_rate']}",
                "--end=long"]
    elif step == "promotion":
        opts = [f"--id={a['item_id']}"]
    elif step == "bound":
        # the channel products of this main product she is bound to (the 渠道商品管理 list's kol_id filter): read only
        if execute:
            raise _err("bad_step", "查渠道品这一步只读")
        opts = [f"--product-id={a['item_id']}", f"--uid={a['creator_platform_id']}"]
    elif step == "leftover":
        # every channel product of this main product, without the UID filter (that one shows only the ones she is
        # bound to): read only
        if execute:
            raise _err("bad_step", "查渠道品这一步只读")
        opts = [f"--product-id={a['item_id']}"]
    elif step == "read":
        # the main product as the create form reads it (its SKUs, daily prices, assignable stock), never executed: as
        # 达人带货 sharing the main product's stock, so that no stock stops the read (专属达人带货 without a stock is
        # 增 0 on every SKU, which the page refuses for a colour whose assignable stock is below 0)
        if execute:
            raise _err("bad_step", "读主商品这一步只预览")
        opts = [f"--product-id={a['item_id']}", "--sale-channel=kol"]
        if a.get("sku_ids"):
            opts.append("--sku-id=" + ",".join(a["sku_ids"]))
        if a.get("title_prefix"):
            # the product's own prefix rule is checked here already (its config's name_prefix_max_length; a product
            # whose config makes a prefix required blocks a read without one)
            opts.append(f"--title-prefix={a['title_prefix']}")
    elif step == "create":
        # the agreement (``channel_agreement``) carries the product, the channel, the prefix and every SKU's price and
        # stock: the CLI takes no flag of those next to it (douyin-engineering FLAGS_REPLACED_BY_AGREEMENT)
        if not agreement_file or _CONTROL.search(agreement_file) or agreement_file.startswith("-"):
            raise _err("bad_plan", "建渠道品要带约定文件（--agreement）")
        opts = [f"--agreement={agreement_file}"]
    elif step == "bind":
        if not _DIGITS.match(str(channel_id)):
            raise _err("bad_channel", "渠道品 ID 不对")
        opts = [f"--product-id={a['item_id']}", f"--channel-id={channel_id}", f"--uid={a['creator_platform_id']}"]
    elif step == "campaign":
        # (2026-12-16) a 渠道品 into the boss's 大促 (``expect``: the approval's ``campaign``, {id, discount}): the page's
        # 渠道品 view of the 父活动详情 → 待报名 tab, every SKU at its default 报名价, one 立减比例
        if not _DIGITS.match(str(channel_id)) or not isinstance(expect, dict) or not _CAMPAIGN_ID.match(
                str(expect.get("id") or "")) or not _is_int(expect.get("discount")):
            raise _err("bad_plan", "报名大促要带活动 ID、立减比例和渠道品 ID")
        opts = [f"--id={expect['id']}", "--type=channel", f"--products={channel_id}", f"--discount={expect['discount']}"]
    elif step == "recheck":
        # the product's strategies as the strategy commands read them (the 推广管理 strategy drawer's list): read only
        if execute:
            raise _err("bad_step", "读回策略这一步只读")
        opts = [f"--product={a['item_id']}"]
    elif step == "invite":
        if not (cfg.get("dy_invite_phone") or cfg.get("dy_invite_wechat")):
            raise _err("no_contact", NO_INVITE_CONTACT)
        opts = [f"--aweme-id={a['creator_douyin_id']}", "--product=" + ",".join([a["item_id"], *a.get("extra_item_ids", [])]),
                f"--content={a['invite_text']}"]
        if a.get("rights"):
            opts.append("--rights=" + ",".join(INVITE_RIGHTS[r][0] for r in a["rights"]))
        if cfg.get("dy_invite_phone"):
            opts.append(f"--phone={cfg['dy_invite_phone']}")
        if cfg.get("dy_invite_wechat"):
            opts.append(f"--wechat={cfg['dy_invite_wechat']}")
        opts.append("--names")                            # the operator checks the nickname against the person in the chat
        if execute:
            if not expect or not isinstance(expect.get("status"), int) or not isinstance(expect.get("popwindow"), int):
                raise _err("bad_plan", "邀约带货的执行要带预览时达人的状态和门槛")
            opts += [f"--expect-status={expect['status']}", f"--expect-popwindow={expect['popwindow']}"]
    else:
        raise _err("bad_step", f"不认识的步骤 {step}")
    if cfg.get("dy_expect_shop_id"):
        opts.append(f"--expect-shop-id={cfg['dy_expect_shop_id']}")
    return [cfg["node"], CLI_FILES["dy"], *DY_STEPS[step][1], *opts, *(["--execute"] if execute else [])]


def _dy_preview(cfg: dict, step: str, action: dict, run_one, channel_id: str = "",
                agreement: Optional[dict] = None, expect: Optional[dict] = None) -> tuple:
    """One dy preview: ``(step record, data)``; ``agreement``: the channel product's (``create``), in a temp file;
    ``expect``: the 大促 of ``campaign``."""
    if agreement is not None:
        run = _dy_agreement_run(cfg, agreement, run_one, execute=False)
    else:
        run = run_one(_dy_argv(cfg, step, action, execute=False, channel_id=channel_id, expect=expect), "dy", False)
    data = parse_json(run.stdout)
    rows = _rows(data)
    rec = _step(step, DY_STEPS[step][0], run, False)
    if step == "designated" and rows and all(r.get("unlocated") and _NEEDS_PROMOTION in str(r.get("detail") or "")
                                             for r in rows):
        rec["verdict"] = "needs_promotion"
        rec["facts"].append(_fact("商品状态", "这个商品还没在百应「已推广商品」里（还没推广），要先建推广"))
    else:
        rec["verdict"] = _preview_verdict(run, data, rows, rec)
    if isinstance(data, dict):
        _dy_facts(step, data, rec, action)
    return rec, data


def _dy_facts(step: str, data: dict, rec: dict, action: dict) -> None:
    """What the operator should see of a dy answer besides its rows."""
    goods = data.get("channelGoods") if isinstance(data.get("channelGoods"), dict) else {}
    if step == "create" and goods:
        channel = goods.get("saleChannel") or {}
        rec["facts"].append(_fact("渠道类型", channel.get("label") or channel.get("option") or ""))
        title = goods.get("title") if isinstance(goods.get("title"), dict) else {}
        if title.get("prefix"):
            rec["facts"].append(_fact("标题前缀", f"{title['prefix']}（{title.get('prefixCounted')}/{title.get('prefixMax')} 个字符）"))
        for sku in goods.get("skus") or []:
            if isinstance(sku, dict):
                rec["facts"].append(_fact(f"SKU {sku.get('skuId')} {sku.get('name') or ''}",
                                          f"主品价 {sku.get('mainPrice')} 元 → 渠道价 {sku.get('channelPrice')}；"
                                          f"库存 {sku.get('channelStock')}（可划 {sku.get('assignableStock')}）"))
        if goods.get("period"):
            rec["facts"].append(_fact("有效期", goods["period"]))
        check = goods.get("priceCheck") if isinstance(goods.get("priceCheck"), dict) else {}
        if check:
            rec["facts"].append(_fact("价格检查", f"{check.get('kind') or check.get('verdict')} "
                                                 + "；".join(_clip(r, 120) for r in check.get("reasons") or [])))
            if check.get("kind") in ("block", "warn") and rec["verdict"] == "ready":
                rec["verdict"] = "blocked"
                rec["problems"].append("平台的价格检查没通过（" + str(check.get("kind")) + "）："
                                       + "；".join(_clip(r, 120) for r in check.get("reasons") or []))
        for text in goods.get("blockers") or []:
            line = _clip(text, 300)
            if line not in rec["problems"]:
                rec["problems"].append(line)
        for text in goods.get("warnings") or []:
            rec["facts"].append(_fact("页面提示", text))
        if goods.get("stockDefaultedToZero"):
            rec["problems"].append("渠道品库存会是 0（专属达人带货不能共用库存）")
            if rec["verdict"] == "ready":
                rec["verdict"] = "blocked"
    elif step == "bind" and goods:
        channel = goods.get("channel") or {}
        if channel:
            rec["facts"].append(_fact("渠道品", f"{channel.get('channelId')} {channel.get('statusName') or ''}"))
        for text in goods.get("warnings") or []:
            rec["facts"].append(_fact("页面提示", text))
        for talent in goods.get("failedTalents") or []:
            if isinstance(talent, dict):
                rec["problems"].append(_clip(f"达人 {talent.get('uid')} 绑定被拒：{talent.get('reason')}"))
    elif step == "designated":
        check = (data.get("creators") or {}).get("check") if isinstance(data.get("creators"), dict) else None
        for verdict in (check or {}).get("verdicts") or []:
            if not isinstance(verdict, dict):
                continue
            text = ("可以加" if verdict.get("addable") else "不能加") + (f"：{verdict.get('reason')}" if verdict.get("reason") else "")
            if verdict.get("reminder"):
                text += f"（平台提醒：{_clip(verdict['reminder'], 200)}）"
            rec["facts"].append(_fact(f"达人 {verdict.get('uid')}", text))
            if verdict.get("addable") is False and rec["verdict"] == "ready":
                rec["verdict"] = "blocked"
                rec["problems"].append(f"平台说达人 {verdict.get('uid')} 不能加进这个策略：{verdict.get('reason') or ''}")
        low = data.get("lowCommission") if isinstance(data.get("lowCommission"), dict) else None
        if low and low.get("floor") not in (None, ""):
            rec["facts"].append(_fact("低佣金规则", f"{low.get('rule')}（底线 {low.get('floor')}%）"))
    elif step == "invite":
        creator = data.get("creator") if isinstance(data.get("creator"), dict) else {}
        if creator.get("nickname"):
            rec["facts"].append(_fact("达人昵称（请核对是不是聊天里这位）", creator["nickname"]))
        before = data.get("statusBefore") if isinstance(data.get("statusBefore"), dict) else {}
        if before:
            rec["facts"].append(_fact("达人现在的按钮", before.get("button") or ""))
            if before.get("status") != 1 and rec["verdict"] == "ready":
                rec["verdict"] = "blocked"
                rec["problems"].append(f"达人现在不是「邀约带货」（{before.get('button')}）：已经邀约过或在沟通，再发一张卡片收不回、"
                                       "也核验不了；真要再发，请运营在百应页面上自己发")
        gate = data.get("gate") if isinstance(data.get("gate"), dict) else {}
        if gate:
            text = f"{gate.get('popwindow')}（popwindow_type {gate.get('popwindowType')}）"
            if gate.get("remaining") is not None:
                text += f"；本周还剩 {gate.get('remaining')} 次"
            rec["facts"].append(_fact("邀约门槛", text))
        for item in data.get("products") or []:
            if isinstance(item, dict):
                rec["facts"].append(_fact(f"商品 {item.get('productId')}", item.get("sample") or item.get("problem") or ""))
    elif step == "promotion":
        pass
    elif step == "campaign":
        _campaign_facts(data, rec)


def _dy_link(data, item_id: str) -> str:
    goods = data.get("channelGoods") if isinstance(data, dict) and isinstance(data.get("channelGoods"), dict) else {}
    link = str(((goods.get("links") or {}).get("channelLink")) or "").strip()
    return check_link(link, "dy")


def check_link(link: str, platform: str) -> str:
    """A link the platform made, fit to go into a WeChat message ("" when it is not one):
    http(s) only, no spaces, on the platform's own hosts."""
    link = str(link or "").strip()
    if not link:
        return ""
    if not re.match(r"^https?://", link):
        link = "https://" + link
    if len(link) > 600 or re.search(r"[\s<>\"'{}]", link):
        return ""
    m = re.match(r"^https?://([^/?#:]+)", link)
    host = ("." + m.group(1).lower()) if m else ""
    return link if host and any(host.endswith(h) for h in _LINK_HOSTS.get(platform, ())) else ""


def _dy_created(data) -> dict:
    """Ids and the link a dy write's result names (channelGoods.created / links, createdStrategies)."""
    out = {}
    if not isinstance(data, dict):
        return out
    goods = data.get("channelGoods") if isinstance(data.get("channelGoods"), dict) else {}
    created = goods.get("created") if isinstance(goods.get("created"), dict) else {}
    if created.get("channelId") and _DIGITS.match(str(created["channelId"])):
        out["channel_id"] = str(created["channelId"])
    if goods.get("review"):
        out["review"] = _clip(goods["review"], 200)
    strategies = [s for s in data.get("createdStrategies") or [] if isinstance(s, dict)]
    ids = [str(s.get("strategyId")) for s in strategies if s.get("strategyId") is not None]
    if ids:
        out["strategy_ids"] = ids[:10]
    return out


# ── 专属链接 (dy.channel_goods): the agreement, the shop's way ───────────────
# The preview reads the main product first (``read``: the create command without an agreement, as 达人带货 so that
# nothing about stock stops a read; its SKUs, daily prices and assignable stock), works out the agreement
# (``channel_skus``: 9 折, 100 a colour) and previews again with it (``create --agreement``): that one's verdict is the
# action's.  The approval carries the agreement (``run.skus``: each SKU's price and stock and the daily price it was
# worked out from), held to the shop's way again on the bot's side (``_channel_plan``); the execution previews once
# more with it right before the write (a daily price that moved since: NOT_RUN, nothing written).  The CLI takes the
# agreement as a JSON file: written 0600 to a temp file for the one run, removed right after (``_dy_agreement_run``).

def _sale_channel(action: dict) -> str:
    """The CLI's --sale-channel / saleChannel: 专属达人带货 (the default) or 达人带货."""
    return "kol-exclusive" if action.get("exclusive", True) else "kol"


def _wants_stock(action: dict) -> Optional[int]:
    """How many of each colour the channel product gets at most: ``stock_per_sku``, else ``CHANNEL_STOCK_PER_SKU``
    for 专属达人带货 (it cannot share the main product's); None: 达人带货 sharing the main product's stock."""
    if action.get("stock_per_sku"):
        return int(action["stock_per_sku"])
    return CHANNEL_STOCK_PER_SKU if action.get("exclusive", True) else None


def _colours(whats: list, limit: int = 300) -> str:
    """Colours for a person, 「SKU a（均码米白）、SKU b」, as many as fit in ``limit`` characters, then how many more."""
    shown, used = [], 0
    for what in whats:
        if shown and used + len(what) + 1 > limit:
            break
        shown.append(what)
        used += len(what) + 1
    return "、".join(shown) + (f" 等 {len(whats)} 个" if len(shown) < len(whats) else "")


def channel_skus(rows, action: dict) -> tuple:
    """``(skus, warnings, problems)``: the agreement's SKUs worked out the shop's way from the main product as the
    CLI read it (``rows``: the read's ``channelGoods.skus``, ``{skuId, name, mainPrice, assignableStock}``).  The
    price is ``action.price`` or the SKU's 直播价 (``live_price``: 9 折 floored to the yuan); the stock
    (``_wants_stock``) is capped at what the main product can still assign: a colour with none gets 0 (warned:
    ``NO_ASSIGNABLE``), one the platform said nothing about 0 too (warned), one whose assignable stock is below 0
    is left out (the page refuses any stock for it, 0 too; warned).  Each SKU is ``{id, name, main_price, price,
    stock, assignable}`` (``stock`` None: shared).  ``warnings``: one line per kind, every colour of it named in it
    (one colour: 「SKU a（均码米白）：主商品这个颜色没有可分的库存，渠道品里这个颜色 0 件」), so that a product of many
    colours keeps its price lines in the console (review 2026-11-09 #10).  ``problems``: why there is no agreement
    (a daily price not read, a price of the draft's above a colour's daily price, no SKU at all, no stock in any
    colour, too many SKUs)."""
    per = _wants_stock(action)
    fixed = _amount(action.get("price")) if action.get("price") else None
    skus, problems = [], []
    unknown, none_left, over = [], [], []
    for row in rows if isinstance(rows, list) else []:
        if not isinstance(row, dict):
            continue
        sku = str(row.get("skuId") or "")
        name = _clip(row.get("name") or "", 40)
        what = f"SKU {sku}" + (f"（{name}）" if name else "")
        if not _DIGITS.match(sku):
            problems.append(f"读主商品的结果里有一个 SKU 编号不对：{_clip(sku, 40)}")
            continue
        if any(s["id"] == sku for s in skus):
            problems.append(f"读主商品的结果里 {what} 出现了两次")
            continue
        main = _amount(row.get("mainPrice"))
        price = fixed if fixed is not None else live_price(main)
        if price is None:
            problems.append(f"{what}：没读到日常价（或者日常价太低），算不出 9 折的渠道价；要用别的价就在动作里写 price")
            continue
        if fixed is not None and main is None:
            # a daily price not known: the price of the draft cannot be held to it (review 2026-11-09, item 5's gap)
            problems.append(f"{what}：没读到日常价，动作里写的渠道价 {_plain_price(fixed)} 元没法核对（渠道价不能比日常价高）；"
                            "过一会儿点「重新预览」")
            continue
        if fixed is not None and fixed > main:
            problems.append(f"{what}：动作里写的渠道价 {_plain_price(fixed)} 元比这个颜色的日常价 {_plain_price(main)} 元还高")
            continue
        assignable = row.get("assignableStock") if _is_int(row.get("assignableStock")) else None
        stock = None
        if per is not None:
            if assignable is None:
                stock = 0
                unknown.append(what)
            elif assignable < 0:
                over.append((what, assignable))
                continue
            elif assignable == 0:
                stock = 0
                none_left.append(what)
            else:
                stock = min(per, assignable)
        skus.append({"id": sku, "name": name, "main_price": _plain_price(main) if main is not None else "",
                     "price": _plain_price(price), "stock": stock, "assignable": assignable})
    warnings = []
    if len(none_left) == 1:
        warnings.append(f"{none_left[0]}：{NO_ASSIGNABLE}，渠道品里这个颜色 0 件")
    elif none_left:
        warnings.append(f"主商品这 {len(none_left)} 个颜色没有可分的库存，渠道品里这些颜色 0 件：{_colours(none_left)}")
    if len(unknown) == 1:
        warnings.append(f"{unknown[0]}：平台没说主商品这个颜色还能分多少库存，渠道品里这个颜色先放 0 件")
    elif unknown:
        warnings.append(f"平台没说主商品这 {len(unknown)} 个颜色还能分多少库存，渠道品里这些颜色先放 0 件：{_colours(unknown)}")
    if len(over) == 1:
        warnings.append(f"{over[0][0]}：主商品这个颜色可分的库存是 {over[0][1]}（已经分超了），渠道品里不放这个颜色")
    elif over:
        warnings.append(f"主商品这 {len(over)} 个颜色可分的库存小于 0（已经分超了），渠道品里不放这些颜色："
                        + _colours([f"{what} 是 {n}" for what, n in over]))
    if not problems and not skus:
        problems.append("读主商品的结果里没有能放进渠道品的 SKU")
    elif not problems and per is not None and not any(s["stock"] for s in skus):
        problems.append("主商品的每个颜色都没有可分的库存：专属链接建出来也卖不了，先不建（主商品补了库存以后点「重新预览」）")
    if len(skus) > MAX_CHANNEL_SKUS:
        problems.append(f"这个商品有 {len(skus)} 个 SKU，一个渠道品最多放 {MAX_CHANNEL_SKUS} 个：在动作里用 sku_ids 选")
    return skus, warnings, problems


def channel_agreement(action: dict, skus: list) -> dict:
    """The agreement file of ``fxg channel-goods-create --agreement`` (douyin-engineering's AGREEMENT_KEYS): the main
    product, the channel (专属达人带货 = kol-exclusive), every SKU with its price (yuan, text) and stock (left out
    when the stock is shared), the prefix, the action's note.  No period: 长期有效."""
    out = {"productId": action["item_id"], "saleChannel": _sale_channel(action),
           "skus": [{"id": s["id"], "price": s["price"], **({} if s.get("stock") is None else {"stock": int(s["stock"])})}
                    for s in skus]}
    if action.get("title_prefix"):
        out["titlePrefix"] = action["title_prefix"]
    if action.get("note"):
        out["note"] = action["note"]
    return out


def _dy_agreement_run(cfg: dict, agreement: dict, run_one, *, execute: bool) -> CliRun:
    """One channel-goods-create run with ``agreement`` in a private temp file (0600: ``mkstemp``), removed
    afterwards, whatever happened."""
    import tempfile

    fd, path = tempfile.mkstemp(prefix="webot-dy-agreement-", suffix=".json")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(agreement, f, ensure_ascii=False)
        return run_one(_dy_argv(cfg, "create", {}, execute=execute, agreement_file=path), "dy", execute)
    finally:
        try:
            os.unlink(path)
        except OSError:
            pass


def _dy_bound(cfg: dict, action: dict, run_one) -> tuple:
    """Is she bound to a channel product of this main product already (``bound``: ``fxg channel-goods-list
    --product-id --uid``, read only)?  The bot knows only the links it made (2026-11-09: 8 were made by hand), and a
    second one for the same creator and product would be created, its stock taken from the product, and then refused
    at the bind (the platform's 「无法创建提示」).  ``(step record, rows)``: ``blocked`` with the channel products she
    is on (their link among the facts, when it is the platform's); a login, wall or other account stops as the CLI
    said; a list that could not be read whole (another exit, no ``rows``, not ``complete``) is ``error`` (rows None):
    not knowing is never a yes, a preview cannot be approved and an execution does not write (review 2026-11-09 #1).
    (2026-11-09: the real list with the bound creator's UID gave her channel product, with another one's none,
    ``complete`` true.)"""
    run = run_one(_dy_argv(cfg, "bound", action, execute=False), "dy", False)
    data = parse_json(run.stdout)
    rec = _step("bound", DY_STEPS["bound"][0], run, False)
    rows = data.get("rows") if isinstance(data, dict) else None
    if run.exit_code in _EXIT_VERDICT:
        rec["verdict"] = _EXIT_VERDICT[run.exit_code]
        rec["problems"].append(_exit_problem(run))
        return rec, None
    rows = [r for r in rows if isinstance(r, dict)] if isinstance(rows, list) else None
    if not rows and (run.error or run.stopped or run.exit_code != 0 or rows is None or data.get("complete") is not True):
        why = (_exit_problem(run) if run.error or run.stopped or run.exit_code
               else "命令没有给出列表" if rows is None else "列表没读全")
        rec["verdict"] = "error"
        rec["problems"].append(f"查不到她是不是已经绑在这个商品的渠道品上（{why}）：平台没有动；过一会儿点「重新预览」")
        return rec, None
    rec["verdict"] = "blocked" if rows else "ready"
    for row in rows[:5]:
        channel = _clip(row.get("channelId"), 40)
        rec["problems"].append(f"她已经绑在这个商品的渠道品 {channel} 上了（{_clip(row.get('saleChannel') or '', 20)}，"
                               f"{_clip(row.get('statusName') or row.get('status'), 20)}）：不再建第二个；链接在抖店"
                               "「渠道商品管理」里复制，要换新的就先在那里解绑或删掉旧的")
        link = check_link(str(row.get("link") or ""), "dy")
        if link:
            rec["facts"].append(_fact(f"渠道品 {channel} 的链接", link))
    if not rows:
        rec["facts"].append(_fact("查过", "她还没绑在这个商品的渠道品上"))
    return rec, rows


def leftover_text(channels: list) -> str:
    """A create refused because channel products an earlier approval made for her and did not bind are still there."""
    return f"上次建好、没绑上的渠道品 {'、'.join(channels)} 还在：先在抖店绑上她或删掉"


def _dy_leftover(cfg: dict, action: dict, run_one, channels: list) -> tuple:
    """Are the channel products an earlier approval of this product made for her and did not bind (``channels``, the
    bot's record: ``context.leftover``) still there (review 2026-11-09 F3)?  ``fxg channel-goods-list --product-id``
    without the UID filter, read only: the filter shows only the ones she is bound to, and ``_dy_bound`` found none.
    ``(step record, still)``: ``still`` the ones listed now (``[]``: gone); None when the list did not say (not read,
    not whole): not knowing is never a yes, nothing is written."""
    run = run_one(_dy_argv(cfg, "leftover", action, execute=False), "dy", False)
    data = parse_json(run.stdout)
    rec = _step("leftover", DY_STEPS["leftover"][0], run, False)
    rows = data.get("rows") if isinstance(data, dict) and isinstance(data.get("rows"), list) else None
    listed = {str(r.get("channelId")) for r in rows or [] if isinstance(r, dict)}
    still = [c for c in channels if c in listed]
    if still:
        rec["verdict"] = "blocked"
        rec["problems"].append(leftover_text(still))
        return rec, still
    if run.error or run.stopped or run.exit_code != 0 or rows is None or data.get("complete") is not True:
        rec["verdict"] = _EXIT_VERDICT.get(run.exit_code, "error")
        why = (_exit_problem(run) if run.error or run.stopped or run.exit_code
               else "命令没有给出列表" if rows is None else "列表没读全")
        rec["problems"].append(f"查不到上次建好、没绑上的渠道品 {'、'.join(channels)} 还在不在（{why}）")
        return rec, None
    rec["verdict"] = "ready"
    rec["facts"].append(_fact("查过", f"上次建好、没绑上的渠道品 {'、'.join(channels)} 已经不在了"))
    return rec, []


def _dy_read(cfg: dict, action: dict, run_one) -> tuple:
    """The first read of a channel product's preview (``read``): the create command for the main product without an
    agreement (its price, stock and prefix are not ours), for its SKUs and what stops the product at all.
    ``(step record, data)``; ``ready`` only with SKUs."""
    run = run_one(_dy_argv(cfg, "read", action, execute=False), "dy", False)
    data = parse_json(run.stdout)
    rec = _step("read", DY_STEPS["read"][0], run, False)
    rec["verdict"] = _preview_verdict(run, data, _rows(data), rec)
    rec["facts"] = [f for f in rec["facts"] if f["label"] != "将写入"]        # (what a read would write is not ours)
    goods = data.get("channelGoods") if isinstance(data, dict) and isinstance(data.get("channelGoods"), dict) else {}
    title = goods.get("title") if isinstance(goods.get("title"), dict) else {}
    over = False
    if _is_int(title.get("prefixCounted")) and _is_int(title.get("prefixMax")):
        rec["facts"].append(_fact("标题前缀", f"{_clip(title.get('prefix'), 40)}（{title['prefixCounted']}/{title['prefixMax']} 个字符，"
                                             "这个商品的上限）"))
        if title["prefixCounted"] > title["prefixMax"]:
            # one line, in Chinese: the CLI's own lines of it go (review 2026-11-09 F7)
            over = True
            rec["problems"] = [p for p in rec["problems"] if "the title prefix is " not in p]
            short = short_prefix(str(title.get("prefix") or action.get("title_prefix") or ""), title["prefixMax"])
            rec["problems"].append(f"{PREFIX_LONG}：「{_clip(title.get('prefix'), 40)}」是 {title['prefixCounted']} 个字符"
                                   f"（汉字算 2 个），这个商品最多 {title['prefixMax']} 个：少写几个字"
                                   + (f"，比如「{short}」（名字留前几个字加「专属」）" if short else "（比如名字只留两三个字）"))
    for text in goods.get("blockers") or []:
        line = _clip(text, 300)
        if over and line.startswith("the title prefix is "):
            continue
        if "name_prefix_required" in line and not action.get("title_prefix"):
            line = "这个商品要求写标题前缀（title_prefix，写成「【某某专属】」）：" + line
        if line not in rec["problems"]:
            rec["problems"].append(line)
    skus = [s for s in goods.get("skus") or [] if isinstance(s, dict)]
    if rec["verdict"] == "ready" and not skus:
        rec["verdict"] = "error"
        rec["problems"].append("读主商品的结果里没有 SKU（channelGoods.skus）")
    elif skus:
        rec["facts"].append(_fact("读到", f"{len(skus)} 个 SKU 的日常价和主商品可分的库存"))
    return rec, data


def _channel_mismatch(skus: list, data, prices: bool = True) -> list:
    """Why a preview with the agreement does not show the agreement (``[]``: it does): a SKU missing or one more, a
    daily price that moved since it was worked out (its 9 折 is another now), a channel price or a stock the CLI
    would send otherwise.  ``prices`` False (a create's own result): only the daily prices, of the SKUs it lists."""
    goods = data.get("channelGoods") if isinstance(data, dict) and isinstance(data.get("channelGoods"), dict) else {}
    rows = {str(r.get("skuId")): r for r in goods.get("skus") or [] if isinstance(r, dict)}
    out = []
    for s in skus:
        row = rows.pop(s["id"], None)
        what = f"SKU {s['id']}" + (f"（{s['name']}）" if s.get("name") else "")
        if row is None:
            if prices:
                out.append(f"按约定预览的结果里没有 {what}")
            continue
        if s.get("main_price") and _amount(row.get("mainPrice")) != Decimal(s["main_price"]):
            out.append(f"{what} 的日常价变了：{s['main_price']} → {_clip(row.get('mainPrice'), 20)} 元，按 9 折算的渠道价不对了")
        if not prices:
            continue
        if _amount(row.get("channelPrice")) != Decimal(s["price"]):
            out.append(f"{what}：命令行要发的渠道价是 {_clip(row.get('channelPrice'), 30)}，约定的是 {s['price']} 元")
        if s.get("stock") is not None:
            stock = re.search(r"\d+", str(row.get("channelStock") or ""))
            if stock is None or int(stock.group(0)) != int(s["stock"]):
                out.append(f"{what}：命令行要发的库存是 {_clip(row.get('channelStock'), 30)}，约定的是 {s['stock']} 件")
    if prices:
        out.extend(f"按约定预览的结果里多了约定里没有的 SKU {_clip(sku, 40)}" for sku in rows)
    return out


def _channel_plan(action: dict, plan: dict) -> dict:
    """The agreement an approval of dy.channel_goods holds (the preview's ``run.skus``), held to the shop's way once
    more (the bot checks what the Mac worked out, and the Mac what the bot hands back): each SKU once, one of
    ``sku_ids`` when the action names them; its price ``action.price``, or exactly the 9 折 of the daily price it was
    worked out from; its stock 0 up to ``_wants_stock`` (none when the stock is shared), and some stock in some colour
    for 专属达人带货."""
    skus = plan.get("skus")
    if not isinstance(skus, list) or not skus or len(skus) > MAX_CHANNEL_SKUS:
        raise _err("bad_plan", "批准里没有渠道品的约定（每个 SKU 的渠道价和库存）：点「重新预览」")
    per = _wants_stock(action)
    fixed = _amount(action.get("price")) if action.get("price") else None
    out = []
    for entry in skus:
        if not isinstance(entry, dict) or set(entry) - {"id", "price", "stock", "main_price"}:
            raise _err("bad_plan", "渠道品约定里的每个 SKU 写成 {id, price, stock, main_price}")
        sku = _text_id(entry.get("id"), _DIGITS, "bad_plan", "渠道品约定里的 SKU ID")
        if any(s["id"] == sku for s in out):
            raise _err("bad_plan", f"渠道品约定里 SKU {sku} 写了两次")
        if action.get("sku_ids") and sku not in action["sku_ids"]:
            raise _err("bad_plan", f"渠道品约定里的 SKU {sku} 不是动作里写的（sku_ids）")
        price = _price(entry.get("price"), f"渠道品约定里 SKU {sku} 的渠道价")
        main = None
        if entry.get("main_price") not in (None, ""):
            main = _amount(entry["main_price"])
            if main is None or main != main.quantize(Decimal("0.01")):
                raise _err("bad_plan", f"渠道品约定里 SKU {sku} 的日常价不对：{_clip(entry['main_price'], 20)}")
        if fixed is not None:
            if price != fixed:
                raise _err("bad_plan", f"渠道品约定里 SKU {sku} 的渠道价 {_plain_price(price)} 元不是动作里写的 "
                                       f"{_plain_price(fixed)} 元")
            if main is None:
                raise _err("bad_plan", f"渠道品约定里 SKU {sku} 没有日常价：动作里写的渠道价没法核对（不能比日常价高），"
                                       "点「重新预览」")
            if price > main:
                raise _err("bad_plan", f"渠道品约定里 SKU {sku} 的渠道价 {_plain_price(price)} 元比日常价 "
                                       f"{_plain_price(main)} 元还高")
        elif main is None or price != live_price(main):
            raise _err("bad_plan", f"渠道品约定里 SKU {sku} 的渠道价 {_plain_price(price)} 元不是日常价"
                                   + (f" {_plain_price(main)} 元" if main is not None else "（没写）") + "的 9 折取整")
        stock = entry.get("stock")
        if per is None:
            if stock is not None:
                raise _err("bad_plan", "这个渠道品共用主商品库存，约定里不该写库存")
        elif not _is_int(stock) or not (0 <= stock <= per):
            raise _err("bad_plan", f"渠道品约定里 SKU {sku} 的库存要是 0–{per} 件")
        out.append({"id": sku, "price": _plain_price(price), "stock": stock,
                    "main_price": _plain_price(main) if main is not None else ""})
    if per is not None and not any(s["stock"] for s in out):
        raise _err("bad_plan", "渠道品约定里每个颜色都是 0 件：建出来也卖不了")
    return {"skus": out}


def _channel_facts(action: dict, skus: list, warnings: list, data) -> list:
    """What the console shows of a dy.channel_goods preview before the commands' detail: the channel, the prefix with
    its count, the period, each SKU's daily price → channel price, stock and what the main product can spare, the
    warnings (a colour without stock, the CLI's own), what an approval does; at most 40 (what the bot keeps), the
    SKUs cut short first."""
    goods = data.get("channelGoods") if isinstance(data, dict) and isinstance(data.get("channelGoods"), dict) else {}
    head = [_fact("渠道类型", "专属达人带货：只绑这一位达人，库存不共享" if action.get("exclusive", True)
                  else "达人带货：" + ("库存单独分" if action.get("stock_per_sku") else "共用主商品库存"))]
    prefix = action.get("title_prefix")
    if prefix:
        title = goods.get("title") if isinstance(goods.get("title"), dict) else {}
        counted = title.get("prefixCounted") if _is_int(title.get("prefixCounted")) else title_length(prefix)
        most = f"/{title['prefixMax']}" if _is_int(title.get("prefixMax")) else ""      # (the product's own limit)
        head.append(_fact("标题前缀", f"{prefix}（{counted}{most} 个字符，汉字算 2 个）"))
    head.append(_fact("有效期", "长期有效"))
    stocks = [s["stock"] for s in skus if s.get("stock") is not None]
    head.append(_fact("SKU", f"{len(skus)} 个；渠道价按" + ("动作里写的价" if action.get("price") else "日常价 9 折取整到元")
                      + (f"；库存一共 {sum(stocks)} 件（每个颜色最多 {_wants_stock(action)} 件，可分的不够就全分）" if stocks
                         else "；库存共用主商品")))
    head += [_fact("提醒", line) for line in warnings]
    for text in goods.get("warnings") or []:
        fact = _fact("页面提示", text)
        if fact not in head:
            head.append(fact)
    tail = [_fact("批准以后", f"先再查一次她是不是已经绑在这个商品的渠道品上、按这份约定再预览一次（绑了或者日常价变了就不建），"
                            f"再建渠道品；建好、读回核验通过、拿到推广链接以后，预览并绑定达人 UID {action['creator_platform_id']}；"
                            "两步都核验通过才把推广链接发给达人")]
    room = max(0, 40 - len(head) - len(tail) - 1)
    rows = []
    for s in skus[:room]:
        stock = ("共用主商品" if s.get("stock") is None else f"{s['stock']} 件"
                 + (f"（主商品可分 {s['assignable']} 件）" if s.get("assignable") is not None else ""))
        rows.append(_fact(f"SKU {s['id']}" + (f" {s['name']}" if s.get("name") else ""),
                          (f"日常价 {s['main_price']} 元 → " if s.get("main_price") else "") + f"渠道价 {s['price']} 元；库存 {stock}"))
    if len(skus) > room:
        rows.append(_fact("SKU", f"还有 {len(skus) - room} 个没列出来：看预览明细"))
    return (head + rows + tail)[:40]


def _preview_dy_designated(action: dict, cfg: dict, run_one, block: dict, context: Optional[dict] = None) -> None:
    cover = _invite_check(action, context, block)
    if cover is not None:                       # the invite card opened it: nothing to ask the platform
        block["covered"] = covered_of({"by": "invite", **cover}, action)
        block["steps"].append(_covered_step(cover, action["item_id"]))
        block["run"] = {"steps": ["designated"]}
        return
    rec, _ = _dy_preview(cfg, "designated", action, run_one)
    block["steps"].append(rec)
    if rec["verdict"] != "needs_promotion":
        block["run"] = {"steps": ["designated"]}
        return
    prom, data = _dy_preview(cfg, "promotion", action, run_one)
    block["steps"].append(prom)
    if prom["verdict"] == "ready" and any(r.get("outcome") == "NO_CHANGE_NEEDED" for r in _rows(data)):
        prom["verdict"] = "blocked"
        prom["problems"].append("百应的两个命令对这个商品是否已经推广说法不一致，先在百应页面上看一眼")
    rec["verdict"] = prom["verdict"]
    if prom["verdict"] == "ready":
        block["run"] = {"steps": ["promotion", "designated"]}
        block["facts"].append(_fact("批准以后", "先给商品建推广（buyin promotion-create：这条写命令还没在真实平台上跑过），"
                                              "推广建好、读回核验通过以后，再重新预览并建专属佣金；任何一步不成功就停下"))


# ── 抖店 大促报名 (2026-12-16): a 渠道品 into the boss's 大促 ────────────────────────────────────────────────────
# The boss sets the 大促 of the moment in config.json, ``platforms.dy_campaign``: ``{"id": <the 父活动详情 page's id>,
# "discount": <立减 %>, "until": <its end>, "name": <a few words>[, "waits": [s, …]]}`` (the 活动广场's long-cycle
# promotion, e.g. 双12).  While it runs, an approval of dy.channel_goods carries it (``campaign``): once the new 渠道品 is
# bound, `fxg campaign-apply --type channel --products <channel id> --discount <n>` registers it, every SKU at the
# page's default 报名价 (the CLI's preview first, again after each of ``waits`` while the 渠道品 is not in the
# activity's 待报名 list yet, then ONE request with --execute, read back by the CLI).  Those steps are aside: the link
# is made and bound whatever they say; what happened is ``created.campaign_apply`` (and one line of the record's
# problems when it is not registered).  A 渠道品 not registered so (made before the 大促, or not listed yet) is
# registered by dy.campaign_apply, its id named.  A registration waits for the platform's review (up to 48 h).

DY_CAMPAIGN_KEYS = ("id", "discount", "until", "name", "waits")
DY_CAMPAIGN_WAITS = (15.0, 30.0)    # a new 渠道品 is not in the 待报名 list at once: previewed again after these
DY_CAMPAIGN_WAIT_MAX = 120.0
DY_CAMPAIGN_WAITS_MAX = 4
DY_CAMPAIGN_DISCOUNT_MAX = 50       # 立减 at most this % (and never past the Mac's min_price_ratio)
CAMPAIGN_SAID_MAX = 160             # ``created.campaign_apply``'s length
_CAMPAIGN_ID = re.compile(r"^[1-9]\d{3,24}$")


def dy_campaign_of(raw, limits: Optional[dict] = None) -> dict:
    """config.json's ``platforms.dy_campaign``, checked: ``{"id": "<活动 ID>" | "", "discount": int, "until": epoch | None,
    "name": "…", "waits": (s, …), "problems": ["…"]}``.  Missing or ``{}``: off (``id`` ""), no problem.  Its end is
    required (a 大促 without one would take every 渠道品 for ever); a 立减 above DY_CAMPAIGN_DISCOUNT_MAX or the Mac's
    ``min_price_ratio`` is a problem; with a problem nothing is registered (the 渠道品 is made all the same)."""
    out = {"id": "", "discount": 0, "until": None, "name": "", "waits": DY_CAMPAIGN_WAITS, "problems": []}
    if raw is None or raw == {}:
        return out
    if not isinstance(raw, dict):
        out["problems"].append("platforms.dy_campaign 要是一个对象（{\"id\": …, \"discount\": …, \"until\": …}）")
        return out
    extra = sorted(str(k) for k in raw if k not in DY_CAMPAIGN_KEYS)
    if extra:
        out["problems"].append(f"platforms.dy_campaign 不认识这些键：{'、'.join(extra)}")
    ident = str(raw.get("id") or "").strip()
    if _CAMPAIGN_ID.match(ident):
        out["id"] = ident
    else:
        out["problems"].append("platforms.dy_campaign.id 要写活动的 ID（抖店「活动广场」父活动详情页地址里 id= 后面的数字）")
    floor = Decimal(str((limits or DEFAULT_LIMITS).get("min_price_ratio", DEFAULT_LIMITS["min_price_ratio"])))
    most = min(DY_CAMPAIGN_DISCOUNT_MAX, int((1 - floor) * 100))
    discount = raw.get("discount")
    if _is_int(discount) and 1 <= discount <= most:
        out["discount"] = discount
    else:
        out["problems"].append(f"platforms.dy_campaign.discount 要写立减比例，1–{most} 的整数（15 = 立减 15%）")
    at, why = _wx_until(raw.get("until"))
    if why or at is None:
        out["problems"].append("platforms.dy_campaign.until 要写活动结束的时间（2026-12-31T23:59:59+08:00 或 2026-12-31）")
    out["until"] = at
    name = raw.get("name")
    if name not in (None, ""):
        if not isinstance(name, str) or not name.strip() or len(name.strip()) > 30 or _CONTROL.search(name):
            out["problems"].append("platforms.dy_campaign.name 要是 1–30 个字（比如「双12」）")
        else:
            out["name"] = name.strip()
    waits = raw.get("waits", list(DY_CAMPAIGN_WAITS))
    if (isinstance(waits, list) and len(waits) <= DY_CAMPAIGN_WAITS_MAX
            and all(isinstance(w, (int, float)) and not isinstance(w, bool) and 0 <= w <= DY_CAMPAIGN_WAIT_MAX for w in waits)):
        out["waits"] = tuple(float(w) for w in waits)
    else:
        out["problems"].append(f"platforms.dy_campaign.waits 要是秒数的列表（最多 {DY_CAMPAIGN_WAITS_MAX} 个，每个 0–"
                               f"{int(DY_CAMPAIGN_WAIT_MAX)}）")
    return out


def dy_campaign(cfg: dict, now: Optional[float] = None) -> Optional[dict]:
    """The 大促 a new 渠道品 is registered into now: ``platforms.dy_campaign`` set, without a problem and not past its end
    (``_wx_clock``); else None."""
    camp = cfg.get("dy_campaign") if isinstance(cfg.get("dy_campaign"), dict) else {}
    if not camp.get("id") or camp.get("problems") or camp.get("until") is None:
        return None
    return camp if (_wx_clock() if now is None else float(now)) <= camp["until"] else None


def _campaign_name(camp: dict) -> str:
    return camp.get("name") or "大促"


def _campaign_plan(value) -> dict:
    """The 大促 of an approval (dy.channel_goods' ``campaign``, dy.campaign_apply's): ``{id, discount}``."""
    if not isinstance(value, dict) or set(value) != {"id", "discount"}:
        raise _err("bad_plan", "大促报名的批准格式不对（{id, discount}）：点「重新预览」")
    ident = str(value.get("id") or "")
    if not _CAMPAIGN_ID.match(ident):
        raise _err("bad_plan", "大促报名的活动 ID 不对")
    discount = value.get("discount")
    if not _is_int(discount) or not 1 <= discount <= DY_CAMPAIGN_DISCOUNT_MAX:
        raise _err("bad_plan", f"大促报名的立减比例要是 1–{DY_CAMPAIGN_DISCOUNT_MAX} 的整数")
    return {"id": ident, "discount": discount}


def _campaign_after(skus, discount: int) -> str:
    """The 9 折 渠道价 of each colour with the 大促's 立减 on top (the page's default 报名价 is the 渠道价), about what the
    buyer pays then: the operator holds it to the 锁价款 (no code knows their floors).  "" without a price."""
    keep = Decimal(100 - discount) / Decimal(100)
    parts = []
    for s in list(skus or ())[:12]:
        price = _amount(s.get("price")) if isinstance(s, dict) else None
        if price is not None:
            parts.append(f"{_clip(s.get('name') or s.get('id') or '', 20)} {_plain_price(price * keep)} 元")
    return "；".join(parts)


def _campaign_run_fact(cfg: dict, block: dict, skus=()) -> None:
    """dy.channel_goods' preview: the 大促 the 渠道品 is registered into once bound (``run.campaign`` and a fact, and the
    price each colour comes to with its 立减: ``_campaign_after``); a setting written wrong: a fact only (the 渠道品 is
    made all the same, not registered)."""
    camp = cfg.get("dy_campaign") if isinstance(cfg.get("dy_campaign"), dict) else {}
    if camp.get("problems"):
        block["facts"].append(_fact("大促报名", "这台电脑的大促设置写得不对（" + "；".join(camp["problems"][:2])
                                             + "）：这次建好的渠道品不报名；改好 config.json 以后可以单独报（dy.campaign_apply）"))
        return
    now = dy_campaign(cfg)
    if now is None:
        return
    block["run"]["campaign"] = {"id": now["id"], "discount": now["discount"]}
    until = datetime.fromtimestamp(now["until"], _BEIJING)
    block["facts"].append(_fact("大促报名", f"建好、绑好以后，同一次批准接着把这个渠道品报进「{_campaign_name(now)}」（活动 ID 尾号 "
                                         f"{now['id'][-4:]}，立减 {now['discount']}%，活动到 {until:%m-%d %H:%M}）：每个 SKU 按页面默认的"
                                         "报名价；报名要平台审核（最长 48 小时）；报不上不影响她的链接，执行结果会说为什么"))
    after = _campaign_after(skus, now["discount"])
    if after:
        block["facts"].append(_fact("大促到手约", f"渠道价再立减 {now['discount']}%：{after}（锁价款要核对不低于锁价）"))


def _preview_dy_campaign(action: dict, cfg: dict, run_one, block: dict) -> None:
    """dy.campaign_apply's preview: the 大促 set on this computer, the 渠道品 previewed into it (read only)."""
    now = dy_campaign(cfg)
    if now is None:
        camp = cfg.get("dy_campaign") if isinstance(cfg.get("dy_campaign"), dict) else {}
        why = ("这台电脑的大促设置写得不对（" + "；".join(camp["problems"][:2]) + "）" if camp.get("problems") else
               "这台电脑没设大促（config.json 的 platforms.dy_campaign）或活动已经结束")
        block["steps"].append({"name": "campaign", "label": DY_STEPS["campaign"][0], "execute": False, "command": "",
                               "exit_code": None, "seconds": 0, "verdict": "blocked", "outcome": "",
                               "problems": [why + "：不报名；请店主在抖店「活动广场」手动报"], "facts": [], "raw": ""})
        return
    want = {"id": now["id"], "discount": now["discount"]}
    rec, data = _dy_preview(cfg, "campaign", action, run_one, channel_id=action["channel_id"], expect=want)
    block["steps"].append(rec)
    if rec["verdict"] != "ready" and _campaign_unlisted(data, action["channel_id"]):
        rec["problems"].append(_CAMPAIGN_UNLISTED)
    elif str(_campaign_row(data, action["channel_id"]).get("currentValue") or "").startswith("applied"):
        rec["problems"].append("这个渠道品已经报过这个大促了（在「已报名」里）：不用再报")
    block["run"] = {"steps": ["campaign"], "campaign": want}
    until = datetime.fromtimestamp(now["until"], _BEIJING)
    block["facts"].append(_fact("大促报名", f"把渠道品 {action['channel_id']} 报进「{_campaign_name(now)}」（活动 ID 尾号 "
                                         f"{now['id'][-4:]}，立减 {now['discount']}%，活动到 {until:%m-%d %H:%M}）：报名要平台审核"
                                         "（最长 48 小时）"))


_CAMPAIGN_UNLISTED = "这个渠道品还不在活动的待报名里（新建的渠道品要等一会儿，或者它没上架）：过一会儿再提议 dy.campaign_apply"


def _campaign_row(data, channel_id: str) -> dict:
    rows = _rows(data)
    return next((r for r in rows if str(r.get("targetId") or "") == str(channel_id)), rows[0] if len(rows) == 1 else {})


def _campaign_unlisted(data, channel_id: str) -> bool:
    """Is the 渠道品 not in the 大促's 待报名 list (the CLI's row ``unlocated``)?"""
    return _campaign_row(data, channel_id).get("unlocated") is True


def _campaign_state(data, channel_id: str) -> str:
    """What the CLI's read-back says of the 渠道品's registration, in a few words ("" when it says nothing)."""
    products = data.get("products") if isinstance(data, dict) and isinstance(data.get("products"), list) else []
    mine = next((p for p in products if isinstance(p, dict) and str(p.get("channelId") or "") == str(channel_id)), {})
    state = str(((mine.get("registration") or {}) if isinstance(mine.get("registration"), dict) else {}).get("state") or "")
    if state.startswith("registered"):
        return "报名成功"
    if state.startswith("pending review"):
        return "已提交，等平台审核（最长 48 小时）"
    return _clip(state, 60) if state else ""


def _campaign_facts(data: dict, rec: dict) -> None:
    """A campaign-apply answer as the operator reads it: the activity, the 立减, each SKU's prices (分 in the answer)."""
    act = data.get("activity") if isinstance(data.get("activity"), dict) else {}
    discount = data.get("discount") if isinstance(data.get("discount"), dict) else {}
    if act.get("name") or discount.get("display"):
        rng = discount.get("range") if isinstance(discount.get("range"), dict) else {}
        rec["facts"].append(_fact("活动", f"「{_clip(act.get('name') or '', 40)}」 立减 {discount.get('display') or ''}"
                                         + (f"（活动允许 {rng.get('min')}%–{rng.get('max')}%）" if rng else "")))
    for text in data.get("blockedForAll") or []:
        rec["problems"].append(_clip(f"整个活动报不了：{text}", 300))

    def yuan(fen) -> str:
        return _fen_text(fen) if _is_int(fen) else "?"

    for product in (data.get("products") or [])[:3]:
        if not isinstance(product, dict):
            continue
        for sku in (product.get("skus") or [])[:12]:
            if not isinstance(sku, dict):
                continue
            est = sku.get("estimatePriceChecked") if sku.get("estimatePriceChecked") is not None else sku.get("estimatePrice")
            rec["facts"].append(_fact(f"SKU {_clip(sku.get('skuId') or '', 24)}",
                                      f"原价 {yuan(sku.get('originalPrice'))} 元 → 报名价 {yuan(sku.get('defaultApplyPrice'))} 元，"
                                      f"预估到手 {yuan(est)} 元" + (f"（主品价 {yuan(sku.get('mainPrice'))} 元）"
                                                                   if sku.get("mainPrice") is not None else "")))


def _campaign_said(record: dict, text: str, failed: bool) -> None:
    record["created"]["campaign_apply"] = _clip(text, CAMPAIGN_SAID_MAX)
    if failed:
        record["problems"].append(_clip(text, 300))


def _dy_campaign_run(action: dict, cfg: dict, want: dict, channel_id: str, run_one, record: dict, aside: bool) -> None:
    """Register the 渠道品 ``channel_id`` into the 大促 ``want`` ({id, discount}, the approval's): the 大促 set now must be
    that one; previewed (no --execute), again after each of its ``waits`` while the 渠道品 is not listed yet; then sent
    ONCE with --execute (the CLI reads it back).  ``aside`` (after a 渠道品 made in the same approval): every step of
    it ``aside`` (never the approval's outcome)."""
    now = dy_campaign(cfg)
    name = _campaign_name(now or {})
    if now is None or now["id"] != want["id"] or now["discount"] != want["discount"]:
        _campaign_said(record, "没报名大促：这台电脑的大促设置变了（或活动已经结束）；要报就点「重新预览」", failed=True)
        return
    waits = list(now["waits"])
    while True:
        rec, data = _dy_preview(cfg, "campaign", action, run_one, channel_id=channel_id, expect=want)
        rec["aside"] = aside
        record["steps"].append(rec)
        if rec["verdict"] == "ready" or not waits or not _campaign_unlisted(data, channel_id):
            break
        _dy_sleep(waits.pop(0))
    if rec["verdict"] != "ready":
        rec["outcome"] = "NOT_RUN"
        why = _CAMPAIGN_UNLISTED if _campaign_unlisted(data, channel_id) else (
            "；".join(rec["problems"][:2]) or VERDICTS.get(rec["verdict"], rec["verdict"]))
        _campaign_said(record, f"没报名「{name}」：{_clip(why, 120)}", failed=True)
        return
    run = run_one(_dy_argv(cfg, "campaign", action, execute=True, channel_id=channel_id, expect=want), "dy", True)
    data = parse_json(run.stdout)
    rec = _step("campaign", DY_STEPS["campaign"][0], run, True)
    rec["outcome"] = _execute_outcome(run, data, _rows(data), rec)
    rec["aside"] = aside
    if isinstance(data, dict):
        _campaign_facts(data, rec)
    record["steps"].append(rec)
    state = _campaign_state(data, channel_id)
    if rec["outcome"] in _DONE:
        _campaign_said(record, f"已报名「{name}」（立减 {want['discount']}%）：{state or '读回核验过'}", failed=False)
    elif rec["outcome"] in NOT_WRITTEN:
        _campaign_said(record, f"没报上「{name}」：" + _clip("；".join(rec["problems"][:2]) or rec["outcome"], 120), failed=True)
    else:
        _campaign_said(record, f"报名「{name}」的结果不确定（{rec['outcome']}）：到抖店「活动广场」→ 已报名里核对，别再报一次",
                       failed=True)


def _preview_dy_channel_goods(action: dict, cfg: dict, run_one, block: dict) -> None:
    """Read the main product, work out the agreement the shop's way, preview the create with it (see above)."""
    block["run"] = {"steps": ["create", "bind"]}
    bound, _ = _dy_bound(cfg, action, run_one)
    block["steps"].append(bound)
    if bound["verdict"] != "ready":
        return
    read, data = _dy_read(cfg, action, run_one)
    block["steps"].append(read)
    if read["verdict"] != "ready":
        return
    goods = data.get("channelGoods") if isinstance(data, dict) and isinstance(data.get("channelGoods"), dict) else {}
    skus, warnings, problems = channel_skus(goods.get("skus"), action)
    if problems:
        read["verdict"] = "blocked"
        read["problems"].extend(problems)
        return
    rec, again = _dy_preview(cfg, "create", action, run_one, agreement=channel_agreement(action, skus))
    block["steps"].append(rec)
    if rec["verdict"] == "ready":
        mismatch = _channel_mismatch(skus, again)
        if mismatch:
            rec["verdict"] = "error"
            rec["problems"].extend(mismatch)
    block["run"] = {"steps": ["create", "bind"],
                    "skus": [{k: s[k] for k in ("id", "price", "stock", "main_price")} for s in skus]}
    block["facts"].extend(_channel_facts(action, skus, warnings, again))
    _campaign_run_fact(cfg, block, skus)


def _preview_dy_invite(action: dict, cfg: dict, run_one, block: dict) -> None:
    contact = _contact_problem(cfg)
    if contact:
        block["steps"].append({"name": "invite", "label": DY_STEPS["invite"][0], "execute": False, "command": "",
                               "exit_code": None, "seconds": 0, "verdict": "unavailable", "outcome": "",
                               "problems": [contact], "facts": [], "raw": ""})
        return
    rec, data = _dy_preview(cfg, "invite", action, run_one)
    block["steps"].append(rec)
    # what the approval holds the creator to: the status and the gate this preview saw
    before = (data or {}).get("statusBefore") if isinstance((data or {}).get("statusBefore"), dict) else {}
    gate = (data or {}).get("gate") if isinstance((data or {}).get("gate"), dict) else {}
    status, popwindow = before.get("status"), gate.get("popwindowType")
    if rec["verdict"] == "ready" and not (_is_int(status) and _is_int(popwindow)):
        rec["verdict"] = "error"
        rec["problems"].append("预览结果里没有达人现在的状态或邀约门槛，不能批准")
    block["run"] = {"steps": ["invite"], "status": status, "popwindow": popwindow} if rec["verdict"] == "ready" else {"steps": ["invite"]}
    block["facts"].append(_fact("批准以后", f"给抖音号 {action['creator_douyin_id']} 发一张邀约带货卡片（精选联盟私信），"
                                          "发出去收不回；达人的按钮从「邀约带货」变成「继续沟通」才算核验通过，才发微信回复"))


def dy_recheck_waits(value) -> tuple:
    """``platforms.dy_commission_recheck_sec`` as the waits (seconds) before each delayed read-back: a list of numbers, one
    number (that, then twice that), 0 / [] / False for none; anything else: the default (3 s, 6 s)."""
    def one(x) -> Optional[float]:
        if isinstance(x, bool) or not isinstance(x, (int, float)) or x != x or not 0 <= x <= DY_RECHECK_MAX_SEC:
            return None
        return float(x)

    if value is False or value == 0 and not isinstance(value, bool) or value == []:
        return ()
    if isinstance(value, (list, tuple)):
        waits = [one(x) for x in value[:DY_RECHECK_MAX_READS]]
        return tuple(waits) if waits and None not in waits else DY_COMMISSION_RECHECK_SEC
    first = one(value)
    if first is None or first <= 0:
        return DY_COMMISSION_RECHECK_SEC
    return (first, min(DY_RECHECK_MAX_SEC, first * 2))


def _dy_commission_recheck(action: dict, cfg: dict, run_one, record: dict, rec: dict) -> None:
    """The delayed read-back of a 专属佣金 the platform took (``rec``: the write's step, ACCEPTED_UNVERIFIED) whose answer
    named the new strategy (``record["created"]["strategy_ids"]``).  After each wait of ``dy_recheck_waits`` the product's
    strategy list is read (read only); a strategy of those ids listed as 生效中 / 待生效 (and, when the row says its kind, as
    指定达人): the write's outcome becomes VERIFIED_SUCCESS, what the first read-back said is kept as a fact.  Listed but
    ended / void, or as another kind: it stays unverified and says so.  A read that fails ends the looking (the wall, the
    login: not asked again).  Without an id in the answer nothing is read: there is nothing to look for."""
    ids = [str(i) for i in record["created"].get("strategy_ids") or [] if _DIGITS.match(str(i))]
    waits = dy_recheck_waits(cfg.get("dy_commission_recheck_sec", DY_COMMISSION_RECHECK_SEC))
    if rec.get("outcome") != "ACCEPTED_UNVERIFIED" or not ids or not waits:
        return
    step, reads = None, 0
    for delay in waits:
        _dy_sleep(delay)
        run = run_one(_dy_argv(cfg, "recheck", action, execute=False), "dy", False)
        data = parse_json(run.stdout)
        got = _step("recheck", DY_STEPS["recheck"][0], run, False)
        if step is None:
            step = got
            record["steps"].append(step)
        else:
            step.update({k: got[k] for k in ("command", "exit_code", "seconds", "raw")})
        rows = data.get("rows") if isinstance(data, dict) else None
        if run.exit_code != 0 or run.error or run.stopped or not isinstance(rows, list):
            step["verdict"] = _EXIT_VERDICT.get(run.exit_code) or "error"
            failed = run.exit_code or run.error or run.stopped
            step["problems"].append("延迟读回没读成：" + (_exit_problem(run) if failed else "命令没有输出策略列表"))
            return
        reads += 1
        step["verdict"] = "ready"
        mine = [r for r in rows if isinstance(r, dict) and str(r.get("strategyId")) in ids]
        live = [r for r in mine if str(r.get("status")) in DY_STRATEGY_LIVE
                and r.get("validKolRange") in (None, int(DY_STRATEGY_DESIGNATED), DY_STRATEGY_DESIGNATED)]
        if live:
            first = "；".join(rec["problems"])
            if first:
                rec["facts"].append(_fact("第一次读回", first))
            rec["problems"] = []
            rec["outcome"] = VERIFIED
            state = _clip(live[0].get("statusName") or f"状态 {live[0].get('status')}", 20)
            words = f"等了 {delay:g} 秒再读（第 {reads} 次），策略 {live[0].get('strategyId')} 已经在商品的策略列表里（{state}）：核验成功"
            rec["facts"].append(_fact("延迟读回", words))
            step["facts"].append(_fact("延迟读回", words))
            return
        if mine:                                # (listed, but ended / void / not a designated one: no success, and no more reads)
            row = mine[0]
            step["problems"].append(_clip(f"策略 {row.get('strategyId')} 在列表里，但不是生效中的指定达人策略（"
                                          f"{row.get('statusName') or row.get('status')}，{row.get('kindName') or row.get('validKolRange')}"
                                          "）：到百应后台核对", 300))
            return
    step["facts"].append(_fact("延迟读回", f"又读了 {reads} 次（共等 {sum(waits):g} 秒），策略列表里还没有 {'、'.join(ids)}：到百应后台核对"))


def _execute_dy(action: dict, cfg: dict, plan: dict, run_one, record: dict, context: Optional[dict] = None) -> None:
    def write(step: str, channel_id: str = "", expect: Optional[dict] = None, agreement: Optional[dict] = None) -> tuple:
        if agreement is not None:
            run = _dy_agreement_run(cfg, agreement, run_one, execute=True)
        else:
            run = run_one(_dy_argv(cfg, step, action, execute=True, channel_id=channel_id, expect=expect), "dy", True)
        data = parse_json(run.stdout)
        rec = _step(step, DY_STEPS[step][0], run, True)
        rec["outcome"] = _execute_outcome(run, data, _rows(data), rec)
        record["steps"].append(rec)
        record["created"].update(_dy_created(data))
        return rec["outcome"], data

    def look(step: str, channel_id: str = "", agreement: Optional[dict] = None) -> tuple:
        rec, data = _dy_preview(cfg, step, action, run_one, channel_id=channel_id, agreement=agreement)
        record["steps"].append(rec)
        return rec, data

    name = action["action"]
    if name == CAMPAIGN_APPLY:                  # 大促报名 (2026-12-16): previewed once more, then registered
        _dy_campaign_run(action, cfg, plan["campaign"], action["channel_id"], run_one, record, aside=False)
        return
    if name == "dy.creator_invite":
        contact = _contact_problem(cfg)
        if contact:
            record["problems"].append("没有执行：" + contact)
            return
        write("invite", expect=plan)
        return
    if name == "dy.designated_commission":
        cover = _invite_check(action, context, record)
        if cover is not None:                   # the card went out after the preview: nothing is written
            record["covered"] = covered_of({"by": "invite", **cover}, action)
            record["problems"].append(invite_cover_text(cover, action["item_id"]) + "，没有执行")
            return
        if plan["steps"][0] == "promotion":
            outcome, _ = write("promotion")
            if outcome not in _DONE:
                return
            again, _ = look("designated")
            if again["verdict"] != "ready":
                again["outcome"] = "NOT_RUN"
                record["problems"].append("推广建好了，但专属佣金的预览没通过，没有建专属佣金：" + "；".join(again["problems"]))
                return
        outcome, _ = write("designated")
        if outcome == "ACCEPTED_UNVERIFIED":    # the platform took it and named the strategy: its list is read again in a moment
            _dy_commission_recheck(action, cfg, run_one, record, record["steps"][-1])
        return
    # dy.channel_goods: the agreement the approval holds, previewed once more right before the write (anything that
    # stops it, or a daily price that moved since: NOT_RUN, nothing written); the channel product; its talent
    bound, rows = _dy_bound(cfg, action, run_one)
    record["steps"].append(bound)
    if bound["verdict"] != "ready":
        bound["outcome"] = "NOT_RUN"
        record["problems"].append("没有执行：" + ("查不到她绑没绑" if bound["verdict"] == "error" else "；".join(bound["problems"][:2]))
                                  + "，平台没有动")
        return
    # what an earlier approval made and did not bind (the bot's record of it): still there, no second one
    leftover = (context or {}).get("leftover")
    leftover = [str(c) for c in leftover if _DIGITS.match(str(c))][:5] if isinstance(leftover, list) else []
    if leftover:
        rec, still = _dy_leftover(cfg, action, run_one, leftover)
        record["steps"].append(rec)
        if still is None or still:
            rec["outcome"] = "NOT_RUN"
            record["problems"].append(f"没有执行：{rec['problems'][-1]}，平台没有动")
            return
    agreement = channel_agreement(action, plan["skus"])
    again, data = look("create", agreement=agreement)
    changed = _channel_mismatch(plan["skus"], data) if again["verdict"] == "ready" else []
    if again["verdict"] != "ready" or changed:
        again["outcome"] = "NOT_RUN"
        again["problems"].extend(changed)
        why = "；".join(changed or again["problems"]) or VERDICTS.get(again["verdict"], again["verdict"])
        record["problems"].append(f"没有执行：建渠道品之前按批准的约定再预览了一次，{'情况变了' if changed else '没通过'}"
                                  f"（{_clip(why, 300)}），平台没有动")
        return
    outcome, data = write("create", agreement=agreement)
    if outcome not in _DONE:
        return
    # the channel product and its link stay in the record whatever comes next: the bot names them in the way back
    # (bind her by hand and send the link, or take it down), and hands the id to the next approval (review F3)
    link = _dy_link(data, action["item_id"])
    if link:
        record["created"]["link"] = link
    channel_id = record["created"].get("channel_id", "")
    # the CLI read the product once more inside its own run: a daily price that moved between the preview just made
    # and that read went into the result, and the approved 9 折 is not the 9 折 any more (review 2026-11-09 #9)
    moved = _channel_mismatch(plan["skus"], data, prices=False)
    if moved:
        record["problems"].append(f"渠道品{' ' + channel_id if channel_id else ''}建好了，可是建的时候主商品的日常价和批准时"
                                  "不一样了（" + "；".join(moved[:3]) + "）：渠道价还是批准时的，没有绑定达人、没有发链接；"
                                  "请到抖店「渠道商品管理」核对渠道价")
        record["incomplete"] = True
        return
    if not channel_id:
        record["problems"].append("渠道品建好了，但结果里没有渠道品 ID，没法绑定达人")
        record["incomplete"] = True
        return
    if not link:
        record["problems"].append(f"渠道品 {channel_id} 建好了，但结果里没有能发的推广链接（channelGoods.links.channelLink），"
                                  "没有绑定达人")
        record["incomplete"] = True
        return
    bind, data = look("bind", channel_id)
    rows = _rows(data)
    if rows and all(r.get("outcome") == "NO_CHANGE_NEEDED" for r in rows):
        bind["outcome"] = "NO_CHANGE_NEEDED"
        bind["facts"].append(_fact("绑定", "这位达人已经绑在这个渠道品上了，不用再绑"))
    elif bind["verdict"] != "ready":
        bind["outcome"] = "NOT_RUN"
        record["problems"].append(f"渠道品 {channel_id} 建好了，但绑定达人的预览没通过，没有绑定：" + "；".join(bind["problems"]))
        return
    elif write("bind", channel_id)[0] not in _DONE:
        return
    if plan.get("campaign"):                    # (2026-12-16) bound: into the boss's 大促, aside from the outcome
        _dy_campaign_run(action, cfg, plan["campaign"], channel_id, run_one, record, aside=True)


# ── 邀约卡已经开过的专属佣金（批量邀约工具的台账，2026-10-29） ──────────────
# douyin-engineering 的 `buyin author-invite --commission-rate 25`（批量邀约工具 tools/creator_invite 发的卡）一发出去，
# 平台马上给这位达人、卡上的商品建一条长期有效的指定达人佣金策略。之后寄样签收，开佣金的链条再给同一款开
# dy.designated_commission：命令行认不出「已经有策略」（它只看平台的 check/user；可加时还可能把达人迁到新策略，真机没验证过）。
# 所以这台 Mac 的预览先查邀约台账（invites.jsonl：attempt {attempt, aweme_id, products, commission_rate}，再一行 result
# {attempt, sent, outcome}）：这位达人（抖音号，台账将来记了 uid 也认）这一款的卡确实发出去了，就不跑命令行、说「邀约卡开过」
# （``covered``），机器人当作开好；发没发出去不确定的，照常预览，批准前先提醒核对；执行时再查一次。

INVITE_LEDGER_FILE = "invites.jsonl"
# The card went out (the tool's ``sent`` true) with these outcomes: the strategy is there.  Other outcomes with ``sent``
# true, no result yet or ``sent`` null: it may be (``unsure``).
INVITE_SENT_OUTCOMES = (VERIFIED, "ACCEPTED_UNVERIFIED")


def _invite_time(text) -> str:
    """"2026-10-28T15:00:00+08:00" → "2026-10-28 15:00" (as written, Beijing time)."""
    return str(text or "")[:16].replace("T", " ")


def _invite_ledger(ledger) -> Optional[tuple]:
    """The batch invite tool's ledger (``ledger``: its folder or the invites.jsonl itself): ``(folder, attempts,
    results)``, the ``attempt`` and ``result`` rows by attempt id; None when there is no ledger.  A line cut by a crash
    is passed over; a ledger that cannot be read raises ``OSError``."""
    if not ledger:
        return None
    path = Path(os.path.expanduser(str(ledger)))
    if path.is_dir():
        path = path / INVITE_LEDGER_FILE
    if not path.exists():
        return None
    attempts, results = {}, {}
    for line in path.read_text(encoding="utf-8", errors="replace").splitlines():
        try:
            rec = json.loads(line)
        except ValueError:
            continue                                     # a line cut by a crash
        if not isinstance(rec, dict) or not rec.get("attempt"):
            continue
        if rec.get("event") == "attempt":
            attempts[str(rec["attempt"])] = rec
        elif rec.get("event") == "result":
            results[str(rec["attempt"])] = rec
    return path.parent, attempts, results


def invite_cover(ledger, item_id: str, *, douyin_ids=(), uid: str = "") -> Optional[dict]:
    """Did a 邀约带货 card with a 专属佣金 go to this creator for this product (the batch invite tool's ledger on this
    Mac, ``ledger``: its folder or the invites.jsonl itself)?  ``{"state": "covered" | "unsure", "rate", "at",
    "aweme_id", "attempt", "outcome"}``: covered = the card went out (``sent`` true, VERIFIED_SUCCESS or
    ACCEPTED_UNVERIFIED): the platform gave the creator a 指定达人佣金 strategy for its products then; unsure = it may
    have (no result, ``sent`` null, another outcome with ``sent`` true).  The creator is one of ``douyin_ids`` (her
    抖音号, as the tool writes ``aweme_id``; case is not looked at), or ``uid`` when the tool writes one.  None: no such
    card, or no ledger at all; a ledger that cannot be read raises ``OSError``."""
    rows = _invite_ledger(ledger)
    if rows is None:
        return None
    _, attempts, results = rows
    names = {str(d).strip().lower() for d in douyin_ids or () if str(d).strip()}
    uid = str(uid or "").strip()
    best = None
    for key, rec in attempts.items():
        who = str(rec.get("aweme_id") or "").strip().lower()
        if not ((who and who in names) or (uid and str(rec.get("uid") or "").strip() == uid)):
            continue
        products = [str(p).strip() for p in rec.get("products") or [] if isinstance(p, (str, int))]
        rate = rec.get("commission_rate")
        if str(item_id) not in products or not _is_int(rate) or not 1 <= rate <= 80:
            continue
        result = results.get(key) or {}
        sent, outcome = result.get("sent"), str(result.get("outcome") or "")
        if result and sent is False:
            continue                                     # nothing went out
        state = "covered" if sent is True and outcome in INVITE_SENT_OUTCOMES else "unsure"
        found = {"state": state, "rate": rate, "at": _clip(rec.get("at") or "", 40),
                 "aweme_id": str(rec.get("aweme_id") or "")[:64], "attempt": _clip(key, 40),
                 "outcome": outcome if outcome in OUTCOMES else ""}
        if best is None or (state == "covered", found["at"]) > (best["state"] == "covered", best["at"]):
            best = found                                 # a card that went out beats one that may have; the latest
    return best


# ── 邀约背景：起草时告诉 Mac 这位达人是怎么被邀约来的（加百应达人微信，功能 R 第 6 步） ────────────────
# 批量邀约工具的台账（invites.jsonl：attempt 行有商品、比例、权益、每款样品、类别，result 行说发没发出去）和清单
# （<台账目录>/plans/plan-<编号>.json：creators[] 里每位卡上的话 content，products[] 里商品名）。worker 的 invite_block 把它
# 写成提示里的 <invite_background>（只是数据）。只用标准库，macOS 自带的 /usr/bin/python3（3.9）也能跑。

INVITE_PLANS_DIR = "plans"
INVITE_HISTORY_MAX = 3
INVITE_RIGHT_NAMES = {"free-sample": "免费申样", "high-commission": "专属高佣", "video-material": "视频素材支持",
                      "video-boost": "优质视频投放"}
INVITE_CATEGORY_NAMES = {"small": "小达人", "mid": "中大博主", "big": "大主播/专场型"}
_PLAN_ID = re.compile(r"^[A-Za-z0-9_-]{1,64}$")


def invite_history(ledger, douyin_ids, limit: int = INVITE_HISTORY_MAX) -> list:
    """The 邀约带货 cards the batch invite tool sent this creator (its ledger on this Mac, ``ledger``: its folder or the
    invites.jsonl itself; ``_invite_ledger``), newest first, at most ``limit``; a card that surely did not go out
    (``sent`` false) is left out.  Each ``{"at", "aweme_id", "plan_id", "attempt", "category", "products": [{"id",
    "name"}], "commission_rate", "rights", "samples", "content", "sent", "outcome"}``: ``sent`` True (went out) or None
    (not known: no result, or ``sent`` null); ``content`` (the card's words, ``_invite_content``) and the products'
    names come from the plan (``_invite_plan``; only a plan id of letters, digits, ``_`` and ``-``) when it is there.  The
    creator is one of ``douyin_ids`` (her 抖音号; case is not looked at).  [] when there is no ledger or no card for her;
    a ledger that cannot be read raises ``OSError``."""
    names = {str(d).strip().lower() for d in douyin_ids or () if str(d).strip()}
    read = _invite_ledger(ledger) if names else None
    if read is None:
        return []
    folder, attempts, results = read
    cards = []
    for key, rec in attempts.items():
        if str(rec.get("aweme_id") or "").strip().lower() not in names:
            continue
        result = results.get(key) or {}
        if result.get("sent") is False:
            continue                                     # nothing went out
        rate = rec.get("commission_rate")
        cards.append({
            "at": _clip(rec.get("at") or "", 40), "aweme_id": _clip(rec.get("aweme_id") or "", 64),
            "plan_id": _clip(rec.get("plan_id") or "", 64), "attempt": _clip(key, 40),
            "category": _clip(rec.get("category") or "", 20),
            "products": [{"id": _clip(i, 40), "name": ""} for i in rec.get("products") or [] if isinstance(i, (str, int))],
            "commission_rate": rate if _is_int(rate) else None,
            "rights": [_clip(r, 30) for r in rec.get("rights") or [] if isinstance(r, str)],
            "samples": {_clip(k, 40): _clip(v, 60) for k, v in (rec.get("samples") or {}).items()}
            if isinstance(rec.get("samples"), dict) else {},
            "content": "", "sent": True if result.get("sent") is True else None,
            "outcome": _clip(result.get("outcome") or "", 40)})
    cards.sort(key=lambda c: c["at"], reverse=True)
    cards = cards[:max(1, int(limit))]
    plans: dict = {}
    for card in cards:
        if not _PLAN_ID.match(card["plan_id"]):
            continue                                     # (never a path out of the plans folder)
        if card["plan_id"] not in plans:
            plans[card["plan_id"]] = _invite_plan(folder, card["plan_id"])
        plan = plans[card["plan_id"]]
        if plan is None:
            continue
        card["content"] = _clip(_invite_content(plan, card["aweme_id"]), 600)
        titles = {str(item.get("id")): _clip(item.get("name") or "", 60) for item in plan.get("products") or []
                  if isinstance(item, dict) and item.get("id") is not None}
        for product in card["products"]:
            product["name"] = titles.get(product["id"], "")
    return cards


def invite_cover_text(cover: dict, item_id: str) -> str:
    when = _invite_time(cover.get("at"))
    if cover.get("state") == "unsure":
        return (f"邀约台账里有一张带 {cover['rate']}% 专属佣金、含商品 {item_id} 的邀约卡（{when}，抖音号 {cover.get('aweme_id')}），"
                "发没发出去不确定：要是发出去了，平台上这款已经有这位达人的指定达人佣金策略，再开会把她换到新的策略；"
                "批准前先到百应 › 消息 / 推广策略里核对")
    return (f"这位达人的商品 {item_id} 已经由邀约卡开过 {cover['rate']}% 专属佣金（{when} 发的邀约卡，抖音号 "
            f"{cover.get('aweme_id')}），平台上已经有指定达人佣金策略，不用再开")


def _invite_check(action: dict, context: Optional[dict], block: dict) -> Optional[dict]:
    """A 专属佣金's look at the invite ledger (``context``: ``invite_ledger``, ``douyin_ids``): the cover found, or None.
    An unreadable ledger, or a card that may have gone out, is said among ``block``'s facts."""
    ledger = (context or {}).get("invite_ledger")
    if not ledger:
        return None
    try:
        cover = invite_cover(ledger, action["item_id"], douyin_ids=(context or {}).get("douyin_ids") or (),
                             uid=action.get("creator_platform_id", ""))
    except OSError as e:
        block["facts"].append(_fact("邀约卡台账", f"读不了（{_clip(e, 120)}），没核对邀约卡开过的专属佣金"))
        return None
    if cover is not None and cover["state"] == "unsure":
        block["facts"].insert(0, _fact("注意（邀约卡）", invite_cover_text(cover, action["item_id"])))
        return None
    return cover


def _covered_step(cover: dict, item_id: str) -> dict:
    return {"name": "invite_ledger", "label": "邀约卡台账（这台 Mac，只读）", "execute": False, "command": "",
            "exit_code": None, "seconds": 0, "verdict": "blocked", "outcome": "",
            "problems": [invite_cover_text(cover, item_id)], "facts": [], "raw": ""}


def covered_of(value, action: Optional[dict] = None) -> Optional[dict]:
    """``covered`` of a preview or an execution record, checked (None when it is not one): only a dy.designated_commission's."""
    if not isinstance(value, dict) or value.get("by") != "invite":
        return None
    if action is not None and action.get("action") != "dy.designated_commission":
        return None
    rate = value.get("rate")
    if not _is_int(rate) or not 1 <= rate <= 80:
        return None
    aweme = str(value.get("aweme_id") or "")
    return {"by": "invite", "rate": rate, "at": _clip(value.get("at") or "", 40),
            "aweme_id": aweme if _DOUYIN_ID.match(aweme) else "", "attempt": _clip(value.get("attempt") or "", 40),
            "outcome": value.get("outcome") if value.get("outcome") in OUTCOMES else ""}


# ── the two phases ────────────────────────────────────────────────────────

# What an approval may run, per action (the preview picks one and hands it back as ``run``).
PLANS = {
    # ("create", "code") / ("code",): the 口令 shape (``plan_from_samples``) — a new plan with all her sampled products
    # and its invite code read back, or only the code of the running plan she has already (nothing written); with
    # "coupons" (2026-11-25, ``platforms.xhs_plan_coupons``): then the 直播价券 of every item of her plan that has none
    # (``("code", "coupons")`` is also the repair: she says the live price is missing)
    # ("add", "code"[, "coupons"]): the named shape's only (2026-12-03, ``plan_named``) — her running plan lacks some of
    # the styles named: those are added to it (`direct-plan --action item-add`), then its code read (and its coupons)
    "xhs.direct_plan": (("create",), ("create", "code"), ("code",), ("create", "code", "coupons"), ("code", "coupons"),
                        ("add", "code"), ("add", "code", "coupons")),
    "xhs.channel_item": (("create",),),
    # 换券 (2026-12-16): her old coupons ended, each item's new one made once they read 已结束, all read back
    COUPON_REPLACE: (("replace",),),
    "dy.designated_commission": (("designated",), ("promotion", "designated")),
    # (2026-12-16: an approval of dy.channel_goods carries ``campaign`` when the boss's 大促 runs: the 渠道品 is
    #  registered into it once bound, its steps aside from the approval's outcome, ``_dy_campaign_run``)
    "dy.channel_goods": (("create", "bind"),),
    "dy.campaign_apply": (("campaign",),),
    "dy.creator_invite": (("invite",),),
    "tb.campaign": (("create",),),
    # ("create", "audit"): 选款网站的单 (2026-11-13) — 建好以后接着审核通过（`jst sample-audit`）。只有 Mac 的预览会给出这个
    # 计划（``context["audit"]``：worker 的 do_site_order_job；「做事」准备的单也是：do_task_prepare_job 和机器人
    # ``meta.audit`` 的重新预览，2026-11-27），起草的模型给不出来：计划不在动作的参数里
    "jst.sample_order": (("create",), ("create", "audit")),
    # 退样单: the one create (the CLI reads its list back itself; the execution reads it back by the waybills once more)
    RETURN_ACTION: (("create",),),
    # 微信小店 (2026-12-09): one `wx plan-add` for all the products; one `wx ex-add` a product (each with the ``confirm`` of
    # its preview), then `wx ex-list` while one is 审核中
    WX_COMMISSION: (("plan_add",),),
    WX_PRICE: (("ex_add",),),
}
_VERDICT_RANK = ("error", "wrong_account", "wall", "login", "unavailable", "invalid", "blocked", "ready")


def _worse_verdict(a: str, b: str) -> str:
    rank = {v: i for i, v in enumerate(_VERDICT_RANK)}
    return a if rank.get(a, 0) <= rank.get(b, 0) else b


def _new_block(raw, action: Optional[dict]) -> dict:
    return {"version": 1, "action": action, "requested": None if action is not None else _requested(raw),
            "verdict": "ready", "problems": [], "facts": [], "steps": [], "run": {}, "catalog": None,
            "previewed_at": time.time()}


def _requested(raw) -> Optional[dict]:
    """What the draft asked for, kept small (shown when it could not be used)."""
    if not isinstance(raw, dict):
        return None
    out = {}
    for key, value in list(raw.items())[:20]:
        text = json.dumps(value, ensure_ascii=False) if not isinstance(value, str) else value
        out[_clip(key, 40)] = _clip(text, 200)
    return out


def failed_preview(raw, cfg: Optional[dict], why: str) -> dict:
    """A preview that could not run (``error``)."""
    try:
        action = check_action(raw, limits=(cfg or {}).get("limits"))
    except ActionError:
        action = None
    if action is not None and ACTIONS.get(action["action"], {}).get("platform") == "wx" and cfg \
            and wx_ready(cfg, action) == WX_IS_SHOP:
        return _wx_shop_block(action, cfg)
    block = _new_block(raw, action)
    block["verdict"] = "error"
    block["problems"].append(_clip(why, 400))
    return block


def _runner(cfg: dict, heartbeat):
    def run_one(argv: list, platform: str, execute: bool) -> CliRun:
        timeout = cfg["execute_timeout_sec"] if execute else cfg["preview_timeout_sec"]
        return run_cli(argv, cfg["dirs"][platform], timeout=timeout, env=cli_env(cfg), heartbeat=heartbeat,
                       interruptible=not execute)
    return run_one


def preview(raw, cfg: dict, *, catalog: Optional[dict], heartbeat=None, context: Optional[dict] = None,
            sample_source=None) -> dict:
    """Phase 1 (the Mac, with the draft): the action checked and its CLI run WITHOUT
    --execute.  Returns the ``platform`` block: ``verdict`` (``ready`` = an operator may
    approve it), ``problems``, ``facts``, ``steps`` (each command, its exit code and JSON),
    ``run`` (what an approval executes), the catalogue entry."""
    families = (cfg.get("generic") or {}).get("families") or ()
    try:
        action = check_action(raw, catalog=catalog, limits=cfg.get("limits"), families=families)
    except ActionError as e:
        block = _new_block(raw, None)
        block["verdict"] = "invalid"
        block["problems"].append(str(e))
        return block
    block = _new_block(raw, action)
    name = action["action"]
    if name == generic.CLI_RUN:                 # 万能工具 (2026-12-03): its own preview (generic.preview)
        return _preview_generic(action, cfg, catalog, heartbeat, block, context or {})
    platform = ACTIONS[name]["platform"]
    if platform == "wx" and wx_ready(cfg, action) == WX_IS_SHOP:
        return _wx_shop_block(action, cfg)
    entry = catalog_item(catalog, catalog_platform(action), action.get("item_id") or "") or {}   # (口令: no item)
    block["catalog"] = {"synced_at": (catalog or {}).get("synced_at"), "title": _clip(entry.get("title", ""), 120)}
    if catalog is None and name not in NO_CATALOG_ACTIONS and action.get("shop") != "erp":
        block["verdict"] = "invalid"
        block["problems"].append("这台 Mac 还没有商品目录：先运行 python3 tools/claude_relay/worker.py --sync-products")
        return block
    if platform not in cfg.get("dirs", {}):
        block["verdict"] = "unavailable"
        block["problems"].append(cfg.get("missing", {}).get(platform)
                                 or f"这台 Mac 的 config.json 里没有配置{PLATFORMS[platform]}的命令行项目（platforms.{platform}）")
        return block
    # 独享款 (``platforms.reserved``): a 专属佣金, a 专属链接, a 计划 of one product kept for another creator stops here, before
    # any command (a sample order is checked after its read-only preview, a 口令 once her products are known)
    held = reserved_problem(action, cfg, catalog, ids=(context or {}).get("douyin_ids") or ()) \
        if name in RESERVED_EARLY and not system_items(action) else ""
    if held:
        block["steps"].append(_reserved_step(held))
        block["verdict"] = "blocked"
        block["problems"].append(held)
        return block
    _PREVIEWS[name](action, cfg, _runner(cfg, heartbeat), block,
                    {**(context or {}), "catalog_entry": entry or None, "catalog": catalog, "sample_source": sample_source})
    verdict = "ready"
    for step in block["steps"]:
        verdict = _worse_verdict(verdict, step.get("verdict") or "error")
        block["problems"].extend(p for p in step.get("problems") or [] if p not in block["problems"])
    if verdict == "ready" and tuple(block["run"].get("steps") or ()) not in PLANS[name]:
        verdict = "error"
        block["problems"].append("预览没有给出执行步骤")
    elif verdict == "ready":
        try:                                     # what the bot holds an approval to (check_block): a draft is never lost to it
            check_plan(action, block["run"])
        except ActionError as e:
            verdict = "error"
            block["problems"].append(f"预览给出的执行步骤不对：{e}")
    block["verdict"] = verdict
    block["problems"] = block["problems"][:20]
    return block


def _preview_generic(action: dict, cfg: dict, catalog, heartbeat, block: dict, context: dict) -> dict:
    """``preview`` of a ``cli.run``: the catalogue first, then ``generic.preview``; the verdict the worst step's, a ready
    one held to ``check_plan`` as any other."""
    block["catalog"] = {"synced_at": (catalog or {}).get("synced_at"), "title": ""}
    if catalog is None:
        block["verdict"] = "invalid"
        block["problems"].append("这台 Mac 还没有商品目录：先运行 python3 tools/claude_relay/worker.py --sync-products")
        return block
    generic.preview(action, cfg, catalog, _runner(cfg, heartbeat), block, context)
    verdict = "ready" if block["steps"] else "error"
    for step in block["steps"]:
        verdict = _worse_verdict(verdict, step.get("verdict") or "error")
        block["problems"].extend(p for p in step.get("problems") or [] if p not in block["problems"])
    if verdict == "ready":
        try:
            check_plan(action, block["run"])
        except ActionError as e:
            verdict = "error"
            block["problems"].append(f"预览给出的执行步骤不对：{e}")
    block["verdict"] = verdict
    block["problems"] = block["problems"][:20]
    return block


def check_plan(action: dict, plan) -> dict:
    """What an approval runs (the preview's ``run``), held to ``PLANS`` and its own formats."""
    if action.get("action") == generic.CLI_RUN:
        return generic.check_plan(action, plan)
    if not isinstance(plan, dict):
        raise _err("bad_plan", "批准里没有执行步骤")
    steps = tuple(plan.get("steps") or ())
    if steps not in PLANS[action["action"]]:
        raise _err("bad_plan", f"{action['action']} 不能这样执行：{'、'.join(map(str, steps))}")
    out = {"steps": list(steps)}
    if action["action"] == "xhs.direct_plan":
        if system_items(action) != (steps != ("create",)):
            raise _err("bad_plan", "定向计划的执行步骤和动作对不上（只有系统挑商品的口令才读口令）")
        if steps[0] == "add" and not plan_named(action):
            raise _err("bad_plan", "只有点名的款（items_from = named）才往她已有的定向计划里加商品")
        out["buyer_id"] = _text_id(plan.get("buyer_id"), _HEX24, "bad_plan", "买手 userId")
        out["name"] = _plan_name(plan.get("name"))
        if system_items(action):
            out["items"] = _plan_items(plan.get("items"), action, made=steps[0] == "create")
            if steps[0] in ("code", "add"):
                out["group_id"] = _text_id(plan.get("group_id"), _HEX24, "bad_plan", "计划 ID")
            if steps[0] == "add":                # the styles her plan lacks: each at the action's rate, all hers
                out["add"] = _plan_items(plan.get("add"), action, made=True)
                if not {i["item_id"] for i in out["add"]} <= {i["item_id"] for i in out["items"]}:
                    raise _err("bad_plan", "要加进她计划的商品不在这一份的商品里")
            if "coupons" in steps:
                out["coupons"] = _coupon_plan(plan.get("coupons"), action, out["items"], made=steps[0] == "create")
    elif action["action"] == COUPON_REPLACE:
        out["buyer_id"] = _text_id(plan.get("buyer_id"), _HEX24, "bad_plan", "买手 userId")
        out["group_id"] = _text_id(plan.get("group_id"), _HEX24, "bad_plan", "计划 ID")
        out["name"] = _plan_name(plan.get("name"))
        out["coupons"] = _replace_plan(plan.get("coupons"), action)
    elif action["action"] == "tb.campaign":
        out["name"] = _tb_name(plan.get("name"))
    elif action["action"] == "dy.creator_invite":
        for key, low, high in (("status", 0, 9999), ("popwindow", -1, 9999)):
            value = plan.get(key)
            if not _is_int(value) or not (low <= value <= high):
                raise _err("bad_plan", "邀约带货的批准里没有预览时达人的状态和门槛")
            out[key] = value
    elif action["action"] == "dy.channel_goods":
        out.update(_channel_plan(action, plan))         # the agreement: each SKU's price and stock, the shop's way
        if plan.get("campaign") is not None:            # (2026-12-16) the 大促 it is registered into once bound
            out["campaign"] = _campaign_plan(plan["campaign"])
    elif action["action"] == CAMPAIGN_APPLY:
        out["campaign"] = _campaign_plan(plan.get("campaign"))
    elif action["action"] == RETURN_ACTION:
        out.update(_return_plan(action, plan))          # who she is in 聚水潭, as the preview found her
    elif action["action"] == WX_COMMISSION:
        out["confirm"] = _wx_confirm(plan.get("confirm"))
    elif action["action"] == WX_PRICE:
        out["items"] = _wx_price_plan(plan.get("items"), action)
    return out


RECEIVER_CLEARED = "（详细地址已清除）"         # as retention.CLEARED: only the province and the city stay
RECEIPT_LABEL = "收货"                          # a sample-create answer's receiver among a step's facts (_jst_facts)
# What a receiver may keep for good is the same everywhere (the bot's clean-up after delivery, the Mac's
# ledger and platform logs): the name's first character, the number masked, the province and the city.
_REGION_PART = re.compile(r"^[一-龥]{2,10}$")
_DISTRICT_END = re.compile(r"(?:(?<!自治)(?<!行政)(?<!地)区|县|旗|镇|乡|街道)$")      # 自治区、特别行政区、地区 are not
_REGION_HEAD = re.compile(r"^(?:[一-龥]{2,7}?(?:省|自治区|特别行政区))?(?:(?![区县旗])[一-龥]{2,7}?(?:市|自治州|地区|盟))?")
_RECEIVER_TEXT = re.compile(r'"receiver"\s*:\s*(\{[^{}]*\})')
_RECEIPT = re.compile(r"^(\S*) (\S*) (.*?)(（[^（）]*）)?$", re.S)


def coarse_region(region) -> str:
    """The province and the city of a CLI's ``region`` (jushuitan-engineering's maskReceiver: state, city
    and district joined by spaces): "广东省 佛山市 南海区" → "广东省 佛山市", "上海 上海市 浦东新区" →
    "上海 上海市"; at most two parts, none with a district's ending; written without spaces
    ("广东省佛山市南海区") only its province and city."""
    kept = []
    for part in str(region or "").split():
        if len(kept) == 2:
            break
        if _REGION_PART.match(part) and not _DISTRICT_END.search(part):
            kept.append(part)
            continue
        head = _REGION_HEAD.match(part).group(0) if not kept else ""
        if head:
            kept.append(head)
        break
    return " ".join(kept)


def coarse_receiver(receiver: dict) -> dict:
    """A sample order's receiver as it may be kept for good: the name's first character and ``*``, an
    11-digit number masked (a 〈手机N〉 placeholder stays), the province and the city; the district and the
    street address go.  The action's shape ({name, phone, province, city, district, address}) and the
    CLI's ({source, name, phone, region "省 市 区", address "开头几个字…（N 字）"}) alike."""
    name, phone = str(receiver.get("name") or ""), str(receiver.get("phone") or "")
    out = {**receiver, "name": name[:1] + "*" if name else receiver.get("name"),
           "phone": phone[:3] + "****" + phone[-4:] if re.fullmatch(r"1\d{10}", phone) else receiver.get("phone"),
           "address": RECEIVER_CLEARED}
    if "district" in receiver or "region" not in receiver:
        out["district"] = ""
    if "region" in receiver:
        out["region"] = coarse_region(receiver.get("region"))
    return out


def coarse_receipt(text: str) -> str:
    """The 收货 fact ("小* 139****1111 广东省 佛山市 南海区 桂城街道海八…（21 字）（新增到达人名下）") cut the
    same way: "小* 139****1111 广东省 佛山市 （详细地址已清除）（新增到达人名下）"."""
    text = str(text or "")
    m = _RECEIPT.match(text)
    if RECEIVER_CLEARED in text or m is None:
        return text if RECEIVER_CLEARED in text else RECEIVER_CLEARED
    name, phone, rest, source = m.groups()
    name = name[:1] + "*" if name else name
    phone = phone[:3] + "****" + phone[-4:] if re.fullmatch(r"1\d{10}", phone) else phone
    return " ".join(p for p in (name, phone, coarse_region(rest)) if p) + f" {RECEIVER_CLEARED}{source or ''}"


def _coarse_receiver_text(m) -> str:
    try:
        receiver = json.loads(m.group(1))
    except ValueError:
        return m.group(0)
    if not isinstance(receiver, dict):
        return m.group(0)
    cut = coarse_receiver(receiver)
    return m.group(0) if cut == receiver else '"receiver": ' + json.dumps(cut, ensure_ascii=False)


def coarse_receivers(value):
    """``(value, changed)``: ``value`` (any JSON value: an execution's record, a preview block, a draft, a
    job's meta …) with every sample-order receiver cut by ``coarse_receiver`` — a ``receiver`` object at any
    depth, one inside a CLI's JSON kept as text (a step's ``raw``), and the 收货 fact (``coarse_receipt``).
    Running it again changes nothing.  The bot's clean-up (retention.clear_receivers) and the Mac's platform
    logs (the worker's save_platform_log) both go through here (mac review F8 / C#2)."""
    if isinstance(value, dict):
        out, changed = {}, False
        for key, item in value.items():
            if key == "receiver" and isinstance(item, dict) and ("address" in item or "region" in item):
                new = coarse_receiver(item)
                cut = new != item
            elif key == "value" and value.get("label") == RECEIPT_LABEL and isinstance(item, str):
                new = coarse_receipt(item)
                cut = new != item
            else:
                new, cut = coarse_receivers(item)
            out[key] = new
            changed = changed or cut
        return (out, True) if changed else (value, False)
    if isinstance(value, list):
        items = [coarse_receivers(item) for item in value]
        if any(cut for _, cut in items):
            return [item for item, _ in items], True
        return value, False
    if isinstance(value, str) and '"receiver"' in value:
        new = _RECEIVER_TEXT.sub(_coarse_receiver_text, value)
        return (new, True) if new != value else (value, False)
    return value, False


def ledger_action(action: dict) -> dict:
    """The action as the ledger keeps it (for good): a sample order's receiver cut down the way the
    bot's clean-up cuts it after delivery (retention.py), province and city only."""
    receiver = action.get("receiver")
    if not isinstance(receiver, dict):
        return action
    return {**action, "receiver": coarse_receiver(receiver)}


def _is_int(value) -> bool:
    return isinstance(value, int) and not isinstance(value, bool)


# What of an execution's ``context`` the ledger keeps (who asked); the rest (the invite ledger's path, the creator's
# 抖音号) is only for the run.
LEDGER_CONTEXT = ("job_id", "packet_id", "party_id")


def record(outcome: str, problems: Optional[list] = None) -> dict:
    """An execution's record (what the worker hands back)."""
    return {"version": 1, "op": "platform_execute", "outcome": outcome, "problems": list(problems or []),
            "facts": [], "steps": [], "created": {}, "finished_at": time.time()}


def execute(raw, cfg: dict, *, plan, key: str, ledger, catalog: Optional[dict], heartbeat=None,
            context: Optional[dict] = None, cancelled: Optional[Callable[[], bool]] = None) -> dict:
    """Phase 2 (the Mac, after 批准并执行): the approved steps WITH --execute, each write sent
    once, the next step only after the one before ended VERIFIED_SUCCESS (or needed no
    change).  ``key`` is taken in ``ledger`` first: a key that was taken before is never
    run again (``ALREADY_RUN``).  ``cancelled()`` (the job's heartbeat) is asked once more
    right before that: a job cancelled by then is NOT_RUN, its key not taken; once the first
    write is under way nothing stops it.  Returns the record; ``outcome`` is VERIFIED_SUCCESS
    only when every step was and the reply has what it needs (the link)."""
    if isinstance(raw, dict) and raw.get("action") == generic.CLI_RUN:     # 万能工具: its own run (generic.execute)
        return generic.execute(raw, cfg, plan=plan, key=key, ledger=ledger, catalog=catalog,
                               run_one=_runner(cfg, heartbeat), context=context, cancelled=cancelled)
    out = record("NOT_RUN")
    out["key"] = str(key)
    try:
        action = check_action(raw, catalog=catalog, limits=cfg.get("limits"))
        approved = check_plan(action, plan)
        if catalog is None and action["action"] not in NO_CATALOG_ACTIONS and action.get("shop") != "erp":
            raise _err("no_catalog", "这台 Mac 上没有商品目录了，不执行")
    except ActionError as e:
        out["problems"].append(f"没有执行：{e}")
        return out
    platform = ACTIONS[action["action"]]["platform"]
    if platform not in cfg.get("dirs", {}):
        out["problems"].append("没有执行：" + (cfg.get("missing", {}).get(platform)
                                            or f"这台 Mac 没有配置{PLATFORMS[platform]}的命令行项目"))
        return out
    if platform == "wx":                         # (微信小店 writes only with the shop checked: never unchecked)
        why = wx_ready(cfg, action)
        if why:
            out["problems"].append(f"没有执行：{why}（平台没有动）")
            return out
    # 独享款 (``platforms.reserved``): checked again right before anything is written (the setting may have changed since
    # the preview); reserved now and she is not the creator it is kept for: NOT_RUN, the key not taken
    held = _reserved_run(action, approved, cfg, catalog, context, _runner(cfg, heartbeat)) if cfg.get("reserved") else ""
    if held:
        out["problems"].append(f"没有执行：{held}（平台没有动）")
        return out
    if cancelled is not None and _says_cancel(cancelled):
        out["problems"].append("没有执行：任务在开始写平台之前被取消了，平台没有动")
        return out
    kept = {k: v for k, v in (context or {}).items() if k in LEDGER_CONTEXT}
    try:
        earlier = claim(ledger, key, {"key": key, "status": "started", "started_at": time.time(),
                                      "action": ledger_action(action), "run": approved, **kept})
    except (ActionError, OSError) as e:
        out["problems"].append(f"没有执行：执行台账写不了（{e}）")
        return out
    if earlier is not None:
        out["outcome"] = "ALREADY_RUN"
        out["problems"].append("这次批准已经执行过（或者执行到一半中断了），不会再执行；结果以平台后台为准")
        if isinstance(earlier.get("record"), dict):
            out["earlier"] = {"outcome": earlier["record"].get("outcome"), "finished_at": earlier.get("finished_at")}
        return out
    try:
        _EXECUTES[platform](action, cfg, approved, _runner(cfg, heartbeat), out,
                            {**(context or {}),
                             "catalog_entry": catalog_item(catalog, catalog_platform(action), action.get("item_id") or ""),
                             "catalog": catalog, "heartbeat": heartbeat})
        writes = [step for step in out["steps"] if step.get("execute") and not step.get("aside")]
        outcome = worst(step.get("outcome") for step in writes) if writes else "NOT_RUN"
        done = {step["name"] for step in out["steps"] if step.get("outcome") in _DONE}
        incomplete = out.pop("incomplete", False)
        if outcome in _DONE:
            if incomplete or any(name not in done for name in approved["steps"]):
                outcome = "PARTIAL"
            elif (ACTIONS[action["action"]]["link"]
                  and not check_link(out["created"].get("link", ""), platform)):
                outcome = "PARTIAL"
                out["problems"].append("平台上做好了，但没拿到能发给达人的链接")
            else:
                outcome = VERIFIED
        out["outcome"] = outcome
    except Exception as e:                       # a bug here: what the CLI did is not known
        out["outcome"] = "INDETERMINATE"
        out["problems"].append(f"Mac 上执行出错：{_clip(e, 200)}；先到平台后台核对")
    finally:
        out["finished_at"] = time.time()
        try:
            settle(ledger, key, {"key": key, "status": "done", "action": ledger_action(action), "run": approved,
                                 "finished_at": out["finished_at"],
                                 "record": {k: v for k, v in without_code(out).items() if k != "steps"}, **kept})
        except Exception:                        # the entry stays "started" (never run again); the outcome
            pass                                 # stands: a ledger that cannot be written changes nothing done
    return out


# ── 独享款 (platforms.reserved, 2026-12-03) ───────────────────────────────
# The owner: 「老板说这个帽子暂时给一个达人独享了，让我们不要给其他达人放出来」.  config.json's ``platforms.reserved`` lists
# such styles, each ``{"codes": [SKU-code prefixes], "items": [platform product ids], "only": [her 抖音号 / 抖音 UID /
# 小红书号], "note": "one line for the operator"}``; ``only`` empty: nobody may have it yet.  A sample order, a 专属佣金, a
# 专属链接 or a 口令 that would give such a style to a creator none of whose platform ids is in ``only`` is blocked in its
# preview (a step of its own, RESERVED_STEP: never approvable) and not run (``execute``: checked again right before
# anything is written; NOT_RUN, the ledger key not taken).  The creator in ``only``: not a byte changes for her.  The
# problem line names the code or the product, never a creator's id.  Missing, empty or []: nothing of this happens.

RESERVED_ACTIONS = ("jst.sample_order", "dy.designated_commission", "dy.channel_goods", "xhs.direct_plan",
                    "wx.designated_commission", "wx.exclusive_price")
RESERVED_EARLY = ("dy.designated_commission", "dy.channel_goods", "xhs.direct_plan",     # checked before any command
                  "wx.designated_commission", "wx.exclusive_price")
RESERVED_STEP = "reserved"
RESERVED_LABEL = "独享款（这台电脑 config.json 的 platforms.reserved）"
RESERVED_NOTE_MAX = 60
RESERVED_KEYS = ("codes", "items", "only", "note")
_RESERVED_CODE = re.compile(r"^[0-9A-Z][0-9A-Z_-]{7,63}$")      # a SKU-code prefix (upper case): 8–64, a style's at least


def reserved_of(raw) -> tuple:
    """``(entries, problems)`` of config.json's ``platforms.reserved``.  Each entry usable as ``{"codes": [prefix, upper
    case], "items": [product id, lower case], "only": [platform id, lower case], "note": "…"}``; ``problems`` one line
    for each entry not used, naming its place and the kind of mistake, never a value of it (not an object, a list that
    is not one, a code that is no SKU-code prefix, an item that is no product id, no code and no item, an id in ``only``
    that is no platform id, a note that is not one line of RESERVED_NOTE_MAX characters).  ``None``, ``""``, ``[]``,
    ``{}``: ``([], [])`` (off)."""
    if raw is None or (isinstance(raw, (str, list, dict)) and not raw):
        return [], []
    if not isinstance(raw, list):
        return [], ["platforms.reserved is not a list ([{codes, items, only, note}, …]): not used, no style is reserved"]
    entries, problems = [], []
    for n, value in enumerate(raw):
        entry, why = _reserved_entry(value)
        if why:
            problems.append(f"platforms.reserved[{n}]: {why}: this entry is not used (its style is not reserved)")
            continue
        if isinstance(value, dict) and set(value) - set(RESERVED_KEYS):
            problems.append(f"platforms.reserved[{n}]: a key other than {', '.join(RESERVED_KEYS)} is left out "
                            "(the entry is used)")
        entries.append(entry)
    return entries, problems


def _reserved_entry(value) -> tuple:
    """``(entry, "")`` of one ``platforms.reserved`` entry, or ``(None, why)``."""
    if not isinstance(value, dict):
        return None, "not an object"
    out: dict = {}
    for key in ("codes", "items", "only"):
        given = value.get(key)
        if given is None:
            out[key] = []
            continue
        if not isinstance(given, list):
            return None, f"{key} is not a list"
        texts = []
        for one in given:
            text = str(one).strip() if isinstance(one, (str, int)) and not isinstance(one, bool) else ""
            if key == "codes":
                text = text.upper()
                if not (isinstance(one, str) and _RESERVED_CODE.match(text)):
                    return None, "a code is no SKU-code prefix (8 to 64 letters, digits, - or _; a style's code at least)"
            elif key == "items":
                if not (_DIGITS.match(text) or _XHS_ID.match(text)):
                    return None, "an item is no platform product id (抖店: digits; 小红书: 24 letters and digits)"
                text = text.lower()
            else:
                if not _CREATOR_NO.match(text):
                    return None, "an id in only is no platform id (抖音号, 抖音 UID or 小红书号)"
                text = text.lower()
            if text not in texts:
                texts.append(text)
        out[key] = texts
    if not out["codes"] and not out["items"]:
        return None, "no code and no item"
    note = value.get("note")
    if note is None:
        note = ""
    if not isinstance(note, str) or len(note.strip()) > RESERVED_NOTE_MAX or _CONTROL.search(note.strip()) \
            or " " in note or " " in note:
        return None, f"note is not one line of {RESERVED_NOTE_MAX} characters at most"
    out["note"] = note.strip()
    return out, ""


def _ids_of(values) -> set:
    """Her platform ids as ``only`` holds them (strings, lower case)."""
    out = set()
    for value in values or ():
        if isinstance(value, (str, int)) and not isinstance(value, bool):
            text = str(value).strip().lower()
            if text:
                out.add(text)
    return out


def _sku_codes(catalog, platform: str, item_id) -> dict:
    """``{sku id: its 商品编码 (upper case)}`` of a catalogue product ("" for a SKU without one)."""
    item = catalog_item(catalog, platform, str(item_id)) or {}
    return {str(s.get("id")): str(s.get("code") or "").strip().upper()
            for s in item.get("skus") or [] if isinstance(s, dict)}


def _reserved_kind(entry: dict) -> str:
    """How an entry is said to the operator: kept for another creator, or for nobody yet; its note."""
    kind = "留给别的达人的独享款" if entry["only"] else "暂时不放出来的独享款"
    return kind + (f"（{entry['note']}）" if entry["note"] else "")


def _said(label: str) -> str:
    """「<label> 是」: a space after an ASCII end (a code, an id), none after 「）」."""
    return f"{label} 是" if label[-1:].isascii() else f"{label}是"


def reserved_problem(action: dict, cfg: dict, catalog, *, ids=(), codes=(), items=None) -> str:
    """The problem line of an action that would give a reserved style to a creator it is not kept for ("" for none):
    ``jst.sample_order`` by each SKU's code (the catalogue's, and ``codes``: 聚水潭's of the preview) or its product, her
    ids the action's and ``ids`` (聚水潭's resolution); a 专属佣金 / 专属链接 / 计划 by its product (``items``: a 口令's,
    the products of her plan) or any catalogue SKU code of it, her ids the action's and ``ids`` (her 抖音号 the job
    knows).  RESERVED_ACTIONS only; nothing without ``cfg["reserved"]``."""
    entries = cfg.get("reserved") or []
    name = action.get("action")
    if not entries or name not in RESERVED_ACTIONS:
        return ""
    if name == "jst.sample_order":
        mine = _ids_of([action.get("creator_uid"), action.get("creator_account"), *ids])
        skus = []
        for item in action.get("items") or [{"item_id": action.get("item_id"), "skus": action.get("skus") or []}]:
            if action.get("shop") == "erp":
                skus.append((item["code"], ""))
                continue
            known = _sku_codes(catalog, action.get("shop") or "", item.get("item_id"))
            skus += [(known.get(str(s.get("sku_id")), ""), str(item.get("item_id"))) for s in item.get("skus") or []]
        skus += [(str(c).strip().upper(), "") for c in codes if str(c).strip()]
        hits, held = [], []
        for entry in entries:
            if mine & set(entry["only"]):
                continue
            labels = []
            for code, item_id in skus:
                label = (code if code and any(code.startswith(p) for p in entry["codes"])
                         else f"商品 {item_id}" if item_id and item_id.lower() in entry["items"] else "")
                if label and label not in labels and label not in held:
                    labels.append(label)
            if labels:
                held += labels
                hits.append(_said("、".join(labels)) + _reserved_kind(entry))
        return ("；".join(hits) + f"，不能寄给她：寄样单把{'这几顶' if len(held) > 1 else '这顶'}去掉再建"
                if hits else "")
    platform = "xhs" if name == "xhs.direct_plan" else "wx" if name in WX_ACTIONS else "dy"
    mine = _ids_of([action.get("creator_platform_id"), *ids])
    products = [str(i) for i in (items if items is not None else wx_items(action) if name in WX_ACTIONS
                                 else [action.get("item_id")]) if i]
    hits = []
    for entry in entries:
        if mine & set(entry["only"]):
            continue
        labels = []
        for item_id in dict.fromkeys(products):
            matched = list(dict.fromkeys(p for code in _sku_codes(catalog, platform, item_id).values() if code
                                         for p in entry["codes"] if code.startswith(p)))
            if matched or item_id.lower() in entry["items"]:
                labels.append(f"商品 {item_id}" + (f"（{'、'.join(matched)}）" if matched else ""))
        if labels:
            hits.append(_said("、".join(labels)) + _reserved_kind(entry))
    return "；".join(hits) + "，不能给她：这一份不发" if hits else ""


def _reserved_step(line: str) -> dict:
    """The preview's step of a reserved style: no command, blocked (``preview`` makes the verdict of it)."""
    return {"name": RESERVED_STEP, "label": RESERVED_LABEL, "execute": False, "command": "", "exit_code": None,
            "seconds": 0, "verdict": "blocked", "outcome": "", "problems": [line], "facts": [], "raw": ""}


def _jst_found(data) -> tuple:
    """``(ids, codes)`` of a ``jst sample-create`` answer: the creator 聚水潭 resolved (her 抖音号 / 小红书号, her UID) and
    the 商品编码 of each SKU of the order."""
    if not isinstance(data, dict):
        return [], []
    daren = data.get("daren") if isinstance(data.get("daren"), dict) else {}
    ids = [daren.get(k) for k in ("platformNo", "platformUid", "referrerId") if daren.get(k)]
    codes = [str(k.get("itemCode") or "") for g in data.get("goods") or [] if isinstance(g, dict)
             for k in g.get("skus") or [] if isinstance(k, dict) and k.get("itemCode")]
    return ids, codes


def _reserved_run(action: dict, approved: dict, cfg: dict, catalog, context: Optional[dict], run_one) -> str:
    """``execute``'s check of an approval (``reserved_problem`` as it stands now), "" when it may run.  A sample order
    whose SKUs' codes are not all in the catalogue, or that only 聚水潭's resolution of the creator could let through,
    is read once without --execute (`jst sample-create`, as its preview) for them; a read that does not come back while
    a code is unknown or the order is held: held (``RESERVED_UNREAD``)."""
    name = action["action"]
    if name not in RESERVED_ACTIONS:
        return ""
    if name != "jst.sample_order":
        items = [i["item_id"] for i in approved.get("items") or []] if system_items(action) else None
        return reserved_problem(action, cfg, catalog, ids=(context or {}).get("douyin_ids") or (), items=items)
    line = reserved_problem(action, cfg, catalog)
    unknown = action["shop"] != "erp" and any(not _sku_codes(catalog, action["shop"], item["item_id"]).get(sku["sku_id"])
                  for item in action.get("items") or [] for sku in item["skus"])
    if not line and not unknown:
        return ""
    if line and not unknown and not any(entry["only"] for entry in cfg["reserved"]):
        return line                          # (kept from everybody: who 聚水潭 finds her to be changes nothing)
    try:
        spec = _jst_spec(action, cfg, catalog, execute=False)
    except ActionError:
        return line                          # (the run stops at the same check, saying so: nothing is written)
    run = _jst_run(cfg, spec, run_one, execute=False)
    data = parse_json(run.stdout)
    ids, codes = _jst_found(data)
    if unknown and not codes:
        return line or RESERVED_UNREAD.format(why=_exit_problem(run) if run.exit_code or run.error or run.stopped
                                              else "答复里没有商品编码")
    return reserved_problem(action, cfg, catalog, ids=ids, codes=codes)


RESERVED_UNREAD = "核对不了这张寄样单里有没有独享款（商品目录里没有它的商品编码，聚水潭也没读出来：{why}）"


def reserved_hat(cfg: dict, *, code: str = "", style: str = "", item_id: str = "", ids=()) -> str:
    """「做事」's line for one hat of the order it prepares (``task_stage.prepare``'s ``reserved``): 「<编码> 是独享款
    （<note>），不能寄给她」 when the hat (its code, its style when it has no code yet, its product) is reserved for a
    creator none of ``ids`` is; "" otherwise."""
    mine = _ids_of(ids)
    code, style = str(code or "").strip().upper(), str(style or "").strip().upper()
    for entry in cfg.get("reserved") or []:
        if mine & set(entry["only"]):
            continue
        if ((code and any(code.startswith(p) for p in entry["codes"]))
                or (not code and style and any(style.startswith(p) for p in entry["codes"]))
                or (item_id and str(item_id).lower() in entry["items"])):
            return f"{code or style} 是独享款" + (f"（{entry['note']}）" if entry["note"] else "") + "，不能寄给她"
    return ""


def reserved_styles(entries: list, ids, catalog) -> list:
    """The styles of ``entries`` none of ``ids`` may have, as the draft prompt names them (the worker's
    ``reserved_line``): each prefix 「A7…（<title>）」, each product 「商品 …（<title>）」; a title the catalogue has (one
    with 「专属」 in it never: it may name a creator), cut to 30 characters."""
    mine = _ids_of(ids)
    out: list = []

    def title(found) -> str:
        names = [str(i.get("title") or "").strip() for i in found if isinstance(i, dict)]
        name = next((n for n in names if n and "专属" not in n), "")
        return _clip(" ".join(name.split()), 30) if name else ""

    every = [i for p in CATALOG_PLATFORMS for i in (((catalog or {}).get("platforms") or {}).get(p) or {}).get("items") or []
             if isinstance(i, dict)]
    for entry in entries or []:
        if mine & set(entry["only"]):
            continue
        for prefix in entry["codes"]:
            found = [i for i in every if any(str(s.get("code") or "").strip().upper().startswith(prefix)
                                             for s in i.get("skus") or [] if isinstance(s, dict))]
            name = title(found)
            said = f"{prefix}（{name}）" if name else prefix
            if said not in out:
                out.append(said)
        for item_id in entry["items"]:
            name = title([i for i in every if str(i.get("id") or "").lower() == item_id])
            said = f"商品 {item_id}（{name}）" if name else f"商品 {item_id}"
            if said not in out:
                out.append(said)
    return out


# ── the bot's side: what comes back from the Mac, checked ─────────────────

_STEP_KEYS = ("name", "label", "execute", "command", "exit_code", "seconds", "verdict", "outcome")


def _texts(value, limit: int, count: int) -> list:
    return [_clip(v, limit) for v in (value if isinstance(value, list) else [])[:count] if isinstance(v, (str, int, float))]


def _facts(value, count: int = 40) -> list:
    out = []
    for item in (value if isinstance(value, list) else [])[:count]:
        if isinstance(item, dict) and "label" in item:
            out.append(_fact(item.get("label", ""), item.get("value", "")))
    return out


def _steps(value) -> list:
    out = []
    for item in (value if isinstance(value, list) else [])[:8]:
        if not isinstance(item, dict):
            continue
        step = {k: item.get(k) for k in _STEP_KEYS}
        step["name"], step["label"] = _clip(step["name"], 30), _clip(step["label"], 60)
        step["command"] = _clip(step["command"], 1000)
        step["execute"] = bool(step["execute"])
        step["exit_code"] = step["exit_code"] if isinstance(step["exit_code"], int) else None
        step["seconds"] = step["seconds"] if isinstance(step["seconds"], (int, float)) else None
        step["verdict"] = step["verdict"] if step["verdict"] in VERDICTS or step["verdict"] == "needs_promotion" else ""
        step["outcome"] = step["outcome"] if step["outcome"] in OUTCOMES else ""
        step["problems"] = _texts(item.get("problems"), 500, 20)
        step["facts"] = _facts(item.get("facts"))
        raw = item.get("raw")
        step["raw"] = (raw if len(raw) <= MAX_RAW_CHARS + 40 else raw[:MAX_RAW_CHARS]) if isinstance(raw, str) else ""
        out.append(step)
    return out


def check_block(block, families=None) -> dict:
    """The Mac's preview of an action (a draft's ``platform``), checked and cut to size.
    ``ActionError`` when it is not one; ``ActionRefused`` (its ``code`` the check's) when its
    action does not pass ``check_action`` (the form, ``FORM_LIMITS``), or a ready 专属链接 carries no agreement
    (``old_worker``: a Mac worker from before 2026-11-09 previews without one; the reply stays, the action goes)."""
    if not isinstance(block, dict) or block.get("verdict") not in VERDICTS:
        raise _err("bad_block", "平台预览的格式不对")
    action = None
    if block.get("action") is not None:
        try:
            action = check_action(block["action"], limits=FORM_LIMITS, families=families)
        except ActionError as e:
            raise ActionRefused(e.code, str(e)) from None
    verdict = block["verdict"]
    if action is None and verdict == "ready":
        raise _err("bad_block", "预览说可以执行，却没有动作")
    plan = {}
    if verdict == "ready":
        run = block.get("run")
        if action["action"] == "dy.channel_goods" and not (isinstance(run, dict) and run.get("skus")):
            raise ActionRefused("old_worker", "Mac 的 worker 比机器人旧：专属链接的预览里没有约定（每个 SKU 的渠道价和库存），"
                                              "更新 Mac 以后再起草")
        plan = check_plan(action, run)
    catalog = block.get("catalog") if isinstance(block.get("catalog"), dict) else {}
    synced = catalog.get("synced_at")
    covered = covered_of(block.get("covered"), action) if verdict == "blocked" and action else None
    return {
        **({"covered": covered} if covered is not None else {}),
        "version": 1, "action": action,
        "requested": _requested(block.get("requested")) if block.get("requested") is not None else None,
        "verdict": verdict, "problems": _texts(block.get("problems"), 500, 20), "facts": _facts(block.get("facts")),
        "steps": _steps(block.get("steps")), "run": plan,
        "catalog": {"synced_at": synced if isinstance(synced, (int, float)) else None,
                    "title": _clip(catalog.get("title", ""), 120)} if catalog else None,
        "previewed_at": block["previewed_at"] if isinstance(block.get("previewed_at"), (int, float)) else None,
    }


def unpreviewed_block(raw) -> dict:
    """A draft that names an action the Mac did not preview: shown, never executable."""
    try:
        action = check_action(raw, limits=FORM_LIMITS)
    except ActionError:
        action = None
    block = _new_block(raw, action)
    block["requested"] = _requested(raw)
    block["verdict"] = "unavailable"
    block["problems"].append("Mac 没有预览这个平台动作（worker 太旧，或者那台 Mac 没配置平台命令行），不能执行")
    return block


def check_record(value) -> dict:
    """The Mac's record of an execution, checked: ``outcome`` one of ``OUTCOMES``, the link
    one the platform made (``check_link``)."""
    if not isinstance(value, dict) or value.get("op") != "platform_execute" or value.get("outcome") not in OUTCOMES:
        raise _err("bad_record", "执行结果的格式不对")
    created_in = value.get("created") if isinstance(value.get("created"), dict) else {}
    created = {}
    for key in ("channel_id", "group_id", "task_id", "item_id", "campaign_id", "plan_name", "review"):
        if created_in.get(key) not in (None, ""):
            created[key] = _clip(created_in[key], 200)
    if _ORDER_NO.match(str(created_in.get("sample_order_no") or "")):
        created["sample_order_no"] = str(created_in["sample_order_no"])
    if _DIGITS.match(str(created_in.get("creator_uid") or "")):
        created["creator_uid"] = str(created_in["creator_uid"])
    if creator_account_ok(created_in.get("creator_account")):
        created["creator_account"] = str(created_in["creator_account"]).strip()
    if _INVITE_CODE.match(str(created_in.get("invite_code") or "")):          # 口令 (xhs.direct_plan's items_from)
        created["invite_code"] = str(created_in["invite_code"])
    if re.fullmatch(r"[1-9]\d{0,2}", str(created_in.get("item_count") or "")):
        created["item_count"] = str(created_in["item_count"])
    if _LIVE_PRICE.match(str(created_in.get("live_price") or "")):           # {直播价}: read back from her coupon
        created["live_price"] = str(created_in["live_price"])
    said = _clip(_CONTROL.sub(" ", str(created_in.get("campaign_apply") or "")).strip(), CAMPAIGN_SAID_MAX)
    if said:                                                               # 大促报名 (2026-12-16): what it came to
        created["campaign_apply"] = said
    if isinstance(created_in.get("strategy_ids"), list):
        created["strategy_ids"] = [_clip(s, 40) for s in created_in["strategy_ids"][:10]]
    returns = [n.strip() for n in str(created_in.get("return_order_no") or "").split("、")]     # 退样单
    returns = [n for n in returns if _RETURN_NO.match(n)][:RETURN_WAYBILLS_MAX]
    if returns:
        created["return_order_no"] = "、".join(returns)
    status = _clip(_CONTROL.sub("", str(created_in.get("return_status") or "")), 20)
    if status and returns:
        created["return_status"] = status
    links = [line.strip() for line in str(created_in.get("wx_links") or "").split("\n") if line.strip()]
    if links and len(links) <= WX_MAX_ITEMS and all(_WX_LINK_LINE.match(line) for line in links):
        created["wx_links"] = "\n".join(links)                           # {带货链接} (微信小店, 2026-12-09)
    link = str(created_in.get("link") or "")
    if link:
        platform = next((p for p in _LINK_HOSTS if check_link(link, p)), "")
        if platform:
            created["link"] = check_link(link, platform)
    outcome = value["outcome"]
    out = {"version": 1, "op": "platform_execute", "outcome": outcome, "key": _clip(value.get("key", ""), 40),
           "problems": _texts(value.get("problems"), 500, 20), "facts": _facts(value.get("facts")),
           "steps": _steps(value.get("steps")), "created": created,
           "finished_at": value["finished_at"] if isinstance(value.get("finished_at"), (int, float)) else None}
    covered = covered_of(value.get("covered")) if outcome == "NOT_RUN" else None
    if covered is not None:                     # not run: the invite card had opened it (_execute_dy)
        out["covered"] = covered
    return out


# ── the catalogue: what each platform has on sale (read-only commands) ────

CATALOG_TIMEOUT_SEC = 600
MAX_CATALOG_ITEMS = 2000
_ERP_CODE = re.compile(r"^[0-9A-Za-z][0-9A-Za-z_-]{2,63}$")    # 聚水潭商品编码


def _yuan(value, fen: bool) -> str:
    """A price as yuan text ("19.90"); ``fen``: the platform's number is in fen."""
    if value in (None, "") or isinstance(value, bool):
        return ""
    try:
        number = Decimal(str(value).strip())
    except InvalidOperation:
        return ""
    if fen:
        number = number / 100
    return format(number.quantize(Decimal("0.01")), "f")


def _catalog_run(cfg: dict, platform: str, words: list, progress) -> tuple:
    argv = [cfg["node"], CLI_FILES[platform], *words]
    run = run_cli(argv, cfg["dirs"][platform], timeout=CATALOG_TIMEOUT_SEC, env=cli_env(cfg), interruptible=True)
    if progress:
        progress(f"{platform}: {_masked(run.command())} -> 退出码 {run.exit_code}（{run.seconds}s）")
    data = parse_json(run.stdout)
    if run.exit_code != 0 or data is None:
        raise RuntimeError(_exit_problem(run) if run.exit_code else "命令没有输出 JSON")
    return run, data


# 抖店商品的链接：抖店接口自己给的「复制链接」（商品列表答复里的 product_url_for_copy，见 douyin-engineering-evidence
# 的 api-fxg-products.json）就是这个样子，只换商品 ID；2026-10-31 用三款主推试过都能打开。起草的 Claude 要发链接时
# 只照抄 kb/products.md「链接」那一格，不自己拼。
DY_PRODUCT_LINK = "https://haohuo.jinritemai.com/ecommerce/trade/detail/index.html?id={id}&origin_type=604"


def product_link(platform: str, item: dict) -> str:
    """The product's link for the catalogue (抖店 only: ``DY_PRODUCT_LINK``); "" where none is known."""
    pid = str((item or {}).get("id") or "")
    return DY_PRODUCT_LINK.format(id=pid) if platform == "dy" and _DIGITS.match(pid) else ""


def _sync_dy(cfg: dict, progress) -> dict:
    shop = [f"--expect-shop-id={cfg['dy_expect_shop_id']}"] if cfg.get("dy_expect_shop_id") else []
    _, data = _catalog_run(cfg, "dy", ["fxg", "products", "--page-size=100", *shop], progress)
    items, notes = [], []
    for row in _rows(data, "rows")[:MAX_CATALOG_ITEMS]:
        pid = str(row.get("productId") or "")
        if not _DIGITS.match(pid):
            continue
        items.append({"id": pid, "title": _clip(row.get("name") or "", 120),
                      "price": _yuan(row.get("discountPrice") or row.get("priceLower"), fen=True), "skus": []})
        items[-1]["link"] = product_link("dy", items[-1])
        image = image_url("dy", row.get("img"))              # 主图（douyin-engineering 2026-10-28 起输出 img）
        if image:
            items[-1]["image"] = image
    if not data.get("complete", True):
        notes.append("抖店商品列表没读完整（页数上限等），目录里可能少了商品")
    by_id = {item["id"]: item for item in items}
    ids = list(by_id)
    for start in range(0, len(ids), 20):
        batch = ids[start:start + 20]
        try:
            # --raw：精简输出里没有 SKU 的商家编码（spec_prices[].code，就是聚水潭的商品编码，10-26 对过），
            # 所以读原始数据自己取 id、规格名（sell_properties 的 value_name 用 / 连起来，同精简输出）、价格（分）
            _, prices = _catalog_run(cfg, "dy", ["fxg", "sku-prices", "--raw", "--product-id=" + ",".join(batch), *shop],
                                     progress)
        except RuntimeError as e:
            notes.append(f"SKU 价格没读到（{_clip(e, 120)}）：这些商品在目录里没有 SKU")
            break
        for row in _rows(prices, "rows"):
            item = by_id.get(str(row.get("productId") or ""))
            if item is None:
                continue
            data = row.get("data") if isinstance(row.get("data"), dict) else {}
            for sku in data.get("spec_prices") or []:
                if not (isinstance(sku, dict) and _DIGITS.match(str(sku.get("id") or ""))):
                    continue
                props = sku.get("sell_properties") if isinstance(sku.get("sell_properties"), list) else []
                name = "/".join(str(p.get("value_name") or "") for p in props if isinstance(p, dict))
                entry_sku = {"id": str(sku["id"]), "name": _clip(name, 60), "price": _yuan(sku.get("price"), fen=True)}
                if _ERP_CODE.match(str(sku.get("code") or "")):
                    entry_sku["code"] = str(sku["code"])
                item["skus"].append(entry_sku)
    return {"items": items, "notes": notes, "complete": bool(data.get("complete", True))}


def sync_catalog(cfg: dict, wanted: list, *, previous: Optional[dict] = None, progress=None) -> dict:
    """Read every wanted platform's on-sale products (and SKUs, prices) with its read-only
    commands.  A platform that fails keeps its previous list, marked ``stale``."""
    old = ((previous or {}).get("platforms") or {}) if isinstance(previous, dict) else {}
    out = {"version": 1, "synced_at": time.time(), "platforms": {}}
    for platform in CATALOG_PLATFORMS:
        if platform not in wanted or platform not in cfg.get("dirs", {}):
            if isinstance(old.get(platform), dict):
                out["platforms"][platform] = old[platform]
            continue
        try:
            part = _SYNCS[platform](cfg, progress)
            part.update(ok=True, error="", synced_at=time.time(), stale=False)
        except Exception as e:
            kept = old.get(platform) if isinstance(old.get(platform), dict) else {}
            part = {"items": kept.get("items") or [], "notes": kept.get("notes") or [], "ok": False,
                    "error": _clip(e, 300), "synced_at": kept.get("synced_at"), "stale": bool(kept.get("items")),
                    "complete": False}
        out["platforms"][platform] = part
    return out


def _cell(text) -> str:
    return _clip(text, 120).replace("|", "｜")


def catalog_markdown(catalog: dict) -> str:
    """kb/products.md: the catalogue for the drafting Claude (ids are only to be taken from here)."""
    when = time.strftime("%Y-%m-%d %H:%M", time.localtime(catalog.get("synced_at") or time.time()))
    lines = ["# 在售商品目录（自动生成，不要手改）", "",
             f"同步时间：{when}（Mac 上运行 `python3 tools/claude_relay/worker.py --sync-products` 生成）。",
             "起草平台动作（platform_action）时，商品 ID 和 SKU ID 只能从这张表里取；价格是目录里的售价（元），"
             "专属价、佣金按 kb/ 里的合作规则定。SKU 后面的「编码」是聚水潭的商品编码（有的平台才有）。"
             "「款式图」是这款的主图（平台上的第一张），要发给达人看就把这个路径写进 attachments_to_send。"
             "「链接」是这款的商品页链接（抖店「复制链接」给的那种），达人要链接就照抄这一格，不要自己拼、不要编；"
             "写着「—」的没有链接，回复里说「链接我马上发您」，needs_attention 设为 true，请运营补发。", ""]
    for platform in CATALOG_PLATFORMS:
        name = PLATFORMS[platform]
        part = (catalog.get("platforms") or {}).get(platform)
        if not isinstance(part, dict):
            continue
        items = part.get("items") or []
        lines += [f"## {name}（{platform}）— {len(items)} 个商品", ""]
        if not part.get("ok"):
            lines += [f"这次没读成：{part.get('error')}" + ("（下面是上一次同步的）" if part.get("stale") else ""), ""]
        for note in part.get("notes") or []:
            lines.append(f"- {note}")
        if part.get("notes"):
            lines.append("")
        if items:
            lines += ["| 商品 ID | 标题 | 售价（元） | SKU（ID：规格 售价） | 款式图 | 链接 |", "|---|---|---|---|---|---|"]
            for item in items:
                skus = "；".join((f"{s.get('id')}：{_cell(s.get('name') or '')} {s.get('price') or ''}".strip()
                                 + (f" 编码 {s['code']}" if s.get("code") else ""))
                                for s in item.get("skus") or [])
                # (a catalogue synced before the links were kept still gets them: the link is the product id's)
                lines.append(f"| {item.get('id')} | {_cell(item.get('title') or '')} | {item.get('price') or ''} | {skus} |"
                             f" {item.get('image_file') or '—'} | {product_link(platform, item) or '—'} |")
            lines.append("")
    return "\n".join(lines).rstrip() + "\n"


def write_catalog(workspace, catalog: dict) -> list:
    """Write kb/products.json and kb/products.md (each atomically); returns the two paths."""
    paths = []
    for rel, text in ((CATALOG_JSON, json.dumps(catalog, ensure_ascii=False, indent=1)),
                      (CATALOG_MD, catalog_markdown(catalog))):
        path = Path(workspace) / rel
        part = path.with_name(path.name + ".part")
        part.write_text(text, encoding="utf-8")
        os.replace(str(part), str(path))
        paths.append(path)
    return paths


# ── 款式图：目录里每款的主图，下载到 assets/products/ ─────────────────────
# 起草的 Claude 没有命令行也不能上网：图由 --sync-products 在它之外下好，它只在 attachments_to_send 里
# 写 kb/products.md 给的路径。只下平台自己图片 CDN 上的地址（不带登录态就能下，2026-10-28 两家各试过）。

IMAGE_DIR = "assets/products"
# 微信小店（2026-12-07）：只放真实见过的那一个主机（600 款的主图全在它上面，地址不带签名参数）。页面代码认的别的平台图片
# 主机（store.mp.video.tencent-cloud.com、snsdy.tc.qq.com、smallstore.video.qq.com）没真实见过，不放。按主机名的结尾认：
# 以它结尾的主机都在 wxapp.tc.qq.com 下面。不带登录态能不能下还没真实试过：下不成的这款没有图，notes 里记一句。
IMAGE_HOSTS = {"dy": (".ecombdimg.com",), "xhs": (".xiaohongshu.com",), "wx": ("wst.wxapp.tc.qq.com",)}
IMAGE_MAX_BYTES = 10 * 1024 * 1024
IMAGE_TIMEOUT_SEC = 20
_IMAGE_FILE = re.compile(r"^(?:dy|xhs|tb|wx)-[0-9A-Za-z]{1,40}\.(?:jpg|png|webp)$")


def image_url(platform: str, raw) -> str:
    """平台给的主图地址，只认这家平台的图片 CDN（http 换成 https）；别的一律不要（""）。"""
    from urllib.parse import urlsplit
    text = str(raw or "").strip()
    try:
        parts = urlsplit(text)
    except ValueError:
        return ""
    host = (parts.hostname or "").lower()
    if parts.scheme not in ("http", "https") or not host or _CONTROL.search(text) or len(text) > 500:
        return ""
    if not any(host.endswith(suffix) for suffix in IMAGE_HOSTS.get(platform, ())):
        return ""
    return "https://" + text.split("://", 1)[1]


def _image_kind(data: bytes) -> str:
    """文件头认出来的图片格式（jpg / png / webp），认不出 ""。"""
    if data[:3] == b"\xff\xd8\xff":
        return "jpg"
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return "png"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "webp"
    return ""


def fetch_image(url: str, platform: str) -> bytes:
    """下一张图（不走系统代理：平台的 CDN 在国内，直连；跳转到别的主机也不要）。出错抛 RuntimeError。"""
    import urllib.request
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    try:
        with opener.open(urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"}),
                         timeout=IMAGE_TIMEOUT_SEC) as answer:
            if not image_url(platform, answer.geturl()):
                raise RuntimeError("跳到了平台图片 CDN 以外的地址")
            data = answer.read(IMAGE_MAX_BYTES + 1)
    except OSError as e:
        raise RuntimeError(f"下载不了：{_clip(e, 120)}") from None
    if len(data) > IMAGE_MAX_BYTES:
        raise RuntimeError(f"超过 {IMAGE_MAX_BYTES // (1024 * 1024)} MB")
    return data


def fetch_images(workspace, catalog: dict, *, previous: Optional[dict] = None, fetch=None, progress=None) -> dict:
    """把目录里每款的主图下到 assets/products/<平台>-<商品 ID>.<格式>，路径记进 item["image_file"]。
    地址和上次一样、文件还在的不再下；下不成的这款没有图（这一节的 notes 里记一句）；目录里已经没有的款，
    它的图删掉（只删这里按规矩命名的文件）。返回 {"fetched", "kept", "failed", "removed"} 的个数。"""
    fetch = fetch or fetch_image
    root = Path(workspace)
    folder = root / IMAGE_DIR
    folder.mkdir(parents=True, exist_ok=True)
    before = {}
    for platform, part in (((previous or {}).get("platforms") or {}) if isinstance(previous, dict) else {}).items():
        for item in (part.get("items") or []) if isinstance(part, dict) else []:
            if isinstance(item, dict) and item.get("image_file"):
                before[(platform, str(item.get("id")))] = (item.get("image"), item["image_file"])
    counts = {"fetched": 0, "kept": 0, "failed": 0, "removed": 0}
    wanted = set()
    for platform, part in (catalog.get("platforms") or {}).items():
        if not isinstance(part, dict):
            continue
        failed = 0
        for item in part.get("items") or []:
            if not isinstance(item, dict):
                continue
            item.pop("image_file", None)
            url = image_url(platform, item.get("image"))
            if not url or not _IMAGE_FILE.match(f"{platform}-{item.get('id')}.jpg"):     # 商品 ID 拼进文件名，只收字母数字
                continue
            old = before.get((platform, str(item.get("id"))))
            if old and old[0] == url and (root / old[1]).is_file():
                item["image_file"] = old[1]
                wanted.add(Path(old[1]).name)
                counts["kept"] += 1
                continue
            try:
                data = fetch(url, platform)
                kind = _image_kind(data)
                if not kind:
                    raise RuntimeError("下来的不是图片")
            except Exception as e:
                failed += 1
                if progress:
                    progress(f"{platform} {item.get('id')} 的款式图没下成：{_clip(e, 120)}")
                if old and (root / old[1]).is_file():         # 上一张还在：先用着，下次同步再换
                    item["image_file"] = old[1]
                    wanted.add(Path(old[1]).name)
                continue
            name = f"{platform}-{item.get('id')}.{kind}"
            path = folder / name
            temp = path.with_name(path.name + ".part")
            temp.write_bytes(data)
            os.replace(str(temp), str(path))
            item["image_file"] = f"{IMAGE_DIR}/{name}"
            wanted.add(name)
            counts["fetched"] += 1
        if failed:
            part.setdefault("notes", []).append(f"{failed} 款的款式图这次没下载成（有上一张的用上一张，没有的这款没有图）")
        counts["failed"] += failed
    for path in folder.iterdir():
        if _IMAGE_FILE.match(path.name) and path.name not in wanted:
            path.unlink()
            counts["removed"] += 1
    return counts


# ── 小红书 (xiaohongshu-engineering, node bin/xhs.mjs) ──────────────────────
# direct-plan's own preview reads nothing; the page's checks (the name is free, the buyer is
# known, the account's commission minimum, the item picker) run only with --execute.  So
# its preview is the project's read-only full run, tools/dry-execute.mjs: the command
# WITH --execute through a transport that lets only reads through (the refused send
# shows as INDETERMINATE with "writes refused: 1" on stderr).  channel-item has its own
# reading preview (--read-current).

XHS_DRY_RUN = "tools/dry-execute.mjs"
XHS_STEPS = {
    "buyer": "千帆 · 按小红书号 / 昵称找买手",
    "plan": "千帆 · 定向计划（只读整条演练：读平台、做页面的检查，不发送）",
    "create": "千帆 · 建定向计划",
    "channel": "千帆 · 渠道商品（读当前表单）",
    "channel_create": "千帆 · 建渠道商品",
    # the 口令 shape (``plan_from_samples``)
    "samples": "聚水潭 · 她的小红书寄样单（只读）",
    "plans": "千帆 · 她有没有在跑的定向计划（只读，按买手 userId 对）",
    "plan_items": "千帆 · 她已有的定向计划里有哪些商品（只读）",
    "recheck": "千帆 · 建之前再看一次她有没有在跑的定向计划（只读）",
    "code": "千帆 · 读出定向计划的口令（只读，不写平台）",
    # the named shape (``plan_named``, 2026-12-03)
    "styles": "商品目录 · 点名的款各是小红书的哪个商品（只读）",
    "add_plan": "千帆 · 往她的定向计划里加商品（只读整条演练：读平台、做页面的检查，不发送）",
    "add_recheck": "千帆 · 加商品之前再看一次她的定向计划（只读）",
    "add": "千帆 · 往她的定向计划里加商品",
    # the 口令's 直播价券 (2026-11-25, ``_coupon_spec`` / ``_execute_coupons``)
    "coupon_setting": "这台电脑 · 直播价券（买手专属券）",
    "coupon_prices": "千帆 · 读每款现在的售价（只读，算直播价券）",
    "coupon_list": "千帆 · 读她已有的买手专属券（只读）",
    "coupon_read": "千帆 · 建券之前再读一次：计划里每款的券数、售价、她的券（只读）",
    "coupons": "千帆 · 给她计划里没有券的每款建买手专属券（每款一条，只发一次）",
    "coupon_check": "千帆 · 读回：计划里每款的券数、她的券（只读）",
    # 换券 (2026-12-16, ``_execute_coupon_replace``)
    "replace": "千帆 · 结束她的旧券、建新券（每张只发一次，旧券结束了才建新券）",
}
_LOGIN_CODES = ("NOT_LOGGED_IN", "SESSION_EXPIRED", "AUTH_REQUIRED")
_WALL_CODES = ("RISK_CONTROL",)


def _plan_name(value) -> str:
    text = str(value or "").strip()
    if not text or len(text) > 35 or _CONTROL.search(text) or text.startswith("-"):
        raise _err("bad_plan", "计划名不对")
    return text


def _xhs_plan_options(action: dict, plan: dict) -> list:
    """The create's options: the old shape's one product at its rate, the 口令 shape's every product of the approval
    (``plan["items"]``) in one ``--item``."""
    if (plan.get("steps") or [""])[0] == "add":   # (the named shape: her plan's lacking products, 2026-12-03)
        return ["direct-plan", "--action=item-add", f"--group-id={plan['group_id']}",
                "--item=" + ",".join(f"{i['item_id']}:{i['rate']}" for i in plan["add"])]
    items = plan["items"] if system_items(action) else [{"item_id": action["item_id"],
                                                         "rate": action["commission_rate"]}]
    return ["direct-plan", "--action=create", f"--name={plan['name']}", f"--buyer-id={plan['buyer_id']}",
            "--item=" + ",".join(f"{i['item_id']}:{i['rate']}" for i in items), "--long-term"]


def _xhs_channel_options(action: dict) -> list:
    opts = ["channel-item", "--action=create", f"--main-item={action['item_id']}"]
    if action.get("title"):
        opts.append(f"--title={action['title']}")
    if action.get("short_title"):
        opts.append(f"--short-title={action['short_title']}")
    if action.get("sku_prices"):
        opts.append("--sku-price=" + ",".join(f"{p['sku_id']}:{p['price']}" for p in action["sku_prices"]))
    opts.append("--shelf=on")
    return opts


def _code_of(data, stderr: str) -> str:
    """The error code a run stopped with (``stopped.code`` of the JSON, else the first
    ``[CODE]`` / ``[run threw] CODE`` line of stderr)."""
    stopped = data.get("stopped") if isinstance(data, dict) else None
    if isinstance(stopped, dict) and stopped.get("code"):
        return str(stopped["code"])
    for line in str(stderr or "").splitlines():
        m = re.match(r"^\[run threw\]\s+([A-Z][A-Z_]+)", line.strip()) or re.match(r"^\[([A-Z][A-Z_]+)\]", line.strip())
        if m and m.group(1) not in ("DRY", "HTTP", "READ", "WRITE", "INCOMPLETE", "PREVIEW"):
            return m.group(1)
    return ""


def _code_verdict(code: str) -> str:
    if code in _LOGIN_CODES:
        return "login"
    if code in _WALL_CODES:
        return "wall"
    return ""


def _find_buyer(cfg: dict, action: dict, run_one, block: dict,
                hint: str = "请让达人给小红书 userId") -> Optional[dict]:
    run = run_one([cfg["node"], CLI_FILES["xhs"], "direct-plans", f"--find-buyer={action['creator_platform_id']}", "--raw"],
                  "xhs", False)
    data = parse_json(run.stdout)
    rec = _step("buyer", XHS_STEPS["buyer"], run, False)
    block["steps"].append(rec)
    if run.exit_code != 0 or not isinstance(data, dict):
        rec["problems"].append(_exit_problem(run))
        rec["verdict"] = _EXIT_VERDICT.get(run.exit_code) or _code_verdict(_code_of(data, run.stderr)) or "error"
        return None
    buyers = [b for b in data.get("buyers") or [] if isinstance(b, dict)]
    if data.get("matches") == 1 and len(buyers) == 1 and _HEX24.match(str(buyers[0].get("user_id") or "")):
        buyer = buyers[0]
        rec["verdict"] = "ready"
        rec["facts"].append(_fact("买手", f"{buyer.get('nick_name')}（粉丝 {buyer.get('fan_cnt')}，笔记 {buyer.get('note_cnt')}），"
                                         f"userId {buyer['user_id']}：请核对是不是这位达人"))
        return {"id": str(buyer["user_id"]), "nick": _clip(buyer.get("nick_name") or "", 40)}
    rec["verdict"] = "blocked"
    if not buyers:
        rec["problems"].append(f"千帆没找到「{action['creator_platform_id']}」这个买手" +
                               (f"：{_clip(data.get('refusal'), 100)}" if data.get("refusal") else "") + f"；{hint}")
    else:
        names = "、".join(f"{_clip(b.get('nick_name') or '?', 20)}（粉丝 {b.get('fan_cnt')}）" for b in buyers[:5])
        rec["problems"].append(f"「{action['creator_platform_id']}」找到 {data.get('matches', len(buyers))} 个买手：{names}；"
                               f"不能确定是哪一位，{hint}")
    return None


def _preview_xhs_direct_plan(action: dict, cfg: dict, run_one, block: dict, context: dict) -> None:
    if plan_from_samples(action):                # the 口令: her products, her running plan (``_preview_sampled_plan``)
        _preview_sampled_plan(action, cfg, run_one, block, context)
        return
    if plan_named(action):                       # the named styles' 口令 (``_preview_named_plan``, 2026-12-03)
        _preview_named_plan(action, cfg, run_one, block, context)
        return
    who = action["creator_platform_id"]
    if _HEX24.match(who):
        buyer = {"id": who, "nick": ""}
    else:
        buyer = _find_buyer(cfg, action, run_one, block)
        if buyer is None:
            return
    plan = {"steps": ["create"], "buyer_id": buyer["id"], "name": _system_plan_name(context)}
    _xhs_dry_run(action, cfg, run_one, block, plan)


def _system_plan_name(context: dict) -> str:
    """The plan name the system gives when it has no nickname: 「达人合作<合作单>-<月日时分秒>」."""
    return f"达人合作{(context or {}).get('party_id') or ''}-{time.strftime('%m%d%H%M%S')}"


def _xhs_dry_run(action: dict, cfg: dict, run_one, block: dict, plan: dict) -> None:
    """The create's read-only full run (``XHS_DRY_RUN``: the page's checks, nothing sent; without the tool, the
    command's own preview) for ``plan``, a step of ``block``; the plan is what an approval runs (``block["run"]``)."""
    if not (cfg["dirs"]["xhs"] / XHS_DRY_RUN).is_file():
        run = run_one([cfg["node"], CLI_FILES["xhs"], *_xhs_plan_options(action, plan)], "xhs", False)
        rec = _step("plan", "千帆 · 定向计划（预览：这台 Mac 上没有只读演练工具，平台的检查要到执行时才做）", run, False)
        rec["verdict"] = _preview_verdict(run, parse_json(run.stdout), _rows(parse_json(run.stdout)), rec)
        block["steps"].append(rec)
        block["run"] = plan
        return
    run = run_one([cfg["node"], XHS_DRY_RUN, *_xhs_plan_options(action, plan)], "xhs", False)
    data = parse_json(run.stdout)
    rows = _rows(data)
    rec = _step("plan", XHS_STEPS["add_plan" if (plan.get("steps") or [""])[0] == "add" else "plan"], run, False)
    block["steps"].append(rec)
    refused = re.search(r"writes refused:\s*(\d+)", str(run.stderr or ""))
    code = _code_of(data, run.stderr)
    if run.error or run.stopped or not rows:
        rec["verdict"] = _code_verdict(code) or _EXIT_VERDICT.get(run.exit_code) or "error"
        rec["problems"].append(_exit_problem(run) if run.exit_code or run.error or run.stopped else "演练没有输出结果")
        return
    verdict = "ready"
    for row in rows:
        outcome = row.get("outcome")
        if outcome == "INDETERMINATE" and refused and int(refused.group(1)) >= 1:
            body = (row.get("request") or {}).get("body") if isinstance(row.get("request"), dict) else None
            for info in (body or {}).get("plan_infos") or [] if isinstance(body, dict) else []:
                if isinstance(info, dict):
                    rec["facts"].append(_fact("将写入", f"商品 {info.get('item_id')} 佣金率 {info.get('distributor_rate')}%"))
            continue
        verdict = "blocked" if outcome in ("STATE_CONFLICT", "NO_CHANGE_NEEDED") else (_code_verdict(code) or "blocked")
        if outcome == VERIFIED:
            verdict = "error"
            rec["problems"].append("只读演练居然报告写成功了：先到千帆看一眼有没有多出来的定向计划")
        rec["problems"].append(_clip(f"{outcome}：{row.get('detail') or ''}", 500))
    state = data.get("state") if isinstance(data, dict) else None
    for warning in (state or {}).get("warnings") or [] if isinstance(state, dict) else []:
        rec["facts"].append(_fact("页面提示", warning))
    window = data.get("window") if isinstance(data, dict) else None
    if isinstance(window, dict):
        rec["facts"].append(_fact("有效期", f"{window.get('start')} 起，{window.get('end')}"))
    rec["facts"].append(_fact("计划名", plan["name"]))
    rec["verdict"] = verdict
    block["run"] = plan


# ── 小红书 口令 (2026-11-20): xhs.direct_plan with ``items_from`` "samples" ───────────────────────────────────
# A creator asks for her 口令 (the invite code of a 千帆 定向计划).  The shop's way (its 22 plans read 2026-11-20): one
# long-term plan per creator holding every product she was sent, one buyer, each product at 25 %, named
# 「<买手昵称> N款 定向25%」.  The model names only her 小红书号; the preview picks the products itself, by her 聚水潭 sample
# orders (``_her_samples``: the 小红书号 on the order proves the account is hers) → their 商品编码 → the 小红书 catalogue's
# SKU code (``_sampled_products``), never by a name; then her buyer (``_find_buyer``) and whether a running plan already
# designates her (``_plan_groups``: by the buyer's user id, never by nickname): one that holds all her products makes the
# action 「send its 口令」 (run ("code",): nothing is written), one that lacks some blocks it (adding products is not done
# here).  A create is not idempotent: the execution looks once more right before it (``_execute_sampled_plan``).

PLAN_SAMPLE_PAGES = 3               # pages of `jst samples --mine` looked among (each the company's newest 100 of these)
PLAN_SAMPLES_GAP_SEC = 4.0          # before each 聚水潭 call (as SAMPLES_GAP_SEC: an answer called too fast is EMPTY)
PLAN_SAMPLES_EMPTY_SEC = 10.0       # an empty first page that cannot be true: asked once more after this
PLAN_LIVE = {1: "待开始", 2: "推广中"}   # a plan group that still runs (the CLI's GROUP_STATUS_LABELS 1, 2)
PLAN_DELETED_ITEM = 4               # an item row of a plan that was removed (the CLI's STATUS_DELETED)
PLAN_ITEMS_MAX = 80                 # products of one plan group (the CLI's ITEMS_MAX)
PLAN_NAME_MAX = 35                  # a plan name's UTF-16 units (the CLI's NAME_MAX, the page's rule)
PLAN_READ_MAX = 5                   # running plans of hers read product by product, at most
CODE_KEPT = "（口令不记）"          # the 口令 in the ledger and the Mac's platform log (``without_code``)
_INVITE_CODE = re.compile(r"^[0-9A-Za-z]{4,32}$")


def _u16(text: str) -> int:
    """A text's length as the page counts it (UTF-16 units: an emoji is 2)."""
    return len(str(text).encode("utf-16-le")) // 2


def sampled_plan_name(nick, count: int, rate, taken=(), fallback: str = "") -> str:
    """The shop's plan name 「<买手昵称> N款 定向25%」, cut to PLAN_NAME_MAX (UTF-16 units: the nickname is cut, never the
    rest); one already in ``taken`` (the shop's plan names: the CLI finds a new plan by its name, so a name in use is
    refused) gets 「 2」, 「 3」 … at its end.  ``fallback`` (the old system name) when the nickname is unusable: nothing
    left once the control characters, the spaces and a leading 「-」 go."""
    text = " ".join(_CONTROL.sub(" ", str(nick or "")).split()).lstrip("-").strip()
    tail = f" {int(count)}款 定向{rate}%"
    for n in range(1, 10):
        extra = "" if n == 1 else f" {n}"
        room = PLAN_NAME_MAX - _u16(tail + extra)
        cut, used = "", 0
        for ch in text:
            if used + _u16(ch) > room:
                break
            cut, used = cut + ch, used + _u16(ch)
        cut = cut.strip()
        if not cut:
            break
        name = f"{cut}{tail}{extra}"
        if name not in set(taken or ()):
            return name
    return fallback


def plan_samples_argv(cfg: dict, page: int = 1) -> list:
    """One page of `jst samples --mine` (``samples_mine_argv``: our sub-account's orders that wait to be sent, were sent
    or signed for, among the company's newest SAMPLES_MINE_PAGE; no --raw: no receiver; the sub-account checked)."""
    return samples_mine_argv(cfg) + ([f"--page={int(page)}"] if page > 1 else [])


def _samples_read(run: CliRun, data) -> bool:
    return (run.exit_code == 0 and not run.error and not run.stopped and isinstance(data, dict)
            and isinstance(data.get("rows"), list))


def _samples_empty(data: dict) -> bool:
    """An empty first page that cannot be true: no order of anybody's among the company's newest (draft_context's
    ``_empty``: 聚水潭 answers so when called too fast)."""
    mine = data.get("mine") if isinstance(data.get("mine"), dict) else {}
    return not data.get("rows") and not mine.get("others") and not mine.get("unknownOwner")


def _her_xhs_row(row: dict, who: str) -> bool:
    """Is this sample order hers: its creator on 小红书 (XHS: her entry's platform, else the order's) with this 小红书号
    (no case)?  Never by nickname."""
    daren = row.get("daren") if isinstance(row.get("daren"), dict) else {}
    platform = str(daren.get("platform") or row.get("platform") or "").strip().upper()
    number = str(daren.get("platformNo") or "").strip().lower()
    return platform == "XHS" and bool(number) and number == who.strip().lower()


def _shipped(row: dict) -> bool:
    """Was this sample order sent to her: 聚水潭 says SENT / SIGNED, or a package has a waybill; never one deleted
    (cancelled) or with a reject reason, nor one only made or audited (draft_context's ``confirmed_codes`` rule)."""
    status = str(row.get("status") or "").strip().upper()
    if status == "DELETED" or str(row.get("rejectReason") or "").strip():
        return False
    if status in ("SENT", "SIGNED"):
        return True
    erps = row.get("erpOrders") if isinstance(row.get("erpOrders"), list) else []
    return any(isinstance(e, dict) and _WAYBILL.match(str(e.get("logisticsNo") or "").strip()) for e in erps)


def _note_step(name: str) -> dict:
    """A step of the 口令's preview that is not one CLI run (its own command and exit code filled in as it runs)."""
    return {"name": name, "label": XHS_STEPS[name], "execute": False, "command": "", "exit_code": None, "seconds": 0.0,
            "verdict": "", "outcome": "", "problems": [], "facts": [], "raw": ""}


def _her_samples(cfg: dict, run_one, who: str, block: dict) -> Optional[list]:
    """Her 小红书 sample orders (``_her_xhs_row``) among our sub-account's newest (``plan_samples_argv``, up to
    PLAN_SAMPLE_PAGES pages, PLAN_SAMPLES_GAP_SEC before each call; an empty first page asked once more), as rows of
    `jst samples`; None when 聚水潭 could not be read (the step, appended to ``block``, says why).  The step keeps her
    orders' numbers, statuses and codes, never another creator's row."""
    step = _note_step("samples")
    block["steps"].append(step)
    if "jst" not in cfg.get("dirs", {}):
        step["verdict"] = "unavailable"
        step["problems"].append((cfg.get("missing") or {}).get("jst")
                                or "这台电脑没配聚水潭的命令行（config.json 的 platforms.jst）：查不了她的寄样单，口令请运营在千帆手动开")
        return None
    rows = _mine_rows(cfg, run_one, step)
    if rows is None:
        return None
    hers = [r for r in rows if _her_xhs_row(r, who)]
    step["raw"] = json.dumps([{"orderNo": r.get("orderNo"), "status": r.get("status"),
                               "codes": [i.get("itemCode") for i in r.get("items") or [] if isinstance(i, dict)]}
                              for r in hers][:50], ensure_ascii=False)
    step["verdict"] = "ready"
    return hers


def _mine_rows(cfg: dict, run_one, step: dict) -> Optional[list]:
    """Our sub-account's newest sample orders, as rows of `jst samples` (``plan_samples_argv``, up to PLAN_SAMPLE_PAGES
    pages, PLAN_SAMPLES_GAP_SEC before each call; an empty first page asked once more); None when 聚水潭 could not be
    read (``step`` says why: its verdict and problem).  ``step`` keeps the command (never the uid), its exit code and
    seconds; no row of it (the caller keeps what is hers)."""
    rows, seconds = [], 0.0
    for page in range(1, PLAN_SAMPLE_PAGES + 1):
        time.sleep(PLAN_SAMPLES_GAP_SEC)                   # (after whatever held the CLI lock last; between two pages)
        run = run_one(plan_samples_argv(cfg, page), "jst", False)
        data = parse_json(run.stdout)
        if page == 1 and _samples_read(run, data) and _samples_empty(data):
            seconds += run.seconds
            time.sleep(PLAN_SAMPLES_EMPTY_SEC)
            run = run_one(plan_samples_argv(cfg, page), "jst", False)
            data = parse_json(run.stdout)
        seconds += run.seconds
        step["command"] = re.sub(r"(--expect-uid=)\S+", r"\1（这台电脑配的子账号）", run.command())   # (never the uid)
        step["exit_code"], step["seconds"] = run.exit_code, round(seconds, 1)
        if not _samples_read(run, data):
            step["verdict"] = _EXIT_VERDICT.get(run.exit_code) or "error"
            failed = run.exit_code or run.error or run.stopped
            step["problems"].append("聚水潭的寄样单没读成：" + (_exit_problem(run) if failed else "命令没有输出寄样单列表"))
            return None
        if page == 1 and _samples_empty(data):
            step["verdict"] = "error"
            step["problems"].append("聚水潭给的寄样单列表是空的（可能是调得太快了）：过一会儿点「重新预览」")
            return None
        rows += [r for r in data["rows"] if isinstance(r, dict)]
        if not data.get("hasNext"):
            break
    return rows


def _code_index(catalog) -> dict:
    """The 小红书 catalogue by SKU code (kb/products.json ``platforms.xhs.items[].skus[].code``: 千帆's ERP code, which is
    聚水潭's 商品编码): CODE -> [(item, sku)]."""
    out: dict = {}
    for item in (((catalog or {}).get("platforms") or {}).get("xhs") or {}).get("items") or []:
        if not isinstance(item, dict) or not _XHS_ID.match(str(item.get("id") or "")):
            continue
        for sku in item.get("skus") or []:
            code = str(sku.get("code") or "").strip().upper() if isinstance(sku, dict) else ""
            if _ERP_CODE.match(code):
                out.setdefault(code, []).append((item, sku))
    return out


def _sampled_products(orders: list, catalog) -> tuple:
    """``(products, problems)``: every distinct 小红书 product of these orders, by each item's 商品编码 → the catalogue's
    SKU code → its item (``_code_index``), in the orders' order, ``[{"item_id", "title", "price", "image_file", "codes":
    [{"code", "colour", "order", "sku_name"}]}]``.  A row without a code, a code the catalogue does not know, a code two
    小红书 products share: a problem each (the preview stops: the operator does it by hand), never a guess."""
    index = _code_index(catalog)
    products: dict = {}
    problems: list = []

    def problem(text: str) -> None:
        if text not in problems:
            problems.append(text)

    for row in orders:
        number = str(row.get("orderNo") or "").strip()
        for it in row.get("items") if isinstance(row.get("items"), list) else []:
            if not isinstance(it, dict):
                continue
            code = str(it.get("itemCode") or "").strip().upper()
            colour = _clip(it.get("sku") or "", 30)
            if not _ERP_CODE.match(code):
                problem(f"寄样单 {number} 里有一款没有商品编码（{_clip(it.get('name') or '?', 20)}）：认不出是小红书的哪个商品")
                continue
            found = index.get(code) or []
            ids = list(dict.fromkeys(str(item["id"]) for item, _ in found))
            if not ids:
                problem(f"编码 {code}（寄样单 {number}，{colour or '颜色不知道'}）在小红书商品目录里找不到：这款可能没在小红书上架，"
                        "或者商品目录旧了（先同步商品目录）")
                continue
            if len(ids) > 1:
                problem(f"编码 {code}（寄样单 {number}）对上小红书的 {len(ids)} 个商品（{'、'.join(ids[:3])}）：不知道该放哪一个")
                continue
            item, sku = found[0]
            entry = products.setdefault(ids[0], {
                "item_id": ids[0], "title": _clip(item.get("title") or "", 80), "price": str(item.get("price") or ""),
                "image_file": str(item.get("image_file") or ""), "codes": []})
            if not any(c["code"] == code for c in entry["codes"]):
                entry["codes"].append({"code": code, "colour": colour, "order": number,
                                       "sku_name": _clip((sku or {}).get("name") or "", 30)})
    return list(products.values()), problems


def _plan_groups(cfg: dict, run_one, block: dict, name: str = "plans") -> Optional[list]:
    """Every plan group of the shop (`xhs direct-plans --all --raw`, read-only), ``[{"id", "name", "status", "buyers",
    "start", "count"}]`` (``buyers``: the designated buyers' user ids); None when the list could not be read whole (the
    step, appended to ``block`` as ``name``, says why).  --raw is what gives a group's buyers: they are matched by user
    id, never by nickname (the CLI's --buyer-nick is only partial); the step keeps no line of it (the buyers are
    third-party individuals, the rows carry every plan's 口令), only how many."""
    run = run_one([cfg["node"], CLI_FILES["xhs"], "direct-plans", "--all", "--raw"], "xhs", False)
    data = parse_json(run.stdout)
    rec = _step(name, XHS_STEPS[name], run, False)
    rec["raw"] = ""
    block["steps"].append(rec)
    if (run.exit_code != 0 or run.error or run.stopped or not isinstance(data, dict)
            or not isinstance(data.get("groups"), list)):
        rec["verdict"] = _EXIT_VERDICT.get(run.exit_code) or _code_verdict(_code_of(data, run.stderr)) or "error"
        failed = run.exit_code or run.error or run.stopped
        rec["problems"].append("定向计划列表没读成：" + (_exit_problem(run) if failed else "命令没有输出计划列表"))
        return None
    if data.get("complete") is not True:
        rec["verdict"] = "error"
        rec["problems"].append("定向计划列表没读完整：不知道她有没有在跑的计划，不建（过一会儿点「重新预览」）")
        return None
    groups = []
    for row in data["groups"]:
        status = row.get("status") if isinstance(row, dict) else None
        if not isinstance(row, dict) or not _HEX24.match(str(row.get("group_id") or "")) or not _is_int(status):
            rec["verdict"] = "error"
            rec["problems"].append("定向计划列表里有一行看不懂（没有计划 ID 或状态）：不知道她有没有在跑的计划，不建")
            return None
        buyers = row.get("distrbutor_infos")             # (the platform's spelling)
        ids = [str(b.get("user_id")) for b in buyers if isinstance(b, dict)] if isinstance(buyers, list) else None
        if status in PLAN_LIVE and ids is None:
            rec["verdict"] = "error"
            rec["problems"].append("定向计划列表里有在跑的计划没给买手名单：判断不了她有没有计划，不建")
            return None
        count = row.get("all_item_num")
        groups.append({"id": str(row["group_id"]), "name": str(row.get("name") or ""), "status": status,
                       "buyers": ids or [], "start": row.get("start_time") if _is_int(row.get("start_time")) else 0,
                       "count": count if _is_int(count) else None})
    live = sum(1 for g in groups if g["status"] in PLAN_LIVE)
    rec["raw"] = f"读到 {len(groups)} 个定向计划，在跑（推广中 / 待开始）的 {live} 个；买手名单和口令不记"
    rec["verdict"] = "ready"
    return groups


def _her_live(groups: list, buyer_id: str) -> list:
    """The running plan groups (PLAN_LIVE) that designate this buyer, the newest first."""
    return sorted((g for g in groups if g["status"] in PLAN_LIVE and buyer_id in g["buyers"]),
                  key=lambda g: -int(g["start"] or 0))


def _plan_items_read(cfg: dict, run_one, block: dict, group: dict) -> Optional[dict]:
    """One plan group's products (`xhs direct-plans --group-id …`, read-only, no --raw: neither its buyers nor its
    口令): ``{"items": {item id: rate percent text}, "rows": {item id: row (``_plan_rows``: its plan id and coupons)},
    "has_code"}`` of the rows not removed; None when not read."""
    run = run_one([cfg["node"], CLI_FILES["xhs"], "direct-plans", f"--group-id={group['id']}"], "xhs", False)
    data = parse_json(run.stdout)
    rec = _step("plan_items", XHS_STEPS["plan_items"], run, False)
    block["steps"].append(rec)
    head = data.get("group") if isinstance(data, dict) else None
    if run.exit_code != 0 or run.error or run.stopped or not isinstance(head, dict) or head.get("groupId") != group["id"]:
        rec["verdict"] = _EXIT_VERDICT.get(run.exit_code) or _code_verdict(_code_of(data, run.stderr)) or "error"
        failed = run.exit_code or run.error or run.stopped
        rec["problems"].append(f"她已有的定向计划「{group['name']}」的商品没读成：" +
                               (_exit_problem(run) if failed else "读到的不是这个计划"))
        return None
    rows = _plan_rows(data)
    rec["verdict"] = "ready"
    return {"items": {item: row["rate"] for item, row in rows.items()}, "rows": rows,
            "has_code": head.get("hasInviteCode") is not False}


def _plan_rows(data) -> dict:
    """The item rows of a `direct-plans --group-id …` answer not removed: ``{item id: {"rate", "plan_id", "coupons",
    "known"}}`` in its order: ``plan_id`` the item's own plan id inside the group (what a coupon binds to; "" when it
    is not one), ``coupons`` how many coupons the item has there (``coupons`` null: none), ``known`` False when the row
    says nothing of them (no ``coupons`` key: a CLI from before it; such an item gets no coupon, it may have one)."""
    out: dict = {}
    for row in data.get("items") if isinstance(data, dict) and isinstance(data.get("items"), list) else []:
        if (not isinstance(row, dict) or not _XHS_ID.match(str(row.get("itemId") or ""))
                or row.get("status") == PLAN_DELETED_ITEM):
            continue
        count = row.get("coupons")
        known = "coupons" in row and (count is None or (_is_int(count) and count >= 0) or isinstance(count, list))
        out[str(row["itemId"])] = {
            "rate": str(row.get("ratePercent") or ""),
            "plan_id": str(row.get("planId")) if _PLAN_ROW_ID.match(str(row.get("planId") or "")) else "",
            "coupons": (len(count) if isinstance(count, list) else count or 0) if known else None, "known": known}
    return out


def _rate_text(value, fallback: str) -> str:
    """A rate as the plan says it ("25.0" → "25"), else ``fallback``."""
    try:
        return _plain(_decimal(value, "bad_rate", "佣金率", 1))
    except ActionError:
        return fallback


def _product_fact(n: int, product: dict, rate: str) -> dict:
    codes = "；".join(f"寄样单 {c['order']} 编码 {c['code']}（{c['colour'] or '颜色不知道'}）" for c in product["codes"][:3])
    price = f"，售价 {product['price']} 元" if product.get("price") else ""
    return _fact(f"商品 {n}", f"{product['title'] or '（目录里没有标题）'}（ID 尾号 {product['item_id'][-4:]}{price}）："
                             f"佣金 {rate}%；{codes}")


def _preview_sampled_plan(action: dict, cfg: dict, run_one, block: dict, context: dict) -> None:
    """The 口令's preview (read only): her shipped 小红书 sample orders → her products (each a fact: title, rate, the
    order and code it comes from), her buyer, her running plans.  None of hers: a new plan of them all (``sampled_plan_
    name``, long-term, the action's rate) through the read-only full run; one that holds them all: only its 口令 (run
    ("code",)); one that lacks some, or anything not known for sure: blocked, in plain words.  ``block["plan_sheet"]``:
    what the worker's comparison sheet shows (the bot never keeps it)."""
    who = action["creator_platform_id"]
    tail, rate = who[-4:], action["commission_rate"]
    coupons = _coupon_mode(action, cfg, context, block)     # (the 直播价券: on, off, or a reason it stops here)
    if coupons is None:
        return
    orders = (context.get("sample_source") or _her_samples)(cfg, run_one, who, block)
    if orders is None:
        return
    step = block["steps"][-1]
    shipped = [r for r in orders if _shipped(r)]
    if not shipped:
        step["verdict"] = "blocked"
        if orders:
            states = "、".join(sorted({SAMPLE_STATES.get(str(r.get("status") or "").upper(), str(r.get("status") or "?"))
                                     for r in orders}))
            step["problems"].append(f"小红书号尾号 {tail} 的寄样单 {len(orders)} 张都还没发出（{states}）：发出以后再开计划；"
                                    "急的话请运营在千帆手动开")
        else:
            step["problems"].append(f"聚水潭里（我们子账号最新的寄样单）没有小红书号尾号 {tail} 的小红书寄样单：先核对她的小红书号，"
                                    "或者请运营在千帆手动开计划")
        return
    numbers = [str(r.get("orderNo") or "") for r in shipped]
    step["facts"].append(_fact("她的小红书寄样单", f"{len(shipped)} 张已发出（{'、'.join(numbers[:6])}"
                                                 f"{' 等' if len(numbers) > 6 else ''}），小红书号尾号 {tail}"))
    products, problems = _sampled_products(shipped, context.get("catalog"))
    if not problems and not products:
        problems.append("她的寄样单里一款商品都没有")
    if not problems and len(products) > PLAN_ITEMS_MAX:
        problems.append(f"她寄样拿过 {len(products)} 款，一个定向计划最多 {PLAN_ITEMS_MAX} 款：请运营在千帆手动开")
    if problems:
        step["verdict"] = "blocked"
        step["problems"].extend(p + "；这一份请运营在千帆手动开计划" for p in problems[:10])
        return
    step["verdict"] = "ready"
    # 独享款 (``platforms.reserved``): a product of hers kept for another creator stops the 口令 before her buyer and plans
    held = reserved_problem(action, cfg, context.get("catalog"), ids=context.get("douyin_ids") or (),
                            items=[p["item_id"] for p in products])
    if held:
        block["steps"].append(_reserved_step(held))
        return
    sheet = {"name": "", "mode": "", "tail": tail, "rate": rate, "rows": [dict(p) for p in products]}
    block["plan_sheet"] = sheet
    buyer = _find_buyer(cfg, action, run_one, block, hint="这一份请运营在千帆手动开计划")
    if buyer is None:
        return
    groups = _plan_groups(cfg, run_one, block)
    if groups is None:
        return
    mine = [p["item_id"] for p in products]
    hers = _her_live(groups, buyer["id"])
    if hers:
        _existing_plan(action, cfg, run_one, block, buyer, hers, products, sheet,
                       coupons={**context, "on": coupons == "on", "tail": tail})
        return
    name = sampled_plan_name(buyer["nick"], len(products), rate, {g["name"] for g in groups},
                             fallback=_system_plan_name(context))
    plan = {"steps": ["create", "code"], "buyer_id": buyer["id"], "name": name,
            "items": [{"item_id": item, "rate": rate} for item in mine]}
    sheet.update(name=name, mode="create")
    block["facts"].append(_fact("口令", f"她还没有在跑的定向计划：新建「{name}」（长期有效，{len(mine)} 款，每款 {rate}%），"
                                       "执行成功后读出它的口令填进回复"))
    block["facts"].extend(_product_fact(n, p, rate) for n, p in enumerate(products, 1))
    if coupons == "on":                           # her new plan's 直播价券: every item of it, none there yet
        spec = _coupon_spec(action, cfg, run_one, block, buyer, tail, [(p["item_id"], p["title"]) for p in products],
                            None, context)
        if spec is None:
            return
        plan["steps"].append("coupons")
        plan["coupons"] = spec
    _xhs_dry_run(action, cfg, run_one, block, plan)


def _plan_targets(block, context, mine, rows):
    """An agent request covers only the selected products, even on a larger existing plan."""
    if not context.get("sample_source"):
        return rows  # legacy worker
    other = len(set(rows) - set(mine))
    if other:
        note = f"原计划另有 {other} 款不在本次选款范围，不补券、不移除，原口令仍覆盖原计划。"
        block["plan_scope_note"] = note
        block["facts"].append(_fact("原计划范围", note))
    return mine


def _existing_plan(action: dict, cfg: dict, run_one, block: dict, buyer: dict, hers: list, products: list,
                   sheet: dict, coupons: Optional[dict] = None) -> None:
    """She has running plans: the newest one that holds every product of hers and has a 口令 is the action (run
    ("code",): its 口令 read when approved, nothing written); none such: blocked, saying which products each lacks.
    ``coupons`` (the preview's context, ``on`` with the 直播价券, ``tail`` her number's last four): run ("code",
    "coupons"), the missing coupons in scope (``_coupon_spec``: an item that has one is left alone)."""
    coupons = coupons or {}
    mine = [p["item_id"] for p in products]
    if len(hers) > PLAN_READ_MAX:
        rec = _note_step("plan_items")
        rec["verdict"] = "blocked"
        rec["problems"].append(f"她有 {len(hers)} 个在跑的定向计划：太多了，不知道发哪个的口令；请运营在千帆里看")
        block["steps"].append(rec)
        return
    read = []
    for group in hers:
        got = _plan_items_read(cfg, run_one, block, group)
        if got is None:
            return
        read.append((group, got))
    for group, got in read:
        if got["has_code"] and set(mine) <= set(got["items"]):
            rates = {item: _rate_text(got["items"].get(item), "") for item in mine}
            block["run"] = {"steps": ["code"], "group_id": group["id"], "buyer_id": buyer["id"], "name": group["name"],
                            "items": [{"item_id": item, **({"rate": rates[item]} if rates[item] else {})} for item in mine]}
            sheet.update(name=group["name"], mode="code")
            for row in sheet["rows"]:
                row["rate"] = rates.get(row["item_id"]) or "?"
            block["facts"].append(_fact("口令", f"她已经有在跑的定向计划「{group['name']}」（{PLAN_LIVE[group['status']]}，"
                                               f"{len(got['items'])} 款，含本次选出的全部 {len(mine)} 款）：不新建，"
                                               "执行时只读出它的口令填进回复" + ("" if coupons.get("on") else "（不写平台）")))
            block["facts"].extend(_product_fact(n, p, rates.get(p["item_id"]) or "?") for n, p in enumerate(products, 1))
            targets = _plan_targets(block, coupons, mine, got["rows"])
            if coupons.get("on"):
                titles = {p["item_id"]: p["title"] for p in products}
                spec = _coupon_spec(action, cfg, run_one, block, buyer, coupons.get("tail") or "",
                                    [(item, titles.get(item, "")) for item in targets], got["rows"], coupons)
                if spec is None:
                    block["run"] = {}
                    return
                block["run"]["steps"].append("coupons")
                block["run"]["coupons"] = spec
            return
    rec = block["steps"][-1]
    rec["verdict"] = "blocked"
    titles = {p["item_id"]: p["title"] or p["item_id"] for p in products}
    for group, got in read:
        lacking = [titles[item] for item in mine if item not in got["items"]]
        if not got["has_code"]:
            rec["problems"].append(f"她已有的定向计划「{group['name']}」没有口令（平台没给邀请码）：请运营在千帆里看")
        else:
            rec["problems"].append(f"她已经有在跑的定向计划「{group['name']}」（{PLAN_LIVE[group['status']]}），少了她寄样拿过的 "
                                   f"{len(lacking)} 款：{'、'.join(_clip(t, 30) for t in lacking[:5])}"
                                   f"{' 等' if len(lacking) > 5 else ''}。不新建（会重复）；加商品不在这里做：请运营在千帆给这个计划"
                                   "加上，再把口令发给她")


def _code_problem(run: CliRun, data, group_id: str, plan: dict) -> str:
    """Why `direct-plans --group-id … --raw` did not give this plan's 口令 for her ("" = it did): not read; another
    group; gone; not running; she is not among its buyers; a product of hers not in it; no code."""
    if run.exit_code != 0 or run.error or run.stopped or not isinstance(data, dict):
        return "口令没读成：" + (_exit_problem(run) if (run.exit_code or run.error or run.stopped) else "命令没有输出")
    group, raw = data.get("group"), data.get("raw")
    if group is None and "group" in data:
        return "平台上没有这个定向计划了"
    if not isinstance(group, dict) or group.get("groupId") != group_id or not isinstance(raw, dict):
        return "口令没读成：读到的不是这个计划"
    if group.get("status") not in PLAN_LIVE:
        return f"这个定向计划不在推广中了（状态 {group.get('statusLabel') or group.get('status')}），口令用不了"
    if plan["buyer_id"] not in [str(b) for b in raw.get("buyerIds") or []]:
        return "这个定向计划指定的买手里没有她"
    live = {str(i.get("itemId")) for i in data.get("items") or []
            if isinstance(i, dict) and i.get("status") != PLAN_DELETED_ITEM}
    lacking = [i["item_id"] for i in plan["items"] if i["item_id"] not in live]
    if lacking:
        return f"计划里少了她的 {len(lacking)} 款（{'、'.join(x[-4:] for x in lacking[:5])}）：预览以后改过？点「重新预览」"
    if not _INVITE_CODE.match(str(raw.get("inviteCode") or "")):
        return "平台没给这个计划的口令（邀请码）"
    return ""


def _read_code(cfg: dict, run_one, record: dict, group_id: str, plan: dict, existing: bool,
               keep_name: bool = False) -> None:
    """The plan's 口令 (`xhs direct-plans --group-id … --raw`, read-only), checked (``_code_problem``) into ``created``
    (``invite_code``, ``item_count``: how many of her products, ``group_id``, and the plan's name when it was hers
    already: ``existing``, or ``keep_name``, the named shape's plan she had and the styles were added to).  The step
    keeps neither the code nor the buyers.  ``existing`` (run ("code",)): the step is the run's only one, so it counts as
    its execution (``execute`` true; a failure is FAILED: a read writes nothing)."""
    run = run_one([cfg["node"], CLI_FILES["xhs"], "direct-plans", f"--group-id={group_id}", "--raw"], "xhs", False)
    data = parse_json(run.stdout)
    rec = _step("code", XHS_STEPS["code"], run, existing)
    rec["raw"] = ""
    record["steps"].append(rec)
    problem = _code_problem(run, data, group_id, plan)
    if problem:
        rec["outcome"] = "FAILED"
        rec["problems"].append(problem)
        return
    group = data["group"]
    rec["outcome"] = VERIFIED
    record["created"].update({"group_id": group_id, "invite_code": str(data["raw"]["inviteCode"]),
                              "item_count": str(len(plan["items"]))})
    if existing or keep_name:
        record["created"]["plan_name"] = _clip(group.get("name") or plan["name"], 40)
    rec["facts"].append(_fact("计划", f"「{group.get('name')}」（{PLAN_LIVE[group['status']]}，"
                                     f"{data.get('itemCount')} 款，含她的 {len(plan['items'])} 款）"))
    rec["facts"].append(_fact("口令", "读到了（随回复发给她，这里不记）"))
    rec["raw"] = _clip(json.dumps({"group": group, "itemCount": data.get("itemCount"),
                                   "items": [{k: i.get(k) for k in ("itemId", "ratePercent", "status")}
                                             for i in data.get("items") or [] if isinstance(i, dict)]},
                                  ensure_ascii=False), MAX_RAW_CHARS)


def _execute_sampled_plan(action: dict, cfg: dict, plan: dict, run_one, record: dict) -> None:
    """The 口令, approved.  ("create", "code"): the shop's plans read once more first (``recheck``: one that designates
    her now, made by hand since the preview, or not knowing: nothing is written, NOT_RUN), then the one create with
    every product, then its 口令 read back (``_read_code``: none read is not a success: PARTIAL, the plan's id kept so
    nobody makes a second one).  ("code",): only her running plan's 口令 (nothing written).  With "coupons" (the
    直播价券, 2026-11-25): once the 口令 is read, the coupons (``_execute_coupons``); not at all while this Mac's switch
    (``xhs_plan_coupons``) is off now: NOT_RUN, nothing written."""
    coupons = "coupons" in plan["steps"]
    if coupons and not cfg.get("xhs_plan_coupons"):
        record["problems"].append("没有执行：这一份批准里带着直播价券，可这台电脑的直播价券开关（config.json 的 platforms."
                                  "xhs_plan_coupons）现在关着，平台没有动；要建券就打开它，不要就点「重新预览」（预览会不带券）")
        return
    if plan["steps"][0] == "code":
        _read_code(cfg, run_one, record, plan["group_id"], plan, existing=True)
        if coupons and record["steps"][-1].get("outcome") in _DONE:
            _execute_coupons(cfg, plan, run_one, record, plan["group_id"])
        elif coupons:
            record["problems"].append(NO_COUPONS_YET)
        return
    groups = _plan_groups(cfg, run_one, record, "recheck")
    if groups is None:
        record["problems"].append("没有执行：建之前查不到她现在有没有在跑的定向计划，平台没有动")
        return
    hers = _her_live(groups, plan["buyer_id"])
    if hers:
        record["problems"].append(f"没有执行：她现在已经有在跑的定向计划「{hers[0]['name']}」（预览以后建的？），没有再建一个；"
                                  "点「重新预览」，有包含她全部商品的计划时预览会改成只发它的口令")
        return
    run = run_one([cfg["node"], CLI_FILES["xhs"], *_xhs_plan_options(action, plan), "--execute"], "xhs", True)
    data = parse_json(run.stdout)
    rec = _step("create", XHS_STEPS["create"], run, True)
    rec["outcome"] = _execute_outcome(run, data, _rows(data), rec)
    record["steps"].append(rec)
    record["created"].update(_xhs_created(data, "xhs.direct_plan"))
    if rec["outcome"] not in _DONE:
        return
    if not record["created"].get("group_id"):
        record["problems"].append("计划建好了，但没读回它的 ID：口令读不了，请到千帆「定向计划」里找到它，把口令复制给她")
        return
    _read_code(cfg, run_one, record, record["created"]["group_id"], plan, existing=False)
    if coupons and record["steps"][-1].get("outcome") in _DONE:
        _execute_coupons(cfg, plan, run_one, record, record["created"]["group_id"])
    elif coupons:
        record["problems"].append(NO_COUPONS_YET)


# ── 小红书 口令 of named styles (2026-12-03): xhs.direct_plan with ``items_from`` "named" ───────────────────────────
# The owner: 「我们不是做了大脑吗？…大脑判断需要调用什么工具，然后…去帮这个达人建口令」.  A creator who bought a hat herself
# asked for a 口令; she had no sample order, so the 口令 shape had nothing to pick.  The named shape names the styles
# (``styles``: SKU-code prefixes or codes, from her picture matched surely, from her own words, from the admin's
# 「建链接 <名字> <编码…> 小红书」: the worker checks where they come from, tools/claude_relay/worker.py ``named_gate``);
# each is ONE 小红书 product of the catalogue (``named_products``: by its SKU codes, never by a title).  Her buyer and
# her running plans are read as the 口令 shape reads them: none → one new plan of them (create, code, coupons as
# before); one that holds them all → its code; one that lacks some → the lacking ones are ADDED to it (`direct-plan
# --action item-add`, the run's ``add`` step, read back), then its code.  Every write behind the preview and 「执行」.

def named_products(styles, catalog) -> tuple:
    """``(products, problems)``: the 小红书 product of each style named (its 24-character hexadecimal item id, or
    ``_code_index``: a SKU code of the 小红书 catalogue that starts with the style), in the styles' order,
    ``[{"item_id", "title", "price", "image_file", "styles", "codes": [{"code", "colour", "order": "", "sku_name",
    "sku_id"}]}]`` (two styles of one product: one entry).  An item id selects exactly that product and ALL its SKUs,
    even when another product shares a code.  A style no 小红书 product has (only another platform's, or none), or one
    two 小红书 products share: a problem each, saying which (the preview stops: never a guess)."""
    index = _code_index(catalog)
    xhs_by_id: dict = {}
    elsewhere: dict = {}
    for item in (((catalog or {}).get("platforms") or {}).get("xhs") or {}).get("items") or []:
        item_id = str(item.get("id") or "").strip().upper() if isinstance(item, dict) else ""
        if _NAMED_ITEM_ID.match(item_id):
            xhs_by_id[item_id] = item
    for platform in CATALOG_PLATFORMS:
        if platform == "xhs":
            continue
        for item in (((catalog or {}).get("platforms") or {}).get(platform) or {}).get("items") or []:
            for sku in (item.get("skus") or []) if isinstance(item, dict) else []:
                code = str(sku.get("code") or "").strip().upper() if isinstance(sku, dict) else ""
                if code:
                    elsewhere.setdefault(platform, set()).add(code)
    products: dict = {}
    problems: list = []
    for style in styles:
        by_id = xhs_by_id.get(style) if _NAMED_ITEM_ID.match(style) else None
        if by_id is not None:
            found = [(str(sku.get("code") or "").strip().upper(), by_id, sku)
                     for sku in by_id.get("skus") or [] if isinstance(sku, dict)]
            ids = [str(by_id["id"])]
        else:
            found = [(code, item, sku) for code, rows in index.items() if code.startswith(style) for item, sku in rows]
            ids = list(dict.fromkeys(str(item["id"]) for _, item, _ in found))
        if not ids:
            where = [PLATFORMS[p] for p in CATALOG_PLATFORMS if any(c.startswith(style) for c in elsewhere.get(p, ()))]
            problems.append(f"编码 {style} 只对上{'、'.join(where)}的商品，小红书的商品目录里没有它：这款可能没在小红书上架，"
                            "或者商品目录旧了（先同步商品目录）" if where else
                            f"编码 {style} 在商品目录里找不到：核对编码，或者先同步商品目录")
            continue
        if len(ids) > 1:
            titles = "、".join(f"{_clip(next(i.get('title') for _, i, _ in found if str(i['id']) == x) or '?', 20)}"
                              f"（ID 尾号 {x[-4:]}）" for x in ids[:3])
            problems.append(f"编码 {style} 对上小红书的 {len(ids)} 个商品（{titles}）：不知道是哪一个，"
                            "写全一点的编码（带颜色的 SKU 编码），或直接填小红书 24 位商品 ID")
            continue
        item = by_id if by_id is not None else found[0][1]
        entry = products.setdefault(ids[0], {
            "item_id": ids[0], "title": _clip(item.get("title") or "", 80), "price": str(item.get("price") or ""),
            "image_file": str(item.get("image_file") or ""), "styles": [], "codes": []})
        entry["styles"].append(style)
        for code, _, sku in found:
            if by_id is not None or not any(c["code"] == code for c in entry["codes"]):
                name = _clip((sku or {}).get("name") or "", 30)
                entry["codes"].append({"code": code, "colour": name, "order": "", "sku_name": name,
                                       "sku_id": str((sku or {}).get("id") or "")})
    return list(products.values()), problems


# A named 口令's preview, for the worker's check of where each style comes from (worker.py ``named_gate``): {style:
# {"item": its 小红书 product, "skus": [[sku id, code], …] of its SKUs whose code starts with the style]}, as the preview
# found them (review of 8f453df #4: never resolved again from a catalogue the nightly sync may have rewritten since);
# the worker takes it off the block, the bot never keeps it (``check_block``)
NAMED_ITEMS = "named_items"


def _named_fact(n: int, product: dict, rate: str, more: str = "") -> dict:
    """One product of a named 口令 for the operator (the card, 微信里审批草稿's notice): the styles named, its title, id's
    last four, price, rate, and what happens to it (``more``)."""
    price = f"，售价 {product['price']} 元" if product.get("price") else ""
    return _fact(f"商品 {n}", f"{'、'.join(product['styles'])} → {product['title'] or '（目录里没有标题）'}"
                             f"（ID 尾号 {product['item_id'][-4:]}{price}）：佣金 {rate}%" + (f"；{more}" if more else ""))


def _preview_named_plan(action: dict, cfg: dict, run_one, block: dict, context: dict) -> None:
    """The named 口令's preview (read only): each style its 小红书 product (``named_products``; a step of its own,
    「styles」), the 独享款 lock, her buyer, her running plans (as the 口令 shape's).  None of hers: a new plan of them
    (``sampled_plan_name`` with their count; create, code, coupons, through the read-only full run); hers: only its code,
    or the lacking ones added to it (``_existing_named``).  ``block["plan_sheet"]``: the comparison sheet's data (with
    ``named``: her picture, the listing's photo, the style's own photo)."""
    who = action["creator_platform_id"]
    tail, rate = who[-4:], action["commission_rate"]
    coupons = _coupon_mode(action, cfg, context, block)
    if coupons is None:
        return
    step = _note_step("styles")
    block["steps"].append(step)
    products, problems = named_products(action["styles"], context.get("catalog"))
    if problems:
        step["verdict"] = "blocked"
        step["problems"].extend(p + "；这一份不建" for p in problems[:NAMED_MAX])
        return
    step["verdict"] = "ready"
    step["raw"] = json.dumps([{"styles": p["styles"], "item": p["item_id"][-4:]} for p in products], ensure_ascii=False)
    block[NAMED_ITEMS] = {style: {"item": p["item_id"], "skus": [[c["sku_id"], c["code"]] for c in p["codes"]
                                                                  if c["code"].startswith(style) or p["item_id"].upper() == style]}
                          for p in products for style in p["styles"]}
    held = reserved_problem(action, cfg, context.get("catalog"), ids=context.get("douyin_ids") or (),
                            items=[p["item_id"] for p in products])
    if held:                                     # (独享款: a style kept for another creator, before her buyer and plans)
        block["steps"].append(_reserved_step(held))
        return
    sheet = {"name": "", "mode": "", "tail": tail, "rate": rate, "rows": [dict(p) for p in products], "named": True}
    block["plan_sheet"] = sheet
    buyer = _find_buyer(cfg, action, run_one, block, hint="这一份请运营在千帆手动开计划")
    if buyer is None:
        return
    groups = _plan_groups(cfg, run_one, block)
    if groups is None:
        return
    mine = [p["item_id"] for p in products]
    hers = _her_live(groups, buyer["id"])
    if hers:
        _existing_named(action, cfg, run_one, block, buyer, hers, products, sheet,
                        coupons={**context, "on": coupons == "on", "tail": tail})
        return
    name = sampled_plan_name(buyer["nick"], len(products), rate, {g["name"] for g in groups},
                             fallback=_system_plan_name(context))
    plan = {"steps": ["create", "code"], "buyer_id": buyer["id"], "name": name,
            "items": [{"item_id": item, "rate": rate} for item in mine]}
    sheet.update(name=name, mode="create")
    block["facts"].append(_fact("口令", f"她还没有在跑的定向计划：新建「{name}」（长期有效，{len(mine)} 款点名的款，每款 {rate}%），"
                                       "执行成功后读出它的口令填进回复"))
    block["facts"].extend(_named_fact(n, p, rate, "放进新计划") for n, p in enumerate(products, 1))
    if coupons == "on":
        spec = _coupon_spec(action, cfg, run_one, block, buyer, tail, [(p["item_id"], p["title"]) for p in products],
                            None, context)
        if spec is None:
            return
        plan["steps"].append("coupons")
        plan["coupons"] = spec
    _xhs_dry_run(action, cfg, run_one, block, plan)


def _existing_named(action: dict, cfg: dict, run_one, block: dict, buyer: dict, hers: list, products: list,
                    sheet: dict, coupons: Optional[dict] = None) -> None:
    """She has running plans (PLAN_READ_MAX at most, read product by product): the newest that holds every style named
    and has a 口令 is only its code (run ("code",): nothing written, a plan she shares with other buyers too); else the
    lacking ones are added (run ("add", "code"), the add through the read-only full run of `direct-plan --action
    item-add`: the page's own checks, nothing sent) to the plan of hers ALONE (review of 8f453df #1: an item added to a
    plan of several buyers is every one of theirs at that rate) with a 口令 that holds the most of them (the newest of
    equals).  Blocked, in plain words: no plan of hers alone with a 口令 (SHARED_PLAN when one is shared; never a second
    plan made instead), a lacking style already in another running plan of hers (review #5: never placed twice, maybe
    at two rates), a plan that would hold more than PLAN_ITEMS_MAX.  ``coupons`` as the 口令 shape's (an added product
    is a new row of her plan: no coupon there yet)."""
    coupons = coupons or {}
    rate = action["commission_rate"]
    mine = [p["item_id"] for p in products]
    titles = {p["item_id"]: p["title"] for p in products}
    if len(hers) > PLAN_READ_MAX:
        rec = _note_step("plan_items")
        rec["verdict"] = "blocked"
        rec["problems"].append(f"她有 {len(hers)} 个在跑的定向计划：太多了，不知道发哪个的口令；请运营在千帆里看")
        block["steps"].append(rec)
        return
    read = []
    for group in hers:
        got = _plan_items_read(cfg, run_one, block, group)
        if got is None:
            return
        read.append((group, got))
    whole = next(((g, got) for g, got in read if got["has_code"] and set(mine) <= set(got["items"])), None)
    alone = [(g, got) for g, got in read if got["has_code"] and set(g["buyers"]) == {buyer["id"]}]
    # (her plan alone that holds the most of them: ``max`` keeps the first of equals, the newest)
    target = whole or (max(alone, key=lambda c: len(set(mine) & set(c[1]["items"]))) if alone else None)
    if target is None:
        rec = block["steps"][-1]
        rec["verdict"] = "blocked"
        for group, got in read:
            rec["problems"].append(SHARED_PLAN.format(name=group["name"]) if got["has_code"] else
                                   f"她已有的定向计划「{group['name']}」没有口令（平台没给邀请码）：请运营在千帆里看")
        return
    group, got = target
    elsewhere = {item: g for g, other in read if g["id"] != group["id"] for item in mine
                 if item in other["items"] and item not in got["items"]}
    if not whole and elsewhere:
        rec = block["steps"][-1]
        rec["verdict"] = "blocked"
        titles_of = {p["item_id"]: p["title"] or p["item_id"][-4:] for p in products}
        for item, g in elsewhere.items():
            rec["problems"].append(PLACED_ELSEWHERE.format(what=_clip(titles_of.get(item) or item[-4:], 30),
                                                           name=g["name"], target=group["name"]))
        return
    rates = {item: _rate_text(got["items"].get(item), "") for item in mine if item in got["items"]}
    lacking = [item for item in mine if item not in got["items"]]
    if len(got["items"]) + len(lacking) > PLAN_ITEMS_MAX:
        rec = block["steps"][-1]
        rec["verdict"] = "blocked"
        rec["problems"].append(f"她的定向计划「{group['name']}」已经有 {len(got['items'])} 款，再加 {len(lacking)} 款就超过一个计划"
                               f"最多的 {PLAN_ITEMS_MAX} 款：请运营在千帆里看")
        return
    items = [{"item_id": item, **({"rate": rates[item]} if rates.get(item) else {})} if item in got["items"]
             else {"item_id": item, "rate": rate} for item in mine]
    state = PLAN_LIVE[group["status"]]
    for row in sheet["rows"]:
        row["rate"] = rates.get(row["item_id"]) or rate
    rows = {**got["rows"], **{item: {"known": True, "coupons": 0, "plan_id": "new"} for item in lacking}}
    targets = _plan_targets(block, coupons, mine, rows)
    if not lacking:
        block["run"] = {"steps": ["code"], "group_id": group["id"], "buyer_id": buyer["id"], "name": group["name"],
                        "items": items}
        sheet.update(name=group["name"], mode="code")
        block["facts"].append(_fact("口令", f"她已经有在跑的定向计划「{group['name']}」（{state}，{len(got['items'])} 款，"
                                           f"含点名的全部 {len(mine)} 款）：不新建、不加，执行时只读出它的口令填进回复"
                                           + ("" if coupons.get("on") else "（不写平台）")))
        block["facts"].extend(_named_fact(n, p, rates.get(p["item_id"]) or "?", "已经在她的计划里")
                              for n, p in enumerate(products, 1))
        if coupons.get("on"):
            spec = _coupon_spec(action, cfg, run_one, block, buyer, coupons.get("tail") or "",
                                [(item, titles.get(item, "")) for item in targets], got["rows"], coupons)
            if spec is None:
                block["run"] = {}
                return
            block["run"]["steps"].append("coupons")
            block["run"]["coupons"] = spec
        return
    plan = {"steps": ["add", "code"], "group_id": group["id"], "buyer_id": buyer["id"], "name": group["name"],
            "items": items, "add": [{"item_id": item, "rate": rate} for item in lacking]}
    sheet.update(name=group["name"], mode="add")
    block["facts"].append(_fact("口令", f"她已经有在跑的定向计划「{group['name']}」（{state}，{len(got['items'])} 款），"
                                       f"少了点名的 {len(lacking)} 款：不新建，执行时先把这 {len(lacking)} 款加进这个计划"
                                       f"（每款 {rate}%，加完读回核验），再读出它的口令填进回复"))
    block["facts"].extend(_named_fact(n, p, rates.get(p["item_id"]) or rate,
                                      "要加进她的计划" if p["item_id"] in lacking else "已经在她的计划里")
                          for n, p in enumerate(products, 1))
    if coupons.get("on"):                        # (the added ones: new rows of her plan, no coupon yet)
        spec = _coupon_spec(action, cfg, run_one, block, buyer, coupons.get("tail") or "",
                            [(item, titles.get(item, "")) for item in targets], rows, coupons)
        if spec is None:
            return
        plan["steps"].append("coupons")
        plan["coupons"] = spec
    _xhs_dry_run(action, cfg, run_one, block, plan)


# Why a named 口令 adds nothing to a plan (review of 8f453df #1, #5): one that designates other buyers too (an item added
# is theirs as well, at that rate), a style that sits in another running plan of hers already
SHARED_PLAN = "她的定向计划「{name}」还指定了别的买手：加款会让别的买手也拿到这款；请运营在千帆里处理"
PLACED_ELSEWHERE = ("点名的「{what}」已经在她的另一个定向计划「{name}」里了：不往「{target}」里再加一遍（一个口令带不全这几款）；"
                    "请运营在千帆里看（放进同一个计划，或者分开发两个口令）")


def _execute_named_plan(action: dict, cfg: dict, plan: dict, run_one, record: dict) -> None:
    """The named 口令, approved.  ("create", "code"[, "coupons"]) and ("code"[, "coupons"]): as the 口令 shape's
    (``_execute_sampled_plan``: the shop's plans read once more before a create).  ("add", "code"[, "coupons"]): her plan
    read once more first (``add_recheck``: still running and hers, the same products still lacking; anything else, or
    not knowing: nothing is written, NOT_RUN), the one item-add of the lacking products, then the plan's 口令 read back
    (``_read_code``: every product of the approval in it now, or it is not a success), then the coupons."""
    if plan["steps"][0] != "add":
        _execute_sampled_plan(action, cfg, plan, run_one, record)
        return
    coupons = "coupons" in plan["steps"]
    if coupons and not cfg.get("xhs_plan_coupons"):
        record["problems"].append("没有执行：这一份批准里带着直播价券，可这台电脑的直播价券开关（config.json 的 platforms."
                                  "xhs_plan_coupons）现在关着，平台没有动；要建券就打开它，不要就点「重新预览」（预览会不带券）")
        return
    groups = _plan_groups(cfg, run_one, record, "add_recheck")
    if groups is None:
        record["problems"].append("没有执行：加商品之前读不到她现在的定向计划，平台没有动")
        return
    hers = _her_live(groups, plan["buyer_id"])
    group = next((g for g in hers if g["id"] == plan["group_id"]), None)
    if group is None:
        record["problems"].append(f"没有执行：她的定向计划「{plan['name']}」现在不在推广中了（或者不再指定她），没有加商品；"
                                  "点「重新预览」")
        return
    if set(group["buyers"]) != {plan["buyer_id"]}:          # (review of 8f453df #1: never into a plan of other buyers)
        record["problems"].append("没有执行：" + SHARED_PLAN.format(name=plan["name"]) + "（平台没有动）")
        return
    got = _plan_items_read(cfg, run_one, record, group)
    if got is None:
        record["problems"].append("没有执行：加商品之前读不到她计划里有哪些商品，平台没有动")
        return
    wanted = [i["item_id"] for i in plan["add"]]
    there = [item for item in wanted if item in got["items"]]
    if there:
        record["problems"].append(f"没有执行：她的计划预览以后变了（要加的 {len(there)} 款已经在计划里了），没有再加；"
                                  "点「重新预览」，都在的话预览会改成只发它的口令")
        return
    others = [g for g in hers if g["id"] != group["id"]]
    if len(hers) > PLAN_READ_MAX:
        record["problems"].append(f"没有执行：她现在有 {len(hers)} 个在跑的定向计划，没有加商品；请运营在千帆里看")
        return
    for other in others:                                     # (review #5: a style placed in another plan of hers since)
        theirs = _plan_items_read(cfg, run_one, record, other)
        if theirs is None:
            record["problems"].append("没有执行：加商品之前读不到她另一个定向计划里有哪些商品，平台没有动")
            return
        twice = [item for item in wanted if item in theirs["items"]]
        if twice:
            record["problems"].append(f"没有执行：要加的 {len(twice)} 款现在已经在她的另一个定向计划「{other['name']}」里了，"
                                      "没有再加；点「重新预览」")
            return
    run = run_one([cfg["node"], CLI_FILES["xhs"], *_xhs_plan_options(action, plan), "--execute"], "xhs", True)
    data = parse_json(run.stdout)
    rec = _step("add", XHS_STEPS["add"], run, True)
    rec["outcome"] = _execute_outcome(run, data, _rows(data), rec)
    record["steps"].append(rec)
    if rec["outcome"] not in NOT_WRITTEN:        # (her plan's id, where the add went or may have gone: never twice)
        record["created"]["group_id"] = plan["group_id"]
    if rec["outcome"] not in _DONE:
        return
    _read_code(cfg, run_one, record, plan["group_id"], plan, existing=False, keep_name=True)
    if coupons and record["steps"][-1].get("outcome") in _DONE:
        _execute_coupons(cfg, plan, run_one, record, plan["group_id"])
    elif coupons:
        record["problems"].append(NO_COUPONS_YET)


def without_code(record):
    """An execution's record as the ledger and the Mac's platform log keep it (for good): the 口令 left out (CODE_KEPT;
    it goes to her in the reply only).  Anything else as it is."""
    created = record.get("created") if isinstance(record, dict) else None
    if not isinstance(created, dict) or "invite_code" not in created:
        return record
    return {**record, "created": {**created, "invite_code": CODE_KEPT}}


def _plan_items(value, action: dict, made: bool) -> list:
    """The products of a 口令's approval (``check_plan``): 1–PLAN_ITEMS_MAX ``{item_id, rate}``, each a 千帆 id once;
    ``made`` (a new plan): each at the action's rate; else (her plan's) a rate only when the plan said one."""
    if not isinstance(value, list) or not (1 <= len(value) <= PLAN_ITEMS_MAX):
        raise _err("bad_plan", f"定向计划的商品要是 1–{PLAN_ITEMS_MAX} 个")
    out, seen = [], set()
    for entry in value:
        if not isinstance(entry, dict) or set(entry) - {"item_id", "rate"}:
            raise _err("bad_plan", "定向计划的每个商品写成 {item_id, rate}")
        item = _text_id(entry.get("item_id"), _XHS_ID, "bad_plan", "商品 ID")
        if item in seen:
            raise _err("bad_plan", f"商品 {item} 写了两次")
        seen.add(item)
        row = {"item_id": item}
        if made or entry.get("rate") not in (None, ""):
            rate = _decimal(entry.get("rate"), "bad_plan", "佣金率", 1)
            if not (Decimal(0) < rate <= Decimal(80)):
                raise _err("bad_plan", f"佣金率要大于 0、最多 80（%），收到 {_plain(rate)}")
            if made and _plain(rate) != action.get("commission_rate"):
                raise _err("bad_plan", "新建的计划里每一款的佣金率要和动作的一样")
            row["rate"] = _plain(rate)
        out.append(row)
    return out


# ── 小红书 直播价券 (2026-11-25): the 口令's 买手专属券 ─────────────────────────────────────────────────────────
# On 小红书 a creator's 直播价 is a 买手专属券: an exclusive coupon bound to one item of her 定向计划 (the boss's own plans
# carry one per item, 9 折 as a rule; the 口令 made none until 2026-11-25, and a creator on her live day found the live
# price missing).  With this Mac's ``xhs_plan_coupons`` on and a bot that knows it (the worker says so: the preview's
# context ``coupons``), the 口令's preview also plans one coupon for every item of her plan that has none
# (``_coupon_spec``): 满 <price> 减 <price − live>, live = floor(price 元 × 0.9) (8.5 折 only when the action says so:
# ``coupon_discount``), on the item's lowest SKU price, from today 00:00 Beijing time to the same day a year later,
# unlimited, channel 57; an item that has one is left alone (never a second one), one whose price cannot be read or that
# cannot be bought gets none (said, the others go on).  The same approval runs it once the 口令 is read
# (``_execute_coupons``): each create sent once (`xhs api … batch-create-coupons --execute`), never again; whatever its
# answer, the coupons are read back (her plan's coupon counts and `xhs coupons --channel=57 --name=…`), and that read
# decides each item (the page once answered HTTP 500 「batchBindCoupons timeout」 while the coupon was made, 2026-11-17).
# A price is said to her ({直播价}) only as that read shows it, and only when her plan has one item.

COUPON_CHANNEL = 57                 # 买手专属券's promotion channel
COUPON_TYPE = 200
COUPON_PATH = "/api/edith/distribution/plans/batch-create-coupons"
COUPON_DEFAULT = "9"
COUPON_RATIOS = {"9": Decimal("0.9"), "8.5": Decimal("0.85")}     # the shop's: 9 折, 8.5 折 when asked; nothing lower
COUPON_LIVE_STATUS = 2              # basic_info.display_status 领取中
COUPON_NICK_MAX = 10                # UTF-16 units of her nickname in a coupon's names
COUPON_SHORT_MAX = 6                # ... of an item's short name in it (its id's last four more when two share one)
COUPON_READBACK_GAP_SEC = 4.0       # after the creates, before the read-back
COUPON_WINDOW_SLACK_SEC = 86400     # a read-back time this close to the one sent counts as it
# A coupon step's outcomes that leave a coupon not known (it may be there): a later approval checks first (the bot).
COUPON_UNSURE = ("INDETERMINATE", "UNKNOWN", "ACCEPTED_UNVERIFIED", "CHANGED_WITH_SIDE_EFFECT", "OBSERVED_DESIRED_STATE")
COUPON_OLD_BOT = "这台电脑开了直播价券，但这次预览没确认 Windows 上的机器人认得它（机器人旧，或者问不到）"
NO_COUPONS_YET = "直播价券没有动：口令没读成，先不建券"
_PLAN_ROW_ID = re.compile(r"^[0-9A-Za-z_-]{1,64}$")          # an item's own plan id inside a group (planId)
_LIVE_PRICE = re.compile(r"^[1-9]\d{0,6}(?:\.\d{1,2})?$")     # {直播价} as the record carries it (元)
# The kinds of the shop's products a short name is made of (the first one in the title; else the title's start).
_HAT_WORDS = ("贝雷帽", "药盒帽", "渔夫帽", "棒球帽", "鸭舌帽", "报童帽", "八角帽", "礼帽", "盆帽", "针织帽", "毛线帽",
              "毛呢帽", "草帽", "遮阳帽", "空顶帽", "护耳帽", "雷锋帽", "毡帽", "爵士帽", "牛仔帽", "水桶帽", "堆堆帽",
              "头巾", "发箍", "围巾",
              # (2026-11-25, the shop's real 小红书 titles: 129 of 1003 named none of the above and fell back to the
              #  brand's letters)
              "马术帽", "骑士帽", "前进帽", "平顶帽", "包头帽", "画家帽", "冷帽", "海军帽", "套头帽", "扁帽", "雪地帽",
              "南瓜帽", "蓓蕾帽", "钟形帽", "巴拿马帽", "飞行帽", "小礼帽", "宽檐帽", "大檐帽", "皮草帽")
_BRAND_HEAD = re.compile(r"^[\s]*[A-Za-z0-9]+[\s]*")              # a title's leading brand in Latin letters
# ... the hat types alone (PRM_SHIP_EACH_PACKAGE: a hat in a notice to her is its type and colour, src/prm/parcels.py)
HAT_WORDS = tuple(w for w in _HAT_WORDS if w.endswith("帽"))


def coupon_window(now: float) -> tuple:
    """``(start, end)`` in seconds of a coupon made at ``now``: today 00:00 Beijing time, and the same day a year later
    00:00 (a 29 February: the 28th)."""
    day = datetime.fromtimestamp(float(now), _BEIJING).date()
    start = datetime(day.year, day.month, day.day, tzinfo=_BEIJING)
    try:
        end = start.replace(year=day.year + 1)
    except ValueError:
        end = start.replace(year=day.year + 1, day=28)
    return int(start.timestamp()), int(end.timestamp())


def coupon_amounts(price, ratio: str) -> Optional[tuple]:
    """``(threshold, discount, live)`` in 分 of a coupon on a price of ``price`` 分 at ``ratio`` ("9" / "8.5" 折): live =
    floor(price 元 × 0.9) whole 元, discount = price − live, threshold = the price (39900 → 满 39900 减 4000, live 35900).
    None when it makes no coupon (no price, a live price under 1 元, nothing off)."""
    if not _is_int(price) or price <= 0 or ratio not in COUPON_RATIOS:
        return None
    live = int((Decimal(price) / 100 * COUPON_RATIOS[ratio]).to_integral_value(rounding=ROUND_FLOOR)) * 100
    if live < 100 or live >= price:
        return None
    return price, price - live, live


def _fen_text(fen) -> str:
    """分 as 元 for a person: 39900 → "399", 39950 → "399.50"."""
    if not _is_int(fen):
        return "?"
    return str(fen // 100) if fen % 100 == 0 else format(Decimal(fen) / 100, ".2f")


def _cut_u16(text: str, limit: int) -> str:
    out, used = "", 0
    for ch in text:
        if used + _u16(ch) > limit:
            break
        out, used = out + ch, used + _u16(ch)
    return out


def coupon_nick(nick, fallback: str = "") -> str:
    """Her nickname as a coupon's names carry it: without spaces, control and format characters, braces, quotes, angle
    brackets and 「-」 (the names' separator), cut to COUPON_NICK_MAX UTF-16 units; ``fallback`` when nothing is left.
    Running it again changes nothing (the bot checks an approval's nickname so)."""
    text = "".join(ch for ch in str(nick or "") if not (ch.isspace() or unicodedata.category(ch) in ("Cc", "Cf", "Zl", "Zp")
                                                         or ch in "{}-\"'“”‘’<>《》〈〉"))
    return _cut_u16(text, COUPON_NICK_MAX) or fallback


def coupon_short(title, item_id: str) -> str:
    """A short name of an item for its coupon's name: the first kind of hat (``_HAT_WORDS``) its title says, else the
    title's first four letters after its leading brand in Latin letters (brackets and what is in them left out), else
    「商品」 and its id's last four; letters, digits and Han characters only."""
    text = re.sub(r"【[^】]*】|\[[^\]]*\]|（[^）]*）|\([^)]*\)", "", str(title or ""))
    hits = [(text.find(w), -len(w), w) for w in _HAT_WORDS if w in text]
    if hits:
        return min(hits)[2]
    text = _BRAND_HEAD.sub("", text)                  # (never the brand's own letters as an item's name)
    return _cut_u16("".join(ch for ch in text if ch.isalnum()), 4) or f"商品{str(item_id)[-4:]}"


def coupon_names(nick: str, items: list, ratio: str) -> dict:
    """``{item id: name}`` of her coupons, 「<昵称>-<短名>-9折」 (``items``: ``(item id, title)``); two items with one short
    name each get their id's last four after it."""
    shorts = {item: coupon_short(title, item) for item, title in items}
    seen: dict = {}
    for short in shorts.values():
        seen[short] = seen.get(short, 0) + 1
    return {item: f"{nick}-{short + item[-4:] if seen[short] > 1 else short}-{ratio}折" for item, short in shorts.items()}


def coupon_body(spec: dict, entry: dict, plan_id: str) -> dict:
    """The body of one batch-create-coupons request: her coupon on one item of her plan (``plan_id``: the item's own
    plan id there), as the page sends it."""
    return {"coupons": [{
        "coupon_type": COUPON_TYPE, "seller_member_ship_levels": [1], "coupon_name": f"{spec['nick']}专属券",
        "name": entry["name"], "channel": COUPON_CHANNEL,
        "use_time_config": {"type": 1, "start_ts": spec["start"], "end_ts": spec["end"]},
        "grads": [{"threshold": entry["price"], "discount": entry["discount"]}],
        "limit": [{"op": "IN", "type": 11, "values": [entry["item_id"]]}],
        "amount_config": {"amount": 0, "user_amount": 0, "user_day_amount": 0},
        "claim_start_ts": spec["start"], "claim_end_ts": spec["end"]}],
        "target_id": entry["item_id"], "distribution_plan_id": plan_id}


def _coupon_mode(action: dict, cfg: dict, context: dict, block: dict) -> Optional[str]:
    """Does this 口令's preview plan the 直播价券: "on" (the Mac's ``xhs_plan_coupons`` and the context's ``coupons``: the
    worker heard the bot knows them), "off" (one fact when the switch is on and the bot not known to), or None: the
    action asks for 8.5 折 coupons that this preview does not make (blocked, said)."""
    if cfg.get("xhs_plan_coupons") and (context or {}).get("coupons") is True:
        return "on"
    why = COUPON_OLD_BOT if cfg.get("xhs_plan_coupons") else ""
    if action.get("coupon_discount"):
        step = _note_step("coupon_setting")
        step["verdict"] = "blocked"
        step["problems"].append(f"这一份要 {action['coupon_discount']} 折的直播价券，"
                                + (why or "这台电脑没开直播价券（config.json 的 platforms.xhs_plan_coupons）")
                                + "：不建；请运营在千帆手动建券，或者开了以后点「重新预览」")
        block["steps"].append(step)
        return None
    if why:
        block["facts"].append(_fact("直播价券", why + "：这一份只读口令、不建券（更新机器人以后点「重新预览」）"))
    return "off"


def _note_run(step: dict, run: CliRun) -> None:
    """One more command of a step that runs several (the 直播价券's reads): its command line after the others, its exit
    code when the ones before ended 0, the seconds added."""
    command = _masked(run.command())
    step["command"] = _clip(f"{step['command']} ； {command}" if step["command"] else command, 1000)
    if step["exit_code"] in (None, 0):
        step["exit_code"] = run.exit_code
    step["seconds"] = round(float(step["seconds"] or 0) + float(run.seconds or 0), 1)


def _read_failed(step: dict, run: CliRun, data, what: str) -> None:
    step["verdict"] = _EXIT_VERDICT.get(run.exit_code) or _code_verdict(_code_of(data, run.stderr)) or "error"
    step["outcome"] = "FAILED"
    failed = run.exit_code or run.error or run.stopped
    step["problems"].append(f"{what}：" + (_exit_problem(run) if failed else "命令没有输出能用的结果"))


def _int_of(value) -> Optional[int]:
    if _is_int(value):
        return value
    if isinstance(value, str) and re.fullmatch(r"-?\d{1,15}", value.strip()):
        return int(value.strip())
    return None


def _item_entries(data, ids: list) -> dict:
    """``xhs item --item-id=a,b --raw``'s answer, by item: ``{id: {"min", "max" (分), "buyable", "title"}}``.  The real
    answer (2026-11-25): ``{"site", "notFound": [ids], "items": [{"item": {"item_id", "item_name",
    "item_name_with_brand_name", "min_price", "max_price", "buyable", …}, "skus": […]}]}``.  An entry whose id is not
    asked for, a second one of an id (``"twice"``), or an id the answer lists in ``notFound`` (``"gone"``) gives no
    price."""
    entries = []
    if isinstance(data, list):
        entries = data
    elif isinstance(data, dict):
        entries = next((data[k] for k in ("items", "results", "data") if isinstance(data.get(k), list)),
                       [data] if isinstance(data.get("item"), dict) else [])
    gone = {str(i) for i in data.get("notFound") or [] if isinstance(i, (str, int))} if isinstance(data, dict) else set()
    out: dict = {i: {"min": None, "max": None, "buyable": None, "title": "", "gone": True} for i in ids if i in gone}
    for entry in entries:
        if not isinstance(entry, dict):
            continue
        item = entry.get("item") if isinstance(entry.get("item"), dict) else entry
        ident = next((str(v) for v in (item.get("id"), item.get("item_id"), item.get("itemId"), entry.get("itemId"),
                                       entry.get("item_id"), entry.get("id")) if v not in (None, "")), "")
        if not ident and len(ids) == 1 and len(entries) == 1:
            ident = ids[0]
        if ident not in ids or ident in gone:
            continue
        if ident in out:
            out[ident] = {"min": None, "max": None, "buyable": None, "title": "", "twice": True}
            continue
        low, high = _int_of(item.get("min_price")), _int_of(item.get("max_price"))
        low = low if low is not None and low > 0 else None
        out[ident] = {"min": low, "max": high if high is not None and low is not None and high >= low else low,
                      "buyable": item.get("buyable") if isinstance(item.get("buyable"), bool) else None,
                      "title": _clip(item.get("item_name") or item.get("name") or item.get("title")
                                     or item.get("item_name_with_brand_name") or "", 60),
                      "skus": _sku_ids(entry.get("skus"))}
    return out


def _sku_ids(skus) -> Optional[list]:
    """The SKU ids of an item of `xhs item --raw` that may be sold (``skuId``; one ``deleted`` true or ``buyable`` false is
    left out), None when the answer has no SKU list or a SKU without an id (2026-12-16: whether every SKU is in the
    单品直降, ``_activity_base``)."""
    if not isinstance(skus, list) or not skus:
        return None
    out = []
    for sku in skus:
        ident = str(next((v for v in (sku.get("skuId"), sku.get("sku_id"), sku.get("id")) if v not in (None, "")), "")
                    ) if isinstance(sku, dict) else ""
        if not _XHS_ID.match(ident):
            return None
        if sku.get("deleted") is True or sku.get("buyable") is False:
            continue
        if ident not in out:
            out.append(ident)
    return out


def _coupon_prices(cfg: dict, run_one, step: dict, ids: list) -> Optional[dict]:
    """The prices of these items now (`xhs item --item-id=a,b --raw`, read only), run as part of ``step``
    (``_item_entries``); None when it could not be read (``step`` says why)."""
    run = run_one([cfg["node"], CLI_FILES["xhs"], "item", "--item-id=" + ",".join(ids), "--raw"], "xhs", False)
    _note_run(step, run)
    data = parse_json(run.stdout)
    if run.exit_code != 0 or run.error or run.stopped or data is None:
        _read_failed(step, run, data, "每款的售价没读成")
        return None
    return _item_entries(data, ids)


# ── 小红书 单品直降 (2026-12-16): the 直播价券 on the activity price ───────────────────────────────────────────────
# In 2026-12 the shop's 小红书 items were in 「年终市集单品直降」 (85 折: 570 → 484).  A coupon made on the list price then
# (满 570 减 57) is of no use: the item sells at 484, under its threshold, and the creator's live price is missing
# (2026-12-15: two coupons made on 270 / 220 had to be ended by hand).  With ``platforms.xhs_price_activity`` (the
# sub-activity and its end, set by the boss for each activity) a coupon is made on the item's activity price while the
# activity runs: the item's enrolled rows are read with the CLI's guarded read (`xhs probe … search-signup-target`,
# the item id as keyword: the read guard lets only a registered read query through, never a write), and
#   - no row, or only rows 审核驳回 / 报名失败 / 撤销报名 / 已清退: its list price, as before;
#   - every SKU of the item that may be sold 活动中, each price at most the list price: the lowest activity price;
#   - anything else (a row 待审核 / 审核中 …, some SKUs only, a price not understood): no coupon (the boss is asked);
# a read that fails stops the coupons' preview (a coupon is never made on a price not known).  The execution reads them
# again and makes nothing whose price changed since (``_execute_coupons``).

XHS_PRICE_ACTIVITY_KEYS = ("sub_activity_id", "until", "name")
XHS_SIGNUP_PATH = "/api/edith/campaign/search-signup-target"   # 已报名商品 (src/read-guard.mjs: a read query)
XHS_SIGNUP_PER_PAGE = 50            # rows asked for one item (its SKUs); more than this: not read whole
XHS_SIGNUP_ACTIVE = 3               # 活动中: the buyer pays the activity price
XHS_SIGNUP_OUT = (4, 5, 6, 9)       # 审核驳回 / 报名失败 / 撤销报名 / 已清退: not in it
XHS_SIGNUP_NAMES = {2: "待审核", 3: "活动中", 4: "审核驳回", 5: "报名失败", 6: "撤销报名", 7: "撤销审核中", 8: "审核中",
                    9: "已清退", 12: "待价格审核", 13: "价格审核失败", 14: "价格反馈中", 15: "价格反馈失败",
                    16: "需调整价格", 17: "待处理"}      # (the CLI's activity-write STATUS_NAMES)


def xhs_price_activity_of(raw) -> dict:
    """config.json's ``platforms.xhs_price_activity``, checked: ``{"id": "<子活动 ID>" | "", "name": "…", "until": epoch |
    None, "problems": ["…"]}``.  Missing or ``{}``: off (``id`` ""), no problem.  Its end is required (an activity
    without one would price coupons on it for ever); a value that is not one is a problem, and the 直播价券 are then not
    previewed (never a coupon on the list price because the activity's setting was dropped)."""
    out = {"id": "", "name": "", "until": None, "problems": []}
    if raw is None or raw == {}:
        return out
    if not isinstance(raw, dict):
        out["problems"].append("platforms.xhs_price_activity 要是一个对象（{\"sub_activity_id\": …, \"until\": …}）")
        return out
    extra = sorted(str(k) for k in raw if k not in XHS_PRICE_ACTIVITY_KEYS)
    if extra:
        out["problems"].append(f"platforms.xhs_price_activity 不认识这些键：{'、'.join(extra)}")
    ident = str(raw.get("sub_activity_id") or "").strip()
    if _XHS_ID.match(ident):
        out["id"] = ident
    else:
        out["problems"].append("platforms.xhs_price_activity.sub_activity_id 要写子活动的 24 位 ID（千帆「营销活动」里"
                               "这个单品直降的子活动）")
    at, why = _wx_until(raw.get("until"))
    if why or at is None:
        out["problems"].append("platforms.xhs_price_activity.until 要写活动结束的时间（2026-12-25T23:59:59+08:00 或 2026-12-25）")
    out["until"] = at
    name = raw.get("name")
    if name not in (None, ""):
        if not isinstance(name, str) or not name.strip() or len(name.strip()) > 30 or _CONTROL.search(name):
            out["problems"].append("platforms.xhs_price_activity.name 要是 1–30 个字（比如「年终市集单品直降」）")
        else:
            out["name"] = name.strip()
    return out


def xhs_price_activity(cfg: dict, now: Optional[float] = None) -> Optional[dict]:
    """The 单品直降 the 直播价券 are priced on now: ``platforms.xhs_price_activity`` set, without a problem and not past its
    end (``_wx_clock``); else None (the list price, as before 2026-12-16)."""
    act = cfg.get("xhs_price_activity") if isinstance(cfg.get("xhs_price_activity"), dict) else {}
    if not act.get("id") or act.get("problems") or act.get("until") is None:
        return None
    return act if (_wx_clock() if now is None else float(now)) <= act["until"] else None


def _activity_name(act: dict) -> str:
    return act.get("name") or "单品直降"


def _yuan_fen(value) -> Optional[int]:
    """An amount in 元 (a number or its text, at most 2 decimals) as 分, None when it is none or not above 0."""
    if isinstance(value, bool) or not isinstance(value, (int, float, str)):
        return None
    try:
        number = Decimal(str(value).strip()) * 100
    except (InvalidOperation, ValueError):
        return None
    if not number.is_finite() or number <= 0 or number != number.to_integral_value():
        return None
    return int(number)


def _signup_rows(data, item: str) -> Optional[list]:
    """This item's rows of a `xhs probe … search-signup-target` answer (``api``'s report: the platform's answer under
    ``response``, ``{"success", "msg", "data": {"targets": [{"status", "activity_price" (元), "target_id",
    "sku_target_info": "<JSON text: item_id, sku_id, goods_price…>"}], "total"}}``): ``[{"sku", "status", "price" (分 or
    None)}]``; None when the answer is not a clean one (not sent or not answered, not ok, no list, a row not understood,
    more rows than were read).  An empty list comes as ``{"total": 0}`` with no ``targets``."""
    if not isinstance(data, dict) or data.get("executed") is not True or data.get("httpStatus") != 200:
        return None
    envelope = data.get("envelope") if isinstance(data.get("envelope"), dict) else {}
    answer = data.get("response")
    if envelope.get("ok") is not True or not isinstance(answer, dict) or answer.get("success") is not True:
        return None
    if answer.get("code") not in (None, 0) or not isinstance(answer.get("data"), dict):
        return None
    body = answer["data"]
    targets, total = body.get("targets"), body.get("total")
    if targets is None and total == 0:
        targets = []
    if not isinstance(targets, list) or not _is_int(total) or total > len(targets):
        return None
    rows = []
    for target in targets:
        if not isinstance(target, dict):
            return None
        info = target.get("sku_target_info")
        if isinstance(info, str):
            info = parse_json(info)
        if not isinstance(info, dict):
            return None
        if str(info.get("item_id") or "") != item:
            continue                             # (the keyword search may give another item's rows)
        sku = str(info.get("sku_id") or target.get("target_id") or "")
        if not _is_int(target.get("status")) or not _XHS_ID.match(sku):
            return None
        rows.append({"sku": sku, "status": target["status"], "price": _yuan_fen(target.get("activity_price"))})
    return rows


def _signup_read(cfg: dict, run_one, step: dict, act: dict, item: str) -> Optional[list]:
    """This item's rows in the activity (``_signup_rows``): one guarded read query (`xhs probe --path=…search-signup-target
    --method=POST --body-file=… --execute`: the CLI sends only a read query it has registered; --execute is what makes a
    probe send at all), the body in a private temp file removed afterwards, run as part of ``step``; None when not read
    (``step`` says why)."""
    import tempfile

    body = {"sub_activity_id": act["id"], "page": 1, "per_page": XHS_SIGNUP_PER_PAGE, "target_status_list": [],
            "keyword": item, "keyword_type": "item"}
    fd, path = tempfile.mkstemp(prefix="webot-xhs-signup-", suffix=".json")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(body, f, ensure_ascii=False)
        run = run_one([cfg["node"], CLI_FILES["xhs"], "probe", f"--path={XHS_SIGNUP_PATH}", "--method=POST",
                       f"--body-file={path}", "--execute"], "xhs", False)
    finally:
        try:
            os.unlink(path)
        except OSError:
            pass
    _note_run(step, run)
    data = parse_json(run.stdout)
    rows = _signup_rows(data, item) if run.exit_code == 0 and not run.error and not run.stopped else None
    if rows is None:
        _read_failed(step, run, data, f"ID 尾号 {item[-4:]} 在「{_activity_name(act)}」里的活动价没读成")
        return None
    return rows


def _activity_base(rows: list, price: dict) -> tuple:
    """``(base 分 or None, why, note, activity)`` of one item by its rows in the activity (``_signup_rows``) and its
    price now (``_item_entries``): not in it, its list price; every SKU that may be sold 活动中 at a price at most the
    list price, the lowest activity price (``activity`` True); else no base and why (in plain words)."""
    low_list = price.get("min")
    rows = [r for r in rows if r["status"] not in XHS_SIGNUP_OUT]
    if not rows:
        return low_list, "", "", False
    waiting = sorted({XHS_SIGNUP_NAMES.get(r["status"], f"状态 {r['status']}") for r in rows
                      if r["status"] != XHS_SIGNUP_ACTIVE})
    if waiting:
        return None, f"这款在活动里有 SKU 是「{'、'.join(waiting)}」：活动价还定不下来", "", False
    if any(r["price"] is None for r in rows):
        return None, "这款的活动价读出来看不懂", "", False
    skus = price.get("skus")
    if not skus:
        return None, "读不到这款的 SKU：确认不了是不是每个 SKU 都报了活动", "", False
    active = {r["sku"]: r["price"] for r in rows}
    lacking = [s for s in skus if s not in active]
    if lacking:
        return None, (f"这款 {len(skus)} 个 SKU 里只有 {len(skus) - len(lacking)} 个在活动里：活动价和售价混着，"
                      "门槛定不下来"), "", False
    prices = [active[s] for s in skus]
    low, high = min(prices), max(prices)
    if low_list is None or low > low_list:
        return None, (f"活动价 {_fen_text(low)} 元比现在的售价"
                      f"{' ' + _fen_text(low_list) + ' 元' if low_list else '（没读到）'}还高：不对劲"), "", False
    note = "" if low == high else (f"各 SKU 活动价不一样（最低 {_fen_text(low)}、最高 {_fen_text(high)} 元），"
                                   "门槛和直播价按最低价算")
    return low, "", note, True


def _coupon_bases(cfg: dict, run_one, step: dict, items: list, prices: dict) -> Optional[dict]:
    """``{item: {"base" (分 or None), "why", "note", "activity"}}``: the price each coupon is made on, its list price,
    or while ``platforms.xhs_price_activity`` runs (``xhs_price_activity``) its activity price (``_activity_base``:
    each item read, run as part of ``step``).  None when a read failed or the setting is not usable (``step`` says why:
    nothing is made on a price not known)."""
    setting = cfg.get("xhs_price_activity") if isinstance(cfg.get("xhs_price_activity"), dict) else {}
    if setting.get("problems"):
        step["verdict"], step["outcome"] = "error", "FAILED"
        step["problems"].append("这台电脑的单品直降设置写得不对（" + "；".join(setting["problems"])[:300]
                                + "）：券的门槛要按活动价算，先改好 config.json 再预览，一张券都不建")
        return None
    act = xhs_price_activity(cfg)
    out = {}
    for item in items:
        price = prices.get(item) or {}
        if act is None:
            out[item] = {"base": price.get("min"), "why": "", "note": "", "activity": False}
            continue
        rows = _signup_read(cfg, run_one, step, act, item)
        if rows is None:
            return None
        base, why, note, activity = _activity_base(rows, price)
        out[item] = {"base": base, "why": why, "note": note, "activity": activity}
    return out


def _coupon_view(raw: dict) -> dict:
    """One coupon of `xhs coupons --raw`, as it is checked: its template id, names, status, threshold and discount (分),
    claim and use windows (seconds), stock (-1 unlimited), channel, the items it is for."""
    basic = raw.get("basic_info") if isinstance(raw.get("basic_info"), dict) else {}
    money = raw.get("discount_info") if isinstance(raw.get("discount_info"), dict) else {}
    limit = (raw.get("use_limit") or {}).get("product_use_limit") if isinstance(raw.get("use_limit"), dict) else None
    items = (limit or {}).get("item_id") if isinstance(limit, dict) else None
    items = [str(i) for i in items] if isinstance(items, list) else [str(items)] if items not in (None, "") else []
    claim = basic.get("claim_time_config") if isinstance(basic.get("claim_time_config"), dict) else {}
    use = basic.get("use_time_config") if isinstance(basic.get("use_time_config"), dict) else {}
    amount = ((raw.get("claim_limit") or {}).get("claim_amount_info") or {}) if isinstance(raw.get("claim_limit"), dict) else {}
    return {"id": _clip(basic.get("template_id") or "", 40),
            "names": {str(basic.get(k) or "") for k in ("template_name", "activity_name")} - {""},
            "status": _int_of(basic.get("display_status")),
            "threshold": _int_of(money.get("threshold_amount_fen")), "discount": _int_of(money.get("discount_amount_fen")),
            "claim": (_int_of(claim.get("claim_start_ts_second")), _int_of(claim.get("claim_end_ts_second"))),
            "use": (_int_of(use.get("use_start_ts_second")), _int_of(use.get("use_end_ts_second"))),
            "stock": _int_of(amount.get("total_stock")) if isinstance(amount, dict) else None,
            "channel": basic.get("promotion_channel"), "items": items}


def _coupon_listing(cfg: dict, run_one, step: dict, nick: str) -> Optional[list]:
    """Her 买手专属券 (`xhs coupons --channel=57 --name=<昵称> --all --raw`, read only), as ``_coupon_view``s, run as part
    of ``step``; None when not read, or not read whole (``complete`` false: ``step`` says why).  The platform filters
    ``--name`` on the ACTIVITY name only (real tries, 2026-11-25: 「<昵称>专属券」, the template name, gives nothing), so
    the search is her nickname, the start of every activity name this module gives (「<昵称>-<短名>-9折」); the boss's
    hand-made coupons have other names and are not found so (her plan's ``coupons`` count is what says she has one)."""
    run = run_one([cfg["node"], CLI_FILES["xhs"], "coupons", f"--channel={COUPON_CHANNEL}", f"--name={nick}", "--all",
                   "--raw"], "xhs", False)
    _note_run(step, run)
    data = parse_json(run.stdout)
    rows = data.get("coupons") if isinstance(data, dict) else None
    if run.exit_code != 0 or run.error or run.stopped or not isinstance(rows, list):
        _read_failed(step, run, data, "她的买手专属券没读成")
        return None
    if data.get("complete") is False:
        _read_failed(step, run, data, "她的买手专属券没读完整")
        step["problems"][-1] = "她的买手专属券没读完整（complete 是 false）：不知道哪几张在，先不下结论"
        return None
    return [_coupon_view(c) for c in rows if isinstance(c, dict)]


def _coupon_of(listed, item: str, names=(), prefix: str = "") -> Optional[dict]:
    """The coupon of ``listed`` for this item (``use_limit.product_use_limit.item_id``) that is hers by its names: its
    template or activity name one of ``names``, or (``prefix``, 「<昵称>-」) its activity name starting with it; 领取中
    first; None when there is none.  Never by the item alone: the search finds any coupon whose activity name holds the
    text, another buyer's on the same item too."""
    wanted = set(names or ())
    found = [c for c in listed or [] if item in c["items"]
             and (c["names"] & wanted or (prefix and any(n.startswith(prefix) for n in c["names"])))]
    found.sort(key=lambda c: c["status"] != COUPON_LIVE_STATUS)
    return found[0] if found else None


def _coupon_live(coupon: Optional[dict]) -> Optional[int]:
    """The live price (分) a coupon gives, when it is 领取中 and its threshold and discount make one; else None."""
    if not coupon or coupon["status"] != COUPON_LIVE_STATUS:
        return None
    threshold, discount = coupon["threshold"], coupon["discount"]
    return threshold - discount if threshold and discount and 0 < discount < threshold else None


def _coupon_state(coupon: Optional[dict]) -> str:
    if coupon is None:
        return ""
    live = _coupon_live(coupon)
    money = f"满 {_fen_text(coupon['threshold'])} 减 {_fen_text(coupon['discount'])}"
    if live is not None:
        return f"「{'、'.join(sorted(coupon['names']))[:40]}」，{money}，直播价 {_fen_text(live)} 元，领取中"
    return f"「{'、'.join(sorted(coupon['names']))[:40]}」，{money}，不在领取中（状态 {coupon['status']}）"


def _coupon_mismatch(coupon: dict, entry: dict, spec: dict) -> list:
    """What a coupon read back says otherwise than the one sent ([] = it is that one)."""
    out = []
    if coupon["threshold"] != entry["price"] or coupon["discount"] != entry["discount"]:
        out.append(f"满 {_fen_text(coupon['threshold'])} 减 {_fen_text(coupon['discount'])}"
                   f"（发的是满 {_fen_text(entry['price'])} 减 {_fen_text(entry['discount'])}）")
    if coupon["status"] != COUPON_LIVE_STATUS:
        out.append(f"状态 {coupon['status']}（不是领取中）")
    for key, what in (("claim", "领取时间"), ("use", "使用时间")):
        got = coupon[key]
        if any(g is None or abs(g - want) > COUPON_WINDOW_SLACK_SEC for g, want in zip(got, (spec["start"], spec["end"]))):
            out.append(f"{what}和发的不一样")
    if coupon["stock"] not in (None, -1):
        out.append(f"限量 {coupon['stock']} 张（发的是不限量）")
    if coupon["channel"] not in (None, COUPON_CHANNEL, str(COUPON_CHANNEL)):
        out.append(f"渠道 {coupon['channel']}")
    return out


def _coupon_spec(action: dict, cfg: dict, run_one, block: dict, buyer: dict, tail: str, targets: list,
                 rows: Optional[dict], context: dict) -> Optional[dict]:
    """The 直播价券 of her plan, for the approval (``run["coupons"]``): ``{"nick", "ratio", "start", "end", "make": [{item_id,
    price, discount, name}], "have": [item id], "skip": [{item_id, why}]}``.  ``targets`` (``(item id, title)``): every
    item in scope; ``rows`` (``_plan_rows``) of her running plan, None for a new one.  An item with a coupon there is
    left alone (``have``); one whose coupons the plan does not say, without its own plan id, with a coupon of hers 领取中
    the plan does not count, whose price is not read, that cannot be bought, under the Mac's price floor: ``skip``
    (said; the others go on); the rest are read for their price (``_coupon_prices``) and made at ``ratio``.  Facts for
    the operator: the rule, each item, what will lack one.  None when a read failed (its step says why)."""
    ratio = action.get("coupon_discount") or COUPON_DEFAULT
    lim = cfg.get("limits") or _limits(None)
    floor = Decimal(str(lim["min_price_ratio"]))
    start, end = coupon_window(float(context.get("now") or time.time()))
    nick = coupon_nick(buyer.get("nick")) or coupon_nick(f"达人{tail}") or "达人"
    coupon_name = f"{nick}专属券"
    titles = {item: title or (catalog_item(context.get("catalog"), "xhs", item) or {}).get("title") or ""
              for item, title in targets}
    have, need, skip = [], [], []
    for item, _ in targets:
        row = (rows or {}).get(item) if rows is not None else {"known": True, "coupons": 0, "plan_id": "new"}
        if row is None or not row["known"]:
            skip.append({"item_id": item, "why": "读不到这款在她计划里有没有券：不建，免得建出第二张"})
        elif row["coupons"] >= 1:
            have.append(item)
        elif not row["plan_id"]:
            skip.append({"item_id": item, "why": "读不到这款在计划里的编号（planId）：券绑不上，不建"})
        else:
            need.append(item)
    listed = None
    if rows is not None:                         # her plan already: her coupons as they are (one not counted: not made)
        step = _note_step("coupon_list")
        block["steps"].append(step)
        listed = _coupon_listing(cfg, run_one, step, nick)
        if listed is None and need:
            return None
        if listed is None:                       # (nothing to make: only what the read-back will say is not seen now)
            why = "；".join(step["problems"])
            step["verdict"], step["outcome"], step["problems"] = "ready", "", []
            step["facts"].append(_fact("她已有的券", f"没读到（{_clip(why, 200)}）：执行时会再读"))
        else:
            step["verdict"] = "ready"
            step["raw"] = f"按活动名「{nick}」读到 {len(listed)} 张买手专属券"
            for item in list(need):
                found = _coupon_of(listed, item, {coupon_name}, f"{nick}-")
                if _coupon_live(found) is not None:
                    need.remove(item)
                    skip.append({"item_id": item, "why": f"券列表里这款已经有一张{_coupon_state(found)}，她的计划里却没算上："
                                                         "不再建，请运营在千帆核对"})
    make, notes, basis = [], {}, {}
    if need:
        step = _note_step("coupon_prices")
        block["steps"].append(step)
        prices = _coupon_prices(cfg, run_one, step, need)
        if prices is None:
            return None
        step["raw"] = json.dumps({i[-4:]: {k: (len(v) if k == "skus" and isinstance(v, list) else v)
                                           for k, v in (prices.get(i) or {}).items() if k != "title"} for i in need},
                                 ensure_ascii=False)
        sellable = []
        for item in need:
            price = prices.get(item) or {}
            titles[item] = titles.get(item) or price.get("title") or ""
            if price.get("twice") or price.get("min") is None:
                skip.append({"item_id": item, "why": "读不到这款现在的售价" + (
                    "（读到两行）" if price.get("twice") else "（千帆说找不到这个商品：notFound）" if price.get("gone") else "")
                             + "：不建券"})
            elif price.get("buyable") is not True:
                skip.append({"item_id": item, "why": "千帆说这款现在不能买（buyable 不是 true）：不建券"})
            else:
                sellable.append(item)
        # (2026-12-16: during a 单品直降 the price a coupon is made on is the activity price, ``_coupon_bases``)
        bases = _coupon_bases(cfg, run_one, step, sellable, prices) if sellable else {}
        if bases is None:
            return None
        step["verdict"] = "ready"
        entries = []
        for item in sellable:
            price, base = prices[item], bases[item]
            listed_price = _amount((catalog_item(context.get("catalog"), "xhs", item) or {}).get("price"))
            amounts = coupon_amounts(base["base"], ratio) if base["base"] is not None else None
            word = "活动价" if base["activity"] else "售价"
            if base["base"] is None:
                why = base["why"] + "：不建这款的券，请店主看一下"
            elif amounts is None:
                why = f"{word} {_fen_text(base['base'])} 元算不出直播价：不建券"
            elif (Decimal(amounts[2]) < Decimal(price["min"]) * floor
                  or (listed_price is not None and Decimal(amounts[2]) / 100 < listed_price * floor)):
                why = (f"直播价 {_fen_text(amounts[2])} 元低于售价 / 商品目录价的 {int(floor * 100)}%"
                       "（这台电脑的 min_price_ratio），不能用：不建券")
            else:
                why = ""
            if why:
                skip.append({"item_id": item, "why": why})
                continue
            entries.append({"item_id": item, "price": amounts[0], "discount": amounts[1]})
            said = [base["note"]] if base["note"] else []
            if base["activity"]:
                basis[item] = price["min"]
            elif price["max"] != price["min"]:
                said.append(f"各 SKU 价格不一样（最低 {_fen_text(price['min'])}、最高 {_fen_text(price['max'])} 元），"
                            "门槛和直播价按最低价算")
            if listed_price is not None and abs(listed_price * 100 - price["min"]) >= 1:
                said.append(f"商品目录里记的是 {_plain_price(listed_price)} 元（目录旧了？券按千帆现在的价）")
            notes[item] = "；".join(said)
        names = coupon_names(nick, [(e["item_id"], titles.get(e["item_id"], "")) for e in entries], ratio)
        make = [{**e, "name": names[e["item_id"]]} for e in entries]
    spec = {"nick": nick, "ratio": ratio, "start": start, "end": end, "make": make, "have": have, "skip": skip}
    _coupon_facts(block, spec, titles, notes, listed, coupon_name, basis, xhs_price_activity(cfg))
    return spec


def _coupon_facts(block: dict, spec: dict, titles: dict, notes: dict, listed, coupon_name: str,
                  basis: Optional[dict] = None, activity: Optional[dict] = None) -> None:
    """What the operator reads of a 口令's 直播价券 before approving: the rule and the names, each item, what will lack
    one (the execution then is no plain success: the reply waits for a person).  ``basis`` (2026-12-16): the items
    made on their activity price (``_coupon_bases``) and their list price (分); ``activity`` the 单品直降 running."""
    basis = basis or {}
    when = (f"{datetime.fromtimestamp(spec['start'], _BEIJING):%Y-%m-%d} 0 点起到 "
            f"{datetime.fromtimestamp(spec['end'], _BEIJING):%Y-%m-%d} 0 点（一年）")
    made, have, skip = spec["make"], spec["have"], spec["skip"]
    rule = "满活动价减到" if basis and len(basis) == len(made) else "满售价（单品直降期间按活动价）减到" if basis else "满售价减到"
    head = (f"执行时给她计划里 {len(made)} 款各建一张买手专属券（{spec['ratio']} 折：{rule} {spec['ratio']} 折、取整到元；"
            f"{when}，不限量，渠道 {COUPON_CHANNEL}），券名「{coupon_name}」，每张建完读回核验" if made else
            "这一份不用建券：执行时只读回她每款的券")
    if have:
        head += f"；已经有券的 {len(have)} 款不动"
    block["facts"].append(_fact("直播价券", head))
    if activity and basis:
        until = datetime.fromtimestamp(activity["until"], _BEIJING)
        block["facts"].append(_fact("单品直降", f"「{_activity_name(activity)}」到 {until:%m-%d %H:%M}：{len(basis)} 款的券按活动价"
                                             "建；活动结束后这些券照样能用，但到手价会变高（原价减同样的钱）。到时用「结束旧券再建新券」"
                                             "（xhs.coupon_replace）换成按原价的券"))
    n = 0
    for entry in made:
        n += 1
        item = entry["item_id"]
        price = (f"活动价 {_fen_text(entry['price'])} 元（售价 {_fen_text(basis[item])}）" if item in basis
                 else f"售价 {_fen_text(entry['price'])} 元")
        text = (f"{titles.get(item) or '（目录里没有标题）'}（ID 尾号 {item[-4:]}）：{price} → "
                f"满 {_fen_text(entry['price'])} 减 {_fen_text(entry['discount'])}，直播价 "
                f"{_fen_text(entry['price'] - entry['discount'])} 元；券「{entry['name']}」")
        block["facts"].append(_fact(f"券 {n}", text + (f"（{notes[item]}）" if notes.get(item) else "")))
    dead = []
    for item in have:
        n += 1
        found = _coupon_of(listed, item, {coupon_name}, f"{spec['nick']}-") if listed is not None else None
        if found is not None and _coupon_live(found) is None:
            dead.append(item)
        state = (_coupon_state(found) or f"按活动名「{spec['nick']}」在券列表里没找到它：老板手建的券名字不一样时找不到，"
                                         "执行后它的直播价不报")
        block["facts"].append(_fact(f"券 {n}", f"{titles.get(item) or '（目录里没有标题）'}（ID 尾号 {item[-4:]}）：已经有券"
                                             f"（{state}），不动"))
    for entry in skip:
        n += 1
        item = entry["item_id"]
        block["facts"].append(_fact(f"券 {n}", f"{titles.get(item) or '（目录里没有标题）'}（ID 尾号 {item[-4:]}）："
                                             f"{entry['why']}"))
    if skip or dead:
        block["facts"].append(_fact("直播价券（注意）", f"有 {len(skip) + len(dead)} 款执行以后还是没有能用的直播价券"
                                                    "（上面写了为什么；已经有券的不会再建第二张）：执行结果不会算成功，回复不会自动发出，"
                                                    "要运营自己回她"))


def _coupon_plan(value, action: dict, items: list, made: bool) -> dict:
    """The 直播价券 of an approval (``check_plan``; the Mac's preview wrote it, ``_coupon_spec``), held to the shop's rule:
    its 折 the action's (9 unless ``coupon_discount``), each coupon's discount exactly that 折 of its price
    (``coupon_amounts``), the window today 00:00 Beijing to the same day a year later (``coupon_window``), the names
    「<昵称>专属券」 / 「<昵称>-<短名>-<折>折」, each item once; a new plan's coupons are its items exactly, nothing there yet;
    her plan's cover every product of hers in it."""
    if not isinstance(value, dict) or set(value) - {"nick", "ratio", "start", "end", "make", "have", "skip"}:
        raise _err("bad_plan", "直播价券的批准格式不对")
    ratio = action.get("coupon_discount") or COUPON_DEFAULT
    if value.get("ratio") != ratio:
        raise _err("bad_plan", f"直播价券的折扣和动作对不上（动作是 {ratio} 折）")
    nick = value.get("nick")
    if not isinstance(nick, str) or not nick or coupon_nick(nick) != nick:
        raise _err("bad_plan", "直播价券名字里的昵称不对")
    start, end = value.get("start"), value.get("end")
    if not (_is_int(start) and _is_int(end)) or coupon_window(start) != (start, end):
        raise _err("bad_plan", "直播价券的时间不对（要从北京时间 0 点起，到一年后的同一天）")
    lists = {k: value.get(k) if value.get(k) is not None else [] for k in ("make", "have", "skip")}
    if not all(isinstance(v, list) for v in lists.values()):
        raise _err("bad_plan", "直播价券的批准格式不对")
    seen, make, skip = [], [], []
    suffix = f"-{ratio}折"
    for entry in lists["make"]:
        if not isinstance(entry, dict) or set(entry) != {"item_id", "price", "discount", "name"}:
            raise _err("bad_plan", "每张直播价券写成 {item_id, price, discount, name}")
        item = _text_id(entry.get("item_id"), _XHS_ID, "bad_plan", "商品 ID")
        amounts = coupon_amounts(entry.get("price"), ratio)
        if amounts is None or entry.get("discount") != amounts[1]:
            raise _err("bad_plan", f"商品 {item} 的直播价券不是 {ratio} 折：满 {entry.get('price')} 减 {entry.get('discount')}（分）")
        name = entry.get("name")
        short = name[len(nick) + 1:-len(suffix)] if isinstance(name, str) and name.startswith(f"{nick}-") \
            and name.endswith(suffix) else ""
        if not short or _u16(short) > COUPON_SHORT_MAX + 4 or not all(ch.isalnum() for ch in short):
            raise _err("bad_plan", f"商品 {item} 的直播价券名字不对：{_clip(name, 40)}")
        seen.append(item)
        make.append({"item_id": item, "price": amounts[0], "discount": amounts[1], "name": name})
    have = [_text_id(i, _XHS_ID, "bad_plan", "商品 ID") for i in lists["have"]]
    seen += have
    for entry in lists["skip"]:
        if not isinstance(entry, dict) or set(entry) != {"item_id", "why"}:
            raise _err("bad_plan", "不建券的商品写成 {item_id, why}")
        item = _text_id(entry.get("item_id"), _XHS_ID, "bad_plan", "商品 ID")
        seen.append(item)
        skip.append({"item_id": item, "why": _clip(_CONTROL.sub(" ", str(entry.get("why") or "")), 160)})
    if len(set(seen)) != len(seen) or not (1 <= len(seen) <= PLAN_ITEMS_MAX):
        raise _err("bad_plan", "直播价券的商品要各写一次，1–80 款")
    hers = {i["item_id"] for i in items}
    if made and (have or set(seen) != hers):
        raise _err("bad_plan", "新计划的直播价券要正好是计划里的这几款")
    if not made and not hers <= set(seen):
        raise _err("bad_plan", "她计划里的商品有的没在直播价券的批准里")
    return {"nick": nick, "ratio": ratio, "start": start, "end": end, "make": make, "have": have, "skip": skip}


def _plan_rows_read(cfg: dict, run_one, step: dict, group_id: str) -> Optional[dict]:
    """Her plan's item rows now (`xhs direct-plans --group-id …`, read only, no --raw: ``_plan_rows``), run as part of
    ``step``; None when not read, another plan, or one not running any more (``step`` says why)."""
    run = run_one([cfg["node"], CLI_FILES["xhs"], "direct-plans", f"--group-id={group_id}"], "xhs", False)
    _note_run(step, run)
    data = parse_json(run.stdout)
    head = data.get("group") if isinstance(data, dict) else None
    if run.exit_code != 0 or run.error or run.stopped or not isinstance(head, dict) or head.get("groupId") != group_id:
        _read_failed(step, run, data, "她计划里每款的券数没读成")
        return None
    if head.get("status") not in PLAN_LIVE:
        step["outcome"] = "FAILED"
        step["problems"].append(f"她的定向计划不在推广中了（{head.get('statusLabel') or head.get('status')}）：不建券")
        return None
    return _plan_rows(data)


def _coupon_answer(run: CliRun, data) -> tuple:
    """``(kind, why, stop)`` of one batch-create-coupons run: "ok" (the platform said yes: HTTP 200, the envelope ok,
    code 0, success), "refused" (it said no, plainly), "not_sent" (the CLI sent nothing), "unclear" (sent, its answer
    not clean or none: a timeout, an HTTP 5xx, a 「timeout」 in the answer …); ``stop``: no more creates after it (login,
    risk control, another account).  The envelope's ``login`` / ``riskControl`` say whether the answer is a login page /
    a risk-control page (true: the session is gone / a check is asked for); false or missing on a normal answer (real
    answers, 2026-11-25: ``"login": false`` with every success)."""
    envelope = data.get("envelope") if isinstance(data, dict) and isinstance(data.get("envelope"), dict) else {}
    stop = run.exit_code in (76, 77, 79) or envelope.get("riskControl") is True or envelope.get("login") is True
    if not isinstance(data, dict):
        if run.exit_code == 2 or (stop and not _may_have_sent(run)):
            return "not_sent", _exit_problem(run), stop
        return "unclear", _exit_problem(run) if (run.exit_code or run.error or run.stopped) else "命令没有输出", stop
    if data.get("executed") is not True:
        if run.exit_code in (0, 2) and not _may_have_sent(run):
            return "not_sent", "命令说没有发（executed 不是 true）", stop
        return "unclear", _exit_problem(run), stop
    response = data.get("response") if isinstance(data.get("response"), dict) else None
    http = data.get("httpStatus")
    msg = _clip((response or {}).get("msg") or envelope.get("message") or "", 120)
    if (run.exit_code == 0 and http == 200 and envelope.get("ok") is True and response is not None
            and response.get("code") == 0 and response.get("success") is True):
        return "ok", "", stop
    if envelope.get("riskControl") is True:
        return "refused", "平台要验证（风控）" + (f"：{msg}" if msg else ""), True
    if envelope.get("login") is True:
        return "refused", "千帆登录失效", True
    timeout = re.search(r"timeout|超时|timed out", msg, re.I)
    if (http == 200 and response is not None and not timeout
            and (response.get("success") is False or (_is_int(response.get("code")) and response["code"] != 0))):
        return "refused", f"平台没建：{msg or response.get('code')}", stop
    return "unclear", f"平台的答复不清楚（HTTP {http}{'：' + msg if msg else ''}）", stop


def _coupon_create(cfg: dict, run_one, body: dict) -> CliRun:
    """One batch-create-coupons request, WITH --execute (sent once: never again), its body in a private temp file (0600:
    ``mkstemp``) removed afterwards."""
    import tempfile

    fd, path = tempfile.mkstemp(prefix="webot-xhs-coupon-", suffix=".json")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(body, f, ensure_ascii=False)
        return run_one([cfg["node"], CLI_FILES["xhs"], "api", f"--path={COUPON_PATH}", "--method=POST",
                        f"--body-file={path}", "--execute"], "xhs", True)
    finally:
        try:
            os.unlink(path)
        except OSError:
            pass


def _execute_coupons(cfg: dict, plan: dict, run_one, record: dict, group_id: str) -> None:
    """The approval's 直播价券 (its 口令 read: ``_execute_sampled_plan``).  Read first (``coupon_read``): her plan's rows
    now (an item not in it any more, or with a coupon since: not made), her coupons (her plan already: one 领取中 the plan
    does not count: not made), the prices now (one changed since the preview, or not buyable now: STATE_CONFLICT, not
    made); then each coupon sent once (``coupons``: a login or risk-control answer stops the ones after it); then, after
    COUPON_READBACK_GAP_SEC, the read-back (``coupon_check``: her plan's counts and her coupons), which decides each
    item whatever the create's answer said.  The ``coupons`` step's outcome: VERIFIED_SUCCESS / NO_CHANGE_NEEDED when
    every item of hers has its coupon, else PARTIAL / FAILED / the unsure one (``COUPON_UNSURE``: it may be there);
    ``created.live_price`` only when her plan has one item and its coupon was read back 领取中."""
    spec = plan["coupons"]
    nick = spec["nick"]
    coupon_name = f"{nick}专属券"
    existing = plan["steps"][0] in ("code", "add")      # (her plan was there: the named shape's ``add`` too)
    order = [*(e["item_id"] for e in spec["make"]), *spec["have"], *(s["item_id"] for s in spec["skip"])]
    results: dict = {}                            # item -> (outcome, text)
    read = _note_step("coupon_read")
    record["steps"].append(read)
    step = _note_step("coupons")

    def give_up(why: str) -> None:
        step["outcome"] = "FAILED"
        step["problems"].append(why)
        record["steps"].append(step)
        record["problems"].append(f"直播价券没建：{why}")

    rows = _plan_rows_read(cfg, run_one, read, group_id)
    if rows is None:
        give_up("建之前读不到她的计划（上一步写了为什么），一张券都没发，平台没有动券")
        return
    listed = None
    if existing and spec["make"]:
        listed = _coupon_listing(cfg, run_one, read, nick)
        if listed is None:
            give_up("建之前读不到她已有的券（上一步写了为什么），一张券都没发，平台没有动券")
            return
    todo = []
    for entry in spec["make"]:
        item = entry["item_id"]
        row = rows.get(item)
        if row is None:
            results[item] = ("STATE_CONFLICT", "不在她的计划里了（预览以后移出去了？）：没建")
        elif not row["known"] or not row["plan_id"]:
            results[item] = ("FAILED", "读不到这款在计划里的券数或编号：没建")
        elif row["coupons"] >= 1:
            results[item] = ("there", "")          # (made by someone since the preview: left alone)
        elif _coupon_live(_coupon_of(listed, item, {coupon_name}, f"{nick}-")) is not None:
            results[item] = ("STATE_CONFLICT", "券列表里这款已经有一张（预览以后建的？），她的计划里却没算上：没再建，请运营在千帆核对")
        else:
            todo.append(entry)
    prices = _coupon_prices(cfg, run_one, read, [e["item_id"] for e in todo]) if todo else {}
    if prices is None:
        give_up("建之前读不到每款的售价（上一步写了为什么），一张券都没发，平台没有动券")
        return
    # (2026-12-16: the price each coupon is made on now: during a 单品直降 the activity price, read again)
    bases = _coupon_bases(cfg, run_one, read, [e["item_id"] for e in todo
                                               if (prices.get(e["item_id"]) or {}).get("buyable") is True], prices)
    if bases is None:
        give_up("建之前读不到每款的活动价（上一步写了为什么），一张券都没发，平台没有动券")
        return
    read["outcome"] = VERIFIED
    record["steps"].append(step)
    stop, answers, sent = "", {}, []
    for entry in todo:
        item = entry["item_id"]
        why = _price_moved(entry, prices.get(item) or {}, bases.get(item) or {})
        if why:
            results[item] = ("STATE_CONFLICT", why + "：没建；点「重新预览」")
            continue
        if stop:
            results[item] = ("FAILED", f"没有发：前面一张遇到{stop}，停下了")
            continue
        run = _coupon_create(cfg, run_one, coupon_body(spec, entry, rows[item]["plan_id"]))
        _note_run(step, run)
        step["execute"] = True
        kind, why, halt = _coupon_answer(run, parse_json(run.stdout))
        answers[item] = (kind, why)
        sent.append({"item": item[-4:], "answer": kind, "why": why, "exit": run.exit_code})
        if halt:
            stop = why or "登录或验证的问题"
    step["raw"] = json.dumps(sent, ensure_ascii=False)
    check = _note_step("coupon_check")
    record["steps"].append(check)
    if answers:
        time.sleep(COUPON_READBACK_GAP_SEC)
    after = _plan_rows_read(cfg, run_one, check, group_id)
    seen = _coupon_listing(cfg, run_one, check, nick)
    if after is not None and seen is not None:
        check["outcome"] = VERIFIED
    lives: dict = {}
    for entry in spec["make"]:
        item = entry["item_id"]
        if item in answers:
            results[item] = _coupon_made(answers[item], entry, spec, after, seen, coupon_name)
            found = _coupon_of(seen, item, {coupon_name, entry["name"]})
            if results[item][0] == VERIFIED:
                lives[item] = _coupon_live(found)
    for item in [*spec["have"], *(i for i, r in results.items() if r[0] == "there")]:
        results[item], lives[item] = _coupon_kept(item, after, seen, nick)
    for entry in spec["skip"]:
        results[entry["item_id"]] = ("FAILED", entry["why"])
    _coupon_end(step, record, results, order, spec)
    if len(order) == 1 and results[order[0]][0] in _DONE and lives.get(order[0]) is not None:
        record["created"]["live_price"] = _fen_text(lives[order[0]])


def _price_moved(entry: dict, price: dict, now: dict) -> str:
    """Why a coupon planned on ``entry["price"]`` is not sent now ("": the price it is made on is still that one): the
    item not buyable or its price not read (``price``: ``_coupon_prices``'), its activity price not settled or another
    (``now``: ``_coupon_bases``'), its list price another."""
    if now.get("base") == entry["price"] and price.get("buyable") is True:
        return ""
    was = _fen_text(entry["price"])
    if price.get("buyable") is not True:
        return "千帆说这款现在不能买" if price.get("min") is not None else "读不到这款现在的售价"
    if now.get("base") is None:
        return f"价格定不下来了（预览时按 {was} 元；现在{now.get('why') or '读不到'}）"
    if now.get("activity"):
        return f"价格变了（预览时按 {was} 元，现在活动价 {_fen_text(now['base'])} 元）"
    return f"售价变了（预览时 {was} 元，现在 {_fen_text(now['base'])} 元）"


def _coupon_made(answer: tuple, entry: dict, spec: dict, after: Optional[dict], seen: Optional[list],
                 coupon_name: str) -> tuple:
    """``(outcome, text)`` of a coupon sent, by the read-back (the create's own answer only where the read shows none)."""
    kind, why = answer
    item = entry["item_id"]
    if after is None or seen is None:
        return ("ACCEPTED_UNVERIFIED" if kind == "ok" else "INDETERMINATE",
                f"发出了（{'平台说建好了' if kind == 'ok' else why}），读回没读成：不要再建，过一会儿到千帆「买手专属券」核对")
    found = _coupon_of(seen, item, {coupon_name, entry["name"]})
    row = after.get(item) or {}
    count = row.get("coupons") if row.get("known") else None
    unclean = "" if kind == "ok" else f"（平台的答复是：{why}，可读回看到了）"
    if found is not None:
        wrong = _coupon_mismatch(found, entry, spec)
        if wrong:
            return "CHANGED_WITH_SIDE_EFFECT", "券建了，但读回的和发的不一样：" + "；".join(wrong)
        if count == 1:
            return VERIFIED, f"建好了，读回核验通过：{_coupon_state(found)}{unclean}"
        if count and count > 1:
            return "CHANGED_WITH_SIDE_EFFECT", f"券建了，可她的计划里这款现在有 {count} 张券：请运营在千帆看一下"
        return "ACCEPTED_UNVERIFIED", "券列表里有了，可她的计划里这款还没显示有券：过一会儿到千帆核对，不要再建"
    if count and count >= 1:
        return "ACCEPTED_UNVERIFIED", "她的计划里这款有券了，可券列表里没找到这一张（名字对不上？）：直播价没核验"
    if kind == "ok":
        return "ACCEPTED_UNVERIFIED", "平台说建好了，读回还没看到：不要再建，过一会儿到千帆「买手专属券」核对"
    if kind in ("refused", "not_sent"):
        return "FAILED", ("平台没建" if kind == "refused" else "没有发出去") + f"：{why}"
    return "INDETERMINATE", f"发出了，结果不明（{why}），读回没看到：不要再建，过一会儿到千帆「买手专属券」核对"


def _coupon_kept(item: str, after: Optional[dict], seen: Optional[list], nick: str) -> tuple:
    """``((outcome, text), live)`` of an item that had its coupon already (left alone): NO_CHANGE_NEEDED, its live price
    when the read-back shows one of hers by its names (``_coupon_of``) 领取中; one of hers not 领取中 is no live price
    (FAILED: nothing was written, a person looks); one the listing does not find (the boss's hand-made ones have other
    names) is there all the same (her plan counts it), its price not said."""
    row = (after or {}).get(item) or {}
    if after is not None and row.get("known") and not row.get("coupons"):
        return ("FAILED", "预览时这款有券，现在她的计划里没有了：这次没补（点「重新预览」）"), None
    found = _coupon_of(seen, item, {f"{nick}专属券"}, f"{nick}-") if seen is not None else None
    if found is not None and _coupon_live(found) is None:
        return ("FAILED", f"已经有一张券{_coupon_state(found)}：这款还是没有能用的直播价；不会再建第二张，请运营在千帆看"), None
    if found is None:
        return ("NO_CHANGE_NEEDED", f"已经有券，没动（她的计划里算着；按活动名「{nick}」在券列表里没找到它，"
                                    "老板手建的名字不一样时找不到：直播价没核验）"), None
    return ("NO_CHANGE_NEEDED", f"已经有券，没动：{_coupon_state(found)}"), _coupon_live(found)


def _coupon_end(step: dict, record: dict, results: dict, order: list, spec: dict, what: str = "直播价券") -> None:
    """The ``coupons`` step's facts (each item: made / there / not, and why), outcome and the record's one line (``what``
    first: 换券's own) when not every item of hers has her coupon now."""
    names = {e["item_id"]: e["name"] for e in spec["make"]}
    words = {VERIFIED: "建好了", "NO_CHANGE_NEEDED": "本来就有"}
    for n, item in enumerate(order, 1):
        outcome, text = results[item]
        head = f"「{names[item]}」" if item in names else f"ID 尾号 {item[-4:]}"
        step["facts"].append(_fact(f"券 {n}", f"{head}：{text}" if text else f"{head}：{words.get(outcome, outcome)}"))
        if outcome not in _DONE:
            step["problems"].append(_clip(f"{head}：{text or outcome}", 300))
    outs = [results[i][0] for i in order]
    unsure = [o for o in outs if o in COUPON_UNSURE]
    if unsure:
        step["outcome"] = worst(unsure)
    elif all(o in _DONE for o in outs):
        step["outcome"] = VERIFIED if VERIFIED in outs else "NO_CHANGE_NEEDED"
    elif any(o in _DONE for o in outs):
        step["outcome"] = "PARTIAL"
    else:
        step["outcome"] = worst(outs)
    made = sum(1 for o in outs if o == VERIFIED)
    kept = sum(1 for o in outs if o == "NO_CHANGE_NEEDED")
    if step["outcome"] not in _DONE:
        bad = [f"{names.get(i) or '尾号 ' + i[-4:]}（{outcomes_word(results[i][0])}）" for i in order if results[i][0] not in _DONE]
        record["problems"].append(_clip(f"{what}：{len(order)} 款里建好 {made} 款、本来就有 {kept} 款；"
                                        f"{len(bad)} 款没有核验过的券：{'、'.join(bad[:5])}{' 等' if len(bad) > 5 else ''}", 400))


def outcomes_word(outcome: str) -> str:
    """A coupon's outcome in a few words (the record's line)."""
    return {"FAILED": "没建成", "STATE_CONFLICT": "情况变了、没建", "INDETERMINATE": "结果不明",
            "ACCEPTED_UNVERIFIED": "没核验上", "CHANGED_WITH_SIDE_EFFECT": "和发的不一样",
            "PARTIAL": "旧券结束了、新券没建成"}.get(outcome, outcome)


# ── 小红书 换券 (xhs.coupon_replace, 2026-12-16): her coupons ended and made again at the price of now ──────────────
# A 买手专属券 cannot be edited once it is 领取中 (the CLI's coupon-edit refuses item-scoped coupons): in 2026-12 two
# coupons made on the list price (满 270 减 27) were of no use during the 单品直降 (the item sold at 229).  The boss's
# rule: end the old coupon and make a new one.  The preview reads her buyer, her one running plan, its rows (each item's
# own plan id and coupon count), her coupons (by her nickname, ``_coupon_listing``), each item's price now and the
# price its coupon is made on (``_coupon_bases``: the activity price during a 单品直降); an item whose coupon of hers is
# already that one (领取中, 满 <base> 减 <its 9 折>) is left alone (``have``); one with coupons of hers that are not: each
# ended (``old``: `xhs coupon-end --template-id … --execute`, one request, read back by the CLI), then the new one made
# (``make``: the 口令's own create, ``_coupon_create``); one without any: made; one the plan counts coupons of that are
# not found as hers (the boss's hand-made ones have other names), or whose price is not known: nothing (``skip``, said:
# a coupon is never ended unless its new one can be made).  A coupon is made only after every old one of its item ended
# (never two of hers at once); one not ended for sure stops its item.  The read-back of her coupons decides each item.

COUPON_ENDABLE = (1, 2)             # display_status 待领取 / 领取中: what the page offers 结束 for
COUPON_ENDED = (3, 4)               # 已结束
COUPON_END_OK = (VERIFIED, "NO_CHANGE_NEEDED", "OBSERVED_DESIRED_STATE")    # coupon-end's row outcomes: it reads 已结束
COUPON_END_NOT = {"FAILED": "平台没结束", "STATE_CONFLICT": "没发：千帆上这张券的情况不让结束"}   # ... not ended
_TEMPLATE_ID = re.compile(r"^[A-Za-z0-9_-]{6,64}$")       # a coupon template id (the CLI's assertId)


def _coupon_replace_action(raw: dict, lim: dict) -> dict:
    """The parameters of xhs.coupon_replace: her 小红书号 (her buyer and her coupons are found by it, never by a
    24-character userId), at most one item of her plan (``item_id``; none: every item of it), the coupons' 折 as the
    口令's (``coupon_ratio_of``)."""
    who = _text_id(raw["creator_platform_id"], _CREATOR_NO, "bad_creator", "达人的小红书号")
    if _HEX24.match(who):
        raise _err("bad_creator", "换券要写她的小红书号（不是 24 位的 userId）：系统按小红书号找她的买手、计划和券")
    out = {"creator_platform_id": who}
    if raw.get("item_id") not in (None, ""):
        out["item_id"] = _text_id(raw["item_id"], _XHS_ID, "bad_item", "小红书商品 ID")
    ratio = coupon_ratio_of(raw.get("coupon_discount"), lim)
    if ratio != COUPON_DEFAULT:
        out["coupon_discount"] = ratio
    return out


def _hers(coupon: dict, nick: str) -> bool:
    """Is this coupon of the listing one of hers by its names (「<昵称>专属券」, or an activity name 「<昵称>-…」)?"""
    return f"{nick}专属券" in coupon["names"] or any(n.startswith(f"{nick}-") for n in coupon["names"])


def _right(coupon: dict, entry: dict) -> bool:
    """Is a coupon of hers already as ``entry`` would make it: 领取中, its threshold and discount, not limited?  Not its
    window: a coupon's runs a year from the day it was made, never the same as a new one's."""
    return (coupon["status"] == COUPON_LIVE_STATUS and coupon["threshold"] == entry["price"]
            and coupon["discount"] == entry["discount"] and coupon["stock"] in (None, -1))


def _preview_coupon_replace(action: dict, cfg: dict, run_one, block: dict, context: dict) -> None:
    """xhs.coupon_replace's preview (read only): her buyer, her one running plan, its rows, her coupons, the prices; the
    run ``("replace",)`` with ``coupons``: ``{"nick", "ratio", "start", "end", "make", "have", "skip", "old": [{item_id,
    template_id, threshold, discount}]}``.  Nothing to end or make: blocked (no card: said why)."""
    if not cfg.get("xhs_plan_coupons"):
        step = _note_step("coupon_setting")
        step["verdict"] = "blocked"
        step["problems"].append("这台电脑没开直播价券（config.json 的 platforms.xhs_plan_coupons）：不换券；请运营在千帆手动换")
        block["steps"].append(step)
        return
    tail = action["creator_platform_id"][-4:]
    buyer = _find_buyer(cfg, action, run_one, block, hint="请核对她的小红书号")
    if buyer is None:
        return
    groups = _plan_groups(cfg, run_one, block)
    if groups is None:
        return
    hers = _her_live(groups, buyer["id"])
    if len(hers) != 1:
        rec = _note_step("plan_items")
        rec["verdict"] = "blocked"
        rec["problems"].append("她没有在跑的定向计划：没有能换的券（要口令和券用 xhs.direct_plan）" if not hers else
                               f"她有 {len(hers)} 个在跑的定向计划：不知道换哪个计划的券，请运营在千帆里看")
        block["steps"].append(rec)
        return
    group = hers[0]
    got = _plan_items_read(cfg, run_one, block, group)
    if got is None:
        return
    rows = got["rows"]
    items = [action["item_id"]] if action.get("item_id") else list(rows)
    if action.get("item_id") and action["item_id"] not in rows:
        rec = block["steps"][-1]
        rec["verdict"] = "blocked"
        rec["problems"].append(f"ID 尾号 {action['item_id'][-4:]} 不在她的定向计划「{group['name']}」里：没有它的券可换"
                               "（要加进计划用 xhs.direct_plan 的 named）")
        return
    if not items:
        rec = block["steps"][-1]
        rec["verdict"] = "blocked"
        rec["problems"].append(f"她的定向计划「{group['name']}」里一款商品都没有：没有券可换")
        return
    spec = _replace_spec(action, cfg, run_one, block, buyer, tail, rows, items, context)
    if spec is None:
        return
    if not spec["make"]:
        rec = _note_step("coupon_list")
        rec["verdict"] = "blocked"
        rec["problems"].append("不用换：" + ("她这几款的券都已经是按现在的价算的，没有要结束或新建的" if not spec["skip"] else
                                            "能换的一款都没有（上面每款写了为什么）"))
        block["steps"].append(rec)
        return
    block["run"] = {"steps": ["replace"], "buyer_id": buyer["id"], "group_id": group["id"], "name": group["name"],
                    "coupons": spec}


def _replace_spec(action: dict, cfg: dict, run_one, block: dict, buyer: dict, tail: str, rows: dict, items: list,
                  context: dict) -> Optional[dict]:
    """The coupons of xhs.coupon_replace (``_preview_coupon_replace``), with the facts the operator reads; None when a
    read failed (its step says why)."""
    ratio = action.get("coupon_discount") or COUPON_DEFAULT
    lim = cfg.get("limits") or _limits(None)
    floor = Decimal(str(lim["min_price_ratio"]))
    start, end = coupon_window(float(context.get("now") or time.time()))
    nick = coupon_nick(buyer.get("nick")) or coupon_nick(f"达人{tail}") or "达人"
    titles = {item: (catalog_item(context.get("catalog"), "xhs", item) or {}).get("title") or "" for item in items}
    step = _note_step("coupon_list")
    block["steps"].append(step)
    listed = _coupon_listing(cfg, run_one, step, nick)
    if listed is None:
        return None
    step["verdict"] = "ready"
    step["raw"] = f"按活动名「{nick}」读到 {len(listed)} 张买手专属券"
    skip, olds, candidates = [], {}, []
    for item in items:
        row = rows[item]
        mine = [c for c in listed if item in c["items"] and _hers(c, nick)]
        live = [c for c in mine if c["status"] in COUPON_ENDABLE]
        ended = [c for c in mine if c["status"] in COUPON_ENDED]
        if not row["known"]:
            skip.append({"item_id": item, "why": "读不到这款在她计划里有没有券：不动"})
        elif not row["plan_id"]:
            skip.append({"item_id": item, "why": "读不到这款在计划里的编号（planId）：新券绑不上，旧券也不动"})
        elif any(not _TEMPLATE_ID.match(c["id"]) for c in live):
            skip.append({"item_id": item, "why": "她这款的券读不到完整的模板 ID：结束不了，不动"})
        elif row["coupons"] > len(live) + len(ended):
            skip.append({"item_id": item, "why": f"她计划里这款算着 {row['coupons']} 张券，按名字「{nick}」在券列表里只找到 "
                                                 f"{len(live) + len(ended)} 张（老板手建的券名字不一样）：不动；请运营在千帆"
                                                 "结束不要的那张，再点「重新预览」"})
        else:
            olds[item] = live
            candidates.append(item)
    make, have, old, notes, basis = [], [], [], {}, {}
    if candidates:
        pstep = _note_step("coupon_prices")
        block["steps"].append(pstep)
        prices = _coupon_prices(cfg, run_one, pstep, candidates)
        if prices is None:
            return None
        sellable = []
        for item in candidates:
            price = prices.get(item) or {}
            titles[item] = titles.get(item) or price.get("title") or ""
            if price.get("twice") or price.get("min") is None:
                skip.append({"item_id": item, "why": "读不到这款现在的售价：新券算不出来，旧券不动"})
            elif price.get("buyable") is not True:
                skip.append({"item_id": item, "why": "千帆说这款现在不能买（buyable 不是 true）：不换"})
            else:
                sellable.append(item)
        bases = _coupon_bases(cfg, run_one, pstep, sellable, prices) if sellable else {}
        if bases is None:
            return None
        pstep["verdict"] = "ready"
        entries = []
        for item in sellable:
            price, base = prices[item], bases[item]
            amounts = coupon_amounts(base["base"], ratio) if base["base"] is not None else None
            listed_price = _amount((catalog_item(context.get("catalog"), "xhs", item) or {}).get("price"))
            if base["base"] is None:
                why = base["why"] + "：新券算不出来，旧券不动，请店主看一下"
            elif amounts is None:
                why = f"按 {_fen_text(base['base'])} 元算不出直播价：不换"
            elif (Decimal(amounts[2]) < Decimal(price["min"]) * floor
                  or (listed_price is not None and Decimal(amounts[2]) / 100 < listed_price * floor)):
                why = (f"直播价 {_fen_text(amounts[2])} 元低于售价 / 商品目录价的 {int(floor * 100)}%"
                       "（这台电脑的 min_price_ratio）：不换")
            else:
                why = ""
            if why:
                skip.append({"item_id": item, "why": why})
                continue
            entry = {"item_id": item, "price": amounts[0], "discount": amounts[1]}
            if len(olds[item]) == 1 and _right(olds[item][0], entry):
                have.append(item)
                notes[item] = f"已经是这张：{_coupon_state(olds[item][0])}"
                continue
            entries.append(entry)
            old += [{"item_id": item, "template_id": c["id"], "threshold": c["threshold"], "discount": c["discount"]}
                    for c in olds[item]]
            if base["activity"]:
                basis[item] = price["min"]
            notes[item] = base["note"]
        names = coupon_names(nick, [(e["item_id"], titles.get(e["item_id"], "")) for e in entries], ratio)
        make = [{**e, "name": names[e["item_id"]]} for e in entries]
    spec = {"nick": nick, "ratio": ratio, "start": start, "end": end, "make": make, "have": have, "skip": skip, "old": old}
    _replace_facts(block, spec, titles, notes, basis, olds, xhs_price_activity(cfg))
    return spec


def _replace_facts(block: dict, spec: dict, titles: dict, notes: dict, basis: dict, olds: dict,
                   activity: Optional[dict]) -> None:
    """What the operator reads before approving a 换券: what is ended (cannot be undone), what is made, what stays."""
    when = (f"{datetime.fromtimestamp(spec['start'], _BEIJING):%Y-%m-%d} 0 点起到 "
            f"{datetime.fromtimestamp(spec['end'], _BEIJING):%Y-%m-%d} 0 点（一年）")
    ended = len(spec["old"])
    head = (f"执行时先结束她 {ended} 张旧券（结束后不能恢复，新券建好之前的几秒里她没有券），" if ended else "执行时")
    head += (f"再给 {len(spec['make'])} 款各建一张新券（{spec['ratio']} 折：满价减到 {spec['ratio']} 折、取整到元；{when}，"
             f"不限量），每张建完读回核验" if spec["make"] else "什么都不建")
    if spec["have"]:
        head += f"；已经对的 {len(spec['have'])} 款不动"
    block["facts"].append(_fact("换券", head))
    if activity and basis:
        until = datetime.fromtimestamp(activity["until"], _BEIJING)
        block["facts"].append(_fact("单品直降", f"「{_activity_name(activity)}」到 {until:%m-%d %H:%M}：{len(basis)} 款的新券按"
                                             "活动价建；活动结束后要再换一次（换回按原价的券）"))
    n = 0
    for entry in spec["make"]:
        n += 1
        item = entry["item_id"]
        price = (f"活动价 {_fen_text(entry['price'])} 元（售价 {_fen_text(basis[item])}）" if item in basis
                 else f"售价 {_fen_text(entry['price'])} 元")
        was = "；".join(f"结束旧券{_coupon_state(c)}" for c in olds.get(item) or []) or "她现在没有这款的券"
        text = (f"{titles.get(item) or '（目录里没有标题）'}（ID 尾号 {item[-4:]}）：{was} → 新建「{entry['name']}」：{price}，"
                f"满 {_fen_text(entry['price'])} 减 {_fen_text(entry['discount'])}，直播价 "
                f"{_fen_text(entry['price'] - entry['discount'])} 元")
        block["facts"].append(_fact(f"券 {n}", text + (f"（{notes[item]}）" if notes.get(item) else "")))
    for item in spec["have"]:
        n += 1
        block["facts"].append(_fact(f"券 {n}", f"{titles.get(item) or '（目录里没有标题）'}（ID 尾号 {item[-4:]}）："
                                             f"{notes.get(item) or '已经对了'}，不动"))
    for entry in spec["skip"]:
        n += 1
        item = entry["item_id"]
        block["facts"].append(_fact(f"券 {n}", f"{titles.get(item) or '（目录里没有标题）'}（ID 尾号 {item[-4:]}）：{entry['why']}"))
    if spec["skip"] and spec["make"]:
        block["facts"].append(_fact("换券（注意）", f"有 {len(spec['skip'])} 款这次不换（上面写了为什么）：执行结果不会算成功，"
                                                "回复不会自动发出"))


def _replace_plan(value, action: dict) -> dict:
    """The coupons of an approved 换券 (``check_plan``), held to the shop's rule (``_coupon_plan``: the 折, the window, the
    names, each new coupon's amounts) and its own: each old coupon a template id of an item that gets its new one, each
    template once; with ``item_id`` only that item."""
    if not isinstance(value, dict) or not isinstance(value.get("old"), list):
        raise _err("bad_plan", "换券的批准格式不对")
    checked = _coupon_plan({k: v for k, v in value.items() if k != "old"}, action, [], made=False)
    if not checked["make"]:
        raise _err("bad_plan", "换券的批准里没有要建的新券")
    made = {e["item_id"] for e in checked["make"]}
    old, seen = [], set()
    for entry in value["old"]:
        if not isinstance(entry, dict) or set(entry) != {"item_id", "template_id", "threshold", "discount"}:
            raise _err("bad_plan", "每张要结束的旧券写成 {item_id, template_id, threshold, discount}")
        item = _text_id(entry.get("item_id"), _XHS_ID, "bad_plan", "商品 ID")
        template = str(entry.get("template_id") or "")
        if not _TEMPLATE_ID.match(template) or template in seen:
            raise _err("bad_plan", "要结束的旧券模板 ID 不对（或写了两次）")
        if item not in made:
            raise _err("bad_plan", "只结束有新券要建的那几款的旧券（不会只结束不建）")
        seen.add(template)
        old.append({"item_id": item, "template_id": template,
                    "threshold": entry["threshold"] if _is_int(entry.get("threshold")) else None,
                    "discount": entry["discount"] if _is_int(entry.get("discount")) else None})
    every = made | set(checked["have"]) | {s["item_id"] for s in checked["skip"]}
    if action.get("item_id") and every != {action["item_id"]}:
        raise _err("bad_plan", "只换一款时批准里只能有这一款")
    return {**checked, "old": old}


def _end_answer(run: CliRun, data) -> tuple:
    """``(kind, why, stop)`` of one `xhs coupon-end --template-id … --execute`: "ended" (its row reads 已结束: VERIFIED /
    NO_CHANGE_NEEDED / OBSERVED_DESIRED_STATE), "not" (not ended for sure: refused before sending, or sent and refused),
    "unclear"; ``stop`` after login, risk control or another account (nothing more is sent)."""
    rows = _rows(data)
    row = rows[0] if len(rows) == 1 else {}
    outcome = row.get("outcome")
    stop = run.exit_code in (76, 77, 79)
    detail = _clip(row.get("detail") or "", 160)
    if outcome in COUPON_END_OK and not run.error and not run.stopped:
        return "ended", "", stop
    if outcome in COUPON_END_NOT and not run.error and not run.stopped:
        return "not", COUPON_END_NOT[outcome] + (f"：{detail}" if detail else ""), stop
    if data is None and run.exit_code in (2, 76, 77, 79) and not _may_have_sent(run):
        return "not", _exit_problem(run), stop
    if run.exit_code or run.error or run.stopped:
        return "unclear", detail or _exit_problem(run), stop
    return "unclear", f"结束的结果不清楚（{outcome or '没有结果'}）", stop


def _execute_coupon_replace(action: dict, cfg: dict, plan: dict, run_one, record: dict) -> None:
    """The approved 换券: read again (her plan's rows, her coupons, the prices and bases now: an item with a coupon of
    hers the preview did not plan to end, or whose price changed since, is STATE_CONFLICT, not touched); then item by
    item each old coupon ended (one request each) and, once every one of them reads 已结束, its new coupon made (one
    request); an old one not ended for sure stops its item (never two of hers at once), a login or risk-control answer
    every item after it.  Then the read-back of her coupons decides each item: the new one 领取中 as sent, the old ones
    ended.  The ``replace`` step's outcome is the items' (``_coupon_end``); an item whose old coupon was ended and its
    new one not made is PARTIAL (she has none of it now: said)."""
    if not cfg.get("xhs_plan_coupons"):
        record["problems"].append("没有执行：这台电脑的直播价券（platforms.xhs_plan_coupons）现在关着，平台没有动")
        return
    spec, group_id = plan["coupons"], plan["group_id"]
    nick = spec["nick"]
    order = [*(e["item_id"] for e in spec["make"]), *spec["have"], *(s["item_id"] for s in spec["skip"])]
    results: dict = {}
    read = _note_step("coupon_read")
    record["steps"].append(read)
    step = _note_step("replace")

    def give_up(why: str) -> None:
        step["outcome"] = "FAILED"
        step["problems"].append(why)
        record["steps"].append(step)
        record["problems"].append(f"换券没做：{why}")

    rows = _plan_rows_read(cfg, run_one, read, group_id)
    if rows is None:
        give_up("换之前读不到她的计划（上一步写了为什么），一张券都没动")
        return
    listed = _coupon_listing(cfg, run_one, read, nick)
    if listed is None:
        give_up("换之前读不到她的券（上一步写了为什么），一张券都没动")
        return
    todo = [e for e in spec["make"] if (rows.get(e["item_id"]) or {}).get("plan_id")]
    for entry in spec["make"]:
        if entry not in todo:
            results[entry["item_id"]] = ("STATE_CONFLICT", "不在她的计划里了（或读不到它在计划里的编号）：旧券没动、新券没建")
    prices = _coupon_prices(cfg, run_one, read, [e["item_id"] for e in todo]) if todo else {}
    if prices is None:
        give_up("换之前读不到每款的售价（上一步写了为什么），一张券都没动")
        return
    bases = _coupon_bases(cfg, run_one, read, [e["item_id"] for e in todo
                                               if (prices.get(e["item_id"]) or {}).get("buyable") is True], prices)
    if bases is None:
        give_up("换之前读不到每款的活动价（上一步写了为什么），一张券都没动")
        return
    read["outcome"] = VERIFIED
    record["steps"].append(step)
    step["execute"] = True
    stop, answers, sent = "", {}, []
    for entry in todo:
        item = entry["item_id"]
        planned = [o["template_id"] for o in spec["old"] if o["item_id"] == item]
        live = {c["id"] for c in listed if item in c["items"] and _hers(c, nick) and c["status"] in COUPON_ENDABLE}
        if live - set(planned):
            results[item] = ("STATE_CONFLICT", "预览以后这款多了一张她的券：旧券没动、新券没建；点「重新预览」")
            continue
        why = _price_moved(entry, prices.get(item) or {}, bases.get(item) or {})
        if why:
            results[item] = ("STATE_CONFLICT", why + "：旧券没动、新券没建；点「重新预览」")
            continue
        if stop:
            results[item] = ("FAILED", f"没有做：前面一张遇到{stop}，停下了")
            continue
        ended, blocked = 0, None
        for template in planned:
            if template not in live:
                continue                              # (ended since the preview: nothing to end)
            run = run_one([cfg["node"], CLI_FILES["xhs"], "coupon-end", f"--template-id={template}", "--execute"],
                          "xhs", True)
            _note_run(step, run)
            kind, why, halt = _end_answer(run, parse_json(run.stdout))
            sent.append({"item": item[-4:], "end": kind, "why": why, "exit": run.exit_code})
            if halt:
                stop = why or "登录或验证的问题"
            if kind == "ended":
                ended += 1
                if stop:                              # (ended, and a login / risk wall said: no further request)
                    break
                continue
            if kind == "not":
                blocked = ("PARTIAL" if ended else "FAILED",
                           f"{'前一张旧券结束了，' if ended else ''}旧券没结束成（{why}）：新券没建，免得她同时有两张")
            else:
                blocked = ("INDETERMINATE", f"旧券结束的结果不清楚（{why}）：新券没建；到千帆「买手专属券」看那张旧券结束了没有")
            break
        if blocked:
            results[item] = blocked
            continue
        if stop:
            results[item] = ("PARTIAL", f"旧券结束了，新券没建：遇到{stop}，停下了；她现在这款没有券，请运营在千帆手动建") \
                if ended else ("FAILED", f"没有做：遇到{stop}，停下了")
            continue
        run = _coupon_create(cfg, run_one, coupon_body(spec, entry, rows[item]["plan_id"]))
        _note_run(step, run)
        kind, why, halt = _coupon_answer(run, parse_json(run.stdout))
        answers[item] = (kind, why)
        sent.append({"item": item[-4:], "create": kind, "why": why, "exit": run.exit_code})
        if halt:
            stop = why or "登录或验证的问题"
    step["raw"] = json.dumps(sent, ensure_ascii=False)
    check = _note_step("coupon_check")
    record["steps"].append(check)
    if sent:
        time.sleep(COUPON_READBACK_GAP_SEC)
    seen = _coupon_listing(cfg, run_one, check, nick)
    if seen is not None:
        check["outcome"] = VERIFIED
    lives: dict = {}
    for entry in spec["make"]:
        item = entry["item_id"]
        if item in answers:
            results[item] = _replaced(answers[item], entry, spec, seen, nick,
                                      [o["template_id"] for o in spec["old"] if o["item_id"] == item])
            if results[item][0] == VERIFIED:
                lives[item] = entry["price"] - entry["discount"]
    for item in spec["have"]:
        results[item] = _replace_kept(item, seen, nick)
    for entry in spec["skip"]:
        results[entry["item_id"]] = ("FAILED", entry["why"])
    _coupon_end(step, record, results, order, spec, what="换券")
    if len(order) == 1 and results[order[0]][0] == VERIFIED and lives.get(order[0]) is not None:
        record["created"]["live_price"] = _fen_text(lives[order[0]])


def _replace_kept(item: str, seen: Optional[list], nick: str) -> tuple:
    """``(outcome, text)`` of an item whose coupon was right at the preview (left alone), by the read-back: one coupon
    of hers on it 领取中, NO_CHANGE_NEEDED; none or more than one, FAILED (nothing was written for it: a person looks)."""
    if seen is None:
        return "NO_CHANGE_NEEDED", "预览时这款的券已经对了，没动（读回没读成，没再核对）"
    live = [c for c in seen if item in c["items"] and _hers(c, nick) and c["status"] in COUPON_ENDABLE]
    if len(live) == 1 and live[0]["status"] == COUPON_LIVE_STATUS:
        return "NO_CHANGE_NEEDED", f"本来就对，没动：{_coupon_state(live[0])}"
    if not live:
        return "FAILED", "预览时这款的券已经对了，现在读不到她这款能领的券：这次没动，点「重新预览」"
    return "FAILED", f"她这款现在有 {len(live)} 张能领的券（或不在领取中）：没动，请运营在千帆看一下"


def _replaced(answer: tuple, entry: dict, spec: dict, seen: Optional[list], nick: str, olds: list) -> tuple:
    """``(outcome, text)`` of one item's new coupon, by the read-back of her coupons: a coupon of hers on the item that is
    none of the old ones, 领取中 as sent, and each old one 已结束 (``olds``: their template ids).  Not made while its old
    ones are ended: PARTIAL (she has none of it now)."""
    kind, why = answer
    item = entry["item_id"]
    if seen is None:
        return ("ACCEPTED_UNVERIFIED" if kind == "ok" else "INDETERMINATE",
                f"新券发出了（{'平台说建好了' if kind == 'ok' else why}），读回没读成：不要再建，过一会儿到千帆「买手专属券」核对")
    mine = [c for c in seen if item in c["items"] and _hers(c, nick)]
    new = [c for c in mine if c["id"] not in olds and c["status"] in COUPON_ENDABLE]
    still = [c for c in mine if c["id"] in olds and c["status"] not in COUPON_ENDED]
    if new:
        found = sorted(new, key=lambda c: c["status"] != COUPON_LIVE_STATUS)[0]
        wrong = _coupon_mismatch(found, entry, spec)
        if wrong:
            return "CHANGED_WITH_SIDE_EFFECT", "新券建了，但读回的和发的不一样：" + "；".join(wrong)
        if len(new) > 1 or still:
            return "CHANGED_WITH_SIDE_EFFECT", f"新券建好了，可她这款现在有 {len(new) + len(still)} 张能领的券：请运营在千帆看一下"
        unclean = "" if kind == "ok" else f"（平台的答复是：{why}，可读回看到了）"
        return VERIFIED, f"换好了，读回核验通过：{_coupon_state(found)}{unclean}"
    if kind == "ok":
        return "ACCEPTED_UNVERIFIED", "平台说新券建好了，读回还没看到：不要再建，过一会儿到千帆「买手专属券」核对"
    if kind in ("refused", "not_sent"):
        text = ("平台没建新券" if kind == "refused" else "新券没有发出去") + f"：{why}"
        if olds:
            return "PARTIAL", text + "；旧券已经结束了，她现在这款没有券，请运营在千帆手动建（或点「重新预览」再建）"
        return "FAILED", text
    return "INDETERMINATE", f"新券发出了，结果不明（{why}），读回没看到：不要再建，过一会儿到千帆「买手专属券」核对"


def _preview_xhs_channel_item(action: dict, cfg: dict, run_one, block: dict, context: dict) -> None:
    run = run_one([cfg["node"], CLI_FILES["xhs"], *_xhs_channel_options(action), "--read-current"], "xhs", False)
    data = parse_json(run.stdout)
    rec = _step("channel", XHS_STEPS["channel"], run, False)
    block["steps"].append(rec)
    block["run"] = {"steps": ["create"]}
    if run.exit_code != 0 or not isinstance(data, dict):
        rec["verdict"] = _EXIT_VERDICT.get(run.exit_code) or _code_verdict(_code_of(data, run.stderr)) or "error"
        rec["problems"].append(_exit_problem(run))
        return
    current = data.get("current") if isinstance(data.get("current"), dict) else {}
    verdict = _preview_verdict(run, data, _rows(data), rec)
    for key, what in (("blocked", "页面会拒绝"), ("unsupported", "工具不支持")):
        for text in current.get(key) or []:
            rec["problems"].append(_clip(f"{what}：{text}"))
            verdict = "blocked"
    if data.get("adjustmentProblem"):
        rec["problems"].append(_clip(f"改动不合页面规则：{data['adjustmentProblem']}"))
        verdict = "blocked"
    for sku in current.get("skus") or []:
        if isinstance(sku, dict):
            rec["facts"].append(_fact(f"SKU {sku.get('mainSkuId') or sku.get('skuId')}",
                                      f"现价 {sku.get('price')} 元" + (f" → 专属价 {sku['newPrice']} 元" if sku.get("newPrice") else "")
                                      + f"；库存 {sku.get('stock')}"))
    would = data.get("wouldSend") if isinstance(data.get("wouldSend"), dict) else None
    if would:
        rec["facts"].append(_fact("将提交", f"标题「{would.get('title')}」；导购短标题「{would.get('shortTitle')}」；"
                                          f"改动字段 {', '.join(map(str, would.get('customFields') or []))}"))
    if current.get("channelItemsOfThisMainItem") is not None:
        rec["facts"].append(_fact("这个主商品现有的渠道商品", current["channelItemsOfThisMainItem"]))
    rec["verdict"] = verdict


def _xhs_created(data, name: str) -> dict:
    out = {}
    rows = _rows(data)
    if rows and _HEX24.match(str(rows[0].get("targetId") or "")):
        out["group_id" if name == "xhs.direct_plan" else "item_id"] = str(rows[0]["targetId"])
    if isinstance(data, dict) and name == "xhs.direct_plan" and data.get("name"):
        out["plan_name"] = _clip(data["name"], 40)
    info = ((rows[0].get("readBack") or {}).get("info") or {}) if rows and isinstance(rows[0].get("readBack"), dict) else {}
    if isinstance(info, dict) and info.get("taskId"):
        out["task_id"] = _clip(info["taskId"], 40)
    if isinstance(info, dict) and info.get("checkStatus") is not None:
        out["review"] = {1: "审核通过", 2: "审核中", 3: "审核驳回"}.get(info["checkStatus"], str(info["checkStatus"]))
    return out


def _execute_xhs(action: dict, cfg: dict, plan: dict, run_one, record: dict) -> None:
    name = action["action"]
    if plan_from_samples(action):                # the 口令: read again, create, read its code (or only the code)
        _execute_sampled_plan(action, cfg, plan, run_one, record)
        return
    if plan_named(action):                       # the named styles' 口令: as it, or add the lacking ones (2026-12-03)
        _execute_named_plan(action, cfg, plan, run_one, record)
        return
    if name == COUPON_REPLACE:                   # 换券 (2026-12-16): old ones ended, new ones made, read back
        _execute_coupon_replace(action, cfg, plan, run_one, record)
        return
    if name == "xhs.direct_plan":
        argv = [cfg["node"], CLI_FILES["xhs"], *_xhs_plan_options(action, plan), "--execute"]
        step, label_ = "create", XHS_STEPS["create"]
    else:
        argv = [cfg["node"], CLI_FILES["xhs"], *_xhs_channel_options(action), "--execute"]
        step, label_ = "create", XHS_STEPS["channel_create"]
    run = run_one(argv, "xhs", True)
    data = parse_json(run.stdout)
    rec = _step(step, label_, run, True)
    rec["outcome"] = _execute_outcome(run, data, _rows(data), rec)
    record["steps"].append(rec)
    record["created"].update(_xhs_created(data, name))
    rows = _rows(data)
    back = rows[0].get("readBack") if rows and isinstance(rows[0].get("readBack"), dict) else {}
    if back.get("cannotVerify"):
        rec["facts"].append(_fact("核验不了的字段", "、".join(map(str, back["cannotVerify"]))))


# ── 淘宝 (campaign-engineering, node bin/oc.mjs; OpenCLI) ─────────────────
# Rows come as a JSON array (--format=json); a refusal before any row (a CREATE_PRECHECK_*,
# a login) is OpenCLI's YAML envelope on stderr, with -f json too.  The exit code is 0
# for any row outcome (FAILED, INDETERMINATE, STATE_CONFLICT too): only the rows tell.
# Optional-value flags (--execute, --pause-after-create) are given as --flag=true so they
# cannot take the next word.

TB_STEP = "万相台 · 精准人群推广（自定义）计划"


def _tb_name(value) -> str:
    text = str(value or "")
    if not re.match(r"^[0-9A-Za-z_一-龥]{1,32}$", text):
        raise _err("bad_plan", "推广计划名不对")
    return text


def _tb_argv(cfg: dict, action: dict, plan: dict, title: str, *, execute: bool) -> list:
    shop = [f"--shop={cfg['tb_shop']}"] if cfg.get("tb_shop") else []
    opts = [f"--item-id={action['item_id']}", f"--crowd={','.join(action['crowd_ids'])}",
            f"--bid-target={action['bid_target']}", f"--day-budget={int(action['day_budget'])}",
            f"--campaign-name={plan['name']}", "--transport=http", "--format=json", "--pause-after-create=true"]
    if title:
        opts.insert(1, f"--item-title={title}")
    return [cfg["node"], CLI_FILES["tb"], *shop, "alimama", "create-display-custom-campaign", *opts,
            *(["--execute=true"] if execute else [])]


def yaml_error(stderr: str) -> Optional[dict]:
    """OpenCLI's error envelope on stderr (``ok: false`` / ``error:`` code, message, exitCode)."""
    text = str(stderr or "")
    start = text.find("ok: false")
    if start < 0:
        return None
    out = {}
    for key in ("code", "message", "help", "exitCode"):
        m = re.search(rf"^\s+{key}:\s*(.*)$", text[start:], re.M)
        if not m:
            continue
        value = m.group(1).strip()
        if value.startswith('"'):
            try:
                value = json.loads(value)
            except ValueError:
                value = value.strip('"')
        elif value.startswith("'") and value.endswith("'") and len(value) >= 2:
            value = value[1:-1].replace("''", "'")
        out[key] = value
    return out or None


def _tb_title(catalog_entry: Optional[dict]) -> str:
    title = str((catalog_entry or {}).get("title") or "").strip()
    return title if title and not _CONTROL.search(title) and len(title) <= 120 else ""


def _preview_tb(action: dict, cfg: dict, run_one, block: dict, context: dict) -> None:
    plan = {"steps": ["create"], "name": f"达人合作{context.get('party_id') or ''}_{time.strftime('%m%d%H%M')}"}
    title = _tb_title(context.get("catalog_entry"))
    run = run_one(_tb_argv(cfg, action, plan, title, execute=False), "tb", False)
    data = parse_json(run.stdout)
    rows = [r for r in data if isinstance(r, dict)] if isinstance(data, list) else []
    rec = _step("create", TB_STEP, run, False)
    block["steps"].append(rec)
    block["run"] = plan
    envelope = yaml_error(run.stderr)
    if not rows:
        if envelope:
            code = str(envelope.get("code") or "")
            rec["problems"].append(_clip(f"{code}：{envelope.get('message') or ''}", 500))
            rec["verdict"] = ("login" if code in _LOGIN_CODES or run.exit_code == 77 else
                              "blocked" if code.startswith("CREATE_PRECHECK") or run.exit_code == 2 else "error")
        else:
            rec["problems"].append(_exit_problem(run))
            rec["verdict"] = _EXIT_VERDICT.get(run.exit_code) or "error"
        return
    verdict = "ready"
    for row in rows:
        risk = row.get("risk") if isinstance(row.get("risk"), dict) else {}
        if row.get("outcome") != "PREVIEW" or risk.get("stopRequired"):
            verdict = "blocked"
            rec["problems"].append(_clip(f"{row.get('outcome')}：{row.get('detail') or ''} {risk.get('codes') or ''}", 500))
        else:
            rec["facts"].append(_fact("将新建", row.get("desiredValue") or ""))
            if row.get("detail"):
                rec["facts"].append(_fact("说明", row["detail"]))
    rec["facts"].append(_fact("计划名", plan["name"]))
    rec["verdict"] = verdict


def _execute_tb(action: dict, cfg: dict, plan: dict, run_one, record: dict, catalog_entry: Optional[dict] = None) -> None:
    run = run_one(_tb_argv(cfg, action, plan, _tb_title(catalog_entry), execute=True), "tb", True)
    data = parse_json(run.stdout)
    rows = [r for r in data if isinstance(r, dict)] if isinstance(data, list) else []
    rec = _step("create", TB_STEP, run, True)
    record["steps"].append(rec)
    if not rows:
        # campaign-engineering's recovery contract: only a CREATE_PRECHECK_* envelope says the create
        # request was not sent.  An exit code (1 after a read-back error, 2, 77, 75 …) or another code
        # proves nothing: the plan may exist, the operator checks 万相台.
        envelope = yaml_error(run.stderr) or {}
        code = str(envelope.get("code") or "")
        rec["problems"].append(_clip(f"{code}：{envelope.get('message') or ''}" if envelope else _exit_problem(run), 500))
        rec["outcome"] = "FAILED" if code.startswith("CREATE_PRECHECK") else "INDETERMINATE"
        if rec["outcome"] == "INDETERMINATE":
            record["problems"].append("淘宝命令没给出结果行，万相台上的计划可能已经建了：请到万相台核对，不要再建一次")
        return
    rec["outcome"] = _execute_outcome(run, {"items": rows}, rows, rec)
    for row in rows:
        if row.get("targetKind") == "campaignId" and _DIGITS.match(str(row.get("targetId") or "")):
            record["created"].setdefault("campaign_id", str(row["targetId"]))
        if row.get("desiredValue") == "pause":
            rec["facts"].append(_fact("建后暂停", f"{row.get('outcome')}（读回：{row.get('observedValue')}）"))
    record["created"]["plan_name"] = plan["name"]


# ── the catalogue readers of 小红书 and 淘宝 ───────────────────────────────

def _sync_xhs(cfg: dict, progress) -> dict:
    _, data = _catalog_run(cfg, "xhs", ["items", "--tab=shelf", "--all", "--page-size=100"], progress)
    items, notes = [], []
    for row in (data.get("items") if isinstance(data, dict) else None) or []:
        if not isinstance(row, dict) or not _XHS_ID.match(str(row.get("item_id") or "")):
            continue
        items.append({"id": str(row["item_id"]), "title": _clip(row.get("item_name") or "", 120),
                      "price": _yuan(row.get("min_price"), fen=True), "skus": []})
        pictures = row.get("images") if isinstance(row.get("images"), list) else []     # xiaohongshu-engineering F75
        image = image_url("xhs", pictures[0].get("link") if pictures and isinstance(pictures[0], dict) else None)
        if image:
            items[-1]["image"] = image
        if len(items) >= MAX_CATALOG_ITEMS:
            break
    if isinstance(data, dict) and data.get("complete") is False:
        notes.append("千帆在售商品没读完整（页数上限等），目录里可能少了商品")
    by_id = {item["id"]: item for item in items}
    ids = list(by_id)
    for start in range(0, len(ids), 20):
        try:
            _, detail = _catalog_run(cfg, "xhs", ["item", "--item-id=" + ",".join(ids[start:start + 20])], progress)
        except RuntimeError as e:
            notes.append(f"SKU 没读到（{_clip(e, 120)}）：这些商品在目录里没有 SKU")
            break
        for entry in (detail.get("items") if isinstance(detail, dict) else None) or []:
            if not isinstance(entry, dict):
                continue
            item = by_id.get(str((entry.get("item") or {}).get("item_id") or ""))
            if item is None:
                continue
            for sku in entry.get("skus") or []:
                if isinstance(sku, dict) and _XHS_ID.match(str(sku.get("skuId") or "")):
                    price = (sku.get("price") or {}).get("price") if isinstance(sku.get("price"), dict) else None
                    entry_sku = {"id": str(sku["skuId"]), "name": _clip(sku.get("skuName") or sku.get("variantName") or "", 60),
                                 "price": _yuan(price, fen=True), "on_sale": bool(sku.get("available", True))}
                    # 千帆 SKU 上的 ERP 编码就是聚水潭 SKU 的商品编码（如 A7261010037A-M，10-26 对过），
                    # 审批单靠它把聚水潭的款对到平台商品
                    if _ERP_CODE.match(str(sku.get("erpCode") or "")):
                        entry_sku["code"] = str(sku["erpCode"])
                    item["skus"].append(entry_sku)
    return {"items": items, "notes": notes, "complete": not (isinstance(data, dict) and data.get("complete") is False)}


def _sync_tb(cfg: dict, progress) -> dict:
    shop = [f"--shop={cfg['tb_shop']}"] if cfg.get("tb_shop") else []
    items, notes, seen = [], [], set()
    for page in range(1, 21):
        _, rows = _catalog_run(cfg, "tb", [*shop, "alimama", "items", "--transport=http", "--format=json",
                                           f"--page={page}", "--page-size=200"], progress)
        rows = [r for r in rows if isinstance(r, dict)] if isinstance(rows, list) else []
        for row in rows:
            iid = str(row.get("itemId") or "")
            if _DIGITS.match(iid) and iid not in seen:
                seen.add(iid)
                items.append({"id": iid, "title": _clip(row.get("itemTitle") or "", 120),
                              "price": _yuan(row.get("price"), fen=False), "skus": []})
        if len(rows) < 200 or len(items) >= MAX_CATALOG_ITEMS:
            break
    else:
        notes.append("万相台选品列表超过 20 页，后面的没读")
    notes.append("淘宝的目录来自万相台选品列表（alimama items），没有 SKU；价格是选品列表里的一口价")
    return {"items": items, "notes": notes, "complete": True}


# ── the catalogue reader of 微信小店 (weixinshop, node bin/wx.mjs; 2026-12-07) ──────────────────────────────────
# One read-only run, `wx item-catalog --on-sale [--expect-shop=<AppID>]`: the shop's product list read whole (50 a
# page), then every product's SKUs (the 改库存 dialog's batch read, 50 products a request; the others one by one).
# Its JSON: ``rows`` [{productId (digits), title, code, style, image, status, statusText, onSale, price (元), stock,
# skus [{skuId, code (the SKU's 商家编码 = 聚水潭's item code), spec ("酒红 / 均码"), price (元), stock}] or null
# (``skusUnread`` says why), skuSource}], ``complete`` (true only when the list was read whole and every product's
# SKUs were; ``stop`` says why not), ``units`` {price: 元, stock: 件}.  On the real shop (2026-12-07): 600 products, 1856
# SKUs all with a code, 25 requests, 49 s.  Exit 77 / 76 / 79 as the other CLIs; the shop's AppID is never written
# into the catalogue (``_WX_APPID_IN``).  No stock in the catalogue (none of the platforms' has it).

def _sync_wx(cfg: dict, progress) -> dict:
    if cfg.get("wx_expect_shop_invalid"):
        raise RuntimeError("config.json 的 platforms.wx_expect_shop 填了但不是店铺的 AppID（wx 开头、后面 16 位 0-9 a-f）："
                           "不核对登录的是哪家店就不读，改好再同步")
    shop = [f"--expect-shop={cfg['wx_expect_shop']}"] if cfg.get("wx_expect_shop") else []
    try:
        _, data = _catalog_run(cfg, "wx", ["item-catalog", "--on-sale", *shop], progress)
    except RuntimeError as e:                 # (79's line names both shops' AppIDs: not into kb/products.md)
        raise RuntimeError(_WX_APPID_IN.sub("（店铺 AppID）", str(e))) from None
    rows = data.get("rows") if isinstance(data, dict) else None
    if not isinstance(rows, list):
        raise RuntimeError("微信小店的商品目录答复里没有 rows（命令行的输出变了）")
    units = data.get("units") if isinstance(data.get("units"), dict) else {}
    if units.get("price") != "元":           # (the prices are taken as 元: never a catalogue 100 times off)
        raise RuntimeError(f"微信小店的商品目录答复里价格的单位不是「元」（units.price：{_clip(units.get('price'), 20)}）")
    items, notes = [], []
    odd_items = odd_skus = 0
    cut = False
    unread: list = []                         # (product id, why) of the rows whose SKUs the CLI did not read
    for row in rows:
        pid = str(row.get("productId") or "") if isinstance(row, dict) else ""
        if not _DIGITS.match(pid):
            odd_items += 1
            continue
        if len(items) >= MAX_CATALOG_ITEMS:
            cut = True
            break
        item = {"id": pid, "title": _clip(row.get("title") or "", 120), "price": _yuan(row.get("price"), fen=False),
                "skus": []}
        image = image_url("wx", row.get("image"))
        if image:
            item["image"] = image
        skus = row.get("skus")
        if not isinstance(skus, list):
            unread.append((pid, _clip(row.get("skusUnread") or "命令行没说为什么", 120)))
        for sku in skus if isinstance(skus, list) else []:
            if not (isinstance(sku, dict) and _DIGITS.match(str(sku.get("skuId") or ""))):
                odd_skus += 1
                continue
            entry_sku = {"id": str(sku["skuId"]), "name": _clip(sku.get("spec") or "", 60),
                         "price": _yuan(sku.get("price"), fen=False)}
            # SKU 的商家编码就是聚水潭的商品编码（如 A7260708015A-F，2026-12-07 真实读到 1856 个都有）
            if _ERP_CODE.match(str(sku.get("code") or "")):
                entry_sku["code"] = str(sku["code"])
            item["skus"].append(entry_sku)
        items.append(item)
    if data.get("complete") is not True:
        notes.append(f"微信小店商品目录没读全（{_clip(data.get('stop') or '命令行没说为什么', 200)}），目录里可能少了商品或 SKU")
    if unread:
        notes.append(f"{len(unread)} 款的 SKU 没读到（比如商品 {unread[0][0]}：{unread[0][1]}）：这几款在目录里没有 SKU")
    if odd_items:
        notes.append(f"{odd_items} 行的商品 ID 不像微信小店的（要是数字），没收进目录")
    if odd_skus:
        notes.append(f"{odd_skus} 个 SKU 的 ID 不像微信小店的（要是数字），没收进目录")
    if cut:
        notes.append(f"微信小店在售商品超过 {MAX_CATALOG_ITEMS} 款，后面的没收进目录")
    complete = data.get("complete") is True and not (unread or odd_items or odd_skus or cut)
    return {"items": items, "notes": notes, "complete": complete}


# ── 微信小店的写 (weixinshop, node bin/wx.mjs; 2026-12-09) ──────────────────────────────────────────────────────────
# Two actions (WX_ACTIONS), on the weixinshop session's contract of 2026-12-09:
# - wx.designated_commission: `wx plan-add --spu=A,B --appid=<her 带货 ID> --rate=N --expect-shop=<AppID>`: a 指定带货者
#   定向计划, long-term, one run for all the products (no --boost-rate);
# - wx.exclusive_price: `wx ex-add --spu=<one> --appid=… --sku-price=<SKU ID>=<元>,… --days=180 --expect-shop=…`, a run a
#   product (no --stock, no --title; weixinshop 09fd75c or later): every SKU's price so that her 微信 到手价 is her 抖音
#   到手价 (``wx_parity``, worked out again right before the write: another price, nothing written).
# A write without --execute is a preview: its JSON ``{command, preview, outcome, sent, confirm (12 hex), rows[], hint,
# identity {verdict MATCH}, talent, requests}``, a row ``{targetId, outcome[, blocked, detail]}``.  The approval carries
# the preview's ``confirm`` (``check_plan``) and the execution passes it back (`--execute --confirm=`): anything changed
# since, the CLI sends nothing (rows STATE_CONFLICT, exit 2: WX_CHANGED), never tried again.  Exit codes as dy / xhs: 2
# the only one that guarantees nothing was sent; 76 / 77 / 79 stop; any other: the JSON's ``sent`` and rows say.
# An ex-add the platform took is 审核中 first (ACCEPTED_UNVERIFIED): `wx ex-list` is read at WX_RECHECK_SEC after the last
# write (the job's heartbeat meanwhile); her row 生效中 (WX_LIVE_STATUS) is VERIFIED_SUCCESS, 审核不通过 FAILED, anything
# else stays ACCEPTED_UNVERIFIED (the reply is not sent by itself; it is never written again).  A plan-add not confirmed
# (ACCEPTED_UNVERIFIED; INDETERMINATE: a timeout kills the CLI, it may have sent) is read back with `wx plan-list --spu=`
# (a live 指定带货者 plan holding her at the rate, long-term: VERIFIED_SUCCESS); it is never run again (the CLI keeps no
# record across runs).  Writes only with a valid ``wx_expect_shop`` (``wx_ready``: the preview and the execution); the
# catalogue may still read without one.  The shop's AppID reaches no step, fact, problem or log line (``_wx_scrub``: the
# shop's as WX_SHOP_WORD, any other AppID but hers as WX_OTHER_WORD); of `ex-list` / `plan-list` only her own rows are kept
# (other creators' names and AppIDs are in them).  stdout / stderr are read as UTF-8 (``run_cli``), on Windows too.

WX_STEPS = {"plan_add": ("微信小店 · 给带货者开定向计划（专属佣金）", "plan-add"),
            "plan_check": ("微信小店 · 读回推广计划（只读）", "plan-list"),
            "ex_add": ("微信小店 · 专属价（专属营销）", "ex-add"),
            "ex_check": ("微信小店 · 读回专属营销列表（只读）", "ex-list")}
WX_SHOP_INVALID = ("这台电脑 config.json 的 platforms.wx_expect_shop 填了但不是店铺的 AppID（wx 开头、后面 16 位 0-9 a-f）："
                   "微信小店的写命令一律要核对登录的是哪家店，改好再预览")
WX_SHOP_MISSING = ("这台电脑 config.json 的 platforms 里没有 wx_expect_shop（店铺的 AppID）：微信小店的写命令一律要核对登录的"
                   "是哪家店，配好再预览")
WX_IS_SHOP = "这个带货 ID 就是这台电脑配的店铺自己的 AppID，不是她的：请核对她视频号的带货 ID"
WX_CHANGED = ("和预览时不一样了（平台上的现状、带货者或要写的内容变了），命令什么都没发，平台没有动："
              "请点「重新预览」，看过新的预览再批")
WX_SHOP_WORD, WX_OTHER_WORD = "（店铺 AppID）", "（另一个 AppID）"
_WX_CONFIRM = re.compile(r"^[0-9a-f]{12}$")
_wx_sleep = time.sleep                  # (the waits before a read-back; a test puts its own here)


def wx_ready(cfg: dict, action: Optional[dict] = None) -> str:
    """Why a 微信小店 write may not run on this computer ("" = it may): ``wx_expect_shop`` not a shop's AppID
    (WX_SHOP_INVALID) or not set (WX_SHOP_MISSING): a write never goes unchecked; the action's 带货 ID is the shop's own
    (WX_IS_SHOP)."""
    if cfg.get("wx_expect_shop_invalid"):
        return WX_SHOP_INVALID
    if not _WX_APPID.match(str(cfg.get("wx_expect_shop") or "")):
        return WX_SHOP_MISSING
    if isinstance(action, dict) and str(action.get("creator_platform_id") or "").lower() == cfg["wx_expect_shop"]:
        return WX_IS_SHOP
    return ""


def wx_offered(cfg: Optional[dict]) -> bool:
    """Can this computer run the 微信小店 actions: its CLI there (``dirs``) and a valid ``wx_expect_shop``?"""
    return bool(cfg) and "wx" in (cfg.get("dirs") or {}) and wx_ready(cfg) == ""


def _wx_confirm(value) -> str:
    text = value if isinstance(value, str) else ""
    if not _WX_CONFIRM.match(text):
        raise _err("bad_plan", "批准里没有预览给的 confirm（12 位 0-9 a-f）")
    return text


def _wx_price_plan(value, action: dict) -> list:
    """An approval's 专属价 items: one a product of the action, in its order, each its preview's ``confirm`` and every
    SKU's 专属价 in fen (``fen``: what the read-back of an execution without an answer holds her row to)."""
    items = wx_items(action)
    given = [str(v.get("item_id") or "") if isinstance(v, dict) else "" for v in value] if isinstance(value, list) else []
    if given != items:
        raise _err("bad_plan", "专属价的批准要一款一条（商品和动作里的一样、顺序一样）")
    out = []
    for v in value:
        skus = v.get("skus")
        if not isinstance(skus, list) or not 1 <= len(skus) <= MAX_CHANNEL_SKUS:
            raise _err("bad_plan", "专属价的批准里没有每个 SKU 的专属价")
        clean = []
        for s in skus:
            fen = s.get("fen") if isinstance(s, dict) else None
            if not (isinstance(s, dict) and _DIGITS.match(str(s.get("sku_id") or "")) and _is_int(fen)
                    and 1 <= fen <= 10 ** 9):
                raise _err("bad_plan", "专属价的批准里有一个 SKU 的专属价不对")
            clean.append({"sku_id": str(s["sku_id"]), "fen": fen})
        out.append({"item_id": str(v["item_id"]), "confirm": _wx_confirm(v.get("confirm")), "skus": clean})
    return out


def _wx_argv(cfg: dict, command: str, opts: list, *, execute: bool = False, confirm: str = "") -> list:
    """A wx command line: ``--expect-shop=`` always (a write never goes unchecked; a read only of that shop); a write's
    execution with ``--execute --confirm=<its preview's>``."""
    tail = [f"--expect-shop={cfg['wx_expect_shop']}"]
    if execute:
        tail += ["--execute", f"--confirm={_wx_confirm(confirm)}"]
    return [cfg["node"], CLI_FILES["wx"], command, *opts, *tail]


def _wx_commission_opts(action: dict) -> list:
    return [f"--spu={','.join(wx_items(action))}", f"--appid={action['creator_platform_id']}",
            f"--rate={action['commission_rate']}"]


def _wx_price_opts(action: dict, item: str, skus: list) -> list:
    """`ex-add`'s options of one product: every SKU's 专属价 by its SKU ID (``--sku-price=<ID>=<元>,…``: weixinshop 09fd75c
    or later; an ID never matches two SKUs the way a code can), the window."""
    prices = ",".join(f"{s['sku_id']}={_wx_yuan(Decimal(s['fen']) / 100)}" for s in skus)
    return [f"--spu={item}", f"--appid={action['creator_platform_id']}", f"--sku-price={prices}", f"--days={WX_DAYS}"]


def _wx_hide(text: str, cfg: dict, keep: str) -> str:
    """``text`` without any AppID but her 带货 ID (``keep``): the shop's as WX_SHOP_WORD, another as WX_OTHER_WORD."""
    shop = str(cfg.get("wx_expect_shop") or "")
    if shop:
        text = text.replace(shop, WX_SHOP_WORD)
    return _WX_APPID_IN.sub(lambda m: m.group(0) if m.group(0) == keep else WX_OTHER_WORD, text)


def _wx_scrub(value, cfg: dict, keep: str):
    """Every string of ``value`` (a step, a list of problems or facts) through ``_wx_hide``."""
    if isinstance(value, str):
        return _wx_hide(value, cfg, keep)
    if isinstance(value, list):
        return [_wx_scrub(v, cfg, keep) for v in value]
    if isinstance(value, dict):
        return {k: _wx_scrub(v, cfg, keep) for k, v in value.items()}
    return value


def _wx_scrub_into(holder: dict, cfg: dict, keep: str) -> None:
    for key in ("steps", "problems", "facts"):
        if isinstance(holder.get(key), list):
            holder[key] = _wx_scrub(holder[key], cfg, keep)


def _wx_run(cfg: dict, run_one, name: str, opts: list, *, execute: bool = False, confirm: str = "",
            item: str = "") -> tuple:
    """One wx command: ``(run, its JSON object or None, its step)``; ``item`` named in the step's label."""
    label, command = WX_STEPS[name]
    run = run_one(_wx_argv(cfg, command, opts, execute=execute, confirm=confirm), "wx", execute)
    data = parse_json(run.stdout)
    rec = _step(name, _clip(f"{label}：商品 {item}", 60) if item else label, run, execute)
    return run, (data if isinstance(data, dict) else None), rec


def _wx_unavailable(name: str, why: str) -> dict:
    return {"name": name, "label": WX_STEPS[name][0], "execute": False, "command": "", "exit_code": None, "seconds": 0,
            "verdict": "unavailable", "outcome": "", "problems": [why], "facts": [], "raw": ""}


def _wx_shop_block(action: dict, cfg: dict) -> dict:
    """The preview of a wx action whose 带货 ID is this computer's shop's own AppID (WX_IS_SHOP): no command, and the
    action itself is not kept (the AppID would reach the draft, the console, the review notice in WeChat): only what was
    asked (``requested``), every AppID in it hidden."""
    block = _new_block(None, None)
    block["requested"] = _wx_scrub(_requested(action), cfg, "")
    block["steps"].append(_wx_unavailable("plan_add" if action["action"] == WX_COMMISSION else "ex_add", WX_IS_SHOP))
    block["problems"].append(WX_IS_SHOP)
    block["verdict"] = "unavailable"
    return block


def _wx_target(row: dict) -> str:
    """A row's product (an ex-add row's ``targetId`` is 「<spu>:<appid>」)."""
    return str(row.get("spu") or str(row.get("targetId") or "").split(":")[0])


def _wx_verdict(run: CliRun, data, rows: list, rec: dict) -> str:
    """ready / blocked / login / wall / wrong_account / error of a wx write's preview: a row ``blocked`` (or
    STATE_CONFLICT / FAILED) blocks it, with the CLI's own words; exit 2 is never ready."""
    if run.exit_code in _EXIT_VERDICT and data is None:
        rec["problems"].append(_exit_problem(run))
        return _EXIT_VERDICT[run.exit_code]
    if data is None or run.error or run.stopped:
        rec["problems"].append(_exit_problem(run) if (run.exit_code or run.error or run.stopped) else "命令没有输出 JSON")
        return "error"
    if not rows:
        rec["problems"].append("预览结果里没有目标行")
        return "error"
    verdict = "ready"
    for row in rows:
        if row.get("blocked") or row.get("outcome") in ("FAILED", "STATE_CONFLICT"):
            rec["problems"].append(_clip(f"商品 {_wx_target(row)}：{row.get('blocked') or row.get('detail') or row.get('outcome')}",
                                         500))
            verdict = "blocked"
    if run.exit_code in _EXIT_VERDICT:
        rec["problems"].append(_exit_problem(run))
        return _EXIT_VERDICT[run.exit_code]
    if run.exit_code not in (0, 2):
        rec["problems"].append(_exit_problem(run))
        return "error"
    if run.exit_code == 2 and verdict == "ready":
        rec["problems"].append(_exit_problem(run))
        return "blocked"
    return verdict


def _wx_previewed(data: dict, rec: dict) -> str:
    """The ``confirm`` of a ready wx preview, held to its shape (a preview that sent nothing, the shop checked:
    ``identity`` MATCH, a confirm of 12 hex); anything else makes the step an error (never approvable)."""
    if rec["verdict"] != "ready":
        return ""
    why = ""
    if data.get("preview") is not True or data.get("sent") is not False:
        why = "命令的答复不像预览（preview / sent 不对）"
    elif not isinstance(data.get("identity"), dict) or data["identity"].get("verdict") != "MATCH":
        why = "答复里没有核对店铺（identity 不是 MATCH）"
    elif not _WX_CONFIRM.match(str(data.get("confirm") or "")):
        why = "预览没给 confirm"
    if why:
        rec["verdict"] = "error"
        rec["problems"].append(why + "：不能批准")
        return ""
    return str(data["confirm"])


def _wx_talent(rec: dict, talent, action: dict) -> None:
    """The 带货者 the CLI found for her 带货 ID: a fact for the operator to check against the chat; another one's, one the
    platform says cannot join (``canJoin`` false) or blacklisted: not ready."""
    if not isinstance(talent, dict):
        if rec["verdict"] == "ready":
            rec["verdict"] = "error"
            rec["problems"].append("预览里没有带货者是谁（talent）：不能批准")
        return
    accounts = [_clip(a, 30) for a in talent.get("accounts") or [] if isinstance(a, str) and a.strip()][:3]
    rec["facts"].append(_fact("带货者（请核对是不是聊天里这位）", _clip(talent.get("name") or "（没有名字）", 40)
                              + (f"（视频号：{'、'.join(accounts)}）" if accounts else "")))
    why = ""
    if str(talent.get("appid") or "") != action["creator_platform_id"]:
        why = "平台找到的带货者不是这个带货 ID"
    elif talent.get("canJoin") is False:
        why = "平台说这位带货者现在不能加" + (f"：{_clip(talent.get('cannotJoinReason'), 120)}"
                                     if talent.get("cannotJoinReason") else "")
    elif talent.get("blacklisted") is True:
        why = "这位带货者在店铺的黑名单里"
    if why and rec["verdict"] in ("ready", "blocked"):
        rec["verdict"] = "error" if why.startswith("平台找到") else "blocked"
        rec["problems"].append(why)


def _preview_wx_commission(action: dict, cfg: dict, run_one, block: dict, context: Optional[dict] = None) -> None:
    """`wx plan-add` without --execute: each product's current rate, what it will set, what stops it; the 带货者."""
    try:
        why = wx_ready(cfg, action)
        if why:
            block["steps"].append(_wx_unavailable("plan_add", why))
            return
        run, data, rec = _wx_run(cfg, run_one, "plan_add", _wx_commission_opts(action))
        rows = _rows(data, "rows")
        rec["verdict"] = _wx_verdict(run, data, rows, rec)
        block["steps"].append(rec)
        if data is None:
            return
        for row in rows:
            title = _clip(row.get("title") or "", 40)
            if row.get("outcome") == "NO_CHANGE_NEEDED":
                text = f"已经是这样，不用写：{row.get('detail') or ''}"
            else:
                text = str(row.get("willSet") or "")
                if row.get("currentRate") not in (None, ""):
                    text += f"（她现在在这款上是 {row['currentRate']}%）"
                if row.get("note"):
                    text += f"；{row['note']}"
            rec["facts"].append(_fact(f"商品 {_wx_target(row)}" + (f"「{title}」" if title else ""), text))
        _wx_talent(rec, data.get("talent"), action)
        confirm = _wx_previewed(data, rec)
        if rec["verdict"] == "ready":
            block["run"] = {"steps": ["plan_add"], "confirm": confirm}
            block["facts"].append(_fact("批准以后", "带上这次预览的 confirm 执行一次 plan-add：带货者、商品的现状和预览时"
                                                  "不一样就什么都不发（重新预览再批）；读回核验，不重试"))
    finally:
        _wx_scrub_into(block, cfg, action["creator_platform_id"])


def _wx_fen(value) -> Optional[int]:
    return int(value * 100) if isinstance(value, Decimal) else None


def _wx_sku_facts(rec: dict, row: dict, parity: list) -> list:
    """Each SKU of an ex-add preview against what was asked (``parity``: ``wx_parity``'s rows): its prices as a fact
    (抖音价 → 抖音到手 → 微信专属价 → 微信到手) and the approval's ``skus`` ([] when one does not hold: a SKU the preview has
    and the catalogue not, or the other way; a 商家编码 that is not the catalogue's of that SKU ID (its 抖音 price was taken
    by that code); a 专属价 that is not the one asked; one not below its current price)."""
    asked = {r["sku_id"]: r for r in parity}
    seen, out, bad = set(), [], []
    for sku in row.get("skus") or []:
        sku_id = str(sku.get("skuId") or "") if isinstance(sku, dict) else ""
        mine = asked.get(sku_id)
        what = f"SKU {_clip((sku or {}).get('code') or sku_id, 40)}" if isinstance(sku, dict) else "一个 SKU"
        if mine is None:
            bad.append(f"预览里的 {what} 不在商品目录的这一款里：先同步商品目录")
            continue
        seen.add(sku_id)
        fen, price = sku.get("exPriceFen"), _amount(sku.get("price"))
        if str(sku.get("code") or "").strip().upper() != mine["code"].upper():
            bad.append(f"{what} 的商家编码和商品目录里的（{mine['code']}）不一样：抖音价是按目录的编码找的，先同步商品目录")
        elif not (_is_int(fen) and fen == _wx_fen(mine["p"])):
            bad.append(f"{what} 预览里的专属价是 {_clip(sku.get('exPrice'), 12)} 元，不是要设的 {_wx_yuan(mine['p'])} 元")
        elif price is None or not fen < _wx_fen(price):
            bad.append(f"{what}：专属价 {_wx_yuan(mine['p'])} 元不低于微信现价 {_clip(sku.get('price'), 12)} 元（平台会拒绝）")
        else:
            rec["facts"].append(_fact(f"{what} {_clip(sku.get('spec') or '', 20)}", wx_parity_line(mine)))
            out.append({"sku_id": sku_id, "fen": fen})
    missing = [r["code"] for r in parity if r["sku_id"] not in seen]
    if missing:
        bad.append(f"预览里没有 SKU {'、'.join(missing[:5])}（商品目录里有）：先同步商品目录")
    rec["problems"].extend(bad)
    return [] if bad else out


def _preview_wx_price(action: dict, cfg: dict, run_one, block: dict, context: Optional[dict] = None) -> None:
    """The 专属价 a product at a time: every SKU's price worked out first so that her 微信 到手价 is her 抖音 到手价
    (``wx_parity``; a SKU that cannot be matched stops that product before any command), then `wx ex-add --sku-price=…`
    without --execute; the preview must hold exactly those prices.  Each SKU's 抖音价 → 抖音到手 → 微信专属价 → 微信到手."""
    catalog = (context or {}).get("catalog")
    try:
        why = wx_ready(cfg, action)
        priced = (cfg.get("wx_price") or {}).get("problems") or []
        if why or priced:
            block["steps"].append(_wx_unavailable("ex_add", why or ("config.json 的 platforms.wx_price 写得不对，专属价对不齐"
                                                                  "抖音到手价，不预览：" + "；".join(priced[:3]))))
            return
        now = _wx_clock()
        block["facts"].append(_fact("专属价对齐抖音到手价", wx_layers_line(cfg, now)))
        approved = []
        for item in wx_items(action):
            parity, problems = wx_parity(item, cfg, catalog, now)
            if problems:
                label = _clip(f"{WX_STEPS['ex_add'][0]}：商品 {item}", 60)
                block["steps"].append({"name": "ex_add", "label": label, "execute": False, "command": "", "exit_code": None,
                                       "seconds": 0, "verdict": "blocked", "outcome": "", "problems": problems[:10],
                                       "facts": [_fact(f"SKU {r['code']} {r['spec']}", wx_parity_line(r)) for r in parity],
                                       "raw": ""})
                continue
            skus = [{"sku_id": r["sku_id"], "fen": _wx_fen(r["p"])} for r in parity]
            run, data, rec = _wx_run(cfg, run_one, "ex_add", _wx_price_opts(action, item, skus), item=item)
            rows = _rows(data, "rows")
            rec["verdict"] = _wx_verdict(run, data, rows, rec)
            block["steps"].append(rec)
            row = next((r for r in rows if _wx_target(r) == item), None)
            if data is not None and row is not None:
                title = _clip(row.get("productTitle") or "", 40)
                if title:
                    rec["facts"].append(_fact(f"商品 {item}", title))
                if rec["verdict"] == "ready":
                    checked = _wx_sku_facts(rec, row, parity)
                    if not checked:
                        rec["verdict"] = "error"
                else:
                    checked = []
                    rec["facts"] += [_fact(f"SKU {r['code']} {r['spec']}", wx_parity_line(r)) for r in parity]
                window = row.get("window") if isinstance(row.get("window"), dict) else {}
                if window:
                    rec["facts"].append(_fact("有效期", f"从执行起 {window.get('days') or WX_DAYS} 天（预览时算是 "
                                                        f"{window.get('begin') or '?'} 到 {window.get('end') or '?'}）"))
                _wx_talent(rec, row.get("talent"), action)
                confirm = _wx_previewed(data, rec)
                if rec["verdict"] == "ready":
                    approved.append({"item_id": item, "confirm": confirm, "skus": checked})
            elif rec["verdict"] == "ready":
                rec["verdict"] = "error"
                rec["problems"].append(f"预览结果里没有商品 {item} 这一行")
            if rec["verdict"] in ("login", "wall", "wrong_account", "error"):
                break                            # (the next products' previews would stop the same way)
        if len(approved) == len(wx_items(action)):
            block["run"] = {"steps": ["ex_add"], "items": approved}
            block["facts"].append(_fact("批准以后", "一款一次 ex-add，带上它预览的 confirm 和这些专属价：执行前按当时的抖音目录、"
                                                  "大促和满减再算一遍，不一样就不发（重新预览再批）；现价、SKU、带货者和预览时不一样"
                                                  "命令也什么都不发；平台先审核，系统在执行后一、二、三分钟各读一次专属营销列表，"
                                                  "读到「生效中」才算核验成功"))
    finally:
        _wx_scrub_into(block, cfg, action["creator_platform_id"])


def _wx_outcome(run: CliRun, data, rows: list, rec: dict) -> str:
    """An executed wx write's outcome (``_execute_outcome``: the worst of its rows; without JSON, FAILED only when the
    CLI stopped before it could send, else INDETERMINATE); one that changed since its preview says so (WX_CHANGED)."""
    outcome = _execute_outcome(run, data, rows, rec)
    if data is not None and outcome == "STATE_CONFLICT" and data.get("sent") is not True:
        rec["problems"].append(WX_CHANGED)
    return outcome


def _wx_wait(seconds: float, heartbeat=None) -> None:
    """Wait ``seconds`` before a read-back, telling the job it is alive every 20 s (a cancel changes nothing now: the
    write went already)."""
    left = max(0.0, float(seconds))
    while left > 0:
        chunk = min(left, 20.0)
        _wx_sleep(chunk)
        left -= chunk
        if heartbeat is not None:
            _says_cancel(heartbeat)


def _wx_pause(context: dict, seconds: float) -> str:
    """Wait ``seconds`` before a read-back WITHOUT the platform CLI lock (the worker's held ``CliLock``,
    ``context[CLI_HOLD]``: let go, so that a job waiting for it, a draft's preview, the invite day, runs meanwhile; taken
    again for the read).  "" when it is held again (or there was none); else why not: the read is then not made (the
    write is never sent again)."""
    lock = context.get(CLI_HOLD)
    if lock is None or not hasattr(lock, "release"):
        _wx_wait(seconds, context.get("heartbeat"))
        return ""
    lock.release()
    try:
        _wx_wait(seconds, context.get("heartbeat"))
    finally:
        why = _wx_retake(lock)
    return why


def _wx_retake(lock) -> str:
    try:
        lock.reacquire()
    except TimeoutError:
        return "平台命令的锁一直被别的任务占着"
    except Cancelled:
        return "任务被取消了"
    except (oscompat.LockUnavailable, OSError) as e:
        return _clip(f"平台命令的锁拿不到（{e}）", 120)
    return ""


def _wx_walled(run: CliRun, data) -> bool:
    """A wx write that stopped at the platform's wall (exit 76, ``stop.kind`` wall: 风控 / 验证 / 限流): weixinshop's
    contract is stop, no retry; no read-back follows it, and no other write."""
    if run.exit_code == 76:
        return True
    stop = (data.get("stop") or data.get("stopped")) if isinstance(data, dict) else None
    return isinstance(stop, dict) and (stop.get("kind") == "wall" or stop.get("code") in _WALL_CODES)


WX_WALL_LEFT = "命令停在了平台风控（验证码 / 限流）：照微信小店命令行的规矩停下，没有再读回"


def _execute_wx(action: dict, cfg: dict, plan: dict, run_one, record: dict, context: Optional[dict] = None) -> None:
    try:
        if action["action"] == WX_COMMISSION:
            _execute_wx_commission(action, cfg, plan, run_one, record, context or {})
        else:
            _execute_wx_price(action, cfg, plan, run_one, record, context or {})
    finally:
        _wx_scrub_into(record, cfg, action["creator_platform_id"])


def _execute_wx_commission(action: dict, cfg: dict, plan: dict, run_one, record: dict, context: dict) -> None:
    """The approved plan-add, once, with its preview's ``confirm``; one not confirmed is read back (``_wx_plans_back``)."""
    run, data, rec = _wx_run(cfg, run_one, "plan_add", _wx_commission_opts(action), execute=True,
                             confirm=plan["confirm"])
    record["steps"].append(rec)
    rows = _rows(data, "rows")
    outcome = rec["outcome"] = _wx_outcome(run, data, rows, rec)
    ids = [f"商品 {_wx_target(r)}：{r['observed']['planId']}" for r in rows
           if isinstance(r.get("observed"), dict) and r["observed"].get("planId")]
    if ids:
        rec["facts"].append(_fact("定向计划", "；".join(ids[:WX_MAX_ITEMS])))
    if outcome in _DONE:
        record["created"]["wx_links"] = wx_links(wx_items(action))
        return
    if outcome in ("FAILED", "STATE_CONFLICT"):
        record["problems"].extend(rec["problems"][-3:] or ["命令没说为什么"])
        return
    if outcome not in ("ACCEPTED_UNVERIFIED", "INDETERMINATE"):     # (a side effect, a state seen: a person looks)
        record["problems"].append(f"定向计划可能已经建了（{outcome}）：不要再建，到微信小店「优选联盟 › 推广计划」按商品核对")
        return
    if _wx_walled(run, data):
        record["problems"].append(f"定向计划可能已经建了（{outcome}），{WX_WALL_LEFT}：不要再建，过一会儿到微信小店"
                                  "「优选联盟 › 推广计划」按商品核对")
        return
    held = _wx_pause(context, WX_PLAN_GAP_SEC)
    if held:
        record["problems"].append(f"读回之前{held}，没有读回")
    found = None if held else _wx_plans_back(action, cfg, run_one, record)
    items = wx_items(action)
    if found is not None and set(items) <= found:
        rec["facts"].append(_fact("读回", f"命令没核实（{outcome}），按商品读回的计划列表里每款都有只给她、生效中的"
                                         f"{action['commission_rate']}% 长期有效的定向计划：算建好了"))
        rec["outcome"] = VERIFIED
        record["created"]["wx_links"] = wx_links(wx_items(action))
        return
    missing = [i for i in items if i not in (found or set())]
    record["problems"].append(f"定向计划可能已经建了（{outcome}），商品 {'、'.join(missing)} 读回"
                              f"{'没读成' if found is None else '还没看到'}：不要再建（会多出一条），"
                              "到微信小店「优选联盟 › 推广计划」按商品核对")


def _wx_plans_back(action: dict, cfg: dict, run_one, record: dict) -> Optional[set]:
    """`wx plan-list --spu=` of each product (read-only): the products with a live 指定带货者 plan of her alone at the rate,
    long-term, without a 投流 boost or a change pending (plan-add's own read-back); None when a list could not be read (a
    step says why).  Only her plans are kept of the answers."""
    keep, found = action["creator_platform_id"], set()
    rate = Decimal(str(action["commission_rate"]))
    for item in wx_items(action):
        run, data, rec = _wx_run(cfg, run_one, "plan_check", [f"--spu={item}"], item=item)
        record["steps"].append(rec)
        rows = data.get("rows") if data is not None else None
        if run.exit_code != 0 or run.error or run.stopped or not isinstance(rows, list):
            rec["verdict"] = _EXIT_VERDICT.get(run.exit_code) or "error"
            failed = run.exit_code or run.error or run.stopped
            rec["problems"].append("读回没读成：" + (_exit_problem(run) if failed else "命令没有输出计划列表"))
            rec["raw"] = _clip(run.stderr, 1000)
            return None
        hers = [p for p in rows if isinstance(p, dict) and p.get("type") == 300 and p.get("active") is True
                and any(isinstance(t, dict) and t.get("appid") == keep for t in p.get("talents") or [])]
        # (as plan-add's own read-back: her rate, no 投流 boost, long-term, no change pending on it or on her, and she
        # alone on it: a plan of several, or about to end, is not the one this approval made)
        good = [p for p in hers if _amount(p.get("rate")) == rate and p.get("longTerm") is True and p.get("boost") is None
                and not p.get("pending") and p.get("talentTotal") == 1
                and not any(isinstance(t, dict) and t.get("appid") == keep and t.get("pendingChange")
                            for t in p.get("talents") or [])]
        rec["verdict"] = "ready"
        rec["raw"] = json.dumps({"spu": item, "rows": [{**{k: p.get(k) for k in ("planId", "status", "rate", "boost",
                                                                                   "longTerm", "talentTotal")},
                                                         "pending": bool(p.get("pending"))} for p in hers]},
                                ensure_ascii=False)
        rec["facts"].append(_fact("读回", f"定向计划 {good[0].get('planId')}（{good[0].get('rate')}%，长期有效，只有她）"
                                  if good else "计划列表里还没有只给她、这个佣金率、长期有效、没有投流和待生效变更的定向计划"))
        if good:
            found.add(item)
    return found


def _execute_wx_price(action: dict, cfg: dict, plan: dict, run_one, record: dict, context: dict) -> None:
    """The approved ex-adds, a product at a time, each with its preview's ``confirm``; the first that did not go
    (FAILED, STATE_CONFLICT, INDETERMINATE, a stop) ends the rest (NOT run: said); those 审核中 (ACCEPTED_UNVERIFIED) are
    looked for in `wx ex-list` afterwards (``_wx_recheck``)."""
    # (the user's rule: 微信 到手价 = 抖音 到手价; worked out again now, by the catalogue and the periods of this moment:
    # another price than the approved one, nothing is written)
    changed = []
    now = _wx_clock()
    for entry in plan["items"]:
        parity, problems = wx_parity(entry["item_id"], cfg, context.get("catalog"), now)
        want = {r["sku_id"]: _wx_fen(r["p"]) for r in parity}
        if problems or want != {s["sku_id"]: s["fen"] for s in entry["skus"]}:
            changed.append(entry["item_id"])
    if changed:
        record["problems"].append(f"没有执行：商品 {'、'.join(changed)} 按现在的抖音目录、大促和满减算出的专属价和批准时不一样了"
                                  "（大促或满减到期了、目录同步过了），平台没有动：请点「重新预览」，看过新的价再批")
        return
    pending, left, stop, written, walled = [], [], False, [], False
    for entry in plan["items"]:
        item = entry["item_id"]
        if stop:
            left.append(item)
            continue
        # (the minute this write starts: the CLI's window begins at its own minute, never before; a row of the list
        # that begins earlier is an earlier write's, ``_wx_ex_row``)
        since = int(_wx_clock() // 60) * 60
        run, data, rec = _wx_run(cfg, run_one, "ex_add", _wx_price_opts(action, item, entry["skus"]), execute=True,
                                 confirm=entry["confirm"], item=item)
        record["steps"].append(rec)
        written.append((item, rec))
        rows = _rows(data, "rows")
        outcome = rec["outcome"] = _wx_outcome(run, data, rows, rec)
        row = next((r for r in rows if _wx_target(r) == item), {})
        observed = row.get("observed") if isinstance(row.get("observed"), dict) else {}
        if observed.get("statusName"):
            rec["facts"].append(_fact("平台的状态", _clip(observed["statusName"], 20)))
        walled = _wx_walled(run, data)
        stop = walled                            # (a wall: no other write, no read-back; weixinshop's contract)
        if outcome in _DONE:
            continue
        if outcome in ("ACCEPTED_UNVERIFIED", "INDETERMINATE"):
            begin = (row.get("window") or {}).get("beginTime") if isinstance(row.get("window"), dict) else None
            pending.append({"item": item, "rec": rec, "begin": begin if _is_int(begin) else None, "since": since,
                            "fen": {s["sku_id"]: s["fen"] for s in entry["skus"]}})
            stop = stop or outcome == "INDETERMINATE" or run.exit_code in _EXIT_VERDICT
            continue
        stop = True
        if outcome in ("FAILED", "STATE_CONFLICT"):
            record["problems"].extend(rec["problems"][-3:] or ["命令没说为什么"])
        else:
            record["problems"].append(f"商品 {item} 的专属价可能已经建了（{outcome}）：不要再建，到微信小店「专属营销」核对")
    if left:
        record["problems"].append(f"没有执行：商品 {'、'.join(left)} 的专属价（前一款没成，后面的就没发），平台没有动")
        record["incomplete"] = True
    if pending and walled:
        record["problems"].append(f"商品 {'、'.join(p['item'] for p in pending)} 的专属价平台可能收下了，{WX_WALL_LEFT}："
                                  "不要再建，过一会儿到微信小店「专属营销」看它生效了没有")
    elif pending:
        _wx_recheck(action, cfg, run_one, record, pending, context)
    done = [item for item, rec in written if rec["outcome"] in _DONE]
    if done:                                     # ({带货链接}: the products whose 专属价 is verified)
        record["created"]["wx_links"] = wx_links(done)


def _wx_ex_row(rows: list, wanted: dict) -> Optional[dict]:
    """Her ex-list row of a write (``wanted``: its product, the window's begin the CLI said, the minute the write
    started, every SKU's 专属价 in fen): its SKUs at those prices, and the begin the CLI said when it said one; else (a
    write killed before it printed) the one such row of the product that began at or after the write's minute and is
    open (WX_OPEN_STATUSES: never an earlier write's, ended, deleted or 审核不通过)."""
    mine = [r for r in rows if str(r.get("spu") or "") == wanted["item"] and _is_int(r.get("status"))
            and {str(k.get("skuId")): k.get("priceFen") for k in r.get("skus") or [] if isinstance(k, dict)}
            == wanted["fen"]]
    begins = {id(r): (r.get("window") or {}).get("beginTime") if isinstance(r.get("window"), dict) else None
              for r in mine}
    if wanted["begin"] is not None:
        mine = [r for r in mine if begins[id(r)] == wanted["begin"]]
    else:
        mine = [r for r in mine if r["status"] in WX_OPEN_STATUSES and _is_int(begins[id(r)])
                and begins[id(r)] >= wanted["since"]]
    return mine[0] if len(mine) == 1 else None


def _wx_recheck(action: dict, cfg: dict, run_one, record: dict, pending: list, context: dict) -> None:
    """`wx ex-list` (read-only) at WX_RECHECK_SEC after the last write while one of ``pending`` is not settled: 生效中
    (WX_LIVE_STATUS) VERIFIED_SUCCESS, 审核不通过 FAILED (its reason said); one read that fails ends the looking.  The
    platform CLI lock is let go while it waits (``_wx_pause``), taken again for each read; not had again: no more
    reads.  Only her rows of these products are kept of the answer.  The unsettled stay ACCEPTED_UNVERIFIED /
    INDETERMINATE: never written again."""
    keep, items = action["creator_platform_id"], {p["item"] for p in pending}
    started, step = time.monotonic(), None
    for delay in WX_RECHECK_SEC:
        waiting = [p for p in pending if p["rec"]["outcome"] not in (VERIFIED, "FAILED")]
        if not waiting:
            break
        held = _wx_pause(context, delay - (time.monotonic() - started))
        if held:
            record["problems"].append(f"读回之前{held}，没有再读回")
            break
        run, data, got = _wx_run(cfg, run_one, "ex_check", [])
        if step is None:
            step = got
            record["steps"].append(step)
        else:
            step.update({k: got[k] for k in ("command", "exit_code", "seconds")})
        rows = data.get("rows") if data is not None else None
        if run.exit_code != 0 or run.error or run.stopped or not isinstance(rows, list):
            step["verdict"] = _EXIT_VERDICT.get(run.exit_code) or "error"
            failed = run.exit_code or run.error or run.stopped
            step["problems"].append("读回没读成：" + (_exit_problem(run) if failed else "命令没有输出专属营销列表"))
            step["raw"] = _clip(run.stderr, 1000)
            break
        mine = [r for r in rows if isinstance(r, dict) and r.get("promoterId") == keep and str(r.get("spu") or "") in items]
        step["verdict"] = "ready"
        step["raw"] = json.dumps({"rows": [{k: r.get(k) for k in ("spu", "status", "statusName", "window", "price", "skus")}
                                          for r in mine]}, ensure_ascii=False)
        for p in waiting:
            row = _wx_ex_row(mine, p)
            if row is None:
                continue
            if row["status"] == WX_LIVE_STATUS:
                p["rec"]["outcome"] = VERIFIED
                window = row.get("window") if isinstance(row.get("window"), dict) else {}
                p["rec"]["facts"].append(_fact("读回", f"专属营销列表里这一条是「生效中」（{window.get('begin') or '?'} 起，"
                                                     f"到 {window.get('end') or '?'}）：核验成功"))
            elif row["status"] == WX_REJECTED_STATUS:
                p["rec"]["outcome"] = "FAILED"
                reason = _clip(row.get("auditFailReason") or "", 120)
                p["rec"]["problems"].append("平台审核不通过" + (f"：{reason}" if reason else ""))
                record["problems"].append(f"商品 {p['item']} 的专属价平台审核不通过" + (f"：{reason}" if reason else ""))
    for p in pending:
        if p["rec"]["outcome"] not in (VERIFIED, "FAILED"):
            record["problems"].append(f"商品 {p['item']} 的专属价平台收下了，读回{'还在审核中' if step and step['verdict'] == 'ready' else '没读成'}"
                                      "：不要再建，过一会儿到微信小店「专属营销」看它生效了没有")


# ── 聚水潭 (jushuitan-engineering, node bin/jst.mjs) ─────────────────────
# sample-create takes its order as a JSON file (a receiver's phone must not be on a command
# line): written 0600 to a temp file for the one run, removed right after.  Its preview (no
# --execute) only reads: the source shop's on-sale product (legacy: catalogue title; live
# assistant/agent selection: its title plus product id, with the CLI's exact-id fallback),
# its SKUs, the creator (UID or 抖音号 / 小红书号, exact), saved addresses, couriers, earlier
# samples and the independently selected cost shop.
# A draft's phone is 〈手机N〉: the preview goes without it; the bot puts the number in when the
# approved action comes back to be executed.

JST_STEPS = {"preview": "聚水潭 · 寄样单预览（只读：商品、达人、地址、快递、查重）", "create": "聚水潭 · 建寄样单",
             "audit": "聚水潭 · 审核寄样单（待审核 → 待发货）"}
AUDIT_FACT = "建好以后接着审核通过（待审核 → 待发货，审过仓库就发货）"
_AUDIT_NO = re.compile(r"^YP\d{6,}$")                  # what `jst sample-audit --order-no` takes
# The CLI's [TAG]s of a run that ended before its order could be sent.
_JST_TAGS = ("USAGE", "REFUSED", "NOT_LOGGED_IN", "RISK", "WRONG_ACCOUNT", "NO_BROWSER", "AMBIGUOUS")


def _jst_title(entry: Optional[dict]) -> str:
    """What the shop's products are searched by: the catalogue title's first 30 characters."""
    title = str((entry or {}).get("title") or "").strip().rstrip("…").strip()
    return "" if _CONTROL.search(title) else title[:30]


def _jst_spec(action: dict, cfg: dict, catalog: Optional[dict], *, execute: bool) -> dict:
    """The order file of ``jst sample-create``: one goods line per SKU, each product searched by its
    own catalogue title."""
    shop = (cfg.get("jst_shops") or {}).get(action["shop"])
    if not shop and action["shop"] != "erp":
        raise _err("no_shop", f"这台 Mac 没有配聚水潭里{PLATFORMS[action['shop']]}店铺的 ID"
                              f"（config.json 的 platforms.jst_shops.{action['shop']}）")
    allowed = cfg.get("jst_logistics") or []
    if not allowed:                     # the draft never picks a courier on its own (到付 costs the creator)
        raise _err("no_logistics", "这台 Mac 没有配寄样能用的快递：在 config.json 的 platforms.jst_logistics 里"
                                   "写上快递代码（第一个是默认）")
    code = action.get("logistics") or allowed[0]
    if code not in allowed:
        raise _err("bad_logistics", f"快递 {code} 不在这台 Mac 允许的里面（{'、'.join(allowed)}）")
    items = action.get("items") or [{"item_id": action["item_id"], "skus": action.get("skus") or []}]
    goods = []
    for item in items:
        if action["shop"] == "erp":
            goods.append({"platform": "ERP", "sku": item["code"], "qty": item["qty"]})
            continue
        title = _jst_title(item if item.get("title") else catalog_item(catalog, action["shop"], item["item_id"]))
        if not title:
            raise _err("no_title", f"没有商品 {item['item_id']} 的标题：先用 shop-goods 按编码选中聚水潭实时商品，"
                                   "不要因抖店目录没有链接就说不能建单")
        goods += [{"platform": action["shop"].upper(), "shop": shop, "product": item["item_id"],
                   "title": title, "sku": s.get("code") or s["sku_id"], "qty": s["qty"]} for s in item["skus"]]
    by = "uid" if action.get("creator_uid") else "account"
    spec = {"daren": {"platform": action["creator_platform"].upper(), by: action[f"creator_{by}"]},
            "logistics": code, "goods": goods}
    if action.get("cost_shop"):
        cost_shop = (cfg.get("jst_shops") or {}).get(action["cost_shop"])
        if not cost_shop:
            raise _err("no_shop", f"这台电脑没有配归属成本店铺 {action['cost_shop']} 的聚水潭 ID"
                                  f"（config.json 的 platforms.jst_shops.{action['cost_shop']}）")
        spec["costShop"] = cost_shop
    if action.get("allow_repeat") is True:
        spec["allowRepeat"] = True            # (the CLI's own switch: she was sent this product before, build it anyway)
    receiver = action.get("receiver")
    if receiver:
        phone = receiver["phone"]
        if PHONE_TOKEN.match(phone):
            if execute:
                raise _err("phone_token", "收件电话还是占位符：执行时机器人要换成号码，这次没换，不执行")
            phone = None
        spec["receiver"] = {"name": receiver["name"], "phone": phone, "state": receiver["province"],
                            "city": receiver["city"], "district": receiver.get("district") or "",
                            "address": receiver["address"]}
    return spec


def _jst_argv(cfg: dict, spec_file: str, *, execute: bool) -> list:
    who = [f"--expect-uid={cfg['jst_expect_uid']}"] if cfg.get("jst_expect_uid") else []
    return [cfg["node"], CLI_FILES["jst"], "sample-create", f"--spec={spec_file}", *who,
            *(["--execute"] if execute else [])]


def _jst_run(cfg: dict, spec: dict, run_one, *, execute: bool) -> CliRun:
    """One sample-create run, its order in a private temp file (removed afterwards)."""
    import tempfile

    fd, path = tempfile.mkstemp(prefix="webot-jst-", suffix=".json")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(spec, f, ensure_ascii=False)
        return run_one(_jst_argv(cfg, path, execute=execute), "jst", execute)
    finally:
        try:
            os.unlink(path)
        except OSError:
            pass


def _jst_facts(data: dict, rec: dict) -> None:
    """What the operator should see of a sample-create answer (its receiver comes masked)."""
    d = data.get("daren") if isinstance(data.get("daren"), dict) else None
    if d:
        belongs = {"mine": "归这个子账号跟进", "none": "没人跟进：执行时认领到这个子账号",
                   "others": f"归 {'、'.join(map(str, d.get('followers') or []))} 跟进"}.get(d.get("belongs"), "")
        rec["facts"].append(_fact("达人", f"{d.get('nickName')}（{d.get('platform')} {d.get('platformNo') or ''}，"
                                          f"粉丝 {d.get('fansNum')}）；{belongs}"
                                          + ("" if d.get("inLibrary") else "；不在达人库：执行时先加入")))
    r = data.get("receiver") if isinstance(data.get("receiver"), dict) else None
    if r:
        rec["facts"].append(_fact(RECEIPT_LABEL, f"{r.get('name')} {r.get('phone')} {r.get('region')} {r.get('address')}"
                                          f"（{r.get('source')}）"))
    lg = data.get("logistics") if isinstance(data.get("logistics"), dict) else None
    if lg:
        rec["facts"].append(_fact("快递", f"{lg.get('name')}（{lg.get('code')}）"))
    for g in data.get("goods") or []:
        if not isinstance(g, dict):
            continue
        if g.get("platform") == "ERP":
            for k in g.get("skus") or []:
                if not isinstance(k, dict):
                    continue
                stock, qty = k.get("availableStock"), k.get("qty")
                known = type(stock) in (int, float) and type(qty) is int
                warn = "" if known and stock >= qty else "（库存风险，请人工确认）"
                attrs = k.get("properties") or " ".join(str(k.get(x) or "") for x in ("colour", "spec"))
                rec["facts"].append(_fact("仓库商品", f"{k.get('itemCode')} {g.get('title') or ''} {attrs} × {qty}，"
                                          f"可用库存 {stock if known else '未知'}{warn}"))
            continue
        skus = "；".join(f"{k.get('itemCode')} {k.get('properties') or ''} × {k.get('qty')}"
                        f"（售价 {k.get('price')}，平台库存 {k.get('platformStock')}）"
                        for k in g.get("skus") or [] if isinstance(k, dict))
        # Keep the established "商品" label: boss_dm and wechat_review consume it when building follow-ups.
        # The value itself names the source shop; the independent cost shop remains a separate fact below.
        rec["facts"].append(_fact("商品", f"{g.get('platform')} 店铺 {g.get('shopName') or g.get('shopId')}"
                                               f"（shopId {g.get('shopId')}）：{g.get('title')}；{skus}"))
    cost = data.get("costShop") if isinstance(data.get("costShop"), dict) else None
    if cost:
        rec["facts"].append(_fact("归属成本店铺", f"{cost.get('shopName') or cost.get('shopId')}"
                                                  f"（shopId {cost.get('shopId')}，平台 {cost.get('platform') or '?'}）；"
                                                  "和上面的商品来源店铺分开"))
    if isinstance(data.get("repeat"), list):
        hits = [str(h.get("orderNo") or h.get("productId")) for h in data["repeat"] if isinstance(h, dict)]
        rec["facts"].append(_fact("查重", "寄过：" + "、".join(hits) if hits else "这位达人没寄过这个商品"))
    for key, label_ in (("willDo", "执行时会做"), ("done", "已经做了")):
        if data.get(key):
            rec["facts"].append(_fact(label_, "、".join(map(str, data[key]))))
    if data.get("orderNo"):
        rec["facts"].append(_fact("寄样单号", f"{data['orderNo']}（{data.get('status') or ''}）"))
    if data.get("note"):
        rec["facts"].append(_fact("说明", data["note"]))


def _erp_matches(spec, data):
    """Require the resolved warehouse selection, not just a successful CLI exit."""
    try:
        goods = data["goods"]
        if not goods or any(g["platform"] != "ERP" or g["productType"] != "ERP_SPU" or not g["skus"] for g in goods):
            return False
        creator = spec["daren"]
        found = data["daren"]
        if "uid" in creator:
            same = str(found.get("platformUid") or found.get("referrerId") or "") == creator["uid"]
        else:
            same = str(found.get("platformNo") or "") == creator["account"]
        got = sorted((k["itemCode"], k["qty"]) for g in goods for k in g["skus"])
        return (same and all(type(q) is int for _, q in got)
                and got == sorted((g["sku"], g["qty"]) for g in spec["goods"])
                and str(data["costShop"]["shopId"]) == str(spec["costShop"])
                and data["logistics"]["code"] == spec["logistics"]
                and data["daren"]["platform"] == spec["daren"]["platform"])
    except (KeyError, TypeError, AttributeError):
        return False


def _preview_jst(action: dict, cfg: dict, run_one, block: dict, context: dict) -> None:
    # ``context["audit"]`` (选款网站的单, 「做事」's orders): the approval also audits the new order (``_jst_audit``)
    block["run"] = {"steps": ["create", "audit"] if context.get("audit") is True else ["create"]}
    if context.get("audit") is True:
        block["facts"].append(_fact("执行时还会做", AUDIT_FACT))
    try:
        spec = _jst_spec(action, cfg, context.get("catalog"), execute=False)
    except ActionError as e:
        block["steps"].append({"name": "preview", "label": JST_STEPS["preview"], "execute": False, "command": "",
                               "exit_code": None, "seconds": 0, "verdict": "invalid", "outcome": "",
                               "problems": [str(e)], "facts": [], "raw": ""})
        return
    run = _jst_run(cfg, spec, run_one, execute=False)
    data = parse_json(run.stdout)
    rec = _step("preview", JST_STEPS["preview"], run, False)
    block["steps"].append(rec)
    if not cfg.get("jst_expect_uid"):
        rec["facts"].append(_fact("子账号", "这台 Mac 没设 jst_expect_uid：不核对调试 Chrome 里登录的是哪个子账号"))
    if isinstance(data, dict):
        _jst_facts(data, rec)
    if run.error or run.stopped:
        rec["problems"].append(_exit_problem(run))
        rec["verdict"] = "error"
    elif run.exit_code in _EXIT_VERDICT:
        rec["problems"].append(_exit_problem(run))
        rec["verdict"] = _EXIT_VERDICT[run.exit_code]
    elif run.exit_code == 2:
        rec["problems"].append(_exit_problem(run))
        rec["verdict"] = "invalid"
    elif isinstance(data, dict) and data.get("outcome") == "PREVIEW" and run.exit_code == 0:
        rec["verdict"] = "ready"
    elif isinstance(data, dict) and data.get("outcome") == "FAILED":
        rec["problems"].extend(_clip(t, 500) for t in (data.get("blocked") or [data.get("note") or "命令说不能建"]))
        rec["verdict"] = "blocked"
    else:
        rec["problems"].append(_exit_problem(run) if run.exit_code else "预览没有给出结果")
        rec["verdict"] = "error"
    if action["shop"] == "erp" and rec["verdict"] == "ready" and not _erp_matches(spec, data):
        rec["verdict"] = "blocked"
        rec["problems"].append("ERP 预览未核对上整单编码、数量、达人平台、快递或成本店，请检查聚水潭命令行和预览")
    # 独享款 (``platforms.reserved``): a SKU of a style kept for another creator, by the catalogue's code or 聚水潭's, she
    # being who the action names or who 聚水潭 found
    ids, codes = _jst_found(data)
    held = reserved_problem(action, cfg, context.get("catalog"), ids=ids, codes=codes)
    if held:
        block["steps"].append(_reserved_step(held))


def _jst_outcome(run: CliRun, data, rec: dict) -> str:
    """The outcome of an executed sample-create: its JSON's; without one, FAILED when the CLI
    stopped before the order could go out (its [TAG] says why), else INDETERMINATE."""
    if not isinstance(data, dict):
        rec["problems"].append(_exit_problem(run))
        if run.error:
            return "FAILED"
        tag = re.match(r"^\[([A-Z_]+)\]", _stderr_line(run.stderr))
        if not run.stopped and run.exit_code not in (None, 130) and tag and tag.group(1) in _JST_TAGS:
            return "FAILED"
        return "INDETERMINATE"
    outcome = data.get("outcome")
    rec["problems"].extend(_clip(t, 500) for t in data.get("blocked") or [])
    if outcome not in OUTCOMES:
        rec["problems"].append(f"命令给的结果是 {outcome}（执行时不该是这个）")
        return "FAILED" if outcome == "PREVIEW" else "INDETERMINATE"
    if outcome != VERIFIED and data.get("note"):
        rec["problems"].append(_clip(data["note"], 500))
    if outcome == VERIFIED and not _ORDER_NO.match(str(data.get("orderNo") or "")):
        rec["problems"].append("说建好了，可结果里没有寄样单号")
        return "ACCEPTED_UNVERIFIED"
    return outcome


def _jst_audit(cfg: dict, number: str, run_one, record: dict) -> None:
    """The plan's second step (``("create", "audit")``, 选款网站的单 and 「做事」's orders): `jst sample-audit --order-no
    <YP…> --execute`, sent once, for the order the step before made and verified.  Its outcome is the CLI's
    (``ALREADY_DONE``: nothing to do); one the platform refused is ``PARTIAL`` here (the order IS made, only not
    audited: 「平台拒绝了，或者没有发出」 would read as if nothing had happened), and the record says the order's number
    and to audit it in the page, never to make a second order."""
    who = [f"--expect-uid={cfg['jst_expect_uid']}"] if cfg.get("jst_expect_uid") else []
    run = run_one([cfg["node"], CLI_FILES["jst"], "sample-audit", f"--order-no={number}", *who, "--execute"], "jst", True)
    data = parse_json(run.stdout)
    rec = _step("audit", JST_STEPS["audit"], run, True)
    record["steps"].append(rec)
    said = data.get("outcome") if isinstance(data, dict) else None
    if said == VERIFIED:
        rec["outcome"] = VERIFIED
    elif said == "ALREADY_DONE":
        rec["outcome"] = "NO_CHANGE_NEEDED"
    elif said in ("ACCEPTED_UNVERIFIED", "INDETERMINATE"):
        rec["outcome"] = said
    elif isinstance(data, dict) or (not run.error and not run.stopped and run.exit_code in (1, 2, 76, 77, 79)):
        rec["outcome"] = "PARTIAL"                   # (refused, a wall, a login lapsed, not this sub-account: not audited)
    else:
        rec["outcome"] = "INDETERMINATE"             # (cut off, no answer: it may have gone through)
    if isinstance(data, dict) and data.get("note"):
        rec["facts"].append(_fact("审核", _clip(data["note"], 300)))
    if rec["outcome"] not in _DONE:
        why = _clip(data.get("note"), 300) if isinstance(data, dict) and data.get("note") else _exit_problem(run)
        rec["problems"].append(why)
        record["problems"].append(f"聚水潭寄样单 {number} 已经建好，审核没做成（{why}）：到聚水潭寄样管理里看这张单、"
                                  "点「审核通过」，不要再建一张")


def _execute_jst(action: dict, cfg: dict, plan: dict, run_one, record: dict, catalog: Optional[dict] = None) -> None:
    try:
        spec = _jst_spec(action, cfg, catalog, execute=True)
    except ActionError as e:
        record["problems"].append(f"没有执行：{e}")
        return
    run = _jst_run(cfg, spec, run_one, execute=True)
    data = parse_json(run.stdout)
    rec = _step("create", JST_STEPS["create"], run, True)
    record["steps"].append(rec)
    rec["outcome"] = _jst_outcome(run, data, rec)
    mismatch = action["shop"] == "erp" and rec["outcome"] == VERIFIED and not _erp_matches(spec, data)
    if mismatch:
        rec["outcome"] = "ACCEPTED_UNVERIFIED"
        record["problems"].append("ERP 建单回执与审批内容不一致，停止审核，请核对原单，不要重建")
    if isinstance(data, dict):
        _jst_facts(data, rec)
        if _ORDER_NO.match(str(data.get("orderNo") or "")):
            record["created"]["sample_order_no"] = str(data["orderNo"])
        # the creator's 抖音 UID as 聚水潭 found them (platformUid = its referrerId): their 专属佣金
        # (dy.designated_commission) is set by it, and the draft may only know the 抖音号
        daren = data.get("daren") if isinstance(data.get("daren"), dict) else {}
        uid = str(daren.get("platformUid") or daren.get("referrerId") or "")
        if _DIGITS.match(uid):
            record["created"]["creator_uid"] = uid
        # and their 抖音号 / 小红书号: the invite ledger knows a creator by it (dy.designated_commission's preview)
        account = str(daren.get("platformNo") or "").strip()
        if creator_account_ok(account):
            record["created"]["creator_account"] = account
    if rec["outcome"] != VERIFIED:
        # what the operator must check in 聚水潭 goes with the red mark (the order may exist)
        number = record["created"].get("sample_order_no")
        note = data.get("note") if isinstance(data, dict) and not mismatch else ""
        line = "；".join(t for t in (f"聚水潭寄样单 {number}" if number else "", _clip(note or "", 300)) if t)
        if line:
            record["problems"].append(line)
    elif "audit" in (plan.get("steps") or ()):
        number = record["created"].get("sample_order_no") or ""
        if _AUDIT_NO.match(number):
            _jst_audit(cfg, number, run_one, record)
        else:                                            # (a number the audit command would refuse: said, not tried)
            record["incomplete"] = True
            record["problems"].append(f"聚水潭寄样单 {number} 已经建好，单号的样子审核命令不认，没有审核：到聚水潭寄样管理里点「审核通过」")


# ── 聚水潭 退样单 (jst.return_order, 2026-11-20) ────────────────────────────
# A creator sends her samples back and says the waybill.  The shop keeps every return in 聚水潭 「退样管理」 as a 退样单
# (jushuitan-engineering ``jst return-create``: one creator, one or a few return waybills, a 备注; the goods are not
# named: the warehouse's scan shows them and binds them back to the sample order).  The draft names her 抖音号 / 小红书号,
# the waybills and the 备注 only.  The command finds her by her nickname in 聚水潭 (``--daren``, ``--no`` tells two of the
# same name apart), which may differ from her WeChat name: the preview reads it, and her platform, off her sample orders
# by her number (``_mine_rows``, the 口令's reading: our sub-account's newest), then runs the command without --execute (it
# finds her, reads how many pieces she still has out, looks whether a waybill has a 退样单 already: nothing written).  An
# approval runs it once with --execute (the command sends the create once and reads its list back itself), then reads
# the list back by the waybills once more (`jst returns --lid`) for the 退样单's number and status.  The create is never
# sent twice: a waybill with a 退样单 already is the CLI's ALREADY_DONE (her own: nothing to do; another creator's: not
# made), and the approval's ledger key runs once.

RETURN_STEPS = {
    "samples": "聚水潭 · 她的寄样单（只读：按号码找她在聚水潭里的昵称和平台）",
    "preview": "聚水潭 · 退样单预览（只读：找达人、她还有几件没退回、这个单号建过没有）",
    "create": "聚水潭 · 建退样单",
    "readback": "聚水潭 · 按退回单号读回退样单（只读）",
}
RETURN_PLATFORMS = ("DY", "XHS", "KS", "WXSPH")           # what `return-create --platform` takes
RETURN_PLATFORM_NAMES = {"DY": "抖音", "XHS": "小红书", "KS": "快手", "WXSPH": "视频号", "SELF": "线下（自建）"}
RETURN_OFFLINE = "SELF"             # a creator made by hand in 聚水潭 (自建 / 线下)
# 2026-12-08 (the real case: her sample order was built under an offline record, no platform number; the bot refused
# its return): jushuitan-engineering's ``return-create --platform SELF --daren <昵称 exactly>`` (no --no) finds an offline
# creator by her exact nickname.  Her record is found by her number (an offline record that has one: MATCH_NUMBER) or,
# her number not known or none of her orders under it, by one of her names the bot holds (``creator_names``) equal to an
# offline record's nickname (MATCH_NAME: one record only; two records: blocked, a person decides).  The plan says which
# (``match``); the facts on the card say it plainly with what she was sent and has not sent back.  A CLI from before
# answers a usage error (exit 2) for --platform SELF: RETURN_SELF_OLD, nothing run.
MATCH_NAME, MATCH_NUMBER = "name", "number"
RETURN_NAMES_MAX = 5
RETURN_SELF_OLD = ("这台电脑的聚水潭命令行太旧，不能给线下（自建）达人建退样单（要更新 jushuitan-engineering）："
                   "这一份请运营在聚水潭「退样管理」页面手动建")
# ... the older CLI's own words for --platform SELF (fix round 2026-12-08: its usage line lists the four platforms and
# no SELF; a nickname like 「Selfie…」 in another refusal is never taken for it)
_RETURN_SELF_OLD = re.compile(r"--platform\s*只能是\s*DY、XHS、KS、WXSPH(?![、，,/\s]*SELF)")
RETURN_OTHER_RECORD = ("聚水潭的命令按昵称找到的线下达人记录不是她寄样单上的那一条：认不准是不是她，"
                       "请运营在聚水潭「退样管理」页面手动建")
RETURN_RECORD_GONE = ("没有执行：线下达人「{nick}」现在在我们的寄样单里对上 {n} 条达人记录（预览时是一条），平台没有动；"
                      "请运营在聚水潭「退样管理」页面核对、手动建")
RETURN_RECORD_CHANGED = ("退样单建在了「{nick}」名下，和预览对上的不是同一条线下达人记录：不要再建，"
                         "请到聚水潭「退样管理」核对这张退样单")
RETURN_WAYBILLS_MAX = 5             # waybills of one 退样单 (packages of one return)
RETURN_COMMENTS_MAX = 500           # the CLI's --comments limit
RETURN_NICK_MAX = 60                # a nickname the plan carries at most
RETURN_READBACK_GAP_SEC = 4.0       # before the execution's own read-back (as SAMPLES_GAP_SEC)
RETURN_STATES = {"INIT": "退回中"}  # a 退样单's status as `jst returns` gives it (the CLI's help: INIT = 退回中)
_RETURN_WAYBILL = re.compile(r"^[A-Za-z0-9]{8,30}$")      # the CLI's own check of --lid
_RETURN_NO = re.compile(r"^[0-9A-Za-z_-]{4,40}$")          # a 退样单's number (TY…)
_RETURN_CLI_OLD = "没有 return-create 这个命令"            # what a jushuitan-engineering from before it says (exit 2)


def _hide_uid(text, cfg: dict) -> str:
    """``text`` (a command line, a CLI's line) without this computer's 聚水潭 sub-account id (``jst_expect_uid``)."""
    text = re.sub(r"(--expect-uid=)\S+", r"\1（这台电脑配的子账号）", str(text or ""))
    uid = str((cfg or {}).get("jst_expect_uid") or "")
    return text.replace(uid, "（这台电脑配的子账号）") if len(uid) >= 4 else text


def _account_tail(text, account: str) -> str:
    """``text`` (a CLI's line) with her 抖音号 / 小红书号 by its last four (no case: the line says it as 聚水潭 has it, the
    draft may have written another case, the admin's chat masks only the draft's)."""
    account = str(account or "").strip()
    if len(account) <= 4:
        return str(text or "")
    return re.sub(re.escape(account), f"…{account[-4:]}", str(text or ""), flags=re.I)


def _return_step(name: str) -> dict:
    """A step of a 退样单's preview or execution that is not one CLI run as it is (its command filled in as it runs)."""
    return {"name": name, "label": RETURN_STEPS[name], "execute": False, "command": "", "exit_code": None, "seconds": 0.0,
            "verdict": "", "outcome": "", "problems": [], "facts": [], "raw": ""}


def _same_account(a, b) -> bool:
    """Two 抖音号 / 小红书号 the same (no case, no spaces at the ends)?"""
    a, b = str(a or "").strip().lower(), str(b or "").strip().lower()
    return bool(a) and a == b


def _row_platform(row: dict) -> str:
    """A sample order's creator's platform: her entry's, else the order's (DY, XHS … SELF)."""
    daren = row.get("daren") if isinstance(row.get("daren"), dict) else {}
    return str(daren.get("platform") or row.get("platform") or "").strip().upper()


def _row_daren(row: dict) -> dict:
    return row.get("daren") if isinstance(row.get("daren"), dict) else {}


def _return_lids(row: dict) -> list:
    """The return waybills of a row of `jst returns` (its ``logisticsLid``: one or several, as the CLI splits them)."""
    return [w.upper() for w in re.split(r"[,，\s]+", str(row.get("logisticsLid") or "")) if w]


def _return_line(row: dict) -> str:
    """One 退样单 for a person: its number, its status, whose, its waybills."""
    status = str(row.get("status") or "")
    return (f"{row.get('orderNo') or '?'}（{RETURN_STATES.get(status, status or '状态不知道')}，"
            f"{_clip(row.get('daren') or '?', 30)}，退回单号 {_clip(row.get('logisticsLid') or '?', 80)}）")


def _return_row_view(row: dict) -> dict:
    """What a step keeps of a 退样单 row (no comments, no goods, no time of the warehouse)."""
    return {k: row.get(k) for k in ("orderNo", "status", "daren", "platformNo", "logisticsLid", "applyTime")}


def _return_raw(data, run: CliRun, cfg: dict) -> str:
    """What a step of return-create / returns keeps of its answer: never her UID, her 聚水潭 id or the 跟进人's
    account and name (``belongUid`` may be this computer's sub-account); a run without JSON keeps its stderr."""
    if not isinstance(data, dict):
        return _hide_uid(_raw(run), cfg)
    daren = data.get("daren") if isinstance(data.get("daren"), dict) else None
    kept = {k: data[k] for k in ("outcome", "platform", "lids", "comments", "samples", "orderNos", "total", "note")
            if k in data}
    if daren is not None:
        kept["daren"] = {"nickName": daren.get("nickName"), "platformNo": daren.get("platformNo")}
    for key in ("existing", "rows"):
        if isinstance(data.get(key), list):
            kept[key] = [_return_row_view(r) for r in data[key][:20] if isinstance(r, dict)]
    text = json.dumps(kept, ensure_ascii=False)
    return text if len(text) <= MAX_RAW_CHARS else text[:MAX_RAW_CHARS] + "…（太长，后面截掉了）"


def _return_cli_step(name: str, run: CliRun, execute: bool, cfg: dict, data) -> dict:
    rec = _step(name, RETURN_STEPS[name], run, execute)
    rec["command"] = _hide_uid(rec["command"], cfg)
    rec["raw"] = _return_raw(data, run, cfg)
    return rec


def _return_argv(cfg: dict, action: dict, plan: dict, *, execute: bool) -> list:
    """`jst return-create`: her platform, her nickname and number as 聚水潭 has them (the approval's plan), the
    waybills, the 备注; the sub-account checked (79); --execute only for the approved run.  An offline (SELF) record
    (2026-12-08): by its nickname, --no only when her number is known (one found by name has none)."""
    who = [f"--expect-uid={cfg['jst_expect_uid']}"] if cfg.get("jst_expect_uid") else []
    comments = [f"--comments={action['comments']}"] if action.get("comments") else []
    number = [f"--no={plan['account']}"] if plan.get("account") else []
    return [cfg["node"], CLI_FILES["jst"], "return-create", f"--platform={plan['platform']}", f"--daren={plan['nick']}",
            *number, "--lid=" + ",".join(action["waybills"]), *comments, *who, *(["--execute"] if execute else [])]


def _return_plan(action: dict, plan: dict) -> dict:
    """An approval of jst.return_order (``check_plan``): her platform (one return-create takes), her nickname as 聚水潭
    has it (one line), her number as 聚水潭 has it, the action's own (no case).  An offline (SELF) record (2026-12-08):
    ``match`` says how she was found: by her number (the action's), or by name (the nickname one of the action's
    ``creator_names`` exactly, no number)."""
    platform = str(plan.get("platform") or "")
    if platform not in RETURN_PLATFORMS and platform != RETURN_OFFLINE:
        raise _err("bad_plan", "退样单的批准里没有她的平台（DY / XHS / KS / WXSPH / SELF）")
    nick = plan.get("nick")
    if (not isinstance(nick, str) or not nick.strip() or len(nick) > RETURN_NICK_MAX or _CONTROL.search(nick)
            or nick != nick.strip()):
        raise _err("bad_plan", "退样单的批准里没有她在聚水潭里的昵称")
    if platform == RETURN_OFFLINE and plan.get("match") == MATCH_NAME:
        if nick not in (action.get("creator_names") or []):
            raise _err("bad_plan", "退样单的批准里的线下达人昵称不是她的名字")
        return {"platform": platform, "nick": nick, "account": "", "match": MATCH_NAME}
    if platform == RETURN_OFFLINE and plan.get("match") != MATCH_NUMBER:
        raise _err("bad_plan", "退样单的批准里没说线下达人是怎么对上的（按号码还是按名字）")
    account = _text_id(plan.get("account"), _CREATOR_NO, "bad_plan", "她在聚水潭里的号码")
    if not _same_account(account, action.get("creator_platform_id")):
        raise _err("bad_plan", "退样单的批准里的号码和动作的不一样")
    out = {"platform": platform, "nick": nick, "account": account}
    return {**out, "match": MATCH_NUMBER} if platform == RETURN_OFFLINE else out


def _row_nick(row: dict) -> str:
    """A sample order's creator's nickname as 聚水潭 has it (the spaces at its ends aside), "" for none."""
    nick = _row_daren(row).get("nickName")
    return nick.strip() if isinstance(nick, str) else ""


def _return_row_hers(row: dict, plan: dict) -> bool:
    """Is a 退样单 row of `jst returns` / return-create hers: her number (an offline record found by name: its
    nickname exactly, the row has no number of hers)?"""
    if plan.get("platform") == RETURN_OFFLINE:          # (a 退样单 row of an offline record: no number, ``daren`` its
        return isinstance(row.get("daren"), str) and row["daren"].strip() == plan["nick"]       # nickname)
    return _same_account(row.get("platformNo"), plan["account"])


def _our_waybill(rows: list, action: dict, step: dict) -> bool:
    """A waybill of the action is one of our own sample orders' to her (``rows``): ``step`` says which, True."""
    ours = {}
    for row in rows:
        for erp in row.get("erpOrders") if isinstance(row.get("erpOrders"), list) else []:
            number = str(erp.get("logisticsNo") or "").strip().upper() if isinstance(erp, dict) else ""
            if number:
                ours.setdefault(number, str(row.get("orderNo") or "?"))
    for waybill in action["waybills"]:
        if waybill in ours:
            step["problems"].append(f"运单号 {waybill} 是我们寄给她的寄样单 {ours[waybill]} 的运单号，不是她寄回来的："
                                    "先核对她发来的退回单号")
            return True
    return False


def _return_offline(rows: list, action: dict, step: dict) -> Optional[dict]:
    """Her offline (SELF) record by one of her names (2026-12-08, ``creator_names``): our sub-account's newest sample
    orders (``rows``) whose creator is an offline record with exactly that nickname, one record only.  ``{"platform":
    SELF, "nick", "account": "", "match": MATCH_NAME}``, or None (``step`` blocked, a plain reason: none, two records,
    a waybill of our own)."""
    names = list(action.get("creator_names") or [])
    who = str(action.get("creator_platform_id") or "")
    by_hand = "请运营在聚水潭「退样管理」页面手动建"
    hers = [r for r in rows if _row_platform(r) == RETURN_OFFLINE and _row_nick(r) in names]
    said = "、".join(f"「{_clip(n, 20)}」" for n in names[:3])
    if not hers:
        step["problems"].append(f"聚水潭里（我们子账号最新的寄样单）没有昵称是{said}的线下（自建）达人"
                                + (f"，也没有号码尾号 {who[-4:]} 的达人" if who else "") + f"：{by_hand}")
        return None
    records = {str(_row_daren(r).get("darenId")) if _row_daren(r).get("darenId") not in (None, "") else "nick:" + _row_nick(r)
               for r in hers}
    if len(records) > 1:
        nicks = "、".join(f"「{_clip(n, 20)}」" for n in dict.fromkeys(_row_nick(r) for r in hers))
        step["problems"].append(f"聚水潭里有 {len(records)} 位线下（自建）达人的昵称是她的名字（{nicks}）：认不准是哪一位，"
                                f"先问运营是哪一位，再{by_hand}")
        return None
    nick = _row_nick(hers[0])
    if len(nick) > RETURN_NICK_MAX or _CONTROL.search(nick):
        step["problems"].append(f"聚水潭里那位线下达人的昵称用不了：{by_hand}")
        return None
    if _our_waybill(hers, action, step):
        return None
    numbers = [str(r.get("orderNo") or "?") for r in hers]
    step["verdict"] = "ready"
    step["facts"].append(_fact("她在聚水潭里", f"按名字对上的线下（自建）达人记录「{nick}」（"
                                             + (f"号码尾号 {who[-4:]} 没找到她的寄样单" if who else "她的平台号机器人不知道")
                                             + f"）：照她的寄样单 {'、'.join(numbers[:4])}{' 等' if len(numbers) > 4 else ''}；"
                                             "执行前先核对是不是她"))
    return {"platform": RETURN_OFFLINE, "nick": nick, "account": "", "match": MATCH_NAME,
            _RECORD_ID: _record_id(hers)}       # (in memory only: never in the plan, the block or the ledger)


_RECORD_ID = "_record"


def _record_id(rows: list) -> str:
    """The 聚水潭 creator id of an offline record's sample orders (one record: one id), "" when they carry none."""
    ids = {str(_row_daren(r).get("darenId")) for r in rows if _row_daren(r).get("darenId") not in (None, "")}
    return ids.pop() if len(ids) == 1 else ""


def _return_creator(hers: list, action: dict, step: dict, rows: Optional[list] = None) -> Optional[dict]:
    """Who she is in 聚水潭 by her sample orders (``hers``: the rows with her number, the newest first): ``{"platform",
    "nick", "account"}`` of the newest; None (``step`` blocked, a plain reason) when there is none, two creators
    (platforms or 聚水潭 ids) have the number, her platform is not one the command takes, her entry has no usable
    nickname, or a waybill is one of our own to her (not hers back).  2026-12-08: an offline (自建) record of her number
    goes by its nickname (``match`` number); none of her number (or no number known) and the action names her
    (``creator_names``): her offline record by name among ``rows`` (``_return_offline``)."""
    who = str(action.get("creator_platform_id") or "")
    tail = who[-4:]
    step["verdict"] = "blocked"
    by_hand = "请运营在聚水潭「退样管理」页面手动建"
    if not hers and action.get("creator_names"):
        return _return_offline(rows or [], action, step)
    if not hers:
        step["problems"].append(f"聚水潭里（我们子账号最新的寄样单）没有号码尾号 {tail} 的达人：先核对她的抖音号 / 小红书号；"
                                f"还是找不到就{by_hand}")
        return None
    places = list(dict.fromkeys(_row_platform(r) for r in hers))
    ids = {str(_row_daren(r).get("darenId")) for r in hers if _row_daren(r).get("darenId") not in (None, "")}
    if len(places) > 1 or len(ids) > 1:
        names = "、".join(RETURN_PLATFORM_NAMES.get(p, p or "平台不知道") for p in places)
        step["problems"].append(f"号码尾号 {tail} 在聚水潭的寄样单里对上了 {max(len(places), len(ids))} 位达人（{names}）："
                                f"认不准是哪一位，{by_hand}")
        return None
    platform = places[0]
    if platform == RETURN_OFFLINE:                       # (2026-12-08: by her record's nickname, found by her number)
        nick = _row_nick(hers[0])
        if not nick or len(nick) > RETURN_NICK_MAX or _CONTROL.search(nick):
            step["problems"].append(f"她在聚水潭里是线下（自建）达人，寄样单上没有她能用的昵称（号码尾号 {tail}）：{by_hand}")
            return None
        if _our_waybill(hers, action, step):
            return None
        numbers = [str(r.get("orderNo") or "?") for r in hers]
        step["verdict"] = "ready"
        step["facts"].append(_fact("她在聚水潭里", f"线下（自建）达人记录「{nick}」，按号码尾号 {tail} 对上的：照她的寄样单 "
                                                 f"{'、'.join(numbers[:4])}{' 等' if len(numbers) > 4 else ''}"))
        return {"platform": platform, "nick": nick, "account": who, "match": MATCH_NUMBER, _RECORD_ID: _record_id(hers)}
    if platform not in RETURN_PLATFORMS:
        step["problems"].append(f"她在聚水潭里的平台是「{_clip(platform or '不知道', 20)}」：退样单命令建不了，{by_hand}")
        return None
    daren = _row_daren(hers[0])
    nick = str(daren.get("nickName") or "").strip() if isinstance(daren.get("nickName"), str) else ""
    account = str(daren.get("platformNo") or "").strip()
    if not nick or len(nick) > RETURN_NICK_MAX or _CONTROL.search(nick) or not creator_account_ok(account):
        step["problems"].append(f"聚水潭的寄样单上没有她能用的昵称（号码尾号 {tail}）：命令按昵称找她，{by_hand}")
        return None
    if _our_waybill(hers, action, step):
        return None
    numbers = [str(r.get("orderNo") or "?") for r in hers]
    step["verdict"] = "ready"
    step["facts"].append(_fact("她在聚水潭里", f"「{nick}」（{RETURN_PLATFORM_NAMES[platform]}，号码尾号 {tail}）：照她的寄样单 "
                                             f"{'、'.join(numbers[:4])}{' 等' if len(numbers) > 4 else ''}"))
    return {"platform": platform, "nick": nick, "account": account}


def _same_record(data, record_id: str, nick: str = "") -> bool:
    """Is the creator return-create found (its JSON's ``daren``) the offline record of her sample orders: its 聚水潭 id
    the one theirs is (``record_id``; either not known: not against it) and, given, its nickname ``nick``?"""
    daren = data.get("daren") if isinstance(data, dict) and isinstance(data.get("daren"), dict) else {}
    found = str(daren.get("darenId")) if daren.get("darenId") not in (None, "") else ""
    if record_id and found and found != record_id:
        return False
    name = daren.get("nickName")
    return not (nick and isinstance(name, str) and name.strip() and name.strip() != nick)


def _return_count(value) -> Optional[int]:
    return int(value) if isinstance(value, (int, float)) and not isinstance(value, bool) and value == value else None


def _return_facts(data: dict, rec: dict, plan: dict, cfg: dict, action: dict) -> None:
    """What the operator sees of return-create's preview: who (her nickname, platform, number's tail; whether her 跟进人
    is this computer's sub-account, never whose), how many pieces she still has out, the waybills, the 备注."""
    d = data.get("daren") if isinstance(data.get("daren"), dict) else {}
    tail = str(d.get("platformNo") or plan["account"])[-4:]
    offline = plan["platform"] == RETURN_OFFLINE
    follower = ""
    if cfg.get("jst_expect_uid") and d.get("belongUid") not in (None, ""):
        follower = ("；跟进人是这台电脑的子账号" if str(d["belongUid"]) == str(cfg["jst_expect_uid"])
                    else "；跟进人是另一个子账号（退样单记在她的跟进人名下）")
    if offline and plan.get("match") == MATCH_NAME:      # (2026-12-08: said plainly: found by NAME, not by a number)
        who = (f"{_clip(d.get('nickName') or plan['nick'], 40)}（线下（自建）达人记录，按她的名字对上的，不是按平台号："
               f"先核对是不是她）{follower}")
    else:
        who = (f"{_clip(d.get('nickName') or plan['nick'], 40)}"
               f"（{RETURN_PLATFORM_NAMES.get(plan['platform'], plan['platform'])}，号码尾号 {tail}）{follower}")
    rec["facts"].append(_fact("达人", who))
    samples = data.get("samples") if isinstance(data.get("samples"), dict) else {}
    left = _return_count(samples.get("notReturned"))
    if left is None:
        rec["facts"].append(_fact("还没退回", "聚水潭没给她还没退回的件数"))
    elif offline:
        sent = _return_count(samples.get("sent"))
        rec["facts"].append(_fact("还没退回", f"寄了 {'?' if sent is None else sent} 件 / 未退 {left} 件（聚水潭的数）"))
    else:
        sent, back = _return_count(samples.get("sent")), _return_count(samples.get("returned"))
        rec["facts"].append(_fact("还没退回", f"{left} 件（寄出 {'?' if sent is None else sent} 件，"
                                            f"已退回 {'?' if back is None else back} 件；聚水潭的数）"))
    lids = data.get("lids") if isinstance(data.get("lids"), list) else action["waybills"]
    rec["facts"].append(_fact("退回单号", "、".join(str(w) for w in lids[:RETURN_WAYBILLS_MAX])))
    rec["facts"].append(_fact("备注", action.get("comments") or "（没有）"))


def _return_preview_verdict(run: CliRun, data, rec: dict, plan: dict, cfg: dict, action: dict) -> str:
    """return-create's preview, read: ready (PREVIEW, she still has pieces out or 聚水潭 does not say); blocked (her
    waybill has a 退样单 already, nothing out, or the command will not make it: not found, two of her, no single
    跟进人 …); login / wall / wrong_account; unavailable (a CLI from before return-create); error."""
    if run.error or run.stopped:
        rec["problems"].append(_exit_problem(run))
        return "error"
    if run.exit_code in _EXIT_VERDICT:
        rec["problems"].append(_hide_uid(_exit_problem(run), cfg))
        return _EXIT_VERDICT[run.exit_code]
    if run.exit_code == 2 and not isinstance(data, dict):
        line = re.sub(r"^\[[A-Z_]+\]\s*", "", _stderr_line(run.stderr))
        if _RETURN_CLI_OLD in str(run.stderr or ""):
            rec["problems"].append("这台电脑的聚水潭命令行太旧，没有 return-create（要更新 jushuitan-engineering）："
                                   "这一份请运营在聚水潭「退样管理」页面手动建")
            return "unavailable"
        if plan["platform"] == RETURN_OFFLINE and _RETURN_SELF_OLD.search(str(run.stderr or "")):
            rec["problems"].append(RETURN_SELF_OLD)     # (an older CLI's usage error for --platform SELF: 2026-12-08)
            return "unavailable"
        line = _account_tail(_hide_uid(line, cfg), plan["account"])
        rec["problems"].append(f"聚水潭的命令不建：{line or '参数不对'}；请运营在聚水潭「退样管理」页面手动建")
        return "blocked"
    if not isinstance(data, dict) or run.exit_code != 0:
        rec["problems"].append(_hide_uid(_exit_problem(run), cfg) if run.exit_code else "预览没有给出结果")
        return "error"
    _return_facts(data, rec, plan, cfg, action)
    outcome = data.get("outcome")
    if outcome == "ALREADY_DONE":
        rows = [r for r in data.get("existing") or [] if isinstance(r, dict)]
        rec["problems"].append("这个退回单号已经有退样单了：" + ("；".join(_return_line(r) for r in rows[:3]) or "（命令没说是哪张）")
                               + "。不用再建；不对的话到聚水潭「退样管理」里核对")
        return "blocked"
    if outcome != "PREVIEW":
        rec["problems"].append(f"预览给的结果是 {_clip(outcome, 40)}（预览时不该是这个）")
        return "error"
    samples = data.get("samples") if isinstance(data.get("samples"), dict) else {}
    left = _return_count(samples.get("notReturned"))
    if left is not None and left <= 0:
        sent, back = _return_count(samples.get("sent")), _return_count(samples.get("returned"))
        rec["problems"].append(f"聚水潭说她没有还没退回的样品（寄出 {'?' if sent is None else sent} 件，已退回 "
                               f"{'?' if back is None else back} 件）：先核对这个单号是不是她寄回样品的；确实是，"
                               "请运营在聚水潭「退样管理」页面手动建")
        return "blocked"
    return "ready"


def _preview_return(action: dict, cfg: dict, run_one, block: dict, context: dict) -> None:
    """A 退样单's preview (read only): her sample orders by her number (``_mine_rows`` → ``_return_creator``: her
    nickname, platform and number as 聚水潭 has them), then `jst return-create` without --execute
    (``_return_preview_verdict``).  Ready: the plan is ``{"steps": ["create"], "platform", "nick", "account"}`` (what an
    approval runs, ``_return_plan``) and a fact says what one 「执行」 does."""
    step = _return_step("samples")
    block["steps"].append(step)
    rows = _mine_rows(cfg, run_one, step)
    step["command"] = _hide_uid(step["command"], cfg)
    step["problems"] = [_hide_uid(p, cfg) for p in step["problems"]]
    if rows is None:
        return
    who = action.get("creator_platform_id")
    hers = [r for r in rows if who and _same_account(_row_daren(r).get("platformNo"), who)]
    named = [] if hers else [r for r in rows if _row_platform(r) == RETURN_OFFLINE
                             and _row_nick(r) in (action.get("creator_names") or [])]
    step["raw"] = json.dumps([{"orderNo": r.get("orderNo"), "status": r.get("status"), "platform": _row_platform(r)}
                              for r in hers or named][:50], ensure_ascii=False)
    found = _return_creator(hers, action, step, rows)
    if found is None:
        return
    record_id = found.pop(_RECORD_ID, "")
    plan = {"steps": ["create"], **found}
    run = run_one(_return_argv(cfg, action, plan, execute=False), "jst", False)
    data = parse_json(run.stdout)
    rec = _return_cli_step("preview", run, False, cfg, data)
    block["steps"].append(rec)
    if not cfg.get("jst_expect_uid"):
        rec["facts"].append(_fact("子账号", "这台电脑没设 jst_expect_uid：不核对调试 Chrome 里登录的是哪个子账号"))
    rec["verdict"] = _return_preview_verdict(run, data, rec, plan, cfg, action)
    if rec["verdict"] == "ready" and plan["platform"] == RETURN_OFFLINE and not _same_record(data, record_id):
        rec["problems"].append(RETURN_OTHER_RECORD)     # (fix round 2026-12-08: compared in memory, never kept)
        rec["verdict"] = "blocked"
    if rec["verdict"] != "ready":
        return
    block["run"] = plan
    # who and how many pieces she has out go on the card itself (the console shows a step's lines only when opened)
    block["facts"] += [f for f in rec["facts"] if f["label"] in ("达人", "还没退回")]
    rec["facts"] = [f for f in rec["facts"] if f["label"] not in ("达人", "还没退回")]
    comments = f"，备注「{_clip(action['comments'], 60)}」" if action.get("comments") else "，不写备注"
    whose = "线下（自建）达人" if plan["platform"] == RETURN_OFFLINE else ""
    block["facts"].append(_fact("执行时会做", f"在聚水潭「退样管理」给{whose}「{_clip(plan['nick'], 30)}」建一张退样单（退回单号 "
                                            f"{'、'.join(action['waybills'])}{comments}）：建单只发一次、不重试，建好后按单号读回、"
                                            "记下退样单号和状态，再把回复发给她"))


def _return_outcome(run: CliRun, data, rec: dict, plan: dict, cfg: dict) -> str:
    """The outcome of an executed return-create: its JSON's (ALREADY_DONE: the 退样单 of the waybill is hers,
    NO_CHANGE_NEEDED; another creator's, STATE_CONFLICT: not made); without one, FAILED when the CLI stopped before the
    create could be sent (its [TAG] says why), else INDETERMINATE (the create may have gone)."""
    if not isinstance(data, dict):
        rec["problems"].append(_account_tail(_hide_uid(_exit_problem(run), cfg), plan["account"]))
        if run.error:
            return "FAILED"
        tag = re.match(r"^\[([A-Z_]+)\]", _stderr_line(run.stderr))
        if not run.stopped and run.exit_code not in (None, 130) and tag and tag.group(1) in _JST_TAGS:
            return "FAILED"
        return "INDETERMINATE"
    outcome = data.get("outcome")
    if outcome == "ALREADY_DONE":
        rows = [r for r in data.get("existing") or [] if isinstance(r, dict)]
        theirs = [r for r in rows if not _return_row_hers(r, plan)]
        if theirs or not rows:
            rec["problems"].append("这个退回单号已经有别的达人的退样单了：" + ("；".join(_return_line(r) for r in theirs[:3])
                                                                 or "（命令没说是哪张）") + "，没有建")
            return "STATE_CONFLICT"
        rec["facts"].append(_fact("退样单", "预览以后这个单号已经有了她的退样单（" + "；".join(_return_line(r) for r in rows[:3])
                                           + "）：没有再建"))
        return "NO_CHANGE_NEEDED"
    if outcome not in OUTCOMES:
        rec["problems"].append(f"命令给的结果是 {_clip(outcome, 40)}（执行时不该是这个）")
        return "FAILED" if outcome == "PREVIEW" else "INDETERMINATE"
    if outcome != VERIFIED and data.get("note"):
        rec["problems"].append(_clip(data["note"], 500))
    return outcome


def _return_readback(cfg: dict, action: dict, plan: dict, run_one, record: dict) -> Optional[list]:
    """`jst returns --lid=<her waybills>` (read-only): her 退样单 rows (a waybill of hers, her number), or None when the
    list could not be read (a step of ``record`` says why)."""
    who = [f"--expect-uid={cfg['jst_expect_uid']}"] if cfg.get("jst_expect_uid") else []
    run = run_one([cfg["node"], CLI_FILES["jst"], "returns", "--lid=" + ",".join(action["waybills"]), *who], "jst", False)
    data = parse_json(run.stdout)
    rec = _return_cli_step("readback", run, False, cfg, data)
    record["steps"].append(rec)
    if (run.exit_code != 0 or run.error or run.stopped or not isinstance(data, dict)
            or not isinstance(data.get("rows"), list)):
        rec["verdict"] = _EXIT_VERDICT.get(run.exit_code) or "error"
        failed = run.exit_code or run.error or run.stopped
        rec["problems"].append("读回没读成：" + (_hide_uid(_exit_problem(run), cfg) if failed else "命令没有输出退样单列表"))
        return None
    hers = [r for r in data["rows"] if isinstance(r, dict) and set(_return_lids(r)) & set(action["waybills"])
            and _return_row_hers(r, plan)]
    rec["verdict"] = "ready"
    rec["facts"] += [_fact("退样单", _return_line(r)) for r in hers[:RETURN_WAYBILLS_MAX]] or [
        _fact("退样单", "列表里还没有她这个退回单号的退样单")]
    return hers


def _execute_return(action: dict, cfg: dict, plan: dict, run_one, record: dict) -> None:
    """A 退样单, approved: `jst return-create … --execute` once (``_return_outcome``), then read back by the waybills
    (``_return_readback``, RETURN_READBACK_GAP_SEC later) for its number and status (``created``: ``return_order_no``,
    ``return_status``).  A create the CLI could not confirm (ACCEPTED_UNVERIFIED, INDETERMINATE) that the read-back finds
    is VERIFIED (the CLI's own rule: her waybill's 退样单 in the list); one it does not find stays unconfirmed and the
    record says to look in 聚水潭, never to make it again.  Nothing written (FAILED, STATE_CONFLICT): no read-back."""
    record_id = ""
    if plan["platform"] == RETURN_OFFLINE:
        # (fix round 2026-12-08: the offline record is read again right before the write: still exactly one record of
        # that nickname among her sample orders, its id kept in memory to hold the CLI's answer to; else nothing run)
        step = _return_step("samples")
        record["steps"].append(step)
        rows = _mine_rows(cfg, run_one, step)
        step["command"] = _hide_uid(step["command"], cfg)
        step["problems"] = [_hide_uid(p, cfg) for p in step["problems"]]
        if rows is None:
            record["problems"].append("没有执行：聚水潭的寄样单这会儿读不了，平台没有动")
            return
        mine = [r for r in rows if _row_platform(r) == RETURN_OFFLINE and _row_nick(r) == plan["nick"]]
        records = {str(_row_daren(r).get("darenId")) for r in mine if _row_daren(r).get("darenId") not in (None, "")}
        if not mine or len(records) > 1:
            record["problems"].append(RETURN_RECORD_GONE.format(nick=_clip(plan["nick"], 30), n=len(records)))
            return
        step["verdict"] = "ready"
        record_id = records.pop() if records else ""
    run = run_one(_return_argv(cfg, action, plan, execute=True), "jst", True)
    data = parse_json(run.stdout)
    rec = _return_cli_step("create", run, True, cfg, data)
    record["steps"].append(rec)
    outcome = rec["outcome"] = _return_outcome(run, data, rec, plan, cfg)
    if (plan["platform"] == RETURN_OFFLINE and isinstance(data, dict) and outcome not in ("FAILED", "STATE_CONFLICT")
            and not _same_record(data, record_id, plan["nick"])):
        name = (data.get("daren") or {}).get("nickName") if isinstance(data.get("daren"), dict) else None
        rec["problems"].append(RETURN_RECORD_CHANGED.format(nick=_clip(name or plan["nick"], 30)))
        outcome = rec["outcome"] = "CHANGED_WITH_SIDE_EFFECT"
    data = data if isinstance(data, dict) else {}
    said = [r for r in data.get("existing" if outcome == "NO_CHANGE_NEEDED" else "rows") or [] if isinstance(r, dict)]
    said = [r for r in said if _return_row_hers(r, plan)]
    answered = [str(n) for n in data.get("orderNos") or [] if _RETURN_NO.match(str(n))] if outcome != "NO_CHANGE_NEEDED" else []
    waybills = "、".join(action["waybills"])
    if outcome in ("FAILED", "STATE_CONFLICT"):          # (nothing written: the bot's red line says what to do)
        record["problems"].extend(rec["problems"][:3] or ["命令没说为什么"])
        return
    if RETURN_READBACK_GAP_SEC > 0:
        time.sleep(RETURN_READBACK_GAP_SEC)
    back = _return_readback(cfg, action, plan, run_one, record)
    rows = back or said
    if back and outcome not in _DONE and outcome != "CHANGED_WITH_SIDE_EFFECT":
        rec["facts"].append(_fact("读回", f"建单的应答不干净（{outcome}），按退回单号读回的列表里有了她的退样单：算建好了"))
        outcome = rec["outcome"] = VERIFIED
    numbers = list(dict.fromkeys(str(r.get("orderNo")) for r in rows if _RETURN_NO.match(str(r.get("orderNo") or ""))))
    numbers = numbers or answered
    if numbers:
        record["created"]["return_order_no"] = "、".join(numbers[:RETURN_WAYBILLS_MAX])
        status = next((str(r.get("status") or "") for r in rows if r.get("status")), "")
        if status:
            record["created"]["return_status"] = RETURN_STATES.get(status, status)
    if outcome not in _DONE:                             # (it may be there: looked for in 聚水潭, never made again)
        given = f"平台回了单号 {'、'.join(answered)}，但" if answered else ""
        record["problems"].append(f"{given}按退回单号 {waybills} 读回的列表里{'还没有她的退样单' if back is not None else '没读成'}"
                                  "；不要再建，到聚水潭「退样管理」按单号查")
    elif back is None:
        record["facts"].append(_fact("读回", "按退回单号读回没读成：退样单号和状态以建单时命令读到的为准"))
    elif not back:
        record["facts"].append(_fact("读回", "按退回单号读回的列表里还没有：退样单号和状态以建单时命令读到的为准"))


# ── 聚水潭: where sample orders stand (`jst samples`, read-only; the bot's PRM_SAMPLE_SYNC_MIN) ──
# The bot asks now and then about the sample orders it made (verified) that were not signed for or deleted
# yet, in one job a batch (op "sample_status"); the worker runs this without the model, under the CLI lock.
# Without --raw the CLI prints no receiver; of what it prints only the status, the couriers and waybills,
# when it was sent and signed for and why it was rejected or deleted are kept (not the creator's nickname,
# not the products).
# Our hand-made orders (2026-11-05, ``mine``): the bot also asks for the newest orders of the logged-in sub-account
# (`jst samples --mine`, the CLI keeps the rows whose 跟进人 is this account and prints no uid and no staff names)
# made by hand (with the CLI, or in the page), the ones it did not ask about: of those also when one was made and
# her platform, account (抖音号 / 小红书号) and nickname, for the bot to know whose order it is.
# When a package is out (2026-11-28): 聚水潭 gives an ERP order (a package) its waybill (``logisticsNo``) when the
# warehouse PRINTS the label, and its ``sendTime`` when the package really leaves, often hours later (this warehouse
# ships around 18:00, sometimes the next day; a printed label can even be withdrawn, seen 2026-11-11).  A package
# counts as out only with a waybill AND a send time, or when 聚水潭 says the order is signed for (``sample_ships``); a
# waybill without a send time is 「已出单号、还没发出」 (``LABEL_WORDS``): shown so, never a shipping notice.  Every worker
# answer since the first one (2026-10-29) gives each waybill's ``sent_at`` (null: no send time), so an older worker's
# answer is read the same way; only its count of such packages (``labelled``) is missing (``sample_split`` counts its
# waybills only printed instead).  A ship without ``sent_at`` at all (no worker of ours sends one: nothing that read
# the send times) keeps the rule before it: its waybill counts as out (``ship_out``).

SAMPLE_STATES = {"INIT": "待审核", "WAITING_SEND": "待发货", "SENT": "已发货", "SIGNED": "已签收", "DELETED": "已删除"}
LABEL_WORDS = "已出单号、还没发出"   # a waybill 聚水潭 gives no send time yet: the label printed, the package not left
# Why a sample-status job stopped (``stopped.verdict``): the CLI's exit (77 / 76 / 79, 2), a CLI that is not
# there, the CLI lock not to be had, the job cancelled while it waited, anything else.
SAMPLE_STOPS = ("login", "wall", "wrong_account", "invalid", "unavailable", "busy", "cancelled", "error")
SAMPLES_BATCH = 20          # order numbers one `samples` call asks about
SAMPLES_PAGE = 50           # its --page-size: every order asked about fits on the first page
SAMPLES_GAP_SEC = 4.0       # between two calls (the CLI's own `find --pages` waits 4 s between its pages)
MAX_SAMPLE_ORDERS = 200     # order numbers one job asks about
SAMPLES_MINE_STATUSES = ("WAITING_SEND", "SENT", "SIGNED")   # our hand-made orders worth watching
SAMPLES_MINE_PAGE = 100     # the newest orders of the company a round looks among (the CLI's largest page)
MAX_MINE_ORDERS = 100       # of ours one answer gives at most
SAMPLE_PLATFORMS = ("DY", "XHS", "KS", "WXSPH")               # 聚水潭's platforms of a creator
SAMPLE_NICK_CHARS = 40      # a creator's nickname as the bot keeps it
MAX_SAMPLE_SHIPS = 5        # waybills kept of one order
MAX_SAMPLE_SHIPS_EACH = 12  # ... when the job asks for the items (PRM_SHIP_EACH_PACKAGE: every package is told; more: ``ships_cut``)
SAMPLE_PACKAGES_MAX = 50    # packages (ERP orders) of one order counted at most (an order has 50 SKUs at most)
SAMPLE_REASON_CHARS = 200
# 分包的单号一包一包告诉达人 (PRM_SHIP_EACH_PACKAGE, 2026-12-01): only when the bot's job asks (``meta.items``), an order's
# answer also gives its items (``sample_items``: code, the ERP's name and SKU words, count, sent, signed, status) and each
# waybill's ERP orders (``erp``): which hats a package holds is told by the items that turned sent since the last
# notice, a waybill that changes under one ERP order is the same package.  Never asked: the answer as before.
SAMPLE_ITEMS_MAX = 50
SAMPLE_ITEM_CHARS = 40      # (2026-12-01 review: never shown to her; the bot names a hat by a type word and its colour)
SAMPLE_ITEM_COUNT_MAX = 999
SAMPLE_ERPS_MAX = 10
_ERP_NO = re.compile(r"^[0-9A-Za-z_-]{1,40}$")
_ITEM_CODE = re.compile(r"^[0-9A-Za-z_.-]{1,64}$")
_WAYBILL = re.compile(r"^[A-Za-z0-9-]{6,30}$")              # a waybill as deals.py takes one
_SAMPLE_STATUS = re.compile(r"^[A-Z][A-Z_]{0,29}$")
_BEIJING = timezone(timedelta(hours=8))                      # 聚水潭's times without a zone
_JST_TIME = re.compile(r"^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[ T](\d{1,2}):(\d{1,2})(?::(\d{1,2}))?(?:\.\d{1,6})?)?"
                       r"\s*(Z|[+-]\d{2}:?\d{2})?$")


def jst_time(value) -> Optional[float]:
    """A time as 聚水潭 gives it, in epoch seconds (None when it is none or makes no sense): "2026-10-23 21:35:22"
    (Beijing time unless it names its zone), an ISO time, or epoch seconds / milliseconds (a number or digits)."""
    if value is None or isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        number = float(value)
    else:
        text = str(value).strip()
        if re.fullmatch(r"\d{9,13}(?:\.\d+)?", text):
            number = float(text)
        else:
            m = _JST_TIME.match(text)
            if not m:
                return None
            year, month, day, hour, minute, second, zone = m.groups()
            try:
                if zone is None:
                    tz = _BEIJING
                elif zone == "Z":
                    tz = timezone.utc
                else:
                    digits = zone[1:].replace(":", "")
                    offset = timedelta(hours=int(digits[:2]), minutes=int(digits[2:]))
                    tz = timezone(-offset if zone[0] == "-" else offset)
                return datetime(int(year), int(month), int(day), int(hour or 0), int(minute or 0), int(second or 0),
                                tzinfo=tz).timestamp()
            except (ValueError, OverflowError):
                return None
    if number != number:                        # NaN
        return None
    if number > 1e11:                           # milliseconds
        number /= 1000.0
    return number if 1e9 <= number < 4.1e9 else None


def _carrier(value) -> str:
    """A courier's name as a deal keeps it (deals.add_shipment: 1–20 characters, one line)."""
    text = " ".join(str(value if value is not None else "").split())
    return "" if _CONTROL.search(text) else text[:20]


def sample_info(row, items: bool = False) -> Optional[dict]:
    """What the bot needs of one row of `jst samples` (the CLI's projectSample): ``{"order_no", "status", "ships":
    [{"carrier", "waybill", "sent_at"}], "packages", "unshipped", "labelled", "sent_at", "signed_at", "reason"}``, the
    waybills that look like one, each once (when the first of its packages left: ``sent_at``, None while only its
    label is printed), the earliest sent first and the labels only printed last; ``packages``: how many ERP orders
    (packages) the order went to the warehouse as, ``unshipped``: how many of them have no waybill yet (2026-11-06:
    the warehouse sends what is in stock first, the shipping notice waits for every package: ``sample_split``),
    ``labelled``: how many have a waybill and no send time (2026-11-28: the label printed, the package not left,
    ``LABEL_WORDS``); None for a row without an order number.  The creator, the products and the shop of the row are
    left out.  ``items`` (PRM_SHIP_EACH_PACKAGE, the bot's job asks: ``meta.items``): also the order's items
    (``sample_items``) and each waybill's ERP orders (``erp``, their numbers)."""
    if not isinstance(row, dict):
        return None
    number = str(row.get("orderNo") or "").strip()
    if not _ORDER_NO.match(number):
        return None
    status = str(row.get("status") or "").strip().upper()
    by_bill: dict = {}           # a waybill -> its ship (its first package's courier, the earliest send time of them)
    bills = []                   # each package's waybill ("" without one)
    erps: dict = {}              # a waybill -> its ERP orders' numbers (``items`` only)
    for erp in row.get("erpOrders") if isinstance(row.get("erpOrders"), list) else []:
        if not isinstance(erp, dict):
            continue
        waybill = str(erp.get("logisticsNo") or "").strip()
        if not _WAYBILL.match(waybill):
            bills.append("")
            continue
        bills.append(waybill)
        erp_no = str(erp.get("erpOrderNo") or "").strip()
        if _ERP_NO.match(erp_no) and erp_no not in erps.setdefault(waybill, []):
            erps[waybill].append(erp_no)
        sent = jst_time(erp.get("sendTime"))
        ship = by_bill.get(waybill)
        if ship is None:
            by_bill[waybill] = {"carrier": _carrier(erp.get("logisticsCompany")), "waybill": waybill, "sent_at": sent}
        elif sent is not None and (ship["sent_at"] is None or sent < ship["sent_at"]):
            ship["sent_at"] = sent              # two packages under one waybill: it left when the first of them did
    ships = sorted(by_bill.values(), key=lambda s: (s["sent_at"] is None, s["sent_at"] or 0))
    packages = min(len(bills), SAMPLE_PACKAGES_MAX)
    unshipped = min(bills.count(""), SAMPLE_PACKAGES_MAX)
    labelled = sum(1 for b in bills if b and by_bill[b]["sent_at"] is None)
    keep = MAX_SAMPLE_SHIPS_EACH if items else MAX_SAMPLE_SHIPS
    if items:
        for ship in ships:
            ship["erp"] = erps.get(ship["waybill"], [])[:SAMPLE_ERPS_MAX]
    out = {"order_no": number, "status": status if _SAMPLE_STATUS.match(status) else "",
           "ships": ships[:keep], "packages": packages, "unshipped": unshipped,
           "labelled": min(labelled, packages - unshipped), "sent_at": jst_time(row.get("sendTime")),
           "signed_at": jst_time(row.get("signTime")),
           "reason": _clip(row.get("rejectReason") or "", SAMPLE_REASON_CHARS)}
    if items:
        out["items"] = sample_items(row)
        out["ships_cut"] = max(0, len(ships) - keep)   # (waybills left out of the answer: the deal says so)
    return out


def _item_count(value) -> Optional[int]:
    """A count of an item as 聚水潭 gives it (itemCount / sentCount / signCount), or None."""
    return value if _is_int(value) and 0 <= value <= SAMPLE_ITEM_COUNT_MAX else None


def _item_words(value) -> str:
    """An item's ERP name or SKU words, one line, no control characters, short."""
    text = _CONTROL.sub("", str(value if isinstance(value, (str, int)) and not isinstance(value, bool) else ""))
    return _clip(text, SAMPLE_ITEM_CHARS)


def sample_items(row) -> Optional[list]:
    """PRM_SHIP_EACH_PACKAGE (2026-12-01): an order's items as the bot tells a package's hats by them: ``[{"code",
    "name", "sku", "count", "sent", "signed", "status"}]`` (``count`` / ``sent`` / ``signed``: 聚水潭's itemCount /
    sentCount / signCount, None when it gave none; ``status`` WAITING_SEND / SENT / SIGNED as it gives it; ``name``: the
    ERP's, ``sku``: its words such as 黑色/均码); None when the row lists none, more than SAMPLE_ITEMS_MAX, an item
    without a count, or not all of them (its ``totalCount`` is neither how many it lists nor how many hats they are)."""
    items = row.get("items") if isinstance(row, dict) else None
    if not isinstance(items, list) or not items or len(items) > SAMPLE_ITEMS_MAX:
        return None
    out = []
    for item in items:
        if not isinstance(item, dict):
            return None
        count = _item_count(item.get("count"))
        if not count:
            return None
        code = str(item.get("itemCode") or "").strip()
        status = str(item.get("status") or "").strip().upper()
        out.append({"code": code if _ITEM_CODE.match(code) else "", "name": _item_words(item.get("name")),
                    "sku": _item_words(item.get("sku")), "count": count, "sent": _item_count(item.get("sent")),
                    "signed": _item_count(item.get("signed")),
                    "status": status if _SAMPLE_STATUS.match(status) else ""})
    total = row.get("totalCount")
    if _is_int(total) and total not in (len(out), sum(i["count"] for i in out)):
        return None                             # (the list is not all of them: no hat is told by part of it)
    return out


def ship_out(ship) -> bool:
    """Did this package (one waybill of a sample order) leave the warehouse: 聚水潭 gave it a send time (``sent_at``;
    None: only its label is printed, 「已出单号、还没发出」, 2026-11-28).  A ship without ``sent_at`` at all (no worker
    of ours sends one: nothing that read the send times) keeps the rule before it: its waybill counts as out."""
    return isinstance(ship, dict) and ("sent_at" not in ship or ship["sent_at"] is not None)


def sample_ships(info) -> tuple:
    """``(out, labels)`` of a sample order (``sample_info``, ``check_sample_result``): its waybills whose package left
    (``ship_out``; every one when 聚水潭 says the order is signed for) and the ones only printed (2026-11-28,
    ``LABEL_WORDS``: never a shipping notice), each in the order given (the earliest sent first)."""
    if not isinstance(info, dict) or not isinstance(info.get("ships"), list):
        return [], []
    ships = [s for s in info["ships"] if isinstance(s, dict) and s.get("waybill")]
    if info.get("status") == "SIGNED":
        return ships, []
    return [s for s in ships if ship_out(s)], [s for s in ships if not ship_out(s)]


def sample_split(info) -> Optional[tuple]:
    """``(out, of)`` when only part of a sample order went out: of the ``of`` packages (ERP orders) the warehouse sent it
    as, ``out`` left (a waybill and a send time: ``sample_ships``), the others have no waybill or only a label printed
    yet (``check_sample_result``'s ``packages`` / ``unshipped`` / ``labelled``; an answer without ``labelled``, from a
    worker before 2026-11-28: its waybills only printed, each once; one without the counts, from a worker before
    2026-11-06: its waybills alone); None when it is whole (every package left), when none left yet, or when 聚水潭
    says it is signed for (or deleted).  The creator's shipping notice waits for every package (2026-11-06, the
    user: 「等发货单全了再说」)."""
    if not isinstance(info, dict) or info.get("status") in ("SIGNED", "DELETED"):
        return None
    out, labels = sample_ships(info)
    if not out:
        return None
    packages, unshipped, labelled = info.get("packages"), info.get("unshipped"), info.get("labelled")
    if _is_count(packages) and _is_count(unshipped):
        rest = max(unshipped + (labelled if _is_count(labelled) else len(labels)), len(labels))
        if 0 < rest < packages:
            return packages - rest, packages
        if rest == 0:
            return None                         # every package left
    return (len(out), len(out) + len(labels)) if labels else None


def _is_count(value) -> bool:
    """A number of packages as an answer may give one (``SAMPLE_PACKAGES_MAX`` at most)."""
    return isinstance(value, int) and not isinstance(value, bool) and 0 <= value <= SAMPLE_PACKAGES_MAX


def checked_items(value) -> Optional[list]:
    """An answer's ``items`` (``sample_items``) as the bot keeps them: each with a count of 1 or more, its sent and
    signed counts within it (None when not given), its words one short line; None when there are none, too many, or
    one does not fit (a hat is never told by part of an order's items)."""
    if not isinstance(value, list) or not value or len(value) > SAMPLE_ITEMS_MAX:
        return None
    out = []
    for item in value:
        if not isinstance(item, dict):
            return None
        count = _item_count(item.get("count"))
        sent, signed = _item_count(item.get("sent")), _item_count(item.get("signed"))
        if not count or (sent is not None and sent > count) or (signed is not None and signed > count):
            return None
        code = str(item.get("code") or "").strip()
        status = str(item.get("status") or "").strip().upper()
        out.append({"code": code if _ITEM_CODE.match(code) else "", "name": _item_words(item.get("name")),
                    "sku": _item_words(item.get("sku")), "count": count, "sent": sent, "signed": signed,
                    "status": status if _SAMPLE_STATUS.match(status) else ""})
    return out


def samples_argv(cfg: dict, order_nos: list) -> list:
    """One read of `jst samples`: these order numbers (no --raw: no receiver), the sub-account checked (79)."""
    who = [f"--expect-uid={cfg['jst_expect_uid']}"] if cfg.get("jst_expect_uid") else []
    return [cfg["node"], CLI_FILES["jst"], "samples", "--order-no=" + ",".join(order_nos),
            f"--page-size={SAMPLES_PAGE}", *who]


def samples_mine_argv(cfg: dict) -> list:
    """One read of `jst samples --mine`: the newest orders of the logged-in sub-account that wait to be sent, were sent
    or were signed for (no --raw: no receiver; no uid, no staff names), the sub-account checked (79)."""
    who = [f"--expect-uid={cfg['jst_expect_uid']}"] if cfg.get("jst_expect_uid") else []
    return [cfg["node"], CLI_FILES["jst"], "samples", "--mine", "--status=" + ",".join(SAMPLES_MINE_STATUSES),
            f"--page-size={SAMPLES_MINE_PAGE}", *who]


def _sample_daren(daren, platform="") -> dict:
    """Whose order it is, as the bot matches her: her platform (DY / XHS / KS / WXSPH), her account as 聚水潭 gives
    it (抖音号 / 小红书号, ``creator_account_ok``) and her nickname (control characters out, one line, clipped); an
    empty string for one that does not fit.  ``platform``: the order's own, when her entry has none."""
    d = daren if isinstance(daren, dict) else {}
    where = str(d.get("platform") or platform or "").strip().upper()
    account = d["platformNo"] if "platformNo" in d else d.get("platform_no")      # the CLI's key, or the answer's
    account = str(account if isinstance(account, (str, int)) and not isinstance(account, bool) else "").strip()
    nick = d["nickName"] if "nickName" in d else d.get("nickname")
    nick = _CONTROL.sub("", str(nick if isinstance(nick, (str, int)) and not isinstance(nick, bool) else ""))
    return {"platform": where if where in SAMPLE_PLATFORMS else "",
            "platform_no": account if creator_account_ok(account) else "",
            "nickname": _clip(nick, SAMPLE_NICK_CHARS)}


def mine_sample_info(row, items: bool = False) -> Optional[dict]:
    """One of our orders for ``mine``: ``sample_info`` (``items``: with its items and ERP orders, PRM_SHIP_EACH_PACKAGE)
    and when it was made (``applied_at``) and whose it is (``daren``, ``_sample_daren``); None for a row without an
    order number."""
    info = sample_info(row, items)
    if info is None:
        return None
    info["applied_at"] = jst_time(row.get("applyTime"))
    info["daren"] = _sample_daren(row.get("daren"), row.get("platform") or "")
    return info


def _samples_mine(cfg: dict, out: dict, asked: set, heartbeat=None, items: bool = False) -> None:
    """``mine`` of a sample-status answer: one `jst samples --mine` (``samples_mine_argv``), the orders it gives that
    were not asked about (``mine_sample_info``, at most MAX_MINE_ORDERS), or None and why (``mine_stopped``).  A CLI
    from before --mine answers a usage error (exit 2): ``unavailable``; the asked orders' answer stands either way."""
    run = run_cli(samples_mine_argv(cfg), cfg["dirs"]["jst"], timeout=cfg.get("preview_timeout_sec",
                                                                             PREVIEW_TIMEOUT_SEC),
                  env=cli_env(cfg), heartbeat=heartbeat, interruptible=True)
    out["calls"] += 1
    data = parse_json(run.stdout)
    if (run.exit_code != 0 or run.error or run.stopped or not isinstance(data, dict)
            or not isinstance(data.get("rows"), list)):
        if run.stopped == "cancelled":
            verdict = "cancelled"
        elif run.exit_code == 2:
            verdict = "unavailable"
        else:
            verdict = _EXIT_VERDICT.get(run.exit_code) or "error"
        failed = run.exit_code or run.error or run.stopped
        message = ("这台 Mac 的聚水潭命令行太旧，没有 samples --mine（要更新 jushuitan-engineering）"
                   if verdict == "unavailable" else _exit_problem(run) if failed else "命令没有输出寄样单列表")
        out["mine"] = None
        out["mine_stopped"] = {"verdict": verdict, "exit_code": run.exit_code, "message": message}
        return
    mine: dict = {}
    for row in data["rows"]:
        info = mine_sample_info(row, items)
        if info is None or info["order_no"] in asked or info["order_no"] in mine:
            continue
        mine[info.pop("order_no")] = info
        if len(mine) >= MAX_MINE_ORDERS:
            break
    out["mine"], out["mine_stopped"] = mine, None


def sample_result(asked: list, **fields) -> dict:
    """The answer of a sample-status job as the worker hands it back (the bot reads it with check_sample_result):
    ``orders`` {order number: ``sample_info``}, ``missing`` (asked, not in 聚水潭's answer), ``not_asked`` (left
    when it stopped), ``stopped`` (None, or why: ``{"verdict", "exit_code", "message"}``), ``calls``."""
    out = {"version": 1, "op": "sample_status", "orders": {}, "missing": [], "not_asked": [], "stopped": None,
           "calls": 0, "asked": len(asked), "checked_at": time.time()}
    out.update(fields)
    return out


def sample_statuses(cfg: dict, order_nos, *, heartbeat=None, sleep: Optional[Callable[[float], None]] = None,
                    gap: Optional[float] = None, mine: bool = False, items: bool = False) -> dict:
    """Where these sample orders stand in 聚水潭 (``sample_result``): `jst samples --order-no=…` (read-only, no
    receiver) for ``SAMPLES_BATCH`` of them at a time, ``gap`` seconds (``SAMPLES_GAP_SEC``) between two calls, each
    call interrupted when the job is cancelled (``heartbeat``).  A call that ends in 77 (login), 76 (risk), 79
    (another sub-account), 2 or any other failure stops it there, as it is: ``stopped`` says why, the orders not
    asked yet are ``not_asked``; nothing is tried again (the bot asks again in its next round).  ``mine``: then one
    read more, our hand-made orders (``_samples_mine``: ``mine`` / ``mine_stopped``; not read when the asked ones
    stopped: ``mine_stopped`` is that stop).  ``items`` (PRM_SHIP_EACH_PACKAGE, ``meta.items``): every order with its
    items and ERP orders (``sample_info``)."""
    sleep = sleep or time.sleep
    gap = SAMPLES_GAP_SEC if gap is None else gap
    asked = list(dict.fromkeys(str(n).strip() for n in order_nos or [] if _ORDER_NO.match(str(n).strip())))
    asked = asked[:MAX_SAMPLE_ORDERS]
    out = sample_result(asked)
    if "jst" not in cfg.get("dirs", {}):
        out["stopped"] = {"verdict": "unavailable", "exit_code": None,
                          "message": cfg.get("missing", {}).get("jst")
                          or "这台 Mac 的 config.json 里没有配置聚水潭的命令行项目（platforms.jst）"}
        out["not_asked"] = asked
        if mine:
            out["mine"], out["mine_stopped"] = None, dict(out["stopped"])
        return out
    batches = [asked[i:i + SAMPLES_BATCH] for i in range(0, len(asked), SAMPLES_BATCH)]
    for n, batch in enumerate(batches):
        if n:
            sleep(gap)
        run = run_cli(samples_argv(cfg, batch), cfg["dirs"]["jst"], timeout=cfg.get("preview_timeout_sec",
                                                                                    PREVIEW_TIMEOUT_SEC),
                      env=cli_env(cfg), heartbeat=heartbeat, interruptible=True)
        out["calls"] += 1
        data = parse_json(run.stdout)
        if (run.exit_code != 0 or run.error or run.stopped or not isinstance(data, dict)
                or not isinstance(data.get("rows"), list)):
            if run.stopped == "cancelled":
                verdict = "cancelled"
            else:
                verdict = _EXIT_VERDICT.get(run.exit_code) or ("invalid" if run.exit_code == 2 else "error")
            failed = run.exit_code or run.error or run.stopped
            out["stopped"] = {"verdict": verdict, "exit_code": run.exit_code,
                              "message": _exit_problem(run) if failed else "命令没有输出寄样单列表"}
            out["not_asked"] = [no for rest in batches[n:] for no in rest]
            break
        for row in data["rows"]:
            info = sample_info(row, items)
            if info is not None and info["order_no"] in batch:
                out["orders"][info.pop("order_no")] = info
        out["missing"] += [no for no in batch if no not in out["orders"]]
    if mine:
        if out["stopped"] is not None:
            out["mine"], out["mine_stopped"] = None, dict(out["stopped"])
        else:
            if out["calls"]:
                sleep(gap)
            _samples_mine(cfg, out, set(asked), heartbeat, items)
    out["checked_at"] = time.time()
    return out


def check_sample_result(value, asked=None) -> dict:
    """The Mac's answer to a sample-status job, checked and cut to what the bot uses (``ActionError`` when it is
    none): only order numbers it asked about (``asked``), statuses as words, waybills as deals.py takes them, each
    once, times as numbers (a ship's ``sent_at`` kept only when the answer gave one, null too: ``ship_out``), reasons
    short, ``packages`` / ``unshipped`` / ``labelled`` as counts (None all three, from an old worker or when they make
    no sense: the order is taken by its waybills alone, ``sample_split``; ``labelled`` None alone, from a worker before
    2026-11-28: its waybills only printed are counted instead); ``stopped`` with a known verdict (else ``error``).
    PRM_SHIP_EACH_PACKAGE (2026-12-01): an order's ``items`` (``checked_items``) and a waybill's ``erp`` are kept only
    when the answer has them (the job asked: ``meta.items``); an answer without them comes out as before."""
    if not isinstance(value, dict) or value.get("op") != "sample_status":
        raise _err("bad_result", "寄样单状态的结果格式不对")
    wanted = None if asked is None else {str(n) for n in asked}

    def fits(number) -> bool:
        return isinstance(number, str) and bool(_ORDER_NO.match(number)) and (wanted is None or number in wanted)

    def when(v) -> Optional[float]:
        ok = isinstance(v, (int, float)) and not isinstance(v, bool) and 1e9 <= v < 4.1e9
        return float(v) if ok else None

    def entry(info: dict) -> dict:
        status = str(info.get("status") or "").strip().upper()
        ships = []
        for ship in info.get("ships") if isinstance(info.get("ships"), list) else []:
            waybill = str(ship.get("waybill") or "").strip() if isinstance(ship, dict) else ""
            if not _WAYBILL.match(waybill) or any(s["waybill"] == waybill for s in ships):
                continue
            kept = {"carrier": _carrier(ship.get("carrier")), "waybill": waybill}
            if "sent_at" in ship:                      # (2026-11-28: None = only its label printed, ``ship_out``)
                kept["sent_at"] = when(ship.get("sent_at"))
            if isinstance(ship.get("erp"), list):      # (PRM_SHIP_EACH_PACKAGE: its ERP orders, when the job asked)
                kept["erp"] = [str(e) for e in ship["erp"] if isinstance(e, str) and _ERP_NO.match(e)][:SAMPLE_ERPS_MAX]
            ships.append(kept)
        packages, unshipped, labelled = info.get("packages"), info.get("unshipped"), info.get("labelled")
        if not (_is_count(packages) and _is_count(unshipped) and unshipped <= packages):
            packages = unshipped = labelled = None     # an old worker (or nonsense): the order goes by its waybills
        elif not (_is_count(labelled) and unshipped + labelled <= packages):
            labelled = None                            # (a worker from before 2026-11-28: ``sample_split`` counts)
        each = "items" in info                         # (PRM_SHIP_EACH_PACKAGE's answer: up to MAX_SAMPLE_SHIPS_EACH)
        out = {"status": status if _SAMPLE_STATUS.match(status) else "",
               "ships": ships[:MAX_SAMPLE_SHIPS_EACH if each else MAX_SAMPLE_SHIPS],
               "packages": packages, "unshipped": unshipped, "labelled": labelled,
               "sent_at": when(info.get("sent_at")), "signed_at": when(info.get("signed_at")),
               "reason": _clip(info.get("reason") or "", SAMPLE_REASON_CHARS)}
        if each:                                       # (PRM_SHIP_EACH_PACKAGE: the job asked; None: not all listed)
            out["items"] = checked_items(info["items"])
            cut = info.get("ships_cut")
            out["ships_cut"] = cut + max(0, len(ships) - MAX_SAMPLE_SHIPS_EACH) if _is_count(cut) else max(
                0, len(ships) - MAX_SAMPLE_SHIPS_EACH)
        return out

    def stop(value) -> Optional[dict]:
        if not isinstance(value, dict):
            return None
        code = value.get("exit_code")
        return {"verdict": value.get("verdict") if value.get("verdict") in SAMPLE_STOPS else "error",
                "exit_code": code if _is_int(code) else None, "message": _clip(value.get("message") or "", 300)}

    orders = {}
    for number, info in (value.get("orders") if isinstance(value.get("orders"), dict) else {}).items():
        if not fits(number) or not isinstance(info, dict):
            continue
        orders[number] = entry(info)
    stopped = stop(value.get("stopped"))
    # our hand-made orders (``mine``): None when the worker gave none (an old one, or it could not read them:
    # ``mine_stopped`` says why); never an order the bot asked about
    mine = None
    if isinstance(value.get("mine"), dict):
        mine = {}
        for number, info in value["mine"].items():
            if not (isinstance(number, str) and _ORDER_NO.match(number)) or not isinstance(info, dict):
                continue
            if (wanted is not None and number in wanted) or number in orders:
                continue
            mine[number] = {**entry(info), "applied_at": when(info.get("applied_at")),
                            "daren": _sample_daren(info.get("daren"))}
            if len(mine) >= MAX_MINE_ORDERS:
                break

    def listed(key: str) -> list:
        items = value.get(key) if isinstance(value.get(key), list) else []
        return [n for n in dict.fromkeys(i for i in items if isinstance(i, str)) if fits(n) and n not in orders]

    return {"version": 1, "op": "sample_status", "orders": orders, "missing": listed("missing"),
            "not_asked": listed("not_asked"), "stopped": stopped, "checked_at": when(value.get("checked_at")),
            "mine": mine, "mine_stopped": None if mine is not None else stop(value.get("mine_stopped"))}


# ── 达人档位 (`jst lookup`, read-only; the bot's PRM_SAMPLE_SITE_TIERS, 2026-11-18) ──
# A 选款链接's limit follows the creator's 档位 (src/influencer/tiers.py: 抖音 by the lower end of her 30-day sales,
# 小红书 by her live average).  A bot whose 达人名单 does not look them up itself (the co-pilot: only the Mac's edge
# list does, src/influencer/prm_bridge.py) asks the worker for one account at a time (op "tier_lookup": her platform
# and account number, nothing else); the worker runs this without the model, under the CLI lock.  The answer has only
# what ``tiers.tier_of`` reads (the two sales bands), never her name, contact or anything else 聚水潭 shows of her.

LOOKUP_OP = "tier_lookup"
LOOKUP_PLATFORMS = ("DY", "XHS")
LOOKUP_BANDS = ("sales30d", "liveAvg")     # tiers.tier_of: DY reads sales30d, XHS liveAvg
LOOKUP_STOPS = ("login", "wall", "wrong_account", "invalid", "unavailable", "busy", "cancelled", "error")
LOOKUP_LABEL_CHARS = 40


def lookup_argv(cfg: dict, platform: str, account: str) -> list:
    """One read of `jst lookup` (the 达人广场's entry of one 抖音号 / 小红书号), the sub-account checked (79)."""
    who = [f"--expect-uid={cfg['jst_expect_uid']}"] if cfg.get("jst_expect_uid") else []
    return [cfg["node"], CLI_FILES["jst"], "lookup", f"--platform={platform}", f"--no={account}", *who]


def lookup_result(platform: str, account: str, **fields) -> dict:
    """The answer of a tier look-up job as the worker hands it back (the bot reads it with ``check_lookup_result``):
    ``found`` (True / False; None when it stopped), the bands ``tiers.tier_of`` reads, ``stopped`` (None, or why:
    ``{"verdict", "exit_code", "message"}``)."""
    out = {"version": 1, "op": LOOKUP_OP, "platform": platform, "account": account, "found": None,
           "sales30d": None, "liveAvg": None, "stopped": None, "checked_at": time.time()}
    out.update(fields)
    return out


def _lookup_band(value) -> Optional[dict]:
    """A sales band as ``tiers.tier_of`` reads it (``available``, ``min``, ``label``), or None."""
    if not isinstance(value, dict):
        return None
    low = value.get("min")
    low = float(low) if isinstance(low, (int, float)) and not isinstance(low, bool) and low >= 0 else None
    return {"available": value.get("available") is True, "min": low,
            "label": _clip(value.get("label") or "", LOOKUP_LABEL_CHARS)}


def daren_lookup(cfg: dict, platform, account, *, heartbeat=None) -> dict:
    """One creator's sales bands in 聚水潭 (``lookup_result``): one `jst lookup` (read-only, interrupted when the job is
    cancelled).  A platform or an account that does not fit runs nothing (``invalid``); 77 (login), 76 (risk),
    79 (another sub-account), 2 (the CLI does not take it) or any other failure go back as they are, in ``stopped``;
    nothing is tried again here (the bot asks again later)."""
    platform = str(platform or "").strip().upper()
    account = str(account or "").strip()
    out = lookup_result(platform, account)
    if platform not in LOOKUP_PLATFORMS or not creator_account_ok(account):
        out["stopped"] = {"verdict": "invalid", "exit_code": None, "message": "要查的平台或号码不对"}
        return out
    if "jst" not in cfg.get("dirs", {}):
        out["stopped"] = {"verdict": "unavailable", "exit_code": None,
                          "message": cfg.get("missing", {}).get("jst")
                          or "这台电脑的 config.json 里没有配置聚水潭的命令行项目（platforms.jst）"}
        return out
    run = run_cli(lookup_argv(cfg, platform, account), cfg["dirs"]["jst"],
                  timeout=cfg.get("preview_timeout_sec", PREVIEW_TIMEOUT_SEC), env=cli_env(cfg), heartbeat=heartbeat,
                  interruptible=True)
    data = parse_json(run.stdout)
    if run.exit_code != 0 or run.error or run.stopped or not isinstance(data, dict) or "found" not in data:
        if run.stopped == "cancelled":
            verdict = "cancelled"
        else:
            verdict = _EXIT_VERDICT.get(run.exit_code) or ("invalid" if run.exit_code == 2 else "error")
        failed = run.exit_code or run.error or run.stopped
        out["stopped"] = {"verdict": verdict, "exit_code": run.exit_code,
                          "message": _exit_problem(run) if failed else "命令没有输出达人的数据"}
        return out
    daren = data.get("daren") if data.get("found") is True and isinstance(data.get("daren"), dict) else None
    out["found"] = daren is not None
    for key in LOOKUP_BANDS:
        out[key] = _lookup_band(daren.get(key)) if daren is not None else None
    out["checked_at"] = time.time()
    return out


def check_lookup_result(value, platform: str, account: str) -> dict:
    """The worker's answer to a tier look-up job, checked and cut to what the bot uses (``ActionError`` when it is
    none, or of another platform or account than the job asked about)."""
    if not isinstance(value, dict) or value.get("op") != LOOKUP_OP:
        raise _err("bad_result", "查档位的结果格式不对")
    if (str(value.get("platform") or "") != platform
            or str(value.get("account") or "").strip().lower() != str(account).strip().lower()):
        raise _err("bad_result", "查档位的结果不是这个号码的")
    stopped = None
    if isinstance(value.get("stopped"), dict):
        code = value["stopped"].get("exit_code")
        stopped = {"verdict": value["stopped"].get("verdict") if value["stopped"].get("verdict") in LOOKUP_STOPS
                   else "error", "exit_code": code if _is_int(code) else None,
                   "message": _clip(value["stopped"].get("message") or "", 300)}
    found = value.get("found") if isinstance(value.get("found"), bool) and stopped is None else None
    out = {"version": 1, "op": LOOKUP_OP, "platform": platform, "account": account, "found": found,
           "stopped": stopped}
    for key in LOOKUP_BANDS:
        out[key] = _lookup_band(value.get(key)) if found else None
    if stopped is None and found is None:
        out["stopped"] = {"verdict": "error", "exit_code": None, "message": "查档位的结果没说查到没有"}
    return out


# ── 达人的平台号 (`jst find --query`, read-only; the bot's PRM_ACCOUNT_FIND, 2026-11-26) ──
# A sample order, a 口令, a 专属佣金 all need her 小红书号 / 抖音号 (and UID); nothing in the bot ever obtained it.  For a
# creator it drafts for whose account it does not know, the bot asks the worker to search 聚水潭's 达人广场 by the name she
# goes by (op "account_find": the names or numbers to search and the platforms, nothing else of her); the worker runs
# this without the model, each search one `jst find --platform=… --query=…` (one page: 20 rows, the platform's fuzzy
# match; read-only, ``--expect-uid``) under the platform CLI lock, FIND_GAP_SEC between two (the CLI's requests are rate
# limited), and keeps only the rows whose nickname EQUALS the name (``find_key``: case, full / half width, white space,
# a leading 「抖音-」-style prefix aside; never a part of it), or whose number / UID is the one she typed.  At most
# FIND_MAX a search, of each only what the admin's question shows (``find_candidate``).  The CLI's projection of a row
# (jushuitan-engineering src/daren.mjs ``projectDaren``) is one for both platforms: ``platformNo``, ``uid`` (its
# ``referrerId``, may be null), ``nickName``, ``fansNum``, ``level``, ``sales30d`` (抖音) / ``liveAvg`` (小红书) bands,
# ``added``; a row of another shape (no number of the shape 聚水潭 takes, no nickname) is never a candidate.

FIND_OP = "account_find"
FIND_PLATFORMS = ("XHS", "DY")
FIND_BY = ("name", "no", "uid")     # a search's query: the name she goes by, a 小红书号 / 抖音号 she typed, an 抖音 UID
FIND_MAX = 3                        # candidates kept of a search (exact matches only)
FIND_SEARCHES = 4                   # searches of one job at most
FIND_GAP_SEC = 5.0                  # between two `jst find` runs (its own pages wait 4 s: "请求太频繁" otherwise)
FIND_QUERY_CHARS = 40
FIND_NAME_CHARS = 40
# a stop that holds for every search (the rest of the job is not run): 77, 76, 79, no 聚水潭 CLI, the lock not had, a cancel
FIND_HALTS = ("login", "wall", "wrong_account", "unavailable", "busy", "cancelled")
FIND_BANDS = {"DY": ("sales30d", "近 30 天销售额"), "XHS": ("liveAvg", "直播场均")}
# A leading 「抖音-」 / 「小红书：」 / 「dy_」 (the remark 加百应达人微信 gives a friend, 「抖音-<昵称>」): not part of her name
_FIND_PREFIX = re.compile(r"^(?:抖音|小红书|红书|快手|视频号|douyin|dy|xhs)\s*[-_—–~:·•|/]+\s*", re.IGNORECASE)
_FIND_UID = re.compile(r"^[0-9A-Za-z_-]{4,64}$")


def find_key(text) -> str:
    """A name as two are compared (``find_matches``): NFKC (full-width letters, digits and signs as half-width), a leading
    「抖音-」-style prefix taken off, no white space nor invisible format character, case folded.  "" for nothing left."""
    text = unicodedata.normalize("NFKC", str(text or "")).strip()
    text = _FIND_PREFIX.sub("", text, count=1)
    return "".join(ch for ch in text if not ch.isspace() and unicodedata.category(ch) != "Cf").casefold()


def find_query(text) -> str:
    """What a search by name sends as ``--query``: the name with its leading 「抖音-」-style prefix off and its white space
    collapsed (as written otherwise: the platform matches loosely), at most FIND_QUERY_CHARS; "" when no name of two
    characters or more is left, or it has a control character."""
    text = " ".join(unicodedata.normalize("NFKC", str(text or "")).split())
    text = _FIND_PREFIX.sub("", text, count=1).strip()
    if len(find_key(text)) < 2 or _CONTROL.search(text) or len(text) > FIND_QUERY_CHARS:
        return ""
    return text


def find_argv(cfg: dict, platform: str, query: str) -> list:
    """One read of `jst find` (the 达人广场, one page of 20 rows) for ``query``, the sub-account checked (79)."""
    who = [f"--expect-uid={cfg['jst_expect_uid']}"] if cfg.get("jst_expect_uid") else []
    return [cfg["node"], CLI_FILES["jst"], "find", f"--platform={platform}", f"--query={query}", "--page=1", "--pages=1",
            *who]


# 2026-12-07 (the real case: her 抖音 nickname 「<her name>—发劵啦！6号6点降温大上新」, a live's notice hung on her name;
# written 「<her name>」 next to her 抖音号, and searched by that name: neither her number's check nor the search took it): a
# nickname that is the name and then one of these marks and more is that name too (``nickname_fits``); never another
# letter or character right after the name (「小美美」), never a space (「小美 穿搭」: as before), never the name inside
NICK_DECOR = "—–-_|｜丨·•/／(（[【〔「<《~～!！"


def nickname_fits(nickname, name) -> bool:
    """Is ``nickname`` (聚水潭's, a platform's) the name ``name`` written for her: the same (``find_key``), or the name
    followed right away by one of NICK_DECOR and anything (a 抖音 live's notice hung on it)?  A name of 2 characters
    at least."""
    key = find_key(name)
    if len(key) < 2:
        return False
    if find_key(nickname) == key:
        return True
    nick = _FIND_PREFIX.sub("", unicodedata.normalize("NFKC", str(nickname or "")).strip(), count=1)
    said = _FIND_PREFIX.sub("", unicodedata.normalize("NFKC", str(name or "")).strip(), count=1)
    said = "".join(ch for ch in said if not ch.isspace() and unicodedata.category(ch) != "Cf")
    if not said or len(nick) <= len(said) or nick[:len(said)].casefold() != said.casefold():
        return False
    return nick[len(said)] in NICK_DECOR


def find_matches(row, by: str, query: str) -> bool:
    """Is this row of `jst find` the one a search asked for: its nickname is the name (``nickname_fits``: the same, or
    the name with a live's notice hung on it after a mark), or its platform number (any case) / its UID IS the one she
    typed?  Never another name the name is part of."""
    if not isinstance(row, dict):
        return False
    if by == "name":
        return nickname_fits(row.get("nickName", row.get("nickname")), query)
    if by == "no":
        number = str(row.get("platformNo", row.get("account")) or "").strip()
        return bool(number) and number.casefold() == str(query or "").strip().casefold()
    if by == "uid":
        uid = str(row.get("uid") or "").strip()
        return bool(uid) and uid == str(query or "").strip()
    return False


def _whole(value) -> Optional[int]:
    if isinstance(value, bool):
        return None
    if isinstance(value, (int, float)) and value >= 0 and value == value:
        return int(value)
    return None


def find_candidate(row: dict, platform: str) -> Optional[dict]:
    """What the bot is told of a matching row: ``{"platform", "account", "uid", "nickname", "fans", "level", "band",
    "added"}`` (``band``: the 抖音 30-day sales' / the 小红书 live average's label, as 聚水潭 shows it; ``added``: already
    in 我的达人, None when the row does not say), or None for a row with no number of the shape 聚水潭 takes or no
    nickname.  Nothing else of the row (its region, fans' portrait, goods, contact) ever leaves the worker."""
    account = str(row.get("platformNo", row.get("account")) or "").strip()
    nickname = _clip(_CONTROL.sub(" ", str(row.get("nickName", row.get("nickname")) or "")), FIND_NAME_CHARS)
    if not creator_account_ok(account) or not nickname:
        return None
    uid = str(row.get("uid") or "").strip()
    key, _ = FIND_BANDS.get(platform, ("", ""))
    band = row.get(key) if key and key in row else row.get("band")     # (a row of the CLI's; a candidate checked again)
    label = band.get("label") if isinstance(band, dict) else band if isinstance(band, str) else ""
    added = row.get("added")
    return {"platform": platform, "account": account, "uid": uid if _FIND_UID.match(uid) else "", "nickname": nickname,
            "fans": _whole(row.get("fansNum", row.get("fans"))), "level": _whole(row.get("level")),
            "band": _clip(label or "", LOOKUP_LABEL_CHARS), "added": added if isinstance(added, bool) else None}


def find_searches(value) -> list:
    """The searches of a job (``meta.searches``), each ``{"platform", "query", "by"}`` of the shapes taken, at most
    FIND_SEARCHES; anything else left out."""
    out = []
    for s in value if isinstance(value, list) else []:
        if not isinstance(s, dict):
            continue
        platform, by = str(s.get("platform") or "").strip().upper(), str(s.get("by") or "")
        query = str(s.get("query") or "").strip()
        if platform not in FIND_PLATFORMS or by not in FIND_BY or not query or len(query) > FIND_QUERY_CHARS:
            continue
        if _CONTROL.search(query) or (by == "name" and not find_query(query)) or (
                by != "name" and not creator_account_ok(query)):
            continue
        if {"platform": platform, "query": query, "by": by} not in out:
            out.append({"platform": platform, "query": query, "by": by})
    return out[:FIND_SEARCHES]


def find_one(cfg: dict, search: dict, *, heartbeat=None) -> dict:
    """One search (``find_searches``' shape): ``{**search, "candidates": [...], "rows": how many rows came,
    "stopped": None | {"verdict", "exit_code", "message"}}``.  One `jst find` (read-only, interrupted when the job is
    cancelled); 77 / 76 / 79 / 2 / any failure go back in ``stopped`` as they are; nothing is tried again here."""
    out = {**search, "candidates": [], "rows": 0, "stopped": None}
    if "jst" not in cfg.get("dirs", {}):
        out["stopped"] = {"verdict": "unavailable", "exit_code": None,
                          "message": cfg.get("missing", {}).get("jst")
                          or "这台电脑的 config.json 里没有配置聚水潭的命令行项目（platforms.jst）"}
        return out
    run = run_cli(find_argv(cfg, search["platform"], search["query"]), cfg["dirs"]["jst"],
                  timeout=cfg.get("preview_timeout_sec", PREVIEW_TIMEOUT_SEC), env=cli_env(cfg), heartbeat=heartbeat,
                  interruptible=True)
    data = parse_json(run.stdout)
    rows = data.get("rows") if isinstance(data, dict) else None
    if run.exit_code != 0 or run.error or run.stopped or not isinstance(rows, list):
        if run.stopped == "cancelled":
            verdict = "cancelled"
        else:
            verdict = _EXIT_VERDICT.get(run.exit_code) or ("invalid" if run.exit_code == 2 else "error")
        failed = run.exit_code or run.error or run.stopped
        out["stopped"] = {"verdict": verdict, "exit_code": run.exit_code,
                          "message": _exit_problem(run) if failed else "命令没有输出达人列表"}
        return out
    if not rows and data.get("stopped"):              # (the page itself rate limited: the CLI's own words)
        out["stopped"] = {"verdict": "wall", "exit_code": 0, "message": _clip(data["stopped"], 300)}
        return out
    out["rows"] = len(rows)
    for row in rows:
        if find_matches(row, search["by"], search["query"]):
            candidate = find_candidate(row, search["platform"])
            if candidate is not None and all(c["account"].casefold() != candidate["account"].casefold()
                                             for c in out["candidates"]):
                out["candidates"].append(candidate)
        if len(out["candidates"]) >= FIND_MAX:
            break
    return out


def daren_find(cfg: dict, searches, *, heartbeat=None, hold=None, sleep=time.sleep) -> dict:
    """The answer of an account-find job (the bot reads it with ``check_find_result``): each search of ``searches``
    (``find_searches``) by ``find_one``, each under ``hold()`` (the worker's platform CLI lock; a TimeoutError or a
    Cancelled from it is that search's ``busy`` / ``cancelled``), FIND_GAP_SEC between two runs, outside the lock.  A
    stop that holds for all (FIND_HALTS) leaves the rest not run: each says so in its ``stopped``."""
    searches = find_searches(searches)
    results, halted = [], None
    for n, search in enumerate(searches):
        if halted is not None:
            results.append({**search, "candidates": [], "rows": 0,
                            "stopped": {**halted, "message": "前一个查询停下了，这个没有查：" + halted["message"]}})
            continue
        if n:
            sleep(FIND_GAP_SEC)
        try:
            if hold is None:
                result = find_one(cfg, search, heartbeat=heartbeat)
            else:
                with hold():
                    result = find_one(cfg, search, heartbeat=heartbeat)
        except (TimeoutError, Cancelled) as e:
            result = {**search, "candidates": [], "rows": 0,
                      "stopped": {"verdict": "cancelled" if isinstance(e, Cancelled) else "busy", "exit_code": None,
                                  "message": _clip(str(e) or type(e).__name__, 300)}}
        results.append(result)
        stopped = result.get("stopped")
        if stopped and stopped.get("verdict") in FIND_HALTS:
            halted = {"verdict": stopped["verdict"], "exit_code": stopped.get("exit_code"),
                      "message": _clip(stopped.get("message") or "", 200)}
    return {"version": 1, "op": FIND_OP, "searches": results, "checked_at": time.time()}


def check_find_result(value, searches) -> dict:
    """The worker's answer to an account-find job, checked against the searches the job asked for (``ActionError`` when
    it is none, or answers other searches): each search's candidates again only the exact matches (``find_matches`` on
    what came back), of ``find_candidate``'s shape, at most FIND_MAX; a stop's verdict one of LOOKUP_STOPS (else
    "error").  A search the answer does not have is ``stopped`` "error"."""
    asked = find_searches(searches)
    if not isinstance(value, dict) or value.get("op") != FIND_OP or not isinstance(value.get("searches"), list):
        raise _err("bad_result", "找平台号的结果格式不对")
    given = [s for s in value["searches"] if isinstance(s, dict)]
    out = []
    for search in asked:
        same = [g for g in given if str(g.get("platform") or "") == search["platform"]
                and str(g.get("by") or "") == search["by"] and str(g.get("query") or "") == search["query"]]
        if not same:
            out.append({**search, "candidates": [], "rows": 0,
                        "stopped": {"verdict": "error", "exit_code": None, "message": "结果里没有这个查询"}})
            continue
        got = same[0]
        stopped = None
        if isinstance(got.get("stopped"), dict):
            code = got["stopped"].get("exit_code")
            stopped = {"verdict": got["stopped"].get("verdict") if got["stopped"].get("verdict") in LOOKUP_STOPS
                       else "error", "exit_code": code if _is_int(code) else None,
                       "message": _clip(got["stopped"].get("message") or "", 300)}
        candidates = []
        for c in got.get("candidates") if isinstance(got.get("candidates"), list) and stopped is None else []:
            if not isinstance(c, dict) or not find_matches(c, search["by"], search["query"]):
                continue
            clean = find_candidate(c, search["platform"])
            if clean is not None and all(x["account"].casefold() != clean["account"].casefold() for x in candidates):
                candidates.append(clean)
        out.append({**search, "candidates": candidates[:FIND_MAX], "rows": _whole(got.get("rows")) or 0,
                    "stopped": stopped})
    return {"version": 1, "op": FIND_OP, "searches": out}


# ── 抖音百应私信 (精选联盟 IM; `dy buyin im-inbox`, read-only; the bot's PRM_BUYIN_SYNC_MIN) ──
# Creators invited by 邀约带货 may answer in 百应's own private messages, not in WeChat.  The bot asks now and then
# (op "buyin_inbox"); the worker runs this without the model, under the CLI lock.  The command is douyin-engineering's
# `buyin im-inbox` (its branch im-inbox, 2026-10-29): it reads the 「精选联盟私信」 page the operator keeps open in the
# Mac's debug Chrome (never opens, reloads or clicks it); the contract is in tools/claude_relay/README.md
# (「百应私信」).  A CLI from before it answers a usage error (exit 2, "[USAGE] unknown command") and the round is
# ``unavailable``.  It never runs with --execute; nothing is sent to 百应 from here (an operator copies a draft and
# sends it in 百应 by hand).
#
# The page knows a creator by her 百应 id (``buyinId``, the page's outerId), never by her 抖音号 or 抖音 UID: the
# worker finds her 抖音号 in the batch invite tool's ledger when our invite card is in the conversation
# (``invite_match``).  A creator's contact card (kind "contact") comes with her WeChat id / phone in full: the
# shop's own contact is taken out here (``im_strip_own``) and the bot masks the rest before anything is kept.

IM_COMMAND = ("buyin", "im-inbox")
IM_STOPS = ("login", "wall", "wrong_account", "invalid", "unavailable", "busy", "cancelled", "error")
IM_FROM = ("creator", "shop")
IM_KINDS = ("text", "card", "contact", "other")
IM_CONTACT_CHARS = 64        # a contact card's WeChat id or phone
# Why a contact card has no values: the CLI's own reasons, and this module's ("own": only the shop's own contact,
# taken out; "unknown": nothing usable came).
IM_CONTACT_WHY = ("older", "not-answered", "read-failed", "no-card-id", "own", "unknown")
IM_CONTACT_TEXT = "[联系方式卡片]"   # a contact card's text as the bot takes it (the CLI's own may hold the numbers)
INVITE_CARD = "alliance_invite_card"   # ``card`` of our 邀约带货 card in a conversation (its text is the invite)
# invite_match: a card and a ledger ``result`` this far apart at most (measured 2026-10-29: the card's time is
# 3.4–4.3 s after the result's; five cards of the same text went out under 3 minutes apart, so 180 s would pair
# them wrongly, 60 s does not), and this much of the plan's invite text the card must hold.
INVITE_MATCH_SEC = 60
INVITE_MATCH_CHARS = 30
# invite_match: an attempt of ours with no result (a run cut off, or still going) may have sent its card up to this long
# after the attempt was written, so no card of that span is called somebody else's (``other_invite``, 2026-10-30).
INVITE_OPEN_ATTEMPT_SEC = 600
IM_LIMIT = 50                # conversations one call asks for (--limit)
IM_MESSAGES = 50             # messages of one conversation kept (the newest)
IM_TEXT_CHARS = 1000         # one message's text
IM_NAME_CHARS = 40           # a creator's nickname
IM_CURSOR_CHARS = 4000       # the CLI's cursor (opaque JSON) as the bot keeps it
_IM_ID = re.compile(r"^[0-9A-Za-z_:.@=+/-]{1,128}$")        # a conversation's or message's id as the CLI gives it
_IM_TEXT_CONTROL = re.compile(r"[\x00-\x08\x0b-\x1f\x7f]")    # control characters but the line break
_IM_CARD = re.compile(r"^[a-z_]{1,40}$")                     # a card's type (alliance_invite_card, goods_card …)
_IM_BUYIN_ID = re.compile(r"^\d{1,30}$")                      # a creator's 百应 id (the page's outerId)
_IM_PRODUCT = re.compile(r"^\d{1,30}$")                       # a product id an invite named
_INVITE_PLAN_ID = re.compile(r"^[A-Za-z0-9_-]{1,40}$")         # the invite tool's plan id (P<date>-<time>-<4 hex>)


def _im_text(value, limit: int) -> str:
    return _IM_TEXT_CONTROL.sub("", str(value if value is not None else "")).strip()[:limit]


def im_cursor(value):
    """The CLI's cursor as the bot keeps it and hands back (``--after``): any JSON up to ``IM_CURSOR_CHARS`` when
    written out, else None (the next call starts from the CLI's own default; the bot knows the messages it had)."""
    if value is None or value == "":
        return None
    try:
        text = json.dumps(value, ensure_ascii=False, separators=(",", ":"))
    except (TypeError, ValueError):
        return None
    return value if len(text) <= IM_CURSOR_CHARS and not _CONTROL.search(text) else None


def _im_word(value, limit: int) -> str:
    """A short one-line text of a ledger or an invite (anything but a text or a number: "")."""
    if isinstance(value, bool) or not isinstance(value, (str, int, float)):
        return ""
    return " ".join(_CONTROL.sub(" ", str(value)).split())[:limit]


def im_contact(value) -> dict:
    """A contact card's values as the bot takes them: ``{"wechat"?, "phone"?}`` (stripped, one line, at most
    ``IM_CONTACT_CHARS``; a longer one is not used), or ``{"unavailable": True, "why"}`` (``IM_CONTACT_WHY``): the
    CLI says so, or nothing usable came ("unknown")."""
    if isinstance(value, dict):
        if value.get("unavailable") is True:
            why = str(value.get("why") or "")
            return {"unavailable": True, "why": why if why in IM_CONTACT_WHY else "unknown"}
        out = {}
        for key in ("wechat", "phone"):
            item = value.get(key)
            text = item.strip() if isinstance(item, str) else ""
            if text and len(text) <= IM_CONTACT_CHARS and not _CONTROL.search(text):
                out[key] = text
        if out:
            return out
    return {"unavailable": True, "why": "unknown"}


def im_invited(value) -> Optional[dict]:
    """Our invite a conversation is (``invite_match`` on the Mac; the bot checks it again): ``{"aweme_id", "invited_at",
    "plan_id", "attempt", "category", "products", "commission_rate"}``, or None (not one, or no 抖音号)."""
    if not isinstance(value, dict):
        return None
    aweme = _im_word(value.get("aweme_id"), 64)
    if not _DOUYIN_ID.match(aweme):
        return None
    products = value.get("products") if isinstance(value.get("products"), list) else []
    rate = value.get("commission_rate")
    return {"aweme_id": aweme, "invited_at": _im_word(value.get("invited_at"), 40),
            "plan_id": _im_word(value.get("plan_id"), 40), "attempt": _im_word(value.get("attempt"), 40),
            "category": _im_word(value.get("category"), 20),
            "products": [p for p in (_im_word(p, 30) for p in products if not isinstance(p, float))
                         if _IM_PRODUCT.match(p)][:10],
            "commission_rate": rate if _is_int(rate) and 0 <= rate <= 80 else None}


def im_message(raw) -> Optional[dict]:
    """One message of a conversation as the bot takes it: ``{"id", "at", "from", "kind", "text"}`` (None without an id
    or a sender the contract names: ``from`` is "creator" or "shop", our side, an operator in 百应).  A card (kind
    "card") also has ``card``, its type (``alliance_invite_card`` is our invite, ``contact_card`` the shop's own
    contact; "" when it is not one); a creator's contact card (kind "contact") has ``contact`` (``im_contact``) and
    ``IM_CONTACT_TEXT`` as its text (the CLI's own text may hold the numbers)."""
    if not isinstance(raw, dict):
        return None
    msg_id = str(raw.get("id") if raw.get("id") is not None else "").strip()
    sender = str(raw.get("from") or "").strip().lower()
    if not _IM_ID.match(msg_id) or sender not in IM_FROM:
        return None
    kind = str(raw.get("kind") or "text").strip().lower()
    kind = kind if kind in IM_KINDS else "other"
    out = {"id": msg_id, "at": jst_time(raw.get("at")), "from": sender, "kind": kind,
           "text": _im_text(raw.get("text"), IM_TEXT_CHARS)}
    if kind == "card":
        card = str(raw.get("card") or "").strip()
        out["card"] = card if _IM_CARD.match(card) else ""
    elif kind == "contact":
        out["text"] = IM_CONTACT_TEXT
        out["contact"] = im_contact(raw.get("contact"))
    return out


def im_conversation(raw) -> Optional[dict]:
    """One conversation as the bot takes it: ``{"conversation_id", "creator": {"uid", "aweme_id", "nickname",
    "buyin_id"}, "messages": [...], "invited"}`` (``im_message``, each id once, oldest first, the newest
    ``IM_MESSAGES``); None without a conversation id.  ``buyin_id`` is the creator's 百应 id (``buyinId``: all the
    page knows of her), ``uid`` her 抖音 UID (digits) and ``aweme_id`` her 抖音号 when anybody knows them (the page
    does not: the worker's ``invite_match`` fills ``aweme_id``), ``nickname`` only with ``--names``; ``invited`` our
    invite this conversation is (``im_invited``) or None; ``other_invite`` true when its invite card is somebody
    else's on this shop (``invite_match``: a colleague's; only ``True`` itself counts)."""
    if not isinstance(raw, dict):
        return None
    cid = str(raw.get("conversationId") or raw.get("conversation_id") or "").strip()
    if not _IM_ID.match(cid):
        return None
    who = raw.get("creator") if isinstance(raw.get("creator"), dict) else {}
    uid = str(who.get("uid") if who.get("uid") is not None else "").strip()
    aweme = str(who.get("awemeId") or who.get("aweme_id") or "").strip()
    buyin = who.get("buyinId") if who.get("buyinId") is not None else who.get("buyin_id")
    buyin = str(buyin if isinstance(buyin, (str, int)) and not isinstance(buyin, bool) else "").strip()
    nickname = " ".join(_im_text(who.get("nickname"), IM_NAME_CHARS * 2).split())[:IM_NAME_CHARS]
    messages, seen = [], set()
    for item in raw.get("messages") if isinstance(raw.get("messages"), list) else []:
        msg = im_message(item)
        if msg is None or msg["id"] in seen:
            continue
        seen.add(msg["id"])
        messages.append(msg)
    messages.sort(key=lambda m: (m["at"] is None, m["at"] or 0))
    return {"conversation_id": cid,
            "creator": {"uid": uid if _DIGITS.match(uid) else "", "aweme_id": aweme if _DOUYIN_ID.match(aweme) else "",
                        "nickname": nickname, "buyin_id": buyin if _IM_BUYIN_ID.match(buyin) else ""},
            "messages": messages[-IM_MESSAGES:], "invited": im_invited(raw.get("invited")),
            "other_invite": raw.get("other_invite") is True}


def im_inbox_argv(cfg: dict, cursor=None, limit: int = IM_LIMIT) -> list:
    """One read of `dy buyin im-inbox` (read-only, never --execute): after the bot's cursor (none the first time),
    at most ``limit`` conversations, the nicknames (``--names``), the shop checked (79) like every dy step."""
    opts = []
    cursor = im_cursor(cursor)
    if cursor is not None:
        opts.append("--after=" + json.dumps(cursor, ensure_ascii=False, separators=(",", ":")))
    opts += [f"--limit={max(1, min(int(limit or IM_LIMIT), IM_LIMIT))}", "--names"]
    if cfg.get("dy_expect_shop_id"):
        opts.append(f"--expect-shop-id={cfg['dy_expect_shop_id']}")
    return [cfg["node"], CLI_FILES["dy"], *IM_COMMAND, *opts]


def im_result(**fields) -> dict:
    """The answer of a 百应 inbox job as the worker hands it back (the bot reads it with ``check_im_result``):
    ``conversations`` (``im_conversation``), ``cursor`` (the CLI's, for the next call; None: keep the last one),
    ``stopped`` (None, or why: ``{"verdict", "exit_code", "message"}``)."""
    out = {"version": 1, "op": "buyin_inbox", "conversations": [], "cursor": None, "stopped": None,
           "checked_at": time.time()}
    out.update(fields)
    return out


def _unknown_command(run: CliRun) -> bool:
    """The CLI does not have the command (douyin-engineering before `buyin im-inbox`: exit 2, "[USAGE] unknown command")."""
    return run.exit_code == 2 and "unknown command" in str(run.stderr or "").lower()


# `buyin im-inbox`'s own failures (exit 1, stderr "[CODE] …"): what the 待审批 page says, and the verdict.  The chat
# page not open and the page's code changed stay so until a person acts: said at once (``unavailable``); the IM
# connection down may come back by itself: a hiccup (``error``, said after a few rounds).
IM_PROBLEMS = {
    "NO_CHAT_TAB": ("unavailable", "Mac 的调试 Chrome 里没开百应「精选联盟私信」页：读私信要它开着（命令不开、不刷新它）"),
    "CHAT_OFFLINE": ("error", "百应聊天页的私信连接断了：请在 Mac 的调试 Chrome 里刷新「精选联盟私信」页"),
    "PAGE_CHANGED": ("unavailable", "百应聊天页的代码变了，读私信的命令要先更新"),
}


def _im_problem(run: CliRun) -> Optional[str]:
    """The im-inbox failure ``run`` is (``IM_PROBLEMS``' key), or None."""
    if run.exit_code != 1:
        return None
    for line in str(run.stderr or "").splitlines():
        m = re.match(r"^\s*\[([A-Z][A-Z_]+)\]", line)
        if m and m.group(1) in IM_PROBLEMS:
            return m.group(1)
    return None


def _same_phone(a: str, b: str) -> bool:
    """Two phone numbers alike but for spaces, dashes and a leading +86."""
    digits = [re.sub(r"\D", "", str(x or "")) for x in (a, b)]
    digits = [d[2:] if len(d) == 13 and d.startswith("86") else d for d in digits]
    return bool(digits[0]) and digits[0] == digits[1]


IM_OWN_WECHAT_TEXT = "（店铺的微信号）"
IM_OWN_PHONE_TEXT = "（店铺的手机号）"


def _own_out_of_text(text: str, wechat: str, phone: str) -> str:
    """``text`` with the shop's own WeChat id (``wechat``, a whole word, case not looked at) and phone (``phone``;
    spaces, dashes and a leading +86 between its digits allowed) replaced by ``IM_OWN_WECHAT_TEXT`` /
    ``IM_OWN_PHONE_TEXT``."""
    out = str(text or "")
    if wechat:
        out = re.sub(r"(?<![A-Za-z0-9_-])" + re.escape(wechat) + r"(?![A-Za-z0-9_-])", IM_OWN_WECHAT_TEXT, out,
                     flags=re.IGNORECASE)
    digits = re.sub(r"\D", "", phone or "")
    digits = digits[2:] if len(digits) == 13 and digits.startswith("86") else digits
    if len(digits) >= 7:
        out = re.sub(r"(?<!\d)(?:\+?86[\s-]?)?" + r"[\s-]?".join(digits) + r"(?!\d)", IM_OWN_PHONE_TEXT, out)
    return out


def im_strip_own(conversations: list, cfg: dict) -> int:
    """Take the shop's own contact out of the creators' contact cards (``contact`` of kind "contact"): a WeChat id
    equal to ``dy_invite_wechat`` (case not looked at) or a phone equal to ``dy_invite_phone`` (the contact our invite
    card shows the creator) is removed; a card left with nothing is ``{"unavailable": True, "why": "own"}``.  Out of
    her own words too (kind "text" from the creator: she often types the invite card's contact back): replaced by
    ``IM_OWN_WECHAT_TEXT`` / ``IM_OWN_PHONE_TEXT``, so the bot never offers to add the shop itself (加百应达人微信 reads
    contacts in her words, ``contact.find_contacts``).  Changes ``conversations`` in place; returns how many cards and
    lines changed."""
    wechat = str(cfg.get("dy_invite_wechat") or "").strip().lower()
    phone = str(cfg.get("dy_invite_phone") or "").strip()
    if not wechat and not phone:
        return 0
    changed = 0
    for conv in conversations:
        for msg in conv.get("messages") or []:
            if msg.get("kind") == "text" and msg.get("from") == "creator" and msg.get("text"):
                text = _own_out_of_text(msg["text"], wechat, phone)
                if text != msg["text"]:
                    msg["text"] = text
                    changed += 1
                continue
            contact = msg.get("contact")
            if msg.get("kind") != "contact" or not isinstance(contact, dict) or contact.get("unavailable"):
                continue
            kept = dict(contact)
            if wechat and str(kept.get("wechat") or "").lower() == wechat:
                kept.pop("wechat")
            if phone and kept.get("phone") and _same_phone(kept["phone"], phone):
                kept.pop("phone")
            if kept != contact:
                msg["contact"] = kept or {"unavailable": True, "why": "own"}
                changed += 1
    return changed


def _squeezed(text) -> str:
    """A text without any white space (a card's text and the plan's invite text are compared so)."""
    return re.sub(r"\s+", "", str(text or ""))


def _invite_plan(folder: Path, plan_id: str) -> Optional[dict]:
    """The invite tool's plan ``<ledger folder>/plans/plan-<plan_id>.json`` (None: missing or not readable)."""
    try:
        plan = json.loads((folder / "plans" / f"plan-{plan_id}.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    return plan if isinstance(plan, dict) else None


def _invite_content(plan: Optional[dict], aweme_id: str) -> str:
    """The invite text the plan gave this creator (its ``creators`` and ``spare`` entries; "" when none)."""
    for entry in [*((plan or {}).get("creators") or []), *((plan or {}).get("spare") or [])]:
        if (isinstance(entry, dict) and str(entry.get("aweme_id") or "").strip().lower() == aweme_id.lower()
                and isinstance(entry.get("content"), str) and entry["content"].strip()):
            return entry["content"]
    return ""


def invite_match(ledger, conversations: list, *, window_sec: float = INVITE_MATCH_SEC, warn=None) -> int:
    """Which conversations are our invites (the batch invite tool's ledger on this Mac, ``ledger``: its folder or the
    invites.jsonl itself, as ``invite_cover``)?  Each ``result`` row with ``sent`` true, with its ``attempt`` row (the
    creator's 抖音号, the plan, the category, the products, the commission rate, when), and the invite text the plan
    gave her (``<ledger folder>/plans/plan-<plan_id>.json``: her ``creators`` / ``spare`` entry's ``content``).  A
    conversation fits a result when one of its shop messages with card ``INVITE_CARD`` is at most ``window_sec`` from
    the result's ``at`` (the ledger's time, +08:00; a message's in seconds or milliseconds) and its text holds the
    first ``INVITE_MATCH_CHARS`` characters of that content (the whole when shorter; white space is not compared).
    Only a pairing nobody else shares counts: the conversation fits exactly one result and that result exactly one
    conversation (the same invite text often goes to several creators minutes apart).  Then the conversation's
    ``invited`` (``im_invited``) is set, and ``creator.aweme_id`` when it is empty.  No invite card, no content, no
    ledger: nothing matched.  A ledger or a plan that cannot be read never fails the job: ``warn`` (a logger's
    warning; this module's by default) is told, without any value.  Changes ``conversations`` in place; returns how
    many matched.

    Somebody else's invite (2026-10-30: colleagues send 邀约带货 cards from the same shop, with their own WeChat on
    them, and their creators' answers are not ours to handle): a conversation not matched none of whose invite cards
    can be ours gets ``other_invite`` true.  A card can be ours when a card of ours may have gone out then (from
    ``window_sec`` before its ``attempt`` to ``window_sec`` after its ``result``, for a result not known unsent: a slow
    send writes the result late; an attempt with no result yet, up to INVITE_OPEN_ATTEMPT_SEC after it) and it says
    what ours said (the head of the plan's text for her), or either cannot be told (her plan
    unreadable, the card with no text): a colleague's card sent the same minute says other words.  Only a colleague's
    card the same minute with our very words stays unsure (listed as nobody's); without a ledger that can be read
    nothing is called somebody else's."""
    warn = warn or _log.warning
    cards = []                                           # (conversation index, its card's time, its text squeezed)
    for index, conv in enumerate(conversations or []):
        for msg in conv.get("messages") or []:
            at = jst_time(msg.get("at"))
            if msg.get("from") == "shop" and msg.get("kind") == "card" and msg.get("card") == INVITE_CARD and at:
                cards.append((index, at, _squeezed(msg.get("text"))))
    if not cards or not ledger:
        return 0
    try:
        rows = _invite_ledger(ledger)
    except OSError as e:
        warn("百应 inbox: the invite ledger cannot be read (%s); no conversation is matched to an invite this round",
             type(e).__name__)
        return 0
    if rows is None:
        warn("百应 inbox: there is no invite ledger; %d invite card(s) not matched to an invite", len(cards))
        return 0
    folder, attempts, results = rows
    plans: dict = {}

    def head_of(attempt) -> str:
        """The head of the invite text the plan gave the attempt's creator (squeezed; "" when it cannot be read)."""
        aweme = _im_word((attempt or {}).get("aweme_id"), 64)
        plan_id = _im_word((attempt or {}).get("plan_id"), 40)
        if not _DOUYIN_ID.match(aweme) or not _INVITE_PLAN_ID.match(plan_id):
            return ""
        if plan_id not in plans:
            plans[plan_id] = _invite_plan(folder, plan_id)
        return _squeezed(_invite_content(plans[plan_id], aweme))[:INVITE_MATCH_CHARS]

    sent = []                                            # (result time, invite text's head squeezed, invited)
    ours = []                                            # (from, to, head or ""): a card of ours may have gone out then
    for key in {*attempts, *results}:
        attempt, result = attempts.get(key), results.get(key)
        attempt = attempt if isinstance(attempt, dict) else None
        if result is not None and result.get("sent") is False:
            continue                                     # nothing went out
        tried_at = jst_time(attempt.get("at")) if attempt is not None else None
        if result is not None:
            at = jst_time(result.get("at"))
            if at is None:
                continue
            # from the attempt on: a slow send or check writes the result long after the card went out (review 2026-10-30)
            span = (min(at, tried_at if tried_at is not None else at) - window_sec, at + window_sec)
        elif tried_at is not None:
            span = (tried_at - window_sec, tried_at + INVITE_OPEN_ATTEMPT_SEC)
        else:
            continue
        if not any(span[0] <= card_at <= span[1] for _, card_at, _ in cards):
            continue                                     # no card of this round near it: its plan is not read
        head = head_of(attempt)
        ours.append((*span, head))
        if result is None or result.get("sent") is not True or attempt is None or not head:
            continue
        invited = im_invited({"aweme_id": _im_word(attempt.get("aweme_id"), 64),
                              "invited_at": attempt.get("at") or result.get("at"),
                              "plan_id": _im_word(attempt.get("plan_id"), 40), "attempt": key,
                              "category": attempt.get("category"), "products": attempt.get("products"),
                              "commission_rate": attempt.get("commission_rate")})
        if invited is not None:
            sent.append((at, head, invited))
    missing = sum(1 for plan in plans.values() if plan is None)
    if missing:
        warn("百应 inbox: %d invite plan file(s) missing or unreadable; their cards are not matched", missing)
    fits: dict = {}                                      # conversation index -> the results it fits
    for index, card_at, text in cards:
        for number, (at, head, _) in enumerate(sent):
            if abs(card_at - at) <= window_sec and head in text:
                fits.setdefault(index, set()).add(number)
    taken: dict = {}                                     # result -> the conversations it fits
    for index, numbers in fits.items():
        for number in numbers:
            taken.setdefault(number, set()).add(index)
    matched = 0
    for index, numbers in fits.items():
        if len(numbers) != 1 or len(taken[next(iter(numbers))]) != 1:
            continue                                     # more than one way to pair them: none
        invited = sent[next(iter(numbers))][2]
        conv = conversations[index]
        creator = conv.setdefault("creator", {})
        if not creator.get("aweme_id"):
            creator["aweme_id"] = invited["aweme_id"]
        conv["invited"] = dict(invited)
        matched += 1
    shown: dict = {}                                     # conversation index -> its invite cards (time, text squeezed)
    for index, card_at, text in cards:
        shown.setdefault(index, []).append((card_at, text))
    for index, its_cards in shown.items():
        conv = conversations[index]
        if conv.get("invited"):
            continue
        # one of ours only when a card of ours went out then and its text is ours (or either cannot be told)
        if not any(start <= at <= end and (not head or text in ("", "[卡片]") or head in text)
                   for at, text in its_cards for start, end, head in ours):
            conv["other_invite"] = True
    return matched


def im_inbox(cfg: dict, cursor=None, *, limit: int = IM_LIMIT, heartbeat=None, ledger=None, warn=None) -> dict:
    """The new 百应 private messages (``im_result``): one `dy buyin im-inbox` call (read-only, interrupted when the job
    is cancelled).  77 (login), 76 (risk wall), 79 (another shop), 2 (a usage error: ``invalid``, or ``unavailable``
    for a CLI without the command), 1 with the command's own codes (``IM_PROBLEMS``: the chat page not open, its IM
    connection down, its code changed), no JSON of the contract's shape: ``stopped`` says why, nothing is tried again
    (the bot asks in its next round).  A Mac without the 抖音 CLI is ``unavailable`` and runs nothing.  What came is
    then cleaned on the Mac: the shop's own contact out of the creators' contact cards (``im_strip_own``), and with
    ``ledger`` (the invite tool's, as ``invite_match``) the conversations that are our invites marked (``warn``: told
    when the ledger cannot be read)."""
    if "dy" not in cfg.get("dirs", {}):
        return im_result(stopped={"verdict": "unavailable", "exit_code": None,
                                  "message": cfg.get("missing", {}).get("dy")
                                  or "这台 Mac 的 config.json 里没有配置抖音的命令行项目（platforms.dy）"})
    run = run_cli(im_inbox_argv(cfg, cursor, limit), cfg["dirs"]["dy"],
                  timeout=cfg.get("preview_timeout_sec", PREVIEW_TIMEOUT_SEC), env=cli_env(cfg), heartbeat=heartbeat,
                  interruptible=True)
    data = parse_json(run.stdout)
    shaped = (isinstance(data, dict) and str(data.get("command") or "").split()[-1:] == ["im-inbox"]
              and isinstance(data.get("conversations"), list))
    if run.exit_code != 0 or run.error or run.stopped or not shaped:
        problem = None if run.stopped or run.error else _im_problem(run)
        if run.stopped == "cancelled":
            verdict = "cancelled"
        elif _unknown_command(run):
            verdict = "unavailable"
        elif problem is not None:
            verdict = IM_PROBLEMS[problem][0]
        else:
            verdict = _EXIT_VERDICT.get(run.exit_code) or ("invalid" if run.exit_code == 2 else "error")
        if problem is not None:
            message = IM_PROBLEMS[problem][1]
        elif verdict == "unavailable":
            message = "Mac 上的抖音命令行还没有读百应私信的命令（buyin im-inbox）：douyin-engineering 加上它以前读不了"
        elif run.exit_code or run.error or run.stopped:
            message = _exit_problem(run)
        else:
            message = "命令没有输出百应私信列表"
        return im_result(stopped={"verdict": verdict, "exit_code": run.exit_code, "message": message})
    conversations = [c for c in (im_conversation(r) for r in data["conversations"][:IM_LIMIT]) if c is not None]
    im_strip_own(conversations, cfg)
    if ledger:
        invite_match(ledger, conversations, warn=warn)
    return im_result(conversations=conversations, cursor=im_cursor(data.get("cursor")))


def check_im_result(value) -> dict:
    """The Mac's answer to a 百应 inbox job, checked again on the bot (``ActionError`` when it is none of that shape):
    every conversation through ``im_conversation`` (its own output is taken as it is), at most ``IM_LIMIT``; the
    cursor as ``im_cursor``; ``stopped`` with a known verdict (else ``error``)."""
    if not isinstance(value, dict) or value.get("op") != "buyin_inbox":
        raise _err("bad_result", "百应私信的结果格式不对")
    conversations = []
    for raw in (value.get("conversations") if isinstance(value.get("conversations"), list) else [])[:IM_LIMIT]:
        conv = im_conversation(raw)
        if conv is not None:
            conversations.append(conv)
    stopped = value.get("stopped")
    if isinstance(stopped, dict):
        code = stopped.get("exit_code")
        stopped = {"verdict": stopped.get("verdict") if stopped.get("verdict") in IM_STOPS else "error",
                   "exit_code": code if _is_int(code) else None, "message": _clip(stopped.get("message") or "", 300)}
    else:
        stopped = None
    return {"version": 1, "op": "buyin_inbox", "conversations": conversations, "cursor": im_cursor(value.get("cursor")),
            "stopped": stopped}


# ── the registries ────────────────────────────────────────────────────────

_PREVIEWS = {
    "xhs.direct_plan": _preview_xhs_direct_plan,
    "xhs.channel_item": _preview_xhs_channel_item,
    COUPON_REPLACE: _preview_coupon_replace,
    "dy.designated_commission": lambda a, c, r, b, ctx: _preview_dy_designated(a, c, r, b, ctx),
    "dy.channel_goods": lambda a, c, r, b, ctx: _preview_dy_channel_goods(a, c, r, b),
    "dy.creator_invite": lambda a, c, r, b, ctx: _preview_dy_invite(a, c, r, b),
    CAMPAIGN_APPLY: lambda a, c, r, b, ctx: _preview_dy_campaign(a, c, r, b),
    "tb.campaign": _preview_tb,
    "jst.sample_order": _preview_jst,
    RETURN_ACTION: _preview_return,
    WX_COMMISSION: _preview_wx_commission,
    WX_PRICE: _preview_wx_price,
}
_EXECUTES = {
    "xhs": lambda a, c, p, r, rec, ctx: _execute_xhs(a, c, p, r, rec),
    "dy": lambda a, c, p, r, rec, ctx: _execute_dy(a, c, p, r, rec, ctx),
    "tb": lambda a, c, p, r, rec, ctx: _execute_tb(a, c, p, r, rec, ctx.get("catalog_entry")),
    "jst": lambda a, c, p, r, rec, ctx: (_execute_return(a, c, p, r, rec) if a["action"] == RETURN_ACTION
                                         else _execute_jst(a, c, p, r, rec, ctx.get("catalog"))),
    "wx": _execute_wx,
}
_SYNCS = {"xhs": _sync_xhs, "dy": _sync_dy, "tb": _sync_tb, "wx": _sync_wx}


# ── 掉线提醒的登录检查（PRM_WECHAT_ALERTS, 2026-11-19; src/prm/page_alerts.py） ──────────────────────────────
# 抖店 and 千帆 have no round of their own: once an hour the bot asks the worker to read one row of each one's on-sale
# list (the catalogue's own read commands, one request each, read-only), only to see that its page still answers: a
# login lapsed (77), a risk check (76), another shop (79), the debug Chrome not reachable.  Nothing of the rows is kept.
LOGIN_OP = "login_check"
LOGIN_PLATFORMS = ("dy", "xhs")             # 抖店 (the dy CLI's fxg commands) and 千帆 (the xhs CLI)
LOGIN_STOPS = ("login", "wall", "wrong_account", "invalid", "unavailable", "busy", "cancelled", "error")
LOGIN_GAP_SEC = 3.0                         # between the two reads


def login_check_argv(cfg: dict, platform: str) -> list:
    """One request of the catalogue's read command (``_sync_dy`` / ``_sync_xhs``), one row: `dy fxg products
    --page-size=1 --max-pages=1` (the shop checked, 79, when the config names it) / `xhs items --tab=shelf
    --page-size=1` (one page by default)."""
    if platform == "dy":
        shop = [f"--expect-shop-id={cfg['dy_expect_shop_id']}"] if cfg.get("dy_expect_shop_id") else []
        return [cfg["node"], CLI_FILES["dy"], "fxg", "products", "--page-size=1", "--max-pages=1", *shop]
    return [cfg["node"], CLI_FILES["xhs"], "items", "--tab=shelf", "--page-size=1"]


def login_result(**fields) -> dict:
    """The answer of a login-check job: ``platforms`` {platform: {"stopped": None | {"verdict", "exit_code",
    "message"}}} for each one this computer has a CLI for (the others are not there), ``stopped`` for the job as a whole
    (the CLI lock not had, a cancel)."""
    out = {"version": 1, "op": LOGIN_OP, "platforms": {}, "stopped": None, "checked_at": time.time()}
    out.update(fields)
    return out


def login_check(cfg: dict, *, heartbeat=None, sleep: Optional[Callable[[float], None]] = None,
                gap: Optional[float] = None) -> dict:
    """Does each of LOGIN_PLATFORMS' pages still answer (``login_result``)?  One read each (``login_check_argv``),
    ``gap`` seconds between the two, interrupted when the job is cancelled; nothing is tried again."""
    sleep = sleep or time.sleep
    gap = LOGIN_GAP_SEC if gap is None else gap
    out = login_result()
    for platform in LOGIN_PLATFORMS:
        if platform not in cfg.get("dirs", {}):
            continue
        if out["platforms"]:
            sleep(gap)
        run = run_cli(login_check_argv(cfg, platform), cfg["dirs"][platform],
                      timeout=cfg.get("preview_timeout_sec", PREVIEW_TIMEOUT_SEC), env=cli_env(cfg),
                      heartbeat=heartbeat, interruptible=True)
        data = parse_json(run.stdout)
        if run.exit_code == 0 and not run.error and not run.stopped and isinstance(data, dict):
            out["platforms"][platform] = {"stopped": None}
            continue
        if run.stopped == "cancelled":
            verdict = "cancelled"
        else:
            verdict = _EXIT_VERDICT.get(run.exit_code) or ("invalid" if run.exit_code == 2 else "error")
        failed = run.exit_code or run.error or run.stopped
        out["platforms"][platform] = {"stopped": {"verdict": verdict, "exit_code": run.exit_code,
                                                  "message": _exit_problem(run) if failed else "命令没有输出 JSON"}}
        if verdict == "cancelled":
            break
    out["checked_at"] = time.time()
    return out


def check_login_result(value) -> dict:
    """The worker's answer to a login-check job, checked (``ActionError`` when it is none): ``{"platforms":
    {platform: None | stop}, "stopped": None | stop}``, a stop's verdict known (else ``error``), its message short."""
    if not isinstance(value, dict) or value.get("op") != LOGIN_OP:
        raise _err("bad_result", "登录检查的结果格式不对")

    def stop(raw) -> Optional[dict]:
        if not isinstance(raw, dict):
            return None
        code = raw.get("exit_code")
        return {"verdict": raw.get("verdict") if raw.get("verdict") in LOGIN_STOPS else "error",
                "exit_code": code if _is_int(code) else None, "message": _clip(raw.get("message") or "", 300)}

    found = value.get("platforms") if isinstance(value.get("platforms"), dict) else {}
    return {"platforms": {p: stop(found[p].get("stopped")) for p in LOGIN_PLATFORMS if isinstance(found.get(p), dict)},
            "stopped": stop(value.get("stopped"))}


# ── 万能工具 (src/prm/generic.py, 2026-12-03): the reads and the generic write ``cli.run`` ───────────────────────────

def _load_generic():
    """src/prm/generic.py: as src.prm.generic in the bot, by its path next to this file when the worker (or the read
    server) loaded this one by its path (a module of its own for each platforms module: its ``P`` is this one)."""
    try:
        from . import generic as module
    except ImportError:
        spec = importlib.util.spec_from_file_location("webot_prm_generic", str(Path(__file__).resolve().parent / "generic.py"))
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
    module.P = _ThisModule()
    return module


class _ThisModule:
    """This module's names, read when used (a test's monkeypatch of one of them is seen): what generic.py calls ``P``
    (the worker execs this file without putting it in ``sys.modules``)."""

    def __getattr__(self, name):
        try:
            return globals()[name]
        except KeyError:
            raise AttributeError(name) from None


generic = _load_generic()
