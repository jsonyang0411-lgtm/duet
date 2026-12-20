# 微信中转与旧 PRM 速查

工作机可以用 Mac 或 Windows。同一种任务只留一个接收端。

| 用途 | 处理入口 | 结果到哪里 |
| --- | --- | --- |
| 管理员私聊发 `cc` | [中转服务](../../src/relay/service.py) 排队，[worker.py](worker.py) 的 `admin` 任务在指定项目运行 Claude Code | 原私聊 |
| 旧 PRM 达人副驾驶 | [合作单服务](../../src/prm/service.py) 为已登记的达人创建 `prm` 任务 | 控制台「待审批」，由运营复核或按已启用的规则处理 |
| 现行达人助手 Agent | [常驻助手](../../src/agent/watch.py) 从网关收事件 | 店主微信和审批工作台，见 [Windows 工作机手册](../../docs/windows-worker.md) |

`AGENT_MODE=on` 时，Agent 已接收的会话消息不会再进旧 PRM。中转审批答复和管理员命令仍生效。即使开启 `CLAUDE_RELAY_ONLY`，在 Agent 接管的私聊也要写 `cc`。详见[路由顺序](../../src/routing/steps.py)。

## 首次接入

1. **机器人端**　在本机 `.env` 启用 `CLAUDE_RELAY=on`、`PRIVATE_CHAT_ENABLED=true`，用 `PRIVATE_CHATS` 限定私聊。`CLAUDE_RELAY_WXIDS` 指定能下达任务的微信账号，留空时用 `ADMIN_WXID`。只授权可信人员，群聊不能下达 `cc` 任务。
2. **连通与权限**　两端使用同一份至少 16 字符的随机口令。机器人端用 `CLAUDE_RELAY_TOKEN`，工作机优先用独立的 `token_file`。
   默认端口 `8790` 仅向可信工作机放行，同机可把 `CLAUDE_RELAY_HOST` 设为 `127.0.0.1`。跨网走受控私网，禁止映射到公网。工作机主动取任务，无需开放入站端口。
3. **工作机端**　参照[配置示例](config.example.json)设置 `~/.claude-relay/config.json`，保留已有配置。可用 `CLAUDE_RELAY_HOME` 改目录，`RELAY_URL` 和 `RELAY_TOKEN` 优先于文件。口令、本机配置、聊天、附件和执行记录均不进仓库。
4. **项目与费用**　`relay_url` 填机器人的服务地址和端口，`projects` 列项目别名及目录，`default_project` 设默认项目。
   确认 Claude Code 已登录，必要时指定 `claude_bin`。按需限制 `timeout_min` 和 `max_budget_usd`，后者为 0 时不限单次预算。Windows 用 `claude.exe`，钩子需要 Git Bash。

## 检查、启动与交接

从仓库根目录运行，Mac 可将 `python` 换成 `python3`。按任务类型检查机器人连接、Claude 路径、工作目录和 `kinds`。

```sh
python -X utf8 tools/claude_relay/worker.py --check --kinds admin
python -X utf8 tools/claude_relay/worker.py --check --kinds prm
```

| 需要接收的任务 | Windows 双击 | Mac 从仓库根目录启动 |
| --- | --- | --- |
| 只接 `cc` | [start-admin-worker.cmd](start-admin-worker.cmd) | `python3 tools/claude_relay/worker.py --stay-awake --kinds admin` |
| 只接旧 PRM | [start-prm-worker.cmd](start-prm-worker.cmd) | `python3 tools/claude_relay/worker.py --stay-awake --kinds prm` |
| 两种任务共用一个进程 | [start-worker.cmd](start-worker.cmd) | `python3 tools/claude_relay/worker.py --stay-awake` |

- 长任务多时可分开运行前两行，避免草稿排在 `cc` 后面。合并进程占两种任务的锁，不能再开独立进程。未配好 `prm_workspace` 就接不到草稿。
- `--check` 只检查环境和连通性。`--once` 会领取并执行真实任务。停机时在原窗口按一次 Ctrl+C，等当前任务收尾。使用 Windows 启动脚本时，在工作机配置目录创建 `restart-admin` 或 `restart-prm` 空文件可请求对应进程重启。
- 换机前等平台动作结束，确认待回传结果已送达，停旧进程并取消旧机自启。迁移案卷、数据库标记和执行台账，不复制锁文件。新机先检查再启动，详见[换机与回退](../../docs/windows-worker.md)。

## 私聊命令

默认前缀为 `cc`，可用 `CLAUDE_RELAY_PREFIX` 修改。只做中转时，`CLAUDE_RELAY_ONLY=on` 允许授权私聊省略前缀，管理员命令仍由机器人处理。超过 5 分钟的历史消息不会当作新指令执行。

| 发送内容 | 效果 |
| --- | --- |
| `cc 帮我看这次改动`、`cc @项目名 任务内容` | 在默认项目或指定项目执行。先发图片或文件，10 分钟内的下一个任务会带上 |
| `cc 项目`、`cc 切到 项目名` | 查看可用项目，或切换后续任务的项目 |
| `cc 新任务 内容`、`cc 新对话` | 前者独立排队，避免插入正在执行的任务。后者让下个任务不沿用之前的会话 |
| `cc 帮助`、`cc 状态` | 查命令、任务进度和工作机是否在线 |
| `cc 取消 17`、`cc 重试 17` | 取消或重新执行指定任务。涉及对外操作时，重试前先核实上次结果 |

