// Shared pieces of the 百应 数据 › 财务 detail reads `buyin settle-refunds`, `buyin service-fees` and `buyin distribution-orders` (function BY-14): the page's
// structure, its windows, the row checks and the projections those three share. This file is a helper module, not a command: it has no `run` and is not
// registered in SITE_COMMANDS. Nothing here talks to a platform.
//
// EVIDENCE GRADE B FOR ALL OF IT: the requests and the way the page reads their answers are what the page's OWN front-end code does, read offline in the local
// bundle store on 2026-10-08. NONE of these three endpoints has been captured on the wire (the captured financial page showed its default 订单明细 list only:
// `buyin data-financial-orders`), so no answer, no row and no field of them has ever been seen. Every CITE line is a slice of the bundle store (file, offset within
// 400 characters, at most 300 characters).
//
// THE PAGE (/dashboard/data/financial/list, 财务数据): three page types — ORDER 1 (订单明细), SERVICE 2 (服务费), DISTRI 3 (分销订单) — and in each up to three tabs — ALL 1
// (全部订单), DISTRI 2 (分次结算订单), REFUND 3 (结算后退款订单); the 分销订单 page has the first two tabs only. A tab ALL / DISTRI is query_order_type 0 / 1:
// CITE 887_8c5cac7f70.js @51134 var i={ORDER:1,SERVICE:2,DISTRI:3},o={ALL:1,DISTRI:2,REFUND:3},l=new class e{constructor(){r(this,"pageType",i.ORDER),r(
// CITE 887_8c5cac7f70.js @48588 u=[{label:"\u5168\u90E8\u8BA2\u5355",value:s.eH.ALL},{label:"\u5206\u6B21\u7ED3\u7B97\u8BA2\u5355",value:s.eH.DISTRI},{label:"\u7ED3\u7B97\u540E\u9000\u6B3E\u8BA2\u5355",value:s.eH.REFUND}];return e===s.DZ.DISTRI&&(u=u.slice(0,2)),(0,a.jsxs)("div",{className:d.Z.tab,children:[(0,a.jsx)(i.ZP.Group,{o
// CITE 887_8c5cac7f70.js @40435 f={[s.eH.ALL]:p.td.ALL,[s.eH.DISTRI]:p.td.MULTI_SETTLE},b=(0,d.Pi)(()=>{var{pageType:e,tabType:t}=s.ZP,n=String(t),d=(0,c.Z)(f[t]),p=(0,u.Z)(f[t]),b={exportJumpUrl:h.p,emptyTable:(0,i.jsx)(_.Z,{}),pag
// CITE 2123_320b9fffe0.js @31902 var d=((t={})[t.ALL=0]="ALL",t[t.MULTI_SETTLE=1]="MULTI_SETTLE",t)},241782:function(e,n,i){"use stri
//
// The pages' GET helper is axios with `params`: a value that is undefined is left out, an empty text is sent as `key=`. Each command's header has its own request,
// window and columns.

import { usageError } from '../../errors.mjs';
import { dateOption, rowsField } from '../../read.mjs';
import { checkPlanRows } from './plans-common.mjs';
import { isoTime, mismatch, sent, shiftDay } from './data-common.mjs';

/** The page the three reads belong to. */
export const FINANCE_PAGE = '/dashboard/data/financial/list';

/** query_order_type of the two list tabs (the page's td enum). */
export const TABS = Object.freeze({ all: '0', 'multi-settle': '1' });
export const TAB_LABELS = Object.freeze({ all: '全部订单', 'multi-settle': '分次结算订单' });

/** The window's two ends as the pages format them: "YYYY-MM-DD HH:mm:ss". */
export const dayStart = (day) => `${day} 00:00:00`;
export const dayEnd = (day) => `${day} 23:59:59`;

/** Whole days from `a` to `b` (both "YYYY-MM-DD"; calendar arithmetic, no clock). */
export const daysBetween = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400e3);

/**
 * The same calendar day a year before `day` ("YYYY-MM-DD"), the way the pages' date library subtracts a year: 29 February becomes 28 February. (365 days back is
 * one day short of that whenever the year in between holds a 29 February.)
 */
export function yearBefore(day) {
    const [y, m, d] = day.split('-').map(Number);
    const lastDay = new Date(Date.UTC(y - 1, m, 0)).getUTCDate(); // the length of that month a year earlier
    return `${String(y - 1).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(Math.min(d, lastDay)).padStart(2, '0')}`;
}

/**
 * A window of Beijing days: --end (default `today`) and --start (default `days` before --end). A start after the end is a usage error, and so is a window longer than
 * `maxDays` calendar days (both ends counted) or a start earlier than `earliest` — the page's own limits where it has them.
 */
