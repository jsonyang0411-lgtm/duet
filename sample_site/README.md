# 达人选款站

达人打开链接选款并提交收件信息，店铺助手拉回选款单。**提交成功只代表网站已收件**，建寄样单、通知和发货要分别核对。

## 本地启动

在独立副本里使用已有的测试口令文件和虚构数据。基础页面使用 Python 标准库，后台以图找款还需要 Pillow。生产环境见[部署与恢复](DEPLOY.md)。

```sh
cd sample_site
SAMPLE_SITE_ADMIN_TOKEN_FILE=/path/to/test-token python3 app.py
```

默认地址为 `http://127.0.0.1:8080`，访问 `/healthz` 应看到 `ok`。默认数据库为 `./data/sample_site.db`。配置见 [config.py](config.py)。

## 一张选款单怎么流转

[管理 API](app.py) 统一以 `/admin/api/` 开头，使用 `Authorization: Bearer <token>`。不同运营方用各自的 `owner`，不要在日志里保存完整链接、口令或收件信息。

| 环节 | 接口 | 关键行为 |
| --- | --- | --- |
| 看状态 | `GET status` | 查看目录版本、链接和提交数量。 |
| 同步货盘 | `GET images`、`PUT images/<key>`、`GET/PUT catalog`、`POST/PUT visual-index` | 先传图片，再整体替换目录并更新识图索引。替换目录会清理未使用的图片。 |
| 发放与撤销 | `POST links`、`GET links?owner=…`、`POST links/<id>/revoke` | 可建专属或通用链接。令牌仅在创建时返回。 |
| 拉取 | `POST submissions/pull` | `new → taken`，未确认的单会再次返回。按提交编号核对，避免重复办理。 |
| 确认 | `POST submissions/ack` | 处理完成后按 `owner` 和 `ids` 确认。`taken → acked` 后收件信息脱敏。拉取时若 `purged=true`，说明已到期脱敏。 |

改页面看 [pages.py](pages.py) 和 [static/](static/)，改校验看 [forms.py](forms.py) 和 [catalog.py](catalog.py)，查状态与去重看 [store.py](store.py)，后台识图看 [admin.py](admin.py) 和 [visual.py](visual.py)。
