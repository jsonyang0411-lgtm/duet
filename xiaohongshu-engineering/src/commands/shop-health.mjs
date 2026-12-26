// `shop-health`: 店铺 — 店铺体检 (/app-violation/violation-manage/list), 举报用户 (/app-violation/reporting-center) and 发货负反馈 (/app-violation/deliver-goods-negative-feedback);
// the frontend `themisark` (src/ark/shop-health.mjs). Read only: nothing is marked read, appealed, rectified, reported, un-blocked or exported.
//
//   --view health      the shop state card (check_detail) and — when the platform serves the newer page (check_grey_status showRiskviolation) — its 店铺体检 tab: 违规风险, 负反馈风险, 经营建议
//   --view violations  the 违规管理 list: the dictionaries, the unread and pending counts, the rows with the page's filters
//   --view reports     the report scenes and reasons, the reports filed, with --blocklist the 下单黑名单 tab
//   --view feedback    the two natural weeks of 发货负反馈: overview, improvement overview, the items to fix, the reward items
//   --view all         the four (default)

import { usageError } from '../errors.mjs';
import { beijingDayEnd, beijingDayStart, checkDate, todayInShanghai } from '../dates.mjs';
import { checkFieldFilter, unverifiedFilters } from '../filter-report.mjs';
import {
    FEEDBACK_UNITS, GREY_RISK_SCENE, HEALTH_APP, HEALTH_DEFINITIONS, IMPROVE_LABELS, PAGE_MAX, PATHS, REPORT_LIMIT_NOTE, RISK_PAGE_SIZE, SUGGEST_TYPES, VIOLATION_PAGE_DEFAULT, VIOLATION_UNITS, WINDOWS,
    blockUsersQuery, cardAgainstList, checkWindow, checkWindowPair, complaintListBody, encourageBody, greyBody, itemBadcaseBody, logisticsBadcaseBody, pendingCountBody,
    readBadcaseList, readBlockUsers, readComplaintList, readComplaintScenes, readCountOnly, readEncourage, readEntityEnum, readGrey, readHealthDetail, readHighPrice, readRiskAdvice,
    readScoreVersion, readShipImprove, readShipItems, readShipOverall, readStatusEnum, readUserTags, readViolationList, riskListBody, riskSummary, shipImproveBody, shipItemsBody, shipOverallBody,
    unreadCountBody, userTagBody, violationChecks, violationListBody,
} from '../ark/shop-health.mjs';
import { readPlatform } from '../platform.mjs';
import { PAGE_HELP, PAGE_OPTIONS, PAGING_HELP, PAGING_OPTIONS, listOption, noteIncomplete, pagingOptions, rawWarning, readPages, req, withPage } from './named.mjs';

const VIEWS = ['health', 'violations', 'reports', 'feedback', 'all'];
const WINDOW_CHOICES = ['1', '2', 'all'];

export const options = {
    ...PAGE_OPTIONS, ...PAGING_OPTIONS, view: { type: 'string' }, raw: { type: 'boolean' },
    unread: { type: 'boolean' }, pending: { type: 'boolean' }, status: { type: 'list' }, 'entity-type': { type: 'list' }, severe: { type: 'boolean' }, correctable: { type: 'boolean' },
    from: { type: 'string' }, to: { type: 'string' }, blocklist: { type: 'boolean' }, window: { type: 'string' },
};

