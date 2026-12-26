// `campaign-edit`: change ONE setting of ONE existing 乘风 campaign — the daily budget, the ROI, the delivery dates, the name, the 新客快投 or the 智能优惠券 — the way the 推广管理 page's edit
// modals do (src/ad/campaign-edit.mjs). One campaign and one field per run, because the page edits each in its own modal and its own request.
//
// Write, money (the name is the exception: the seller's own). Preview unless --execute: the exact request, nothing read, nothing sent. With --execute the campaign is looked up first (its list row
// under --kind, then its detail: r2/ad/detail for a 简单投 plan, GET ad/detail for a 标准投 one, then the page's feature flags the edit's gate reads), and the page's OWN rules are applied to what was
// read: a plan that is not of the kind the page edits this field on, a gate the page does not open for this account, a value outside the page's bounds, a shape nobody has seen →
// STATE_CONFLICT / SCHEMA_MISMATCH and NOTHING is sent; the value the plan already has → NO_CHANGE_NEEDED (a bid change counts toward the 赔付 rule's 出价次数, so an unchanged ROI is never sent).
// Then ONE request, never retried, then the detail is read again (the reads lag the write: they are repeated, the write never) and the fields asked for must be what was asked. A platform that says
// no (a 402 / 403 / -22 "continue?" answer included) is FAILED with its words and the run stops: this tool carries no continue, force or ignore flag and the registry refuses a body that has one.
//
// Run on the real platform for --budget (2026-10-15, one paused plan made by trial-create, 300 → 350 → 300 元, read back as sent: docs/VALIDATION.md F44), for --roi (another paused plan, ROI 4.56 → 4.60
// read back as 460: F45) and for --name, --end and --long-term (paused 标准投 plans made by standard-create: F46, F48). Over direct HTTP (--transport http): --budget, --end, --long-term and --name are accepted (F50) and so is --roi (a paused plan's ROI 4.56 → 4.60, 2026-10-16, F61); the other two are not. The other fields (--new-customer-*, --qcpx) and the new-customer linkage of a bid
// are still the page's own, not seen (a different shape is SCHEMA_MISMATCH, nothing sent).

import { XhsError } from '../errors.mjs';
import { CAMPAIGN_FILTER_STATE, CAMPAIGN_PATHS, DEFAULT_COLUMNS, campaignListBody } from '../ad/campaigns.mjs';
import {
    EDIT_APP, EDIT_PATHS, PATH_OF, WRITE_IDS, checkCampaignId, checkKind, makePlan, movedUnasked, observedFrom, qcpxRefusal, readDetail, readEditOption, readFlags, readFriendly,
    readListRow, reportOf, undoFor,
} from '../ad/campaign-edit.mjs';
import { todayInShanghai } from '../dates.mjs';
import { DEFAULT_SITE, getSite } from '../sites.mjs';
import { PAGE_OPTIONS, WRITE_OPTIONS, WRITE_PAGE_HELP, listField, req } from './named.mjs';
import { writeEntry } from '../write-guard.mjs';
import { runWriteCommand } from './write-run.mjs';

/** The registered writes this command is (src/write-guard.mjs): one per field. */
export { WRITE_IDS };

export const options = {
    ...PAGE_OPTIONS, ...WRITE_OPTIONS,
    'campaign-id': { type: 'string' }, kind: { type: 'string' },
    budget: { type: 'string' }, roi: { type: 'string' }, end: { type: 'string' }, 'long-term': { type: 'boolean' }, name: { type: 'string' },
    'new-customer-roi': { type: 'string' }, 'new-customer': { type: 'string' }, qcpx: { type: 'string' }, execute: { type: 'boolean' },
};

