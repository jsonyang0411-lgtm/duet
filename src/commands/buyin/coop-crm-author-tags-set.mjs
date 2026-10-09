// `buyin coop-crm-author-tags-set`: SET the tags of ONE creator of the shop's 达人库 — the row's 编辑标签 (WRITE: a preview unless --execute). Function BY-12.02 (the tag half, single creator).
//
// The page function: 我的达人库 (/dashboard/daren-manager/list), the tags cell of a creator's row › the edit icon, tick tags (at most 20; the ones the creator has are ticked to begin with), 确定;
// the platform function is BatchUpdatePairs (POST /alliance_crm_api/pc/pair/batch_update, JSON { pair_ids: [the pair], tags: [whole tag rows], is_cover_tag: true, is_cover_follower: false }).
// What changes on the platform: the creator's tags are REPLACED by exactly the ticked ones (a tag left unticked is taken off; none ticked clears them all); its follower is not touched. It is not
// the batch 批量添加标签 (that one only ADDS: coop-crm-author-tags-add). ONE creator a run, like the page's row editor. It can be set back with this same command (the result's restore is an
// agreement for it). The request, the answer, the read-back and the page's rules: see coop-crm-author-common.mjs and coop-crm-author-tags-common.mjs (evidence grade B, from the page's own code).
//
// Availability, by level: preview — verified OFFLINE through main() with this module injected (registering it in src/cli.mjs, a shared file, is the main agent's job: see the handoff); execution path —
// implemented and verified OFFLINE against a fake platform that answers only shapes the page's code or the capture shows; real execution NOT authorized; never executed on a real account; the write
// was never captured, and neither was a library row that carries a tag (the shop had no tags).

import {
    AGREEMENT_HELP, AGREEMENT_OPTIONS, OUTCOME_HELP, TRANSPORT_NOTE, TRANSPORT_OPTIONS, WRITE_HELP, WRITE_OPTIONS, WRITE_TRANSPORT_HELP,
} from './coop-common.mjs';
import { MAX_TAGS, PAGING_HELP, PAGING_OPTIONS } from './coop-crm-author-common.mjs';
import { runTags } from './coop-crm-author-tags-common.mjs';

export const options = { id: { type: 'string' }, tag: { type: 'string' }, from: { type: 'string' }, ...AGREEMENT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, ...PAGING_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy buyin coop-crm-author-tags-set — SET (replace) the tags of ONE creator of the shop's 达人库, 编辑标签 (WRITE: a preview unless --execute)

  --id <pair id>       the creator (pair_id, as "buyin crm-authors" lists it): ONE creator a run, like the page's row editor
  --tag <tag ids>      the creator's tags after the write, comma-separated ids as "buyin crm-tags" lists them: at most ${MAX_TAGS} (the editor's own limit), or "none" to clear them all
  --from <ids>         the tags you approved as the creator's current ones (a comma-separated set, or "none"): a creator that no longer reads it is not written
${AGREEMENT_HELP}  (one target: "to" is the set of tags after the write, or "none"; "from" the approved current set)
${PAGING_HELP}
${WRITE_HELP}${WRITE_TRANSPORT_HELP}  --no-open            do not open a background tab when no 百应 tab is open
  --out <file>         write the JSON result to a file

Page function: the row's 编辑标签 of 我的达人库 (one creator; the tag editor with the creator's tags ticked); platform function BatchUpdatePairs with is_cover_tag true. What it changes: the
creator's tags are REPLACED by exactly the ones given (unticked ones are taken off; "none" clears them); its follower is not touched. The request carries the whole tag rows as the tag list
gives them; a tag id that is not one of the shop's tags is blocked. A creator that already reads the requested set needs no change; a pair that is not in the list is "not found" and nothing is
sent for it. The read-back checks that the creator's tags read exactly as requested and that its followers, cooperation status and remark flag are unchanged. Set it back with this command from
the result's restore. For adding tags to several creators without touching what they have, use coop-crm-author-tags-add.
Not verified: the write's real answer, and how a library row with tags looks (tags: the page's reading is used, no captured row has one), and that the list shows the tags straight away.
${TRANSPORT_NOTE}
${OUTCOME_HELP}`;

export const run = (opts, ctx) => runTags('set', opts, ctx);
