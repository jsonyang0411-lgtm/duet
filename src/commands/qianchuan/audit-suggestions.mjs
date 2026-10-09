// `qianchuan audit-suggestions`: WHY a 全域推广 plan (or one material / product of it) was rejected — the 审核建议 table of the plan table's audit drawer:
// each rejected item with the review that rejected it, the platform's reasons and the AI-repair task the platform offers for it (QC-05 审核记录 /
// 锁定原因; QC-10 / QC-11 the review of a plan's materials). Read only.
//
// EVIDENCE GRADE B — the plan table app's own front-end code (citations in audit-common.mjs and below). NO REQUEST OF THIS COMMAND HAS BEEN CAPTURED and no
// answer has been seen (the captured account had no rejected plan open in the drawer).
//
// THE REQUEST, as the drawer's AuditSuggestionTable sends it (index~148.361b5303.js @30722, via `exH` of module 819440 = the wrapper `E`, index~142 @15325,
// which returns the whole answer; the table throws the answer's message when status_code is not 0 and shows "获取审核建议失败：<message>"):
//   POST /ad/api/pmc/v1/audit/suggestion-v3?aavid&gfversion        Content-Type: application/json (the request layer: account in the query, plan-common.mjs)
//   { Objects: [{ Type, ObjectID, AdId[, OptType] }], Filter: { [MaterialIDs], [ProductIDs], [OnlyRepairableRecords] }, PageParams: { Page, PageSize } }
// per scene (module 709070 `XZ`, module 112582 `B2`, the helpers `p` / `m` / `f` / `h` of index~148): the PLAN scene (AD) sends Type 1, ObjectID and AdId the plan
// id, an empty Filter; the MATERIAL scene sends the same object with Filter.MaterialIDs [<material id>]; the PRODUCT scene with Filter.ProductIDs [<product id>].
// The answer's records sit under the PLAN id for those three scenes. OptType is sent only when the drawer was opened for a material type (it is left out
// here, as the plan scene leaves it out); OnlyRepairableRecords: true only on a 全店托管 plan whose `uniPromShopAuditFix` flag is set (offered here as
// --repairable-only, the operator's choice). The creative, keyword and single-material scenes need object ids no command of this tool reads: not offered.
// Page sizes are the drawer's own (10, 20, 50, 100; 10 by default).
//
// THE ANSWER, as the table reads it: data.auditRecords[<plan id>] = { baseAuditRecords: [record…], totalRepairableTasks, paginations: { totalNum, … },
// allRepairableTaskIDs: [id…] } — a missing entry is read as none ({}), totalNum is read with Number(… ?? "0"). A record, as the cells read it
// (index~10.c9ca54bf.js module 340617 RejectedContent, module 954642 Suggestions → module 323922 SuggestionItem; index~148 module 350640 the row buttons
// and the id lines "视频素材ID：" / "素材ID：" / "抖音号ID：" @27967-28354):
//   type                      the rejected item's kind (the page's words, audit-common.mjs ITEM_TYPE_WORDS: 计划, 商品, 标题, 视频, 图文 …; a channelled product reads 渠道品)
//   auditPlatform             which review: 1 广告审核, 2 内容审核
//   auditContent              { content (the rejected text the cell shows under the kind), videoMaterial { videoId, coverImage, awemeItemId } |
//                             imageMaterial { images, musicUrl, awemeItemId } } — the rejected item (a video wins over an image, an image of type 41 is a 图文)
//   reasonDetails             one entry per reason, as SuggestionItem reads it: baseReasonDetail { violationReason ("拒审理由：…"), violationDetail { text
//                             ("违规详情：…"), images [URL…] }, modifySuggestions ("修改建议：…"), sourceObjectId }, auditRecordEffectiveLevel (THE LEVEL IS PER REASON:
//                             2 优先修改 — the page: blocks all paid traffic —, 1 可选修改 — part of it; the 一键删除 button asks every reason's level), auditCode
//   productId, channel { channelId, channelType }, legoMId (the material id), relatedVideoMid, showAnchorId (the 抖音号 id), auditId (logged by the page),
//   repairInfo { taskId, repairStatus, repairVideoId }
// What is projected here: those fields (codes with their names and the page's words; ids as text; the material's kind and ids, the count of a reason's evidence
// images — never an image / video / music URL, which --raw keeps), a record's `priority` (true when one of its reasons is 优先修改), and `otherFields` naming every
// other key of a record or a reason. CHECKED: data an object; auditRecords an object (or absent: no records, as the page reads it); the plan's entry an object;
// baseAuditRecords a list (or absent); paginations.totalNum digits or a whole number when present; totalRepairableTasks a count when present (a whole number of 0 or
// more, or digits — up to 15 of them, so that the number is the platform's exactly); allRepairableTaskIDs a list when present; each record an object, its codes
// whole numbers when present, its ids text or whole numbers this tool can hold exactly, reasonDetails a list of objects when present (their texts text, their levels
// whole numbers), auditContent / repairInfo / channel / videoMaterial / imageMaterial objects when present. Anything else is SCHEMA_MISMATCH — never "no rejection".
// Paging: Page from 1 until the platform's totalNum (a page that repeats the first row of an earlier page is refused).
//
// Not seen: any answer; whether auditId (or anything else) is a stable id of a record (none is used as one, so a record listed twice is not detected). Removing
// a rejected material (the row's 移除素材, POST /ad/api/creation/v1/material/delete-material) and adopting an AI repair are writes this tool does not offer. The
// HTTP form has not been sampled.

