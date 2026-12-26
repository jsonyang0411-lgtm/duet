// A simulated 评价管理 platform for the tests of review-reply-batch, review-appeal and review-note-ops: reviews with their replies and buttons, the seller id, the reply counts, the ticket
// template reads and the ticket create, and the 晒单笔记 detail with its toggle buttons. Shapes follow what the real platform answered on 2026-10-14 (the single review, the business line,
// the template list and the template, the config, an empty note list, the bare note stub); the note answers with buttons and every write answer are as the page code reads them —
// nobody has seen those. Values are made up. The secrets are strings that must never appear in a result: SECRET-*.

import fs from 'node:fs';
import { ok } from './http-harness.mjs';

export const SELLER = 'a1b2c3d4e5f6a7b8c9d0e1f2';
export const TEMPLATE = JSON.parse(fs.readFileSync(new URL('../fixtures/review-appeal-template.json', import.meta.url), 'utf8'));
export const TEMPLATE_NO = TEMPLATE.ticketTemplateDto.templateNo;
/** The fixture's field numbers by role (the order of the real template's base fields). */
export const FIELD = Object.freeze({
    evaluationId: 'fld00000000000000000000000000004', subEvaluated: 'fld00000000000000000000000000005', goods: 'fld00000000000000000000000000006',
    evaluationTime: 'fld00000000000000000000000000007', package: 'fld00000000000000000000000000008', reason: 'fld00000000000000000000000000009',
    image: 'fld00000000000000000000000000010', detail: 'fld00000000000000000000000000011', ticket: 'fld00000000000000000000000000012', category: 'fld00000000000000000000000000013',
});

const NOW_MS = 1790000000000;
export const reviewRow = (o = {}) => ({
    type: 4, text: '商品破损', scores: { sku: 1, logistics: 5, service: 5 }, createTime: NOW_MS, orderId: 'P-ORDER-1', skuId: 'SKU-0001', replies: [], replyDisabled: 0, noReplyButton: false,
    appealStatus: 0, appealDisabled: 0, noAppealButton: false, ticketNo: undefined, ...o,
});
export const reply = (text, status = 2, time = NOW_MS + 100000) => ({ content: { text }, status, create_time: time });

export const noteRow = (o = {}) => ({ buttons: { 1: { status: 0, disabled: 0, text: '置顶笔记' }, 2: { status: 0, disabled: 0, text: '精选笔记' } }, unknown: false, ...o });

/**
 * The platform. cfg:
 *   reviews {id: reviewRow}, auditStatus (the state a new reply starts in), ignoreIds (reviews a batch "forgets"), replyAnswer (an answer for seller_reply instead of ok), lag (reads after a
 *   write that still show the old replies), counts: 'follow' | false (false: the counts never move),
 *   lines [{id, name}], templates [{templateNo, …}], template (the fixture or a variant), ticket {number, keep (false: the review's ticket_no never shows the new ticket), shown (what the
 *   review's ticket_no shows instead of the number), duplicate, answer (the create's answer), detailAnswer (the ticket detail's answer)},
 *   noteMaterial ('true' | 'false'), notes {noteId: noteRow}, noteLag, noteAnswer, ignoreNotes (notes the platform "forgets"), alsoMoves (a button type that moves with the written one),
 *   afterWrite {noteId: buttons} (the buttons a note has once a write has been made).
 */
