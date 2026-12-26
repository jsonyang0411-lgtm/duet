// `material`: 商品 / 商品素材 (/app-item/material/management; frontend itemark, XYS; src/ark/material.mjs). Read only: the two tabs of the page — 直播切片 (whether a product's
// detail page shows the 回看讲解挂件, and the slices behind it) and 精选笔记 (how many featured notes an item has) — with the gray switches, the diagnosis counts and the
// page's own filters, and one item's replay and note lists. Nothing is switched, bound, associated or removed; links, covers, media records and notes are not returned without --raw.

import { XhsError, usageError } from '../errors.mjs';
import {
    MATERIAL_APP, MATERIAL_PATHS, NOTE_SORTS, NOTE_TYPES, PAGE_DEFAULT, PAGE_MAX, RELATED_FILTER, REPLAY_FILTER, ROW_FIELDS, TABS,
    assertItemId, checkKeyword, checkOrder, featuredBody, fieldNames, noteCountBody, noteListBody, notesBody, partitionEntry, playbackCountBody, playbackListBody,
    readConfig, readFeatured, readLiveAuth, readNoteLibrary, readNoteList, readPlaybackList, readReplays, readTotal, replaysBody, tabsOf,
} from '../ark/material.mjs';
import { readPlatform } from '../platform.mjs';
import { PAGE_HELP, PAGE_OPTIONS, PAGING_HELP, PAGING_OPTIONS, noteIncomplete, pagingOptions, rawWarning, readPages, req, withPage } from './named.mjs';

const VIEWS = ['overview', 'list', 'all'];
const LIST_OPTIONS = ['keyword', 'replay', 'related', 'sort', 'order', 'page-size', 'pages', 'all', 'max-pages'];

export const options = {
    ...PAGE_OPTIONS, ...PAGING_OPTIONS, tab: { type: 'string' }, view: { type: 'string' }, keyword: { type: 'string' }, replay: { type: 'string' }, related: { type: 'string' },
    sort: { type: 'string' }, order: { type: 'string' }, item: { type: 'string' }, library: { type: 'boolean' }, raw: { type: 'boolean' },
};

export const help = `xhs material — 商品 / 商品素材 (read only)

  --tab <t>            playback (直播切片, default) | note (精选笔记): the page's two tabs
  --view <v>           overview (switches, live permission, diagnosis counts) | list (the tab's items) | all (default)
  --keyword <text>     商品名称 / ID / 商家编码, several separated by commas (whole_keywords)
  --replay <r>         playback tab: has (有回看讲解挂件) | none (无回看讲解挂件)  — has_valid_live_replay
  --related <r>        note tab: yes (已关联精选笔记) | no (未关联)  — exist_featured_note
  --sort <s>           note tab: create_time (default) | bind-time (最近关联时间)
  --order <o>          desc (default, the page's) | asc
  --item <id>          one item's material instead of the tab: its live replays and its featured notes (the page's drawers)
  --library            with --item: also the 候选笔记库 totals per note type (商品笔记 / 晒单笔记 / 普通笔记)
  --raw                the platform's rows and lists as sent (links, covers, media records, notes) — marks the result sensitive
${PAGING_HELP.replace('(default 20)', `(default ${PAGE_DEFAULT}, as the page; at most ${PAGE_MAX}, the largest tried)`)}${PAGE_HELP}
The tabs follow the account's gray switches (VIDEO_REPLAY, NOTE_MATERIAL): a tab that is switched off is reported and not asked for. Both lists are the account's ON-SHELF items.
A boolean filter (--replay, --related) cannot be held to a field of the rows: the platform's own totals are read and must add up (filtered + the other side = all), and the
filter is reported as partial. The keyword is held to each row's item id, 商家编码 and name; the order to create_time (the 直播切片 rows carry none). The account this was built on
has no live replay and no featured note, so the entries of those lists have never been seen: they are counted, their field names listed, and returned as sent only with --raw.
Nothing is switched, bound, associated or removed.
`;

