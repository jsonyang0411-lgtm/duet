// `compass core-crowd`: the shop's CORE CROWD (核心人群) — how many people are at each stage from seeing a product to joining the fan group, what a visitor is worth, and what the
// crowd looks like (sex, age, hours, consumption level, provinces, category preferences) — 罗盘 人群 › 核心人群 (page /shop/core-users; CP-10). Read only. Aggregate figures of a
// crowd, never individual buyers. Two GETs the page makes (--part picks one).
//
// The requests, as the page sends them (captured 2026-09-28; both on the page /shop/core-users; the page's default view, nothing was selected):
//   overview  GET /business_api/shop/user_ans/core_crowd     pay_account_type all, fans_account_type official, index_selected product_show, date_type 23, begin_date, begin_date_format
//   features  GET /business_api/shop/crowd/analysis/feature  user_scope pay, user_type product_show, account_type all, date_type 23, begin_date
// Headers: `Agw-Js-Conv: str` (the captured requests of both endpoints carry it and no x-e2e-platform; analysis-common.mjs CONV_HEADERS says what it is).
// begin_date is a 10-digit number of epoch seconds at 00:00 UTC of the Beijing date of YESTERDAY (every captured request: divisible by 86400, the day before the capture day);
// begin_date_format (overview only) is the same instant written in +08:00 ("YYYY-MM-DDT08:00:00+08:00"; it equalled begin_date on all three captured requests). 23 is the code of
// "近30天" on the other 罗盘 pages (common.mjs WINDOWS); what it does together with ONE begin_date on these two endpoints (the 30 days ending there? the 30 days after?) is NOT
// established: the page's request is copied and its meaning is not claimed. The words all / official / product_show / pay are the page's default selections; no other value has been
// seen sent, so no option offers one.
//
// Answers seen (2026-09-28): { st: 0, msg: "", data } — no other code. Units are STRINGS here (price, number, ratio): the front end's own enums pair them with the numeric codes
//   (string 1, time 2, price 3, ratio 4, number 5, nan 6; the bundles' `d.PRICE="price"` next to `_[_.PRICE=3]`), so "price" is the same fen as unit 3 elsewhere in 罗盘.
//   core_crowd data: { index_selected: ["product_show"] (the request's stage, echoed), data_head: [9 × { index_name, index_display (the page's text), value { value, unit "number" },
//     change_value { value, unit "number" }, index_tip }], data: { uv_value { value, unit "price" }, order_ratio { value (a fraction), unit "ratio" }, trend { unit: { product_show:
//     "number" }, value: [{ x "MM/DD", y: { product_show: n } }] } (5 points, consecutive ascending days), feature_overview: [{ icon, category, name, rate { value, unit "ratio" } }]
//     (4 entries, icon empty), flow_data { index_name, index_display, flow_num_list: [{ index_name, index_display, flow_num, flow_dir }] } } } — the nine heads are the crowd stages by
//     their platform names (product_show, product_click, first_pay, repay, touch, interest, new, loyal, fans_group); what each stage counts is the page's own definition (index_tip)
//     and is not established here. flow_dir was -1 on all three entries (what a direction of -1 means is not established).
//   feature data: { feature_overview: [5 × { icon, category, name, rate { value, unit "ratio" } }], sex_dis [{ name, value }], age_dis, time_dis (24 hourly entries "HH:00"), consumer_dis,
//     province_dis [{ name, value, amount }], category_prefer, first_prefer } — in every distribution the values were fractions between 0 and 1 and summed to 1; the sum is not
//     asserted (a list cut to its top entries would not sum to 1), the range is.
//
// Not seen: an empty distribution, another stage, account type or date type, a crowd too small for the platform to show. HTTP form: not yet checked.

import { usageError } from '../../errors.mjs';
import { readJson, rowsField } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import {
    CONV_HEADERS, READ_HELP, READ_OPTIONS, beijingDate, isObject, mismatch, needInteger, needNumber, needObject, needString, stringFigure, stringUnit,
} from './analysis-common.mjs';
import { todayOf } from './common.mjs';

export const PATHS = Object.freeze({ overview: '/business_api/shop/user_ans/core_crowd', features: '/business_api/shop/crowd/analysis/feature' });
const PARTS = Object.freeze({ overview: 'overview', features: 'features' });
const LABELS = Object.freeze({ overview: '罗盘核心人群概览', features: '罗盘核心人群画像' });
/** The stage the page selects by default (index_selected of the overview, user_type of the features). */
export const STAGE = 'product_show';

