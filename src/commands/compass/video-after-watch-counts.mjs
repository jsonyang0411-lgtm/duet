// `compass video-after-watch-counts`: how many of the shop's videos sit in each 看后搜 configuration status — the counters of the tabs above the list on 罗盘 内容 › 短视频 › 看后搜 (page
// /shop/video/self; CP-05 / CP-08). Read only.
//
// The request the page sends (captured 2026-09-28): GET /compass_api/shop/mall/dd_search/after_watch/video_cnt_v2 — date_type 20 (近1天), begin_date and end_date both YESTERDAY ("YYYY/MM/DD
// 00:00:00"), activity_id "", in that order; header Agw-Js-Conv: str alone.
//
// Answer contract (seen 2026-09-28, one capture): { st: 0, msg: "", video_cnt: { "0" … "6": whole numbers } } — no `data` object: the counts sit beside st. The keys are the page's audit_status codes
// (0 全部, 1 待优化, 2 已优化, 3 审核中, 4 审核不通过, 5 权益失效, 6 待配置: the page's 配置状态 options, compass/search/static/js/async/3028.7ff4885b.js). Inside the capture key 0 equalled the sum of the
// other six (not asserted: only that no status count exceeds key 0 is). The list on the same page (video-after-watch) uses a different window (7 days, videos published in 60), so its total is
// not comparable with these counts (in the capture it equalled none of them).
//
// Not seen: a status missing from the counts, a count for another status, a window other than yesterday. HTTP form: not yet checked.

import { CONV_HEADERS, READ_HELP, READ_OPTIONS, isObject, mismatch, runRead } from './analysis-common.mjs';
import { windowQuery } from './common.mjs';
import { nameOf } from './market-common.mjs';
import { AUDIT_STATUS } from './video-after-watch.mjs';

export const PATH = '/compass_api/shop/mall/dd_search/after_watch/video_cnt_v2';
const WHAT = '罗盘短视频看后搜数量';
const CODES = Object.freeze(['0', '1', '2', '3', '4', '5', '6']);

export const options = { ...READ_OPTIONS };

export const help = `dy compass video-after-watch-counts — 罗盘 短视频 看后搜: the number of videos in each configuration status (read only)

${READ_HELP}
Window: the page's own 近1天 (date_type 20, both dates yesterday, Beijing time), the only one seen sent — none is offered. It counts videos; nothing is configured or changed.
Result: window and counts — [{ code (the platform's audit_status code, 0..6), name (the page's 配置状态 name: 全部, 待优化, 已优化, 审核中, 审核不通过, 权益失效, 待配置), count }] in code order;
code 0 is the page's 全部. In the capture code 0 equalled the sum of the other six (not asserted here: only that no status count is above the 全部 count is). The counts use a different
window from the list (video-after-watch), so the list's total is not comparable with them.
Not verified: the page's display, a status missing from the answer, other windows, the HTTP form.
`;

/** The answer, checked: { counts }. The seven keys are required, each a whole number of 0 or more, none above key 0. Exported for tests. */
export function countsOf(json, what = WHAT) {
    const c = json?.video_cnt;
    if (!isObject(c)) throw mismatch(what, `"video_cnt" is ${c === undefined ? 'missing' : 'not an object'}`);
    for (const k of Object.keys(c)) if (!CODES.includes(k)) throw mismatch(what, `"video_cnt" has an unknown status key ${JSON.stringify(k.slice(0, 20))}`);
    const counts = CODES.map((code) => {
        const n = c[code];
        if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 0) throw mismatch(what, `"video_cnt.${code}" is ${n === undefined ? 'missing' : 'not a whole number of 0 or more'}`);
        return { code: Number(code), name: nameOf(AUDIT_STATUS, Number(code)), count: n };
    });
    const total = counts[0].count;
    for (const x of counts.slice(1)) if (x.count > total) throw mismatch(what, `"video_cnt.${x.code}" (${x.count}) is above the 全部 count (${total})`);
    return { counts };
}

export function run(opts, ctx) {
    return runRead(opts, ctx, {
        command: 'video-after-watch-counts', label: WHAT, path: PATH, headers: CONV_HEADERS, window: 'yesterday',
        query: (w) => { const q = windowQuery(w); return { date_type: q.date_type, begin_date: q.begin_date, end_date: q.end_date, activity_id: '' }; },
        read: (json) => countsOf(json),
    });
}
