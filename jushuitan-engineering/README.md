# jushuitan-engineering · 聚水潭分销版命令行

把聚水潭分销版（供应商，`sc.scm121.com`）「达人管理」里的读数据和少量写操作做成命令：`node bin/jst.mjs <命令>`。
直接发 HTTP，不驱动页面；登录令牌从调试版 Chrome 现取，只在内存里用。Node 22 以上，零依赖。

调用方是达人商务智能体（webot 仓库 `src/influencer/`）、webot 达人副驾驶的平台动作（`src/prm/platforms.py` 的 `jst.sample_order`）和「找达人的 Claude」。寄几样、找什么样的达人这些规则不在这里，只给数据。

## 上手

1. 调试版 Chrome（和小红书 CLI 共用）开在 9333 端口，在里面登录聚水潭：
   ```bash
   "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --remote-debugging-port=9333 \
     --user-data-dir="$HOME/Library/Application Support/Google/Chrome-Debug"
   ```
   打开 https://sc.scm121.com/pages/daren/home 登录。端口不是 9333 时设 `JST_CDP_ENDPOINT`。
2. `node bin/jst.mjs doctor`：显示令牌什么时候过期、当前登录的子账号（`uid`）、本月添加额度。

没有浏览器的机器：在有浏览器的机器上 `node bin/jst.mjs session-export --file ~/jst.session.json`，拷过去用 `--session-file` 或 `JST_SESSION_FILE`。文件里是登录令牌，权限 600，不进仓库。

## 命令

| 命令 | 做什么 | 读 / 写 |
|---|---|---|
| `doctor` | 令牌来源、过期时间、公司 ID、当前子账号 `uid`、本月添加额度 | 读 |
| `session-export --file <文件>` | 导出令牌 | 本地写文件 |
| `quota` | 本月添加达人额度（这个账号每月 800） | 读 |
| `mine --platform DY\|XHS` | 我的达人列表，带近 30 日销售数据，以及在我们店近 30 天的合作数据 `coop30d`（订单数、成交额、扣掉退款的净额、佣金，单位元）；`--no` 按号码过滤 | 读 |
| `find --platform DY\|XHS` | 去平台找达人（每页固定 20 条；`--pages n` 一次读 n 页、最多 5 页，页间等 4 秒）：`--sales-min/--sales-max`（近 30 日销售总额，抖音）、`--live-avg-min/--live-avg-max`（直播场均，小红书）、`--fans-min/--fans-max`、`--level-min/--level-max`（达人等级 LV0–LV7）、`--category`（一级类目名）、`--goods-category`（最近带货的细分类目编号，页面上的「最近带货类目」）、`--price-min/--price-max`（件单价）、`--query`、`--not-added`；输出带件单价 `avgPrice`、平台标的主播类型 `mainChannel`、按销售额定的主播类型 `channelBySales`（直播 / 视频，运营定以这个为准）和直播、视频各自的近 30 日销售额 `sales30dLive` / `sales30dVideo`、`category`、`recentGoods`（近 30 天带货的全部细分品类和占比）、粉丝画像 `fans` | 读 |
| `categories --name <类目名>` | 按名字查细分类目编号（抖音类目树，只返回叶子类目和路径），给 `find --goods-category` 用。帽子是 `1000003461`（服装 > 服装配饰 > 帽子） | 读 |
| `lookup --platform DY --no <抖音号>` | 按号码精确查一位达人：销售数据、是否已加入 | 读 |
| `add --platform DY --no <抖音号>` | 把达人加进我的达人。**默认只预览，`--execute` 才写**；已加入的、额度用完的不发请求；写完按号码读回 | 写 |
| `goods` | 商品列表（ERP 的款，2026-10-26 启用的 4166 款）：`--name`、`--sort hot30\|hot7\|new`，每款带可用库存合计。按款号查用 `goods-detail`（列表接口不认 `styleCode` 等参数，10-26 试过会返回全部款） | 读 |
| `goods-detail --style-code <款号>` | 一款的全部 SKU（颜色、尺码、商品编码）和每个 SKU 的库存、虚拟库存、可用库存 | 读 |
| `samples` | 寄样单列表：`--status`、`--order-no`；`--mine` 只留归当前登录子账号的单（平台行的 `belongUid` 等于令牌里的 uid，在这一页里筛；不输出 uid 和跟进人、建单人的名字，结果的 `mine` 说留下几张、别人的几张、看不出归谁的几张；令牌里没有 uid 时退出码 1、什么都不读） | 读 |
| `sample --order-no <YP…>` | 一张寄样单：商品、ERP 订单号、运单号 | 读 |
| `logistics` | 寄样能选的快递和代码（顺丰有优惠陆运、到付、特快几种，建单写代码） | 读 |
| `shop-goods --platform ALL\|DY\|XHS\|TB\|TM\|KS\|WXSPH` | 店铺商品（寄样单选的那种，只有「在售」的）：`--item-code`、`--style-code` 精确查商品或款式编码，ALL 跨平台查，查 SKU 时指定来源平台。`--title` 按标题找（不给 `--shop` 时结果里有店铺 ID），`--shop` + `--product` 看一款的 SKU（ERP 商品编码、店铺 SKU ID、规格、售价、平台库存） | 读 |
| `sample-create --spec <单子.json>` | 建一张寄样单（平台达人，或者线下的收件人）。**默认只预览，`--execute` 才提交**；单子的写法见 `sample-create --help` 和下面「建寄样单」 | 写 |
| `sample-audit --order-no <YP…,YP…>` | 审核寄样单（页面的「审核通过」）：待审核 → 待发货，审过仓库就发货。**默认只预览，`--execute` 才审核**；只审待审核的，审过的（待发货、已发货、已签收）不再发，有已取消、已拒绝的整个不做；请求只发一次，按单号读回是待发货才算成功；要这个子账号有审核权限，没有平台会拒绝。拒绝、取消没做 | 写 |