export const options = { part: { type: 'string' }, ...READ_OPTIONS };

export const help = `dy compass core-crowd — 罗盘 核心人群: the crowd's stages, what a visitor is worth and the crowd's profile (read only)

Aggregate figures of the crowd, never individual buyers.
  --part <p>           read only one of the two: overview | features (default: both, two requests)
${READ_HELP}
The requests are the page's default view (all accounts, the stage product_show, date_type 23 and begin_date = yesterday as the page sends it); what date_type 23 with one begin_date
covers is not established, and no other selection has been seen sent, so none is offered.
Result (only the parts read):
  begin     { date (the Beijing date sent as begin_date, yesterday), timestamp (the epoch seconds sent) }
  overview  { heads: [{ indicator, label, value { value, unit, unitCode }, change { value, unit, unitCode }, tip }] (nine crowd stages by their platform names; label and tip are the
              page's own text), uvValue { value, unit, unitCode } (fen), orderRatio (a fraction), trend { unit: { <indicator>: { unit, unitCode } }, points: [{ label (MM/DD), values }] },
              features: [{ category, name, rate }], flow { indicator, label, stages: [{ indicator, label, count, direction }] } }
  features  { features: [{ category, name, rate }], sex, age, time, consumer, categoryPrefer, firstPrefer ([{ name, share }]), province ([{ name, share, amount }]) } — a share is a
              fraction between 0 and 1 (they summed to 1 in the capture; the sum is not asserted)
Units: the platform's strings price / number / ratio, named fen / count / ratio (price = 分, the page shows 元 = / 100). Not compared with the page's display.
Not verified: the page's display, the meaning of begin_date with date_type 23, empty distributions, other selections, the HTTP form.
`;

/** The Beijing date of yesterday for a run's clock, as the page's begin_date: the date, epoch seconds at 00:00 UTC of that date, and the same instant in +08:00. */
export function crowdBegin(ctx) {
    const date = beijingDate(-1, Date.parse(`${todayOf(ctx)}T12:00:00+08:00`));
    return { date, seconds: Date.parse(`${date}T00:00:00Z`) / 1000, format: `${date}T08:00:00+08:00` };
}

function featureList(d, what) {
    return rowsField(d, 'feature_overview', what).map((f, i) => {
        const w = `${what} feature_overview[${i}]`;
        if (!isObject(f)) throw mismatch(what, `feature_overview[${i}] is not an object`);
        return { category: needString(f, 'category', w), name: needString(f, 'name', w), rate: stringFigure(f.rate, `${w} rate`, 'ratio').value };
    });
}

/** The core_crowd answer, checked against the contract above. Exported for tests. */
export function crowdOverview(json, what = LABELS.overview) {
    const data = needObject(json, 'data', what);
    if (!Array.isArray(data.index_selected) || data.index_selected.length !== 1 || data.index_selected[0] !== STAGE) {
        throw mismatch(what, `"index_selected" does not echo the requested stage "${STAGE}"`);
    }
    const heads = rowsField(data, 'data_head', what).map((h, i) => {
        const w = `${what} data_head[${i}]`;
        if (!isObject(h)) throw mismatch(what, `data_head[${i}] is not an object`);
        return {
            indicator: needString(h, 'index_name', w), label: needString(h, 'index_display', w), value: stringFigure(h.value, `${w} value`), change: stringFigure(h.change_value, `${w} change_value`),
            tip: needString(h, 'index_tip', w),
        };
    });
    if (heads.length === 0) throw mismatch(what, '"data_head" lists no stage (an empty crowd card is not "no data")');
    const names = heads.map((h) => h.indicator);
    if (new Set(names).size !== names.length) throw mismatch(what, '"data_head" lists a stage twice');
    const d = needObject(data, 'data', what);
    const trend = needObject(d, 'trend', what);
    const units = needObject(trend, 'unit', `${what} trend`);
    const points = rowsField(trend, 'value', `${what} trend`).map((p, i) => {
        const w = `${what} trend point ${i}`;
        if (!isObject(p) || typeof p.x !== 'string' || !/^\d{2}\/\d{2}$/.test(p.x)) throw mismatch(w, 'has no MM/DD label');
        const y = needObject(p, 'y', w);
        for (const [k, v] of Object.entries(y)) {
            if (!Object.hasOwn(units, k)) throw mismatch(w, `y.${k} has no unit in "trend.unit"`);
            if (typeof v !== 'number' || !Number.isFinite(v)) throw mismatch(w, `y.${k} is not a number`);
        }
        return { label: p.x, values: { ...y } };
    });
    if (new Set(points.map((p) => p.label)).size !== points.length) throw mismatch(what, '"trend" has two points with one label');
    const flow = needObject(d, 'flow_data', what);
    return {
        heads,
        uvValue: stringFigure(d.uv_value, `${what} uv_value`, 'price'),
        orderRatio: stringFigure(d.order_ratio, `${what} order_ratio`, 'ratio').value,
        trend: { unit: Object.fromEntries(Object.entries(units).map(([k, u]) => [k, stringUnit(u, `${what} trend unit ${k}`)])), points },
        features: featureList(d, what),
        flow: {
            indicator: needString(flow, 'index_name', `${what} flow_data`), label: needString(flow, 'index_display', `${what} flow_data`),
            stages: rowsField(flow, 'flow_num_list', `${what} flow_data`).map((s, i) => {
                const w = `${what} flow_data[${i}]`;
                if (!isObject(s)) throw mismatch(what, `flow_num_list[${i}] is not an object`);
                return { indicator: needString(s, 'index_name', w), label: needString(s, 'index_display', w), count: needNumber(s, 'flow_num', w), direction: needInteger(s, 'flow_dir', w) };
            }),
        },
    };
}

