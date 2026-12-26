// `review-appeal`: appeal ONE review the way the 评价管理 row's 「申诉评价」 button does — by creating an ARK_EVALUATION_APPEAL ticket through the shared ticket SDK
// (src/ark/review-appeal.mjs).
//
// Write, buyer-visible: an appeal that is upheld has the review dealt with. The ticket is TEMPLATE-driven: the platform keeps the form (business line, ticket template, fields), the page
// reads it when the dialog opens and so does this. The fields the SDK fills from the review (the review's number and time, the item and order numbers, the scores and the review's words as
// the appeal detail, an earlier ticket) are filled the same way; the seller's own reasons are given with --field <fieldNo>=<text>; a required image or file field has no upload path here
// → STATE_CONFLICT. There is no way to withdraw an appeal from the page, and only one open appeal per review is allowed (code 11112 — answered FAILED with the platform's words).
//
// Preview unless --execute: the form is built from the template, which the preview does not read, so the preview says so. --check READS (read only) the review and the template and shows
// the form (every field, where its value comes from, what is still needed) and what --execute would do. With --execute: the review's 申诉评价 button must be there and enabled, the
// business line and template are chosen (the only one, or --business-line / --template), the form is built; any problem → STATE_CONFLICT with every reason, nothing sent. Then ONE POST
// cs/ticket/create, never retried, then the review is read again: its ticket number must be the one the answer gave. What the ticket SAYS cannot be read back (no read of it has been
// seen), so a created appeal is ACCEPTED_UNVERIFIED at best, with the ticket number matched. The review's words are in the request (the appeal detail) and are shown in a result only as
// their length.
//
// NOT run on the real platform until docs/VALIDATION.md says so (the write registry's `live`). Never seen: a created ticket's answer, a ticket of the account, an appeal button
// that was pressed. The shape of the template was read live (2026-10-14).

import { XhsError, usageError } from '../errors.mjs';
import { APPEAL_BUSINESS_TYPE, APPEAL_SOURCE_TYPE, OPS_APP, checkReviewId, checkReviewType, platformPrompt } from '../ark/review-ops.mjs';
import {
    APPEAL_PATHS, DUPLICATE_CODE, appealBody, appealHeaders, appealSource, buildAppealForm, chooseBusinessLine, chooseTemplate, judgeAppealButton, maskAppealRequest, parseFieldArgs,
    readBusinessLines, readTemplate, readTemplates, readTicketNumber, ticketDetailQuery,
} from '../ark/review-appeal.mjs';
import { DEFAULT_SITE, getSite } from '../sites.mjs';
import { PAGE_OPTIONS, WRITE_OPTIONS, WRITE_PAGE_HELP, req, requirePageTransport } from './named.mjs';
import { readReview, withReviewReader } from './review-ops-read.mjs';
import { runWriteCommand } from './write-run.mjs';

/** The registered write this command is (src/write-guard.mjs). */
export const WRITE_ID = 'review.appeal.create';

export const options = {
    ...PAGE_OPTIONS, ...WRITE_OPTIONS, 'review-id': { type: 'string' }, 'review-type': { type: 'string' }, field: { type: 'list' }, 'business-line': { type: 'string' }, template: { type: 'string' },
    check: { type: 'boolean' }, execute: { type: 'boolean' },
};

