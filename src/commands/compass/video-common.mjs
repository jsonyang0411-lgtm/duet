// What the 罗盘 短视频 (short-video) commands share (CP-05): the page's enumerations, the video / author / product entities of a row, and the
// scope table of the commands that read the same shape from the 概览 page and from the 账号分析 page — and, since 2026-10-10, the date picker those two pages share and the help paragraph that
// says what a command taking its window from a picker does (see VIDEO_PICKERS and pickerWindowHelp below).
//
// The front end's own enumerations (compass/content/static/js/2212.3ac29b28.js, module 43367, read 2026-09-29 from the local bundle store):
//   Qm  account type  ((a={})[a.ALL=0]="ALL",a[a.SELF_EMPLOY=1]="SELF_EMPLOY",a[a.BRING_GOODS=2]="BRING_GOODS",a)
//   dr  ad type       ALL 0 / ADs 1 / NON_ADs 2
//   Bp  cart type     ((r={})[r.All=-1]="All",r[r.NON_CART=0]="NON_CART",r[r.IS_CART=1]="IS_CART",r)
//   Uz  data type     Default 0 / Direct_Pay 1 / Lead_Pay 2
// The captured requests carry account_type 1 (自营账号: the shop's own accounts) or 0 (全部), cart_type 1 (挂车: videos with a cart) and ad_type 0
// (all); the commands send the values the capture of THEIR endpoint shows, no other.
//
// The video entity of a row (cell_type 52, `video`) and its author, the product entity (cell_type 50, `product`): the fields every captured
// instance carried are required; the rest (music, play / cover URLs, QR codes, the page's diagnosis flag) is not projected (--raw keeps it).
// publish_time is epoch seconds (10 digits), read as Beijing time; on the captured rows it equalled the publish_ts column of the same row.
// duration: the platform's number, its unit is not stated (on the captured rows it was 10 on every row; in the market video board it was
// fractional between about 10 and 250, so it reads as seconds — an inference, not a comparison with the page).

import {
    column, epochSeconds, maybeString, metricCol, mismatch, needBoolean, needId, needInteger, needNumber, needObject, needString, numberCol, oneOf,
    textCol,
} from './analysis-common.mjs';
import { operateName } from './common.mjs';
import { VIDEO_STATUS, isObject, nameOf } from './market-common.mjs';

/** The values of the video endpoints' account_type as the front end names them (Qm); own keys only. */
export const ACCOUNT_TYPES = Object.freeze({ 0: 'ALL', 1: 'SELF_EMPLOY', 2: 'BRING_GOODS' });
/** cart_type (Bp) names. */
export const CART_TYPES = Object.freeze({ '-1': 'All', 0: 'NON_CART', 1: 'IS_CART' });
/** ad_type (dr) names. */
export const AD_TYPES = Object.freeze({ 0: 'All', 1: 'ADs', 2: 'NON_ADs' });

/** The two places the same video table is read from: the 概览 page (all accounts) and the 账号分析 page (自营账号). Own keys only. */
export const SCOPES = Object.freeze({ overview: 'overview', account: 'account' });

/**
 * The date picker of the two 短视频 pages, by the scope of the page: the 概览 page (/shop/video/overview) and the 账号分析 page (/shop/video/self) both have ONE page-level picker, bizType video_rebuild, and
 * the blocks of the page read its value from the page store (`dateValue`) - content/static/js/async/168.1f1c3057.js module 99117 (the picker: `bizType:"video_rebuild"`, its value written with the store's
 * setDateValue), shop_video_overview.d5d6bd50.js and shop_video_self.84df5e05.js (the routes render it as tabBarExtraContent with the page's store), and the blocks (2351.3e4353fd.js 商品榜, 4376.c0891a06.js 作者榜,
 * 1827.045a72d5.js 带货视频榜, 4973.337f0cd6.js 流量来源, 3085.7fbcc48d.js 视频明细), all read 2026-10-10 from the local bundle store. The picker asks GET /compass_api/config_center/data_range_v2 with
 * { data_type: "video_rebuild", path: window.location.pathname } (content/static/js/7671.1e10c348.js module 22338): the raw captures of 2026-09-28 have it once on each page, before the first of the page's video data requests
 * (video-overview.json: record 84 against 100; video-self.json: 91 against 99), with exactly those two paths. Which of the two a command takes is in its header: the page whose request it sends.
 */
