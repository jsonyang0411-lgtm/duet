// `aftersale-negotiate`: make — or change, once — a NEGOTIATION OFFER to the buyer of ONE after-sales order, the way the 售后详情页's 「协商修改售后」 drawer and the 协商方案 card's
// 「修改协商方案」 do (src/ark/aftersale-negotiate.mjs).
//
// The buyer gets the offer at once, in the seller's own words, and when the buyer accepts it in time the platform carries the after-sales order out as offered — which may refund. A
// seller may make ONE offer per application and change it ONE time; the page has no way to withdraw one. Preview unless --execute: the exact request (what the order has to say is
// null in it), nothing read, nothing sent. With --execute the order is looked up in the list and its detail read, and NOTHING is sent unless
//   * the platform offers the way in: for a first offer a *_NEGOTIATE_START button of the detail's `actions[]` with blocked false (the SERVER decides), for the change the card's
//     `can_edit` and the scene the offer was made in;
//   * the scene is one the platform's template allows for THIS order, and the page's own checks of its form pass (the type, the reason, the amount against the ceiling, the days
//     against the bounds, the words) — an offer equal to the order's own is NO_CHANGE_NEEDED, as the page refuses it (「当前方案与原方案一致，需要修改后才能提交」);
//   * what the form would send can be read: a field that is not there, or not in the unit it should be in, is SCHEMA_MISMATCH, never a guess.
// Then ONE request, never retried (a lost answer is INDETERMINATE: the order is read, not re-sent), then the detail is read again. The words themselves cannot be read back (the card
// shows scene, type, status and amount only), so the best outcome is ACCEPTED_UNVERIFIED — with the fields that were read back matching.
//
// NOT run on the real platform until docs/VALIDATION.md says so (the write registry's `live`): the account's after-sales orders were all finished or cancelled when this was written,
// so the platform's scene template answers no scene and no order has a button — the rows of the scene list and of the 协商方案 card have never been seen.

import { requireOption } from '../args.mjs';
import { AFTERSALE_APP, assertReturnsId } from '../ark/aftersales.mjs';
import { refusalOf } from '../ark/aftersale-action-state.mjs';
import {
    NEGOTIATION_PATHS, negotiateReasonsBody, negotiateReasonsOf, scenesQuery,
} from '../ark/aftersale-negotiation.mjs';
import { GATE_KEYS, GATE_PATH, gateBody, gatesOf } from '../ark/aftersale-lookup.mjs';
import { SERVICE_PATHS, statusList } from '../ark/aftersale-service.mjs';
import { ADDRESS_PATH, addressQuery, addressesOf } from '../ark/aftersale-agree.mjs';
import { dialogFailure, NEGOTIATE_SCENES, PROOF_CONFLICT, NEGOTIATE_SCENE_NUMBERS, changed } from '../ark/aftersale-forms-write.mjs';
import {
    NEGOTIATE_UNITS, WRITE_IDS as NEGOTIATE_WRITE_IDS, buildNegotiation, describeCard, judgeStart, movedUnasked, negotiateOptions, negotiatePath, observedAfter, previewBody,
    sceneTemplateOf, selectType,
} from '../ark/aftersale-negotiate.mjs';
import { DEFAULT_SITE, getSite } from '../sites.mjs';
import { PAGE_OPTIONS, WRITE_OPTIONS, WRITE_PAGE_HELP, rawWarning, req } from './named.mjs';
import { lookupOrder, readDetail, withhold } from './aftersale-forms.mjs';
import { runWriteCommand } from './write-run.mjs';

/** The registered writes this command is (src/write-guard.mjs): the first offer and the change. */
export const WRITE_IDS = Object.freeze(Object.values(NEGOTIATE_WRITE_IDS));

export const options = {
    ...PAGE_OPTIONS, ...WRITE_OPTIONS, id: { type: 'string' }, scene: { type: 'string' }, update: { type: 'boolean' }, type: { type: 'string' }, amount: { type: 'string' }, reason: { type: 'string' },
    'delay-days': { type: 'string' }, 'address-id': { type: 'string' }, comment: { type: 'string' }, 'template-comment': { type: 'boolean' }, raw: { type: 'boolean' }, execute: { type: 'boolean' },
};

