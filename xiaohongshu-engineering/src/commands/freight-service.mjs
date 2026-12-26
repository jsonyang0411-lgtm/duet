// `freight-service`: the 运费宝 page (/app-order/freightService, frontend fulfillmentserviceark) — what it shows the shop now (read only).
//
//   --view overview   (default) the eight reads the page makes on load: tabs, the service state, the quote and activities, the one-year statistics and the platform's seller count, the
//                     notice banner, the close-service reasons, the FAQ
//   --view records    the 服务记录 tab: the data board (补贴单量 / 补贴金额 of a window) and the policy records with the page's filters
//   --view items      the 商品维度 tab (--tab TOTAL | OPEN, --search): the shop's items with their service state
//   --view checks     the two pre-checks the page makes before its open modal (deposit / balance, risk control) — it only reads the platform's verdict, nothing is opened
//   --view log        the 操作日志 modal (rows withheld without --raw: they carry the operator's name); asked by name only — it is NOT part of `all`: its answer has not been read live
//   --view all        overview, records and items (checks and log only by name)
//
// Nothing is switched: opening / closing the service, the item-dimension switch and the annual-frame upgrade are writes that are not built (src/ark/freight-service.mjs).

import { createHash } from 'node:crypto';
import { addMonths, beijingDayEnd, beijingDayStart, checkDate, todayInShanghai } from '../dates.mjs';
import { usageError, XhsError } from '../errors.mjs';
import { filterEntry, settle, unverifiedFilters, unverifiedRow, checkFieldFilter } from '../filter-report.mjs';
import { PACKAGE_ID } from '../ark/freight-insurance.mjs';
import {
    FAQ_KEY, INSURANCE_TYPES, ITEM_TABS, RECORD_STATUSES, SERVICE_APP, SERVICE_PATHS, SERVICE_UNITS,
    itemsQuery, kvQuery, monthToDateWindow, oneYearWindow, openCheckRefusal, operationLogBody, privilegeQuery, readCancelReasons, readFaq, readItems, readKv, readNotice, readOpenCheck, readOperationLog,
    readPlatformStatistics, readPrivilegeActivity, readRecords, readRiskCheck, readSellerStatistics, readServiceStatus, readTabs, recordsQuery, sellerStatisticsQuery,
} from '../ark/freight-service.mjs';
import { readPlatform } from '../platform.mjs';
import { PAGE_HELP, PAGE_OPTIONS, PAGING_OPTIONS, noteIncomplete, pagingOptions, rawWarning, readPages, req, withPage } from './named.mjs';

const VIEWS = ['overview', 'records', 'items', 'checks', 'log', 'all'];
const PAGE_SIZE_DEFAULT = 10;
const STATUS_NAMES = Object.freeze({ waiting: 1, effect: 2, compensated: 3, abnormal: 4, canceled: 5, ended: 6, 'effect-abnormal': 7 });
const INSURANCE_TYPE_NAMES = Object.freeze({ seller: 1, platform: 2 });

export const options = {
    ...PAGE_OPTIONS, ...PAGING_OPTIONS, view: { type: 'string' }, tab: { type: 'string' }, search: { type: 'string' }, status: { type: 'string' }, 'insurance-type': { type: 'string' },
    package: { type: 'string' }, 'effect-from': { type: 'string' }, 'effect-to': { type: 'string' }, 'claim-from': { type: 'string' }, 'claim-to': { type: 'string' },
    'board-from': { type: 'string' }, 'board-to': { type: 'string' }, raw: { type: 'boolean' },
};

