// `trial-notes`: the notes a 全域推广 campaign would be created with, and the r2MaterialSetting built from them.
// Read only.
//
// The 全域推广 page asks note/query_recommend_note for the selected SPUs and turns the answer into
// r2MaterialSetting (src/ad/r2.mjs materialSettingFromNotes). Whether the page uses the recommendations at all
// depends on three whitelists of the account, read here with common/whitelist/userid like the page does.
// The result's "materialSetting" is what `trial-create --material-setting-file` takes.

import { usageError } from '../errors.mjs';
import { materialSettingFromNotes, recommendNotesBody } from '../ad/r2.mjs';
import { readPlatform } from '../platform.mjs';
import { PAGE_HELP, PAGE_OPTIONS, listOption, req, withPage } from './named.mjs';

export const options = {
    ...PAGE_OPTIONS,
    promote: { type: 'string' },
    'spu-id': { type: 'list' },
    'live-user-id': { type: 'string' },
    'exclude-note-id': { type: 'list' },
};

export const help = `xhs trial-notes — recommended notes for a 全域推广 create, and the r2MaterialSetting (read only, 2 requests)

  --promote <p>             goods (default) | live
  --spu-id <id>             SPU; repeatable or comma-separated (goods: required)
  --live-user-id <id>       live: the live room's user id
  --exclude-note-id <id>    note to leave out; repeatable
${PAGE_HELP}
Write "materialSetting" to a file (--out, then take the field) for trial-create --material-setting-file.
`;

export const WHITELISTS = Object.freeze(['arkad_r2_ube', 'arkad_r2_subtask_promotion_func_whitelist', 'arkad_r2_support_close_promotion_whitelist']);

/** Whether the page would use the recommended notes (computed Y, variable v). Pure; exported for tests. */
export function usesRecommended(wl, promotionTargetMode = 1) {
    const subtask = Boolean(wl.arkad_r2_subtask_promotion_func_whitelist) && Boolean(wl.arkad_r2_support_close_promotion_whitelist);
    return !wl.arkad_r2_ube && (!subtask || promotionTargetMode === 1);
}

/**
 * The two reads a 全域推广 create is built from — the account's whitelists and the recommended notes of the SPUs — and the r2MaterialSetting made of them. One implementation:
 * `trial-notes` shows it, `trial-create --auto-notes` sends with it.
 */
export async function readMaterialSetting({ t, site, timeoutMs, promote, spuIds, liveUserId, excludeNoteIds = [] }) {
    const wl = (await readPlatform(t, req(site, 'ad:/common/whitelist/userid', { body: { checkNameList: [...WHITELISTS] } }), { timeoutMs })).data ?? {};
    const request = recommendNotesBody({ promote, spuIds, liveUserId, excludeNoteIds });
    const answer = (await readPlatform(t, req(site, 'ad:/note/query_recommend_note', { body: request }), { timeoutMs })).data ?? {};
    const notes = Array.isArray(answer.notes) ? answer.notes : [];
    const useRecommended = usesRecommended(wl);
    const materialSetting = materialSettingFromNotes({ promote, spuIds, notes, excludeNoteIds, useRecommended });
    return { wl, request, answer, notes, useRecommended, materialSetting };
}

export async function run(opts, ctx) {
    const promote = opts.promote ?? 'goods';
    if (!['goods', 'live'].includes(promote)) throw usageError('--promote must be goods or live');
    const spuIds = listOption(opts['spu-id']);
    if (promote === 'goods' && spuIds.length === 0) throw usageError('商品推广 needs at least one --spu-id');
    if (promote === 'live' && !opts['live-user-id']) throw usageError('--promote live needs --live-user-id');
    const excludeNoteIds = listOption(opts['exclude-note-id']);
    ctx.note('reading 2 requests from 乘风 (read only)');
    return withPage(opts, ctx, async ({ site, t, timeoutMs }) => {
        const { wl, request, answer, notes, useRecommended, materialSetting } = await readMaterialSetting({ t, site, timeoutMs, promote, spuIds, liveUserId: opts['live-user-id'], excludeNoteIds });
        const empty = materialSetting.filter((e) => e.noteSetting.length === 0).map((e) => e.ecomBizSpuId ?? '(live)');
        if (empty.length) ctx.note(`no recommended note for: ${empty.join(', ')} (the page warns about this before creating)`);
        return {
            result: {
                site: site.id, promote, spuIds, whitelists: WHITELISTS.reduce((o, k) => ({ ...o, [k]: Boolean(wl[k]) }), {}), useRecommended,
                request,
                notes: notes.map((n) => ({ noteId: n.noteId, noteType: n.noteType, noteSourceType: n.noteSourceType, recoSpuIds: n.recoSpuIds ?? [] })),
                answerKeys: Object.keys(answer).sort(),
                materialSetting,
            },
        };
    });
}
