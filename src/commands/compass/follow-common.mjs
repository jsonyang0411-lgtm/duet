// What `compass follow-product` and `compass unfollow-product` share: one product per run, the read the write stands on (the 商品列表
// searched by the product id: product-tracking.mjs), the write plan and the result. The two commands are the two directions of ONE
// control of the page — the star in the 关注商品 column of 商品列表 (CP-06.W01 / CP-06.W02) — and each one's restore is the other:
// a run's `restore` list, `{ targetId, to, from }`, is exactly the written agreement the other command takes.
//
// The window of the reads is the page's date picker's, not the clock's (CHANGED 2026-10-10). The star sits on the 商品列表 page (/shop/commodity/product-list) and the read this write stands on is that
// page's list request, the one `compass product-list` copies. That page asks GET /compass_api/config_center/data_range_v2 with data_type shop_product_list and its path before it asks the list (capture
// product-list.json, 2026-09-28: the configuration at record 67, the first list request at 75; the picker's bizType in the page code, merchandise shop_product_list.7c16de40.js @153813 and @155476, cited
// by product-list.mjs), and the picker ends its 近7天 window at the last day the platform has data for - usually yesterday, in the early hours the day before. This read used to send the 7 days ending
// yesterday by the clock, and a run of either command ends at its first read if that read is refused: at 02:38 on 2026-10-10 `dy compass product-list` with no arguments, which sent that same window, answered
// [PLATFORM_ERROR] st 100008 「日期校验失败」 (the line "product-list [PLATFORM_ERROR] st 100008 :: 商品列表 page 1: st <digits> — 日期校验失败" of the main window's sweep of the 107 罗盘 read commands; the
// configurations read at 02:44 said the last day with data was 2026-10-08, two days before the day). These commands are write commands and were not in that sweep, and neither command was run at any hour since: their
// own read was NOT run live. That it was refused at that hour - and so that the write would not have gone out - is INFERRED from product-list's answer to the same request (the filters are the same; only key_word
// differs), not seen. The read now takes its window like product-list does: after the identity check and before the product is read, ONE read of the configuration (picker-window.mjs pickerWindow: one GET,
// the picker's own request, alone), and the pre-read, the conflict re-read and the read-back share the window it gives - the configuration's range for 近7天 (data_range_map 21) when it sets both dates, else the 7
// days ending its max_date. When the window does not end yesterday (Beijing) one note says so on stderr ([WINDOW_NOT_YESTERDAY]), and the result's read.window says it too (latestDate, endsYesterday, from). A
// configuration that cannot be read (a platform error, a verification wall 76, a login that is gone 77, another shape) ends the run before the product is read, with its own error: nothing is written, nothing
// falls back to "yesterday", nothing is retried. The write - its request, its identity check, its single send and its read-back rule - is untouched. SEEN LIVE: not these commands but the list request their read copies - `compass
// product-list`, the same request without the key_word - with the configuration read first, at 02:34, at 03:52 and at 04:07 on 2026-10-10 (page transport, read only; the main window's runs of that night, kept outside
// the repository): exit 0 each time, with the window 2026-10-02 … 2026-10-08 (the configuration's entry for 近7天, data_range_map 21, ending at its max_date, 2026-10-08, the platform's last day with data) and the one
// [WINDOW_NOT_YESTERDAY] note; the platform accepted that window on that endpoint. NOT SEEN: either command against the platform at all (offline tests only; neither was run, a preview included); whether the platform
// accepts the window on the same request WITH a key_word; other hours or days (those runs were made while the last day with data was still two days before the day).
//
// Availability of both commands (kept in step with their own headers): (1) registration-ready and previewable; (2) the execution path
// (identity precheck, one send, per-target verdict, independent read-back) is verified OFFLINE against a stand-in platform that answers
// only in the shapes the page's code shows; (3) real execution authorized: no; (4) really executed and independently read back: no.
// Evidence grade of the request: B (built from the page's own front-end code, cited in each command's header); no write was ever seen
// on the wire (grade A: none).

