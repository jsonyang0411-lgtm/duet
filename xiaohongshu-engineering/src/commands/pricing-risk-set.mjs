// `pricing-risk-set`: the 优惠风险管理 settings that only move RISK WARNINGS — the shop-wide lowest discount, ONE SKU's red-line price, and switching ONE SKU's warning off (设为无风险) and
// on (恢复预警) — the way the page's 红线价管理 drawer, a row's 修改红线价 modal and 免预警管理 do (src/ark/pricing-risk-write.mjs).
//
// Write, shop setting: none of them changes a price, a stock, a shelf or an activity, spends money or shows a buyer anything; each is put back by writing the old value. Preview unless
// --execute: the exact request, nothing read, nothing sent. With --execute the current state is read first (the setting already as asked → NO_CHANGE_NEEDED; a SKU that is not in the list
// the page offers the action on, a red line above the SKU's 售价 (the page's 红线价格不可>售价) → STATE_CONFLICT; nothing is sent for either), then ONE request, never retried, then the
// state is read again and must be what was asked (the reads lag the write: they are repeated, the write never). An answer that says no in data.success is read back all the same: the
// requested state read back → OBSERVED_DESIRED_STATE, else FAILED.
//
// None of the three reads has been answered to this tool (the risk list was seen once, empty, 2026-09-29), so the shapes read are the page's, not seen live; a shape that is not what the
// page reads is SCHEMA_MISMATCH and nothing is sent. NOT run on the real platform until docs/VALIDATION.md says so (the write registry's `live`).

import { usageError } from '../errors.mjs';
import {
    MAX_PAGES, PAGE_SIZE, RISK_APP, RISK_PATHS, RISK_SETTLE, WARNING_REMIND,
    checkSkuId, checkWarning, discountBody, discountUndo, findSku, formatDiscount, innerFailure, judgeDiscount, judgeRedLine, judgeWarning, observedDiscount, observedRedLine, observedWarning,
    readDiscount, readDiscountOption, readRedLineOption, readRedLinePage, readRiskPage, redLineBody, redLineListQuery, redLineUndo, remindBody, requestedDiscount, requestedRedLine,
    requestedWarning, riskItemsQuery, warningUndo,
} from '../ark/pricing-risk-write.mjs';
import { formatYuan } from '../ark/item-write.mjs';
import { DEFAULT_SITE, getSite } from '../sites.mjs';
import { PAGE_OPTIONS, WRITE_OPTIONS, WRITE_PAGE_HELP, readPages, req } from './named.mjs';
import { runWriteCommand } from './write-run.mjs';

/** The registered writes this command is (src/write-guard.mjs): one per setting. */
/** Both GETs answer {data: {success, …}} with no outer code or success flag (2026-10-13): the verdict is data.success (readPlatform's verdictInData). */
const VERDICT_IN_DATA = { verdictInData: true };

export const WRITE_IDS = Object.freeze(['pricing.risk.lowest_discount.set', 'pricing.risk.redline.set', 'pricing.risk.remind.set']);
const WRITE_OF = Object.freeze({ 'lowest-discount': WRITE_IDS[0], 'red-line': WRITE_IDS[1], warning: WRITE_IDS[2] });

export const options = { ...PAGE_OPTIONS, ...WRITE_OPTIONS, 'lowest-discount': { type: 'string' }, 'sku-id': { type: 'string' }, 'red-line': { type: 'string' }, warning: { type: 'string' }, execute: { type: 'boolean' } };

export const help = `xhs pricing-risk-set — the 优惠风险管理 settings that only move risk warnings (preview unless --execute)

  --lowest-discount <折|none>   the shop-wide 全店最低折扣: 0.1 to 9.9 折, at most one decimal, like 5.5 (sent as 折 × 10 = 55); none clears it (the page's emptied input, saved as 0)
  --red-line <元|none>          with --sku-id: that SKU's 红线价, in 元 with at most two decimals, above 0 and not above the SKU's 售价; none clears it
  --warning <off|on>            with --sku-id: off = 设为无风险 (no more low-price warnings for the SKU), on = 恢复预警
  --sku-id <id>                 the SKU of --red-line and --warning ("xhs pricing-risk" lists the risk items; the 免预警 list is "xhs pricing-risk --remind-type 0")
  --execute                     read the current state, send ONE request, read it back
${WRITE_PAGE_HELP}
Give exactly one of --lowest-discount, --red-line and --warning: each is one write. The risk warnings are the seller's own tool: nothing here changes a price, a stock or an activity, spends
money or shows a buyer anything, and the old value (or none) is put back by the same command (the row's undo says how). --warning off needs the SKU to be in the risk list and --warning on
needs it in the 免预警 list (the page offers each action on a row of that list). Clearing (none) is the page's emptied-input form and has not been run on the real platform: read what it
answers in the row. The batch forms (the drawer's every-row save, several riskIds, the Excel import) are not built.
Exit codes: 0 preview / VERIFIED / NO_CHANGE, 1 anything less (read the row's outcome too), 2 usage or refused before sending, 77 login.
`;

