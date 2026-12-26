// `activity-delegate`: the 大促长周期报名 ("托管") of one plan — enrol a SKU once so every later 大促 round takes it at a preset price, change the presets of the FUTURE rounds, withdraw
// the hosting, and list the plan's records (src/ark/activity-delegate.mjs).
//
// Write, MONEY, STANDING: an enrolment is not one registration but an instruction for every later round — the platform enrols the SKU, at the preset price (or, with none, at the
// platform's 大促准入门槛价格), into each one. Changing the presets moves only the future rounds; withdrawing leaves ALL later rounds for that SKU (a round that is already running is
// withdrawn on its own registered list: activity-withdraw). The agreement is never signed on the way (activity-sign --what delegate-protocol) and no "continue anyway" flag is sent.
//
// Preview unless --execute: the exact request, nothing read, nothing sent. With --execute the plan, its agreement, the SKU and the records are read and judged first (STATE_CONFLICT
// with the reason, nothing sent), then ONE request (a long-task submit for an enrolment and for a selection of records; a plain POST otherwise), the task followed with reads, and the
// records read again. `--action records` and `--check` only read.
// NOT run on the real platform until docs/VALIDATION.md says so (the write registry's `live`).

import { EXIT, usageError } from '../errors.mjs';
import { readPlatform } from '../platform.mjs';
import { DEFAULT_SITE, getSite } from '../sites.mjs';
import { ACTIVITY_APP, DELEGATE_STATE, DELEGATE_WITHDRAW_CAP, checkId, checkPlanNumber, dialogOfAnswer, parseYuan, yuanNumberToFen } from '../ark/activity-enroll-common.mjs';
import { PLAN_PATHS, planDetailBody, planFromAnswer, protocolCheckBody, protocolRow } from '../ark/activity-plans.mjs';
import {
    DELEGATE_ENROLL_WRITE_ID, DELEGATE_PRICE_EDIT_WRITE_ID, DELEGATE_WITHDRAW_BATCH_WRITE_ID, DELEGATE_WITHDRAW_WRITE_ID, PLAN_POOL_PATH, PRICE_EDIT_PATH, RECORD_LIST_PATH, WITHDRAW_PATH,
    delegateEnrollBody, judgeDelegateEdit, judgeDelegateEnroll, judgeDelegatePlan, judgeDelegateWithdraw, observedRecord, parseDelegateRecords, parsePlanPoolItem, planPoolLookupBody, presetPriceProblem,
    priceEditBody, priceEditRefusal, recordListBody, recordsOfTarget, withdrawBatchBody, withdrawBody, withdrawRefusal,
} from '../ark/activity-delegate.mjs';
import { LONG_TASK_PATHS, parseSubmitAnswer, pollLongTask, taskDetailSpec, taskVerdict } from '../ark/long-task.mjs';
import { PAGE_OPTIONS, PAGING_HELP, PAGING_OPTIONS, WRITE_OPTIONS, WRITE_PAGE_HELP, noteIncomplete, pagingOptions, readPages, req } from './named.mjs';
import { readRun } from './activity-read-run.mjs';
import { previewOf, runWriteCommand } from './write-run.mjs';

/** The registered writes this command is (src/write-guard.mjs). */
export const WRITE_IDS = [DELEGATE_ENROLL_WRITE_ID, DELEGATE_PRICE_EDIT_WRITE_ID, DELEGATE_WITHDRAW_WRITE_ID, DELEGATE_WITHDRAW_BATCH_WRITE_ID];

export const options = {
    ...PAGE_OPTIONS, ...WRITE_OPTIONS, ...PAGING_OPTIONS,
    action: { type: 'string' }, 'plan-id': { type: 'string' }, 'item-id': { type: 'string' }, 'sku-id': { type: 'string' }, 'record-id': { type: 'list' },
    'preset-price': { type: 'string' }, 'preset-detail-price': { type: 'string' }, 'threshold-price': { type: 'boolean' }, state: { type: 'string' },
    check: { type: 'boolean' }, execute: { type: 'boolean' },
};

const ACTIONS = ['enroll', 'edit-price', 'withdraw', 'records'];
const STATES = Object.freeze({ success: 1, cancelled: 2, rejected: 3 });

