// `fxg menu`: the 抖店 back office's navigation tree (后台菜单) — the pages the shop's login can reach.
//
// The request the 抖店 pages send for their side menu: GET /byteshop/menu/list/v2 with appid=1 and _bid=ffa_menu (captured
// 2026-09-28 on ten pages, once each). Nine of the ten sent _bid=ffa_menu; the mkthome page (fxg-mkthome capture) sent no _bid
// at all, and its answer was empty (0 bytes), as was the answer on the page that logs the operator out (订单报备). The other
// eight answers were cut at the capture limit (about 200000 characters). The page code adds a "_" timestamp and the page SDK
// __token, _lid, verifyFp, fp and a_bogus, none of which is sent here; the page SDK signs this request, and whether the
// platform answers it without the signature over --transport http is not known (an empty 200 would be SCHEMA_MISMATCH here).
// The contract below therefore comes from the one complete answer, an `api --site fxg --path /byteshop/menu/list/v2` read of
// 2026-09-28 (docs/VALIDATION.md section 4, item 2), and was checked against every node of it. Nothing can be concluded from
// the captures about whether _bid matters, or whether the answers of all ten pages were valid.
//
// Answer contract (seen 2026-09-28): { msg, code, data: { menu_list: [entry…], track_info: { shop_level, shop_type } } }.
// An entry is { id, name, url, pid, status, desc, icon, source_type, children, permission, page_list, encrypt_url,
// open_in_new_blank, show_top_navigate, show_left_menu, red_flag, promote_tag, promote_icon, action, sub_menu_show_type,
// show_menu_path, menu_label, is_freq_menu, is_default_collapse, icon_default, icon_hover, icon_disabled,
// menu_not_show, extra }; the tree is four levels deep.
// - id: a digit string on every entry, NOT unique: the same entry (same id, same url) hangs under more than one parent
//   in the captured tree, so an id is not a key here. pid is 0 on every entry and is not a parent pointer.
// - children: a list, or null on a leaf (never [] in the capture: null is how this answer says "no children").
// - page_list: on every entry a list of the pages that belong to it: { name, url, is_tab, encrypt_url, id, status,
//   source_type, open_in_new_blank, show_top_navigate, show_left_menu, action, extra, show_menu_path }. Some pages have
//   an empty id and name (the platform's own values); url was never empty. encrypt_url equals url (it is not encrypted).
// - url: a path on the 抖店 origin (nearly all begin /ffa/), sometimes with a query string, sometimes an absolute URL
//   (a few point at other Douyin sites), or '' on a group that is not a page itself.
// - status: 0, 1, 2 and 5 were seen. What they mean (visibility? permission? a new-merchant state?) is NOT established:
//   the platform's code is passed on and no name is given. The four flags shown (show_left_menu, show_top_navigate,
//   open_in_new_blank, menu_not_show) are the platform's names and were not checked against the page.
// - track_info holds two strings about the shop itself (its level and type): account data, left out of the projection
//   (it stays in --raw). desc, icons, extra, permission, action and the remaining flags are left out of it too.
//
// Hazard. Opening a page from this menu can end the operator's login: 订单报备 (path in LOGOUT_PAGES, src/sites.mjs) logged the
// operator out when opened on 2026-09-28. This command only READS the menu and never opens a page; it flags every entry
// and page whose own-origin path is one of LOGOUT_PAGES (opensLogoutPage, and the list logoutPages, with a note). Names
// alone flag nothing: other entries mention 报备 but lead elsewhere.
//
// Strictness: menu_list, every node's children (list or null) and page_list (list), every node's id / name / url and every
// page's url are checked; anything else is SCHEMA_MISMATCH, never a shorter tree. A valid [] menu_list is an empty menu (never
// seen: it is passed on as such, not read as a failed answer, and nothing is said about what it would mean).
//
// Descriptive fields (an entry's status and its four flags; a page's id, name, is_tab and status) follow one rule. A field the
// platform did not send — the key absent or null — is null here (an empty id or name, seen on the captured tree, is the
// platform's own emptiness: null too). A field it sent in the type the capture shows (a whole number for a status, true / false
// for a flag, text for a name, an id as text or a whole number) is passed on. A field it sent in ANY other type is
// SCHEMA_MISMATCH naming the node and the field, never a null: a value the platform did send is not thrown away. The rule holds
// exactly where the field is projected: --raw hands the whole answer on untouched (nothing is projected, so nothing is held
// to it), and a page's is_tab and status are projected only with --pages (its id and name also for the pages listed in
// logoutPages).

import { DyError, usageError } from '../../errors.mjs';
import { readJson, objectField, rowsField } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES, logoutPage } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';

