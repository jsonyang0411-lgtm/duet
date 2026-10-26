# jushuitan-engineering · 聚水潭分销版命令行

把聚水潭分销版（供应商，`sc.scm121.com`）「达人管理」里的读数据和少量写操作做成命令：`node bin/jst.mjs <命令>`。
直接发 HTTP，不驱动页面；登录令牌从调试版 Chrome 现取，只在内存里用。Node 22 以上，零依赖。

调用方是达人商务智能体（webot 仓库 `src/influencer/`）和「找达人的 Claude」。寄几样、找什么样的达人这些规则不在这里，只给数据。

## 上手

1. 调试版 Chrome（和小红书 CLI 共用）开在 9333 端口，在里面登录聚水潭：
   ```bash
   "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --remote-debugging-port=9333 \
     --user-data-dir="$HOME/Library/Application Support/Google/Chrome-Debug"
   ```
   打开 https://sc.scm121.com/pages/daren/home 登录。端口不是 9333 时设 `JST_CDP_ENDPOINT`。
2. `node bin/jst.mjs doctor`：显示令牌什么时候过期、本月添加额度。

没有浏览器的机器：在有浏览器的机器上 `node bin/jst.mjs session-export --out ~/jst.session.json`，拷过去用 `--session-file` 或 `JST_SESSION_FILE`。文件里是登录令牌，权限 600，不进仓库。

## 命令

| 命令 | 做什么 | 读 / 写 |
|---|---|---|
| `doctor` | 令牌来源、过期时间、公司 ID、本月添加额度 | 读 |
| `session-export --out <文件>` | 导出令牌 | 本地写文件 |
| `quota` | 本月添加达人额度（这个账号每月 800） | 读 |
| `mine --platform DY\|XHS` | 我的达人列表，带近 30 日销售数据；`--no` 按号码过滤 | 读 |
| `find --platform DY\|XHS` | 去平台找达人（每页固定 20 条；`--pages n` 一次读 n 页、最多 5 页，页间等 4 秒）：`--sales-min/--sales-max`（近 30 日销售总额，抖音）、`--live-avg-min/--live-avg-max`（直播场均，小红书）、`--fans-min/--fans-max`、`--category`（一级类目名）、`--goods-category`（最近带货的细分类目编号，页面上的「最近带货类目」）、`--price-min/--price-max`（件单价）、`--query`、`--not-added`；输出带件单价 `avgPrice`、`category`、`recentGoods`（近 30 天带货的全部细分品类和占比）、粉丝画像 `fans` | 读 |
| `categories --name <类目名>` | 按名字查细分类目编号（抖音类目树，只返回叶子类目和路径），给 `find --goods-category` 用。帽子是 `1000003461`（服装 > 服装配饰 > 帽子） | 读 |
| `lookup --platform DY --no <抖音号>` | 按号码精确查一位达人：销售数据、是否已加入 | 读 |
| `add --platform DY --no <抖音号>` | 把达人加进我的达人。**默认只预览，`--execute` 才写**；已加入的、额度用完的不发请求；写完按号码读回 | 写 |
| `goods` | 商品列表（ERP 的款，2026-10-26 启用的 4166 款）：`--name`、`--style-code`、`--sort hot30\|hot7\|new`，每款带可用库存合计 | 读 |
| `goods-detail --style-code <款号>` | 一款的全部 SKU（颜色、尺码、商品编码）和每个 SKU 的库存、虚拟库存、可用库存 | 读 |
| `samples` | 寄样单列表：`--status`、`--order-no` | 读 |
| `sample --order-no <YP…>` | 一张寄样单：商品、ERP 订单号、运单号 | 读 |

每个命令 `--help` 看参数。结果是一个 JSON 对象；`--out <文件>` 写进文件（权限 600）。
手机号、微信号、收件人姓名电话地址默认不输出；`samples` / `sample` 加 `--raw` 才给平台原样的数据（结果里 `sensitive: true`）。

