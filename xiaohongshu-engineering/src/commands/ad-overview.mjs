// `ad-overview`: 乘风 推广数据 → 整体概览 (/app-ad/ark-data-home), the 数据概览 consumption cards. Read only. The page asks four `data/report` summaries of `fee` for the account — one per
// web module — and shows each with its chain ratio against the window before (module 45361 of the ads-cf bundle; the request bodies below are the page's own: no timeUnit, no paging,
// `filters: []`). The platform refuses the object form of filters the page code builds (code -1, 2026-10-15): the page's helper turns it into the array form first.

import { XhsError, usageError } from '../errors.mjs';
import { addDays, checkDate, todayInShanghai } from '../dates.mjs';
import { readPlatform } from '../platform.mjs';
import { CAMPAIGN_PATHS, readReport } from '../ad/campaigns.mjs';
import { PAGE_HELP, PAGE_OPTIONS, req, withPage } from './named.mjs';

export const options = { ...PAGE_OPTIONS, start: { type: 'string' }, end: { type: 'string' } };

/** The four cards, in the page's order of reading: the webModule each asks (A.d0 of the page's module 18846). */
export const CARDS = Object.freeze([
    { key: 'all', label: '推广汇总', webModule: 'overall_front' },
    { key: 'standard', label: '标准投', webModule: 'front' },
    { key: 'increment', label: '简单投', webModule: 'roi2_front' },
    { key: 'storewide', label: '店铺托管', webModule: 'shop_hosting' },
]);

export const help = `xhs ad-overview — 乘风 推广数据 → 整体概览: the consumption of the account by kind of 推广 (read only, ${CARDS.length} requests)

  --start / --end      YYYY-MM-DD (default: today, as the page opens: the day so far)
${PAGE_HELP}
Cards: ${CARDS.map((c) => `${c.key} (${c.label}: ${c.webModule})`).join(', ')}. Each is the account's \`fee\` in 元 (the page prints Number(fee) beside 「元」) and its chain ratio against
the window before: the platform's text ("12.5%"), "-" when there is none — a missing figure is null here, where the page shows 0. Nothing is created or changed.
Trends and other figures of the same modules: "xhs ad-report --web-module <module> --source account --pattern line_chart".
`;

const NUMBER = /^-?\d+(?:\.\d+)?$/;
const PERCENT = /^-?\d+(?:\.\d+)?%$/;

/** The card's `fee` and `feeChainRatio` from one report answer, or SCHEMA_MISMATCH: a missing `fee` is a changed answer, never 0. */
export function readCard(card, data) {
    const r = readReport(data);
    const totals = r.totals;
    if (totals === null || typeof totals !== 'object' || typeof totals.fee !== 'string') {   // an array has no `fee` text either
        throw new XhsError('SCHEMA_MISMATCH', `the ${card.label} card (${card.webModule}) answered without a fee figure: a missing figure is not 0`, { hint: 'The report answer may have changed — read "xhs ad-report --web-module ' + card.webModule + '".' });
    }
    const problems = [...r.problems];
    const fee = NUMBER.test(totals.fee) ? Number(totals.fee) : null;                          // "" and "-" are no figure: null, and not a problem
    if (fee === null && totals.fee !== '' && totals.fee !== '-') problems.push(`fee "${totals.fee}" is not a number`);
    const ratioText = typeof totals.feeChainRatio === 'string' ? totals.feeChainRatio : null;
    let ratio = null;
    if (ratioText !== null && ratioText !== '-' && ratioText !== '') {
        if (PERCENT.test(ratioText)) ratio = Number(ratioText.slice(0, -1)) / 100;
        else problems.push(`feeChainRatio "${ratioText}" is not a percentage text`);
    }
    return {
        key: card.key, label: card.label, webModule: card.webModule, dataUpdateTime: r.dataUpdateTime,
        fee: { text: totals.fee, value: fee, unit: 'yuan' },
        feeChainRatio: { text: ratioText, fraction: ratio },
        problems,
    };
}

export async function run(opts, ctx) {
    const today = todayInShanghai(ctx.now ? ctx.now() : new Date());
    const start = checkDate('start', opts.start ?? today);
    const end = checkDate('end', opts.end ?? today);
    if (end < start) throw usageError('--end is before --start');
    return withPage(opts, ctx, async ({ site, t, timeoutMs }) => {
        const cards = [];
        for (const card of CARDS) {
            const body = { columns: ['fee'], startDate: start, endDate: end, webModule: card.webModule, dataSource: 'account', dataPattern: 'summary', filters: [] };
            const data = (await readPlatform(t, req(site, CAMPAIGN_PATHS.report, { body }), { timeoutMs, app: 'ads-cf' })).data;
            cards.push(readCard(card, data));
        }
        const problems = cards.flatMap((c) => c.problems.map((p) => `${c.key}: ${p}`));
        const known = cards.filter((c) => c.fee.value !== null);
        const parts = cards.filter((c) => c.key !== 'all');
        const partsKnown = parts.every((c) => c.fee.value !== null);
        const all = cards.find((c) => c.key === 'all');
        return {
            result: {
                site: site.id,
                window: { start, end, dataUpdateTime: [...new Set(cards.map((c) => c.dataUpdateTime))], note: 'the page opens on today (the day so far); the chain ratio compares with the window of the same length before' },
                cards: Object.fromEntries(cards.map(({ problems: _p, ...c }) => [c.key, c])),
                checks: {
                    partsSum: {
                        rule: 'a hypothesis, not a platform statement: 推广汇总 = 标准投 + 简单投 + 店铺托管 (the page shows the four side by side; no row of spend has been seen to test it)',
                        all: all.fee.value,
                        parts: partsKnown ? Math.round(parts.reduce((a, c) => a + c.fee.value, 0) * 100) / 100 : null,
                        agree: all.fee.value !== null && partsKnown ? Math.round(parts.reduce((a, c) => a + c.fee.value, 0) * 100) === Math.round(all.fee.value * 100) : null,
                        verdict: 'unverified',
                    },
                },
                units: { fee: '元 (page code: the card prints Number(fee) beside 「元」; the report\'s money formatter does not divide by 100)' },
                evidence: { pair: 'each card answered code 0 on 2026-10-15; the account has no spend, so every fee read 0.00', rowsSeen: false, figuresKnown: known.length },
                complete: problems.length === 0,
                problems,
            },
        };
    });
}
