// 评价管理 · 评价申诉 (the 申诉评价 button of a review row and the 评价申诉 dialog behind it): the template reads, the form the ticket SDK builds from them, and the request that
// creates the ticket. Pure — no browser, no network.
//
// An 评价申诉 is NOT review/create_appeal (that key is in the API table and never called). The row's type-7 button (APPEAL_REVIEW) opens the shared ticket SDK's creation dialog
// (`PcCreateTicket`, bizType ARK_EVALUATION_APPEAL; chunk 8701 V@1456796–1463600), which is driven by a TEMPLATE the platform keeps, read at open time:
//
//   GET  cs/businessline/list?businessType=ARK_EVALUATION_APPEAL                      → data.entryList [{id, name, …}]            (one line: no selector is shown)
//   GET  cs/ticket/templates?businessLineId=&businessType=&pageNo=1&pageSize=30      → data.list [{templateNo, ticketTemplateName, businessLineId, …}], data.total
//   GET  cs/ticket/template?ticketTemplateNo=                                         → data {ticketTemplateDto, baseFields[], issues[]}
//   POST cs/ticket/create   {businessLineId, ticketTemplateNo, fieldValues: [{name, value, visibleRange, filedNo, filedType}], businessType, sourceType}
//
// All four carry the header x-subsystem: ark and go through the host page's own HTTP client (the SDK imports the launcher's `dJ`), so they are signed as `ark-app-item` — the
// path table's default for /api/edith/cs/ticket/ is the 投诉纠纷 page's app, which is not who sends these. Their keys are as written (`transform: false`); `filedNo` and `filedType`
// are the platform's spelling (the SDK renames fieldNo / fieldType on the way out, V@1462322). `sourceType` is the first label of the page's host name: "ark".
//
// What the template shape is (read live 2026-10-14, one business line "B端", one template; the page code agrees): `baseFields` is a list of fields, each {fieldNo, fieldType (text),
// name, require (boolean), stageType (CREATE | CLOSE | …), sortNumber, visibleRange? (ALL | PLATFORM | SELLER | USER), config (JSON text or ""), refField? {systemConfig {aliasCode,
// type, …}, fieldType, …}, systemConfig?}. The seller fills the CREATE-stage fields. A type "9" field is a SYSTEM field: its `aliasCode` says what it is, and the SDK fills it from the
// row (`fill-data`: EVALUATION_ID, EVALUATION_TIME, GOODS_ID, PACKAGE_ID, APPEAL_DETAIL, TICKET_ID) and makes it read-only. The seller types the others (type 1 input ≤ 100, 2 / 2.5 text
// area ≤ 5000, 3 single choice from config.options, 7 comma-separated text); 5 and 6 are images and files, which need an upload this tool does not have. The platform's issue
// selection (`selectedList`) is hidden for an appeal, so no issueLevel*No is sent.
//
// INFERRED, not seen: which of the hidden (visibleRange PLATFORM) fields the page's own request carries — the SDK's model holds every prefilled field, and `getOrderedValueList`
// takes the CREATE fields whose number is in the model, so PACKAGE_ID (hidden, required, prefilled) is sent with its visibleRange and a hidden field with no value is not. The order
// of fieldValues is the template's. No real ticket has been created from this tool; compare with a capture of the page's own request before the first real send.

import { XhsError, usageError } from '../errors.mjs';
import { APPEAL_BUSINESS_TYPE, APPEAL_SOURCE_TYPE, APPEAL_VALUE_MAX } from './review-ops.mjs';

export const APPEAL_PATHS = Object.freeze({
    lines: 'edith:/cs/businessline/list',
    templates: 'edith:/cs/ticket/templates',
    template: 'edith:/cs/ticket/template',
    create: 'edith:/cs/ticket/create',
    detail: 'edith:/cs/ticket/detail',
});
/** The SDK's calls each carry x-subsystem: ark (V@1456796); a fresh copy per request. The ticket detail read of the PC SDK sets no header at all (callArkPcApi, V@4959100). */
export const appealHeaders = () => [['x-subsystem', 'ark']];