export const help = `xhs freight-service — the 运费宝 page: what it shows the shop now (read only)

  --view <v>           overview (default) | records | items | checks | log | all (= overview + records + items; checks and log only by name)
  overview:            the page's eight load reads — tabs, service state, the quote and the activities the shop can join, 近1年 statistics, the platform's seller count, the notice,
                       the close-service reasons (the platform's retention words included), the FAQ
  records:             the 服务记录 tab: the board (补贴单量, 补贴金额; --board-from/--board-to, default this month) and the policy records
    --status <s>       all | 1..7 | waiting | effect | compensated | abnormal | canceled | ended | effect-abnormal (default effect = 生效中, as the page)
    --insurance-type   seller (商家版, default) | platform (平台版)
    --package <id>     订单号
    --effect-from/--effect-to <YYYY-MM-DD>   生效起始时间 (both; within the last year, as the page's picker)
    --claim-from/--claim-to <YYYY-MM-DD>     补贴时间 (both)
  items:               the 商品维度 tab (the page shows it only when the tab list has an ITEM tab)
    --tab <t>          TOTAL (default) | OPEN   --search <text>   商品名称 / 商品ID
  checks:              carriage_insurance/check (deposit / balance pre-check) and sltms/pre_check_open_carriage_insurance (risk control) — verdicts only
  log:                 list_seller_operation_log (the seller id it needs is read from seller/info/v2 and never printed). Only by name: not part of all — no answer of it has been read live yet
  --raw                the platform's answers as they are (item names, record rows, log rows included) — marks the result sensitive
  --page-size <n>      rows per request for items / records / log (default 10, at most 20)
  --pages <n> | --all  how many pages (default 1) | every page, up to --max-pages (default 50)
${PAGE_HELP}
Amounts: premiums, the balance and the subsidy amount are 分 (the page divides by 100 and prints 元). Times are Beijing time. A flag or list the answer does not carry is "not answered",
never false / empty. Rows of the record list and the operation log have not been seen on the checked account (it has no policy): their shape is the page code's.
`;

/** The value of a status option → a number 1..7, or null for "all". */
function statusOption(value) {
    if (value === undefined) return 2;
    const v = String(value).toLowerCase();
    if (v === 'all') return null;
    if (Object.hasOwn(STATUS_NAMES, v)) return STATUS_NAMES[v];
    if (/^[1-7]$/.test(v)) return Number(v);
    throw usageError(`--status must be all, 1..7 or one of ${Object.keys(STATUS_NAMES).join(' | ')} (got "${value}")`);
}

function rangeOption(opts, from, to, today) {
    const a = opts[from];
    const b = opts[to];
    if (a === undefined && b === undefined) return null;
    if (a === undefined || b === undefined) throw usageError(`--${from} and --${to} go together (the page's picker gives both ends)`);
    checkDate(from, a);
    checkDate(to, b);
    if (b < a) throw usageError(`--${to} ${b} is before --${from} ${a}`);
    const earliest = addMonths(today, -12);
    if (a < earliest || b > today) throw usageError(`--${from}/--${to} must lie within the last year (${earliest} .. ${today}), as the page's date picker allows`);
    return { from: a, to: b, startMs: beijingDayStart(a), endMs: beijingDayEnd(b) };
}

export function parseOptions(opts, now = new Date()) {
    const view = String(opts.view ?? 'overview');
    if (!VIEWS.includes(view)) throw usageError(`--view must be one of ${VIEWS.join(' | ')} (got "${view}")`);
    // `log` and `checks` only by name: the log's answer was never read live, and the two pre-checks are what the page asks when its open button is pressed (read once each, 2026-10-13)
    const has = (v) => view === v || (view === 'all' && v !== 'log' && v !== 'checks');
    const today = todayInShanghai(now);
    const only = (names, v) => {
        const given = names.filter((n) => opts[n] !== undefined);
        if (given.length && !has(v)) throw usageError(`--${given[0]} is for --view ${v} (or all)`);
    };
    only(['tab', 'search'], 'items');
    only(['status', 'insurance-type', 'package', 'effect-from', 'effect-to', 'claim-from', 'claim-to', 'board-from', 'board-to'], 'records');
    let tab = ITEM_TABS.TOTAL;
    if (opts.tab !== undefined) {
        const t = String(opts.tab).toUpperCase();
        if (!Object.values(ITEM_TABS).includes(t)) throw usageError(`--tab must be TOTAL or OPEN (got "${opts.tab}")`);
        tab = t;
    }
    if (opts.search !== undefined && String(opts.search).trim() === '') throw usageError('--search needs a text');
    let insuranceType = 1;
    if (opts['insurance-type'] !== undefined) {
        const t = String(opts['insurance-type']).toLowerCase();
        if (Object.hasOwn(INSURANCE_TYPE_NAMES, t)) insuranceType = INSURANCE_TYPE_NAMES[t];
        else if (/^[12]$/.test(t)) insuranceType = Number(t);
        else throw usageError(`--insurance-type must be seller or platform (got "${opts['insurance-type']}")`);
    }
    if (opts.package !== undefined && !PACKAGE_ID.test(String(opts.package))) throw usageError(`--package "${opts.package}" is not a package id (P and digits, as "orders" lists them)`);
    const paging = ['page-size', 'pages', 'all', 'max-pages'].some((k) => opts[k] !== undefined);
    if (paging && !(has('items') || has('records') || has('log'))) throw usageError('the paging options are for --view items, records or log (or all, which does not include log)');
    return {
        view, has, tab, search: opts.search === undefined ? undefined : String(opts.search).trim(), status: statusOption(opts.status), insuranceType, packageId: opts.package,
        effect: rangeOption(opts, 'effect-from', 'effect-to', today), claim: rangeOption(opts, 'claim-from', 'claim-to', today), board: rangeOption(opts, 'board-from', 'board-to', today),
    };
}