export const help = `xhs activity-delegate — the 大促长周期报名 (托管) of a plan: enrol, edit the preset prices, withdraw, list records (write: money, standing; preview unless --execute)

  --action enroll       enrol ONE SKU into every later 大促 round: --plan-id, --item-id, --sku-id and a price choice — --preset-price <元> (with an optional --preset-detail-price <元>),
                        or --threshold-price to take the platform's 大促准入门槛价格 (the lower of the original price × the round's discount and the lowest 商详到手价 of 30 days)
  --action edit-price   change the presets of the FUTURE rounds of a hosted SKU: --plan-id, --sku-id and --preset-price and / or --preset-detail-price (the one not given keeps its value)
  --action withdraw     leave ALL later rounds for a SKU: --plan-id and --sku-id, or --record-id <id> (repeatable, at most ${DELEGATE_WITHDRAW_CAP}; two or more go as the page's batch task)
  --action records      (read only) the plan's records: --plan-id, optional --sku-id and --state ${Object.keys(STATES).join('|')}
  --plan-id <n>         the plan number ("xhs activity-todos" lists the recommended plans)
  --preset-price <元>   预设活动价 (≤ the SKU's price, two decimals); --preset-detail-price <元> 预设到手价 (≤ the preset price): enrolment is refused when the expected 商详到手价 is below it
  --check               read what an execution reads and say what it would do, sending nothing
  --execute             send ONE request, follow the task, read the records again
${PAGING_HELP}${WRITE_PAGE_HELP}
Units: prices typed in 元 (two decimals); the request carries 分 (round(100 × 元)); records are read in 元 as far as the page code shows (no record has been seen on a real account).
Enrolling puts the SKU into every later round at the price you set — they do not wait for you again. Withdrawing leaves all later rounds; a round already running is withdrawn on its own
registered list. The agreement is never signed on the way (xhs activity-sign --what delegate-protocol).
Exit codes: 0 preview / VERIFIED / NO_CHANGE, 1 anything less (read the row's outcome too), 2 usage or refused before sending, 77 login.
`;

const SUBSYSTEM = [['x-subsystem', 'ark']];

/** The plan and (when asked) its agreement state, read the way the page reads them: the detail's whole body (only an explicit data: null is "no such plan"), then the check. */
async function readPlan({ read, planId, withProtocol }) {
    const plan = planFromAnswer((await read(PLAN_PATHS.planDetail, { body: planDetailBody(planId) })).env.json, planId);
    if (plan === null || !withProtocol) return { plan, check: null };
    return { plan, check: protocolRow((await read(PLAN_PATHS.protocolCheck, { body: protocolCheckBody(planId) })).data) };
}

/** The plan's records, page by page, until the asked-for ones are found, the total is read, or the page cap is reached. Returns { rows, total, complete }. */
async function readRecords({ read, planId, targetId, state, pageSize = 10, maxPages = 20, found }) {
    const rows = [];
    let total = 0;
    for (let page = 1; page <= maxPages; page += 1) {
        const parsed = parseDelegateRecords((await read(RECORD_LIST_PATH, { body: recordListBody({ planId, targetId, state, page, pageSize }) })).data);
        total = parsed.total;
        rows.push(...parsed.rows);
        if (rows.length >= total || parsed.rows.length < pageSize || (found && found(rows))) break;
    }
    return { rows, total, complete: rows.length >= total };
}

const asYuanText = (n) => String(Number(n));

