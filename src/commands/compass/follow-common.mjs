// What `compass follow-product` and `compass unfollow-product` share: one product per run, the read the write stands on (the 商品列表
// searched by the product id: product-tracking.mjs), the write plan and the result. The two commands are the two directions of ONE
// control of the page — the star in the 关注商品 column of 商品列表 (CP-06.W01 / CP-06.W02) — and each one's restore is the other:
// a run's `restore` list, `{ targetId, to, from }`, is exactly the written agreement the other command takes.
//
// Availability of both commands (kept in step with their own headers): (1) registration-ready and previewable; (2) the execution path
// (identity precheck, one send, per-target verdict, independent read-back) is verified OFFLINE against a stand-in platform that answers
// only in the shapes the page's code shows; (3) real execution authorized: no; (4) really executed and independently read back: no.
// Evidence grade of the request: B (built from the page's own front-end code, cited in each command's header); no write was ever seen
// on the wire (grade A: none).

import { usageError } from '../../errors.mjs';
import { beijingDate } from '../../read.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_OPTIONS } from '../../transports.mjs';
import {
    AGREEMENT_OPTIONS, WRITE_OPTIONS, finishWrite, identityAdvice, makeWriteTransport, mapLimit, parseIdList, readAgreement,
} from '../../write-command.mjs';
import { runWritePlan, sendWrite, writeAttempts } from '../../write-plan.mjs';
import { last7Days, nowOf } from './market-common.mjs';
import { FOLLOW_STATES, readProductTracking } from './product-tracking.mjs';
import { compassWriteRequest, parseSuccessFlag } from './write-common.mjs';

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
        const window = last7Days(beijingDate(0, nowOf(ctx)));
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
                read: { what: '商品列表 searched by the product id (is_tracked_value)', window: { dateType: window.dateType, begin: window.begin, end: window.end } },
                wayBack: `dy compass ${spec.otherCommand} --agreement <file> with { "targets": [ { "id": "<the product id>", "to": "${spec.other}", "from": "${spec.want}" } ] } — the restore entry of this run, as an agreement`,
            },
        });
    } finally {
        t.close();
    }
}
