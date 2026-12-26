// `activity-enroll`: enrol ONE SKU (or item) into a sub-activity of 营销活动 — the long task `batch_create_campaign_items` the 活动报名 pages send (src/ark/activity-enroll.mjs).
//
// Write, MONEY: an enrolment commits the seller to a price and a stock for the object in the sub-activity (the seller gives the discount); once the row is 活动中 the buyer pays that
// price, and a sub-activity with `lock_stock` locks stock for it. It can be withdrawn while the entry window is open (activity-withdraw — a row that was already approved goes to a
// review); nothing here undoes a registration by itself.
//
// Preview unless --execute: the exact request as far as the options say, nothing read, nothing sent. With --execute the page's own gates are applied to what the platform answers
// (the sub-activity and its form, the shop's standing, the guarantee and agreement gates, the registrable pool, the SKU, the price rules, an existing registration) and the run STOPS
// before sending — STATE_CONFLICT with the reason — when any of them is not the page's "go". The agreement is never signed on the way (activity-sign), and the page's "continue
// anyway" flags are never sent. Then ONE long-task submit, the task followed with reads, and the registered list read again: the row must be there in a state 待审核 / 活动中 /
// 审核中 at the price and stock asked for. A task still running is ACCEPTED_UNVERIFIED with a note — never a second submit.
//
// `--check` does the reads and says what a run would do (and why not), sending nothing: the way to look before committing, and the read that follows a write.
// NOT run on the real platform until docs/VALIDATION.md says so (the write registry's `live`).

import { EXIT, usageError } from '../errors.mjs';
import { readPlatform } from '../platform.mjs';
import { DEFAULT_SITE, getSite } from '../sites.mjs';
import {
    ACTIVITY_APP, ENROLL_TYPES, SUB_ACTIVITY_NAMES, checkId, continueFlagProblem, dialogOfAnswer, parseFormConfig, parseGuarantee, parsePoolItem, parsePriceRequirements, parseProductSkus,
    parseProtocolInfo, parseRegisteredRows, parseStock, parseSubActivity, parseYuan, statusName,
} from '../ark/activity-enroll-common.mjs';
import {
    ENROLL_WRITE_ID, PRODUCT_SKU_PATH, PROTOCOL_INFO_PATH, SIGNUP_TARGET_PATH, enrollBody, enrollRow, guaranteePath, judgeForm, judgeGuaranteeGate, judgePoolItem, judgeProtocolGate,
    judgeRegistered, judgeSku, judgeSubActivity, observedState, poolItemPath, poolLookupBody, priceProblem, priceRequirementPath, registeredLookupBody, requestedState, stockProblem, subActivityPath,
} from '../ark/activity-enroll.mjs';
import { LONG_TASK_PATHS, parseSubmitAnswer, pollLongTask, taskDetailSpec, taskVerdict } from '../ark/long-task.mjs';
import { PAGE_OPTIONS, WRITE_OPTIONS, WRITE_PAGE_HELP, req } from './named.mjs';
import { readRun } from './activity-read-run.mjs';
import { previewOf, runWriteCommand } from './write-run.mjs';

/** The registered write this command is (src/write-guard.mjs). */
export const WRITE_ID = ENROLL_WRITE_ID;

export const options = {
    ...PAGE_OPTIONS, ...WRITE_OPTIONS,
    'activity-id': { type: 'string' }, 'sub-activity-id': { type: 'string' }, 'item-id': { type: 'string' }, 'sku-id': { type: 'string' },
    price: { type: 'string' }, stock: { type: 'string' }, 'form-json': { type: 'string' }, check: { type: 'boolean' }, execute: { type: 'boolean' },
};

