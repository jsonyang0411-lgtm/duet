// `buyin sample-buy-rule`: set the 买样返款 rule of products — whether a creator who buys the sample gets the purchase price back, and after how many settled
// orders (WRITE: a preview unless --execute). Function BY-04.23 (the buy-sample half).
//
// The page function: the 达人买样返款门槛 column of the exclusive / common plan tables ("修改", the batch "批量设置达人买样返款门槛"); the platform function is 商品申样规则保存
// (MerchantInfoConfigureSave, POST /apply_sample_pc_api/merchant/configure). What changes on the platform: the product's buy_style (买样返款 on / off) and its
// buy_volume_limit — 「达人带货结算订单量≥所设订单量，返还达人买样全款」: once a creator who bought the sample has settled that many orders, the platform returns the
// purchase price. This commits the shop to those refunds; the command moves no money by itself. Nothing is deleted; the previous rules are in `previous` of the result.
//
// Request and answer: see sample-rules-common.mjs (evidence grade B, from the page's own code): the row's whole apply_sample_conf with buy_volume_limit and buy_style
// written over it and sample_type 0 (the single form of the page and its batch form both send exactly that shape). The page's own rules are mirrored as blocks:
// a product that must have 买样返款 (must_buy_sample) stays on and cannot be switched off (the page forces buy_style 1 for it), and one whose can_buy_style is false cannot be
// changed at all — the row's 修改 button is disabled there (its tooltip is the row's not_support_buy_info), so a threshold and a switch-off are no more offered than a switch-on:
// CITE 4465_83e381dea3.js @157485 children:(0,r.jsx)(c.Z,{type:"link",disabled:!(null==t?void 0:null===(l=t.apply_sample_conf)||void 0===l?void 0:l.can_buy_style),onClick:()=>ek(t),className:"edit-btn-wrapper",children:"\u4FEE\u6539"})})})})]})}},{title:(0,r.jsxs)(r.Fragment,{children:["\u514D\u8D39\u7533\u6837",(0,r.jsx)(d.Z,{title
//
// Availability, by level: preview — verified OFFLINE through main() with this module injected (registering it in src/cli.mjs, a shared file, is the main agent's job: see the handoff); execution path — implemented and verified OFFLINE against a fake platform that answers only shapes the page's code or a capture shows;
// real execution NOT authorized; never executed on a real object; the read-back (the main table's row, captured) has not been compared with a real write.

import { usageError } from '../../errors.mjs';
import {
    BUY_STYLE, MAX_TARGETS, RULES_NOTE, THRESHOLD_MAX, THRESHOLD_MIN, onOffOption, runSampleRules, thresholdOption,
} from './sample-rules-common.mjs';
import { OUTCOME_HELP, TRANSPORT_NOTE, TRANSPORT_OPTIONS, WRITE_HELP, WRITE_OPTIONS, WRITE_TRANSPORT_HELP, parseIdList } from './coop-common.mjs';

