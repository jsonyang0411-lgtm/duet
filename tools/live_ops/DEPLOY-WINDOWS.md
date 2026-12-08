# 直播投放 · Windows 上线 5 步

全程不花真钱：第 5 步只预览、只拒绝。真实 aavid、shop_id、wxid、token 只填在本机的配置文件里，不进仓库。

前提：Python 3.9+（`python` 在 PATH 上，或设 `WEBOT_PYTHON`）、Node.js、Chrome、已登录的 Claude Code、
千川命令行 `Douyin-engineering`（默认 `%USERPROFILE%\Douyin-engineering`）。

## 1. 拉分支

```bat
git fetch origin
git checkout feat/live-ops
pip install -r requirements.txt
```

## 2. 填三份配置

建投放工作区 `C:\live-ops-workspace`，放两份文件：

- `limits.json`：复制 `tools\live_ops\limits.example.json`，填 `expect_aavid`、`expect_shop_id`、`approver_wxid`，
  `writer_host` 填本机 `hostname` 的输出。其余红线先用默认值。填错任何一项，引擎的所有命令都会拒绝运行。
- `handbook.md`：复制 `tools\live_ops\handbook.example.md`。

机器人的 `.env`（键的说明见 `.env.example`）：

```ini
CLAUDE_RELAY=on
CLAUDE_RELAY_TOKEN=<一串长随机字符>
LIVE_OPS_ENABLED=on
LIVE_OPS_APPROVER_WXID=<审批人的 wxid，只能一个人>
LIVE_OPS_REQUESTER_WXIDS=
LIVE_OPS_WORKSPACE=C:/live-ops-workspace
```

`%USERPROFILE%\.claude-relay\config.json`（两个 worker 和哨兵共用）：

```json
{
  "relay_url": "http://127.0.0.1:8790",
  "token": "<与 CLAUDE_RELAY_TOKEN 相同>",
  "live_ops": {"workspace": "C:/live-ops-workspace", "dy_dir": "C:/Users/<用户名>/Douyin-engineering"}
}
```

改完重启机器人。

## 3. 启千川 Chrome

双击 `tools\live_ops\start-qianchuan-chrome.cmd`。它用 9224 端口和独立资料目录 `C:\qc-chrome`，不碰 PRM 的 9222 Chrome。
第一次在弹出的窗口里登录千川，停在广告账户页（地址里带 `aavid=`）。窗口可以最小化，不要关。

## 4. 启三个进程

各双击一次，各占一个窗口：

- `tools\claude_relay\start-live-fast-worker.cmd`：固定口令，不经过模型
- `tools\claude_relay\start-live-ai-worker.cmd`：参谋，只能查数和出待审批单
- `tools\live_ops\start-live-sentinel.cmd`：体检、15 分钟战报、止损待批单

## 5. 零真钱 3 步演练

审批人在微信里私聊机器人，依次发：

1. `投 体检`：应回「✅ 体检通过：千川账号、写主机、限额都正常」。
2. `投 查数`：应回一张战报图和一行快报。
3. `投 放量 100 1.5 <视频标题里的关键词>`：应回一张待审批卡 `Qxx`（此时没有花钱）。然后回 `拒绝 Qxx`，应回「Qxx 已取消，不会执行」。

三步都对才算能上线。演练里不要回 `确认 Qxx`：那是真执行。
回「好的」「行」不会被当成批准，语音也不算。

## 出问题先看

- `投 体检` 报连不上：千川 Chrome 没开，或没停在带 `aavid=` 的页面。
- 报「本机不是写主机」：`limits.json` 的 `writer_host` 和 `hostname` 不一致。
- 战报只有文字没有图：`pip install Pillow`。
- 引擎日志：`C:\live-ops-workspace\logs\qc_engine.log`。