export const help = `xhs review-appeal — appeal one review (create an ARK_EVALUATION_APPEAL ticket) (preview unless --execute)

  --review-id <id>       the review ("xhs reviews --view list" shows reviewId) (required)
  --review-type <n>      its reviewType in that list (required)
  --field <no>=<text>    a field of the platform's form that the seller fills (repeatable; the field numbers and which are required are shown by --check). Typed as the page
                         types them: an input takes one line of at most 100 characters, a text area 5000, a single choice one of its options
  --business-line <id>   when the platform lists several business lines (the page's selector); the only one is used otherwise
  --template <no>        when the platform lists several ticket templates for the line; the only one is used otherwise
  --check                a preview that READS (read only): the review, the business line and the template; shows the form and what --execute would do. Nothing is sent
  --execute              read, send ONE cs/ticket/create, read the review back
${WRITE_PAGE_HELP}
An appeal that is upheld has the review dealt with; the page has no way to withdraw one, and a review can have one open appeal at a time (the platform answers code ${DUPLICATE_CODE}). The form is
the platform's: fields the page fills from the review are filled the same way (the review's words go into the appeal detail — a result shows only their length). A required image or
file field needs an upload this command does not have → STATE_CONFLICT; an optional one is left out and said so. The platform's issue selection is hidden for an appeal, so none is sent.
The 点评时间 field is written as Beijing time (the page formats it in the browser's own time zone). Signed as ark-app-item (the host page), not as the 投诉纠纷 page. Exit codes: 0 preview / VERIFIED / NO_CHANGE, 1 anything less (read the row's outcome too), 2 usage or refused before
sending, 77 login.
`;

const rowOf = (r) => ({
    fieldNo: r.fieldNo, name: r.name, fieldType: r.fieldType, required: r.required, ...(r.alias ? { alias: r.alias } : {}), ...(r.visibleRange ? { visibleRange: r.visibleRange } : {}),
    source: r.source, ...(r.valueLength !== undefined ? { valueLength: r.valueLength } : {}), ...(r.why ? { why: r.why } : {}),
});

