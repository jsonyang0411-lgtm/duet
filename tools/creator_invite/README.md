# 达人邀约速查

[invite.py](invite.py) 在百应发送带货邀约卡。手动批次先 `plan`、运营确认清单后再 `run`。定时批次用 `day`，有独立的发卡开关。

| 目的 | 命令 | 影响 |
| --- | --- | --- |
| 核对发卡记录 | `status` | 只读本地台账 |
| 挑人给运营看 | `plan` | 查真实平台，写本地清单和点名记录，不发卡 |
| 发已确认的清单 | `run` | 逐人预览后真实发卡，可能开通专属佣金 |
| 查回卡状态 | `follow --no-notify` | 查询百应，更新本地跟进记录，不通知 |
| 看当天筛选结果 | `day --no-send` | 不发卡，仍可能给管理员发微信日报 |

## 准备

在仓库外按[配置示例](config.example.json)准备 JSON，限制为仅当前用户可读写。下例在仓库根目录的 Windows CMD 使用，其他路径请替换 `CFG`。Mac 可用 `python3 -X utf8` 和实际配置路径。工作机设置见 [Windows 手册](../../docs/windows-worker.md)。

```bat
set "CFG=%USERPROFILE%\.claude-relay\platform\creator-invites\config.json"
python -X utf8 tools/creator_invite/invite.py status --config "%CFG%"
```

- 需要 Python、Node.js 和两套平台工具。`dy_dir`、`jst_dir` 分别指向包含 `bin/dy.mjs`、`bin/jst.mjs` 的目录。
- 在 `cdp_endpoint` 对应的调试浏览器登录百应和聚水潭，保持百应标签页打开。核实 `dy_expect_shop_id`、`jst_expect_uid`，账号不符先停。
- 邀约卡至少填 `invite_wechat`、`invite_phone` 中的一项。`products` 放 1–5 款商品，逐款填 `id`、`name`、`price`。开启 `min_stock` 后还要填 `styles` 核对可用库存。
- `commission_rate=0` 时不勾 `high-commission`。配置 1–25 时必须同时勾选该权益，发卡会给卡上商品开通对应比例的长期专属佣金。免费申样、素材支持和投放权益也要逐项确认。

## 手动出清单

```bat
python -X utf8 tools/creator_invite/invite.py plan --config "%CFG%" --count 30
```

默认最多 30 位，`--count` 可设 1–300。输出的 `plan_id` 是清单编号。`files` 列出 JSON 原件、Markdown 说明和 CSV，默认保存在 `<home>/plans/`。给运营核对人选、商品、话术、权益和联系方式。CSV 用于查看，执行只读原 JSON。

- `find.queries` 从聚水潭筛人，`find.dy_queries` 从抖音补充。抖音新人先查邀约按钮，再按 `dy_lookup_max` 限制回查人数。`dy_skip_file` 每行一个跳过的抖音号。
- `rules` 决定谁进清单，`templates` 提供小达人、中大博主和专场型话术。`rules.drop_ids` 用于明确排除，出清单后新增的排除项在发卡时仍会检查。
- **点名有优先权。** `find.named` 最多 50 个抖音号，优先查、优先发，跳过普通筛选和每日挑选门槛。仍检查排除名单、台账和百应状态。已有人跟进或按钮已变化的点名对象会记入 `named-final.json`。

## 确认后发卡

以下命令会真实发送。替换 JSON 路径和编号，仅在运营确认这份清单后执行。示例限制为一位，省略 `--limit` 会继续处理其他合格人选。

```bat
python -X utf8 tools/creator_invite/invite.py run --config "%CFG%" --plan "清单.json" --confirm 清单编号 --limit 1
```

