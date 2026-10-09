// A fake of the 达人库 (CRM) creator list, the follower list, the tag list and the two writes on creators (pair/batch_update, remove/pairs), for the tests of the coop-crm-author-* commands
// and crm-followers. Not a test file.
//
// The answers are the shapes the capture shows (the library list: rows none of which was tagged or followed — `follower` { id: "0", name: "" } and no `tags`, no `follower_list`) and the
// shapes the page's code reads for what no capture holds (a row's `tags`: a list of { id, name }; a follower: `follower` alone, or `follower_list` too; the follower list:
// data { followers: [{ id, name, job_title }], page, has_more }). The writes answer nothing beyond the envelope (the page reads nothing else). Every id, name and number is made up.

import { answered, envelope, idOf, makePlatform, writeAnswer } from './buyin-coop-harness.mjs';
import { TAG_QUERY, tag, tagId } from './buyin-coop-crm-fake.mjs';

export const LIST = '/alliance_crm_api/pc/manage/author_list';
export const FOLLOWERS = '/alliance_crm_api/pc/follower/list';
export const BATCH = '/alliance_crm_api/pc/pair/batch_update';
export const REMOVE = '/alliance_crm_api/pc/remove/pairs';
export const SEEK = '/api/authorStatData/seekAuthor';
export const SAVE = '/alliance_crm_api/pc/save/pair';
export { TAG_QUERY, tag, tagId };

/** A made-up pair id (19 digits, a text: as the captured rows carry it) and a follower id. */
export const pairId = (n) => idOf(8, n);
export const followerId = (n) => idOf(9, n);
/** A creator of the fake: a pair, a Douyin id, tags (tag rows), followers ({ id, name }), a cooperation status and a remark. */
export const creator = (n, over = {}) => ({ pair: pairId(n), aweme: `dy_test_${n}`, tags: [], followers: [], coop: 1 + (n % 7), remark: '', ...over });
export const follower = (n, over = {}) => ({ id: followerId(n), name: `测试跟进人${n}`, job_title: `测试岗位${n}`, ...over });
/** A creator of the creator plaza's search: a Douyin id and a nickname (the search hands out a fresh opaque uid token in every answer). */
export const plazaCreator = (aweme, over = {}) => ({ aweme, nickname: `测试昵称_${aweme}`, ...over });

/** A library row in the captured shape (every field with its own value), plus `tags` / `follower_list` when the creator has them (the page's reading). */
export function rowOf(c, p) {
    const n = Number(BigInt(c.pair) % 1000000n);
    const row = {
        author: {
            name: `测试达人${n}`, aweme_id: c.aweme, category_list: ['测试类目', '测试类目二'], avator: `https://example.invalid/avatar-${n}.jpg`, author_level: 30 + (n % 4), contact: {},
            uid: `opaque-uid-${n}-${p.uidCounter += 1}`, de_uid: String(10000000000 + n), tag: { has_contact: n % 2 === 0 }, city: '测试城市', fans_num: 1000 + n,
        },
        follower: c.followers.length > 0 ? { id: c.followers[0].id, name: c.followers[0].name } : { id: '0', name: '' },
        coop_status_info: { coop_status: c.coop, no_order_30d: n % 3 === 0 },
        remark: { str: c.remark },
        send_sample_cnt: 2 + n, pay_product_cnt: 3 + n, estimate_cos_fee: 400 + n, estimate_settled_gmv: 5000 + n, settled_order_cnt: 6 + n, disabled_select: false,
        pair_id: c.pair, source: 40 + (n % 3), bind_cart_product_cnt: 7 + n,
        author_connection: { rule_link: 'https://example.invalid/rule', im_status: 50 + (n % 4), im_hover_text: '测试提示' }, data_visible_status: 60,
    };
    if (c.followers.length > 1 || (p.followerList && c.followers.length > 0)) row.follower_list = c.followers.map((f) => ({ id: f.id, name: f.name }));
    if (c.tags.length > 0 && !p.hideTags) row.tags = c.tags.map((tg) => ({ id: tg.id, name: tg.name }));
    if (p.showFocus) row.is_focus = c.focus === true; // no captured row carries a focus flag: only when the option says so
    return row;
}

/**
 * The fake. `creators`, `tags` (tag rows), `followers` (directory rows) are its state. Options:
 *   cap            the platform returns at most this many rows a page whatever page_size says       hideTags   rows never show their tags (a write that cannot be read back)
 *   showFocus      rows carry `is_focus` (none of the captured rows does)
 *   followerList   a creator with ONE follower shows `follower_list` too                             followerPageSize   the follower list's page size (default 50)
 *   onList(n, p)   called before every list answer (n counts the answers): a hook that changes the state between page reads
 *   plaza          the creators the search knows: [{ aweme, nickname }]; a search matches the text against the Douyin id and the nickname
 *   sideEffect(body, p)   runs after a write applied
 *   override(payload, url, p)   answers first, when it returns something
 */