**销售额**：平台给的是区间，单位元，换成 `{min, max, label}`。`-1 ~ -1` 是没数据（`available: false`，页面上的"-"）；上限 `0` 是没有上限（`max: null`，"1000万以上"）；字段整个缺失（`null`）是这个平台不提供这项。抖音看 `sales30d`；小红书没有 `sales30d`，看 `liveAvg`（直播场均销售额）。

**写命令的结论**（`outcome`）：`PREVIEW` 预览；`VERIFIED_SUCCESS` 写了且读回确认；`ACCEPTED_UNVERIFIED` 平台收下、读回还没显示（过一会儿再读，不要重发）；`ALREADY_ADDED` 已经是目标状态，没发；`FAILED` 没写。写请求只发一次、不重试；没拿到应答报 `[INDETERMINATE]`，先读再决定。

| 退出码 | 意思 |
|---|---|
| 0 | 成功（含预览、已是目标状态） |
| 1 | 失败、平台拒绝、结果不确定 |
| 2 | 参数错误，什么都没发 |
| 76 | 限流（平台原话"[10001]请求太频繁"）或验证页：停下，过几分钟再试 |
| 77 | 登录失效（平台 `code 1006`，或令牌已过期）：到调试版 Chrome 重新登录 |

## 接口（2026-10-26 侦察）

全部在 `https://pages.scm121.com`，请求头 `Authorization: <DISTRYBUTION_TOKEN>`、`Source: SUPPLIER`、`appCode: sc.scm121.com`，没有签名。应答都是 HTTP 200 + `{success, code, message, data, total, hasNext}`，`code "0000"` 成功、`"1006"` 登录失效。令牌是 JWT，这次登录的有效期约 10 天。

| 接口 | 用在 | 真实跑过 |
|---|---|---|
| `GET /api/market/daren/common/monthlyAddQuota` | `quota`、`doctor`、`add` | 是 |
| `POST /api/market/daren/list/platform` | `mine` | 是（抖音、小红书各 8 位） |
| `GET /api/market/daren/queryCategoryTreeBySearch?shopType=TouTiaoFXG&categoryName=` | `categories` | 是 |
| `POST /api/market/daren/findDarenList` | `find`、`lookup`、`add` 的查与读回 | 是（抖音池 1155 万、小红书 239 万；销售额、号码、未加入筛选） |
| `POST /api/market/daren/addForFindDaren` | `add --execute`，请求体照页面「去平台找达人 → 加入」：`{platform, exportType: normal\|belong, addScene: "findDaren", darenList: [{platformUid, nickName, platform}]}` | 是：2026-10-26 加了 8 位抖音达人（normal），8 位都 `VERIFIED_SUCCESS`，`mine` 读回公司达人库 8 → 16 位，额度 800 → 792 |
| `POST /api/goods/erpGoods/queryErpSpuPageForDaren`、`queryErpSpuItemStockInfo`、`queryErpItemDetailInfo`、`queryErpItemStockInfo` | `goods`、`goods-detail`（寄样单「添加商品」用的接口） | 是 |
| `POST /api/market/daren/sampleOrder/list` | `samples`、`sample` | 是 |

寄样单的 ERP 订单号和运单号在 `erpOrderVoList`；2026-10-26 看到的已发货单这几项都是空的，页面上有「同步ERP订单数据」（`/daren/sampleOrder/syncErpOrder`），还没接。

**还没做：建寄样单。** 页面用 `POST /api/market/daren/sampleOrder/saveV3`（`{orders: [...]}`，返回 `createTaskId` 再查任务结果），选商品走 `/api/goods/erpSkuDetail/queryAndFilterErpSkuDetailInfo`。请求体由多步表单组装，要等运营下次在页面上真建一张寄样单时抓下完整请求再做，不在真实账号上建测试单。

其他发现：「找达人」页会跳到 `sc.ttdahuo.com`，接口仍是 `pages.scm121.com`；前端一共引用了约 500 个 `/api/market` 接口，清单在侦察记录里（不进仓库）。

## 开发

- 测试：`npm test`（`node --test`，离线、假应答）
- 改了命令要同步改这份 README 的命令表和接口表