- 限定对象加 `--only "抖音号甲,抖音号乙"` 或 `--only "@名单.txt"`，文件每行一个抖音号。清单默认 3 天过期。更换店铺、联系方式、佣金或权益后重新出清单并确认。
- 发卡前核对台账、日周上限和平台预览。只发状态 1、门槛 -1 且未被拦截的卡。平台提供周额度时，剩余额度低于 `quota_margin` 就停。
- 查看输出的 `sent`、`skipped`、`conflicts` 和 `stopped`，并核对 `run-*/report.md`。退出码 0 也可能中途停止。连续三次预览失败先查登录和商品。

## 一天一条命令

```bat
python -X utf8 tools/creator_invite/invite.py day --config "%CFG%" --no-send
```

**只看本地日报**时，直接运行上面的命令，并确保邀约配置的 `relay_config` 为空、不传 `--relay-config`。即使加了 `--no-send`，配置中继后仍可能向管理员发微信。日报和进度在 `<home>/day/report-YYYYMMDD.md`、`day-YYYYMMDD.json`。

- `day.send` 默认关闭。运营确认筛选规则、发卡额度、时段和权益并授权自动发送后，才可开启并去掉 `--no-send`。此时会直接发卡，无需逐份传 `--confirm`。
- `picks` 只管每日挑选。`send` 优先发，`late` 排后，`held` 留人核对，`out` 排除。查不到品牌集中度时检查日报原因。不要用点名绕过待核对项。
- `day.hours` 默认北京时间 10 点到 20 点，`day.rolling_cap` 默认滚动 24 小时 55 张，还受 `daily_cap`、`weekly_cap` 限制。手动 `run` 不受每日任务的时段和滚动额度约束。
- 同一天默认复用清单。`--replan` 强制重出，`--resume` 在人工核查后恢复暂停的任务。两者都可能发卡。`--tell-again` 只补发尚未送达的管理员日报。

## 每天自己跑

[中继 worker](../claude_relay/README.md) 通过 `invite_day_config` 指定邀约配置，`invite_day_hour` 按北京时间设 1–23，须早于发卡结束时间，0 关闭。worker 会传自己的中继配置发日报。定时开关和 `day.send` 分别控制是否运行、是否发卡。

单次跟进用下面的命令。去掉 `--no-notify` 后，Mac 可弹通知，Windows 配好中继后可通知管理员。持续跟进见 [Windows 启动脚本](start-follow.cmd) 和 [Mac 启动脚本](start-follow.command)。

```bat
python -X utf8 tools/creator_invite/invite.py follow --config "%CFG%" --no-notify
```

只跟进台账中 `sent=true` 的卡。发卡占用台账或不在 `follow_hours` 内会跳过。静默查询也更新 `follow-state.json`，当次变化请查看输出或 `follow.jsonl`，不要等下一轮补通知。

## 停下时先对账

台账默认在 `~/.claude-relay/platform/creator-invites/invites.jsonl`。各入口保持同一 `home` 和台账位置，别换空目录重跑。发送前写 `attempt`，随后写 `result`。

| 现象 | 处理 |
| --- | --- |
| `status` 有 `unknown`、发送超时或只有 `attempt` | 在百应查原卡。已发送和结果不明的都计入额度并禁止重发。不要删除或改写台账。 |
| `sent=true` 但没看到卡 | 已尝试写入，可能尚未核实送达。看复查状态。`NOT_DELIVERED` 会改记未发，重新运行可能再发。 |
| 退出码 76、77、79 | 分别核对限流或验证码、登录、账号。先在调试浏览器处理，禁止连续重跑。 |
| `day` 退出码 4 或 5 | 4 表示另一个每日任务在跑。5 表示等待一次限流重试，看 `retry_at`。仅启用 `day.rate_limit_retry_min` 且列清单明确限流、当天未尝试发卡并有充足时间时才安排。 |
| 等平台锁或出清单慢 | 看 `requests.jsonl` 和锁等待提示。平台请求间隔 `gap_seconds` 至少 3 秒。多页达人广场搜索、单卡预览和发送不能拆开，可能超过 `cli_lock_hold_seconds`。先缩小搜索页数，保留共享锁。 |