export const VIDEO_PICKERS = Object.freeze({
    overview: Object.freeze({ biz: 'video_rebuild', path: '/shop/video/overview' }),
    account: Object.freeze({ biz: 'video_rebuild', path: '/shop/video/self' }),
});

/**
 * What the main window saw live of a command that now takes its window from the picker and was ACCEPTED so (page transport, read only, every command once with default arguments; its results are kept outside the
 * repository): the sweep of the old commands at 02:38 on 2026-10-10 sent the clock's window, ending 2026-10-09, while the platform's last day with data was 2026-10-08 - `old` is what THIS command answered then, as the
 * clause that follows "this command, which then sent the clock's window (ending 2026-10-09),"; at 03:49 the command with the configuration read first exited 0 with the window 2026-10-02 … 2026-10-08, and again at 04:07.
 * The header of each of these commands says the same in its NOT SEEN part; test/compass-video-help.test.mjs pins both.
 */
export const seenWithPicker = (old) => `Found live at 02:38 on 2026-10-10 (the platform's last day with data was 2026-10-08): this command, which then sent the clock's window (ending 2026-10-09), ${old}. Seen live with the configuration read first (page transport, read only, default arguments): exit 0 at 03:49 on 2026-10-10 with the window 2026-10-02 … 2026-10-08, and again at 04:07 (exit 0) - the platform accepted that window on this endpoint.`;

/** The sentence of a scoped command's help about the picker of --scope account (the 账号分析 page's), built from VIDEO_PICKERS so the help and the code cannot drift apart. */
export function accountPickerHelp() {
    const p = VIDEO_PICKERS.account;
    return `With --scope account the picker is the 账号分析 page's: data_type ${p.biz}, path ${p.path} (dy compass date-windows --biz ${p.biz} --path ${p.path}).`;
}

/**
 * The "Window:" paragraph of the help of a command that takes its 近7天 window from its page's date picker (picker-window.mjs): what it reads, from where, what the result and stderr say, and what
 * happens when the configuration cannot be read. `picker` is { biz, path } (path null: data_type alone); `seen` is the sentences on what THIS command answered live on 2026-10-10 (the main window's
 * sweep at 02:38 and its runs of the early hours that followed: seenWithPicker for a command that was accepted), `rest` the sentences about the rest of the request (the filters it sends).
 */
export function pickerWindowHelp(picker, seen, rest) {
    const asked = picker.path === null ? `data_type ${picker.biz}, no path` : `data_type ${picker.biz}, path ${picker.path}`;
    const show = picker.path === null ? `--biz ${picker.biz}` : `--biz ${picker.biz} --path ${picker.path}`;
    return `Window: the page's own 近7天 (date_type 21), the one its date picker takes - not the 7 days ending yesterday by the clock. The command first reads the picker's configuration (GET /compass_api/config_center/data_range_v2,
${asked}: one request, alone, before any other) and uses its range for 近7天 (data_range_map 21: min_date … max_date) when it sets both dates (not 0), otherwise the 7 days ending its max_date, the last day with data
(Beijing days). ${seen} When the window does not end yesterday (Beijing) one note says so on stderr — [WINDOW_NOT_YESTERDAY], before the page's request — and the result's window says it too: { dateType,
dateTypeName, begin, end, latestDate (the configuration's last day with data), endsYesterday, from (data_range_map 21, or max_date − 6 days) }. A configuration that cannot be read (an error, a verification wall,
a login that is gone, another shape) ends the run before the page's request, with its own error: nothing falls back to "yesterday" and nothing is retried. dy compass date-windows ${show} shows what the page reads.
${rest}`;
}

/** --scope: overview (default) | account, validated before anything is opened. */
export const scopeOption = (opts) => oneOf(opts.scope, SCOPES, '--scope') ?? 'overview';