export const help = `xhs shop-health — 店铺体检 · 举报用户 · 发货负反馈 (read only)

  --view <v>             health | violations | reports | feedback | all (default)
  health:
    the shop state card and, when the platform serves the newer page, the 风险 tab: 违规风险, 负反馈风险 (品质 and 物流, 需整改 and 控流), 高价商品, 经营建议
  violations (the 违规管理 list; the page's own filters, each held to the rows):
    --unread             只看未读 (readMark 0)                 --severe       仅看严重违规
    --status <s,s>       处罚状态: a code or the platform's name (see the dictionary in the result: -1, 0, 1, 2)
    --entity-type <t,t>  违规对象: a code or name (0 店铺, 1 商品, 2 账号, 3 笔记, 4 直播间; 999 全部 is no filter)
    --correctable        可整改                                --from / --to  违规时间, whole days in Beijing time (YYYY-MM-DD)
    --pending            the page's quick filter 待处理 (filterStatus COMPOSITE); alone, as on the page
  reports:
    --blocklist          also the 下单黑名单管理 tab (the count; the users only with --raw)
  feedback:
    --window <w>         1 (上一个自然周) | 2 (上上个自然周) | all (default)
  --raw                  the rows as the platform sends them (a violation's object, its texts and ids) — marks the result sensitive
${PAGING_HELP.replace('(default 20)', `(default ${VIOLATION_PAGE_DEFAULT}, as the page; at most ${PAGE_MAX})`)}${PAGE_HELP}
Counts are rows of the lists as the platform totals them; rates are fractions (1 = 100%); times are Beijing time. The shop state card and the diagnosis banner carry the page's own words.
By default a violation row is the whitelist (id, time, object type, reason, level, status, appeal state, flags, actions, deadlines); the violated object's name, shop id and account id, the
platform's long texts and the id of a shop or account object are named, not shown. The rows of the report, blocklist, negative-feedback, item and advice lists have never been seen
on the account the command was built on: they are counted and their field names reported; --raw returns them. Nothing is marked read, appealed, rectified, reported or exported.
`;

// ── options ──

export function parseOptions(opts) {
    const view = String(opts.view ?? 'all');
    if (!VIEWS.includes(view)) throw usageError(`--view must be one of ${VIEWS.join(' | ')} (got "${view}")`);
    const has = (v) => view === v || view === 'all';
    const f = {
        unread: Boolean(opts.unread), pending: Boolean(opts.pending), severe: Boolean(opts.severe), correctable: Boolean(opts.correctable),
        statusTokens: listOption(opts.status), entityTokens: listOption(opts['entity-type']), from: opts.from, to: opts.to,
    };
    const filterNames = [
        f.unread && 'unread', f.pending && 'pending', f.severe && 'severe', f.correctable && 'correctable', f.statusTokens.length && 'status', f.entityTokens.length && 'entity-type',
        f.from !== undefined && 'from', f.to !== undefined && 'to',
    ].filter(Boolean);
    if (filterNames.length && !has('violations')) throw usageError(`--${filterNames[0]} is a filter of the 违规管理 list: use --view violations or all`);
    if (opts.status !== undefined && f.statusTokens.length === 0) throw usageError('--status needs at least one status');
    if (opts['entity-type'] !== undefined && f.entityTokens.length === 0) throw usageError('--entity-type needs at least one object type');
    if (f.pending && filterNames.length > 1) throw usageError('--pending is the page\'s quick filter 待处理 and is used alone (the page resets every other filter when it is chosen)');
    if (f.from !== undefined) checkDate('from', f.from);
    if (f.to !== undefined) checkDate('to', f.to);
    if (f.from !== undefined && f.to !== undefined && f.to < f.from) throw usageError('--to is before --from');
    if (opts.blocklist && !has('reports')) throw usageError('--blocklist is for the 举报用户 page: use --view reports or all');
    let window = 'all';
    if (opts.window !== undefined) {
        if (!has('feedback')) throw usageError('--window is for 发货负反馈: use --view feedback or all');
        window = String(opts.window);
        if (!WINDOW_CHOICES.includes(window)) throw usageError(`--window must be one of ${WINDOW_CHOICES.join(' | ')} (got "${window}")`);
    }
    return { view, has, filters: f, filterNames, window, blocklist: Boolean(opts.blocklist) };
}

/** A token (a code, or the platform's name) against a dictionary read from the platform; a code or name the platform does not list is refused before the list is asked. */
function resolveCodes(flag, tokens, dictionary, { exclude = [] } = {}) {
    const out = [];
    for (const token of tokens) {
        const byCode = /^-?\d+$/.test(token) ? dictionary.find((e) => e.code === Number(token)) : undefined;
        const hit = byCode ?? dictionary.find((e) => e.name === token);
        if (!hit || exclude.includes(hit.code)) {
            const allowed = dictionary.filter((e) => !exclude.includes(e.code)).map((e) => `${e.code} ${e.name}`).join(', ');
            throw usageError(`--${flag} "${token}" is not one the platform lists (${allowed}); an unknown value would be answered with an empty list, which looks like "none"`);
        }
        out.push(hit.code);
    }
    return [...new Set(out)];
}