每个命令 `--help` 看参数。结果是一个 JSON 对象；`--out <文件>` 写进文件（权限 600）。
几个人各用自己的子账号时，写命令加 `--expect-uid <uid>`（`doctor` 显示 `uid`）：浏览器里登录的不是这个子账号就退出码 79，一个请求都不发。
手机号、微信号、收件人姓名电话地址默认不输出；`samples` / `sample` 加 `--raw` 才给平台原样的数据（结果里 `sensitive: true`）。

**销售额**：平台给的是区间，单位元，换成 `{min, max, label}`。`-1 ~ -1` 是没数据（`available: false`，页面上的"-"）；上限 `0` 是没有上限（`max: null`，"1000万以上"）；字段整个缺失（`null`）是这个平台不提供这项。抖音看 `sales30d`；小红书没有 `sales30d`，看 `liveAvg`（直播场均销售额）。

**写命令的结论**（`outcome`）：`PREVIEW` 预览；`VERIFIED_SUCCESS` 写了且读回确认；`ACCEPTED_UNVERIFIED` 平台收下、读回还没显示（过一会儿再读，不要重发）；`ALREADY_ADDED` 已经是目标状态，没发；`ALREADY_DONE`（`sample-audit`）都已经审核过了，没发；`FAILED` 没写。写请求只发一次、不重试；没拿到应答报 `[INDETERMINATE]`，先读再决定。`sample-create` 的 `outcome` 还可能是 `INDETERMINATE`（提交没拿到应答、列表里也没找到新单：不要重发，先 `samples` 看），结果里 `done` 列出已经做了的写。

| 退出码 | 意思 |
|---|---|
| 0 | 成功（含预览、已是目标状态） |
| 1 | 失败、平台拒绝、结果不确定 |
| 2 | 参数错误，什么都没发 |
| 76 | 限流（平台原话"[10001]请求太频繁"、`code 1016`"操作过于频繁"）、要人机验证（`code 1020…`）或验证页：停下，过几分钟再试，不要设法绕过 |
| 77 | 登录失效（平台 `code 1006`，或令牌已过期）：到调试版 Chrome 重新登录 |
| 79 | 登录的不是 `--expect-uid` 指定的子账号：什么都没发 |

## 接口（2026-10-26 侦察）

全部在 `https://pages.scm121.com`，请求头 `Authorization: <DISTRYBUTION_TOKEN>`、`Source: SUPPLIER`、`appCode: sc.scm121.com`，没有签名。应答都是 HTTP 200 + `{success, code, message, data, total, hasNext}`，`code "0000"` 成功、`"1006"` 登录失效。令牌是 JWT，这次登录的有效期约 10 天。

