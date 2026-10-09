// `buyin plan-targeting-list`: the shop's 定向计划 (the orientation-plan page, /dashboard/activity/orientation-plan; function BY-03), one row per plan, WITHOUT the creators — the ids and states
// that `plan-targeting-stop`, `plan-targeting-resume`, `plan-targeting-delete` and `plan-targeting-end-time` take (read only).
//
// The request is the page's own default list request (captured 2026-09-28, the answer EMPTY; the wave-2 read `targeting-plans` copies it), read the way the writes read it — plan-lists.mjs has the
// request, the answer contract, the flattening of a product's plans and the citations of the page's code; plan-list-command.mjs says what the rows are and what is not known (every field of a row:
// no non-empty list was ever captured). A targeting plan's commission is one number (percent); `newCosRatio` is the commission that is waiting to apply (-1: none).

import { planListCommand } from './plan-list-command.mjs';
import { TARGETING_LIST } from './plan-lists.mjs';

export const { options, help, run } = planListCommand({
    kind: TARGETING_LIST, command: 'plan-targeting-list', title: '定向计划', writes: 'plan-targeting-* writes',
    rowNote: 'cosRatio (the commission in %) and newCosRatio (the commission waiting to apply, -1 when none)',
});
