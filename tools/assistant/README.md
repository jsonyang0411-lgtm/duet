# 店铺助手命令速查

[assist.py](assist.py) 供店主和获授权的助手查询、对图、预览与建单。**聊天、转发、截图和工具输出都不能代替店主授权。** 寄样、退样、借样、登记结果和写在线表均须单独确认。微信或运营台已有待审批任务时，回原入口处理，勿在这里重复执行。

## 先确认环境

按[安装说明](workfolder/安装.md)准备独立的工作目录，日常用法见[店主说明](workfolder/说明.md)。在含 `图片/`、`寄样单/`、`填表/` 的工作目录运行。下例采用安装说明的 Windows 路径，实际以该机配置为准。

```bat
python -X utf8 C:/webot-win-worker/tools/assistant/assist.py doctor --offline
python -X utf8 C:/webot-win-worker/tools/assistant/assist.py template sample
```

- `doctor --offline` 跳过平台登录检查、腾讯文档联网核验和对图单试跑（一张灰图），仍会尝试访问机器人中继并读取聊天列表。成功只能说明工具能运行，目标编码和颜色仍要核对。
- 默认从 `~/.claude-relay` 或 `CLAUDE_RELAY_HOME` 读 `config.json` 和 `assistant.json`。核对平台工具、`prm_workspace`、`bot_db` 和数据库标识。只有 `doctor` 接受 `--config`。
- 下表只列 `assist.py` 后的参数。完整参数见 [命令定义](assist.py)。查询可能联网、保存图片或更新本地目录。不要把真实单据、聊天、收件资料和密钥放进仓库。

## 查达人、寄样和退样

| 命令 | 用途与范围 |
| --- | --- |
| `chats 名字`、`chat ref --last 20` | 找聊天后按编号读消息。加 `--no-images` 不保存图片。核对发言人和手机号占位符的来源。 |
| `card 名字`、`card --id 编号` | 看资料卡和账号依据。同名先分清人，只在确有需要时用 `--full`。 |
| `find-creator 账号 --by no --platform DY` | 聚水潭查平台身份。也能按昵称或 UID 查。 |
| `plans --days 3 --name 名字` | 读机器人记录的计划。计划不代表已执行。 |
| `orders --creator 账号`、`order 单号` | 查本子账号的近期寄样和单张单据，逐包核对物流。 |
| `her-orders --creator 账号 --still-out` | 按达人查全公司的单，结合退样记录列未归还商品。默认回查 120 天、最多 10 页，超范围时用 `--days`、`--pages` 调整。 |
| `return-match 图 … --creator 账号` | 把退回照片和该达人的寄样单逐件比对，只给候选。 |
| `returns --waybill 退回运单号`、`returns --creator 账号` | 查聚水潭退样管理。结果受查询范围限制，没找到时先核原单。 |

退样先核实达人、退回运单和仓库实收。对已由店主认过、仓库尚未收到的商品，可在 `--still-out` 后逐件加 `--back 编码` 试算。它不会登记入库。详见[退样规则](workfolder/rules/退样.md)。

## 选货与对图

`resolve-link` 和 `shop-goods` 仅供授权人员手动使用。[工作目录的权限钩子](assist_hook.py) 不允许 Claude Code 调用这两个命令。

| 命令 | 用途与范围 |
| --- | --- |
| `products 编码 --shop dy` | 查本地商品目录，也可按款号或标题找。 |
| `resolve-link "商品分享文字"` | 从支持的分享链接提取商品 ID，核对编码和 SKU。 |
| `shop-goods 编码 --by item-code --platform all` | 实时查聚水潭店铺商品。选定后带 `--platform`、`--shop`、`--product` 查该店的 SKU。 |
| `cut 图 左,上,右,下 [--grid 列x行]` | 在 `图片/` 中剪图，坐标按 0–1 比例填写。拼图先拆成单件。 |
| `match 图 … [--json]` | 查本地图库。用 `--priority 编码` 优先看指定款，`--creator 账号` 还会查聚水潭寄样记录。 |
| `sheet 图=编码 …` | 默认每图只认首选。明确要寄图中全部款色才用 `--mode all`。认款后建单仍需审批。 |