export const help = `xhs aftersale-negotiate — offer the buyer of ONE after-sales order a changed plan (协商修改售后), or change that offer once (preview unless --execute)

  --id <returns_id>     the return id (售后单号, such as R1234567890123456; "xhs aftersales" lists them) (required)
  --scene <n>           the platform's negotiation scene (required; "xhs aftersale-negotiation --id <returns_id> --view scenes" lists the ones the platform allows for the order):
${NEGOTIATE_SCENE_NUMBERS.map((n) => `                          ${String(n).padStart(2)} ${NEGOTIATE_SCENES[n].name}${NEGOTIATE_SCENES[n].form === 'proof' ? '  (needs proof photos: not built)' : ''}`).join('\n')}
  --update              change the offer already made (the page's 「修改协商方案」: once, while the platform shows it editable); the scene is the offer's own
  --type <t>            the new 售后类型, where the scene lets you choose: refund-not-received (仅退款 未收到货) | refund-received (仅退款 已收到货) | return-refund (退货退款);
                        omitted = the order's own type
  --amount <元>         the refund amount in 元, at most two decimals, not above the order's ceiling (scenes with an amount); omitted = the page's default (the platform's recommended
                        amount, else the order's own); a 国补 order can only be refunded in full
  --reason <id>         the 售后原因 id from the platform's list for the type ("xhs aftersale-negotiation --id <returns_id> --view negotiate-reasons --negotiate-type <n>"); where the
                        form locks it at the order's own it is not taken
  --delay-days <n>      the 延长时间 in days, within the platform's bounds (3-7 unless it names others) (scenes 15-17, 19-23; required there)
  --address-id <n>      the seller's return-address record to give the buyer (scenes 10-12, 14, 20-23; default: the order's own record, else the first)
  --comment <words>     your own 协商文案 shown to the buyer, at most 50 characters   } one of the two is required: the words go to the buyer
  --template-comment    the platform's template words for the scene                    }
  --raw                 show the seller's address record in the request (the seller's own contact data and id; result marked sensitive)
  --execute             read the order, send ONE request, read the order back
${WRITE_PAGE_HELP}
The buyer is told at once and the offer cannot be taken back (undo: null); when the buyer accepts it in time the platform carries the plan out — a refund included. Not built
(STATE_CONFLICT): scene 28 (the form requires proof photos), the 协商超时自动拒绝 switch (it stays off; the body carries timeout_auto_reject_enabled 0 exactly when the page would),
and the page's continue / bypass flags. The amounts are 元; every field the card cannot show (the words, the reason, the days, the address) is listed as not verifiable.
Exit codes: 0 preview / VERIFIED / NO_CHANGE, 1 anything less (read the row's outcome too), 2 usage or refused before sending, 77 login.
`;

const withheld = '(withheld: the seller\'s own return-address record; --raw shows it)';

