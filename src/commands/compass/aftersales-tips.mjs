// `compass aftersales-tips`: the platform's own findings about the shop's after-sales (refund) numbers over the last 30 days, each with a tag, a sentence and the tool it suggests — 罗盘 体验 ›
// 售后分析 › 智能提示与工具 (page /shop/service/aftersales-analysis; CP-12). Read only. tips-common.mjs has the request, the answer and what is left out.
//
// Same request the page sends (captured 2026-09-28): GET /compass_api/shop/promise/after_sale_analysis/get_tips_and_tools
//   date_type 23 (近30天), end_date / begin_date "YYYY/MM/DD 00:00:00" (the 30 days ending yesterday), activity_id "", biz_id 21410, refund_type 2, refund_only_type 1, with the app's two headers.
//   Only these values have been seen sent, so no window or selection option is offered.
//
// Not verified: the page's display, what the platform's sentences are computed from, an empty list, the HTTP form.

import { READ_HELP, READ_OPTIONS, runRead } from './analysis-common.mjs';
import { APP_HEADERS, windowQuery } from './common.mjs';
import { tipsOf } from './tips-common.mjs';

export const PATH = '/compass_api/shop/promise/after_sale_analysis/get_tips_and_tools';
/** The selectors the page's request of this view carries (biz_id is the page's slot for the tips card). */
export const SELECTORS = Object.freeze({ biz_id: '21410', refund_type: '2', refund_only_type: '1' });
const WHAT = '罗盘售后分析智能提示';

export const options = { ...READ_OPTIONS };

export const help = `dy compass aftersales-tips — 罗盘 售后分析 智能提示: the platform's findings about the last 30 days' after-sales numbers (read only)

${READ_HELP}
Window: the page's own 近30天 (date_type 23, the 30 days ending yesterday, Beijing time); the page's own selection (biz_id 21410, refund_type 2, refund_only_type 1) — the only values seen
sent, so no other is offered. One request per run.
Result:
  window  { dateType, dateTypeName, begin, end }
  tips    [{ title, tags: [name], text, actions: [{ title }] }] — the platform's own sentences, exactly as it wrote them (title and text are the joined contents of their blocks; null
          when a block has none); actions are the tool buttons' texts. The tools' links and the analytics strings stay in --raw. An empty list is an empty list.
Not verified: the page's display, what the sentences are computed from, an empty list, the HTTP form.
`;

export function run(opts, ctx) {
    return runRead(opts, ctx, {
        command: 'aftersales-tips', label: WHAT, path: PATH, window: 'last30', headers: APP_HEADERS,
        query: (w) => ({ ...windowQuery(w), activity_id: '', ...SELECTORS }), read: (json) => ({ tips: tipsOf(json, WHAT) }),
    });
}