export const help = `xhs activity-enroll — enrol one SKU (or item) into a 营销活动 sub-activity (write: money; preview unless --execute)

  --activity-id <id>      the activity (required); ids come from "xhs activities"
  --sub-activity-id <id>  the sub-activity (required); "xhs activity --activity-id …" lists them
  --item-id <id>          the item (required): the item the SKU belongs to, or the item itself for an item-level sub-activity
  --sku-id <id>           the SKU (required when the sub-activity enrols by SKU — its form's primary key is sku_id; not given for an item-level one)
  --price <元>            the activity price, in 元 with at most 2 decimals — needed when the form has the 提报价 column; checked against the SKU's 价格准入门槛 and the platform's
                          price requirement before anything is sent. The seller commits to it: the buyer pays this price once the row is 活动中
  --stock <件>            the activity stock in pieces — only for a form that has the 活动库存 column (sub-activities that lock stock)
  --form-json <json>      the other editable columns of the form, as a JSON object keyed by the form list's keys (STRING and DOUBLE columns only)
  --check                 read what an execution reads and say what it would do — or why not — and send nothing
  --execute               send ONE long-task submit, follow the task, read the registered list again
${WRITE_PAGE_HELP}
Built: the plain picker (a form with no editable column) and the plain price form of sub-activity types ${ENROLL_TYPES.map((t) => `${t} ${SUB_ACTIVITY_NAMES[t]}`).join('、')}. Any other type is refused with
the reason (跨店铺满减 needs the page's price-risk check, 大促价保 the agreement and a risk read, 混资 / 盘货 / 星光 / 定金预售 another flow). Not built: the whole-shop enrolment (data_type 3),
the spreadsheet (data_type 1) and 超级合拍 one-click.
Units: --price and the request's activity_price are 元 (two decimals); activity_stock is pieces; the platform's price requirement is 分 on the wire and compared in 元.
The page's gates are applied, never skipped: entry window open, 店铺达标, quota left, the guarantee modal (verify) and the agreement signed (activity-sign), the item in the registrable
list, the SKU enrollable and not enrolled, the price rules, no registration already there (changing one is activity-edit; the row of an exact repeat is NO_CHANGE_NEEDED).
Undo: while the entry window is open — xhs activity-withdraw --sub-activity-id <id> --target-id <sku or item id> --item-id <id> --execute (an approved row is reviewed first).
Exit codes: 0 preview / VERIFIED / NO_CHANGE, 1 anything less (read the row's outcome too), 2 usage or refused before sending, 77 login.
`;

const FORM_KEY = /^[a-z][a-z0-9_]*$/;

function parseFormJson(text) {
    if (text === undefined) return null;
    if (typeof text !== 'string' || text.length > 4000) throw usageError('--form-json must be JSON text of at most 4000 characters');
    let v;
    try { v = JSON.parse(text); } catch (e) { throw usageError(`--form-json is not valid JSON (${e.message})`); }
    if (v === null || typeof v !== 'object' || Array.isArray(v)) throw usageError('--form-json must be a JSON object keyed by the form list\'s keys');
    const flag = continueFlagProblem(v, '--form-json');
    if (flag) throw usageError(flag);
    for (const [k, x] of Object.entries(v)) {
        if (!FORM_KEY.test(k)) throw usageError(`--form-json key ${JSON.stringify(k)} must be a snake_case form key`);
        if (k === 'activity_price' || k === 'activity_stock') throw usageError(`--form-json does not carry ${k}: use --${k === 'activity_price' ? 'price' : 'stock'}`);
        if (!(typeof x === 'string' || (typeof x === 'number' && Number.isFinite(x)))) throw usageError(`--form-json.${k} must be a text or a number`);
    }
    return v;
}

/** The form as far as the options say it (a preview reads nothing): the editable columns are the ones the options fill. */
function previewForm({ skuId, price, stock, fields }) {
    const editable = [];
    if (price) editable.push({ field: 'activity_price' });
    if (stock !== null) editable.push({ field: 'activity_stock' });
    for (const k of Object.keys(fields ?? {})) editable.push({ field: k });
    return { primary: skuId ? 'sku_id' : 'item_id', editable };
}

/**
 * Everything the page checks, read and judged in the page's order — one pass shared by `--check` and by the readBefore of a run. Returns
 * { verdict: 'send' | 'atDesired' | 'conflict', conflict, gates[], form, sub, request, requested, registered, … }; it sends nothing (every request goes through `read`).
 */
