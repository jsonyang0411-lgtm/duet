// `buyin promotion-risk-creators`: how many risky creators the shield settings cover — the counts behind the 可屏蔽达人 setting of the 推广管理 table ("已屏蔽破价风险达人N人").
// Function BY-04. Companion read of `buyin promotion-risk-shield`.
//
// Same request the page sends (captured 2026-09-28, 1 answer): GET /pc/api/risk_kol/get_num — no query at all. The page's client method is GetRiskNum.
//
// Answer contract (1 captured answer): { st, code, msg, data: { num_map: { "1": <int>, "2": <int>, "3": <int>, "4": <int> } }, total, extra }. Every key is required and must be a
// whole number of 0 or more; a further key of num_map is passed on under `others`, never dropped.
//
// What the page does with it (4318_d53e11fdac.js): the map is indexed by the scope of the 可屏蔽达人 setting (1 仅破价风险达人, 2 不屏蔽任何达人, 3 仅低内容质量达人, 4 破价风险达人+
// 低内容质量达人), and the page prints the number under 1, 3 and 4 as "已屏蔽破价风险达人N人" / "已屏蔽低内容质量达人N人" / "已屏蔽破价风险达人+低内容质量达人共N人" when it is above 0. The
// number under 2 is never shown by the page: its meaning is unverified. Units are heads (人).
// CITE 4318_d53e11fdac.js @91857 GetRiskNum({}));r.get;var a=(0,n.$)(r)},37200:function(e,i,o){"use strict";o.d(i,{$:function(){return l}});var t=o("218571");function l(e){return function(){var i=e.peek(),[o,l]=(0,t.useState)(()=>i||{}),[n,r]=(0,t.useState)(()=>null!==i);return(0,t.useEffect)(()=>{var i=!0;return e.get().then(e=>{i
// CITE 4318_d53e11fdac.js @86961 function d(e){return null==e?t.Close:a(e)?e:void 0}function s(e){return a(e)&&e!==t.Close?e:t.All}function _(e,i){var o,l="number"==typeof(o=i[e])&&o>0?"".concat(o.toLocaleString("en-US"),"人"):void 0;switch(e){case t.Price:return l?"已屏蔽破价风险达人".concat(l):void 0
// CITE smallShop_14614dd942.js @3403067 GetRiskNum(t={},n){let r=`${this.uriPrefix}/pc/api/risk_kol/get_num`;return(0,i.Ro)(r,{method:X.UD,headers:X.A},n)}OperateRiskDecision(t,n){let r=(0,X.Xl)(t),o=`${this.uriPrefix}/pc/api/risk_kol/decis
// Not verified: the meaning of the count under 2, other shops, the HTTP form.

import { count, infoCommand, objectField } from './promotion-info-common.mjs';

const WORDS = Object.freeze({ 1: 'price', 2: 'none', 3: 'content', 4: 'all' });

const cmd = infoCommand({
    command: 'promotion-risk-creators', path: '/pc/api/risk_kol/get_num', query: null, what: '风险达人人数', title: 'the counts of risky creators behind the shield settings',
    doc: `Fields: counts { price, none, content, all } — the platform's num_map under 1, 2, 3, 4, the scopes of "buyin promotion-risk-shield" (仅破价风险达人, 不屏蔽任何达人, 仅低内容质量达人, 破价风险达人+
低内容质量达人), whole numbers of creators (人); the page prints the numbers under price, content and all as the creators shielded and never shows the one under none (meaning
unverified). others: any further key of num_map, as sent.`,
    read(json, what) {
        const map = objectField(objectField(json, 'data', what), 'num_map', what);
        const counts = {};
        for (const [key, word] of Object.entries(WORDS)) counts[word] = count(map, key, `data.num_map.${key}`, what);
        const others = {};
        for (const key of Object.keys(map)) {
            if (Object.hasOwn(WORDS, key)) continue;
            others[key] = count(map, key, `data.num_map.${key}`, what);
        }
        return { counts, others };
    },
});
export const { options, help, run } = cmd;
