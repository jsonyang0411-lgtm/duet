// `buyin data-advertising`: the two 数据 pages of the 选品广场 data square that `buyin data-selection` does not read — 投流数据 (/dashboard/data-square/advertising)
// and 双佣金数据 (/dashboard/data-square/advertising-double): each page's 经营现状 cards and the daily trend the page draws under them (function BY-13: the data
// views not yet covered).
//
// EVIDENCE GRADE B FOR ALL OF IT: the requests and the way the page reads their answers are what the page's OWN front-end code does (chunk 231 of the bundle store, read
// offline on 2026-10-08); neither page was opened while a capture ran, so no request and no answer of them has ever been seen. Every CITE line is a slice of the bundle
// store (file, offset within 400 characters, at most 300 characters).
//
// THE PAGES: one data-square component serves selection, daren, advertising-double and advertising, told apart by the address; the square client's endpoints of the two:
// CITE 231_1200a022ad.js @28129 var g=()=>location.href.includes("data-square/selection")?m.Selection:location.href.includes("data-square/daren")?m.Daren:location.href.includes("data-square/advertising-double")?m.AdvertisingDouble:location.href.includes("data-square/advertising")?m.Advertising:m.Unknown,x=()=>{var{subTab:e}=(0,d.Z
// CITE configs_api_6955da4a9a.js @387830 GetFlowDataOverview(e,t){let r=(0,o.Xl)(e),a=`${this.uriPrefix}/pc/api/flow/overview${r}`;return(0,i.Ro)(a,{method:o.UD,headers:o.A},t)}GetFlowDataTrend(e,t){let r=(0,o.Xl)(e),a=`${this.uriPrefix}/pc/api/flow/trend${r}`;return(0,i.Ro)(a,{method:o.UD,headers:o.A},t)}GetFlowContentList(e,t){let r=(0,o
// CITE configs_api_6955da4a9a.js @388831 GetDoubleCosOverview(e,t){let r=(0,o.Xl)(e),a=`${this.uriPrefix}/pc/api/double_cos/overview${r}`;return(0,i.Ro)(a,{method:o.UD,headers:o.A},t)}GetDoubleCosDataTrend(e,t){let r=(0,o.Xl)(e),a=`${this.uriPrefix}/pc/api/double_cos/trend${r}`;return(0,i.Ro)(a,{method:o.UD,headers:o.A},t)}GetDoubleCosCont
// THE WINDOW (time_range, the TimeRange enum Day_0 0 / Day_1 1 / Day_7 2 / Day_30 3 / Day_90 4): the page starts with the address's time_range or Day_7, and its switch
// offers 昨日 / 近7天 / 近30天 on 投流数据 (list KR) and 今日 / 昨日 / 近7天 / 近30天 on 双佣金数据 (list uq):
// CITE smallShop_14614dd942.js @3408496 let i={Day_0:0,Day_1:1,Day_7:2,Day_30:3,Day_90:4},o={Default
// CITE 231_1200a022ad.js @28500 b=()=>{var{time_range:e}=(0,d.ZP)();if(null!=e){var t=Number(e);if(!isNaN(t)){if(0===t)return u.TimeRange.Day_0;if(1===t)return u.TimeRange.Day_1;if(2===t)return u.TimeRange.Day_7;if(3===t)return u.TimeRange.Day_30;if(4===t)return u.TimeRange.Day_90}}return u.TimeRange.Day_7},_=(0,o.createStoreWitho
// CITE 231_1200a022ad.js @14947 u=(0,r.useMemo)(()=>s===w.bY.Advertising?_.KR:s===w.bY.AdvertisingDouble?_.uq:s===w.bY.Selection&&d===w.zn.Food?_.W7:_.Ty,[s,d]);return(0,l.jsx)(D.Z,{"data-btm":"c47581",type:"expo","data-react-compon
// CITE 231_1200a022ad.js @24067 a.d(t,{$7:function(){return h},GA:function(){return l},KR:function(){return s},TT:function(){return u},Ty:function(){return o},W7:function(){return c},fy:function(){return m},oR:function(){return r},s5:function(){return v},uq:func
// CITE 231_1200a022ad.js @24951 s=[{label:"\u6628\u65E5",value:i.TimeRange.Day_1},{label:"\u8FD17\u5929",value:i.TimeRange.Day_7},{label:"\u8FD130\u5929",value:i.TimeRange.Day_30}],d=[{label:"\u4ECA\u65E5",value:i.TimeRange.Day_0},{label:"\u6628\u65E5",value:i.TimeRange.Day_1},{label:"\u8FD17\u5929",value:i.TimeRange.Day_7},{label
//
// REQUEST 1, THE CARDS: GET <page>/overview?time_range=<n> whenever the window changes; the answer's `data` is a list of { item_info, type }, each drawn as a card from
// item_info's name, value, unit, change (with rise), overstep, hover and other_text, and the entry's type:
// CITE 231_1200a022ad.js @11240 (0,r.useEffect)(()=>{V()},[F,O]);var W=()=>{var e,t,a,n,i,l=
// CITE 231_1200a022ad.js @31049 s===m.Advertising?c.buyin_plan_api_serviceClient.GetFlowDataOverview({time_range:n}).then(t=>{if(null==t?void 0:t.data){var a={items:t.data.map(e=>(0,r._)((0,l._)({},e.item_info),{type:e.type}))};e.setState({cooperationData:a})}}):s===m.AdvertisingDouble?c.buyin_plan_api_serviceClient.GetDoubleCosOv
// CITE 231_1200a022ad.js @13874 Y.map(e=>{var{name:t,value:a,overstep:n,rise:i,hover:r,change:o,type:s=0,unit:c,other_text:u}=e;return(0,l.jsx)(h.Z,{span:4,children:(0,l.jsx)("div",{"data-btm":"d33640",onClick:()=>C.Z.sendEvent("buy
// REQUEST 2, THE TREND: the page's 查看数据趋势 switch starts ON, so once the cards are there the page asks <page>/trend?time_range=<n>&trend_types=<a,b> for the first two
// cards' types (0 and 1 when a card or its type is missing); a reader ticks at most two cards (a third pushes the oldest out). The answer's `data` is the list of lines,
// or an object holding them as `lines`; a line is { trend_type, items: [{ time, num }] }, named after the card of its type:
// CITE 231_1200a022ad.js @10431 L=e=>{var t,a,{title:s="\u7ECF\u8425\u73B0\u72B6"}=e,[d,c]=(0,r.useState)(!0),[m,x]=(0,r.useState)([]),[_,D]=(0,r.useSta
// CITE 231_1200a022ad.js @11435 I.current=r,l&&x([null!==(n=null==l?void 0:null===(t=l[0])||void 0===t?void 0:t.type)&&void 0!==n?n:0,null!==(i=null==l?void 0:null===(a=l[1])||void 0===a?void 0:a.type)&&void 0!==i?i:1])};(0,r.useEff
// CITE 231_1200a022ad.js @11676 if(!d){x([]),k(!1),L(!1);return}d&&0===m.length&&(L(!0),k(!0),W())},[d]),(0,r.useEffect)(()=>{if(m.length){var e;P(!0),(
// CITE 231_1200a022ad.js @11795 (e=U===w.bY.Advertising?j.buyin_plan_api_serviceClient.GetFlowDataTrend({time_range:F,trend_types:null==m?void 0:m.join(",")}):U===w.bY.AdvertisingDouble?j.buyin_plan_api_serviceClient.GetDoubleCosDataTrend({time_range:F,trend_types:null==m?void 0:m.join(",")}):j.buyin_plan_api_serviceClient.GetTren
// CITE 231_1200a022ad.js @12191 .then(e=>{var{data:t}=e,a={},l=[],r=Array.isArray(t)?t:null==t?void 0:t.lines;null==r||r.forEach(e=>{var t,r,o;l.push(null===(t=I.current)||void 0===t?void 0:t[null!==(o=e.trend_type)&&void 0!==o?o:0]),null==e||null===(r=e.items)||void 0===r||r.forEach(t=>{var l,r,o,{time:s,num:d}=t,c=null!==(r=a[nu
// CITE 231_1200a022ad.js @12741 var $=(e,t)=>{if(!(1===m.length&&m.includes(t))){if(!e&&m.includes(t)){x(m.filter(e=>e!==t));return}e&&(m.push(t),(null==m?void 0:m.length)>2&&m.shift(),x(m.concat()))}};return(0,l.jsx)("div",{"data-btm":"c73599","data-btm-config"
//
// THE CONTRACT (the rule of this module's other 数据 cards, data-common.mjs): the cards' `data` must be a list; every entry an object whose item_info is an object with a
// text name and a value (a text or a number) and whose type is a whole number. The trend's `data` must be a list, or an object holding a `lines` list; every line an
// object with a whole-number trend_type and an `items` list of { time (a text), num (a text or a number) }. Anything else is SCHEMA_MISMATCH — never an empty page.
// Values are the platform's display texts, passed on as sent. A page that answers no card asks the trend for the types 0 and 1, as the page itself would.
//
// The pages' content lists (`/pc/api/flow/contentList`, `/pc/api/double_cos/contentList`) are in the client only — no page code of them is in the store — and are not
// read. HTTP: the 数据 pages' summaries of the same backend (/pc/api/operation/*) answered an unsigned request over HTTP (2026-09-29, once each); these endpoints were not
// tried: an empty 200 is reported as SCHEMA_MISMATCH, never as an empty page.