| 接口 | 用在 | 真实跑过 |
|---|---|---|
| `GET /api/market/daren/common/monthlyAddQuota` | `quota`、`doctor`、`add` | 是 |
| `POST /api/market/daren/list/platform` | `mine` | 是（抖音、小红书各 8 位） |
| `GET /api/market/daren/queryCategoryTreeBySearch?shopType=TouTiaoFXG&categoryName=` | `categories` | 是 |
| `POST /api/market/daren/findDarenList` | `find`、`lookup`、`add` 的查与读回 | 是（抖音池 1155 万、小红书 239 万；销售额、号码、未加入筛选） |
| `POST /api/market/daren/addForFindDaren` | `add --execute`，请求体照页面「去平台找达人 → 加入」：`{platform, exportType: normal\|belong, addScene: "findDaren", darenList: [{platformUid, nickName, platform}]}` | 是：2026-10-26 加了 8 位抖音达人（normal），8 位都 `VERIFIED_SUCCESS`，`mine` 读回公司达人库 8 → 16 位，额度 800 → 792 |
| 百应 `POST /connection/pc/im/shangda/msgs/send`（经调试版 Chrome 里的百应页面发） | `invite --execute`，照达人广场勾选达人、点「批量邀约带货」录到的请求：一位一条 `receiver_messages`（`account_type` 24）、`invite_card{content, rights, product_ids, product_setting, is_open_feed: true}`（商品和申样设置取 `card/sender/msg` 平台按这位推荐的）、`contact_info{phone, wechat}`、`event_param.web_did` = 页面的 ewid、`source` 5、`entry_point` 2；发前查 `search_feed_author`（只认抖音号完全相同）、`account_check`、`shop_contact_rights_info` 额度；发过的记进 `~/.jst/invites.jsonl` 不再发 | 是：2026-10-29 运营在页面上发 1 位（`biz_success_count` 1），命令行对 3 位预览和录到的逐项一致 |
| `POST /api/goods/erpGoods/queryErpSpuPageForDaren`、`queryErpSpuItemStockInfo`、`queryErpItemDetailInfo`、`queryErpItemStockInfo` | `goods`、`goods-detail`（寄样单「添加商品」用的接口） | 是 |
| `POST /api/market/daren/sampleOrder/list` | `samples`、`sample`、`sample-create` 找新单号 | 是 |
| `GET /api/market/daren/logistics/querySampleLogisticsScope` | `logistics`、`sample-create` | 运营的建单脚本用过 |
| `POST /api/goods/shopManage/queryShopItemSpuListForDaren`、`/api/goods/shopItemDetail/queryShopItemSkuDetailInfo` | `shop-goods`、`sample-create`（在售店铺商品，支持标题和编码搜索） | 运营的建单脚本用过 |
| `POST /api/market/daren/simpleDarenListIncludeDict` | `sample-create` 找达人（`platformNoList` 号码 / `platformUidList` UID，精确；回来的行只认完全相同的） | 运营的建单脚本用过 |
| `POST /api/market/daren/belongTo`、`receive/address/addressDetailList`、`receive/address/saveAddress` | `sample-create`：认领、查已存地址、新增地址 | 运营的建单脚本用过 |
| `POST /api/market/daren/sampleOrder/checkHasRepeatForCreate`、`saveV3`，`GET loadBySampleOrderNo` | `sample-create`：查重、提交、按单号读回 | 运营的建单脚本用过（几十张单，2026-10） |
| `POST /api/market/daren/addForSelfDaren` | `sample-create` 线下：新建自建达人 `{addScene: "manual", darenInfos: [{platform: "SELF", subPlatform: "SELF_XX", nickName, platformNo?}], exportType: "normal", checkNameExists}`；应答 `hasSelfDarenRepeat`（重名，不建）、`resultCode: "NAMES_EXIST"`（有同名达人，页面问了才带 `checkNameExists: false` 再发）、`successList[0].id` | 还没（2026-11-05 从寄样单页的前端代码读出来的） |
| `POST /api/goods/erpGoods/queryErpSkuPageForDaren`、`queryErpSpuPage`，`GET /api/market/daren/config/queryCompanySampleConfig` | `sample-create` 仓库货品：按商品编码找款号、款的名字和主图；「归属成本店铺」是否必选 | 是（只读，2026-11-05） |
| `POST /api/market/daren/sampleOrder/sampleOrderStatus` | `sample-audit`：`{orderNos, status: "WAITING_SEND"}`，页面的「审核通过」；应答 `data {successCount, failCount, failList: [{orderNo, failReason}]}`。同一个接口 `REJECT` 加 `rejectReason` 是拒绝、`INIT` 是转为待审核、`DELETED` 是取消（没做）。寄样单页还有 `batchUpdateLogistics`（改快递），也没做 | 还没（2026-11-04 从寄样单页的前端代码读出来的，第一次真审请挑一张自己的单，审完到页面上看） |

