// 乘风 · 批量暂停计划 (the 推广管理 batch bar's 「暂停」): what a run takes as input, how one campaign is judged from its list row, and the request of a batch.
// Pure — no browser, no network.
//
// The batch bar sends the SAME endpoint as the row switch (campaign/update/status) with every selected campaign in `campaignIds` (spec ads-edit.md §3.17; page code
// CampaignBatchActions idx@2052976 / @2053956, ads-cf index.97c05c49.js). Like the other batch requests the page reads no per-campaign verdict from the answer, so a run here reads every
// campaign back on its own (src/write-batch.mjs); the list row's campaignEnable is both what a campaign is judged on and what it is read back as.
//
// Only pausing is built in the batch form: resume starts spending again (the page puts account, authorisation and agreement gates in front of it) and delete cannot be undone — both stay
// one request per campaign in src/commands/campaign-status.mjs, each read first and read back.

import { usageError } from '../errors.mjs';
import { CAMPAIGN_FILTER_STATE, statusBody } from './campaigns.mjs';
import { readListRow } from './campaign-edit.mjs';
import { batchId, splitIds, uniqueTargets } from './campaign-batch.mjs';

/** The registered batch write (src/write-guard.mjs): the same endpoint as ad.campaign.status, a list of up to BATCH_MAX campaigns, actionType 2 only. */
export const PAUSE_BATCH_WRITE = 'ad.campaign.pause.batch_set';

/**
 * `--action pause --campaign-id <ids>`: the action must be given and must be pause; the other two actions say why they are not built here. Duplicate ids are refused (one campaign, one entry).
 * @returns {{ action: 'pause', targets: { id: number }[] }}
 */
export function readPauseInput(opts) {
    const action = opts.action;
    if (action === undefined) throw usageError('--action is required: pause (the only action built in the batch form)');
    if (action !== 'pause') {
        const why = action === 'resume' ? 'resuming starts spending again' : action === 'delete' ? 'deleting cannot be undone' : null;
        if (why === null) throw usageError(`--action must be pause (got ${JSON.stringify(action)})`);
        throw usageError(`--action ${action} is not built in the batch form (${why}): use "xhs campaign-status --action ${action}" — one request per campaign, each read first and read back`);
    }
    const ids = splitIds(opts['campaign-id']);
    if (ids.length === 0) throw usageError('--campaign-id is required: the campaigns\' ids, digits only, repeatable or comma-separated');
    return { action: 'pause', targets: uniqueTargets(ids.map((id) => ({ id: batchId(id, '--campaign-id') }))) };
}

/**
 * The list row of a campaign as a PAUSE reads it: strict on campaignId, campaignEnable and campaignFilterState only. The edit's reader (readListRow) is also strict on the budget and bid columns its
 * plans use; a running campaign whose row has an odd budget must still be paused in a hurry, and the single "campaign-status" reads only the switch as well. Same shape, same stray / repeated-row rules.
 */
export function readPauseRow(rows, id) {
    return readListRow(Array.isArray(rows)
        ? rows.map((r) => (r !== null && typeof r === 'object' && !Array.isArray(r) ? { campaignId: r.campaignId, campaignEnable: r.campaignEnable, campaignFilterState: r.campaignFilterState } : r))
        : rows, id);
}

/** The request body of one batch: actionType 2 and the campaigns' ids, in order. */
export function pauseBody(ids) {
    return statusBody('pause', ids);
}

/**
 * What a list row says about pausing one campaign (the row the strict reader src/ad/campaign-edit.mjs readListRow made, or its `found: false`):
 *   not in the default list / deleted / campaignEnable not readable → a conflict (nothing is sent: the state is not known or not for this write);
 *   campaignEnable 0 → already paused (nothing is sent); else a change whose entry is the campaign's id and whose read-back is campaignEnable 0.
 */
export function judgePause(id, listed) {
    if (!listed.found) return { conflict: `campaign ${id} is not in the list of 所有未删除状态 (the wrong --kind, a deleted campaign, or no such campaign): nothing is paused` };
    const row = listed.row;
    if (row.filterState === CAMPAIGN_FILTER_STATE['已删除']) return { conflict: `campaign ${id} is 已删除 (campaignFilterState 9): a deleted campaign is not paused` };
    if (row.enabled === null) return { conflict: `campaign ${id}: the list row has no readable campaignEnable, so whether it is running is not known` };
    if (row.enabled === 0) return { atDesired: true };
    return {
        change: {
            entry: id, requested: { campaignEnable: 0 },
            notes: ['pausing a campaign also pauses all of its units (the page\'s own words); the campaign can be resumed with "xhs campaign-status --action resume", which starts spending again'],
        },
    };
}