import { usageError } from '../../errors.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_OPTIONS } from '../../transports.mjs';
import {
    AGREEMENT_OPTIONS, WRITE_OPTIONS, finishWrite, identityAdvice, makeWriteTransport, mapLimit, parseIdList, readAgreement,
} from '../../write-command.mjs';
import { runWritePlan, sendWrite, writeAttempts } from '../../write-plan.mjs';
import { pickerFields } from './common.mjs';
import { pickerWindow } from './picker-window.mjs';
import { PAGE_PATH, PICKER as PRODUCT_LIST_PICKER } from './product-list.mjs';
import { FOLLOW_STATES, readProductTracking } from './product-tracking.mjs';
import { compassWriteRequest, parseSuccessFlag } from './write-common.mjs';

/** The date picker of the 商品列表 page, the page the star sits on: the very one `compass product-list` names (product-list.mjs PICKER / PAGE_PATH). Its configuration is read first, and the window of the reads follows from it (see the header). */
export const PICKER = Object.freeze({ biz: PRODUCT_LIST_PICKER, path: PAGE_PATH });
const LABEL = '商品列表';

/** The help paragraph both commands carry about the window of their reads (one text, so the two helps cannot drift). */
export const WINDOW_HELP = `Window of the reads: the 近7天 window of the 商品列表 page's own date picker (date_type 21) - the 7 days the picker gives, ending the last
day the platform has data for, usually yesterday (Beijing time), in the early hours the day before. The command reads the picker's
date configuration first (GET /compass_api/config_center/data_range_v2, data_type ${PICKER.biz}, path ${PICKER.path}; one request
per run, after the identity check and before the product is read, alone; the pre-read, the conflict re-read and the read-back share
the window) and takes the configuration's own range for 近7天 (min_date … max_date) when it sets both (not 0), otherwise the 7 days
ending its max_date (the last day with data). The clock does not decide: found live at 02:38 on 2026-10-10 compass product-list,
which sent the 7 days ending yesterday (2026-10-09) like this read did, was refused - st 100008 「日期校验失败」 (this command was not in
that sweep and was not run: that its read was refused at that hour is inferred); the configurations read at 02:44 said the
platform's last day with data was 2026-10-08. When the window does not end yesterday (Beijing) one note says so on stderr -
[WINDOW_NOT_YESTERDAY], once - and the result's read.window says it too: { dateType, begin, end, latestDate (the configuration's
last day with data), endsYesterday, from (data_range_map 21, or max_date − 6 days) }. A configuration that cannot be read (an error,
a verification wall, a login that is gone, another shape) ends the run before anything is written, with its own error: nothing falls
back to "yesterday" and nothing is retried. compass date-windows --biz ${PICKER.biz} --path ${PICKER.path} shows what the page
reads. The write's request, its identity check and its read-back rule are unchanged.
Seen live: not this command but the list request its read copies - compass product-list, the same request without the key_word - with
the configuration read first, at 02:34, 03:52 and 04:07 on 2026-10-10 (page transport, read only): exit 0 with the window the
configuration gave, 2026-10-02 … 2026-10-08 (data_range_map 21, ending the platform's last day with data) and the one note - the
platform accepted it on that endpoint. Neither follow command was run, a preview included.
Not verified: this command against the platform at all (offline tests only), the platform accepting that window on the same request
with a key_word, other hours and days than those runs.`;

export const ADD_PATH = '/compass_api/shop/product_card/common/add_focus_product';
export const DELETE_PATH = '/compass_api/shop/product_card/common/delete_focus_product';

/** The options of both commands (the same on purpose: an agreement written for one is read by the other). */
export const FOLLOW_OPTIONS = {
    id: { type: 'string' }, from: { type: 'string' }, ...AGREEMENT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS,
    'no-open': { type: 'boolean' }, out: { type: 'string' },
};

/** The two states as the command line and the agreement spell them; own keys only (constructor, toString … are not states). */
const STATES = Object.freeze({ 'not-followed': FOLLOW_STATES.notFollowed, followed: FOLLOW_STATES.followed });