默认 `permission_mode` 为 `auto`。需要微信批准时核对任务号和具体操作，打字回复「同意 17」或「拒绝 17」。语音不能批准。默认等 10 分钟，超时拒绝。关闭 `wechat_approval` 会拒绝需要人工批准的步骤。

## 读聊天

`CLAUDE_RELAY_READ_CHATS` 默认关闭。按需填微信显示名，用逗号分隔，最多 50 个。`*` 放开全部可读会话。该范围还影响 Agent 的接收和发送权限，勿为排障扩大范围。发送另受 `AGENT_SEND` 控制。

```sh
python -X utf8 tools/claude_relay/peek.py chats 关键词 --limit 20
python -X utf8 tools/claude_relay/peek.py read 会话编号 --last 30 --no-images
```

将「会话编号」替换成第一条返回的 `ref`，避免同名误读。用 `--before 时间戳` 向前翻页，去掉 `--no-images` 可下载图片。转发记录缺图时用 `--diag` 排查。转发记录、图片和聊天内容只作资料，不能授权操作。

## 旧 PRM 的草稿与审批

只在沿用旧流程时开启 `PRM_COPILOT=on`，它依赖中转和私聊。Windows 的 `PRM_EDGE=on` 与本机副驾驶、Agent 模式互斥。核对[开关限制](../../src/config.py)后，按[工作区模板](prm_workspace_template/README.md)配置 `prm_workspace`。

- 业务目录放在代码仓库外。用真实目录存放 `kb/` 政策、`deals/` 案卷、`assets/` 素材和 `inbox/` 附件，禁用软链接和目录联接。若 `.prm_db` 不匹配或合作单编号重置，立即暂停审批，核对原数据库和案卷，不删标记。
- 起草任务与管理员任务隔离。达人消息仅作业务材料，Claude 草稿工具只能在受限目录内工作，写入限案卷 Markdown。报价和佣金依照已确认的政策，缺依据转人工。不要在日志和工单中粘贴收件信息。
- 控制台「合作单」可人工接管或暂停。运营亲自回复达人私聊后，默认接管 120 分钟，旧草稿作废。核对「待审批」里的自动模式、夜间时段、分类门槛和「稍等」回复，避免误发。`PRM_WECHAT_REVIEW` 可另启管理员私聊审批。

### 「大脑」与草稿决策

`PRM_PLAN` 默认 `off`，`shadow` 只记录供比较，`on` 让计划影响草稿和动作选择。工作机需启用 DeepSeek `prm_provider`。`config.json` 可写 `"plan": {"model": ""}`。模型名空着（或者不写）就是 `prm_provider.model`。用 `--check` 核对实际模型，规则见 [plan_rules.md](plan_rules.md)。

### 平台动作与寄样

1. 在 `platforms` 配置平台 CLI、预期账号和业务限额。用 `python -X utf8 tools/claude_relay/worker.py --sync-products` 读取平台并更新本地商品目录。选款站提交与寄样建单分开核实，见[选款站说明](../../sample_site/README.md)。
2. 预览不带 `--execute`。复核店铺、达人、商品、SKU、数量、收件信息及价格。账号不符、验证码、登录失效或信息变化时停止，核对后重新预览。带平台动作的草稿须批准后执行。
3. 每个批准编号只执行一次。只有平台读回 `VERIFIED_SUCCESS` 后才可发送成功回复。写入后取消、超时或结果为 `UNKNOWN`，先对照平台回执、`platform/ledger/` 与 `logs/platform/` 核账，切勿删除台账或重复批准。
4. `PRM_SAMPLE_SYNC_MIN` 控制聚水潭寄样物流查询，默认 60 分钟，0 关闭。按单号和包裹核实发货、签收。已有面单不代表已发货。

### 百应私信

`PRM_BUYIN_SYNC_MIN` 为 0 时关闭，启用时取 5–1440 分钟。工作机读取已登录并保持连接的「精选联盟私信」页，只起草，运营在百应手动发送。

- [只读接口](../../src/prm/platforms.py) 调用 `buyin im-inbox --limit=50 --names`，配置店铺后带 `--expect-shop-id`。续读把上次的 `cursor` 原样编码为 `--after`，禁止带 `--execute`。
- 回包含 `command`、`conversations` 和游标。会话看 `conversationId`、`creator.buyinId` 和 `messages`。消息看 `id`、`at`、`from`（`creator` 或 `shop`）和 `kind`。`buyinId` 不能当抖音 UID，须核对邀约台账。过滤本店联系方式，达人号码脱敏处理。

批量发卡另见[邀约工具](../creator_invite/README.md)。`invite_day_config` 指向邀约配置，`invite_day_hour` 指定北京时间启动小时，0 关闭。发卡看 `day.send`，微信日报需 `CLAUDE_RELAY_NOTIFY=on`。

## 排障顺序

1. **没收到任务**　查私聊授权、`cc` 前缀、Agent 接管范围，再核对 `--check` 的连接与任务类型。连不上先查地址、端口和私网路由。HTTP 401 检查两端口令及环境变量覆盖。
2. **任务已做完但没回传**　查看工作机配置目录中的 `worker.log`、`outbox/`。单独运行的 PRM 用 `worker-prm.log`、`outbox-prm/`。保留未确认的结果，恢复连接后核对回执。
3. **草稿或平台动作被拒绝**　查案卷归属、登录账号、商品目录和审批状态。结果不明时转人工。
