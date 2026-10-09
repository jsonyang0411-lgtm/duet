// `fxg chance-cards`: the 商机中心 rank cards — the category / peer-shop presets the page builds its rankings from.
//
// Same request the 商机中心 page (/ffa/bu/NewBusinessCenter) sends (captured 2026-09-28): POST
// /api/commop/business_chance_center/rank_card with the JSON body { terminal_type: 0 }. The page also puts a `_lid` in the
// body; it is not sent. terminal_type 0 is the only value seen (the page in a desktop browser); fixed here.
//
// Answer contract (seen 2026-09-28): { code: 0, message: "success", data: [card…] } — three cards, no total, no paging. Each
// card is { rank_card_type, filter_param: { category: { first_cid, second_cid, third_cid, fourth_cid, leaf_cid },
// peer_shop_id, industry_id }, peer_shop_name }. rank_card_type was 0, 3 and 4. Checked in the capture (ids compared in memory
// only): the page's clue/rank request used rank_type 4 and a category equal to the type-4 card's (the type-0 card has the same one),
// its peer_shop_top_sale_goods_info request used exactly the type-4 card's peer_shop_id, industry_id and category (third level
// null too), and its user_select/top_product request used the first category id shared by all three cards — so this list is
// where `chance-rank`, `chance-peer-goods` and `chance-user-select` get their ids. What the card types mean is not shown by the answer: type 4 is the card that carries a peer shop (peer_shop_id and
// peer_shop_name set, null on the other two); 0 and 3 are unnamed here. Category depth differs by card: null levels are null.
// peer_shop_id is a JSON number of 9 digits (safe); the peer request wants it as a string.
//
// Not seen: an empty card list, other terminal_type values, more than three cards. Only type 4 has a matching chance-rank
// request; the rank requests of types 0 and 3 were not captured.

import { readJson, rowsField } from '../../read.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { bizRequest, mismatch } from './chance-common.mjs';

const TERMINAL_TYPE = 0;

export const options = { raw: { type: 'boolean' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy fxg chance-cards — the 商机中心 rank cards: the category / peer-shop presets of the page's rankings (read only)

  --raw                keep every field the platform returned
  --no-open            do not open a background tab when no 抖店 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

One request, no paging: total is null and complete is null (the endpoint reports no total). Each card (a row): type = the
platform's rank_card_type (0, 3 and 4 were seen; 4 is the one that carries a peer shop; no names are known), category ids by level
(null where the card has none), peerShopId / peerShopName (null without a peer shop), industryId. Use these ids with chance-rank
(a card's first and second category), chance-peer-goods (the peer card's ids) and chance-user-select (a first-level category).
Units: none (ids and the platform's codes).
Empty: rows [] means the platform answered data []; a missing or malformed list is SCHEMA_MISMATCH.
Not verified: what the type codes mean; an empty card list; more than three cards; terminal types other than 0; the HTTP form.
`;

export function cardRow(c) {
    const cat = c.filter_param.category && typeof c.filter_param.category === 'object' ? c.filter_param.category : {};
    return {
        type: c.rank_card_type,
        category: {
            firstCid: cat.first_cid ?? null, secondCid: cat.second_cid ?? null, thirdCid: cat.third_cid ?? null,
            fourthCid: cat.fourth_cid ?? null, leafCid: cat.leaf_cid ?? null,
        },
        peerShopId: c.filter_param.peer_shop_id ?? null,
        peerShopName: c.peer_shop_name ?? null,
        industryId: c.filter_param.industry_id ?? null,
    };
}

/** The cards of one answer, checked against the contract above (each is an object with rank_card_type and filter_param). */
export function cardsPage(json, what = '商机榜单卡片') {
    const list = rowsField(json, 'data', what, { id: 'rank_card_type' });
    list.forEach((c, i) => {
        if (typeof c.rank_card_type !== 'number') throw mismatch(what, `card ${i} has a rank_card_type that is not a number`);
        if (!c.filter_param || typeof c.filter_param !== 'object' || Array.isArray(c.filter_param)) throw mismatch(what, `card ${i} has no filter_param object`);
    });
    return list;
}

export async function run(opts, ctx) {
    const site = SITES.fxg;
    const t = await makeTransport(site, opts, ctx);
    try {
        const what = '商机榜单卡片';
        const request = bizRequest(site, 'rank_card', { body: { terminal_type: TERMINAL_TYPE } });
        const cards = cardsPage(await readJson(t, site, request, { what }), what);
        return {
            result: {
                site: site.id, command: 'chance-cards', request: { terminalType: TERMINAL_TYPE },
                total: null, returned: cards.length, complete: null, rows: opts.raw ? cards : cards.map(cardRow),
            },
        };
    } finally {
        t.close();
    }
}