export async function run(opts, ctx) {
    const action = opts.action;
    if (!ACTIONS.includes(action)) throw usageError(`--action must be one of ${ACTIONS.join(', ')} (got ${JSON.stringify(action ?? null)})`);
    if (opts.check && opts.execute) throw usageError('give --check (read and say) or --execute (send), not both');
    const planId = checkPlanNumber(opts['plan-id']);
    const site = getSite(opts.site ?? DEFAULT_SITE);
    const readOf = (t, timeoutMs) => (path, spec = {}, ropts = {}) => readPlatform(t, req(site, path, spec), { timeoutMs, app: ACTIVITY_APP, ...ropts });
    const skuId = opts['sku-id'] === undefined ? null : checkId(opts['sku-id'], 'sku-id');
    const itemId = opts['item-id'] === undefined ? null : checkId(opts['item-id'], 'item-id');
    const recordIds = (opts['record-id'] ?? []).map((v) => checkId(String(v).trim(), 'record-id'));
    const promotion = opts['preset-price'] === undefined ? null : parseYuan(opts['preset-price'], '--preset-price');
    const detail = opts['preset-detail-price'] === undefined ? null : parseYuan(opts['preset-detail-price'], '--preset-detail-price');
    const threshold = Boolean(opts['threshold-price']);

    // ── records (read only) ──
    if (action === 'records') {
        if (opts.execute || opts.check) throw usageError('--action records only reads: no --execute / --check');
        if (itemId || recordIds.length || promotion || detail || threshold) throw usageError('--action records takes --plan-id, --sku-id, --state and the paging options only');
        const state = opts.state === undefined ? undefined : STATES[opts.state];
        if (opts.state !== undefined && state === undefined) throw usageError(`--state must be one of ${Object.keys(STATES).join(', ')}`);
        const { pageSize, maxPages } = pagingOptions(opts, { defaultSize: 10, maxSize: 20 });
        return readRun(opts, ctx, async ({ t, timeoutMs }) => {
            const read = readOf(t, timeoutMs);
            const { plan } = await readPlan({ read, planId, withProtocol: false });
            if (plan === null) throw usageError(`the platform has no 长周期计划 ${planId} (data: null)`);
            const r = await readPages({
                name: `plan ${planId} records`, pageSize, maxPages, rowKey: (row) => row.recordId,
                readPage: async (page) => {
                    const parsed = parseDelegateRecords((await read(RECORD_LIST_PATH, { body: recordListBody({ planId, targetId: skuId ?? undefined, state, page, pageSize }) })).data);
                    return { list: parsed.rows, total: parsed.total };
                },
            });
            noteIncomplete(ctx, `plan ${planId} records`, r);
            return {
                result: {
                    site: site.id, object: 'activity-delegate', action, planId, ...(skuId ? { skuId } : {}), ...(state ? { state, stateName: DELEGATE_STATE[state] } : {}),
                    total: r.total, read: r.read, pages: r.pages, complete: r.complete, stop: r.stop, problems: r.problems,
                    units: { presets: '元（页面代码：编辑弹窗预填后 ×100 提交；账号上没有记录，未见真实行）' },
                    records: r.rows,
                },
            };
        });
    }

    const followTask = (read, state, submitted, notes, first) => async () => {
        if (!submitted.taskId) {
            notes.push(`the submit answer's task cannot be followed (${submitted.problem}); the records are read instead and nothing is submitted again`);
            return;
        }
        if (state.task && state.task.state !== 'pending') return;
        try {
            state.task = await pollLongTask({
                read: async (id) => (await read(LONG_TASK_PATHS.detail, taskDetailSpec(id))).data, taskId: submitted.taskId, maxPolls: first ? 30 : 3, ...(ctx.sleep ? { sleep: ctx.sleep } : {}),
            });
        } catch (err) {
            if (err?.exitCode === EXIT.AUTH || err?.code === 'RISK_CONTROL' || err?.code === 'CDP_UNREACHABLE' || err?.code === 'CDP_CLOSED' || err?.outcomeUnknown) throw err;
            notes.push(`the task could not be followed (${String(err?.message ?? err).slice(0, 200)}); the records are read instead and nothing is submitted again`);
        }
    };

    // ── enrol ──
    if (action === 'enroll') {
        if (!skuId || !itemId) throw usageError('--action enroll needs --item-id and --sku-id (the SKU and the item it belongs to)');
        if (recordIds.length || opts.state !== undefined) throw usageError('--action enroll takes no --record-id / --state');
        if (promotion && threshold) throw usageError('give --preset-price or --threshold-price, not both: with a preset price the platform\'s threshold price is not used');
        if (!promotion && !threshold) throw usageError('say what price the SKU is enrolled at: --preset-price <元> (the price every later round gets), or --threshold-price to take the platform\'s 大促准入门槛价格 for every later round');
        const want = { planId, itemId, skuId };
        const request = (p, d) => req(site, LONG_TASK_PATHS.submit, { body: delegateEnrollBody({ planId, itemId, skuId, promotionFen: p, detailFen: d }), headers: SUBSYSTEM });
        const requestedOf = () => ({ hosted: true, ...(promotion ? { presetPromotionFen: promotion.fen } : {}), ...(detail ? { presetDetailFen: detail.fen } : {}) });
        const target = { kind: 'delegate-enroll', id: skuId, request: request(promotion?.fen, detail?.fen), requested: requestedOf(), unverifiable: [] };
        const undoHint = `xhs activity-delegate --action withdraw --plan-id ${planId} --sku-id ${skuId} --execute`;
        const gather = async (read) => {
            const gates = [];
            const stop = (conflict, gate) => { gates.push({ gate, ok: false, detail: conflict }); return { verdict: 'conflict', conflict, gates }; };
            const { plan, check } = await readPlan({ read, planId, withProtocol: true });
            let j = judgeDelegatePlan({ plan, check, want });
            if (j.conflict) return stop(j.conflict, 'plan');
            gates.push({ gate: 'plan', ok: true, detail: `plan ${planId}: canEnroll, agreement ${plan.requireProtocol ? 'signed' : 'not required'}` });
            const pool = parsePlanPoolItem((await read(PLAN_POOL_PATH, { body: planPoolLookupBody({ planId, itemId }) })).data, itemId);
            const recs = await readRecords({ read, planId, targetId: skuId, state: 1 });
            const live = recordsOfTarget(recs.rows, skuId).filter((r) => r.state === 1);
            if (!recs.complete) return stop(`计划 ${planId} 的记录按「${skuId}」搜索后读不全（${recs.rows.length} / ${recs.total}）：不能确定这个规格有没有托管过`, 'records');
            j = judgeDelegateEnroll({ pool, liveRecords: live, want });
            if (j.conflict) return stop(j.conflict, 'sku');
            gates.push({ gate: 'sku', ok: true, detail: `SKU ${skuId} is registrable and not hosted` });
            const problem = presetPriceProblem({ promotion: promotion?.text ?? null, detail: detail?.text ?? null, skuPrice: j.sku.price });
            if (problem) return stop(problem, 'price');
            gates.push({ gate: 'price', ok: true, detail: promotion ? `预设活动价 ${promotion.text} 元${detail ? `，预设到手价 ${detail.text} 元` : ''}` : '按大促准入门槛价格报名' });
            return { verdict: 'send', gates, sku: j.sku };
        };
        if (opts.check) {
            return readRun(opts, ctx, async ({ t, timeoutMs }) => {
                const g = await gather(readOf(t, timeoutMs));
                return {
                    result: {
                        site: site.id, object: 'activity-delegate', action, mode: 'check', executed: false, write: { id: DELEGATE_ENROLL_WRITE_ID }, planId, itemId, skuId,
                        verdict: g.verdict === 'send' ? 'WOULD_SEND' : 'STATE_CONFLICT', conflict: g.conflict ?? null, gates: g.gates, request: g.verdict === 'send' ? previewOf(target) : null,
                        sku: g.sku ?? null, undo: undoHint, note: 'nothing was sent (--check reads only)',
                    },
                    exitCode: g.verdict === 'send' ? EXIT.OK : EXIT.FAILURE,
                };
            });
        }
        const state = { task: null, n: 0 };
        return runWriteCommand(opts, ctx, {
            site, write: DELEGATE_ENROLL_WRITE_ID, app: ACTIVITY_APP, targets: [target],
            header: {
                object: 'activity-delegate', action, planId, itemId, skuId, ...(promotion ? { presetPrice: { yuan: promotion.text, fen: promotion.fen } } : { priceMode: 'threshold（平台的大促准入门槛价格）' }),
                ...(detail ? { presetDetailPrice: { yuan: detail.text, fen: detail.fen } } : {}),
                units: { preset_promotion_price: '分（请求）；输入是元，两位小数，×100 取整', preset_detail_price: '分（请求）', records: '元（页面代码；未见真实记录）' },
                effects: {
                    commits: '常驻指令：此后每一场大促，平台都会把这个 SKU 按预设价（没有预设就按大促准入门槛价格）报名，不再等你确认',
                    money: '动钱：每一场大促的让利由卖家承担；价格只在大促期间生效，已在跑的一场不受影响',
                    buyerVisible: '每一场大促里这个 SKU 的活动价买家可见',
                    undo: `可退出：${undoHint}（退出之后所有大促；已经在跑的一场要到它自己的已报名列表里撤销）`,
                },
            },
            announce: 'plan detail, agreement check, plan pool, record list reads, ONE batch_create_delegate_items, task polls, record list read',
            previewNote: 'nothing was sent and nothing was read. With --execute the plan, its agreement, the SKU and the records are read first; the agreement is never signed on the way.',
            undo: () => undoHint,
            recheck: () => `xhs activity-delegate --action records --plan-id ${planId} --sku-id ${skuId}   (reads the SKU's records; a task still running must not be submitted again)`,
            settle: { attempts: 3, delayMs: 2000 },
            hooks: ({ read }) => ({
                failure: (tg, answer) => dialogOfAnswer(answer.env.json),
                // an enrolment's request is fully determined by the options (the target already carries it): the reads only decide whether it may go
                readBefore: async () => gather(read),
                conflict: (tg, before) => (before.verdict === 'conflict' ? before.conflict : null),
                readAfter: async (tg, answer) => {
                    state.n += 1;
                    const notes = [];
                    const submitted = parseSubmitAnswer(answer.data);
                    await followTask(read, state, submitted, notes, state.n === 1)();
                    const verdict = state.task ? taskVerdict(state.task) : { refused: null, notes: [] };
                    const recs = await readRecords({ read, planId, targetId: skuId, found: (rows) => recordsOfTarget(rows, skuId).some((r) => r.state === 1) });
                    const mine = recordsOfTarget(recs.rows, skuId);
                    const row = mine.find((r) => r.state === 1) ?? mine[0] ?? null;
                    return {
                        id: skuId, observed: observedRecord(row), row, ...(verdict.refused ? { refused: verdict.refused } : {}), notes: [...notes, ...verdict.notes],
                        info: { taskId: submitted.taskId, taskState: state.task?.state ?? null, recordId: row?.recordId ?? null, recordState: row ? row.stateName : null },
                    };
                },
                report: (tg, before, after) => ({ hosting: { before: null, after: after?.row ? { recordId: after.row.recordId, state: after.row.state, stateName: after.row.stateName } : null } }),
            }),
        });
    }

    // ── edit the presets ──
    if (action === 'edit-price') {
        if (!skuId) throw usageError('--action edit-price needs --sku-id');
        if (itemId || recordIds.length || threshold || opts.state !== undefined) throw usageError('--action edit-price takes --plan-id, --sku-id, --preset-price and --preset-detail-price only');
        if (!promotion && !detail) throw usageError('give --preset-price and / or --preset-detail-price (the one not given keeps its value)');
        const want = { planId, skuId };
        const gather = async (read) => {
            const gates = [];
            const stop = (conflict, gate) => { gates.push({ gate, ok: false, detail: conflict }); return { verdict: 'conflict', conflict, gates }; };
            const { plan } = await readPlan({ read, planId, withProtocol: false });
            const recs = plan === null ? { rows: [], total: 0, complete: true } : await readRecords({ read, planId, targetId: skuId });
            if (!recs.complete) return stop(`计划 ${planId} 的记录按「${skuId}」搜索后读不全（${recs.rows.length} / ${recs.total}）`, 'records');
            const j = judgeDelegateEdit({ plan, rows: recs.rows, want });
            if (j.conflict) return stop(j.conflict, 'record');
            const rec = j.record;
            gates.push({ gate: 'record', ok: true, detail: `record ${rec.recordId}: 托管成功` });
            // the page prefills both fields with the record's values and sends both: the one not given keeps its value
            const keptPromotion = promotion ? null : (rec.presetPromotionPrice !== null && rec.presetPromotionPrice > 0 ? asYuanText(rec.presetPromotionPrice) : null);
            const keptDetail = detail ? null : (rec.presetDetailPrice !== null && rec.presetDetailPrice > 0 ? asYuanText(rec.presetDetailPrice) : null);
            const promotionText = promotion?.text ?? keptPromotion;
            const detailText = detail?.text ?? keptDetail;
            const problem = presetPriceProblem({ promotion: promotionText, detail: detailText, skuPrice: rec.price });
            if (problem) {
                // the page prefills both fields and checks them together: a preset left as it is can be the one that no longer fits
                const kept = (!promotion && keptPromotion !== null && /预设活动价/.test(problem)) ? '预设活动价沿用现有的' : (!detail && keptDetail !== null && /预设到手价/.test(problem)) ? `预设到手价沿用现有的 ${keptDetail} 元（没给 --preset-detail-price），页面的校验是两个一起看的：一起改它` : '';
                return stop(kept ? `${problem}（${kept}）` : problem, 'price');
            }
            const promotionFen = promotion ? promotion.fen : keptPromotion !== null ? yuanNumberToFen(keptPromotion) : undefined;
            const detailFen = detail ? detail.fen : keptDetail !== null ? yuanNumberToFen(keptDetail) : undefined;
            gates.push({ gate: 'price', ok: true, detail: `预设活动价 ${promotionText ?? '(无)'}，预设到手价 ${detailText ?? '(无)'}` });
            const requested = { hosted: true, ...(promotionFen !== undefined ? { presetPromotionFen: promotionFen } : {}), ...(detailFen !== undefined ? { presetDetailFen: detailFen } : {}) };
            const observed = observedRecord(rec);
            const same = Object.entries(requested).every(([k, v]) => observed[k] === v);
            return {
                verdict: same ? 'atDesired' : 'send', gates, record: rec, requested, before: observed,
                request: req(site, PRICE_EDIT_PATH, { method: 'POST', body: priceEditBody({ planId, record: rec, promotionFen, detailFen }) }),
            };
        };
        const target = {
            kind: 'delegate-price-edit', id: skuId, requested: { hosted: true, ...(promotion ? { presetPromotionFen: promotion.fen } : {}), ...(detail ? { presetDetailFen: detail.fen } : {}) }, unverifiable: [],
            request: req(site, PRICE_EDIT_PATH, { method: 'POST', body: { delegatePlanId: planId, items: [{ recordId: null, targetId: skuId, targetType: null, ...(promotion ? { presetPromotionPrice: promotion.fen } : {}), ...(detail ? { presetDetailPrice: detail.fen } : {}) }] } }),
        };
        const undoOf = (before) => (before?.record
            ? `xhs activity-delegate --action edit-price --plan-id ${planId} --sku-id ${skuId}${before.record.presetPromotionPrice > 0 ? ` --preset-price ${asYuanText(before.record.presetPromotionPrice)}` : ''}${before.record.presetDetailPrice > 0 ? ` --preset-detail-price ${asYuanText(before.record.presetDetailPrice)}` : ''} --execute`
            : null);
        if (opts.check) {
            return readRun(opts, ctx, async ({ t, timeoutMs }) => {
                const g = await gather(readOf(t, timeoutMs));
                return {
                    result: {
                        site: site.id, object: 'activity-delegate', action, mode: 'check', executed: false, write: { id: DELEGATE_PRICE_EDIT_WRITE_ID }, planId, skuId,
                        verdict: g.verdict === 'send' ? 'WOULD_SEND' : g.verdict === 'atDesired' ? 'NO_CHANGE_NEEDED' : 'STATE_CONFLICT', conflict: g.conflict ?? null, gates: g.gates,
                        record: g.record ? { recordId: g.record.recordId, state: g.record.stateName, presetPromotionPrice: g.record.presetPromotionPrice, presetDetailPrice: g.record.presetDetailPrice } : null,
                        request: g.request && g.verdict === 'send' ? previewOf({ request: g.request }) : null, undo: undoOf(g), note: 'nothing was sent (--check reads only)',
                    },
                    exitCode: g.verdict === 'conflict' ? EXIT.FAILURE : EXIT.OK,
                };
            });
        }
        return runWriteCommand(opts, ctx, {
            site, write: DELEGATE_PRICE_EDIT_WRITE_ID, app: ACTIVITY_APP, targets: [target],
            header: {
                object: 'activity-delegate', action, planId, skuId, ...(promotion ? { presetPrice: { yuan: promotion.text, fen: promotion.fen } } : {}), ...(detail ? { presetDetailPrice: { yuan: detail.text, fen: detail.fen } } : {}),
                units: { presetPromotionPrice: '分（请求）；输入是元，两位小数，×100 取整', presetDetailPrice: '分（请求）' },
                effects: {
                    commits: '改的是之后每一场大促的预设价：已经报进某一场的价格不会跟着变，下一次报名时才生效',
                    money: '动钱：之后每一场大促按新的预设价让利',
                    undo: '可再改回去（撤销提示带着旧的预设价）',
                },
            },
            announce: 'plan detail, record list reads, ONE price/edit, record list read',
            previewNote: 'nothing was sent and nothing was read. The record id and target type are read at --execute (the request shows null for them until then).',
            undo: (tg, after, before) => undoOf(before),
            recheck: () => `xhs activity-delegate --action records --plan-id ${planId} --sku-id ${skuId}   (reads the SKU's records)`,
            settle: { attempts: 3, delayMs: 2000 },
            hooks: ({ read }) => ({
                failure: (tg, answer) => dialogOfAnswer(answer.env.json),
                readBefore: async (tg) => {
                    const g = await gather(read);
                    if (g.verdict === 'send') { tg.request = g.request; tg.requested = g.requested; }
                    return g;
                },
                atDesired: (tg, before) => before.verdict === 'atDesired',
                conflict: (tg, before) => (before.verdict === 'conflict' ? before.conflict : null),
                refusal: (tg, answer) => priceEditRefusal(answer.data),
                readAfter: async (tg, answer, before) => {
                    const recs = await readRecords({ read, planId, targetId: skuId });
                    const row = recs.rows.find((r) => r.recordId === before.record.recordId) ?? null;
                    return { id: skuId, observed: observedRecord(row), row, info: { recordId: before.record.recordId, recordState: row?.stateName ?? null } };
                },
                report: (tg, before, after) => ({
                    presets: {
                        before: { promotionFen: before.before.presetPromotionFen ?? null, detailFen: before.before.presetDetailFen ?? null },
                        after: after?.row ? { promotionFen: observedRecord(after.row).presetPromotionFen ?? null, detailFen: observedRecord(after.row).presetDetailFen ?? null } : null,
                    },
                }),
            }),
        });
    }

    // ── withdraw ──
    if (itemId || promotion || detail || threshold || opts.state !== undefined) throw usageError('--action withdraw takes --plan-id with --sku-id or --record-id only');
    if (skuId && recordIds.length) throw usageError('give --sku-id or --record-id, not both');
    if (!skuId && !recordIds.length) throw usageError('--action withdraw needs --sku-id or --record-id');
    if (new Set(recordIds).size !== recordIds.length) throw usageError('--record-id lists a record twice');
    if (recordIds.length > DELEGATE_WITHDRAW_CAP) throw usageError(`--record-id: at most ${DELEGATE_WITHDRAW_CAP} records per run`);
    const batch = recordIds.length >= 2;
    const writeId = batch ? DELEGATE_WITHDRAW_BATCH_WRITE_ID : DELEGATE_WITHDRAW_WRITE_ID;
    const want = { planId, skuId, recordIds };
    const withdrawRequest = (ids) => (batch
        ? req(site, LONG_TASK_PATHS.submit, { body: withdrawBatchBody({ planId, recordIds: ids }), headers: SUBSYSTEM })
        : req(site, WITHDRAW_PATH, { method: 'POST', body: withdrawBody({ planId, recordId: ids[0] }) }));
    const gather = async (read) => {
        const gates = [];
        const stop = (conflict, gate) => { gates.push({ gate, ok: false, detail: conflict }); return { verdict: 'conflict', conflict, gates }; };
        const { plan } = await readPlan({ read, planId, withProtocol: false });
        let recs = { rows: [], total: 0, complete: true };
        if (plan !== null) {
            // by SKU: the hosted records of that SKU; by record id: every state, so that a record that is not hosted is found and named, not just "not there"
            recs = await readRecords({ read, planId, targetId: skuId ?? undefined, state: recordIds.length ? undefined : 1, found: (rows) => recordIds.length > 0 && recordIds.every((id) => rows.some((r) => r.recordId === id)) });
        }
        // by SKU the hosted records are all there is to withdraw: a list that was not read to its end cannot say there is exactly one (by record id the ids themselves are looked up)
        if (!recordIds.length && !recs.complete) return stop(`计划 ${planId} 的记录按「${skuId}」搜索后读不全（${recs.rows.length} / ${recs.total}）：不能确定这个规格有几条托管成功的记录`, 'records');
        const j = judgeDelegateWithdraw({ plan, rows: recs.rows, want });
        if (j.conflict) return stop(j.conflict, 'records');
        gates.push({ gate: 'records', ok: true, detail: `${j.records.length} hosted record(s): ${j.records.map((r) => r.recordId).join(', ')}` });
        return { verdict: 'send', gates, records: j.records, request: withdrawRequest(j.records.map((r) => r.recordId)), requested: Object.fromEntries(j.records.map((r) => [`record.${r.recordId}`, 2])) };
    };
    const target = {
        kind: batch ? 'delegate-withdraw-batch' : 'delegate-withdraw', id: skuId ?? recordIds.join(','), unverifiable: [],
        request: withdrawRequest(recordIds.length ? recordIds : ['<record id: read at --execute>']),
        requested: Object.fromEntries(recordIds.map((id) => [`record.${id}`, 2])),
    };
    const undoOf = (before) => (before?.records
        ? before.records.map((r) => `xhs activity-delegate --action enroll --plan-id ${planId} --item-id ${r.itemId ?? '<item id>'} --sku-id ${r.targetId}${r.presetPromotionPrice > 0 ? ` --preset-price ${asYuanText(r.presetPromotionPrice)}` : ' --threshold-price'}${r.presetDetailPrice > 0 ? ` --preset-detail-price ${asYuanText(r.presetDetailPrice)}` : ''} --execute`).join('\n')
        : null);
    if (opts.check) {
        return readRun(opts, ctx, async ({ t, timeoutMs }) => {
            const g = await gather(readOf(t, timeoutMs));
            return {
                result: {
                    site: site.id, object: 'activity-delegate', action, mode: 'check', executed: false, write: { id: writeId }, planId, ...(skuId ? { skuId } : {}),
                    verdict: g.verdict === 'send' ? 'WOULD_SEND' : 'STATE_CONFLICT', conflict: g.conflict ?? null, gates: g.gates,
                    records: g.records ? g.records.map((r) => ({ recordId: r.recordId, targetId: r.targetId, state: r.stateName })) : null,
                    request: g.request ? previewOf({ request: g.request }) : null, undo: undoOf(g), note: 'nothing was sent (--check reads only)',
                },
                exitCode: g.verdict === 'send' ? EXIT.OK : EXIT.FAILURE,
            };
        });
    }
    const state = { task: null, n: 0 };
    return runWriteCommand(opts, ctx, {
        site, write: writeId, app: ACTIVITY_APP, targets: [target],
        header: {
            object: 'activity-delegate', action, planId, ...(skuId ? { skuId } : {}), ...(recordIds.length ? { recordIds } : {}), form: batch ? 'batch long task (batch_cancel_delegate_item)' : 'single POST (delegate/withdraw)',
            effects: {
                commits: '退出这个计划之后的所有大促：这个 SKU 不再被自动报名；已经在跑的一场不受影响，要到它自己的已报名列表里撤销（activity-withdraw）',
                money: '不再按预设价让利；已经报进某一场的价格不变',
                undo: '没有「恢复托管」：重新托管就是重新报名（预设价要重新给，撤销提示带着旧的）',
            },
        },
        announce: 'plan detail, record list reads, ONE withdraw request, [task polls], record list read',
        previewNote: 'nothing was sent and nothing was read. With --execute the plan and the records are read first (only 托管成功 records are offered 撤销托管 by the page).',
        undo: (tg, after, before) => undoOf(before),
        recheck: () => `xhs activity-delegate --action records --plan-id ${planId}${skuId ? ` --sku-id ${skuId}` : ''}   (reads the records)`,
        settle: { attempts: 3, delayMs: 2000 },
        hooks: ({ read }) => ({
            failure: (tg, answer) => dialogOfAnswer(answer.env.json),
            readBefore: async (tg) => {
                const g = await gather(read);
                if (g.verdict === 'send') { tg.request = g.request; tg.requested = g.requested; }
                return g;
            },
            conflict: (tg, before) => (before.verdict === 'conflict' ? before.conflict : null),
            refusal: (tg, answer) => (batch ? null : withdrawRefusal(answer.data)),
            readAfter: async (tg, answer, before) => {
                state.n += 1;
                const notes = [];
                let verdict = { refused: null, notes: [] };
                if (batch) {
                    const submitted = parseSubmitAnswer(answer.data);
                    await followTask(read, state, submitted, notes, state.n === 1)();
                    if (state.task) verdict = taskVerdict(state.task);
                }
                const ids = before.records.map((r) => r.recordId);
                const recs = await readRecords({ read, planId, targetId: skuId ?? undefined, found: (rows) => ids.every((id) => rows.some((r) => r.recordId === id)) });
                const observed = {};
                for (const id of ids) observed[`record.${id}`] = recs.rows.find((r) => r.recordId === id)?.state;
                return { id: skuId ?? ids.join(','), observed, ...(verdict.refused ? { refused: verdict.refused } : {}), notes: [...notes, ...verdict.notes], info: { records: ids.length, recordsRead: recs.rows.length } };
            },
            report: (tg, before, after) => ({ hosting: { before: before.records.map((r) => ({ recordId: r.recordId, stateName: r.stateName })), after: after?.observed ? Object.entries(after.observed).map(([k, v]) => ({ recordId: k.slice(7), state: v ?? null, stateName: DELEGATE_STATE[v] ?? null })) : null } }),
        }),
    });
}

