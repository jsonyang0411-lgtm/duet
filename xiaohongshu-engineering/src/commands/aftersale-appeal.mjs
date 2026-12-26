// `aftersale-appeal`: APPEAL a ruling the platform made on an after-sales order (a liability duty: compensation, penalty), the way the 售后详情页's 「售后申诉」 drawer does
// (src/ark/aftersale-appeal.mjs). `--list` only reads the order's duties and which of them can be appealed.
//
// An appeal is a statement to the platform about a ruling that costs the seller money or standing; the page has no way to withdraw it (undo: null) and the platform's answer is its
// ruling. Preview unless --execute: the exact request (the package id is read at --execute), nothing read, nothing sent. With --execute the order is looked up in the list and its
// detail read, and NOTHING is sent unless
//   * the platform does not route this seller's appeals to its arbitration page (greyStatus.arbitrationGreyStatus false: the page then shows 「查看仲裁」 instead);
//   * the duty (--duty, the bizId the list shows) is one of the order's and its status is 「可申诉」;
//   * the reason is one the platform lists for the duty (query_guidance's reasonList), and the words are given.
// Then ONE request, never retried (a lost answer is INDETERMINATE: the duty is read, not re-sent), then the duty list and the appeal's detail are read again: the duty 「申诉中」 and the
// appeal's reason and words equal to what was sent — anything else is ACCEPTED_UNVERIFIED with what was seen. Attachments are another write (attchs is []).
//
// NOT run on the real platform until docs/VALIDATION.md says so (the write registry's `live`): the account has no duty to appeal; the rows of the duty list and the appeal's
// guidance have never been seen.

import { requireOption } from '../args.mjs';
import { AFTERSALE_APP, assertReturnsId } from '../ark/aftersales.mjs';
import { refusalOf } from '../ark/aftersale-action-state.mjs';
import { dialogFailure } from '../ark/aftersale-forms-write.mjs';
import {
    APPEAL_PATH, APPEAL_UNITS, DUTIES_PATH, GREY_PATH, GUIDANCE_PATH, appealOptions, dutiesBody, dutiesOf, greyBody, greyOf, guidanceBody, guidanceOf, judgeAppeal, observedAfter, previewBody,
} from '../ark/aftersale-appeal.mjs';
import { DEFAULT_SITE, getSite } from '../sites.mjs';
import { PAGE_OPTIONS, WRITE_OPTIONS, WRITE_PAGE_HELP, req } from './named.mjs';
import { lookupOrder, readDetail, readOnlyRun } from './aftersale-forms.mjs';
import { runWriteCommand } from './write-run.mjs';

export const WRITE_IDS = Object.freeze(['aftersale.appeal.submit']);

export const options = { ...PAGE_OPTIONS, ...WRITE_OPTIONS, id: { type: 'string' }, duty: { type: 'string' }, reason: { type: 'string' }, text: { type: 'string' }, list: { type: 'boolean' }, execute: { type: 'boolean' } };

export const help = `xhs aftersale-appeal — appeal a ruling the platform made on ONE after-sales order (preview unless --execute; --list reads the order's duties)

  --id <returns_id>   the return id (售后单号; "xhs aftersales" lists them) (required)
  --list              read the order's duties (the platform's rulings: compensation, penalty) and which can be appealed; nothing is written
  --duty <bizId>      the duty to appeal (required without --list; the id --list shows)
  --reason <text>     the 申诉原因: one of the platform's reasons for the duty (omitted: taken when the platform lists exactly one, as the page does)
  --text <words>      the 申诉说明 sent to the platform (required; at most 200 characters)
  --execute           read the order, the duties and the appeal guidance, send ONE request, read the duty back
${WRITE_PAGE_HELP}
An appeal is a statement about a ruling that costs the seller money or standing; the platform rules on it and the page cannot withdraw it (undo: null). The request is sent only when
the platform does not route appeals to its arbitration page, the duty is 「可申诉」 and the reason is the platform's — otherwise STATE_CONFLICT, nothing sent (the account has no duty
to appeal). Attachments are another write and are not sent (attchs is []). The keys are camelCase on the wire (the page's call has transform false).
Exit codes: 0 preview / VERIFIED / NO_CHANGE / --list, 1 anything less (read the row's outcome too), 2 usage or refused before sending, 77 login.
`;

