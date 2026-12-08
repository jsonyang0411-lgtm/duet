# CLAUDE.md

## 当前工作焦点：直播千川投放（LiveOps）

本窗口聚焦于在 `webot` 上接入**直播千川投放（LiveOps）**能力：
- 详细架构、接口契约、`limits.json` Schema 与逐文件改动点见 **`docs/live-ops-design.md`**（按需用 `@docs/live-ops-design.md` 读取）。
- 当前进度与待办见根目录 **`handoff.md`**（仅记录直播投放相关事项，收工前简要更新）。
- 原达人业务历史文档已归档至 `docs/archive/`，**日常开发无需读取**。

---

## 核心开发与安全红线（不可违反）

1. **零侵入现有 PRM 业务**：不得修改 `src/prm/` 下达人模块逻辑；新增路由不得破坏现有 `ROUTE_STEPS` 红线（`wechat_review`、`claude_relay`、`prm`、`admin_command` 回归必须全过）。
2. **开发与测试严禁实盘写入**：绝对不执行带 `--execute` 的真实平台命令，不操作真实广告账户，测试一律使用离线桩/Mock。
3. **资金风控必须代码化**：预算上限、控成本 `budget >= 5 × bid`、大计划 ROI 单次降幅与当日次数、直播加热每日改价次数、关停/降价前 3 秒实时重读成交熔断、单次幂等账本，全部由 `tools/live_ops/qc_engine.py` + `limits.json` 硬代码拦截；AI 模型（`live_ai`）只允许读快照和调用 `prepare`，**永不持有 `--execute` 权限**。
4. **显式审批码与双人权责分离**：写操作仅认 `approver` 发出的显式审批码（`确认 Qxx` / `执行 Qxx` / `拒绝 Qxx` / `强关 Qxx`，语音禁用）；严禁把「好的/行/可以」当成批准；`LIVE_OPS_REQUESTER_WXIDS` 与 `LIVE_OPS_APPROVER_WXID` 严格分离。
5. **浏览器与锁物理隔离**：千川独占独立调试 Chrome（端口 **9224**，带防休眠参数）与独立写锁 `qc_write.lock`，严禁与 PRM 的 9222 Chrome 或 `cli.lock` 混用。
6. **敏感信息脱敏**：密钥、token、Cookie、完整手机号与详细地址严禁写入代码、日志、提示词或提交记录。

---

## 测试与验证命令

每次修改完成后，必须跑通相关单元测试与路由红线回归：

```bash
# Mac 开发环境（uv 创建，无 pip；装包用 uv pip install --python .venv/bin/python <pkg>）
.venv/bin/python -m pytest tests/test_routing_steps.py tests/test_router_business.py -v

# 直播投放新增测试（按阶段运行）
.venv/bin/python -m pytest tests/test_live_ops*.py -v

# 全量测试（合并或发布前）
.venv/bin/python -m pytest tests/ -v
```

- 前端有改动时需执行：`cd ui && npm run build`。
- Mac 不打包 Windows EXE；仅发布 Windows 版时在 Windows 执行 `pyinstaller build.spec` 并同步到 `dist/webot.exe`。

---

## Git 与文档约定

- **本地提交，不主动推送**：改完并验证通过后只做本地 `git commit`，除非用户明确要求，否则绝不执行 `git push`。
- 改动 `webot` 共享核心文件（`src/bot.py`、`src/routing/steps.py`、`src/relay/*`、`src/wechat/*`、`src/config.py`、`tools/claude_relay/worker.py`）后，按需同步对应条目到 `CODEBASE_REFERENCE.md`。
- 本仓库保留的 2 处 Mac 生产本地补丁（`src/prm/platforms.py` `INVITE_MATCH_SEC=20`、`tools/claude_relay/worker.py` `_refresh_jst_ledger`）不要误删或误覆盖。
