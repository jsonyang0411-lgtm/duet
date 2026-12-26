// `aftersale-assistant`: the 售后助手 (after-sales assistant) of /app-order/auto/aftersale — the seller's automatic-handling strategies, the platform's templates behind them, the
// summary of what they did and, per strategy, its detail and execution records. Read only: nothing is created, changed, switched or deleted (one enabled strategy refunds
// automatically; those are writes and are not built). See src/ark/aftersale-assistant.mjs for the requests and what the platform does that a caller must know.
//
//   summary    GET assistant/execute_summary
//   strategies GET assistant/query_assistant_strategy?page_no&page_size          (paged, total reported)
//   templates  GET assistant/template
//   detail     GET after-sales/assistant/assistant_strategy_detail/<id>?strategy_id   (per strategy)
//   records    GET after_sale/assistant/execute_record?strategy_id&page_no&page_size  (per strategy, paged, total reported)
//   gates      POST after-sales/gray/config/get_by_scene_keys {scene_keys: [abnormal_after_sale]}   (the page's own key list)

import {
    ASSISTANT_APP, ASSISTANT_PATHS, ASSISTANT_UNITS, DEFAULT_VIEWS, VIEWS, detailPath, detailQuery, pageSizeOf, recordsOf, recordsQuery, rowVsDetail, settingsOf, strategiesOf,
    strategiesQuery, strategyDetailOf, strategyIdsOf, strategyVsTemplate, summaryOf, templateView, templatesOf, viewsOf,
} from '../ark/aftersale-assistant.mjs';
import { GATE_KEYS, GATE_MEANING, GATE_PATH, gateBody, gatesOf } from '../ark/aftersale-lookup.mjs';
import { XhsError, usageError } from '../errors.mjs';
import { readPlatform } from '../platform.mjs';
import { PAGE_HELP, PAGE_OPTIONS, PAGING_OPTIONS, pagingOptions, rawWarning, readPages, req, withPage } from './named.mjs';

export const options = { ...PAGE_OPTIONS, ...PAGING_OPTIONS, view: { type: 'list' }, strategy: { type: 'list' }, raw: { type: 'boolean' } };

export const help = `xhs aftersale-assistant — the 售后助手: strategies, templates, summary, per-strategy detail and execution records (read only)

  --view <v,…>        ${VIEWS.join(' | ')} | all   (default ${DEFAULT_VIEWS.join(',')}; one request per view, detail and records one per strategy)
  --strategy <id,…>   narrow detail and records to these strategy ids (checked against the strategy list first; implies --view detail,records when --view is not given)
  --page-size <n>     10 | 15 | 20 | 30 | 50 (the page's own choices; default 15) — strategies and records
  --pages <n> | --all how many pages of the strategy list (and of each strategy's records) to read; --all up to --max-pages (default 50)
  --raw               the answers whole (the shop's seller id, the templates' configuration texts) — marked sensitive
${PAGE_HELP}
Each strategy is shown with the settings in the units its TEMPLATE's own config states (分 → 元, seconds → hours or days; source: the template config, never guessed), and is checked
against its template (type, action, return type, order status, names, reason subset) and, with the detail, against its list row. Amounts are 分 with 元 beside them.
The strategy list is read whenever detail or records are asked for (the ids are checked against it), the templates whenever strategies or details are shown (they carry the units).
Nothing is created, edited, switched on or off or deleted; the shop's seller id is not returned.
`;