// ── what the filters came to on the rows ──

export function violationFiltersChecked({ filters, rows, total, counts }) {
    const out = [];
    const project = (fn) => rows.map((r) => ({ v: fn(r) }));
    const active = [
        filters.unread && 'unread', filters.statuses?.length && 'status', filters.entityTypes?.length && 'entity-type', filters.severe && 'severe', filters.correctable && 'correctable',
        (filters.start !== undefined || filters.end !== undefined) && 'window', filters.pending && 'pending',
    ].filter(Boolean);
    const alone = active.length === 1;
    const totalCheck = (entry, platformCount) => {
        if (alone && typeof platformCount === 'number' && typeof total === 'number') entry.totalCheck = { platformCount, listTotal: total, agree: platformCount === total };
        return entry;
    };
    if (filters.unread) {
        out.push(totalCheck(checkFieldFilter(project((r) => r.readMark), {
            filter: 'unread', asked: 'readMark 0', rule: 'the row\'s readMark is 0 (the page: 0 is unread)', field: 'v', holds: (v) => v === 0, describe: 'readMark 0',
        }), counts?.unread));
    }
    if (filters.statuses?.length) {
        out.push(checkFieldFilter(project((r) => r.status.code), {
            filter: 'status', asked: filters.statuses.join(','), rule: 'the row\'s 处罚状态 is one of those asked', field: 'v', holds: (v) => filters.statuses.includes(v), describe: `处罚状态 in ${filters.statuses.join(',')}`,
        }));
    }
    if (filters.entityTypes?.length) {
        out.push(checkFieldFilter(project((r) => r.entityType.code), {
            filter: 'entity-type', asked: filters.entityTypes.join(','), rule: 'the row\'s 违规对象 is one of those asked', field: 'v', holds: (v) => filters.entityTypes.includes(v), describe: `违规对象 in ${filters.entityTypes.join(',')}`,
        }));
    }
    if (filters.severe) {
        out.push(checkFieldFilter(project((r) => r.severe), {
            filter: 'severe', asked: 'severePunishmentFlag true', rule: 'the row\'s severePunishmentFlag is true', field: 'v', holds: (v) => v === true, describe: 'severePunishmentFlag true',
        }));
    }
    if (filters.correctable) {
        out.push(checkFieldFilter(project((r) => r.correctable), {
            filter: 'correctable', asked: 'correctableFlag true', rule: 'the row\'s correctableFlag is true', field: 'v', holds: (v) => v === true, describe: 'correctableFlag true',
        }));
    }
    if (filters.start !== undefined || filters.end !== undefined) {
        const lo = filters.start;
        const hi = filters.end;
        out.push(checkFieldFilter(project((r) => r.time.ms), {
            filter: 'window', asked: `${filters.from ?? '…'}..${filters.to ?? '…'}`, rule: 'the row\'s violationTime T (ms) satisfies start <= T <= end (the end is the last millisecond of the day)',
            field: 'v', holds: (v) => (lo === undefined || v >= lo) && (hi === undefined || v <= hi), describe: `a violation time within ${filters.from ?? '…'}..${filters.to ?? '…'}`,
        }));
    }
    if (filters.pending) {
        const [e] = unverifiedFilters([{ filter: 'pending', asked: 'filterStatus COMPOSITE' }], rows.length,
            'the quick filter 待处理 is a composite on the platform side; no field of the row says what it was judged on (the count the page shows for it is in counts.pending)');
        totalCheck(e, counts?.pending);
        out.push(e);
    }
    return out;
}

// ── the run ──

