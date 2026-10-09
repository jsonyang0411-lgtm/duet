// A fake of the 达人库 (CRM) auto-add settings and tag endpoints, for the tests of the coop-crm-* commands. Not a test file.
//
// The answers are the shapes the page's code reads and the capture shows (evidence grade B for the writes: none was ever captured): conf/gray_scale → data.scale_status; conf/auto/get →
// data { auto_enter_switch_list: [{ switch_type, switch_status }…], set_status }; tag/query → data { tags?: [{ id, name }…], has_more, total } (no `tags` key when there are none, as the
// capture shows); tag/save → data.tag_ids for the tags it created; tag/delete → nothing. Every id and name is made up.

import { answered, envelope, idOf, makePlatform, writeAnswer } from './buyin-coop-harness.mjs';

export const GRAY = '/alliance_crm_api/pc/conf/gray_scale';
export const AUTO_GET = '/alliance_crm_api/pc/conf/auto/get';
export const AUTO_SAVE = '/alliance_crm_api/pc/conf/auto/save';
export const TAG_QUERY = '/alliance_crm_api/pc/tag/query';
export const TAG_SAVE = '/alliance_crm_api/pc/tag/save';
export const TAG_DELETE = '/alliance_crm_api/pc/tag/delete';

/** A made-up tag id (19 digits) and the number form of one (small enough to be exact). */
export const tagId = (n) => idOf(7, n);
export const tagNumber = (n) => 1000000 + n;

/** A tag row: an id, a name, and a made-up count (a key the commands never read). */
export const tag = (n, over = {}) => ({ id: tagId(n), name: `测试标签${n}`, cnt: 30 + n, ...over });

const listOf = (switches) => Object.entries(switches).map(([type, status]) => ({ switch_type: Number(type), switch_status: status }));

/**
 * The fake. `switches` is { type: status }; `gate` the scale_status; `tags` the rows; `hasMore` what the tag list says; `sideEffect(sent, p)` may change the platform's state when the settings are saved
 * (a save that also flips another switch); `tagSideEffect(sent, p)` the same for a tag save / delete (it runs after the change was applied); `badTagIds` makes tag/save answer a tag_ids that is not a list.
 * The ids of `tags` are kept as given (texts of digits or numbers).
 */
export function crmFake({ switches = { 1: 0, 2: 1, 3: 0, 4: 1 }, gate = 1, tags = [], write = 'ok', hasMore = false, sideEffect = null, tagSideEffect = null, badTagIds = false, override = null } = {}) {
    return makePlatform({ switches: { ...switches }, gate, tags: structuredClone(tags), write, hasMore, sideEffect, tagSideEffect, badTagIds, override, nextTag: 900 }, (payload, url, p, body) => {
        if (p.override) {
            const replaced = p.override(payload, url, p);
            if (replaced !== undefined) return replaced;
        }
        if (url.pathname === GRAY) { p.reads.push({ path: url.pathname, query: Object.fromEntries(url.searchParams) }); return answered(payload, envelope({ scale_status: p.gate })); }
        if (url.pathname === AUTO_GET) { p.reads.push({ path: url.pathname, query: Object.fromEntries(url.searchParams) }); return answered(payload, envelope({ auto_enter_switch_list: listOf(p.switches), set_status: 1 })); }
        if (url.pathname === TAG_QUERY) {
            p.reads.push({ path: url.pathname, query: Object.fromEntries(url.searchParams) });
            const data = { has_more: p.hasMore, total: p.tags.length };
            if (p.tags.length > 0) data.tags = structuredClone(p.tags);
            return answered(payload, envelope(data));
        }
        if (payload.method === 'POST' && url.pathname === AUTO_SAVE) {
            const sent = JSON.parse(body);
            p.writes.push({ path: url.pathname, body: sent, raw: body, headers: payload.headers });
            return writeAnswer(p, payload, (really) => {
                if (really) {
                    for (const e of sent.auto_enter_switch_list) p.switches[e.switch_type] = e.switch_status;
                    if (p.sideEffect) p.sideEffect(sent, p);
                }
                return {};
            });
        }
        if (payload.method === 'POST' && url.pathname === TAG_SAVE) {
            const sent = JSON.parse(body);
            p.writes.push({ path: url.pathname, body: sent, raw: body, headers: payload.headers });
            return writeAnswer(p, payload, (really) => {
                const made = [];
                for (const entry of sent.tags) {
                    if (entry.id !== undefined) {
                        const row = p.tags.find((r) => String(r.id) === String(entry.id));
                        if (row && really) row.name = entry.name;
                    } else if (really) {
                        p.nextTag += 1;
                        const id = tagId(p.nextTag);
                        p.tags.push({ id, name: entry.name, cnt: 0 });
                        made.push(id);
                    }
                }
                if (really && p.tagSideEffect) p.tagSideEffect(sent, p);
                if (p.badTagIds) return { tag_ids: {} };
                return sent.tags.some((e) => e.id === undefined) ? { tag_ids: made } : {};
            });
        }
        if (payload.method === 'POST' && url.pathname === TAG_DELETE) {
            const sent = JSON.parse(body);
            p.writes.push({ path: url.pathname, body: sent, raw: body, headers: payload.headers });
            return writeAnswer(p, payload, (really) => {
                if (really) p.tags = p.tags.filter((r) => !sent.tag_ids.some((id) => String(id) === String(r.id)));
                if (really && p.tagSideEffect) p.tagSideEffect(sent, p);
                return {};
            });
        }
        return undefined;
    });
}

export { answered, envelope };
