// `crowd-old-customer`: edit ONE tier of the official 老客 tiers — the 「编辑老客」 page of 人群运营, one tier at a time (src/ark/crowd-old-customer.mjs).
//
// Write, shop setting (CONFIG): it rewrites the definition of an OFFICIAL crowd in place, and what is bound to that crowd — a coupon — follows ("人群编辑后，对绑定的优惠券也生效，但不影响已领券的
// 消费者政策核销，只影响后续领券用户"). The page posts all five tiers at once with no rollback; this sends only the named tier's request and reads all five before and after.
// Preview unless --execute. With --execute the official list (the page's first page of 12) is read and NOTHING is sent unless the five rows read as the page reads them — five tiers of one
// calculation cycle, each with `ableEdit` true, an `overrideCrowdId` and a rule 历史支付金额 > min [<= max] — and the five tiers with this change pass the page's own rules (every lower bound
// filled, every upper bound but the last's, lower < upper, the tiers climbing). A tier that already has this range is NO_CHANGE_NEEDED. Then ONE request, never retried, then the list
// is read again and must show the tier with this cycle, range and sentence, the other four unchanged.
//
// On the account this was written against (2026-10-13) the official list is the five 用户资产 types, which are not tiers (no ableEdit, no overrideCrowdId): a run there is STATE_CONFLICT
// with nothing sent. The write path itself has never run against a real tier row.

import { usageError } from '../errors.mjs';
import { CIRCLE_APP, PATHS, crowdsQuery } from '../ark/users.mjs';
import { CROWD_WRITE_PATH } from '../ark/crowd-write.mjs';
import {
    CYCLE_KEYS, DIALOG, TIER_COUNT, TIER_NAMES, checkAmount, checkCycle, checkTier, cycleLabel, describeTier, judgeOldCustomer, observedAfter, overrideBody, readOfficialRows, requestedAfter,
} from '../ark/crowd-old-customer.mjs';
import { DEFAULT_SITE, getSite } from '../sites.mjs';
import { PAGE_OPTIONS, WRITE_OPTIONS, WRITE_PAGE_HELP, req } from './named.mjs';
import { runWriteCommand } from './write-run.mjs';

/** The registered write this command is (src/write-guard.mjs). */
export const WRITE_IDS = Object.freeze(['users.crowd.override_tier']);

export const options = { ...PAGE_OPTIONS, ...WRITE_OPTIONS, tier: { type: 'string' }, min: { type: 'string' }, max: { type: 'string' }, cycle: { type: 'string' }, execute: { type: 'boolean' } };

export const help = `xhs crowd-old-customer — edit ONE tier of the official 老客 tiers, as the 编辑老客 page does (preview unless --execute)

  --tier <n>      which tier: 1 to 5 (档位一 … 档位五, in the order the page lists them) (required)
  --min <元>      the tier's lower bound: 历史支付金额 in WHOLE 元, 0 or more (required)
  --max <元>      the tier's upper bound, whole 元 above --min (tiers 1 to 4; the last tier has none: "以上")
  --cycle <c>     optional: the calculation cycle you expect the tiers to be over (${CYCLE_KEYS.join(' | ')} = 近30天 近90天 近180天 近365天 历史所有); a different one is STATE_CONFLICT —
                  this command cannot change the cycle (the page changes all five tiers' cycle at once)
  --execute       read the official list, send ONE request for this tier, read the list back
${WRITE_PAGE_HELP}
Amounts are whole 元 as typed (the page's input has precision 0; nothing is multiplied on the wire). The request is the page's: baseCondition {relation: "and", children: [{k: cycle, v: min,
o: "GREATER"}, {k: cycle, v: max, o: "LESS_EQUAL"}]} as JSON text, overrideCrowdId of the tier's row, custom true, name 老客, crowdDesc "历史支付金额 min~max 元的用户" (the last tier:
"历史支付金额 min 元及以上的用户"). This is a SHOP SETTING with reach: it rewrites an official crowd in place and whatever is bound to it — a coupon — follows (the page: 人群编辑后，对绑定的优惠券也生效，
但不影响已领券的消费者政策核销，只影响后续领券用户). The page has no way back but typing the old range again; the undo hint carries the range read just before.
Nothing is sent unless the five official rows read as the page reads them (ableEdit true, an overrideCrowdId, a rule of the page's shape, one cycle) and the five tiers with this change pass
the page's rules (a lower bound for every tier, an upper bound for every tier but the last, lower < upper, each tier's upper bound not above the next tier's lower bound). An account whose official list
is the five 用户资产 types (了解 兴趣 新客 老客 亲密) has no such tiers: STATE_CONFLICT, nothing sent.
NOT covered by the standing authorization for test objects (CLAUDE.md): it rewrites an existing official crowd and what is bound to it, so every real run needs its own written agreement.
Exit codes: 0 preview / VERIFIED / NO_CHANGE, 1 anything less (read the row's outcome too), 2 usage or refused before sending, 77 login.
`;