/** The platform's own words the SDK's code uses for the fields it fills from the row (V@1368199). */
export const ALIAS = Object.freeze({
    evaluationId: 'EVALUATION_ID', evaluationTime: 'EVALUATION_TIME', goods: 'GOODS_ID', package: 'PACKAGE_ID', detail: 'APPEAL_DETAIL', ticket: 'TICKET_ID', seller: 'SELLER_ID',
});
/** Field types (V@1369200 FieldType): the ones a seller types as text, and the system reference. */
const TEXT_TYPES = Object.freeze(['1', '2', '2.5', '3', '7']);
const UPLOAD_TYPES = Object.freeze(['5', '6']);
const SYSTEM_TYPE = '9';
const SELLER_HIDDEN = Object.freeze(['PLATFORM', 'USER']);
/** What the seller is told about the pieces of the form that the platform fills. */
const FIELD_ID = /^[A-Za-z0-9_-]{6,64}$/;

const changed = (message) => new XhsError('SCHEMA_MISMATCH', message, { hint: 'The response shape may have changed — capture the 评价管理 page (open the 申诉 dialog) and compare. Nothing was sent.' });
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const whole = (v) => typeof v === 'number' && Number.isInteger(v);
const chars = (s) => [...s].length;

// ════════ the review row's part of the form ════════

/** The text the SDK is given as the appeal's detail: the three scores, then — only when the review has text — its words (P@87800, P@25400). */
export function appealDetailText({ scores, text }) {
    const head = `商品${scores.sku}分，物流${scores.logistics}分，服务${scores.service}分;\n`;
    return text ? `${head}评价内容：${text}` : head;
}

/**
 * The values the SDK fills into the form's system fields, from one review as `readReviewInfo` (src/ark/review-reply.mjs) read it plus the raw answer it came from. A review whose
 * answer lacks the order id or the SKU id is SCHEMA_MISMATCH (the page's form needs both). `ticketNo` is the review's latest appeal ticket when it has one (the answer's key is
 * absent for a review never appealed — seen live 2026-10-14); any other type is a shape not seen.
 */
export function appealSource({ review, data }) {
    const info = data.review_info;
    const orderId = info.order_id;
    if (typeof orderId !== 'string' || orderId === '') throw changed(`评价 ${review.reviewId}: review_info.order_id is not a text; the form's 订单号 cannot be filled`);
    const skuId = isObject(data.sku_info) ? data.sku_info.sku_id : undefined;
    if (typeof skuId !== 'string' || skuId === '') throw changed(`评价 ${review.reviewId}: sku_info.sku_id is not a text; the form's 商品ID cannot be filled`);
    const raw = data.ticket_no;
    if (raw !== undefined && raw !== null && raw !== '' && typeof raw !== 'string') throw changed(`评价 ${review.reviewId}: ticket_no is a ${typeof raw}, not a text`);
    const text = typeof info.content?.text === 'string' ? info.content.text : '';
    return {
        reviewId: review.reviewId, createdAt: review.createdAt, orderId, skuId, ticketNo: typeof raw === 'string' && raw !== '' ? raw : null,
        textLength: chars(text), detail: appealDetailText({ scores: review.scores, text }),
    };
}

/**
 * The row's 申诉评价 button (type 7): the platform sends it, and the page lets it be pressed unless `disabled` is 1; `status` 3 is 申诉失败 and the page says 申诉失败,不支持再次提交.
 * Returns { conflict } or { button }. A review without the button, or with it disabled, is the platform saying no.
 */
export function judgeAppealButton(review) {
    const button = review.buttons.find((b) => b.type === 7) ?? null;
    if (!button) return { conflict: 'the platform sends no 申诉评价 button for this review: it cannot be appealed' };
    if (button.disabled !== 0) return { conflict: `the platform shows the 申诉评价 button disabled${button.status === 3 ? ' (申诉失败: the page says 不支持再次提交)' : ''}` };
    if (button.status === 3) return { conflict: 'the platform marks the last appeal 申诉失败 (status 3): the page says 不支持再次提交' };
    return { button };
}

// ════════ the template reads ════════