寄样单的 ERP 订单号和运单号在 `erpOrderVoList`；2026-10-26 看到的已发货单这几项都是空的，页面上有「同步ERP订单数据」（`/daren/sampleOrder/syncErpOrder`），还没接。

## 建寄样单（sample-create）

请求体照运营用这套接口真实建过几十张单的记录（2026-10，运营自己的建单脚本），**这个命令行还没在真实账号上提交过**：第一次 `--execute` 请挑一张能在寄样管理里审核时直接驳回的单，提交后到页面上核对。

- 一张单 = 一位达人 + 一个收货地址 + 一个快递 + **一个店铺**里的一批 SKU。商品用店铺商品（`productType: SHOP_SPU`），按平台商品 ID 定位，同一个商品的 SKU 合在一项里。店铺 ID 写在单子里，不写死：每个子账号的店铺不一样（`shop-goods --title` 能看到店铺 ID）。
- 达人只按号码或 UID 找（昵称是模糊搜，不用）。不在达人库就先加入（占本月额度）、没人跟进就认领到当前账号；**已经归别的账号跟进的不建**，请管理员先在页面上分配。
- 收件人：单子里写了就找达人名下一模一样的地址，没有就新增；没写就要达人名下正好一个地址。电话预览时可以先不给，提交时必填。输出里收件人打码。
- 寄过同款的（`checkHasRepeatForCreate`）不建，除非单子里写 `"allowRepeat": true`。
- `saveV3` 的返回里没有单号：提交前记下寄样单列表最新 20 张，提交后找这位达人新多出来的那张，再按单号读回（`loadBySampleOrderNo`）核对达人、店铺、快递、每个 SKU 的数量，一致才是 `VERIFIED_SUCCESS`。
- 库存：SKU 的 `platformStock` 是平台同步的数（常见虚拟的 100），不是仓库实际库存；有没有货看 `goods-detail`。
- 还没做：往已有的单里加商品（要读出原单、合并、整单重存）、单里混几个店铺的商品。

**线下**（2026-11-05，照寄样单页的前端代码，还没真建过）：收件人不是平台上的达人（赞助、活动），`"daren": {"platform": "OFFLINE", "name": "称呼"}`，`receiver` 必填。

- 达人是页面「快速添加达人 → 自建达人」里平台选「线下」的那种（`platform: SELF`、`subPlatform: SELF_XX`）。先在能选的自建达人里找同名的线下达人（写了 `platformNo` 还要平台号一样）：一位就用她，两位以上不建，归别人跟进的不建；没有就新建，和页面在寄样单里建的一样仅导入、没有跟进人（单子照样归当前账号）。自建达人里重名平台不让建；平台上有同名达人时页面会问，单子里写 `"allowSameName": true` 才继续。新建后和预览一样按昵称（和平台号）再找一遍，正好一位才用：新建应答里的 id 不是列表里的 id，按 id 查平台也不认（2026-11-05 第一次真建）。
- 商品可以是仓库的货品：`{"platform": "ERP", "sku": "ERP 商品编码", "qty": 1}`（`productType: ERP_SPU`，款号从商品编码查出来，SKU 那一行照页面的 SKU 选择框：`shopSkuId` 是「颜色;规格」、`price` 是供货价）。仓库货品的单不挂店铺（公司设置「归属成本店铺」必选时不建，到页面上建），预览里有仓库的可用库存，0 的只提醒。店铺商品也能寄给线下达人，写法和平台达人一样。
- 第一次真建要看：新建的自建达人那一行的 `platformUid` / `referrerId` 是什么、额度扣不扣、列表里仓库货品的单的店铺是什么（读回先不核对店铺）。

其他发现：「找达人」页会跳到 `sc.ttdahuo.com`，接口仍是 `pages.scm121.com`；前端一共引用了约 500 个 `/api/market` 接口，清单在侦察记录里（不进仓库）。

## 开发

- 测试：`npm test`（`node --test`，离线、假应答）
- 改了命令要同步改这份 README 的命令表和接口表
