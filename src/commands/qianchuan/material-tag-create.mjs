// `qianchuan material-tag-create` (WRITE: a preview unless --execute): add one tag to the account's 素材标签 library (QC-10), the way the 标签管理 page's
// 「新建标签」 does. The way back is `qianchuan material-tag-delete --name <name>` (a different command, and itself final): this command's own `restore` is
// empty on purpose (`restorable: false`) because writing the other way is not a rerun of this command.
//
// AVAILABILITY, in the four levels: (1) registered and previewable — yes; (2) the execution path is implemented and verified OFFLINE against a fake platform that answers only in shapes the page's code reads or a real
// run showed; (3) real execution authorized — per batch only, never standing: the operator approved the first acceptance run (2026-09-30) and the second acceptance batch (acceptance run 2,
// tools/acceptance-qc-run2.mjs, 2026-10-01: objects the run made itself, all removed by it), and any other real run needs a new written agreement (the name, the way back); (4) really executed and read back — YES, twice: on 2026-09-30, in the first acceptance run (an empty test tag created into the then-empty
// library and deleted again, VERIFIED_SUCCESS each; the run's answers are not described in this repository), and on 2026-10-01 in the second acceptance batch (invocation 5 of the batch's eleven, in start order; identity MATCH): the tag `dy-验收-1001` was
// created, VERIFIED_SUCCESS after ONE read (no lag was seen for this list); the batch deleted it afterwards with `material-tag-delete` (VERIFIED_SUCCESS).
// EVIDENCE: the request is built from the page's own front-end code (grade B, cited below). What the run of 2026-10-01 recorded — the command's own record of the request sent and the SHAPE of the answer, masked — is grade A:
// POST create-material-tags with the body key `tagName` (+ `aavid`), answered with data holding the created tag's object (`tagId`, `tagName`, under one key) and `existed` (a boolean). Still unseen: the answer for a name that
// already exists (`existed: true`), a name the platform refuses, the 500-tag ceiling, the HTTP form (a write never goes over it).
//
// THE REQUEST, as the page's own front-end code builds it (bundle store qianchuan, `…/qc_main_mono/tools/static/js/`, read 2026-09-29):
//   POST /ad/api/tool/v1/tag-library/create-material-tags    Content-Type: application/json
//   query aavid, gfversion (公共请求层 index~89.4feef388.js @7294)      body { "tagName": <name>, "aavid" } (`aavid` written by the `tk` helper, @11683)
// Citations:
//   - the caller: 标签管理 page index~19.38bc54e1.js @17956
//       `M=async()=>{if((await (0,v.U8)({tagName:N.value})).existed){l.a.danger("标签已存在");return}l.a.success("添加成功"),E(!1),k.value.page=1,L()}`
//     — the platform answers `data.existed`: truthy means the tag was already there (nothing is created), otherwise the page says "添加成功" and
//     re-reads the list at once (no wait); the name goes as typed (the 素材库 pages' 「添加标签」 弹窗 removes ALL whitespace first: tools index~105.4c093340.js
//     @17486 `p=()=>{t("add",n.value.replace(/\s+/g,""))}` — the 标签管理 page, which this command copies, does not, and neither does this command);
//   - the wrapper and path: index~100.a8a2bbe6.js @38401 `l=e=>(0,n.tk)("/ad/api/tool/v1/tag-library/create-material-tags","POST",e).then(e=>e&&e.data||[])`;
//   - the name rules the page checks before sending (index~101.e3ff06b5.js @14039 region, module 69939):
//       `0===e.length?"标签名称不能为空":r(e)>10?"标签名称不能超过10个字":l(e)?"禁止输入emoji表情":""` with `r=e=>e.length` — non-empty, at most 10 (the JS
//     length), no emoji. All three are checked here, in the page's order, before anything is made. The emoji test is `l=e=>new RegExp(i).test(e)` with
//     `i=emoji-regex()` (module 72820, a 15 KB regexp): EMOJI below is its equivalent from Unicode properties — an emoji-presentation character (regional
//     indicators, so flags, are among them), an emoji-modifier base, or an emoji followed by U+FE0F (which also covers keycaps and ZWJ sequences). A symbol
//     that is text on its own (™ © ♥ ✔ …) is NOT an emoji to the page and is not here. Checked against the page's own regexp 2026-09-29: over every code
//     point alone, with U+FE0F, with a skin tone, as a keycap, in ZWJ sequences and tag sequences, and over 400000 random strings of emoji-related code
//     points — no difference, except that Unicode has since added emoji (Emoji 14 and later, 71 code points with Node 24's data, e.g. U+1FAE8) which the
//     page's older data does not know: those are refused here and allowed by the page. The platform stays the final judge;
//   - the size limit: the 「新建标签」 button is disabled once the list's total reaches 500 (index~19 @18288 `a.value=l>=500`, then `disabled:a.value`):
//     a target is refused (blocked) when the library already holds 500.
//   - ONE RULE THAT IS THIS TOOL'S OWN, NOT THE PAGE'S: a name with a comma is refused (usage error, before anything is made). The page has no such rule, but
//     `material-tag-delete --name a,b` and `material-tags-set --add a,b` read a comma as a list separator, so this tool could neither delete a tag named "a,b" nor put it on
//     a material — and this command's own undo hint (`material-tag-delete --name <the name>`) would delete the tags "a" and "b", which are other tags, for good. A tag this
//     tool cannot address is not created by it; a tag with a comma that the page made is only ever deleted or attached in the page.
// The answer's `data.existed` is the only field of it the page reads (the real answer of 2026-10-01 also carried the created tag's object, `tagId` and `tagName`, which this command does not use).
//
// STATE and READ-BACK: `qianchuan material-tags` (the tag list request, all pages, at most 1000 rows read): a tag is present when a row's `tagName` equals the
// name. An EMPTY library was what had been captured; on 2026-10-01 a library holding this one tag was read on the real account (its `tagName` matched; the delete that followed took the `tagId` from the library listing
// and the platform acted on it; `createTime` was not recorded), so a row's fields are no longer only the front-end code's word (index~101 @14039) — the test tag of 2026-09-30 was read back too, but its row is not
// described in this repository. A row without a text `tagName` makes the read unusable
// (SCHEMA_MISMATCH), never "absent". Not seen: the answer of a name the platform refuses, an answer with `existed: true`, the HTTP form.
//
// PATIENCE: a read-back that still shows the tag ABSENT (in a library read to its end) is repeated after 2.5 s, 4 s and 6 s (read-back.mjs, patientVerify). 千川's lists can show a write
// late (the 素材库 lists did in the first real asset runs, 2026-10-01), and a read-back that shows nothing new is not yet a verdict; this page's own 「新建标签」 re-reads its list at once
// (see above), and a run whose first read-back shows the tag waits for nothing — the real create of 2026-10-01 was such a run: one read, no lag seen. READS ONLY: the create is never repeated and nothing else is sent. Not waited for: a create the platform REFUSED
// (nothing was applied), a read-back that shows the tag (it ends the wait at once), and a library that was not read to its end (it cannot show the tag absent, so it is not waited for). An
// answer of `existed: true` is not a refusal — the platform says the tag is there — so a library that does not show it yet is read again too. When more than one read was needed the result says
// how many (`readBack.reads`); a run that needed one read prints nothing more than it always did. A tag still absent after the last read is not confirmed, and the run ends as it would after
// one read-back that showed it absent: ACCEPTED_UNVERIFIED after a clean answer, INDETERMINATE when the answer was lost or unusable (an empty one, say), FAILED after a refusal or `existed: true`.
// Read the library before anything else.