const dataObject = (data, label) => {
    if (!isObject(data)) throw changed(`${label}: the answer's data is not an object`);
    return data;
};
function innerVerdict(d, label) {
    const inner = d.baseResponse;
    if (inner === undefined) return;
    if (!isObject(inner) || typeof inner.success !== 'boolean') throw changed(`${label}: data.baseResponse is not a {success} verdict`);
    if (inner.success !== true) {
        throw new XhsError('PLATFORM_ERROR', `${label} answered ok but its inner verdict says failure: ${inner.message || inner.msg || '(no message)'}`, { platformStated: true, responseReceived: true });
    }
}

/** businessline/list → [{id, name}] (the answer's other fields — the staff who created the line, its times — are not carried). */
export function readBusinessLines(data) {
    const d = dataObject(data, 'cs/businessline/list');
    if (!Array.isArray(d.entryList)) throw changed('cs/businessline/list: the answer has no entryList; a missing list is not "no business line"');
    const seen = new Set();
    return d.entryList.map((e, i) => {
        if (!isObject(e) || !whole(e.id) || e.id <= 0 || typeof e.name !== 'string') throw changed(`cs/businessline/list: entry ${i + 1} has no id (a positive whole number) and name`);
        if (seen.has(e.id)) throw changed(`cs/businessline/list: business line ${e.id} appears twice`);
        seen.add(e.id);
        return { id: e.id, name: e.name };
    });
}

/** ticket/templates → [{templateNo, name, businessLineId}]; every row must be of the business line asked for. */
export function readTemplates(data, { businessLineId }) {
    const d = dataObject(data, 'cs/ticket/templates');
    innerVerdict(d, 'cs/ticket/templates');
    if (!Array.isArray(d.list)) throw changed('cs/ticket/templates: the answer has no list; a missing list is not "no template"');
    const seen = new Set();
    return d.list.map((t, i) => {
        if (!isObject(t) || typeof t.templateNo !== 'string' || !/^[A-Za-z0-9]{8,64}$/.test(t.templateNo)) throw changed(`cs/ticket/templates: row ${i + 1} has no templateNo`);
        if (t.businessLineId !== businessLineId) throw changed(`cs/ticket/templates: template ${t.templateNo} is of business line ${JSON.stringify(t.businessLineId)}, not the ${businessLineId} asked for`);
        if (seen.has(t.templateNo)) throw changed(`cs/ticket/templates: template ${t.templateNo} appears twice`);
        seen.add(t.templateNo);
        return { templateNo: t.templateNo, name: typeof t.ticketTemplateName === 'string' ? t.ticketTemplateName : null, businessLineId };
    });
}

function parseConfig(value) {
    if (isObject(value)) return value;
    try {
        const v = JSON.parse(value);
        return isObject(v) ? v : null;
    } catch {
        return null;
    }
}
const aliasOf = (f) => {
    for (const sc of [isObject(f.refField) ? f.refField.systemConfig : undefined, f.systemConfig]) {
        if (isObject(sc) && typeof sc.aliasCode === 'string' && sc.aliasCode !== '') return sc.aliasCode;
    }
    return null;
};

/**
 * ticket/template → the form: its template number and business line, and the fields as a list of
 * { fieldNo, fieldType, name, required, stage, visibleRange, alias, refType, options }. Strict about what the planning uses: each field needs a fieldNo, a fieldType (text),
 * a name and stageType (text) and a boolean `require`; a single-choice field's options are read from config.options (null when it has none that can be read). The staff names and
 * times of the template's header are not carried.
 */
