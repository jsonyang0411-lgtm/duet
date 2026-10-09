// What the 罗盘 短视频 (short-video) commands share (CP-05): the page's enumerations, the video / author / product entities of a row, and the
// scope table of the commands that read the same shape from the 概览 page and from the 账号分析 page.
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
    column, epochSeconds, metricCol, mismatch, needBoolean, needId, needInteger, needNumber, needObject, needString, numberCol, oneOf,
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
 * were on every captured video; is_ad only where the list carries it (`withAd`).
 */
export function videoOf(v, what, { withAd = false } = {}) {
    return {
        videoId: needId(v.video_id, what, 'video_id'),
        title: needString(v, 'video_title', what),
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