function distribution(d, key, what, { amount = false } = {}) {
    const list = rowsField(d, key, what).map((x, i) => {
        const w = `${what} ${key}[${i}]`;
        if (!isObject(x)) throw mismatch(what, `${key}[${i}] is not an object`);
        const share = needNumber(x, 'value', w);
        if (share < 0 || share > 1) throw mismatch(w, 'a share is not a fraction between 0 and 1');
        return { name: needString(x, 'name', w), share, ...(amount ? { amount: needInteger(x, 'amount', w) } : {}) };
    });
    if (new Set(list.map((x) => x.name)).size !== list.length) throw mismatch(what, `"${key}" lists a name twice`);
    return list;
}

/** The crowd/analysis/feature answer, checked against the contract above. Exported for tests. */
export function crowdFeatures(json, what = LABELS.features) {
    const d = needObject(json, 'data', what);
    return {
        features: featureList(d, what),
        sex: distribution(d, 'sex_dis', what), age: distribution(d, 'age_dis', what), time: distribution(d, 'time_dis', what), consumer: distribution(d, 'consumer_dis', what),
        categoryPrefer: distribution(d, 'category_prefer', what), firstPrefer: distribution(d, 'first_prefer', what), province: distribution(d, 'province_dis', what, { amount: true }),
    };
}

const READERS = Object.freeze({ overview: crowdOverview, features: crowdFeatures });

export async function run(opts, ctx) {
    if (opts.part !== undefined && !(typeof opts.part === 'string' && Object.hasOwn(PARTS, opts.part))) {
        throw usageError(`--part must be one of: ${Object.keys(PARTS).join(', ')} (got "${String(opts.part).slice(0, 40)}")`);
    }
    const site = SITES.compass;
    const wanted = Object.keys(PARTS).filter((p) => opts.part === undefined || opts.part === p);
    const begin = crowdBegin(ctx);
    const seconds = String(begin.seconds);
    const queries = {
        overview: {
            pay_account_type: 'all', fans_account_type: 'official', index_selected: STAGE, date_type: '23', begin_date: seconds, begin_date_format: begin.format,
        },
        features: { user_scope: 'pay', user_type: STAGE, account_type: 'all', date_type: '23', begin_date: seconds },
    };
    const t = await makeTransport(site, opts, ctx);
    try {
        const got = {};
        const raw = {};
        for (const part of wanted) {
            const json = await readJson(t, site, buildRequest({ site, path: PATHS[part], query: queries[part], headers: CONV_HEADERS }), { what: LABELS[part] });
            got[part] = READERS[part](json, LABELS[part]);
            raw[part] = json;
        }
        return { result: { site: site.id, command: 'core-crowd', begin: { date: begin.date, timestamp: begin.seconds }, ...(opts.raw ? { response: raw } : got) } };
    } finally {
        t.close();
    }
}
