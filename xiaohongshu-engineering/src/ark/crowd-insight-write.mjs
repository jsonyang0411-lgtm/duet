// 人群运营 · 生成画像 (the 「生成画像」 button of a 自定义人群 card): the request, the page's own rules for when the button works, and the read-back rules. Pure — no browser, no network.
//
// An insight (画像) is the platform's analysis of who is in a crowd — gender, age, region and the like, for the seller's own eyes. Asking for one starts a job on the platform ("生成画像中，
// 大约需要10mins的时间，请耐心等待"); it reaches no buyer and costs nothing the page mentions. The page (ark-app-circle: the card in chunk 8454, the service layer in chunk 9424 module 87644)
// calls, with `transform: false` (so the keys are the code's):
//
//   POST /api/edith/crm/crowd_insight                    {recCrowdId: <the crowd's id>}                   (_F: post("CREATE_INSIGHT", {recCrowdId}, {transform: false}); the answer is not read)
//   GET  /api/edith/crm/crowd/insight?recCrowdIds=<id>   the progress poll (NI): data.crowdInsightTaskList[0].crowdInsightStatus === 2 means done (10 s, 30 s, 90 s, 210 s, 600 s …)
//
// When the button works (CrowdInsightAction, chunk 8454 @73044): only on a 自定义人群 card — the official cards offer 查看画像 only; and not when the row has a `forbidInsightReason` or
// `crowdInsightStatus` 10 (不可洞察: the button is disabled with the reason as its tooltip); `crowdInsightStatus` 0 (生成画像) is the button, 1 (画像生成中) a progress bar, 2 (查看画像) the
// view. The page then shows the row as 1 at once, by itself — it does not read the list back; this tool does (the list is the platform's own state).

import { XhsError, usageError } from '../errors.mjs';
import { INSIGHT_STATUS } from './users.mjs';

export const INSIGHT_PATH = 'edith:/crm/crowd_insight';
export const INSIGHT_PROGRESS_PATH = 'edith:/crm/crowd/insight';
/** crowdInsightStatus (module 2463 of chunk 9424: q). */
export const STATUS = Object.freeze({ IDLE: 0, GENERATING: 1, READY: 2, FORBIDDEN: 10 });

const changed = (message) => new XhsError('SCHEMA_MISMATCH', message, { hint: 'The response shape may have changed — capture the page and compare. Nothing was returned.' });
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const ID = /^[A-Za-z0-9_-]+$/;
const sameId = (a, b) => String(a) === String(b);

/** --id: a crowd's id as the list shows it (the platform's ids of crowds seen so far are whole numbers; a text id is taken as it is). */
export function checkCrowdId(value) {
    const id = typeof value === 'string' ? value.trim() : '';
    if (id === '' || !ID.test(id)) throw usageError('--id is required (the custom crowd\'s id, as "xhs crowds --tab custom" lists it)');
    return id;
}

/** The id as the list returns it: a whole number when it is one (the page sends the row's id unchanged), else the text. */
export const idAsListed = (id) => (/^[1-9][0-9]{0,14}$/.test(String(id)) ? Number(id) : String(id));

/** The create body, as the page builds it. */
export const insightBody = (id) => ({ recCrowdId: id });
/** The progress poll's query: the page passes `date` as undefined at both of its call sites, so it is not sent. */
export const progressQuery = (id) => ({ recCrowdIds: String(id) });

/**
 * `GET crm/crowd/insight` → the insight tasks of the crowd. Strict about what the page reads: `crowdInsightTaskList` must be a list (an empty one is "no task", seen live 2026-10-13 for
 * an official crowd that cannot be analysed) and each task's `crowdInsightStatus` a number; the inner verdict (`response.success`) must not say no. The names of the other fields of a task
 * are reported (a task of this account has not been seen: the poll of a crowd that has none answers an empty list).
 */