import { usageError } from '../../errors.mjs';
import { OUTCOME } from '../../outcome.mjs';
import { TRANSPORT_OPTIONS } from '../../transports.mjs';
import { SITES } from '../../sites.mjs';
import { WRITE_HELP, WRITE_OPTIONS, finishWrite, identityAdvice, makeWriteTransport } from '../../write-command.mjs';
import { parseWriteResponse, runWritePlan, sendWrite, writeAttempts } from '../../write-plan.mjs';
import { ACCOUNT_HELP, ACCOUNT_OPTIONS, checkAccountOption, qianchuanContext } from './common.mjs';
import { LIBRARY_LIMIT, MAX_PAGE_SIZE } from './material-tags.mjs';
import { WRITE_TAIL_HELP, WRITE_TRANSPORT_HELP, buildCall, checkOutOption, maskingNote, postParts, readTagLibrary, shapeOf } from './material-write-common.mjs';
import { patientVerify, watchRefusal } from './read-back.mjs';

export const PATH = '/ad/api/tool/v1/tag-library/create-material-tags';
/** The page's own limit on a tag name (`r(e)>10` refuses a longer one). */
export const MAX_NAME_LENGTH = 10;
/**
 * The page's emoji test (see the header): an emoji-presentation character (a regional indicator, so a flag, is one), an emoji-modifier base, or an emoji followed by
 * U+FE0F. The variation selector is written as an ESCAPE on purpose: as a literal it is an invisible character an editor may drop — and without it `\p{Emoji}` alone
 * matches every digit, '#' and '*', so a name such as "2026" would be refused.
 */