function stateOption(v, label) {
    if (typeof v !== 'string' || !Object.hasOwn(STATES, v)) throw usageError(`${label} must be one of: not-followed, followed (got "${String(v).slice(0, 40)}")`);
    return STATES[v];
}

/**
 * The one target of a run, from --id/--from or --agreement: { id, from } — every check happens before a transport exists. `spec.want`
 * is the state this command writes; an agreement that asks for the other one belongs to the other command.
 */
function targetOf(opts, spec) {
    if (opts.agreement !== undefined) {
        if (opts.id !== undefined || opts.from !== undefined) throw usageError('give --agreement or --id/--from, not both');
        const [only] = readAgreement(opts.agreement, { max: 1 });
        if (only.to !== spec.want) {
            const other = only.to === spec.other ? ` — that is ${spec.otherCommand}` : '';
            throw usageError(`agreement target ${only.id}: "to" must be "${spec.want}" — the only value ${spec.command} writes${other}`);
        }
        return { id: only.id, from: only.from === null ? null : stateOption(only.from, `agreement target ${only.id}: "from"`) };
    }
    if (opts.id === undefined) throw usageError('--id is required (or --agreement)');
    const [id] = parseIdList(opts.id, { name: 'id', max: 1 });
    return { id, from: opts.from === undefined ? null : stateOption(opts.from, '--from') };
}

const writeBody = (accepted) => ({ product_id: accepted[0].id });

/**
 * One run of a follow / unfollow command. `spec`: { command, path, endpointName, want (the state written), other (the other state),
 * otherCommand }. The order is the base's: usage checks, makeWriteTransport, identityAdvice, the read, runWritePlan, finishWrite.
 */
export async function runFollow(opts, ctx, spec) {
    const site = SITES.compass;
    const target = targetOf(opts, spec);
    const t = await makeWriteTransport(site, opts, ctx);
    try {
        identityAdvice(opts, ctx, t);
        // the 商品列表 page's date picker reads its configuration first and the list waits for the window it gives: so do these commands - one read, alone, before the product is read; every read of the run shares the window
        const window = await pickerWindow(t, site, ctx, PICKER, 'last7', LABEL);
        const read = (id) => readProductTracking(t, site, id, window);
        const [now] = await mapLimit([target], (tg) => read(tg.id));
        const plan = {
            id: target.id,
            current: now.located ? now.state : '(not found)',
            desired: spec.want,
            noChange: now.located && now.state === spec.want,
            located: now.located,
            previewDetail: now.located ? undefined : 'the product does not appear in the 商品列表 (近7天, searched by its id); nothing is sent for it',
            approvedCurrent: target.from ?? undefined,
            conflictCheck: async () => {
                const again = await read(target.id);
                return again.located ? again.state : null;
            },
        };
        const result = await runWritePlan({
            execute: opts.execute, plans: [plan], idKind: 'product_id', endpointName: spec.endpointName, attempts: () => writeAttempts(t),
            maxTargets: 1, restorable: true, parse: parseSuccessFlag,
            describeRequest: (accepted) => ({ method: 'POST', path: spec.path, body: writeBody(accepted) }),
            send: (accepted) => sendWrite(t, site, compassWriteRequest(site, spec.path, writeBody(accepted))),
            verify: async (asked) => new Map(await mapLimit(asked, async (p) => [p.id, await read(p.id)])),
            readValue: (observed) => (observed?.located ? observed.state : null),
        });
        return finishWrite({
            site, command: spec.command, execute: opts.execute, run: result, ctx,
            extra: {
                read: { what: '商品列表 searched by the product id (is_tracked_value)', window: { dateType: window.dateType, begin: window.begin, end: window.end, ...pickerFields(window) } },
                wayBack: `dy compass ${spec.otherCommand} --agreement <file> with { "targets": [ { "id": "<the product id>", "to": "${spec.other}", "from": "${spec.want}" } ] } — the restore entry of this run, as an agreement`,
            },
        });
    } finally {
        t.close();
    }
}