import { usageError } from '../../errors.mjs';
import { LIST_OUTPUT_HELP } from '../../list-output.mjs';
import { LIST_OPTIONS, listOptions, readJson, readList } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { parseIdList } from '../../write-command.mjs';
import { makeTransport } from '../request-options.mjs';
import { ACCOUNT_HELP, ACCOUNT_OPTIONS, accountQuery, checkAccountOption, enumName, mismatch, qianchuanContext } from './common.mjs';
import { isObject, kindOf } from './account-common.mjs';
import {
    AUDIT_PATHS, AUDIT_PLATFORMS, AUDIT_PLATFORM_WORDS, EFFECTIVE_LEVELS, EFFECTIVE_LEVEL_WORDS, ITEM_TYPE_ATLAS, ITEM_TYPE_WORDS, REPAIR_STATES, SCENES,
} from './audit-common.mjs';
import { ID_HINT } from './plan-common.mjs';
import { countValue, optionalId, optionalInt, optionalList, optionalObject, optionalText } from './record-fields.mjs';

export const PATH = AUDIT_PATHS.suggestions;
/** The drawer's own page sizes (its pagination offers these four; 10 is its default). */
export const PAGE_SIZES = Object.freeze([10, 20, 50, 100]);
/** The keys of a record this command projects; every other key is named, never interpreted. */
export const READ_FIELDS = Object.freeze([
    'type', 'auditPlatform', 'reasonDetails', 'auditContent', 'productId', 'channel', 'legoMId', 'relatedVideoMid', 'showAnchorId', 'auditId', 'repairInfo',
]);
/** The keys of a reason (an entry of reasonDetails) this command projects, as SuggestionItem reads them; every other key is named. */
export const REASON_FIELDS = Object.freeze(['baseReasonDetail', 'auditRecordEffectiveLevel', 'auditCode']);
/** RecordEffectiveLevel.Priority: a reason with this level blocks all paid traffic (the page's words, index~148 module 753328). */
export const PRIORITY_LEVEL = 2;

