// `fxg marketing-precision-templates`: the 精准营销 templates the 优惠券 page offers, by business group.
//
// Same request the 优惠券 page (/ffa/marketing/coupon/home, captured 2026-09-28 as fxg-coupon) sends: GET
// /marketing/precision_promotion/v1/get_precision_promotion_templates?biz_groups=1&biz_groups=3&biz_groups=2&biz_groups=4
// &_bid=ecom_market_shop&appid=1 — the group ids as a repeated parameter, in that order (the page SDK adds a_bogus / verifyFp /
// fp, the page code adds `_` and `s`; they are not sent). Only that combination of the four groups was sent; it is fixed.
//
// Answer contract (seen 2026-09-28): { code: 0, msg, st, data: { template_map: { "1": [template…], "2": […], "3": […], "4": […] } } }
// — 2, 2, 1 and 1 templates (6). Each template: biz_group (equals its key in all 6), template_id (a string of 19 digits, unique),
// template_name, template_desc, template_subtitle, crowd_info { crowd_id, crowd_num, crowd_biz_type, crowd_name, query_success },
// suggest_product_cnt, img [{ img_url, desc }] (5, 5, 5, 5, 5 and 3 items), can_create, activity_type, and — on some only —
// template_tags (a list, on 1 template) and template_features (a list, on 2).
// Codes seen: activity_type 25 on all 6; can_create true on all 6; query_success true on all 6; crowd_biz_type 1–6, one per template
// (2, 1, 3, 6, 4, 5). crowd_num and suggest_product_cnt are counts as the platform sends them, with no unit beyond that. None of the
// code values is named here: the answer does not name them.
//
// Not seen: an empty group, a group the answer lacks (a requested group without a key is listed in missingGroups, not treated as
// "no templates"), a template with can_create false, a fifth group, other activity types. The 创建 (create) action of these
// templates is a write and is not offered.

import { readJson, rowsField, objectField } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { MARKET_APPID, MARKET_BID, listOrNull, mismatch } from './marketing-common.mjs';

/** The groups the page asks for, in the page's order. */
const GROUPS = Object.freeze([1, 3, 2, 4]);

export const options = { raw: { type: 'boolean' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy fxg marketing-precision-templates — the 精准营销 templates of the 优惠券 page, by business group (read only)

  --raw                keep the platform's whole answer instead of the projected templates
  --no-open            do not open a background tab when no 抖店 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

One request, no paging; asks for business groups 1, 3, 2 and 4 like the page (the only combination seen). Each template:
templateId (a string), bizGroup, name, description, subtitle, activityType, canCreate, crowd (the crowd the template targets: id,
num, bizType, name, querySuccess), suggestProductCnt, images [{ url, desc }], tags and features (null when the answer lacks the
field). Creating an activity from a template is a write and is not offered.
Units: counts as sent; every code (bizGroup, activityType, bizType) is the platform's own and is not named here.
Empty: a group the answer sends as [] is [] here; a group the answer lacks is listed in missingGroups (not "no templates"); an
answer with none of the requested groups, or a group that is not a list, is SCHEMA_MISMATCH.
Not verified: what the group / activity / crowd codes mean; an empty group; a fifth group; the HTTP form.
`;

export function templateRow(tpl) {
    const crowd = tpl.crowd_info && typeof tpl.crowd_info === 'object' ? tpl.crowd_info : null;
    return {
        templateId: tpl.template_id,
        bizGroup: tpl.biz_group ?? null,
        name: tpl.template_name ?? null,
        description: tpl.template_desc ?? null,
        subtitle: tpl.template_subtitle ?? null,
        activityType: tpl.activity_type ?? null,
        canCreate: typeof tpl.can_create === 'boolean' ? tpl.can_create : null,
        crowd: crowd
            ? { id: crowd.crowd_id ?? null, num: crowd.crowd_num ?? null, bizType: crowd.crowd_biz_type ?? null, name: crowd.crowd_name ?? null, querySuccess: typeof crowd.query_success === 'boolean' ? crowd.query_success : null }
            : null,
        suggestProductCnt: tpl.suggest_product_cnt ?? null,
        images: listOrNull(tpl.img, (i) => ({ url: i?.img_url ?? null, desc: i?.desc ?? null })),
        tags: listOrNull(tpl.template_tags),
        features: listOrNull(tpl.template_features),
    };
}

/** The templates by group, checked against the contract above. `groups` is ordered by group id. */
export function templatesByGroup(json, what = '精准营销模板') {
    const map = objectField(objectField(json, 'data', what), 'template_map', what);
    const keys = Object.keys(map).sort((a, b) => (Number(a) - Number(b)) || a.localeCompare(b));
    const groups = keys.map((key) => ({ key, templates: rowsField(map, key, what, { id: 'template_id' }) }));
    const missing = [...GROUPS].sort((a, b) => a - b).filter((g) => !(String(g) in map));
    if (missing.length === GROUPS.length) throw mismatch(what, `"template_map" has none of the requested groups (${GROUPS.join(', ')})`);
    return { groups, missing };
}

export async function run(opts, ctx) {
    const site = SITES.fxg;
    const t = await makeTransport(site, opts, ctx);
    try {
        const what = '精准营销模板';
        const request = buildRequest({
            site, path: `/marketing/precision_promotion/v1/get_precision_promotion_templates?${GROUPS.map((g) => `biz_groups=${g}`).join('&')}`,
            query: { _bid: MARKET_BID, appid: MARKET_APPID },
        });
        const json = await readJson(t, site, request, { what });
        const shaped = templatesByGroup(json, what);
        const returned = shaped.groups.reduce((n, g) => n + g.templates.length, 0);
        return {
            result: {
                site: site.id, command: 'marketing-precision-templates', request: { bizGroups: [...GROUPS] },
                ...(shaped.missing.length ? { missingGroups: shaped.missing } : {}),
                ...(opts.raw
                    ? { response: json }
                    : {
                        returned,
                        groups: shaped.groups.map((g) => ({ bizGroup: Number.isNaN(Number(g.key)) ? g.key : Number(g.key), templates: g.templates.map(templateRow) })),
                    }),
            },
        };
    } finally {
        t.close();
    }
}
