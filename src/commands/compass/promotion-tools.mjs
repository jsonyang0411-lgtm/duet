// `compass promotion-tools`: the marketing tools 罗盘 recommends to the shop, by strategy group — 罗盘 销售分析 › 营销工具 (page /shop/sell-analysis; CP-11). Read only. The list is
// the platform's recommendation (a name, a one-line description, the button and the link that opens the tool); it changes nothing and starts nothing.
//
// The request the page sends (captured 2026-09-28): GET /compass_api/shop/promotion/tool_analysis/recommend_tool_list with NO query, headers x-e2e-platform: compass and Agw-Js-Conv: str
// (both on the captured request).
//
// Answer contract (seen 2026-09-28, one capture): { BaseResp: { StatusCode: 0, StatusMessage: "" }, st: 0, msg: "", data: { strategy: [3 × { group_name, tool_list: [{ id (a word:
// interest_free, limited_purchase, product_coupons, shop_fan_coupons, author_fan_coupons, shop_new_customer_coupons — each once), name, desc, button_text, tool_link (a page path with one
// query key: source, refer or type), course_link (a help link; on one tool it carries tracking parameters), icon_link }] }] } } — groups of 3, 2 and 1 tools. course_link and icon_link are
// not projected (--raw keeps them): the first is a help page with tracking parameters, the second a picture.
//
// Not seen: an empty strategy list, a tool without a link, another button text than the two seen. HTTP form: not yet checked.

import { rowsField } from '../../read.mjs';
import { READ_HELP, READ_OPTIONS, isObject, mismatch, needBaseResp, needObject, runRead } from './analysis-common.mjs';
import { APP_HEADERS } from './common.mjs';

export const PATH = '/compass_api/shop/promotion/tool_analysis/recommend_tool_list';
const WHAT = '罗盘营销工具推荐';

export const options = { ...READ_OPTIONS };

export const help = `dy compass promotion-tools — 罗盘 销售分析: the marketing tools the platform recommends to the shop, by strategy group (read only)

${READ_HELP}
No window and no filter: the page asks with no parameters. It lists recommendations only — nothing is opened, enabled or started.
Result: groups — [{ group (the platform's group name), tools: [{ id (the platform's word for the tool), name, description, buttonText, link (the page path that opens the tool) }] }] in
the platform's order. The help link and the icon of each tool are left out of the projection (--raw has them).
Not verified: the page's display, an empty recommendation list, the HTTP form.
`;

const text = (obj, key, what) => {
    const v = obj?.[key];
    if (typeof v !== 'string' || v === '') throw mismatch(what, `"${key}" is ${v === undefined ? 'missing' : typeof v === 'string' ? 'empty' : 'not a string'}`);
    return v;
};

/** The answer, checked against the contract above: { groups: [{ group, tools }] }. Exported for tests. */
export function toolsOf(json, what = WHAT) {
    needBaseResp(json, what);
    const data = needObject(json, 'data', what);
    const seen = new Set();
    const groups = rowsField(data, 'strategy', what).map((g, i) => {
        const w = `${what} strategy[${i}]`;
        if (!isObject(g)) throw mismatch(what, `strategy[${i}] is not an object`);
        const tools = rowsField(g, 'tool_list', w).map((t, j) => {
            const tw = `${w} tool_list[${j}]`;
            if (!isObject(t)) throw mismatch(what, `${tw} is not an object`);
            const id = text(t, 'id', tw);
            if (seen.has(id)) throw mismatch(what, `the tool "${id.slice(0, 30)}" is listed twice`);
            seen.add(id);
            return { id, name: text(t, 'name', tw), description: text(t, 'desc', tw), buttonText: text(t, 'button_text', tw), link: text(t, 'tool_link', tw) };
        });
        return { group: text(g, 'group_name', w), tools };
    });
    return { groups };
}

export function run(opts, ctx) {
    return runRead(opts, ctx, {
        command: 'promotion-tools', label: WHAT, path: PATH, headers: APP_HEADERS, window: null,
        query: () => ({}),
        read: (json) => toolsOf(json),
    });
}
