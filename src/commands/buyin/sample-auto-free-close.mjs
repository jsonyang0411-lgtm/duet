// `buyin sample-auto-free-close`: keep the platform from opening 免费申样 on products by itself — the 「不想打开」 button (WRITE: a preview unless --execute).
// Function BY-04.24.
//
// The page function: the notice 「有“N件”商品即将自动打开免费申样」 of the 推广管理 tables, and its button 不想打开; the platform function is CloseAutoFreeSample
// (POST /apply_sample_pc_api/merchant/close_auto_free_sample). The platform is about to open 免费申样 by itself on the products the page flags (a product whose
// apply_sample_conf.operate_free_type is 1); the button tells it not to. What changes on the platform: that pending automatic opening for those products — no rule
// is written by this call. A product that is not flagged has nothing to close, so it is blocked here (the page offers the button for flagged products only).
//
// The request (evidence grade B, the page's own code): POST JSON { product_ids: "p1,p2" }, the ids joined with ",":
// CITE 4261_8c77e55adc.js @42853 FA.CloseAutoFreeSample({product_ids:e.join(",")}).then(()=>{i.ZP.success("\u5173\u95ED\u6210\u529F")}).catch(o=>{console.warn(o)}).finally(()=>{r&&r()})},children:"\u4E0D\u60F3\u6253\u5F00"})]})}):(0,a.jsx)(a.F
// CITE configs_api_6955da4a9a.js @229350 CloseAutoFreeSample(e,t){let r=`${this.uriPrefix}/apply_sample_pc_api/merchant/close_auto_free_sample`;return(0,i.Ro)(r,{method:"POST",headers:o.A,body:e},t)}GetSampleAbData(e={},t){let r=`${this.uriP
// The products the notice covers are the rows whose operate_free_type is 1:
// CITE 4261_8c77e55adc.js @46564 operate_free_type)===1&&o.push(e.product_id),o},[]))},[r]),E=E.filter(o=>!o.enable||o.enable()),(0,i.jsxs)(i.Fragment,{children:[(0,i.jsxs)("div",{className:x,children:[E.map(o=>{var{comp:e,value:a,di
// The page reads nothing from the answer (it shows 关闭成功 when the request did not fail). What the row's operate_free_type becomes afterwards was never seen (the captured rows
// carried 5 and 6, none 1), but the front-end code names every value: OperateFreeType { Old 0, Will 1, ManuallyOpen 2, ManuallyClose 3, AutoOpen 4, NewOpen 5, AutoAlliance 6 } — 1 is the
// state this command acts on (the automatic opening is pending) and 3, ManuallyClose, is what the shop's 不想打开 makes of it. So the read-back calls the close done only when the row reads 3;
// any other value (4, AutoOpen, would mean the opening happened after all) is ACCEPTED_UNVERIFIED with the value named:
// CITE smallShop_14614dd942.js @3063422 w={Old:0,Will:1,ManuallyOpen:2,ManuallyClose:3,AutoOpen:4,NewOpen:5,AutoAlliance:6}
//
// Availability, by level: preview — verified OFFLINE through main() with this module injected (registering it in src/cli.mjs, a shared file, is the main agent's job: see the handoff); execution path — implemented and verified OFFLINE against a fake platform that answers only shapes the page's code or a capture shows;
// real execution NOT authorized; never executed on a real object; no captured row has operate_free_type 1, so the state this command acts on has never been seen.

import { finishParse, answerAnomalies, OUTCOME_HELP, TRANSPORT_NOTE, TRANSPORT_OPTIONS, WRITE_HELP, WRITE_OPTIONS, WRITE_TRANSPORT_HELP, parseIdList, postJson, runCoopWrite } from './coop-common.mjs';
import { MAX_TARGETS, RULE_FIELDS, RULES_NOTE, describeRules, readSampleState, ruleText } from './sample-rules-common.mjs';

export const options = { id: { type: 'string' }, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

const PATH = '/apply_sample_pc_api/merchant/close_auto_free_sample';
const FLAGGED = 1;

export const help = `dy buyin sample-auto-free-close — tell the platform not to open 免费申样 by itself on products (WRITE: a preview unless --execute)

  --id <ids>           product ids, as "buyin delivered-products" prints them (productId), at most ${MAX_TARGETS}
${WRITE_HELP}${WRITE_TRANSPORT_HELP}  --no-open            do not open a background tab when no 百应 tab is open
  --out <file>         write the JSON result to a file

Page function: the notice 「有“N件”商品即将自动打开免费申样」 and its button 不想打开; platform function CloseAutoFreeSample. It only closes the pending automatic
opening on the products the platform has flagged (apply_sample_conf.operate_free_type is 1); it writes no rule and deletes nothing. A product that is not
flagged is blocked (nothing to close). The read-back calls the close done only when operate_free_type reads 3 (ManuallyClose, the front-end code's word for a product the shop
closed); any other value — 4 (AutoOpen) would mean the opening happened after all — is ACCEPTED_UNVERIFIED with the value named. What a closed row reads was never seen on the
wire (the captured rows carry 5 and 6, none 1). The rules of the product (免费申样 / 买样返款) are watched and a change of them is reported as a side effect. Nothing here says
whether the platform may still open 免费申样 later by another rule. There is no restore: the opening is the platform's, so no agreement could reopen it (restore is empty).
${RULES_NOTE}
${TRANSPORT_NOTE}
${OUTCOME_HELP}`;

/** What the read-back must show: the front-end enumeration's ManuallyClose. */
const CLOSED = 'operate_free_type=3';

export async function run(opts, ctx) {
    const ids = parseIdList(opts.id ?? '', { name: 'id', max: MAX_TARGETS });
    return runCoopWrite({
        command: 'sample-auto-free-close', endpointName: 'apply_sample_pc_api/merchant/close_auto_free_sample', idKind: 'product_id',
        targets: ids.map((id) => ({ id, to: null, from: null, note: null })), maxTargets: MAX_TARGETS, restorable: false,
        read: (t, wanted) => readSampleState(t, wanted),
        evaluate: (state) => {
            const flagged = state.operate_free_type === FLAGGED;
            const blocked = flagged ? [] : [`the platform has not flagged this product for an automatic 免费申样 (operate_free_type is ${state.operate_free_type}, not ${FLAGGED}): there is nothing to close`];
            const said = describeRules(state);
            return {
                current: ruleText(state, ['operate_free_type']), desired: CLOSED, matches: (v) => v === CLOSED,
                noChange: false, blocked, previewDetail: blocked.length ? `blocked (${blocked.join('; ')}); nothing would be sent for it. ${said}` : said,
                watched: Object.fromEntries(RULE_FIELDS.map((f) => [f, state[f]])),
            };
        },
        request: (accepted) => postJson(PATH, { product_ids: accepted.map((x) => x.state.productId).join(',') }),
        parse: (data, o) => finishParse({}, o, answerAnomalies(o.envelope, data, [])),
        readValue: (state) => ruleText(state, ['operate_free_type']),
        watchFields: RULE_FIELDS,
        extra: (read) => ({ lookup: { via: 'GET /pc/api/promotion/getDeliveredProductList (product_info)', asked: ids.length, rowsAnswered: read.answered, otherRowsIgnored: read.ignored, ...(read.notes.length ? { note: read.notes[0] } : {}) } }),
    }, opts, ctx);
}