export function dayWindow(opts, { today, days = 7, maxDays = null, earliest = null }) {
    const end = dateOption(opts, 'end', today);
    const start = dateOption(opts, 'start', shiftDay(end, -days));
    if (start > end) throw usageError('--start is after --end');
    if (maxDays !== null && daysBetween(start, end) + 1 > maxDays) {
        throw usageError(`the window is ${daysBetween(start, end) + 1} days; the page allows at most ${maxDays} (日期范围最多支持 ${maxDays} 天)`);
    }
    if (earliest !== null && start < earliest) throw usageError(`--start ${start} is earlier than the page allows (${earliest}: dates more than a year back cannot be picked)`);
    return { start, end };
}

/** One choice of a fixed list: the option's value, its default, or a usage error naming the allowed words — before any request. */
export function choice(opts, name, table, fallback) {
    const v = opts[name] ?? fallback;
    if (typeof v !== 'string' || !Object.hasOwn(table, v)) throw usageError(`--${name} must be one of ${Object.keys(table).join(', ')} (got "${String(v).slice(0, 40)}")`);
    return v;
}

/** An id the page's ID boxes take: digits, no sign, no spaces (an order id, a product id). */
export function idFilter(opts, name) {
    const v = opts[name];
    if (v === undefined) return undefined;
    if (typeof v !== 'string' || !/^\d{1,32}$/.test(v)) throw usageError(`--${name} must be an id (digits only)`);
    return v;
}

const kindOf = (v) => (v === undefined ? 'missing' : v === null ? 'null' : Array.isArray(v) ? 'a list' : typeof v === 'object' ? 'an object' : `a ${typeof v}`);

/**
 * A column the page COMPUTES with (it divides an amount by 100, or a rate): a finite number, a text the page's Number() turns into one, an empty text, or null.
 * Anything else — an object, a list, true / false, a word — is a changed answer: the page would show NaN.
 */
export const isComputable = (v) => v === null || v === '' || (typeof v === 'number' && Number.isFinite(v)) || (typeof v === 'string' && /^\s*-?\d+(\.\d+)?\s*$/.test(v));

/**
 * The rows of one answer, checked against the page's own reading before anything is projected or returned (--raw included): `list` is the row list; every row an
 * object with something in it and no whole number above 2^53 (plans-common.mjs checkPlanRows); `order_id` a non-empty text of digits or an exact number; every key of
 * `computed` present, each a computable value (see isComputable); every key of `texts` present and a text. The rule for what is required: the row's id and every column
 * the page computes with or calls a text method on — a row without one of them would show NaN or break the page's own table; every other column the page reads
 * null-safely and is optional here (null in the projection when absent).
 */
export function checkFinanceRows(list, field, what, { computed = [], texts = [] } = {}) {
    checkPlanRows(list, field, what);
    list.forEach((row, i) => {
        const id = row.order_id;
        if (!((typeof id === 'string' && /^\d{1,32}$/.test(id)) || (Number.isSafeInteger(id) && id > 0))) {
            throw mismatch(what, `row ${i} of "${field}" has "order_id" as ${kindOf(id)}${typeof id === 'string' ? ' that is not an id' : ''}, not an order id`);
        }
        for (const key of computed) {
            if (!Object.hasOwn(row, key)) throw mismatch(what, `row ${i} of "${field}" has no "${key}" (a column the page computes with)`);
            if (!isComputable(row[key])) throw mismatch(what, `row ${i} of "${field}" has "${key}" as ${kindOf(row[key])}, not a number the page can compute with`);
        }
        for (const key of texts) {
            if (typeof row[key] !== 'string') throw mismatch(what, `row ${i} of "${field}" has "${key}" as ${kindOf(row[key])}, not a text (the page calls a text method on it)`);
        }
    });
    return list;
}

/** The row list at `field` of `obj`, checked by checkFinanceRows. */
export function financeRows(obj, field, what, needs) {
    return checkFinanceRows(rowsField(obj, field, what), field, what, needs);
}

/** The order id as text (an exact number is written as its digits). */
export const orderIdText = (v) => String(v);

/** A time the platform sends ("YYYY-MM-DD HH:mm:ss", or "-" / "" when not yet): as sent with dashes, null for "not yet" (data-common.mjs isoTime). */
export const timeOf = (v) => isoTime(v ?? null);

/** A true / false the platform sends, or null (a 0 / 1 the page reads as a flag stays the number it is). */
export const flagOf = (v) => sent(v);
