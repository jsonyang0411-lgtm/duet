// `qianchuan boost-plans`: which 全域推广 · 推商品 plans can be boosted (一键起量 / 调控工具), and what each plan's boost state reads — the read side of QC-16 for the plan table. Read only.
//
// It asks what `qianchuan uni-campaigns` asks — the four page views' own list-required requests (uniBody) and the list-optional that follows each (session-keyed) — and keeps only the
// boost fields of each plan row. Where the fields are, from the capture of 2026-09-28 (`uni-prom-click`: ONE 推商品 放量 plan, its list-required row and its list-optional entry — the request asked for modules 22, 50, 9, 7, 8, 16;
// re-checked 2026-09-30: marGoal 1, smartBidType 7; no 推直播间 row and no row with a running task was ever captured):
//   list-required  data.adInfos[].assistTaskAggInfo             (an object; the same as the entry's)
//   list-optional  data.adInfos[].interfereToolInfo             { enableRaise: <bool>, interfereToolStatusForShow: <int>, interfereToolStatusForStrategy: <int> }
//                  data.adInfos[].assistTaskAggInfo             { create: { visible: <bool>, editable: <bool>, reason: <text> }, assistTaskAggShowStatusMap: <object, keyed by scene> }
// The front end reads them the same way (the plan table's 调控工具 button and its state: uni-pmc index~157 / qc-pmc async 27 — `assistTaskInfo`, `assistTaskScene`; the enums below are
// the front end's own, index~101.244f3338.js @15556 and index~111.eed63ba1.js @17720):
//   The plan table's 调控工具 cell (`live-speed`, uni-pmc index~31.06859b53.js module 918053 @51394) compares `interfereToolInfo.interfereToolStatusForShow` with the enum of module 656068 (index~158.c8810c57.js
//   @24200, `D1`): Can 1, CanNot 2, Raising 3, FinishRaise 4, Slowing 9, FinishSlow 10, and `interfereToolStatusForStrategy` with `aV`: Can 1, CanNot 2 (the cell disables its create when the strategy status is
//   CanNot: 「计划在投放中才可创建调控任务」). Those names are given next to the codes (a code outside the tables keeps its code and has no name). AssistTaskScene (the tool cards, index~144 @4829): 1 一键起量,
//   2 素材追投, 3 搜索抢首屏, 6 看后搜一键投 — the keys of `assistTaskAggShowStatusMap` are presumably these scene codes and its values the page's AssistTaskAggShowStatus (Defalt 0, Controlling 1, Disable 2, index~101
//   @114662); UNVERIFIED (no row with a running task was ever seen: the captured map was empty).
// What a row's boost fields mean for an operator: `canCreate.visible` / `editable` / `reason` say whether the plan's tool button is shown, whether it can be used and — in the platform's own words —
// why not; `showStatusMap` is the state per running or finished tool task. NOTHING here starts or stops a boost: the request that does is not established (see the handoff, evidence requests).
//
// Contract: a boost field that is present must have the captured type (interfereToolInfo an object whose enableRaise is true / false and whose statuses are whole numbers; assistTaskAggInfo an
// object whose create has visible / editable true / false and a text reason, and whose map is an object) — another type is SCHEMA_MISMATCH. A field a row does not carry is null (not a guess).
// A plan whose list-optional entry is missing is `optional: null` (asked, no entry); over HTTP list-optional is not asked (it needs the page signature; the fields then come from list-required only).

import { DyError, usageError } from '../../errors.mjs';
import { LIST_HELP, LIST_OPTIONS, beijingDate, dateOption, listOptions, objectField, readJson, readList, rowsField } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { makeTransport } from '../request-options.mjs';
import { ACCOUNT_HELP, ACCOUNT_OPTIONS, accountQuery, checkAccountOption, enumName, mismatch, planPage, qianchuanContext } from './common.mjs';
import { BIDS, VIEWS, uniBody } from './uni-campaigns.mjs';

