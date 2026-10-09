// `buyin home-overview`: the 看数据 card of the 百应 merchant home page (/dashboard) — the shop's 精选联盟 results for yesterday, the last 7 days or the last 30 days: eight
// metric cards with the change against the period before, and the daily trend of the alliance deal amount and order count (function BY-13: the windows the 数据 pages'
// commands do not offer — `buyin data-operating` reads the 数据 › 经营 page's 近7天 only).
//
// THE REQUEST: GET /api/frontpage/getFrontPageOperatingData?time_range=<n>. The card sends the window its switch shows — 昨日 DAY 1, 近7天 WEEK 2 (the default), 近30天
// MONTH 3 — and sends it again whenever the switch changes; the home page's to-do bar asks time_range 2 for its double-commission count:
// CITE configs_api_6955da4a9a.js @377042 GetFrontPageOperatingData(e,t){let r=(0,o.Xl)(e),a=`${this.uriPrefix}/api/frontpage/getFrontPageOperatingData${r}`;return(0,i.Ro)(a,{method:o.UD,headers:o.A},t)}GetFrontPageProductInfo(e={},t){let r=`
// CITE 7587_28339b9ae6.js @678010 val:A.$p.DAY},{name:"\u8FD17\u5929",val:A.$p.WEEK},{name:"\u8FD130\u5929",val:A.$p.MONTH}],b=[{name:"\u52A8\u9500\u5546\u54C1\u6570"},{name:"\u5408\u4F5C\u8FBE\
// CITE 7587_28339b9ae6.js @680363 [N,v]=(0,a.useState)(A.$p.WEEK),[z,E]=(0,a.useState)(!1),Z=(0,a.useMemo)(()=>{va
// CITE 7973_1ca663c70f.js @31569 var d=((n={})[n.DAY=1]="DAY",n[n.WEEK=2]="WEEK",n[n.MONTH=3]="MONTH",n[n.NATURALDAY=4]="NATURALDAY",n[n.NATURALWEEK=5]="NATURALWEEK",n[n.NATURALMONTH=6]="NATURALMONTH",n);function c(){return(0,o.U2)("
// CITE 7587_28339b9ae6.js @809316 g.buyin_plan_api_serviceClient.GetFrontPageOperatingData({time_range:2}).then(e=>{var i,n;D((0,a._)((0,t._)({},R.current),{doubleCos:(null==e?void 0:null===(i=e.data)||void 0===i?void 0:i.double_cos_info)?(0,t._)({},null==e?void 0:null===(n=e.data)||void 0===n
// EVIDENCE: the request was captured twice on the home page (2026-09-28: query key time_range, HTTP 200, code 0, both answers non-empty) — grade A for the endpoint,
// the key and the answer's shape. The capture keeps names and shapes, not values: that both captured requests were time_range 2 is what the page's code says it
// sends by default (grade B), and the windows 1 and 3 are the switch's other two values (grade B: never captured).
//
// THE ANSWER (seen twice): { st, code, msg, data: { item_list: [8 × { name, value, unit, rise, change, hover, type }], trend_list: [2 × { name, trend_type, items:
// [7 × { time, num }] }], period: [2 texts], industry_zone_sale, industry_zone_status, double_cos_info: { today_pending_ad_cos_video_cnt,
// all_pending_ad_cos_video_cnt } }, total, extra }. It is the shape the 数据 pages' summaries have, and it is checked the same way (data-common.mjs summaryOf: a card
// needs an integer type, a name and a value; a trend line an integer trend_type and items of a time and a num; period exactly two texts) — anything else is
// SCHEMA_MISMATCH. The card reads the rest too:
// CITE 7587_28339b9ae6.js @681527 f.GetFrontPageOperatingData({time_range:N}).then(e=>{var{data:i}=e;h({dataList:((null==i?void 0:i.item_list)||[]).sort((e,i)=>{var n,o;return null!==(o=null==e?void 0:e.type)&&void 0!==o?o:0-(null!==(n=null==i?void 0:i.type)&&void 0!==n?n:0)}),chart:(null==i?void 0:i.trend_list)||[],period:(null==i?
// industry_zone_sale / industry_zone_status (the 食品精选专区 banner: status 1 「昨日食品精选专区爆单」, else 「近7日食品精选专区销量增长 +<sale>%」 when non-zero) and
// double_cos_gmv (the 双佣金 banner, a percentage; never in a captured answer) are passed on when present (a number, else SCHEMA_MISMATCH; absent: null);
// double_cos_info (the to-do bar's count of videos waiting for an ad double commission) likewise (an object of numbers).
// Values are the platform's display strings ("9,999.99", "-9.99%"), passed on as sent; a unit is only what the platform sends next to a value. The page labels the eight
// cards by position after a sort, but every card carries its own `name`, which is what this command reports.
//
// HTTP: the 数据 pages' summaries of the same backend answered an unsigned request over HTTP (2026-09-29, once each); this endpoint was not tried: an empty 200 is reported
// as SCHEMA_MISMATCH, never as no data.