export const options = { pages: { type: 'boolean' }, raw: { type: 'boolean' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy fxg menu — the 抖店 back office's navigation tree (read only)

This command only reads the menu: it never opens a page.

  --pages              also list each entry's own pages (its page_list) instead of only counting them
  --raw                keep the platform's whole answer instead of the projected tree (cannot be combined with --pages)
  --no-open            do not open a background tab when no 抖店 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

menu is the tree: id, name, url (the platform's own value: a path on the 抖店 origin, a path with a query, an absolute
URL, or null on a group without a page), status, four show / open flags, pageCount (or pages with --pages) and
children. An id is not unique (one entry can hang under two parents). status is the platform's code; its meaning is
not established. A status or flag the platform did not send is null; one it sent in another type than the capture
shows (a whole number, true / false) is SCHEMA_MISMATCH, never a null, and --raw hands on the answer as it is. counts
summarises the tree. Entries and pages whose path is one of the pages seen to log the operator out when opened
(订单报备) carry opensLogoutPage and are listed in logoutPages with a note: do not open those pages. The shop's own
attributes (track_info) are not projected. An empty menu_list was never seen; it is passed on as an empty menu, not as
a failed read, without saying what it would mean. Not verified over --transport http.
`;

function mismatch(what, detail, { projection = false } = {}) {
    return new DyError('SCHEMA_MISMATCH', `${what}: ${detail}; the answer's shape is not the one this command was built on`, {
        hint: projection
            ? 'Nothing was concluded from this answer. --raw hands on the platform\'s answer as it is; capture the page again and compare the answer shape.'
            : 'Nothing was concluded from this answer. Capture the page again and compare the answer shape.',
    });
}

function describeValue(v) {
    if (v === undefined) return 'missing';
    if (v === null) return 'null';
    if (Array.isArray(v)) return 'a list';
    if (typeof v === 'object') return 'an object';
    return typeof v;
}

/** What was found in a descriptive field, for a message: its type, and its value when that is a scalar (cut short if it is long). */
function describeFound(v) {
    if (v === undefined || v === null || typeof v === 'object') return describeValue(v);
    const shown = JSON.stringify(v);
    return `${typeof v} ${shown.length > 40 ? `${shown.slice(0, 37)}...` : shown}`;
}

const text = (v) => (typeof v === 'string' && v !== '' ? v : null);

/** An id as text: a non-empty string, or a safe integer; null for anything else (a rounded number is not an id). */
function idText(v) {
    if (typeof v === 'string' && v !== '') return v;
    if (Number.isSafeInteger(v)) return String(v);
    return null;
}

/** The label of the logout page (LOGOUT_PAGES) a menu url leads to on the 抖店 origin, or null. Pure. */
export function logoutLabelOf(url) {
    if (typeof url !== 'string' || url === '') return null;
    let u;
    try {
        u = new URL(url, SITES.fxg.origin);
    } catch {
        return null;
    }
    // Only this site's own pages can be the logout page; the same path on another site is another site's page.
    if (u.origin !== SITES.fxg.origin) return null;
    const hit = logoutPage('fxg', u.href);
    return hit ? hit.label : null;
}

/**
 * Walk and check the whole tree, then project it. `pages` puts each entry's page_list in the projection (otherwise only
 * its size). `strict` (the default; the command passes false for --raw, which projects nothing) holds the descriptive fields
 * to the types the capture shows: see the header. Exported for tests. Returns { menu, counts, logoutPages }.
 */