export function readTemplate(data, { templateNo }) {
    const d = dataObject(data, 'cs/ticket/template');
    innerVerdict(d, 'cs/ticket/template');
    const dto = d.ticketTemplateDto;
    if (!isObject(dto)) throw changed('cs/ticket/template: the answer has no ticketTemplateDto object');
    if (dto.templateNo !== templateNo) throw changed(`cs/ticket/template: the answer is template ${JSON.stringify(dto.templateNo)}, not the ${templateNo} asked for`);
    if (!whole(dto.businessLineId) || dto.businessLineId <= 0) throw changed('cs/ticket/template: ticketTemplateDto.businessLineId is not a positive whole number');
    if (!Array.isArray(d.baseFields)) throw changed('cs/ticket/template: the answer has no baseFields list; a missing list is not "no field"');
    const seen = new Set();
    const fields = d.baseFields.map((f, i) => {
        if (!isObject(f)) throw changed(`cs/ticket/template: field ${i + 1} is not an object`);
        if (typeof f.fieldNo !== 'string' || !FIELD_ID.test(f.fieldNo)) throw changed(`cs/ticket/template: field ${i + 1} has no fieldNo`);
        if (seen.has(f.fieldNo)) throw changed(`cs/ticket/template: field ${f.fieldNo} appears twice`);
        seen.add(f.fieldNo);
        for (const k of ['fieldType', 'name', 'stageType']) if (typeof f[k] !== 'string' || f[k] === '') throw changed(`cs/ticket/template: field ${f.fieldNo} has no ${k}`);
        if (typeof f.require !== 'boolean') throw changed(`cs/ticket/template: field ${f.fieldNo} has no boolean "require"`);
        if (f.visibleRange !== undefined && f.visibleRange !== null && typeof f.visibleRange !== 'string') throw changed(`cs/ticket/template: field ${f.fieldNo} has a visibleRange that is not a text`);
        const config = parseConfig(f.config);
        const options = Array.isArray(config?.options)
            ? config.options.map((o) => (typeof o === 'string' ? o : isObject(o) && typeof o.name === 'string' ? o.name : null))
            : null;
        return {
            fieldNo: f.fieldNo, fieldType: f.fieldType, name: f.name, required: f.require, stage: f.stageType, visibleRange: f.visibleRange || null, alias: aliasOf(f),
            refType: isObject(f.refField) && typeof f.refField.fieldType === 'string' ? f.refField.fieldType : null,
            options: options !== null && options.every((o) => o !== null) ? options : null,
        };
    });
    return { templateNo, businessLineId: dto.businessLineId, name: typeof dto.ticketTemplateName === 'string' ? dto.ticketTemplateName : null, fields, issueCount: Array.isArray(d.issues) ? d.issues.length : null };
}

// ════════ choosing the line and the template ════════

/** One business line: the only one, the one asked for; several without --business-line is the page's selector, which a command cannot press. */
export function chooseBusinessLine(lines, asked) {
    if (lines.length === 0) return { conflict: 'the platform lists no business line for ARK_EVALUATION_APPEAL' };
    if (asked !== undefined) {
        const hit = lines.find((l) => l.id === asked);
        return hit ? { line: hit } : { conflict: `business line ${asked} is not one the platform lists for ARK_EVALUATION_APPEAL (${lines.map((l) => `${l.id} ${l.name}`).join(', ')})` };
    }
    if (lines.length === 1) return { line: lines[0] };
    return { conflict: `the platform lists ${lines.length} business lines (${lines.map((l) => `${l.id} ${l.name}`).join(', ')}): give --business-line <id>, as the page's selector would` };
}
/** One template of the line: the only one, or the one asked for. */
export function chooseTemplate(templates, asked) {
    if (templates.length === 0) return { conflict: 'the platform lists no ticket template for this business line' };
    if (asked !== undefined) {
        const hit = templates.find((t) => t.templateNo === asked);
        return hit ? { template: hit } : { conflict: `template ${asked} is not one the platform lists for this business line (${templates.map((t) => t.templateNo).join(', ')})` };
    }
    if (templates.length === 1) return { template: templates[0] };
    return { conflict: `the platform lists ${templates.length} ticket templates (${templates.map((t) => `${t.templateNo} ${t.name ?? ''}`.trim()).join(', ')}): give --template <no>, as the page's selector would` };
}

// ════════ the form ════════

/** --field "<fieldNo>=<text>" (repeatable) → Map fieldNo → text, trimmed as the SDK's input handler trims (V@1370900 `u`); an empty text and a repeated field are refused. */
export function parseFieldArgs(items) {
    const given = new Map();
    for (const raw of items ?? []) {
        const s = String(raw);
        const at = s.indexOf('=');
        if (at <= 0) throw usageError(`--field ${JSON.stringify(s)}: write it as <fieldNo>=<text> (the field numbers are in "xhs review-appeal --check")`);
        const fieldNo = s.slice(0, at).trim();
        const text = s.slice(at + 1).trim();
        if (!FIELD_ID.test(fieldNo)) throw usageError(`--field ${JSON.stringify(fieldNo)} is not a field number (letters, digits, - and _)`);
        if (text === '') throw usageError(`--field ${fieldNo}: the text is empty`);
        if (given.has(fieldNo)) throw usageError(`--field ${fieldNo} is given twice`);
        given.set(fieldNo, text);
    }
    return given;
}

