#!/usr/bin/env python3
"""达人广场「邀约带货」的两段式批量工具（说明见同目录 README.md）。

plan（只读，什么都不发）：
  聚水潭命令行 ``jst find`` 按条件找达人（可以翻页）；百应达人广场也找（``find.dy_queries``），那边新找到的先一批一批查百应的
  按钮（2026-11-18：不是「邀约带货」的不再花一次聚水潭 ``jst lookup``），还是「邀约带货」的才到聚水潭查 → 去掉台账里邀约过的 → 抖音命令行
  ``dy buyin author-invite-status`` 一次查一批平台状态（抖音那边先查过的不再查），只留「邀约带货」（状态 1）的 → 帽子占比
  ≥ 90% 的单列为「疑似同行自播号」、女性粉丝低于 60% 的，都不进清单 → 按三类配话术和商品（主推
  1 款 + 配置里其余的都附带，一张卡最多 5 款；默认不看库存，配置 min_stock 大于 0 才查、才去掉
  缺货的）→ 状态 1 的再一批一批查百应的品牌集中度（``dy buyin author-portrait``），近 30 天最大的牌子占 ≥ 50% 的（只带
  一个牌子 / 自己的牌子）不进 → 读出本周额度 → 写一份给人看的清单（Markdown + CSV）和一份给第二段用的 JSON。
  运营点名的达人（配置 ``find.named``，2026-11-25，``find_named``）：在所有搜索之前按抖音号查（同一条路：先查按钮、再 jst lookup），
  清单的规则不看、排在最前、不占 --count；day 不看挑人的规则、最先发她们，台账、drop_ids、按钮、上限、停照旧。

run（要 ``--confirm <清单编号>`` 和清单文件）：只发清单里的人。每位先只读预览，再带
``--expect-status 1 --expect-popwindow -1 --execute`` 发送（预览绑定执行）。发一位记一位：本地台账
追加写、0600，执行之前先记「开始发」，同一个抖音号绝不发第二次，进程中途死掉重跑也不会重发。
两位之间随机等 15～30 秒；退出码 76 / 77 / 79 立刻停；STATE_CONFLICT 跳过这位、继续；平台本周
额度低于余量、或我们自己的每周上限（默认 800）到了也停；重跑就接着上次停下的地方。命令行没核实成功
的一张卡（INDETERMINATE 等），等 recheck_after_seconds 再只读查一次她的按钮：还是「邀约带货」就是卡没
送到，台账改记没发出去、停下（2026-10-31：24 小时里第 50 张起平台收下请求却不发卡）；查不到也停。

两个命令行都经本目录的放慢包装（paced-dy.mjs / paced-jst.mjs）调用：任意两次平台请求之间至少
隔 gap_seconds（默认 3 秒，跨进程也算）；每一条命令跑的时候拿着 worker 的平台命令行锁（cli.lock，一条一条拿，2026-11-19）。
只用标准库，macOS 自带的 Python 3.9 能跑。

day（2026-11-19，``DayRun``）：每天一条命令——看过的人、聚水潭往后翻、plan、照配置 picks 挑人（bin/make_only.py 的规则和
人眼看的规则）、品牌集中度再问一次、配置 day.send 开着时在 day.hours 里、滚动 24 小时 day.rolling_cap 以内交给 run_plan 发、
日报（经机器人发到管理员微信：relay_config）。同一时间一个，状态文件记着做到哪一步。
"""

from __future__ import annotations

import argparse
import contextlib
import csv
import importlib.util
import io
import json
import os
import random
import re
import secrets
import shutil
import signal
import subprocess
import sys
import threading
import time
import unicodedata
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Callable, Dict, List, Optional

TOOL_DIR = Path(__file__).resolve().parent


def _load_oscompat():
    """src/prm/oscompat.py of this checkout (the ledger's lock: fcntl on macOS, msvcrt on Windows; one module with the
    worker's, ``sys.modules["webot_oscompat"]``)."""
    known = sys.modules.get("webot_oscompat")
    if known is not None:
        return known
    spec = importlib.util.spec_from_file_location("webot_oscompat", str(TOOL_DIR.parents[1] / "src" / "prm" / "oscompat.py"))
    module = importlib.util.module_from_spec(spec)
    sys.modules["webot_oscompat"] = module
    try:
        spec.loader.exec_module(module)
    except BaseException:
        sys.modules.pop("webot_oscompat", None)
        raise
    return module


oscompat = _load_oscompat()
BJT = timezone(timedelta(hours=8))
DEFAULT_HOME = Path.home() / ".claude-relay" / "platform" / "creator-invites"

EXIT_OK, EXIT_FAILED, EXIT_USAGE = 0, 1, 2
# follow on a computer without macOS's notifications (Windows): a change it could not show as one is on stderr and in
# follow-alerts.jsonl, and follow exits with this (start-follow.cmd says so in its window): never lost silently
EXIT_NOT_SHOWN = 3
MAC_NOTIFY = sys.platform == "darwin"
FOLLOW_ALERTS = "follow-alerts.jsonl"
EXIT_WALL, EXIT_LOGIN, EXIT_ACCOUNT, EXIT_INTERRUPTED = 76, 77, 79, 130
STOP_EXITS = {EXIT_WALL: "验证码或限流（退出码 76）", EXIT_LOGIN: "登录失效（退出码 77）", EXIT_ACCOUNT: "登录的不是指定的账号（退出码 79）"}
# 76 is one exit code for two walls: a rate limit (too many requests: it passes by itself) and a verification (a captcha a
# person clears in the debug Chrome).  Only the first may be tried again by itself (day.rate_limit_retry_min), so a wall
# is told apart by the command line's own words, never guessed (``wall_kind``):
#  - douyin-engineering names it on its error line (src/risk.mjs ``riskSignal``, src/errors.mjs ``riskStop``):
#    「[RISK_CONTROL] <where>: rate-limit — <evidence>」 / 「[RISK_CONTROL] <where>: verification — <evidence>」
#    (a write: 「[RISK_CONTROL] rate-limit — …」);
#  - jushuitan-engineering has no such word (76 with 「[RISK] … 被限流（[10001]请求太频繁啦）」, or ``jst find``'s
#    ``stopped`` 「第 2 页被限流，已停下：…」 with exit 0): a rate limit only when its words name one and nothing in them
#    names a verification; both or neither: not told apart.
DY_WALL_KIND = re.compile(r"\b(rate-limit|verification) — ")
JST_RATE_WORDS = re.compile(r"限流|频繁|频率|too many|rate.?limit|\b429\b", re.I)
JST_VERIFY_WORDS = re.compile(r"验证|滑块|人机|captcha|verif", re.I)
RATE_LIMIT, VERIFICATION = "rate-limit", "verification"
# The douyin CLI could not tell which login the tab is (exit 1; 2026-10-29 live: getUser gave shop id 0 = a 百应 tab that
# had logged out). It checks before the command's own request, so nothing else went out — and nothing will, until a person logs in.
IDENTITY_UNVERIFIABLE = "[IDENTITY_UNVERIFIABLE]"
# A 抖音 search in the config may only filter and page: these the tool sets itself, or they would bypass the pacing, write a file or act.
DY_SEARCH_FORBIDDEN = ("--execute", "--raw", "--out", "--with-values", "--expect-shop-id", "--expect-user-id", "--expect-aavid",
                       "--transport", "--session-file", "--session-from", "--no-open", "--format", "--fields")
LOGIN_HINT = "核对不了调试 Chrome 里登录的是哪家店，多半是百应掉登录了：在调试 Chrome 里重新登录百应、开着百应的页面，再重跑"
# find.dy_page_budget (2026-11-23, ``DyPager``): one list read the 10 searches of the config from page 1 every day (111 pages,
# 949 抖音 requests), and two mornings in a row the platform said 请求过于频繁 at page 1 or 2.  With a budget a day run reads at
# most that many search pages, each search going on from where it stopped (douyin-engineering's ``--page-from``).
DY_PAGE_BUDGET_MAX = 200                                   # find.dy_page_budget: 0 (off) or 1 to this
DY_PAGE_MAX = 500                                          # douyin-engineering's --page-from: at most this (past it: page 1 again)
DY_CURSOR_FILE = "dy-cursor.json"                          # the 抖音 searches' cursor, in the day folder (the 聚水潭 one: cursor.json)
DY_OLD_CLI = "unknown option --page-from"                  # what an older douyin-engineering says to it (exit 2)
# find.named (2026-11-25, ``find_named``): the 抖音号 the operator names (the boss hands her strong sellers he found himself,
# most of whom no search of the tool ever finds).  Each is looked up as a creator the 抖音 search found, before the searches,
# listed first whatever the list's rules say (not taking any of --count's places), and sent first by the day run whatever
# the pick rules say; the ledger, rules.drop_ids, her button and every cap and stop still hold.
NAMED_MAX = 50                                              # find.named: at most this many (duplicates collapsed)
NAMED_SOURCE = "点名"                                       # a named creator's 「来源」 on the list
NAMED_WHY = "运营点名要发（find.named）"                     # the pick's reason for her
NAMED_FINAL_FILE = "named-final.json"                       # the named ones never looked up again (the ledger folder)
ADDED_WHY = "已经在聚水潭「我的达人」里（有人在跟），不进"

AWEME_ID = re.compile(r"^[A-Za-z0-9_.-]{2,64}$")          # what douyin-engineering's author-invite takes
WECHAT = re.compile(r"^[a-zA-Z_-][a-zA-Z\d_-]{5,19}$")      # the drawer's own patterns
PHONE = re.compile(r"^1[23456789]\d{9}$")
DIGITS = re.compile(r"^\d{1,20}$")
PRODUCT_ID = re.compile(r"^\d{6,25}$")
STYLE_CODE = re.compile(r"^[A-Za-z0-9_-]{2,40}$")
PLAN_ID = re.compile(r"^P\d{8}-\d{4}-[0-9a-f]{4}$")         # make_plan_id's
RIGHT_WORDS = ("high-commission", "free-sample", "video-material", "video-boost")
RIGHT_NAMES = {"high-commission": "专属高佣", "free-sample": "免费申样", "video-material": "视频素材支持", "video-boost": "优质视频投放"}
COMMISSION_CAP = 25                                        # the user's own ceiling (2026-10-28), also enforced by the CLI
CONTENT_MAX = 150                                          # the drawer's limit, counted as JS counts (UTF-16 units)
NOT_INVITED, GATE_OPEN = 1, -1                              # status 1 = 邀约带货 (enabled); popwindow -1 = no confirmation
STATUS_BATCH = 20                                          # creators per ``buyin author-invite-status`` call in a plan
COUNT_MAX = 300                                            # plan --count: at most this many on one list (2026-11-18; was 100)
SENT_OUTCOMES = ("VERIFIED_SUCCESS", "ACCEPTED_UNVERIFIED", "INDETERMINATE", "CHANGED_WITH_SIDE_EFFECT", "OBSERVED_DESIRED_STATE")
# A card the CLI saw arrive. Any other sent outcome gets one more look at her button (run_plan; 2026-10-31 live: from the
# 50th card in 24 hours the platform took the request but sent no card — INDETERMINATE, her button still 邀约带货).
CONFIRMED_OUTCOMES = ("VERIFIED_SUCCESS", "OBSERVED_DESIRED_STATE")
NOT_DELIVERED = "NOT_DELIVERED"                            # our own outcome: that look saw status 1, so no card arrived
UNTIL_WHY = "到了今天发卡时段的结束"                        # run_plan's stop at ``until`` (the day run's hours)

CATEGORY_NAMES = {"small": "小达人", "mid": "中大博主", "big": "大主播/专场型"}
CATEGORY_ORDER = ("small", "mid", "big")
TEMPLATE_NAMES = {**CATEGORY_NAMES, "own_clothing": "自有女装/主理人"}
# 三类话术（用户 2026-10-28 定的要点；{品牌} 换成配置里的 brand；只写「包邮」，不写快递公司；
# 2026-10-29 去掉了「视频素材支持」（卡上也不再勾这项权益）和「25%专属高佣」：佣金不在卡上，到微信里谈；
# 同天下午加上「合作细节加微信详聊」：卡就是为了让达人加卡上的微信）
DEFAULT_TEMPLATES = {
    "small": "您好！我们是原创设计师帽饰品牌{品牌}，主打英伦复古、老钱风女帽，客单价高、转化好。很喜欢您的穿搭内容，"
             "诚邀您带我们的帽子，免费寄样包邮。合作细节加微信详聊，期待合作～",
    "mid": "您好！我们是设计师女帽品牌{品牌}（英伦复古/老钱风），一直关注您的内容，诚邀您合作带货：现货样品任选3顶，"
           "免费包邮寄出。合作细节加微信详聊，期待您的回复～",
    "big": "您好！我们是设计师女帽品牌{品牌}，主打英伦复古、老钱风全系帽饰。诚邀您做一场品牌专场：专场样品看中多少款寄多少款，"
           "全系现货锁库存，优质视频投流支持。合作细节加微信详聊，期待合作！",
}
DEFAULT_FIND = {
    "goods_category": "1000003461",     # 帽子（服装 > 服装配饰 > 帽子）
    "price_min": 150, "price_max": 500,
    # 平台那边先筛掉一部分「可能骗样」的（等级 LV2 以上；小达人近 30 天销售额区间下限 ≥ 1 万。20 万粉以上不按销售额筛：
    # 销售额不公开的大主播平台会整个筛掉），翻的页就不浪费在这些人身上；本地照样按 DEFAULT_RULES 再查一遍
    "queries": [{"fans_min": 5000, "fans_max": 200000, "level_min": 2, "sales_min": 10000, "pages": 2},
                {"fans_min": 200000, "level_min": 2, "pages": 1}],
}
DEFAULT_RULES = {
    "small_fans_min": 5000, "mid_fans_min": 200000,        # 小达人 5000～20 万（15～20 万也算小达人：用户 2026-10-29），中大博主 ≥ 20 万
    "big_live_min": 5000000, "big_level_min": 4,          # 专场型：直播为主、近 30 天直播销售额区间下限 ≥ 500 万、LV4 及以上
    # 清单要哪几类（small / mid / big）：不在这里的那一类认出来就不进清单（写明理由），名额留给别的类。2026-11-04 用户：
    # 专场型先不要（发了至少两天的卡里专场型 14 位只回了 1 位，中大博主、小达人 16～19%）
    "categories": list(CATEGORY_ORDER),
    "suspect_hat_share": 90.0,
    "female_min": 60.0,                                    # 女性粉丝低于它的不进清单（我们卖女帽：用户 2026-10-29）
    # 粉丝客单价（粉丝画像里她的粉丝占比最大的那一档，「客单价100-200元」）的下限低于它的不进清单，画像里没有的只标出来；
    # 0 = 不看。2026-11-02 用户定 100：我们的帽子多在 200～330 元，粉丝平时一单花不到 100 的不太会买（发过卡的人里，
    # 这一档 ≥ 100 元和 < 100 元的回复率一样，去掉的只是这部分）
    "fans_price_min": 0,
    "low_hat_share": 1.0,                                  # 帽子占比低于它的标出来（只是标，不去掉）
    # 专门带自己牌子的不进（用户 2026-10-29）：名字像店铺 / 品牌号，或这次找到的人里好几个号用同一个店名开头（店铺矩阵号）
    "own_brand_words": "女装|男装|童装|服饰|服装|羽绒|皮草|鹅绒|貂|大码|工厂|厂家|源头|档口|批发|尾货|仓储|仓库|老板娘|旗舰|官方|专卖|门店|实体|店|品牌|定制|高定|上新",
    # 名字里有这些的不按名字算自己牌子（用户 2026-11-07：「设计师集合店」本来就卖好几个牌子，被「店」挡掉了好几天，
    # 她自己找上门来）；店铺矩阵号照旧看
    "own_brand_except": "集合店|买手店",
    "matrix_min": 2,
    # 可能骗样品自己用的不进（用户 2026-10-29）：带货等级低、卖得少、销售额不公开又等级不高、粉丝多卖得少
    "min_level": 2,                                        # 带货等级低于 LV2
    "min_sales30d": 10000,                                 # 近 30 天销售额区间下限低于 1 万元
    "hidden_sales_min_level": 3,                           # 销售额不公开（无数据）时，等级低于 LV3
    "min_sales_per_fan": 0.2, "sales_per_fan_from": 50000, # 粉丝 5 万以上时，销售额下限 ÷ 粉丝数不到 0.2 元
    # 只标出来给人看：帽子占比高（可能自己做帽子）、近 30 天几乎只卖一类别的货（可能只带一个牌子：只在品牌集中度不知道时才这样猜）
    "own_hat_flag": 50.0, "single_category_flag": 90.0,
    # 只带一个牌子 / 自己的牌子的不进（用户 2026-11-13）：百应达人主页的「品牌集中度」（近 30 天 TOP5）里最大的那个牌子（不算「其他」）
    # 占 ≥ 它（%）就不进；0 = 不拦，fetch_brand_portrait 可以单独打开查询。
    "single_brand_max": 50.0,
    "fetch_brand_portrait": False,
    "hidden_sales_price_ok": 0,
    "own_clothing_words": "", "own_clothing_brand_min": 0.0,
    "drop_ids": [], "keep_ids": [],                        # 手动：一定不要的抖音号 / 不按「自己牌子」「骗样」两组规则去掉的抖音号
}
# 清单里挑谁发（day 用，``pick_day``；2026-11-19 以前是 creator-invites/bin/make_only.py 和人眼看）。前一半是 make_only.py 的规则，
# 一条一条照搬（运营 2026-11-10～11-18 定的，原话在它的 docstring 里，见 README「挑人」那张表）；后一半是 2026-11-19 人眼看时
# 用的规则，写成配置、默认值照那天的看法：都是提议，要运营确认。
DEFAULT_PICKS = {
    # make_only.py
    "one_brand_min": 50.0,                                  # brand_out：最大的牌子占 ≥ 它时才看是不是配饰 / 不是服装
    "accessory_words": ["帽", "配饰", "饰品", "钟表", "眼镜", "珠宝", "箱包"],
    "sells_other": "鞋|靴|shoes|珠宝|翡翠|玉石|黄金|银饰|箱包|包包|皮具",   # 名字像专卖鞋 / 珠宝（不分大小写）
    "min_level": 2,                                         # 低于它不发
    "lv2_price_min": 200, "lv2_sales_min": 50,              # LV2：件单价 ≥ 200、月销下限 ≥ 50 万才留下（单位：元 / 万元）
    "fans_min": 10000, "fans_need_sales_below": 30000,      # 粉丝 < 1 万不发；1～3 万要有月销数据
    "out_crowds": ["Z世代"], "crowd_out_level": 4,          # LV4 及以上、粉丝人群是这些的不发
    "female_min": 80.0,                                     # 女粉 < 80% 不发（清单的门槛可以更低）
    "high_value_price_min": 0, "high_value_fans_price_min": 0, "female_min_high_price": 0.0,
    "hold_own_hat": False, "hat_competitor_words": "",
    "hat_competitor_brand_min": 0.0, "hat_buyer_brand_max": 0.0,
    "allowed_categories": ["服饰内衣"], "extra_category_price_min": 0,
    "score_profile": "legacy", "late_level_fans_min": 0,
    "price_min": 150,                                       # 件单价知道、< 150 的不发
    "jst_price_max": 250, "jst_fans_min": 300000,           # 只在聚水潭找到的：件单价 ≥ 250、粉丝 < 30 万的不发
    "late_fans": 1000000, "late_level": 5, "late_price": 600,   # 最后发：粉丝 100 万以上、正好 LV5、件单价 600 以上
    # 2026-11-19 人眼看的（提议，要确认）
    # a. 她自己的牌子（最大的牌子整个名字在她的昵称里，见 own_label_match）、占 ≥ 它：不发。默认 0 = 不看（运营 2026-11-19：
    #    主卖服装的自己的牌子是普通候选——店里卖得最好的达人 79% 卖的是她自己的服装线）；要打开就写一个比例（比如 40）
    "own_label_min": 0.0,
    "own_label_generic": ["家", "服饰", "女装", "服装", "studio", "official"],   # 比名字时牌子里可以去掉的字
    "single_brand_out": 90.0,                               # b. 一个牌子占 ≥ 它：不发，不管叫什么（0 = 不看）
    "company_words": "商贸|贸易|商行|有限公司",             # c. 名字像公司号的不发（"" = 不看；工作室 / Studio / 主理人 / 私服 是要的）
    "hold_brand_unknown": True,                             # d. 品牌集中度不知道：再问一次百应，还不知道就等人定
    "hold_lv2": True,                                       # e. LV2 那一组不自己发，等人定
    "force_ids": [],                                        # 运营说要发的抖音号：不看上面的规则（台账、rules.drop_ids 照旧）
    "portraits_file": "",                                   # 品牌集中度的存档（"" = <home>/portraits/portraits.json，make_only 读的那份）
}
# day：每天一条命令（找人 → 出清单 → 挑人 → 在滚动 24 小时里发 → 告诉运营）；send 默认关
DEFAULT_DAY = {
    "send": False,                                          # 关着：只出清单、挑人、写日报，一张卡都不发
    "count": 300,                                           # 一份清单最多几位（plan --count）
    "hours": [10, 20],                                      # 北京时间几点到几点发卡
    "rolling_cap": 55,                                      # 滚动 24 小时最多几张（平台到 ~55 就不发卡；不会超过 daily_cap）
    "undelivered_wait_minutes": 10,                         # 第一张没送到的卡以后等多久，再试一张（第二张也没送到：今天停）
    "brand_retry_minutes": 30,                              # 清单出来以后多久再问一次品牌集中度不知道的人
    "seen_days": 7,                                         # 这么多天里的清单看过的人，新清单不再到聚水潭查（seen_ids.py）
    "seen_excluded_from": "",                               # 从这个清单编号起，没进清单的人也算看过（"" = 每一份）
    "advance_pages": True,                                  # 每份清单以后聚水潭那几组搜索往后翻（翻过的页数）
    "also_plans": [],                                       # 以前手动出的、还有效的清单编号：没发的人也照规则挑
    # 出清单时（今天还一张卡都没试）命令行说是限流（不是验证码）停下的：过这么多分钟自己再试一次（今天只一次）；0 = 不再试，
    # 要人看过 --resume（2026-11-21 以前就是这样：那天 10:00 第一页就被限流，一整天一张卡都没发）。30 到 480
    "rate_limit_retry_min": 0,
}


class ToolError(Exception):
    """A problem that ends the command with ``exit_code`` (the message is Chinese, for the operator)."""

    def __init__(self, message: str, exit_code: int = EXIT_FAILED):
        super().__init__(message)
        self.exit_code = exit_code


class StopRun(ToolError):
    """A platform said stop (76 / 77 / 79, or an interrupted write): nothing more is asked of it.  ``wall``: a 76's
    kind as the command line's own words tell it (``wall_kind``: RATE_LIMIT, VERIFICATION, or None: not told apart)."""

    def __init__(self, message: str, exit_code: int = EXIT_FAILED, wall: Optional[str] = None):
        super().__init__(message, exit_code)
        self.wall = wall


def wall_kind(which: str, text: str) -> Optional[str]:
    """The kind of a 76 wall in the words of command line ``which`` ("dy" / "jst"; see DY_WALL_KIND): RATE_LIMIT,
    VERIFICATION, or None when the words do not tell (no retry is ever made on None)."""
    text = str(text or "")
    if which == "dy":
        kinds = set()
        for line in text.splitlines():
            if "[RISK_CONTROL]" in line:
                found = DY_WALL_KIND.search(line.split("[RISK_CONTROL]", 1)[1])
                kinds.add(found.group(1) if found else None)
        return kinds.pop() if len(kinds) == 1 else None    # (none, or two that disagree: not told)
    if which == "jst":
        rate, verify = bool(JST_RATE_WORDS.search(text)), bool(JST_VERIFY_WORDS.search(text))
        if rate != verify:
            return RATE_LIMIT if rate else VERIFICATION
    return None


def js_length(text: str) -> int:
    """The length JavaScript gives a string (UTF-16 units): what the CLI's 150-character check counts."""
    return len(text.encode("utf-16-le")) // 2


def now_bjt() -> datetime:
    return datetime.now(BJT)


def week_start(moment: datetime) -> datetime:
    """Monday 00:00 (Beijing time) of the week ``moment`` is in."""
    local = moment.astimezone(BJT)
    return (local - timedelta(days=local.weekday())).replace(hour=0, minute=0, second=0, microsecond=0)


def mask_contact(value: str) -> str:
    return value[:3] + "*" * max(len(value) - 3, 3) if value else ""


# Windows opens a descriptor of os.open in text mode unless told otherwise: its C runtime writes every "\n" as "\r\n",
# and a file object over it (which turns "\n" into "\r\n" itself there) made "\r\r\n" of the lines, "\r\r\r\n" of the
# plan's CSV rows.  O_BINARY there; macOS has no such flag (0: the flags are exactly as before).  With ``newline="\n"``
# (the same bytes as before on macOS) a file is written byte for byte the same on both systems.
O_BINARY = getattr(os, "O_BINARY", 0)
REPLACE_TRIES, REPLACE_PAUSE_SEC = 5, 0.2                  # replace_file on Windows


