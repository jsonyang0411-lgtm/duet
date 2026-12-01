# duet 仓库分支说明

> 更新于 2026-12-01。`colleague/` 开头的分支是从同事仓库原样同步过来的，没做任何修改。

## 我们自己的分支

| 分支 | 用途 |
|---|---|
| `merge-platforms` | **我们正在用的主线**：已合入同事 main（到 192d813）和 win-worker，以及我们自己的改动（达人资料、kb 位置、加好友带备注） |
| `main` / `merge-edge` | 10 月的旧版本，不再用 |
| `branch-notes` | 就是这份说明 |

## 同事的分支（`colleague/…`）

### 最新主线
| 分支 | 解决的问题 |
|---|---|
| `colleague/main` | 同事的最新主线（12-01）：找平台号（PRM_ACCOUNT_FIND）、「做事」自动准备寄样单（PRM_TASKS）、店里电脑的只读助手（tools/assistant）、Windows 原生 worker。比我们的 merge-platforms 多 123 个提交 |
| `colleague/win-worker` | 和 main 相同，是 Windows 原生运行 worker 的开发线 |

### 已经合进 main 的阶段分支（看历史用）
| 分支 | 当时解决的问题 |
|---|---|
| `colleague/prm-platforms` | 选款网站（一款能勾几个颜色、能切图）、商品目录带主图 |
| `colleague/invite-day` | 百应达人邀约按天自动跑：锁、worker 起停、挑人规则、日报 |
| `colleague/prm-copilot` | 合作单副驾驶的第一版和测试清单 |
| `colleague/ocr-fallback` | 找不到消息自己的图片时退回截图，并说明原因 |
| `colleague/wechat-edge` / `colleague/cross-network` | 微信边缘端跨网络连接；绕路的原因是代理开了 TUN 模式 |
| `colleague/claude-relay` | 早期的 relay，合入了 Windows 测试机的补丁 |
| `colleague/merge-platforms-for-colleague`（1～7） | 10 月底合入我们的代码时的几轮：寄样模块、佣金上限 25%、专属佣金和回复分成两路、达人资料挪到后台线程、商品目录带款式图 |

### 聚水潭命令行（独立代码，和 webot 主线没有共同历史）
| 分支 | 解决的问题 |
|---|---|
| `colleague/jushuitan-sample-create` | 建寄样单：几十款时每款间隔 0.5 秒再查；读回出错不再误报成风控 |
| `colleague/jushuitan-sample-audit` | 审核寄样单（默认只预览，带 --execute 才真审）；samples --mine 只看自己子账号的单 |
| `colleague/jushuitan-engineering` | 百应批量邀约（invite、invite-follow）；寄样单支持港澳台电话 |
| `colleague/jushuitan-offline` | 线下寄样：寄给不是平台达人的收件人，或寄仓库货品 |
| `colleague/jushuitan-returns` | 退样单（returns / return-create）；改待审核的寄样单（sample-edit） |

## Windows 上怎么拉

```
git fetch origin
git checkout merge-platforms          # 我们在用的
git checkout -b c-main origin/colleague/main   # 想看同事最新的
```
