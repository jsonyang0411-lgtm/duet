// `qianchuan product-videos`（只读）：一个商品在一个抖音号下「挂了这个商品车的抖音视频」——商品乘方计划编辑页 → 素材 →「添加自选素材」→「添加视频」弹窗列出的就是这张表。
//
// 请求（A 级：2026-12-04 页面自己的请求，证据在仓库外 ~/.douyin-engineering/evidence-2026-12-04/11-pc-addvideo-beilei.json；同日逐款只读查过 12 个商品，4 个有视频）：
//   GET /ad/api/creation/material/get-items-by-product?productId&userId=<抖音号 uid>&isAwemeSingleVideoAuth=0&orderBy=2&field=create_time&adlabMode=1
//       &filteredAnalysisTypes=3,6,101&[originRoi2Goal=<计划 ROI 目标>]&onlyDualCommissionMaterial=false&pageSize=30&sortType=2   （账户在查询串里）
//   页面的封装（uni-pmc 2026-12-04 版 index~146 module 992148 `m`）把 status_code 0 和 3001 都当作有答复，这里同样把 3001 的答复交回、并在结果里标出。
// 应答：data { videoList: [行], cursor, hasMore, isHitWhiteList }。行（2026-12-04 线上见过的键）：itemId、videoId、title、createTime、authorUid、duration、width、height、
//   statistics { viewCnt, likeCnt, shareCnt, commentCnt }、commissionInfo、lowEfficiency / firstPublish / similarRisk / highQuality / aigc / poorQuality / ownerCopy、
//   isDarkWatermark、isExtremelySimilar、reasonCode、imageUrl、videoUrl、auditRecords、auditSuggestions。这里只投影识别与判断要用的字段，封面和视频地址不输出。
// 翻页：只读第一页（30 条）。hasMore 为真时结果标 complete: false——下一页的参数（cursor 怎么带）线上没见过，不猜。
// 没做的：视频是否已加进计划（页面用 check-ad-material-usage，参数在创建页的前端包里，没读到）；把视频加进计划的保存请求（2026-12-04 没录到，写命令没做）。

import { usageError } from '../../errors.mjs';
import { objectField, readJson } from '../../read.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { parseIdList } from '../../write-command.mjs';
import { makeTransport } from '../request-options.mjs';
import { ACCOUNT_HELP, ACCOUNT_OPTIONS, accountGet, checkAccountOption, mismatch, qianchuanContext } from './common.mjs';

export const PATH = '/ad/api/creation/material/get-items-by-product';
export const PAGE_SIZE = 30;
/** 页面封装认作有答复的业务码（除 0 外）。 */
export const ANSWER_CODES = Object.freeze([3001]);

export const options = {
    product: { type: 'string' }, aweme: { type: 'string' }, roi: { type: 'string' },
    ...ACCOUNT_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy qianchuan product-videos — the 抖音 videos that carry a product's cart, as the 商品乘方 edit page's 「添加自选素材 → 添加视频」 lists them (read only)

  --product <id>       required: the product (商品 ID)
  --aweme <uid>        required: the 抖音号's uid (the plan's 抖音号; the page sends it as userId)
  --roi <n>            optional: the plan's ROI goal, sent as originRoi2Goal as the edit page does