const EMOJI = /[\p{Emoji_Presentation}\p{Emoji_Modifier_Base}]|\p{Emoji}\uFE0F/u;
/** Does `text` hold an emoji, as the page's name validator counts one ("禁止输入emoji表情")? */
export const hasEmoji = (text) => EMOJI.test(text);
const SCAN = Object.freeze({ pageSize: MAX_PAGE_SIZE, maxPages: 10 });

export const options = {
    name: { type: 'string' }, ...ACCOUNT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy qianchuan material-tag-create — add one tag to the account's 素材标签 library (WRITE: a preview unless --execute)

Drives the 标签管理 page's 「新建标签」 (创意 › 素材管理 › 标签管理): create-material-tags. The platform adds one tag name to the account's tag library; no material is touched.

  --name <text>        the tag's name (1 to ${MAX_NAME_LENGTH} characters as the page counts them, and no emoji: the page's own rules, checked here before anything is made;
                       a symbol such as ™ or ♥ is text to the page, and is an emoji only when U+FE0F follows it). A name with a comma is refused too (not a rule of the page:
                       qianchuan material-tag-delete and material-tags-set read a comma as a list separator, so they could not address such a tag). It is sent as typed: the
                       标签管理 page does not remove whitespace (the 素材库 pages' 添加标签 弹窗 does, before it sends the same request).
${ACCOUNT_HELP}${WRITE_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${WRITE_TRANSPORT_HELP}  --out <file>         write the JSON result to a file (checked before anything is made)

One request per run, exactly what the 标签管理 page's 「新建标签」 sends: POST ${PATH} { tagName, aavid }. The platform answers data.existed: true when the tag
is already there (nothing is created). A tag that is already in the library needs no request (NO_CHANGE_NEEDED); one that would be the ${LIBRARY_LIMIT + 1}st is not
sent (the page disables the button at ${LIBRARY_LIMIT}). The way back is qianchuan material-tag-delete --name <name>; this command's own restore is empty on purpose
(the result says so). A digit run of six or more in the name is hidden as <digits> in the printed request (the result says so in "requestMasking"); the
request that is sent carries the name as given. The result's undo says how to take the tag back (qianchuan material-tag-delete) only when THIS run created it: after a write
that is not confirmed it says to look at the library first, and it says nothing when nothing was created (a preview, a tag that was there already, a refusal, existed: true).
Afterwards the library is read again to find the tag. 千川's lists can show a write late (the 素材库 lists did in the first real asset runs), so while the tag is still absent from a
library read to its end, the library is read again after 2.5 s, 4 s and 6 s: reads only, the create is never repeated, and a create the platform refused is not waited for. When more
than one read was needed the result says how many (readBack.reads); a run that needed one read says nothing about it (the real create of 2026-10-01 needed one read). A tag that is still absent after the last read is not confirmed
(ACCEPTED_UNVERIFIED after a clean answer, INDETERMINATE when the answer was lost or unusable, FAILED after a refusal or existed: true): read the library (qianchuan material-tags) to see
whether it is there.
Really run twice: on 2026-09-30 in the first acceptance run (an empty test tag, created and deleted again, VERIFIED_SUCCESS each) and on 2026-10-01 in the second acceptance batch (the tag dy-验收-1001 — VERIFIED_SUCCESS
after one read — deleted afterwards with material-tag-delete). The request that was sent on 2026-10-01 and the shape of the answer were recorded by the command (evidence grade A, masked): the source header lists them. Not seen: an answer with existed: true, a name the platform refuses, the HTTP form (a write never goes over it).
${WRITE_TAIL_HELP}`;

/** What the platform answered, in the structure runWritePlan attributes from: only `data.existed` is known, and true means "nothing was created". */
export function parseCreateAnswer(data, parseOptions) {
    const existed = data?.existed;
    const errorDetails = [];
    const anomalies = [];
    if (existed === true) errorDetails.push({ id: parseOptions.expectedIds[0], msg: 'the platform says the tag already exists (existed: true); nothing was created' });
    else if (existed !== undefined && existed !== null && existed !== false) anomalies.push('data.existed is present but is neither true nor false');
    const parsed = parseWriteResponse({ errorCount: errorDetails.length, errorDetails }, { ...parseOptions, idKind: 'id' });
    return anomalies.length ? { ...parsed, anomalies: [...parsed.anomalies, ...anomalies], trustworthy: false } : parsed;
}

/** The library as it reads now: whether `name` is in it, how many tags it holds, whether every page was read (a page that repeats rows was not), and how many rows came twice. */
async function readLibrary(t, account, name) {
    const list = await readTagLibrary(t, account, SCAN);
    return { present: list.rows.some((r) => r.tagName === name), total: list.total, returned: list.rows.length, complete: list.complete, pages: list.pages, repeated: list.repeated };
}

/** What the plan compares after the write: the row of the read-back ({ present, complete }) as the state the plan speaks of. */
const readValue = (row) => (row.present ? 'present' : 'absent');

/**
 * "Still before" for a create — what the read-back waits for (see PATIENCE in the header): the library read to its end still does not have the tag, the state the plan read before the
 * write (`current`: 'absent'; a tag that was there is never sent). A library that was not read to its end cannot say the tag is absent, so nothing is waited for then.
 */
export const stillAbsent = (plan, row) => row !== undefined && row.complete && readValue(row) === plan.current;

/** One read of the library for the read-back: the tag's state, and whether the library was read to its end. */
async function readOnce(t, account, name) {
    const library = await readLibrary(t, account, name);
    return { present: library.present, complete: library.complete };
}

/** The undo hint of an unconfirmed write: the tag may not exist, so look first. */
const UNDO = 'qianchuan material-tag-delete --name <the name> (a separate command; its own result says what it did)';
const UNDO_UNCONFIRMED = 'the write is not confirmed: read qianchuan material-tags first; if the tag is there, qianchuan material-tag-delete --name <the name> removes it (a separate command; its own result says what it did)';

/**
 * How to take back the tag — only when THIS run may have created it: a write was sent, the platform did not say the tag existed (then somebody else made it, or it was there
 * before), and the outcome is a tag read back (VERIFIED_SUCCESS, OBSERVED_DESIRED_STATE: the hint) or not yet known (ACCEPTED_UNVERIFIED, INDETERMINATE: look first). A preview,
 * a tag that was there already, a library that blocks the write, a refusal and a request that never left created nothing: no hint, because deleting that tag would delete one
 * this run did not create (and a delete cannot be undone).
 */
function undoHint(outcome, platformWrites, existedAnswer) {
    if (platformWrites === 0 || existedAnswer) return undefined;
    if (outcome === OUTCOME.VERIFIED_SUCCESS || outcome === OUTCOME.OBSERVED_DESIRED_STATE) return UNDO;
    if (outcome === OUTCOME.ACCEPTED_UNVERIFIED || outcome === OUTCOME.INDETERMINATE) return UNDO_UNCONFIRMED;
    return undefined;
}

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    // Every check of the arguments comes before a transport exists: nothing is opened, nothing is asked.
    checkAccountOption(opts);
    if (opts.name === undefined || opts.name === '') throw usageError('--name is required: the tag\'s name');
    if (opts.name.length > MAX_NAME_LENGTH) throw usageError(`the tag name is ${opts.name.length} characters long (counted by string length, as the page counts); the page refuses more than ${MAX_NAME_LENGTH}`);
    if (hasEmoji(opts.name)) {
        throw usageError('the tag name contains an emoji, which the page refuses (禁止输入emoji表情)',
            'A name the page would refuse is not sent. A symbol such as ™ or ♥ is fine as text; it is an emoji only when U+FE0F follows it.');
    }
    // The page's three rules come first, in the page's order; this one is the tool's own (see the header).
    if (opts.name.includes(',')) {
        throw usageError('the tag name contains a comma, which qianchuan material-tag-delete and material-tags-set read as a list separator: this tool could not delete the tag or put it on a material',
            'The page has no such rule, but a tag this tool cannot address is not created by it (and the undo hint, material-tag-delete --name <the name>, would delete the tags the comma separates). Give a name without a comma.');
    }
    checkOutOption(opts);
    const name = opts.name;
    const t = await makeWriteTransport(site, opts, ctx);
    try {
        identityAdvice(opts, ctx, t);
        const account = await qianchuanContext(t, opts);
        const library = await readLibrary(t, account, name);
        const full = library.total !== null && library.total >= LIBRARY_LIMIT;
        const plan = {
            id: name, current: library.present ? 'present' : 'absent', desired: 'present', noChange: library.present,
            ...(!library.present && !library.complete
                ? { blocked: `the library was not read to its end (${library.returned} of ${library.total ?? 'an unknown number of'} tags, ${library.pages} page(s) read${library.repeated > 0 ? `, ${library.repeated} row(s) repeated` : ''}), so the tag may already exist` }
                : !library.present && full ? { blocked: `the library holds ${library.total} tags; the page disables 「新建标签」 at ${LIBRARY_LIMIT}` } : {}),
        };
        const request = () => postParts(account, PATH, { tagName: name });
        const answers = []; // the structure (never the values) of the answer, for the result
        let existedAnswer = false; // the platform said the tag was already there: this run created nothing
        let reads = 0; // how many times the library was read to judge the write (0: no read-back was made)
        // Whether the platform REFUSED the write (nothing was applied) is remembered for the read-back: a refusal is not waited for, every other end of the send is (PATIENCE, see the header).
        const sending = watchRefusal(async () => { const sent = await sendWrite(t, site, buildCall(request())); answers.push(shapeOf(sent.envelope)); return sent; });
        const outcome = await runWritePlan({
            execute: opts.execute, plans: [plan], idKind: 'tagName', endpointName: 'create-material-tags',
            attempts: () => writeAttempts(t),
            describeRequest: request,
            send: sending.send,
            parse: (data, parseOptions) => { existedAnswer = data?.existed === true; return parseCreateAnswer(data, parseOptions); },
            // The library is read again, after the waits, while it still shows the tag absent: reads only, the write is never repeated.
            verify: patientVerify(async () => new Map([[name, await readOnce(t, account, name)]]), stillAbsent, { pause: ctx.sleep, refused: () => sending.flag.refused, onReads: (n) => { reads = n; } }),
            readValue,
            restorable: false, maxTargets: 1,
        });
        const undo = undoHint(outcome.items[0]?.outcome, outcome.platformWrites, existedAnswer);
        return finishWrite({
            site, command: 'material-tag-create', execute: opts.execute, run: outcome, ctx,
            extra: {
                name, library: { total: library.total, returned: library.returned, complete: library.complete, pages: library.pages, ...(library.repeated > 0 ? { repeatedRows: library.repeated } : {}) },
                // the read-back was repeated (the library showed nothing new at once): how many reads it took — absent for a run that needed one
                ...(reads > 1 ? { readBack: { reads } } : {}),
                ...(answers.length ? { answerShape: answers[0] } : {}),
                ...(undo === undefined ? {} : { undo }),
                ...(maskingNote(name) === undefined ? {} : { requestMasking: maskingNote(name) }),
            },
        });
    } finally {
        t.close();
    }
}