/** The options, checked before anything is sent. */
export function parseOptions(opts) {
    const tab = String(opts.tab ?? 'playback');
    if (!Object.hasOwn(TABS, tab)) throw usageError(`--tab must be one of ${Object.keys(TABS).join(' | ')} (got "${tab}")`);
    const view = String(opts.view ?? 'all');
    if (!VIEWS.includes(view)) throw usageError(`--view must be one of ${VIEWS.join(' | ')} (got "${view}")`);
    const out = { tab, view, order: 'desc', sort: NOTE_SORTS.create_time, raw: Boolean(opts.raw), library: Boolean(opts.library) };
    if (opts.order !== undefined) {
        if (opts.order !== 'asc' && opts.order !== 'desc') throw usageError(`--order must be asc or desc (got "${opts.order}"): the platform silently drops any other direction`);
        out.order = opts.order;
    }
    if (opts.keyword !== undefined) {
        const text = String(opts.keyword).trim();
        if (!text) throw usageError('--keyword needs a text: an item name, id or 商家编码, several separated by commas');
        out.keyword = text;
    }
    if (opts.replay !== undefined) {
        if (!Object.hasOwn(REPLAY_FILTER, opts.replay)) throw usageError(`--replay must be one of ${Object.keys(REPLAY_FILTER).join(' | ')} (got "${opts.replay}")`);
        if (tab !== 'playback') throw usageError('--replay is the 直播切片 tab\'s filter: use --tab playback');
        out.replay = REPLAY_FILTER[opts.replay];
    }
    if (opts.related !== undefined) {
        if (!Object.hasOwn(RELATED_FILTER, opts.related)) throw usageError(`--related must be one of ${Object.keys(RELATED_FILTER).join(' | ')} (got "${opts.related}")`);
        if (tab !== 'note') throw usageError('--related is the 精选笔记 tab\'s filter: use --tab note');
        out.related = RELATED_FILTER[opts.related];
    }
    if (opts.sort !== undefined) {
        if (!Object.hasOwn(NOTE_SORTS, opts.sort)) throw usageError(`--sort must be one of ${Object.keys(NOTE_SORTS).join(' | ')} (got "${opts.sort}")`);
        if (tab !== 'note') throw usageError('--sort is the 精选笔记 tab\'s: the 直播切片 table only has its default order (create_time)');
        out.sort = NOTE_SORTS[opts.sort];
    }
    if (opts.item !== undefined) {
        out.item = assertItemId(opts.item, '--item');
        const clash = [...LIST_OPTIONS, 'view', 'tab'].filter((k) => opts[k] !== undefined);
        if (clash.length) throw usageError(`--item reads one item's material, not a list: drop ${clash.map((k) => `--${k}`).join(', ')}`);
    } else if (out.library) {
        throw usageError('--library is for --item: it reads the 候选笔记库 of one item');
    }
    const listOnly = LIST_OPTIONS.filter((k) => opts[k] !== undefined);
    if (view === 'overview' && out.item === undefined && listOnly.length) throw usageError(`${listOnly.map((k) => `--${k}`).join(', ')} are for the list: use --view list or all`);
    return out;
}

const UNITS = Object.freeze({
    counts: 'items (商品); every count is over the account\'s on-shelf items',
    createTime: 'Unix milliseconds (the product list\'s create_time), shown in Beijing time by the page',
    lastFeaturedNoteTime: 'the page formats it with dayjs as YYYY-MM-DD HH:mm:ss; its unit is not established (no row carries one)',
});

export async function run(opts, ctx) {
    const o = parseOptions(opts);
    const { pageSize, maxPages } = pagingOptions(opts, { defaultSize: PAGE_DEFAULT, maxSize: PAGE_MAX });
    return withPage(opts, ctx, async ({ site, t, timeoutMs }) => {
        const read = (path, extra) => readPlatform(t, req(site, path, extra), { timeoutMs, app: MATERIAL_APP });
        const post = async (path, body) => (await read(path, { method: 'POST', body })).data;
        // the page's own order: the gray switches first, then what the open tab and its cards need
        const cfg = readConfig(await post(MATERIAL_PATHS.config, {}));
        const { tabs, pageOpens } = tabsOf(cfg.flags);
        const result = {
            site: site.id,
            page: {
                switches: cfg.flags, tabs, pageOpens, switchesInAnswer: cfg.switchesInAnswer,
                ...(pageOpens ? {} : { note: 'both tabs are switched off: the page sends the seller to the item list, so nothing else is asked' }),
            },
        };
        if (!pageOpens) return { result: { ...result, problems: [], complete: true } };
        if (o.item !== undefined) return itemRun({ o, post, result, tabs, ctx });
        return pageRun({ o, post, read, result, tabs, pageSize, maxPages, ctx });
    });
}

// ── the page: overview and one tab's list ──

