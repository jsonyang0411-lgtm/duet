// `buyin coop-crm-author-tags-add`: ADD tags to creators of the shop's 达人库 — the table's 批量添加标签 (WRITE: a preview unless --execute). Function BY-12.02 (the tag half, batch).
//
// The page function: 我的达人库 (/dashboard/daren-manager/list), select rows › 批量添加标签, tick tags (at most 20), 确定; the platform function is BatchUpdatePairs (POST
// /alliance_crm_api/pc/pair/batch_update, JSON { pair_ids, tags: [whole tag rows], is_cover_tag: false, is_cover_follower: false }). What changes on the platform: the ticked tags are ADDED to
// every selected creator; the tags a creator already has stay, and its follower is not touched. It is not the single-creator 编辑标签 (that one REPLACES a creator's tags: see
// coop-crm-author-tags-set) and it does not create tags (coop-crm-tag-create) or rename them. This tool cannot take the added tags off in one step — the page has no batch removal of a tag from
// creators — so the result's restore is empty on purpose and its `previous` holds each creator's tags before, for `coop-crm-author-tags-set` (one creator a run). The request, the answer, the
// read-back and the page's rules: see coop-crm-author-common.mjs and coop-crm-author-tags-common.mjs (evidence grade B, from the page's own code).
//
// Availability, by level: preview — verified OFFLINE through main() with this module injected (registering it in src/cli.mjs, a shared file, is the main agent's job: see the handoff); execution path —
// implemented and verified OFFLINE against a fake platform that answers only shapes the page's code or the capture shows; real execution NOT authorized; never executed on a real account; the write
// was never captured, and neither was a library row that carries a tag (the shop had no tags).

import {
    AGREEMENT_HELP, AGREEMENT_OPTIONS, OUTCOME_HELP, TRANSPORT_NOTE, TRANSPORT_OPTIONS, WRITE_HELP, WRITE_OPTIONS, WRITE_TRANSPORT_HELP,
} from './coop-common.mjs';
import { MAX_TAGS, MAX_TARGETS, PAGING_HELP, PAGING_OPTIONS } from './coop-crm-author-common.mjs';
import { runTags } from './coop-crm-author-tags-common.mjs';

export const options = { id: { type: 'string' }, tag: { type: 'string' }, from: { type: 'string' }, ...AGREEMENT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, ...PAGING_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy buyin coop-crm-author-tags-add — ADD tags to creators of the shop's 达人库, 批量添加标签 (WRITE: a preview unless --execute)

  --id <pair ids>      the creators (pair_id, as "buyin crm-authors" lists them), at most ${MAX_TARGETS}
  --tag <tag ids>      the tags to add, comma-separated ids as "buyin crm-tags" lists them: at least one, at most ${MAX_TAGS} (the editor's own limit)
  --from <ids>         the tags you approved for every creator given with --id (a comma-separated set, or "none"): a creator that no longer reads it is not written
${AGREEMENT_HELP}  ("to" is the set of tags to add, the same for every creator of one run; "from" the approved current set)
${PAGING_HELP}
${WRITE_HELP}${WRITE_TRANSPORT_HELP}  --no-open            do not open a background tab when no 百应 tab is open
  --out <file>         write the JSON result to a file

Page function: 批量添加标签 of 我的达人库 (the selected rows, one tag editor); platform function BatchUpdatePairs with is_cover_tag false. What it changes: the tags are ADDED to every creator given;
the tags a creator has stay, its follower is not touched. The request carries the whole tag rows as the tag list gives them (the preview prints each as its id and name only); a tag id that is not one of the shop's tags is blocked. A creator
that already has every requested tag needs no change; a pair that is not in the list is "not found" and nothing is sent for it. The read-back checks that the creator's tags now include the
requested ones, that every tag it had before is still there (a creator's own tag that is gone afterwards — the platform replaced instead of added, or dropped one — is
CHANGED_WITH_SIDE_EFFECT, never a success) and that its followers, cooperation status and remark flag are unchanged. This tool cannot take tags off in one step (the page has no batch removal): the result's restore is
empty on purpose, "previous" lists each creator's tags before, and coop-crm-author-tags-set sets one creator's tags back. One request carries all the creators given.
Not verified: the write's real answer, and how a library row with tags looks (tags: the page's reading is used, no captured row has one), and that the list shows the tags straight away.
${TRANSPORT_NOTE}
${OUTCOME_HELP}`;

export const run = (opts, ctx) => runTags('add', opts, ctx);