export async function run(opts, ctx) {
    const given = Object.keys(WRITE_OF).filter((k) => opts[k] !== undefined);
    if (given.length !== 1) throw usageError('give exactly one of --lowest-discount, --red-line and --warning (each is one write)');
    const setting = given[0];
    const site = getSite(opts.site ?? DEFAULT_SITE);
    const plan = setting === 'lowest-discount' ? discountPlan(opts, site) : setting === 'red-line' ? redLinePlan(opts, site) : warningPlan(opts, site);
    return runWriteCommand(opts, ctx, { site, write: WRITE_OF[setting], app: RISK_APP, settle: RISK_SETTLE, ...plan });
}

// ── --lowest-discount ──────────────────────────────────────────────────────────────────────

function discountPlan(opts, site) {
    if (opts['sku-id'] !== undefined) throw usageError('--lowest-discount is the shop-wide setting: --sku-id belongs to --red-line and --warning');
    const want = readDiscountOption(opts['lowest-discount']);
    const clearing = want.tenths === 0;
    const body = discountBody(want.tenths);
    return {
        targets: [{ kind: 'lowest-discount', id: 'shop', request: req(site, RISK_PATHS.discountSave, { body }), requested: requestedDiscount(want.tenths), unverifiable: [] }],
        header: {
            object: 'pricing-risk-lowest-discount', setting: 'lowest-discount', ...(clearing ? { clear: true } : { discount: formatDiscount(want.tenths) }),
            units: { options: '折 (at most one decimal, 0.1 to 9.9)', wire: '折 × 10 (whole number; 0 = not set)', source: 'page code (the input is 折 with precision 1, the save is Big(折).times(10))' },
        },
        announce: `the shop-wide lowest discount read, one POST seller/lowest/discount/save, the discount read again${clearing
            ? ' (clearing saves 0, the page\'s emptied input; it has not been run on the real platform: the read-back says whether it worked)' : ''}`,
        undo: (tg, after, before) => (before ? discountUndo(before.current.tenths) : null),
        recheck: () => 'xhs probe --path edith:/pricing/risk/seller/lowest/discount/get --execute   (lowestDiscount is 折 × 10, 0 = not set) — read before sending anything again',
        hooks: ({ read }) => {
            const readCurrent = async () => readDiscount((await read(RISK_PATHS.discountGet, {}, VERDICT_IN_DATA)).data);
            return {
                readBefore: async () => {
                    const current = await readCurrent();
                    return { current, judged: judgeDiscount({ current, want }) };
                },
                atDesired: (tg, before) => Boolean(before.judged.atDesired),
                conflict: (tg, before) => before.judged.conflict ?? null,
                refusal: (tg, answer) => innerFailure(answer.data),
                readAfter: async () => {
                    const current = await readCurrent();
                    return { id: 'shop', observed: observedDiscount(current), current };
                },
                report: (tg, before, after) => ({ lowestDiscount: { before: before.current.tenths, after: after.current.tenths, unit: '折 × 10 (0 = not set)' } }),
            };
        },
    };
}

// ── --sku-id … --red-line ──────────────────────────────────────────────────────────────────