export function readProgress(data) {
    if (!isObject(data)) throw changed('画像进度: the answer\'s data is not an object');
    if (data.response !== undefined) {
        if (!isObject(data.response) || typeof data.response.success !== 'boolean') throw changed('画像进度: data.response has no success flag');
        if (!data.response.success) throw new XhsError('PLATFORM_ERROR', `画像进度: the platform answered response.success false (${data.response.msg ?? data.response.message ?? ''})`, { platformStated: true, responseReceived: true });
    }
    if (!Array.isArray(data.crowdInsightTaskList)) throw changed('画像进度: the answer has no crowdInsightTaskList; a missing list is not "no task"');
    const tasks = data.crowdInsightTaskList.map((t, i) => {
        if (!isObject(t)) throw changed(`画像进度 task ${i + 1} is not an object`);
        if (!Number.isInteger(t.crowdInsightStatus)) throw changed(`画像进度 task ${i + 1} has no numeric crowdInsightStatus`);
        return { status: t.crowdInsightStatus, statusName: INSIGHT_STATUS[t.crowdInsightStatus] ?? null, fields: Object.keys(t).filter((k) => k !== 'crowdInsightStatus').sort() };
    });
    return { tasks };
}

/**
 * Before anything is sent — the page's own rules, on the two lists (rows as src/ark/users.mjs readCrowds gives them).
 *   the id is in the custom list: a platform reason (forbidInsightReason) or status 10 → conflict with the platform's words (the page disables the button); status 0 → send; 1 (already
 *   generating) or 2 (already there) → at desired, nothing sent; no status → conflict (the page's fallback, a missing status read as 0, is a display default, not the platform's word).
 *   the id is in the recommended list → conflict (an official card has no 生成画像); in neither → conflict (nothing to ask for).
 */
export function judgeInsight({ custom, recommended, id }) {
    const row = custom.find((c) => sameId(c.id, id)) ?? null;
    if (!row) {
        if (recommended.some((c) => sameId(c.id, id))) {
            return { conflict: `crowd ${id} is an official recommended crowd: the page's 生成画像 is on the 自定义人群 cards only (an official card can only 查看画像); nothing was sent` };
        }
        return { conflict: `no crowd ${id} in the 自定义人群 list or the 官方推荐人群 list ("xhs crowds --tab custom" lists the ids); nothing was sent` };
    }
    const reason = typeof row.forbidInsightReason === 'string' && row.forbidInsightReason.trim() !== '' ? row.forbidInsightReason : null;
    if (reason !== null || row.insightStatus === STATUS.FORBIDDEN) {
        return { row, conflict: `the platform does not offer a 画像 for crowd ${id}${reason !== null ? `: ${reason}` : ' (crowdInsightStatus 10, 不可洞察)'}; nothing was sent` };
    }
    if (row.insightStatus === STATUS.IDLE) return { row };
    if (row.insightStatus === STATUS.GENERATING) return { row, atDesired: true, why: 'the 画像 is being generated already (画像生成中)' };
    if (row.insightStatus === STATUS.READY) return { row, atDesired: true, why: 'the 画像 is there already (查看画像)' };
    return { row, conflict: row.insightStatus === null ? `the list row of crowd ${id} has no crowdInsightStatus: whether a 画像 can be asked for is not known; nothing was sent`
        : `crowd ${id} has crowdInsightStatus ${row.insightStatus}, which the page does not know; nothing was sent` };
}

/** What must be so after the write: the 画像 is being generated (1) or there (2). */
export const requestedAfter = () => ({ insightRequested: true });

/** What the custom list after the write says about the crowd. */
export function observedAfter({ after, id }) {
    const row = after.find((c) => sameId(c.id, id)) ?? null;
    if (!row) return { id, observed: { insightRequested: undefined }, info: { crowdInList: false } };
    return {
        id,
        observed: { insightRequested: row.insightStatus === STATUS.GENERATING || row.insightStatus === STATUS.READY },
        info: { insightStatus: row.insightStatus, insightStatusName: row.insightStatusName, ...(row.forbidInsightReason ? { forbidInsightReason: row.forbidInsightReason } : {}) },
    };
}

/** The registry's body check: {recCrowdId} and nothing else; the id is a whole number or a text, as a list returns it. A problem text or null. */
export function crowdInsightProblem(b) {
    const extra = Object.keys(b).filter((k) => k !== 'recCrowdId');
    if (extra.length) return `the body carries ${extra.join(', ')}: the page's request has only recCrowdId`;
    const id = b.recCrowdId;
    const ok = (Number.isSafeInteger(id) && id > 0) || (typeof id === 'string' && ID.test(id));
    return ok ? null : 'recCrowdId must be the crowd\'s id (a whole number or a text, as the list returns it)';
}