export async function run(opts, ctx) {
    const id = assertReturnsId(requireOption(opts, 'id'));
    const inputs = appealOptions(opts);
    const site = getSite(opts.site ?? DEFAULT_SITE);

    if (inputs.list) {
        // the read-only face: the order's duties, as the page's drawer lists them (nothing is written; --execute is not needed and not looked at)
        return readOnlyRun(opts, ctx, site, async (read) => {
            const order = await lookupOrder(read, id);
            if (order.conflict) {
                return { result: { site: site.id, object: 'aftersale-appeal', returnsId: id, listed: false, problem: order.conflict }, exitCode: 1 };
            }
            const arbitration = greyOf((await read(GREY_PATH, { method: 'POST', body: greyBody() })).data);
            const duties = dutiesOf((await read(DUTIES_PATH, { method: 'POST', body: dutiesBody(id, order.state.packageId) })).data);
            return {
                result: {
                    site: site.id, object: 'aftersale-appeal', returnsId: id, listed: true, arbitrationRoute: arbitration,
                    note: arbitration ? 'the platform routes this seller\'s appeals to its arbitration page: the page shows 「查看仲裁」 and no in-page appeal exists' : 'appealable = status 0 (可申诉)',
                    duties: { count: duties.rows.length, listForm: duties.listForm, rows: duties.rows.map((d) => ({ ...d, appealable: !arbitration && d.status === 0 })) },
                    units: APPEAL_UNITS,
                },
                exitCode: 0,
            };
        });
    }

    const target = { kind: 'aftersale-appeal', id, request: req(site, APPEAL_PATH, { body: previewBody({ reason: inputs.reason, text: inputs.text, duty: inputs.duty }) }), requested: {}, unverifiable: [] };
    return runWriteCommand(opts, ctx, {
        site, write: 'aftersale.appeal.submit', app: AFTERSALE_APP, targets: [target],
        header: {
            object: 'aftersale-appeal', returnsId: id, duty: inputs.duty,
            reaches: 'the platform, in the seller\'s words, about a ruling that costs the seller money or standing; the platform rules on it; the page has no way to withdraw an appeal',
            units: APPEAL_UNITS,
        },
        announce: `the after-sales list, the order's detail, the arbitration gray, the duty list and the appeal guidance read, ONE ${target.request.method} ${new URL(target.request.url).pathname.replace('/api/edith/', '')} `
            + '(to the platform; no undo), the duty and the appeal read again',
        previewNote: 'nothing was read or sent; --execute reads the order and its duties and sends only when the arbitration route is off, the duty is 可申诉 and the reason is one the platform lists; '
            + 'the appeal is a statement about a ruling that costs money or standing and cannot be withdrawn',
        undo: () => null,
        recheck: () => `xhs aftersale-appeal --id ${id} --list   (the order's duties and their status as the platform has them now) — read before sending anything again`,
        settle: { attempts: 3, delayMs: 2000 },
        hooks: ({ read }) => {
            const readDuties = async (packageId) => dutiesOf((await read(DUTIES_PATH, { method: 'POST', body: dutiesBody(id, packageId) })).data).rows;
            return {
                readBefore: async (tg) => {
                    const order = await lookupOrder(read, id);
                    if (order.conflict) return { state: order.state ?? null, judged: { conflict: order.conflict } };
                    const { state } = order;
                    const arbitration = greyOf((await read(GREY_PATH, { method: 'POST', body: greyBody() })).data);
                    if (arbitration) return { state, judged: judgeAppeal({ inputs, arbitration, duties: [], guidance: null, packageId: state.packageId }) };
                    const duties = await readDuties(state.packageId);
                    const duty = duties.find((d) => d.bizId === inputs.duty);
                    let guidance = null;
                    if (duty && duty.status === 0) guidance = guidanceOf((await read(GUIDANCE_PATH, { method: 'POST', body: guidanceBody(duty.bizId, state.packageId) })).data);
                    const judged = judgeAppeal({ inputs, arbitration, duties, guidance, packageId: state.packageId });
                    if (judged.conflict) return { state, judged: { conflict: judged.conflict } };
                    tg.request = req(site, APPEAL_PATH, { body: judged.page });
                    tg.requested = judged.requested;
                    tg.unverifiable = judged.unverifiable;
                    ctx.note(`[CONFIRM] ${id}: appeal duty ${judged.duty.bizId}${judged.duty.tagReason ? ` (${judged.duty.tagReason})` : ''} — reason "${judged.info.reason}" — to the platform; it cannot be withdrawn`);
                    return { state, judged };
                },
                atDesired: () => false,
                conflict: (tg, before) => (before.judged.conflict === undefined ? null : before.judged.conflict),
                refusal: (tg, answer) => refusalOf(answer.data),
                failure: (tg, answer) => dialogFailure(answer),
                readAfter: async (tg, answer, before) => {
                    const { state } = await readDetail(read, id);
                    const duties = await readDuties(state.packageId);
                    const guidance = guidanceOf((await read(GUIDANCE_PATH, { method: 'POST', body: guidanceBody(before.judged.duty.bizId, state.packageId) })).data);
                    const duty = duties.find((d) => d.bizId === before.judged.duty.bizId);
                    return { id, observed: observedAfter({ duties, guidance, bizId: before.judged.duty.bizId }), state, info: { duty: duty ? { bizId: duty.bizId, status: duty.status, statusName: duty.statusName } : null, appeal: guidance.details[0] ? { appealStatus: guidance.details[0].appealStatus } : null } };
                },
                report: (tg, before, after) => ({ duty: { before: { status: before.judged.duty.status, statusName: before.judged.duty.statusName }, after: after.info.duty }, appeal: after.info.appeal }),
            };
        },
    });
}
