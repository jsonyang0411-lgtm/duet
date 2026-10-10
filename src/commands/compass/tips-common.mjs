// Shared reader of the platform's own TIPS AND TOOLS cards (智能提示 / 工具推荐) on the two 体验 pages 售后分析 and 客服分析 (CP-12): a short list of findings the platform wrote about the shop's
// last 30 days, each with a tag, a sentence and the tool it suggests. Read only. The findings are the platform's words about the shop's numbers, not figures; nothing is computed here.
//
// The request (captured 2026-09-28): GET /compass_api/shop/promise/{after_sale_analysis|customer_analysis}/get_tips_and_tools — date_type 23, end_date / begin_date "YYYY/MM/DD 00:00:00" (the 30
//   days ending the last day the platform has data for - yesterday on the capture's day; the window is the page's date picker's, which aftersales-tips.mjs and customer-tips.mjs read first),
//   activity_id "", biz_id (the page's own slot: 21410 on 售后分析, 21210 on 客服分析) and, on 售后分析 only, refund_type 2 and refund_only_type 1 (the same selectors the page's other requests
//   of that view carry); with the app's two headers (x-e2e-platform: compass, Agw-Js-Conv: str; both carried by the captured requests).
//
// The answer (2026-09-28): { st: 0, msg: "", data: [item…] } — a bare list, 6 items on 售后分析 and 4 on 客服分析. An item { body, tracing_data }; body { title, tags, desc, action }, each block
//   with an element_type / element_code and its own `buttons` list (empty except in `action`):
//     title  { text: [{ content, text_protocol 0, tracing_data }], element_deck {} } — the item's heading
//     tags   { tags: [{ tag_code "", tag_name }] } — one tag on every item
//     desc   { text: [{ content, text_protocol 0, tracing_data }] } — the finding itself (it carries figures and their changes as words: "…+99%…")
//     action { buttons: [{ code "", title, url, tracing_data }] } — the tool the platform suggests: its button text and link
//   Every block was present on every item, every list held exactly one element. The tracing_data strings (analytics JSON) and the links stay in --raw: a link is the platform's own tool page
//   and may carry a template or account parameter, so it is not projected; the button TEXT is. The texts are the platform's sentences, passed on exactly.
//
// Not seen: an empty list, an item with several texts, tags or buttons, a text_protocol other than 0 (a rich text). HTTP form: not yet checked.

import { rowsField } from '../../read.mjs';
import { isObject, mismatch, needInteger, needObject, needString } from './analysis-common.mjs';

/** The sentence(s) of a text block: the `content`s of its `text` list in order, joined (the page shows them in one run). A content must be text. */
function contents(block, what) {
    return rowsField(block, 'text', what).map((t, i) => {
        if (!isObject(t)) throw mismatch(what, `text[${i}] is not an object`);
        if (typeof t.content !== 'string') throw mismatch(what, `text[${i}] has no "content" text`);
        if (t.text_protocol !== undefined) needInteger(t, 'text_protocol', `${what} text[${i}]`);
        return t.content;
    });
}

/** The tips of one answer: [{ title, tags: [name], text, actions: [{ title }] }]. `title` and `text` join the contents of their blocks. Exported for tests. */
export function tipsOf(json, what) {
    return rowsField(json, 'data', what).map((item, i) => {
        const w = `${what} item ${i}`;
        if (!isObject(item)) throw mismatch(what, `item ${i} is not an object`);
        const body = needObject(item, 'body', w);
        const title = contents(needObject(body, 'title', w), `${w} title`);
        const desc = contents(needObject(body, 'desc', w), `${w} desc`);
        const tags = rowsField(needObject(body, 'tags', w), 'tags', `${w} tags`).map((g, j) => {
            if (!isObject(g)) throw mismatch(w, `tags[${j}] is not an object`);
            return needString(g, 'tag_name', `${w} tags[${j}]`);
        });
        const actions = rowsField(needObject(body, 'action', w), 'buttons', `${w} action`).map((b, j) => {
            if (!isObject(b)) throw mismatch(w, `action.buttons[${j}] is not an object`);
            return { title: needString(b, 'title', `${w} action.buttons[${j}]`) };
        });
        return { title: title.length === 0 ? null : title.join(''), tags, text: desc.length === 0 ? null : desc.join(''), actions };
    });
}
