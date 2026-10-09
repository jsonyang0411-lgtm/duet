// `compass experience-rights`: the orders the 体验分 counts and the rights (权益) the current score earns — 罗盘 体验 › 体验分 (page /shop/ecology/experience-score; CP-12). Read
// only.
//
// Same request the page sends (captured 2026-09-28; the governance answers are not signed by the page): GET /governance/compass/getOrderOrRights
//   module_id 500229, page_id 20906, expVersion v10, needOrderInfo true, needRightsInfo true. Note the option is spelled expVersion here (camelCase) — the overview and trend requests
//   of `compass experience-score` spell it exp_version. Only these values have been seen sent, so no option is offered.
//
// Answer contract (seen 2026-09-28): { st: 0, code: 0, msg: "", data: { ecologyOrder, ecologyRights }, page: 0, size: 0, total: 0 } (the envelope's code the reader takes is `code`).
//   ecologyOrder: { orderCount, payOrderCount, abnormalOrderCount (whole numbers), statsBeginDate, statsEndDate ("YYYYMMDD"), abnormalOrderDetails: [{ reason (text), count }] } — inside
//   the capture the abnormal reasons' counts added up to abnormalOrderCount and the stats window began no later than it ended; payOrderCount was NOT below orderCount, so
//   the two are not in a part-of-whole relation (what each counts is not established beyond its name).
//   ecologyRights: { experienceScore (a whole number), scoreIntervals: [{ min, max }] (five contiguous score bands), rights: [{ name, darkIcon, lightIcon, hitIntervalDetail,
//   intervalDetails: [] }] } — three rights; every one had exactly two interval details, one of them with isHitting true and equal to hitIntervalDetail; an interval detail is
//   { title, shortDescription, description, minScore, maxScore, isHitting, isLight, nextLevelDescription } (all page copy except the flags and the scores). The icon URLs are not
//   projected. The score bands and rights are the platform's, and how the score maps onto them is the platform's business.
//
// Not seen: an answer without ecologyOrder or ecologyRights (the request asks for both), a right with several hits, an empty abnormal list. HTTP form: not yet checked.

import { READ_HELP, READ_OPTIONS, isObject, mismatch, needBoolean, needInteger, needObject, needString, runRead } from './analysis-common.mjs';
import { rowsField } from '../../read.mjs';

export const PATH = '/governance/compass/getOrderOrRights';
export const QUERY = Object.freeze({ module_id: '500229', page_id: '20906', expVersion: 'v10', needOrderInfo: 'true', needRightsInfo: 'true' });
const WHAT = '体验分订单与权益';

export const options = { ...READ_OPTIONS };

export const help = `dy compass experience-rights — 罗盘 体验分: the orders the experience score counts and the rights the score earns (read only)

${READ_HELP}
No window: the request carries the page's own module and version fields only (module_id 500229, page_id 20906, expVersion v10, both info flags true) — the only values seen sent. One
request per run.
Result:
  orders   { orderCount, payOrderCount, abnormalOrderCount, statsBegin, statsEnd (YYYY-MM-DD), abnormal: [{ reason, count }] } — the platform's counts under its own names; what each
           counts is not established beyond the names (in the capture payOrderCount was not below orderCount, and the abnormal counts added up to abnormalOrderCount)
  rights   { experienceScore, scoreIntervals: [{ min, max }], rights: [{ name, hit, intervals }] } — hit is the interval the score is in, intervals all of the right's intervals, each
           { title, shortDescription, description, minScore, maxScore, isHitting, isLight, nextLevelDescription } (the platform's own text)
Nothing here identifies the shop. An answer without either block is refused (SCHEMA_MISMATCH); an empty abnormal list is an empty list.
Not verified: the page's display, an empty abnormal list, several hits, the HTTP form.
`;

const day = (v, what, key) => {
    if (typeof v !== 'string' || !/^\d{8}$/.test(v)) throw mismatch(what, `"${key}" is not a YYYYMMDD day`);
    return `${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)}`;
};

function intervalOf(d, what) {
    return {
        title: needString(d, 'title', what), shortDescription: needString(d, 'shortDescription', what), description: needString(d, 'description', what),
        minScore: needInteger(d, 'minScore', what), maxScore: needInteger(d, 'maxScore', what), isHitting: needBoolean(d, 'isHitting', what), isLight: needBoolean(d, 'isLight', what),
        nextLevelDescription: needString(d, 'nextLevelDescription', what),
    };
}

/** The orders and rights of one answer, checked against the contract above. Exported for tests. */
export function ordersAndRights(json, what = WHAT) {
    const data = needObject(json, 'data', what);
    const o = needObject(data, 'ecologyOrder', what);
    const w = `${what} ecologyOrder`;
    const orders = {
        orderCount: needInteger(o, 'orderCount', w), payOrderCount: needInteger(o, 'payOrderCount', w), abnormalOrderCount: needInteger(o, 'abnormalOrderCount', w),
        statsBegin: day(o.statsBeginDate, w, 'statsBeginDate'), statsEnd: day(o.statsEndDate, w, 'statsEndDate'),
        abnormal: rowsField(o, 'abnormalOrderDetails', w).map((a, i) => {
            if (!isObject(a)) throw mismatch(w, `abnormalOrderDetails[${i}] is not an object`);
            return { reason: needString(a, 'reason', `${w} abnormalOrderDetails[${i}]`), count: needInteger(a, 'count', `${w} abnormalOrderDetails[${i}]`) };
        }),
    };
    const r = needObject(data, 'ecologyRights', what);
    const wr = `${what} ecologyRights`;
    const rights = {
        experienceScore: needInteger(r, 'experienceScore', wr),
        scoreIntervals: rowsField(r, 'scoreIntervals', wr).map((s, i) => {
            if (!isObject(s)) throw mismatch(wr, `scoreIntervals[${i}] is not an object`);
            return { min: needInteger(s, 'min', `${wr} scoreIntervals[${i}]`), max: needInteger(s, 'max', `${wr} scoreIntervals[${i}]`) };
        }),
        rights: rowsField(r, 'rights', wr).map((x, i) => {
            const wx = `${wr} rights[${i}]`;
            if (!isObject(x)) throw mismatch(wr, `rights[${i}] is not an object`);
            return {
                name: needString(x, 'name', wx), hit: intervalOf(needObject(x, 'hitIntervalDetail', wx), `${wx} hitIntervalDetail`),
                intervals: rowsField(x, 'intervalDetails', wx).map((d, k) => {
                    if (!isObject(d)) throw mismatch(wx, `intervalDetails[${k}] is not an object`);
                    return intervalOf(d, `${wx} intervalDetails[${k}]`);
                }),
            };
        }),
    };
    return { orders, rights };
}

export function run(opts, ctx) {
    return runRead(opts, ctx, {
        command: 'experience-rights', label: WHAT, path: PATH, window: null, query: () => QUERY,
        read: (json) => ordersAndRights(json),
    });
}
