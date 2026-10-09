// A fake of 同行参考 › 我的收藏 (GET /square_pc_api/peer/shopCollectList), its category lookup (GET /square_pc_api/peer/commonMainCate) and the shop card's button
// (POST /square_pc_api/peer/shopCollect), for the tests of `buyin peer-favorites` and `buyin peer-favorite-set`. Not a test file.
//
// NOTHING of this family was ever captured: the list answers the shape the page reads it with — the function it shares with the captured 同行店铺 list: { st, code, msg,
// log_id, data: { shop_list: [rows], total_count, has_more, log_id } } — and the rows carry the captured 同行店铺 row's keys. The two log_ids differ (log-list-<n> at the
// top, data-log-<n> in data), so a test can tell which one a later page carries: the page keeps the top-level one. The button is a JSON POST { action, sec_shop_id }
// answered with the envelope (data {}), or data { has_limit: true } when the bookmarks are full. Every token, name and number is made up.

import { answered, makePlatform, writeAnswer } from './buyin-coop-harness.mjs';

export const LIST = '/square_pc_api/peer/shopCollectList';
export const COLLECT = '/square_pc_api/peer/shopCollect';
export const CATE = '/square_pc_api/peer/commonMainCate';

/** A made-up shop token (the platform's sec_shop_id is an opaque text). */
export const token = (n) => `sec-test-token-${n}`;
/** A peer shop of the fake. */
export const peer = (n, over = {}) => ({ token: token(n), name: `测试同行店铺${n}`, authors: 10 + n, promotions: 200 + n, ...over });

/** A list row in the captured 同行店铺 shape; `round` (the answer's number) changes the token when the fake rotates tokens. */
export function rowOf(s, { rotate = false, round = 1 } = {}) {
    return {
        shop_id: 0, sec_shop_id: rotate ? `${s.token}-r${round}` : s.token, name: s.name, avatar: 'https://example.invalid/avatar.jpg', main_cate: ['测试类目'], is_flag_ship: false,
        sale: { status: 0, low: 1000, high: 5000, value: 0 }, sale_settle: { status: 0, low: 800, high: 4000, value: 0 }, author_num: s.authors, promotion_num: s.promotions,
        collect_status: 1,
    };
}

/** The category lookup's answer: the scene's categories and the shop's own (`own`: a category id, or null for none). */
export const cateAnswer = (own = 12) => ({
    st: 0, code: 0, msg: '', data: { main_cate: [{ id: 12, label: '测试大类', value: '12' }], first_cate: { 12: [{ id: 1201, label: '测试小类', value: '1201' }] }, shop_cate: own === null ? [] : [{ id: own, label: '测试大类', value: String(own) }] },
});

/**
 * The fake. `favorites` is its state (peers in the order the list sorts them). Options: write (see buyin-coop-harness.mjs writeAnswer), limit (the bookmarks are full:
 * data.has_limit), rotate (true: every answer gives every shop another token; 'after-write': the answers after the first write do, the ones before it do not),
 * own (the lookup's own category), pageCap (the platform answers at most this many rows a page),
 * onList(n, p) (called before each list answer), override(payload, url, p) (answers first when it returns something), shop (the identity check's account), catalog (peers
 * that are not favourites yet: what an add puts in the list).
 */
export function favoritesFake({ favorites = [], catalog = [], write = 'ok', limit = false, rotate = false, own = 12, pageCap = null, onList = null, override = null, shop = undefined } = {}) {
    return makePlatform({ ...(shop === undefined ? {} : { shop }), favorites: structuredClone(favorites), write, limit, rotate, own, pageCap, onList, override, listAnswers: 0, known: new Map([...favorites, ...catalog].map((s) => [s.token, s])) }, (payload, url, p, body) => {
        if (p.override) {
            const replaced = p.override(payload, url, p);
            if (replaced !== undefined) return replaced;
        }
        if (url.pathname === CATE) {
            p.reads.push({ path: url.pathname, query: Object.fromEntries(url.searchParams) });
            return answered(payload, cateAnswer(p.own));
        }
        if (url.pathname === LIST) {
            p.reads.push({ path: url.pathname, query: Object.fromEntries(url.searchParams) });
            p.listAnswers += 1;
            if (p.onList) p.onList(p.listAnswers, p);
            const page = Number(url.searchParams.get('page_no'));
            const size = Number(url.searchParams.get('page_size'));
            const from = (page - 1) * size;
            const rotate = p.rotate === true || (p.rotate === 'after-write' && p.writes.length > 0);
            const rows = p.favorites.slice(from, from + (p.pageCap === null ? size : Math.min(p.pageCap, size))).map((s) => rowOf(s, { rotate, round: p.listAnswers }));
            return answered(payload, {
                st: 0, code: 0, msg: '', log_id: `log-list-${p.listAnswers}`,
                data: { shop_list: rows, total_count: p.favorites.length, has_more: from + rows.length < p.favorites.length, log_id: `data-log-${p.listAnswers}` },
            });
        }
        if (payload.method === 'POST' && url.pathname === COLLECT) {
            const sent = JSON.parse(body);
            p.writes.push({ path: url.pathname, body: sent, raw: body, headers: payload.headers });
            return writeAnswer(p, payload, (really) => {
                if (p.limit) return { has_limit: true };
                if (really) {
                    const has = p.favorites.some((s) => s.token === sent.sec_shop_id);
                    if (sent.action === 1 && !has) p.favorites.push(p.known.get(sent.sec_shop_id) ?? peer(0, { token: sent.sec_shop_id, name: '测试新收藏' }));
                    if (sent.action === 0) p.favorites = p.favorites.filter((s) => s.token !== sent.sec_shop_id);
                }
                return {};
            });
        }
        return undefined;
    });
}

export { answered };