export const help = `xhs campaign-edit — change one setting of one existing 乘风 campaign (preview unless --execute)

  --campaign-id <id>        the campaign ("xhs campaigns" lists them) (required)
  --kind <k>                r2 (简单投 = 全域推广, default) | standard (标准投): where the campaign is looked up and which of the page's edits apply
  Exactly one of:
  --budget <元|unlimited>   the daily budget: 300 to 999999 元 with at most two decimals (sent ×100 as 分: 300 → 30000), or unlimited (不限预算, no cap at all)
  --roi <ROI>               the target ROI, 0.1 to 100 with at most two decimals (sent ×100: 3.5 → 350). A bid change counts toward the 赔付 rule's 出价次数 (the page's words)
                            and cannot be taken back by writing the old ROI. A plan whose 新客快投 is on has its new-customer bid moved with the ROI, as the page sends it
  --end <YYYY-MM-DD>        the last delivery day (not before today); --long-term makes the plan 长期投放 (end 2919-01-01). 标准投 only
  --name <text>             the plan's name, not empty, at most 50 characters. 标准投 only
  --new-customer-roi <ROI>  turn 新客快投 on / change it: the new-customer ROI, which the page's form makes by lowering the plan's ROI a whole percent (10–99; 5 with the
                            personalised-ratio flag); a value no whole percent gives is refused with the nearest ones. 简单投 only
  --new-customer off        turn 新客快投 off. 简单投 only
  --qcpx on|off             智能优惠券 (the platform pays the coupon buyers see). Only when the page offers it to this account (wind_r2_qcpx / chengfeng_qcpx and isFriendlySeller)
  --execute                 look the campaign up, apply the page's rules, send ONE request, read it back
${WRITE_PAGE_HELP}
Units: 元 and ROI on the command line; 分 / ROI × 100 whole numbers on the wire and in the read-back; newCustomerBidRatio is a plain factor (0.8). Source: the page's code; --budget, --roi, --name and --end have been run on a real campaign
(2026-10-15, VALIDATION F44 / F45 / F46: paused plans, 300 → 350 → 300 元, ROI 4.56 → 4.60, a rename and an end date, each read back as sent). Over direct HTTP (--transport http) --budget, --end / --long-term, --name (VALIDATION F50) and --roi (F61) have been run as well; --new-customer-* and --qcpx have not. The undo of a row is the command that writes the old value back (a bid change is the exception, above).
Not built: the batch forms of dates, 新客快投 and 智能优惠券 (budget and ROI of many campaigns is "xhs campaign-batch-edit"); the older bid modal (campaign/update/constraint_value, used when ark_ad_r2_new_customer is off); a 标准投 plan's bid and 新客快投 (they carry 直播快投 / 搜索快投
linkage computed from row fields this tool has never seen); 投放时段; 一键起量; 搜索快投 / 直播快投 ratios; the account-wide day budget; 追投; the whole-plan edit (r2/ad/edit).
Start / pause / delete a plan is "xhs campaign-status". Not reproduced: the page's account-abnormal click gate (the page's, not the platform's: the platform's answer is FAILED) and its
账户成本保障 (GET dimension_upgraded/config) which can disable a bid input — it covers nine constraint types and a 简单投 plan's (83 / 84 / 96 as the create page's roi/suggest sends it) is
none of them: read from the page code, not seen on a plan.
Exit codes: 0 preview / VERIFIED / NO_CHANGE, 1 anything less (read the row's outcome too), 2 usage or refused before sending, 77 login.
`;

const KIND_NAME = { r2: '简单投', standard: '标准投' };