export const options = {
    id: { type: 'string' }, material: { type: 'string' }, product: { type: 'string' }, 'repairable-only': { type: 'boolean' },
    ...LIST_OPTIONS, ...ACCOUNT_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy qianchuan audit-suggestions — why a 全域推广 plan (or a material / product of it) was rejected: the audit drawer's 审核建议 table (read only)

  --id <id>            the plan (digits; ONE) — the "id" of a row of qianchuan uni-campaigns
  --material <id>      only the records of this material of the plan (the drawer's material scene)
  --product <id>       only the records of this product of the plan (the drawer's product scene); not together with --material
  --repairable-only    only the records the platform can repair (the drawer sends this for a 全店托管 plan whose audit-fix flag is set)
  --page-size <n>      10 (default), 20, 50 or 100 — the drawer's own sizes
  --limit <n>          stop after this many records
  --max-pages <n>      stop after this many requests (default 50)
  --raw                the records exactly as the platform sent them (with the material's and the reasons' image / video URLs)
${LIST_OUTPUT_HELP}${ACCOUNT_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

The drawer's request: POST ${PATH} { Objects: [{ Type: 1, ObjectID: <plan>, AdId: <plan> }], Filter, PageParams }. Each record: the rejected item's
type (the page's words), the rejected text (content), the review that rejected it (广告审核 / 内容审核), its reasons — each with the platform's 拒审理由,
违规详情, 修改建议 and its level (优先修改 blocks all paid traffic, 可选修改 part of it; priority is true when one reason is 优先修改) —, the material (kind and
ids; URLs only with --raw), product, 抖音号 id and the AI-repair task (task id and state); any other key is listed in otherFields. total is the platform's
own count; repairableTasks its count of repairable tasks. A plan with no records answers an empty list. EVIDENCE GRADE B: read from the page's code; no
request of this command has been captured and no answer seen, so a real answer may differ (an answer of another shape is SCHEMA_MISMATCH, never "no
rejection"); whether a material / product id is sent as text or as a number was not seen (sent as text, as the plan's own id). Removing a rejected
material and adopting an AI repair are writes this tool does not offer. The HTTP form has not been sampled.
`;

/** The request body of one page, as the drawer builds it for the plan / material / product scene (key order is the page's). */
export function suggestionBody({ planId, scene = 'plan', objectId = null, repairableOnly = false, page, pageSize }) {
    const s = SCENES[scene];
    if (s === undefined) throw new TypeError(`suggestionBody: unknown scene ${String(scene).slice(0, 40)}`);
    const filter = {};
    if (s.filter !== null) filter[s.filter] = [objectId];
    if (repairableOnly) filter.OnlyRepairableRecords = true;
    return { Objects: [{ Type: s.type, ObjectID: planId, AdId: planId }], Filter: filter, PageParams: { Page: page, PageSize: pageSize } };
}

/** The material of a record: its kind and ids — never the URLs (cover image, images, music), which --raw keeps. The same keys whether or not there is one. */
function contentOf(content, type, what, label) {
    if (content === null) return { kind: null, videoId: null, awemeItemId: null, images: null };
    const where = `${label} auditContent`;
    const video = optionalObject(content, 'videoMaterial', what, where);
    const image = optionalObject(content, 'imageMaterial', what, where);
    // the cell shows a video when there is a videoMaterial, else an image — a 图文 when the record's type is 41 (Atlas)
    const kind = video !== null ? 'video' : image !== null ? (type === ITEM_TYPE_ATLAS ? 'atlas' : 'image') : null;
    const images = image === null ? null : optionalList(image, 'images', what, `${where} imageMaterial`);
    return {
        kind,
        videoId: video === null ? null : optionalId(video, 'videoId', what, `${where} videoMaterial`),
        awemeItemId: video !== null ? optionalId(video, 'awemeItemId', what, `${where} videoMaterial`)
            : image !== null ? optionalId(image, 'awemeItemId', what, `${where} imageMaterial`) : null,
        images: images === null ? null : images.length,
    };
}

/** One reason of a record (an entry of reasonDetails), as the 审核建议 cell's SuggestionItem reads it; its evidence images are counted, never their URLs. */
export function reasonOf(entry, what, label) {
    if (!isObject(entry)) throw mismatch(what, `${label} is ${kindOf(entry)}, not an object`);
    const base = optionalObject(entry, 'baseReasonDetail', what, label) ?? {};
    const detail = optionalObject(base, 'violationDetail', what, `${label} baseReasonDetail`) ?? {};
    const images = optionalList(detail, 'images', what, `${label} violationDetail`);
    const level = optionalInt(entry, 'auditRecordEffectiveLevel', what, label);
    return {
        reason: optionalText(base, 'violationReason', what, `${label} baseReasonDetail`),
        detail: optionalText(detail, 'text', what, `${label} violationDetail`),
        detailImages: images === null ? null : images.length,
        suggestion: optionalText(base, 'modifySuggestions', what, `${label} baseReasonDetail`),
        level, levelName: enumName(EFFECTIVE_LEVELS, level), levelWords: enumName(EFFECTIVE_LEVEL_WORDS, level),
        auditCode: optionalId(entry, 'auditCode', what, label),
        otherFields: Object.keys(entry).filter((k) => !REASON_FIELDS.includes(k)),
    };
}

/** One record as this command shows it, checked against the contract above. */
export function recordOf(record, what, i) {
    const label = `record ${i}`;
    if (!isObject(record)) throw mismatch(what, `${label} of "baseAuditRecords" is ${kindOf(record)}, not an object`);
    const type = optionalInt(record, 'type', what, label);
    const platform = optionalInt(record, 'auditPlatform', what, label);
    const list = optionalList(record, 'reasonDetails', what, label);
    const reasons = list === null ? null : list.map((r, j) => reasonOf(r, what, `${label} reason ${j}`));
    const content = optionalObject(record, 'auditContent', what, label);
    const channel = optionalObject(record, 'channel', what, label);
    const repair = optionalObject(record, 'repairInfo', what, label);
    const repairState = repair === null ? null : optionalInt(repair, 'repairStatus', what, `${label} repairInfo`);
    const channelId = channel === null ? null : optionalId(channel, 'channelId', what, `${label} channel`);
    // the cell's own test: a truthy channelId makes the item a 渠道品 (so a number 0 does not, a text "0" does)
    const channelled = channel !== null && Boolean(channel.channelId);
    return {
        type, typeWords: channelled ? '渠道品' : enumName(ITEM_TYPE_WORDS, type),
        content: content === null ? null : optionalText(content, 'content', what, `${label} auditContent`),
        auditPlatform: platform, auditPlatformName: enumName(AUDIT_PLATFORMS, platform), auditPlatformWords: enumName(AUDIT_PLATFORM_WORDS, platform),
        priority: reasons === null || reasons.length === 0 ? null : reasons.some((r) => r.level === PRIORITY_LEVEL),
        reasons,
        material: {
            id: optionalId(record, 'legoMId', what, label), relatedVideoId: optionalId(record, 'relatedVideoMid', what, label), ...contentOf(content, type, what, label),
        },
        productId: optionalId(record, 'productId', what, label),
        channel: channel === null ? null : { channelId, channelType: channel.channelType ?? null },
        awemeId: optionalId(record, 'showAnchorId', what, label),
        auditId: optionalId(record, 'auditId', what, label),
        repair: repair === null ? null : {
            taskId: optionalId(repair, 'taskId', what, `${label} repairInfo`), state: repairState, stateName: enumName(REPAIR_STATES, repairState),
            repairVideoId: optionalId(repair, 'repairVideoId', what, `${label} repairInfo`),
        },
        otherFields: Object.keys(record).filter((k) => !READ_FIELDS.includes(k)),
    };
}

/** One page of the answer for the plan: { list (records as sent), total (or null), entry (present / absent), repairableTasks, repairableTaskIds }. */
export function suggestionPage(json, planId, what) {
    const data = json?.data;
    if (!isObject(data)) throw mismatch(what, `"data" is ${kindOf(data)}, not an object`);
    const map = data.auditRecords;
    if (map === undefined || map === null) return { list: [], total: 0, entry: 'absent', repairableTasks: null, repairableTaskIds: null };
    if (!isObject(map)) throw mismatch(what, `"auditRecords" is ${kindOf(map)}, not an object`);
    if (!Object.hasOwn(map, planId)) return { list: [], total: 0, entry: 'absent', repairableTasks: null, repairableTaskIds: null };
    const entry = map[planId];
    if (!isObject(entry)) throw mismatch(what, `the entry of plan ${planId} in "auditRecords" is ${kindOf(entry)}, not an object`);
    const list = entry.baseAuditRecords ?? [];
    if (!Array.isArray(list)) throw mismatch(what, `"baseAuditRecords" is ${kindOf(list)}, not a list`);
    const pagination = optionalObject(entry, 'paginations', what, `plan ${planId}`);
    let total = null;
    if (pagination !== null && pagination.totalNum !== undefined && pagination.totalNum !== null) {
        const t = pagination.totalNum;
        if (!((typeof t === 'string' && /^\d+$/.test(t) && Number.isSafeInteger(Number(t))) || (Number.isSafeInteger(t) && t >= 0))) {
            throw mismatch(what, `"paginations.totalNum" is ${typeof t === 'string' ? JSON.stringify(t.slice(0, 20)) : kindOf(t)}, not a count`);
        }
        total = Number(t);
    }
    // a count the shared reader holds exactly (a whole number of 0 or more, or up to 15 digits): digits past 2^53 would be rounded by Number(), so such a text is
    // refused, like the same value sent as a number
    const tasks = entry.totalRepairableTasks === undefined || entry.totalRepairableTasks === null ? null : countValue(entry.totalRepairableTasks, what, '"totalRepairableTasks"');
    const taskIds = entry.allRepairableTaskIDs;
    if (taskIds !== undefined && taskIds !== null && !Array.isArray(taskIds)) throw mismatch(what, `"allRepairableTaskIDs" is ${kindOf(taskIds)}, not a list`);
    return {
        list, total, entry: 'present',
        repairableTasks: tasks,
        repairableTaskIds: Array.isArray(taskIds) ? taskIds.length : null,
    };
}

/** --page-size: one of the drawer's own sizes. */
function pageSizeOf(opts) {
    if (opts['page-size'] === undefined) return 10;
    const n = Number(opts['page-size']);
    if (!/^\d+$/.test(String(opts['page-size'])) || !PAGE_SIZES.includes(n)) throw usageError(`--page-size must be one of ${PAGE_SIZES.join(', ')} (the drawer's own sizes)`);
    return n;
}

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    checkAccountOption(opts);
    if (opts.id === undefined || opts.id === '') throw usageError('--id is required: the plan whose audit suggestions to read', ID_HINT);
    const [planId] = parseIdList(opts.id, { name: 'id', max: 1 });
    if (opts.material !== undefined && opts.product !== undefined) throw usageError('give --material or --product, not both (the drawer asks one scene at a time)');
    const scene = opts.material !== undefined ? 'material' : opts.product !== undefined ? 'product' : 'plan';
    const objectId = scene === 'material' ? parseIdList(opts.material, { name: 'material', max: 1 })[0]
        : scene === 'product' ? parseIdList(opts.product, { name: 'product', max: 1 })[0] : null;
    const pageSize = pageSizeOf(opts);
    const paging = listOptions({ ...opts, 'page-size': String(pageSize) }, { defaultPageSize: pageSize, maxPageSize: 100 });
    const t = await makeTransport(site, opts, ctx);
    try {
        const account = await qianchuanContext(t, opts);
        let first = null;
        const list = await readList({
            name: '审核建议', ...paging, firstPage: 1,
            readPage: async (page, size) => {
                const what = `计划 ${planId} 的审核建议 page ${page}`;
                const body = suggestionBody({ planId, scene, objectId, repairableOnly: Boolean(opts['repairable-only']), page, pageSize: size });
                const request = buildRequest({ site, method: 'POST', path: PATH, query: accountQuery(account), body, headers: [['Content-Type', 'application/json']] });
                const answer = suggestionPage(await readJson(t, site, request, { what }), planId, what);
                // every record is checked as it arrives, whether it is printed projected or as sent (--raw)
                answer.list.forEach((record, i) => recordOf(record, what, i));
                first ??= answer;
                return { list: answer.list, total: answer.total };
            },
            // the projection is readList's (once for each row returned, as the rows.map it replaces): with --format ndjson the rows are written as their pages are read, and it is
            // these projected records that must be written, not the platform's (list-output.mjs); --raw: the records as sent
            project: opts.raw ? null : (row, i) => recordOf(row, `计划 ${planId} 的审核建议`, i),
        });
        return {
            result: {
                site: site.id, command: 'audit-suggestions', planId, scene, ...(objectId === null ? {} : { objectId }), repairableOnly: Boolean(opts['repairable-only']),
                total: list.total, returned: list.returned, complete: list.complete, pages: list.pages,
                ...(first?.entry === 'absent' ? { note: 'the answer carried no records for this plan; the page reads that as none' } : {}),
                repairableTasks: first?.repairableTasks ?? null, repairableTaskIds: first?.repairableTaskIds ?? null,
                rows: list.rows,
                ...(list.returned > 0 ? { rowShape: 'unverified (no answer of this request has been seen)' } : {}),
                evidence: { grade: 'B', request: 'the audit drawer\'s AuditSuggestionTable (uni-pmc index~148 @30722 → index~142 @15325)', seenOnTheWire: false },
            },
        };
    } finally {
        t.close();
    }
}