export function authorFake({ creators = [], tags = [], followers = [], plaza = [], write = 'ok', shop = undefined, cap = null, hideTags = false, showFocus = false, followerList = false, followerPageSize = 50, onList = null, sideEffect = null, override = null } = {}) {
    return makePlatform({ ...(shop === undefined ? {} : { shop }), creators: structuredClone(creators), tags: structuredClone(tags), followers: structuredClone(followers), plaza: structuredClone(plaza), tokens: new Map(), nextPair: 100, write, cap, hideTags, showFocus, followerList, followerPageSize, onList, sideEffect, override, uidCounter: 0, listAnswers: 0 }, (payload, url, p, body) => {
        if (p.override) {
            const replaced = p.override(payload, url, p);
            if (replaced !== undefined) return replaced;
        }
        if (url.pathname === LIST) {
            p.reads.push({ path: url.pathname, query: Object.fromEntries(url.searchParams) });
            p.listAnswers += 1;
            if (p.onList) p.onList(p.listAnswers, p);
            const page = Number(url.searchParams.get('page'));
            const size = p.cap === null ? Number(url.searchParams.get('page_size')) : Math.min(p.cap, Number(url.searchParams.get('page_size')));
            const all = p.creators;
            const list = all.slice((page - 1) * Number(url.searchParams.get('page_size')), (page - 1) * Number(url.searchParams.get('page_size')) + size).map((c) => rowOf(c, p));
            return answered(payload, envelope({
                total: all.length, author_list: list,
                status_cnt: { all_cnt: all.length, not_connected_cnt: 0, in_communication_cnt: 0, send_sample_cnt: 0, in_cooperation_cnt: 0, cooperation_finished_cnt: 0, wait_order_cnt: 0, sale_order_cnt: 0 },
            }));
        }
        if (url.pathname === TAG_QUERY) {
            p.reads.push({ path: url.pathname, query: Object.fromEntries(url.searchParams) });
            const data = { has_more: false, total: p.tags.length };
            if (p.tags.length > 0) data.tags = structuredClone(p.tags);
            return answered(payload, envelope(data));
        }
        if (url.pathname === FOLLOWERS) {
            p.reads.push({ path: url.pathname, query: Object.fromEntries(url.searchParams) });
            const page = Number(url.searchParams.get('page'));
            const size = p.followerPageSize;
            const rows = p.followers.slice((page - 1) * size, page * size);
            return answered(payload, envelope({ followers: structuredClone(rows), page, has_more: page * size < p.followers.length }));
        }
        if (url.pathname === SEEK) {
            p.reads.push({ path: url.pathname, query: Object.fromEntries(url.searchParams) });
            const text = url.searchParams.get('query') ?? '';
            const hits = p.plaza.filter((c) => c.aweme.includes(text) || c.nickname.includes(text)).slice(0, 20);
            const list = hits.map((c) => {
                const uid = `opaque-seek-token-${c.aweme}-${p.tokens.size + 1}`;
                p.tokens.set(uid, c.aweme);
                return { author_base: { uid, nickname: c.nickname, avatar: 'https://example.invalid/a.jpg', fans_num: 1234, gender: 1, city: '测试城市', author_level: 2, aweme_id: c.aweme }, author_contact: { phone: '', wechat: '', lark: '', douyin: '' } };
            });
            return answered(payload, envelope({ has_more: false, res_source: 1, list, total: list.length, event_track_log_id: 'evt-made-up' }));
        }
        if (payload.method === 'POST' && url.pathname === SAVE) {
            const sent = JSON.parse(body);
            p.writes.push({ path: url.pathname, body: sent, raw: body, headers: payload.headers });
            return writeAnswer(p, payload, (really) => {
                if (really) {
                    const aweme = p.tokens.get(sent.pair.author.uid);
                    if (aweme === undefined || aweme !== sent.pair.author.aweme_id) return {};
                    p.nextPair += 1;
                    p.creators.push({
                        pair: pairId(p.nextPair), aweme, tags: (sent.pair.tags ?? []).map((tg) => ({ ...tg })), followers: (sent.pair.followers ?? []).map((f) => ({ id: String(f.id), name: f.name })),
                        coop: sent.pair.coop_status, remark: sent.pair.remark ?? '', focus: sent.pair.is_focus === true,
                    });
                    if (p.sideEffect) p.sideEffect(sent, p);
                }
                return {};
            });
        }
        if (payload.method === 'POST' && url.pathname === BATCH) {
            const sent = JSON.parse(body);
            p.writes.push({ path: url.pathname, body: sent, raw: body, headers: payload.headers });
            return writeAnswer(p, payload, (really) => {
                if (really) {
                    for (const c of p.creators) {
                        if (!sent.pair_ids.includes(c.pair)) continue;
                        if (sent.is_cover_follower) c.followers = sent.followers.map((f) => ({ id: String(f.id), name: f.name }));
                        if (Array.isArray(sent.tags)) {
                            if (sent.is_cover_tag) c.tags = sent.tags.map((tg) => ({ ...tg }));
                            else for (const tg of sent.tags) if (!c.tags.some((x) => String(x.id) === String(tg.id))) c.tags.push({ ...tg });
                        }
                    }
                    if (p.sideEffect) p.sideEffect(sent, p);
                }
                return {};
            });
        }
        if (payload.method === 'POST' && url.pathname === REMOVE) {
            const sent = JSON.parse(body);
            p.writes.push({ path: url.pathname, body: sent, raw: body, headers: payload.headers });
            return writeAnswer(p, payload, (really) => {
                if (really) {
                    p.creators = p.creators.filter((c) => !sent.pair_ids.includes(c.pair));
                    if (p.sideEffect) p.sideEffect(sent, p);
                }
                return {};
            });
        }
        return undefined;
    });
}

export { answered, envelope };
