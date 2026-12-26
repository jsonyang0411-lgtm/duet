// 数据中心 (datacenterark): the data-block gateway. Pure: request bodies and row flattening.
//
// Every 数据中心 page reads through one endpoint (captured 2026-09-28 on 总览, 商品总览, 成交分析):
//   POST /api/edith/butterfly/data?type=<first blockKey>
//        {requestBody: {blockElements: [{blockKey, filterMap, page?, size?, orderBy?}]}}
//     → data [{blockKey, blockName, data: [row], meta: {dimensions[], metrics[]}, count, statisticsDate, …}]
// A row cell is {value, ratio?} (ratio: change against the previous period). The block arkBlockKeyVaildDateList
// is the catalog itself: every blockKey with its name, page (productUrl), first partition and retention.
// Date filters (bundle enum): dateType -1 now, 1 day (recent_1), 2 recent_7, 14, 15, 3 recent_30, 90, 180,
// 4 week, 5 month (date YYYY-MM-01), 6 quarter, 4000 year, 99 so far, 0 custom (startDate / endDate).

import { usageError } from '../errors.mjs';
import { isCalendarDate } from '../dates.mjs';

export const DATA_PATH = 'edith:/butterfly/data';
export const DATA_APP = 'datacenterark';
export const CATALOG_BLOCK = 'arkBlockKeyVaildDateList';

export const DATE_SELECT = Object.freeze({
    now: { dateType: -1, dateSelectType: 'now' },
    recent_1: { dateType: 1, dateSelectType: 'recent_1' },
    recent_7: { dateType: 2, dateSelectType: 'recent_7' },
    recent_14: { dateType: 14, dateSelectType: 'recent_14' },
    recent_30: { dateType: 3, dateSelectType: 'recent_30' },
    recent_90: { dateType: 90, dateSelectType: 'recent_90' },
    recent_180: { dateType: 180, dateSelectType: 'recent_180' },
});

/** --date recent_7 | recent_30 | … | YYYY-MM-DD..YYYY-MM-DD (custom; the date format of custom is not captured yet). */
export function dateFilter(text = 'recent_7') {
    if (DATE_SELECT[text]) return { ...DATE_SELECT[text] };
    const m = String(text).match(/^(\d{4}-\d{2}-\d{2})\.\.(\d{4}-\d{2}-\d{2})$/);
    if (m) {
        if (!isCalendarDate(m[1]) || !isCalendarDate(m[2])) throw usageError(`--date ${text}: both ends must be real calendar days`);
        if (m[2] < m[1]) throw usageError(`--date ${text}: the end is before the start`);
        return { dateType: 0, dateSelectType: 'custom', startDate: m[1], endDate: m[2] };
    }
    throw usageError(`--date must be one of ${Object.keys(DATE_SELECT).join(', ')} or START..END (YYYY-MM-DD)`);
}

export function blockBody(blocks) {
    return { requestBody: { blockElements: blocks.map((b) => JSON.parse(JSON.stringify(b))) } };
}

/** The query `type` the page sends: the first block's key. */
export function blockQuery(blocks) {
    return { type: blocks[0].blockKey };
}

/** A row with {value, ratio?} cells → plain values, ratio kept as <field>__ratio. */
export function flattenRow(row) {
    const out = {};
    for (const [k, v] of Object.entries(row ?? {})) {
        if (v && typeof v === 'object' && !Array.isArray(v) && 'value' in v) {
            out[k] = v.value;
            if (v.ratio !== undefined) out[`${k}__ratio`] = v.ratio;
        } else {
            out[k] = v;
        }
    }
    return out;
}

/** One answered block → {blockKey, blockName, statisticsDate, count, columns{key: name}, rows}. */
export function readBlock(block) {
    const columns = {};
    for (const d of [...(block?.meta?.dimensions ?? []), ...(block?.meta?.metrics ?? [])]) columns[d.key] = d.name;
    return {
        blockKey: block?.blockKey ?? null,
        blockName: block?.blockName ?? null,
        statisticsDate: block?.statisticsDate ?? null,
        count: block?.count ?? null,
        columns,
        rows: Array.isArray(block?.data) ? block.data.map(flattenRow) : [],
    };
}

/** Pick the answered blocks the caller asked for; a missing one is an error, not an empty block. */
export function blocksFromAnswer(data, keys) {
    const list = Array.isArray(data) ? data : [];
    const byKey = new Map(list.map((b) => [b.blockKey, b]));
    const missing = keys.filter((k) => !byKey.has(k));
    return { blocks: keys.filter((k) => byKey.has(k)).map((k) => readBlock(byKey.get(k))), missing };
}