import { usageError } from '../../errors.mjs';
import { readJson, objectField, rowsField } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { checkRows, isShown, isText, mismatch, sent, trendItems } from './data-common.mjs';
import { choice } from './finance-common.mjs';

/** The two pages: the endpoints' prefix, the page's address and name, and the windows its switch offers. */
export const PAGES = Object.freeze({
    flow: { prefix: '/pc/api/flow', path: '/dashboard/data-square/advertising', label: '投流数据', windows: ['yesterday', '7d', '30d'] },
    double: { prefix: '/pc/api/double_cos', path: '/dashboard/data-square/advertising-double', label: '双佣金数据', windows: ['today', 'yesterday', '7d', '30d'] },
});
/** The window words and their time_range (the page's TimeRange enum). */
export const WINDOWS = Object.freeze({ today: '0', yesterday: '1', '7d': '2', '30d': '3' });
export const WINDOW_LABELS = Object.freeze({ today: '今日', yesterday: '昨日', '7d': '近7天', '30d': '近30天' });

export const options = {
    page: { type: 'string' }, window: { type: 'string' }, 'trend-types': { type: 'string' }, 'no-trend': { type: 'boolean' }, raw: { type: 'boolean' },
    ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy buyin data-advertising — 数据: the 投流数据 or 双佣金数据 page's cards and their daily trend (read only)

  --page <p>           flow (default: 投流数据, /dashboard/data-square/advertising) | double (双佣金数据, /dashboard/data-square/advertising-double)
  --window <w>         7d (default, as the page starts) | yesterday | 30d — and today on the double page only (each page's own switch)
  --trend-types <a,b>  the cards (their type numbers) whose trend to draw: one or two (default: the first two cards, as the page does)
  --no-trend           the cards only (one request instead of two)
  --raw                return the platform's whole answers instead of the projection
  --no-open            do not open a background tab when no 百应 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Result: cards (the page's 经营现状: type, name, value, unit, change, rise, overstep, hover, otherText — display texts as sent) and trends (per line:
trendType, the name of its card, items with time YYYYMMDD, date and num), and the trend types asked. A card without a whole-number type, a name or a
value, a line without a whole-number trend_type or its items, or an answer without its list is SCHEMA_MISMATCH.
EVIDENCE: grade B — the requests and the reading are the page's own code; neither page was ever captured and no answer has been seen. Not verified: everything
about a real answer, whether the shop has these pages at all, the windows, and the HTTP form (an empty 200 is reported as SCHEMA_MISMATCH).
`;

/** One card as reported: item_info's fields and the entry's type. */
function cardOf(entry) {
    const it = entry.item_info;
    return {
        type: entry.type, name: it.name, value: it.value, unit: sent(it.unit), change: sent(it.change), rise: typeof it.rise === 'boolean' ? it.rise : null,
        overstep: sent(it.overstep), hover: sent(it.hover), otherText: sent(it.other_text),
    };
}

/** The cards of an overview answer: data, a list of { item_info: { name, value, … }, type }. */
export function cardsOf(json, what) {
    const entries = checkRows(rowsField(json, 'data', what), 'data', what, (e) => {
        if (!e.item_info || typeof e.item_info !== 'object' || Array.isArray(e.item_info)) return 'has no "item_info" object';
        if (!Number.isInteger(e.type)) return 'has no integer "type"';
        if (!isText(e.item_info.name)) return 'has no "item_info.name"';
        if (!isShown(e.item_info.value)) return 'has no "item_info.value"';
        return null;
    });
    return entries.map(cardOf);
}

/** The lines of a trend answer: data, a list of lines or an object holding them as `lines`; each named after the card of its type (null when no card has it). */
export function trendsOf(json, what, cards) {
    const data = json?.data;
    const lines = Array.isArray(data) ? rowsField(json, 'data', what) : rowsField(objectField(json, 'data', what), 'lines', what);
    const where = Array.isArray(data) ? 'data' : 'data.lines';
    return checkRows(lines, where, what, (l) => (!Number.isInteger(l.trend_type) ? 'has no integer "trend_type"' : !Array.isArray(l.items) ? 'has no "items" list' : null))
        .map((l, i) => ({
            trendType: l.trend_type, name: cards.find((c) => c.type === l.trend_type)?.name ?? null, items: trendItems(l.items, what, `${where}[${i}].items`),
        }));
}

/** --trend-types: one or two whole numbers, distinct; undefined when not given. */
function trendTypesOption(opts) {
    const raw = opts['trend-types'];
    if (raw === undefined) return undefined;
    const parts = String(raw).split(',');
    if (parts.length > 2 || !parts.every((p) => /^\d{1,9}$/.test(p)) || new Set(parts).size !== parts.length) {
        throw usageError('--trend-types takes one or two card type numbers, comma separated (the page draws at most two)');
    }
    return parts.map(Number);
}

export async function run(opts, ctx) {
    const site = SITES.buyin;
    // --- usage checks: everything is decided before any transport exists ---
    const pageName = choice(opts, 'page', PAGES, 'flow');
    const page = PAGES[pageName];
    const window = choice(opts, 'window', WINDOWS, '7d');
    if (!page.windows.includes(window)) throw usageError(`--window ${window} is not offered by the ${page.label} page (its switch: ${page.windows.join(', ')})`);
    const asked = trendTypesOption(opts);
    if (opts['no-trend'] && asked !== undefined) throw usageError('give --trend-types or --no-trend, not both');
    const timeRange = WINDOWS[window];
    const t = await makeTransport(site, opts, ctx);
    try {
        const what = `${page.label} 经营现状`;
        const overview = await readJson(t, site, buildRequest({ site, path: `${page.prefix}/overview`, query: { time_range: timeRange } }), { what });
        const cards = cardsOf(overview, what); // checked whether or not --raw
        let trendTypes = null;
        let trend = null;
        let trends = null;
        if (!opts['no-trend']) {
            // the page's own choice: the first two cards' types, 0 and 1 where a card is missing
            trendTypes = asked ?? [cards[0]?.type ?? 0, cards[1]?.type ?? 1];
            const trendWhat = `${page.label} 数据趋势`;
            trend = await readJson(t, site, buildRequest({ site, path: `${page.prefix}/trend`, query: { time_range: timeRange, trend_types: trendTypes.join(',') } }), { what: trendWhat });
            trends = trendsOf(trend, trendWhat, cards);
        }
        return {
            result: {
                site: site.id, command: 'data-advertising', page: { name: pageName, path: page.path, label: page.label },
                window: { name: window, timeRange: Number(timeRange), label: WINDOW_LABELS[window] }, trendTypes, requests: opts['no-trend'] ? 1 : 2,
                evidence: 'B (page code only; neither page was ever captured)',
                ...(opts.raw ? { overview, trend } : { cards, trends }),
            },
        };
    } finally {
        t.close();
    }
}
