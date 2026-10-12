// `qianchuan plan-edit-detail --id <adId>`: one plan as its EDIT form reads it — the settings the whole-form write commands rebuild, the products and their
// creatives, the 抖音号, and the platform's permission flags (QC-02 plan detail, QC-09 / QC-11 the edit form's input). Read only.
//
// THE REQUEST is the edit page's own (edit-form-detail.mjs): GET /ad/api/creation/v1/ad/adDetail?deliveryScene=2&adId=<plan>&checkUniPromAuthDowngrade=1
// &needCanDeliveryVerticalImage=1&aavid&gfversion — the initialFn `initialFnLoad` of the uni-creation form (index~95 @48151, module 43531), grade B. It is not the
// detail `qianchuan campaign-detail` sends (ad-detail-plus, the plan table's): the edit form reads this one, and its answer carries the creatives
// (createMultiProductsCreative) the form rebuilds.
// THE ANSWER is checked against the structure of the one real answer seen (grade A, names and types only, a 商品自选 控成本 plan): every key the edit form or the
// read-back needs is REQUIRED (missing or of another type is SCHEMA_MISMATCH, never a null) — see edit-form-detail.mjs formFacts. A business error is the
// platform's own words (PLATFORM_ERROR); an answer for another plan, or without a plan, is SCHEMA_MISMATCH.
// THE PROJECTION: plan (the settings, budget in 1/100000 yuan with budgetYuan, times in Beijing time), products (id, name, tag count, channel), creatives (per
// product: isUserEdit, creativeType, hideInAweme and the NUMBER of self-selected videos / images / titles), aweme (the bound 抖音号 ids), operations (every
// operation.* flag with the platform's reason, digits of other ids masked), editable (operation.editOperation), and editForm: whether the whole-form write
// commands can rebuild this plan's form from the detail alone (edit-form-body.mjs supportReasons without the other reads; the write commands make those too) —
// that includes what the edit page itself would refuse: a 全店托管 plan (adDetailInfo.uniPromShopId set) and a name, day budget or ROI goal its own validators reject.
// A product's channel binding (an integer or an object on the page's side) is shown as its keys, never its values.
// --raw keeps the platform's whole answer instead.
// Not seen: the answer for a plan the platform does not know, a 放量 or 推直播间 plan's answer, a plan with self-selected materials, a false permission flag.

import { usageError } from '../../errors.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { makeTransport } from '../request-options.mjs';
import { ACCOUNT_HELP, ACCOUNT_OPTIONS, checkAccountOption, qianchuanContext } from './common.mjs';
import { supportReasons } from './edit-form-body.mjs';
import { ADDETAIL_PATH, formGaps, projectFacts } from './edit-form-detail.mjs';
import { foreignCreativeSourceReasons, overallSupportReasons } from './edit-overall-body.mjs';
import { projectOverallFacts, readPlanForEdit, readPlanRaw } from './edit-overall-detail.mjs';

