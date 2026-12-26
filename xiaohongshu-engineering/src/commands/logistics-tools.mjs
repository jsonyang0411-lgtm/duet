// `logistics-tools`: 物流工具 — the shop's logistics configuration (read only): 店铺运费策略, 运费模板 (商品运费设置), 地址库, 物流模板 and 多地址退货策略.
//
//   --view strategy   店铺运费策略 (logistics_tool/strategy/get; "数据不存在" is the platform's way of saying none is set)
//   --view templates  运费模板 (the page's list; --check-usage reads each template's used_item and reconciles it with usedItemCount)
//   --view addresses  地址库 (ids, the two default flags, the risk mark — no contact, no place, unless --raw)
//   --view plans      物流模板 (planInfoCategory 1 自主 and 2 小红书物流)
//   --view returns    多地址退货策略 (page_strategy; --strategy-id for one)
//   --view all        the five (default)
//
// Nothing is created, edited or deleted: those are writes and are not built.

import { usageError } from '../errors.mjs';
import {
    NOT_THIS_SHOPS_STRATEGY, NO_STRATEGY, PAGE_SIZES, PLAN_CATEGORIES, TOOLS_APP, TOOLS_PATHS, TOOLS_UNITS,
    addressesQuery, plansQuery, readAddresses, readPlans, readReturnStrategies, readReturnStrategy, readStrategy, readTemplateUsed, readTemplates, returnStrategiesQuery,
    returnStrategyQuery, templateUsedQuery, templatesQuery,
} from '../ark/logistics-tools.mjs';
import { readPlatform } from '../platform.mjs';
import { PAGE_HELP, PAGE_OPTIONS, PAGING_HELP, PAGING_OPTIONS, noteIncomplete, pagingOptions, rawWarning, readPages, req, withPage } from './named.mjs';

const VIEWS = ['strategy', 'templates', 'addresses', 'plans', 'returns', 'all'];

export const options = { ...PAGE_OPTIONS, ...PAGING_OPTIONS, view: { type: 'string' }, 'check-usage': { type: 'boolean' }, 'strategy-id': { type: 'string' }, raw: { type: 'boolean' } };