export function menuTree(json, { pages = false, strict = true } = {}, what = '后台菜单') {
    const data = objectField(json, 'data', what);
    const top = rowsField(data, 'menu_list', what, { id: 'id' });
    const stats = { entries: 0, maxDepth: 0, pages: 0, withoutUrl: 0, ids: new Set() };
    const logoutPages = [];

    const WANTED = { code: 'a whole number', flag: 'true or false', text: 'text', id: 'an id' };
    /**
     * One descriptive field: null when the platform did not send it (absent or null; an empty text or id is its own
     * emptiness: null too), the value when it has the type the capture shows (`kind`), otherwise SCHEMA_MISMATCH when `held`
     * — a value the platform did send is not thrown away — and a null (unused) when not held.
     */
    function described(v, where, key, kind, held) {
        if (kind === 'code' && Number.isSafeInteger(v)) return v;
        if (kind === 'flag' && typeof v === 'boolean') return v;
        if (kind === 'text' && typeof v === 'string') return v === '' ? null : v;
        if (kind === 'id' && idText(v) !== null) return idText(v);
        if (v === undefined || v === null || v === '' || !held) return null;
        throw mismatch(what, `${where} has "${key}" ${describeFound(v)}, not ${WANTED[kind]}`, { projection: true });
    }

    function project(entry, depth, trail, where) {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw mismatch(what, `${where} is ${describeValue(entry)}, not an entry`);
        const id = idText(entry.id);
        if (id === null) throw mismatch(what, `${where} has no id`);
        if (typeof entry.name !== 'string') throw mismatch(what, `${where} has no name text`);
        if (typeof entry.url !== 'string') throw mismatch(what, `${where} has no url text`);
        if (!Object.hasOwn(entry, 'children') || (entry.children !== null && !Array.isArray(entry.children))) {
            throw mismatch(what, `"children" of ${where} is ${describeValue(entry.children)}, not a list or null`);
        }
        if (!Array.isArray(entry.page_list)) throw mismatch(what, `"page_list" of ${where} is ${describeValue(entry.page_list)}, not a list`);
        stats.entries += 1;
        stats.maxDepth = Math.max(stats.maxDepth, depth);
        stats.ids.add(id);
        if (entry.url === '') stats.withoutUrl += 1;
        const here = [...trail, id];
        const label = logoutLabelOf(entry.url);
        if (label) logoutPages.push({ label, kind: 'menu', id, name: text(entry.name), url: entry.url, trail: here });

        const own = entry.page_list.map((page, i) => {
            const at = `page ${i} of ${where}`;
            if (!page || typeof page !== 'object' || Array.isArray(page)) throw mismatch(what, `${at} is ${describeValue(page)}, not a page`);
            if (typeof page.url !== 'string') throw mismatch(what, `${at} has no url text`);
            stats.pages += 1;
            const pageLabel = logoutLabelOf(page.url);
            // A page's id and name are shown with --pages and for the pages listed in logoutPages; its is_tab and status only with --pages.
            const shown = strict && (pages || Boolean(pageLabel));
            const pageId = described(page.id, at, 'id', 'id', shown);
            const pageName = described(page.name, at, 'name', 'text', shown);
            if (pageLabel) logoutPages.push({ label: pageLabel, kind: 'page', id: pageId, name: pageName, url: page.url, trail: here });
            return {
                id: pageId, name: pageName, url: text(page.url),
                isTab: described(page.is_tab, at, 'is_tab', 'flag', strict && pages),
                status: described(page.status, at, 'status', 'code', strict && pages),
                ...(pageLabel ? { opensLogoutPage: pageLabel } : {}),
            };
        });

        // null is how this answer says "no children" (every leaf of the captured tree); anything else was checked to be a list above.
        const kids = entry.children === null ? [] : entry.children.map((child, i) => project(child, depth + 1, here, `child ${i} of ${where}`));
        return {
            id, name: text(entry.name), url: text(entry.url), status: described(entry.status, where, 'status', 'code', strict),
            showLeftMenu: described(entry.show_left_menu, where, 'show_left_menu', 'flag', strict),
            showTopNavigate: described(entry.show_top_navigate, where, 'show_top_navigate', 'flag', strict),
            openInNewBlank: described(entry.open_in_new_blank, where, 'open_in_new_blank', 'flag', strict),
            menuNotShow: described(entry.menu_not_show, where, 'menu_not_show', 'flag', strict),
            ...(pages ? { pages: own } : { pageCount: own.length }),
            ...(label ? { opensLogoutPage: label } : {}),
            ...(kids.length ? { children: kids } : {}),
        };
    }

    const menu = top.map((entry, i) => project(entry, 1, [], `menu entry ${i}`));
    return {
        menu,
        counts: { entries: stats.entries, topLevel: top.length, maxDepth: stats.maxDepth, distinctIds: stats.ids.size, pages: stats.pages, withoutUrl: stats.withoutUrl },
        logoutPages,
    };
}

export async function run(opts, ctx) {
    const site = SITES.fxg;
    if (opts.pages && opts.raw) throw usageError('--pages and --raw cannot be combined: --raw keeps the whole answer, pages included');
    const t = await makeTransport(site, opts, ctx);
    try {
        const request = buildRequest({ site, path: '/byteshop/menu/list/v2', query: { appid: '1', _bid: 'ffa_menu' } });
        const what = '后台菜单';
        const json = await readJson(t, site, request, { what });
        // The whole tree is checked in --raw too: an answer of another shape is never handed on as if it were this one. Only the
        // descriptive fields' types are not held to the capture under --raw: nothing is projected there, the answer goes out as it is.
        const tree = menuTree(json, { pages: Boolean(opts.pages), strict: !opts.raw }, what);
        const head = { site: site.id, command: 'menu', counts: tree.counts, logoutPages: tree.logoutPages };
        const labels = [...new Set(tree.logoutPages.map((p) => p.label))];
        const notes = labels.map((label) => `${label} logs the operator out when its page is opened (seen when it was; src/sites.mjs LOGOUT_PAGES). `
            + 'fxg menu only reads the menu and never opens a page; do not open the entries flagged opensLogoutPage (all are in logoutPages).');
        if (opts.raw) return { result: { ...head, ...(notes.length ? { notes } : {}), response: json } };
        return { result: { ...head, ...(notes.length ? { notes } : {}), menu: tree.menu } };
    } finally {
        t.close();
    }
}