import { readJson, objectField } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { mismatch, summaryOf } from './data-common.mjs';
import { choice } from './finance-common.mjs';

export const PATH = '/api/frontpage/getFrontPageOperatingData';
/** The card's switch (the page's time-range enum): 昨日 1, 近7天 2 (default), 近30天 3. */
export const WINDOWS = Object.freeze({ yesterday: '1', '7d': '2', '30d': '3' });
export const WINDOW_LABELS = Object.freeze({ yesterday: '昨日', '7d': '近7天', '30d': '近30天' });

export const options = { window: { type: 'string' }, raw: { type: 'boolean' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy buyin home-overview — the home page's 看数据 card: 精选联盟 results of yesterday, 7 or 30 days, with the change and the daily trend (read only)

  --window <w>         yesterday (昨日) | 7d (近7天, default: what the page shows first and the only one captured) | 30d (近30天)
  --raw                return the platform's whole answer instead of the projection
  --no-open            do not open a background tab when no 百应 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Result: period (the platform's own first and last day, as ISO dates and as sent), cards (eight: type, name, value, unit, change against the period before,
rise, hover — values are the platform's display strings, passed on as sent), trends (the daily lines of the alliance deal amount and order count: time
YYYYMMDD, date, num), industryZone { sale, status } (the 食品精选专区 banner), doubleCos (the to-do bar's counts of videos waiting for an ad double
commission) and doubleCosGmv (the 双佣金 banner; null unless sent). An answer whose cards, trend lines or period differ from the captured shape is
SCHEMA_MISMATCH. Evidence: the 7d answer was captured twice (non-empty); yesterday and 30d are the page's other two switch values, never captured. Not
verified: the other windows' answers, the meaning of each card beyond its own name, and the HTTP form (an empty 200 is reported as SCHEMA_MISMATCH).
`;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const kindOf = (v) => (v === undefined ? 'missing' : v === null ? 'null' : Array.isArray(v) ? 'a list' : typeof v === 'object' ? 'an object' : `a ${typeof v}`);

/** A number the answer may carry: the number, null when absent (or null), SCHEMA_MISMATCH when it is anything else. */
function optionalNumber(data, key, what) {
    const v = data[key];
    if (v === undefined || v === null) return null;
    if (typeof v !== 'number' || !Number.isFinite(v)) throw mismatch(what, `"data.${key}" is ${kindOf(v)}, not a number`);
    return v;
}

/** The to-do bar's counts: an object of numbers (as sent, camelCase keys), null when absent, SCHEMA_MISMATCH when it is anything else. */
function doubleCosOf(data, what) {
    const v = data.double_cos_info;
    if (v === undefined || v === null) return null;
    if (!isObject(v)) throw mismatch(what, `"data.double_cos_info" is ${kindOf(v)}, not an object`);
    const out = {};
    for (const [key, n] of Object.entries(v)) {
        if (typeof n !== 'number' || !Number.isFinite(n)) throw mismatch(what, `"data.double_cos_info.${key}" is ${kindOf(n)}, not a number`);
        out[key.replace(/_+([a-z0-9])/g, (_, c) => c.toUpperCase())] = n;
    }
    return out;
}

/** The answer as reported: summaryOf's period, cards and trends, and the banners' fields. */
export function overviewOf(json, what) {
    const summary = summaryOf(json, what);
    const data = objectField(json, 'data', what);
    return {
        ...summary,
        industryZone: { sale: optionalNumber(data, 'industry_zone_sale', what), status: optionalNumber(data, 'industry_zone_status', what) },
        doubleCos: doubleCosOf(data, what),
        doubleCosGmv: optionalNumber(data, 'double_cos_gmv', what),
    };
}

export async function run(opts, ctx) {
    const site = SITES.buyin;
    const window = choice(opts, 'window', WINDOWS, '7d');
    const t = await makeTransport(site, opts, ctx);
    try {
        const what = `看数据 ${window}`;
        const json = await readJson(t, site, buildRequest({ site, path: PATH, query: { time_range: WINDOWS[window] } }), { what });
        const overview = overviewOf(json, what); // checked whether or not --raw: a changed answer is never handed on as if it were the known one
        return {
            result: {
                site: site.id, command: 'home-overview', page: '/dashboard', window: { name: window, timeRange: Number(WINDOWS[window]), label: WINDOW_LABELS[window] },
                ...(opts.raw ? { response: json } : overview),
            },
        };
    } finally {
        t.close();
    }
}
