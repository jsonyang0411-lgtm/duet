// `qianchuan report-export-config`: what a long-time export would contain (QC-15) — the dataset and the metric names the 下载任务 page's 新建任务 dialog derives from the
// module configuration of the chosen 投放类型, and, when the rest of the choices are given, the request `qianchuan report-export-submit` would build from them. It only
// READS (one POST that the page itself makes to load the dialog); it never asks for an export.
//
// The read is the dialog's own (tools index~100.a8a2bbe6.js @32380 `_` and @56963; report-common.mjs header has the full derivation): POST
// /ad/api/data/v1/common/getUserConfAndDataSet { ModuleId, aavid } with the module of the chosen type (全域投放 7418098267902181426, 标准投放 7315033784376623131 — module
// 75810 `cF`), plus aavid / gfversion. From data.ModuleInfo it takes DataSetInfo.Identifier (the dataset key) and the Name of every group entry that carries
// MetricItemInfo (the entries of a group's subgroups when it has some). The answer shape is CAPTURED — for the 36 module ids of the data pages (structure only:
// DataSetInfo { Identifier, Name, App, Env, DataSetExtraInfo, DataSetGroupInfos [ { GroupKey, MetricOrDimension | Groups } ] }, entries { Name, NameZh, DownloadName, MetricItemInfo,
// SupportDownload, AsDefault, Sortable, Permission, Type, Source, Tags, CustomAttrs }) — and the derivation reproduces those captures; the two modules of THIS dialog were not
// among them, so which dataset and how many metrics they carry is not known until this command reads them. A name that two groups both list is sent twice by the page
// (one captured configuration does): it is counted in duplicateMetrics, not removed. SupportDownload was true or absent on every captured entry; the page ignores it and so does
// this tool (notDownloadable counts the entries that say false).
// The choices: --type overall (全域投放) | standard (标准投放); --grain day (分天) | total (汇总); --goal live (推直播间) | product (推商品), for overall only; --start / --end.
// The page's own date rules apply (end at most yesterday, start within two years, at most 180 days). Not seen: an answer for these two modules. The HTTP form has not been sampled.

import { usageError } from '../../errors.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { makeTransport } from '../request-options.mjs';
import { ACCOUNT_HELP, ACCOUNT_OPTIONS, checkAccountOption, qianchuanContext } from './common.mjs';
import {
    EXPORT_GOALS, EXPORT_GRAINS, EXPORT_TYPES, exportBody, exportChoices, exportWindow, readModuleConfig,
} from './report-common.mjs';

export const options = {
    type: { type: 'string' }, goal: { type: 'string' }, grain: { type: 'string' }, start: { type: 'string' }, end: { type: 'string' }, 'no-metrics': { type: 'boolean' },
    ...ACCOUNT_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy qianchuan report-export-config — what a long-time export would contain: the dataset and metrics of the chosen 投放类型 (read only)

  --type <t>           overall (全域投放) | standard (标准投放) — required: which module configuration to read
  --grain <g>          day (分天) | total (汇总) — with the rest of the choices, also shows the request an export would send
  --goal <g>           live (推直播间) | product (推商品) — for --type overall only (营销目标)
  --start <date>       first day of the export range, YYYY-MM-DD (the page's rules: at most two years back)
  --end <date>         last day (the page's rules: yesterday at the latest; at most 180 days after --start)
  --no-metrics         leave the metric names out of the result (their count is always there)
${ACCOUNT_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

One request: POST /ad/api/data/v1/common/getUserConfAndDataSet { ModuleId } — the read the 新建任务 dialog makes. The dataset key is the module's DataSetInfo.Identifier; the
metrics are the names of the entries that carry MetricItemInfo. With --grain (and --goal for overall, --start, --end) the result also shows the export request that
qianchuan report-export-submit would send (dimensions, filters, ordering, refer, window; the metric list is the one above) — it is not sent.
Evidence: grade B for the request (the dialog's front-end code); the module configuration's shape is captured for other modules of the data pages, not for these two.
`;

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    checkAccountOption(opts);
    const nowMs = (ctx.now ?? Date.now)();
    if (opts.type === undefined || opts.type === '') throw usageError('--type is required: overall (全域投放) or standard (标准投放)');
    // The plan is asked for by giving --grain: then every choice is checked exactly as report-export-submit checks it.
    const planned = opts.grain !== undefined || opts.goal !== undefined || opts.start !== undefined || opts.end !== undefined;
    let choices;
    let window = null;
    if (planned) {
        choices = exportChoices(opts);
        window = exportWindow(opts, nowMs);
    } else if (!Object.hasOwn(EXPORT_TYPES, opts.type)) {
        throw usageError(`unknown --type "${String(opts.type).slice(0, 40)}"`, `Types: ${Object.keys(EXPORT_TYPES).join(', ')} (全域投放 = overall, 标准投放 = standard).`);
    } else {
        choices = { type: opts.type, grain: null, goal: null };
    }
    const t = await makeTransport(site, opts, ctx);
    try {
        const account = await qianchuanContext(t, opts);
        const config = await readModuleConfig(t, account, choices.type);
        const cfg = EXPORT_TYPES[choices.type];
        let plan = null;
        if (planned) {
            const body = exportBody({ aavid: account.aavid, dataSetKey: config.dataSetKey, metrics: config.metrics, ...choices, window });
            plan = {
                type: choices.type, grain: choices.grain, goal: choices.goal, window: { start: window.start, end: window.end },
                dimensions: body.Dimensions, refer: body.refer, orderBy: body.OrderBy ?? null,
                // the advertiser account is hidden from a printed request: the condition is shown by its field only
                filters: body.Filters.Conditions.map((c) => (c.Field === 'advertiser_id' ? { Field: c.Field, Values: '<the account>', Operator: c.Operator } : c)),
                extra: body.Extra, isDownload: true, metricCount: body.Metrics.length,
            };
        }
        return {
            result: {
                site: site.id, command: 'report-export-config', type: { key: choices.type, label: cfg.label, moduleId: cfg.moduleId },
                dataSetKey: config.dataSetKey, metricCount: config.metrics.length, duplicateMetrics: config.duplicateMetrics, notDownloadable: config.notDownloadable,
                entries: config.entries, ...(opts['no-metrics'] ? {} : { metrics: config.metrics }),
                choices: { types: Object.keys(EXPORT_TYPES), grains: Object.keys(EXPORT_GRAINS), goals: Object.keys(EXPORT_GOALS) },
                plan,
                evidence: { grade: 'B', basis: 'the 新建任务 dialog\'s code (tools index~100 @57875 and @56963, index~104 @41375); the configuration\'s shape is captured for other modules, not these two' },
                note: 'read only: nothing was exported; qianchuan report-export-submit creates the task',
            },
        };
    } finally {
        t.close();
    }
}