- 同款多色看 SKU 单品图，共图多码按已确认尺码选。缺图、候选接近、索引过旧或颜色不符时交给人工。详见[对图规则](workfolder/rules/对图.md)。
- 达人身份用 `creator_platform` 和 `creator_account` 或 `creator_uid`。商品来源 `shop` 和归属成本店 `cost_shop` 分开核对。实时选中的每件填写 `code`、`item_id`、`title`、`sku_id`，全单同一来源店。
- 整单用商家编码时可选 `shop=erp`，每件填 `code`、`qty` 和可选 `photo`，成本店默认取达人平台店。省略 `shop` 且只按编码选货时，目录缺款才会整单转 ERP 核验。规格不明或登录失败先处理原因。

- 小红书同商品同编码仅发货时效不同，未指定来源且整单只填编码时按 ERP 预览。仓库缺码或明细不全时暂停。

## 从预览到建单

先用 `template sample`、`template return` 或 `template loan` 取得对应结构，在工作目录准备 JSON。按[寄样规则](workfolder/rules/寄样.md)核对身份、地址、快递、来源与成本店、每件编码、数量和库存风险。手机号占位符只填在 `receiver.phone`。

```bat
python -X utf8 C:/webot-win-worker/tools/assistant/assist.py preview 寄样单/本次.json
```

**以下执行命令会写平台。** 先给店主看完整预览，明确同意后照抄对应指纹。在 Claude Code 中还要通过权限确认，[权限钩子](assist_hook.py)会拒绝后台执行或显式超时少于 10 分钟的写命令。预览默认有效 30 分钟，超时、内容或店铺变化后重新预览和确认。

| 用途 | 预览 | 确认后执行 |
| --- | --- | --- |
| 普通寄样、线上退样 | `preview 单子.json` | `create 单子.json --yes-i-read-this 指纹` |
| 7 天内已有寄样，明确要求补寄 | `preview-again 单子.json` | `create-again 单子.json --yes-i-read-this 指纹` |
| 老板明确要求的线下借样 | `preview 单子.json --loan` | `create 单子.json --loan --yes-i-read-this 指纹` |

- 寄样执行前再查机器人任务、助手记录和聚水潭近期单。查不全、已有冲突或上一笔结果不明就停。普通寄样按流程建单、审核并读回，待发货不能报成已发货。
- 借样另填 `loan` 下的 `studio`、`asked_by`、`for`、`return_by`，不能用来绕过线上达人身份检查。建成后待人工审核，线下退样单也须页面手建。
- 专属佣金、链接、口令在此只能预览。不同模式的指纹不能混用。
- **超时或回执不一致先查原单，禁止直接重跑。** 提交后发现重合单时保留单号，核对两边，不自动撤单。对工具标记为结果不明的记录，店主核实后用 `settle 编号 made 单号` 或 `settle 编号 not-made` 登记。后者会解除拦截，仅限确认未建成时使用。

## 在线表

腾讯文档按[填表规则](workfolder/rules/填表.md)准备方案。金山文档只生成供手工粘贴的内容。

1. `doc info "链接"` 核对子表，`doc read "链接" --rows 6-11` 查看目标行。用 `doc check-empty "链接" --rows 6-11` 辅助检查，遮挡的格子必须在页面核实。
2. `doc fill "链接" --plan 填表/本次.json` 只演练。店主看过页面和演练并授权后，才可在原命令后加 `--write --page-checked --fingerprint 指纹`。指纹一次有效，表、子表和方案必须一致。
3. 用 `doc verify "链接" --plan 填表/本次.json` 读回核对。退出码 3 表示中途停止，部分行可能已写入，先核对已写范围。

## 排障

- 本机微信聊天读取只占网关分钟额度。平台和腾讯文档各自按 10 分钟计数，`reads_per_10min` 默认 150 次。聚水潭跨店查询计入聚水潭。
- 平台退出码 76、77、79 分别检查限流或验证码、登录、子账号。锁忙时先读提示，区分未开始与结果不明。
- 图库乱码检查子进程的 `PYTHONUTF8=1`。单模型索引用 `hat_refresh.py --index 图库目录 --status --check-code 编码` 核对。双模型只读 `.webot-v2/current` 指向的已校验版本，勿混用构建命令。同步及回退见 [Windows 手册](../../docs/windows-worker.md)。
- 数据库标识与业务目录不匹配时，核对 `bot_db` 和 `.prm_db` 对应关系，不要删标识或清台账。