/** One typed value against its field: a single line of at most 100 characters (1), at most 5000 (2 / 2.5), one of the field's options (3), at most 100 (7). Returns a problem text or null. */
function valueProblem(field, text) {
    const max = APPEAL_VALUE_MAX[field.fieldType];
    if (chars(text) > max) return `${chars(text)} characters; a field of type ${field.fieldType} takes ${max}`;
    if (field.fieldType === '1' && /[\r\n]/.test(text)) return 'an input field takes one line';
    if (field.fieldType === '3') {
        if (field.options === null) return 'the single-choice field\'s options could not be read from its config, so a value cannot be checked against them';
        if (!field.options.includes(text)) return `not one of the field's options (${field.options.join(' | ')})`;
    }
    return null;
}

const PREFILL = Object.freeze({
    [ALIAS.evaluationId]: (s) => s.reviewId,
    [ALIAS.evaluationTime]: (s) => s.createdAt,
    [ALIAS.goods]: (s) => s.skuId,
    [ALIAS.package]: (s) => s.orderId,
    [ALIAS.detail]: (s) => s.detail,
    [ALIAS.ticket]: (s) => s.ticketNo,
});

/**
 * The form of this appeal: each CREATE-stage field of the template gets a value from the row (a system field the SDK fills), from --field, or none. Returns
 *   { fieldValues, rows, conflicts, detailFieldNos } — `fieldValues` in the template's order, as the request carries them; `rows` says what became of every CREATE field (for the
 *   result); `conflicts` is the list of reasons nothing is sent (a required field with no value, an image that is required, a --field the template has no place for …).
 * @param {{ fields: object[] }} template   readTemplate's result
 * @param {object} source                   appealSource's result
 * @param {Map<string, string>} given       parseFieldArgs' result
 */