export async function run(opts, ctx) {
    const id = checkCampaignId(opts['campaign-id']);
    const kind = checkKind(opts.kind);
    const today = todayInShanghai(ctx.now ? ctx.now() : new Date());
    const { field, want } = readEditOption(opts, { today });
    const plan = makePlan(field, want, { today });
    const site = getSite(opts.site ?? DEFAULT_SITE);
    const path = PATH_OF[field];
    const staticRefusal = plan.staticRefusal(kind);
    const target = { kind: 'campaign-edit', id: String(id), request: req(site, path, { body: plan.preview(id) }), requested: {}, unverifiable: [] };

    return runWriteCommand(opts, ctx, {
        site, write: plan.write, app: EDIT_APP, targets: [target],
        header: {
            object: 'campaign', kind, campaignId: id, field, ...plan.header, units: plan.units, rules: plan.rules,
            ...(staticRefusal ? { willBeRefused: staticRefusal } : {}),
        },
        announce: `the campaign list row (${KIND_NAME[kind]}), its ${kind === 'r2' ? 'r2/ad/detail' : 'ad/detail'}${plan.gates(kind).flags.length ? ', the page\'s feature flags' : ''}${plan.gates(kind).friendly ? ', user/info' : ''}`
            + ` read, one POST ${path.replace('ad:/', '')}, the detail read again (one campaign, one field)`,
        previewNote: `nothing was read or sent; --execute looks the campaign up, applies the page's rules (listed under rules), sends ONE request and reads the plan back. ${writeEntry(plan.write)?.live ? 'This write has run on a real campaign (docs/VALIDATION.md)' : 'Not yet run on a real campaign'}`,
        undo: (tg, after, before) => (before ? undoFor({ field, kind, id, before: before.state, flags: before.flags }) : null),
        recheck: () => (kind === 'r2'
            ? `xhs campaign --campaign-id ${id}   (the plan's detail: amounts in 分, ROI × 100) — read before sending anything again`
            : `xhs campaigns --kind standard --search ${id} --search-type id   (the plan's row) — read before sending anything again`),
        settle: { attempts: 3, delayMs: 2000 },
        hooks: ({ read }) => {
            const readRow = async () => {
                const body = campaignListBody({ kind, promote: 'all', start: today, end: today, search: String(id), searchType: 'id', columns: DEFAULT_COLUMNS });
                const rows = listField((await read(CAMPAIGN_PATHS.list, { body })).data, 'dataList', 'campaign list');
                const found = readListRow(rows, id);
                // an answer of other campaigns is the id filter not being applied: not "the campaign is gone"
                if (found.stray) throw new XhsError('SCHEMA_MISMATCH', `the list answered other campaigns for id ${id}; the id filter was not applied`);
                return found;
            };
            const readState = async () => readDetail(kind, (kind === 'r2'
                ? await read(CAMPAIGN_PATHS.r2Detail, { body: { campaignId: id } })
                : await read(EDIT_PATHS.standardDetail, { query: { campaignId: String(id) } })).data);
            return {
                readBefore: async (tg) => {
                    if (staticRefusal) return { state: null, judged: { conflict: staticRefusal } };
                    const listed = await readRow();
                    if (!listed.found) {
                        return {
                            state: null,
                            judged: { conflict: `campaign ${id} is not in the ${KIND_NAME[kind]} list of 所有未删除状态 (the wrong --kind, a deleted campaign, or no such campaign): nothing is edited` },
                        };
                    }
                    if (listed.row.filterState === CAMPAIGN_FILTER_STATE['已删除']) {
                        return { state: null, judged: { conflict: `campaign ${id} is 已删除 (campaignFilterState 9): a deleted campaign is not edited` } };
                    }
                    const state = await readState();
                    const gates = plan.gates(kind);
                    const flags = gates.flags.length ? readFlags((await read(EDIT_PATHS.whitelist, { body: { checkNameList: gates.flags, type: 0 } })).data, gates.flags) : {};
                    const friendly = gates.friendly ? readFriendly((await read(EDIT_PATHS.user, {})).data) : undefined;
                    const judged = plan.judge({ kind, id, state, row: listed.row, flags, friendly });
                    if (judged.change) {
                        // the request that is sent is the page's, with what the plan has now (a start date, a linked bid); the numbers it was judged on stay on the row
                        tg.request = req(site, path, { body: judged.change.body });
                        tg.requested = judged.change.requested;
                    }
                    return { state, row: listed.row, flags, friendly, judged };
                },
                atDesired: (tg, before) => Boolean(before.judged.atDesired),
                conflict: (tg, before) => before.judged.conflict,
                // qcpx is the one answer the page reads anything from: data.campaignIdList, the campaigns that were changed
                refusal: (tg, answer) => (field === 'qcpx' ? qcpxRefusal(answer.data, id) : null),
                readAfter: async (tg) => {
                    const state = await readState();
                    return { id: String(id), observed: observedFrom(state.raw, Object.keys(tg.requested)), state };
                },
                sideEffects: (tg, before, after) => movedUnasked(before.state.raw, after.state.raw, before.judged.change.asked),
                report: (tg, before, after) => ({
                    ...reportOf(field, before.state, after.state),
                    ...(before.judged.change?.notes?.length ? { notes: before.judged.change.notes } : {}),
                    ...(before.row.enabled === null ? {} : { campaignEnable: before.row.enabled }),
                }),
            };
        },
    });
}