export async function run(opts, ctx) {
    const id = assertReturnsId(requireOption(opts, 'id'));
    const inputs = negotiateOptions(opts);
    const writeId = inputs.update ? NEGOTIATE_WRITE_IDS.update : NEGOTIATE_WRITE_IDS.create;
    const sc = NEGOTIATE_SCENES[inputs.scene];
    const site = getSite(opts.site ?? DEFAULT_SITE);
    const target = {
        kind: 'aftersale-negotiate', id, request: req(site, negotiatePath(inputs.update), { body: previewBody({ scene: inputs.scene, update: inputs.update, inputs, returnsId: id }) }),
        requested: {}, unverifiable: [],
    };
    const out = await runWriteCommand(opts, ctx, {
        site, write: writeId, app: AFTERSALE_APP, targets: [target],
        header: {
            object: 'aftersale-negotiate', returnsId: id, mode: inputs.update ? 'update (the one change of an offer)' : 'create (the first offer)', scene: { number: inputs.scene, constant: sc.constant, name: sc.name, form: sc.form },
            reaches: 'the buyer, at once, in the seller\'s words; when the buyer accepts it in time the platform carries the plan out (a refund included); the page has no way to take an offer back',
            units: NEGOTIATE_UNITS,
        },
        announce: `the after-sales list, the order's detail, the scene template${sc.reason ? ' and the reason list' : ''} read, ONE ${target.request.method} ${new URL(target.request.url).pathname.replace('/api/edith/', '')} `
            + '(the buyer is told at once; no undo), the detail read again',
        previewNote: `nothing was read or sent; --execute reads the order and sends only when the platform offers the way in and the page's own checks of scene ${inputs.scene} pass; `
            + 'the change text, the scene\'s own text, the ids and the platform\'s defaults are read then (null here); the buyer is told at once and the offer cannot be taken back'
            + `${sc.form === 'proof' ? `; scene ${inputs.scene} is refused at --execute: ${PROOF_CONFLICT}` : ''}`,
        undo: () => null,
        recheck: () => `xhs aftersale --id ${id}   (the order's 协商方案 card, status and action buttons as the platform has them now) — read before sending anything again: a seller may make ONE offer and change it once`,
        settle: { attempts: 3, delayMs: 2000 },
        hooks: ({ read }) => ({
            readBefore: async (tg) => {
                const order = await lookupOrder(read, id);
                if (order.conflict) return { state: order.state ?? null, judged: { conflict: order.conflict } };
                const state = order.state;
                const start = judgeStart({ state, scene: inputs.scene, update: inputs.update, inputs });
                if (start.conflict) return { state, judged: { conflict: start.conflict } };
                if (start.atDesired) return { state, judged: { atDesired: true } };
                if (sc.form === 'proof') {
                    return { state, judged: { conflict: `${PROOF_CONFLICT}: scene ${inputs.scene} (${sc.constant}, ${sc.name}) 的表单要求「上传凭证」（至少一张图片），上传凭证是另一个写，本命令不做；请在页面上发起` } };
                }
                const tpl = sceneTemplateOf((await read(NEGOTIATION_PATHS.scenes, { query: scenesQuery(id) })).data);
                const meta = tpl.scenes.get(inputs.scene);
                if (!meta) {
                    const offered = [...tpl.scenes.keys()];
                    return {
                        state,
                        judged: {
                            conflict: `the platform's scene template does not offer scene ${inputs.scene} (${sc.constant}) for this order; it offers ${offered.length ? offered.join(', ') : tpl.listPresent ? 'no scene' : 'no list at all (the platform leaves the list out when no scene is allowed)'}`,
                        },
                    };
                }
                const picked = selectType({ scene: inputs.scene, meta, state, inputs });
                if (picked.conflict) return { state, judged: { conflict: picked.conflict } };
                const packageId = meta.packageId ?? state.packageId;
                if (meta.packageId !== undefined && meta.packageId !== state.packageId) {
                    return { state, judged: { conflict: `the scene template names package ${meta.packageId} and the detail ${state.packageId}: the negotiation is created on a package, and the platform's two answers disagree about which` } };
                }
                let reasons = null;
                if (sc.reason) {
                    const body = negotiateReasonsBody({ returns_id: id, package_id: packageId }, { returnType: picked.negotiateReturnsType, cargoStatus: picked.cargoStatus });
                    reasons = negotiateReasonsOf((await read(NEGOTIATION_PATHS.negotiateReasons, { method: 'POST', body })).data);
                }
                let statuses = null;
                if (sc.form === 'status') statuses = statusList((await read(SERVICE_PATHS.statuses, { method: 'POST', body: {} })).data);
                let timeoutModule = false;
                if (state.returnType !== 2) {
                    const keys = GATE_KEYS.negotiation;
                    const g = gatesOf((await read(GATE_PATH, { method: 'POST', body: gateBody(keys) })).data, keys);
                    if (g.enabled[keys[0]] === null) {
                        throw changed(`after-sales order ${id}: the gray switch ${keys[0]} is not named in the platform's answer; the page decides on it whether the body carries the 协商超时自动拒绝 module's payload, and "not named" is not "off"`);
                    }
                    timeoutModule = g.enabled[keys[0]] === true;
                }
                let addressRows = null;
                if (sc.address) {
                    const answer = (await read(ADDRESS_PATH, { query: addressQuery(id) })).data;
                    addressesOf(answer);       // strict: a row with a missing part, a full page, a duplicate is a changed answer
                    addressRows = answer;
                }
                const built = buildNegotiation({
                    scene: inputs.scene, meta, governmentPromotionType: tpl.governmentPromotionType, state, inputs, update: inputs.update, reasons, statuses, timeoutModule, addressRows,
                });
                if (built.conflict) return { state, judged: { conflict: built.conflict, info: built.info } };
                if (built.atDesired) return { state, judged: { atDesired: true, info: built.info } };
                tg.request = req(site, negotiatePath(inputs.update), { body: built.wire });
                tg.requested = built.requested;
                tg.unverifiable = built.unverifiable;
                ctx.note(`[CONFIRM] ${id}: ${inputs.update ? 'change' : 'make'} the offer of scene ${inputs.scene} (${sc.name})${built.info.refund?.yuan !== undefined && built.info.refund.yuan !== null ? ` — refund ${Number(built.info.refund.yuan).toFixed(2)} 元 (${built.info.refund.source})` : ''}`
                    + `${built.info.delay ? ` — ${built.info.delay.days} days` : ''} — the buyer is told at once and this cannot be taken back`);
                return { state, judged: { built, info: built.info } };
            },
            atDesired: (tg, before) => before.judged.atDesired === true,
            conflict: (tg, before) => (before.judged.conflict === undefined ? null : before.judged.conflict),
            refusal: (tg, answer) => refusalOf(answer.data),
            failure: (tg, answer) => dialogFailure(answer),
            readAfter: async (tg, answer, before) => {
                const { state } = await readDetail(read, id);
                return { id, observed: observedAfter(state), state, info: { card: describeCard(state), scene: before.judged.info } };
            },
            sideEffects: (tg, before, after) => movedUnasked(before.state, after.state),
            report: (tg, before, after) => ({ scene: inputs.scene, offer: after.info.card, status: { before: before.state.status, after: after.state.status } }),
        }),
    });
    if (opts.raw) {
        rawWarning(ctx, 'the seller\'s own return-address record (contact name, phone, address and the seller\'s id) in the request the result shows');
        return { ...out, sensitive: true };
    }
    return withhold(out, ['returns_address'], withheld);
}