export function buildAppealForm({ template, source, given }) {
    const fieldValues = [];
    const rows = [];
    const conflicts = [];
    const detailFieldNos = [];
    const creates = template.fields.filter((f) => f.stage === 'CREATE');
    const known = new Set(creates.map((f) => f.fieldNo));
    for (const no of given.keys()) {
        if (!known.has(no)) conflicts.push(`--field ${no}: the template has no CREATE-stage field of that number (the form's fields: ${creates.map((f) => f.fieldNo).join(', ') || 'none'})`);
    }
    for (const f of creates) {
        const row = { fieldNo: f.fieldNo, name: f.name, fieldType: f.fieldType, required: f.required, alias: f.alias, visibleRange: f.visibleRange };
        const include = (value, from) => {
            fieldValues.push({
                name: f.name, value, ...(f.visibleRange ? { visibleRange: f.visibleRange } : {}), filedNo: f.fieldNo, filedType: f.fieldType,
            });
            rows.push({ ...row, source: from, valueLength: chars(value) });
            if (f.alias === ALIAS.detail) detailFieldNos.push(f.fieldNo);
        };
        const omit = (why) => rows.push({ ...row, source: 'omitted', why });
        const need = (why) => {
            rows.push({ ...row, source: 'missing', why });
            conflicts.push(`required field ${f.fieldNo} (${f.name}): ${why}`);
        };
        const typed = given.get(f.fieldNo);
        const fill = f.alias !== null && Object.hasOwn(PREFILL, f.alias) ? PREFILL[f.alias](source) : undefined;
        if (fill !== undefined) {
            // a field the SDK fills from the row and makes read-only
            if (typed !== undefined) conflicts.push(`--field ${f.fieldNo}: the field (${f.name}, ${f.alias}) is filled from the review by the page and is read-only`);
            if (typeof fill === 'string' && fill !== '') include(fill, `row:${f.alias}`);
            else if (f.required) need(`${f.alias} has no value on this review`);
            else omit(`${f.alias} has no value on this review`);
            continue;
        }
        if (typed !== undefined && f.visibleRange !== null && SELLER_HIDDEN.includes(f.visibleRange)) {
            conflicts.push(`--field ${f.fieldNo}: the field is hidden from the seller (visibleRange ${f.visibleRange}); the page does not let it be filled`);
            rows.push({ ...row, source: 'omitted', why: 'hidden from the seller' });
            continue;
        }
        if (UPLOAD_TYPES.includes(f.fieldType)) {
            if (typed !== undefined) conflicts.push(`--field ${f.fieldNo}: the field takes ${f.fieldType === '5' ? 'images' : 'files'}, which need an upload this command does not have`);
            if (f.required) need(`需要上传证据，本命令不支持 (a required ${f.fieldType === '5' ? 'image' : 'file'} field: it needs an upload this command does not have)`);
            else omit('an optional image / file field: needs an upload this command does not have');
            continue;
        }
        if (f.fieldType === SYSTEM_TYPE || !TEXT_TYPES.includes(f.fieldType)) {
            if (typed !== undefined) conflicts.push(`--field ${f.fieldNo}: a field of type ${f.fieldType}${f.alias ? ` (${f.alias})` : ''} is not one this command can fill`);
            if (f.required) need(`a required field of type ${f.fieldType}${f.alias ? ` (${f.alias})` : ''} is not one this command can fill`);
            else omit(`a field of type ${f.fieldType}${f.alias ? ` (${f.alias})` : ''} is not one this command fills`);
            continue;
        }
        if (f.visibleRange !== null && SELLER_HIDDEN.includes(f.visibleRange)) {
            if (f.required) need(`the field is hidden from the seller (visibleRange ${f.visibleRange}) and nothing fills it`);
            else omit(`hidden from the seller (visibleRange ${f.visibleRange})`);
            continue;
        }
        if (typed === undefined) {
            if (f.required) need(`give it with --field ${f.fieldNo}=<text>`);
            else omit('optional, not given');
            continue;
        }
        const problem = valueProblem(f, typed);
        if (problem) {
            conflicts.push(`--field ${f.fieldNo} (${f.name}): ${problem}`);
            rows.push({ ...row, source: 'rejected', why: problem });
            continue;
        }
        include(typed, '--field');
    }
    // the platform's rules the SDK checks in its own way (a required field left empty) are the `need` rows above; an empty form is not a ticket
    if (fieldValues.length === 0 && conflicts.length === 0) conflicts.push('the template has no CREATE-stage field this command can fill');
    return { fieldValues, rows, conflicts, detailFieldNos };
}

/** The create body as the SDK sends it (camelCase as written; no issue levels; businessType and sourceType last). */
export function appealBody({ businessLineId, ticketTemplateNo, fieldValues }) {
    return { businessLineId, ticketTemplateNo, fieldValues, businessType: APPEAL_BUSINESS_TYPE, sourceType: APPEAL_SOURCE_TYPE };
}

/** The request as a result shows it: the value of the 评价详情 field holds the buyer's words and is replaced by their length. Returns a copy. */
export function maskAppealRequest(request, { detailFieldNos, textLength }) {
    const list = request?.body?.fieldValues;
    if (!Array.isArray(list) || detailFieldNos.length === 0) return request;
    const words = `含买家评价文字（${textLength} 字）`;
    return { ...request, body: { ...request.body, fieldValues: list.map((x) => (isObject(x) && detailFieldNos.includes(x.filedNo) ? { ...x, value: words } : x)) } };
}

// ════════ the answer and the read-back ════════

/** The ticket's number from the create answer (the SDK reads `ticketNumber`, V@1462322): a text or a whole number; null when the answer has none. */
export function readTicketNumber(data) {
    if (!isObject(data)) return null;
    const n = data.ticketNumber;
    if (typeof n === 'string' && n.trim() !== '') return n.trim();
    if (whole(n) && n > 0) return String(n);
    return null;
}
/** The query of the ticket detail read (the PC SDK's getTicketShowInfo: `{ticketNumber}`). */
export const ticketDetailQuery = (ticketNumber) => ({ ticketNumber: String(ticketNumber) });

/** What the appeal's code 11112 says (the SDK shows 该工单已存在未结单记录 … 不可重复创建 and links the existing ticket by the answer's data). */
export const DUPLICATE_CODE = 11112;
