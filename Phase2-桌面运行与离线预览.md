# WeBot 桌面助手 · Phase 2

本阶段在 `76af2d7` 上开发。界面改成四页，桌面端通过本机进程管理助手。Windows 的打包、网关联测和常驻切换留给后续联合验收。

## 只看效果

在 `webot-agent` 根目录运行。当前 Mac 已构建页面，可以直接执行最后一行。

```sh
cd ui
npm install --offline --no-package-lock --no-audit --no-fund
npm run build
cd ..
../webot-invite/.venv/bin/python tools/desktop_preview.py
```

打开 [本地演示](http://127.0.0.1:7328)。终端按 Ctrl+C 退出。第一次安装依赖时需要本机已有相应的 npm 缓存。

演示服务只用虚构数据，启动和停止按钮只改变页面状态，设置只存在内存，示意图片不含真实业务数据。可加 `--setup` 查看首次设置流程，不要填真实密钥。端口冲突时加 `--port 0`，按终端打印的地址打开。

**请用演示脚本预览。** `desktop.py` 是实际入口。首次引导已完成且自动启动开启时，它会尝试启动本机微信网关和真实助手。

## 四个页面

- **实时运行**可看网关、助手和排队情况。点「偏慢」或「步骤异常」筛选，按群名、达人、工具、卡号查找，再点某一行查看调用时间线。时间条按每步真实开始时间排列，并行步骤可重叠。未返回的时点显示「—」。95 分位耗时来自 Phase 1 的本日已完成轮次。今日已办计数按今天更新且至少有一项完成的卡片去重。
- **确认与跟进**可打开待确认和最近处理的卡片、放大对图单及成品图。「复制」只把指令放到剪贴板，回微信核对最新预览后再决定是否发送。桌面没有审批和执行接口。播前关注和早晚报摘要根据 P17 当前台账实时计算，未记录的业务不作推断。
- **平台体检**可看微信网关来源兼容性、平台健康、图库和备份时间。备份状态读取默认的 `~/webot-backups/last-backup.json`，可通过桌面进程的 `WEBOT_BACKUP_DIR` 指定已有备份目录。没有可靠检测结果时显示未检测。
- **本机设置**可修改自动启动、微信卡片风格、静默时段、仓库和解释器。设置只写桌面目录的 `data/launcher.json`，不会重写助手的 `config.json`。样式和静默时段在下次托管启动时生效，微信中已设置的静默开关与时段继续优先。切换启动路径前请先安全停止助手。托管权限和信任等级只能查看现有运行状态，桌面不提供修改入口。

折叠的微信收发参数使用原网关配置接口，点「保存网关参数」仅提交已改的白名单项。首次引导继续使用原安装接口。检查更新只对比已保存的本地 Git 跟踪引用和本机配置变化，并向本机网关核对来源能力，不会拉取、合并或切换版本。

## 进程与安全边界

桌面界面只访问同源的本机服务。启动前先核对 `watch.instance` 和 `watch.lock`。其他窗口持锁时只读展示，不接管或终止它。等待旧窗口安全退出并释放锁后可点「启动助手」。

联合打包版先核对本地收件游标和恢复状态，再通过本机回环地址请求 `/relay/health?source=1`。只有健康接口明确支持只读探测，才请求 `/relay/events?source=1&probe=1&after=-1`。两个来源必须一致，事件接口不能返回事件。只有初次连接被拒绝时才尝试启动网关，超时、来源变化、能力缺失或凭据异常时停止启动。实际助手仍自行核验事件接口和来源，保留原恢复及写入保护。Windows 子进程使用无控制台窗口标志，以仓库为工作目录运行 `python -X utf8 -m src.agent.watch`。

- 连续异常从 5、15、30 秒退避，两分钟内累计三次失败即暂停自动重试。处理原因后可手动启动。
- 关闭桌面先按本次进程身份请求助手停止，等待它退出和释放锁，最后才停网关。八秒内未结束则保留窗口等待收尾，不强杀。心跳超过 15 秒仅标失联，不据此强启第二份助手。
- 状态和时间线只读 Phase 1 快照，确认卡和跟进信息只通过只读连接查询。图片按卡号和序号回查记录，仅支持工作区输出目录、配置的对图目录和店铺素材目录内的图片。文件后缀、内容标记、大小和已有摘要均须符合条件。
- 控制台只保存可识别的脱敏诊断，任意输出正文隐藏。日志位于助手目录的 `watch-console.log`，单份上限 5 MB，保留当前文件及两个轮转文件。排错抽屉最多展示最近 200 行。
- 桌面启动时先找匹配 `webot-desktop-2` 标记的仓库 `ui/dist`，然后找程序旁的匹配版本，最后使用打包内置页面。修改外部构建后重新打开桌面。旧的独立启动脚本保留，回退前先确认托管进程已安全停止。

## 离线验证

```sh
../webot-invite/.venv/bin/python tools/run_checks.py --lint
../webot-invite/.venv/bin/python tools/run_checks.py
../webot-invite/.venv/bin/python -m pytest -q tests/test_web_api.py tests/test_web_advanced.py tests/test_web_desktop.py tests/test_web_desktop_ui.py tests/test_agent_desktop_preferences.py
```

浏览器专项需要已构建的页面、本机 Playwright 和 Chromium。它覆盖模拟首次安装、四页交互、真实本机 Web 服务与临时假助手的启动、心跳和停机。历史 `test_functional.py`、`test_influencer_console.py` 及旧版 macOS 面板源码断言仍引用已移除的页面，未作为新版验收依据。

Windows 真机仍需核对无黑框、目录选择、旧窗口共存、启动与退出顺序、外部资源加载、P19.2 健康和事件来源一致性、个人配置保护及回退。分机验收前不替换常驻程序。

## Windows 候选包离线核对

在独立验收分支手动触发 `build-windows-release.yml`，选择默认的 `acceptance`。构建作业仅有仓库读取权限，按分支提交生成私有临时产物。`publish` 会执行安装包制作和 Release 写入，隔离验收禁止选择。原生依赖只从已核对摘要的上游 v1.0.0 归档中提取，不运行旧版程序。

核对产物的 `manifest.json` 内完整提交号、EXE 的 SHA-256 和构建自测报告。仅在无配置的隔离目录中执行以下 PowerShell，报告文件须为新文件。不要双击 EXE。

```powershell
$p = Start-Process -FilePath (Resolve-Path .\webot.exe) -WorkingDirectory $PWD.Path -ArgumentList '--offline-selftest','local-report.json' -PassThru
if (!$p.WaitForExit(90000)) { throw '离线自测超时' }
if ($p.ExitCode -ne 0) { throw "自测退出码 $($p.ExitCode)" }
Get-Content -Raw .\local-report.json
```

`ok`、`frozen`、`dual_probe`、`stable`、`independent` 都应为真，`polled` 为假，`native_files` 为 6，`ui` 为 `webot-desktop-2`。该入口只检查内置文件和两份临时事件库，用随机回环端口重建 HTTP 服务，不加载微信客户端、不启动常驻。源码另按 [P19 模拟验收清单](P19-离线验收与恢复.md#Windows-模拟验收清单) 和桌面专项复测。真实微信连接、生产快照、切换和回退需单独安排。