async function gather({ read, site, want, options: o, nowSec }) {
    const gates = [];
    const out = { gates, verdict: 'conflict', conflict: null };
    const stop = (text, gate) => { gates.push({ gate, ok: false, detail: text }); out.conflict = text; return out; };
    const pass = (gate, detail) => gates.push({ gate, ok: true, detail });

    const sub = parseSubActivity((await read(subActivityPath(want.subActivityId))).data, want.subActivityId);
    out.sub = { id: sub.id, activityId: sub.activityId, type: sub.activityType, typeName: SUB_ACTIVITY_NAMES[sub.activityType] ?? null, name: sub.name, entryStart: sub.entryStart, entryEnd: sub.entryEnd,
        upToStandard: sub.upToStandard, lockStock: sub.lockStock, limitAmount: sub.limitAmount, remainderItemAmount: sub.remainderItemAmount, hasProtocol: sub.hasProtocol, requireNote: sub.requireNote };
    const form = sub.formConfigText === null ? null : parseFormConfig(sub.formConfigText);
    if (form) out.form = { primary: form.primary, excelType: form.excelType, editable: form.editable.map((f) => f.field), formList: form.formList.map((f) => f.key), unsupported: form.unsupported };
    let j = judgeSubActivity({ sub, want, nowSec, form });
    if (j.conflict) return stop(j.conflict, 'sub-activity');
    pass('sub-activity', `type ${sub.activityType} ${SUB_ACTIVITY_NAMES[sub.activityType]}; entry window open; shop up to standard; form ${form.primary}${form.editable.length ? ` with ${form.editable.map((f) => f.field).join(', ')}` : ' (picker only)'}`);

    j = judgeForm({ form, options: o });
    if (j.conflict) return stop(j.conflict, 'form');
    const values = j.values;
    pass('form', 'the options fill exactly the form\'s editable columns');

    const guarantee = parseGuarantee((await read(guaranteePath(want.subActivityId))).data);
    out.guarantee = { verify: guarantee.verify, requirements: guarantee.requirements.map((r) => ({ type: r.type, name: r.name, value: r.value, upToStandard: r.upToStandard })) };
    j = judgeGuaranteeGate({ guarantee, subActivityId: want.subActivityId });
    if (j.conflict) return stop(j.conflict, 'guarantee');
    pass('guarantee', 'seller_guarantee says verify false');

    let protocol = null;
    if (sub.hasProtocol) {
        protocol = parseProtocolInfo((await read(PROTOCOL_INFO_PATH, { body: { activity_id: sub.activityId, sub_activity_id: sub.id } })).data);
        out.protocol = { hasSigned: protocol.hasSigned, contentDigest: protocol.contentDigest };
    }
    j = judgeProtocolGate({ sub, protocol });
    if (j.conflict) return stop(j.conflict, 'protocol');
    pass('protocol', sub.hasProtocol ? 'the agreement is signed' : 'the sub-activity carries no agreement');

    const pool = parsePoolItem((await read(poolItemPath(want.subActivityId), { body: poolLookupBody(want.itemId) })).data, want.itemId);
    j = judgePoolItem({ pool, want, form });
    if (j.conflict) return stop(j.conflict, 'registrable');
    pass('registrable', `item ${want.itemId} is in the registrable list`);

    let sku = null;
    if (form.primary === 'sku_id') {
        const skus = parseProductSkus((await read(PRODUCT_SKU_PATH, { query: { item_id: want.itemId, sub_activity_id: want.subActivityId } })).data, want.itemId);
        j = judgeSku({ skus, want });
        if (j.conflict) return stop(j.conflict, 'sku');
        sku = j.sku;
        out.sku = { skuId: sku.skuId, price: sku.price, stock: sku.stock, activityValidatePrice: sku.activityValidatePrice };
        pass('sku', `SKU ${sku.skuId}: enrollable, not enrolled`);
        if (values.price) {
            const requirements = parsePriceRequirements((await read(priceRequirementPath(want.subActivityId, want.skuId))).data);
            out.priceRequirementGroups = requirements.length;
            const field = form.editable.find((f) => f.field === 'activity_price');
            const problem = priceProblem({ price: values.price, field, sku, requirements });
            if (problem) return stop(problem, 'price');
            pass('price', `${values.price.text} 元 meets the form bounds, the ${sku.activityValidatePrice !== null && sku.activityValidatePrice > 0 ? '价格准入门槛' : '商品原价'} and ${requirements.length} requirement group(s)`);
        }
        if (values.stock !== null) {
            const problem = stockProblem({ stock: values.stock, sku });
            if (problem) return stop(problem, 'stock');
            pass('stock', `${values.stock} pieces`);
        }
    }

    const targetId = form.primary === 'item_id' ? want.itemId : want.skuId;
    const regData = (await read(SIGNUP_TARGET_PATH, { body: registeredLookupBody({ subActivityId: want.subActivityId, targetId, keywordType: form.primary === 'item_id' ? 'item' : 'sku' }) })).data;
    const registered = parseRegisteredRows(regData, targetId);
    if (registered.total > registered.listed) {
        return stop(`已报名列表按「${targetId}」搜索后仍有 ${registered.total} 行、本页只有 ${registered.listed} 行：读不全，不能确定这个对象有没有报名过`, 'registered');
    }
    out.registered = registered.rows.map((r) => ({ status: r.status, statusName: statusName(r.status), activityPrice: r.activityPrice, activityStock: r.activityStock }));
    j = judgeRegistered({ rows: registered.rows, wantFen: values.price ? values.price.fen : null, wantStock: values.stock });
    if (j.conflict) return stop(j.conflict, 'registered');
    if (j.atDesired) {
        pass('registered', 'already registered at exactly this price and stock');
        out.verdict = 'atDesired';
        out.row = j.row;
        return out;
    }
    pass('registered', 'no live registration for this object');

    const row = enrollRow({ form, id: targetId, values });
    out.request = req(site, LONG_TASK_PATHS.submit, {
        body: enrollBody({ activityId: want.activityId, subActivityId: want.subActivityId, excelType: form.excelType, row }),
        headers: [['x-subsystem', 'ark']],
    });
    out.requested = requestedState({ price: values.price, stock: values.stock, fields: values.fields });
    out.values = values;
    out.targetId = targetId;
    out.verdict = 'send';
    return out;
}