export async function run(opts, ctx) {
    const ids = strategyIdsOf(opts);
    let views = opts.view === undefined && ids ? ['detail', 'records'] : viewsOf(opts);
    if (ids && !views.includes('detail') && !views.includes('records')) throw usageError('--strategy narrows detail and records: add --view detail and/or records');
    const perStrategy = views.includes('detail') || views.includes('records');
    const showsStrategies = views.includes('strategies') || perStrategy;
    views = VIEWS.filter((v) => views.includes(v) || (v === 'strategies' && showsStrategies) || (v === 'templates' && (showsStrategies || views.includes('templates'))));
    const size = pageSizeOf(opts);
    const { maxPages } = pagingOptions(opts, { defaultSize: size, maxSize: 50 });
    const raw = Boolean(opts.raw);
    return withPage(opts, ctx, async ({ site, t, timeoutMs }) => {
        const read = (path, { query, method, body } = {}) => readPlatform(t, req(site, path, { query, method, body }), { timeoutMs, app: ASSISTANT_APP });
        const problems = [];
        /** What a paged read says about itself, as problems: the reasons it found, and the plain fact that it stopped short when it found none. */
        const account = (what, r) => {
            problems.push(...r.problems.map((p) => `${what}: ${p}`));
            if (!r.complete && r.problems.length === 0) problems.push(`${what}: read ${r.read}${r.total !== null ? ` of ${r.total}` : ''} rows — ${r.stop === 'page-cap' ? 'the page limit was reached (use --all or more --pages)' : r.stop}`);
        };
        const rawOut = {};
        const result = { site: site.id, views };

        // ── account level: summary, strategies, templates ──
        if (views.includes('summary')) {
            const data = (await read(ASSISTANT_PATHS.summary)).data;
            result.summary = summaryOf(data);
            if (raw) rawOut.summary = data;
        }
        let listed = null;
        if (views.includes('strategies')) {
            const pages = [];
            listed = await readPages({
                name: 'assistant strategies', pageSize: size, maxPages: ids ? Math.max(maxPages, 50) : maxPages, rowKey: (row) => row?.strategyId,
                readPage: async (page) => {
                    const data = (await read(ASSISTANT_PATHS.strategies, { query: strategiesQuery({ page, size }) })).data;
                    const s = strategiesOf(data);
                    pages.push(data);
                    return { list: s.rows, total: s.total };
                },
            });
            account('the strategy list', listed);
            if (raw) rawOut.strategies = pages;
        }
        let templates = null;
        if (views.includes('templates')) {
            const data = (await read(ASSISTANT_PATHS.templates)).data;
            templates = templatesOf(data);
            if (raw) rawOut.templates = data;
        }

        // ── the strategies, each against its template ──
        const shown = new Map();
        if (listed) {
            const rows = listed.rows.map((s) => {
                const check = templates ? strategyVsTemplate(s, templates) : null;
                if (check) for (const d of check.differences) problems.push(`strategy ${s.strategyId} against its template: ${d}`);
                const st = check ? settingsOf(s, check.template) : null;
                const view = {
                    ...s,
                    ...(check ? { template: check.template ? { type: check.template.type, name: check.template.name } : null, templateAgreement: check.differences.length ? check.differences : 'agrees' } : {}),
                    ...(st ? { settings: st.settings, otherSettings: st.other } : {}),
                };
                shown.set(String(s.strategyId), { row: s });
                return view;
            });
            result.strategies = { total: listed.total, read: listed.read, pages: listed.pages, complete: listed.complete, stop: listed.stop, rows };
        }
        if (templates) result.templates = { count: templates.length, rows: templates.map((x) => { const { templateConfigModelPc, ...rest } = templateView(x); return rest; }) };

        // ── per strategy: detail and records ──
        let wanted = [];
        if (perStrategy) {
            const known = listed.rows.map((s) => String(s.strategyId));
            wanted = ids ?? known;
            const unknown = wanted.filter((id) => !known.includes(id));
            if (unknown.length) {
                throw new XhsError('NOT_FOUND', `the strategy list has no strategy ${unknown.join(', ')}; nothing else was asked`,
                    { hint: `The strategies are listed by "xhs aftersale-assistant --view strategies" (read ${listed.read} of ${listed.total}).` });
            }
        }
        if (views.includes('detail')) {
            result.details = [];
            for (const id of wanted) {
                const data = (await read(detailPath(id), { query: detailQuery(id) })).data;
                const detail = strategyDetailOf(data, id);
                const vsList = rowVsDetail(shown.get(id).row, detail);
                const vsTemplate = templates ? strategyVsTemplate(detail, templates) : null;
                if (vsList.differing.length) problems.push(`strategy ${id}: the list row and the detail disagree on ${vsList.differing.join(', ')}`);
                if (vsTemplate) for (const d of vsTemplate.differences) problems.push(`strategy ${id} (detail) against its template: ${d}`);
                const st = vsTemplate ? settingsOf(detail, vsTemplate.template) : null;
                result.details.push({
                    strategyId: detail.strategyId, strategy: detail, ...(st ? { settings: st.settings, otherSettings: st.other } : {}),
                    agreement: { withListRow: vsList, withTemplate: vsTemplate ? (vsTemplate.differences.length ? vsTemplate.differences : 'agrees') : null },
                });
                if (raw) (rawOut.details ??= {})[id] = data;
            }
        }
        if (views.includes('records')) {
            result.records = [];
            for (const id of wanted) {
                const pages = [];
                const r = await readPages({
                    name: `assistant records of ${id}`, pageSize: size, maxPages, rowKey: null,
                    readPage: async (page) => {
                        const data = (await read(ASSISTANT_PATHS.records, { query: recordsQuery(id, { page, size }) })).data;
                        const rec = recordsOf(data);
                        pages.push(data);
                        return { list: rec.rows, total: rec.total };
                    },
                });
                account(`the records of strategy ${id}`, r);
                result.records.push({ strategyId: id, total: r.total, read: r.read, pages: r.pages, complete: r.complete, stop: r.stop, rows: r.rows });
                if (raw) (rawOut.records ??= {})[id] = pages;
            }
        }

        // ── the summary against the records: reported, not judged (the relation has only held with both at 0) ──
        if (result.summary && result.records && result.strategies?.complete) {
            const complete = result.records.every((r) => r.complete) && result.records.length === listed.rows.length;
            result.comparison = {
                executedOrdersInSummary: result.summary.totalExecuteOrders,
                recordsTotalAcrossStrategies: complete ? result.records.reduce((a, r) => a + r.total, 0) : null,
                note: 'the summary\'s 累计执行订单 and the records\' totals were both 0 on the account; no relation between them is asserted',
            };
        }

        // ── the page's gray switch ──
        if (views.includes('gates')) {
            const keys = GATE_KEYS.assistant;
            const data = (await read(GATE_PATH, { method: 'POST', body: gateBody(keys) })).data;
            result.gates = { ...gatesOf(data, keys), meaning: Object.fromEntries(keys.map((k) => [k, GATE_MEANING[k]])) };
            if (result.gates.missing.length) problems.push(`the gray answer does not name ${result.gates.missing.join(', ')}: reported as null, not as off`);
            if (raw) rawOut.gates = data;
        }

        if (problems.length) ctx.note(`[INCOMPLETE] aftersale-assistant: ${problems.join('; ')}`);
        if (raw) {
            rawWarning(ctx, 'the shop\'s seller id and the templates\' configuration texts');
            result.raw = rawOut;
        }
        result.complete = problems.length === 0;
        result.problems = problems;
        result.units = ASSISTANT_UNITS;
        return { result, sensitive: raw };
    });
}