export const help = `xhs logistics-tools — 物流工具: the shop's logistics configuration (read only)

  --view <v>           strategy | templates | addresses | plans | returns | all (default)
  strategy:            店铺运费策略 — 不设置 / 满额包邮 / 全场包邮 (the platform answers "数据不存在" while none is set)
  templates:           运费模板 (商品运费设置): id, name, charging mode, source, items using it, regions not delivered to, the default charge
    --check-usage      also read each template's used_item and compare its total with the template's usedItemCount (one request per template)
  addresses:           地址库: how many addresses, which one is the default for sending and for returns, each one's risk mark. The contact, phone and place are NOT output
  plans:               物流模板: the plans of both categories the page asks (1 自主, 2 小红书物流) and the modes opened
  returns:             多地址退货策略: the list (the account has none: rows are never seen, ids and field names only)
    --strategy-id <n>  one strategy (get_strategy); an id that is not this shop's is answered "商家id不一致"
  --raw                rows as the platform sends them — INCLUDING the seller's contact, phone and address — marks the result sensitive
${PAGING_HELP.replace('(default 20)', `(default: the page's own — templates ${PAGE_SIZES.templates}, addresses ${PAGE_SIZES.addresses}, returns ${PAGE_SIZES.returns})`)}${PAGE_HELP}
Charges are 分 and weights grams on the wire (units says so, from the template editor's conversion); times are Beijing time. Nothing is created, edited or deleted.
`;

export function parseOptions(opts) {
    const view = String(opts.view ?? 'all');
    if (!VIEWS.includes(view)) throw usageError(`--view must be one of ${VIEWS.join(' | ')} (got "${view}")`);
    const has = (v) => view === v || view === 'all';
    if (opts['check-usage'] && !has('templates')) throw usageError('--check-usage is for the 运费模板 list: use --view templates or all');
    let strategyId;
    if (opts['strategy-id'] !== undefined) {
        if (!has('returns')) throw usageError('--strategy-id is for the 多地址退货策略: use --view returns or all');
        if (!/^\d{1,18}$/.test(String(opts['strategy-id']))) throw usageError(`--strategy-id must be a number (got "${opts['strategy-id']}")`);
        strategyId = Number(opts['strategy-id']);
    }
    const paging = ['page-size', 'pages', 'all', 'max-pages'].some((k) => opts[k] !== undefined);
    if (paging && !(has('templates') || has('addresses') || has('returns'))) throw usageError('the paging options are for the template, address and return-strategy lists');
    return { view, has, checkUsage: Boolean(opts['check-usage']), strategyId };
}

export async function run(opts, ctx) {
    const parsed = parseOptions(opts);
    const { has } = parsed;
    const raw = Boolean(opts.raw);
    const sizeOf = (list) => pagingOptions(opts, { defaultSize: PAGE_SIZES[list], maxSize: 100 });
    if (raw) rawWarning(ctx, 'the seller\'s contact name, phone and full address of every address and plan');
    return withPage(opts, ctx, async ({ site, t, timeoutMs }) => {
        const send = (path, spec, extra = {}) => readPlatform(t, req(site, path, spec), { timeoutMs, app: TOOLS_APP, ...extra });
        const result = { site: site.id, view: parsed.view };
        const rawRows = {};
        const problems = [];
        const complete = [];

        if (has('strategy')) {
            const strategy = readStrategy(await send(TOOLS_PATHS.strategy, { method: 'GET' }, { refusals: [NO_STRATEGY] }));
            const { problems: p, ...out } = strategy;
            problems.push(...p);
            result.strategy = out;
        }

        if (has('templates')) {
            const { pageSize, maxPages } = sizeOf('templates');
            let templateWithheld = [];
            const list = await readPages({
                name: '运费模板', pageSize, maxPages, firstPage: 1, rowKey: (r) => r.templateId,
                readPage: async (pageIndex) => {
                    const answer = (await send(TOOLS_PATHS.templates, { method: 'GET', query: templatesQuery({ pageIndex, pageSize }) })).data;
                    const page = readTemplates(answer);
                    problems.push(...page.problems);
                    templateWithheld = [...new Set([...templateWithheld, ...page.withheld])].sort();
                    if (raw) (rawRows.templates ??= []).push(...answer.templates);
                    return { list: page.rows, total: page.total };
                },
            });
            noteIncomplete(ctx, '运费模板', list);
            complete.push(list.complete);
            problems.push(...list.problems);
            const templates = { total: list.total, read: list.rows.length, pages: list.pages, complete: list.complete, withheld: templateWithheld, rows: list.rows };
            if (parsed.checkUsage) {
                const checks = [];
                for (const row of list.rows) {
                    const used = readTemplateUsed((await send(TOOLS_PATHS.templateUsed, { method: 'GET', query: templateUsedQuery({ templateId: row.templateId }) })).data);
                    const agree = used.total === row.usedItemCount;
                    checks.push({ templateId: row.templateId, usedItemCount: row.usedItemCount, usedItemTotal: used.total, agree });
                    if (!agree) problems.push(`template ${row.templateId}: usedItemCount is ${row.usedItemCount} but used_item reports ${used.total}`);
                }
                templates.usageCheck = { checked: checks.length, agree: checks.filter((c) => c.agree).length, rows: checks };
            }
            result.templates = templates;
        }

        if (has('addresses')) {
            const { pageSize, maxPages } = sizeOf('addresses');
            let withheld = [];
            const list = await readPages({
                name: '地址库', pageSize, maxPages, firstPage: 1, rowKey: (r) => r.addressRecordId,
                readPage: async (pageIndex) => {
                    const answer = (await send(TOOLS_PATHS.addresses, { method: 'GET', query: addressesQuery({ pageIndex, pageSize }) })).data;
                    const page = readAddresses(answer);
                    problems.push(...page.problems);
                    withheld = [...new Set([...withheld, ...page.withheld])].sort();
                    if (raw) (rawRows.addresses ??= []).push(...answer.data);
                    return { list: page.rows, total: page.total };
                },
            });
            noteIncomplete(ctx, '地址库', list);
            complete.push(list.complete);
            problems.push(...list.problems);
            const defaults = {
                delivery: list.rows.filter((r) => r.deliveryDefault).map((r) => r.addressRecordId),
                returns: list.rows.filter((r) => r.returnDefault).map((r) => r.addressRecordId),
            };
            result.addresses = { total: list.total, read: list.rows.length, pages: list.pages, complete: list.complete, defaults, rows: list.rows, withheld, ...(raw ? {} : { note: 'the contact, phone and place of each address are not output (--raw)' }) };
        }

        if (has('plans')) {
            const plans = [];
            for (const category of Object.keys(PLAN_CATEGORIES).map(Number)) {
                const answer = (await send(TOOLS_PATHS.plans, { method: 'GET', query: plansQuery(category) })).data;
                const read = readPlans(answer, category);
                problems.push(...read.problems);
                if (raw && Array.isArray(answer.planInfoList)) (rawRows.plans ??= []).push(...answer.planInfoList);       // a category with no plan answers without the list
                const { problems: _p, ...out } = read;
                plans.push(out);
            }
            result.plans = plans;
        }

        if (has('returns')) {
            const { pageSize, maxPages } = sizeOf('returns');
            const list = await readPages({
                name: '多地址退货策略', pageSize, maxPages, firstPage: 0, rowKey: (r) => r.id,
                readPage: async (page) => {
                    const answer = (await send(TOOLS_PATHS.returnStrategies, { method: 'GET', query: returnStrategiesQuery({ page, pageSize }) })).data;
                    const read = readReturnStrategies(answer);
                    if (raw) (rawRows.returns ??= []).push(...answer.page_info.config_info);
                    return { list: read.rows, total: read.total };
                },
            });
            noteIncomplete(ctx, '多地址退货策略', list);
            complete.push(list.complete);
            problems.push(...list.problems);
            const returns = { total: list.total, read: list.rows.length, pages: list.pages, complete: list.complete, rows: list.rows };
            if (list.rows.length === 0) returns.note = 'the row structure has never been seen on the account (it has no strategy): rows are ids and field names only';
            if (parsed.strategyId !== undefined) {
                const answer = await send(TOOLS_PATHS.returnStrategy, { method: 'GET', query: returnStrategyQuery(parsed.strategyId) }, { refusals: [NOT_THIS_SHOPS_STRATEGY] });
                returns.strategy = answer.refusal
                    ? { requestedId: parsed.strategyId, found: false, platformSaid: answer.refusal }
                    : { requestedId: parsed.strategyId, found: true, ...readReturnStrategy(answer.data) };
                if (raw && !answer.refusal) (rawRows.returnStrategy ??= []).push(answer.data);
            }
            result.returns = returns;
        }

        result.complete = complete.length ? complete.every(Boolean) : true;
        result.problems = problems;
        result.units = TOOLS_UNITS;
        if (raw) result.raw = rawRows;
        return { sensitive: raw, result };
    });
}