/** The projections of the named metric columns of a row, keyed by the platform's names. */
export const metricsOf = (row, names, what) => Object.fromEntries(names.map((n) => [n, metricCol(row, n, what)]));

/**
 * The child rows of a row (`children`: [{ cell_info, children? }]): [] when the row has none; when present it must be a list of objects with a
 * cell_info object (a child that is not is a changed answer), each projected with `project`.
 */
export function childrenOf(row, what, project) {
    if (row.children === undefined || row.children === null) return [];
    if (!Array.isArray(row.children)) throw mismatch(what, '"children" is not a list');
    return row.children.map((c, i) => {
        if (!isObject(c) || !isObject(c.cell_info)) throw mismatch(what, `child ${i} has no cell_info`);
        return project(c, `${what} child ${i}`);
    });
}

/** A 0 / 1 flag kept in a number cell (is_bind, is_ad): true for 1, false for 0; anything else is SCHEMA_MISMATCH. */
export function flagCol(row, name, what) {
    const n = numberCol(row, name, what);
    if (n.value !== 0 && n.value !== 1) throw mismatch(what, `the "${name}" cell is neither 0 nor 1`);
    return n.value === 1;
}

/** The operate type of a supply / distribution row: the platform's text (self_employed, bring_goods …) and the home bundle's name for it. */
export function operateOf(row, what) {
    const code = textCol(row, 'operate_type', what);
    if (code === null) throw mismatch(what, 'the "operate_type" cell is empty');
    return { operateType: code, operateName: operateName(code) };
}

/** The author object of a video or an author cell: { authorId, name, shortId, fansCnt }. author_id, nick_name, short_id and fans_cnt were on every one. */
export function authorOf(a, what) {
    if (a === undefined || a === null || typeof a !== 'object' || Array.isArray(a)) throw mismatch(what, 'the author is not an object');
    return { authorId: needId(a.author_id, what, 'author_id'), name: needString(a, 'nick_name', what), shortId: needString(a, 'short_id', what), fansCnt: needInteger(a, 'fans_cnt', what) };
}

/**
 * The video object of a row (cell_info.video.video). video_id (an id), video_title, publish_time, duration, video_status, is_ecom and the author
 * were on every captured video; is_ad only where the list carries it (`withAd`). `titleOptional` (off by default): the video may carry no video_title
 * at all - the 看后搜 list answered one so live on 2026-10-10, in a row of page 1 - and has the title null then; a title that is there must still be
 * text. Only the list that was seen so asks for it: the 视频明细 list (video-list) keeps the strict reading.
 */
export function videoOf(v, what, { withAd = false, titleOptional = false } = {}) {
    return {
        videoId: needId(v.video_id, what, 'video_id'),
        title: titleOptional ? maybeString(v, 'video_title', what) : needString(v, 'video_title', what),
        publishTime: epochSeconds(v.publish_time, what, 'publish_time'),
        publishTimestamp: needInteger(v, 'publish_time', what),
        duration: needNumber(v, 'duration', what),
        status: needInteger(v, 'video_status', what),
        statusName: nameOf(VIDEO_STATUS, v.video_status),
        isEcom: needBoolean(v, 'is_ecom', what),
        ...(withAd ? { isAd: needBoolean(v, 'is_ad', what) } : {}),
        author: authorOf(needObject(v, 'author', what), `${what} author`),
    };
}

/**
 * The product object of a row (cell_info.product.product): product_id, product_name and sale_price were on every captured instance. sale_price
 * is the platform's number, passed on as `salePrice` — its unit was not established for this cell (the market boards' formatter reads such a
 * number as fen; not compared here).
 */
export function productOf(p, what) {
    return { productId: needId(p.product_id, what, 'product_id'), name: needString(p, 'product_name', what), salePrice: needNumber(p, 'sale_price', what) };
}

/** A product entity without a price (the product ranks): product_id and product_name. */
export function productBrief(p, what) {
    return { productId: needId(p.product_id, what, 'product_id'), name: needString(p, 'product_name', what) };
}