export const options = {
    id: { type: 'string' }, buy: { type: 'string' }, threshold: { type: 'string' },
    ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy buyin sample-buy-rule — set the 买样返款 rule of products (WRITE: a preview unless --execute)

  --id <ids>           product ids, as "buyin delivered-products" prints them (productId), at most ${MAX_TARGETS}
  --buy on|off         买样返款 on or off (page function: the 达人买样返款门槛 column; platform function MerchantInfoConfigureSave)
  --threshold <n>      达人结算订单 ≥ n 单 returns the creator's sample purchase price: a whole number from ${THRESHOLD_MIN} to ${THRESHOLD_MAX}
${WRITE_HELP}${WRITE_TRANSPORT_HELP}  --no-open            do not open a background tab when no 百应 tab is open
  --out <file>         write the JSON result to a file

What it changes: the product's buy_style (买样返款) and buy_volume_limit (the threshold, in settled orders) — nothing else, nothing is deleted, no money moves now;
the refund the threshold promises happens later, by the platform, when a creator reaches it. Give --buy, --threshold or both. --buy off cannot be combined with
--threshold. --threshold changes the threshold of products that have 买样返款 on already; a product that has it off is blocked (add --buy on). The platform's own
rules apply on top and are mirrored as blocks: a product that must have 买样返款 (must_buy_sample) cannot switch it off, and for one whose can_buy_style is false the page
disables the row's 修改 altogether, so no change of it is offered (a threshold and a switch-off are blocked too; a request that would change nothing is NO_CHANGE_NEEDED). The product
must be listed in the 推广管理 main table (a product with no promotion has no row, so it is "not found" and nothing is sent).
The previous rules of every product are in "previous" of the result: this write cannot be written back with one value, so run it again with them.
${RULES_NOTE}
${TRANSPORT_NOTE}
${OUTCOME_HELP}`;

export async function run(opts, ctx) {
    // --- usage checks: everything is decided before any transport exists ---
    const ids = parseIdList(opts.id ?? '', { name: 'id', max: MAX_TARGETS });
    const buy = onOffOption(opts, 'buy', [BUY_STYLE.Buy, BUY_STYLE.NotSupport]);
    const threshold = thresholdOption(opts, 'threshold');
    if (buy === undefined && threshold === undefined) throw usageError('give --buy on|off, --threshold <n>, or both');
    if (buy === BUY_STYLE.NotSupport && threshold !== undefined) throw usageError('--threshold applies while 买样返款 is on: use it with --buy on (or without --buy), not with --buy off');
    // buy_style is always part of the requested state: the page forces it to 1 for a product that must have 买样返款 (below), so a threshold-only write can change it, and the read-back must check
    // it as the state asked for — not report it as a side effect.
    const requestedFields = ['buy_style', ...(threshold === undefined ? [] : ['buy_volume_limit'])];

    function change(state) {
        const blocked = [];
        let style = buy ?? state.buy_style;
        if (state.must_buy_sample && buy === BUY_STYLE.NotSupport) blocked.push('the platform requires 买样返款 for this product (must_buy_sample): it cannot be switched off');
        if (state.must_buy_sample) style = BUY_STYLE.Buy; // the page forces it
        if (style !== BUY_STYLE.Buy && style !== BUY_STYLE.NotSupport) blocked.push(`the product's buy_style is ${state.buy_style}, a code this command does not know; nothing is written for it`);
        if (threshold !== undefined && style === BUY_STYLE.NotSupport) blocked.push('买样返款 is off for this product, so a threshold cannot be set; add --buy on to switch it on');
        const limit = threshold ?? state.buy_volume_limit;
        if (style === BUY_STYLE.Buy && !(Number.isInteger(limit) && limit >= THRESHOLD_MIN && limit <= THRESHOLD_MAX)) {
            blocked.push(`the threshold would be ${limit}, outside ${THRESHOLD_MIN}-${THRESHOLD_MAX}: give --threshold`);
        }
        const conf = { ...state.conf, buy_volume_limit: limit, buy_style: style, sample_type: 0 };
        // The page's gate on the row's 修改: disabled where can_buy_style is false, whatever the change would be. Only a write that changes something meets it: a request that would leave every
        // asked-for rule as it is sends nothing.
        const noop = blocked.length === 0 && requestedFields.every((f) => state[f] === conf[f]);
        if (!noop && !state.can_buy_style) {
            const why = typeof state.conf.not_support_buy_info === 'string' && state.conf.not_support_buy_info.trim() !== '' ? ` — the page says: ${state.conf.not_support_buy_info}` : '';
            blocked.push(`the page disables 修改 of this product's 买样返款 (can_buy_style is false${why}): no change of it is offered there${state.buy_style === BUY_STYLE.Buy ? ', not even a threshold or switching it off' : ''}`);
        }
        return { conf, blocked };
    }

    return runSampleRules({ command: 'sample-buy-rule', targets: ids.map((id) => ({ id, to: null, from: null, note: null })), requestedFields, change }, opts, ctx);
}