export async function run(opts, ctx) {
    const activityId = checkId(opts['activity-id'], 'activity-id');
    const subActivityId = checkId(opts['sub-activity-id'], 'sub-activity-id');
    const itemId = checkId(opts['item-id'], 'item-id');
    const skuId = opts['sku-id'] === undefined ? null : checkId(opts['sku-id'], 'sku-id');
    const price = opts.price === undefined ? null : parseYuan(opts.price, '--price');
    const stock = opts.stock === undefined ? null : parseStock(opts.stock, '--stock');
    const fields = parseFormJson(opts['form-json']);
    if (opts.check && opts.execute) throw usageError('give --check (read and say) or --execute (send), not both');
    const want = { activityId, subActivityId, itemId, skuId };
    const site = getSite(opts.site ?? DEFAULT_SITE);
    const nowSec = Math.floor((ctx.now ? ctx.now() : new Date()).getTime() / 1000);
    const o = { price, stock, fields };
    const primaryId = skuId ?? itemId;

    // the request as far as the options say it: the picker's row, or the form's row when a price (or another column) is given
    const pForm = previewForm({ skuId, price, stock, fields });
    const preRow = enrollRow({ form: pForm, id: primaryId, values: { price, stock, fields: fields ?? {} } });
    const preRequest = req(site, LONG_TASK_PATHS.submit, {
        body: enrollBody({ activityId, subActivityId, excelType: pForm.primary === 'item_id' ? 2 : 1, row: preRow }), headers: [['x-subsystem', 'ark']],
    });
    const target = { kind: 'activity-enroll', id: primaryId, request: preRequest, requested: requestedState({ price, stock, fields }), unverifiable: [] };
    const undoHint = `xhs activity-withdraw --sub-activity-id ${subActivityId} --target-id ${primaryId} --item-id ${itemId} --execute`;

    if (opts.check) {
        return readRun(opts, ctx, async ({ t, timeoutMs }) => {
            const read = (path, spec = {}, ropts = {}) => readPlatform(t, req(site, path, spec), { timeoutMs, app: ACTIVITY_APP, ...ropts });
            const g = await gather({ read, site, want, options: o, nowSec });
            const verdict = g.verdict === 'send' ? 'WOULD_SEND' : g.verdict === 'atDesired' ? 'NO_CHANGE_NEEDED' : 'STATE_CONFLICT';
            const result = {
                site: site.id, object: 'activity-enroll', mode: 'check', executed: false, write: { id: WRITE_ID },
                activityId, subActivityId, itemId, ...(skuId ? { skuId } : {}),
                verdict, conflict: g.conflict, gates: g.gates, subActivity: g.sub ?? null, form: g.form ?? null, guarantee: g.guarantee ?? null, protocol: g.protocol ?? null,
                sku: g.sku ?? null, registered: g.registered ?? null,
                request: g.request ? previewOf({ request: g.request }) : null,
                undo: undoHint, note: 'nothing was sent (--check reads only); --execute sends the request above, once',
            };
            return { result, exitCode: g.verdict === 'conflict' ? EXIT.FAILURE : EXIT.OK };
        });
    }

    const state = { task: null, readAfters: 0 };
    return runWriteCommand(opts, ctx, {
        site, write: WRITE_ID, app: ACTIVITY_APP, targets: [target],
        header: {
            object: 'activity-enroll', activityId, subActivityId, itemId, ...(skuId ? { skuId } : {}),
            ...(price ? { price: { yuan: price.text, fen: price.fen } } : {}), ...(stock !== null ? { stock } : {}),
            units: { activity_price: '元（页面输入两位小数，线上同为元）', activity_stock: '件', price_requirement: '分（线上），按元比较', registered_price: '元（页面代码；账号上没有报名行，未见真实行）' },
            effects: {
                commits: '向平台承诺一个活动价（卖家让利）与活动库存：这一行审核通过、活动开始后，买家按这个价格买',
                money: '动钱：让利由卖家承担（报名价与平时价的差额），页面没有给总额上限；有 lock_stock 的子活动页面写「剩余可锁库存」，即会锁定活动库存（锁定在服务端，这是据页面文案的推断）',
                buyerVisible: '这一行变成「活动中」之后买家可见',
                undo: `报名窗口未关闭时可撤销（已审核通过的行撤销要再审核）：${undoHint}`,
            },
        },
        announce: 'sub-activity, guarantee, [agreement], registrable pool, SKU, [price requirement], registered list reads, ONE long-task submit, task polls, registered list read',
        previewNote: 'nothing was sent and nothing was read. With --execute the page\'s gates are read and applied first (the run stops with STATE_CONFLICT when one is not a "go"); the agreement is never signed on the way.',
        undo: () => undoHint,
        recheck: () => `xhs activity-enroll --activity-id ${activityId} --sub-activity-id ${subActivityId} --item-id ${itemId}${skuId ? ` --sku-id ${skuId}` : ''}${price ? ` --price ${price.text}` : ''}${stock !== null ? ` --stock ${stock}` : ''} --check   (reads the registered row; a task still running must not be submitted again)`,
        settle: { attempts: 3, delayMs: 2000 },
        hooks: ({ read }) => ({
            failure: (tg, answer) => dialogOfAnswer(answer.env.json),
            readBefore: async (tg) => {
                const g = await gather({ read, site, want, options: o, nowSec });
                if (g.verdict === 'send') { tg.request = g.request; tg.requested = g.requested; }
                return g;
            },
            atDesired: (tg, before) => before.verdict === 'atDesired',
            conflict: (tg, before) => (before.verdict === 'conflict' ? before.conflict : null),
            readAfter: async (tg, answer, before) => {
                state.readAfters += 1;
                const submitted = parseSubmitAnswer(answer.data);
                const notes = [];
                if (!submitted.taskId) {
                    notes.push(`the submit answer's task cannot be followed (${submitted.problem}); the registered list is read instead and nothing is submitted again`);
                } else if (!state.task || state.task.state === 'pending') {
                    try {
                        state.task = await pollLongTask({
                            read: async (id) => (await read(LONG_TASK_PATHS.detail, taskDetailSpec(id))).data, taskId: submitted.taskId, maxPolls: state.readAfters === 1 ? 30 : 3,
                            ...(ctx.sleep ? { sleep: ctx.sleep } : {}),
                        });
                    } catch (err) {
                        if (err?.exitCode === EXIT.AUTH || err?.code === 'RISK_CONTROL' || err?.code === 'CDP_UNREACHABLE' || err?.code === 'CDP_CLOSED' || err?.outcomeUnknown) throw err;
                        notes.push(`the task could not be followed (${String(err?.message ?? err).slice(0, 200)}); the registered list is read instead and nothing is submitted again`);
                    }
                }
                const verdict = state.task ? taskVerdict(state.task) : { refused: null, notes: [] };
                const targetId = before.targetId;
                const reg = parseRegisteredRows((await read(SIGNUP_TARGET_PATH, {
                    body: registeredLookupBody({ subActivityId, targetId, keywordType: before.form.primary === 'item_id' ? 'item' : 'sku' }),
                })).data, targetId);
                const live = reg.rows.filter((r) => r.status !== 6);
                const row = live[0] ?? reg.rows[0] ?? null;
                if (reg.total > reg.listed) notes.push('the registered list is longer than one page: the row was looked up in the first page only');
                return {
                    id: targetId, observed: observedState({ row, price: before.values.price, stock: before.values.stock, fields: before.values.fields }), row,
                    ...(verdict.refused ? { refused: verdict.refused } : {}), notes: [...notes, ...verdict.notes],
                    info: { taskId: submitted.taskId, taskState: state.task?.state ?? null, taskPolls: state.task?.polls ?? 0, registeredRows: live.length },
                };
            },
            report: (tg, before, after) => ({
                registration: {
                    before: before.registered?.length ? before.registered : null,
                    after: after?.row ? { status: after.row.status, statusName: statusName(after.row.status), activityPrice: after.row.activityPrice, activityStock: after.row.activityStock } : null,
                },
            }),
        }),
    });
}

