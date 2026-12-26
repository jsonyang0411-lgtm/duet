// `aftersale-indicators`: the 售后服务指标 of the after-sales workbench — the shop's rejection, overdue and completion-time indicators with the peers' averages and the shop's
// rank, the thresholds the page colours them by, and the platform's diagnosis. Read only. The block is the data-centre gateway (butterfly/data) asked by THIS frontend, so it is
// signed as fulfillmentaftersaleark. See src/ark/aftersale-service.mjs for the units and what the platform does that a caller must know.
//
//   POST butterfly/data?type=afterSaleOverallV2, GET after-sales/merchant_data_abnormal_standard, GET after-sales/merchant_data_diagnosis   (fulfillmentaftersaleark)

import {
    AFTERSALE_APP, INDICATOR_BLOCK, INDICATOR_DATES, INDICATOR_UNITS, SERVICE_PATHS, abnormalStandard, diagnosisOf, indicatorPeriod, indicatorReport,
} from '../ark/aftersale-service.mjs';
import { readPlatform } from '../platform.mjs';
import { readBlocks } from './data-read.mjs';
import { PAGE_HELP, PAGE_OPTIONS, rawWarning, req, withPage } from './named.mjs';

export const options = { ...PAGE_OPTIONS, date: { type: 'string' }, raw: { type: 'boolean' } };

export const help = `xhs aftersale-indicators — the 售后服务指标: rejection, overdue and completion-time indicators, the peers, the thresholds, the diagnosis (read only, 3 requests)

  --date <p>           ${Object.entries(INDICATOR_DATES).map(([k, v]) => `${k} (${v.label})`).join(' | ')}   (default last30; the block answers any other period with a server error)
  --raw                the diagnosis items and the block's whole row as the platform sends them
${PAGE_HELP}
result.indicators are the page's own table: value, ratio (the change against the previous period of the same length; null when the platform sends none), the peers' average, the
shop's rank among the peers (a fraction of 1, higher is better — inferred from the page's key and the values; the platform labels it 同行优秀) and the page's definition. A percent
is a fraction of 1, a duration is in hours, a count is in times. result.abnormalStandard are the thresholds the page colours an indicator by. result.diagnosis is the platform's
own list of suggestions (the account has none, so its item shape is from the page's code only). An indicator the row lacks is null and listed in result.missing, never 0.
Every number here is the shop's own business data: it is output for the caller and never written to a file by this command.
`;

export async function run(opts, ctx) {
    const period = indicatorPeriod(opts.date);
    return withPage(opts, ctx, async ({ site, t, timeoutMs }) => {
        const [block] = await readBlocks({ site, t, timeoutMs }, [{ blockKey: INDICATOR_BLOCK, filterMap: { dateType: period.dateType } }], { app: AFTERSALE_APP });
        const report = indicatorReport(block);
        const standard = abnormalStandard((await readPlatform(t, req(site, SERVICE_PATHS.standard), { timeoutMs, app: AFTERSALE_APP })).data);
        const diagnosisAnswer = (await readPlatform(t, req(site, SERVICE_PATHS.diagnosis), { timeoutMs, app: AFTERSALE_APP })).data;
        const diagnosis = diagnosisOf(diagnosisAnswer);
        if (report.problems.length) ctx.note(`[INCOMPLETE] aftersale-indicators: ${report.problems.join('; ')}`);
        if (opts.raw) rawWarning(ctx, 'the diagnosis items and the block\'s whole row as the platform sends them (shop business data)');
        const { row, ...shown } = report;
        return {
            result: {
                site: site.id, period: { name: period.name, label: period.label, dateType: period.dateType }, blockKey: block.blockKey, blockName: block.blockName,
                ...shown, abnormalStandard: standard, diagnosis: opts.raw ? { ...diagnosis, rawItems: diagnosisAnswer.merchant_data_diagnosis_list } : diagnosis,
                complete: report.problems.length === 0, units: INDICATOR_UNITS,
                ...(opts.raw ? { row } : {}),
            },
            sensitive: Boolean(opts.raw),
        };
    });
}