${ACCOUNT_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

One request: GET ${PATH} (first page, ${PAGE_SIZE} rows). Rows: itemId, videoId, title, createTime, durationSeconds, width, height, statistics, commission and the
platform's flags (lowEfficiency, similarRisk, poorQuality …). hasMore true → complete: false (the next page's parameters have not been seen).
Not done here: whether a video is already on the plan, and adding it — that is qianchuan plan-edit-materials --add-aweme-video <itemId> (全域 控成本 plans; a 乘方 pair's save request has not been recorded).
`;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const idText = (v) => (typeof v === 'string' && /^\d{1,32}$/.test(v) ? v : Number.isSafeInteger(v) && v >= 0 ? String(v) : null);
const FLAGS = ['lowEfficiency', 'firstPublish', 'similarRisk', 'highQuality', 'aigc', 'poorQuality', 'ownerCopy', 'isDarkWatermark', 'isExtremelySimilar'];

/** 一行视频的投影；itemId 必须是 id，别的字段照平台给的、缺了是 null。 */
export function videoRow(row, index, what) {
    if (!isObject(row)) throw mismatch(what, `videoList[${index}] is not an object`);
    const itemId = idText(row.itemId);
    if (itemId === null) throw mismatch(what, `videoList[${index}].itemId is not an id`);
    const stats = isObject(row.statistics) ? row.statistics : {};
    const c = isObject(row.commissionInfo) ? row.commissionInfo : null;
    return {
        itemId, videoId: typeof row.videoId === 'string' ? row.videoId : null, title: typeof row.title === 'string' ? row.title : null,
        createTime: idText(row.createTime), durationSeconds: typeof row.duration === 'number' ? row.duration : null,
        width: Number.isSafeInteger(row.width) ? row.width : null, height: Number.isSafeInteger(row.height) ? row.height : null,
        statistics: { views: stats.viewCnt ?? null, likes: stats.likeCnt ?? null, shares: stats.shareCnt ?? null, comments: stats.commentCnt ?? null },
        commission: c === null ? null : { status: c.commissionStatus ?? null, ratio: c.commissionRatio ?? null, name: c.commissionName ?? null, valid: c.commissionValid ?? null },
        flags: Object.fromEntries(FLAGS.map((k) => [k, typeof row[k] === 'boolean' ? row[k] : null])),
        reasonCode: typeof row.reasonCode === 'string' && row.reasonCode !== '' ? row.reasonCode : null,
    };
}

/** 应答 → { videos, hasMore, isHitWhiteList }，按上面的契约检查。 */
export function videosFrom(json, what) {
    const data = objectField(json, 'data', what);
    const list = data.videoList;
    if (!Array.isArray(list)) throw mismatch(what, `"videoList" is ${list === undefined ? 'missing' : 'not a list'}`);
    if (data.hasMore !== undefined && typeof data.hasMore !== 'boolean') throw mismatch(what, '"hasMore" is not a boolean');
    return { videos: list.map((x, i) => videoRow(x, i, what)), hasMore: data.hasMore === true, isHitWhiteList: typeof data.isHitWhiteList === 'boolean' ? data.isHitWhiteList : null };
}

/** 页面的查询（键序照 2026-12-04 的请求；账户在 accountGet 里追加）。 */
export function videosQuery({ product, aweme, roi = null }) {
    return {
        productId: product, userId: aweme, isAwemeSingleVideoAuth: '0', orderBy: '2', field: 'create_time', adlabMode: '1', filteredAnalysisTypes: '3,6,101',
        ...(roi === null ? {} : { originRoi2Goal: roi }), onlyDualCommissionMaterial: 'false', pageSize: String(PAGE_SIZE), sortType: '2',
    };
}

function parseArgs(opts) {
    if (opts.product === undefined || opts.product === '') throw usageError('--product is required: the 商品 ID whose cart-carrying videos are listed');
    if (opts.aweme === undefined || opts.aweme === '') throw usageError('--aweme is required: the 抖音号 uid (the page sends it as userId)');
    const [product] = parseIdList(opts.product, { name: 'product', max: 1 });
    const [aweme] = parseIdList(opts.aweme, { name: 'aweme', max: 1 });
    let roi = null;
    if (opts.roi !== undefined) {
        if (!/^\d+(\.\d{1,2})?$/.test(String(opts.roi))) throw usageError('--roi must be plain digits with at most two decimals (the plan\'s ROI goal)');
        roi = String(Number(opts.roi));
    }
    return { product, aweme, roi };
}

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    checkAccountOption(opts);
    const args = parseArgs(opts);
    const t = await makeTransport(site, opts, ctx);
    try {
        const account = await qianchuanContext(t, opts);
        const what = '商品挂车视频 get-items-by-product';
        const json = await readJson(t, site, accountGet(site, account, PATH, videosQuery(args)), { what, returnCodes: [...ANSWER_CODES] });
        const page = videosFrom(json, what);
        return {
            result: {
                site: site.id, command: 'product-videos', productId: args.product, ...(args.roi === null ? {} : { originRoi2Goal: args.roi }),
                ...(json.status_code !== 0 ? { platformCode: json.status_code, platformMessage: typeof json.message === 'string' ? json.message : '' } : {}),
                total: page.videos.length, complete: !page.hasMore, hasMore: page.hasMore, isHitWhiteList: page.isHitWhiteList, videos: page.videos,
            },
        };
    } finally {
        t.close();
    }
}
