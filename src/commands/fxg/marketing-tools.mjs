// `fxg marketing-tools`: the 营销中心 home page's tool catalogue — every marketing tool card, in its categories.
//
// Same request the 营销中心 home page (/ffa/marketing/home, captured 2026-09-28 as fxg-group) sends: POST
// /marketing/pc/v1/common/get_marketing_homepage_tools?_bid=ecom_market_shop&from_platform=pc&appid=1 with no body. (The page
// SDK adds a_bogus / verifyFp / fp and the page code adds `_` and `s`; they are not sent.)
//
// Answer contract (seen 2026-09-28): { code: 0, msg: "success", st: 0, data: { tool_cates: [category…], tool_cards: [card…] } }.
// - 5 categories { label, cate_desc, strategy_tools: [tool code…] }: they list 0, 6, 4, 0 and 10 codes; the 20 codes are exactly
//   the codes of the 20 cards, each card in exactly one category (two categories are empty).
// - 20 cards { menu_id, icon, strategy_name, strategy_tool (the tool's code, 20 distinct), strategy_desc, tutorial_url,
//   activity_list_url (the tool's list page: a /ffa/… path on 16 cards, an absolute URL on the same 抖店 host on 4), jump_url (its
//   create page, a /ffa/… path; "" on 5 cards, including those 4),
//   applicable_shop, applicable_scene (lists of texts), preview, no_permission_verify (true on 2), tool_tags (a one-item list on 5
//   cards, [] on 15) }; tutorial_url is "" on 2 cards.
// The codes seen: 1, 3, 4, 6, 8, 9, 10, 14, 18, 20, 52, 63, 211, 242, 501, 502, 504, 505, 506, 1000. Their list pages, from the
// same answer: 1 → /ffa/marketing/tools/limitsales, 8 → /ffa/marketing/tools/moneyoff, 3 → /ffa/marketing/tools/gift,
// 14 → /ffa/marketing/tools/combination, 18 → /ffa/marketing/tools/fission-coupon/list, 4 → /ffa/marketing/union/allowance/home,
// 20 → /ffa/cpay/home, and 6, 63, 211, 242, 501, 502, 504, 505, 506 → /ffa/marketing/coupon/home (with different query strings).
// The codes are the platform's; this command does not name them beyond what the answer says.
//
// A path or URL field the platform sends as "" is null in the projection (there is no link); a list the platform sends as []
// stays [], and a list field the answer lacks entirely is null. `categories` on a tool is derived from the categories' own
// code lists (a list, empty when no category lists the code).
//
// Not seen: an empty catalogue, more or fewer categories, a category listing a code no card has, a card in two categories,
// another platform param than from_platform=pc. The tool cards of other shops or other scenes (other `_bid`) are not offered.

import { readJson, rowsField, objectField } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { FROM_PLATFORM, MARKET_APPID, MARKET_BID, linkOrNull, listOrNull } from './marketing-common.mjs';

export const options = { raw: { type: 'boolean' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy fxg marketing-tools — the 营销中心 tool catalogue: every marketing tool card, by category (read only)

  --raw                keep the platform's whole answer instead of the projected cards
  --no-open            do not open a background tab when no 抖店 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

One request, no paging, no body. Each tool: tool (the platform's strategy_tool code, the answer's own and not renamed here), name,
description, categories (the labels of the categories that list the code), menuId, listPage (the tool's list page on the site: a
path, or a URL on the same host), createPage (its create page path), tutorialUrl, icon, preview, applicableShops / applicableScenes /
tags (lists as sent), noPermissionVerify. The catalogue says which tools exist and where their pages are; not which the shop used.
Units: none (codes, paths and texts as sent; a link the platform sends as "" is null; a list it sends as [] stays []).
Empty: tools [] means the platform answered tool_cards []; a missing or malformed list is SCHEMA_MISMATCH.
Not verified: the names behind the tool codes; which tools this shop may use; an empty catalogue; the HTTP form.
`;

/** The categories and tools of one answer, checked against the contract above; `tools` carry their categories' labels. */
export function catalogue(json, what = '营销工具目录') {
    const data = objectField(json, 'data', what);
    const cates = rowsField(data, 'tool_cates', what, { id: 'label' });
    const cards = rowsField(data, 'tool_cards', what, { id: 'strategy_tool' });
    const categories = cates.map((c) => ({
        label: c.label, description: c.cate_desc ?? null, tools: listOrNull(c.strategy_tools),
    }));
    const tools = cards.map((c) => ({
        tool: c.strategy_tool,
        name: c.strategy_name ?? null,
        description: c.strategy_desc ?? null,
        categories: categories.filter((k) => Array.isArray(k.tools) && k.tools.includes(c.strategy_tool)).map((k) => k.label),
        menuId: c.menu_id ?? null,
        listPage: linkOrNull(c.activity_list_url),
        createPage: linkOrNull(c.jump_url),
        tutorialUrl: linkOrNull(c.tutorial_url),
        icon: c.icon ?? null,
        preview: c.preview ?? null,
        applicableShops: listOrNull(c.applicable_shop),
        applicableScenes: listOrNull(c.applicable_scene),
        tags: listOrNull(c.tool_tags),
        noPermissionVerify: typeof c.no_permission_verify === 'boolean' ? c.no_permission_verify : null,
    }));
    return { categories, tools };
}

export async function run(opts, ctx) {
    const site = SITES.fxg;
    const t = await makeTransport(site, opts, ctx);
    try {
        const what = '营销工具目录';
        const request = buildRequest({
            site, path: '/marketing/pc/v1/common/get_marketing_homepage_tools', method: 'POST',
            query: { _bid: MARKET_BID, from_platform: FROM_PLATFORM, appid: MARKET_APPID },
        });
        const json = await readJson(t, site, request, { what });
        const shaped = catalogue(json, what);
        return {
            result: {
                site: site.id, command: 'marketing-tools',
                ...(opts.raw
                    ? { response: json }
                    : { counts: { categories: shaped.categories.length, tools: shaped.tools.length }, categories: shaped.categories, tools: shaped.tools }),
            },
        };
    } finally {
        t.close();
    }
}
