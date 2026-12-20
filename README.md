# Webot

Webot 通过微信网关连接达人合作、选款寄样和千川直播投放。**达人助手和 LiveOps 分开运行、分开审批。**

## 按任务找入口

| 想做什么 | 从这里开始 |
| --- | --- |
| 启动、升级或恢复 Windows 工作机 | [Windows 操作手册](docs/windows-worker.md) · [P19 升级与恢复](docs/P19-离线验收与恢复.md) |
| 管理达人、审批消息和寄样 | [店主用法](tools/assistant/workfolder/说明.md) · [店铺工具](tools/assistant/README.md) · [审批规则](src/agent/AGENTS.md) |
| 筛选达人、发起邀约 | [达人邀约](tools/creator_invite/README.md) |
| 发选款链接、接收选款单 | [选款站](sample_site/README.md) · [站点部署](sample_site/DEPLOY.md) |
| 查直播数据、投放、看板和复盘 | [LiveOps 流程](docs/live-ops-v2-design.md) · [部署与监控](tools/live_ops/DEPLOY-WINDOWS-V2.md) |
| 查微信路由、中转任务和旧版 PRM | [微信网关](src/wechat/AGENTS.md) · [中转与草稿](tools/claude_relay/README.md) |

## 从源码启动

已有 Windows 安装包可直接打开 `webot.exe`。从源码运行时，在仓库根目录执行以下命令。

**Windows**　建议使用与发布流程一致的 Python 3.12 和 Node.js 24。

```bat
python -m pip install -r requirements.txt
npm --prefix ui install
npm --prefix ui run build
python desktop.py
```

登录电脑微信，完成控制台的首次设置，点「启动机器人」。配置改动在下次启动时生效，字段见[环境变量示例](.env.example)。本地配置、聊天记录和投放账本不要提交到仓库。

<details>
<summary>macOS 实验版</summary>

```sh
python3.12 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements-macos.txt
npm --prefix ui install
npm --prefix ui run build
python desktop_mac.py
```

给终端授予辅助功能权限。默认 `WECHAT_BACKEND=mac_hybrid` 使用 WeFlow 读取本地消息，不需要额外启动消息读取服务。`WECHAT_BACKEND=mac_ui` 仅使用辅助功能。

授权账户的本机配置见 [WeFlow 工具](tools/macos/weflow_setup.py)。`all_keys.json` 只留在本机。原有操作入口包括 `tools/macos/weflow_setup.py diagnose`、`tools/macos/weflow_setup.py import-keys`、`tools/macos/weflow_setup.py extract-keys` 和 `tools/macos/weflow_setup.py extract-keys-restart-hook`。

</details>

## 开发与使用

- [开发指南](AGENTS.md) 介绍代码入口和审批边界。[测试与验收](docs/测试与验收.md) 按业务列出检查方法，包括看板和 Mac 监控的独立检查。
- 写入结果不明时先查回执，避免重复发消息、建单或投放。
- 仅供学习交流，限获授权的账号和店铺。禁止发送垃圾信息、骚扰和诈骗钓鱼，使用者自行承担风险与后果。

[MIT 许可证](LICENSE) · cancelGuMu