export const options = {
    ...ACCOUNT_OPTIONS, id: { type: 'string' }, raw: { type: 'boolean' },
    ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy qianchuan plan-edit-detail — one plan as its edit form reads it: settings, products, creatives, 抖音号, permission flags (read only)

  --id <adId>          the plan's id (digits; required) — the id the list commands print as "id"
${ACCOUNT_HELP}  --raw                keep the platform's whole answer instead of the projection
  --no-open            do not open a background tab when no 千川 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

The request is the edit page's own: GET ${ADDETAIL_PATH} with deliveryScene=2 (editing), adId, checkUniPromAuthDowngrade=1 and
needCanDeliveryVerticalImage=1 (the uni-creation form's initialFn; grade B). Its answer is checked against the structure of the one real answer seen (grade A,
a 商品自选 控成本 plan): a key the edit form needs that is missing or of another type is SCHEMA_MISMATCH. plan has the settings (budget in 1/100000 yuan with
budgetYuan, times in Beijing time), products the plan's products, creatives per product how many self-selected videos / images / titles it holds (counts only),
operations every permission flag with the platform's reason, editable operation.editOperation (false: the page disables 保存), and editForm whether the
whole-form write commands (plan-edit-products, plan-edit-form-aigc, plan-edit-qcpx, plan-edit-start) can rebuild this plan's form, judged from this detail
alone (those commands also read the account's flags, the pre-check, the 抖音号 and the excluded materials before they decide). The judgement includes what the edit
page itself would refuse: a 全店托管 plan (adDetailInfo.uniPromShopId set: "请求失败，管理全店托管请前往投放管理页面") and a name, a day budget or an ROI goal its own
validators reject (against the page's default bounds; the bounds the platform's suggestion would set instead are not read). A product's channel binding is shown as the
names of its keys, never its values.
乘方 plans: a plan whose first GET (adDetail) says adlabScene 1 is read once more with the multi edit page's own request (POST /ad/api/creation/v1/ad/adDetailSectional) and printed as scene: overall, with
pairs (one per product and 抖音号, with the 抖音号's user id — the id plan-edit-products --pair takes; a write command's result prints an index instead), aweme (bound, distinct, multi, noAweme, autoPull,
brother) and the same plan / products / operations / editable blocks; editForm.reasons is what the 乘方 branch of the write commands refuses, judged from this detail alone (a 仅投商城 plan, an open
auto-pull, self-selected materials, a brother plan, a stored creativeSource that is not the name of its 抖音号, …). A detail that names a scene neither 0 nor 1 is a reason of its own (the whole-form
commands refuse it). That read is built from the saved page code and ran for real on 2026-10-11 (read-only: each of the account's 72 乘方 plans once — all one product and one 抖音号 — and the tool's test plan between its edits;
docs/VALIDATION.md section 52); --raw keeps both answers.
Plans the form is not rebuilt for: a 全店托管 or 放量 plan's creative entries are { productId, createCreativeInfo } with no isUserEdit (read live 2026-10-12). The read reads such an answer —
creatives[].isUserEdit is null (unknown) and editForm.reasons says that the key is missing, beside the 放量 / 全店托管 reasons — while the write commands, which rebuild the form from that key, still
refuse the answer as SCHEMA_MISMATCH (nothing is sent). A key that is there and is not true/false, or any other change of the answer's shape, is SCHEMA_MISMATCH here as before.
--raw is the platform's answer whatever the form reader thinks of it: when the reader cannot read it, formReader { rebuildable: false, problem } stands beside raw with the reader's words (field names
and kinds, never a value); a platform refusal (a plan that does not exist, a wall) is still the command's failure.
`;

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    // the account first (every 千川 command refuses a malformed --aavid before anything else), then the plan id; nothing is opened before
    checkAccountOption(opts);
    if (opts.id === undefined || opts.id === '') throw usageError('--id is required', 'The plan id is the "id" of a row of qianchuan uni-campaigns.');
    if (!/^[1-9]\d{0,31}$/.test(opts.id)) throw usageError('--id must be digits (no leading zero)');
    const t = await makeTransport(site, opts, ctx);
    try {
        const account = await qianchuanContext(t, opts);
        if (opts.raw) {
            // the platform's own answer, whatever the form reader makes of it (a 全店托管 放量 plan's entries lack isUserEdit): the reader's verdict, if it has one, stands beside it
            const rawRead = await readPlanRaw(t, account, opts.id);
            return { result: { site: site.id, command: 'plan-edit-detail', id: opts.id, raw: rawRead.json, ...(rawRead.kind === 'overall' ? { first: rawRead.first } : {}), ...(rawRead.problem === null ? {} : { formReader: { rebuildable: false, problem: rawRead.problem } }) } };
        }
        const read = await readPlanForEdit(t, account, opts.id, { lenient: true });
        const { json, facts } = read;
        if (read.kind === 'overall') {
            const reasons = [...formGaps(facts), ...overallSupportReasons(facts, null), ...foreignCreativeSourceReasons(facts)];
            return {
                result: {
                    site: site.id, command: 'plan-edit-detail', id: opts.id,
                    ...projectOverallFacts(facts),
                    editForm: {
                        rebuildable: reasons.length === 0, reasons,
                        note: 'judged from this detail alone: the write commands also read the account\'s whitelist and A/B parameters, the pre-check, the 抖音号 and the excluded materials before they decide',
                    },
                },
            };
        }
        const reasons = [...formGaps(facts), ...(read.sceneReason ? [read.sceneReason] : []), ...supportReasons(facts, null)];
        if (facts.editable.allowed === false) reasons.push(`the platform says this plan cannot be edited (operation.editOperation.editable false${facts.editable.reason ? `: ${facts.editable.reason}` : ''})`);
        return {
            result: {
                site: site.id, command: 'plan-edit-detail', id: opts.id,
                ...projectFacts(facts),
                editForm: {
                    rebuildable: reasons.length === 0, reasons,
                    note: 'judged from this detail alone: the write commands also read the account\'s whitelist and A/B parameters, the pre-check, the 抖音号 and the excluded materials before they decide',
                },
            },
        };
    } finally {
        t.close();
    }
}
