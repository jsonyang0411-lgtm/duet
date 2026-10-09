// `buyin sample-free-rule`: set the 免费申样 rules of products — whether creators may apply for a free sample and which creators may (WRITE: a preview unless
// --execute). Function BY-04.23 (the free-sample half).
//
// The page function: 推广管理 (/dashboard/promote-manage) and the exclusive / common plan tables, the 免费申样 switch of a row and its "修改免费申样" drawer; the
// platform function is 商品申样规则保存 (MerchantInfoConfigureSave, POST /apply_sample_pc_api/merchant/configure). What changes on the platform: the product's
// apply_style (免费申样 on / off) and, when it is on, the thresholds a creator must meet to apply (30日销售额, 带货口碑分, 粉丝量, 等级, and how an application that
// suspends the shop's delivery is answered, and whether high-potential creators skip the shop's audit). Applications are answered elsewhere
// (`buyin sample-audit-approve` / `sample-audit-reject`). Nothing is deleted; the previous rules are in `previous` of the result, to write back.
//
// Request and answer: see sample-rules-common.mjs (evidence grade B, from the page's own code). The drawer the request comes from:
// CITE 4465_83e381dea3.js @192421 apply_style:c.YN.NotSupport,sale_30_day:_.w6["3"].value,sell_score:_.Tr["0"].value,fans_num:_.qt["0"].value,level:_.MB["0"].value,default_sus_audit:c.t8.NeedSample,high_potential_kol:c.DD.NoSupport},children:[(0,n.jsxs)("div",{className:u.Z.title,children:[(0,
// The drawer shows the thresholds only when 免费申样 is on, so it returns apply_style alone when it is off and all seven keys (apply_style, sale_30_day,
// sell_score, fans_num, level, default_sus_audit, high_potential_kol) when it is on; the whole row conf is the base either way. This command builds exactly that:
// switching it off writes apply_style 2 over the row's conf; switching it on (or changing a threshold of a product that has it on) writes the seven keys, each
// the value given or the row's own (sell_score, which no row carries, is the form's initial 1 — an unseen reset of what the platform holds, so change() blocks it for a product that has
// 免费申样 on and discloses it for a switch-on). The drawer's 修改 button is disabled where can_apply_style is false (its tip is not_support_apply_info): no change is offered there at all:
// CITE 4465_83e381dea3.js @159846 disabled:!(null==t?void 0:null===(l=t.apply_sample_conf)||void 0===l?void 0:l.can_apply_style),className:"edit-btn-wrapper",children:"\u4FEE\u6539"})})})})]})}},{title:"\u63A8\u5E7F\u72B6\u6001"
//
// Availability, by level: preview — verified OFFLINE through main() with this module injected (registering it in src/cli.mjs, a shared file, is the main agent's job: see the handoff); execution path — implemented and verified OFFLINE against a fake platform that answers only shapes the page's code or a capture shows;
// real execution NOT authorized; never executed on a real object; the read-back (the main table's row, captured) has not been compared with a real write.

import { usageError } from '../../errors.mjs';
import {
    AUDIT_RETURN, APPLY_STYLE, FANS_NUM, FORM_INITIAL, FREE_PREVIOUS_NOTE, LEVEL, MAX_TARGETS, RULES_NOTE, SALE_30_DAY, SELL_SCORE,
    codeOption, onOffOption, runSampleRules,
} from './sample-rules-common.mjs';
import { OUTCOME_HELP, TRANSPORT_NOTE, TRANSPORT_OPTIONS, WRITE_HELP, WRITE_OPTIONS, WRITE_TRANSPORT_HELP, parseIdList } from './coop-common.mjs';