async function pageRun({ o, post, read, result, tabs, pageSize, maxPages, ctx }) {
    const problems = [];
    const checks = [];
    const wantOverview = o.view !== 'list';
    const wantList = o.view !== 'overview';
    const tab = TABS[o.tab];
    const isPlayback = o.tab === 'playback';
    let diagnosis = null;
    if (wantOverview) {
        const overview = {};
        if (tabs.playback.available) {
            const auth = readLiveAuth((await read(MATERIAL_PATHS.liveAuth)).data);
            overview.liveAuth = {
                ...auth,
                pageShows: auth.hasLiveAuth ? 'the 直播切片 list' : '「暂无直播切片 / 去申请直播权限」 instead of the list (the list is still asked for)',
                note: 'the page reads the answer\'s `liveAuth`, which the platform does not send (it sends `has_live_auth`): as written, the page treats every account as permitted',
            };
        }
        diagnosis = {};
        if (tabs.note.available) {
            diagnosis.note = { itemsWithoutFeaturedNote: readTotal(await post(MATERIAL_PATHS.itemsV2, noteCountBody({ related: false })), 'search_item_v2 (diagnosis)'), card: '个商品缺少精选笔记' };
        }
        if (tabs.playback.available) {
            diagnosis.playback = { itemsWithoutValidReplay: readTotal(await post(MATERIAL_PATHS.itemsV3, playbackCountBody({ replay: false })), 'search_item_v3 (diagnosis)'), card: '个商品缺少回看讲解挂件' };
        }
        overview.diagnosis = diagnosis;
        result.overview = overview;
    }
    let rows = [];
    if (wantList) {
        if (!tabs[o.tab].available) {
            result.list = { tab: o.tab, label: tab.label, available: false, reason: `the switch ${tab.flag} is "false": the page does not show this tab and does not ask for its list` };
        } else {
            const rawRows = [];
            const r = await readPages({
                name: `商品素材 ${tab.label}`, pageSize, maxPages, rowKey: (row) => row.itemId,
                readPage: async (page) => {
                    const a = isPlayback
                        ? readPlaybackList(await post(MATERIAL_PATHS.itemsV3, playbackListBody({ page, size: pageSize, keyword: o.keyword ?? '', replay: o.replay, order: o.order })), { size: pageSize })
                        : readNoteList(await post(MATERIAL_PATHS.itemsV2, noteListBody({ page, size: pageSize, keyword: o.keyword ?? '', related: o.related, sort: o.sort, order: o.order })), { size: pageSize });
                    rawRows.push(...a.raw);
                    problems.push(...a.problems);
                    return { list: a.rows, total: a.total };
                },
            });
            noteIncomplete(ctx, `商品素材 ${tab.label}`, r);
            rows = r.rows;
            const filtersChecked = [];
            if (o.keyword !== undefined) filtersChecked.push(checkKeyword(rows, o.keyword));
            // the 精选笔记 rows show a time only when they have a featured note: sorted by 最近关联时间 the rows are held to last_featured_note_time (none of the account's has one)
            const byBind = !isPlayback && o.sort === NOTE_SORTS['bind-time'];
            filtersChecked.push(checkOrder(rows, { field: byBind ? 'lastFeaturedNoteTime' : 'createTime', order: o.order, label: byBind ? o.sort : 'create_time' }));

            // the platform's own counts of the two sides of the boolean filter: a count query is the page's diagnosis request (page_size 1)
            const count = async (value) => readTotal(await post(isPlayback ? MATERIAL_PATHS.itemsV3 : MATERIAL_PATHS.itemsV2,
                isPlayback ? playbackCountBody({ replay: value }) : noteCountBody({ related: value })), `${tab.label} count`);
            const without = isPlayback ? diagnosis?.playback?.itemsWithoutValidReplay : diagnosis?.note?.itemsWithoutFeaturedNote;     // the count for `false`, when the overview read it
            const asked = isPlayback ? o.replay : o.related;
            if (asked !== undefined) {
                const other = asked === true ? (typeof without === 'number' ? without : await count(false)) : await count(true);
                const all = await count(undefined);
                const entry = partitionEntry({
                    filter: isPlayback ? 'replay' : 'related',
                    asked: isPlayback ? (asked ? 'has' : 'none') : (asked ? 'yes' : 'no'),
                    rule: `the filtered total plus the total of the other side (${isPlayback ? 'has_valid_live_replay' : 'exist_featured_note'}) equals the unfiltered total: the platform partitioned the items`,
                    filtered: r.total, complement: other, all, rows: rows.length,
                });
                filtersChecked.push(entry);
                checks.push({ name: `${entry.filter}: the two sides add up to all`, ok: entry.totalCheck.agree, detail: entry.totalCheck });
                if (!entry.totalCheck.agree) {
                    problems.push(`--${entry.filter}: the filtered total (${r.total}) and the other side (${other}) do not add up to the unfiltered total (${all}): the platform may not have applied the filter`);
                }
            }
            if (typeof without === 'number' && o.keyword === undefined) {
                if (asked === undefined) {
                    const ok = without <= r.total;
                    checks.push({ name: 'the diagnosis count is within the list total', ok, detail: { diagnosisWithout: without, listTotal: r.total, derivedWith: r.total - without } });
                    if (!ok) problems.push(`the diagnosis card counts ${without} items without the material, more than the list's ${r.total} items`);
                } else if (asked === false) {
                    const ok = without === r.total;
                    checks.push({ name: 'the list of items without the material equals the diagnosis count', ok, detail: { diagnosisWithout: without, listTotal: r.total } });
                    if (!ok) problems.push(`the list of items without the material has ${r.total} items but the diagnosis card says ${without}`);
                }
            }
            problems.push(...r.problems);
            result.list = {
                tab: o.tab, label: tab.label, available: true, total: r.total, read: r.read, pages: r.pages, complete: r.complete, stop: r.stop,
                columns: ROW_FIELDS[o.tab], rows: o.raw ? rawRows : rows, filtersChecked,
                ...(o.raw ? {} : { withheld: ['seller id', 'images', 'attributes', 'media records and links'] }),
            };
            if (o.raw && rows.length) rawWarning(ctx, 'the items as the platform sends them, with their seller id, images and media records');
        }
    }
    result.checks = checks;
    result.problems = problems;
    result.complete = problems.length === 0 && (!wantList || result.list.available === false || result.list.complete === true);
    result.units = UNITS;
    result.unseen = [
        'live_replay_list[] and available_live_replay_list[] entries (no item of the account has a live replay)',
        'featured_note_count and last_featured_note_time (no item has a featured note)',
    ];
    result.notes = [
        'the 直播切片 rows carry no create_time: the order of that tab cannot be held to the rows',
        'the tab lists are the account\'s on-shelf items (their totals equal the product list\'s 在售 total on the account this was read on)',
    ];
    return { result, sensitive: o.raw && rows.length > 0 };
}