const fenText = (fen) => (fen / 100).toFixed(2);

export async function run(opts, ctx) {
    const now = ctx.now ? ctx.now() : new Date();
    const parsed = parseOptions(opts, now);
    const { has } = parsed;
    const { pageSize, maxPages } = pagingOptions(opts, { defaultSize: PAGE_SIZE_DEFAULT, maxSize: 20 });
    const raw = Boolean(opts.raw);
    if (raw) rawWarning(ctx, 'the platform\'s answers as sent (item names and pictures, record rows, operation-log rows with the operator\'s name)');
    return withPage(opts, ctx, async ({ site, t, timeoutMs }) => {
        const send = (path, spec) => readPlatform(t, req(site, path, spec), { timeoutMs, app: SERVICE_APP });
        const get = async (path, query) => (await send(path, { method: 'GET', ...(query ? { query } : {}) })).data;
        const result = { site: site.id, view: parsed.view };
        const rawAnswers = {};
        const keep = (key, data) => { if (raw) rawAnswers[key] = data; return data; };
        const problems = [];
        const notes = [];
        const filtersChecked = [];
        const complete = [];

        if (has('overview')) {
            const tabs = readTabs(keep('tab', await get(SERVICE_PATHS.tab)));
            const reasons = readCancelReasons(keep('listCancelReason', await get(SERVICE_PATHS.cancelReasons)));
            const win = oneYearWindow(now);
            const seller = readSellerStatistics(keep('sellerStatistics', await get(SERVICE_PATHS.sellerStatistics, sellerStatisticsQuery(win))));
            const platform = readPlatformStatistics(keep('platformStatistics', await get(SERVICE_PATHS.platformStatistics)));
            const notice = readNotice(keep('notice', await get(SERVICE_PATHS.notice)));
            const service = readServiceStatus(keep('serviceStatus', await get(SERVICE_PATHS.status)), now);
            const privilege = readPrivilegeActivity(keep('privilegeActivity', await get(SERVICE_PATHS.privilege, privilegeQuery(now.getTime()))));
            const kv = readKv(keep('kvFaq', await get(SERVICE_PATHS.kv, kvQuery([FAQ_KEY]))), [FAQ_KEY]);
            const faq = kv.docs[FAQ_KEY] === null ? null : readFaq(kv.docs[FAQ_KEY]);
            if (faq === null) problems.push(`kv/common did not answer ${FAQ_KEY}`);
            problems.push(...reasons.problems);

            const crossChecks = [];
            if (privilege.enabled !== undefined) {
                const agree = privilege.enabled === service.enabled;
                crossChecks.push({
                    check: 'the service state\'s carriage_insurance_enabled equals the activity record\'s carriage_insurance_enabled', service: service.enabled, activityRecord: privilege.enabled, agree,
                });
                if (!agree) problems.push('get_seller_carriage_insurance_v2 and privilege_activity state different carriage_insurance_enabled values');
            }
            if (tabs.unknownTabValues.length) notes.push(`the tab list names values the page code does not know: ${tabs.unknownTabValues.join(', ')}`);
            const { quote } = privilege;
            result.overview = {
                tabs,
                service,
                quote: {
                    ...quote,
                    pageShows: {
                        premiumYuan: fenText(quote.redPremiumFen),
                        ...(quote.redOriginPremiumFen !== undefined ? { originPremiumYuan: fenText(quote.redOriginPremiumFen) } : {}),
                        ...(quote.economyPremiumFen !== undefined ? { economyPremiumYuan: fenText(quote.economyPremiumFen) } : {}),
                        ...(quote.economyOriginPremiumFen !== undefined ? { economyOriginPremiumYuan: fenText(quote.economyOriginPremiumFen) } : {}),
                        financeYuan: fenText(service.financeBalanceFen),
                        note: 'the page divides the premiums by 100 and prints 「X 元/单」; computed here the same way (source: page code)',
                    },
                },
                activities: { applicable: privilege.applicable, applied: privilege.applied },
                annualFrame: privilege.annualFrame,
                ...(privilege.cancelAction ? { cancelAction: privilege.cancelAction } : {}),
                pageTexts: privilege.pageTexts ?? null,
                statistics: {
                    window: { from: win.from, to: win.to, startMs: win.startMs, endMs: win.endMs, askedBy: 'the page (近1年)', echoedByPlatform: false },
                    insuranceNum: seller.insuranceNum,
                    claimNum: seller.claimNum,
                    ...(seller.claimAmountFen !== undefined ? { claimAmountFen: seller.claimAmountFen, claimAmountYuan: fenText(seller.claimAmountFen) } : {}),
                    platformSellerNum: platform.platformSellerNum,
                    platformSellerWan: platform.platformSellerWan,
                },
                notifications: notice.notifications,
                cancelReasons: { open: reasons.open, reasons: reasons.reasons },
                faq,
            };
            const otherFields = {};
            for (const [name, v] of Object.entries({ tab: tabs, serviceStatus: service, privilegeActivity: privilege, sellerStatistics: seller, platformStatistics: platform, notice })) {
                if (v.otherFields?.length) otherFields[name] = v.otherFields;
            }
            if (Object.keys(otherFields).length) result.overview.otherFields = otherFields;
            result.crossChecks = crossChecks;
        }

        if (has('records')) {
            const queryOf = (pageIndex) => recordsQuery({
                pageIndex, pageSize, status: parsed.status ?? undefined, insuranceType: parsed.insuranceType, packageId: parsed.packageId,
                effectFromMs: parsed.effect?.startMs, effectToMs: parsed.effect?.endMs, claimFromMs: parsed.claim?.startMs, claimToMs: parsed.claim?.endMs,
            });
            const boardWin = parsed.board ?? monthToDateWindow(now);
            const board = readSellerStatistics(keep('boardStatistics', await get(SERVICE_PATHS.sellerStatistics, sellerStatisticsQuery({ startMs: boardWin.startMs, endMs: boardWin.endMs, board: true }))), { board: true });
            const rowsSeen = [];
            const list = await readPages({
                name: '运费宝 service records', pageSize, maxPages, firstPage: 1, rowKey: null,
                readPage: async (pageIndex) => {
                    const data = keep(`records[${pageIndex}]`, await get(SERVICE_PATHS.records, queryOf(pageIndex)));
                    const page = readRecords(data);
                    rowsSeen.push(...page.rows);
                    if (page.rows.length > pageSize) problems.push(`records: page ${pageIndex} returned ${page.rows.length} rows for a page size of ${pageSize}`);
                    return { list: page.rows, total: page.total };
                },
            });
            noteIncomplete(ctx, '运费宝 service records', list);
            complete.push(list.complete);
            problems.push(...list.problems);

            // the filters: judged on the rows by the page's own column meanings — none has been seen on this account, so they say so
            const asked = [];
            if (parsed.status !== null) asked.push({ filter: 'status', asked: parsed.status });
            if (parsed.packageId) asked.push({ filter: 'package', asked: parsed.packageId });
            if (parsed.effect) asked.push({ filter: 'effect window', asked: `${parsed.effect.from} .. ${parsed.effect.to}` });
            if (parsed.claim) asked.push({ filter: 'claim window', asked: `${parsed.claim.from} .. ${parsed.claim.to}` });
            asked.push({ filter: 'insurance type', asked: parsed.insuranceType });
            const checked = [];
            for (const a of asked) {
                if (a.filter === 'status') {
                    checked.push(checkFieldFilter(rowsSeen, { filter: 'status', asked: a.asked, rule: 'a row\'s status equals the status asked (the 服务状态 column)', field: 'status', holds: (v) => v === a.asked, describe: `status ${a.asked}` }));
                } else if (a.filter === 'effect window' || a.filter === 'claim window') {
                    const win = a.filter === 'effect window' ? parsed.effect : parsed.claim;
                    const field = a.filter === 'effect window' ? 'effectiveDate' : 'giveMoneyAt';
                    const e = filterEntry(a.filter, a.asked, `the row's ${field} lies inside the window (closed interval; the column the page labels ${a.filter === 'effect window' ? '生效时间' : '补贴时间'})`, 'inferred');
                    for (const r of rowsSeen) {
                        const v = r[field]?.ms;
                        if (typeof v !== 'number') { unverifiedRow(e, 'field_missing', `${field} is absent`); continue; }
                        if (v < win.startMs || v > win.endMs) {
                            throw new XhsError('SCHEMA_MISMATCH', `a record's ${field} lies outside the ${a.filter} asked; the platform did not apply that filter`, { hint: 'Nothing was returned.' });
                        }
                        e.rows_checked += 1;
                    }
                    checked.push(settle(e, rowsSeen.length));
                } else {
                    checked.push(...unverifiedFilters([a], rowsSeen.length, a.filter === 'package'
                        ? 'the row\'s 订单号 column is policyNo and no row has been seen: that policyNo is the package id is not established'
                        : 'no row has been seen, and the row field that names the version (商家版 / 平台版) is not known'));
                }
            }
            filtersChecked.push(...checked);
            result.records = {
                board: {
                    window: { from: boardWin.from, to: boardWin.to, startMs: boardWin.startMs, endMs: boardWin.endMs, askedBy: parsed.board ? 'option' : 'the page\'s default (this month to 23:59:59 today)' },
                    claimNum: board.claimNum,
                    claimAmountFen: board.claimAmountFen,
                    claimAmountYuan: fenText(board.claimAmountFen),
                },
                filters: { status: parsed.status === null ? 'all' : { code: parsed.status, label: RECORD_STATUSES[parsed.status] }, insuranceType: { code: parsed.insuranceType, name: INSURANCE_TYPES[parsed.insuranceType] } },
                total: list.total, read: list.read, pages: list.pages, complete: list.complete,
                rows: list.rows,
                shapeSource: 'page code (no record has been seen: the account has no policy)',
            };
            if (list.total === 0) notes.push('records: no policy record for these filters — the row shape is the page code\'s and has not been seen');
        }

        if (has('items')) {
            const itemRaw = [];
            let total = null;
            const list = await readPages({
                name: '运费宝 items', pageSize, maxPages, firstPage: 1, rowKey: (r) => r.itemId,
                readPage: async (pageNo) => {
                    const data = keep(`items[${pageNo}]`, await get(SERVICE_PATHS.items, itemsQuery({ pageNo, pageSize, tab: parsed.tab, search: parsed.search })));
                    const page = readItems(data);
                    itemRaw.push(...page.rawRows);
                    total = page.total;
                    if (page.rows.length > pageSize) problems.push(`items: page ${pageNo} returned ${page.rows.length} rows for a page size of ${pageSize}`);
                    return { list: page.rows, total: page.total };
                },
            });
            noteIncomplete(ctx, '运费宝 items', list);
            complete.push(list.complete);
            problems.push(...list.problems);

            // the tab: an OPEN row that says 未开通 contradicts it; the TOTAL tab has nothing to be held to. The search: a row must contain it in its id or its name (the name is checked, not output).
            const tabEntry = filterEntry('tab', parsed.tab, parsed.tab === ITEM_TABS.OPEN ? 'no row listed under 已开通商品 states 未开通 (the only open / not-open words seen are 未开通 = status 0)' : 'none — the TOTAL tab lists every item', 'partial');
            for (const r of list.rows) {
                if (parsed.tab !== ITEM_TABS.OPEN) { unverifiedRow(tabEntry, 'no_row_check', 'the TOTAL tab states nothing a row could be held to'); continue; }
                if (r.serviceStatusText === null) { unverifiedRow(tabEntry, 'field_missing', 'carriage_insurance_status_text is absent'); continue; }
                if (r.serviceStatusText === '未开通') {
                    throw new XhsError('SCHEMA_MISMATCH', `an item listed under the 已开通 tab says 未开通; the platform did not apply the tab`, { hint: 'Nothing was returned.' });
                }
                tabEntry.rows_checked += 1;
            }
            filtersChecked.push(settle(tabEntry, list.rows.length));
            if (parsed.search !== undefined) {
                const e = filterEntry('search', parsed.search, 'the item id or the item name contains the text asked', 'inferred');
                for (const r of itemRaw) {
                    const id = r.item_id ?? r.itemId;
                    const name = r.item_name ?? r.itemName;
                    if (typeof id !== 'string' && typeof name !== 'string') { unverifiedRow(e, 'field_missing', 'neither item_id nor item_name'); continue; }
                    if (!(typeof id === 'string' && id.includes(parsed.search)) && !(typeof name === 'string' && name.includes(parsed.search))) {
                        throw new XhsError('SCHEMA_MISMATCH', 'an item does not contain the search text in its id or name; the platform did not apply the search', { hint: 'Nothing was returned.' });
                    }
                    e.rows_checked += 1;
                }
                filtersChecked.push(settle(e, itemRaw.length));
            }
            result.items = {
                tab: parsed.tab, ...(parsed.search !== undefined ? { search: parsed.search } : {}), total, read: list.read, pages: list.pages, complete: list.complete,
                rows: list.rows,
                byServiceStatus: list.rows.reduce((m, r) => { const k = r.serviceStatusText || String(r.serviceStatus); m[k] = (m[k] ?? 0) + 1; return m; }, {}),
                withheld: 'item name, picture, price text and stock text (--raw)',
            };
        }

        if (has('checks')) {
            let openCheck;
            try {
                openCheck = readOpenCheck(keep('openCheck', await get(SERVICE_PATHS.openCheck)));
            } catch (err) {
                const m = err?.code === 'PLATFORM_ERROR' && err.platformStated === true ? /answered code (\d+): (.*)$/.exec(err.message) : null;
                const refusal = m ? openCheckRefusal(Number(m[1]), m[2]) : null;
                if (!refusal) throw err;
                openCheck = refusal;
            }
            const risk = readRiskCheck(keep('riskCheck', await get(SERVICE_PATHS.riskCheck)));
            result.checks = {
                openCheck,
                riskCheck: risk,
                meaning: 'these are the two reads the page makes when the open button is pressed, before any open request; this command presses nothing. A pre-check that passes is not an opening',
            };
        }

        if (has('log')) {
            const sellerInfo = await get(SERVICE_PATHS.sellerInfo);
            const sellerId = sellerInfo?.seller_id;
            if (typeof sellerId !== 'string' || sellerId === '') {
                throw new XhsError('SCHEMA_MISMATCH', 'seller/info/v2 answered without a seller_id, which the operation log request carries; nothing was returned', { hint: 'The response shape may have changed.' });
            }
            let fieldNames = [];
            const logRows = [];
            const list = await readPages({
                name: '运费宝 operation log', pageSize, maxPages, firstPage: 1,
                readPage: async (pageNum) => {
                    const out = await send(SERVICE_PATHS.operationLog, { method: 'POST', body: operationLogBody({ pageNum, pageSize, sellerId }) });
                    keep(`operationLog[${pageNum}]`, { data: out.data, total: out.env.json?.total });
                    const page = readOperationLog({ data: out.data, total: out.env.json?.total }, { raw });
                    fieldNames = [...new Set([...fieldNames, ...page.fieldNames])].sort();
                    if (raw) logRows.push(...page.rawRows);
                    // the rows are withheld: a fingerprint of each stands in for it, so that a page the platform repeats is still caught by the pager
                    return { list: page.rawRows.map((row) => ({ fingerprint: createHash('sha256').update(JSON.stringify(row)).digest('hex') })), total: page.total };
                },
            });
            noteIncomplete(ctx, '运费宝 operation log', list);
            complete.push(list.complete);
            problems.push(...list.problems);
            result.log = {
                total: list.total, read: list.read, pages: list.pages, complete: list.complete, fieldNames, rows: raw ? logRows : null,
                shapeSource: 'page code (no entry has been seen): rows carry the operator\'s name and are withheld without --raw',
            };
        }

        result.complete = complete.length ? complete.every(Boolean) : true;
        result.problems = problems;
        if (notes.length) result.notes = notes;
        if (filtersChecked.length) result.filtersChecked = filtersChecked;
        result.units = SERVICE_UNITS;
        if (raw) result.raw = rawAnswers;
        return { sensitive: raw, result };
    });
}