export const options = {
    ...LIST_OPTIONS, ...ACCOUNT_OPTIONS,
    view: { type: 'string' }, bid: { type: 'string' }, start: { type: 'string' }, end: { type: 'string' },
    ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

/** Read by the CLI (list-output.mjs listOutputOf): the lines of --format ndjson carry `listing`, so --fields cannot ask for a field of that name. */
export const namesListings = true;

export const help = `dy qianchuan boost-plans — which 全域推广 · 推商品 plans can be boosted, and each plan's boost state (read only)

  --view <v>           product (商品自选) | shop (全店托管) | all (default: both)
  --bid <b>            custom (控成本投放) | nobid (放量投放) | all (default: both)
  --start <date>       data window start, YYYY-MM-DD (default: today, Beijing time, as the page)
  --end <date>         data window end (default: today)
${ACCOUNT_HELP}${LIST_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

The same requests as qianchuan uni-campaigns (each view's list-required and the list-optional after it), keeping the boost fields of every plan: interfereToolInfo (enableRaise,
interfereToolStatusForShow, interfereToolStatusForStrategy: the platform's own codes, next to the names the plan table's own cell gives them) and assistTaskAggInfo (create.visible / editable / reason: whether the plan's 调控工具 can
be used and, in the platform's words, why not; assistTaskAggShowStatusMap: the state per tool task). Where the fields sit was seen on the row of one 推商品 放量 plan (capture of 2026-09-28; no 推直播间 row and no row with a running task was captured), so a
plan without them reads null (not a guess), and a field of another type than the captured one is SCHEMA_MISMATCH. Nothing here starts or stops a boost. Over HTTP list-optional is not asked.
With --format ndjson every line carries \`listing\` — the name of the listing its row belongs to (e.g. 推商品 › 商品自选 › 放量投放) — and the summary's \`listings[i]\` carries the same name. So a field called \`listing\` cannot be asked for with --fields in that format (it is refused before any request).
`;

/** The front end's own names for the two status codes of a row's interfereToolInfo (see the header); a code outside a table has no name. */
export const INTERFERE_TOOL_STATUS_FOR_SHOW = Object.freeze({ 1: 'Can', 2: 'CanNot', 3: 'Raising', 4: 'FinishRaise', 9: 'Slowing', 10: 'FinishSlow' });
export const INTERFERE_TOOL_STATUS_FOR_STRATEGY = Object.freeze({ 1: 'Can', 2: 'CanNot' });

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const bool = (v) => typeof v === 'boolean';
const int = (v) => Number.isSafeInteger(v);

/** interfereToolInfo of a row, checked against the captured type (null when the row has none). */
export function interfereInfo(v, what) {
    if (v === undefined || v === null) return null;
    if (!isObject(v)) throw mismatch(what, '"interfereToolInfo" is not an object');
    if (v.enableRaise !== undefined && !bool(v.enableRaise)) throw mismatch(what, '"interfereToolInfo.enableRaise" is not true/false');
    for (const f of ['interfereToolStatusForShow', 'interfereToolStatusForStrategy']) {
        if (v[f] !== undefined && !int(v[f])) throw mismatch(what, `"interfereToolInfo.${f}" is not a whole number`);
    }
    const show = v.interfereToolStatusForShow ?? null;
    const strategy = v.interfereToolStatusForStrategy ?? null;
    return {
        enableRaise: v.enableRaise ?? null, statusForShow: show, statusForShowName: enumName(INTERFERE_TOOL_STATUS_FOR_SHOW, show),
        statusForStrategy: strategy, statusForStrategyName: enumName(INTERFERE_TOOL_STATUS_FOR_STRATEGY, strategy),
    };
}

/** assistTaskAggInfo of a row, checked against the captured type (null when the row has none). */
export function assistInfo(v, what) {
    if (v === undefined || v === null) return null;
    if (!isObject(v)) throw mismatch(what, '"assistTaskAggInfo" is not an object');
    let canCreate = null;
    if (v.create !== undefined && v.create !== null) {
        const c = v.create;
        if (!isObject(c)) throw mismatch(what, '"assistTaskAggInfo.create" is not an object');
        for (const f of ['visible', 'editable']) if (c[f] !== undefined && !bool(c[f])) throw mismatch(what, `"assistTaskAggInfo.create.${f}" is not true/false`);
        if (c.reason !== undefined && c.reason !== null && typeof c.reason !== 'string') throw mismatch(what, '"assistTaskAggInfo.create.reason" is not text');
        canCreate = { visible: c.visible ?? null, editable: c.editable ?? null, reason: c.reason === undefined || c.reason === '' ? null : c.reason };
    }
    const map = v.assistTaskAggShowStatusMap;
    if (map !== undefined && map !== null && !isObject(map)) throw mismatch(what, '"assistTaskAggInfo.assistTaskAggShowStatusMap" is not an object');
    return { canCreate, showStatusMap: map ?? null };
}

/** One plan as this command shows it: who it is and the boost fields of its list-required row and of its list-optional entry (the entry's win where both carry one). */
export function boostRow(ad, optional, what) {
    const from = optional ?? {};
    return {
        id: ad.id, name: ad.name ?? null, smartBidType: ad.smartBidType ?? null, switch: ad.adOptType === 0 ? 'on' : ad.adOptType === 1 ? 'off' : null,
        interfere: interfereInfo(from.interfereToolInfo ?? ad.interfereToolInfo, what),
        assist: assistInfo(from.assistTaskAggInfo ?? ad.assistTaskAggInfo, what),
        optionalEntry: optional === undefined ? 'not asked' : optional === null ? 'missing' : 'merged',
    };
}

function choices(opts, name, table) {
    const v = opts[name] ?? 'all';
    if (v === 'all') return Object.keys(table);
    if (!Object.hasOwn(table, v)) throw usageError(`--${name} must be ${Object.keys(table).join(', ')} or all`);
    return [v];
}

/** list-optional for one list-required answer as a Map plan id → entry; a refusal or an answer of another shape is kept as `error` (the entries stay unknown), a lost page or login is thrown. */
async function readOptional(t, site, account, sessionId, modules, what) {
    if (!sessionId) return { byId: null, error: `${what}: list-required answered no sessionId` };
    const request = buildRequest({
        site, path: '/ad/api/pmc/v1/uni-promotion/ad/list-optional', method: 'POST', query: accountQuery(account),
        body: { _origin_ajax_: 1, SessionID: sessionId, ListAdsModules: modules, aavid: account.aavid },
    });
    try {
        const json = await readJson(t, site, request, { what });
        const ads = rowsField(objectField(json, 'data', what), 'adInfos', what, { id: 'id' });
        return { byId: new Map(ads.map((ad) => [String(ad.id), ad])), error: null };
    } catch (err) {
        if (err instanceof DyError && (err.code === 'PLATFORM_ERROR' || err.code === 'SCHEMA_MISMATCH')) return { byId: null, error: err.message };
        throw err;
    }
}

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    // The account option first, then the rest; nothing is made before every check has passed.
    checkAccountOption(opts);
    const views = choices(opts, 'view', VIEWS);
    const bids = choices(opts, 'bid', BIDS);
    const end = dateOption(opts, 'end', beijingDate(0));
    const start = dateOption(opts, 'start', end);
    if (start > end) throw usageError('--start is after --end');
    const paging = listOptions(opts, { defaultPageSize: 20, maxPageSize: 100 });
    const t = await makeTransport(site, opts, ctx);
    const skipOptional = t.kind === 'http';
    try {
        const account = await qianchuanContext(t, opts);
        const listings = [];
        for (const view of views) {
            for (const bid of bids) {
                const label = `推商品 › ${VIEWS[view].label} › ${BIDS[bid].label}`;
                const notes = [];
                const list = await readList({
                    name: label, listing: label, ...paging, firstPage: 1,
                    readPage: async (page, pageSize) => {
                        const what = `${label} page ${page}`;
                        const request = buildRequest({
                            site, path: '/ad/api/pmc/v1/uni-promotion/ad/list-required', method: 'POST', query: accountQuery(account),
                            body: uniBody({ aavid: account.aavid, view, bid, start, end, page, pageSize }),
                        });
                        const answer = planPage(await readJson(t, site, request, { what }), what, { totalRequired: true });
                        if (answer.moduleErrors) notes.push({ page, moduleErrors: answer.moduleErrors });
                        let optional = null;
                        if (!skipOptional && answer.list.length) {
                            optional = await readOptional(t, site, account, answer.sessionId, BIDS[bid].optionalModules, `${what} list-optional`);
                            if (optional.error) notes.push({ page, optionalError: optional.error });
                        }
                        const rows = answer.list.map((ad) => ({ ...ad, optional: skipOptional ? undefined : (optional?.byId?.get(String(ad.id)) ?? null) }));
                        return { list: rows, total: answer.total };
                    },
                    rowKey: (ad) => ad.id,
                    project: opts.raw ? null : (ad) => boostRow(ad, ad.optional, `${label} plan ${ad.id}`),
                });
                listings.push({ view: VIEWS[view].label, bid: BIDS[bid].label, ...list, ...(notes.length ? { notes } : {}) });
            }
        }
        return {
            result: {
                site: site.id, command: 'boost-plans', goal: 'product', window: { start, end },
                complete: listings.every((l) => l.complete), optional: skipOptional ? 'not asked over HTTP: list-optional needs the page signature' : 'merged',
                fieldsSeenOn: 'one 推商品 放量 plan (2026-09-28 capture); no 推直播间 row and no row with a running task was ever captured', listings,
            },
        };
    } finally {
        t.close();
    }
}