export async function run(opts, ctx) {
    const parsed = parseOptions(opts);
    const { has, filters: asked } = parsed;
    const { pageSize, maxPages } = pagingOptions(opts, { defaultSize: VIOLATION_PAGE_DEFAULT, maxSize: PAGE_MAX });
    const raw = Boolean(opts.raw);
    const today = todayInShanghai(ctx.now ? ctx.now() : new Date());
    return withPage(opts, ctx, async ({ site, t, timeoutMs }) => {
        const send = async (path, spec) => (await readPlatform(t, req(site, path, spec), { timeoutMs, app: HEALTH_APP })).data;
        const post = (path, body) => send(path, { method: 'POST', body });
        const get = (path, query) => send(path, { method: 'GET', query });
        const problems = [];
        const result = { site: site.id, view: parsed.view };
        let sensitiveRows = false;
        const complete = [];
        const notes = [];
        const rawRowsOf = (list) => { if (raw && list.length) sensitiveRows = true; return raw ? list : null; };

        // ── 店铺体检 ──
        if (has('health')) {
            const grey = readGrey(await post(PATHS.grey, greyBody()), [GREY_RISK_SCENE]);
            const detail = readHealthDetail(await post(PATHS.checkDetail));
            problems.push(...detail.problems);
            const health = {
                design: {
                    showRiskviolation: grey.flags[GREY_RISK_SCENE],
                    meaning: grey.flags[GREY_RISK_SCENE]
                        ? 'the platform serves the newer page: a 店铺体检 tab (the risk diagnosis) and a 违规管理 tab (--view violations)'
                        : 'the platform serves the 违规管理 list alone (--view violations)',
                },
                status: { ...detail.status, severeViolation: detail.severeViolation, highRiskWarning: detail.highRiskWarning, ...(detail.other.length ? { otherFields: detail.other } : {}) },
                definitions: HEALTH_DEFINITIONS,
                risk: null,
            };
            if (grey.flags[GREY_RISK_SCENE]) {
                // the page's order: the four negative-feedback lists, the violation risk list, the high-price info, the advice
                const itemRectify = readBadcaseList(await post(PATHS.itemBadcase, itemBadcaseBody({ controlFlow: false })), '品质负反馈 需整改', { raw });
                const itemFlow = readBadcaseList(await post(PATHS.itemBadcase, itemBadcaseBody({ controlFlow: true })), '品质负反馈 控流', { raw });
                const logisticsRectify = readBadcaseList(await post(PATHS.logisticsBadcase, logisticsBadcaseBody({ controlFlow: false })), '物流负反馈 需整改', { raw });
                const logisticsFlow = readBadcaseList(await post(PATHS.logisticsBadcase, logisticsBadcaseBody({ controlFlow: true })), '物流负反馈 控流', { raw });
                const lists = [];
                const riskRead = await readPages({
                    name: '违规风险', pageSize: RISK_PAGE_SIZE, maxPages, rowKey: (row) => row.violationId,
                    readPage: async (page) => {
                        const x = readViolationList(await post(PATHS.riskList, riskListBody({ page, pageSize: RISK_PAGE_SIZE })), '违规风险', { raw });
                        lists.push(x);
                        return { list: x.rows, total: x.total };
                    },
                });
                noteIncomplete(ctx, '违规风险', riskRead);
                complete.push(riskRead.complete);
                const price = readHighPrice(await post(PATHS.highPrice));
                const advice = readRiskAdvice(await post(PATHS.riskAdvice), { raw });
                problems.push(...lists.flatMap((x) => x.problems), ...advice.problems);
                const summary = riskSummary({
                    rows: riskRead.rows,
                    badcases: [
                        { count: itemRectify.count, controlFlow: false }, { count: itemFlow.count, controlFlow: true },
                        { count: logisticsRectify.count, controlFlow: false }, { count: logisticsFlow.count, controlFlow: true },
                    ],
                    highPrice: price.highPriceItemNum,
                    advice: advice.shown,
                });
                const withheld = [...new Set(lists.flatMap((x) => x.withheld))].sort();
                const badcase = (label, x, controlFlow, kind) => ({
                    label, kind, controlFlow, count: x.count, read: x.read, rowKeys: x.rowKeys, ...(raw ? { rows: rawRowsOf(x.rows ?? []) } : {}),
                });
                health.risk = {
                    summary: { ...summary, derivedBy: 'page code (the page counts each non-empty negative-feedback list as one row; not a platform field)' },
                    violationRisk: {
                        total: riskRead.total, read: riskRead.read, complete: riskRead.complete, rows: raw ? rawRowsOf(lists.flatMap((x) => x.rawRows ?? [])) : riskRead.rows,
                        ...(withheld.length && !raw ? { withheld } : {}),
                    },
                    negativeFeedback: [
                        badcase('品质负反馈 需整改', itemRectify, false, 'item quality'), badcase('品质负反馈 控流', itemFlow, true, 'item quality'),
                        badcase('物流负反馈 需整改', logisticsRectify, false, 'logistics'), badcase('物流负反馈 控流', logisticsFlow, true, 'logistics'),
                    ],
                    highPrice: { highPriceItemNum: price.highPriceItemNum, fields: price.fields, definition: 'page code: a high-price risk row exists when highPriceItemNum is above 0' },
                    advice: { entries: advice.entries, shown: advice.shown, rowKeys: advice.rowKeys, ...(raw ? { rows: rawRowsOf(advice.rows ?? []) } : {}) },
                };
                for (const b of [itemRectify, itemFlow, logisticsRectify, logisticsFlow]) {
                    if (b.read < b.count) notes.push(`a negative-feedback list has ${b.count} entries and the page reads its first ${b.read} only: the count is the platform's, the rows are page 1`);
                    if (b.read > 0 && !raw) notes.push('negative-feedback rows were read but their shape has never been seen on the account: they are not shown (--raw returns them)');
                }
            } else {
                health.risk = { available: false, reason: 'showRiskviolation is false: the platform serves the list page alone for this account; the diagnosis tab\'s own requests are not sent' };
            }
            result.health = health;
        }

        // ── 违规管理 ──
        if (has('violations')) {
            const statuses = readStatusEnum(await get(PATHS.statusEnum));
            const entityTypes = readEntityEnum(await get(PATHS.entityEnum));
            const reasons = readUserTags(await post(PATHS.userTag, userTagBody()));
            const f = {
                unread: asked.unread, pending: asked.pending, severe: asked.severe, correctable: asked.correctable,
                statuses: resolveCodes('status', asked.statusTokens, statuses),
                entityTypes: resolveCodes('entity-type', asked.entityTokens, entityTypes, { exclude: [999] }),
                ...(asked.from !== undefined ? { start: beijingDayStart(asked.from), from: asked.from } : {}),
                ...(asked.to !== undefined ? { end: beijingDayEnd(asked.to), to: asked.to } : {}),
            };
            const unread = readCountOnly(await post(PATHS.violationList, unreadCountBody()), '未读数');
            const pending = readCountOnly(await post(PATHS.violationList, pendingCountBody()), '待处理数');
            const lists = [];
            const r = await readPages({
                name: '违规列表', pageSize, maxPages, rowKey: (row) => row.violationId,
                readPage: async (page) => {
                    const x = readViolationList(await post(PATHS.violationList, violationListBody({ page, pageSize, filters: f })), '违规列表', { raw });
                    lists.push(x);
                    return { list: x.rows, total: x.total };
                },
            });
            noteIncomplete(ctx, '违规列表', r);
            complete.push(r.complete);
            const filtered = parsed.filterNames.length > 0;
            const counts = { unread, pending, total: filtered ? null : r.total };
            const vc = violationChecks({ rows: r.rows, statuses, entityTypes, reasons, unread, pending, total: r.total, complete: r.complete, filtered });
            problems.push(...lists.flatMap((x) => x.problems), ...vc.problems);
            const checks = vc.checks;
            const checked = violationFiltersChecked({ filters: f, rows: r.rows, total: r.total, counts });
            for (const e of checked) if (e.totalCheck && !e.totalCheck.agree) problems.push(`--${e.filter}: the list total (${e.totalCheck.listTotal}) is not the platform's own count (${e.totalCheck.platformCount})`);
            const withheld = [...new Set(lists.flatMap((x) => x.withheld))].sort();
            result.violations = {
                dictionaries: { statuses, entityTypes, reasons },
                counts,
                total: r.total, read: r.read, pages: r.pages, complete: r.complete, stop: r.stop, filtersChecked: checked, checks,
                filters: {
                    unread: f.unread, pending: f.pending, severe: f.severe, correctable: f.correctable, statuses: f.statuses, entityTypes: f.entityTypes, from: f.from ?? null, to: f.to ?? null,
                },
                rows: raw ? rawRowsOf(lists.flatMap((x) => x.rawRows ?? [])) : r.rows,
                ...(withheld.length && !raw ? { withheld } : {}),
                units: VIOLATION_UNITS,
            };
            if (f.start !== undefined || f.end !== undefined) result.violations.window = { startMs: f.start ?? null, endMs: f.end ?? null, timezone: 'Asia/Shanghai', end: 'inclusive (the last millisecond of the day)' };
        }

        // ── 举报用户 ──
        if (has('reports')) {
            const scenes = readComplaintScenes(await post(PATHS.complaintScene, {}));
            const lists = [];
            const r = await readPages({
                name: '举报单', pageSize, maxPages,
                readPage: async (page) => {
                    const x = readComplaintList(await post(PATHS.complaintList, complaintListBody({ page, pageSize })), { raw });
                    lists.push(x);
                    return { list: x.list, total: x.total };
                },
            });
            noteIncomplete(ctx, '举报单', r);
            complete.push(r.complete);
            const keys = [...new Set(lists.flatMap((x) => x.rowKeys))].sort();
            result.reports = {
                scenes,
                dailyLimit: REPORT_LIMIT_NOTE,
                list: { total: r.total, read: r.read, pages: r.pages, complete: r.complete, stop: r.stop, rowKeys: keys, ...(raw ? { rows: rawRowsOf(r.rows) } : {}) },
                filters: 'none: the list is the page\'s own load (all statuses, all reasons); the account the command was built on has no report, so no filter could be checked against a row',
            };
            if (r.read > 0 && !raw) notes.push('reports were read but their shape has never been seen on the account: they are counted and their field names reported (--raw returns them: the targets are consumers)');
            if (parsed.blocklist) {
                const bl = [];
                const b = await readPages({
                    name: '下单黑名单', pageSize, maxPages,
                    readPage: async (page) => {
                        const x = readBlockUsers(await get(PATHS.blockUsers, blockUsersQuery({ page, pageSize })), { raw });
                        bl.push(x);
                        return { list: x.list, total: x.total };
                    },
                });
                noteIncomplete(ctx, '下单黑名单', b);
                complete.push(b.complete);
                result.reports.blocklist = { total: b.total, read: b.read, pages: b.pages, complete: b.complete, rowKeys: [...new Set(bl.flatMap((x) => x.rowKeys))].sort(), ...(raw ? { rows: rawRowsOf(b.rows) } : {}) };
                if (b.read > 0 && !raw) notes.push('blocked users were read: they are users (nickname, user id), so they are counted and not shown (--raw returns them)');
            }
        }

        // ── 发货负反馈 ──
        if (has('feedback')) {
            const version = readScoreVersion(await post(PATHS.scoreVersion, {}));
            const windows = parsed.window === 'all' ? [1, 2] : [Number(parsed.window)];
            const readings = [];
            const out = [];
            for (const w of windows) {
                const overall = readShipOverall(await post(PATHS.shipOverall, shipOverallBody(w)), w);
                const c = checkWindow(overall, today);
                problems.push(...c.problems);
                readings.push(overall);
                const improve = readShipImprove(await post(PATHS.shipImprove, shipImproveBody(w)), w);
                const items = {};
                for (const type of Object.values(SUGGEST_TYPES)) {
                    const lists = [];
                    const r = await readPages({
                        name: `${type.label} (窗口 ${w})`, pageSize, maxPages,
                        readPage: async (page) => {
                            const x = readShipItems(await post(PATHS.shipItems, shipItemsBody({ window: w, suggestType: type.code, page, pageSize })), `${type.label} 窗口 ${w}`, { raw });
                            lists.push(x);
                            return { list: x.list, total: x.total };
                        },
                    });
                    noteIncomplete(ctx, `${type.label} (窗口 ${w})`, r);
                    complete.push(r.complete);
                    items[type.key] = {
                        label: type.label, suggestType: type.code, total: r.total, read: r.read, pages: r.pages, complete: r.complete, stop: r.stop,
                        rowKeys: [...new Set(lists.flatMap((x) => x.rowKeys))].sort(), ...(raw ? { rows: rawRowsOf(r.rows) } : {}),
                    };
                    if (r.read > 0 && !raw) notes.push(`${type.label} rows were read but their shape has never been seen on the account: they are counted and their field names reported (--raw returns them)`);
                }
                const cards = [
                    cardAgainstList({ label: `${SUGGEST_TYPES[1].label}: the improvement overview's card against the list total`, card: improve.shown.mustItemCount, listTotal: items.must.total }),
                    cardAgainstList({ label: `${SUGGEST_TYPES[2].label}: the improvement overview's card against the list total`, card: improve.shown.suggestItemCnt, listTotal: items.suggest.total }),
                ];
                for (const k of cards) if (!k.agree) problems.push(`window ${w}: ${k.label} (${k.card} against ${k.listTotal})`);
                out.push({
                    window: w, label: WINDOWS[w].label,
                    overview: {
                        period: overall.period, shipRate: overall.shipRate, industryAverage: overall.industryAverage, multipleOfIndustryAverage: overall.multipleOfIndustryAverage,
                        changeFromPreviousWeek: overall.changeFromPreviousWeek, negativeFeedbackOrders: overall.negativeFeedbackOrders, paidOrders: overall.paidOrders,
                        diagnosis: overall.diagnosis, ...(overall.other.length ? { otherFields: overall.other } : {}),
                    },
                    improvement: {
                        shown: improve.shown, labels: IMPROVE_LABELS, notShownByPage: improve.notShown, statesItsWindow: improve.statesItsWindow, answeredWindowCode: improve.answeredWindowCode,
                        ...(improve.otherNames.length ? { otherFields: improve.otherNames } : {}),
                    },
                    items,
                    checks: { ...c.checks, cards },
                });
            }
            let adjacent = null;
            if (readings.length === 2) {
                const pair = checkWindowPair(readings[0], readings[1]);
                problems.push(...pair.problems);
                adjacent = pair.adjacent;
            }
            const rewardLists = [];
            const reward = await readPages({
                name: '可获得奖励商品', pageSize, maxPages, firstPage: 0,
                readPage: async (index) => {
                    const x = readEncourage(await post(PATHS.encourage, encourageBody({ index, pageSize })), { raw });
                    rewardLists.push(x);
                    return { list: x.list, total: x.total };
                },
            });
            noteIncomplete(ctx, '可获得奖励商品', reward);
            complete.push(reward.complete);
            result.feedback = {
                scoreVersion: version,
                windows: out,
                windowsAdjacent: adjacent,
                rewardItems: {
                    total: reward.total, read: reward.read, pages: reward.pages, complete: reward.complete, stop: reward.stop, allItemTotal: rewardLists[0]?.allItemTotal ?? null,
                    rowKeys: [...new Set(rewardLists.flatMap((x) => x.rowKeys))].sort(), ...(raw ? { rows: rawRowsOf(reward.rows) } : {}),
                    note: 'selected_date SEVEN_DAYS, as the page; all_item_total is not read by the page (by its name: every item of the shop), the page\'s card and pager use total',
                },
                units: FEEDBACK_UNITS,
            };
            if (reward.read > 0 && !raw) notes.push('reward items were read but their shape has never been seen on the account: they are counted and their field names reported (--raw returns them)');
            if (out.some((w) => !w.improvement.statesItsWindow)) {
                notes.push('ship_improve_overall does not state the window it answers: its own timeWindowCode is not the one asked (answeredWindowCode in each window); whether the platform applies the parameter is not established by the answer');
            }
        }

        if (raw && sensitiveRows) rawWarning(ctx, 'the rows as the platform sends them: violations (the violated object, its texts and ids), reports, blocked users');
        result.problems = problems;
        result.complete = problems.length === 0 && complete.every(Boolean);
        result.notes = [
            'nothing is marked read, appealed, rectified, reported, un-blocked or exported; the state card and diagnosis are the page\'s own readings',
            ...new Set(notes),
        ];
        return { result, sensitive: raw && sensitiveRows };
    });
}