export async function run(opts, ctx) {
    const tier = checkTier(opts.tier);
    if (opts.min === undefined) throw usageError('--min is required (the tier\'s lower bound, whole 元)');
    const min = checkAmount(opts.min, 'min');
    let max = null;
    if (tier === TIER_COUNT) {
        if (opts.max !== undefined) throw usageError('the last tier (5) has no upper bound — the page shows it as 以上: give --min only');
    } else {
        if (opts.max === undefined) throw usageError(`tier ${tier} needs --max as well: every tier but the last has both bounds (最高档位右区间可不输入（其余档位左右区间都必须填写内容）)`);
        max = checkAmount(opts.max, 'max');
        if (min >= max) throw usageError('--min must be below --max (the page: 金额下限需小于金额上限)');
    }
    const cycle = opts.cycle === undefined ? undefined : checkCycle(opts.cycle);
    const site = getSite(opts.site ?? DEFAULT_SITE);
    const name = TIER_NAMES[tier - 1];

    // The preview cannot know the tier row's overrideCrowdId nor (without --cycle) the cycle: both are read at --execute and shown here as what they are.
    const requestFor = ({ cycleCode, overrideCrowdId }) => req(site, CROWD_WRITE_PATH, { body: overrideBody({ cycle: cycleCode, min, max, overrideCrowdId }) });
    const target = {
        kind: 'crowd-tier', id: `tier ${tier}`,
        request: requestFor({ cycleCode: cycle ?? '<calculation cycle: read at --execute>', overrideCrowdId: `<overrideCrowdId of ${name}: read at --execute>` }),
        requested: {}, unverifiable: [],
    };
    const undo = (tg, after, before) => (before?.target
        ? `xhs crowd-old-customer --tier ${tier} --min ${before.target.min}${tier === TIER_COUNT ? '' : ` --max ${before.target.max}`} --execute   (puts the range read just before back)`
        : null);

    return runWriteCommand(opts, ctx, {
        site, write: WRITE_IDS[0], app: CIRCLE_APP, targets: [target],
        header: {
            object: 'crowd-old-customer', tier, tierName: name, minYuan: min, maxYuan: max, ...(cycle !== undefined ? { cycle: cycleLabel(cycle) } : {}), description: describeTier(min, max),
            units: { minYuan: '元 (whole 元 of 历史支付金额, as typed; nothing is ×100 on the wire)', maxYuan: max === null ? 'none: the last tier is 以上' : '元 (whole 元, above minYuan)' },
            reaches: 'an OFFICIAL crowd is rewritten in place and whatever is bound to it (a coupon) follows, for users who claim later; an already claimed coupon is not touched',
            dialog: DIALOG,
        },
        announce: `the official crowd list read (page 1 of 12, as the 编辑老客 page), one POST crm/crowd for ${name}, the official list read again`,
        previewNote: 'nothing was read or sent; the tier row\'s overrideCrowdId (and the cycle, without --cycle) are read at --execute, which sends only when the five official rows read as tiers '
            + 'and the five tiers with this change pass the page\'s rules',
        undo,
        recheck: () => 'xhs crowds --tab recommended   (the official crowds\' rules and sentences as the platform has them now) — read before sending anything again',
        settle: { attempts: 3, delayMs: 2000 },
        hooks: ({ read }) => {
            const readList = async () => readOfficialRows((await read(PATHS.crowds, { query: crowdsQuery({ custom: false, page: 1, size: 12 }) })).data);
            return {
                readBefore: async (tg) => {
                    const list = await readList();
                    const judged = judgeOldCustomer({ list, tier, min, max, cycle });
                    if (judged.target) {
                        tg.id = String(judged.target.overrideCrowdId);
                        tg.request = requestFor({ cycleCode: judged.target.cycle, overrideCrowdId: judged.target.overrideCrowdId });      // the id as the row has it
                        tg.requested = requestedAfter({ cycle: judged.target.cycle, min, max });
                    }
                    return { list, model: judged.model ?? null, target: judged.target ?? null, judged };
                },
                atDesired: (tg, before) => Boolean(before.judged.atDesired),
                conflict: (tg, before) => before.judged.conflict ?? null,
                readAfter: async (tg, answer, before) => observedAfter({ after: await readList(), target: before.target, before: before.model }),
                sideEffects: (tg, before, after) => after.moved ?? [],
                report: (tg, before, after) => ({
                    [name]: {
                        before: { min: before.target.min, max: before.target.max },
                        after: after.observed.min !== undefined ? { min: after.observed.min, max: after.observed.max } : null,
                    },
                    cycle: cycleLabel(before.target.cycle),
                }),
            };
        },
    });
}