// ── one item ──

async function itemRun({ o, post, result, tabs, ctx }) {
    const problems = [];
    // the drawers open from a row of the list: an unknown item answers ok and empty, so the item is looked up first (and nothing else is asked when it is not there)
    const lookup = tabs.playback.available
        ? readPlaybackList(await post(MATERIAL_PATHS.itemsV3, playbackListBody({ page: 1, size: 1, keyword: o.item })), { size: 1 })
        : readNoteList(await post(MATERIAL_PATHS.itemsV2, noteListBody({ page: 1, size: 1, keyword: o.item })), { size: 1 });
    const hit = lookup.rows.find((r) => r.itemId === o.item);
    if (!hit) {
        throw new XhsError('NOT_FOUND', `item ${o.item} is not among the account's on-shelf items (the material lists show those only); nothing else was asked`,
            { hint: 'Check the id against "xhs items". An unknown id is answered ok and empty by the platform, which would read as "no material".' });
    }
    const detail = { itemId: hit.itemId, name: hit.name, articleNo: hit.articleNo };
    const entries = (rows) => ({
        ...(rows.length ? { fieldNames: fieldNames(rows) } : {}),
        ...(o.raw ? { rows } : rows.length ? { withheld: rows.length } : {}),
    });
    let rawEntries = 0;
    if (tabs.playback.available) {
        const r = readReplays(await post(MATERIAL_PATHS.replays, replaysBody(o.item)));
        problems.push(...r.problems);
        detail.replays = { total: r.total, listed: r.listed, listPresent: r.listPresent, ...entries(r.rows) };
        rawEntries += r.rows.length;
    } else {
        detail.replays = { available: false, reason: `the switch ${TABS.playback.flag} is "false"` };
    }
    if (tabs.note.available) {
        const f = readFeatured(await post(MATERIAL_PATHS.featured, featuredBody(o.item)));
        detail.featuredNotes = { count: f.count, ...entries(f.rows) };
        rawEntries += f.rows.length;
        if (o.library) {
            const byType = {};
            for (const type of Object.keys(NOTE_TYPES)) {
                const n = readNoteLibrary(await post(MATERIAL_PATHS.notes, notesBody(o.item, Number(type))));
                problems.push(...n.problems);
                byType[type] = { label: NOTE_TYPES[type], total: n.total, listed: n.listed, ...entries(n.rows) };
                rawEntries += n.rows.length;
            }
            detail.library = { byType, note: 'the 候选笔记库 of the drawer: notes that can be associated; other accounts\' and buyers\' notes are among them, so they are counted, not listed' };
        }
    } else {
        detail.featuredNotes = { available: false, reason: `the switch ${TABS.note.flag} is "false"` };
    }
    const sensitive = o.raw && rawEntries > 0;
    if (sensitive) rawWarning(ctx, 'the replay and note entries as the platform sends them (links, covers, media records, note authors)');
    return {
        result: {
            ...result, detail, problems, complete: problems.length === 0,
            notes: [
                'the item was looked up in the on-shelf list first; replays and featured notes are the drawers\' own reads (not captured live: the row action that opens them was not clicked)',
                'no replay or note of the account has been seen: their entries are counted and their field names listed, and returned as sent only with --raw',
            ],
        },
        sensitive,
    };
}