export async function run(opts, ctx) {
    if (opts.check && opts.execute) throw usageError('--check is a preview that reads (read only); --execute reads and sends: give one of them');
    const reviewId = checkReviewId(String(opts['review-id'] ?? '').trim());
    const reviewType = checkReviewType(opts['review-type']);
    const given = parseFieldArgs(opts.field);
    let lineAsked;
    if (opts['business-line'] !== undefined) {
        if (!/^[1-9]\d*$/.test(String(opts['business-line']).trim())) throw usageError(`--business-line must be the business line's number (got "${opts['business-line']}")`);
        lineAsked = Number(String(opts['business-line']).trim());
    }
    let templateAsked;
    if (opts.template !== undefined) {
        if (!/^[A-Za-z0-9]{8,64}$/.test(String(opts.template).trim())) throw usageError(`--template must be a ticket template's number (letters and digits) (got "${opts.template}")`);
        templateAsked = String(opts.template).trim();
    }
    const site = getSite(opts.site ?? DEFAULT_SITE);
    const ref = { reviewId, reviewType };

    // the request as far as it is known without reading: the body is built from the template and the review, which are read first
    const previewBody = {
        businessLineId: '(read from cs/businessline/list when --execute or --check runs)',
        ticketTemplateNo: '(read from cs/ticket/templates when --execute or --check runs)',
        fieldValues: `(built from the template's fields: those the page fills from the review, plus the --field values given${given.size ? ` (${[...given.keys()].join(', ')})` : ''})`,
        businessType: APPEAL_BUSINESS_TYPE, sourceType: APPEAL_SOURCE_TYPE,
    };
    // what the read-back can show is that a ticket with the answer's number is now the review's; what the ticket SAYS (its fields, the line and template it was filed under) is shown by no
    // read this tool has seen (the ticket detail's shape has never been seen), so the row is ACCEPTED_UNVERIFIED at best — said in words, not hidden
    const unverifiable = [{
        field: 'ticket content (businessLineId, ticketTemplateNo, fieldValues, businessType, sourceType)',
        reason: 'no read this tool has seen shows what the ticket says: the review\'s ticket_no names the ticket, and the shape of cs/ticket/detail has never been seen',
    }];
    const target = { kind: 'review-appeal', id: reviewId, request: req(site, APPEAL_PATHS.create, { body: previewBody, headers: appealHeaders() }), requested: {}, unverifiable };
    const header = {
        object: 'review-appeal', reviewId, reviewType, businessType: APPEAL_BUSINESS_TYPE,
        fieldsGiven: [...given.entries()].map(([fieldNo, text]) => ({ fieldNo, length: [...text].length })),
        ...(lineAsked !== undefined ? { businessLine: lineAsked } : {}), ...(templateAsked !== undefined ? { template: templateAsked } : {}),
    };
    let seen = null;      // { textLength, detailFieldNos } once the review and the form have been read

    // ── the reads before a send; the same function serves --execute and --check ──
    const gather = async (read) => {
        const { review, data } = await readReview(read, ref);
        const source = appealSource({ review, data });
        seen = { textLength: source.textLength, detailFieldNos: [] };
        const gate = judgeAppealButton(review);
        const base = { review, source, buttonBefore: gate.button ?? review.buttons.find((b) => b.type === 7) ?? null };
        if (gate.conflict) return { ...base, judged: { conflict: gate.conflict } };
        const headers = appealHeaders();
        const lines = readBusinessLines((await read(APPEAL_PATHS.lines, { query: { businessType: APPEAL_BUSINESS_TYPE }, headers })).data);
        const lineChoice = chooseBusinessLine(lines, lineAsked);
        if (lineChoice.conflict) return { ...base, lines, judged: { conflict: lineChoice.conflict } };
        const templates = readTemplates((await read(APPEAL_PATHS.templates, {
            query: { businessLineId: lineChoice.line.id, businessType: APPEAL_BUSINESS_TYPE, pageNo: 1, pageSize: 30 }, headers: appealHeaders(),
        })).data, { businessLineId: lineChoice.line.id });
        const templateChoice = chooseTemplate(templates, templateAsked);
        if (templateChoice.conflict) return { ...base, lines, templates, line: lineChoice.line, judged: { conflict: templateChoice.conflict } };
        const template = readTemplate((await read(APPEAL_PATHS.template, { query: { ticketTemplateNo: templateChoice.template.templateNo }, headers: appealHeaders() })).data, { templateNo: templateChoice.template.templateNo });
        if (template.businessLineId !== lineChoice.line.id) {
            throw new XhsError('SCHEMA_MISMATCH', `the template belongs to business line ${template.businessLineId}, not the ${lineChoice.line.id} it was listed under; nothing was sent`, { hint: 'The response shape may have changed — capture the 申诉 dialog and compare.' });
        }
        const form = buildAppealForm({ template, source, given });
        seen = { ...seen, detailFieldNos: form.detailFieldNos };
        const common = { ...base, lines, templates, line: lineChoice.line, template, form };
        if (form.conflicts.length) return { ...common, judged: { conflict: form.conflicts.join('; ') } };
        return { ...common, judged: {}, body: appealBody({ businessLineId: lineChoice.line.id, ticketTemplateNo: template.templateNo, fieldValues: form.fieldValues }) };
    };
    const settleTarget = (tg, g) => {
        if (!g.body) return;
        tg.request = req(site, APPEAL_PATHS.create, { body: g.body, headers: appealHeaders() });
    };
    const describeForm = (g) => (g.form ? {
        businessLine: { id: g.line.id, name: g.line.name }, template: { templateNo: g.template.templateNo, name: g.template.name, createFields: g.form.rows.length, otherFields: g.template.fields.length - g.form.rows.length },
        fields: g.form.rows.map(rowOf),
        review: { createdAt: g.source.createdAt, textLength: g.source.textLength, relatedTicket: g.source.ticketNo !== null },
    } : null);

    let previewNote = 'nothing was read or sent. The form is the platform\'s: --execute (or --check, which only reads) reads the review, the business line and the ticket template, fills what the page fills from '
        + 'the review, adds the --field values and sends ONE cs/ticket/create when the form is complete. There is no way to withdraw an appeal.';
    const checked = {};
    if (!opts.execute && opts.check) {
        requirePageTransport(opts, ctx);
        ctx.note('[READ] --check: reading the review, the business line and the ticket template (read only); nothing is sent');
        const g = await withReviewReader(opts, ctx, gather);
        settleTarget(target, g);
        checked.check = {
            ...(describeForm(g) ? { form: describeForm(g) } : {}),
            button: g.buttonBefore ? { text: g.buttonBefore.text, status: g.buttonBefore.status, disabled: g.buttonBefore.disabled } : null,
            executeWould: g.judged.conflict ? { outcome: 'STATE_CONFLICT', why: g.judged.conflict } : { outcome: 'SEND', write: WRITE_ID, fields: g.form.fieldValues.length },
        };
        previewNote = 'the review and the template were read (read only); nothing was sent — this is the request --execute would send if they are still as they were read (the review\'s words are shown as their length)';
    }

    const out = await runWriteCommand(opts, ctx, {
        site, write: WRITE_ID, app: OPS_APP, targets: [target], header: { ...header, ...checked }, previewNote,
        announce: 'the review, the business line, the ticket templates and the template read, ONE cs/ticket/create (an appeal cannot be withdrawn from the page), the review and the ticket read again',
        undo: () => null,
        recheck: () => `xhs review --review-id ${reviewId} --review-type ${reviewType}   (the review's 申诉评价 button and replies now) — read before sending anything again: `
            + 'the platform allows one open appeal per review and answers a second create with code 11112',
        settle: { attempts: 3, delayMs: 2000 },
        hooks: ({ read }) => ({
            readBefore: async (tg) => {
                const g = await gather(read);
                settleTarget(tg, g);
                return g;
            },
            atDesired: () => false,
            conflict: (tg, before) => before.judged.conflict ?? null,
            // the platform's answer for an appeal that already has an open ticket (11112): the existing ticket's reference is the answer's data
            // anything else the answer says beside its words (a second-confirmation dialog) is shown, never answered
            failure: (tg, answer) => {
                if (answer.env.code === DUPLICATE_CODE) {
                    const ref0 = typeof answer.data === 'string' || Number.isInteger(answer.data) ? String(answer.data) : null;
                    return { duplicate: { code: DUPLICATE_CODE, existingTicket: ref0 }, detail: `[an open appeal already exists for this review${ref0 ? ` (ticket ${ref0})` : ''}; the platform allows one at a time]` };
                }
                const prompt = platformPrompt(answer.env.json);
                return prompt ? { platformPrompt: prompt, detail: `[the platform's own text beside its answer: ${Object.values(prompt).join(' / ')}; this tool does not continue past it]` } : null;
            },
            readAfter: async (tg, answer, before) => {
                const ticketNumber = readTicketNumber(answer.data);
                const after = await readReview(read, ref);
                const afterTicket = typeof after.data.ticket_no === 'string' && after.data.ticket_no !== '' ? after.data.ticket_no : undefined;
                tg.requested = ticketNumber ? { appealTicketNo: ticketNumber } : {};
                const notes = ticketNumber ? [] : ['the answer carries no ticketNumber, so which ticket is this request\'s cannot be read back'];
                let detail = { read: false };
                if (ticketNumber) {
                    try {
                        const d = (await read(APPEAL_PATHS.detail, { query: ticketDetailQuery(ticketNumber) })).data;
                        detail = { read: true, keys: d && typeof d === 'object' && !Array.isArray(d) ? Object.keys(d).sort() : [] };
                    } catch (err) {
                        if (!(err instanceof XhsError) || !['PLATFORM_ERROR', 'SCHEMA_MISMATCH'].includes(err.code)) throw err;
                        detail = { read: false, reason: err.message };
                    }
                }
                const buttonAfter = after.review.buttons.find((b) => b.type === 7) ?? null;
                return {
                    id: reviewId, observed: { appealTicketNo: afterTicket }, notes,
                    info: {
                        ticketNumber,
                        appealButton: { before: before.buttonBefore ? { status: before.buttonBefore.status, disabled: before.buttonBefore.disabled } : null, after: buttonAfter ? { status: buttonAfter.status, disabled: buttonAfter.disabled } : null },
                        ticketDetail: detail,
                    },
                };
            },
            report: (tg, before, after) => ({ appeal: { fields: before.form.fieldValues.length, ticketNumber: after.info.ticketNumber } }),
        }),
    });

    // the review's words are in the appeal detail of the request: a result shows their length
    const result = out.result;
    if (seen) result.items = result.items.map((it) => (it.request ? { ...it, request: maskAppealRequest(it.request, seen) } : it));
    return out;
}