def private_write(path: Path, text: str) -> None:
    """Write a file only its owner can read (0600), whatever the umask (on Windows the mode says nothing: a file in the
    user's profile is the user's own), the same bytes on macOS and Windows (``O_BINARY``)."""
    path.parent.mkdir(parents=True, exist_ok=True)
    fd = os.open(str(path), os.O_WRONLY | os.O_CREAT | os.O_TRUNC | O_BINARY, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as f:
        f.write(text)
    os.chmod(str(path), 0o600)


def append_line(path: Path, line: str, *, sync: bool = False) -> None:
    """One line appended to a file only its owner can read (0600): the ledger, follow.log, follow-alerts.jsonl.  On
    Windows without the C runtime's "\\r\\n" (``O_BINARY``); ``sync``: on the disk before it returns (the ledger's
    ``attempt``)."""
    fd = os.open(str(path), os.O_WRONLY | os.O_APPEND | os.O_CREAT | O_BINARY, 0o600)
    try:
        os.write(fd, (line + "\n").encode("utf-8"))
        if sync:
            os.fsync(fd)
    finally:
        os.close(fd)


def replace_file(src, dst, *, windows: Optional[bool] = None, sleep: Callable = time.sleep) -> None:
    """``os.replace``.  On Windows a file another program holds open just then (an editor, a virus scan, a backup)
    refuses it with PermissionError: tried REPLACE_TRIES times, REPLACE_PAUSE_SEC apart, before it is said.
    Elsewhere exactly ``os.replace`` (the error at once, as before)."""
    windows = oscompat.IS_WINDOWS if windows is None else windows
    for left in range(REPLACE_TRIES - 1, -1, -1):
        try:
            os.replace(str(src), str(dst))
            return
        except PermissionError:
            if not windows or not left:
                raise
            sleep(REPLACE_PAUSE_SEC)


def tool_command(windows: Optional[bool] = None) -> str:
    """How to start this tool, for the hints the operator copies: ``python3 tools/creator_invite/invite.py`` (as
    before); on Windows ``python -X utf8 tools\\creator_invite\\invite.py`` (``python3`` there is often only the Store's
    stand-in; ``-X utf8``: its output in UTF-8, as start-follow.cmd and docs/windows-worker.md run it)."""
    windows = oscompat.IS_WINDOWS if windows is None else windows
    return "python -X utf8 tools\\creator_invite\\invite.py" if windows else "python3 tools/creator_invite/invite.py"


def utf8_stdio(windows: Optional[bool] = None, streams=None) -> List[str]:
    """Windows: stdout and stderr in UTF-8 whatever the console's code page (GBK there: the JSON of a run printed to a
    file or a pipe without ``-X utf8`` ended in UnicodeEncodeError at a nickname's emoji).  A console or a stream
    already in UTF-8 is left as it is; elsewhere nothing (macOS as before).  The names of the streams it changed."""
    windows = oscompat.IS_WINDOWS if windows is None else windows
    if not windows:
        return []
    changed = []
    for name, stream in (streams or {"stdout": sys.stdout, "stderr": sys.stderr}).items():
        encoding = str(getattr(stream, "encoding", "") or "").lower().replace("_", "-")
        if encoding in ("utf-8", "utf8") or not hasattr(stream, "reconfigure"):
            continue
        try:
            stream.reconfigure(encoding="utf-8")
            changed.append(name)
        except (OSError, ValueError):
            pass
    return changed


def private_dir(path: Path) -> Path:
    path.mkdir(parents=True, exist_ok=True)
    os.chmod(str(path), 0o700)
    return path


# ── configuration ────────────────────────────────────────────────────────────

def find_node(configured: str = "") -> Optional[str]:
    candidates = [configured] if configured else []
    candidates += [shutil.which("node") or "", str(Path.home() / ".local/bin/node"), "/opt/homebrew/bin/node", "/usr/local/bin/node"]
    for c in candidates:
        path = os.path.expanduser(c) if c else ""
        if path and os.path.isfile(path) and os.access(path, os.X_OK):
            return path
    return None


def _number(raw: dict, key: str, default, low, high, *, integer: bool = False):
    value = raw.get(key, default)
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not (low <= value <= high) or (integer and int(value) != value):
        raise ToolError(f"配置 {key} 要是 {low} 到 {high} 之间的{'整数' if integer else '数'}（现在是 {value!r}）", EXIT_USAGE)
    return int(value) if integer else float(value)


def load_config(path: Optional[str]) -> dict:
    """The tool's settings (a JSON file; tools/creator_invite/config.example.json), checked. Ids and the contact live only there."""
    raw: dict = {}
    if path:
        try:
            raw = json.loads(Path(path).expanduser().read_text(encoding="utf-8-sig"))   # (Windows editors may add a BOM)
        except (OSError, ValueError) as e:
            raise ToolError(f"读不了配置文件 {path}：{e}", EXIT_USAGE)
        if not isinstance(raw, dict):
            raise ToolError("配置文件要是一个 JSON 对象", EXIT_USAGE)
    cfg: dict = {"config_path": str(path or "")}
    cfg["node"] = find_node(str(raw.get("node") or ""))
    cfg["dy_dir"] = Path(os.path.expanduser(str(raw.get("dy_dir") or "~/Desktop/douyin-engineering"))).resolve()
    cfg["jst_dir"] = Path(os.path.expanduser(str(raw.get("jst_dir") or "~/Desktop/jushuitan-engineering"))).resolve()
    cfg["cdp_endpoint"] = str(raw.get("cdp_endpoint") or "http://127.0.0.1:9222")
    if not re.match(r"^(https?|wss?)://[^\s]{3,200}$", cfg["cdp_endpoint"]):
        raise ToolError("配置 cdp_endpoint 要是调试 Chrome 的地址，比如 http://127.0.0.1:9222", EXIT_USAGE)
    for key in ("dy_expect_shop_id", "jst_expect_uid"):
        value = str(raw.get(key) or "").strip()
        if not DIGITS.match(value):
            raise ToolError(f"配置 {key} 必填（数字）：每条平台命令都先核对登录的是不是这个账号", EXIT_USAGE)
        cfg[key] = value
    cfg["invite_wechat"] = str(raw.get("invite_wechat") or "").strip()
    cfg["invite_phone"] = str(raw.get("invite_phone") or "").strip()
    if cfg["invite_wechat"] and not WECHAT.match(cfg["invite_wechat"]):
        raise ToolError("配置 invite_wechat 不是邀约抽屉认的微信号格式", EXIT_USAGE)
    if cfg["invite_phone"] and not PHONE.match(cfg["invite_phone"]):
        raise ToolError("配置 invite_phone 不是邀约抽屉认的手机号格式", EXIT_USAGE)
    if not cfg["invite_wechat"] and not cfg["invite_phone"]:
        raise ToolError("配置 invite_wechat / invite_phone 至少要一个：邀约卡上给达人看的联系方式", EXIT_USAGE)
    cfg["brand"] = str(raw.get("brand") or "").strip()
    # 卡上的专属佣金：0（默认）= 不开，卡只为让达人加微信，佣金到微信里谈（用户 2026-10-29 下午）；1–25 = 卡一发出去
    # 平台就给卡上的商品开这个比例的长期专属佣金
    cfg["commission_rate"] = _number(raw, "commission_rate", 0, 0, COMMISSION_CAP, integer=True)
    rights = raw.get("rights", ["free-sample"])               # 2026-10-29 下午：只勾免费申样
    if not isinstance(rights, list) or any(r not in RIGHT_WORDS for r in rights) or len(set(rights)) != len(rights):
        raise ToolError(f"配置 rights 要是 {', '.join(RIGHT_WORDS)} 里的几个（也可以一个都不勾）", EXIT_USAGE)
    if ("high-commission" in rights) != bool(cfg["commission_rate"]):
        raise ToolError("配置 rights 里的 high-commission（专属高佣）和 commission_rate 要一起有、一起没有：勾专属高佣就写比例，"
                        "不开专属佣金就别勾", EXIT_USAGE)
    cfg["rights"] = list(rights)
    # 0（默认）= 不看库存：能挂上卡的都配（老板 2026-10-29）；大于 0 才按款号查聚水潭的可用库存、不配缺货的
    cfg["min_stock"] = _number(raw, "min_stock", 0, 0, 100000, integer=True)
    products = raw.get("products")
    if not isinstance(products, list) or not 1 <= len(products) <= 5:
        raise ToolError("配置 products 要列 1 到 5 款商品（一张卡最多 5 款）：{id, name, price, styles}", EXIT_USAGE)
    cfg["products"] = []
    for p in products:
        if not isinstance(p, dict):
            raise ToolError("products 的每一项要是一个对象", EXIT_USAGE)
        pid, name, styles = str(p.get("id") or ""), str(p.get("name") or "").strip(), p.get("styles", [])
        price = p.get("price")
        if not PRODUCT_ID.match(pid) or not name or isinstance(price, bool) or not isinstance(price, (int, float)) or price <= 0:
            raise ToolError("products 的每一项要有 id（抖音商品 ID）、name、price（元）", EXIT_USAGE)
        if (not isinstance(styles, list) or (cfg["min_stock"] and not styles)
                or not all(isinstance(s, str) and STYLE_CODE.match(s) for s in styles)):
            raise ToolError(f"商品 {name} 的 styles 要是聚水潭的款号（min_stock 大于 0 时必填，查真实可用库存用）", EXIT_USAGE)
        cfg["products"].append({"id": pid, "name": name, "price": float(price), "styles": list(styles)})
    if len({p["id"] for p in cfg["products"]}) != len(cfg["products"]):
        raise ToolError("products 里有重复的商品", EXIT_USAGE)
    find = dict(DEFAULT_FIND)
    find.update(raw.get("find") or {})
    if not re.match(r"^\d{4,15}(,\d{4,15})*$", str(find.get("goods_category"))):
        raise ToolError("配置 find.goods_category 要是细分类目编号（帽子是 1000003461）", EXIT_USAGE)
    for key in ("price_min", "price_max"):
        _number(find, key, find.get(key), 0, 1000000)
    queries = find.get("queries")
    if not isinstance(queries, list) or not 1 <= len(queries) <= 10:
        raise ToolError("配置 find.queries 要是 1 到 10 组筛选", EXIT_USAGE)
    for q in queries:
        if not isinstance(q, dict):
            raise ToolError("find.queries 的每一组要是一个对象", EXIT_USAGE)
        for key in ("fans_min", "fans_max", "sales_min", "sales_max"):
            if key in q:
                _number(q, key, q[key], 0, 10 ** 10, integer=True)
        for key in ("level_min", "level_max"):
            if key in q:
                _number(q, key, q[key], 0, 7, integer=True)
        _number(q, "pages", q.get("pages", 1), 1, 5, integer=True)
        _number(q, "page", q.get("page", 1), 1, 500, integer=True)
    # 抖音那边也找（用户 2026-10-29）：百应达人广场的只读搜索，参数原样写在配置里（douyin-engineering 的 buyin authors-*）
    dy_queries = find.get("dy_queries") or []
    if not isinstance(dy_queries, list) or len(dy_queries) > 10:
        raise ToolError("配置 find.dy_queries 要是 0 到 10 组抖音达人广场的搜索", EXIT_USAGE)
    for q in dy_queries:
        args = q.get("args") if isinstance(q, dict) else None
        if (not isinstance(args, list) or not 2 <= len(args) <= 30 or not all(isinstance(a, str) for a in args)
                or args[0] != "buyin" or not re.match(r"^authors-[a-z-]{2,30}$", args[1])):
            raise ToolError("find.dy_queries 的每一组要写 args：[\"buyin\", \"authors-…\", \"--参数=值\", …]（只读的找达人命令）", EXIT_USAGE)
        for a in args[2:]:
            name = a.split("=", 1)[0]
            if not re.match(r"^--[a-z][a-z0-9-]{0,40}(=[^\s]{1,120})?$", a) or name in DY_SEARCH_FORBIDDEN:
                raise ToolError(f"find.dy_queries 里的参数 {a[:60]} 不行：只写筛选和页数（{'、'.join(DY_SEARCH_FORBIDDEN)} 由工具管或不许用）", EXIT_USAGE)
    find["dy_queries"] = dy_queries
    # 以前的清单里已经看过的人（一行一个抖音号的文件）：达人广场又找到她也不再到聚水潭查（2026-11-17：每天的清单只查得了
    # dy_lookup_max 位，同样的搜索翻到的前几页总是前几天查过的那些人，名额都花在她们身上，翻得再深也轮不到新的人）
    skip_file = find.get("dy_skip_file") or ""
    if not isinstance(skip_file, str) or len(skip_file) > 500:
        raise ToolError("配置 find.dy_skip_file 要是一个文件的路径（一行一个抖音号），不用就不写", EXIT_USAGE)
    find["dy_skip_file"] = skip_file
    skip_ids({"find": find})                   # （读不了：现在就停，不等聚水潭那边找完了才发现）
    find["dy_lookup_max"] = _number(find, "dy_lookup_max", find.get("dy_lookup_max", 60), 0, 500, integer=True)
    # 抖音那几组搜索一份清单最多读几页（2026-11-23，``DyPager``）：0 = 关（默认），每组照写的 --pages 从第 1 页读、和以前一样；
    # 只有 day（有 day 文件夹）用它。只在配置里写了才记进 find（没写时清单的 settings 一个字都不变）
    if "dy_page_budget" in find:
        find["dy_page_budget"] = _number(find, "dy_page_budget", find["dy_page_budget"], 0, DY_PAGE_BUDGET_MAX, integer=True)
        if find["dy_page_budget"]:
            for q in dy_queries:
                for a in q["args"][2:]:
                    if a.split("=", 1)[0] == "--pages" and not (re.match(r"^--pages=\d{1,3}$", a) and 1 <= int(a[8:]) <= 50):
                        raise ToolError(f"find.dy_page_budget 开着时，find.dy_queries 每组的 --pages 要写成 --pages=页数（1 到 50：一次最多读几页），"
                                        f"现在是 {a[:60]}", EXIT_USAGE)
    # 运营点名的抖音号（2026-11-25，``find_named``）：只在配置里写了才记进 find（没写时清单的 settings 一个字都不变）
    if "named" in find:
        find["named"] = check_named(find["named"])
    cfg["find"] = find
    rules = dict(DEFAULT_RULES)
    rules.update(raw.get("rules") or {})
    rules["fans_price_min"] = _number(rules, "fans_price_min", 0, 0, 500)   # 档位最高「500元以上」：再高谁都进不来
    rules["single_brand_max"] = _number(rules, "single_brand_max", 50.0, 0, 100)
    rules["matrix_min"] = _number(rules, "matrix_min", 2, 0, 100, integer=True)
    rules["suspect_hat_share"] = _number(rules, "suspect_hat_share", 90.0, 0, 100)
    rules["hidden_sales_price_ok"] = _number(rules, "hidden_sales_price_ok", 0, 0, 100000)
    rules["own_clothing_brand_min"] = _number(rules, "own_clothing_brand_min", 0.0, 0, 100)
    _flag(rules, "fetch_brand_portrait", "rules")
    if not isinstance(rules["own_clothing_words"], str):
        raise ToolError("配置 rules.own_clothing_words 要是正则字符串", EXIT_USAGE)
    for key in ("own_brand_words", "own_brand_except", "own_clothing_words"):
        try:
            re.compile(str(rules[key] or ""))
        except re.error as e:
            raise ToolError(f"配置 rules.{key} 不是正则表达式：{e}", EXIT_USAGE)
    for key in ("drop_ids", "keep_ids"):
        ids = rules.get(key)
        if not isinstance(ids, list) or not all(isinstance(x, str) and AWEME_ID.match(x) for x in ids):
            raise ToolError(f"配置 rules.{key} 要是抖音号的列表", EXIT_USAGE)
    cats = rules.get("categories")
    if not isinstance(cats, list) or not cats or not all(isinstance(c, str) and c in CATEGORY_ORDER for c in cats):
        raise ToolError(f"配置 rules.categories 要是 {'、'.join(CATEGORY_ORDER)} 里的一类或几类", EXIT_USAGE)
    rules["categories"] = [c for c in CATEGORY_ORDER if c in cats]
    cfg["rules"] = rules
    templates = dict(DEFAULT_TEMPLATES)
    templates.update(raw.get("templates") or {})
    if "own_clothing" in templates and not isinstance(templates["own_clothing"], str):
        raise ToolError("配置 templates.own_clothing 要是非空字符串", EXIT_USAGE)
    cfg["templates"] = {}
    for key, label in TEMPLATE_NAMES.items():
        if key not in templates:
            continue
        text = str(templates.get(key) or "")
        if "{品牌}" in text:
            if not cfg["brand"]:
                raise ToolError("话术里有 {品牌}：在配置里写 brand", EXIT_USAGE)
            text = text.replace("{品牌}", cfg["brand"])
        if not text.strip() or js_length(text) > CONTENT_MAX:
            raise ToolError(f"{label}的话术要 1 到 {CONTENT_MAX} 字（现在 {js_length(text)} 字）", EXIT_USAGE)
        if re.search(r"顺丰|中通|圆通|申通|韵达|京东快递|邮政", text):
            raise ToolError(f"{label}的话术里写了快递公司：只写「包邮」", EXIT_USAGE)
        cfg["templates"][key] = text
    cfg["weekly_cap"] = _number(raw, "weekly_cap", 800, 1, 5000, integer=True)
    # 每天最多发几张；0（默认）= 不限（2026-10-29 先加了 20 张一天，同天用户说去掉：发不发由用户说了算，节奏靠 wait_between）
    cfg["daily_cap"] = _number(raw, "daily_cap", 0, 0, 1000, integer=True)
    # 发的先后：category（默认）= 清单的顺序（小达人、中大博主、专场型）；mixed = 三类轮流、每类里最合适的先发（mix_categories），
    # 每天按 daily_cap 发一批时，每一批都是剩下的里面最合适的那些（用户 2026-10-29：合适的都留作候选，按天来发）
    cfg["send_order"] = str(raw.get("send_order") or "category")
    if cfg["send_order"] not in ("category", "mixed"):
        raise ToolError("配置 send_order 要是 category 或 mixed", EXIT_USAGE)
    cfg["quota_margin"] = _number(raw, "quota_margin", 50, 0, 5000, integer=True)
    cfg["gap_seconds"] = _number(raw, "gap_seconds", 3, 3, 60)
    wait = raw.get("wait_between", [15, 30])
    if (not isinstance(wait, list) or len(wait) != 2 or any(isinstance(w, bool) or not isinstance(w, (int, float)) for w in wait)
            or not 10 <= wait[0] <= wait[1] <= 600):
        raise ToolError("配置 wait_between 要是 [最少秒, 最多秒]，至少 10 秒", EXIT_USAGE)
    cfg["wait_between"] = [float(wait[0]), float(wait[1])]
    # 命令行没核实成功的一张卡，等几秒再查一次她的按钮（还是「邀约带货」= 卡没送到，停下；2026-10-31）
    cfg["recheck_after_seconds"] = _number(raw, "recheck_after_seconds", 20, 0, 600)
    cfg["plan_max_age_days"] = _number(raw, "plan_max_age_days", 3, 0.01, 30)
    # follow（达人回没回邀约卡，用户 2026-10-29）：北京时间几点到几点查、发卡后跟几天、一次最多查几位
    hours = raw.get("follow_hours", [9, 23])
    if (not isinstance(hours, list) or len(hours) != 2 or not all(isinstance(h, int) and not isinstance(h, bool) for h in hours)
            or not 0 <= hours[0] < hours[1] <= 24):
        raise ToolError("配置 follow_hours 要是 [开始点, 结束点]，北京时间 0 到 24 的整点，比如 [9, 23]", EXIT_USAGE)
    cfg["follow_hours"] = list(hours)
    cfg["follow_days"] = _number(raw, "follow_days", 14, 1, 60, integer=True)
    cfg["follow_max"] = _number(raw, "follow_max", 40, 1, 200, integer=True)
    cfg["home"] = Path(os.path.expanduser(str(raw.get("home") or DEFAULT_HOME)))
    # the platform CLI lock the worker's jobs take (tools/claude_relay/worker.py ``_cli_lock``: $CLAUDE_RELAY_HOME/platform/
    # cli.lock, ~/.claude-relay without it: the same rule, ``worker_cli_lock``); every call of plan / run / follow / day holds
    # it while it runs, and a call is kept short enough (``cli_lock_hold_seconds``) for a worker job waiting for it
    lock = str(raw.get("cli_lock") or "").strip()
    if len(lock) > 500:
        raise ToolError("配置 cli_lock 要是一个文件的路径", EXIT_USAGE)
    cfg["cli_lock"] = Path(os.path.expanduser(lock)) if lock else worker_cli_lock()
    cfg["cli_lock_wait"] = _number(raw, "cli_lock_wait_seconds", 3600, 1, 86400)
    cfg["cli_lock_hold"] = _number(raw, "cli_lock_hold_seconds", 40, 0, 3600)
    # the worker's config.json (relay_url, token / token_file): day's report and follow's alerts (where there is no Mac
    # notification) go to the admin's WeChat through the bot (POST /relay/notify, CLAUDE_RELAY_NOTIFY); "" = only files
    relay = raw.get("relay_config") or ""
    if not isinstance(relay, str) or len(relay) > 500:
        raise ToolError("配置 relay_config 要是 worker 的 config.json 的路径（不用就不写）", EXIT_USAGE)
    cfg["relay_config"] = relay.strip()
    cfg["picks"] = load_picks(raw.get("picks"))
    cfg["day"] = load_day(raw.get("day"))
    return cfg


def check_named(value) -> List[str]:
    """find.named: a list of 抖音号 (the tool's AWEME_ID), at most NAMED_MAX once a duplicate (also one that differs only in
    case) is dropped; the first spelling is kept, in the order written."""
    if not isinstance(value, list) or not all(isinstance(x, str) for x in value):
        raise ToolError("配置 find.named 要是抖音号的列表（运营点名要发的达人，一个一个写）", EXIT_USAGE)
    bad = [x for x in value if not AWEME_ID.match(x)]
    if bad:
        raise ToolError(f"配置 find.named 要是抖音号的列表（这些不像抖音号：{'、'.join(x[:40] for x in bad[:5])}）", EXIT_USAGE)
    out: List[str] = []
    seen: set = set()
    for x in value:
        if x.casefold() not in seen:
            seen.add(x.casefold())
            out.append(x)
    if len(out) > NAMED_MAX:
        raise ToolError(f"配置 find.named 最多写 {NAMED_MAX} 个抖音号（现在 {len(out)} 个，重复的不算）", EXIT_USAGE)
    return out


def named_ids(cfg: dict) -> List[str]:
    """The 抖音号 of find.named (none when it is not written)."""
    return list(cfg["find"].get("named") or [])


def worker_cli_lock() -> Path:
    """The worker's platform CLI lock (worker.py: ``HOME_DIR = Path(os.environ.get("CLAUDE_RELAY_HOME", ~/.claude-relay))``,
    ``HOME_DIR / "platform" / "cli.lock"``): a day run the worker starts inherits CLAUDE_RELAY_HOME."""
    return Path(os.environ.get("CLAUDE_RELAY_HOME", str(Path.home() / ".claude-relay"))) / "platform" / "cli.lock"


def _known_keys(block: dict, defaults: dict, name: str) -> dict:
    """``block`` over ``defaults``; a key that is not one of them is refused (a typo would quietly keep the default),
    except the ones starting with ``_`` (comments)."""
    if block is None:
        block = {}
    if not isinstance(block, dict):
        raise ToolError(f"配置 {name} 要是一个对象", EXIT_USAGE)
    unknown = sorted(k for k in block if k not in defaults and not str(k).startswith("_"))
    if unknown:
        raise ToolError(f"配置 {name} 里没有这几项：{'、'.join(unknown[:5])}（写错了？）", EXIT_USAGE)
    out = dict(defaults)
    out.update({k: v for k, v in block.items() if not str(k).startswith("_")})
    return out


def _flag(block: dict, key: str, name: str) -> bool:
    if not isinstance(block[key], bool):
        raise ToolError(f"配置 {name}.{key} 要是 true 或 false", EXIT_USAGE)
    return block[key]


def load_picks(raw) -> dict:
    """The ``picks`` block (DEFAULT_PICKS), checked."""
    p = _known_keys(raw, DEFAULT_PICKS, "picks")
    for key in ("one_brand_min", "female_min", "own_label_min", "single_brand_out", "female_min_high_price",
                "hat_competitor_brand_min", "hat_buyer_brand_max"):
        p[key] = _number(p, key, p[key], 0, 100)
    for key, high in (("lv2_price_min", 100000), ("lv2_sales_min", 100000), ("price_min", 100000), ("jst_price_max", 1000000),
                      ("late_price", 1000000), ("high_value_price_min", 100000), ("high_value_fans_price_min", 500),
                      ("extra_category_price_min", 100000)):
        p[key] = _number(p, key, p[key], 0, high)
    for key, high in (("min_level", 8), ("crowd_out_level", 8), ("late_level", 8), ("fans_min", 10 ** 10),
                      ("fans_need_sales_below", 10 ** 10), ("jst_fans_min", 10 ** 10), ("late_fans", 10 ** 10),
                      ("late_level_fans_min", 10 ** 10)):
        p[key] = _number(p, key, p[key], 0, high, integer=True)
    if p["score_profile"] not in ("legacy", "v2"):
        raise ToolError("配置 picks.score_profile 只能是 legacy 或 v2", EXIT_USAGE)
    if not p["allowed_categories"]:
        raise ToolError("配置 picks.allowed_categories 至少要有一个类目", EXIT_USAGE)
    for key in ("accessory_words", "out_crowds", "own_label_generic", "allowed_categories"):
        if not isinstance(p[key], list) or not all(isinstance(w, str) and w.strip() for w in p[key]):
            raise ToolError(f"配置 picks.{key} 要是一串字", EXIT_USAGE)
    if not isinstance(p["hat_competitor_words"], str):
        raise ToolError("配置 picks.hat_competitor_words 要是正则字符串", EXIT_USAGE)
    for key in ("sells_other", "company_words", "hat_competitor_words"):
        try:
            re.compile(str(p[key] or ""))
        except re.error as e:
            raise ToolError(f"配置 picks.{key} 不是正则表达式：{e}", EXIT_USAGE)
        p[key] = str(p[key] or "")
    for key in ("hold_brand_unknown", "hold_lv2", "hold_own_hat"):
        _flag(p, key, "picks")
    if not isinstance(p["force_ids"], list) or not all(isinstance(x, str) and AWEME_ID.match(x) for x in p["force_ids"]):
        raise ToolError("配置 picks.force_ids 要是抖音号的列表", EXIT_USAGE)
    if not isinstance(p["portraits_file"], str) or len(p["portraits_file"]) > 500:
        raise ToolError("配置 picks.portraits_file 要是一个文件的路径（不写就用 <home>/portraits/portraits.json）", EXIT_USAGE)
    return p


def load_day(raw) -> dict:
    """The ``day`` block (DEFAULT_DAY), checked."""
    d = _known_keys(raw, DEFAULT_DAY, "day")
    _flag(d, "send", "day")
    _flag(d, "advance_pages", "day")
    d["count"] = _number(d, "count", d["count"], 1, COUNT_MAX, integer=True)
    hours = d["hours"]
    if (not isinstance(hours, list) or len(hours) != 2 or not all(isinstance(h, int) and not isinstance(h, bool) for h in hours)
            or not 0 <= hours[0] < hours[1] <= 24):
        raise ToolError("配置 day.hours 要是 [开始点, 结束点]，北京时间 0 到 24 的整点，比如 [10, 20]", EXIT_USAGE)
    d["hours"] = list(hours)
    d["rolling_cap"] = _number(d, "rolling_cap", d["rolling_cap"], 1, 1000, integer=True)
    d["undelivered_wait_minutes"] = _number(d, "undelivered_wait_minutes", d["undelivered_wait_minutes"], 0, 600)
    d["brand_retry_minutes"] = _number(d, "brand_retry_minutes", d["brand_retry_minutes"], 0, 600)
    d["seen_days"] = _number(d, "seen_days", d["seen_days"], 0, 60)
    if not isinstance(d["seen_excluded_from"], str) or not re.match(r"^(P[\w-]{1,40})?$", d["seen_excluded_from"]):
        raise ToolError("配置 day.seen_excluded_from 要是一个清单编号（P…）或者空着", EXIT_USAGE)
    if not isinstance(d["also_plans"], list) or not all(isinstance(x, str) and PLAN_ID.match(x) for x in d["also_plans"]):
        raise ToolError("配置 day.also_plans 要是清单编号（P…）的列表", EXIT_USAGE)
    retry = d["rate_limit_retry_min"]
    if (isinstance(retry, bool) or not isinstance(retry, int)
            or not (retry == 0 or RATE_RETRY_MIN[0] <= retry <= RATE_RETRY_MIN[1])):
        raise ToolError(f"配置 day.rate_limit_retry_min 要是 0（限流停了不自己再试）或者 {RATE_RETRY_MIN[0]} 到 {RATE_RETRY_MIN[1]} "
                        f"之间的整数（分钟以后自己再试一次），现在是 {retry!r}", EXIT_USAGE)
    return d


def check_clis(cfg: dict, need: tuple = ("dy", "jst")) -> None:
    if not cfg["node"]:
        raise ToolError("找不到 node：在配置的 node 里写上它的路径", EXIT_USAGE)
    for which in need:
        folder = cfg["dy_dir"] if which == "dy" else cfg["jst_dir"]
        cli = "bin/dy.mjs" if which == "dy" else "bin/jst.mjs"
        if not (folder / cli).is_file():
            raise ToolError(f"{folder} 里没有 {cli}：配置 {which}_dir 写错了", EXIT_USAGE)


# ── the command lines ────────────────────────────────────────────────────────

class CliResult:
    def __init__(self, argv: List[str], exit_code: Optional[int], stdout: str, stderr: str, seconds: float, timed_out: bool = False,
                 which: str = ""):
        self.argv, self.exit_code, self.stdout, self.stderr, self.seconds, self.timed_out = argv, exit_code, stdout, stderr, seconds, timed_out
        self.which = which                                # "dy" / "jst": whose words ``wall`` reads
        self.data = None
        try:
            parsed = json.loads(stdout) if stdout.strip() else None
            self.data = parsed if isinstance(parsed, dict) else None
        except ValueError:
            self.data = None

    def said(self) -> str:
        """The CLI's own words on stderr, for the operator (one line, at most 300 characters): its last error line
        (「[CODE] …」, how both CLIs say what went wrong), else its last line (a trailing note says less)."""
        lines = [l.strip() for l in self.stderr.strip().splitlines() if l.strip()]
        tagged = [l for l in lines if re.match(r"^\[[A-Z_]+\]", l)]
        return ((tagged or lines or [""])[-1])[:300]

    def unverifiable(self) -> bool:
        return self.exit_code != 0 and IDENTITY_UNVERIFIABLE in self.stderr

    def wall(self) -> Optional[str]:
        """A 76's kind (``wall_kind``); None for any other exit."""
        return wall_kind(self.which, self.stderr) if self.exit_code == EXIT_WALL else None


class CliBusy(ToolError):
    """The platform CLI lock (the worker's ``cli.lock``) was not had within ``cli_lock_wait_seconds``: nothing ran."""


class StopAsked(ToolError):
    """A day run asked to stop: the next platform command is not started (a plan's reads: nothing is lost)."""


# Between two calls of this tool, so close that a worker job polling for the lock (every 0.5 s: platforms.CliLock)
# would hardly ever see it free, this tool lets the lock go for up to this long before it takes it again: the part of
# the pacing gap (``gap_seconds`` from the last request, the shared stamp) the next call's wrapper would have waited
# inside the lock anyway, so it costs no time and changes no gap.
CLI_LOCK_YIELD_SEC = 1.0
CLI_LOCK_YIELD_MIN_SEC = 0.6
CLI_LOCK_POLL_SEC = 0.5
# How long one call may hold the lock (``cli_lock_hold_seconds``, default 40 s; a drafting job waits 60 s for it,
# tools/claude_relay/draft_context.py): the reads of many creators at once are cut into calls short enough, estimated
# from the settings (``batch_fit``): every request waits max(gap_seconds, the CLI's --pause-ms) and takes REQUEST_SEC.
REQUEST_SEC = 1.0


def per_request_seconds(cfg: dict, pause_ms: float = 0) -> float:
    return max(float(cfg["gap_seconds"]), pause_ms / 1000.0) + REQUEST_SEC


def batch_fit(cfg: dict, per_item: int, fixed: int, pause_ms: float, most: int) -> int:
    """How many items (creators, pages) one call may carry so that it holds the lock at most ``cli_lock_hold_seconds``:
    ``per_item`` requests each and ``fixed`` more a call (the identity check of --expect-shop-id, a batch status read);
    at least 1, at most ``most``.  0 (the setting): ``most`` (the batch sizes before 2026-11-19)."""
    target = float(cfg.get("cli_lock_hold") or 0)
    if not target or most < 1:
        return max(most, 1)
    each = per_request_seconds(cfg, pause_ms)
    return max(1, min(most, int((target - fixed * each) // (per_item * each))))


class Clis:
    """Runs the two command lines through the pacing wrappers in one work folder (this run's request log). ``stamp`` is the
    shared request clock: the time of the last platform request of ANY run that uses it (the ledger folder's ``last-request``).
    Every call holds the platform CLI lock the worker's jobs take (``cfg["cli_lock"]``, ~/.claude-relay/platform/cli.lock by
    default; oscompat: fcntl on macOS, msvcrt on Windows) for that call only, so the worker's sample-status and 百应-inbox
    jobs get in between the calls of a long plan; and nothing of this tool runs beside a worker's platform command."""

    def __init__(self, cfg: dict, workdir: Path, runner: Callable = subprocess.run, stamp: Optional[Path] = None,
                 stop: Optional[Callable[[], bool]] = None):
        self.cfg, self.workdir, self.runner = cfg, private_dir(workdir), runner
        self.stop = stop                                  # (a day run's plan: asked to stop, no further call starts)
        self.stamp = stamp or (self.workdir / "last-request")
        self.calls: List[List[str]] = []
        self._released = None                             # (monotonic) when this one let go of the lock last
        self._held = None                                 # the lock file while ``hold`` holds it across several calls

    def _take_lock(self):
        """The platform CLI lock, waited for up to ``cli_lock_wait_seconds`` (``CliBusy`` past it: nothing has run);
        a system without a file lock refuses (ToolError).  The open lock file; closing it lets go."""
        if self.stop is not None and self.stop():
            raise StopAsked("被要求停下（worker 停下或重启）：这条命令没跑")
        path = Path(self.cfg.get("cli_lock") or worker_cli_lock())
        path.parent.mkdir(parents=True, exist_ok=True)
        if self._released is not None:                    # (a call of ours just ended: let a waiting job in)
            time.sleep(self._gap_left())
        handle = oscompat.open_lock(path)
        wait = float(self.cfg.get("cli_lock_wait") or 3600)
        deadline = time.monotonic() + wait
        try:
            while not oscompat.try_lock(handle):
                if time.monotonic() >= deadline:
                    raise CliBusy(f"平台命令行的锁一直没等到（等了 {wait:g} 秒，{path}：worker 的平台命令还在跑）：这条命令没跑")
                time.sleep(CLI_LOCK_POLL_SEC)
        except oscompat.LockUnavailable as e:
            handle.close()
            raise ToolError(f"这台电脑上拿不了平台命令行的锁（{e}）：什么都不做", EXIT_FAILED)
        except BaseException:
            handle.close()
            raise
        return handle

    def _gap_left(self) -> float:
        """How long to let go of the lock between two calls of ours: what the pacing wrapper would still wait before the
        next request (the stamp: the last request's end in ms), at least CLI_LOCK_YIELD_MIN_SEC (more than a worker
        job's 0.5 s between two looks at the lock: it always gets in) and at most CLI_LOCK_YIELD_SEC; 0 when there is no
        stamp (no request was made through the wrappers: the fake node of the tests)."""
        try:
            last = float(self.stamp.read_text(encoding="utf-8").strip() or 0) / 1000.0
        except (OSError, ValueError):
            return 0.0
        left = last + float(self.cfg["gap_seconds"]) - time.time()
        return max(CLI_LOCK_YIELD_MIN_SEC, min(CLI_LOCK_YIELD_SEC, left))

    @contextlib.contextmanager
    def hold(self):
        """The platform CLI lock across several calls (run's ``attempt`` line and the send it is written for: the card is
        dated when the lock is had, never before a wait for it).  ``CliBusy`` when it is not had: nothing ran."""
        if self._held is not None:
            yield self
            return
        self._held = self._take_lock()
        try:
            yield self
        finally:
            self._held.close()
            self._held = None
            self._released = time.monotonic()

    def env(self, which: str) -> dict:
        env = dict(os.environ)
        env.pop("DY_TRANSPORT", None)                    # always the page transport (the one the wrapper paces)
        env.update({
            "CREATOR_INVITE_CLI_ROOT": str(self.cfg["dy_dir"] if which == "dy" else self.cfg["jst_dir"]),
            "CREATOR_INVITE_GAP_MS": str(int(self.cfg["gap_seconds"] * 1000)),
            "CREATOR_INVITE_STAMP": str(self.stamp),
            "CREATOR_INVITE_REQUEST_LOG": str(self.workdir / "requests.jsonl"),
            "NO_COLOR": "1",
        })
        env["DY_CDP_ENDPOINT" if which == "dy" else "JST_CDP_ENDPOINT"] = self.cfg["cdp_endpoint"]
        return env

    def run(self, which: str, args: List[str], timeout: float) -> CliResult:
        wrapper = TOOL_DIR / ("paced-dy.mjs" if which == "dy" else "paced-jst.mjs")
        argv = [str(self.cfg["node"]), str(wrapper), *args]
        handle = self._take_lock() if self._held is None else None    # (CliBusy: not run, not counted)
        self.calls.append(list(args))
        started = time.monotonic()
        try:
            # (UTF-8 whatever this computer's locale: the command lines print UTF-8; Windows' would be GBK)
            done = self.runner(argv, cwd=str(self.workdir), env=self.env(which), capture_output=True, text=True,
                               encoding="utf-8", timeout=timeout)
        except subprocess.TimeoutExpired as e:
            out = e.stdout if isinstance(e.stdout, str) else (e.stdout or b"").decode("utf-8", "replace")
            err = e.stderr if isinstance(e.stderr, str) else (e.stderr or b"").decode("utf-8", "replace")
            return CliResult(args, None, out, err, time.monotonic() - started, timed_out=True, which=which)
        finally:
            if handle is not None:
                handle.close()
                self._released = time.monotonic()
        return CliResult(args, done.returncode, done.stdout or "", done.stderr or "", time.monotonic() - started, which=which)

    def requests(self) -> Dict[str, int]:
        counts = {"dy": 0, "jst": 0}
        try:
            for line in (self.workdir / "requests.jsonl").read_text(encoding="utf-8").splitlines():
                try:
                    which = json.loads(line).get("cli", "?")
                except (ValueError, AttributeError):
                    continue
                counts[which] = counts.get(which, 0) + 1
        except OSError:
            pass
        return counts


STATUS_PAUSE_MS, FOLLOW_PAUSE_MS, PORTRAIT_PAUSE_MS = 3000, 4000, 3000   # the --pause-ms of those reads (portrait: its default)


def status_read(cfg: dict, clis: "Clis", ids: List[str], args_for: Callable[[List[str]], List[str]], timeout: float,
                pause_ms: float) -> CliResult:
    """``buyin author-invite-status`` for ``ids``, cut into calls of ``batch_fit`` creators (one search each, plus the
    identity check and a status read a call): one answer as one call would give it (``creators`` in order, the week's
    quotas once each).  The first call that does not answer whole is returned as it is (what it said, its exit code)."""
    size = batch_fit(cfg, 1, 2, pause_ms, len(ids))
    merged: dict = {"creators": [], "summary": {"weeklyQuotas": []}}
    last: Optional[CliResult] = None
    took = 0.0
    for start in range(0, len(ids), size):
        result = clis.run("dy", args_for(ids[start:start + size]), timeout)
        if result.timed_out or result.exit_code != 0 or result.data is None:
            return result
        last, took = result, took + result.seconds
        merged["creators"] += [c for c in result.data.get("creators") or [] if isinstance(c, dict)]
        for q in (result.data.get("summary") or {}).get("weeklyQuotas") or []:
            if isinstance(q, dict) and q not in merged["summary"]["weeklyQuotas"]:
                merged["summary"]["weeklyQuotas"].append(q)
    if last is None:
        return CliResult([], 0, json.dumps(merged), "", 0.0)
    return CliResult(last.argv, 0, json.dumps({**last.data, **merged}, ensure_ascii=False), last.stderr, took)


def must_read(result: CliResult, what: str) -> dict:
    """A read's JSON, or the stop / failure it ended with."""
    if result.exit_code in STOP_EXITS:
        raise StopRun(f"{what}：{STOP_EXITS[result.exit_code]}，立刻停下。命令行说：{result.said()}", result.exit_code,
                      wall=result.wall())
    if result.unverifiable():
        raise StopRun(f"{what}：{LOGIN_HINT}。命令行说：{result.said()}")
    if result.timed_out:
        raise ToolError(f"{what}：命令行超时")
    if result.exit_code != 0 or result.data is None:
        raise ToolError(f"{what}：命令行退出码 {result.exit_code}。{result.said()}")
    return result.data


# ── the ledger ───────────────────────────────────────────────────────────────

class Ledger:
    """invites.jsonl：一行一件事，只追加、0600。``attempt`` 在执行之前写（并 fsync）：有 attempt、没有说明「没发出去」
    的 result 的抖音号，永远不再发——哪怕进程在两行之间死掉。"""

    def __init__(self, folder: Path, clock: Callable = now_bjt):
        self.folder = private_dir(folder)
        self.path = folder / "invites.jsonl"
        self._lock_fd: Optional[int] = None
        self.clock = clock                                # the time a line is written at (the day run's own clock)

    def lock(self) -> None:
        """The ledger's lock (one run at a time; follow skips a round while a run sends): a real lock on Windows too
        (``oscompat.try_lock``); a system without one refuses to go on."""
        fd = os.open(str(self.folder / "invites.lock"), os.O_WRONLY | os.O_CREAT, 0o600)
        try:
            taken = oscompat.try_lock(fd)
        except oscompat.LockUnavailable as e:
            os.close(fd)
            raise ToolError(f"这台电脑上拿不了台账的锁（{e}）：什么都不做", EXIT_FAILED)
        if not taken:
            os.close(fd)
            raise ToolError(f"另一个 run 正在用这个台账（{self.folder}）：等它结束", EXIT_USAGE)
        self._lock_fd = fd

    def unlock(self) -> None:
        if self._lock_fd is not None:
            oscompat.unlock(self._lock_fd)
            os.close(self._lock_fd)
            self._lock_fd = None

    def records(self) -> List[dict]:
        try:
            text = self.path.read_text(encoding="utf-8")
        except OSError:
            return []
        out = []
        for line in text.splitlines():
            try:
                rec = json.loads(line)
            except ValueError:
                continue                                  # a line cut by a crash: the attempt before it still counts
            if isinstance(rec, dict):
                out.append(rec)
        return out

    def append(self, record: dict) -> dict:
        rec = {"at": self.clock().isoformat(timespec="seconds"), **record}
        append_line(self.path, json.dumps(rec, ensure_ascii=False), sync=True)
        os.chmod(str(self.path), 0o600)
        return rec

    def _attempts(self) -> Dict[str, dict]:
        """attempt id → {aweme_id, at, sent (None = not known)}."""
        attempts: Dict[str, dict] = {}
        for rec in self.records():
            if rec.get("event") == "attempt" and rec.get("attempt"):
                attempts[rec["attempt"]] = {"aweme_id": rec.get("aweme_id"), "at": rec.get("at"), "sent": None}
            elif rec.get("event") == "result" and rec.get("attempt") in attempts:
                attempts[rec["attempt"]]["sent"] = rec.get("sent")
        return attempts

    def never_again(self) -> set:
        """抖音号：发出去了，或不知道发出去没有。"""
        return {a["aweme_id"] for a in self._attempts().values() if a["sent"] is not False}

    def unknown(self) -> List[str]:
        return [a["aweme_id"] for a in self._attempts().values() if a["sent"] is None]

    def sent_this_week(self, moment: datetime) -> int:
        return self.sent_since(week_start(moment))

    def sent_today(self, moment: datetime) -> int:
        return self.sent_since(moment.astimezone(BJT).replace(hour=0, minute=0, second=0, microsecond=0))

    def sent_since(self, start: datetime) -> int:
        """发出去了或不知道发出去没有的卡，从 ``start`` 起有几张（读不懂时间的也算上，宁多不少）。"""
        n = 0
        for a in self._attempts().values():
            if a["sent"] is False:
                continue
            try:
                at = datetime.fromisoformat(str(a["at"]))
            except ValueError:
                n += 1                                     # not readable: counted, never under-counted
                continue
            if at >= start:
                n += 1
        return n


# ── plan ─────────────────────────────────────────────────────────────────────

def percent(text) -> Optional[float]:
    m = re.match(r"^\s*(\d+(?:\.\d+)?)\s*%?\s*$", str(text or ""))
    return float(m.group(1)) if m else None


def hat_share(row: dict) -> Optional[float]:
    for g in row.get("recentGoods") or []:
        if isinstance(g, dict) and g.get("name") == "帽子":
            return percent(g.get("ratio"))
    return 0.0 if row.get("recentGoods") else None


def female_share(row: dict) -> Optional[float]:
    """粉丝画像只给占比最大的性别：「女性 96%」→ 96；「男性 62%」→ 38；没有就 None。"""
    sex = str((row.get("fans") or {}).get("sex") or "")
    m = re.match(r"^\s*(女性|男性)\s+(\d+(?:\.\d+)?)%", sex)
    if not m:
        return None
    value = float(m.group(2))
    return round(value if m.group(1) == "女性" else 100.0 - value, 2)


FANS_PRICE = re.compile(r"^\s*客单价\s*(?:(\d+)\s*-\s*(\d+)\s*元|(\d+)\s*元以下|(\d+)\s*元以上)")


def fans_price(row: dict):
    """粉丝画像里占比最大的客单价档（她的粉丝平时一单花多少）和这一档的下限：「客单价100-200元 30.88%」→ ("100-200元", 100.0)，
    「客单价25元以下」→ ("25元以下", 0.0)，「客单价500元以上」→ ("500元以上", 500.0)；画像里没有、读不懂就 (None, None)。"""
    return _price_band(str((row.get("fans") or {}).get("price") or ""))


def _price_band(text: str):
    m = FANS_PRICE.match(text)
    if not m:
        return None, None
    lo, hi, under, over = m.groups()
    if lo is not None:
        return f"{lo}-{hi}元", float(lo)
    if under is not None:
        return f"{under}元以下", 0.0
    return f"{over}元以上", float(over)


def fans_crowd(row: dict) -> Optional[str]:
    """粉丝画像里占比最大的人群：「精致妈妈 30.82%」→ 精致妈妈（平台写的 genz 写成 Z世代）；没有就 None。"""
    m = re.match(r"^\s*(\S+?)(?:\s+\d+(?:\.\d+)?%)?\s*$", str((row.get("fans") or {}).get("crowd") or ""))
    if not m:
        return None
    return "Z世代" if m.group(1).lower() == "genz" else m.group(1)


def band_min(band) -> float:
    return float(band.get("min") or 0) if isinstance(band, dict) and band.get("available") else 0.0


def sales_floor(row: dict) -> Optional[float]:
    """近 30 天销售额区间的下限（元）；平台没给（达人不公开，「无数据」）是 None。"""
    band = row.get("sales30d")
    return float(band.get("min") or 0) if isinstance(band, dict) and band.get("available") else None


def top_category(row: dict):
    """近 30 天卖得最多的细分品类和它的占比（%）；没有就 (None, 0)。"""
    best, share = None, 0.0
    for g in row.get("recentGoods") or []:
        value = percent(g.get("ratio")) if isinstance(g, dict) else None
        if value is not None and value > share:
            best, share = g.get("name"), value
    return best, share


def name_stem(nickname: str) -> str:
    """昵称里店名的那一段：第一个括号 / 点 / 横线 / 竖线 / 空格前面的（「小鹿（日常穿搭）」→「小鹿」，「木子-琳琳」→「木子」）；
    没有这些分隔的，整个昵称就是它自己。英文不分大小写（「Mia(…)」和「MIA-…」算同一家：2026-10-29 真遇到过只差大小写的同一家店）。"""
    text = re.sub(r"^[\W_]+", "", nickname or "")
    m = re.match(r"^([^（(•·\-|｜【\[\s]{2,})[（(•·\-|｜【\[\s]", text)
    return (m.group(1) if m else text).casefold()


def own_brand_reason(view: dict, rules: dict, stems: Dict[str, int]) -> Optional[str]:
    """专门带自己牌子的多半不接别人的货：名字像店铺 / 品牌号（名字里有 own_brand_except 的不算，比如「集合店」），或店铺
    矩阵号（同一个店名开头的号这次找到 ≥ matrix_min 个）。"""
    words, unless = str(rules["own_brand_words"] or ""), str(rules["own_brand_except"] or "")
    hit = re.search(words, view["nickname"]) if words else None
    if hit and not (unless and re.search(unless, view["nickname"])):
        return f"名字像店铺 / 品牌号（「{hit.group(0)}」）：多半专门带自己的牌子"
    stem = name_stem(view["nickname"])
    if rules["matrix_min"] > 0 and stem and stems.get(stem, 0) >= rules["matrix_min"]:
        return f"店铺矩阵号（这次找到 {stems[stem]} 个「{stem}」开头的号）：多半专门带自己的牌子"
    return None


def sample_risk_reason(row: dict, view: dict, rules: dict) -> Optional[str]:
    """可能骗样品自己用的：带货等级低、近 30 天卖得少、销售额不公开又等级不高、粉丝多卖得少。"""
    level = view["level"] or 0
    if level < rules["min_level"]:
        return f"带货等级 LV{level}（低于 LV{rules['min_level']}）：卖得少，骗样风险高"
    floor = sales_floor(row)
    if floor is None:
        minimum = rules["hidden_sales_price_ok"]
        if minimum > 0 and all(type(v) in (int, float) and v >= minimum
                               for v in (view.get("avg_price"), view.get("fans_price_low"))):
            return None
        if level < rules["hidden_sales_min_level"]:
            return f"近 30 天销售额不公开、带货等级只有 LV{level}：骗样风险高"
        return None
    if floor < rules["min_sales30d"]:
        return f"近 30 天销售额只有 {view['sales30d']}（低于 {rules['min_sales30d']:g} 元）：骗样风险高"
    fans = view["fans"] or 0
    if fans >= rules["sales_per_fan_from"] and floor / fans < rules["min_sales_per_fan"]:
        return (f"粉丝 {fans}、近 30 天销售额只有 {view['sales30d']}（每个粉丝不到 {rules['min_sales_per_fan']:g} 元）：粉多卖少，"
                "骗样风险高")
    return None


def classify(row: dict, rules: dict):
    """(类别, 不进清单的原因)：先看专场型，再按粉丝分中大博主（≥ 20 万）/ 小达人（5000 到 20 万，15～20 万也算）；太小的不进。"""
    fans = row.get("fansNum") or 0
    level = row.get("level") or 0
    if (row.get("channelBySales") == "直播" and band_min(row.get("sales30dLive")) >= rules["big_live_min"]
            and level >= rules["big_level_min"]):
        return "big", None
    if fans >= rules["mid_fans_min"]:
        return "mid", None
    if fans >= rules["small_fans_min"]:
        return "small", None
    return None, f"粉丝不到 {rules['small_fans_min']}"


def assign_products(avg_price, products: List[dict]) -> List[dict]:
    """主推：售价最接近达人件单价的那款（一样近取配置里靠前的）；附带：其余配得上的全部，按配置顺序（配置最多 5 款 = 一张卡的上限）。"""
    if not products:
        return []
    if isinstance(avg_price, (int, float)) and avg_price > 0:
        main = min(products, key=lambda p: (abs(p["price"] - avg_price), products.index(p)))
    else:
        main = products[0]
    return [main] + [p for p in products if p is not main]


def check_stock(cfg: dict, clis: Clis) -> List[dict]:
    if not cfg["min_stock"]:                              # 不看库存：一个请求都不发，每款都配
        return [{**p, "stock": None, "missing_styles": [], "in_stock": True} for p in cfg["products"]]
    out = []
    for p in cfg["products"]:
        stock, missing = 0, []
        for style in p["styles"]:
            data = must_read(clis.run("jst", ["goods-detail", f"--style-code={style}", f"--expect-uid={cfg['jst_expect_uid']}"], 300),
                             f"聚水潭查库存（{style}）")
            if not data.get("found"):
                missing.append(style)
            for sku in data.get("skus") or []:
                value = sku.get("availableStock")
                if isinstance(value, (int, float)) and not isinstance(value, bool) and value > 0:
                    stock += int(value)
        out.append({**p, "stock": stock, "missing_styles": missing, "in_stock": stock >= cfg["min_stock"]})
    return out


def find_creators(cfg: dict, clis: Clis, into: Optional[List[dict]] = None) -> List[dict]:
    """``into``: the rows are put there as they are read (what was read before a wall is still there when it raises)."""
    find, rows = cfg["find"], ([] if into is None else into)
    for q in find["queries"]:
        args = ["find", "--platform=DY", f"--goods-category={find['goods_category']}", f"--price-min={find['price_min']}",
                f"--price-max={find['price_max']}", "--not-added"]
        for key, flag in (("fans_min", "--fans-min"), ("fans_max", "--fans-max"), ("level_min", "--level-min"), ("level_max", "--level-max"),
                          ("sales_min", "--sales-min"), ("sales_max", "--sales-max")):
            if key in q:
                args.append(f"{flag}={int(q[key])}")
        first, pages = int(q.get("page", 1)), int(q.get("pages", 1))
        step = batch_fit(cfg, 1, 0, 0, pages)              # (one request a page; its account check is local)
        for page in range(first, first + pages, step):
            n = min(step, first + pages - page)
            data = must_read(clis.run("jst", [*args, f"--page={page}", f"--pages={n}", f"--expect-uid={cfg['jst_expect_uid']}"], 600),
                             "聚水潭找达人")
            if data.get("stopped"):
                # jst find hands back the pages it read before a later page was rate-limited, with exit 0: a wall all the same
                raise StopRun(f"聚水潭找达人：翻页时被限流，立刻停下。命令行说：{str(data['stopped'])[:200]}", EXIT_WALL,
                              wall=wall_kind("jst", str(data["stopped"])))
            got = [r for r in data.get("rows") or [] if isinstance(r, dict)]
            rows += got
            if not got:                                    # (the list ended before these pages)
                break
    return rows


def skip_ids(cfg: dict) -> set:
    """find.dy_skip_file 里的抖音号（一行一个，# 后面是注释，空行不算）；没写这一项是空的；文件读不了就停（用法错误：
    悄悄当成空的，一份清单的查询名额又全花在看过的人身上）。"""
    path = str(cfg["find"].get("dy_skip_file") or "")
    if not path:
        return set()
    try:
        text = Path(os.path.expanduser(path)).read_text(encoding="utf-8-sig")   # (Notepad may add a BOM)
    except (OSError, UnicodeDecodeError) as e:
        raise ToolError(f"读不了配置 find.dy_skip_file 写的文件（{path}）：{e}", EXIT_USAGE)
    return {line.split("#", 1)[0].strip() for line in text.splitlines()} - {""}


def plan_status_args(cfg: dict, ids: List[str]) -> List[str]:
    """plan 里查一批达人按钮的只读命令（抖音那边先查的和进清单前查的是同一条，同样的放慢）。"""
    return ["buyin", "author-invite-status", f"--aweme-id={','.join(ids)}", "--pause-ms=3000",
            f"--expect-shop-id={cfg['dy_expect_shop_id']}", "--no-open"]


def status_out_reason(answer: dict) -> str:
    """平台状态不是 1 的原因（先查的和进清单前查的一个说法：以后的清单靠 ``excluded`` 认出看过的人）。"""
    return f"平台状态不是「邀约带货」：{answer.get('button') or answer.get('why') or answer.get('status')}"


def early_status(cfg: dict, clis: Clis, batch: List[str], stubs: Dict[str, dict], out: dict) -> List[str]:
    """抖音那边新找到的一批（≤ STATUS_BATCH 位）先查百应的按钮（2026-11-18）：状态不是 1 的进 ``excluded``（原因和进清单前查到时
    一样，带 ``status``），数进 ``status_out``，不再到聚水潭查；状态 1 的答案记进 ``status``（进清单前不再查她）；回答里没有她、
    搜不到她（她是达人广场刚列出来的，搜不到多半是这次没读好）、状态读不懂的数进 ``status_unknown``，照以前的先后（先到聚水潭查，
    进清单前再查按钮）。回这一批里要到聚水潭查的抖音号（原来的先后）。
    76 / 77 / 79、核对不了登录：和进清单前那一次一样立刻停（``StopRun``）。别的出错、超时、读不懂：这一批和后面的都照以前的先后，
    这份清单不再先查（``status_failed`` 写着为什么，清单的 notes 里说一次）——不悄悄去掉谁。"""
    result = status_read(cfg, clis, batch, lambda ids: plan_status_args(cfg, ids), 900, STATUS_PAUSE_MS)
    if result.exit_code in STOP_EXITS or result.unverifiable():
        must_read(result, "抖音先查邀约状态")
    if result.timed_out or result.exit_code != 0 or result.data is None:
        said = result.said()
        out["status_failed"] = ("命令行超时" if result.timed_out
                                else f"命令行退出码 {result.exit_code}{'：' + said[:120] if said else ''}")
        out["status_unknown"] += len(batch)
        return list(batch)
    out["status_checked"] += len(batch)
    for q in (result.data.get("summary") or {}).get("weeklyQuotas") or []:
        if isinstance(q, dict) and q not in out["quotas"]:
            out["quotas"].append(q)
    by_id = {str(c.get("awemeId") or ""): c for c in result.data.get("creators") or [] if isinstance(c, dict)}
    look: List[str] = []
    for aweme in batch:
        s = by_id.get(aweme)
        status = s.get("status") if isinstance(s, dict) and s.get("found") is True else None
        if not isinstance(status, int) or isinstance(status, bool):
            out["status_unknown"] += 1
            look.append(aweme)
        elif status != NOT_INVITED:
            out["status_out"] += 1
            out["names"][aweme] = stubs[aweme]["nickname"]
            out["excluded"].append({**stubs[aweme], "reason": status_out_reason(s), "status": status})
        else:
            out["status"][aweme] = s
            look.append(aweme)
    return look


def dy_key(args: List[str]) -> str:
    """A 抖音 search's key in the cursor (``DyPager``): its args as the config writes them, without --pages / --page-from
    (a search whose filters were changed is another search: it starts again from page 1)."""
    return json.dumps([a for a in args if a.split("=", 1)[0] not in ("--pages", "--page-from")], ensure_ascii=False)


def _page(value) -> Optional[int]:
    return value if isinstance(value, int) and not isinstance(value, bool) and 1 <= value <= DY_PAGE_MAX else None


class DyPager:
    """find.dy_page_budget in a day run (2026-11-23): which pages of which 抖音 searches one list reads, and where each goes
    on next time.  The cursor (``<day folder>/dy-cursor.json``, next to the 聚水潭 ``cursor.json``, 0600): ``next`` =
    {``dy_key`` of a search: the page it goes on from}, ``turn`` = the key of the search served first next time, ``plan_id``
    = the list that moved it.  Starting with the search whose turn it is, each search reads min(its own --pages, the budget
    left) pages from its cursor (``--page-from=<cursor> --pages=<k>`` in place of its own --pages / --page-from; the pages
    it did read come off the budget), then the next one, until the budget is used up or every search was asked once.  The
    next list starts with the search the budget cut short (unless it was the first one asked: then with the one after it),
    else with the one after the last one asked (round robin).  A search whose answer says there is no more (the CLI's
    nextPage null: has_more false, or an empty page) starts again from page 1 next time; past DY_PAGE_MAX too.
    A rate-limit wall (``wall_kind``) on a search after an earlier one of this list brought rows ends the searching there:
    the list goes on with what was read, that search keeps its cursor and has the next turn (``stopped``).  Any other wall
    or stop, or a rate limit before any rows: ``must_read`` as without a budget (StopRun).  ``save`` writes the cursor; the
    day run calls it only after the plan's file was written, so a list that failed or was interrupted moves nothing on."""

    def __init__(self, queries: List[dict], budget: int, saved=None):
        self.budget = budget
        self.queries = []
        for q in queries:
            given = [a.split("=", 1)[1] for a in q["args"] if a.startswith("--pages=")]
            self.queries.append({"key": dy_key(q["args"]), "pages": int(given[-1]) if given and given[-1].isdigit() else 1,
                                 "base": [a for a in q["args"] if a.split("=", 1)[0] not in ("--pages", "--page-from")]})
        saved = saved if isinstance(saved, dict) else {}
        known = saved.get("next") if isinstance(saved.get("next"), dict) else {}
        self.cursor = {q["key"]: _page(known.get(q["key"])) or 1 for q in self.queries}
        keys = [q["key"] for q in self.queries]
        self.first = keys.index(saved["turn"]) if saved.get("turn") in keys else 0
        self.turn = self.first
        self.after = dict(self.cursor)                       # what ``save`` writes
        self.groups: List[dict] = []                         # what this list read: {group, from, pages, next, ended}
        self.read_pages = 0
        self.stopped: Optional[dict] = None                  # the rate limit that ended the searching: {group, from, said}

    @classmethod
    def load(cls, cfg: dict, folder: Path) -> "DyPager":
        try:
            saved = json.loads((folder / DY_CURSOR_FILE).read_text(encoding="utf-8-sig"))
        except (OSError, ValueError):
            saved = {}
        return cls(cfg["find"]["dy_queries"], cfg["find"]["dy_page_budget"], saved)

    def read(self, run: Callable[[List[str]], CliResult], have: bool = False) -> List[dict]:
        """The searches' answers, in the order asked (``run(args)``: one search command, the tool's own args added).
        ``have``: the list already has creators of its own (find.named's): a rate limit at the first search ends the
        searching too, as one after rows does."""
        answers: List[dict] = []
        left = self.budget
        for step in range(len(self.queries)):
            if left <= 0:
                break
            i = (self.first + step) % len(self.queries)
            q = self.queries[i]
            start, want = self.cursor[q["key"]], min(q["pages"], left)
            result = run([*q["base"], f"--page-from={start}", f"--pages={want}"])
            if result.exit_code == EXIT_WALL and result.wall() == RATE_LIMIT and (have or any(a.get("rows") for a in answers)):
                self.turn = i                                 # (its cursor as it was: the same pages again next time)
                self.stopped = {"group": i + 1, "from": start, "said": result.said()[:120]}
                break
            if result.exit_code == EXIT_USAGE and DY_OLD_CLI in result.stderr:
                raise ToolError("抖音命令行太旧，不认 --page-from（find.dy_page_budget 开着时要用它，接着上次的页往下读）："
                                "先更新抖音命令行（douyin-engineering）再出清单，或者把 find.dy_page_budget 改回 0；这次什么都没往后翻")
            data = must_read(result, "抖音达人广场找达人")
            got = data.get("pages")
            pages = got if isinstance(got, int) and not isinstance(got, bool) and 0 <= got <= want else want
            if "nextPage" in data:
                ended = data["nextPage"] is None
                go_on = _page(data["nextPage"]) or 1
            else:                                             # (a CLI that took --page-from says nextPage; just in case)
                ended = data.get("hasMore") is not True
                go_on = 1 if ended else _page(start + pages) or 1
            left -= pages
            self.read_pages += pages
            self.after[q["key"]] = go_on
            self.groups.append({"group": i + 1, "from": start, "pages": pages, "next": go_on, "ended": ended})
            # the next list: this search first when the budget cut it short (it read fewer than its own --pages), unless it
            # was the first one asked (a budget under one search's pages: then the next search, or one would have them all)
            short = want < q["pages"] and not ended
            self.turn = i if short and step > 0 else (i + 1) % len(self.queries)
            answers.append(data)
        return answers

    def summary(self) -> dict:
        """The plan's ``douyin.pages``."""
        return {"budget": self.budget, "read": self.read_pages, "from_group": self.first + 1, "next_group": self.turn + 1,
                "groups": self.groups, "stopped": self.stopped}

    def note(self) -> str:
        """The plan's note when a rate limit ended the searching (one line)."""
        s = self.stopped or {}
        return (f"抖音达人广场第 {s.get('group')} 组搜索被限流（{s.get('said')}）：这份清单只读了 {self.read_pages} / {self.budget} 页，"
                f"后面的组这次不搜，用已经读到的人出清单；第 {s.get('group')} 组下次还从第 {s.get('from')} 页读")

    def save(self, folder: Path, plan_id: str) -> None:
        data = {"next": {q["key"]: self.after[q["key"]] for q in self.queries}, "turn": self.queries[self.turn]["key"],
                "plan_id": plan_id}
        private_write(folder / DY_CURSOR_FILE, json.dumps(data, ensure_ascii=False, indent=1) + "\n")


def douyin_out() -> dict:
    """What ``find_on_douyin`` (and ``find_named``) count and gather."""
    return {"rows": [], "both": set(), "excluded": [], "found": 0, "new": 0, "looked_up": 0, "not_looked_up": 0, "stopped": None,
            "skipped": 0, "in_ledger": 0, "status_checked": 0, "status_out": 0, "status_unknown": 0,
            "status_failed": None, "status": {}, "quotas": [], "names": {}}


def look_up(cfg: dict, clis: Clis, queue: List[str], stubs: Dict[str, dict], out: dict, budget: int, *,
            source: str = "抖音", price_check: bool = True, go_on: bool = False) -> None:
    """The look-ups of ``queue`` (in order) into ``out``: one batch (≤ STATUS_BATCH, ≤ what ``budget`` still allows) of
    buttons read first (``early_status``), then one ``jst lookup`` each for the ones still 邀约带货 (or not read);
    a 聚水潭 rate limit ends the look-ups (``stopped``), 76 / 77 / 79 of the button read and 77 / 79 of a look-up stop
    the plan (StopRun).  ``price_check``: a 件单价 outside find.price_min～price_max keeps her out (the searches' rule;
    not for find.named).  ``go_on``: the list has creators already (find.named's): a button read the command line
    names a rate limit ends the look-ups instead (``stopped``), as a 聚水潭 one does."""
    at = 0
    while at < len(queue) and out["looked_up"] < budget and not out["stopped"]:
        # 一批最多还能查的位数：按钮是 1 的一批里全都查得了，不白查按钮
        batch = queue[at:at + min(STATUS_BATCH, budget - out["looked_up"])]
        at += len(batch)
        try:
            look = list(batch) if out["status_failed"] else early_status(cfg, clis, batch, stubs, out)
        except StopRun as e:
            if not (go_on and e.wall == RATE_LIMIT):
                raise
            at -= len(batch)                               # (not read, not looked up: counted below)
            out["stopped"] = f"先查百应按钮时平台限流（{str(e)[:120]}）：后面 {len(queue) - at} 位没查，过一会儿重新出清单再查"
            break
        for index, aweme in enumerate(look):
            stub = stubs[aweme]
            found = clis.run("jst", ["lookup", "--platform=DY", f"--no={aweme}", f"--expect-uid={cfg['jst_expect_uid']}"], 300)
            if found.exit_code == EXIT_WALL:
                # 聚水潭限流：不再往下查（不绕过；百应的按钮也不再先查），已经查到的照常进清单，没查的记个数——一份清单不因为这个作废
                left = min(budget - out["looked_up"], len(look) - index + len(queue) - at)
                out["not_looked_up"] += len(look) - index
                out["stopped"] = (f"聚水潭按抖音号查到第 {out['looked_up'] + 1} 位时限流（{found.said()[:120]}）：后面 {left} 位没查，"
                                  "过一会儿重新出清单再查")
                break
            out["looked_up"] += 1
            if found.exit_code in STOP_EXITS:
                raise StopRun(f"聚水潭按抖音号查达人：{STOP_EXITS[found.exit_code]}，立刻停下。命令行说：{found.said()}", found.exit_code)
            if found.exit_code != 0 or found.data is None:
                out["excluded"].append({**stub, "reason": f"聚水潭查这个号出错（退出码 {found.exit_code}）：{found.said()[:120]}"})
                continue
            daren = found.data.get("daren") if found.data.get("found") else None
            if not isinstance(daren, dict):
                out["excluded"].append({**stub, "reason": "聚水潭查不到这个号：没有粉丝画像和带货数据，规则筛不了，不进"})
                continue
            if daren.get("added"):
                out["excluded"].append({**stub, "reason": ADDED_WHY})
                continue
            price = daren.get("avgPrice")
            lo, hi = cfg["find"]["price_min"], cfg["find"]["price_max"]
            if price_check and isinstance(price, (int, float)) and not isinstance(price, bool) and not lo <= price <= hi:
                out["excluded"].append({**creator_view({**daren, "platformNo": aweme}), "source": source,
                                        "reason": f"件单价 {price} 元不在 {lo:g}～{hi:g} 元（和聚水潭那边一样的条件）"})
                continue
            out["rows"].append({**daren, "platformNo": aweme, "_source": source})
    out["not_looked_up"] += len(queue) - at


def find_on_douyin(cfg: dict, clis: Clis, known: set, invited: frozenset = frozenset(), pager: Optional[DyPager] = None, *,
                   named: frozenset = frozenset(), go_on: bool = False, search: bool = True,
                   jst_stopped: Optional[str] = None) -> dict:
    """百应达人广场那边找到的人（find.dy_queries 每组一条只读搜索）：聚水潭那边已经有的只记一笔「两边都有」；行上的按钮已经不是
    「邀约带货」（imStatus 不是 1：本店沟通过、禁用）的、已经在本店百应达人库里（inCrm）的不查也不进；find.dy_skip_file 里的人
    （以前的清单里看过的）不查也不进，只数一下（``skipped``）：查询名额留给没看过的人。其余的（``new``）：抖音号格式命令行不收的、
    台账里邀约过的（``invited``，``in_ledger``）不查、进 ``excluded``；剩下的按原来的先后一批一批（每批 STATUS_BATCH 位、最多还能
    查的位数）先查百应的按钮（``early_status``，2026-11-18：以前先查聚水潭，到进清单前才查按钮，一份清单 500 次聚水潭查询里 118 次
    花在按钮早就变了的人身上），还是「邀约带货」的（和没读到按钮的）每位到聚水潭按抖音号查一次（jst lookup，最多 dy_lookup_max
    位），拿到和 jst find 一样的行（粉丝画像、近 30 天带货品类和销售额），这样两边的人走同一套规则；聚水潭查不到的、已经在聚水潭
    「我的达人」里的、件单价不在 find.price_min～price_max 的不进。
    ``status``：先查到是 1 的那几位的答案（build_plan 进清单前不再查她们）；``quotas``：先查时浮层里的本周次数；``names``：先查掉的、
    台账里的这几位在达人广场的昵称（店铺矩阵号照样算上她们：以前她们到聚水潭查过、在行里）。
    ``pager``（day 里 find.dy_page_budget 开着时的 ``DyPager``）：搜索由它跑（每组从游标那页起、一份清单一共最多读那么多页）；
    没有它时每组照配置写的跑一次，和以前一样。
    运营点名的（find.named，2026-11-25，``find_named`` 在搜索之前查过）：``named``（她们的抖音号 casefold）里的人搜索又找到时只数进
    ``found``、不再查（清单里只有点名那一行）；``go_on``（点名的人已经有进得了清单的）：搜索、先查的按钮被命令行说是限流的墙停下时
    不停清单，停在那里（``search_stopped`` / ``stopped``），用读到的人出清单；``search`` False：不搜（前面聚水潭的搜索已经被限流）；
    ``jst_stopped``：点名的人到聚水潭查时已经限流，这边一位都不查。都不给时和以前一模一样。"""
    out = douyin_out()
    queries = cfg["find"].get("dy_queries") or []
    if not queries or not search:
        return out
    skip = skip_ids(cfg)                       # （读不了这个文件：还没搜就停下）
    order: List[str] = []
    names: Dict[str, dict] = {}
    tail = [f"--expect-shop-id={cfg['dy_expect_shop_id']}", "--no-open"]
    if pager is not None:                      # find.dy_page_budget 开着的 day：每组从哪页起、读几页由它定（DyPager）
        answers = pager.read(lambda args: clis.run("dy", [*args, *tail], 900), have=go_on)
    elif not go_on:                            # （每组照写的跑一次：和以前一样）
        answers = (must_read(clis.run("dy", [*q["args"], *tail], 900), "抖音达人广场找达人") for q in queries)
    else:                                      # 清单里已经有点名的人（find.named）：搜索被限流就停在那里，用读到的人出清单
        answers = []
        for index, q in enumerate(queries):
            result = clis.run("dy", [*q["args"], *tail], 900)
            if result.exit_code == EXIT_WALL and result.wall() == RATE_LIMIT:
                out["search_stopped"] = (f"抖音达人广场第 {index + 1} 组搜索被限流（{result.said()[:120]}）：后面的组这次不搜，"
                                         "用点名的达人和已经读到的人出清单")
                break
            answers.append(must_read(result, "抖音达人广场找达人"))
    for data in answers:
        for r in data.get("rows") or []:
            aweme = str(r.get("awemeId") or "") if isinstance(r, dict) else ""
            if not aweme or aweme in names:
                continue
            names[aweme] = r
            out["found"] += 1
            if aweme.casefold() in named:
                continue                       # 运营点名的（find.named）：find_named 已经查过她，清单里只有她一行
            if aweme in known:
                out["both"].add(aweme)
            elif r.get("imStatus") not in (None, NOT_INVITED):
                out["excluded"].append({"aweme_id": aweme, "nickname": str(r.get("nickname") or ""), "fans": r.get("fansNum"),
                                        "hat_share": None, "female_share": None, "source": "抖音",
                                        "reason": f"百应里的按钮已经不是「邀约带货」（状态 {r.get('imStatus')}：本店沟通过或不能邀约）"})
            elif r.get("inCrm") is True:
                out["excluded"].append({"aweme_id": aweme, "nickname": str(r.get("nickname") or ""), "fans": r.get("fansNum"),
                                        "hat_share": None, "female_share": None, "source": "抖音", "reason": "已经在本店百应达人库里"})
            elif aweme in skip:
                out["skipped"] += 1            # 以前的清单里看过了：不查、不进、也不记成「排除」（那份清单里有她为什么没进）
            else:
                order.append(aweme)
    out["new"] = len(order)
    stubs = {a: {"aweme_id": a, "nickname": str(names[a].get("nickname") or ""), "fans": names[a].get("fansNum"), "hat_share": None,
                 "female_share": None, "source": "抖音"} for a in order}
    queue: List[str] = []
    for aweme in order:                        # 不用查也知道进不了的：不花一次按钮、一次聚水潭
        if not AWEME_ID.match(aweme):
            out["excluded"].append({**stubs[aweme], "reason": "抖音号格式命令行不收"})
        elif aweme in invited:
            out["in_ledger"] += 1
            out["names"][aweme] = stubs[aweme]["nickname"]
            out["excluded"].append({**stubs[aweme], "reason": "台账里已经邀约过（或不知道上次发出去没有）"})
        else:
            queue.append(aweme)
    if jst_stopped:                            # 点名的人到聚水潭查时已经限流：这些人这次一个都不查
        out["stopped"] = jst_stopped
    look_up(cfg, clis, queue, stubs, out, cfg["find"]["dy_lookup_max"], go_on=go_on)
    return out


# ── find.named: the creators the operator names (2026-11-25) ─────────────────
# The boss hands the operator strong sellers by 抖音号; most never come up in the tool's searches, and picks.force_ids only
# works for one already on a list.  A named one is looked up the way one the 抖音 search found is (her button first, in
# the same batches, then ``jst lookup``: ``look_up``), before any search and whatever the searches return; she does not
# use up dy_lookup_max (the searches' budget) nor any search page (dy_page_budget), and find.dy_skip_file does not keep
# her from being looked up.  The ledger (never a second card; compared without case), rules.drop_ids and her button hold;
# no rule of the list keeps her off it (a rule that would have is shown as a flag), she takes none of --count's places
# (the count balances the searched categories; the caps bound what a day sends), and the day sends her first whatever
# the pick rules say.  One who got her card is never looked up again (the ledger says it); one kept off for a final
# reason (her button is not 邀约带货: the shop contacted her already; she is in my creators already) is remembered in the
# ledger folder's NAMED_FINAL_FILE (written once the plan's file is), not looked up again; a passing reason (a look-up
# error, 聚水潭 not knowing her, a rate limit) is tried again by the next plan.

def remembered_named(folder: Path) -> Dict[str, dict]:
    """{抖音号 casefold: what kept her off for good}: NAMED_FINAL_FILE in the ledger folder; {} when there is none or it
    cannot be read (she is then looked up once more: nothing is sent for it)."""
    try:
        data = json.loads((folder / NAMED_FINAL_FILE).read_text(encoding="utf-8-sig"))
    except (OSError, ValueError):
        return {}
    creators = data.get("creators") if isinstance(data, dict) else None
    return {str(k): v for k, v in creators.items() if isinstance(v, dict)} if isinstance(creators, dict) else {}


def remember_named(folder: Path, plan: dict) -> int:
    """After a plan's file was written: its named ones kept off for a final reason go into NAMED_FINAL_FILE (0600, written
    whole then moved into place; the first word on her is kept).  How many were added."""
    final = [e for e in plan.get("excluded") or [] if e.get("named") and e.get("final") and not e.get("remembered")]
    if not final:
        return 0
    store = remembered_named(folder)
    added = 0
    for e in final:
        key = str(e.get("aweme_id") or "").casefold()
        if not key or key in store:
            continue
        store[key] = {"aweme_id": e["aweme_id"], "nickname": str(e.get("nickname") or ""), "reason": str(e.get("reason") or "")[:300],
                      **({"status": e["status"]} if isinstance(e.get("status"), int) else {}),
                      "plan_id": plan.get("plan_id"), "at": plan.get("created_at")}
        added += 1
    if added:
        tmp = folder / (NAMED_FINAL_FILE + ".tmp")
        private_write(tmp, json.dumps({"kind": "creator-invite-named-final", "creators": store}, ensure_ascii=False, indent=1) + "\n")
        replace_file(tmp, folder / NAMED_FINAL_FILE)
    return added


def named_final(entry: dict) -> bool:
    """A named one kept off for good: remembered, her button not 邀约带货, or in my creators already."""
    status = entry.get("status")
    return bool(entry.get("remembered")) or (isinstance(status, int) and not isinstance(status, bool) and status != NOT_INVITED) \
        or entry.get("reason") == ADDED_WHY


def find_named(cfg: dict, clis: Clis, invited: set, remembered: Dict[str, dict]) -> dict:
    """The look-ups of find.named (``douyin_out``'s fields; ``rows`` as ``find_on_douyin`` gives them, source NAMED_SOURCE):
    the ledger's (``invited``, compared without case), rules.drop_ids' and the ``remembered`` ones are not looked up and
    are kept off with their reason; the others are looked up (``look_up``: their buttons first, then 聚水潭, every one of
    them, the price range not applied); one left without an answer after a 聚水潭 rate limit is kept off with that
    reason.  Every entry carries ``named: true``."""
    out = douyin_out()
    ids = named_ids(cfg)
    never = {str(a).casefold() for a in invited}
    drop = {a.casefold() for a in cfg["rules"]["drop_ids"]}
    stubs = {a: {"aweme_id": a, "nickname": "", "fans": None, "hat_share": None, "female_share": None, "source": NAMED_SOURCE,
                 "named": True} for a in ids}
    queue: List[str] = []
    for a in ids:
        fold = a.casefold()
        if fold in never:
            out["in_ledger"] += 1
            out["excluded"].append({**stubs[a], "reason": "台账里已经邀约过（或不知道上次发出去没有）"})
        elif fold in drop:
            out["excluded"].append({**stubs[a], "reason": "手动排除（配置 rules.drop_ids）"})
        elif fold in remembered:
            known = remembered[fold]
            out["excluded"].append({**stubs[a], "nickname": str(known.get("nickname") or ""), "remembered": True,
                                    **({"status": known["status"]} if isinstance(known.get("status"), int) else {}),
                                    "reason": f"以前的清单 {known.get('plan_id')} 查过：{known.get('reason')}；不再查"})
        else:
            queue.append(a)
    look_up(cfg, clis, queue, stubs, out, len(queue), source=NAMED_SOURCE, price_check=False)
    answered = {str(r.get("platformNo") or "") for r in out["rows"]} | {str(e.get("aweme_id") or "") for e in out["excluded"]}
    for a in queue:
        if a not in answered:                  # （聚水潭限流以后没查的：下次出清单再查）
            out["excluded"].append({**stubs[a], "reason": "聚水潭限流，这次没查：下次出清单再查"})
    return out


def creator_view(row: dict) -> dict:
    price, price_low = fans_price(row)
    return {
        "source": row.get("_source") or "聚水潭",
        "aweme_id": str(row.get("platformNo") or ""), "nickname": str(row.get("nickName") or ""),
        "fans": row.get("fansNum"), "sales30d": (row.get("sales30d") or {}).get("label") if isinstance(row.get("sales30d"), dict) else None,
        "avg_price": row.get("avgPrice"), "level": row.get("level"), "channel": row.get("channelBySales") or row.get("mainChannel"),
        "category_goods": row.get("category"), "hat_share": hat_share(row), "female_share": female_share(row),
        "fans_price": price, "fans_price_low": price_low, "fans_crowd": fans_crowd(row),
    }


# ── 品牌集中度（百应达人主页，近 30 天 TOP5；用户 2026-11-13）──────────────────────────
# 「只卖一个牌子或者是自己牌子」的不邀约。以前按品类猜（近 30 天一类货占 ≥ 90%），可一位 93% 卖一类货的达人，最大的牌子只占 5%。
# douyin-engineering 的只读命令 ``buyin author-portrait --aweme-id <抖音号> [--aweme-id …] --expect-shop-id=<n> --no-open``，
# 一次一批（每批就是一次状态查询里状态 1 的那几位：一份清单多出几次调用、几十个请求，不是几百个）。

BRAND_OTHER = "其他"                                         # 百应 TOP5 里「其他」那一行：不是一个牌子
BRAND_UNKNOWN = "品牌集中度不知道"
BRAND_CLI = ["buyin", "author-portrait"]


def _ratio_percent(value) -> Optional[float]:
    """百应给的占比（0–1）→ 百分数，一位小数；读不懂、超出 0–1 是 None。"""
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not 0 <= value <= 1:
        return None
    return round(float(value) * 100, 1)


def _brand_name(value) -> str:
    """牌子的名字放进清单：压成一行、去掉表格的竖线，最多 40 个字。"""
    return re.sub(r"\s+", " ", str(value or "").replace("|", "/")).strip()[:40]


def _top_named_category(items) -> Optional[str]:
    if not isinstance(items, list):
        return None
    named = [b for b in items if isinstance(b, dict) and _brand_name(b.get("name")) not in ("", BRAND_OTHER)]
    if not named:
        return None
    return _brand_name(max(named, key=lambda b: _num(b.get("ratio")) or 0)["name"])


def brand_view(entry) -> dict:
    """一位达人的品牌集中度（``author-portrait`` 回答里的一项）：``brand_top`` 最大的牌子（不算「其他」）、``brand_top_share``
    它的占比（%，一位小数）、``brand_top5`` 平台给的 TOP5 [[名字, %], …]（「其他」也在里面）。没找到她、列表是空的、只有「其他」、
    读不懂：名字和占比是 None（不知道）。"""
    out = {"brand_top": None, "brand_top_share": None, "brand_top5": []}
    if not isinstance(entry, dict) or entry.get("found") is not True:
        return out
    for b in entry.get("brandTop") or []:
        share = _ratio_percent(b.get("ratio")) if isinstance(b, dict) else None
        name = _brand_name(b.get("name")) if isinstance(b, dict) else ""
        if name and share is not None and len(out["brand_top5"]) < 6:
            out["brand_top5"].append([name, share])
    best = entry.get("topBrand") if isinstance(entry.get("topBrand"), dict) else {}
    name, share = _brand_name(best.get("name")), _ratio_percent(best.get("ratio"))
    if not name or name == BRAND_OTHER or share is None:     # topBrand 没给或读不懂：从 TOP5 里挑最大的那个牌子
        named = [b for b in out["brand_top5"] if b[0] != BRAND_OTHER]
        name, share = max(named, key=lambda b: b[1]) if named else ("", None)
    if name and share is not None:
        out["brand_top"], out["brand_top_share"] = name, share
    for src, dest in (("secondCategoryTop", "brand_second_cat"), ("thirdCategoryTop", "brand_third_cat")):
        cat = _top_named_category(entry.get(src))
        if cat:
            out[dest] = cat
    return out


def brand_portraits(cfg: dict, clis: Clis, ids: List[str], state: dict) -> Dict[str, dict]:
    """问一批达人的品牌集中度（只读；按 ``batch_fit`` 切成几次调用，每次拿平台命令行的锁不超过 cli_lock_hold_seconds），回 {抖音号: 回答里她那一项}（只有找到的）。问不了的时候回 {}、记进 ``state``，
    之后整份清单不再问（不知道的达人留在清单里、标「品牌集中度不知道」）：命令行没有这条命令（``missing``，旧的 douyin-engineering）、
    限流 76（``stopped``：也不再问别的抖音请求）、别的出错或超时（``failed``）。登录失效 77、不是这家店 79、核对不了登录：和别的
    读命令一样立刻停（``StopRun``）。``state["requests"]`` 加上这次的平台请求（照放慢包装的请求记录数）。"""
    found: Dict[str, dict] = {}
    size = batch_fit(cfg, 2, 1, PORTRAIT_PAUSE_MS, len(ids))   # (a search and a read each: calls short enough for the lock)
    for start in range(0, len(ids), size):
        found.update(_brand_portraits(cfg, clis, ids[start:start + size], state))
    return found


def _brand_portraits(cfg: dict, clis: Clis, ids: List[str], state: dict) -> Dict[str, dict]:
    """One call of ``brand_portraits``."""
    if not ids or not state["on"] or state["missing"] or state["stopped"] or state["failed"]:
        return {}
    before = clis.requests().get("dy", 0)
    result = clis.run("dy", [*BRAND_CLI, *[f"--aweme-id={a}" for a in ids], f"--expect-shop-id={cfg['dy_expect_shop_id']}", "--no-open"], 900)
    state["calls"] += 1
    state["requests"] += max(clis.requests().get("dy", 0) - before, 0)
    said = result.said()
    if result.exit_code == EXIT_USAGE and "unknown command" in result.stderr:
        state["missing"] = True
        return {}
    if result.exit_code == EXIT_WALL:
        state["stopped"] = f"查品牌集中度时平台限流（{said[:120]}）"
        return {}
    if result.exit_code in STOP_EXITS:
        raise StopRun(f"抖音查品牌集中度：{STOP_EXITS[result.exit_code]}，立刻停下。命令行说：{said}", result.exit_code)
    if result.unverifiable():
        raise StopRun(f"抖音查品牌集中度：{LOGIN_HINT}。命令行说：{said}")
    if result.timed_out or result.exit_code != 0 or result.data is None:
        state["failed"] = "查品牌集中度超时" if result.timed_out else f"查品牌集中度出错（退出码 {result.exit_code}{'：' + said[:120] if said else ''}）"
        return {}
    state["asked"] += len(ids)
    wanted = set(ids)
    return {str(c.get("awemeId")): c for c in result.data.get("creators") or []
            if isinstance(c, dict) and str(c.get("awemeId") or "") in wanted and c.get("found") is True}


def brand_notes(state: dict) -> List[str]:
    """品牌集中度这份清单只说一次的话：命令行没有这条命令、限流停了、出错停了。"""
    notes = []
    if state["missing"]:
        notes.append("抖音命令行还没有 buyin author-portrait（douyin-engineering 旧了）：这次没查品牌集中度，"
                     "「只带一个牌子」只按近 30 天的品类占比提醒；更新 douyin-engineering 以后重新出清单才查")
    if state["stopped"]:
        notes.append(f"{state['stopped']}：不再往下查，品牌集中度和后面的平台状态都没查，已经查好的照常进清单；过一会儿重新出清单再查")
    if state["failed"]:
        notes.append(f"{state['failed']}：后面的不再查，没查到的标「{BRAND_UNKNOWN}」、照常进清单")
    return notes


def _both_routes(pool: List[dict]) -> List[dict]:
    """Inside one category: the ones who sell no hats first (2026-11-02, the user: of the 19 invited who sold some hats none
    answered, of the 77 who sold none 8 did), then the fewer flags; a tie is taken from the two routes (聚水潭 / 抖音) in turn,
    so that a list cut at --count holds both (2026-10-29: with the wider categories nearly every row had a hat share of 0, and
    the 聚水潭 rows, found first, filled a 40 list on their own)."""
    key = lambda c: ((c["hat_share"] or 0.0) > 0, len(c["flags"]))
    route = lambda c: 1 if c.get("source") == "抖音" else 0
    rank: Dict[int, int] = {}
    seen = [0, 0]
    for c in sorted(pool, key=key):
        rank[id(c)] = seen[route(c)]
        seen[route(c)] += 1
    return sorted(pool, key=lambda c: (*key(c), rank[id(c)], route(c)))


def mix_categories(candidates: List[dict]) -> List[dict]:
    """The order the platform's status is asked in: inside each category the ones who sell no hats first, then the fewer flags,
    the two routes in turn on a tie (_both_routes); then the categories taken in turn (大主播/专场型, 中大博主, 小达人, 大主播 …) so
    that a list cut at --count has all three."""
    pools = {k: _both_routes([c for c in candidates if c["category"] == k]) for k in ("big", "mid", "small")}
    out: List[dict] = []
    while any(pools.values()):
        for k in ("big", "mid", "small"):
            if pools[k]:
                out.append(pools[k].pop(0))
    return out


def make_plan_id(moment: datetime) -> str:
    return f"P{moment.strftime('%Y%m%d-%H%M')}-{secrets.token_hex(2)}"


def list_rule(row: dict, view: dict, rules: dict, stems: Dict[str, int]):
    """The list's rules for one row past the ledger and rules.drop_ids, in their order: (why she is kept off or None, the
    extra fields of that exclusion, her category or None)."""
    if rules["suspect_hat_share"] > 0 and view["hat_share"] is not None and view["hat_share"] >= rules["suspect_hat_share"]:
        return f"疑似同行自播号（帽子占比 {view['hat_share']}% ≥ {rules['suspect_hat_share']}%）", {"suspect": True}, None
    if view["female_share"] is not None and view["female_share"] < rules["female_min"]:
        return f"女性粉丝 {view['female_share']}%（低于 {rules['female_min']}%）", {}, None
    if rules["fans_price_min"] and view["fans_price_low"] is not None and view["fans_price_low"] < rules["fans_price_min"]:
        return f"粉丝客单价 {view['fans_price']}（低于 {rules['fans_price_min']:g} 元）：她的粉丝平时一单花得少", {}, None
    if view["aweme_id"] not in rules["keep_ids"]:
        why = own_brand_reason(view, rules, stems)
        if why:
            return why, {"group": "own_brand"}, None
        why = sample_risk_reason(row, view, rules)
        if why:
            return why, {"group": "sample_risk"}, None
    category, why = classify(row, rules)
    if category is None:
        return why, {}, None
    if category not in rules["categories"]:
        return f"{CATEGORY_NAMES[category]}：这阵子不发（配置 rules.categories）", {}, category
    return None, {}, category


def choose_template(cfg: dict, creator: dict) -> tuple:
    templates = cfg["templates"]
    key = creator["category"]
    if "own_clothing" in templates:
        rules = cfg["rules"]
        clothing = ("服饰内衣" in str(creator.get("category_goods") or "")
                    or "服装" in str(creator.get("brand_second_cat") or ""))
        hat = creator.get("hat_share")
        if clothing and (hat is None or hat < rules["own_hat_flag"]):
            words, minimum = rules["own_clothing_words"], rules["own_clothing_brand_min"]
            share = creator.get("brand_top_share")
            if ((words and re.search(words, creator["nickname"], re.I))
                    or (minimum > 0 and share is not None and share >= minimum)):
                key = "own_clothing"
    return templates[key], key


NAMED_FLAG = "运营点名（find.named）：清单的规则不看"


def build_plan(cfg: dict, clis: Clis, ledger: Ledger, count: int, *, moment: Optional[datetime] = None,
               dy_pager: Optional[DyPager] = None) -> dict:
    """``dy_pager``: the day run's ``DyPager`` (find.dy_page_budget on); the plan's ``douyin.pages`` then says what it read.
    find.named (``find_named``): looked up before the searches, first on the list, not counted in ``count``; while one of
    them can be listed, a search (or a button read) the command line names a rate limit ends the searching instead of
    the plan, which goes on with what it has (a note says so).  Without find.named: as before, byte for byte."""
    moment = moment or now_bjt()
    rules = cfg["rules"]
    products = check_stock(cfg, clis)
    usable = [p for p in products if p["in_stock"]]
    if not usable:
        raise ToolError(f"配置的商品没有一款可用库存 ≥ {cfg['min_stock']}：不出清单")
    invited = ledger.never_again()
    named_list = named_ids(cfg)
    named_fold = frozenset(a.casefold() for a in named_list)
    named = find_named(cfg, clis, invited, remembered_named(ledger.folder)) if named_list else None
    go_on = bool(named and named["rows"])                # (one of them can be listed: a rate limit no longer ends the plan)
    rows: List[dict] = []
    search_stopped = None
    try:
        find_creators(cfg, clis, into=rows)
    except StopRun as e:
        if not (go_on and e.wall == RATE_LIMIT):
            raise
        search_stopped = f"聚水潭找达人被限流（{str(e)[:160]}）：搜索停在这里（抖音达人广场这次不搜），用点名的达人和已经读到的人出清单"
    if named_fold:                                        # (one the searches also found: her named row only)
        rows = [r for r in rows if str(r.get("platformNo") or "").casefold() not in named_fold]
    jst_stopped = ("聚水潭查点名的达人时已经限流：抖音那边找到的人这次一位都没到聚水潭查，过一会儿重新出清单再查"
                   if named and named["stopped"] else None)
    douyin = find_on_douyin(cfg, clis, {str(r.get("platformNo") or "") for r in rows}, frozenset(invited), pager=dy_pager,
                            named=named_fold, go_on=go_on, search=search_stopped is None, jst_stopped=jst_stopped)
    for r in rows:
        if str(r.get("platformNo") or "") in douyin["both"]:
            r["_source"] = "两边都有"
    rows = (named["rows"] if named else []) + rows + douyin["rows"]
    excluded: List[dict] = (list(named["excluded"]) if named else []) + list(douyin["excluded"])
    candidates: List[dict] = []
    named_candidates: List[dict] = []
    category_flags: Dict[str, str] = {}                   # 抖音号 → 按品类猜的「可能只带一个牌子」那条提醒
    stems: Dict[str, int] = {}
    nicknames = {str(r.get("platformNo") or ""): str(r.get("nickName") or "") for r in rows}
    for aweme, nick in douyin["names"].items():           # 抖音那边先查掉的、台账里的：以前查过聚水潭、在行里，店铺矩阵号照样算上
        nicknames.setdefault(aweme, nick)
    for aweme, nick in nicknames.items():
        stem = name_stem(nick)
        stems[stem] = stems.get(stem, 0) + 1
    seen = set()
    for row in rows:
        view = creator_view(row)
        aweme = view["aweme_id"]
        if not aweme or aweme in seen:
            continue
        seen.add(aweme)
        is_named = row.get("_source") == NAMED_SOURCE
        if not AWEME_ID.match(aweme):
            excluded.append({**view, "reason": "抖音号格式命令行不收"})
            continue
        if aweme in invited:
            excluded.append({**view, "reason": "台账里已经邀约过（或不知道上次发出去没有）"})
            continue
        if aweme in rules["drop_ids"]:
            excluded.append({**view, "reason": "手动排除（配置 rules.drop_ids）"})
            continue
        why, extra, category = list_rule(row, view, rules, stems)
        if is_named:                                      # 运营点名的：清单的规则不看，本来不要她的那一条只写进提醒
            category = category or classify(row, rules)[0] or "small"
        elif why:
            excluded.append({**view, "reason": why, **extra})
            continue
        flags = [NAMED_FLAG] + ([f"清单的规则本来不要她：{why}"] if why else []) if is_named else []
        if view["hat_share"] is not None and view["hat_share"] < rules["low_hat_share"]:
            flags.append(f"帽子占比只有 {view['hat_share']}%")
        if view["female_share"] is None:
            flags.append("粉丝性别不知道")
        if rules["fans_price_min"] and view["fans_price"] is None:
            flags.append("粉丝客单价不知道")
        if view["hat_share"] is not None and view["hat_share"] >= rules["own_hat_flag"]:
            flags.append(f"帽子占比 {view['hat_share']}%：可能自己做帽子，发之前看一眼她的橱窗")
        cat, share = top_category(row)
        if cat and cat != "帽子" and share >= rules["single_category_flag"]:
            # 只是猜：查到品牌集中度以后去掉（那才是准的），查不到才留着
            category_flags[aweme] = f"近 30 天 {share:g}% 是{cat}：可能只带一个牌子，看一眼"
            flags.append(category_flags[aweme])
        if is_named:
            named_candidates.append({**view, "category": category, "flags": flags, "named": True})
        else:
            candidates.append({**view, "category": category, "flags": flags})
    candidates = mix_categories(candidates)
    picked: List[dict] = []
    spare: List[dict] = []
    quotas: List[dict] = list(named["quotas"]) if named else []
    quotas += [q for q in douyin["quotas"] if q not in quotas]
    early = {**(named["status"] if named else {}), **douyin["status"]}   # 先查过、是 1 的：不再查，用那一次的答案
    brand = {"on": bool(rules["single_brand_max"] or rules["fetch_brand_portrait"]),
             "asked": 0, "known": 0, "excluded": 0, "calls": 0, "requests": 0,
             "missing": False, "stopped": None, "failed": None}

    def screen(chunk: List[dict], named_ones: bool) -> List[dict]:
        """One batch: the buttons not read yet (one status read), then the brand concentration of the invitable ones
        (not for the named ones: no brand rule is theirs); the entries of the list, in order."""
        ask = [c["aweme_id"] for c in chunk if c["aweme_id"] not in early]
        by_id: Dict[str, dict] = {}
        if ask:
            data = must_read(status_read(cfg, clis, ask, lambda ids: plan_status_args(cfg, ids), 900, STATUS_PAUSE_MS),
                             "抖音查邀约状态")
            by_id = {c.get("awemeId"): c for c in data.get("creators") or [] if isinstance(c, dict)}
            for q in (data.get("summary") or {}).get("weeklyQuotas") or []:
                if isinstance(q, dict) and q not in quotas:
                    quotas.append(q)
        by_id.update({c["aweme_id"]: early[c["aweme_id"]] for c in chunk if c["aweme_id"] in early})
        invitable = []
        for c in chunk:
            s = by_id.get(c["aweme_id"])
            if not s or not s.get("found"):
                excluded.append({**c, "reason": f"百应搜不到这个抖音号（{(s or {}).get('why') or '没有回答'}）"})
            elif s.get("status") != NOT_INVITED:
                excluded.append({**c, "reason": status_out_reason(s), "status": s.get("status")})
            else:
                invitable.append((c, s))
        # 过了别的每一条规则、平台上也能邀约的这几位，才问品牌集中度（一批一次）
        portraits = {} if named_ones else brand_portraits(cfg, clis, [c["aweme_id"] for c, _ in invitable], brand)
        entries = []
        for c, s in invitable:
            seen_brand = brand_view(portraits.get(c["aweme_id"]))
            flags = list(c["flags"])
            top, top_share = seen_brand["brand_top"], seen_brand["brand_top_share"]
            if top_share is not None:
                brand["known"] += 1
                if c["aweme_id"] in category_flags:      # 准的有了，猜的不要
                    flags.remove(category_flags[c["aweme_id"]])
                if rules["single_brand_max"] and top_share >= rules["single_brand_max"]:
                    if c["aweme_id"] not in rules["keep_ids"]:
                        brand["excluded"] += 1
                        excluded.append({**c, **seen_brand, "flags": flags, "status": s.get("status"), "group": "single_brand",
                                         "reason": f"近 30 天 {top_share:g}% 是同一个牌子（{top}）：只带一个牌子 / 自己的牌子"
                                                   f"（品牌集中度 ≥ {rules['single_brand_max']:g}%）"})
                        continue
                    flags.append(f"近 30 天 {top_share:g}% 是同一个牌子（{top}）：rules.keep_ids 留下的，看一眼")
            elif brand["on"] and not brand["missing"] and not named_ones:
                flags.append(BRAND_UNKNOWN)               # 没找到、列表空、出错、限流：不去掉，标出来
            chosen = assign_products(c.get("avg_price"), usable)
            entry = {**c, **seen_brand, "flags": flags, "status": s.get("status"), "button": s.get("button"),
                     "weekly_quota": s.get("weeklyQuota"), "products": {"main": chosen[0]["id"], "extras": [p["id"] for p in chosen[1:]]}}
            entry["content"], template_key = choose_template(cfg, entry)
            if template_key == "own_clothing":
                entry["template"] = template_key
            entries.append(entry)
        return entries

    listed: List[dict] = []                               # 点名的：都在清单上、在最前、不占 --count 的名额
    for start in range(0, len(named_candidates), STATUS_BATCH):
        listed += screen(named_candidates[start:start + STATUS_BATCH], True)
    checked = 0
    limit_checks = count + STATUS_BATCH
    status_stopped = None
    for start in range(0, len(candidates), STATUS_BATCH):
        if len(picked) >= count or checked >= limit_checks or brand["stopped"]:
            break
        chunk = candidates[start:start + STATUS_BATCH]
        checked += len(chunk)
        try:
            entries = screen(chunk, False)
        except StopRun as e:
            if not (listed and e.wall == RATE_LIMIT):     # (named ones on the list: they are kept, the reading ends)
                raise
            checked -= len(chunk)
            status_stopped = f"进清单前查百应按钮时平台限流（{str(e)[:160]}）：不再往下查，用点名的达人和已经查好的人出清单"
            break
        for entry in entries:
            (picked if len(picked) < count else spare).append(entry)
    not_checked = candidates[checked:]
    order = {k: i for i, k in enumerate(CATEGORY_ORDER)}
    picked.sort(key=lambda c: order[c["category"]])
    notes = brand_notes(brand)
    if douyin["status_failed"]:
        notes.insert(0, f"抖音那边找到的人先查百应按钮时出错（{douyin['status_failed']}）：这一批和后面的照以前的先后，"
                        "先到聚水潭查、进清单前再查按钮，谁都没去掉")
    paged = dy_pager is not None and bool(cfg["find"].get("dy_queries"))
    if paged and dy_pager.stopped:
        notes.insert(0, dy_pager.note())
    if named:                                             # (said first: what ended the searching, what failed for the named)
        said = [f"点名的达人：{named['stopped']}" if named["stopped"] else None,
                f"点名的达人先查百应按钮时出错（{named['status_failed']}）：照以前的先后，先到聚水潭查、进清单前再查按钮，谁都没去掉"
                if named["status_failed"] else None,
                search_stopped, douyin.get("search_stopped"), status_stopped]
        notes[:0] = [n for n in said if n]
        for e in excluded:
            if e.get("named"):
                e["final"] = named_final(e)
    # Keep the saved rules of legacy plans byte-compatible when the new options are off.
    saved_rules = rules.copy()
    for key in ("fetch_brand_portrait", "hidden_sales_price_ok", "own_clothing_words", "own_clothing_brand_min"):
        if not saved_rules[key]:
            del saved_rules[key]
    plan = {
        "kind": "creator-invite-plan", "version": 1, "plan_id": make_plan_id(moment), "created_at": moment.isoformat(timespec="seconds"),
        "settings": {
            "commission_rate": cfg["commission_rate"], "rights": cfg["rights"],
            "contact": "微信" if cfg["invite_wechat"] else "手机号", "contact_masked": mask_contact(cfg["invite_wechat"] or cfg["invite_phone"]),
            "weekly_cap": cfg["weekly_cap"], "quota_margin": cfg["quota_margin"], "find": cfg["find"], "rules": saved_rules, "min_stock": cfg["min_stock"],
        },
        "products": [{k: p[k] for k in ("id", "name", "price", "styles", "stock", "missing_styles", "in_stock")} for p in products],
        "weekly_quotas": quotas, "ledger_sent_this_week": ledger.sent_this_week(moment),
        "templates": cfg["templates"], "creators": listed + picked, "spare": spare, "excluded": excluded,
        "not_checked": len(not_checked), "requests": clis.requests(),
        "douyin": {k: douyin[k] for k in ("found", "new", "looked_up", "not_looked_up", "stopped", "in_ledger", "status_checked",
                                          "status_out", "status_unknown", "status_failed")}
                  | {"both": len(douyin["both"]), "status_unlisted": sum(1 for c in not_checked if c["aweme_id"] in early)}
                  | ({"skipped": douyin["skipped"]} if cfg["find"].get("dy_skip_file") else {})
                  | ({"pages": dy_pager.summary()} if paged else {}),
        "brand": {"single_brand_max": rules["single_brand_max"], "missing_command": brand["missing"],
                  **{k: brand[k] for k in ("asked", "known", "excluded", "calls", "requests", "stopped", "failed")}},
        "notes": notes,
    }
    if rules["fetch_brand_portrait"]:
        plan["brand"]["fetch_brand_portrait"] = True
    if named:
        plan["named"] = named_summary(named_list, listed, excluded, named)
        cut = ("聚水潭的搜索被限流" if search_stopped else "抖音达人广场的搜索被限流"
               if douyin.get("search_stopped") or (paged and dy_pager.stopped and go_on) else
               "进清单前查按钮被限流" if status_stopped else None)
        if cut:                                           # (the WeChat line says it; the notes say it at length)
            plan["named"]["cut"] = cut
    return plan


def mask_ci(text: str, ids) -> str:
    """``text`` with each of these 抖音号 (in any case) by its last 4 characters (``_tail``)."""
    for aweme in sorted({str(a) for a in ids if a}, key=len, reverse=True):
        text = re.sub(re.escape(aweme), lambda m, a=aweme: _tail(a), text, flags=re.I)
    return text


def named_summary(ids: List[str], listed: List[dict], excluded: List[dict], found: dict) -> dict:
    """The plan's ``named``: how many were named, looked up and listed, and each one not listed (in find.named's order)
    with her 抖音号's last 4 characters only (``tail``; also inside the reason), her nickname when known, the reason and
    whether the next plan looks her up again (``next``: 「不再查」 final, 「再查」 passing, "" kept off by the ledger or
    rules.drop_ids, which decide it each time)."""
    on = {c["aweme_id"] for c in listed}
    by = {e.get("aweme_id"): e for e in excluded if e.get("named")}
    out = []
    for a in ids:
        if a in on:
            continue
        e = by.get(a) or {}
        reason = mask_ci(str(e.get("reason") or "没进清单"), ids)
        in_ledger = reason.startswith("台账里") or reason.startswith("手动排除")
        out.append({"tail": _tail(a), "nickname": str(e.get("nickname") or ""), "reason": reason,
                    "next": "" if in_ledger else "不再查" if e.get("final") else "再查"})
    return {"asked": len(ids), "listed": len(on), "looked_up": found["looked_up"], "status_checked": found["status_checked"],
            "out": out}


def named_line(summary: dict) -> str:
    """The one line of the plan's ``.md`` and the day's report on find.named (抖音号 only by their last 4 characters)."""
    text = (f"运营点名（find.named：清单和挑人的规则不看、排在最前、不占 --count；台账、rules.drop_ids、按钮、上限照旧）："
            f"点名 {summary.get('asked', 0)} 位，进清单 {summary.get('listed', 0)} 位")
    out = summary.get("out") or []
    if out:
        text += f"；没进的 {len(out)} 位：" + "；".join(_named_item(x) for x in out)
    return text


def _named_item(x: dict, cut: Optional[int] = None) -> str:
    reason = str(x.get("reason") or "")
    if x.get("next") == "不再查" and "不再查" not in reason:
        reason += "（以后不再查她）"
    elif x.get("next") == "再查" and "再查" not in reason:
        reason += "（下次出清单再查）"
    if cut:
        reason = reason[:cut].rstrip()
    who = f"{str(x.get('nickname'))[:12]}（{x.get('tail')}）" if x.get("nickname") else str(x.get("tail"))
    return f"{who}：{reason}"


def fans_range(q: dict) -> str:
    lo, hi = q.get("fans_min"), q.get("fans_max")
    if lo is not None and hi is not None:
        text = f"{lo}～{hi}"
    elif lo is not None:
        text = f"{lo} 以上"
    else:
        text = f"{hi} 以下" if hi is not None else "不限"
    if q.get("level_min") is not None or q.get("level_max") is not None:
        text += f"、带货等级 LV{q.get('level_min', 0)}～LV{q.get('level_max', 7)}"
    if q.get("sales_min") is not None:
        text += f"、近 30 天销售额 ≥ {q['sales_min']} 元"
    return text


def dy_pages_line(p: dict) -> str:
    """What the 抖音 searches of a list read under find.dy_page_budget (the plan's ``douyin.pages``), in one line."""
    def span(g: dict) -> str:
        last = g["from"] + max(g["pages"], 1) - 1
        where = f"第 {g['from']} 页" if last == g["from"] else f"第 {g['from']}～{last} 页"
        return f"第 {g['group']} 组{where}" + ("（读完了，下次从第 1 页起）" if g.get("ended") else "")
    read = "、".join(span(g) for g in p.get("groups") or []) or "一页都没读"
    return (f"抖音达人广场的搜索这次读了 {p.get('read', 0)} 页（一份清单最多读 {p.get('budget')} 页，find.dy_page_budget；"
            f"从第 {p.get('from_group')} 组起轮着读，每组接着上次读到的页）：{read}；下次从第 {p.get('next_group')} 组起")


def plan_markdown(plan: dict, plan_file: str) -> str:
    names = {p["id"]: p["name"] for p in plan["products"]}
    s = plan["settings"]
    out = io.StringIO()
    w = out.write
    w(f"# 达人邀约清单 {plan['plan_id']}\n\n")
    w(f"只读生成于 {plan['created_at']}，**还没有发任何邀约**。确认这份清单以后，才由用户明确同意执行：\n\n")
    w(f"```\n{tool_command()} run --config <配置> --plan {plan_file} --confirm {plan['plan_id']}\n```\n\n")
    card = f"专属佣金 {s['commission_rate']}%（长期）" if s["commission_rate"] else "不开专属佣金（佣金到微信里谈）"
    w(f"- 卡片：{card}，权益 {'、'.join(RIGHT_NAMES.get(r, r) for r in s['rights']) or '一项都不勾'}，联系方式 {s['contact']} {s['contact_masked']}\n")
    quotas = "；".join(f"{q.get('levels')} 已用 {q.get('used')} / 上限 {q.get('limit')}" for q in plan["weekly_quotas"]) or "没读到"
    w(f"- 平台本周邀约次数（按达人等级分档，按钮浮层的原话读出）：{quotas}\n")
    w(f"- 我们自己的每周上限 {s['weekly_cap']}，台账里本周已发 {plan['ledger_sent_this_week']}；平台额度低于余量 {s['quota_margin']} 就停\n")
    f = s["find"]
    fans_floor = s["rules"].get("fans_price_min")
    cats = s["rules"].get("categories") or list(CATEGORY_ORDER)     # 有 rules.categories 以前生成的清单：三类都要
    w(f"- 筛选：类目 {f['goods_category']}，件单价 {f['price_min']}～{f['price_max']} 元，"
      + (f"粉丝客单价 ≥ {fans_floor:g} 元（粉丝画像里占比最大的那一档，按它的下限比），" if fans_floor else "")
      + ("" if len(cats) == len(CATEGORY_ORDER) else f"只要{'、'.join(CATEGORY_NAMES[c] for c in cats)}（rules.categories），")
      + "没加进达人库；"
      + "；".join(f"粉丝 {fans_range(q)}，第 {q.get('page', 1)} 页起读 {q.get('pages', 1)} 页" for q in f["queries"]) + "\n")
    if plan.get("named"):                                       # find.named（2026-11-25）
        w(f"- {named_line(plan['named'])}\n")
    dy = plan.get("douyin") or {}
    if f.get("dy_queries"):
        early = ""                                              # 2026-11-18 以前生成的清单没有这几项
        if dy.get("in_ledger"):
            early += f"里 {dy['in_ledger']} 位台账里邀约过（不再查）；"
        if dy.get("status_checked"):
            early += (f"先查了 {dy['status_checked']} 位的百应按钮"
                      + (f"，{dy['status_out']} 位已经不是「邀约带货」（不再到聚水潭查）" if dy.get("status_out") else "")
                      + (f"，{dy['status_unknown']} 位没读到按钮（照以前的先后，进清单前再查）" if dy.get("status_unknown") else "") + "；")
        w(f"- 抖音达人广场也找了（{len(f['dy_queries'])} 组搜索）：找到 {dy.get('found', 0)} 位，其中 {dy.get('both', 0)} 位聚水潭那边也找到了"
          + (f"、{dy['skipped']} 位以前的清单里看过（find.dy_skip_file，这次不再查）" if dy.get("skipped") else "") + "；"
          f"新的 {dy.get('new', 0)} 位{early}按抖音号到聚水潭查了 {dy.get('looked_up', 0)} 位"
          + (f"，还有 {dy['not_looked_up']} 位没查" + ("" if dy.get("stopped") else f"（超过一次最多查的 {f.get('dy_lookup_max')} 位）")
             if dy.get("not_looked_up") else "") + (f"。**{dy['stopped']}**" if dy.get("stopped") else "") + "\n")
        if dy.get("pages"):                                     # find.dy_page_budget 开着的 day（2026-11-23）
            w(f"- {dy_pages_line(dy['pages'])}\n")
    b = plan.get("brand") or {}                                # 2026-11-13 以前生成的清单没有
    rule = b.get("single_brand_max") or 0
    if not rule and b.get("fetch_brand_portrait"):
        w(f"- 品牌集中度：问了 {b.get('asked', 0)} 位、{b.get('known', 0)} 位查到，仅记录不拦截"
          f"（调用 {b.get('calls', 0)} 次，请求 {b.get('requests', 0)} 次）\n")
    elif b and not rule:
        w("- 品牌集中度：没查（rules.single_brand_max 是 0），「只带一个牌子」只按近 30 天的品类占比提醒\n")
    elif b and not b.get("missing_command"):
        w(f"- 品牌集中度（百应达人主页的 TOP5，近 30 天；最大的牌子不算「其他」）：平台上能邀约的问了 {b.get('asked', 0)} 位、"
          f"{b.get('known', 0)} 位查到；最大的牌子占 ≥ {rule:g}% 的不进清单（{b.get('excluded', 0)} 位，rules.single_brand_max），"
          f"查不到的照常进、标「{BRAND_UNKNOWN}」\n")
    for note in plan.get("notes") or []:
        w(f"- **{note}**\n")
    req = plan.get("requests") or {}
    w(f"- 生成这份清单用了平台请求：聚水潭 {req.get('jst', 0)} 次、抖音 {req.get('dy', 0)} 次"
      + (f"（其中查品牌集中度 {b.get('requests', 0)} 次）" if b.get("calls") and not b.get("missing_command") else "") + "\n\n")
    w(f"## 商品（主推 1 款 + 其余{'有货的' if s['min_stock'] else '的'}都附带；"
      + (f"可用库存低于 {s['min_stock']} 的不配" if s["min_stock"] else "不看库存，能挂上卡的都配") + "）\n\n")
    w("| 商品 ID | 名字 | 售价 | 聚水潭款号 | 可用库存 | 配不配 |\n|---|---|---|---|---|---|\n")
    for p in plan["products"]:
        w(f"| {p['id']} | {p['name']} | ¥{p['price']:g} | {'、'.join(p['styles']) or '-'} | {'没查' if p['stock'] is None else p['stock']} | "
          f"{'配' if p['in_stock'] else '不配'} |\n")
    w("\n")
    for key in CATEGORY_ORDER:
        rows = [c for c in plan["creators"] if c["category"] == key]
        w(f"## {CATEGORY_NAMES[key]}（{len(rows)} 位）\n\n")
        if not rows:
            continue
        w("| # | 来源 | 抖音号 | 昵称 | 粉丝 | 近 30 天销售额 | 件单价 | 粉丝客单价 | 等级 | 主播类型 | 帽子占比 | 女粉 | 粉丝人群 | 最大的牌子 | 主推 / 附带 | 状态 | 提醒 |\n"
          "|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|\n")
        for i, c in enumerate(rows, 1):
            prods = names.get(c["products"]["main"], c["products"]["main"]) + " / " + "、".join(names.get(x, x) for x in c["products"]["extras"])
            w(f"| {i} | {c.get('source') or '聚水潭'} | {c['aweme_id']} | {c['nickname']} | {c['fans']} | {c['sales30d'] or '-'} | {c['avg_price']} | "
              f"{c.get('fans_price') or '-'} | LV{c['level']} | {c['channel'] or '-'} | "
              f"{'-' if c['hat_share'] is None else str(c['hat_share']) + '%'} | {'-' if c['female_share'] is None else str(c['female_share']) + '%'} | "
              f"{c.get('fans_crowd') or '-'} | {brand_cell(c)} | {prods} | {c.get('button') or c.get('status')} | {'；'.join(c['flags'])} |\n")
        w("\n")
    w("## 话术（按类别，字数按命令行的算法）\n\n")
    for key, label in TEMPLATE_NAMES.items():
        if key in plan["templates"]:
            w(f"- **{label}**（{js_length(plan['templates'][key])} 字）：{plan['templates'][key]}\n")
    suspects = [c for c in plan["excluded"] if c.get("suspect")]
    own = [c for c in plan["excluded"] if c.get("group") in ("own_brand", "single_brand")]
    risky = [c for c in plan["excluded"] if c.get("group") == "sample_risk"]
    others = [c for c in plan["excluded"] if not c.get("suspect") and c.get("group") not in ("own_brand", "single_brand", "sample_risk")]
    if s["rules"]["suspect_hat_share"]:
        w(f"\n## 疑似同行自播号（帽子占比 ≥ {s['rules']['suspect_hat_share']:g}%，默认不进清单，{len(suspects)} 位）\n\n")
        excluded_table(w, suspects)
    w("\n## 专门带自己牌子的（名字像店铺 / 品牌号"
      + ("、店铺矩阵号" if s["rules"].get("matrix_min", 2) else "")
      + (f"、近 30 天最大的牌子占 ≥ {rule:g}%（品牌集中度）" if rule else "")
      + f"，不进清单，{len(own)} 位；要留下哪位，把抖音号写进配置 rules.keep_ids）\n\n")
    excluded_table(w, own)
    w(f"\n## 可能骗样品的（带货等级低、卖得少、销售额不公开、粉多卖少，不进清单，{len(risky)} 位；要留下哪位，写进 rules.keep_ids）\n\n")
    excluded_table(w, risky)
    w(f"\n## 其他没进清单的（{len(others)} 位）\n\n")
    excluded_table(w, others)
    if plan.get("spare"):
        w(f"\n## 备选（查过状态、可以邀约，清单已够数，{len(plan['spare'])} 位）\n\n")
        w("| 类别 | 抖音号 | 昵称 | 粉丝 | 件单价 | 粉丝客单价 | 帽子占比 | 最大的牌子 | 提醒 |\n|---|---|---|---|---|---|---|---|---|\n")
        for c in plan["spare"]:
            w(f"| {CATEGORY_NAMES[c['category']]} | {c['aweme_id']} | {c['nickname']} | {c['fans']} | {c['avg_price']} | {c.get('fans_price') or '-'} | "
              f"{'-' if c['hat_share'] is None else str(c['hat_share']) + '%'} | {brand_cell(c)} | {'；'.join(c['flags'])} |\n")
    if plan.get("not_checked"):
        why = "查品牌集中度时平台限流，没再往下查" if (plan.get("brand") or {}).get("stopped") else "清单已够数"
        known = (plan.get("douyin") or {}).get("status_unlisted")
        w(f"\n另有 {plan['not_checked']} 位符合条件、还没查平台状态（{why}）"
          + (f"，其中 {known} 位是抖音那边找到的、先查过按钮还是「邀约带货」，品牌集中度没查" if known else "") + "。\n")
    return out.getvalue()


def brand_cell(c: dict) -> str:
    """清单里「最大的牌子」那一格：「牌子 5%」；不知道（没查、查不到）是「-」。"""
    share = c.get("brand_top_share")
    return f"{c.get('brand_top')} {share:g}%" if c.get("brand_top") and isinstance(share, (int, float)) else "-"


def excluded_table(w, rows: List[dict]) -> None:
    if not rows:
        w("没有。\n")
        return
    w("| 来源 | 抖音号 | 昵称 | 粉丝 | 帽子占比 | 女粉 | 原因 |\n|---|---|---|---|---|---|---|\n")
    for c in rows:
        w(f"| {c.get('source') or '聚水潭'} | {c['aweme_id']} | {c['nickname']} | {c['fans']} | {'-' if c.get('hat_share') is None else str(c['hat_share']) + '%'} | "
          f"{'-' if c.get('female_share') is None else str(c['female_share']) + '%'} | {c['reason']} |\n")


def plan_csv(plan: dict) -> str:
    names = {p["id"]: p["name"] for p in plan["products"]}
    out = io.StringIO()
    writer = csv.writer(out)
    writer.writerow(["类别", "来源", "抖音号", "昵称", "粉丝", "近30天销售额", "件单价", "粉丝客单价", "等级", "主播类型", "帽子占比%", "女粉%", "粉丝人群",
                     "最大的牌子", "最大的牌子占比%", "主推", "附带", "状态", "提醒", "话术"])
    for c in plan["creators"]:
        writer.writerow([CATEGORY_NAMES[c["category"]], c.get("source") or "聚水潭", c["aweme_id"], c["nickname"], c["fans"], c["sales30d"], c["avg_price"],
                         c.get("fans_price"), c["level"], c["channel"], c["hat_share"], c["female_share"], c.get("fans_crowd"),
                         c.get("brand_top"), c.get("brand_top_share"),
                         names.get(c["products"]["main"]), "、".join(names.get(x, x) for x in c["products"]["extras"]),
                         c.get("button"), "；".join(c["flags"]), c["content"]])
    return out.getvalue()


def write_plan(plan: dict, out_dir: Path) -> Dict[str, Path]:
    folder = private_dir(out_dir)
    base = folder / f"plan-{plan['plan_id']}"
    paths = {"json": base.with_suffix(".json"), "md": base.with_suffix(".md"), "csv": base.with_suffix(".csv")}
    private_write(paths["json"], json.dumps(plan, ensure_ascii=False, indent=1) + "\n")
    private_write(paths["md"], plan_markdown(plan, str(paths["json"])))
    private_write(paths["csv"], "﻿" + plan_csv(plan))
    return paths


# ── run ──────────────────────────────────────────────────────────────────────

def invite_args(cfg: dict, plan: dict, creator: dict) -> List[str]:
    products = [creator["products"]["main"], *creator["products"]["extras"]]
    args = ["buyin", "author-invite", f"--aweme-id={creator['aweme_id']}", f"--product={','.join(products)}", f"--content={creator['content']}",
            f"--rights={','.join(plan['settings']['rights']) or 'none'}"]
    if plan["settings"]["commission_rate"]:                 # 0 = 卡上不开专属佣金
        args.append(f"--commission-rate={plan['settings']['commission_rate']}")
    if cfg["invite_wechat"]:
        args.append(f"--wechat={cfg['invite_wechat']}")
    if cfg["invite_phone"]:
        args.append(f"--phone={cfg['invite_phone']}")
    return args + [f"--expect-shop-id={cfg['dy_expect_shop_id']}", "--no-open"]


def load_plan(path: str) -> dict:
    try:
        plan = json.loads(Path(path).expanduser().read_text(encoding="utf-8"))
    except (OSError, ValueError) as e:
        raise ToolError(f"读不了清单 {path}：{e}", EXIT_USAGE)
    if not isinstance(plan, dict) or plan.get("kind") != "creator-invite-plan" or not isinstance(plan.get("creators"), list):
        raise ToolError(f"{path} 不是 plan 写的清单", EXIT_USAGE)
    return plan


def card_status(cfg: dict, clis: Clis, aweme: str) -> Optional[int]:
    """Her button now (``buyin author-invite-status``, read-only): 1 = 邀约带货 (no card from us), 2 / 3 / 4 … = a card is
    there; None = could not tell (the read failed, or the search did not find her)."""
    try:
        result = clis.run("dy", ["buyin", "author-invite-status", f"--aweme-id={aweme}", "--pause-ms=4000",
                                 f"--expect-shop-id={cfg['dy_expect_shop_id']}", "--no-open"], 600)
    except CliBusy:                                        # (not looked: it may have gone out)
        return None
    if result.exit_code != 0 or result.data is None:
        return None
    for c in result.data.get("creators") or []:
        if isinstance(c, dict) and str(c.get("awemeId") or "") == aweme and c.get("found"):
            status = c.get("status")
            return status if isinstance(status, int) and not isinstance(status, bool) else None
    return None


def run_plan(cfg: dict, plan: dict, confirm: str, clis: Clis, ledger: Ledger, *, limit: Optional[int] = None,
             only: Optional[set] = None, sleep: Callable = time.sleep, uniform: Callable = random.uniform,
             clock: Callable = now_bjt, order: Optional[List[str]] = None, until: Optional[datetime] = None,
             stop: Optional[Callable[[], bool]] = None) -> dict:
    """Send the cards of ``plan`` (see the module's doc).  The day run's three (``day``; the command line has none):
    ``order``, these 抖音号 of the plan in this order (as ``only`` does for a set, which keeps the plan's order);
    ``until``, no card is begun at or after this moment (``stopped`` then has ``"until": True``); ``stop``, True when
    the run is asked to stop: no card is begun then (``"stop": True``), the one in hand is finished first (its send,
    its result line, the look at her button)."""
    if confirm != plan.get("plan_id"):
        raise ToolError(f"--confirm 要写这份清单的编号 {plan.get('plan_id')}（用户同意的是哪一份，就写哪一份）", EXIT_USAGE)
    try:
        created = datetime.fromisoformat(str(plan.get("created_at")))
    except ValueError:
        raise ToolError("清单没有生成时间", EXIT_USAGE)
    if clock() - created > timedelta(days=cfg["plan_max_age_days"]):
        raise ToolError(f"清单是 {plan.get('created_at')} 生成的，超过 {cfg['plan_max_age_days']:g} 天：重新 plan、重新确认", EXIT_USAGE)
    s = plan.get("settings") or {}
    if s.get("commission_rate") != cfg["commission_rate"] or s.get("rights") != cfg["rights"]:
        raise ToolError("清单里的专属佣金或权益和现在的配置不一样：重新 plan、重新确认", EXIT_USAGE)
    summary = {"plan_id": plan["plan_id"], "sent": [], "skipped": [], "conflicts": [], "unknown_before": ledger.unknown(), "stopped": None}
    ledger.append({"event": "run-start", "plan_id": plan["plan_id"]})
    previews_failed = 0
    first = True
    creators = plan["creators"]
    if cfg["send_order"] == "mixed":                         # (find.named's first, as the plan lists them; then mixed)
        creators = [c for c in creators if c.get("named")] + mix_categories([c for c in creators if not c.get("named")])
    if only is not None:                                     # 用户从清单里挑的这几位（--only），照发的先后
        missing = sorted(only - {c.get("aweme_id") for c in creators})
        if missing:
            raise ToolError(f"--only 里有清单上没有的抖音号：{'、'.join(missing[:10])}", EXIT_USAGE)
        creators = [c for c in creators if c.get("aweme_id") in only]
    if order is not None:                                    # the day run's order (its picks: best first)
        by = {c.get("aweme_id"): c for c in creators}
        missing = [a for a in order if a not in by]
        if missing:
            raise ToolError(f"清单上没有这些抖音号：{'、'.join(missing[:10])}", EXIT_USAGE)
        creators = [by[a] for a in dict.fromkeys(order)]
    for index, creator in enumerate(creators):
        aweme = creator.get("aweme_id")
        if limit is not None and len(summary["sent"]) >= limit:
            summary["stopped"] = {"why": f"这次只发 {limit} 位（--limit）", "at": index}
            break
        if until is not None and clock() >= until:
            summary["stopped"] = {"why": UNTIL_WHY, "at": index, "until": True}
            break
        if stop is not None and stop():
            summary["stopped"] = {"why": STOP_WHY, "at": index, "stop": True}
            break
        if not isinstance(aweme, str) or not AWEME_ID.match(aweme):
            summary["skipped"].append({"aweme_id": aweme, "why": "抖音号格式不对"})
            continue
        never = ledger.never_again()
        if aweme in never or (creator.get("named") and aweme.casefold() in {str(a).casefold() for a in never}):
            summary["skipped"].append({"aweme_id": aweme, "why": "台账里已经发过（或不知道发出去没有）：绝不再发"})
            continue
        if aweme in cfg["rules"]["drop_ids"] or (creator.get("named") and aweme.casefold() in
                                                 {d.casefold() for d in cfg["rules"]["drop_ids"]}):   # 清单出了以后用户又说不要的
            summary["skipped"].append({"aweme_id": aweme, "why": "手动排除（配置 rules.drop_ids）"})
            continue
        week = ledger.sent_this_week(clock())
        if week >= cfg["weekly_cap"]:
            summary["stopped"] = {"why": f"我们自己的每周上限 {cfg['weekly_cap']} 到了（本周已发 {week}）", "at": index}
            break
        today = ledger.sent_today(clock())
        if cfg["daily_cap"] and today >= cfg["daily_cap"]:
            summary["stopped"] = {"why": f"每天上限 {cfg['daily_cap']} 到了（今天已发 {today}）：明天接着发", "at": index}
            break
        if not first:
            sleep(uniform(*cfg["wait_between"]))
        first = False
        if until is not None and clock() >= until:            # (after the wait as well: no card begun past it)
            summary["stopped"] = {"why": UNTIL_WHY, "at": index, "until": True}
            break
        if stop is not None and stop():
            summary["stopped"] = {"why": STOP_WHY, "at": index, "stop": True}
            break
        args = invite_args(cfg, plan, creator)
        try:
            preview = clis.run("dy", args, 600)
        except CliBusy as e:                               # (the worker's platform command ran long: nothing ran here)
            summary["stopped"] = {"why": f"预览 {aweme}：{e}", "at": index}
            ledger.append({"event": "stop", "plan_id": plan["plan_id"], "aweme_id": aweme, "phase": "preview", "why": "cli lock"})
            break
        if preview.exit_code in STOP_EXITS:
            summary["stopped"] = {"why": f"预览 {aweme}：{STOP_EXITS[preview.exit_code]}", "at": index, "exit": preview.exit_code}
            ledger.append({"event": "stop", "plan_id": plan["plan_id"], "aweme_id": aweme, "phase": "preview", "exit": preview.exit_code})
            break
        if preview.unverifiable():
            summary["stopped"] = {"why": f"预览 {aweme}：{LOGIN_HINT}（{preview.said()}）", "at": index, "exit": EXIT_FAILED}
            ledger.append({"event": "stop", "plan_id": plan["plan_id"], "aweme_id": aweme, "phase": "preview", "exit": preview.exit_code})
            break
        item = ((preview.data or {}).get("items") or [{}])[0] if preview.data else {}
        if preview.exit_code != 0 or not item:
            previews_failed += 1
            summary["skipped"].append({"aweme_id": aweme, "why": f"预览失败（退出码 {preview.exit_code}）：{preview.said()}"})
            ledger.append({"event": "skip", "plan_id": plan["plan_id"], "aweme_id": aweme, "why": "preview failed", "exit": preview.exit_code})
            if previews_failed >= 3:
                summary["stopped"] = {"why": "连续 3 位预览失败：停下查原因", "at": index}
                break
            continue
        previews_failed = 0
        status = (preview.data.get("statusBefore") or {}).get("status")
        gate = (preview.data.get("gate") or {}).get("popwindowType")
        if item.get("blocked") or item.get("outcome") != "PREVIEW" or status != NOT_INVITED or gate != GATE_OPEN:
            why = item.get("detail") if item.get("blocked") else f"状态 {status}、门槛 {gate}（只发 状态 1、门槛 -1 的）"
            summary["skipped"].append({"aweme_id": aweme, "why": str(why)[:300]})
            ledger.append({"event": "skip", "plan_id": plan["plan_id"], "aweme_id": aweme, "why": str(why)[:300]})
            continue
        quota = (preview.data.get("statusBefore") or {}).get("weeklyQuota")
        if isinstance(quota, dict) and isinstance(quota.get("used"), int) and isinstance(quota.get("limit"), int):
            left = quota["limit"] - quota["used"]
            if left < cfg["quota_margin"]:
                summary["stopped"] = {"why": f"平台本周 {quota.get('levels')} 只剩 {left} 次（余量 {cfg['quota_margin']}）", "at": index}
                ledger.append({"event": "stop", "plan_id": plan["plan_id"], "aweme_id": aweme, "phase": "quota", "left": left})
                break
        attempt = secrets.token_hex(6)
        # what the preview said of the card: each product's sample (免费申样 / 买样) and the CLI's warnings (免费申样 ticked for a 买样 product …)
        samples = {str(p.get("productId")): p.get("sample") for p in preview.data.get("products") or [] if isinstance(p, dict) and p.get("productId")}
        warnings = [str(x)[:300] for x in preview.data.get("warnings") or []][:5]
        try:
            # the platform CLI lock first, then the attempt line, then the send with the lock still held: a card is dated
            # when it can go, never before a wait for the lock; a lock not had (CliBusy) attempted nothing (an older
            # run's ``NOT_RUN`` result lines still read as not sent)
            with clis.hold():
                ledger.append({"event": "attempt", "attempt": attempt, "plan_id": plan["plan_id"], "aweme_id": aweme,
                               "products": [creator["products"]["main"], *creator["products"]["extras"]],
                               "commission_rate": plan["settings"]["commission_rate"], "rights": plan["settings"]["rights"],
                               "samples": samples, "warnings": warnings, "category": creator.get("category")})
                done = clis.run("dy", [*args, "--expect-status=1", "--expect-popwindow=-1", "--execute"], 900)
        except CliBusy as e:
            summary["skipped"].append({"aweme_id": aweme, "outcome": None, "sent": False, "why": f"没发（没记 attempt）：{e}"})
            summary["stopped"] = {"why": f"发送 {aweme}：{e}。这位没发，重跑会发她", "at": index}
            break
        answer = (((done.data or {}).get("items") or [{}])[0] or {}) if done.data else {}
        outcome = answer.get("outcome") if done.data else None
        writes = (done.data or {}).get("platformWrites") if done.data else None
        # what the CLI said of a send it did not see arrive (its per-target detail, with the platform's own words when it gave
        # any, else its last error line): kept, so a refusal the page never showed can be read afterwards (2026-10-31)
        detail = "" if outcome in CONFIRMED_OUTCOMES else str(answer.get("detail") or done.said() or "").strip()[:400]
        if done.unverifiable() and not done.timed_out:
            sent = False                                  # the login check failed before the card's own request: nothing went out
        elif done.data is None or done.timed_out:
            sent = None                                   # no answer: not known — never sent again
        elif outcome in SENT_OUTCOMES or (isinstance(writes, int) and writes > 0):
            sent = True
        else:
            sent = False                                  # STATE_CONFLICT, FAILED before the send …: nothing went out
        ledger.append({"event": "result", "attempt": attempt, "plan_id": plan["plan_id"], "aweme_id": aweme, "exit": done.exit_code,
                       "outcome": outcome, "platform_writes": writes, "sent": sent, "timed_out": done.timed_out, **({"detail": detail} if detail else {})})
        entry = {"aweme_id": aweme, "outcome": outcome, "exit": done.exit_code, "sent": sent, **({"warnings": warnings} if warnings else {}),
                 **({"detail": detail} if detail else {})}
        if done.exit_code in STOP_EXITS:
            (summary["sent"] if sent else summary["skipped"]).append(entry)
            summary["stopped"] = {"why": f"发送 {aweme}：{STOP_EXITS[done.exit_code]}", "at": index, "exit": done.exit_code}
            break
        if done.unverifiable() and not done.timed_out:
            summary["skipped"].append({**entry, "why": "没发出去：发送前核对登录没过"})
            summary["stopped"] = {"why": f"发送 {aweme}：{LOGIN_HINT}（{done.said()}）。这位没发出去，重跑会再发她", "at": index, "exit": EXIT_FAILED}
            break
        if done.exit_code == EXIT_INTERRUPTED or done.timed_out or sent is None:
            summary["stopped"] = {"why": f"发送 {aweme} 的结果不知道（退出码 {done.exit_code}{'，超时' if done.timed_out else ''}）：先到百应里看，不会重发", "at": index}
            break
        if outcome == "STATE_CONFLICT":
            summary["conflicts"].append(entry)
            continue
        if sent and outcome not in CONFIRMED_OUTCOMES:
            # the CLI did not see the card arrive: one more look at her button, a little later
            sleep(cfg["recheck_after_seconds"])
            seen = card_status(cfg, clis, aweme)
            entry["checked_status"] = seen
            if seen == NOT_INVITED:                       # no card: written back as not sent (a rerun sends her), and stop
                ledger.append({"event": "result", "attempt": attempt, "plan_id": plan["plan_id"], "aweme_id": aweme, "exit": done.exit_code,
                               "outcome": NOT_DELIVERED, "platform_writes": writes, "sent": False, "timed_out": False, "checked_status": seen})
                summary["skipped"].append({**entry, "outcome": NOT_DELIVERED, "sent": False,
                                           "why": f"命令行说 {outcome}，再查她的按钮还是「邀约带货」：卡没送到，重跑会再发她"})
                day = ledger.sent_since(clock() - timedelta(hours=24))
                summary["stopped"] = {"why": f"发送 {aweme}：平台收下了请求，却没把卡发出去（她的按钮还是「邀约带货」）。多半是平台 24 小时里"
                                             f"发卡的上限到了（台账里这 24 小时发出去 {day} 张）：过几个小时再发，她和后面的重跑会再发", "at": index}
                break
            if seen is None:                              # could not look: it may have gone out — never sent again, and stop
                summary["sent"].append(entry)
                summary["stopped"] = {"why": f"发送 {aweme} 没核实成功（{outcome}），再查她的按钮也没查到：先停下，到百应里看她（不会重发她）",
                                      "at": index}
                break
        (summary["sent"] if sent else summary["skipped"]).append(entry)
    ledger.append({"event": "run-end", "plan_id": plan["plan_id"], "sent": len(summary["sent"]), "stopped": (summary["stopped"] or {}).get("why")})
    summary["sent_this_week"] = ledger.sent_this_week(clock())
    summary["requests"] = clis.requests()
    return summary


def only_ids(text: Optional[str]) -> Optional[set]:
    """--only：「a,b,c」或「@文件」（每行一个抖音号，# 开头的行不算）。"""
    if not text:
        return None
    if text.startswith("@"):
        try:
            raw = Path(text[1:]).expanduser().read_text(encoding="utf-8-sig").splitlines()   # (Notepad may add a BOM)
        except OSError as e:
            raise ToolError(f"读不了 --only 的文件：{e}", EXIT_USAGE)
    else:
        raw = text.split(",")
    ids = {x.strip() for x in raw if x.strip() and not x.strip().startswith("#")}
    bad = sorted(x for x in ids if not AWEME_ID.match(x))
    if not ids or bad:
        raise ToolError(f"--only 要写抖音号{'（这些不像抖音号：' + '、'.join(bad[:5]) + '）' if bad else ''}", EXIT_USAGE)
    return ids


def run_markdown(summary: dict) -> str:
    out = io.StringIO()
    w = out.write
    w(f"# 邀约执行记录 {summary['plan_id']}\n\n")
    w(f"- 发出去 {len(summary['sent'])} 位；跳过 {len(summary['skipped'])} 位；STATE_CONFLICT {len(summary['conflicts'])} 位\n")
    w(f"- 本周已发（台账）：{summary['sent_this_week']}\n")
    if summary["stopped"]:
        w(f"- **停在清单第 {summary['stopped'].get('at', 0) + 1} 位**：{summary['stopped']['why']}\n")
    if summary["unknown_before"]:
        w(f"- 上次有 {len(summary['unknown_before'])} 位不知道发出去没有（不会重发，到百应 › 消息里看）：{'、'.join(summary['unknown_before'])}\n")
    for title, key in (("发出去的", "sent"), ("跳过的", "skipped"), ("STATE_CONFLICT（没发，下次 plan 会重新查）", "conflicts")):
        if summary[key]:
            w(f"\n## {title}\n\n")
            for x in summary[key]:
                w(f"- {x.get('aweme_id')}：{x.get('outcome') or ''} {x.get('why') or ''}"
                  + (f"（提醒：{'；'.join(x['warnings'])}）" if x.get("warnings") else "") + "\n")
    return out.getvalue()


# ── picks: who of the plans is sent (the day run) ────────────────────────────
# Each creator of a still valid plan gets one of four decisions with its reason: send, late (sent after every send),
# held (a person decides) or out.  The rules are make_only.py's (creator-invites/bin, 2026-11-10 … 11-18: the operator's
# decisions one by one), ported unchanged with their values in ``picks`` (DEFAULT_PICKS), then the ones read by eye on
# 2026-11-19 (proposals the operator still has to confirm): own label, one brand at 90 %+, company accounts, brand
# unknown held (after one more look-up, ``recheck_brands``), the LV2 group held, late ones last.

DECISIONS = ("send", "late", "held", "out")
PICK_GROUPS = ("dy", "lv3", "jst", "lv2")                  # make_only's files, in the order they were sent
PORTRAITS = "portraits.json"
_CJK = re.compile("[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]")
_NOT_NAME = re.compile("[^a-z0-9\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]+")   # spaces, dots, separators, emoji …


def _num(value) -> Optional[float]:
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def _wan(n: float) -> str:
    """10000 → 「1万」, 300000 → 「30万」, 5000 → 「5000」: a threshold as make_only's reasons wrote it."""
    return f"{n / 10000:g}万" if n >= 10000 else f"{n:g}"


def sales_wan(c: dict) -> Optional[float]:
    """A plan row's 月销 band, its lower end in 万 (「25万~50万」 → 25, 「1000万以上」 → 1000); None when unknown
    (make_only ``sales_floor``)."""
    m = re.match(r"\s*(\d+(?:\.\d+)?)\s*万", str(c.get("sales30d") or ""))
    return float(m.group(1)) if m else None


def portraits_path(cfg: dict) -> Path:
    return Path(os.path.expanduser(cfg["picks"]["portraits_file"])) if cfg["picks"]["portraits_file"] else (
        cfg["home"] / "portraits" / PORTRAITS)


def load_portraits(path: Path) -> Dict[str, dict]:
    """{抖音号: her ``buyin author-portrait`` entry}: what earlier look-ups found (brand_check.py's file); {} when there is
    none or it cannot be read."""
    try:
        data = json.loads(Path(path).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return {str(k): v for k, v in data.items() if isinstance(v, dict)} if isinstance(data, dict) else {}


def save_portraits(path: Path, found: Dict[str, dict]) -> None:
    """``found`` merged into the file (written whole, then moved into place; 0600)."""
    store = load_portraits(path)
    store.update(found)
    tmp = Path(str(path) + ".tmp")
    private_dir(Path(path).parent)
    private_write(tmp, json.dumps(store, ensure_ascii=False))
    replace_file(tmp, path)


def pick_brand(c: dict, portraits: Dict[str, dict]):
    """Largest brand share (%) and name prefer the plan. The second-level category prefers a later portrait."""
    share, name = _num(c.get("brand_top_share")), c.get("brand_top")
    p = portraits.get(str(c.get("aweme_id"))) or {}
    named = [b for b in p.get("brandTop") or [] if isinstance(b, dict) and b.get("name") != BRAND_OTHER]
    if share is None and named:
        top = max(named, key=lambda b: _num(b.get("ratio")) or 0)
        share, name = round(100 * (_num(top.get("ratio")) or 0), 1), top.get("name")
    cat = _top_named_category(p.get("secondCategoryTop")) or c.get("brand_second_cat")
    return share, (str(name) if name else None), (str(cat) if cat else None)


def brand_out(c: dict, picks: dict, portraits: Dict[str, dict]) -> str:
    """make_only ``brand_out`` (the operator 2026-11-13): one main brand keeps a creator out only when it is hats /
    accessories or her main goods are not clothing."""
    share, _, cat = pick_brand(c, portraits)
    if share is None or share < picks["one_brand_min"]:
        return ""
    allowed = picks["allowed_categories"]
    if cat is not None:
        if any(w in cat for w in picks["accessory_words"]):
            return "一个牌子而且主卖配饰/箱包"
        if not ("服装" in cat or ("钟表配饰" in allowed and "眼镜" in cat)
                or ("鞋靴箱包" in allowed and ("鞋" in cat or "箱包" in cat))):
            return "一个牌子而且主卖的不是服装"
        return ""
    main = str(c.get("category_goods") or "").split("/")[0]     # no category reading: the plan's first goods category
    if main and not any(cat in main for cat in allowed):
        return "一个牌子而且主卖的不是服装"
    return ""


def _fans_price_low(c: dict) -> Optional[float]:
    low = _num(c.get("fans_price_low"))
    if low is not None:
        return low
    band = str(c.get("fans_price") or "").strip()
    return _price_band(band if band.startswith("客单价") else "客单价" + band)[1]


def _is_high_value(c: dict, picks: dict) -> bool:
    minimum = picks["high_value_price_min"]
    price = _num(c.get("avg_price"))
    if not (minimum > 0 and price is not None and price >= minimum):
        return False
    floor = picks["high_value_fans_price_min"]
    if not floor:
        return True
    low = _fans_price_low(c)
    return low is not None and low >= floor


def _own_hat_flag(c: dict) -> bool:
    return any("可能自己做帽子" in str(flag) for flag in c.get("flags") or [])


def why_out(c: dict, picks: dict, portraits: Dict[str, dict]) -> str:
    """make_only ``why_out``: why a creator of a plan is not sent ("" = she may be), with ``picks``' values."""
    lv, fans = int(_num(c.get("level")) or 0), _num(c.get("fans")) or 0
    if _own_hat_flag(c):
        if not picks["hold_own_hat"]:
            return "像自己做帽子"
        words = picks["hat_competitor_words"]
        if words and re.search(words, str(c.get("nickname") or ""), re.I):
            return "像自己做帽子（帽厂/自有帽牌）"
        share, name, _ = pick_brand(c, portraits)
        if share is not None and picks["hat_competitor_brand_min"] > 0 and share >= picks["hat_competitor_brand_min"]:
            return f"像自己做帽子（单品牌 {share:g}%：{name or '?'}）"
    why = brand_out(c, picks, portraits)
    if why:
        return why
    cg = str(c.get("category_goods") or "")
    price = _num(c.get("avg_price"))
    if cg not in ("", "None"):
        allowed = picks["allowed_categories"]
        if not any(cat in cg for cat in allowed):
            return "不卖服饰" if allowed == ["服饰内衣"] else "类目不符"
        minimum = picks["extra_category_price_min"]
        if "服饰内衣" not in cg and minimum > 0 and (price is None or price < minimum):
            return f"跨类目件单价<{minimum:g}"
    if picks["sells_other"] and re.search(picks["sells_other"], str(c.get("nickname") or ""), re.I):
        return "名字像专卖鞋/珠宝"
    if lv < picks["min_level"]:
        return f"LV{picks['min_level'] - 1}-"
    high_value = _is_high_value(c, picks)
    if lv == 2:
        if price is None or price < picks["lv2_price_min"]:
            return f"LV2件单价<{picks['lv2_price_min']:g}"
        sales = sales_wan(c)
        if (sales or 0) < picks["lv2_sales_min"] and not (high_value and sales is None):
            return f"LV2月销不到{picks['lv2_sales_min']:g}万"
    if fans < picks["fans_min"]:
        return f"粉丝<{_wan(picks['fans_min'])}"
    if not high_value and fans < picks["fans_need_sales_below"] and str(c.get("sales30d")) in ("", "None", "无数据"):
        return f"粉丝{_wan(picks['fans_min']).rstrip('万')}-{_wan(picks['fans_need_sales_below'])}没有月销数据"
    if lv >= picks["crowd_out_level"] and c.get("fans_crowd") in picks["out_crowds"]:
        return "人群"
    female = _num(c.get("female_share"))
    female_min = picks["female_min"]
    if high_value and picks["female_min_high_price"] > 0:
        female_min = min(female_min, picks["female_min_high_price"])
    if female is not None and female < female_min:
        return f"女粉<{female_min:g}%"
    if price is not None and price < picks["price_min"]:
        return f"件单价<{picks['price_min']:g}"
    if c.get("source") == "聚水潭":
        if price is not None and price >= picks["jst_price_max"]:
            return f"聚水潭件单价≥{picks['jst_price_max']:g}"
        if fans < picks["jst_fans_min"]:
            return f"聚水潭粉丝<{_wan(picks['jst_fans_min'])}"
    return ""


def pick_score(c: dict, profile: str = "legacy") -> int:
    """Rank within a group by make_only's original score or the December 2026 buyer profile."""
    fans = _num(c.get("fans")) or 0
    band = str(c.get("fans_price") or "")
    s = 2 if band.startswith("500") else 1 if band.startswith("200-500") else 0
    crowd = c.get("fans_crowd")
    if profile == "v2":
        s += 2 if crowd in ("新锐白领", "资深中产", "精致妈妈") else 1 if crowd == "都市银发" else 0
        s += 1 if c.get("channel") == "直播" else 0
        s += 1 if 10000 <= fans <= 300000 else 0
        price = _num(c.get("avg_price"))
        s += 1 if price is not None and 200 <= price <= 600 else 0
        goods = str(c.get("category_goods") or "")
        s += 1 if "鞋靴箱包" in goods or "配饰" in goods else 0
        style = r"老钱|极简|轻奢|赫本|大衣|原创|设计师|高定|定制|主理人|集合|买手|女装|私服"
        if (re.search(style, str(c.get("nickname") or ""), re.I)
                or ((_num(c.get("brand_top_share")) or 0) >= 50 and "服饰内衣" in goods)):
            s += 1
        return s
    s += 2 if crowd in ("资深中产", "精致妈妈") else 1 if crowd == "都市银发" else 0
    s += 1 if c.get("channel") == "直播" else 0
    s += 1 if 100000 <= fans < 1000000 else 0
    s += 1 if any(w in str(c.get("category_goods")) for w in ("鞋靴箱包", "配饰")) else 0
    price = _num(c.get("avg_price"))
    s += 1 if price is not None and 200 <= price < 400 else 0
    return s


def is_late(c: dict, picks: dict) -> bool:
    """make_only ``late`` (2026-11-18): the kinds that rarely answer a card go last."""
    price = _num(c.get("avg_price"))
    fans = _num(c.get("fans")) or 0
    return ((picks["late_fans"] > 0 and fans >= picks["late_fans"])
            or (picks["late_level"] > 0 and int(_num(c.get("level")) or 0) == picks["late_level"]
                and fans >= picks["late_level_fans_min"])
            or (picks["late_price"] > 0 and price is not None and price >= picks["late_price"]))


def pick_group(c: dict) -> str:
    """make_only's files: lv2, jst (found by 聚水潭 alone), lv3 (LV3 and lower), dy (LV4 and higher)."""
    lv = int(_num(c.get("level")) or 0)
    return "lv2" if lv == 2 else "jst" if c.get("source") == "聚水潭" else ("lv3" if lv < 4 else "dy")


def _fold(text) -> str:
    return unicodedata.normalize("NFKC", str(text or "")).casefold()


def label_key(text) -> str:
    """A name as rule (a) compares it: case and width folded (NFKC), only its CJK characters and Latin letters / digits
    kept (spaces, dots, 「·」「｜」, emoji … dropped: 「K 9 MODA」 and 「K9 MODA｜阿桃」 meet)."""
    return _NOT_NAME.sub("", _fold(text))


def _enough(key: str) -> bool:
    """A name long enough to say whose it is: 2 CJK characters or 3 Latin letters; a name of digits only never."""
    if not key or key.isdigit():
        return False
    return len(_CJK.findall(key)) >= 2 or len(re.findall(r"[a-z]", key)) >= 3


def own_label_match(brand, nickname, generic=()) -> str:
    """Rule (a)'s strict match: the brand's WHOLE name (or it without the ``generic`` words: 家、服饰、studio …) appears in
    the nickname, both as ``label_key`` makes them; a part that starts or ends with a Latin letter / digit must not run
    on into more letters / digits of the nickname (「elle」 in 「michelle」 is no match: a whole run only).  The part that
    matched, "" when none does."""
    nick = label_key(nickname)
    full = label_key(brand)
    stripped = full
    for word in generic:
        w = label_key(word)
        if w:
            stripped = stripped.replace(w, "")
    for key in dict.fromkeys([full, stripped]):
        if not _enough(key):
            continue
        at = nick.find(key)
        while at >= 0:
            before = nick[at - 1] if at > 0 else ""
            after = nick[at + len(key)] if at + len(key) < len(nick) else ""
            if not (re.match(r"[a-z0-9]", key[0]) and re.match(r"[a-z0-9]", before)) and \
                    not (re.match(r"[a-z0-9]", key[-1]) and re.match(r"[a-z0-9]", after)):
                return key
            at = nick.find(key, at + 1)
    return ""


def proposal_out(c: dict, picks: dict, portraits: Dict[str, dict]) -> tuple:
    """(rule, why) of the rules read by eye on 2026-11-19 that keep her out (b one brand at 90 %+, a her own label,
    c a company account); ("", "") when none does."""
    share, name, _ = pick_brand(c, portraits)
    if share is not None and picks["single_brand_out"] and share >= picks["single_brand_out"]:
        return "single_brand_out", f"近 30 天 {share:g}% 是同一个牌子（{name or '?'}）：只带一个牌子"
    if share is not None and name and picks["own_label_min"] and share >= picks["own_label_min"]:
        token = own_label_match(name, c.get("nickname"), picks["own_label_generic"])
        if token:
            return "own_label", f"她自己的牌子：卖得最多的「{name}」占 {share:g}%，她的名字里就有「{token}」"
    m = re.search(picks["company_words"], str(c.get("nickname") or "")) if picks["company_words"] else None
    if m:
        return "company", f"像公司号（名字里有「{m.group(0)}」）"
    return "", ""


def decide(c: dict, picks: dict, portraits: Dict[str, dict], *, drop_ids=(), asked_again=frozenset(),
           named=frozenset()) -> tuple:
    """(decision, rule, why) for one creator of a plan; ``asked_again``: the ones whose brand concentration this day
    run asked for once more already; ``named``: find.named's 抖音号 (casefold): sent, never last, whatever the rules below
    say (rules.drop_ids still keeps her out, compared without case as well)."""
    aweme = str(c.get("aweme_id") or "")
    late = is_late(c, picks)
    is_named = aweme.casefold() in named
    if aweme in drop_ids or (is_named and aweme.casefold() in {str(d).casefold() for d in drop_ids}):
        return "out", "drop_ids", "手动排除（rules.drop_ids）"
    if is_named:
        return "send", "named", NAMED_WHY
    if aweme in picks["force_ids"]:
        return ("late" if late else "send"), "force_ids", "运营指定要发（picks.force_ids）"
    why = why_out(c, picks, portraits)
    if why:
        return "out", "make_only", why
    rule, why = proposal_out(c, picks, portraits)
    if rule:
        return "out", rule, why
    share = pick_brand(c, portraits)[0]
    if picks["hold_brand_unknown"] and share is None:
        if aweme in asked_again:
            return "held", "brand_unknown", "品牌集中度问了两次都不知道（百应没给品牌列表）：要人看"
        return "held", "brand_unknown", "品牌集中度不知道：稍后再问一次百应"
    if picks["hold_own_hat"] and _own_hat_flag(c):
        if not (share is not None and picks["hat_buyer_brand_max"] > 0 and share < picks["hat_buyer_brand_max"]):
            return "held", "own_hat", "帽子占比高：待人工确认非帽厂同行"
    if picks["hold_lv2"] and pick_group(c) == "lv2":
        return "held", "lv2", "LV2：不单独发，要人定"
    if late:
        if picks["late_level_fans_min"] or not all(picks[k] for k in ("late_fans", "late_level", "late_price")):
            conditions = []
            if picks["late_fans"]:
                conditions.append(f"粉丝 ≥ {_wan(picks['late_fans'])}")
            if picks["late_level"]:
                floor = picks["late_level_fans_min"]
                conditions.append(f"LV{picks['late_level']}" + (f" 且粉丝 ≥ {_wan(floor)}" if floor else ""))
            if picks["late_price"]:
                conditions.append(f"件单价 ≥ {picks['late_price']:g}")
            return "late", "late", "最后发（" + " / ".join(conditions) + "）"
        return "late", "late", "最后发（粉丝 100 万以上 / LV5 / 件单价 600 以上的很少回卡）"
    return "send", "", ""


def pick_day(plans: List[dict], never: set, picks: dict, portraits: Dict[str, dict], *, drop_ids=(),
             asked_again=frozenset(), named=frozenset()) -> dict:
    """The decisions for every creator of ``plans`` (earlier plans first; a creator of an earlier plan is left out of
    the later ones, as make_only did) and the send order: the ones to send of the earlier plans first, inside a plan
    make_only's groups in turn (dy, lv3, jst, then lv2 when it is not held) and the higher score first; then the late
    ones the same way.  A creator the ledger says never again is ``out`` (rule ``ledger``).  ``named`` (find.named's
    抖音号, casefold): sent first of all (in the order of the plans and of each plan), whatever the rules say; the ledger
    keeps one out also when it writes her 抖音号 in another case.
    ``{"decisions": {抖音号: {...}}, "order": [抖音号, …]}``."""
    decisions: Dict[str, dict] = {}
    rows = []
    never_fold = {str(a).casefold() for a in never} if named else set()
    named_seen: set = set()                                  # (a named one written in two cases on two plans: one row)
    for rank, plan in enumerate(plans):
        for index, c in enumerate(plan.get("creators") or []):
            aweme = c.get("aweme_id") if isinstance(c, dict) else None
            if not isinstance(aweme, str) or not aweme or aweme in decisions:
                continue
            if aweme.casefold() in named:
                if aweme.casefold() in named_seen:
                    continue
                named_seen.add(aweme.casefold())
            entry = {"plan_id": plan.get("plan_id"), "nickname": str(c.get("nickname") or ""), "level": c.get("level"),
                     "group": pick_group(c), "score": pick_score(c, picks["score_profile"]), "late": is_late(c, picks)}
            is_named = aweme.casefold() in named
            if is_named:
                entry["named"] = True
            if aweme in never or (is_named and aweme.casefold() in never_fold):
                entry.update(decision="out", rule="ledger", why="台账里发过（或不知道发出去没有）：不再发")
            else:
                decision, rule, why = decide(c, picks, portraits, drop_ids=drop_ids, asked_again=asked_again, named=named)
                entry.update(decision=decision, rule=rule, why=why)
            decisions[aweme] = entry
            rows.append((rank, index, aweme, entry))
    groups = {g: i for i, g in enumerate(PICK_GROUPS)}
    order = []
    for wanted in ("send", "late"):
        chosen = [r for r in rows if r[3]["decision"] == wanted]
        # (the named ones first, as their plans list them: find.named's order; the others as make_only ordered them)
        chosen.sort(key=lambda r: (False, r[0], r[1]) if r[3].get("named") else (True, r[0], groups[r[3]["group"]], -r[3]["score"], r[1]))
        order += [r[2] for r in chosen]
    return {"decisions": decisions, "order": order}


def recheck_brands(cfg: dict, clis: Clis, ids: List[str], path: Path) -> dict:
    """R4: the brand concentration of ``ids`` asked once more (brand_check.py: read-only ``buyin author-portrait``
    through the pacing wrapper, STATUS_BATCH at a time, no more after a refusal, a rate limit or an error); what it
    found is kept in the portraits file.  77 / 79 / a login it cannot check stop (StopRun), as everywhere."""
    state = {"on": True, "asked": 0, "known": 0, "excluded": 0, "calls": 0, "requests": 0, "missing": False, "stopped": None,
             "failed": None}
    found: Dict[str, dict] = {}
    busy = ""
    for start in range(0, len(ids), STATUS_BATCH):
        try:
            found.update(brand_portraits(cfg, clis, ids[start:start + STATUS_BATCH], state))
        except CliBusy as e:                               # (what was found so far is kept)
            busy = str(e)
            break
        if state["missing"] or state["stopped"] or state["failed"]:
            break
    if found:
        save_portraits(path, found)
    why = busy or (brand_notes(state) or [""])[0]
    return {"asked": list(ids), "found": sorted(found), "calls": state["calls"], "requests": state["requests"], "why": why}


# ── follow: who answered a card ──────────────────────────────────────────────
# 发过卡的达人，百应按钮从 2「继续沟通 · 待回复」变成 4「已建联」（她回了）或 3「已拒绝」时，在这台 Mac 上弹通知，叫运营去百应
# 「合作消息」看（用户 2026-10-29：「达人要我们加她微信，我能及时看到吗」→ Mac 弹通知）。只读：每位一次搜索 + 每 20 位一次状态读
# （douyin-engineering 的 buyin author-invite-status），不读也不发私信。由 LaunchAgent 每 30 分钟跑一次（README）。
# 百应的「待回复会话数」（/connection/pc/im/conversations/all_unreply）不用：2026-10-29 发了二十多张卡时它是 0 / 0，看来只算达人
# 主动发起的会话。

FOLLOW_STATE = "follow-state.json"
FOLLOW_LOG = "follow.jsonl"
FINAL_STATUSES = {3, 4, 99, 100, 101}                       # 回了 / 拒绝 / 不能再沟通：不再查
STATUS_WORDS = {1: "邀约带货", 2: "继续沟通 · 待回复", 3: "继续沟通 · 达人已拒绝", 4: "继续沟通 · 已建联", 99: "邀约带货（禁用）",
                100: "在线沟通", 101: "在线沟通（禁用）"}
PROBLEM_EVERY = timedelta(hours=2)                          # 查不了时最多两小时提醒一次


def _when(text) -> Optional[datetime]:
    try:
        moment = datetime.fromisoformat(str(text))
    except (TypeError, ValueError):
        return None
    return moment if moment.tzinfo else moment.replace(tzinfo=BJT)


def follow_log(ledger: Ledger, report: dict) -> None:
    """One line a run in the ledger folder's follow.log (0600): what was looked at, what changed, why it was skipped."""
    append_line(ledger.folder / "follow.log", json.dumps(report, ensure_ascii=False))
    os.chmod(str(ledger.folder / "follow.log"), 0o600)


def mac_notify(title: str, text: str, runner: Callable = subprocess.run) -> None:
    """A macOS notification (osascript; the texts go in as arguments, never into the script). A failure is only logged."""
    script = ['-e', 'on run argv', '-e', 'display notification (item 2 of argv) with title (item 1 of argv) sound name "Glass"', '-e', 'end run']
    try:
        runner(["/usr/bin/osascript", *script, title[:120], text[:400]], capture_output=True, text=True, timeout=30)
    except (OSError, subprocess.SubprocessError) as e:
        sys.stderr.write(f"[follow] 弹不出通知：{e}\n")


def notice_not_shown(ledger: Ledger, title: str, text: str, missed: list, *, clock: Callable = now_bjt, err=None,
                     tell: Optional[Callable[[str], tuple]] = None) -> None:
    """``follow``'s notice where there is no macOS notification to show it (Windows): one line on stderr (the window of
    start-follow.cmd), one line appended to follow-alerts.jsonl in the ledger folder (0600), and ``missed`` gets it
    (follow then exits ``EXIT_NOT_SHOWN``).  The texts as ``mac_notify`` would show them.  ``tell`` (the config's
    ``relay_config``): the notice goes to the admin's WeChat through the bot too (抖音号 by their last 4 characters);
    told there, it is no longer missed (the line says ``"wechat": true``)."""
    err = err or sys.stderr
    told = False
    if tell is not None:
        try:
            told, _ = tell(mask_awemes(f"{title[:120]}：{text[:400]}", ledger.never_again()))
        except Exception:                                  # (telling never keeps follow from writing its state)
            told = False
    where = "已发到管理员微信" if told else f"这台电脑弹不了 Mac 的通知，记在 {FOLLOW_ALERTS}"
    err.write(f"[follow] [提醒] {title[:120]}：{text[:400]}（{where}）\n")
    err.flush()
    line = {"at": clock().isoformat(timespec="seconds"), "title": title[:120], "text": text[:400], **({"wechat": True} if told else {})}
    append_line(ledger.folder / FOLLOW_ALERTS, json.dumps(line, ensure_ascii=False))
    if not told:
        missed.append(title)


def follow_invites(cfg: dict, clis: Clis, ledger: Ledger, *, clock: Callable = now_bjt,
                   notify: Optional[Callable] = None) -> dict:
    """查一轮：台账里发出去了的卡（sent true），发卡后 follow_days 天内、还没回 / 没拒的；发卡 2 天内的隔 25 分钟以上查一次，
    更早的隔 115 分钟以上，一次最多 follow_max 位（最久没查的先查）。状态变了就通知并记进 follow.jsonl；状态存在 follow-state.json。"""
    now = clock()
    hours = cfg["follow_hours"]
    if not hours[0] <= now.astimezone(BJT).hour < hours[1]:
        return {"skipped": f"北京时间 {hours[0]}～{hours[1]} 点之外不查"}
    state_path = ledger.folder / FOLLOW_STATE
    try:
        state = json.loads(state_path.read_text(encoding="utf-8"))
        if not isinstance(state, dict):
            raise ValueError("not an object")
    except (OSError, ValueError):
        state = {}
    creators = state.setdefault("creators", {})
    sent: Dict[str, datetime] = {}
    for a in ledger._attempts().values():
        at = _when(a.get("at"))
        if a.get("sent") is True and a.get("aweme_id") and at is not None:
            sent[a["aweme_id"]] = min(sent.get(a["aweme_id"], at), at)
    due = []
    for aweme, at in sent.items():
        known = creators.get(aweme) or {}
        if known.get("status") in FINAL_STATUSES or now - at > timedelta(days=cfg["follow_days"]):
            continue
        last = _when(known.get("checked_at"))
        every = timedelta(minutes=25 if now - at < timedelta(days=2) else 115)
        if last is not None and now - last < every:
            continue
        due.append((last or datetime(2000, 1, 1, tzinfo=BJT), aweme))
    due = [aweme for _, aweme in sorted(due)][:cfg["follow_max"]]
    summary = {"checked": len(due), "changes": [], "waiting": 0, "problem": None}
    if due:
        busy = ""
        try:
            result = status_read(cfg, clis, due, lambda ids: ["buyin", "author-invite-status", f"--aweme-id={','.join(ids)}", "--names",
                                                              f"--pause-ms={FOLLOW_PAUSE_MS}", f"--expect-shop-id={cfg['dy_expect_shop_id']}",
                                                              "--no-open"], 1800, FOLLOW_PAUSE_MS)
        except CliBusy as e:                               # (the worker's platform command ran long: asked next round)
            busy, result = str(e), CliResult([], None, "", "", 0.0)
        if result.exit_code != 0 or result.data is None:
            why = busy or (LOGIN_HINT if result.unverifiable() else STOP_EXITS.get(result.exit_code)
                           or ("命令行超时" if result.timed_out else f"命令行退出码 {result.exit_code}：{result.said()[:160]}"))
            summary["problem"] = why
            problem = state.get("problem") or {}
            last = _when(problem.get("notified_at"))
            if notify and (last is None or now - last >= PROBLEM_EVERY):
                notify("百应：这次查不了达人回复", f"{why}。处理好以后会接着查")
                problem["notified_at"] = now.isoformat(timespec="seconds")
            state["problem"] = {**problem, "why": why, "at": now.isoformat(timespec="seconds")}
        else:
            state["problem"] = None
            for c in result.data.get("creators") or []:
                aweme = str(c.get("awemeId") or "") if isinstance(c, dict) else ""
                if aweme not in due:
                    continue
                known = creators.get(aweme) or {}
                status = c.get("status") if c.get("found") else None
                entry = {**known, "status": status, "nickname": str(c.get("nickname") or known.get("nickname") or ""),
                         "checked_at": now.isoformat(timespec="seconds")}
                if status is not None and status != known.get("status"):
                    entry["changed_at"] = now.isoformat(timespec="seconds")
                    if status != 2:
                        summary["changes"].append({"aweme_id": aweme, "nickname": entry["nickname"], "from": known.get("status"), "to": status})
                creators[aweme] = entry
    summary["waiting"] = sum(1 for aweme in sent if (creators.get(aweme) or {}).get("status") not in FINAL_STATUSES)
    for change in summary["changes"]:
        rec = {"at": now.isoformat(timespec="seconds"), **change}
        append_line(ledger.folder / FOLLOW_LOG, json.dumps(rec, ensure_ascii=False))
    if notify:
        for change in summary["changes"][:4]:
            who = f"{change['nickname'] or '达人'}（{change['aweme_id']}）"
            if change["to"] == 4:
                notify("百应：达人回复了邀约", f"{who} 回复了：去百应「合作消息」看她说什么，要加微信就加")
            elif change["to"] == 3:
                notify("百应：达人拒绝了邀约", f"{who} 拒绝了")
            else:
                notify("百应：邀约状态变了", f"{who} 现在是「{STATUS_WORDS.get(change['to'], change['to'])}」")
        if len(summary["changes"]) > 4:
            notify("百应：还有达人回复", f"另外还有 {len(summary['changes']) - 4} 位的状态变了：去百应「合作消息」看")
    state["checked_at"] = now.isoformat(timespec="seconds")
    private_write(state_path, json.dumps(state, ensure_ascii=False, indent=1) + "\n")
    return summary


# ── day: the whole routine as one command ────────────────────────────────────
# What an agent session did by hand every day until 2026-11-19 (creator-invites/bin: seen_ids.py, the day's config with
# the 聚水潭 list moved on, plan --count 300, make_only.py, the picks read by eye, brand_check.py, the rolling-24-hour
# count, round.py's rounds): ``run_day``.  The plan once a day (never twice unless --replan), the picks of the still
# valid plans by ``pick_day``, the cards by ``run_plan`` itself (its per-card safety unchanged), inside the hours and
# under the rolling cap, then the report.  Sending only with the config's ``day.send``.  One day run at a time
# (day.lock); a state file a day (``day-YYYYMMDD.json``, 0600) says which step is done, so a restarted run goes on.

DAY_DIR = "day"
EXIT_DAY_BUSY = 4                                          # another day run holds the day lock (the worker looks again later)
TELL_TRIES_MAX = 6                                         # a day report the bot did not take: tried this often (runs, --tell-again)
STOP_WHY = "被要求停下（worker 停下或重启）：手上那张卡做完了"   # run_plan's stop at ``stop`` (the day run's)
# How a day ended (state ``ended.kind``).  These end the day for good: a later start the same day sends nothing unless a
# person asks with --resume (the worker's start never does).
BLOCKING_ENDS = ("stopped",)
# The one end that waits for the day's own retry (day.rate_limit_retry_min, off by default; 2026-11-21: a rate limit on
# the very first search at 10:00 cost the PC a whole day without a card): the list step stopped at a wall the command
# line named a rate limit (``wall_kind``), no card of today attempted yet.  The run exits EXIT_DAY_RETRY, as does every
# later run of the day before the state's ``rate_retry.at`` (nothing asked of any platform); the first plain run at or
# after it marks the retry used and goes on as --resume would.  Anything blocking after it ends the day for good.
RETRY_END = "retry"
EXIT_DAY_RETRY = 5                                         # the day waits for its one retry (the worker looks again later)
RATE_RETRY_MIN = (30, 480)                                 # day.rate_limit_retry_min, when not 0 (minutes)
RATE_RETRY_ROOM_MIN = 30                                   # the retry only when it is this long before the end of day.hours
LEDGER_BUSY_SEC = 60                                      # another run holds the ledger: looked at again this often
WINDOW_MARGIN_SEC = 60                                     # a card leaves the rolling 24 h this long after its 24 hours
REPORT_HELD_MAX = 6                                        # held creators named in the WeChat report
REPORT_NAMED_MAX = 6                                       # find.named's ones not listed, named in the WeChat report


def day_folder(cfg: dict) -> Path:
    return private_dir(cfg["home"] / DAY_DIR)


class DayLock:
    """One day run at a time (``<home>/day/day.lock``: oscompat's lock, msvcrt on Windows)."""

    def __init__(self, folder: Path):
        self.path = folder / "day.lock"
        self.fd: Optional[int] = None

    def __enter__(self):
        fd = os.open(str(self.path), os.O_WRONLY | os.O_CREAT, 0o600)
        try:
            taken = oscompat.try_lock(fd)
        except oscompat.LockUnavailable as e:
            os.close(fd)
            raise ToolError(f"这台电脑上拿不了 day 的锁（{e}）：什么都不做", EXIT_FAILED)
        if not taken:
            os.close(fd)
            raise ToolError(f"另一个 day 正在跑（{self.path}）：这次不跑", EXIT_DAY_BUSY)
        self.fd = fd
        return self

    def __exit__(self, *exc):
        if self.fd is not None:
            oscompat.unlock(self.fd)
            os.close(self.fd)
            self.fd = None
        return False


def new_day_state(day) -> dict:
    return {"kind": "creator-invite-day", "version": 1, "date": day.isoformat(), "plans": [], "plan": None,
            "brand_retry": None, "picks": {}, "tried": {}, "sent": [], "undelivered": 0, "probed": False, "batches": 0,
            "ended": None, "reported": ""}


def load_day_state(path: Path, day) -> dict:
    try:
        state = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return new_day_state(day)
    if not isinstance(state, dict) or state.get("kind") != "creator-invite-day" or state.get("date") != day.isoformat():
        return new_day_state(day)
    return {**new_day_state(day), **state}


def save_day_state(path: Path, state: dict) -> None:
    state["updated_at"] = now_bjt().isoformat(timespec="seconds")
    tmp = Path(str(path) + ".tmp")
    private_write(tmp, json.dumps(state, ensure_ascii=False, indent=1) + "\n")
    replace_file(tmp, path)


def _plan_time(plan: dict, path: Path) -> Optional[datetime]:
    moment = _when(plan.get("created_at"))
    if moment is None:
        try:
            moment = datetime.fromtimestamp(path.stat().st_mtime, BJT)
        except OSError:
            return None
    return moment


def seen_ids(plans_dir: Path, now: datetime, days: float, first: str = "") -> tuple:
    """seen_ids.py: the 抖音号 a new plan need not look up again — the creators and spare ones of every plan of the last
    ``days`` days, and the excluded ones of those whose id is ``first`` or later ("" = every one).
    ``(ids, plans, plans with their excluded ones)``."""
    seen: set = set()
    plans = with_excluded = 0
    for f in sorted(plans_dir.glob("plan-P*.json")):
        try:
            plan = json.loads(f.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
        moment = _plan_time(plan, f) if isinstance(plan, dict) else None
        if moment is None or now - moment > timedelta(days=days):
            continue
        plans += 1
        rows = list(plan.get("creators") or []) + [c for c in plan.get("spare") or [] if isinstance(c, dict)]
        if f.stem[len("plan-"):] >= first:
            rows += plan.get("excluded") or []
            with_excluded += 1
        seen |= {str(c.get("aweme_id") or "") for c in rows if isinstance(c, dict)} - {""}
    return seen, plans, with_excluded


def _query_key(q: dict) -> str:
    return json.dumps({k: v for k, v in q.items() if k != "page"}, sort_keys=True, ensure_ascii=False)


def day_queries(cfg: dict, folder: Path) -> List[dict]:
    """The 聚水潭 searches of today's plan: as the config has them, each one's ``page`` moved on by the pages the earlier
    plans read (``day.advance_pages``; the day's config used to be copied with the list 5 pages on).  A search changed
    in the config starts again from its own ``page``; past page 500 (the CLI's limit) too."""
    queries = [dict(q) for q in cfg["find"]["queries"]]
    if not cfg["day"]["advance_pages"]:
        return queries
    try:
        cursor = json.loads((folder / "cursor.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        cursor = {}
    known = cursor.get("next") if isinstance(cursor, dict) and isinstance(cursor.get("next"), dict) else {}
    for q in queries:
        page = known.get(_query_key(q))
        if isinstance(page, int) and not isinstance(page, bool) and 1 <= page <= 500:
            q["page"] = page
    return queries


def advance_queries(folder: Path, queries: List[dict]) -> None:
    """After a plan: where each of its searches goes on next time (``day_queries``)."""
    nxt = {}
    for q in queries:
        page = int(q.get("page", 1)) + int(q.get("pages", 1))
        nxt[_query_key(q)] = page if page <= 500 else 1
    private_write(folder / "cursor.json", json.dumps({"next": nxt}, ensure_ascii=False, indent=1) + "\n")


def day_window(cfg: dict, day) -> tuple:
    """The sending hours of ``day`` (a date, or a moment: its Beijing date) as two moments; never across midnight
    (``day.hours`` ends at 24 at the latest), so a run still alive the next day sends nothing on its old state."""
    if isinstance(day, datetime):
        day = day.astimezone(BJT).date()
    base = datetime(day.year, day.month, day.day, tzinfo=BJT)
    start, end = cfg["day"]["hours"]
    return base + timedelta(hours=start), base + timedelta(hours=end)


def rolling_cap(cfg: dict) -> int:
    """day.rolling_cap, never above the tool's own daily_cap (when one is set)."""
    cap = cfg["day"]["rolling_cap"]
    return min(cap, cfg["daily_cap"]) if cfg["daily_cap"] else cap


def window_times(ledger: Ledger, since: datetime) -> List[datetime]:
    """When the cards of the rolling window went (sent or not known; ``sent_since`` counts the same ones), oldest first;
    one whose time cannot be read is not here (``sent_since`` counts it: never under)."""
    out = []
    for a in ledger._attempts().values():
        if a["sent"] is False:
            continue
        at = _when(a.get("at"))
        if at is not None and at >= since:
            out.append(at)
    return sorted(out)


def ledger_day(ledger: Ledger, day) -> dict:
    """The cards of one day (Beijing time) in the ledger: sent (or not known), of them verified, not delivered, not known."""
    attempts: Dict[str, dict] = {}
    for rec in ledger.records():
        if rec.get("event") == "attempt" and rec.get("attempt"):
            at = _when(rec.get("at"))
            if at is not None and at.astimezone(BJT).date() == day:
                attempts[rec["attempt"]] = {"sent": None, "outcome": None}
        elif rec.get("event") == "result" and rec.get("attempt") in attempts:
            attempts[rec["attempt"]].update(sent=rec.get("sent"), outcome=rec.get("outcome"))
    vals = list(attempts.values())
    return {"sent": sum(1 for a in vals if a["sent"] is not False),
            "verified": sum(1 for a in vals if a["outcome"] in CONFIRMED_OUTCOMES),
            "not_delivered": sum(1 for a in vals if a["outcome"] == NOT_DELIVERED),
            "unknown": sum(1 for a in vals if a["sent"] is None)}


def attempted_on(ledger: Ledger, day) -> int:
    """The cards of one day (Beijing time) that got as far as their ``attempt`` line, whatever became of them (one
    whose time cannot be read is counted too: the rate-limit retry is only for a day nothing was tried on)."""
    n = 0
    for rec in ledger.records():
        if rec.get("event") == "attempt":
            at = _when(rec.get("at"))
            n += at is None or at.astimezone(BJT).date() == day
    return n


def day_plans(cfg: dict, folder: Path, now: datetime) -> tuple:
    """The plans whose creators may still be sent: every plan a day run made (its state files) and ``day.also_plans``,
    not older than ``plan_max_age_days`` and with the card's settings of now (run would refuse them), oldest first.
    ``(plans, problems)``: problems = what is wrong with the ones left out."""
    ids: List[str] = []
    for f in sorted(folder.glob("day-*.json")):
        try:
            state = json.loads(f.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
        for pid in (state.get("plans") or []) if isinstance(state, dict) else []:
            if isinstance(pid, str) and PLAN_ID.match(pid) and pid not in ids:
                ids.append(pid)
    ids += [pid for pid in cfg["day"]["also_plans"] if pid not in ids]
    plans, problems = [], []
    for pid in ids:
        path = cfg["home"] / "plans" / f"plan-{pid}.json"
        try:
            plan = load_plan(str(path))
        except ToolError:
            problems.append(f"清单 {pid} 读不了")
            continue
        moment = _plan_time(plan, path)
        if moment is None or now - moment > timedelta(days=cfg["plan_max_age_days"]):
            continue                                       # (an old one is no problem: it has had its days)
        s = plan.get("settings") or {}
        if s.get("commission_rate") != cfg["commission_rate"] or s.get("rights") != cfg["rights"]:
            problems.append(f"清单 {pid} 的专属佣金或权益和现在的配置不一样：不发它的人")
            continue
        plans.append((moment, plan))
    plans.sort(key=lambda p: p[0])
    return [p for _, p in plans], problems


def _tail(aweme) -> str:
    """A 抖音号 as the admin's WeChat sees it: its last 4 characters."""
    aweme = str(aweme or "")
    return aweme if len(aweme) <= 4 else "…" + aweme[-4:]


class DayRun:
    """One ``invite.py day``: the steps of the module's ``day`` section, on ``state`` (saved after each step).
    ``stopping()``: True when the run is asked to stop (the worker stops or restarts): the card in hand is finished,
    no other begins; ``nap(seconds)``: the run's own waits (cut short by a stop), never the ones inside a card."""

    def __init__(self, cfg: dict, ledger: Ledger, *, send: bool, replan: bool = False, resume: bool = False,
                 runner: Callable = subprocess.run, sleep: Callable = time.sleep, uniform: Callable = random.uniform,
                 clock: Callable = now_bjt, err=None, tell: Optional[Callable[[str], tuple]] = None,
                 stopping: Callable[[], bool] = lambda: False, nap: Optional[Callable] = None):
        self.cfg, self.ledger, self.send, self.replan, self.resume = cfg, ledger, send, replan, resume
        self.runner, self.sleep, self.uniform, self.clock = runner, sleep, uniform, clock
        self.stopping, self.nap = stopping, nap or sleep
        self.err = err or sys.stderr
        self.tell = tell                                    # the report to the admin's WeChat: (told, why)
        self.folder = day_folder(cfg)
        self.day = clock().astimezone(BJT).date()
        self.path = self.folder / f"day-{self.day:%Y%m%d}.json"
        self.state = load_day_state(self.path, self.day)
        self.portraits_path = portraits_path(cfg)
        self.clis = Clis(cfg, self.folder / f"work-{self.day:%Y%m%d}", runner=runner, stamp=ledger.folder / "last-request")
        self.plans: List[dict] = []
        self.picked: dict = {"decisions": {}, "order": []}
        self.list_stop: Optional[StopRun] = None             # the stop the list step (make_plan) ended with, this run
        self.retrying = False                               # this run is the day's one retry after a rate limit

    def save(self) -> None:
        save_day_state(self.path, self.state)

    def say(self, text: str) -> None:
        self.err.write(f"[day] {self.clock().astimezone(BJT):%H:%M} {text}\n")
        self.err.flush()

    # ── the steps ──────────────────────────────────────────────────────────

    def run(self) -> dict:
        before = self.state.get("ended") or {}
        now = self.clock()
        stamp = now.isoformat(timespec="seconds")
        retry = self.state.get("rate_retry")
        pending = before.get("kind") == RETRY_END and isinstance(retry, dict) and not retry.get("used")
        retry_at = (_when(retry.get("at")) or now) if pending else now
        if pending and self.resume:                         # (a person looked: the retry is not needed any more)
            self.state["rate_retry"] = {**retry, "used": True, "used_at": stamp, "by": "resume"}
        elif pending and self.send and now >= retry_at:
            self.state["rate_retry"] = {**retry, "used": True, "used_at": stamp, "by": "auto"}
            self.retrying = True                            # (as --resume would, now; marked used first: never twice)
        elif isinstance(retry, dict) and retry.get("used") and self.resume:
            self.state["rate_retry"] = {**retry, "resumed_at": stamp}    # (a person's word after it: no longer 「自动再试过」)
        held = before.get("kind") in BLOCKING_ENDS or pending
        blocked = held and not self.resume and not self.retrying
        if not blocked:
            if held:
                self.state.update(undelivered=0, probed=False, resumed_at=stamp)
            self.state["ended"] = None
        self.state.update(send=self.send, started_at=self.state.get("started_at") or stamp)
        self.save()
        try:
            if not blocked and not self.stopping() and (self.replan or not (self.state.get("plan") or {}).get("plan_id")):
                if self.retrying:
                    self.say("限流以后自动再试一次（今天只这一次）：重新出清单")
                self.make_plan()
            self.pick()
            if blocked and pending:
                self.say(f"列清单时被限流：{retry_at.astimezone(BJT):%H:%M} 自动再试一次，"
                         + ("还没到时间" if self.send else "这次不发卡（--no-send / day.send 关着）不算那一次") + "：这次什么都不做")
            elif blocked:
                self.say(f"今天已经停了：{before.get('why')}（要接着发：人看过以后跑 day --resume）")
            elif self.stopping():
                self.end(STOP_WHY, kind="interrupted")
            elif not self.send:
                self.brand_retry()
                self.end("发卡开关关着（day.send）：只出清单、挑人，一张卡都没发", kind="off")
            elif self.clock() >= day_window(self.cfg, self.day)[1]:
                self.end(f"清单出来的时候已经过了今天的发卡时段（{self.cfg['day']['hours'][1]}:00）：今天不发，留到明天", kind="hours")
            else:
                self.send_cards()
        except StopRun as e:
            due = self.rate_retry_due(e)
            if due is not None:
                self.state["rate_retry"] = {"at": due.isoformat(timespec="seconds"), "why": str(e)[:400], "wall": e.wall,
                                            "set_at": self.clock().isoformat(timespec="seconds"), "used": False}
                self.end(str(e), exit_code=e.exit_code, kind=RETRY_END)
                self.say(f"列清单时平台限流、今天一张卡都还没试：{due.astimezone(BJT):%H:%M} 自动再试一次（今天只这一次）")
            else:
                self.end(str(e), exit_code=e.exit_code if e.exit_code in STOP_EXITS else EXIT_FAILED, kind="stopped")
        return self.report(blocked=blocked)

    def rate_retry_due(self, stop: StopRun) -> Optional[datetime]:
        """When the day is tried once more by itself after ``stop`` (day.rate_limit_retry_min), or None (it waits for a
        person, as before): only for the list step of a run that sends (``list_stop``), a wall the command line named a
        rate limit (a verification, or one its words do not tell: never), no card of today attempted (the ledger, a
        batch of this day's), the day's one retry not had (or used up by a person's --resume), and the retry at least
        RATE_RETRY_ROOM_MIN before the end of day.hours."""
        minutes = self.cfg["day"]["rate_limit_retry_min"]
        if not minutes or not self.send or stop is not self.list_stop or stop.wall != RATE_LIMIT:
            return None
        if self.state.get("rate_retry") or self.state.get("batches") or attempted_on(self.ledger, self.day):
            return None
        due = self.clock() + timedelta(minutes=minutes)
        if due > day_window(self.cfg, self.day)[1] - timedelta(minutes=RATE_RETRY_ROOM_MIN):
            return None
        return due

    def make_plan(self) -> None:
        """seen_ids.py, the day's searches, plan --count; the plan's file in <home>/plans, as plan writes it."""
        now = self.clock()
        plans_dir = private_dir(self.cfg["home"] / "plans")
        seen, n_plans, n_excluded = seen_ids(plans_dir, now, self.cfg["day"]["seen_days"], self.cfg["day"]["seen_excluded_from"])
        seen |= skip_ids(self.cfg)
        seen_file = self.folder / f"seen-{self.day:%Y%m%d}.txt"
        private_write(seen_file, f"# invite.py day {now:%Y-%m-%d %H:%M}: {n_plans} plans ({n_excluded} with their excluded ones)\n"
                      + "".join(a + "\n" for a in sorted(seen)))
        queries = day_queries(self.cfg, self.folder)
        cfg = {**self.cfg, "find": {**self.cfg["find"], "queries": queries, "dy_skip_file": str(seen_file)}}
        clis = Clis(cfg, plans_dir / f"work-{now:%Y%m%d-%H%M%S}", runner=self.runner, stamp=self.ledger.folder / "last-request",
                    stop=self.stopping)
        # find.dy_page_budget（2026-11-23）：抖音那几组搜索这份清单最多读几页、每组接着上次的页（dy-cursor.json）；0 = 和以前一样
        pager = (DyPager.load(self.cfg, self.folder)
                 if self.cfg["find"].get("dy_page_budget") and self.cfg["find"].get("dy_queries") else None)
        self.say(f"出清单（--count {self.cfg['day']['count']}，看过的 {len(seen)} 位不再查）")
        try:
            plan = build_plan(cfg, clis, self.ledger, self.cfg["day"]["count"], moment=now, dy_pager=pager)
        except StopAsked:
            self.say("出清单的时候被要求停下：下次接着出")
            return
        except StopRun as e:
            self.state["plan"] = {"failed": "清单没出成：平台说停", "at": now.isoformat(timespec="seconds")}
            self.save()
            self.list_stop = e                              # (only a stop of the list step may be tried again: rate_retry_due)
            raise
        except ToolError as e:
            self.state["plan"] = {"failed": f"清单没出成：{e}", "at": now.isoformat(timespec="seconds")}
            self.save()
            self.say(str(self.state["plan"]["failed"]))
            return
        paths = write_plan(plan, plans_dir)
        remember_named(self.ledger.folder, plan)            # (find.named: only once the plan's file is there)
        if self.cfg["day"]["advance_pages"]:
            advance_queries(self.folder, queries)
        if pager is not None:                               # (only now: a list that failed or was stopped moves nothing on)
            pager.save(self.folder, plan["plan_id"])
        self.state["plans"] = [*self.state.get("plans", []), plan["plan_id"]]
        self.state["plan"] = {"plan_id": plan["plan_id"], "file": str(paths["json"]), "at": self.clock().isoformat(timespec="seconds"),
                              "creators": len(plan["creators"]), "spare": len(plan.get("spare") or []),
                              "excluded": len(plan["excluded"]), "found": (plan.get("douyin") or {}).get("found", 0),
                              "brand_stopped": (plan.get("brand") or {}).get("stopped"), "notes": plan.get("notes") or [],
                              "seen": len(seen), "pages": [q.get("page", 1) for q in queries], "requests": plan.get("requests")}
        if pager is not None:
            p = pager.summary()
            self.state["plan"]["dy_pages"] = {"budget": p["budget"], "read": p["read"], "next_group": p["next_group"],
                                              "stopped": (p["stopped"] or {}).get("group")}
        if plan.get("named"):                               # find.named (2026-11-25): its line in the report
            self.state["plan"]["named"] = plan["named"]
        self.save()
        self.say(f"清单 {plan['plan_id']}：{len(plan['creators'])} 位")

    def pick(self) -> None:
        """``pick_day`` over the still valid plans; the decisions kept in the state (for the report and a restart)."""
        self.plans, problems = day_plans(self.cfg, self.folder, self.clock())
        asked = set(((self.state.get("brand_retry") or {}).get("asked")) or [])
        self.picked = pick_day(self.plans, self.ledger.never_again(), self.cfg["picks"], load_portraits(self.portraits_path),
                               drop_ids=set(self.cfg["rules"]["drop_ids"]), asked_again=asked,
                               named=frozenset(a.casefold() for a in named_ids(self.cfg)))
        self.state["picks"] = self.picked["decisions"]
        self.state["plan_problems"] = problems
        self.state["plans_used"] = [p["plan_id"] for p in self.plans]
        self.save()

    def brand_retry_due(self) -> Optional[datetime]:
        """When the held ones whose brand concentration nobody knows are asked for once more (R4: once a day,
        ``day.brand_retry_minutes`` after the plan); None when there is nobody to ask, or it was done."""
        if self.state.get("brand_retry"):
            return None
        if not any(d["decision"] == "held" and d["rule"] == "brand_unknown" for d in self.picked["decisions"].values()):
            return None
        since = _when((self.state.get("plan") or {}).get("at")) or _when(self.state.get("started_at")) or self.clock()
        return since + timedelta(minutes=self.cfg["day"]["brand_retry_minutes"])

    def brand_retry(self) -> bool:
        """The look-up of ``brand_retry_due`` once its time has come (never waited for here); True when it asked."""
        due = self.brand_retry_due()
        if due is None or self.clock() < due:
            return False
        ids = [a for a, d in self.picked["decisions"].items() if d["decision"] == "held" and d["rule"] == "brand_unknown"]
        self.say(f"再问一次 {len(ids)} 位的品牌集中度")
        done = recheck_brands(self.cfg, self.clis, ids, self.portraits_path)
        self.state["brand_retry"] = {**done, "at": self.clock().isoformat(timespec="seconds")}
        self.save()
        self.pick()
        return True

    def queue(self) -> List[str]:
        never = self.ledger.never_again()
        tried = self.state.get("tried") or {}
        return [a for a in self.picked["order"] if a not in never and a not in tried]

    def free_slots(self, now: datetime) -> tuple:
        """(free slots in the rolling 24 hours, cards in it, the moment the oldest of them leaves it or None)."""
        cap = rolling_cap(self.cfg)
        since = now - timedelta(hours=24)
        in_window = self.ledger.sent_since(since)
        times = window_times(self.ledger, since)
        nxt = times[0] + timedelta(hours=24, seconds=WINDOW_MARGIN_SEC) if times else None
        return cap - in_window, in_window, nxt

    def send_cards(self) -> None:
        """The cards, inside the hours of the state's day and the rolling 24 hours, by ``run_plan`` (its per-card safety
        as it is).  The free slots are counted again under the ledger lock, right before the cards, from the ledger as
        it is then (a round by hand in between is counted)."""
        cfg, day = self.cfg, self.cfg["day"]
        start, end = day_window(cfg, self.day)
        cap = rolling_cap(cfg)
        attempted_before = False
        while True:
            if self.stopping():
                return self.end(STOP_WHY, kind="interrupted")
            now = self.clock()
            if now >= end:
                return self.end(f"{UNTIL_WHY}（{day['hours'][1]}:00）", kind="hours")
            if now < start:
                self.say(f"等到 {day['hours'][0]}:00 再发")
                self.nap((start - now).total_seconds())
                continue
            if self.brand_retry():
                continue
            queue = self.queue()
            due = self.brand_retry_due()
            if not queue and due is not None and due < end:    # (the second look may still find some to send)
                self.say(f"等到 {due.astimezone(BJT):%H:%M} 再问一次品牌集中度")
                self.nap(max((due - now).total_seconds(), 1))
                continue
            if not queue:
                return self.end("今天能发的都发了" if self.state["sent"] else "清单里没有能发的人", kind="done")
            free, in_window, nxt = self.free_slots(now)
            if free <= 0:
                if nxt is None or nxt >= end:
                    return self.end(f"滚动 24 小时里已经 {in_window} 张（上限 {cap}），到 {day['hours'][1]}:00 腾不出位置", kind="window")
                self.say(f"24 小时里已经 {in_window} 张，等到 {nxt.astimezone(BJT):%H:%M} 再发")
                self.nap(max((nxt - now).total_seconds(), 1))
                continue
            probing = self.state["undelivered"] == 1 and not self.state["probed"]
            if probing:
                after = (_when(self.state.get("undelivered_at")) or now) + timedelta(minutes=day["undelivered_wait_minutes"])
                if now < after:
                    self.say(f"一张卡没送到：等到 {after.astimezone(BJT):%H:%M} 再试一张")
                    self.nap((after - now).total_seconds())
                    continue
            plan_id = self.picked["decisions"][queue[0]]["plan_id"]
            ids = []
            for a in queue:
                if self.picked["decisions"][a]["plan_id"] != plan_id:
                    break
                ids.append(a)
            plan = next(p for p in self.plans if p["plan_id"] == plan_id)
            if attempted_before:
                self.sleep(self.uniform(*cfg["wait_between"]))
            if self.stopping():
                continue
            try:
                self.ledger.lock()
            except ToolError as e:
                if e.exit_code != EXIT_USAGE:
                    raise
                self.say("另一个 run 在用台账：过一分钟再看")
                self.nap(LEDGER_BUSY_SEC)
                continue
            try:
                free, _, _ = self.free_slots(self.clock())     # (again, with the ledger as it is now)
                if free <= 0:
                    continue
                summary = run_plan(cfg, plan, plan_id, self.clis, self.ledger, limit=1 if probing else free, order=ids,
                                   until=end, sleep=self.sleep, uniform=self.uniform, clock=self.clock, stop=self.stopping)
            except StopRun:
                raise
            except ToolError as e:                       # (this plan cannot be sent from now: its people wait)
                for a in ids:
                    self.state["tried"][a] = f"这份清单发不了：{e}"
                self.save()
                continue
            finally:
                self.ledger.unlock()
            attempted_before = True
            if self.record(summary, 1 if probing else free):
                return

    def record(self, summary: dict, limit: int) -> bool:
        """What one ``run_plan`` did, into the state; True when the day ends here (``end`` was called)."""
        self.state["batches"] += 1
        at = self.clock().isoformat(timespec="seconds")
        for x in summary["sent"]:
            self.state["sent"].append({"aweme_id": x["aweme_id"], "outcome": x.get("outcome"), "at": at})
        for x in summary["skipped"] + summary["conflicts"]:
            if x.get("outcome") != NOT_DELIVERED and x.get("aweme_id") and "没记 attempt" not in str(x.get("why") or ""):
                self.state["tried"][x["aweme_id"]] = str(x.get("why") or x.get("outcome") or "跳过")[:200]
        if summary["sent"] and self.state["undelivered"] == 1:
            self.state["probed"] = True                     # the card after an undelivered one went out
        self.save()
        stopped = summary.get("stopped")
        if not stopped:
            return False
        if stopped.get("until"):
            self.end(f"{UNTIL_WHY}（{self.cfg['day']['hours'][1]}:00）", kind="hours")
            return True
        if stopped.get("stop"):
            self.end(STOP_WHY, kind="interrupted")
            return True
        if stopped.get("why") == f"这次只发 {limit} 位（--limit）":
            return False
        last = summary["skipped"][-1] if summary["skipped"] else {}
        if last.get("outcome") == NOT_DELIVERED:
            self.state["undelivered"] += 1
            self.state["undelivered_at"] = at
            self.save()
            if self.state["undelivered"] >= 2:
                self.end(f"今天第二张没送到的卡：今天不再发（{stopped['why']}）", kind="stopped")
                return True
            self.say("一张卡没送到（平台收下了请求却没发卡）：等一会儿再试一张")
            return False
        self.end(stopped["why"], exit_code=stopped.get("exit") if stopped.get("exit") in STOP_EXITS else None, kind="stopped")
        return True

    def end(self, why: str, exit_code: Optional[int] = None, kind: str = "done") -> None:
        """How the day ended (``kind``: off, hours, done, window, interrupted, or stopped: a platform stop, the second
        undelivered card, a card whose fate is not known …, which ends the day for good, BLOCKING_ENDS; or RETRY_END:
        the day's one retry after a rate limit is waited for).  ``after_retry``: a blocking end after that retry went
        on by itself (no person's --resume since): the report says the retry did not help."""
        self.state["ended"] = {"why": str(why)[:400], "at": self.clock().isoformat(timespec="seconds"), "exit": exit_code,
                               "kind": kind}
        retry = self.state.get("rate_retry") or {}
        if kind in BLOCKING_ENDS and retry.get("by") == "auto" and not retry.get("resumed_at"):
            self.state["ended"]["after_retry"] = True
        self.save()
        self.say(f"今天停在：{why}")

    # ── the report ─────────────────────────────────────────────────────────

    def counts(self) -> dict:
        decisions = self.state.get("picks") or {}
        by: Dict[str, int] = {k: 0 for k in DECISIONS}
        done = 0
        for d in decisions.values():
            if d.get("rule") == "ledger":
                done += 1                                   # (sent before: counted apart, not as 「不发」)
            else:
                by[d["decision"]] = by.get(d["decision"], 0) + 1
        never = self.ledger.never_again()
        tried = self.state.get("tried") or {}
        left = [a for a in self.picked["order"] if a not in never and a not in tried]
        now = self.clock()
        return {"by_decision": by, "done": done, "left": len(left), "today": ledger_day(self.ledger, self.day),
                "this_run": len(self.state.get("sent") or []), "rolling": self.ledger.sent_since(now - timedelta(hours=24)),
                "cap": rolling_cap(self.cfg), "week": self.ledger.sent_this_week(now), "weekly_cap": self.cfg["weekly_cap"]}

    def report(self, blocked: bool = False) -> dict:
        counts = self.counts()
        decisions = self.state.get("picks") or {}
        held = [(a, d) for a, d in decisions.items() if d["decision"] == "held"]
        outs: Dict[str, int] = {}
        for d in decisions.values():
            if d["decision"] == "out":
                outs[d["why"]] = outs.get(d["why"], 0) + 1
        plan = self.state.get("plan") or {}
        ended = self.state.get("ended") or {}
        lines = [f"# 邀约卡 {self.day:%Y-%m-%d}（invite.py day）", ""]
        if plan.get("plan_id"):
            lines.append(f"- 清单 {plan['plan_id']}：进清单 {plan.get('creators', 0)} 位（备选 {plan.get('spare', 0)}、没进 {plan.get('excluded', 0)}；"
                         f"抖音那边找到 {plan.get('found', 0)} 位，看过的 {plan.get('seen', 0)} 位不再查）")
            dp = plan.get("dy_pages")                      # find.dy_page_budget 开着时（2026-11-23）
            if dp:
                lines.append(f"  - 抖音达人广场的搜索读了 {dp.get('read', 0)} / {dp.get('budget')} 页（find.dy_page_budget）"
                             + (f"，第 {dp['stopped']} 组被限流、停在那里" if dp.get("stopped") else "")
                             + f"；下次从第 {dp.get('next_group')} 组起")
            for note in plan.get("notes") or []:
                lines.append(f"  - {note}")
            if plan.get("named"):                          # find.named（2026-11-25）
                lines.append(f"- {named_line(plan['named'])}")
        else:
            lines.append(f"- 清单：{plan.get('failed') or '今天没出新清单'}")
        lines.append(f"- 一起挑的清单：{'、'.join(self.state.get('plans_used') or []) or '没有'}")
        for p in self.state.get("plan_problems") or []:
            lines.append(f"  - {p}")
        by = counts["by_decision"]
        lines.append(f"- 挑人：发 {by['send']}、最后发 {by['late']}、等人定 {by['held']}、不发 {by['out']}"
                     + (f"（另 {counts['done']} 位台账里发过）" if counts["done"] else ""))
        retry = self.state.get("brand_retry")
        if retry:
            lines.append(f"- 品牌集中度又问了 {len(retry.get('asked') or [])} 位，查到 {len(retry.get('found') or [])} 位"
                         + (f"（{retry['why']}）" if retry.get("why") else ""))
        t = counts["today"]
        lines.append(f"- 今天台账里发出 {t['sent']} 张（核实到了 {t['verified']}、没送到 {t['not_delivered']}、不知道发出去没有 {t['unknown']}；"
                     f"这次 day 发的 {counts['this_run']}）")
        lines.append(f"- 滚动 24 小时 {counts['rolling']} 张（上限 {counts['cap']}）；本周 {counts['week']} / {counts['weekly_cap']}")
        lines.append(f"- 停在：{ended.get('why') or '还在跑'}")
        if ended.get("kind") in BLOCKING_ENDS and ended.get("after_retry"):
            lines.append("- **今天不再发**：自动再试过一次还是不行，要人看过；接着发：invite.py day --resume")
        elif ended.get("kind") in BLOCKING_ENDS:
            lines.append("- **今天不再发**：平台说停、第二张没送到、或者有一张不知道发出去没有，要人看过；接着发：invite.py day --resume")
        elif ended.get("kind") == RETRY_END:
            lines.append(f"- **{self.retry_time()} 自动再试一次**（今天只再试这一次；还被限流就等人看）")
        lines.append(f"- 留到下次的：{counts['left']} 位")
        if held:
            lines += ["", "## 等人定的", ""]
            for a, d in held:
                lines.append(f"- {d['nickname']}（{a}，{d['plan_id']}）：{d['why']}")
        if self.state.get("tried"):
            lines += ["", "## 今天试过、跳过的", ""]
            for a, why in self.state["tried"].items():
                lines.append(f"- {a}：{why}")
        if outs:
            lines += ["", "## 不发的原因", ""]
            for why, n in sorted(outs.items(), key=lambda x: -x[1]):
                lines.append(f"- {why}：{n} 位")
        text = "\n".join(lines) + "\n"
        path = self.folder / f"report-{self.day:%Y%m%d}.md"
        private_write(path, text)
        wechat = mask_awemes(self.wechat_text(counts, held, ended, plan), set(decisions) | self.ledger.never_again()
                             | set(self.state.get("tried") or {}))
        if plan.get("named"):                              # (find.named's, in any case)
            wechat = mask_ci(wechat, named_ids(self.cfg))
        same = [ended.get("why"), counts["today"], counts["left"]]
        if self.state.get("rate_retry"):                   # (the same stop again after the retry is another report)
            same += [ended.get("kind"), bool(ended.get("after_retry"))]
        fingerprint = json.dumps(same, sort_keys=True, ensure_ascii=False)
        told, why_not = False, ""
        if ended.get("kind") != "interrupted" and fingerprint != self.state.get("told_fp"):
            self.state.update(report_fp=fingerprint, report_text=wechat)
            told, why_not = self.tell_pending()
            if not told:
                self.err.write(f"[day] [日报] {wechat}\n（没发到微信：{why_not}；日报文件 {path}）\n")
                self.err.flush()
        exit_code = EXIT_DAY_RETRY if ended.get("kind") == RETRY_END else 0 if blocked else (ended.get("exit") or 0)
        return {"date": self.day.isoformat(), "plan_id": plan.get("plan_id"), "plan_failed": plan.get("failed"),
                "picks": by, "sent_today": counts["today"]["sent"], "this_run": counts["this_run"], "left": counts["left"],
                "rolling_24h": counts["rolling"], "week": counts["week"], "stopped": ended.get("why"),
                "ended": ended.get("kind"), "blocked": blocked, "exit": exit_code, "report": str(path), "told": told,
                **({"not_told": why_not} if why_not else {}),
                **({"retry_at": (self.state.get("rate_retry") or {}).get("at")} if ended.get("kind") == RETRY_END else {})}

    def retry_time(self) -> str:
        """HH:MM (Beijing time, the tool's clock) of the day's retry after a rate limit."""
        at = _when((self.state.get("rate_retry") or {}).get("at"))
        return f"{at.astimezone(BJT):%H:%M}" if at else "稍后"

    def tell_pending(self) -> tuple:
        """The report waiting to be told (``report_text`` of ``report_fp``) to the admin's WeChat: at most TELL_TRIES_MAX
        tries for one report, over this run, later runs of the day and ``--tell-again``.  ``(told, why not)``."""
        fp, text = self.state.get("report_fp"), self.state.get("report_text")
        if not fp or not text or fp == self.state.get("told_fp"):
            return False, ""
        tries = dict(self.state.get("tell_tries") or {})
        if tries.get(fp, 0) >= TELL_TRIES_MAX:
            return False, f"试过 {TELL_TRIES_MAX} 次都没发到微信：不再试，看日报文件"
        if self.tell is None:
            return False, "没配 relay_config：日报只写在文件里"
        try:
            told, why = self.tell(text)
        except Exception as e:                             # (telling never stops the day)
            told, why = False, f"{type(e).__name__}: {e}"
        if told:
            self.state.update(told_fp=fp, told=True)
        else:
            tries[fp] = tries.get(fp, 0) + 1
            self.state.update(told=False, tell_tries=tries)
        self.save()
        return told, why

    def wechat_text(self, counts: dict, held: list, ended: dict, plan: dict) -> str:
        """The admin's WeChat message: counts and reasons; nicknames (public 抖音 names) yes, 抖音号 only by their last
        4 characters, never a contact."""
        by, t = counts["by_decision"], counts["today"]
        lines = [f"邀约卡日报 {self.day:%m-%d}" + ("" if self.send else "（发卡开关关着）")]
        lines.append(f"· 清单：{plan['plan_id']} 进清单 {plan.get('creators', 0)} 位" if plan.get("plan_id")
                     else f"· 清单：{plan.get('failed') or '今天没出新清单'}")
        dp = plan.get("dy_pages") if plan.get("plan_id") else None
        if dp:                                              # find.dy_page_budget 开着时（2026-11-23）
            lines.append(f"· 抖音搜索读了 {dp.get('read', 0)}/{dp.get('budget')} 页"
                         + (f"（第 {dp['stopped']} 组被限流，停在那里）" if dp.get("stopped") else ""))
        named = plan.get("named") if plan.get("plan_id") else None
        if named:                                           # find.named（2026-11-25）
            out = named.get("out") or []
            lines.append(f"· 点名 {named.get('asked', 0)} 位，进清单 {named.get('listed', 0)} 位"
                         + (f"（{named['cut']}：这份清单只有点名的和已经读到的人）" if named.get("cut") else "")
                         + ("；没进：" + "；".join(_named_item(x, cut=24) for x in out[:REPORT_NAMED_MAX]) if out else "")
                         + (f"；另 {len(out) - REPORT_NAMED_MAX} 位见日报" if len(out) > REPORT_NAMED_MAX else ""))
        lines.append(f"· 挑人：发 {by['send']}、最后发 {by['late']}、等人定 {by['held']}、不发 {by['out']}"
                     + (f"（另 {counts['done']} 位发过）" if counts["done"] else ""))
        lines.append(f"· 今天发出 {t['sent']} 张：核实到了 {t['verified']}、没送到 {t['not_delivered']}、不知道 {t['unknown']}")
        lines.append(f"· 24 小时 {counts['rolling']}/{counts['cap']}，本周 {counts['week']}/{counts['weekly_cap']}")
        lines.append(f"· 停在：{str(ended.get('why') or '还在跑')[:120]}")
        if ended.get("kind") in BLOCKING_ENDS and ended.get("after_retry"):
            lines.append("· 今天不再发：自动再试过一次还是不行，要人看过，接着发用 day --resume")
        elif ended.get("kind") in BLOCKING_ENDS:
            lines.append("· 今天不再发：要人看过，接着发用 day --resume")
        elif ended.get("kind") == RETRY_END:
            lines.append(f"· {self.retry_time()} 自动再试一次（今天只再试这一次；还被限流就等人看）")
        if counts["left"]:
            lines.append(f"· 留到下次 {counts['left']} 位")
        if held:
            lines.append("· 等人定：" + "；".join(f"{d['nickname'][:12]}（{_tail(a)}）{d['why'][:24]}" for a, d in held[:REPORT_HELD_MAX])
                         + (f"；另 {len(held) - REPORT_HELD_MAX} 位见日报" if len(held) > REPORT_HELD_MAX else ""))
        return "\n".join(lines)


# ── telling the admin in WeChat (the bot's POST /relay/notify) ─────────────────

NOTIFY_FEATURE = "admin_notify:1"                          # src/relay/service.py's
NOTIFY_MAX_CHARS = 1000


def relay_settings(path: str) -> dict:
    """The worker's config.json as tools/claude_relay/worker.py reads it for the relay: ``relay_url`` and the token
    (``token_file`` when set; RELAY_URL / RELAY_TOKEN in the environment win).  ToolError when it has neither."""
    try:
        raw = json.loads(Path(os.path.expanduser(path)).read_text(encoding="utf-8-sig"))
    except (OSError, ValueError) as e:
        raise ToolError(f"读不了 worker 的 config.json（{path}）：{e}")
    raw = raw if isinstance(raw, dict) else {}
    token = str(raw.get("token") or "")
    if raw.get("token_file") and not os.environ.get("RELAY_TOKEN"):
        try:
            token = Path(os.path.expanduser(str(raw["token_file"]))).read_text(encoding="utf-8-sig").strip()
        except OSError as e:
            raise ToolError(f"读不了 token_file：{e}")
    url = str(os.environ.get("RELAY_URL") or raw.get("relay_url") or "").rstrip("/")
    token = os.environ.get("RELAY_TOKEN") or token
    if not url or not token:
        raise ToolError(f"{path} 里没有 relay_url 和 token")
    return {"url": url, "token": token}


def tell_admin(relay: dict, text: str, *, source: str = "invite", timeout: float = 20) -> tuple:
    """One short text to the admin's own WeChat chat through the bot (POST /relay/notify), when the bot offers it
    (GET /relay/health ``features`` has NOTIFY_FEATURE: its CLAUDE_RELAY_NOTIFY).  ``(told, why not)``; nothing is
    retried here (the bot retries WeChat itself)."""
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))     # (as the worker: no proxy to the bot)

    def call(path: str, body: Optional[dict] = None):
        data = None if body is None else json.dumps(body, ensure_ascii=False).encode("utf-8")
        req = urllib.request.Request(relay["url"] + path, data=data, method="GET" if body is None else "POST")
        req.add_header("Authorization", f"Bearer {relay['token']}")
        if data is not None:
            req.add_header("Content-Type", "application/json; charset=utf-8")
        try:
            with opener.open(req, timeout=timeout) as resp:
                raw = resp.read()
                return resp.status, (json.loads(raw) if raw else {})
        except urllib.error.HTTPError as e:
            try:
                return e.code, json.loads(e.read() or b"{}")
            except ValueError:
                return e.code, {}
    try:
        status, health = call("/relay/health")
        features = health.get("features") if isinstance(health, dict) else None
        if status != 200 or not isinstance(features, list) or NOTIFY_FEATURE not in features:
            return False, ("机器人没打开管理员通知（Windows 的 .env 里 CLAUDE_RELAY_NOTIFY=on，重启机器人）" if status == 200
                           else f"问机器人出错（HTTP {status}）")
        status, answer = call("/relay/notify", {"text": text[:NOTIFY_MAX_CHARS], "source": source})
    except (OSError, ValueError) as e:
        return False, f"连不上机器人（{relay['url']}）：{e}"
    except Exception as e:                                  # (an answer that is no HTTP, …: telling never raises)
        return False, f"机器人那边答的不对（{relay['url']}）：{type(e).__name__}: {str(e)[:120]}"
    if status == 202:
        return True, ""
    return False, f"机器人没收下（HTTP {status}{'：' + str(answer.get('why') or answer.get('error')) if isinstance(answer, dict) else ''}）"


def admin_teller(path: str, source: str) -> Optional[Callable[[str], tuple]]:
    """``tell(text) -> (told, why not)`` through the worker config.json at ``path``; None when there is none."""
    if not path:
        return None

    def tell(text: str) -> tuple:
        try:
            return tell_admin(relay_settings(path), text, source=source)
        except ToolError as e:
            return False, str(e)
        except Exception as e:                              # (never raises: a day's report, follow's alert go on without it)
            return False, f"{type(e).__name__}: {str(e)[:160]}"
    return tell


def mask_awemes(text: str, ids) -> str:
    """``text`` with each of these 抖音号 by its last 4 characters (the admin's WeChat sees no whole one)."""
    for aweme in sorted({str(a) for a in ids if a}, key=len, reverse=True):
        text = text.replace(aweme, _tail(aweme))
    return text


_STOP_ASKED = threading.Event()                           # ``day`` asked to stop (SIGTERM to its process, or the stop file)


def _terminated(signum, frame):
    """``day`` told to stop (SIGTERM to its own process: the worker stops or restarts): the card in hand is finished
    (its command, its result line, the look at her button), then the run ends; the worker kills it only after waiting."""
    _STOP_ASKED.set()


def stop_check(stop_file: str, since: float) -> Callable[[], bool]:
    """``stopping()`` of a day run: SIGTERM came (``_terminated``), or ``stop_file`` (the worker's way on Windows, where
    no signal reaches another process) was touched after the run started (as the worker's restart files are read)."""
    def stopping() -> bool:
        if _STOP_ASKED.is_set():
            return True
        if stop_file:
            try:
                return os.stat(stop_file).st_mtime >= since
            except OSError:
                return False
        return False
    return stopping


STOP_POLL_SEC = 2.0             # Windows: how often a day run's own waits look at its stop file


def day_nap(stopping: Callable[[], bool], *, windows: Optional[bool] = None, wait: Optional[Callable] = None) -> Callable:
    """``DayRun.nap``, the day run's own waits (until the hours begin, until a card leaves the rolling 24 hours: hours
    at times), cut short when it is asked to stop.  macOS as before: one wait on ``_STOP_ASKED`` (SIGTERM sets it).
    Windows: no signal reaches the run there, only the stop file says it (``stopping``), so the wait looks every
    STOP_POLL_SEC (the worker would otherwise wait INVITE_DAY_STOP_SEC and end the tree of a run that was only
    waiting).  True when the wait was cut short."""
    windows = oscompat.IS_WINDOWS if windows is None else windows
    wait = wait or _STOP_ASKED.wait
    if not windows:
        return lambda seconds: wait(max(seconds, 0))

    def nap(seconds: float) -> bool:
        end = time.monotonic() + max(seconds, 0)
        while not stopping():
            left = end - time.monotonic()
            if left <= 0:
                return False
            if wait(min(left, STOP_POLL_SEC)):
                return True
        return True
    return nap


# ── command line ─────────────────────────────────────────────────────────────

def day_main(cfg: dict, args, *, runner: Callable, sleep: Callable, uniform: Callable, clock: Callable, stdout) -> int:
    """``invite.py day``: one day run (DayRun) under the day lock; its summary as JSON on stdout.  ``--tell-again``: only
    the report the admin's WeChat did not take yet (exit EXIT_NOT_SHOWN while it still is not told and may be tried);
    it never starts the day's retry after a rate limit, nor does --no-send (EXIT_DAY_RETRY: the retry still waits)."""
    ledger = Ledger(Path(args.ledger_dir).expanduser() if args.ledger_dir else cfg["home"], clock=clock)
    send = cfg["day"]["send"] and not args.no_send
    tell = admin_teller(args.relay_config or cfg["relay_config"], "invite-day")
    _STOP_ASKED.clear()
    stopping = stop_check(args.stop_file or "", time.time())
    nap = day_nap(stopping) if sleep is time.sleep else sleep
    before = signal.signal(signal.SIGTERM, _terminated)
    try:
        with DayLock(day_folder(cfg)):
            run = DayRun(cfg, ledger, send=send, replan=args.replan, resume=args.resume, runner=runner, sleep=sleep,
                         uniform=uniform, clock=clock, tell=tell, stopping=stopping, nap=nap)
            if args.tell_again:
                told, why = run.tell_pending()
                pending = (run.state.get("report_fp") and run.state.get("report_fp") != run.state.get("told_fp")
                           and (run.state.get("tell_tries") or {}).get(run.state["report_fp"], 0) < TELL_TRIES_MAX)
                stdout.write(json.dumps({"told": told, "pending": bool(pending), **({"why": why} if why else {})},
                                        ensure_ascii=False) + "\n")
                return EXIT_NOT_SHOWN if pending else EXIT_OK
            summary = run.run()
    finally:
        signal.signal(signal.SIGTERM, before)
    stdout.write(json.dumps(summary, ensure_ascii=False, indent=1) + "\n")
    return summary["exit"] if summary["exit"] in STOP_EXITS or summary["exit"] in (EXIT_FAILED, EXIT_DAY_RETRY) else EXIT_OK


def main(argv: Optional[List[str]] = None, *, runner: Callable = subprocess.run, sleep: Callable = time.sleep,
         uniform: Callable = random.uniform, clock: Callable = now_bjt, stdout=None) -> int:
    stdout = stdout or sys.stdout
    parser = argparse.ArgumentParser(prog="invite.py", description="达人广场「邀约带货」两段式批量：plan（只读出清单）→ 用户确认 → run（只发清单里的人）")
    sub = parser.add_subparsers(dest="command", required=True)
    p_plan = sub.add_parser("plan", help="只读：找达人、查状态、配话术和商品，写清单（不发任何邀约）")
    p_plan.add_argument("--config", required=True, help="配置文件（JSON，见 config.example.json）")
    p_plan.add_argument("--count", type=int, default=30, help=f"清单最多几位（默认 30；1 到 {COUNT_MAX}）")
    p_plan.add_argument("--out-dir", help="清单写到哪（默认 <home>/plans）")
    p_plan.add_argument("--ledger-dir", help="台账目录（默认 <home>）")
    p_run = sub.add_parser("run", help="执行：只发清单里的人（要 --confirm 清单编号）")
    p_run.add_argument("--config", required=True)
    p_run.add_argument("--plan", required=True, help="plan 写的 JSON 清单")
    p_run.add_argument("--confirm", required=True, help="清单编号（用户同意的那一份的编号）")
    p_run.add_argument("--limit", type=int, help="这次最多发几位")
    p_run.add_argument("--only", help="这次只发清单里的这几位：抖音号用逗号分开，或 @文件（每行一个）")
    p_run.add_argument("--ledger-dir", help="台账目录（默认 <home>）")
    p_status = sub.add_parser("status", help="看台账：本周发了几位、哪些不知道发出去没有")
    p_status.add_argument("--config", required=True)
    p_status.add_argument("--ledger-dir")
    p_follow = sub.add_parser("follow", help="只读：发过卡的达人回没回（按钮状态），变了就在这台 Mac 上弹通知")
    p_follow.add_argument("--config", required=True)
    p_follow.add_argument("--ledger-dir")
    p_follow.add_argument("--no-notify", action="store_true", help="只打印，不弹通知")
    p_day = sub.add_parser("day", help="每天一条命令：找人、出清单、挑人，配置 day.send 开着时在滚动 24 小时里发卡，写日报")
    p_day.add_argument("--config", required=True)
    p_day.add_argument("--no-send", action="store_true", help="只出清单、挑人、写日报，一张卡都不发（不管 day.send）")
    p_day.add_argument("--replan", action="store_true", help="今天已经出过清单了也再出一份")
    p_day.add_argument("--ledger-dir")
    p_day.add_argument("--relay-config", help="worker 的 config.json：日报经机器人发到管理员微信（不写就用配置的 relay_config）")
    p_day.add_argument("--resume", action="store_true",
                       help="今天因为平台说停、第二张没送到这些停了以后，人看过了，接着发（worker 起的从不带它；"
                            "列清单时限流、在等的那一次自动再试也就用掉了）")
    p_day.add_argument("--tell-again", action="store_true", help="只把还没发到微信的日报再发一次（worker 用）")
    p_day.add_argument("--stop-file", help="这个文件在 day 开始以后被碰过就当成被要求停下（worker 用；Windows 上没有信号）")
    args = parser.parse_args(argv)
    try:
        cfg = load_config(args.config)
        ledger = Ledger(Path(args.ledger_dir).expanduser() if args.ledger_dir else cfg["home"])
        if args.command == "status":
            moment = clock()
            stdout.write(json.dumps({"ledger": str(ledger.path), "sent_this_week": ledger.sent_this_week(moment), "weekly_cap": cfg["weekly_cap"],
                                     "never_again": len(ledger.never_again()), "unknown": ledger.unknown()}, ensure_ascii=False, indent=1) + "\n")
            return EXIT_OK
        check_clis(cfg)
        if args.command == "day":
            return day_main(cfg, args, runner=runner, sleep=sleep, uniform=uniform, clock=clock, stdout=stdout)
        if args.command == "follow":
            try:
                ledger.lock()                                    # 正在发卡（run 拿着锁）就这次不查
            except ToolError as e:
                if e.exit_code != EXIT_USAGE:                    # (no lock on this system at all: not 「正在发卡」)
                    raise
                follow_log(ledger, {"at": clock().isoformat(timespec="seconds"), "skipped": "正在发邀约卡，这次不查"})
                stdout.write(json.dumps({"skipped": "正在发邀约卡，这次不查"}, ensure_ascii=False) + "\n")
                return EXIT_OK
            missed: list = []                                    # (Windows: the notices it could not show)
            if args.no_notify:
                notify = None
            elif MAC_NOTIFY:
                notify = lambda title, text: mac_notify(title, text, runner)       # noqa: E731
            else:
                tell = admin_teller(cfg["relay_config"], "invite-follow")
                notify = lambda title, text: notice_not_shown(ledger, title, text, missed, clock=clock, tell=tell)   # noqa: E731
            try:
                moment = clock()
                clis = Clis(cfg, ledger.folder / "follow-work" / moment.strftime("%Y%m%d"), runner=runner, stamp=ledger.folder / "last-request")
                summary = follow_invites(cfg, clis, ledger, clock=clock, notify=notify)
            finally:
                ledger.unlock()
            report = {"at": moment.isoformat(timespec="seconds"), **summary, "requests": clis.requests(),
                      **({"not_shown": len(missed)} if missed else {})}
            follow_log(ledger, report)
            stdout.write(json.dumps(report, ensure_ascii=False, indent=1) + "\n")
            return EXIT_NOT_SHOWN if missed else EXIT_OK
        if args.command == "plan":
            if not 1 <= args.count <= COUNT_MAX:
                raise ToolError(f"--count 在 1 到 {COUNT_MAX} 之间", EXIT_USAGE)
            moment = clock()
            out_dir = Path(args.out_dir).expanduser() if args.out_dir else cfg["home"] / "plans"
            clis = Clis(cfg, private_dir(out_dir) / f"work-{moment.strftime('%Y%m%d-%H%M%S')}", runner=runner, stamp=ledger.folder / "last-request")
            plan = build_plan(cfg, clis, ledger, args.count, moment=moment)
            paths = write_plan(plan, out_dir)
            remember_named(ledger.folder, plan)                  # (find.named: only once the plan's file is there)
            by_cat = {CATEGORY_NAMES[k]: sum(1 for c in plan["creators"] if c["category"] == k) for k in CATEGORY_ORDER}
            stdout.write(json.dumps({"plan_id": plan["plan_id"], "files": {k: str(v) for k, v in paths.items()}, "creators": len(plan["creators"]),
                                     "by_category": by_cat, "excluded": len(plan["excluded"]), "requests": plan["requests"],
                                     **({"named": {k: plan["named"][k] for k in ("asked", "listed")}} if plan.get("named") else {}),
                                     **({"notes": plan["notes"]} if plan["notes"] else {}),
                                     "next": f"用户确认后：{tool_command()} run --config <配置> --plan {paths['json']} --confirm {plan['plan_id']}"},
                                    ensure_ascii=False, indent=1) + "\n")
            return EXIT_OK
        plan = load_plan(args.plan)
        if args.limit is not None and args.limit < 1:
            raise ToolError("--limit 至少 1", EXIT_USAGE)
        ledger.lock()
        try:
            clis = Clis(cfg, ledger.folder / f"run-{clock().strftime('%Y%m%d-%H%M%S')}", runner=runner, stamp=ledger.folder / "last-request")
            summary = run_plan(cfg, plan, args.confirm, clis, ledger, limit=args.limit, only=only_ids(args.only),
                               sleep=sleep, uniform=uniform, clock=clock)
        finally:
            ledger.unlock()
        private_write(clis.workdir / "report.md", run_markdown(summary))
        stdout.write(json.dumps(summary, ensure_ascii=False, indent=1) + "\n")
        exit_code = (summary["stopped"] or {}).get("exit")
        return exit_code if exit_code in STOP_EXITS or exit_code == EXIT_FAILED else EXIT_OK
    except ToolError as e:
        sys.stderr.write(f"[{'STOP' if isinstance(e, StopRun) else 'ERROR'}] {e}\n")
        return e.exit_code


if __name__ == "__main__":
    utf8_stdio()                                            # (Windows: UTF-8 whatever the code page; macOS: nothing)
    sys.exit(main())