function redLinePlan(opts, site) {
    const skuId = checkSkuId(opts['sku-id']);
    const want = readRedLineOption(opts['red-line']);
    const clearing = want.fen === null;
    const body = redLineBody({ skuId, fen: want.fen });
    return {
        targets: [{ kind: 'red-line', id: skuId, request: req(site, RISK_PATHS.redLineUpdate, { body }), requested: requestedRedLine(want.fen), unverifiable: [] }],
        header: {
            object: 'pricing-risk-red-line', setting: 'red-line', skuId, ...(clearing ? { clear: true } : { redLine: formatYuan(want.fen) }),
            units: {
                options: '元 (at most two decimals)', wire: '分 (whole number; an entry without redLinePrice clears)', readBack: 'redLinePrice of the SKU\'s 红线价管理 row, 分 (null = no manual red line)',
                source: 'page code (RedLinePriceInput shows value ÷ 100 and emits × 100; the row\'s 售价 is formatted ÷ 100); no red line has been read from the account to reconcile against',
            },
        },
        announce: `the SKU's 红线价管理 row read, one POST redline/price/batch/update with that SKU alone, the row read again${clearing
            ? ' (clearing is an entry without redLinePrice, the page\'s emptied input; it has not been run on the real platform: the read-back says whether it worked)' : ''}`,
        undo: (tg, after, before) => (before ? redLineUndo(skuId, before.judged.row.redLinePrice) : null),
        recheck: () => `xhs probe --path edith:/pricing/risk/redline/price/query --query '{"pageNo":1,"pageSize":10,"keyword":"${skuId}"}' --execute   (the SKU's row: redLinePrice in 分) — read before sending anything again`,
        hooks: ({ read }) => {
            const readRows = () => readPages({
                name: '红线价管理', pageSize: PAGE_SIZE, maxPages: MAX_PAGES, rowKey: (row) => row.skuId,
                readPage: async (page) => {
                    const x = readRedLinePage((await read(RISK_PATHS.redLineQuery, { query: redLineListQuery({ page, keyword: skuId }) }, VERDICT_IN_DATA)).data);
                    return { list: x.rows, total: x.total };
                },
            });
            return {
                readBefore: async () => {
                    const r = await readRows();
                    const judged = judgeRedLine({ rows: r.rows, complete: r.complete, total: r.total, skuId, want });
                    return { judged };
                },
                atDesired: (tg, before) => Boolean(before.judged.atDesired),
                conflict: (tg, before) => before.judged.conflict ?? null,
                refusal: (tg, answer) => innerFailure(answer.data),
                readAfter: async () => {
                    const row = findSku((await readRows()).rows, skuId);
                    return { id: skuId, observed: observedRedLine(row), row };
                },
                report: (tg, before, after) => ({ redLinePrice: { before: before.judged.row.redLinePrice, after: after.row ? after.row.redLinePrice : null, unit: '分 (null = no manual red line)' } }),
            };
        },
    };
}

// ── --sku-id … --warning ───────────────────────────────────────────────────────────────────

function warningPlan(opts, site) {
    const skuId = checkSkuId(opts['sku-id']);
    const state = checkWarning(opts.warning);
    const body = remindBody({ skuId, remind: WARNING_REMIND[state] });
    return {
        targets: [{ kind: 'risk-warning', id: skuId, request: req(site, RISK_PATHS.remind, { body }), requested: requestedWarning(state), unverifiable: [] }],
        header: {
            object: 'pricing-risk-warning', setting: 'warning', skuId, warning: state, remind: WARNING_REMIND[state],
            units: { remind: '0 = 设为无风险 (免预警), 1 = 恢复预警 (the page\'s own messages for the two calls)', readBack: 'whether the SKU is in the 免预警 list (riskScene 1, remindType 0)' },
        },
        announce: 'the risk list and the 免预警 list read for the SKU, one POST risk/remind with that SKU alone, the 免预警 list read again',
        undo: () => warningUndo(skuId, state),
        recheck: () => 'xhs pricing-risk --scene 1 --remind-type 0 --all   (the 免预警 list; "xhs pricing-risk --scene 1 --all" is the risk list) — read before sending anything again',
        hooks: ({ read }) => {
            const readList = (muted) => readPages({
                name: muted ? '免预警商品' : '风险商品', pageSize: PAGE_SIZE, maxPages: MAX_PAGES, rowKey: (row) => row.skuId,
                readPage: async (page) => {
                    const x = readRiskPage((await read(RISK_PATHS.riskList, { query: riskItemsQuery({ page, keyword: skuId, muted }) })).data, muted ? '免预警商品' : '风险商品');
                    return { list: x.rows, total: x.total };
                },
            });
            const stateOf = (r) => ({ found: findSku(r.rows, skuId) !== null, complete: r.complete });
            return {
                readBefore: async () => {
                    const muted = stateOf(await readList(true));
                    const active = stateOf(await readList(false));
                    return { muted, active, judged: judgeWarning({ want: state, muted, active }) };
                },
                atDesired: (tg, before) => Boolean(before.judged.atDesired),
                conflict: (tg, before) => before.judged.conflict ?? null,
                refusal: (tg, answer) => innerFailure(answer.data),
                readAfter: async () => {
                    const muted = stateOf(await readList(true));
                    return { id: skuId, observed: observedWarning({ muted }), muted };
                },
                report: (tg, before, after) => ({
                    warning: { before: before.judged.before.warning, after: after.observed.muted === undefined ? null : (after.observed.muted ? 'off' : 'on') },
                }),
            };
        },
    };
}
