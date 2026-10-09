// `buyin promotion-low-cos-strategies`: the strategies that do not reach the platform's minimum-commission threshold ("最低佣金门槛") — the list of the 推广管理 page's 批量佣金
// drawer (batch-lowcos-drawer). Function BY-04.08's read side. Read only. Rows are shown as SHAPES unless --raw: the answer has never been seen and a row concerns a product and
// its strategy (the page reads product_info { img, name, product_id, category, price }, cos_ratio { cos_ratio_type, cos_ratio, ladder_cos_ratio, ladder_bar }, kol_type and
// strategy_id from it).
//
// EVIDENCE GRADE B FOR THE REQUEST, NONE FOR THE ANSWER. The request is what the drawer's own code builds: GET /pc/api/strategy/getShopLowCosStrategyList with page and pageSize 20 (its
// filter keys product_info, valid_kol_filter and cos_type are undefined when the filter form is untouched and the client's query builder skips them); it was never captured. The
// answer is read as { data: [rows], total } — the drawer's own destructuring. The drawer's header depends on the shop's low_cos_config.low_cos_status (WarningPeriod 1: "佣金率门槛更新，
// 未达标策略将无法挂车带货", EffectPeriod 2: "以下策略不满足最低佣金门槛，已无法挂车带货"); `buyin promotion-features` reports the status and `buyin promotion-low-cos-notice` whether the shop
// has such strategies.
// CITE 4318_d53e11fdac.js @197538 GetShopLowCosStrategyList({product_info:q.product_info,valid_kol_filter:q.valid_kol_filter,cos_type:q.cos_type,page:e,pageSize:20}),o=(null==i?void 0:i.data)||[];et((null==i?void 0:i.total)||0),ei(i=>1===e?o:i.concat(o)),en(e);var t={};o.forEach(e=>{var i,o,l,n,r,a,d,s,_=null!==(r=null==e?void 0:nul
// CITE smallShop_14614dd942.js @3403774 LowCosProductNotice(t={},n){let r=`${this.uriPrefix}/doudian_pc/pc/api/low_cos_limit/notice`;return(0,i.Ro)(r,{method:X.UD,headers:X.A},n)}LowCosProductNotice(t={},n){let r=`${this.uriPrefix}/pc/api/low_cos_limit/notice`;return(0,i.Ro)(r,{method:X.UD,headers:X.A},n)}GetShopLowCosStrategyLi
// Its write side is `buyin promotion-low-cos-edit` (the drawer's submit, BatchEditStrategyCosRatio: POST /pc/api/strategy/batchEditStrategyCosRatio { edit_strategy_cos_ratio_input: [{
// strategy_id, product_id, cos_ratio_info: { cos_ratio, ladder_cos_ratio, cos_ratio_type } }] }), which finds its targets in this same list and reads them back through each product's
// own strategy list; the platform processes it later ("可能需要几分钟时间处理和更新数据"). Run this read first: no answer of this list has been seen, and its first real read is the evidence for the row contract.
// Not verified: the whole answer, the drawer's default filters, the HTTP form.

import { looseListPage, rowHash, rowShape } from './plans-common.mjs';
import { infoListCommand } from './promotion-info-common.mjs';

const cmd = infoListCommand({
    command: 'promotion-low-cos-strategies', path: '/pc/api/strategy/getShopLowCosStrategyList', pageSize: 20, sizeKey: 'pageSize', captured: false, loose: true, what: '低佣金门槛 策略列表',
    title: 'the strategies below the minimum-commission threshold, rows as shapes unless --raw',
    doc: `Rows: the strategies the platform lists as not reaching the minimum-commission threshold, never seen (the request was never captured), so shown as SHAPES (field names and value
types, two levels deep, no value); --raw returns them as sent. Whether the shop has any is what "buyin promotion-low-cos-notice" says (hasShopTargetLowCos). The drawer's write
(a batch commission edit that the platform processes with a delay) is "buyin promotion-low-cos-edit", which finds its targets in this list.`,
    rowsAreShapes: true, rowKey: rowHash, project: rowShape,
    listOf: (json, what) => looseListPage(json, what),
});
export const { options, help, run } = cmd;