export const options = {
    id: { type: 'string' }, apply: { type: 'string' }, 'sale-30-day': { type: 'string' }, 'sell-score': { type: 'string' }, fans: { type: 'string' },
    level: { type: 'string' }, 'suspend-audit': { type: 'string' }, 'high-potential': { type: 'string' },
    ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

const codesHelp = (codes) => Object.entries(codes).map(([k, w]) => `${k} ${w}`).join(', ');

export const help = `dy buyin sample-free-rule — set the 免费申样 rules of products (WRITE: a preview unless --execute)

  --id <ids>           product ids, as "buyin delivered-products" prints them (productId), at most ${MAX_TARGETS}
  --apply on|off       免费申样 on or off (page function: the 免费申样 switch / 修改免费申样 drawer; platform function MerchantInfoConfigureSave)
  --sale-30-day <c>    近30天销售额 threshold, a code: ${codesHelp(SALE_30_DAY)}
  --sell-score <c>     带货口碑分 threshold: ${codesHelp(SELL_SCORE)}
  --fans <c>           粉丝量 threshold: ${codesHelp(FANS_NUM)}
  --level <c>          达人等级 threshold: ${codesHelp(LEVEL)}
  --suspend-audit <c>  how a creator's request to suspend fulfilment (达人申请中止履约) is answered (default_sus_audit): ${codesHelp(AUDIT_RETURN)}
  --high-potential on|off   creators with a high fulfilment rate and level ≥ LV3 may apply without the shop's audit
${WRITE_HELP}${WRITE_TRANSPORT_HELP}  --no-open            do not open a background tab when no 百应 tab is open
  --out <file>         write the JSON result to a file

What it changes: the product's 免费申样 switch (apply_style) and, when it is on, the thresholds above — nothing else, nothing is deleted. Give at least one
of the rule options. The thresholds only apply while 免费申样 is on: with --apply off they are refused, and without --apply they are written only for products
that have it on already (a product that has it off is blocked, not switched on). A threshold you do not give keeps the product's own value — except 带货口碑分
(sell_score), which no row carries: the platform's value for it cannot be read, so a write that sends the seven keys for a product that has 免费申样 on is blocked until you
give --sell-score (else it would reset it to 不限 unseen), and switching 免费申样 on says that it sends 1 (不限) for it, as the page's drawer does; a value you give is sent but
the row cannot show it, so that write stays ACCEPTED_UNVERIFIED. The product must be listed in the 推广管理 main table (a product with no promotion has no row, so it is
"not found" and nothing is sent). The platform's own rules apply on top: a cross-border product cannot have 免费申样 switched on, and where can_apply_style is false the page
disables the whole 修改免费申样 drawer, so no change is offered (both blocked here, as the page blocks them; a request that would change nothing is NO_CHANGE_NEEDED).
The previous rules of every product are in "previous" of the result: this write cannot be written back with one value, so run it again with them — except 带货口碑分 (sell_score), which no
row carries: it is not in "previous", so a write-back of a product that had 免费申样 on must state --sell-score itself, and the value the platform held before cannot be recovered.
${RULES_NOTE}
${TRANSPORT_NOTE}
${OUTCOME_HELP}`;

export async function run(opts, ctx) {
    // --- usage checks: everything is decided before any transport exists ---
    const ids = parseIdList(opts.id ?? '', { name: 'id', max: MAX_TARGETS });
    const apply = onOffOption(opts, 'apply', [APPLY_STYLE.Free, APPLY_STYLE.NotSupport]);
    const given = {
        sale_30_day: codeOption(opts, 'sale-30-day', SALE_30_DAY),
        sell_score: codeOption(opts, 'sell-score', SELL_SCORE),
        fans_num: codeOption(opts, 'fans', FANS_NUM),
        level: codeOption(opts, 'level', LEVEL),
        default_sus_audit: codeOption(opts, 'suspend-audit', AUDIT_RETURN),
        high_potential_kol: onOffOption(opts, 'high-potential', [1, 0]),
    };
    const thresholds = Object.entries(given).filter(([, v]) => v !== undefined);
    if (apply === undefined && thresholds.length === 0) throw usageError('give at least one rule: --apply, or a threshold (--sale-30-day, --sell-score, --fans, --level, --suspend-audit, --high-potential)');
    if (apply === APPLY_STYLE.NotSupport && thresholds.length > 0) throw usageError('the thresholds apply only while 免费申样 is on: use them with --apply on (or without --apply), not with --apply off');
    const requestedFields = [...(apply === undefined ? [] : ['apply_style']), ...thresholds.map(([k]) => k)];

    function change(state) {
        const blocked = [];
        const said = [];
        const effective = apply ?? state.apply_style;
        const conf = { ...state.conf };
        if (effective === APPLY_STYLE.Free) {
            if (apply === APPLY_STYLE.Free && state.apply_style !== APPLY_STYLE.Free && state.is_cross_border) {
                blocked.push('a cross-border product cannot have 免费申样 switched on (the page: 当前商品为跨境商品，不支持设置免费申样)');
            }
            Object.assign(conf, {
                apply_style: APPLY_STYLE.Free,
                sale_30_day: given.sale_30_day ?? state.sale_30_day,
                sell_score: given.sell_score ?? state.sell_score ?? FORM_INITIAL.sell_score,
                fans_num: given.fans_num ?? state.fans_num,
                level: given.level ?? state.level,
                default_sus_audit: given.default_sus_audit ?? state.default_sus_audit,
                high_potential_kol: given.high_potential_kol ?? state.high_potential_kol,
            });
        } else if (effective === APPLY_STYLE.NotSupport) {
            if (thresholds.length > 0) blocked.push('免费申样 is off for this product, so thresholds cannot be set; add --apply on to switch it on');
            conf.apply_style = APPLY_STYLE.NotSupport;
        } else {
            blocked.push(`the product's apply_style is ${state.apply_style}, a code this command does not know; nothing is written for it`);
        }
        conf.sample_type = 0;
        // Only a write that changes something meets the page's gate on the drawer and the unreadable sell_score: a request that would leave every asked-for rule as it is sends nothing.
        const noop = blocked.length === 0 && requestedFields.every((f) => state[f] === conf[f]);
        if (!noop) {
            if (!state.can_apply_style) {
                const why = typeof state.conf.not_support_apply_info === 'string' && state.conf.not_support_apply_info.trim() !== '' ? ` — the page says: ${state.conf.not_support_apply_info}` : '';
                blocked.push(`the page disables 修改免费申样 for this product (can_apply_style is false${why}): no change of its 免费申样 is offered there${state.apply_style === APPLY_STYLE.Free ? ', not even a threshold' : ''}`);
            }
            const sellUnknown = state.sell_score === undefined || state.sell_score === null;
            if (effective === APPLY_STYLE.Free && given.sell_score === undefined && sellUnknown) {
                if (state.apply_style === APPLY_STYLE.Free) {
                    blocked.push('the product has 免费申样 on and its row does not carry sell_score (带货口碑分), so the threshold the platform holds cannot be read: the seven keys this write sends would reset it to 不限 (1) unseen — '
                        + 'give --sell-score to state it (1 is 不限, what the page\'s drawer preselects)');
                } else {
                    said.push('sell_score is not in the product\'s row, so the value the platform holds cannot be read: this write sends 1 (不限) for it, as the page\'s drawer does, and cannot read it back — give --sell-score to state it');
                }
            }
        }
        return { conf, blocked, said };
    }

    return runSampleRules({ command: 'sample-free-rule', targets: ids.map((id) => ({ id, to: null, from: null, note: null })), requestedFields, change, previousNote: FREE_PREVIOUS_NOTE }, opts, ctx);
}