export function platform(cfg = {}) {
    const st = {
        reviews: JSON.parse(JSON.stringify(cfg.reviews ?? { 'R-1': reviewRow() })),
        notes: JSON.parse(JSON.stringify(cfg.notes ?? {})),
        writes: [], reads: [], seen: [], stale: 0, old: null, noteStale: 0, oldNotes: null, tickets: [],
    };
    const snapshot = () => JSON.parse(JSON.stringify(st.reviews));
    const lines = cfg.lines ?? [{ id: 3, name: 'B端' }];
    const templates = cfg.templates ?? [{ templateNo: TEMPLATE_NO, ticketTemplateName: '评价申诉（测试模板）', businessLineId: 3 }];
    const view = () => (st.stale > 0 ? st.old : st.reviews);
    const counts = () => {
        const all = Object.values(view());
        const replied = cfg.counts === false ? 0 : all.filter((r) => r.replies.length > 0).length;
        return ok({
            review_level_count_detail: { good_review_count: 0, middle_review_count: 0, bad_review_count: all.length },
            review_content_count_detail: { has_text_review_count: all.length, has_image_review_count: 0, has_image_or_text_review_count: all.length },
            review_reply_count_detail: { un_reply_review_count: all.length - replied, replied_review_count: replied },
        });
    };
    const handler = (r) => {
        st.seen.push(`${r.method} ${r.pathname}`);
        if (r.method === 'GET' && r.pathname === '/api/edith/review/seller/get_review_info_by_review_id') {
            st.reads.push(r.pathname);
            const row = view()[r.query.review_id];
            if (st.stale > 0) st.stale -= 1;
            if (!row) return { code: 500, success: false, msg: '评价不存在' };
            const buttons = [];
            if (!row.noReplyButton) buttons.push({ button_type: 9, disabled: row.replyDisabled, text: '回复评价' });
            if (!row.noAppealButton) buttons.push({ text: '申诉评价', status: row.appealStatus, button_type: 7, disabled: row.appealDisabled });
            return ok({
                user_info: { name: 'SECRET-BUYER', avatar: 'SECRET-AVATAR' },
                review_info: {
                    sku_score: row.scores.sku, service_score: row.scores.service, anonymous: false, descendants: row.replies, logistics_score: row.scores.logistics, create_time: row.createTime,
                    order_id: row.orderId, content: { text: row.text, images: [] }, review_id: cfg.answerFor ?? r.query.review_id, review_type: Number(r.query.review_type),
                },
                button_list: buttons, sku_info: { variants: [{ id: 'v1', name: '颜色', value: '白' }], sku_id: row.skuId }, tags: [],
                ...(row.ticketNo !== undefined ? { ticket_no: row.ticketNo } : {}),
            });
        }
        if (r.method === 'GET' && r.pathname === '/api/edith/seller/info/v2') {
            return ok({ seller_id: SELLER, email: 'SECRET-EMAIL@example.test', user_name: 'SECRET-SELLER-NAME', permissions: [] });
        }
        if (r.method === 'POST' && r.pathname === '/api/edith/review/seller/review_list_count_detail') return counts();
        if (r.method === 'POST' && r.pathname === '/api/edith/review/seller_reply') {
            st.writes.push({ path: r.pathname, body: r.body, rawBody: r.rawBody });
            if (cfg.replyAnswer) return cfg.replyAnswer;
            st.old = snapshot();
            st.stale = cfg.lag ?? 0;
            for (const id of r.body.review_id) {
                if ((cfg.ignoreIds ?? []).includes(id) || !st.reviews[id]) continue;
                st.reviews[id].replies.push(reply(r.body.content.text, (cfg.auditStatusOf ?? {})[id] ?? cfg.auditStatus ?? 1, NOW_MS + 200000));
            }
            return ok({});
        }
        // ── the ticket SDK ──
        if (r.method === 'GET' && r.pathname === '/api/edith/cs/businessline/list') {
            st.reads.push(r.pathname);
            return ok({ entryList: lines.map((l) => ({ ...l, creatorId: 'SECRET-STAFF', createTime: 1648450631000 })) });
        }
        if (r.method === 'GET' && r.pathname === '/api/edith/cs/ticket/templates') {
            st.reads.push(r.pathname);
            return ok({ list: templates.map((t) => ({ ...t, creator: 'SECRET-STAFF-NAME' })), total: templates.length, baseResponse: { success: true } });
        }
        if (r.method === 'GET' && r.pathname === '/api/edith/cs/ticket/template') {
            st.reads.push(r.pathname);
            return ok(cfg.template ?? TEMPLATE);
        }
        if (r.method === 'POST' && r.pathname === '/api/edith/cs/ticket/create') {
            st.writes.push({ path: r.pathname, body: r.body, rawBody: r.rawBody, headers: r.headers });
            const t = cfg.ticket ?? {};
            if (t.duplicate) return { code: 11112, success: false, msg: '该工单已存在未结单记录', data: 'T-EXISTING-1' };
            if (t.answer) return t.answer;
            const number = t.number ?? 'T-1001';
            st.tickets.push(number);
            st.old = snapshot();
            st.stale = cfg.lag ?? 0;
            if (t.keep !== false) for (const row of Object.values(st.reviews)) if (row.orderId === (r.body.fieldValues.find((x) => x.filedNo === FIELD.package)?.value)) { row.ticketNo = t.shown !== undefined ? t.shown : number; row.appealStatus = 2; row.appealDisabled = 1; }
            return ok({ ticketNumber: number });
        }
        if (r.method === 'GET' && r.pathname === '/api/edith/cs/ticket/detail') {
            st.reads.push(r.pathname);
            if ((cfg.ticket ?? {}).detailAnswer !== undefined) return cfg.ticket.detailAnswer;
            if (!st.tickets.includes(r.query.ticketNumber)) return { code: 999, success: false, msg: '工单不存在', data: {} };
            return ok({ ticketNumber: r.query.ticketNumber, status: 'WAIT_SELLER', content: 'SECRET-TICKET-WORDS' });
        }
        // ── the page's switch and the 晒单笔记 ──
        if (r.method === 'POST' && r.pathname === '/api/edith/product/get_common_config') {
            st.reads.push(r.pathname);
            return ok({ response: { success: true, msg: '', code: 0 }, configInfo: { NOTE_MATERIAL: cfg.noteMaterial ?? 'false', NOTE_MATERIAL_NORMAL: 'true', SYNC_BATCH_THRESHOLD: '50' } });
        }
        if (r.method === 'GET' && r.pathname === '/api/edith/review/seller/show_note_manager/show_note_detail') {
            st.reads.push(r.pathname);
            const id = r.query.note_id;
            const note = (st.noteStale > 0 ? st.oldNotes : st.notes)[id];
            if (st.noteStale > 0) st.noteStale -= 1;
            if (!note || note.unknown) return ok({ show_note: { note_id: id, xsec_token: 'SECRET-TOKEN' } });
            return ok({
                show_note: { note_id: cfg.noteAnswerFor ?? id, title: 'SECRET-NOTE-TITLE', content: 'SECRET-NOTE-WORDS', xsec_token: 'SECRET-TOKEN', like_count: 3 },
                button_list: Object.entries(note.buttons).map(([type, b]) => ({ button_type: Number(type), ...b })),
            });
        }
        if (r.method === 'POST' && (r.pathname === '/api/edith/review/topping/operator' || r.pathname === '/api/edith/review/selected/operator')) {
            st.writes.push({ path: r.pathname, body: r.body, rawBody: r.rawBody });
            if (cfg.noteAnswer) return cfg.noteAnswer;
            st.oldNotes = JSON.parse(JSON.stringify(st.notes));
            st.noteStale = cfg.noteLag ?? 0;
            const type = r.pathname.includes('topping') ? 1 : 2;
            const ids = r.body.note_id_list ?? [r.body.note_id];
            for (const id of ids) {
                if ((cfg.ignoreNotes ?? []).includes(id) || !st.notes[id]) continue;
                st.notes[id].buttons[type].status = r.body.operator_type === 1 ? 1 : 0;
                if (cfg.alsoMoves) st.notes[id].buttons[cfg.alsoMoves].status = r.body.operator_type === 1 ? 1 : 0;
                if (cfg.afterWrite?.[id]) st.notes[id].buttons = JSON.parse(JSON.stringify(cfg.afterWrite[id]));
            }
            return ok({});
        }
        throw new Error(`unexpected request ${r.method} ${r.pathname}`);
    };
    return { st, handler };
}
