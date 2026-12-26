// What a WRITE is allowed to send.
//
// The read guard (src/read-guard.mjs) keeps a read command from changing the platform. This is its counterpart for the commands that are
// meant to change it: a write command sends through writePlatform (src/platform.mjs), which asks this registry first. A request is sent
// only when it is the registered request of the write the command names — the method, the path, and (where the page's body is known) the
// body's keys. Anything else is refused before the transport is touched: exit 2, "nothing was sent".
//
// The registry is also the map of what this tool can change and how far a change reaches:
//   risk   how far the change reaches (RISK below) — it decides how the first live run is agreed, never whether a run needs --execute;
//   undo   the registered write that puts it back ('self': the same endpoint with the opposite value; null: it cannot be undone);
//   read   the read command that decides the result afterwards;
//   evidence  where the request shape comes from (page code, a capture) — a request nobody saw the page send is not registered;
//   live   null until the write has been run on the real platform and read back, then { date, section } pointing at docs/VALIDATION.md;
//   query  the query keys the request must carry, and only those (default: none) — a DELETE's id is in the URL, not in a body;
//   noBody true for a request that has no body (a DELETE);
//   check  (optional) the page's body shape: (bodyObject, queryObject) → a problem text or null — the keys alone cannot tell a request the platform understands from one it does not;
//   note   what the one-word fields cannot say (a delete that 'undo: self' does not cover, a cost that is not given back);
//   retired  absent, or a text saying why this write is no longer sent: the entry stays (what was tried, and what came of it) and the guard refuses every request under it;
//   http   absent until the write has been ACCEPTED over direct HTTP — { date, section } pointing at the record in docs/VALIDATION.md (the signature of a write request, the body
//          bytes, one send, a read back after an unanswered send, every field checked, put back). None has been: every write goes through the page transport. Whether a run may use
//          HTTP is httpWriteGate below: an md5 app by its record or its acceptance run, an app whose signature needs the page's own script (XYS) only by its acceptance run or its record
//          — and then UNSIGNED (the operator's authorization of 2026-10-19; whether the platform takes an unsigned write of an endpoint is what the acceptance run finds out).
//
// A new write is added HERE in the same change as its command. `api` is the general tool and is not behind this guard; every command that
// sends a change by itself is listed in test/write-guard.test.mjs.

import { EXIT, XhsError } from './errors.mjs';
import { isSiteUrl } from './sites.mjs';
import { couponCreateProblem, couponEditProblem, couponEndProblem } from './ark/coupon-write.mjs';
import { delegateEnrollExtraProblem, delegatePriceEditProblem, delegateSignProblem, delegateWithdrawBatchExtraProblem, delegateWithdrawProblem, enrollExtraProblem, guaranteeProblem, signProtocolProblem } from './ark/activity-enroll-common.mjs';
import { autoRejectProblem, directRefundProblem, expressEditProblem, fillExpressProblem, interceptCreateProblem, receiptProblem, receiveAndShipProblem, returnsIdOnlyProblem, shipProblem } from './ark/aftersale-logistics-write.mjs';
import { mergeDeliveryProblem, onlineMergeProblem, onlineSingleProblem, onlineSplitProblem, reshipProblem, supplementProblem, virtualRechargeProblem } from './ark/order-ship-more.mjs';
import { smsTemplateCreateProblem, smsTemplateDeleteProblem } from './ark/sms-template-write.mjs';
import { crowdInsightProblem } from './ark/crowd-insight-write.mjs';
import { overrideTierProblem } from './ark/crowd-old-customer.mjs';
import { stockClearProblem, stockUnbindProblem } from './ark/stock-write-more.mjs';
import { priorityCreateProblem, priorityDeleteProblem, priorityUpdateProblem, warehouseCoverageProblem, warehouseCreateProblem, warehouseUpdateProblem } from './ark/warehouse-write.mjs';
import { channelCopyProblem } from './ark/channel-copy.mjs';
import { channelCreateProblem, channelEditProblem } from './ark/channel-item.mjs';
import { NEGOTIATE_BODY_KEYS, appealProblem, assistantChangeProblem, freightProblem, negotiateProblem, supplyProofProblem } from './ark/aftersale-forms-write.mjs';
import { planCancelProblem, planCreateProblem } from './ark/operation-plan-write.mjs';
import { benefitAbilityProblem, benefitCreateProblem, benefitInvalidProblem, earlybirdInvalidProblem, earlybirdUpsertProblem, taskSetProblem, tierRenameProblem } from './ark/fan-group-write.mjs';
import { appealCreateProblem, batchReplyProblem, noteBatchSelectProblem, noteToggleProblem } from './ark/review-ops.mjs';
import { standardCreateProblem } from './ad/standard-create.mjs';
import { BATCH_MAX } from './ad/campaign-batch.mjs';
import {
    createProblem as directCreateProblem, groupStateProblem as directGroupStateProblem, itemsAddProblem as directItemsAddProblem, itemsRateProblem as directItemsRateProblem,
    itemsRemoveProblem as directItemsRemoveProblem, updateGroupProblem as directUpdateGroupProblem, couponProblem as directCouponProblem,
} from './ark/direct-plan.mjs';

export const RISK = Object.freeze({
    /** Only the seller's own back office sees it (a template, a draft, a list the seller keeps): no buyer, no money. */
    INTERNAL: 'internal',
    /** A shop setting the seller's own tools follow (alerts, defaults); put back by writing the old value. */
    CONFIG: 'config',
    /** Changes what buyers see or can do (price, stock, shelf, a public reply, a coupon they can claim). */
    BUYER_VISIBLE: 'buyer-visible',
    /** Reaches buyers directly (a shipment, an after-sale decision, a message). */
    BUYER_CONTACT: 'buyer-contact',
    /** Spends or moves the seller's money (ads, a refund). */
    MONEY: 'money',
});
const RISKS = new Set(Object.values(RISK));

/**
 * The path every long-task write is sent to. It is defined here, with the registry, and not as a literal in src/ark: the static test that checks the literal paths of the read
 * commands takes a submit path for a GET that looks like a change, and a long-task write names it through this constant (each task is its own registered entry on this path).
 */
export const LONG_TASK_SUBMIT_PATH = '/api/edith/long_task/task/submit';

/**
 * The check of a long-task write (src/ark/long-task.mjs). Which task a `POST long_task/task/submit` is lives in its body, so every long-task write is its own entry on the same path
 * and this pins the task name, the module and the envelope; `extra` then checks what the task is given. The entry's `keys` are ['task_name', 'module_name', 'input', 'subsystem_alias'].
 * @param {object}   spec
 * @param {string}   spec.taskName    the page's task name (snake_case, as sent)
 * @param {string}   spec.moduleName  the page's module name
 * @param {Function} spec.extra       (extra, input) → a problem text or null: the page's shape of `input.extra` (keys as on the wire)
 * @param {boolean} [spec.fileInfo]   the task may carry `input.file_info` (an uploaded spreadsheet); without it the key is refused
 */
export function longTaskCheck({ taskName, moduleName, extra, fileInfo = false }) {
    const plain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
    return (b) => {
        if (b.task_name !== taskName) return `task_name must be ${JSON.stringify(taskName)} (got ${JSON.stringify(b.task_name)})`;
        if (b.module_name !== moduleName) return `module_name must be ${JSON.stringify(moduleName)} (got ${JSON.stringify(b.module_name)})`;
        if (b.subsystem_alias !== 'ark') return `subsystem_alias must be "ark" (got ${JSON.stringify(b.subsystem_alias)})`;
        if (!plain(b.input)) return 'input must be an object';
        const allowed = fileInfo ? ['extra', 'file_info'] : ['extra'];
        const stray = Object.keys(b.input).find((k) => !allowed.includes(k));
        if (stray !== undefined) return `input carries "${stray}", which this task's page never sends (allowed: ${allowed.join(', ')})`;
        if (!plain(b.input.extra)) return 'input.extra must be an object';
        return extra(b.input.extra, b.input);
    };
}

/**
 * `path` is the URL pathname as sent; `*` matches exactly one segment. `keys`, when given, are the only top-level keys of the JSON body
 * (the page's); a body with another key is refused, which catches a typo in a builder before it reaches the platform.
 */
export const WRITES = Object.freeze([
    {
        id: 'ad.campaign.status', method: 'POST', path: '/api/edith/ad/campaign/update/status', risk: RISK.MONEY, undo: 'self', read: 'campaigns', keys: ['actionType', 'campaignIds'],
        check: (b) => {
            if (![1, 2, 3].includes(b.actionType)) return `actionType must be 1 (启用), 2 (暂停) or 3 (删除) (got ${JSON.stringify(b.actionType)})`;
            const ids = b.campaignIds;
            if (!Array.isArray(ids) || ids.length !== 1) return 'campaignIds must be a list of exactly one campaign (the command sends one request per campaign; a batch is not built)';
            if (!Number.isSafeInteger(ids[0]) || ids[0] <= 0) return `a campaign id is a positive whole number (got ${JSON.stringify(ids[0])})`;
            return null;
        },
        note: '启用与暂停可互相撤销；删除（actionType 3）不能撤销',
        evidence: '乘风推广管理的启用 / 暂停 / 删除按钮（ads-cf 推广管理分块，actionType 1 启用 2 暂停 3 删除）；页面代码。2026-10-15 真实各发过一次（经书面约定，对象是 trial-create 刚建的一个验证计划）：'
            + '暂停（actionType 2，随创建后立即发，读列表行 campaignEnable 0 确认，暂停请求自身往返 476 毫秒）与删除（actionType 3，默认列表消失且 campaignFilterState 9 已删除可见）都答 code 0 success true「成功」、读回一致（VALIDATION F44）；启用（actionType 1）2026-10-15 在另一个验证计划上真实发过一次（暂停状态 → campaignEnable 1，答 ok、读回一致，紧接着再暂停，VALIDATION F45）；标准投计划上的暂停与删除同日各发过一次（--kind standard，VALIDATION F46）',
        live: { date: '2026-10-15', section: '三十四' },
        http: { date: '2026-10-15', section: '三十四' },   // accepted over direct HTTP: VALIDATION F51 (resume, pause with the debug-port session; delete with --session-file and the debug port unreachable)
    },
    {
        id: 'ad.r2.create', method: 'POST', path: '/api/edith/ad/r2/ad/create', risk: RISK.MONEY, undo: 'ad.campaign.status', read: 'campaign',
        http: { date: '2026-10-16', section: '三十四' },   // accepted over direct HTTP: VALIDATION F60 (create + pause + delete from a session file, the debug port unreachable)
        // the keys the page's form can carry — src/ad/r2.mjs READBACK lists the same set (a test keeps them equal); a key the page never sends is not this write
        keys: ['marketingTarget', 'optimizeTarget', 'ecomBizSpuIds', 'liveUserId', 'liveRoomTitle', 'substitutedUserId4LiveRoom', 'promotionTargetMode', 'limitDayBudget', 'campaignDayBudget',
            'constraintValue', 'startTime', 'expireTime', 'timeType', 'photoFillInfo', 'excludeNoteIds', 'r2MaterialSetting', 'qcpxFlag', 'enableManualSelectNote', 'aigcMaterialList',
            'newCustomerFlag', 'newCustomerConstraintValue', 'newCustomerBidRatio', 'arkAdSource'],
        check: (b) => {
            const whole = (v) => Number.isSafeInteger(v);
            const date = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
            if (!whole(b.marketingTarget) || !whole(b.optimizeTarget)) return 'marketingTarget and optimizeTarget must be whole numbers';
            if (!Array.isArray(b.ecomBizSpuIds) || b.ecomBizSpuIds.some((x) => typeof x !== 'string' || !x)) return 'ecomBizSpuIds must be a list of SPU ids';
            if (new Set(b.ecomBizSpuIds).size !== b.ecomBizSpuIds.length) return 'ecomBizSpuIds lists an SPU twice';
            if (b.ecomBizSpuIds.length === 0 && !(typeof b.liveUserId === 'string' && b.liveUserId)) return 'a campaign needs an SPU (商品推广) or a live user (直播推广): neither was given';
            if (![0, 1].includes(b.limitDayBudget)) return 'limitDayBudget must be 0 (不限预算) or 1 (指定预算)';
            if (b.limitDayBudget === 1 ? !(whole(b.campaignDayBudget) && b.campaignDayBudget > 0) : b.campaignDayBudget !== undefined) return 'campaignDayBudget is a positive whole number of 分 when limitDayBudget is 1, and absent otherwise';
            if (!whole(b.constraintValue) || b.constraintValue <= 0) return 'constraintValue (the ROI × 100) must be a positive whole number';
            if (!date(b.startTime)) return 'startTime must be a date YYYY-MM-DD';
            if (![0, 1].includes(b.timeType)) return 'timeType must be 0 (长期投放) or 1 (自定义)';
            if (b.timeType === 0 ? b.expireTime !== '' : !(date(b.expireTime) && b.expireTime >= b.startTime)) return 'expireTime is empty for 长期投放 and a date on or after startTime for 自定义';
            for (const k of ['photoFillInfo', 'excludeNoteIds', 'aigcMaterialList']) if (!Array.isArray(b[k])) return `${k} must be a list`;
            if (b.r2MaterialSetting !== undefined && !Array.isArray(b.r2MaterialSetting)) return 'r2MaterialSetting must be a list (one entry per SPU)';
            if (!whole(b.qcpxFlag)) return 'qcpxFlag must be a whole number';
            if (b.newCustomerFlag !== undefined && ![1, 2].includes(b.newCustomerFlag)) return 'newCustomerFlag must be 1 (开启) or 2 (关闭)';
            if (b.newCustomerFlag === 1 && !(whole(b.newCustomerConstraintValue) && b.newCustomerConstraintValue > 0)) return 'newCustomerConstraintValue must be a positive whole number when 新客快投 is on';
            return null;
        },
        note: '建成即投放；撤销是暂停或删除该计划，已经花掉的钱不退',
        evidence: '新客试投页的「立即投放」；抓包 2026-09-28（docs/REVERSE-ENGINEERING.md §五）。建成即投放，没有「创建为暂停」。2026-10-14 真实发送过一次（空 noteSetting 的探查，经书面约定）：页面传输签名与体被平台接受到业务校验，答 code 10002「商品暂无关联笔记」、没有创建计划——所以「必须有笔记」服务端也强制（VALIDATION F43）。2026-10-15 在笔记发布并通过平台自己的 note/batch-check 之后真实创建过一次（经书面约定，手选一篇笔记、日预算 300 元、ROI 4.56、--pause-after-create）：'
            + '答 code 0 success true「成功」、data 只有 campaignId，读回 manualNoteIds 含该笔记；optimizeTarget 发 83 读回 96、enableManualSelectNote 发 1 读回 0（manualNoteIds 仍在），所以行是 ACCEPTED_UNVERIFIED（VALIDATION F44）',
        live: { date: '2026-10-15', section: '三十四' },
    },
    {
        id: 'item.stock.adjust', method: 'POST', path: '/api/edith/product/adjust_sku_stock', risk: RISK.BUYER_VISIBLE, undo: 'self', read: 'stock', keys: ['adjustStockInfo'],
        check: (b) => {
            const list = b.adjustStockInfo;
            if (!Array.isArray(list) || list.length !== 1) return 'adjustStockInfo is not a list of exactly one SKU';
            const x = list[0];
            if (!x || typeof x.skuId !== 'string' || !x.skuId || typeof x.whcode !== 'string' || !x.whcode) return 'skuId and whcode must be texts';
            if (!Number.isSafeInteger(x.stockChange) || x.stockChange === 0) return `stockChange must be a whole number other than 0 (got ${JSON.stringify(x.stockChange)})`;
            const extra = Object.keys(x).filter((k) => !['skuId', 'whcode', 'stockChange'].includes(k));
            return extra.length ? `the SKU entry carries ${extra.join(', ')}, which this write does not send` : null;
        },
        note: '库存变动是带符号的增量（页面 stockChange = 改后 − 加载时的库存），平台按增量应用；改后须在 0..100000；反向的变动即撤销',
        evidence: 'itemark 库存管理「编辑库存」抽屉（分块 all/3502.c55a7ce8.js，BaseStockEdit 与发送它的抽屉）；页面代码，transform:false（线上驼峰）。真实验证 2026-10-09：应答 code 200 / success true / message ok，库存按增量变化（+1 再 −1），变动日志记 op_type「商家调整库存」',
        live: { date: '2026-10-09', section: '三十三' },
    },
    {
        id: 'item.price.set', method: 'POST', path: '/api/edith/product/batch_update_stock_and_price', risk: RISK.BUYER_VISIBLE, undo: 'self', read: 'item', keys: ['changeRequest', 'isAsync'],
        check: (b) => {
            if (b.isAsync !== false) return 'isAsync must be false: the asynchronous form (a task id) is not built';
            const list = b.changeRequest;
            if (!Array.isArray(list) || list.length < 1 || list.length > 15) return 'changeRequest must be a list of 1 to 15 SKU entries';
            for (const x of list) {
                if (!x || typeof x !== 'object' || Array.isArray(x)) return 'a changeRequest entry must be an object';
                const extra = Object.keys(x).filter((k) => !['skuId', 'price', 'isMembershipPrice', 'priceType', 'originalPrice', 'cancelOriginalPrice'].includes(k));
                if (extra.length) return `an entry carries ${extra.join(', ')}: this write sends the price form only (the stock form {updateStock, stockAdd} of the same endpoint is another write)`;
                if (typeof x.skuId !== 'string' || !x.skuId) return 'skuId must be a text';
                if (!Number.isSafeInteger(x.price) || x.price < 10 || x.price > 10_000_000) return `price must be a whole number of 分 from 10 (0.1 元) to 10000000 (10万元), the page's default bounds (got ${JSON.stringify(x.price)})`;
                if (x.isMembershipPrice !== false) return 'isMembershipPrice must be false: the member price is another write';
                if (x.priceType !== 0) return 'priceType must be 0: a domestic price (the tax-included cross-border form is not built)';
                if ('originalPrice' in x && 'cancelOriginalPrice' in x) return 'originalPrice and cancelOriginalPrice exclude each other';
                if ('cancelOriginalPrice' in x && x.cancelOriginalPrice !== true) return 'cancelOriginalPrice must be true';
                if ('originalPrice' in x) {
                    const o = x.originalPrice;
                    if (!Number.isSafeInteger(o) || o < 10 || o > 50_000_000) return `originalPrice must be a whole number of 分 from 10 to 50000000 (got ${JSON.stringify(o)})`;
                    if (o < x.price || o > x.price * 5) return `originalPrice ${o} must be between the price ${x.price} and five times it (the page: 市场价不能小于售价 / 不能高于售价的五倍)`;
                }
            }
            return null;
        },
        note: '改一个 SKU 的售卖价（分）与市场价（划线价，可清除）；买家立即看到（商品在售时）；写回读到的旧价即复原。页面的限制：售价 0.1 – 10万元、市场价 ≤ 售价 5 倍且 ≥ 售价，店铺 / 商品冻结、定金预售、营销活动、平台锁（PRICE / PRICE_INCREASE / PRICE_DECREASE）、组合品不可改；跨境含税、多包、现货加预售、组合品本命令不做。真实验证 2026-10-09：售卖价与市场价的设置读回一致；清除市场价（cancelOriginalPrice: true）平台答 ok、failData 为空，但市场价没有被清掉（两次，独立读回为证）——清除在真实平台上不生效（2026-10-13 操作者在页面上清除，页面发的请求与本命令逐字节相同、读回同样没清掉：平台侧静默不处理）',
        evidence: 'itemark 商品管理列表「价格」铅笔 → 编辑价格弹窗（分块 832 模块 48723 的 es，弹窗在分块 2604）；页面代码，transform:false（线上驼峰），体 {changeRequest: [{skuId, price, isMembershipPrice, priceType, originalPrice | cancelOriginalPrice}], isAsync}；同一接口的库存形式不在此登记。真实验证 2026-10-09：应答 code 200 / success true / message ok，data {failData: []}；改价后审核状态没有变化',
        live: { date: '2026-10-09', section: '三十三' },
    },
    {
        // The experiment the operator authorized on 2026-10-13: the page clears a 市场价 with cancelOriginalPrice: true, which the platform answered ok twice (2026-10-09) and did nothing
        // with. originalPrice: 0 is a request the page never sends, so it is its own write with its own, narrower shape: ONE SKU, the SKU's own price kept, originalPrice exactly 0 —
        // item.price.set above still refuses a market price under 10 分, so no other command or option can send this by accident.
        id: 'item.price.original_zero', method: 'POST', path: '/api/edith/product/batch_update_stock_and_price', risk: RISK.BUYER_VISIBLE, undo: 'item.price.set', read: 'item', keys: ['changeRequest', 'isAsync'],
        check: (b) => {
            if (b.isAsync !== false) return 'isAsync must be false: the asynchronous form (a task id) is not built';
            const list = b.changeRequest;
            if (!Array.isArray(list) || list.length !== 1) return 'changeRequest must be a list of exactly one SKU entry (an experiment is one SKU)';
            const x = list[0];
            if (!x || typeof x !== 'object' || Array.isArray(x)) return 'a changeRequest entry must be an object';
            const extra = Object.keys(x).filter((k) => !['skuId', 'price', 'isMembershipPrice', 'priceType', 'originalPrice'].includes(k));
            if (extra.length) return `an entry carries ${extra.join(', ')}: this experiment sends skuId, price, isMembershipPrice, priceType and originalPrice only`;
            if (typeof x.skuId !== 'string' || !x.skuId) return 'skuId must be a text';
            if (!Number.isSafeInteger(x.price) || x.price < 10 || x.price > 10_000_000) return `price must be the SKU's own price, a whole number of 分 from 10 to 10000000 (got ${JSON.stringify(x.price)})`;
            if (x.isMembershipPrice !== false) return 'isMembershipPrice must be false: the member price is another write';
            if (x.priceType !== 0) return 'priceType must be 0: a domestic price';
            if (x.originalPrice !== 0) return 'originalPrice must be exactly 0: this write exists for that one experiment, any other market price is item.price.set';
            return null;
        },
        retired: '2026-10-13: the experiment is over. originalPrice 0 was answered ok and did nothing, like cancelOriginalPrice; the 市场价 could not be cleared even by the page itself (operator, 2026-10-13, captured). '
            + 'The entry stays as the record of what was tried; nothing is sent under it.',
        note: '实验，结果是不生效：对一个 SKU 发 originalPrice: 0（页面清除市场价发的是 cancelOriginalPrice: true，2026-10-09 平台答 ok 却没清掉，发了两次）；2026-10-13 这一种也是答 ok（code 200、failData 为空）而读回的市场价没变，不要再发（页面自己的清除请求同样清不掉）；页面从没发过这种写法，所以单独登记、只收这一种体；撤销是写回读到的旧市场价（item.price.set）',
        evidence: '操作者 2026-10-13 的书面授权（对话记录）：只对遗留了市场价的那一个 SKU 试一次、写后读回、不符就停；请求形状是 batch_update_stock_and_price 的价格体（页面代码 itemark 分块 832 模块 48723），originalPrice 取 0 是本次试验；真实结果见 docs/VALIDATION.md §三十四',
        live: { date: '2026-10-13', section: '三十四' },
    },
    {
        id: 'item.shelf.set', method: 'POST', path: '/api/edith/product/batch_update_availability_v3', risk: RISK.BUYER_VISIBLE, undo: 'self', read: 'item', keys: ['available', 'itemIds', 'skuIds', 'asyncExec', 'byModifyTool'],
        check: (b) => {
            if (typeof b.available !== 'boolean') return 'available must be true (上架) or false (下架)';
            if (b.asyncExec !== false) return 'asyncExec must be false: the asynchronous form (a task id) is not built';
            if (b.byModifyTool !== true) return 'byModifyTool must be true, as the page sends it';
            const ids = (v) => Array.isArray(v) && v.every((x) => typeof x === 'string' && x !== '');
            if (!ids(b.itemIds) || !ids(b.skuIds)) return 'itemIds and skuIds must be lists of texts (the unused one is [])';
            if ((b.itemIds.length > 0) === (b.skuIds.length > 0)) return 'the request names items or SKUs, not both and not neither';
            if (b.itemIds.length + b.skuIds.length > 50) return 'at most 50 ids: a bigger selection is the page\'s asynchronous form';
            return null;
        },
        note: '改卖家的上下架开关（SKU 的 available）；买家能不能买还看 buyable（审核、冻结、库存、定时开售），上架后仍可能买不了；下架使商品立即从售卖中消失；反向的开关即复原，但上架受审核 / 违规 / 锁的约束，下架之后不一定能再上架。页面没有「放入仓库」：仓库就是已下架页签。不做：异步形式、规格上下架弹窗的形式。真实验证 2026-10-09：规格视图形式下架一个 SKU 读回一致；商品形式上架应答 ok 但 failData 逐个 SKU 写「上架失败，类目设置不合规 [309]」，而独立读回显示下架的那个 SKU 的开关已回到开——failData 不代表什么都没变，所以失败行之后也要读回；商品形式会作用到所有 SKU',
        evidence: 'itemark 商品管理列表工具栏「批量操作 → 上架 / 下架」与行内链接（分块 832 模块 48723 的 ep）；页面代码，transform:false（线上驼峰），体 {available, itemIds, skuIds, asyncExec, byModifyTool}，页面加载时的 check_freeze 与 get_common_config 抓包 2026-09-28。真实验证 2026-10-09：应答 code 200 / success true / message ok，data {failData, total}',
        live: { date: '2026-10-09', section: '三十三' },
    },
    {
        id: 'product.template.create', method: 'POST', path: '/api/edith/product/create_product_template', risk: RISK.INTERNAL, undo: 'product.template.delete', read: 'product-templates', keys: ['categoryId', 'name', 'templateType', 'templateInfo'],
        check: (b) => templateCategory(b.categoryId) ?? productTemplateName(b.name)
            ?? (b.templateType !== 1 ? 'templateType must be 1: this creates a 基础信息 template (the other types are size tables and specs, which are not built)' : null)
            ?? (!b.templateInfo || typeof b.templateInfo !== 'object' || Array.isArray(b.templateInfo) || Object.keys(b.templateInfo).join() !== 'basicInfo' || !b.templateInfo.basicInfo || typeof b.templateInfo.basicInfo !== 'object' || Array.isArray(b.templateInfo.basicInfo)
                ? 'templateInfo must be {basicInfo: {…}}' : null),
        note: '商品模板是卖家按末级类目保存的发布表单片段（基础信息 = 属性与品牌），只有卖家自己看得到、不涉及资金，套用只发生在前端；本命令只建内容为空的基础信息模板；撤销 = 删除。页面：名称不能为空、最多 20 个字符',
        evidence: '发布商品页的「模板」下拉（itemark 分块 5022，GoodTemplateInfo）；页面代码，transform:false（线上驼峰），体 {categoryId, name, templateType, templateInfo}，应答 data.templateBasicInfo.id；没有抓到实时请求。真实验证 2026-10-09：应答 code 200 / success true / message ok，data {response, templateBasicInfo}；平台接受内容为空的基础信息模板，模板 id 是数字',
        live: { date: '2026-10-09', section: '三十三' },
    },
    {
        id: 'product.template.rename', method: 'POST', path: '/api/edith/product/update_product_template', risk: RISK.INTERNAL, undo: 'self', read: 'product-templates', keys: ['categoryId', 'templateId', 'name', 'templateType'],
        check: (b) => templateCategory(b.categoryId) ?? templateIdProblem(b.templateId) ?? productTemplateName(b.name)
            ?? (!Number.isInteger(b.templateType) || b.templateType < 1 || b.templateType > 7 ? 'templateType must be a whole number from 1 to 7' : null),
        note: '只改名字；同一路径带 templateInfo 的是「更新模板内容」（覆盖整个内容），不是这个写，守卫拒绝带 templateInfo 的体；改回旧名即复原',
        evidence: '发布商品页「模板」下拉的「编辑」名称（itemark 分块 5022）；页面代码，transform:false，体 {categoryId, templateId, name, templateType}；没有抓到实时请求',
        live: { date: '2026-10-09', section: '三十三' },
    },
    {
        id: 'product.template.delete', method: 'POST', path: '/api/edith/product/delete_product_template', risk: RISK.INTERNAL, undo: null, read: 'product-templates', keys: ['categoryId', 'templateId'],
        check: (b) => templateCategory(b.categoryId) ?? templateIdProblem(b.templateId),
        note: '删除后模板的内容就没有了；用工具重新建只能得到内容为空的基础信息模板，不是原来的内容；页面删除前有确认',
        evidence: '发布商品页「模板」下拉的「删除」（itemark 分块 5022）；页面代码，transform:false，体 {categoryId, templateId}，是 POST 不是 DELETE；没有抓到实时请求',
        live: { date: '2026-10-09', section: '三十三' },
    },
    {
        id: 'inventory.alarm.set', method: 'POST', path: '/api/edith/low_inventory_alarm', risk: RISK.CONFIG, undo: 'self', read: 'stock-settings',
        keys: ['low_inventory_alarm_enable', 'low_inventory_alarm_threshold'],
        check: (b) => {
            if (typeof b.low_inventory_alarm_enable !== 'boolean') return 'low_inventory_alarm_enable must be true or false';
            const t = b.low_inventory_alarm_threshold;
            if (!Number.isSafeInteger(t) || t < 0) return 'low_inventory_alarm_threshold must be a whole number, 0 or more';
            if (b.low_inventory_alarm_enable && t === 0) return 'an enabled alarm needs a threshold above 0 (the page: 提醒设置选项不能小于等于0)';
            if (!b.low_inventory_alarm_enable && t !== 0) return 'a disabled alarm is saved with threshold 0, as the page does';
            return null;
        },
        note: '自定义预警的开关与阈值（件）；关闭时页面存阈值 0；只在账号的 LOW_INVENTORY_ALARM_WRITE_GRAY 开启时页面才发这个接口，否则走旧服务 /ark/api/v1/seller/low_stock_mark（本工具不发）；改回旧值即复原。真实验证 2026-10-09：写后读设置的缓存会滞后几秒（写入已被平台接受，紧接着的读回仍是旧值，几秒后才是新值），所以读回要等一等再读（settle）',
        evidence: 'itemark 库存管理「低库存提醒」弹窗（分块 4953 的 LowStockWarnModal、4839 的 setCombineLowInventoryAlarm）；页面代码，transform:true（线上 snake_case）；没有抓到实时请求。真实验证 2026-10-09：应答 code 0 / success true / message 空；开启阈值 1 与关闭各一次，都生效',
        live: { date: '2026-10-09', section: '三十三' },
    },
    {
        id: 'inventory.rollback.set', method: 'POST', path: '/api/edith/inventory/set_rollback_strategy', risk: RISK.CONFIG, undo: 'self', read: 'stock-settings', keys: ['rollback_quantity_before_ship'],
        check: (b) => (typeof b.rollback_quantity_before_ship === 'boolean' ? null : 'rollback_quantity_before_ship must be true or false'),
        note: '等待发货 → 订单关闭 时是否把订单占用的库存还回去（全店生效，保税入仓无效）；只有在灰度里的账号才有这个页签；写回另一个值即复原。真实验证 2026-10-09：同样的读缓存滞后（一次重读后读到新值）；回补 → 不回补 → 回补各一次，都生效',
        evidence: 'itemark 库存管理「库存回补设置」页（分块 3801 的 StockBackFlow）；页面代码，transform:true（线上 snake_case）；没有抓到实时请求。真实验证 2026-10-09：应答 code 0 / success true / message 成功，data {success}',
        live: { date: '2026-10-09', section: '三十三' },
    },
    {
        id: 'review.template.add', method: 'POST', path: '/api/edith/review/v2/seller/reply_template/add', risk: RISK.INTERNAL, undo: 'review.template.delete', read: 'review-templates', keys: ['content'],
        check: (b) => templateText(b.content),
        note: '回复模板是卖家自己后台保存的文字，买家看不到、不涉及资金；页面最多 20 条、每条 ≤ 300 字；撤销 = 删除这一条',
        evidence: 'ark-app-item 评价管理「批量回复」弹窗的快捷回复模版（分块 4196，batch-replay-container）；页面代码，缺省 transform 开（单词键，线上不变）；页面写后重读列表',
        live: { date: '2026-10-09', section: '三十三' },
    },
    {
        id: 'review.template.update', method: 'POST', path: '/api/edith/review/v2/seller/reply_template/update', risk: RISK.INTERNAL, undo: 'self', read: 'review-templates', keys: ['content', 'id'],
        check: (b) => templateText(b.content) ?? (templateId(b.id) ? null : 'id must be the template\'s id (a text or a whole number)'),
        note: '改一条模板的文字；id 原样用列表里的值；写回旧文字即复原',
        evidence: 'ark-app-item 评价管理「批量回复」弹窗的模板「编辑」（分块 4196）；页面代码，体 {content, id}（先 content 后 id）',
        live: { date: '2026-10-09', section: '三十三' },
    },
    {
        id: 'review.template.delete', method: 'DELETE', path: '/api/edith/review/v2/seller/reply_template/delete', risk: RISK.INTERNAL, undo: 'review.template.add', read: 'review-templates', query: ['id'], noBody: true,
        check: (b, q) => (/^[A-Za-z0-9_-]+$/.test(q.id ?? '') ? null : 'id must be the template\'s id'),
        note: '删除后文字就没了；要回来只能 add 重新加一条（id 会变）；页面删除前有确认弹窗「确认删除该回复模版」',
        evidence: 'ark-app-item 评价管理「批量回复」弹窗的模板「删除」（分块 4196）；页面代码，DELETE 用 params 成查询串、没有请求体',
        live: { date: '2026-10-09', section: '三十三' },
    },
    {
        id: 'order.mark.set', method: 'POST', path: '/api/edith/fulfillment/order/batch_mark', risk: RISK.INTERNAL, undo: 'self', read: 'order',
        keys: ['package_ids', 'uid', 'package_id', 'keep_origin_mark_info', 'seller_mark_note', 'seller_mark_priority'],
        check: (b) => {
            if (!Array.isArray(b.package_ids) || b.package_ids.length !== 1 || typeof b.package_ids[0] !== 'string' || !/^[A-Za-z0-9_-]+$/.test(b.package_ids[0])) return 'package_ids must be a list of exactly one package id (the batch form is not built)';
            if (b.package_id !== b.package_ids[0]) return 'package_id must be the package in package_ids (the page sends both for a single package)';
            if (typeof b.uid !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(b.uid)) return 'uid must be a UUID';
            if (b.keep_origin_mark_info !== false) return 'keep_origin_mark_info must be false: this overwrites the mark of the one package, as the page does for a single package';
            if (!Number.isInteger(b.seller_mark_priority) || b.seller_mark_priority < 1 || b.seller_mark_priority > 6) return 'seller_mark_priority must be a whole number from 1 to 6 (the page\'s six colours)';
            if (typeof b.seller_mark_note !== 'string') return 'seller_mark_note must be a text';
            return [...b.seller_mark_note].length > 200 ? `seller_mark_note is ${[...b.seller_mark_note].length} characters; the page's text box takes 200` : null;
        },
        note: '订单的商家备注与旗帜（六种颜色 + 最多 200 字备注），只有商家自己看得到、不涉及资金；但很多店的备注是 ERP 写的，这里是覆盖——撤销提示带着旧的颜色与备注；页面里标记必须选一个颜色，所以从没标记过的订单没有撤销；单个订单形式（列表的备注弹窗，带 bill-type: xhs 头），批量形式与详情页的另一个接口（order/mark，要 orderId，详情不答）不做',
        evidence: '订单管理列表的备注弹窗（orders 前端 index 分块 130117 的 order/batch_mark，备注弹窗 5775 分块）；页面代码，transform:true（线上 snake_case），订单包装器恒带 bill-type: xhs；应答 data.res[] 逐包裹 {success, package_id, msg}；没有抓到实时请求',
        live: null,
    },
    {
        id: 'review.reply.create', method: 'POST', path: '/api/edith/review/seller_reply', risk: RISK.BUYER_VISIBLE, undo: null, read: 'review', keys: ['review_id', 'content'],
        check: (b) => {
            if (!Array.isArray(b.review_id) || b.review_id.length !== 1 || typeof b.review_id[0] !== 'string' || !/^[A-Za-z0-9_-]+$/.test(b.review_id[0])) return 'review_id must be a list of exactly one review id (the batch form, with seller_id, is not built)';
            const c = b.content;
            if (!c || typeof c !== 'object' || Array.isArray(c) || Object.keys(c).join() !== 'text') return 'content must be {text}';
            if (typeof c.text !== 'string' || c.text.trim() === '') return 'content.text must be a non-empty text';
            return [...c.text].length > 300 ? `content.text is ${[...c.text].length} characters; the page's text box takes 300` : null;
        },
        note: '评价回复是卖家的公开回复：平台审核通过后买家和商品页看得到（审核中 → 审核通过 / 审核拒绝）；页面里没有编辑也没有删除，所以没有撤销；能不能回复由服务端下发的按钮（类型 9「回复评价」，disabled）决定，无文字的评价按钮置灰；单条形式，批量弹窗的形式（带 seller_id 与多个 id）不做',
        evidence: '评价管理列表行的「回复评价」弹窗（ark-app-item 分块 4196，ReviewReply 与商品抽屉的内联回复）；页面代码，缺省 transform（线上 snake_case），体 {review_id: [id], content: {text}}，页面不读应答、写后重读该行；没有抓到实时请求',
        live: null,
    },
    {
        id: 'users.crowd.create', method: 'POST', path: '/api/edith/crm/crowd', risk: RISK.INTERNAL, undo: 'users.crowd.delete', read: 'crowds', keys: ['recCrowdInfo'],
        check: (b) => {
            const c = b.recCrowdInfo;
            if (!c || typeof c !== 'object' || Array.isArray(c)) return 'recCrowdInfo must be an object';
            const extra = Object.keys(c).filter((k) => !['name', 'custom', 'crowdDesc', 'baseCondition'].includes(k));
            if (extra.length) return `recCrowdInfo carries ${extra.join(', ')}: the page's create has only name, custom, crowdDesc, baseCondition (overrideCrowdId is the 编辑老客 write, which this is not)`;
            if (typeof c.name !== 'string' || !c.name.trim()) return 'name must be a non-empty text';
            if (c.custom !== true) return 'custom must be true: this creates a 自定义人群';
            if (typeof c.crowdDesc !== 'string') return 'crowdDesc must be a text';
            let rule;
            try { rule = JSON.parse(c.baseCondition); } catch { return 'baseCondition must be JSON text'; }
            if (!rule || !['and', 'or'].includes(rule.relation) || !Array.isArray(rule.children) || rule.children.length === 0) return 'baseCondition must be {relation: and|or, children: [at least one tag]}';
            return null;
        },
        note: '自定义人群（按店铺标签圈出的一群用户）：只是后台里保存的一条规则，不触达买家、不花钱；撤销 = 删除。同一路径带 overrideCrowdId 是「编辑老客」（改官方老客档位，影响绑定的券），不是这个写',
        evidence: 'ark-app-circle 人群运营「创建人群」（分块 9424 的 createCustomCrowd、7691 的创建页）；页面代码，transform:false（线上驼峰）；页面不读应答、写后重读 crowd_v2',
        live: { date: '2026-10-09', section: '三十三' },
    },
    {
        id: 'users.crowd.delete', method: 'DELETE', path: '/api/edith/crm/crowd', risk: RISK.INTERNAL, undo: null, read: 'crowds', query: ['id'], noBody: true,
        check: (b, q) => (/^[A-Za-z0-9_-]+$/.test(q.id ?? '') ? null : 'id must be the crowd\'s id'),
        note: '页面提示「删除后不可恢复」；官方推荐人群没有删除按钮，本命令也只删自定义人群（先读列表核对）；被运营计划或券引用的人群能否删除平台没说',
        evidence: 'ark-app-circle 人群运营自定义人群的「删除」（分块 9424 的 deleteCrowd、8454）；页面代码，DELETE 用 params 成查询串、没有请求体、transform:false',
        live: { date: '2026-10-09', section: '三十三' },
    },
    {
        id: 'aftersale.delay.handle', method: 'POST', path: '/api/edith/after-sales/delay/handle', risk: RISK.BUYER_VISIBLE, undo: null, read: 'aftersale', keys: ['returns_id'],
        check: (b) => (typeof b.returns_id === 'string' && /^[A-Za-z0-9]{6,32}$/.test(b.returns_id) ? null : 'returns_id must be the after-sales order\'s id (letters and digits, as "xhs aftersales" lists it)'),
        note: '延长一个已发货仅退款售后单的商家处理时效（页面：使用后，售后处理时效将延长至七天，请根据后续物流状态及时同意或拒绝退款）：只推迟平台的处理时限，不动钱、不改买卖双方的方案；买家侧的处理期限随之变化（买家可见）；页面没有缩短时限的操作，所以没有撤销。'
            + '只在服务端下发的按钮 REFUND_ONLY_OPERATION_DELAY_HANDLE 存在且 blocked 为 false 时才发（按钮由服务端下发，前端不按状态判断）；体里只有 returnsId（线上 returns_id），页面不带 updateAt（审核类接口才带），守卫拒绝带它的体。读回：extra_info.audit_infos 的 audit_deadline 应等于 audit_create_at + 7 天（页面的「延长至七天」是总量；平台怎么算没有真实验证过，读回不符判 ACCEPTED_UNVERIFIED）',
        evidence: 'fulfillmentaftersaleark 售后详情页「延长处理时间」按钮：分块 43.7955b3da 模块 74240 的 handleDelayHandle（@189894，确认框后 n0.eH({returnsId})，成功提示「已延长处理时间」并刷新），列表页详情抽屉同款（分块 903.a08f89b7 @60111），拒绝二次确认的 handleDelayAction（分块 43.7955b3da @199377）；'
            + '请求封装 index.bc91e31f 模块 92077 的 b（httpPost("DELAY_HANDLE", e, {showError, reportAction}) @50629，API 表模块 22448 @5272），缺省 transform（线上 snake_case），售后包装器不带 bill-type；页面代码，没有抓到实时请求',
        live: null,
    },
    {
        id: 'aftersale.delay.receive', method: 'POST', path: '/api/edith/after-sales/returns/*/reception/delay', risk: RISK.BUYER_VISIBLE, undo: null, read: 'aftersale', keys: null,
        check: (b, q, pathname) => {
            if (Object.keys(b).length) return `the body must be {} (the id is in the path); it carries ${Object.keys(b).join(', ')}`;
            // the id is a path segment the registry's "*" matches as any text: the same shape returns_id has in the other delay write
            const id = /^\/api\/edith\/after-sales\/returns\/([^/]+)\/reception\/delay$/.exec(String(pathname ?? ''))?.[1];
            return id !== undefined && /^[A-Za-z0-9]{6,32}$/.test(id) ? null : 'the after-sales order id in the path must be letters and digits (6 to 32), as "xhs aftersales" lists it';
        },
        note: '延长一个退货退款 / 换货售后单的待收货期限（页面「延期」：您可以发起一次收货延长，支持延长7天，请在延长后的时间内完成售后处理，否则系统将自动为用户退款）：只推迟收货期限，不动钱、不确认收货；只能一次；买家可见；页面没有缩短的操作，没有撤销。'
            + '只在服务端下发的按钮 RETURN_WAIT_RECEIVE_OPERATION_DELAY_RECEIVE / EXCHANGE_WAIT_RECEIVE_DELAY 存在且 blocked 为 false 时才发；体是空对象 {}，id 在路径里（页面用 resourceParams 填 ${returnsId}，字面带冒号的 :returns_id 是死代码）；应答 data 里 success 为 false 时页面弹 message。读回：auto_receive_deadline 应等于发送前 + 7 天（未经真实验证，不符判 ACCEPTED_UNVERIFIED）',
        evidence: 'fulfillmentaftersaleark 售后详情页「延期」弹窗：分块 43.7955b3da 模块 74240 的 openDelayModal（@193577，postFn → n0.Sj(returnsId)）；请求封装 index.bc91e31f 模块 92077 的 R（httpPost("DELAY", {}, {resourceParams: {returnsId}}) @49992，API 表 DELAY: /api/edith/after-sales/returns/${returnsId}/reception/delay 模块 22448 @3914）；'
            + '缺省 transform（体 {} 不变），售后包装器不带 bill-type；页面代码，没有抓到实时请求',
        live: null,
    },
    {
        id: 'pricing.risk.lowest_discount.set', method: 'POST', path: '/api/edith/pricing/risk/seller/lowest/discount/save', risk: RISK.CONFIG, undo: 'self', read: 'pricing-risk', keys: ['lowestDiscount'],
        check: (b) => {
            const d = b.lowestDiscount;
            if (!Number.isSafeInteger(d)) return `lowestDiscount must be a whole number of tenths of 折 (5.5 折 is 55) (got ${JSON.stringify(d)})`;
            return d === 0 || (d >= 1 && d <= 99) ? null : `lowestDiscount must be 0 (not set) or from 1 (0.1 折) to 99 (9.9 折), the page's bounds (got ${d})`;
        },
        note: '全店风险折扣（页面文案：「最低到手价为商品原价的 X 折」「全店商品生效，若同时设置商品红线价，平台将优先取商品红线价进行风险评估」）是风险评估用的阈值，不是价格；只改预警阈值，不改任何价格、库存或活动，买家看不到；页面输入 0.1 – 9.9 折、一位小数，线上是折 × 10 的整数（5.5 折 → 55），清空输入存 0（= 未设置）；写回旧值（或存 0）即复原。页面写明的优先级：商家手动设置的红线价 > 全店最低折扣 > 商品近 30 天实付最低价 > 平台算法推荐值。应答在 data 里还有一层 success / msg，信封读不到，由命令读',
        evidence: 'promotionark 优惠风险管理「红线价管理」抽屉的全店风险折扣（分块 3213 模块 3476 的 Ze，@44247-44980；输入组件与校验在模块 37708、53527，读取是同模块的 ht）；页面代码，transform:false（线上驼峰），体 {lowestDiscount: Big(折).times(10)}，页面写后重读 GET pricing/risk/seller/lowest/discount/get；没有抓到实时请求，这个读取的应答没有见过',
        live: null,
    },
    {
        id: 'pricing.risk.redline.set', method: 'POST', path: '/api/edith/pricing/risk/redline/price/batch/update', risk: RISK.CONFIG, undo: 'self', read: 'pricing-risk', keys: ['updateRedLinePriceParams'],
        check: (b) => {
            const list = b.updateRedLinePriceParams;
            if (!Array.isArray(list) || list.length !== 1) return 'updateRedLinePriceParams must be a list of exactly one SKU entry (the drawer\'s every-row form and the Excel import are not built)';
            const x = list[0];
            if (!x || typeof x !== 'object' || Array.isArray(x)) return 'the entry must be an object';
            const extra = Object.keys(x).filter((k) => !['skuId', 'redLinePrice'].includes(k));
            if (extra.length) return `the entry carries ${extra.join(', ')}, which the page's entry {skuId, redLinePrice} does not`;
            if (typeof x.skuId !== 'string' || !/^[A-Za-z0-9_-]+$/.test(x.skuId)) return 'skuId must be the SKU\'s id (a text)';
            if ('redLinePrice' in x && (!Number.isSafeInteger(x.redLinePrice) || x.redLinePrice < 1)) {
                return `redLinePrice must be a whole number of 分, 1 or more; the page sends no redLinePrice at all to clear a red line (got ${JSON.stringify(x.redLinePrice)})`;
            }
            return null;
        },
        note: '一个 SKU 的商品红线价（分）：预估最低到手价低于它时触发资损风险预警，优先于全店最低折扣；只改预警阈值，不改价格，买家看不到。页面：0 ≤ 红线价 ≤ 该 SKU 的售价、元的两位小数，线上是分（元 × 100）；不带 redLinePrice 的条目是清除（页面的空输入与 0），平台是否真的清除没有验证（先例：清除市场价答 ok 却没清掉，所以读回为准）；写回旧值或清除即复原。本条是行内「修改红线价」弹窗的单个 SKU 形式；抽屉的每行提交与 Excel 导入（长任务 RedLinePriceTaskHandler）不做。应答在 data 里还有一层 success 与 updateSkuRedLinePriceResults，由命令读',
        evidence: 'promotionark 优惠风险管理的行内「修改红线价」弹窗（分块 4946 模块 59001）与「红线价管理」抽屉（分块 3213 模块 37708），写是模块 3476 的 eg（@42707-43885）；页面代码，transform:false（线上驼峰），体 {updateRedLinePriceParams: [{skuId, redLinePrice}]}（redLinePrice 为空则不带），输入组件 RedLinePriceInput（模块 42014）×100，校验模块 53527；没有抓到实时请求，红线价列表的应答没有见过',
        live: null,
    },
    {
        id: 'pricing.risk.remind.set', method: 'POST', path: '/api/edith/pricing/risk/remind', risk: RISK.CONFIG, undo: 'self', read: 'pricing-risk', keys: ['riskIds', 'remind'],
        check: (b) => {
            const ids = b.riskIds;
            if (!Array.isArray(ids) || ids.length !== 1 || typeof ids[0] !== 'string' || !/^[A-Za-z0-9_-]+$/.test(ids[0])) {
                return 'riskIds must be a list of exactly one SKU id (the page\'s batch button sends several in one request; the batch form is not built)';
            }
            return b.remind === 0 || b.remind === 1 ? null : `remind must be 0 (设为无风险) or 1 (恢复预警) (got ${JSON.stringify(b.remind)})`;
        },
        note: '把一个 SKU 设为无风险（remind 0：平台不再对它做低价预警，只在「免预警商品管理」里看得到）或恢复预警（remind 1）；两个方向互为撤销；只影响预警，不改价格，买家看不到。riskIds 是风险列表行的 skuInfo.skuId；页面只在资损风险列表的行上给「设为无风险」、只在免预警列表的行上给「恢复预警」。单个 SKU 形式；页面的批量按钮是同一接口多个 id，不做。应答在 data 里还有一层 success / msg，由命令读',
        evidence: 'promotionark 优惠风险管理：行内「设为无风险」与批量按钮（分块 3213 模块 95244 的 RiskMute，写是模块 12151 的 p，@48092-48578，remind 0）、「免预警管理」抽屉的「恢复预警」（分块 3732 模块 50591 的 RiskUnmute，写是模块 12151 的 m，@48579-49046，remind 1）；页面代码，transform:false，体 {riskIds, remind}，riskIds 是 skuInfo.skuId；没有抓到实时请求，风险列表只见过空答案（2026-09-29，totalCount 0）',
        live: null,
    },
    {
        id: 'item.note.featured.save', method: 'POST', path: '/api/edith/batch_save_featured_note', risk: RISK.BUYER_VISIBLE, undo: 'self', read: 'item-notes', keys: ['item_id', 'notes'],
        check: (b) => {
            if (typeof b.item_id !== 'string' || !/^[A-Za-z0-9_-]+$/.test(b.item_id)) return 'item_id must be the item\'s id (a text)';
            const list = b.notes;
            if (!Array.isArray(list) || list.length < 1) return 'notes must be a list of at least one note: for an empty table the page sends the unbind form (batch_delete_featured_note), not this';
            if (list.length > 500) return `notes has ${list.length} entries; the page refuses more than 500 (关联笔记已超上限500个)`;
            const seen = new Set();
            for (const n of list) {
                if (!n || typeof n !== 'object' || Array.isArray(n)) return 'a notes entry must be an object';
                const extra = Object.keys(n).filter((k) => k !== 'note_id' && k !== 'note_type');
                if (extra.length) return `a notes entry carries ${extra.join(', ')}: the page sends note_id and note_type only`;
                if (typeof n.note_id !== 'string' || !/^[A-Za-z0-9_-]+$/.test(n.note_id)) return 'note_id must be a note id (a text)';
                if (![1, 2, 3].includes(n.note_type)) return `note_type must be 1 (商品笔记), 2 (晒单笔记) or 3 (普通笔记) (got ${JSON.stringify(n.note_type)})`;
                if (seen.has(n.note_id)) return `note ${n.note_id} appears twice (the drawer de-duplicates by note id)`;
                seen.add(n.note_id);
            }
            return null;
        },
        note: '整表替换：发送的是商品的全部精选笔记（页面把抽屉右侧的整个列表按显示顺序发出，没有「加一条」「删一条」），所以命令先读现有清单再算整表，旧整表写进撤销提示；上限 500 条；note_type 是笔记在素材库里被找到的页签（1 商品笔记 / 2 晒单笔记 / 3 普通笔记，3 只在 NOTE_MATERIAL_NORMAL 为 true 时页面才提供）；顺序不权威（页面：具体排序以 C 端预览为准），读回只核对集合；平台定期删除失效的笔记或关联；买家在商品详情页看得到；写回读到的旧整表即复原（旧表为空则用 item.note.featured.clear）',
        evidence: 'itemark 商品管理列表「设置精选笔记」抽屉（分块 3922 模块 45673 的 NoteRelateDrawer，函数 es；素材管理页的「管理精选笔记」打开同一个抽屉）；页面代码，transform:true（线上 snake_case），体 {item_id, notes: [{note_id, note_type}]}，路径没有 /product/ 段；页面不读应答、写后重读列表；接口目录把它标成 write?；没有抓到实时请求',
        live: null,
    },
    {
        id: 'item.note.featured.clear', method: 'POST', path: '/api/edith/product/batch_delete_featured_note', risk: RISK.BUYER_VISIBLE, undo: 'item.note.featured.save', read: 'item-notes', keys: ['item_id', 'delete_all'],
        check: (b) => {
            if (typeof b.item_id !== 'string' || !/^[A-Za-z0-9_-]+$/.test(b.item_id)) return 'item_id must be the item\'s id (a text)';
            return b.delete_all === true ? null : 'delete_all must be true: the page sends the unbind-all form only (a note_ids form exists in the platform but the page never uses it)';
        },
        note: '解绑商品的全部精选笔记（页面在抽屉右侧清空后点「确定解绑精选笔记」时发的形式）；笔记本身不受影响，只是不再在商品详情页展示；撤销 = 把读到的旧整表用 item.note.featured.save 写回（笔记失效后写不回）。不发 note_ids 形式：页面从不使用，平台怎么应答没见过',
        evidence: 'itemark「设置精选笔记」抽屉（分块 3922 的 es：右侧列表为空时把保存换成 batch_delete_featured_note）；页面代码，transform:true（线上 snake_case），体 {item_id, delete_all: true}；没有抓到实时请求',
        live: null,
    },
    {
        id: 'item.note.explainer.set', method: 'POST', path: '/api/edith/product/relate_note_to_item', risk: RISK.BUYER_VISIBLE, undo: 'self', read: 'item-notes', keys: ['itemId', 'enable', 'noteIds'],
        check: (b) => {
            if (typeof b.itemId !== 'string' || !/^[A-Za-z0-9_-]+$/.test(b.itemId)) return 'itemId must be the item\'s id (a text)';
            if (typeof b.enable !== 'boolean') return 'enable must be true or false';
            const ids = b.noteIds;
            if (!Array.isArray(ids) || !ids.every((x) => typeof x === 'string' && /^[A-Za-z0-9_-]+$/.test(x))) return 'noteIds must be a list of note ids (texts)';
            if (ids.length > 1) return 'noteIds has more than one note: the page sets one explainer note';
            if (!b.enable && ids.length) return 'a switch-off carries no note id: the page sends noteIds: [] with enable false';
            return null;
        },
        note: '商品详情页「商品讲解笔记」：开关 {enable, noteIds: []}（开启后平台按笔记热度与最新发布时间自动选一篇，不能指定）与指定一篇 {enable: true, noteIds: [id]}（页面只在开关已开时让点，笔记须在 list_item_notes 给出的审核通过且公开的笔记里）；页面只在 NOTE_MATERIAL 不是 true 且商品有已发布笔记时提供入口；开关取反、写回旧笔记即复原，但关闭再开启后平台会自己重选一篇；买家看得到。接口目录把它标成 read?，它是写',
        evidence: 'itemark 商品管理列表「设置讲解笔记」抽屉（分块 2604 模块 64534 的 RelevanceExplainNoteDrawer，请求函数 aY）；页面代码，transform:false（线上驼峰），体 {itemId, enable, noteIds}，页面不读应答、成功后重读 GET list_item_notes；没有抓到实时请求',
        live: null,
    },
    {
        id: 'order.express.update', method: 'POST', path: '/api/edith/fulfillment/order/update_multi_express', risk: RISK.BUYER_CONTACT, undo: 'self', read: 'order',
        keys: ['uid', 'package_id', 'update_express_info_list', 'confirm_delivery'],
        check: (b) => expressUpdateProblem(b),
        note: '已发货（部分发货 / 已发货待签收）订单某个包裹的物流公司与运单号：买家端的物流立即变化，已揽收或签收后改单号可能被判虚假发货（页面文案）。页面把订单上所有「SKU 全部已发货」的包裹一并发出（没改的原样带上），命令照做；confirm_delivery 恒为 false：页面只在平台先答 402（单号或公司可能有误的弱校验）并由卖家点「继续发货」之后才带 true，命令不带、守卫拒绝带它的体，平台答了这类提示时命令报 STATE_CONFLICT 与平台原话。不做：无物流发货（发货内容文本，公司码 selfdelivery）、QIC 送检段、虚拟文档订单的发货链接（express_url_proof_list）、批量发货记录来源（confirm_delivery 缺省）。撤销 = 改回旧公司与旧单号（撤销提示带着它们，要先读）',
        evidence: 'fulfillmentorderark 订单管理行与订单详情页的「修改运单」弹窗（index.26559ab3.js 的 EditExpressOrderModal @107200–116600、提交函数 @110445、handleEditExpress @124021；接口常量 PACKAGE_UPDATE_MULTI_EXPRESS @62618，调用封装在模块 41316 @252191，启动器直连、不带 bill-type）；页面代码，transform:true（线上 snake_case），体 {uid, packageId, updateExpressInfoList: [{expressNo, expressCompanyCode, deliveryPackageId}], confirmDelivery}，应答 data.result[] 逐行 {success, message}；读回是订单详情的 delivery_packages[]（真实只读 2026-10-13：status 6 的订单有布尔的 forbid_modify_express、delivery_packages[].delivery_package_id / express_company_code / express_no、skus[].shipped）；没有抓到实时写请求',
        live: null,
    },
    {
        id: 'pickup.order.cancel', method: 'POST', path: '/api/edith/pickup/order/cancel', risk: RISK.BUYER_CONTACT, undo: null, read: 'shipping',
        keys: ['business_no', 'pickup_order_no', 'request_platform', 'version'],
        check: (b) => pickupCancelProblem(b),
        note: '取消在线寄件的取件单（快递员还没揽收）；订单仍是已发货、运单号还挂在订单上，取消后要继续发货须改正确的单号（order.express.update）或重新寄件（页面的「重新发货」，本工具不做）；取消不能撤销。页面只对取件单状态 1 已创建 / 2 已分配给「取消运单」，已揽收（3 / 4）的不给，确认框写明货物被快递公司取走后请勿取消，命令在发送前同样拒绝；运费在包裹被揽收后才从店铺余额扣（页面文案）。读回是取件单列表（pickup/order/list）里这张取件单的状态变成 998 取消',
        evidence: 'fulfillmentorderark 在线寄件页（路由 /app-fulfillment-order/order/shipping/online-send = chunk 2413.3ce6a389.js 模块 552）行操作「取消运单」（@13640，行判定 @9400–13700），接口封装 postPickupCancel（模块 12047，启动器直连、不带 bill-type，@53986）；旧发货中心页（chunk 8932.bb6c8760.js 模块 31370 @53549）发同一个体、没有 version；页面代码，transform:true（线上 snake_case），体 {businessNo, pickupOrderNo, requestPlatform: 2, version: 1}，页面不读应答、取消后重读取件单列表；没有抓到实时写请求；账号没有取件单（pickup/order/list 答 count 0 且没有 order_list，真实只读 2026-10-13），取件单的行结构来自页面代码',
        live: null,
    },
    {
        id: 'product.draft.create', method: 'POST', path: '/api/edith/product/create_product_drafts', risk: RISK.INTERNAL, undo: 'product.draft.delete', read: 'product-drafts', keys: ['draft'],
        check: (b) => draftBodyProblem(b, { save: false }),
        note: '草稿是卖家保存的发布表单快照：不是商品、没有自己的 SKU ID，买家看不到，不涉及资金；本命令只建名称以 xhs-test 开头、只有末级类目与标题的草稿（页面「保存草稿」在其他项都没填时的表单，一个默认 SKU、无价格库存图片），守卫把体限定为这份表单；页面还会在选类目后由服务端渲染数据补上的店铺级默认（物流方案、运费模板、发货时效规则、售后默认、尺码表键）没有发——平台是否接受这样的草稿只有真实发送才知道；撤销 = 删除（列表读回得到新草稿的 ID）',
        evidence: 'itemark 发布商品页底部栏「保存草稿」（分块 8810.bcdc252c.js@12809 的 W；itemFormMain.onSaveDraft 8091.759bc431.js@1423833）：首次保存 postCreateProductDrafts（API 表@908697，仅 pc；包装 V@905913，transform:false 即线上驼峰），体 {draft: getFormData({isSaveDraft: true})}，应答读 productDraftId；前端只要求非空标题（draftFeValidate@1396035），按钮在没有末级类目时置灰（8810.bcdc252c.js@22459）；没有抓到实时请求',
        live: { date: '2026-10-13', section: '三十四' },
    },
    {
        id: 'product.draft.save', method: 'POST', path: '/api/edith/product/save_product_drafts', risk: RISK.INTERNAL, undo: 'self', read: 'product-drafts', keys: ['draft'],
        check: (b) => draftBodyProblem(b, { save: true }),
        note: '再次保存同一份草稿：整表覆盖（itemId = 草稿 ID，其余是同一份只有类目与标题的表单），草稿原来的内容会被这份表单替换，所以命令只对名称以 xhs-test 开头的草稿发（发送前在列表上核对）；写回旧标题即复原标题，但原来的表单内容读不到、不会回来',
        evidence: 'itemark 发布商品页「保存草稿」第二次起（onSaveDraft 8091.759bc431.js@1423833 的 else 分支，draftId 已知）：postSaveProductDrafts（API 表@908797，仅 pc；包装 z@906080，transform:false），体 {draft: getFormData({isSaveDraft: true})}，应答不读；没有抓到实时请求',
        live: { date: '2026-10-13', section: '三十四' },
    },
    {
        id: 'product.draft.delete', method: 'POST', path: '/api/edith/product/batch_delete_draft', risk: RISK.INTERNAL, undo: 'product.draft.create', read: 'product-drafts', keys: ['productDraftIds', 'channel'],
        check: (b) => {
            if (!Array.isArray(b.productDraftIds) || b.productDraftIds.length !== 1 || !draftIdOk(b.productDraftIds[0])) return 'productDraftIds must be a list of exactly one draft id (the batch form of the draft box is not built)';
            if (b.channel !== 2) return 'channel must be 2, as the draft box sends it';
            return null;
        },
        note: '删除一条草稿（草稿箱的「删除草稿」，页面有确认弹窗「请确认是否删除草稿商品?」）；列表里行消失或状态变 -1（已删除）；删除后内容没有了：撤销 = 再建（新的 ID，只有类目与标题的表单——对本工具自己建的 xhs-test 草稿这就是全部内容，对别的草稿不是）；命令只对名称以 xhs-test 开头的草稿发（列表上核对），批量形式不做',
        evidence: 'itemark 草稿箱页（分块 8591.80981179.js@7283 "/api/edith/product/batch_delete_draft"，productDraftIds@7354，channel:2@7372，transform:false）：行内「删除草稿」传 [id]，批量删除传已选 ID 列表；应答不读，失败弹「删除草稿失败，请稍后再试」；没有抓到实时请求',
        live: { date: '2026-10-13', section: '三十四' },
    },
    {
        id: 'aftersale.audit.agree_refund', method: 'POST', path: '/api/edith/after-sales/audit/*', risk: RISK.MONEY, undo: null, read: 'aftersale', keys: ['audit_result', 'returns_id', 'ship_needed', 'update_at'],
        check: (b, q, pathname) => agreeRefundProblem(b, pathname),
        note: '同意一个售后单的退款（页面：退款金额 ¥X 元，点击同意退款后将退款给用户，操作无法撤回）：钱从卖家账户退给买家，买家立即收到通知；页面没有取消退款的操作，所以没有撤销。'
            + '这一个请求（audit/<id>，体 {audit_result: 200, returns_id, ship_needed: 0, update_at}）只是弹窗按「订单状态 + 类型 + 平台介入前状态」选出的三个退款请求之一（另两个是 aftersale.transfer.exchange_to_refund、aftersale.reception.confirm_refund），'
            + '同路径 ship_needed 为 1 且带退回地址的是 aftersale.audit.agree_return（同意退货），audit_result 500 的是拒绝（aftersale.audit.reject 走 audit_with_dialog）。'
            + '只在服务端下发的退款按钮（actions[] 里的退款类 code，blocked 为 false）存在、且页面规则把该订单送到这个请求时才发；跨境（biz_identity crab，走 audit_with_dialog）与运费报销窗口（new_reimbursement_window 且 promise_ship_fee）页面走别的流程，命令不发。'
            + '页面不带金额：退款额是平台算的，命令按页面的话（expected_refund_amount || applied_amount）读回核对。update_at 取刚读到的详情（乐观锁），页面的「继续 / 绕过」类标志一个都没有。读回：status 4、refunded true、refund_fee 等于页面给出的金额（未经真实验证，不符判 ACCEPTED_UNVERIFIED）',
        evidence: 'fulfillmentaftersaleark 售后详情页「同意退款」：分块 43.7955b3da 模块 74240 的 openRefundModal（@182998，弹窗 props 的 amount / updateAt / bizIdentity）与 handleAgreeRefund（@195243，REFUND_ONLY_AUDIT_REJECT_OPERATION_REFUND 恒走 audit），'
            + '弹窗分块 194.f4d95bc7 模块 21812（@27160–32160，选请求的规则在 @28681：crab → audit_with_dialog；status 1 或 14 且介入前 1 / 9 → audit；换货 → returns/transfer；否则 reception_v2）；'
            + '请求封装 index.bc91e31f 模块 92077 的 v（httpPost("RETURN_AUDIT_SUBMIT_V2", e, {showError: true}) @49436），API 表模块 22448 @3579（/api/edith/after-sales/audit/${returnsId}），缺省 transform（线上 snake_case），售后包装器不带 bill-type；'
            + '按钮 code → 处理函数表在分块 970.0bbe54c5 模块 10825；页面代码，没有抓到实时请求（账号的 19 个售后单全部已完成或已取消，没有按钮）',
        live: null,
    },
    {
        id: 'aftersale.transfer.exchange_to_refund', method: 'POST', path: '/api/edith/after-sales/returns/transfer', risk: RISK.MONEY, undo: null, read: 'aftersale', keys: ['returns_id', 'goods'],
        check: (b) => transferProblem(b),
        note: '换货转退款（页面「同意直接退款」：请务必与用户协商一致，无需换货并直接退款。点击确定退款后将退还该商品全部余额 ¥X 元）：钱从卖家账户退给买家，换货不再进行，买家立即收到通知；没有撤销。'
            + '体 {returns_id, goods: []}（goods 空数组，含义「全部商品」，页面代码推断、没有验证），id 在体里、路径没有 id；页面在应答 success 为 false 时弹 message 并视为失败。'
            + '只在弹窗规则把订单送到这里（换货，且不是待审核 / 介入前待审核或已拒绝的平台介入）、服务端下发的退款按钮存在且 blocked 为 false 时才发；退款额读 exchange_transfer_return_price（页面 amount），读回核对 refund_fee',
        evidence: 'fulfillmentaftersaleark 退款弹窗：分块 194.f4d95bc7 模块 21812 @28681（returnType === EXCHANGE → (0,s.Ez)({returnsId, goods: []}).then(e => !1 === e.success ? danger(e.message) : e)）；'
            + '封装 index.bc91e31f 模块 92077 的 I（httpPost("POST_TRANSTFER", e, {showError: true}) @49537），API 表模块 22448 @3646（/api/edith/after-sales/returns/transfer），缺省 transform；'
            + '按钮 EXCHANGE_WAIT_RECEIVE_CONFIRM_REFUND / EXCHANGE_PLATFORM_INVOLVED_CONFIRM_REFUND（分块 970.0bbe54c5 模块 10825，openRefundModal）；页面代码，没有抓到实时请求，账号没有换货单',
        live: null,
    },
    {
        id: 'aftersale.reception.confirm_refund', method: 'POST', path: '/api/edith/after-sales/returns/*/reception_v2', risk: RISK.MONEY, undo: null, read: 'aftersale', keys: ['returns_id', 'goods'],
        check: (b, q, pathname) => confirmRefundProblem(b, pathname),
        note: '已收到货同意退款（页面：退款金额 ¥X 元，点击同意退款后将退款给用户，操作无法撤回）：这一步等于「确认收货」，退款由确认收货触发，钱从卖家账户退给买家，买家立即收到通知；没有撤销。'
            + '体 {returns_id, goods: []}（goods 空数组，含义「全部商品」，页面代码推断、没有验证），id 在路径里且体里也带（页面的占位符取自体的 returnsId，体键保留并被转换发出），守卫要求两处一致。'
            + '同一个路径换货订单的「确认收货」（EXCHANGE_WAIT_RECEIVE_CONFIRM_RECEIPT，不退款）也走它，那是另一个动作、本条不覆盖：命令只对页面规则把订单送到这里的退货退款（非换货）发。'
            + '只在服务端下发的退款按钮存在且 blocked 为 false、没有运费报销窗口时才发；读回核对 status 4、refunded true、refund_fee',
        evidence: 'fulfillmentaftersaleark 退款弹窗：分块 194.f4d95bc7 模块 21812 @28681（其余订单 → (0,s.Wo)({returnsId, goods: []})）；封装 index.bc91e31f 模块 92077 的 O（httpPost("RETURN_RECEPTION_V2", e, {showError: true}) @49627），'
            + 'API 表模块 22448 @3703（/api/edith/after-sales/returns/${returnsId}/reception_v2，占位符取自体），缺省 transform；按钮 RETURN_WAIT_RECEIVE_CONFIRM_REFUND 等（分块 970.0bbe54c5 模块 10825，openRefundModal）；页面代码，没有抓到实时请求',
        live: null,
    },
    {
        id: 'aftersale.audit.agree_return', method: 'POST', path: '/api/edith/after-sales/audit/*', risk: RISK.BUYER_CONTACT, undo: null, read: 'aftersale',
        keys: ['returns_id', 'audit_result', 'wh_code', 'ship_needed', 'audit_message', 'receiver_name', 'receiver_phone', 'street', 'province', 'city', 'district', 'town', 'address',
            'seller_address_record_id', 'seller_address_record_version', 'update_at'],
        check: (b, q, pathname) => agreeReturnProblem(b, pathname),
        note: '同意退货 / 同意换货（页面「审核处理」弹窗：商品将被寄回以下地址，请确认）：买家收到退回地址与通知，之后状态转 2（待用户寄回）；不动钱，但买家会照这个地址寄货——地址错了货就寄错了地方；页面没有撤销，只能后续协商修改（协商不在本命令）。'
            + '地址取自 GET after_sales/seller_address（商家自己的退货地址，camelCase，默认不输出）：页面选中首条、wh_code 取首条的 code，只有首条 code 为 CPartner 时才允许改选；留言默认取所选地址的 toUserDescription（≤ 60 字）。'
            + '与 aftersale.audit.agree_refund 同路径：这里 ship_needed 必须为 1 且带地址的各个键、audit_result 为 200；守卫逐键校验，地址的八个文本键（town 可为空）与记录 id / 版本都必须是读到的值的形状。'
            + '只在服务端下发的 RETURN_WAIT_AUDIT_CONFIRM_RETURN / EXCHANGE_AUDIT_CONFIRM（或平台介入中的两个）存在且 blocked 为 false 时才发；读回：status 2',
        evidence: 'fulfillmentaftersaleark 「审核处理」弹窗：分块 194.f4d95bc7 模块 41489（@62094–67394：体 N = {returnsId, auditResult: 200, whCode, shipNeeded: 1, auditMessage, receiverName, receiverPhone, street, province, city, district, town, address, '
            + 'sellerAddressRecordId, sellerAddressRecordVersion, updateAt} → (0,x.sL)(N)，地址来自 (0,x.Re)({pageSize: 200, pageIndex, returnsId}, {extractData: false}) 即 GET after_sales/seller_address）；封装 index.bc91e31f 模块 92077 的 v（RETURN_AUDIT_SUBMIT_V2 @49436）；'
            + '按钮 RETURN_WAIT_AUDIT_CONFIRM_RETURN / EXCHANGE_AUDIT_CONFIRM 等（分块 970.0bbe54c5 模块 10825，openReturnModal）；地址列表的应答形状真实读取 2026-10-13（一条记录，键为 camelCase）；写请求没有抓到实时请求',
        live: null,
    },
    {
        id: 'aftersale.audit.reject', method: 'POST', path: '/api/edith/after-sales/audit_with_dialog/*', risk: RISK.BUYER_CONTACT, undo: null, read: 'aftersale',
        keys: ['audit_result', 'returns_id', 'reason', 'audit_description', 'ship_needed', 'reject_proof_photos', 'update_at', 'ignore_warning'],
        check: (b, q, pathname) => auditRejectProblem(b, pathname),
        note: '拒绝一个待商家审核的售后申请（页面「拒绝」弹窗：您的拒绝说明会展示于用户退换货详情页）：买家立即收到通知并看到拒绝说明，可以申请平台介入；页面没有撤销，只能后续协商修改（协商不在本命令）。'
            + '体 {audit_result: 500, returns_id, reason, audit_description, ship_needed: -1, reject_proof_photos: [], update_at, ignore_warning: false}：路径里的 id 也在体里（页面的 resourceParams 与体各带一次）；'
            + 'reason 是平台为这个订单列出的拒绝原因 id，拒绝说明 10–100 字；原因要求凭证图片（photo_needed）时命令不做（上传是另一个写），所以 reject_proof_photos 恒为 []；'
            + 'ignore_warning 恒为 false（页面只在平台答 reject_dialog 且卖家点「继续提交」后才带 true，守卫拒绝 true）；页面先调 reject-warning-check 并把返回的 warning 作 reject_instruction 回带，命令不调检查、不带 reject_instruction（守卫拒绝带它的体）。'
            + '平台答 reject_dialog（二次确认）时命令判 FAILED 带平台原话，不替用户点继续。只在服务端下发的 *_REJECT 按钮存在且 blocked 为 false、订单不在待收货（status ≠ 3）时才发；读回：status 9 / 9001 / 14',
        evidence: 'fulfillmentaftersaleark 售后详情页「拒绝」弹窗：分块 43.7955b3da 模块 74240 的 RefuseModal（@158818 起，fromAudit 在 @162291：returnStatus !== RECEIVED_PENDING，ignoreWarning: false，updateAt: e.updateAt || 0，校验：说明 trim 后至少 10 字、maxlength 100，'
            + '凭证仅当 selectedReason.photoNeeded 必填）、handleRefuse（@197298）；store 分块 970.0bbe54c5 模块 85322 的 handleRefuseBase（@386156：postAuditReturnsId(returnsId, {auditResult: 500, returnsId, reason, auditDescription, shipNeeded: -1, '
            + 'rejectProofPhotos, updateAt, ignoreWarning, rejectInstruction})）；封装 index.bc91e31f 模块 61355（httpPost("/api/edith/after-sales/audit_with_dialog/${returns_id}", body, {resourceParams: {returns_id}, transform: true, showError: false})）与模块 28512 @18501；'
            + '按钮 *_REJECT → openRefuseModal（分块 970.0bbe54c5 模块 10825）；页面代码，没有抓到实时请求，没有见过 reject_dialog 的应答',
        live: null,
    },
    {
        id: 'aftersale.reception.reject', method: 'POST', path: '/api/edith/after-sales/returns/*/reception/reject_with_dialog', risk: RISK.BUYER_CONTACT, undo: null, read: 'aftersale',
        keys: ['reason', 'description', 'reject_proof_photos', 'ignore_warning'],
        check: (b, q, pathname) => receptionRejectProblem(b, pathname),
        note: '拒绝收货（待商家收货的退货退款 / 换货，页面「拒绝」弹窗的收货形式）：买家立即收到通知并看到拒绝说明，可以申请平台介入；页面没有撤销，只能后续协商修改。'
            + '体 {reason, description, reject_proof_photos: [], ignore_warning: false}，id 只在路径里（体不带 returns_id、不带 update_at）；原因 / 说明 / 凭证 / 继续标志的规则同 aftersale.audit.reject（说明 10–100 字，凭证不做，ignore_warning 恒 false，不带 reject_instruction）。'
            + '只在服务端下发的 RETURN_WAIT_RECEIVE_REJECT / EXCHANGE_WAIT_RECEIVE_REJECT 存在且 blocked 为 false、订单在待收货（status 3）时才发；读回：status 9 / 9001 / 14，原因与说明没有已知的读回字段（无法核验）',
        evidence: 'fulfillmentaftersaleark 「拒绝」弹窗的收货形式：store 分块 970.0bbe54c5 模块 85322 handleRefuseBase（@386156：postReceptionReject(returnsId, {reason, description, rejectProofPhotos, ignoreWarning, rejectInstruction})），'
            + '封装 index.bc91e31f 模块 28512 @18501（httpPost("/api/edith/after-sales/returns/${returns_id}/reception/reject_with_dialog", body, {resourceParams: {returns_id}, transform: true, showError: false})）；'
            + 'RefuseModal 的 fromAudit 在分块 43.7955b3da 模块 74240 @162291（status 3 → 收货形式）；按钮 RETURN_WAIT_RECEIVE_REJECT / EXCHANGE_WAIT_RECEIVE_REJECT（模块 10825）；页面代码，没有抓到实时请求',
        live: null,
    },
    {
        id: 'order.ship.whole', method: 'POST', path: '/api/edith/fulfillment/order_delivering_api', risk: RISK.BUYER_CONTACT, undo: 'order.express.update', read: 'order',
        keys: ['delivery_package_id', 'package_id', 'delivery_group', 'express_company_code', 'express_no', 'plan_info_id', 'sku_identify_code_info'],
        check: (b) => shipWholeProblem(b),
        note: '自己联系物流的整单发货（含「无物流发货」：express_company_code 固定 selfdelivery，express_no 是发货内容文本，≤200 字，买家可见）：一张运单带着订单未发货包裹的全部 SKU 且订单不是部分发货（其余形式是拆包 order.ship.unpack）。'
            + '买家立刻看到「已发货」与物流单号 / 发货内容；**没有「撤销发货」接口**（任何页面都没有）——事后只能改运单号与公司（order.express.update；无物流发货的内容在页面的「修改运单」里改，order-express-set 不做 selfdelivery），所以 undo 指向它但它不是撤销；虚假发货会被平台处罚（页面多处明示）；'
            + '发货会自动拒绝订单上「未发货仅退款」申请（页面确认框「发货成功将拒绝退款申请」，命令对应 --ack-unshipped-aftersale）。'
            + '页面从不预先设置的「继续 / 绕过」标志（confirm_delivery、bypass_express_no_verification：平台答 402 / 403 / -22 并由卖家点「继续发货」之后才带）一律不带，守卫拒绝带它们的体；商品识别码（sku_identify_code_info：69码 / SN / IMEI，订单要求时页面才发）不做，守卫拒绝带它的体；delivery_group 恒为 false（发货中心抽屉的常量）。无批量形式（Excel 批量发货、合并发货、在线寄件、补发、重发不在这里）',
        evidence: 'fulfillmentorderark 订单管理行「发货」→ 发货抽屉：发货中心抽屉（分块 7593.0bc56b6b 模块 72007 的 submit @127459，整单体 @129387，错误分派 nC @51913）、旧抽屉（分块 1361.51b87cb4 模块 24500 @48026）与独立页（分块 8198.19025afb 模块 48068 @36069）发同一个体；'
            + '接口封装 index.26559ab3 模块 41316 的 zr（DELIVERING_API，API 表模块 22448 @62810；订单包装器恒带 bill-type: xhs，缺省 transform 即线上蛇形，extractData:false）；页面代码，没有抓到实时写请求。'
            + '前置读（真实只读 2026-10-13）：待发货订单详情（status 4，delivery_packages[0] 的 skus 每个带 can_ship / electronic_pick_status / support_no_logistics_delivery / after_sale_status / shipped）、get_unshipped_aftersale/v1 答 {data: {after_sales: []}}、package/logistics/companies 答 {code, name} 的 101 项',
        live: null,
    },
    {
        id: 'order.ship.unpack', method: 'POST', path: '/api/edith/fulfillment/order_unpack_delivering_api', risk: RISK.BUYER_CONTACT, undo: 'order.express.update', read: 'order',
        keys: ['delivery_package_id', 'package_id', 'unpack_infos', 'delivery_group', 'plan_info_id'],
        check: (b) => shipUnpackProblem(b),
        note: '自己联系物流的拆包（部分）发货：一张或几张运单各带订单未发货包裹里的一部分 SKU（unpack_infos[].sku_id_list，每个 SKU 只出现在一张运单里），或订单已是部分发货时把剩下的发出去；发货后订单是部分发货（55）或已发货待签收（6）。'
            + '同样买家立刻可见、没有撤销发货接口（只能改运单号，order.express.update）、会自动拒绝订单上「未发货仅退款」申请；「继续 / 绕过」标志与商品识别码一律不带（拆包的体页面本来就不带 sku_identify_code_info）；'
            + '每张运单可以是物流配送或「无物流发货」（selfdelivery + 发货内容），命令只做一张无物流运单（可带 --skus 的子集），不做多张运单里混用。delivery_package_id 是未发货包裹的 ID，拆包没有「缺省取订单包裹号」的回退',
        evidence: 'fulfillmentorderark 订单管理行「发货」→ 发货抽屉：发货中心抽屉（分块 7593.0bc56b6b 模块 72007，拆包体 @130410、整单 / 拆包的选择 @129263，PART = 55 @190719 模块 45059）、旧抽屉（分块 1361.51b87cb4 @48530）与独立页（分块 8198.19025afb @36572）发同一个体；'
            + '接口封装 index.26559ab3 模块 41316 的 OZ（UNPACK_DELIVERING_API，API 表模块 22448 @62878；订单包装器恒带 bill-type: xhs，缺省 transform 即线上蛇形，extractData:false）；页面代码，没有抓到实时写请求；'
            + '「添加运单」在 SKU 数 ≤ 1、已分配 SKU ≥ 总数、运单数 ≥ SKU 数时禁用，每张运单必须选商品（7593 @94700 一带的 validateAll 与「请选择商品」）',
        live: null,
    },
    {
        id: 'item.sku.delete', method: 'POST', path: '/api/edith/product/batch_delete_sku', risk: RISK.BUYER_VISIBLE, undo: null, read: 'item', keys: ['itemIds', 'skuIds', 'options'],
        check: (b) => {
            const id = (v) => typeof v === 'string' && /^[A-Za-z0-9_-]+$/.test(v);
            if (!Array.isArray(b.itemIds) || !b.itemIds.every(id) || !Array.isArray(b.skuIds) || !b.skuIds.every(id)) return 'itemIds and skuIds must be lists of ids (the unused one is [])';
            if ((b.itemIds.length > 0) === (b.skuIds.length > 0)) return 'the request names one item or some SKUs, not both and not neither';
            if (b.itemIds.length > 1) return 'itemIds names more than one item: one item per request (the page\'s batch of items is not built)';
            if (b.skuIds.length > 10) return 'at most 10 SKU ids per request';
            if (new Set(b.skuIds).size !== b.skuIds.length) return 'a SKU id is listed twice';
            const o = b.options;
            if (!o || Object.keys(o).join() !== 'asyncExec' || o.asyncExec !== false) return 'options must be exactly {asyncExec: false}: the asynchronous form (a task id) is not built';
            return null;
        },
        note: '不可恢复：bundle 里没有恢复 / 取消删除的调用，「删除商品」就是删除它的全部 SKU（接口收 itemIds），被删的 ID 不会再被使用，要回来只能重新发布一个新商品，所以 undo 是 null；买家可见（商品从店铺消失，在售中的立即买不到）。'
            + '页面行内删除的校验只看定金预售（isItemAttendPromotion）与 DELETE_SKU 锁，不看店铺 / 商品冻结、是否在售、未完成订单，由服务端决定（应答的 failData 是平台对这个 ID 的「不」，不代表什么都没变，所以失败行之后也读回）；工具栏的删除连这个本地校验也关掉。'
            + '本条只收一个商品、或一个商品的至多 10 个 SKU 的同步形式（options.asyncExec 恒 false；超过平台同步上限 SYNC_BATCH_THRESHOLD 的是异步形式，拿任务号，不做），没有「继续 / 绕过」标志可带。'
            + '读回：商品从 search_item_v2 消失或 deleted，get_skus_by_item_ids 没有（未删除的）SKU；**真实验证 2026-10-19（F64，W42 一次；F66，W43 三次，共 4 次）只有渠道商品的整个商品形式**：每次 VERIFIED_SUCCESS，渠道商品是硬删——删后读它的 publish_render 答 60101「商品不存在」、从渠道商品列表消失，主商品的渠道商品回到 0 个、账号渠道商品总数回到 12；普通商品与逐 SKU 删除形式没有真实验证，普通商品是软删还是硬删、被删的行还读不读得到，没有真实验证（LIVE-ONLY）；删除失败的应答（网关错误、超时）不说明商品还在，所以失败行也给复查命令，并把删前读到的主商品 ID 与 SKU 价格记在行里',
        evidence: 'itemark 商品管理列表工具栏「批量操作 → 删除」（分块 4306 @24115，确认框「是否确认删除选中的商品？」，onBatchDel(rows, 阈值, validate = false)）与行内「删除」（分块 480 @10906，确认框「确定删除商品：…」，validate = true；可见性 @14636）；'
            + '请求函数分块 832 模块 48723 的 ef（@26067 "/api/edith/product/batch_delete_sku"，transform:false 即线上驼峰），体 {itemIds, skuIds, options: {asyncExec}}（onBatchDel @26350，@26980），单位数 = 商品行的 skuCount 或 SKU 行各 1；校验 q（@10079）；应答读 taskId 与 failData；没有页面发这个请求的实时抓包（体来自页面代码）；本工具对渠道商品的整个商品形式发过 4 次，体与应答见 VALIDATION F64 / F66',
        live: { date: '2026-10-19', section: '三十五' },
    },
    // ── 渠道商品 (itemark 商品发布助手, src/ark/channel-item.mjs): a listing made from a main item with its own 商品标题 / 导购短标题 / 售价 ──
    {
        id: 'item.channel.create', method: 'POST', path: '/api/edith/product/batch_create_item', risk: RISK.BUYER_VISIBLE, undo: 'item.sku.delete', read: 'channel-items', keys: ['itemData', 'options', 'publishMode'],
        check: (b) => channelCreateProblem(b),
        note: '由一个主商品新建一个渠道商品（商品管理 → 创建渠道商品）：页面把主商品的整份表单（图片、描述、属性、规格、库存、共享库存）原样重发，卖家只改商品标题、导购短标题与各 SKU 售价；'
            + '改过的字段名进 channelItemCustomFields（TITLE / SHORT_TITLE / PRICE+ORIGIN_PRICE+INCLUDE_TAX），没进的字段在平台侧继续随主商品同步。**买家可见且不幂等**：审核通过（页面写约 30 分钟，实测 1～2 分钟）并上架后买家在渠道里能买到；同一个请求发两次就是两个渠道商品，体里没有幂等键，所以结果不明时只读列表、不重发。'
            + '开售时间由每个 SKU 的 available 表达（审核通过后立即上架开售 / 不设置，手工上架开售）。应答只有 taskId（异步）：命令每 800 毫秒 GET query_task_status 到 status 3 / 4 / 5，新商品的 ID 在 task.result.extraJson.itemIds[0]（extraJson 是 JSON 文本，failData 是平台的「不」），再读新商品自己的 publish_render 逐字段读回（来源主商品、标题、短标题、定制字段、每个 SKU 与它的主 SKU、售价、开售）。'
            + '本条只收页面真实体验证过的形状：个人店、无品牌、无视频与资质、无尺码表、无市场价、单仓、共享库存、现货、单件装、无定时开售的主商品（其余由命令在发送前拒绝，守卫再按键集合与取值兜一层：每个 SKU 只带主 SKU 的 origSkuId、没有 skuId / itemId，stockType 1，售价为分的正整数，定制字段只允许标题 / 短标题 / 价格三组）。'
            + '撤销：没有「撤回创建」的调用，只能删除这个渠道商品（item.sku.delete，不可恢复，ID 不再复用）。**真实验证 2026-10-19（VALIDATION F64，经书面约定 W42）**：一个单 SKU 的主商品，`--shelf off`，标题 / 短标题 / 售价（+0.01 元）都改了；应答 code 200、任务两次读就 FINISHED、新商品 ID 在任务结果里；读回 11 项一致、无不符（页面常量与复制的表单读不回，所以行是 ACCEPTED_UNVERIFIED）；第一次读回时列表还没有它（列表滞后），随后列出；审核约 2 分钟通过，通过后仍未上架、买家买不到；**W43（VALIDATION F66）又验证了三种形状**：只改标题（令牌只有 TITLE）、三个 SKU 的主商品改其中一个的售价（三个 SKU 的售价各自读回正确）、`--shelf on`（库存为 0 的主商品：创建体 SKU available true，读回开售为真，审核约 1.3 分钟通过后自己上架、buyable 为真，读到后立刻删除）',
        evidence: 'itemark 创建渠道商品页 /app-item/good/channel/create?originItemId=<主商品>（分块 8091.4ccb0ab6 与 index.06c790a0，商品发布助手）：加载时 POST product/publish_render {data: JSON 文本 {publishType: 2, sourceType: 1, isChannelCreate: true, itemId}} 填满表单，提交「提交商品」→ POST product/batch_create_item '
            + '{itemData: [表单], options: {asyncExec, withChild, retrieveResult: true}, publishMode: 1}，随后每 800 毫秒 GET product/query_task_status?taskId=，新商品 ID 取 task.result.extraJson.itemIds[0]；标题规则 titleRuleConfig（16～60 加权字符，非 Latin-1 字符算 2）、导购短标题 itemShortTitle（12～24）、售价上下限 price.minPriceLimit / maxPriceLimit，'
            + 'channelItemCustomFields 的三组令牌（页面代码 Et）。**页面真实请求体**：`capture --url … --click 提交商品 --with-values`（点击在网络层拦截下做，请求在浏览器里被拦下、从未发出，只记下页面构造的体）三个主商品各一份；本工具的构造器在同一商品的渲染应答上给出的体与这三份逐键、逐值、键序完全相同'
            + '（test/channel-item.test.mjs 用虚构的同形应答复现该对照，VALIDATION F63）；改过标题 / 短标题 / 售价的体的取值来自页面代码（setSkuPrice、setSkuPriceInfo → {preTax: 价格}），页面抓包无法替人输入，所以没有「改过」的真实体。2026-10-19 还验证过：不带签名从本进程直发 XYS 应用的写被平台拒绝（code -1，什么都没创建），所以只走页面传输',
        live: { date: '2026-10-19', section: '三十五' },
    },
    {
        id: 'item.channel.edit', method: 'POST', path: '/api/edith/product/batch_update_item', risk: RISK.BUYER_VISIBLE, undo: 'self', read: 'channel-items', keys: ['itemData', 'itemOptions'],
        check: (b) => channelEditProblem(b),
        note: '改一个已有渠道商品的商品标题 / 导购短标题 / 售价（商品管理 → 渠道商品 → 编辑）：页面载入这个渠道商品自己的 publish_render，整份表单重发（每个 SKU 是渲染里的 SKU 展开后被表单值覆盖），已有的定制令牌原样带上、改过的字段再加进去；'
            + '改过的字段此后不再随主商品同步（工具没有「恢复同步」，那是页面的客户端动作）。**买家可见**：标题与售价是买家看到的；改价后约 40 秒内读到审核状态仍是通过（没有变回审核中）。同一个写再发一次旧值就能改回（undo self，改回后字段仍算「已定制」）。'
            + '应答只有 taskId（异步）：命令 GET query_task_status 到终态，再读这个商品的 publish_render 逐字段读回（标题、短标题、定制令牌、各 SKU 售价）。库存、图片与库存模式不动（stockChange 恒 0，库存是主商品的）。**真实验证 2026-10-19（F64，W42）**：一个本工具刚建的渠道商品上，单 SKU 售价比主商品多 0.01 元 → 多 0.02 元 → 改回，两次，每次应答 code 200、任务 FINISHED，价格与整份表单的摘要读回一致、无不符；`--sku-price` 收主 SKU 的 ID；渠道商品审核中时 render 带审核记录，本工具在发送前拒绝，通过后记录消失、可编辑；**W43（F66）**：标题与导购短标题各改一次（加短标题时令牌变 TITLE+SHORT_TITLE）、三个 SKU 的商品改第二个 SKU 的售价，读回一致；**改文字（标题、短标题）会触发约 1.5 分钟的重新审核（check_status 2 → 1），改价不会**',
        evidence: 'itemark 渠道商品编辑页（同一商品发布助手，分块 8091.4ccb0ab6 与 index.06c790a0）：载入渠道商品自己的 publish_render（publishType 2，没有 isChannelCreate），提交 POST product/batch_update_item {itemData: [表单], itemOptions: {asyncExec, withChild, retrieveResult: true}}，'
            + '定制令牌的映射按每组的第一个令牌还原页面键再整组展开。**页面真实请求体**：一个渠道商品的编辑页「提交」在网络层拦截下被拦下并记下体（`capture --click`，未发出）；本工具的编辑构造器在同一商品的渲染上给出的体与它逐键逐值相同（只差三个库存数字与页面客户端生成的 skuVariantInfos[].uid；平台没有被看到读 uid）。'
            + '改过字段的取值来自页面代码；页面传输只；不带签名的直发写被平台拒绝（见 item.channel.create）',
        live: { date: '2026-10-19', section: '三十五' },
    },
    {
        id: 'item.member_price.set', method: 'POST', path: '/api/edith/product/create_sku_price', risk: RISK.BUYER_VISIBLE, undo: 'self', read: 'item', keys: ['taxType', 'price', 'skuId'],
        check: (b) => {
            if (b.taxType !== 0) return 'taxType must be 0 (内贸): the cross-border and 行邮 forms use the tax calculator (get_tax_detail), which is not built';
            if (typeof b.skuId !== 'string' || !/^[A-Za-z0-9_-]+$/.test(b.skuId)) return 'skuId must be the SKU\'s id (a text)';
            const p = b.price;
            if (!p || typeof p !== 'object') return 'price must be an object {preTax, postTax, taxRate, tax}';
            const extra = Object.keys(p).filter((k) => !['preTax', 'postTax', 'taxRate', 'tax'].includes(k));
            if (extra.length) return `price carries ${extra.join(', ')}: the page sends preTax, postTax, taxRate and tax only`;
            for (const k of ['preTax', 'postTax', 'tax']) if (!Number.isSafeInteger(p[k]) || p[k] < 0) return `${k} must be a whole number of 分, 0 or more (got ${JSON.stringify(p[k])})`;
            if (!Number.isFinite(p.taxRate) || p.taxRate < 0) return 'taxRate must be a number, 0 or more, as the platform sent it';
            if (p.postTax < 10) return `postTax (the member price) must be at least 10 分: 不能小于0.1元 (got ${p.postTax})`;
            if (p.postTax > 10_000_000) return `postTax (the member price) must be at most 10000000 分 (the page's price ceiling) (got ${p.postTax})`;
            if (![0, 50, 80, 90].includes(p.postTax % 100)) return `postTax (the member price) must be a whole 元 or end in .5, .8 or .9 元: 小数点位数不能超过1位, 会员价小数部分只允许出现5，8，9 (got ${p.postTax})`;
            return null;
        },
        note: '一个 SKU 的会员价（分）：页面只在 SKU 已经有会员价时给「设置会员价」入口（还要账号的 memberPriceEnable，是壳的用户信息，工具读不到），所以本写只改已有的会员价，没有会员价的 SKU 命令拒绝（create_sku_price 肯不肯为没有会员价的 SKU 建第一个没有真实验证）。'
            + '体照页面：taxType 取 SKU 行（只收 0 内贸），price 是 get_sku_price 答案里的 {preTax, postTax, tax, taxRate} 原样带回、只把会员价所在的 postTax（内贸与含税跨境）换成新值，缺的项发 0；'
            + '页面对会员价的规则：不小于 0.1 元、至多一位小数且小数只能是 5 / 8 / 9、SKU 有市场价时不大于市场价、不大于现价；低于当前会员价的 30% 页面弹确认框，工具只报告不问；跨境 / 行邮（get_tax_detail，真空区间）不做。'
            + '买家（会员）看得到；撤销是写回读到的旧会员价（self）；写前后的读：get_sku_price 与 get_skus_by_item_ids 的 basePriceInfo.membershipPrice（分，大于 0 才算有）',
        evidence: 'itemark 商品管理列表「价格」列会员价的铅笔 → 设置会员价弹窗（分块 480 PriceCell @19301，可见条件 memberPriceEnable 且 SKU 行有 membershipPrice；分块 2604 模块 64534 的 EditMembershipPriceModal @140748，值规则 @141490 – @143719，'
            + '保存 create_sku_price @144234，transform:false 即线上驼峰，体 {taxType, price: {preTax, postTax, taxRate, tax}, skuId}，成功后提示「设置会员价成功」并重读列表，不读应答）；弹窗打开时读 get_sku_price（@145528）；模态的校验 U（分块 832 模块 48723 @9114：店铺 / 商品冻结、组合品）；没有抓到实时请求，没有发过',
        live: null,
    },
    {
        id: 'item.member_price.cancel', method: 'POST', path: '/api/edith/product/delete_sku_price', risk: RISK.BUYER_VISIBLE, undo: 'item.member_price.set', read: 'item', keys: ['skuId'],
        check: (b) => (typeof b.skuId === 'string' && /^[A-Za-z0-9_-]+$/.test(b.skuId) ? null : 'skuId must be the SKU\'s id (a text)'),
        note: '取消一个 SKU 的会员价（弹窗里的「取消会员价」，页面有确认框「是否确定取消该商品的会员价？」，成功后提示「取消会员价成功」、不刷新列表）：买家（会员）看不到这个会员价了；撤销是 item.member_price.set 写回取消前读到的会员价；'
            + '页面只在 SKU 已有会员价时给入口，命令读到没有就 NO_CHANGE_NEEDED、什么都不发；体只有 skuId，没有「继续」标志',
        evidence: 'itemark 设置会员价弹窗的「取消会员价」（分块 2604 模块 64534 @144945 "/api/edith/product/delete_sku_price"，transform:false 即线上驼峰，体 {skuId}，确认框 @144794）；没有抓到实时请求，没有发过',
        live: null,
    },
    {
        id: 'item.logistics.set', method: 'POST', path: '/api/edith/product/batch_update_logistic_and_delivery_v3', risk: RISK.BUYER_VISIBLE, undo: 'self', read: 'item',
        keys: ['logisticsPlanId', 'deliveryTime', 'itemIds', 'skuIds', 'byModifyTool', 'isAsync'],
        check: (b) => {
            const id = (v) => typeof v === 'string' && /^[A-Za-z0-9_-]+$/.test(v);
            if (!id(b.logisticsPlanId)) return 'logisticsPlanId must be the plan\'s id (a text)';
            if (b.byModifyTool !== true) return 'byModifyTool must be true, as the page sends it';
            if (b.isAsync !== false) return 'isAsync must be false: the asynchronous form (a task id) is not built';
            if (!Array.isArray(b.itemIds) || !b.itemIds.every(id) || !Array.isArray(b.skuIds) || !b.skuIds.every(id)) return 'itemIds and skuIds must be lists of ids (the unused one is [])';
            if ((b.itemIds.length > 0) === (b.skuIds.length > 0)) return 'the request names one item or some SKUs, not both and not neither';
            if (b.itemIds.length > 1) return 'itemIds names more than one item: one item per request';
            if (b.skuIds.length > 10) return 'at most 10 SKU ids per request';
            if (new Set(b.skuIds).size !== b.skuIds.length) return 'a SKU id is listed twice';
            const d = b.deliveryTime;
            if (!d || typeof d !== 'object') return 'deliveryTime must be an object {type, time}';
            const extra = Object.keys(d).filter((k) => k !== 'type' && k !== 'time');
            if (extra.length) return `deliveryTime carries ${extra.join(', ')}: the page sends type and time only`;
            if (d.type === 3) return 'time' in d ? 'deliveryTime type 3 (当日发货) carries no time' : null;
            if (d.type === 4) return typeof d.time === 'string' && /^[1-9]\d{0,5}$/.test(d.time) ? null : 'deliveryTime type 4 needs time as a text of whole hours, like "48"';
            if (d.type === 5) {
                const m = typeof d.time === 'string' ? /^(\d{4})\/(\d{2})\/(\d{2})$/.exec(d.time) : null;
                const real = m !== null && Number(m[2]) >= 1 && Number(m[2]) <= 12 && Number(m[3]) >= 1 && Number(m[3]) <= new Date(Date.UTC(Number(m[1]), Number(m[2]), 0)).getUTCDate();
                return real ? null : 'deliveryTime type 5 needs time as a real day YYYY/MM/DD';
            }
            return `deliveryTime.type must be 3 (当日发货), 4 (hours) or 5 (a fixed date) (got ${JSON.stringify(d.type)})`;
        },
        note: '改一个商品（或它的至多 10 个 SKU）的物流模板与发货时间：页面的弹窗一次提交物流模板与「发货模式 + 时间」，现货当日发货 {type: 3}、现货 N 小时 {type: 4, time: "N"}、时段预售 N 天 {type: 4, time: "N×24"}（小时，文本）、定时预售 {type: 5, time: "YYYY/MM/DD"}，可选值来自 get_delivery_time_rules；'
            + '买家可见（发货承诺，税务类物流模板还会改价）；页面的横幅：更改物流模板可能导致商品售价和发货时间发生变化，变更后可能会上架失败、需手动上架——所以写后读回比较价格与上下架开关；参加定金预售 / 活动的被页面忽略，命令拒绝；三方行邮类型的模板页面要确认价格变成包税税后价，命令不做；'
            + '同步形式（isAsync 恒 false；超过 SYNC_BATCH_THRESHOLD 的异步形式拿任务号，不做）；撤销是写回读到的旧模板与旧发货时间（self）；应答 failData 先于 isAsync 判断，失败行之后也读回；「type 3 / 4 / 5 与 byModifyTool 的服务端含义」没有真实验证（LIVE-ONLY）',
        evidence: 'itemark 商品管理列表工具栏「批量操作 → 设置物流模板和发货时间」（分块 4306 @28516，处理函数 eR @25601 过滤组合品）与规格视图物流模板列的铅笔（分块 480 SkuLogisticsCell @37090）→ 弹窗（分块 2604 模块 64534 的 EditLogisticsAndDeliveryModal @78636，'
            + '规则读取 get_delivery_time_rules @84773，提交体 {logisticsPlanId, deliveryTime: {type, time}, itemIds, skuIds, byModifyTool: true, isAsync} @87992，POST @88575，transform:false 即线上驼峰，应答读 taskId 与 failData，过滤 F @87929、行邮确认 @83994）；'
            + '规格行的校验 Q（分块 832 模块 48723 @11024）；发货类型的枚举（分块 8091 @854092）；真实只读（2026-10-13）：get_delivery_time_rules 与 get_skus_by_item_ids 的应答形状；没有抓到实时写请求，没有发过',
        live: null,
    },
    {
        id: 'item.shipping_template.set', method: 'POST', path: '/api/edith/product/batch_update_shipping_template_v3', risk: RISK.BUYER_VISIBLE, undo: 'self', read: 'item',
        keys: ['shippingTemplateId', 'itemShippingGrossWeights', 'isAsync', 'channel', 'byModifyTool'],
        check: (b) => {
            if (typeof b.shippingTemplateId !== 'string' || !/^[A-Za-z0-9_-]+$/.test(b.shippingTemplateId)) return 'shippingTemplateId must be the template\'s id (a text)';
            if (b.isAsync !== false) return 'isAsync must be false: the asynchronous form (a task id) is not built';
            if (b.channel !== 2) return 'channel must be 2, as the page sends it';
            if (b.byModifyTool !== true) return 'byModifyTool must be true, as the page sends it';
            const list = b.itemShippingGrossWeights;
            if (!Array.isArray(list) || list.length !== 1) return 'itemShippingGrossWeights must be a list of exactly one item (one item per request)';
            const x = list[0];
            if (!x || typeof x !== 'object') return 'an itemShippingGrossWeights entry must be an object';
            const extra = Object.keys(x).filter((k) => k !== 'itemId' && k !== 'shippingGrossWeight');
            if (extra.length) return `the entry carries ${extra.join(', ')}: the page sends itemId and, for a template charged by weight, shippingGrossWeight`;
            if (typeof x.itemId !== 'string' || !/^[A-Za-z0-9_-]+$/.test(x.itemId)) return 'itemId must be the item\'s id (a text)';
            if ('shippingGrossWeight' in x && (!Number.isSafeInteger(x.shippingGrossWeight) || x.shippingGrossWeight < 0 || x.shippingGrossWeight > 999999999)) {
                return `shippingGrossWeight must be a whole number of grams from 0 to 999999999 (the page: 物流重量最多支持6位整数和3位小数 kg) (got ${JSON.stringify(x.shippingGrossWeight)})`;
            }
            return null;
        },
        note: '改一个商品的运费模板（页面：运费模板只支持商品维度，更新同一商品下任何规格的运费模板则该商品下所有规格同步更新）；按重量计费（costType 2）的模板还带这个商品的物流重量（含包装）shippingGrossWeight，单位是克（页面输入千克，floor(kg × 1000)，至多 6 位整数 3 位小数），别的模板不带；'
            + '买家可见（运费）；页面只在店铺冻结时禁用菜单、过滤组合品，别的由服务端经 failData 回答；同步形式（isAsync 恒 false，商品数超过 SYNC_BATCH_THRESHOLD 的异步形式不做），一次一个商品；channel 恒 2（含义没有真实验证，页面恒发），byModifyTool 恒 true；'
            + '撤销是写回读到的旧模板 id（与旧重量）（self）；读回：商品列表行的 shipping_template_id 与 shipping_gross_weight（克，真实只读 2026-10-13：24 位的 id 与数值）',
        evidence: 'itemark 商品管理列表工具栏「批量操作 → 设置运费模板」（分块 4306 @28715，处理函数 eR @25601）→ 弹窗（分块 2604 模块 64534 的 EditShippingTemplateModal @95235；模板列表 GET /api/edith/seller/list_carriage_template?pageNo=1&pageSize=1000 @96207；'
            + '提交体 {shippingTemplateId, itemShippingGrossWeights: [{itemId, shippingGrossWeight?}], isAsync, channel: 2, byModifyTool: true} @100182，POST @100391，transform:false 即线上驼峰，重量校验 @103693，应答读 taskId 与 failData）；没有抓到实时写请求，没有发过',
        live: null,
    },
    {
        id: 'ad.campaign.budget.set', method: 'POST', path: '/api/edith/ad/campaign/update/budget', risk: RISK.MONEY, undo: 'self', read: 'campaign', keys: ['budgetList'],
        check: (b) => {
            const list = b.budgetList;
            if (!Array.isArray(list) || list.length !== 1) return 'budgetList must be a list of exactly one campaign (the single-campaign write; the batch write carries 1 to N: src/ad/campaign-batch.mjs)';
            return budgetEntryProblem(list[0]);
        },
        note: '改一个计划的日预算 / 预算类型，立即生效（计划级没有次日生效，只有账户级有）；体里金额是分（元 × 100，两位小数以内），不限预算时没有 campaignDayBudget 键。页面限制 300–999999 元，计划可能有更高的下限'
            + '（点击成本场景为出价 × 10，一键起量未结束时不低于起量预算）；放量投放的计划不能设不限预算，简单投还要 wind_r2_unlimited_budget。调到低于当日已花 → 计划进入「计划预算不足」当日停投；不限预算 = 没有上限，风险最大。'
            + '写回读到的旧值即复原，已花出的钱不退。批量形式是另一个登记的写 ad.campaign.budget.batch_set（budgetList 多项，一个请求 1～10 个计划）；按金额 / 增幅 / 降幅只是页面弹窗里的前端计算器，不做。没有找到「预算只增不减」之类的规则（页面代码与规格里都没有）',
        evidence: 'ads-cf 推广管理的「预算」铅笔 → 「修改计划预算」弹窗（index.97c05c49.js 模块 4381 @2188410，保存函数 @2190494，请求 @2190695 {budgetList: [{campaignId, campaignDayBudget, limitDayBudget}]}，'
            + '封装是模块 47331 @3672049 POST campaign/update/budget）；界限 d3 在模块 10155 @3357122，单元格模块 38445 @2186439（预填 originCampaignDayBudget）；页面代码，缺省无 transform（线上驼峰）。'
            + '2026-10-15 真实发过两次（经书面约定，对象是 trial-create 刚建、已暂停的验证计划）：300→350 元与 350→300 元，体与预览逐字节相同 {budgetList: [{campaignId, campaignDayBudget: 35000 | 30000, limitDayBudget: 1}]}，'
            + '答 code 0 success true「成功」，r2/ad/detail 读回 campaignDayBudget 与 limitDayBudget 一致、计划仍是暂停（VALIDATION F44）；不限预算与更高 / 更低的取值没有真实发过',
        live: { date: '2026-10-15', section: '三十四' },
        http: { date: '2026-10-15', section: '三十四' },   // accepted over direct HTTP: VALIDATION F50 (five sends, the acceptance runs, all VERIFIED_SUCCESS)
    },
    {
        id: 'ad.campaign.bid.set', method: 'POST', path: '/api/edith/ad/update/bid_v2', risk: RISK.MONEY, undo: 'self', read: 'campaign', keys: ['campaignList'],
        http: { date: '2026-10-16', section: '三十四' },   // accepted over direct HTTP: VALIDATION F61 (the ROI change of a paused plan 4.56 → 4.60 from a session file, the debug port unreachable)
        check: (b) => {
            const list = b.campaignList;
            if (!Array.isArray(list) || list.length !== 1) return 'campaignList must be a list of exactly one campaign (the single-campaign write; the batch write carries 1 to N: src/ad/campaign-batch.mjs)';
            return bidEntryProblem(list[0]);
        },
        note: '改一个简单投计划的 ROI（V2「修改出价」弹窗，账号有 ark_ad_r2_new_customer 时页面用它）：constraintValue 是 ROI × 100 的整数（ROI 3.5 → 350），页面限 0.1–100（ROI 类目标）。'
            + '计划已开启新客快投时页面会同时按新 ROI 重算并发送新客快投的三个联动字段（出价 × 100、系数两位小数），体里要么三个都带要么都不带；只发 constraintValue 与页面不一致。'
            + '页面原话「本次出价的修改也会计入赔付规则限制的出价次数」：每改一次是不可复原的副作用（写回旧 ROI 不会减去这次计数）；ROI 越低花得越多。放量投放的计划页面只显示「智能出价」没有铅笔。'
            + '不做：旧弹窗 campaign/update/constraint_value（账号没有 ark_ad_r2_new_customer 时页面用它，体 {campaignIds, constraintValue}，单条弹窗的 100 * 输入有浮点噪声）、标准投计划（要发直播快投 / 搜索快投联动）；批量形式是另一个登记的写 ad.campaign.bid.batch_set',
        evidence: 'ads-cf 推广管理（简单投表）「出价」铅笔 → V2 弹窗 CampaignFastBidEditModalV2（index.97c05c49.js 模块 80823 @2197523；联动 en @2201030、el @2200140、保存 ec @2202913 的请求 @2203002，'
            + '封装是模块 47331 @3672264 POST update/bid_v2，注意路径没有 campaign/ 段）；系数函数 xv / lj / jy 在模块 25748 @3390198，常量在模块 57922 @3250024，上限 RK 在模块 11648 @3716166，界限 tP 在模块 73708 @3568175；'
            + '出价单元格 CampaignFastBid @2209070；页面代码，缺省无 transform（线上驼峰）。2026-10-15 真实发过一次（经书面约定、操作者点名确认这条命令，对象是 trial-create 刚建、已暂停的验证计划）：'
            + 'ROI 4.56 → 4.60，体与只读整条跑逐字节相同 {campaignList: [{campaignId, constraintValue: 460}]}（新客快投关闭，只带出价），答 code 0 success true「成功」，r2/ad/detail 读回 constraintValue 456 → 460、新客快投三项没动、计划仍暂停（VALIDATION F45）；'
            + '新客快投联动的形状（newCustomerFlag 1）没有真实发过；这一次发送先被权限分类器拦下过一次（没有发出），操作者点名这条命令后才执行',
        live: { date: '2026-10-15', section: '三十四' },
    },
    {
        id: 'ad.campaign.budget.batch_set', method: 'POST', path: '/api/edith/ad/campaign/update/budget', risk: RISK.MONEY, undo: 'self', read: 'campaign', keys: ['budgetList'],
        check: (b) => batchListProblem(b.budgetList, 'budgetList', budgetEntryProblem),
        note: '批量改计划的日预算 / 预算类型（推广管理批量条「批量修改 → 修改预算」）：与单条同一个接口 POST campaign/update/budget，budgetList 为所选每个计划一项（键序 campaignId、limitDayBudget、campaignDayBudget，不限预算时没有 campaignDayBudget），'
            + '每一项的规则与单条逐字相同（300–999999 元、金额是分 = 元 × 100、一项一个计划、计划 ID 不重复）；一个请求 1～10 个计划——页面代码没有上限，10 是本工具的保守值，真实跑过再放大。'
            + '**页面忽略应答的 data，应答里没有逐条结果；一部分计划失败时平台怎么答，页面代码与规格都没有（只有真实请求能回答）**，所以成败完全靠逐条读回，命令每组写完逐个读回，任何一组不是全部读回成功就停、后面的组不发。'
            + '涉及资金：调高 → 当日可花更多；调到低于当日已花 → 计划当日停投；不限预算 = 没有上限；计划级立即生效。撤销是写回读到的旧值（self），已花出的钱不退。'
            + '「按金额 / 增幅 / 降幅」只是页面弹窗里的前端计算器，请求里只有最终每个计划的值，本写同样只收每个计划的最终值',
        evidence: 'ads-cf 推广管理批量条 CampaignBatchActions（index.97c05c49.js idx@2051506）「批量修改 → 修改预算」→ CampaignDayBudgetBatchEditModal（idx@1996654，标题「修改预算」），'
            + '请求 idx@2001181：POST campaign/update/budget {budgetList: 所选每个计划一项，键序 campaignId、limitDayBudget、campaignDayBudget}，封装与单条相同（模块 47331 @3672049，缺省无 transform，线上驼峰）；'
            + '应答 data 被忽略，成功 toast「预算设置成功」，随后 fetchCampaignList()（规格 ads-edit.md §3.1 第 2、3 点，§7 第 2 点）。页面代码；2026-10-21 真实各发过（预算 300→350→300 各一次、ROI 456→460 一次，每次一个计划，应答 code 0 / success true / 没有 data，读回逐项一致，VALIDATION F72）——一个请求里有两个以上计划没验证（同一商品只能有一个简单投计划）；没有抓到页面自己的实时请求',
        live: { date: '2026-10-21', section: 'F72' },
        http: { date: '2026-10-21', section: 'F74' },   // accepted over direct HTTP: VALIDATION F74 (an acceptance run: one campaign, 300 -> 350 -> 300, session file and the debug port unreachable)
    },
    {
        id: 'ad.campaign.bid.batch_set', method: 'POST', path: '/api/edith/ad/update/bid_v2', risk: RISK.MONEY, undo: 'self', read: 'campaign', keys: ['campaignList'],
        check: (b) => batchListProblem(b.campaignList, 'campaignList', bidEntryProblem),
        note: '批量改简单投计划的 ROI（推广管理批量条「修改出价」，账号有 ark_ad_r2_new_customer 时页面用 V2 批量）：与单条同一个接口 POST update/bid_v2（路径没有 campaign/ 段），campaignList 为所选每个计划一项，'
            + '每一项与单条同形——{campaignId, constraintValue（ROI × 100）}，计划已开新客快投时再带页面按新 ROI 重算的三个联动字段（要么三个都带要么都不带）；每一项的规则与单条逐字相同，计划 ID 不重复；一个请求 1～10 个计划（页面代码没有上限，10 是本工具的保守值）。'
            + '**页面忽略应答的 data，应答里没有逐条结果，部分失败时平台怎么答没见过**，成败完全靠逐条读回；命令每组写完逐个读回，任何一组不是全部读回成功就停、后面的组不发。'
            + '**页面原话「本次出价的修改也会计入赔付规则限制的出价次数」：每个计划每改一次都是不可复原的副作用（写回旧 ROI 不会减去这次计数）——批量一次就是一批**，所以命令先读、先判，已经是目标值的计划不发，并有 --plan 只读预览；不做「先试一下再改回」。'
            + '页面的批量出价禁用：含放量投放、搜索手动 / 点击成本、命中账户成本保障的计划（命令按计划拒绝前两类，账户成本保障与单条一样没有复现）；标准投的批量出价要发直播快投 / 搜索快投联动，不做。ROI 越低花得越多',
        evidence: 'ads-cf 推广管理批量条 CampaignBatchActions（index.97c05c49.js idx@2051506）「批量修改 → 修改出价」：promotionType==标准投 || ark_ad_r2_new_customer → V2 批量（idx@2010689），请求 idx@2015689：'
            + 'POST update/bid_v2 {campaignList: 每个所选计划一项，每项与单条同形，只发 newBid!==undefined 的计划}，联动算法同单条（en / el，模块 25748 @3390198）；批量禁用条件含放量投放、搜索手动 / 点击成本、命中账户成本保障；'
            + '应答被忽略，toast「已成功修改出价」，fetchCampaignList()（规格 ads-edit.md §3.2 第 1、2、4、5 点，§7 第 2 点）。页面代码；2026-10-21 真实各发过（预算 300→350→300 各一次、ROI 456→460 一次，每次一个计划，应答 code 0 / success true / 没有 data，读回逐项一致，VALIDATION F72）——一个请求里有两个以上计划没验证（同一商品只能有一个简单投计划）；没有抓到页面自己的实时请求',
        live: { date: '2026-10-21', section: 'F72' },
        http: { date: '2026-10-21', section: 'F74' },   // accepted over direct HTTP: VALIDATION F74 (an acceptance run: one campaign, ROI 4.56 -> 4.60, session file and the debug port unreachable)
    },
    {
        id: 'ad.campaign.pause.batch_set', method: 'POST', path: '/api/edith/ad/campaign/update/status', risk: RISK.MONEY, undo: 'ad.campaign.status', read: 'campaigns', keys: ['actionType', 'campaignIds'],
        check: (b) => {
            if (b.actionType !== 2) return `actionType must be 2 (暂停): the batch form is built for pausing only — resume starts spending and delete cannot be undone, both stay one request per campaign (got ${JSON.stringify(b.actionType)})`;
            const ids = b.campaignIds;
            if (!Array.isArray(ids) || ids.length < 1 || ids.length > BATCH_MAX) {
                return `campaignIds must be a list of 1 to ${BATCH_MAX} campaigns (one request of the batch bar; ${BATCH_MAX} is this tool's own limit per request, the page's code has none)`;
            }
            const seen = new Set();
            for (const x of ids) {
                if (!Number.isSafeInteger(x) || x <= 0) return `a campaign id is a positive whole number (got ${JSON.stringify(x)})`;
                if (seen.has(x)) return `campaignIds carries campaign ${x} twice: one entry per campaign`;
                seen.add(x);
            }
            return null;
        },
        note: '批量暂停乘风计划（推广管理批量条「暂停」）：与单条同一个接口 POST campaign/update/status，体 {actionType: 2, campaignIds: [所选每个计划]}，页面传数字 ID；一个请求 1～10 个计划——页面代码没有上限，10 是本工具的保守值。'
            + '暂停是幂等的、可用单条启用撤销（撤销 = ad.campaign.status 的 actionType 1，**启用会重新开始花钱**）；页面确认文案「暂停后，推广计划下的所有推广单元均会被暂停投放」，所以暂停一个计划同时暂停它下面的所有单元。'
            + '**页面不读应答的 data，应答里没有逐条结果；一部分计划失败时平台怎么答，页面代码与规格都没有（规格 §7 第 2 点建议只发单元素）**，所以成败完全靠读回（列表行 campaignEnable 0）。'
            + '与批量改预算 / ROI 不同，这里一组读回不全成功**不**终止整个运行——紧急暂停时先把别的组暂停掉，没暂停成的行在结果里列出（再用单条 campaign-status 或重跑）；登录失效 / 风控 / 请求可能已发出而无应答仍是硬停。批量只做暂停，启用与删除不在批量形态里',
        evidence: 'ads-cf 推广管理批量条 CampaignBatchActions（index.97c05c49.js）「开启 / 暂停 / 删除」（idx@2052976 / @2053956，规格 ads-edit.md §3.17），与单条行开关同一个 campaign/update/status，体 {actionType: 1|2|3, campaignIds}（SQ）；'
            + '读回 = 列表行 campaignEnable / campaignFilterState（规格 §3.17）。页面代码；2026-10-21 真实发过一次（一个计划的批量暂停，应答 code 0 / success true / 没有 data，读回 campaignEnable 1 → 0，VERIFIED_SUCCESS，VALIDATION F73）——一个请求里有两个以上计划没验证；没有抓到页面自己的实时请求',
        live: { date: '2026-10-21', section: 'F73' },
        http: { date: '2026-10-21', section: 'F74' },   // accepted over direct HTTP: VALIDATION F74 (an acceptance run: one campaign, session file and the debug port unreachable)
    },
    {
        id: 'ad.campaign.time_type.set', method: 'POST', path: '/api/edith/ad/campaign/update/time-type', risk: RISK.MONEY, undo: 'self', read: 'campaigns', keys: ['campaignList'],
        check: (b) => {
            const list = b.campaignList;
            if (!Array.isArray(list) || list.length !== 1) return 'campaignList must be a list of exactly one campaign (one request per campaign; the batch modal is not built)';
            const x = list[0];
            if (!x || typeof x !== 'object' || Array.isArray(x)) return 'a campaignList entry must be an object';
            const extra = Object.keys(x).filter((k) => !['id', 'startTime', 'expireTime'].includes(k));
            if (extra.length) return `the entry carries ${extra.join(', ')}, which the page's entry {id, startTime, expireTime} does not (the key is id, not campaignId; there is no timeType)`;
            if (!Number.isSafeInteger(x.id) || x.id <= 0) return 'id must be the campaign\'s id, a positive whole number';
            const day = (v) => {
                const t = typeof v === 'string' ? Date.parse(`${v}T00:00:00Z`) : NaN;       // only the exact text of a real calendar day survives the round trip below
                return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === v;
            };
            if (!day(x.startTime)) return 'startTime must be a calendar day YYYY-MM-DD';
            if (!day(x.expireTime)) return 'expireTime must be a calendar day YYYY-MM-DD (长期投放 is 2919-01-01)';
            return x.expireTime < x.startTime ? 'expireTime is before startTime' : null;
        },
        note: '改标准投计划的投放日期（起止 YYYY-MM-DD，长期投放写哨兵 2919-01-01，没有 timeType 键，键是 id 不是 campaignId）。页面只在标准投的详情抽屉「投放时间」与批量条「修改日期」里发它，简单投页面从不发——本写只对标准投计划发，'
            + '命令发送前拒绝简单投计划。页面规则：结束日不早于今天、已开始的计划开始日期不可改（命令不改开始日，原样带回）、组合投放的计划不可改。延长结束日 / 改长期 = 之后持续花钱；已结束的计划能否靠改结束日复活没有验证。写回读到的旧结束日（或长期）即复原',
        evidence: 'ads-cf 推广管理标准投详情抽屉「设置」的「投放时间」行 → ExpireTime（index.97c05c49.js 模块 18503 @1890439，行定义 @1899123，请求 @1892243 {campaignList: [{id, startTime, expireTime: end || nh}]}，'
            + '封装是模块 47331 @3672320 POST campaign/update/time-type；哨兵 nh = "2919-01-01" 在模块 44666 @3045179）；页面代码；账号没有计划，没有抓到实时请求。简单投页面没有这个入口（批量条 show:!简单投，详情抽屉没有该行）。'
            + '2026-10-15 真实发过一次（经书面约定，对象是 standard-create 刚建、已暂停的验证计划）：体 {campaignList: [{id, startTime: 开始日不变, expireTime: "2026-10-31"}]}，答 code 0 success true、data 只有 successCnt，'
            + 'GET ad/detail 读回 expireTime 2919-01-01 → 2026-10-31、startTime 不变，VERIFIED_SUCCESS（VALIDATION F46）；改回长期投放（expireTime 2919-01-01）同日在笔记加热的验证计划上真实发过一次，读回 2026-10-31 → 2919-01-01、VERIFIED_SUCCESS（VALIDATION F48；读回的 timeType 在改过日期后是 1 而不是创建时的 0）',
        live: { date: '2026-10-15', section: '三十四' },
        http: { date: '2026-10-15', section: '三十四' },   // accepted over direct HTTP: VALIDATION F50 (five sends, the acceptance runs, all VERIFIED_SUCCESS)
    },
    {
        id: 'ad.campaign.rename', method: 'POST', path: '/api/edith/ad/campaign/name', risk: RISK.INTERNAL, undo: 'self', read: 'campaigns', keys: ['campaignId', 'campaignName'],
        check: (b) => {
            if (!Number.isSafeInteger(b.campaignId) || b.campaignId <= 0) return 'campaignId must be the campaign\'s id, a positive whole number';
            if (typeof b.campaignName !== 'string' || b.campaignName.trim() === '') return 'campaignName must be a non-empty text (the page: 请填写计划名称)';
            return b.campaignName.length > 50 ? `campaignName is ${b.campaignName.length} characters; the page takes at most 50 (计划名称字数不能超过 50 字)` : null;
        },
        note: '改标准投计划的名称（页面发未 trim 的原文；校验是 trim 后非空、.length ≤ 50）；不涉及资金与买家，改回旧名即复原。页面只在标准投表与标准投详情抽屉的标题处有铅笔，简单投的标题是商品 / 直播间名、没有重命名——命令发送前拒绝简单投计划',
        evidence: 'ads-cf 推广管理标准投表计划名旁的铅笔与标准投详情抽屉标题（CampaignName 模块 42870 @2223048）→「修改计划名称」弹窗（index.97c05c49.js 模块 65011 @2225100，保存 @2225642，'
            + '请求 @2225655 {campaignId, campaignName}，封装是模块 47331 @3671993 POST campaign/name）；页面代码。'
            + '2026-10-15 真实发过一次（经书面约定，对象是 standard-create 刚建、已暂停的验证计划）：体与只读整条跑逐字节相同 {campaignId, campaignName}，答 code 0 success true「成功」，详情读回名称摘要一致，VERIFIED_SUCCESS（VALIDATION F46）',
        live: { date: '2026-10-15', section: '三十四' },
        http: { date: '2026-10-15', section: '三十四' },   // accepted over direct HTTP: VALIDATION F50 (five sends, the acceptance runs, all VERIFIED_SUCCESS)
    },
    {
        id: 'ad.campaign.new_customer.set', method: 'POST', path: '/api/edith/ad/campaign/update/new_customer', risk: RISK.MONEY, undo: 'self', read: 'campaign', keys: ['campaignList'],
        check: (b) => {
            const list = b.campaignList;
            if (!Array.isArray(list) || list.length !== 1) return 'campaignList must be a list of exactly one campaign (one request per campaign; the batch modal is not built)';
            const x = list[0];
            if (!x || typeof x !== 'object' || Array.isArray(x)) return 'a campaignList entry must be an object';
            const extra = Object.keys(x).filter((k) => !['campaignId', 'newCustomerFlag', 'newCustomerConstraintValue', 'newCustomerBidRatio'].includes(k));
            if (extra.length) return `the entry carries ${extra.join(', ')}, which the page's entry {campaignId, newCustomerFlag, newCustomerConstraintValue, newCustomerBidRatio} does not`;
            if (!Number.isSafeInteger(x.campaignId) || x.campaignId <= 0) return 'campaignId must be the campaign\'s id, a positive whole number';
            if (![1, 2].includes(x.newCustomerFlag)) return 'newCustomerFlag must be 1 (开启) or 2 (关闭)';
            if (x.newCustomerFlag === 2) return 'newCustomerConstraintValue' in x || 'newCustomerBidRatio' in x ? 'a switch-off carries only newCustomerFlag 2 (the page sends no bid or ratio)' : null;
            if (!Number.isSafeInteger(x.newCustomerConstraintValue) || x.newCustomerConstraintValue < 10 || x.newCustomerConstraintValue > 10000) {
                return `newCustomerConstraintValue (the bid × 100) must be a whole number from 10 (0.1) to 10000 (100), the page's clamp (got ${JSON.stringify(x.newCustomerConstraintValue)})`;
            }
            const r = x.newCustomerBidRatio;
            if (typeof r !== 'number' || !(r > 0 && r < 2) || Math.round(r * 100) / 100 !== r) {
                return `newCustomerBidRatio must be a factor above 0 and below 2 with at most two decimals, round(1 − percent / 100, 2) of the page (got ${JSON.stringify(r)})`;
            }
            return null;
        },
        note: '开启 / 修改 / 关闭简单投计划的新客快投：开启时 newCustomerConstraintValue 是新客出价 × 100（ROI 类即新客 ROI，页面由「降低 N%」得出：round(计划 ROI × (1 − N/100), 2)，夹到 0.1–100），'
            + 'newCustomerBidRatio 是系数两位小数（降 20% → 0.8），N 为 10（有 new_customer_ratio_personalized_recommendation 时 5）到 99 的整数；关闭只发 newCustomerFlag 2。'
            + '开启后新客按系数单独出价，会改变花费结构，之后改计划 ROI 时新客出价随之联动；可关可改回。简单投页面需要 ark_ad_r2_new_customer，组合投放的计划不可开。页面关闭前有二次确认。标准投计划、批量形式不做',
        evidence: 'ads-cf 推广管理简单投表「新客快投状态」列的铅笔（NewCustomerQuickState 模块 61408 @2235486，谓词 Kt 模块 75538 @3154054）→ 详情抽屉「新客快投」页签 NewCustomer（index.97c05c49.js 模块 18503 @1970172，'
            + '保存 Y @1973870 的请求 {campaignList: [{campaignId, newCustomerFlag, newCustomerConstraintValue, newCustomerBidRatio}]}，封装是模块 47331 @3673852 POST campaign/update/new_customer）；'
            + '系数函数模块 25748 @3390198，最低百分比 H5；页面代码；账号没有计划，没有抓到实时请求',
        live: null,
    },
    {
        id: 'ad.campaign.qcpx.set', method: 'POST', path: '/api/edith/ad/campaign/update/qcpx', risk: RISK.MONEY, undo: 'self', read: 'campaign', keys: ['qcpxFlag', 'campaignIdList'],
        check: (b) => {
            if (![1, 2].includes(b.qcpxFlag)) return 'qcpxFlag must be 1 (已开启) or 2 (待开启, how the page switches it off): the page never sends 0';
            const ids = b.campaignIdList;
            if (!Array.isArray(ids) || ids.length !== 1) return 'campaignIdList must be a list of exactly one campaign (one request per campaign; the batch modal is not built)';
            return Number.isSafeInteger(ids[0]) && ids[0] > 0 ? null : 'a campaign id is a positive whole number';
        },
        note: '开启 / 关闭一个计划的智能优惠券（qcpxFlag 1 已开启，2 待开启 = 关闭，体里的列表键是 campaignIdList）。页面文案：开启后「平台全额出资」补贴优惠券、预估商品成交平均提升 20%–50%——买家看得到、平台出资，是否影响商家佣金 / 结算没有说；'
            + '页面入口需要简单投 wind_r2_qcpx（标准投 chengfeng_qcpx）且 user/info 的 isFriendlySeller，qcpxFlag 为 0（不支持）的计划没有铅笔；页面已是目标值的不发，应答 data.campaignIdList 是实际生效的计划。可开可关。批量形式不做',
        evidence: 'ads-cf 推广管理简单投表「智能优惠券」列的铅笔（CampaignDiscountCoupon 模块 1437 @2192110，列显示条件 wind_r2_qcpx && isFriendlySeller 在 index @2562000 一带的列定义）→ 弹窗 CampaignDiscountCouponModal'
            + '（index.97c05c49.js 模块 52881 @2193980，保存 x @2194783 的请求 @2195050 {qcpxFlag, campaignIdList}，封装是模块 47331 @3674107 POST campaign/update/qcpx；枚举 MF 在模块 1143 @3251720）；页面代码；账号没有计划，没有抓到实时请求',
        live: null,
    },
    {
        id: 'coupon.template.end', method: 'DELETE', path: '/api/edith/coupon/templates/*', risk: RISK.BUYER_VISIBLE, undo: null, read: 'coupon', noBody: true,
        // the registry's `*` matches any one segment — "v2" and "edit" are the list / create / edit endpoints, not templates: the check holds the segment to a template id
        check: (b, q, pathname) => couponEndProblem(pathname),
        note: '结束一张券模板：买家不能再领取，页面没有恢复 / 暂停，不能撤销（新券是新模板、新 id）；已被领取的券是否收回页面没说（推断：不收回，粉丝券被重叠终止时的对话框写「用户已领取的薯券不受影响」）；'
            + '页面只对 待领取 / 领取中 的券给「结束」，渠道 40 / 2 / 49 不显示、62 / 78 置灰带提示、44 弹警告而不发请求，命令发送前同样拒绝；开着自动续期的券结束后会不会停止续期页面没说。'
            + '读回：display_status 变 3 / 4（已结束）且 create_info.finish_ts_second 有值；没有体、没有查询串',
        evidence: 'promotionark 券管理列表行「结束」（分块 884.9cef207d.js 模块 72959 @19800-23800：确认框「确认要结束该优惠券吗?」→ jQ({templateId})，成功提示「操作成功!」后刷新）；'
            + '请求函数 5370.d3c707a6.js 模块 49942 的 s（http.del(origin + "/api/edith/coupon/templates/" + templateId, {resourceParams}) @3130-3330，无体）；页面代码，没有抓到实时请求',
        live: null,
    },
    {
        id: 'coupon.template.edit', method: 'PUT', path: '/api/edith/coupon/templates/edit', risk: RISK.MONEY, undo: 'coupon.template.end', read: 'coupon',
        keys: ['essential_info', 'claim_time_config', 'grads_discount', 'use_time_config', 'user_member_limit', 'amount_config', 'user_limit', 'advanced_config', 'frontend_version'],
        check: (b) => couponEditProblem(b),
        note: '改一张 待领取 / 领取中 的券模板：面额由商家承担，曝光 = 发行总量 × 面额（发行总量 -1 即不限量，没有上限），买家立即看到新条款；页面保存的是整张表单（不是改动的字段），所以命令先读模板、用页面的 v / d / g 重建表单、'
            + '叠上改动、跑页面的校验再发，发出的体里不是调用方要改的字段若与模板现值不同（比如使用时间不等于领取时间的券，页面会把它存成同领取时间；窗口不到 720 小时的自动续期会被页面关掉）命令发送前拒绝。'
            + '页面的锁：渠道 / 适用范围 / 生效人群 / 发放方式在编辑里置灰；进行中还锁领取时间、使用时间与券面额；进行中限量只能增加（发行总量与每人限领），原来不限量的不能改成限量；本命令不做商品增删、粉丝专享券（保存会终止重叠的其它粉丝券）、分阶段发放，也不发适用范围为指定商品的券的编辑（页面保存时 item_limit 带不带没有抓过实时请求）。'
            + '撤销：把改过的字段改回（进行中只能增加的字段改不回）；止损是 coupon.template.end。体里不带 price_risk 与 related_templates，frontend_version 是入口标签（列表的编辑没有查询串，所以是空串）；券面名称（template_name）是页面隐藏字段，Formily 丢弃，不发。'
            + '读回：模板行的各项条款逐项比对（活动名称、领取 / 使用时间、面额与门槛、总量与限领、自动续期 / 提醒）',
        evidence: 'promotionark 券管理列表行「编辑」（路由 CouponEdit，表单 5014.270564cb.js 模块 71658：PUT 在 @132648-132967，体 = sY(form) + essentialInfo.templateId + frontendVersion，transform:true）；'
            + '体构造 44.da2e988e.js 模块 87889 的 sY @14461-17782，编辑表单的初值 v @19034-20991 / d @17785-18825 / g @21644-22496（读 GET coupon/templates/v2?template_ids=<id> 的那一行）；'
            + '锁 5014.270564cb.js @86166-86490（disabled: isOngoing 在券面额上），校验 15560 模块 @24813-38437（validateTotalStock / validateUserClaimTotalAmount 的 isEdit·isOngoing）；'
            + '编辑按钮 884.9cef207d.js @19800（z7 渠道 且 display_status 1 / 2）。页面代码，没有抓到实时请求；账号没有 待领取 / 领取中 的券，行结构按页面代码',
        live: null,
    },
    {
        id: 'coupon.template.create', method: 'POST', path: '/api/edith/coupon/templates/v2', risk: RISK.MONEY, undo: 'coupon.template.end', read: 'coupon',
        keys: ['essential_info', 'claim_time_config', 'grads_discount', 'use_time_config', 'user_member_limit', 'amount_config', 'item_limit', 'advanced_config', 'price_risk', 'frontend_version', 'related_templates'],
        check: (b) => couponCreateProblem(b),
        note: '新建一张券模板（只做渠道 1001 全网自动推广券与 48 店铺新客券）：建成即生效——领取窗口一到买家就能领；面额由商家承担，曝光 = 发行总量 × 面额，发行总量 -1（页面默认）没有上限；'
            + '撤销是 coupon.template.end（已被领取的券是否收回页面没说）。守卫把体限定为页面的创建体：只做满减（discount_type 0、一档、金额整元 ×100）、48 无门槛且每人限领 1 张且生效人群 5、'
            + 'price_risk 恒为 {}、related_templates 恒为 []（页面对店铺通用范围预勾选并同步创建粉丝券与复购券，一个请求可建三个模板——本工具从不勾选）、advanced_config 不带 original_template_id（那是复制）、'
            + '不带任何「继续 / 绕过」类标志；user_member_limit 在 1001 上是 {}（页面的 Formily 丢弃隐藏控件的值，平台默认没有陈述，真实模板读回是 1 / 1 全部用户，推断）；'
            + 'essential_info 不带 template_name（页面隐藏字段被丢弃，推断自 Formily 的规则，没有抓包证实）；frontend_version 是入口标签。读回：模板行逐项比对，新 id 取自应答 template_ids[0]，应答没有就是 INDETERMINATE',
        evidence: 'promotionark 券创建页（路由 CouponCreate，表单 5014.270564cb.js 模块 71658：提交 @132564-133362，体 = sY(form) + priceRisk {} + frontendVersion + relatedTemplates，POST 在 44.da2e988e.js 模块 11730 @40027-40251，transform:true）；'
            + 'sY = 44.da2e988e.js 模块 87889 @14461-17782，用页面自己的构造函数离线跑过的逐字节样例见 specs-round19/marketing.md（仓库外 ~/Desktop/xiaohongshu-engineering-evidence/） 附录 A.1（1001 / 48 / 39 / 42 / 20 五个与本命令的构造逐字节相同）；'
            + '校验 15560 模块 @24813-38437（领取窗口 ≤ 2 年、面额整数 0～990000 元、比例 1%～70%、48 的最低面额 GET coupon/newcomer/min_discount 与同期唯一 GET coupon/newcomer/template）；'
            + '2026-09-29 误当读发过两次（VALIDATION §二十二：写请求发送 2 次、拒绝 2 次、事后核对未发现变更），读守卫继续拒绝这条路径的 POST。页面代码，没有抓到实时请求',
        live: null,
    },
    {
        id: 'promotion.group.active', method: 'POST', path: LONG_TASK_SUBMIT_PATH, risk: RISK.BUYER_VISIBLE, undo: 'self', read: 'promotion-groups',
        keys: ['task_name', 'module_name', 'input', 'subsystem_alias'],
        check: longTaskCheck({
            taskName: 'promotion_active_group', moduleName: 'jpromotion-service-longtask',
            extra: (e) => {
                const stray = Object.keys(e).filter((k) => k !== 'group_id' && k !== 'active');
                if (stray.length) return `extra carries ${stray.join(', ')}: this task is given group_id and active only (the page has no continue / bypass flag on it and none is sent)`;
                const id = e.group_id;
                if (!((typeof id === 'string' && /^(?=.*\d)[A-Za-z0-9_-]{1,64}$/.test(id)) || (Number.isSafeInteger(id) && id > 0))) {
                    return `group_id must be the activity's id as the list has it (text of letters, digits, - and _ with at least one digit, or a positive whole number; got ${JSON.stringify(id)})`;
                }
                return e.active === 'offline' || e.active === 'online' ? null : `active must be "offline" (暂停) or "online" (继续) (got ${JSON.stringify(e.active)})`;
            },
        }),
        note: '暂停 / 继续一个单品特价或限时抢购促销（长任务 promotion_active_group，HTTP 应答只证明任务被接受，任务结果与促销的状态都靠后续的读）：买家可见——按规格暂停期间买家不再享受这个活动的价格，继续后恢复；不动资金与库存（规格推断，没有真实验证）。'
            + '页面的门（行内按钮由页面自己按状态与时钟算，服务端不下发 actions）：单品特价在未结束时可暂停 / 继续；限时抢购只能在开始前暂停 / 继续（页面文案：限时抢购活动开始后不能暂停、删除、修改活动时间）；已结束的只有查看 / 复制 / 删除；有任务在跑（taskStatus 1，页面显示「校验中」）时没有任何按钮。'
            + '页面的轮询器在任务结束（status 3）时就 resolve，页面自己不读 result.success，所以读回才算数。撤销 = 反向的另一个值（暂停 ↔ 继续，限时抢购只能在开始前）。没有「继续 / 绕过」类标志：守卫拒绝 extra 里带别的键',
        evidence: 'promotionark 单品特价列表「暂停 / 继续」：分块 5109.8cbee431.js 模块 42724 的 p（@37690-37831，task_name promotion_active_group、module_name jpromotion-service-longtask、input.extra {group_id, active}）、确认框 handlePause @39050 / handleContinue @40154、行内动作 ew @35135-36421；'
            + '长任务启动器分块 4665.b3588cff.js 模块 36864 的 m（@1105-1339：POST long_task/task/submit，补 subsystem_alias ark，头 x-subsystem: ark）与 v（@1340：GET long_task/task/detail）、轮询器分块 4378.2dbd8460.js 模块 82025（status 3 resolve，4 / 5 reject）；'
            + '页面代码，没有抓到实时请求，账号没有这类促销，任务完成的真实应答没见过（agent-evidence/marketing.md §3.3）',
        live: null,
    },
    {
        id: 'promotion.group.delete', method: 'DELETE', path: '/api/edith/promotion/group/*', risk: RISK.BUYER_VISIBLE, undo: null, read: 'promotion-groups', noBody: true,
        check: (b, q, pathname) => {
            const id = /^\/api\/edith\/promotion\/group\/([^/]+)$/.exec(typeof pathname === 'string' ? pathname : '')?.[1];
            return id !== undefined && /^(?=.*\d)[A-Za-z0-9_-]{1,64}$/.test(id) ? null
                : 'the activity id in the path must be text of letters, digits, - and _ with at least one digit (the list\'s 活动ID; a word such as "display" is not one)';
        },
        note: '删除一个促销活动（单品特价 / 限时抢购，也是直播间秒杀「删除」用的同一个接口）：不可恢复（页面：删除后该直播间秒杀将结束，且不可恢复；要回来只能重新创建）；运行中的单品特价被删除即结束，买家立即失去优惠；限时抢购开始后页面不给删除（限时抢购活动开始后不能暂停、删除、修改活动时间）。'
            + '没有请求体、没有查询串；列表没有「已删除」视图，所以读回只能看到行消失，最多 ACCEPTED_UNVERIFIED',
        evidence: 'promotionark 模块 2116（分块 3924.d0cfd8ca.js @66755-67059：http.del(origin + /api/edith/promotion/group/ + id, {resourceParams: {group_id}, transform:false})）；调用点：单品特价列表 handleDelete（分块 5109 模块 42724 @38456-38890，确认框「确定要删除促销活动：<名称>吗？」）、'
            + '直播间秒杀 V3 管理页（分块 7251.159a0022.js 模块 21201 @24219-24472，「删除后该直播间秒杀将结束，且不可恢复。」）、经典列表（分块 3924 @62629-62926）与最早的页面（@11290）；页面代码，没有抓到实时请求（agent-evidence/marketing.md §3.4）',
        live: null,
    },
    {
        id: 'promotion.presale.end', method: 'PUT', path: '/api/edith/promotion/group/*/active_new', risk: RISK.BUYER_VISIBLE, undo: null, read: 'promotion-group-state', keys: ['action'],
        check: (b, q, pathname) => {
            const id = /^\/api\/edith\/promotion\/group\/([^/]+)\/active_new$/.exec(typeof pathname === 'string' ? pathname : '')?.[1];
            if (id === undefined || !/^(?=.*\d)[A-Za-z0-9_-]{1,64}$/.test(id)) return 'the activity id in the path must be text of letters, digits, - and _ with at least one digit (the 定金预售 list\'s 活动ID)';
            return b.action === 'offline' ? null : `action must be "offline" (结束): the page's 结束 button sends nothing else on this path (got ${JSON.stringify(b.action)})`;
        },
        note: '结束一个定金预售活动（页面只给「结束」，没有重新开始）：不可撤销；买家可见；页面文案：结束后已付定金的商品仍需履行定金预售承诺（进行中时的确认框原话；已付定金的订单平台怎样处理没写）。页面只对状态 0 未开始 / 1 进行中给「结束」，已结束（2）只有查看 / 复制。体只有 {action: "offline"}',
        evidence: 'promotionark 定金预售管理页：分块 5108.e1ba0fbd.js 模块 67182（@13740-14100：http.put("/api/edith/promotion/group/" + id + "/active_new", {action: "offline"}, {resourceParams: {group_id}, transform:true})，成功提示「结束成功」）；'
            + '行动作 O1、确认框文字 yS / l2 在分块 5400.5fc89e51.js 模块 87021（@3900 / @4708-4856）；列表是 GET promotion/group/display（模块 65780）；页面代码，没有抓到实时请求，账号没有定金预售（agent-evidence/marketing.md §3.4 末段）',
        live: null,
    },
    {
        id: 'live_flash.group.active', method: 'PUT', path: '/api/edith/live-flash/group/*/active', risk: RISK.BUYER_VISIBLE, undo: 'self', read: 'live-flash', keys: ['action'],
        check: (b, q, pathname) => {
            const id = /^\/api\/edith\/live-flash\/group\/([^/]+)\/active$/.exec(typeof pathname === 'string' ? pathname : '')?.[1];
            if (id === undefined || !/^(?=.*\d)[A-Za-z0-9_-]{1,64}$/.test(id)) return 'the activity id in the path must be text of letters, digits, - and _ with at least one digit (the 直播间秒杀 list\'s 活动ID)';
            return b.action === 'offline' || b.action === 'online' ? null : `action must be "offline" (暂停) or "online" (继续) (got ${JSON.stringify(b.action)})`;
        },
        note: '暂停 / 继续一个直播间秒杀（同步 PUT，不是长任务）：买家可见——直播间里的秒杀价与秒杀库存随之停用 / 恢复；两个方向互为撤销。页面的门按「代」不同：V3 管理页给未开始与进行中「暂停」、已暂停「继续」，经典列表与最早的页面的开关只对进行中 / 已暂停可用（未开始、已结束置灰）；已结束都不可。'
            + '哪一代由两个灰度读决定（cut_flow?scene=FlashV3，未命中再读 scene=Flash）。体只有 {action}，没有「继续 / 绕过」类标志',
        evidence: 'promotionark 直播间秒杀：请求封装分块 194.4977b017.js 模块 85593 的 d（@889-1100：PUT /api/edith/live-flash/group/{groupId}/active，体 {action}，resourceParams groupId，缺省 transform）；'
            + '调用点 V3 管理页分块 7251.159a0022.js 模块 21201（@23800-23942，暂停 → offline、继续 → online；行动作 eo @22732-22981）、经典列表分块 3924.d0cfd8ca.js 模块 52425（handlePause @62414：status === 1 ? offline : online；开关 @60000）、最早的页面（@10926）；'
            + '页面代码，没有抓到实时请求，账号没有直播间秒杀（agent-evidence/marketing.md §4.3）；2026-10-13 真实读：cut_flow?scene=FlashV3 → {hit: true}（这个账号在 V3）',
        live: null,
    },
    {
        id: 'activity.registration.withdraw', method: 'DELETE', path: '/api/edith/campaign/sub_activity/*/target/*', risk: RISK.BUYER_VISIBLE, undo: null, read: 'activity-signup', query: ['item_id'], noBody: true,
        check: (b, q, pathname) => registrationWithdrawProblem(q, pathname),
        note: '撤销一个已报名的 SKU（商品级报名则是商品）：停止这次活动的承诺、释放锁定的活动库存，促销不再对它生效（买家可见）；活动中（3）的行只是提交撤销申请、进入「撤销审核中」（7），结果以站内信告知，待审核等状态直接变「撤销报名」（6）；报名窗口未关闭时可以重新报名，但报名是另一个写（不在本命令），所以这里 undo 为 null。页面规则发送前复现：状态在 2 待审核 / 3 活动中 / 5 报名失败 / 8 审核中（混资活动 31 另加 12 / 13 / 15 / 17）、子活动没有结束、没有待审的撤销，星光直播间赞助奖品（29）活动中不给撤销。路径里的两个 id 与查询里的 item_id 由 check 核对，没有请求体；批量撤销（长任务 batch_cancel_campaign_items_v2）与按表格撤销不做',
        evidence: 'activityark 已报名商品页 V2 行内「撤销报名」：chunk 7520 module 42410 @69000-69800 调 cancelTarget(sub, {…, skuId: row.targetId})，chunk 5250 module 33064 的 cancelTarget（@1985）→ chunk 4665 module 36864 的 U（@4939：del("CANCEL_REGISTERED", {params: {itemId}, resourceParams: {subActivityId, targetId}})，接口表 index.c7fd592c.js module 73293 @6224）；按钮规则 showCancelButton（chunk 5250 @1761）与 Z2（chunk 1371 module 97630 @4142）；缺省 transform（查询键蛇形）；页面代码，没有抓到实时请求（账号没有已报名行）',
        live: null,
    },
    {
        id: 'activity.registration.edit', method: 'PUT', path: '/api/edith/campaign/v2/sub_activity/*/target/*', risk: RISK.MONEY, undo: null, read: 'activity-signup',
        keys: ['sub_activity_id', 'target_id', 'activity_price', 'activity_stock', 'sku_id', 'item_id', 'form_value'],
        check: (b, q, pathname) => registrationEditProblem(b, q, pathname),
        note: '修改已报名行的活动价 / 活动库存 / 表单：改的是已经承诺的活动价与锁定库存，活动中（3）的行买家立刻看到新价；审核通过后只能单向调整（价格只降、库存只增，页面校验「仅支持下调活动价格」「仅支持上调活动库存」），降下去的价不能再从这个表单调回，要回只能撤销再重新报名（不在本命令），所以 undo 为 null（待审核的行改回旧值即可，撤销提示里有）。页面提交的是表单的整份值（每个可编辑字段，没改的带当前值），命令照做：表单里有本命令带不了的字段就拒绝，不发半份；页面还会回显主键 sku_id / item_id（页面代码推断，没有抓到实时请求），form_value 是 "__" 字段的整份 JSON 文本。活动价单位元（最多两位小数，≥ 0.1），活动库存单位件。不做：定金预售（16，要带定金与膨胀系数）、跨境含税 SKU（税前 / 税后）、样品发货 extra_info、旧版 PUT campaign/sub_activity/…、批量改库存 xlsx',
        evidence: 'activityark 已报名商品页 V2 行内「修改设置」→ 抽屉 EditTargetByFormily（chunk 1075 module 76394 @17493-19700：提交 D() → LB({subActivityId, targetId, ...pI(S(表单值))})，chunk 4665 module 36864 的 b（@1651，接口表 UPDATE_ENROLL_GOODS，index.c7fd592c.js @6689）；字段的挑选 jM / wh（chunk 1536 module 25763 / 73268：ArrayTable 各列里非 void、非 Preview* 的字段 + 主键）；校验 chunk 3313 module 76701（validateEditedActivityPrice：活动价需高于0.1 / 仅支持下调活动价格，validateEditedActivityStock：仅支持上调活动库存）；按钮规则 showEdit chunk 5250 module 21188 @2962；缺省 transform:true（线上蛇形）；页面代码，没有抓到实时请求，表单的字段集来自真实的 form_config（2026-10-13：限时特价的表单只有 activityPrice 可编辑）',
        live: null,
    },
    {
        id: 'activity.price.appeal', method: 'POST', path: '/api/edith/campaign/enroll/item_price_appeal', risk: RISK.INTERNAL, undo: null, read: 'activity-signup',
        keys: ['sub_activity_id', 'target_id', 'appeal_param'],
        check: (b) => priceAppealProblem(b),
        note: '价格反馈（混资活动 31 的行在价格审核失败 13 / 反馈失败 15 / 需调整价格 16 时）：把站外同款店铺与商品链接、反馈原因（≥ 20 字）和 1–9 张图片交给平台专员核验，页面提示预计 48 小时内处理；本身不改价、不改库存，也没有撤回；平台把文字留在自己那边，没有哪个列表读得回，所以读回只能看行状态变成 14（价格反馈中），最多 ACCEPTED_UNVERIFIED。图片要页面的上传器先传到 CDN：本命令不上传文件，只收上传器答出的 URL（没有就不发）',
        evidence: 'activityark 已报名商品页 V2 行内「价格反馈」→ 抽屉「填写价格反馈信息」：chunk 3283 module 54447（@1462-9719，请求 @3815，transform:!0；校验 @2845-3640：站外同店名称 / 店铺链接 / 同款商品链接必填各 ≤ 200 字，反馈原因 20–200 字，1–9 张 .png/.jpg/.jpeg，平台固定 2 淘宝/天猫），链接的出现条件 chunk 7520 @67400-69200（type 31 且状态 13 / 15 / 16）；页面代码，没有抓到实时请求',
        live: null,
    },
    {
        id: 'activity.item.carry', method: 'POST', path: '/api/edith/campaign/item/carry', risk: RISK.BUYER_VISIBLE, undo: 'activity.registration.withdraw', read: 'activity-signup', keys: ['origin_sub_activity_id'],
        check: (b) => itemCarryProblem(b),
        note: '把卖家已有的双十一报名按双十一价格一键延期到返场窗口（页面文案：无需重新报名，延期后促销时间为 11 月 12 日 0 点至 14 日 24 时，价格同双十一，支持商家自主撤销）：返场窗口里买家看到这些价；页面只对钩子里写死的两个子活动 id 发（2024 年的单品直降 / 跨店满减），守卫只收这两个；前置读 POST is_enrolled：isEnrolled 为 false 页面才弹确认。撤销 = 在返场窗口的子活动里逐个撤销延期出来的报名（activity.registration.withdraw）。2026-10-13 真实读：is_enrolled 对页面体答 HTTP 500「pls set activity or subActivity id」，今天读不到前置状态，命令因此不发',
        evidence: 'activityark 活动报名成功页的 ActivityEnroll:AfterSubmit 钩子：chunk 5696 module 30449 @54593-55630（is_enrolled {subActivityId} → isEnrolled 假时弹「小红书双十一返场邀您一键续期」，确认后 item/carry {originSubActivityId}，两个都 transform:true，成功提示「延期成功，请前往【活动报名管理】查看」，失败「续期失败」）；页面代码，没有抓到实时请求',
        live: null,
    },
    {
        id: 'hubble.sku.enroll', method: 'POST', path: '/api/edith/hubble/batch_submit_sku_activity', risk: RISK.MONEY, undo: 'hubble.sku.cancel', read: 'price-guarantee', keys: ['skuIds', 'submitSource'],
        check: (b) => hubbleEnrollProblem(b),
        note: '把 SKU 报名买贵必赔：平台给价格力标签与流量，卖家承担价高订单的赔付责任（页面文案：后期如发生因商家原因，产生需赔付的价高订单…），价格要保持有竞争力（状态 6 Rectification 需优化价格）；体里没有价格与库存，价格由平台按 SKU 现价评估；退出是 hubble.sku.cancel（已产生订单的赔付责任仍在，页面推断）。submitSource 2 是「平台特邀」弹窗的一键报名（免审直通）；商家主动报名（1）页面不带这个键，自动报名（3）是平台自己写的。命令一个 SKU 一个请求（页面是一个批量，最多 2000），每次运行最多 10 个 SKU',
        evidence: 'activityark 买贵必赔报名页（/app-promotion/goodPrice/registration）步骤 4「确认报名」：chunk 3469 module 41363 的 en（@10700-12900）→ chunk 874 TD → chunk 9209 module 34949（transform:false，线上驼峰）；平台特邀弹窗 chunk 5292 module 79671 @3946（submitSource: T.ms.SPECIAL_INVITATION = 2）；应答 data.submitResult {total, sucNums, failNums, failSkuIds}；页面代码，没有抓到实时请求',
        live: null,
    },
    {
        id: 'hubble.auto_submit.set', method: 'POST', path: '/api/edith/hubble/mgbp/change_auto_submit_status', risk: RISK.MONEY, undo: 'self', read: 'price-guarantee', keys: ['changeType'],
        check: (b) => hubbleAutoProblem(b),
        note: '买贵必赔「自动报名」的常驻开关：开启后平台每天为店铺里满足活动要求的 SKU 自动报名（带上面那条的赔付责任，换运营优先审核与免审直通），是持续的授权而不是一次动作；关闭只停止以后的自动报名，不会取消已经报名的 SKU（要退出用 hubble.sku.cancel）。changeType 1 开、2 关',
        evidence: 'activityark 买贵必赔页的「自动报名」横幅 / 步骤 3 开关 / 已报名页开关：chunk 9209 module 44722 @1276-3929（JQ：changeType Open = 1 / Close = 2，transform:false，成功 iff data.response.success）；状态读 query_auto_submit_status；页面代码，没有抓到实时写请求（读已真实读过 2026-10-13：hasAutoSubmitted 布尔）',
        live: null,
    },
    {
        id: 'hubble.sku.cancel', method: 'POST', path: '/api/edith/hubble/mgbp/activity/sku/cancel', risk: RISK.BUYER_VISIBLE, undo: 'hubble.sku.enroll', read: 'price-guarantee', keys: ['skuIds'],
        check: (b) => hubbleCancelProblem(b),
        note: '退出买贵必赔：SKU 不再享价格力标签与流量；已产生订单的赔付责任仍在（页面推断）；页面没有确认框，点了就发。只发 SKU 形式 {skuIds: [id]}（商品行形式 {itemIds} 会退出该商品的所有 SKU，不做）。重新报名是 hubble.sku.enroll（会重新评估资格）',
        evidence: 'activityark 买贵必赔「已报名管理」页（/app-promotion/goodPrice/registered）行内「退出活动」：chunk 106 module 19682 @9500（post("/api/edith/hubble/mgbp/activity/sku/cancel", {skuIds: [t.skuId]} | {itemIds: [t.itemId]}, {transform:false})，提示「退出活动报名成功」）；按钮出现条件 m(row, "cancel")（@4245：状态 1 / 2 / 6）；页面代码，没有抓到实时请求',
        live: null,
    },
    {
        id: 'hubble.price.change', method: 'POST', path: '/api/edith/hubble/price_compete/batch_change_price', risk: RISK.MONEY, undo: null, read: 'price-guarantee', keys: ['changePriceSkus'],
        check: (b) => hubbleChangePriceProblem(b),
        note: '把一个 SKU 的价格改为平台算出的价优达标价：以【满减优惠】的方式呈现给买家（页面成功提示），卖家让出差价；体里五个字段原样取自价格列表的那一行（全部是分），卖家不输入价格；撤销要到营销工具的满减 / 打折里结束那条优惠（页面里没有、本工具也没有），所以 undo 为 null。每次一个 SKU（页面可批量）',
        evidence: 'activityark 买贵必赔「价优权益」页（/app-promotion/goodPrice/benefit）的「确认改价」与「批量改价」：chunk 886 module 38372 @9400-13400（W({changePriceSkus: [pick(row, ["skuId", "currentPriceCent", "currentDiscountPriceCent", "baseTargetDiscountPriceCent", "finalTargetDiscountPriceCent"])]})，transform:false；应答 {failedSkus, response: {success, msg}}）；行来自 search_price_compete_sku；页面代码，没有抓到实时写请求（行的形状已真实读过 2026-10-13）',
        live: null,
    },
    {
        id: 'activity.enroll.items', method: 'POST', path: LONG_TASK_SUBMIT_PATH, risk: RISK.MONEY, undo: 'activity.registration.withdraw', read: 'activity-enroll',
        keys: ['task_name', 'module_name', 'input', 'subsystem_alias'],
        check: longTaskCheck({ taskName: 'batch_create_campaign_items', moduleName: 'campaign', extra: enrollExtraProblem }),
        note: '活动报名（营销活动页「提报」）：向平台承诺一个活动价（元，两位小数；卖家让利）与活动库存，审核通过、活动开始后买家按这个价格买；有 lock_stock 的子活动页面写「剩余可锁库存」，即会锁定活动库存（锁定在服务端，据页面文案的推断）。长任务，HTTP 应答只证明任务被接受，读回是已报名列表（search-signup-target）里这一行的状态 2 / 3 / 8 与价格、库存。只收内联列表 data_type 2（Excel 1 与全店 3 拒绝）、至多 10 行（命令一次一个对象）、行键 sku_id | item_id、activity_price、activity_stock、form_value（JSON 文本）；页面的「继续 / 绕过」标志（auto_submit 是买贵必赔的同源店铺确认）一律不带、守卫拒绝带它们的体。撤销：报名窗口未关闭时用 activity-withdraw（另一个包的 activity.registration.withdraw；已审核通过的行撤销要再审核），所以这里 undo 是 null',
        evidence: 'activityark 活动报名向导：选品步骤直接提交（分块 5696 的 handleSubmit @44625：{activityId, subActivityId, excelType: primary===item_id?2:1, dataType: 2, dataList: [{skuId|itemId}]}）与设置活动信息步骤（PriceSetting 的 X(rows) @137040：行 {activityPrice, activityStock?, formValue: JSON.stringify({…其他可填列, <primary>: id}), <skuId|itemId>}）；长任务提交模块 36864（分块 4665 @2588，transform:true → snake_case，头 x-subsystem: ark）；表单与主键来自子活动的 form_config（真实读 2026-10-13：extends.primary、formList、ArrayTable 列）；页面代码，没有抓到实时写请求',
        live: null,
    },
    {
        id: 'activity.protocol.sign', method: 'POST', path: '/api/edith/campaign/sign_protocol', risk: RISK.MONEY, undo: null, read: 'activity-sign', keys: ['activity_id', 'sub_activity_id', 'action'],
        check: signProtocolProblem,
        note: '签署一个子活动的协议：合同承诺（大促价保＝为活动商品提供价保服务、为非活动商品自动退差；买贵必赔＝价高订单的赔付责任；国补、超级合拍-拼团、长周期各有条款）；签署本身不动钱，之后按协议执行；应用里没有取消签署的接口（页面代码全查过），所以 undo 是 null。页面在卖家把协议滚到底并勾选之后才发；action 只有 1（签署）。读回是 POST campaign/protocol_info 的 has_signed（真实读 2026-10-13：未签的答 {has_signed: false, protocol_info: {protocol_content}}）',
        evidence: 'activityark 请求封装（分块 5387 模块 7234，transform:true → {activity_id, sub_activity_id, action}）；调用点：国补 ProtocolModal（5387 模块 79868）、大促价保协议步骤（5696 的 PriceProtectProtocolAgreement @157786，先读 protocol_info 的 hasSigned）、买贵必赔「签署服务协议」（3469 @24625）、超级合拍 Landing（8943）；页面代码，没有抓到实时写请求',
        live: null,
    },
    {
        id: 'activity.guarantee.open', method: 'POST', path: '/api/edith/campaign/sub_activity/*/seller_guarantee', risk: RISK.MONEY, undo: null, read: 'activity-sign', keys: ['enable_list'],
        check: guaranteeProblem,
        note: '开通店铺级服务保障（活动广场点「立即报名」时的「履约信息」弹框）：11 正品保障、23 假一赔四、28 假一赔十是赔付责任，19 运费宝每单收服务费（GET 的 extra_info.price，分）；不是按子活动，开了就是全店的；本应用没有关闭入口（错误提示指向「售后」里各自的页面），所以 undo 是 null。体 {enable_list: [类型…]} 是页面里勾上并展示的全部类型（已开通的预勾选且置灰、也在里面），升序；子活动 id 在路径里（守卫在 check 的 pathname 里核对）。读回是同一路径 GET 的 guarantee_requirements[].up_to_standard',
        evidence: 'activityark SellerGuarantteValidateModal（分块 5387 模块 45487：validGuarantee @7529 读 GET seller_guarantee，applyGuarantee（O）发 POST {enableList}，结果 result[{type, success, message}]）；请求封装 qJ / St（分块 4665 @5255、@5336，API 表 SELLER_GUARANTEE = /api/edith/campaign/sub_activity/${subActivityId}/seller_guarantee，transform:true）；GET 答案真实读 2026-10-13：{verify, guarantee_requirements[{type, value, up_to_standard, extra_info, red_premium}], guarantee_desc}；页面代码，没有抓到实时写请求',
        live: null,
    },
    {
        id: 'activity.delegate.protocol.sign', method: 'POST', path: '/api/edith/campaign/delegate/protocal/sign', risk: RISK.MONEY, undo: null, read: 'long-term-signup', keys: ['delegatePlanId'],
        check: delegateSignProblem,
        note: '签署《长周期报名协议》（平台拼写 protocal）：此后报名的 SKU 会按预设价自动参加之后的每一场大促；签署本身不动钱；没有取消签署的接口，所以 undo 是 null。体 {delegatePlanId: 数字}，transform:false 即线上驼峰。读回是 POST delegate/protocal/sign/check {planId} 的 signed（long-term-signup 命令读它）。页面里「选完商品点下一步」本身就会签（signAgreement），本命令只在调用方明确要求时才签',
        evidence: 'activityark 长周期报名页（分块 7739 模块 73077 的 E()：signAgreement 发 POST /api/edith/campaign/delegate/protocal/sign {delegatePlanId}，transform:false，@2928；协议检查 sign/check {planId}）；页面代码，没有抓到实时写请求',
        live: null,
    },
    {
        id: 'activity.delegate.enroll', method: 'POST', path: LONG_TASK_SUBMIT_PATH, risk: RISK.MONEY, undo: 'activity.delegate.withdraw', read: 'activity-delegate',
        keys: ['task_name', 'module_name', 'input', 'subsystem_alias'],
        check: longTaskCheck({ taskName: 'batch_create_delegate_items', moduleName: 'campaign', extra: delegateEnrollExtraProblem }),
        note: '大促长周期报名（托管）：常驻指令——此后每一场大促平台都会把这个 SKU 按预设价报名（没有预设就按「大促准入门槛价格」：商品原价 × 每场大促单品直降折扣与近 30 天最低商详到手价的较低值），价格只在大促期间生效。预设价单位是分（输入是元两位小数，Math.round(100 × 元)）；预设到手价不得高于预设活动价。体是长任务信封，extra {plan_id, items: [{new_item_id, target_type: 1, target_id, preset_promotion_price?, preset_detail_price?}]}（线上 snake_case），至多 10 个规格（命令一次一个）。撤销是撤销托管（退出之后所有大促）。读回是 delegate/enroll/record/list 的记录（托管成功 = delegateState 1）',
        evidence: 'activityark 长周期报名页（分块 7739 的 Index：submit @52049，{taskName: "batch_create_delegate_items", moduleName: "campaign", subsystemAlias: "ark", input: {extra: {planId, items: [{newItemId, targetType: 1, targetId, presetPromotionPrice?, presetDetailPrice?}]}}}，提交封装模块 92290 {transform:true, headers: {x-subsystem: ark}}）；价格规则 ew / ti（@30500）；页面代码，没有抓到实时写请求',
        live: null,
    },
    {
        id: 'activity.delegate.price_edit', method: 'POST', path: '/api/edith/campaign/delegate/price/edit', risk: RISK.MONEY, undo: 'self', read: 'activity-delegate', keys: ['delegatePlanId', 'items'],
        check: delegatePriceEditProblem,
        note: '改一条托管记录的预设价（分）：只影响之后的每一场大促，已经报进某一场的价格不跟着变，下一次报名时才生效；页面「修改价格」弹窗每次改一条，守卫也只收一条。体 {delegatePlanId, items: [{recordId, targetId, targetType, presetPromotionPrice?, presetDetailPrice?}]}，transform:false 即线上驼峰；页面把预填的两个预设价都发出，命令照做（没改的原样带上）。再改一次即复原',
        evidence: 'activityark 已报名记录页的 LongTermPriceEditModal（分块 1689 模块 95397 @24500–28500，请求 @27101：POST /api/edith/campaign/delegate/price/edit，transform:false；校验 ew @4552；答案 failureCount / failureReasons）；页面代码，没有抓到实时写请求',
        live: null,
    },
    {
        id: 'activity.delegate.withdraw', method: 'POST', path: '/api/edith/campaign/delegate/withdraw', risk: RISK.MONEY, undo: null, read: 'activity-delegate', keys: ['delegatePlanId', 'recordIds'],
        check: delegateWithdrawProblem,
        note: '撤销托管（一条记录）：退出这个 SKU 之后所有的大促；已经在跑的一场要到它自己的已报名列表里撤销（页面原话：若仅退出单场大促，请前往单场大促的已报名商品页面操作）；没有「恢复托管」，重新托管就是重新报名（预设价要重新给），所以 undo 是 null。体 {delegatePlanId, recordIds: [一个记录 id]}，transform:false 即线上驼峰；页面只在 delegateStatus 为 success 且有 recordId 的行上给这个按钮。应答 data.successCount / failureCount，单条要 successCount 为 1',
        evidence: 'activityark 已报名记录页的 LongTermWithdrawConfirmModal（分块 1689 模块 95397 @31966–37200，请求 @33899：POST /api/edith/campaign/delegate/withdraw，transform:false，operationType single；按钮条件 eb @4851）；页面代码，没有抓到实时写请求',
        live: null,
    },
    {
        id: 'activity.delegate.withdraw_batch', method: 'POST', path: LONG_TASK_SUBMIT_PATH, risk: RISK.MONEY, undo: null, read: 'activity-delegate',
        keys: ['task_name', 'module_name', 'input', 'subsystem_alias'],
        check: longTaskCheck({ taskName: 'batch_cancel_delegate_item', moduleName: 'campaign', extra: delegateWithdrawBatchExtraProblem }),
        note: '批量撤销托管（页面勾选多条记录后的形式）：长任务，extra {plan_id, record_ids}（线上 snake_case），至多 20 条；效果同 activity.delegate.withdraw（退出这些 SKU 之后所有的大促），没有恢复，undo 是 null。读回是 delegate/enroll/record/list 里每条记录的 delegateState 变为 2（撤销托管）',
        evidence: 'activityark LongTermWithdrawConfirmModal 的批量分支（分块 1689 模块 95397 @33700：{taskName: "batch_cancel_delegate_item", moduleName: "campaign", input: {extra: {planId, recordIds}}, subsystemAlias: "ark"}，提交封装模块 92290，结果 extraJson.successCount / failureCount @34164）；页面代码，没有抓到实时写请求',
        live: null,
    },
    {
        id: 'aftersale.exchange.receive', method: 'POST', path: '/api/edith/after-sales/returns/*/reception_v2', risk: RISK.BUYER_CONTACT, undo: null, read: 'aftersale', keys: ['returns_id', 'goods'],
        check: (b, q, pathname) => receiptProblem(b, pathname),
        note: '换货的「确认收货」（页面确认框：确认收货后操作将无法撤回，确定收货吗？）：买家退回的换货商品记为已收到，订单转待商家发货（12）；不动钱，买家立刻看到；页面没有撤销。'
            + '与 aftersale.reception.confirm_refund 是同一个请求（同方法、同路径、同体 {returns_id, goods: []}）——退货退款订单的「已收到货同意退款」走它会退款，所以体分不开这两个写，分开它们的是发送前的门：命令只对 returnType 2（换货）发，'
            + '且服务端下发的 EXCHANGE_WAIT_RECEIVE_CONFIRM_RECEIPT / EXCHANGE_PLATFORM_INVOLVED_CONFIRM_RECEIVE 存在、blocked 为 false；这两个换货收货按钮出现在非换货订单上是 SCHEMA_MISMATCH，不发。'
            + '运费报销窗口（new_reimbursement_window 且 promise_ship_fee）开启时页面改走运费报销弹窗（promiss/express/*）：命令 STATE_CONFLICT，不替它决定。「继续 / 绕过」类标志一个都没有，守卫拒绝带它们的体。读回：status 12（待商家发货，未经真实验证，不符判 ACCEPTED_UNVERIFIED）',
        evidence: 'fulfillmentaftersaleark 售后详情页「确认收货」：分块 43.7955b3da 模块 74240 的 confirmReceive（@188821：newReimbursementWindow && promiseShipFee → 运费报销弹窗；否则确认框 title「确认收货」、content「确认收货后操作将无法撤回，确定收货吗？」，postFn → Wo({returnsId, goods: []})，成功后 handleAfterAction 刷新）；'
            + '封装 index.bc91e31f 模块 92077 的 O（httpPost("RETURN_RECEPTION_V2") @49602，API 表 /api/edith/after-sales/returns/${returnsId}/reception_v2，占位符取自体，缺省 transform，售后包装器不带 bill-type）；'
            + '按钮 EXCHANGE_WAIT_RECEIVE_CONFIRM_RECEIPT / EXCHANGE_PLATFORM_INVOLVED_CONFIRM_RECEIVE（分块 970.0bbe54c5 模块 10825 → confirmReceive）；旧详情的 btnAuth（分块 194.f4d95bc7 @161800：status 3，或平台介入中且介入前 9001，且是换货）；页面代码，没有抓到实时请求，账号没有换货单',
        live: null,
    },
    {
        id: 'aftersale.exchange.receive_and_ship', method: 'POST', path: '/api/edith/after-sales/receive_and_ship', risk: RISK.BUYER_CONTACT, undo: 'aftersale.exchange.express_edit', read: 'aftersale',
        keys: ['express_company_code', 'express_no', 'returns_id'],
        check: (b) => receiveAndShipProblem(b),
        note: '换货的「确认收货并发货」（页面提示：请保留物流公司发货证明，联系买家截图等相关证据，保护自身权益）：一个请求里确认收到买家寄回的商品、并记下替换商品的运单——订单转待用户收货（13），买家立刻看到物流单号；收货不可撤回，没有「撤销发货」接口，'
            + '只能改运单（aftersale.exchange.express_edit，所以 undo 指向它，它不是撤销）。体只有页面首次调用的三个键 {express_company_code, express_no, returns_id}（express_no 不得含空格）；'
            + 'ignore_warning / confirm_delivery 是页面只在平台答 402 或 12（发货确认弹窗）并由卖家点「继续发货」之后才带的，一律不带，守卫拒绝带它们的体；平台答了这类提示时命令判 FAILED 带平台原话与错误码，不重发。'
            + '快递公司取自 POST package/logistics/companies（页面的下拉就是这份列表），命令发送前核对；运费报销窗口开启时页面改走运费报销弹窗：STATE_CONFLICT。无物流发货（selfdelivery）不做。读回：status 13、exchange_express_no 与承运商等于所发',
        evidence: 'fulfillmentaftersaleark 售后详情页「确认收货并发货」：分块 43.7955b3da 模块 74240 的 handleReceiveAndShip（@186576：运费报销窗口 → openRefundWithFreightModal；否则 ExpressModal，postFn → T({expressCompanyCode, expressNo, returnsId, ignoreWarning})）；'
            + '弹窗分块 194.f4d95bc7 模块 33659（@20280：载荷 {returnsId, expressCompanyCode, expressCompany, expressNo} 首次不带 ignoreWarning，@23944；应答 402 或 12 → 「发货确认 / 继续发货」→ M({confirmDelivery: true, ignoreWarning: true})，@24421；承运商下拉有 packageId 时取 POST package/logistics/companies {packageId, packageIdList}，@22653）；'
            + '封装 index.bc91e31f 模块 92077 的 T（httpPost("RECEIVE_AND_SHIP") @49700，API 表 /api/edith/after-sales/receive_and_ship），缺省 transform（线上 snake_case），不带 bill-type；按钮 EXCHANGE_WAIT_RECEIVE_CONFIRM_RECEIPT_AND_SHIP / EXCHANGE_PLATFORM_INVOLVED_CONFIRM_RECEIPT_AND_SHIP（模块 10825）；页面代码，没有抓到实时请求，账号没有换货单',
        live: null,
    },
    {
        id: 'aftersale.exchange.ship', method: 'PUT', path: '/api/edith/after-sales/exchange/express', risk: RISK.BUYER_CONTACT, undo: 'aftersale.exchange.express_edit', read: 'aftersale',
        keys: ['returns_id', 'express_company_code', 'express_no', 'express_company_name'],
        check: (b) => shipProblem(b),
        note: '换货的「发货」（页面提示同上）：已确认收货、待商家发货（12）的换货订单记下替换商品的运单，订单转待用户收货（13），买家立刻看到物流单号；没有「撤销发货」接口，只能改运单（aftersale.exchange.express_edit，所以 undo 指向它，它不是撤销）。'
            + '方法是 PUT；体 {returns_id, express_company_code, express_no, express_company_name}，express_company_name 是下拉里所选公司的名称（页面发 expressCompany 的值）；'
            + 'ignore_warning 是页面只在平台答 402 / 12 并由卖家点「继续发货」之后才带的，一律不带，守卫拒绝带它的体；平台答了提示时命令判 FAILED 带平台原话，不重发。快递公司取自 POST package/logistics/companies，发送前核对；无物流发货（selfdelivery）不做。读回：status 13、exchange_express_no 与承运商等于所发',
        evidence: 'fulfillmentaftersaleark 售后详情页「发货」：分块 43.7955b3da 模块 74240 的 openDeliveryModal（@188145：ExpressModal，postFn → c$({returnsId, expressCompanyCode, expressNo, expressCompanyName: expressCompany, ignoreWarning})，成功后刷新）；弹窗分块 194.f4d95bc7 模块 33659（@20280，同上）；'
            + '封装 index.bc91e31f 模块 92077 的 S（httpPut("EXCHANGE_EXPRESS", e) @49915，API 表 /api/edith/after-sales/exchange/express），缺省 transform，不带 bill-type；按钮 EXCHANGE_WAIT_MERCHANT_EXPRESS_SHIP（模块 10825 → openDeliveryModal；旧详情 btnAuth.delivery 在 status 12，分块 194.f4d95bc7 @161800）；页面代码，没有抓到实时请求，账号没有换货单',
        live: null,
    },
    {
        id: 'aftersale.exchange.express_edit', method: 'POST', path: '/api/edith/save_multi_express_v2', risk: RISK.BUYER_CONTACT, undo: 'self', read: 'aftersale', keys: ['package_id', 'update_express_info_list'],
        check: (b) => expressEditProblem(b),
        note: '换货的「修改物流信息」（页面标题：修改换货包裹运单信息；status 13 待用户收货）：替换商品的运单公司与单号再写一次，买家那边的物流立刻变化，已揽收或签收后改单号可能被判虚假发货（页面文案）；可以再改，撤销 = 改回旧的公司与单号（命令的撤销提示在没有 --raw 时只给旧单号的末四位）。'
            + '体 {package_id, update_express_info_list: [{delivery_package_id, express_company_code, express_no}]}：package_id 与 delivery_package_id 都是换货包裹号（详情的 exchange_package_id，页面把同一个值放两处），只有一条；没有 uid（订单页的 update_multi_express 才有）、没有 confirm_delivery（页面只在平台答 402 并由卖家点「继续发货」之后才带 true，守卫拒绝带它的体）。'
            + '路径没有服务段（/api/edith/save_multi_express_v2），命令显式给售后应用签名；与订单页的 order.express.update 不是同一个接口。无物流发货（selfdelivery）不做。读回：exchange_express_no 与承运商等于所发，status 不变',
        evidence: 'fulfillmentaftersaleark 售后详情页「修改物流信息」：分块 43.7955b3da 模块 74240 的 openEditExchangeExpressModal（@187349：ExpressModal 标题「修改换货包裹运单信息」，originalExpressInfo 取 exchangeExpressCompany / exchangeExpressNo，postFn → fo({packageId: exchangePackageId, updateExpressInfoList: [{deliveryPackageId: exchangePackageId, expressCompanyCode, expressNo}], confirmDelivery})，confirmDelivery 首次为 undefined 不上线）；'
            + '封装 index.bc91e31f 模块 92077 的 k（启动器 LV.post("AFTERSALE_UPDATE_MULTI_EXPRESS", e) @50382，API 表 /api/edith/save_multi_express_v2 @4222），启动器缺省 transform（线上 snake_case），不带 bill-type；按钮 EXCHANGE_WAIT_USER_RECEIVE_MODIFY_EXPRESS_NO（模块 10825 → openEditExchangeExpressModal；旧详情 btnAuth.editExchangeExpress 在 status 13，@161800）；页面代码，没有抓到实时请求，账号没有换货单',
        live: null,
    },
    {
        id: 'aftersale.returns.express_fill', method: 'PUT', path: '/api/edith/after-sales/returns/*/express', risk: RISK.BUYER_CONTACT, undo: null, read: 'aftersale', keys: ['express_company', 'express_no'],
        check: (b, q, pathname) => fillExpressProblem(b, pathname),
        note: '代买家填写退货 / 换货运单（页面提示：代用户填写退货物流信息前，请务必与用户确认，避免不必要的纠纷；status 2 待用户寄回）：卖家替买家写下买家寄回商品的承运商与单号，订单转待商家收货（3）；买家看得到，页面没有撤销（填写后状态已变，页面没有再改的入口）；命令无法替卖家去「与用户确认」，所以先报告页面的话。'
            + '体 {express_company, express_no}：express_company 是承运商的名称（不是代码；选「其他快递」时页面发 expressCompanyName，默认「其他快递」），id 只在路径里；ignore_warning 是页面只在平台答 402 / 12 并由卖家点「继续」之后才带的，一律不带，守卫拒绝带它的体。'
            + '承运商取自 GET after-sales/returns/companies/v1 加页面自己的「其他快递」（code other），发送前核对。读回：return_express_no 与 return_express_company 等于所发，status 3',
        evidence: 'fulfillmentaftersaleark 售后详情页「代买家填写运单」：分块 43.7955b3da 模块 74240 的 openExpressModal（@185752：ExpressModal 无 packageId，alertText「代用户填写退货物流信息前，请务必与用户确认，避免不必要的纠纷。」，postFn → hc(e)）；弹窗分块 194.f4d95bc7 模块 33659（@20280：无 packageId 时承运商取 GET after-sales/returns/companies/v1 加 {name: "其他快递", code: "other"}，@22725；expressCompany 是所选项的名称，@23944）；'
            + '封装 index.bc91e31f 模块 92077 的 A（httpPut("PATCH_EDIT_AFTERSALE_EXPRESS", {expressCompany, expressNo, ignoreWarning}, {resourceParams: {returnsId}}) @48432，API 表 /api/edith/after-sales/returns/${returnsId}/express），缺省 transform，不带 bill-type；按钮 RETURN_WAIT_EXPRESS_FILL_EXPRESS_NO / EXCHANGE_WAIT_EXPRESS_FILL_EXPRESS_NO（模块 10825 → openExpressModal；旧详情 btnAuth.express 在 status 2，@161800）；页面代码，没有抓到实时请求',
        live: null,
    },
    {
        id: 'aftersale.auto.sign_receive', method: 'POST', path: '/api/edith/after-sales/sign_auto_receive', risk: RISK.MONEY, undo: null, read: 'aftersale', keys: ['returns_id'],
        check: (b) => returnsIdOnlyProblem(b),
        note: '退货退款订单的「物流签收自动退」（按钮 RETURN_WAIT_RECEIVE_OPERATION_SIGN_AUTO_RECEIVE；待商家收货 status 3）：开启后物流显示签收即自动确认收货并退款——现在设置、之后动钱，钱从卖家账户退给买家，页面没有关闭它的操作，所以没有撤销。'
            + '体只有 {returns_id}（页面 {returnsId}）；页面没有自己的确认框（平台给按钮带确认文案时，先显示平台的话）。只在服务端下发的按钮存在且 blocked 为 false、订单是退货退款待商家收货时才发。'
            + '读回：列表行的 sign_auto_receive_type 变成 1 或 2（列表页自己的「物流签收自动退」按钮就按这个置灰，903.a08f89b7 @52848；详情里没有这个字段，所以读回读列表行；字段与取值未经真实验证）',
        evidence: 'fulfillmentaftersaleark 售后详情页「物流签收自动退」：分块 43.7955b3da 模块 74240 的 openSignedAutoReceiveModal（@190694：直接 lg({returnsId}) 后刷新，没有对话框）；列表页同款（分块 903.a08f89b7 @60834，前置弹窗后 ta.lg({returnsId})）；'
            + '封装 index.bc91e31f 模块 92077 的 M（httpPost("SIGNED_AUTO_RECEIVE", e) @50718，API 表 /api/edith/after-sales/sign_auto_receive），缺省 transform，不带 bill-type；按钮 RETURN_WAIT_RECEIVE_OPERATION_SIGN_AUTO_RECEIVE（模块 10825 → openSignedAutoReceiveModal；旧详情 btnAuth.signedAutoReceive 在 status 3 且是退货退款，分块 194.f4d95bc7 @161800）；页面代码，没有抓到实时请求',
        live: null,
    },
    {
        id: 'aftersale.auto.refund_direct', method: 'POST', path: '/api/edith/after-sales/return/direct_refund', risk: RISK.MONEY, undo: null, read: 'aftersale', keys: ['after_sale_id', 'user_id'],
        check: (b) => directRefundProblem(b),
        note: '退货退款订单的「直接退款」/「同意退款」（RETURN_WAIT_AUDIT_REFUND / RETURN_WAIT_EXPRESS_REFUND / RETURN_PLATFORM_INVOLVED_DIRECT_REFUND / RETURN_MERCHANT_RECEIVE_REJECTED_REFUND）：没有收到货就把钱从卖家账户退给买家，买家立即收到通知；页面没有取消退款的操作，所以没有撤销；页面成功提示「退款成功」，失败「退款失败」，没有前置确认框（按钮自带确认文案时先显示平台的话）。'
            + '体 {after_sale_id, user_id}：user_id 是买家的账号标识，读自详情的 user_id，只放进请求体——不入结果 / 日志 / 测试，结果里的请求遮盖它。页面不带金额，退款额是平台算的，命令按页面的话（expected_refund_amount || applied_amount）读回核对。'
            + '只在服务端下发的按钮存在且 blocked 为 false、订单是退货退款时才发；RETURN_MERCHANT_RECEIVE_REJECTED_REFUND 在运费报销窗口开启时页面改走运费报销弹窗（STATE_CONFLICT）。读回：status 4、refunded true、refund_fee 等于该金额（未经真实验证，不符判 ACCEPTED_UNVERIFIED）',
        evidence: 'fulfillmentaftersaleark 售后详情页「直接退款」：分块 43.7955b3da 模块 74240 的 handleRefundDirectly（@196206：postDirectRefund({afterSaleId: returnsId, userId: afterSaleInfo.userId})，成功「退款成功」并刷新，失败「退款失败」）；'
            + '请求在页面里直接 tB.u.httpPost("/api/edith/after-sales/return/direct_refund", e, {transform: true})（订单包装器 u，线上 snake_case，不带 bill-type）；handleServiceAction 对 RETURN_MERCHANT_RECEIVE_REJECTED_REFUND 在运费报销窗口开启时改走弹窗（@152236）；'
            + '按钮 RETURN_WAIT_AUDIT_REFUND / RETURN_WAIT_EXPRESS_REFUND / RETURN_PLATFORM_INVOLVED_DIRECT_REFUND / RETURN_MERCHANT_RECEIVE_REJECTED_REFUND（模块 10825 → handleRefundDirectly）；页面代码，没有抓到实时请求（详情里 user_id 是 24 位十六进制文本，真实只读 2026-10-13）',
        live: null,
    },
    {
        id: 'aftersale.auto.refund_after_logistics_back', method: 'POST', path: '/api/edith/after-sales/agree_auto_refund_after_logistics_back', risk: RISK.MONEY, undo: null, read: 'aftersale', keys: ['returns_id'],
        check: (b) => returnsIdOnlyProblem(b),
        note: '已发货仅退款的「省心拦截退」（按钮 REFUND_ONLY_AGREE_AUTO_REFUND_AFTER_LOGISTICS_BACK_OPERATION）：页面说平台会自动延长处理时效至七天（特殊情况不支持）、已开通快递拦截工具且符合条件时帮商家发起拦截、使用期间监控物流并在物流退回后再退款、物流签收则自动发起仅退款转退货退款的协商——现在设置、之后动钱，页面没有关闭它的操作，所以没有撤销。'
            + '体只有 {returns_id}（页面 {returnsId}）；灰度 after_sale_ark_negotiate 为 1 时页面把拒绝表单（原因 / 说明 / 凭证）并进这个体，那种形态不做：该灰度命中时命令 STATE_CONFLICT（守卫拒绝带表单键的体）。'
            + '只在服务端下发的按钮存在且 blocked 为 false、订单是已发货仅退款待商家审核时才发。读回：详情与列表行里没有已知字段说明这个订阅是否已开，所以列为无法核验，命令只报告按钮前后（最多 ACCEPTED_UNVERIFIED）',
        evidence: 'fulfillmentaftersaleark 售后详情页「省心拦截退」：分块 43.7955b3da 模块 74240 的 handelLogisticsBack（@194633：httpPost("/api/edith/after-sales/agree_auto_refund_after_logistics_back", {returnsId, ...payload}, {transform: true})，成功「已开启省心拦截退」，失败「开启省心拦截退失败」；handleServiceAction @152236：灰度 AFTER_SALE_ARK_NEGOTIATE===1 时确认框带拒绝表单 showRefuseForm 且把表单作 payload）；'
            + '订单包装器 u，线上 snake_case，不带 bill-type；按钮 REFUND_ONLY_AGREE_AUTO_REFUND_AFTER_LOGISTICS_BACK_OPERATION（模块 10825 → handelLogisticsBack）；说明文案分块 194.f4d95bc7 @2042 一带；页面代码，没有抓到实时请求（该灰度在账号上为 1，真实只读 2026-10-13）',
        live: null,
    },
    {
        id: 'aftersale.auto.logistic_back_refund', method: 'POST', path: '/api/edith/after-sales/logistic_back_refund', risk: RISK.MONEY, undo: null, read: 'aftersale', keys: ['returns_id'],
        check: (b) => returnsIdOnlyProblem(b),
        note: '已发货仅退款的「拦拒自动退」（按钮 REFUND_ONLY_LOGISTIC_BACK_REFUND_OPERATION）：页面说使用后平台监控物流状态，物流被拦截或者拒收且产生新轨迹时将自动为用户退款，目前监控快递范围韵达、顺丰、德邦、申通——现在设置、之后动钱，页面没有关闭它的操作，所以没有撤销。'
            + '体只有 {returns_id}（页面 {returnsId}）；页面没有自己的确认框（平台给按钮带确认文案时，先显示平台的话）。只在服务端下发的按钮存在且 blocked 为 false、订单是已发货仅退款待商家审核时才发。'
            + '读回：没有已知字段说明这个订阅是否已开，列为无法核验，命令只报告按钮前后（最多 ACCEPTED_UNVERIFIED）',
        evidence: 'fulfillmentaftersaleark 售后详情页「拦拒自动退」：分块 43.7955b3da 模块 74240 的 handleAutoRefundAction（@194295：postLogisticBackRefund({returnsId}).then(刷新).catch(提示)）；封装 index.bc91e31f 模块 28512（@16157：httpPost("/api/edith/after-sales/logistic_back_refund", e, {transform: true})，订单包装器 u，不带 bill-type）；'
            + '按钮 REFUND_ONLY_LOGISTIC_BACK_REFUND_OPERATION（模块 10825 → handleAutoRefundAction）；说明文案分块 194.f4d95bc7 @917；页面代码，没有抓到实时请求',
        live: null,
    },
    {
        id: 'aftersale.auto.reject', method: 'POST', path: '/api/edith/after-sales/agree_auto_reject_audit', risk: RISK.BUYER_CONTACT, undo: null, read: 'aftersale',
        keys: ['after_sale_id', 'audit_result', 'reason', 'audit_description', 'ship_needed', 'reject_proof_photos', 'update_at'],
        check: (b) => autoRejectProblem(b),
        note: '「开启自动拒绝」（拒绝弹窗里与「拒绝」并列的操作，来自所选拒绝原因的 linked_operation_list 里的 AGREE_AUTO_REJECT；列表行显示「超时未审核将自动拒绝」）：卖家把拒绝原因与说明交给平台，处理时限到了仍未处理时平台代为拒绝并通知买家；买家之后看得到拒绝说明并可申请平台介入；页面没有关闭它的操作，所以没有撤销。'
            + '体 {after_sale_id, audit_result: 500, reason, audit_description, ship_needed: -1, reject_proof_photos: [], update_at}：原因是平台为这个订单列出的、带 AGREE_AUTO_REJECT 且不要凭证图片（photo_needed 为 false，上传是另一个写）的 id，说明 10–100 字，update_at 取刚读到的详情（乐观锁）。'
            + '页面在拒绝弹窗里发它时带 ignoreWarning（首次 false，二次确认后 true）：本工具一律不带，守卫拒绝带「继续 / 绕过」类键的体；平台答 reject_dialog 时命令判 FAILED 带平台原话。读回：列表行的 agree_auto_reject_audit 变成 true、订单状态不变（字段未经真实验证）',
        evidence: 'fulfillmentaftersaleark 拒绝弹窗的「开启自动拒绝」：分块 43.7955b3da 模块 74240 的 handleAutoRefuseAction（@201110：httpPost("/api/edith/after-sales/agree_auto_reject_audit", {afterSaleId, auditResult: 500, reason, auditDescription, shipNeeded: -1, rejectProofPhotos, updateAt, ignoreWarning}, {transform: true})，成功「已开启自动拒绝」，失败「开启自动拒绝失败」）；'
            + '操作码表 分块 970.0bbe54c5 模块 57940（@363791：AGREE_AUTO_REJECT → handleAutoRefuseAction），拒绝弹窗的按钮来自所选原因的 linked_operation_list（模块 85322 @384107 的 refuseActions）；列表行文案 分块 903.a08f89b7 @109285（status 1 或 3 且非换货且 agreeAutoRejectAudit → 「超时未审核将自动拒绝」）；'
            + '订单包装器 u，线上 snake_case，不带 bill-type；页面代码，没有抓到实时请求（真实只读 2026-10-13：一个已完成的退货退款单的 4 个拒绝原因，linked_operation_list 只有 TRACING_OPERATION_CONTACT_USER / TRACING_OPERATION_ENTER_CHAT，没有 AGREE_AUTO_REJECT）',
        live: null,
    },
    {
        id: 'aftersale.intercept.create', method: 'POST', path: '/api/edith/after-sales/logistic_intercept/create', risk: RISK.MONEY, undo: null, read: 'aftersale', keys: ['returns_id', 'request_header'],
        check: (b) => interceptCreateProblem(b),
        note: '已发货仅退款的「快递拦截」（按钮 REFUND_ONLY_LOGISTIC_INTERCEPT / _COMPLETED 的第二步）：平台真的向快递公司发起拦截（让快递停运或退回包裹），可能产生费用——页面说要线下与快递商进行费用结算；页面没有撤销拦截的操作，所以没有撤销。'
            + '页面的流程是两步：先 POST logistic_intercept/validate 取弹框（title / type / text / button_info[{code, text}]），确认键（最后一个按钮）是 INTERCEPT 或 CONFIRM 时才 create；SUBSCRIBE_SERVICE / CONFIG_INTERCEPT_EXPRESS（去开通 / 配置快递拦截服务）、CREATE_LOGISTIC_INTERCEPT_ASSISTANT（去售后助手）、CANCEL / GET_IT（关闭）。'
            + '本命令只发第二步 create，不问 validate：validate 的服务端语义没有真实见过（账号没有进行中的已发货仅退款单）、也没有登记进读守卫（test/aftersale-negotiation.test.mjs 把它定为非读），所以代替弹框的是服务端下发的按钮（blocked 为 false）、旧详情页对按钮的条件（包裹在途 refund_only_delivery_status 1、列表行没有隐藏拦截工具）与卖家明确的 --intercept；订单上已有拦截单时不发。'
            + '体 {returns_id, request_header: {}}（页面 {returnsId, requestHeader: {}}），没有任何「继续 / 绕过」类标志，守卫拒绝带它们的体。读回：详情的 rems_logistic_intercept_order 非空，或 GET logistic-status-logs 有记录（字段名来自页面代码，未经真实验证，不符判 ACCEPTED_UNVERIFIED）',
        evidence: 'fulfillmentaftersaleark 售后详情页「快递拦截」：分块 194.f4d95bc7 模块 39320（@148302：m = httpPost("/api/edith/after-sales/logistic_intercept/create", {returnsId, requestHeader: {}}, {transform: true}) @148922；g = validate @150304 {returnsId, requestHeader: {}} 的 showError:false，答案 e && e.title 才弹框，弹框按钮 v 表：INTERCEPT / CONFIRM → m，SUBSCRIBE_SERVICE / CONFIG_INTERCEPT_EXPRESS → 打开 /app-order/express/intercept，CANCEL / GET_IT → 关闭）；'
            + '按钮 handleExpressIntercept（分块 43.7955b3da @194149 → (0,u5.W)(returnsId, 刷新)）；按钮码 REFUND_ONLY_LOGISTIC_INTERCEPT / REFUND_ONLY_LOGISTIC_INTERCEPT_COMPLETED（模块 10825）；旧详情 btnAuth.expressIntercept（分块 194.f4d95bc7 @161800：status 1、已发货仅退款、refundOnlyDeliveryStatus 1、没有 remsLogisticInterceptOrder）；订单包装器 u，线上 snake_case，不带 bill-type；页面代码，没有抓到实时请求，账号没有进行中的已发货仅退款单',
        live: null,
    },
    {
        id: 'order.ship.virtual_recharge', method: 'POST', path: '/api/edith/fulfillment/order_delivering_api', risk: RISK.BUYER_CONTACT, undo: null, read: 'order',
        keys: ['package_id', 'express_company_code', 'express_no'],
        check: (b) => virtualRechargeProblem(b),
        note: '虚拟充值订单（logistics_type 52）的发货：页面先弹「请确认已完成充值再发货」，确认后发固定体 {package_id, express_company_code: selfdelivery, express_no: 充值成功}——没有 delivery_package_id、没有 delivery_group、没有运单；'
            + '充值本身在平台之外做，本工具无从知道，所以命令要 --confirm-recharged（页面确认框的对应物）。买家立刻看到「已发货」与内容 充值成功；**没有「撤销发货」接口**（任何页面都没有），无物流发货的内容只能在页面的「修改运单」里改，order-express-set 不做 selfdelivery，所以 undo 是 null；'
            + '发货会自动拒绝订单上「未发货仅退款」申请（命令对应 --ack-unshipped-aftersale；页面在这条路上不问，平台照样拒绝）。守卫把体钉死为这三个键与这两个值，拒绝任何「继续 / 绕过」标志',
        evidence: 'fulfillmentorderark 订单管理行「发货」与订单详情页「去发货」：分块 5471.8501ae06 模块 16770 的 toDelivery（@4304，logisticsType === VIRTUAL_RECHARGE 即模块 55260 的 52 → 确认框 @3640 → '
            + '体 {packageId, expressCompanyCode: "selfdelivery", expressNo: "充值成功"} @4792，(0,w.zr)(t, !1) 即 index.26559ab3 模块 41316 的 zr = DELIVERING_API），行入口 7944.dbe4c6d4 模块 26688 的 eu（@6550）、详情页 3304.f15b902d 模块 83156 的 eo（@132938）；'
            + '订单包装器恒带 bill-type: xhs，缺省 transform 即线上蛇形，extractData:false；页面不读应答、成功后刷新；页面代码，没有抓到实时写请求；订单详情的读取是真实只读（2026-10-13）',
        live: null,
    },
    {
        id: 'order.ship.merge', method: 'POST', path: '/api/edith/fulfillment/merge_delivery', risk: RISK.BUYER_CONTACT, undo: 'order.express.update', read: 'order',
        keys: ['order_ids', 'express_company_code', 'express_no'],
        check: (b) => mergeDeliveryProblem(b),
        note: '合并发货（自己联系物流）：平台按收货人把订单分组（合并订单视图 merge/page 的一组），一组订单用同一个承运商和运单号一起发出；页面把整组订单号作为 orderIds 发出，不让只发其中几单，一组只有一单时走普通发货。'
            + '命令只收页面「合并订单」读到的整组 package_id（2 到 10 单；页面没有条数上限，10 是本工具的上限），不自己拼组，组外的 ID 是 STATE_CONFLICT。买家立刻看到「已发货」与运单号，无法撤销发货，事后只能逐单改运单（order.express.update）；'
            + '发货会自动拒绝订单上「未发货仅退款」申请（命令对应 --ack-unshipped-aftersale）。启动器直连（不带 bill-type）。页面的 confirmDelivery（平台答 401 / 402 并由卖家点「继续发货」之后才带）一律不带，守卫拒绝带它的体',
        evidence: 'fulfillmentorderark 发货中心「合并订单」视图与订单行「去合并发货」：分块 7593.0bc56b6b 模块 72007 的 submit（e_ @127438，isMerge 分支 @127540–128900：{orderIds, expressCompanyCode, expressNo} → (0,tU.b)(t) @128151 即模块 47730 的 '
            + 'LV.post("MERGE_DELIVERY", e, {extractData: false}) @172172，API 表 index.26559ab3 模块 22448）；组由 22504 的 s()（@165204）按 merge/page 的 mergeOrders[].orders[] 构造，整组 id 作 orderIds（7783.e22060f6 的 eH @31860，'
            + '模块 90740 的 m: ids.length === 1 走单个发货）；错误分派 [401, 402] 确认框 / [403, 404] openQueryModal（@128588）/ data.data.failed_orders；缺省 transform 即线上蛇形；页面代码，没有抓到实时写请求，账号没有可合并的订单（merge/page 答 []）',
        live: null,
    },
    {
        id: 'order.ship.online.single', method: 'POST', path: '/api/edith/fulfillment/single_online_delivery', risk: RISK.BUYER_CONTACT, undo: 'pickup.order.cancel', read: 'shipping',
        keys: ['order_id', 'allocate_express_info'],
        check: (b) => onlineSingleProblem(b),
        note: '在线寄件整单：向平台预约快递员上门取件——**这是真实的上门单**：运费在包裹被揽收后从店铺余额自动扣（页面提示「请保证店铺余额充足」），发货后 24 小时未揽收构成揽收超时违规；订单提交成功时即被同步为「已发货」，运单号由平台自动回填。'
            + '体 {order_id, allocate_express_info{reserve_express_company_code, reserve_express_company_product_code, reserve_date_start, reserve_date_end, sender_info{name, phone, province, city, district, town, street, address}, activity_id, discount_instance_code, estimate_weight}}，'
            + '值来自服务读取 online_express_company 的所选服务、发货地址库 delivery_address 的所选地址、服务给出的取件时段与预估重量（kg，>0、≤所选服务的 maxWeight、一位小数）。页面在提交前弹「请阅读并同意《RED在线寄件服务协议》」，命令的 --agree-pickup-agreement 是它的对应物，不绕过任何平台校验。'
            + '撤销是取件前取消寄件单（pickup.order.cancel），订单仍是已发货、运单号还挂着；已揽收后不应取消。不做商品识别码（sku_identify_code_info）形式，守卫拒绝带它的体；不做 batch/online_delivery；启动器直连（不带 bill-type）；平台答 402 并由卖家点「继续」之后才带的 confirmDelivery 一律不带',
        evidence: 'fulfillmentorderark 发货中心「在线发货」与订单行「在线寄件」：分块 5042.cc9a9cc0 模块 34678（@2775：SINGLE_ONLINE_DELIVERY 的 u、SPLIT 的 l、MERGE 的 s，启动器 LV.post）；分块 7593.0bc56b6b 模块 72007 的 submit（eC @122145，@123900–126900：'
            + '整单体 {orderId, allocateExpressInfo: nx(form), skuIdentifyCodeInfo?} @125848，ng(tL.qR, i) @126109，ng() 包装 @50258：402 → 提示 → confirmDelivery:true）、nx（@53010）、服务读取 U（@60900，(0,ek.lb)(…) @60919）→ index.26559ab3 模块 41316 的 P（GET ONLINE_EXPRESS_COMPANY，包装器带 bill-type）、'
            + '地址读取 w / FG（GET DELIVERY_ADDRESS，包装器；7593 @71779）、地址选择组件 3632.df6e75f7 模块 77331（listFn({pageIndex: 1, pageSize: 200}) @2419）、5042 模块 17275（@4024，originAddress = address, address = fullAddress）、协议确认（@134199，title 请阅读并同意）；'
            + '缺省 transform 即线上蛇形；页面代码，没有抓到实时写请求（账号没有取件单，列表答 count 0）',
        live: null,
    },
    {
        id: 'order.ship.online.split', method: 'POST', path: '/api/edith/fulfillment/split_online_delivery', risk: RISK.BUYER_CONTACT, undo: 'pickup.order.cancel', read: 'shipping',
        keys: ['order_id', 'split_infos'],
        check: (b) => onlineSplitProblem(b),
        note: '在线寄件拆单：一单的 SKU 分成几个包裹，每个包裹各预约一次上门取件（各有自己的取件单、运费、取件时段与重量）；体 {order_id, split_infos: [{allocate_express_info, sku_ids}]}，每个 SKU 只在一个包裹里。其余同 order.ship.online.single：真实上门单，运费揽收后从店铺余额自动扣，'
            + '24 小时未揽收违规，页面的服务协议确认对应 --agree-pickup-agreement，撤销是取件前逐个取消寄件单（pickup.order.cancel），不做商品识别码形式，不带 confirmDelivery。订单已是部分发货（55）时页面发的也是这个形式（把剩下的 SKU 发出去）',
        evidence: 'fulfillmentorderark 发货中心「在线发货」抽屉：分块 7593.0bc56b6b 模块 72007 的 submit（拆单分支 @126555：{orderId, splitInfos: formList.map(f => ({allocateExpressInfo: nx(f), skuIds: f.skus}))}，ng(tL.QJ, r) @126697）、'
            + '分块 5042.cc9a9cc0 模块 34678 的 l（SPLIT_ONLINE_DELIVERY，启动器 LV.post）；整单与拆单的选择 @125500（一张运单带着全部未发货 SKU 且订单不是 55 → 整单，否则拆单）；缺省 transform 即线上蛇形；页面代码，没有抓到实时写请求',
        live: null,
    },
    {
        id: 'order.ship.online.merge', method: 'POST', path: '/api/edith/fulfillment/merge_online_delivery', risk: RISK.BUYER_CONTACT, undo: 'pickup.order.cancel', read: 'shipping',
        keys: ['order_ids', 'allocate_express_info'],
        check: (b) => onlineMergeProblem(b),
        note: '在线寄件合并：平台分好的一组（收货人相同）订单合成一个包裹预约一次上门取件，体 {order_ids, allocate_express_info}（2 到 10 单，整组）。其余同 order.ship.online.single：真实上门单，运费揽收后从店铺余额自动扣，24 小时未揽收违规，--agree-pickup-agreement 对应服务协议确认。'
            + '隐私订单（PRIVACY_ENCRYPTED）页面会跳过（skippedCount），命令发送前就拒绝含隐私订单的一组；应答里 successCount / failedCount / failedOrders 的位置没见过（页面读响应体顶层，错误路径读 data.data），读回以订单与取件单列表为准；'
            + '撤销是取件前取消寄件单（pickup.order.cancel）；启动器直连，{extractData: false, transform: true}',
        evidence: 'fulfillmentorderark 发货中心「在线发货」合并视图：分块 7593.0bc56b6b 模块 72007 的 submit（isMerge 分支 @122700–124000：{orderIds, allocateExpressInfo: {…}} → ng(tL.OX, c) @123535，成功路径读 f.failedCount / f.failedOrders，错误路径读 err.data.data.failed_orders，'
            + '隐私订单 eI()（@121899）提示「所选 N 单为隐私订单，暂不支持批量在线寄件」）、分块 5042.cc9a9cc0 模块 34678 的 s（MERGE_ONLINE_DELIVERY，{extractData: false, transform: true}）；页面代码，没有抓到实时写请求，账号没有合并组',
        live: null,
    },
    {
        id: 'order.supplement.add', method: 'POST', path: '/api/edith/supplement/package/add', risk: RISK.BUYER_CONTACT, undo: null, read: 'order', keys: ['orderId', 'sellerId', 'supplementPackageList', 'requestFrom'],
        check: (b) => supplementProblem(b),
        note: '补发：该订单需要追加新运单发货，且无需走售后补寄流程；确认补发后平台自动通知消费者（页面原话）——买家会收到补发通知，没有撤销接口。体是**驼峰原样上线**（页面调用 transform:false）{orderId, sellerId, supplementPackageList: [{expressCompanyCode, expressNo, supplementSkuList: [{skuId, quantity}]}], requestFrom: 1}；'
            + 'sellerId 是卖家账号标识：取订单详情的 seller_id，只放进请求体，结果里遮盖。页面规则：每个运单至少一个 SKU、补发数量为 1 以上的整数且不超过该 SKU 的购买数量（skuQuantity）、单号必填且无空格、公司必选、最多 10 个运单；只在服务端下发的 support_supplement 为真时才有「补发」按钮。'
            + '平台答 402 并由卖家点「继续发货」之后页面才带 confirmDelivery:true，命令不带、守卫拒绝带它的体。带 bill-type: xhs（订单包装器）',
        evidence: 'fulfillmentorderark 订单行与详情页的「补发」抽屉：分块 1977.00ab16f2 模块 95089（体构造 w @14854、提交 x → ee.u.httpPost("/api/edith/supplement/package/add", e, {transform: false, showError: false}) @15911；'
            + '数量规则 ReshipSkuSelect 的 I（@3249，Math.min(u, maxQuantity)）与 maxQuantity = skuQuantity || quantity || 0（@17038）、最多 10 个运单（@8900）；402 → 「发货确认 / 继续发货」→ confirmDelivery:true）；按钮 7944.dbe4c6d4 模块 26688 的 e_（@9600）= !!rowData.supportSupplement（订单详情的 support_supplement，真实只读 2026-10-13 见到 true / false 两种）；'
            + '页面代码，没有抓到实时写请求',
        live: null,
    },
    {
        id: 'order.reship', method: 'POST', path: '/api/edith/fulfillment/order/resendallocatexpresselivery', risk: RISK.BUYER_CONTACT, undo: null, read: 'shipping',
        keys: ['order_id', 'resend_type', 'resend_info', 'old_express_code', 'old_express_no', 'need_cancel_old_pick_up_order', 'self_delivery_express_no', 'self_delivery_company_code', 'self_delivery_company_name'],
        check: (b) => reshipProblem(b),
        note: '重发 / 取消并重发（在线寄件单）：两个形式——ONLINE_ORDER（重新预约一次上门取件：resend_info{allocate_express_info, sku_ids}）与 SELF_DELIVERY（改用卖家自己的运单：self_delivery_express_no / company_code / company_name），都带原寄件单的 old_express_code / old_express_no 与 '
            + 'need_cancel_old_pick_up_order：原寄件单还在（已创建 / 已分配）时页面的「取消并重发」发 true——**重发成功后系统取消原发货运单**（页面原话：订单已确认发货，重新发货成功后系统将取消原发货运单，是否继续操作？），取消失败整体是否回滚没有验证；原寄件单已取消时「重新发货」发 false。'
            + '只在服务端下发的 allow_resend 为真且寄件单状态是 1 / 2 / 998 时才有按钮；ONLINE_ORDER 同样是真实的上门单（运费揽收后从店铺余额自动扣，24 小时未揽收违规），页面的服务协议确认对应 --agree-pickup-agreement。原运单已被取消，没有撤销（再重发是另一次写）；'
            + '平台答 402 并由卖家点「继续」之后才带的 confirmDelivery 一律不带。带 bill-type: xhs（订单包装器），缺省 transform 即线上蛇形',
        evidence: 'fulfillmentorderark 发货中心「在线发货」列表行「取消并重发」（分块 2413.3ce6a389 模块 552 @21113，确认框原话 @13301，cancel-reship(row, true)）与已取消寄件单的「重新发货」（@22131，cancel-reship(row, false)，仅 extendFields.allowResend 为真时）：'
            + '分块 7593.0bc56b6b 模块 72007 的 reship submit（eL @131778，@131900–133100：ONLINE_ORDER {orderId, resendType, resendInfo: {allocateExpressInfo: nx(form), skuIds}, oldExpressCode, oldExpressNo, needCancelOldPickUpOrder}；SELF_DELIVERY {…selfDeliveryExpressNo, selfDeliveryCompanyCode, selfDeliveryCompanyName}），'
            + '请求函数 tz（@104836，tD.u.httpPost, transform: true）；旧运单取自寄件单行 logisticsInfo = {companyCode: order.companyCode || order.companyPlatform, expressNo: order.expressNo}（分块 2413 @29373）；页面代码，没有抓到实时写请求，账号没有取件单',
        live: null,
    },
    {
        id: 'users.sms_template.create', method: 'POST', path: '/api/edith/crm/sms_template', risk: RISK.INTERNAL, undo: 'users.sms_template.delete', read: 'sms-templates', query: ['from'], keys: ['name', 'content'],
        check: (b, q) => smsTemplateCreateProblem(b, q),
        note: '短信模板是卖家保存、等平台审核的短信文字（页面：提交成功，将于24h(工作日)内审核完成；状态 0 待审核 → 1 已通过 / 2 已拒绝）：新建、保留与删除都不给任何买家发短信、不扣费，短信只在运营计划用已通过的模板发出时才发（运营计划与测试发送 sms_test_send 不在此登记，后者是真实发短信，永不调用）。'
            + '体照页面：name 是模板标题（≥ 3 字、≤ 20 字），content = 店铺签名「【小红书】「店铺名」」+ 短信内容 + 空格 + 「拒收请回复R」，{短链接} / {小红书昵称} 改写成 $shortLink$ / $nickname$（{短链接} 必含；{优惠券} 与 {店铺名称} 页面不提供，守卫拒绝）；'
            + '撤销 = 删除，但页面只对「已拒绝」的模板给删除，所以审核中 / 已通过的模板撤销不了（命令照实读状态，非已拒绝即 STATE_CONFLICT）。常设授权的测试对象名称带 xhs-test 前缀，由调用方起名',
        evidence: 'ark 老前端短信管理页（ark-ecrm.49db4e18.js：API 模块 68528 的 V @51172，post("ECRM_SHORT_MESSAGE_TEMPLATES_NEW", body, {transform: false, params: {from: "ark"}}) 即 POST /api/edith/crm/sms_template?from=ark；'
            + '新建弹窗 ShortMessageCustomizationModal @137200–144277：handleConfirm @140586 的体 {name: title, content: NN(signature + 纯文本 + " " + "拒收请回复R")}；常量与改写表在 index.f2478e1e.js 模块 6206 @378900–391400：N2 20、GP 20、vF 200、状态 0 / 1 / 2）；'
            + '页面代码，没有抓到实时请求；账号没有短信模板（真实只读 2026-10-13：count 0）。'
            + '2026-10-15 真实发过一次（常设授权，名称 xhs-test 前缀，页面传输）：体 {name, content}，答 code 0 success true、data 只有 id，列表读回新增一行、状态 0 待审核，VERIFIED_SUCCESS（VALIDATION F54）；'
            + '这一行的键：sellerId、status、id、name、content、bizType 10、createTime、updateTime、custom true；审核没结束前页面不给删除，所以这一次没有撤销',
        live: { date: '2026-10-15', section: '三十四' },
    },
    {
        id: 'users.sms_template.delete', method: 'DELETE', path: '/api/edith/crm/sms_template', risk: RISK.INTERNAL, undo: null, read: 'sms-templates', query: ['from', 'id'], noBody: true,
        check: (b, q) => smsTemplateDeleteProblem(q),
        note: '页面只对状态 2（已拒绝）的模板给「删除」（ButtonsCell.isDeletable = status === 2；确认框「确认删除短信模板“<名称>”？」），命令照实读状态、非已拒绝即 STATE_CONFLICT 不发——平台是否也肯删审核中 / 已通过的模板页面没有陈述，也不试；'
            + '删除后不可恢复，要回来只能重新新建一份（新 id、重新审核）。读回：列表里这个 id 消失且总数少一。常设授权只覆盖本工具自己建的 xhs-test 前缀测试模板，账号里已有的模板要逐项约定',
        evidence: 'ark 老前端短信管理页（ark-ecrm.49db4e18.js：API 模块 68528 的 $ @51268，del("ECRM_SHORT_MESSAGE_TEMPLATES_NEW", {}, {params: {from: "ark", id}}) 即 DELETE /api/edith/crm/sms_template?from=ark&id=<id>，没有请求体；'
            + '行按钮 ButtonsCell @143600、删除处理 deleteCustomShortMessageTemplate @146900：确认框后调用，成功提示「删除成功」并重读列表）；页面代码，没有抓到实时请求',
        live: null,
    },
    {
        id: 'users.crowd.insight', method: 'POST', path: '/api/edith/crm/crowd_insight', risk: RISK.INTERNAL, undo: null, read: 'crowds', keys: ['recCrowdId'],
        check: (b) => crowdInsightProblem(b),
        note: '为一个自定义人群生成画像（平台的内部分析任务，约 10 分钟，页面提示「生成画像中，大约需要10mins的时间，请耐心等待」）：只给卖家自己看，不触达买家，页面没有提到费用；没有取消，所以没有撤销。'
            + '页面只在自定义人群卡片、crowdInsightStatus 为 0 且平台没有给出 forbidInsightReason 时给按钮（状态 10 不可洞察：小人群「人数不足20，不支持查看用户画像」；官方人群只有「查看画像」），命令发送前同样判，不符 STATE_CONFLICT；状态 1 / 2 视为已在生成 / 已有，NO_CHANGE_NEEDED。'
            + '体只有 recCrowdId（照页面原样发列表给的 id，数字）。读回：自定义人群列表里该人群的 crowdInsightStatus 变为 1（画像生成中）或 2（查看画像）；进度轮询 GET crm/crowd/insight?recCrowdIds=<id> 只作信息。'
            + '常设授权只覆盖本工具自己建的 xhs-test 前缀测试人群（custom-crowd），账号里已有的人群要逐项约定；命令不加名称规则，由调用方起名',
        evidence: 'ark-app-circle 人群运营自定义人群卡片的「生成画像」（分块 8454.114339e.chunk.js：CrowdInsightAction @73044、点击处理 @80900–82700、成功提示 @82359；请求函数分块 9424.b65ff26.chunk.js 模块 87644 的 _F，post("CREATE_INSIGHT", {recCrowdId}, {transform: false}) 即 POST /api/edith/crm/crowd_insight；'
            + '状态枚举 9424 模块 2463 @975：生成画像 0、画像生成中 1、查看画像 2、不可洞察 10；进度轮询 NI 与 Progress 组件 @13527）；页面代码，没有抓到实时请求；'
            + '账号的自定义人群为空、官方人群全是不可洞察（真实只读 2026-10-13：crowd/insight 对一个官方人群答 {crowdInsightTaskList: [], response: {success}}）',
        live: null,
    },
    {
        id: 'users.crowd.override_tier', method: 'POST', path: '/api/edith/crm/crowd', risk: RISK.CONFIG, undo: 'self', read: 'crowds', keys: ['recCrowdInfo'],
        check: (b) => overrideTierProblem(b),
        note: '编辑官方老客的一个档位（「编辑老客」页）：改写官方人群的定义，绑定它的优惠券也跟着变（页面确认框：人群编辑后，对绑定的优惠券也生效，但不影响已领券的消费者政策核销，只影响后续领券用户，确认编辑人群么?）——不触达买家、不直接动钱，但改变的是券发给谁。'
            + '体 {recCrowdInfo: {baseCondition, overrideCrowdId, custom: true, name: "老客", crowdDesc}}，baseCondition 是 JSON 文本 {relation: "and", children: [{k: 周期, v: 下限, o: "GREATER"}, {k: 周期, v: 上限, o: "LESS_EQUAL"}]}（最高档位没有上限）；'
            + '金额是整元（v 没有 ×100）；与 users.crowd.create 同路径同方法，由 overrideCrowdId 区分——守卫对 create 拒绝带 overrideCrowdId 的体、对本条拒绝不带它的体。'
            + '页面一次并发发五档、没有回滚；命令一次只发一档，先读全部五档、用页面的规则（下限必填、除最高档外上限必填、下限 < 上限、各档递增且允许不连续）校验改后的五档，改完读回五档。撤销 = 写回读到的旧区间（撤销提示带着它）。'
            + '账号的官方人群是五个用户资产类型（单个 EQUAL 标签，没有 ableEdit 与 overrideCrowdId），不是档位：本账号上命令的真实运行是 STATE_CONFLICT，写入路径没有在真实档位行上跑过。'
            + '不在常设授权内（改的是已有的官方人群，绑定的券跟着变），每次真实写入都要逐项书面约定',
        evidence: 'ark-app-circle 编辑老客页（路由 EditOldCustomer /app-circle/edit-old-customer，分块 4313.ec1dcfe.chunk.js 模块 63786：档位的载入 @14100–14961（GET crm/crowd_v2 {pageNo: 1, pageSize: 12, version: 10, custom: false}，每行一档，k / v 取 baseCondition 的 children）、'
            + '校验 _(true) @11700–12900、提交 @12813–14100（确认框，Promise.all 五个 POST，体 @13578 {baseCondition, overrideCrowdId, custom: true, name: "老客", crowdDesc}）、周期选项 7000049–7000053 与 InputNumber min 0 precision 0 @10500）；'
            + '请求函数 9424 模块 87644 的 A（post("CREATE_CUSTOM_CROWD", body, {transform: false})）；官方人群表的「编辑」只在行 ableEdit 为 true 时可点（分块 8454 @84654）；'
            + '页面代码，没有抓到实时请求；真实只读 2026-10-13：官方人群列表 5 行（了解 兴趣 新客 老客 亲密），每行一个 EQUAL 标签，没有 ableEdit 与 overrideCrowdId',
        live: null,
    },
    {
        id: 'item.stock.unbind', method: 'POST', path: '/api/edith/product/remove_sku_whcodes', risk: RISK.BUYER_VISIBLE, undo: null, read: 'stock', keys: ['skuId', 'whcodes'],
        check: (b) => stockUnbindProblem(b),
        note: '解除一个多仓区域库存 SKU 与一个仓库的绑定（库存管理列表「仓库信息」格的解除图标，确认框「确认解除该商品与仓库的绑定关系？」）：该 SKU 不再从这个仓库发售，买家立即买不到（买家可见）。'
            + '页面只给「enableMultiWarehouse 且非 组合品 / 渠道 / 多包组（ipq > 1）/ 店铺冻结 / 商品冻结」的行画这个图标，命令发送前同样拒绝（STATE_CONFLICT）；体只有 skuId 与恰一个仓库码'
            + '（行只有一个仓库时是它的码；多仓行展开后每个仓库子行各发各的），解除 SKU 唯一的仓库页面不拦（SKU 随之没有仓库），命令只作警告。'
            + '没有撤销：把仓库加回去是页面的多仓「编辑库存」编辑器（adjust_sku_stock 多行 + removeTag），本工具的 stock-adjust 不做多仓形式，所以 undo 是 null；解除后该仓库的库存数字是否保留没见过。'
            + '应答页面不读（成功提示「解除成功」，失败提示 message，缺省文案写的是「清空失败」，是页面的笔误）；读回是库存列表该 SKU 的 baseStockInfos 不再含这个仓库、其余仓库仍在。'
            + '没有真实发送过：账号没有多仓区域库存 SKU（库存列表按多仓区域库存筛选为空），这个图标对它的 SKU 一个都不存在',
        evidence: 'itemark 库存管理列表「仓库信息」格 StockInfoCell（分块 all/3502.c55a7ce8.js 模块 28322 @9081：图标条件 enableMultiWarehouse && !(unionType === 1 || isChannel || ipq > 1 || isFrozen || itemFreeze) @10726，'
            + '确认框 @11385，请求 POST remove_sku_whcodes @9802，体 {skuId, whcodes: [baseStockInfos[0].whcode]}，transform:false 即线上驼峰；多仓行展开成每个仓库一个子行是同模块的 R @40916）；'
            + '另一个构建（ark-app-item all/1745.b95aa4b.chunk.js @17925）同样；页面代码，没有抓到实时请求；真实只读 2026-10-13：库存列表 20 行 enableMultiWarehouse 全为 false、按多仓筛选 0 行',
        live: null,
    },
    {
        id: 'item.stock.clear', method: 'POST', path: '/api/edith/product/batch_clear_sku_stock', risk: RISK.BUYER_VISIBLE, undo: null, read: 'stock', keys: ['skuIds', 'async', 'whcode'],
        check: (b) => stockClearProblem(b),
        note: '清空一个多仓区域库存 SKU 一个仓库（或全部仓库）的在仓库存（库存管理列表「在仓库存」格的清空图标，确认框「确认清空在仓库存？」；工具栏的批量清空是 async: true 的任务，不做）：'
            + '清空后该仓库立即售罄（买家可见）；行内图标的确认框只问「确认清空在仓库存？」，同页工具栏批量清空的确认框写明「清空后操作不可恢复」。体 {skuIds: [一个], async: false, whcode?}：行只有一个仓库（含多仓展开后的仓库子行）时 whcode 是这个仓库，'
            + '有多个仓库的 SKU 行 / 展开的父行不带 whcode，平台随之清空这个 SKU 的全部仓库，所以命令要求 --warehouse 或 --all-warehouses 二选一。'
            + '图标条件同 item.stock.unbind，命令发送前同样拒绝；没有撤销命令：技术上再调库存可以把数字加回去，库存变更记录保留了清空前的数量（stock-log），但 stock-adjust 不处理多仓 SKU，所以 undo 是 null；'
            + '清空对保留库存（reservedStock）的影响页面没说。应答页面不读；读回是库存列表被清空的仓库 stock 为 0、其余仓库不变（变了写进 sideEffects），另读变更记录的最新一条展示（不参与判定）。'
            + '没有真实发送过：账号没有多仓区域库存 SKU',
        evidence: 'itemark 库存管理列表「在仓库存」格 StockCell（分块 all/3502.c55a7ce8.js 模块 28322 @13058：图标条件 @14512，确认框 @15171，请求 @13864 {skuIds: [skuId], async: false, '
            + 'whcode: expanded || 仓库数 > 1 || 无仓库 ? 不带 : 该仓库}）；请求封装模块 56653（分块 all/4953.d6344a4f.js @39090，POST batch_clear_sku_stock，transform:false 即线上驼峰）；'
            + '工具栏批量清空（同分块 4953 BatchClearStockModal @8309，体 {skuIds: [...], async: true} @8796，确认框「清空后操作不可恢复」@10745）不登记；另一个构建（ark-app-item all/8894.c0d826a.chunk.js @2287）同样；页面代码，没有抓到实时请求',
        live: null,
    },
    {
        id: 'warehouse.create', method: 'POST', path: '/api/edith/logistics/warehouse/seller_warehouse/create', risk: RISK.CONFIG, undo: null, read: 'warehouses',
        keys: ['code', 'name', 'zone_code', 'address', 'contact_name', 'contact_tel'],
        check: (b) => warehouseCreateProblem(b),
        note: '新建一个卖家自己的仓库（仓库管理「新建仓库」）：卖家后台配置，买家看不到，但仓库配上配送地区后参与发货路由。**创建后无法删除也无法停用**：页面没有这类调用（枚举过 logistics 下所有仓库路径），'
            + '仓库编码创建后也不能改，所以 undo 是 null；页面的校验：编码必填、仅字母数字下划线、不能只有下划线、最多 24 位，名称必填最多 50 位，地区必填且只能选到叶子（街道 / 乡镇，leaf_flag）；'
            + '地址的规则写 required:false 但校验函数拒绝空（命令要求非空）。命令发送前读仓库列表确认编码不重复（页面不查，服务端对重复编码的行为没见过），并按平台的区域字典逐级核对 --zone 的路径。'
            + '读回：仓库列表里该编码的行，名称、区域（省市区街道码的最深一级）、地址与联系人逐项比对（地址与联系人只比对不输出）。账号没有自建仓库，列表行结构没见过；没有真实发送过：创建出来的仓库删不掉，真实验证要逐项书面约定',
        evidence: 'fulfillmentlogisticsark 仓库管理「新建仓库」弹窗 WarehouseModal（分块 all/6541.f6b6a6a3.js 模块 73980 @4471：校验 @5249 起，提交 @5888 的 l = {code, name, zoneCode: 路径最后一级, address, contactName, contactTel}，'
            + 'POST seller_warehouse/create @6388，transform:true 即线上 snake_case；成功提示「仓库创建成功」后可继续「设置配送地区」）；区域选择 AreaSelect @2833 起（level 4、单选、checkStrictly:false、叶子 = leaf_flag 或码长 > 10）；'
            + '读：GET seller_warehouse/list（@2378，答 {data: {success, code, data: [行], count}}，账号为空）、GET zone_info/zones（真实读 2026-10-13：data.data_list [{code, name, upper, leaf_flag}]，四级、末级 12 位码 leaf_flag true）；没有抓到实时写请求',
        live: null,
    },
    {
        id: 'warehouse.update', method: 'POST', path: '/api/edith/logistics/warehouse/seller_warehouse/update', risk: RISK.CONFIG, undo: 'self', read: 'warehouses',
        keys: ['code', 'name', 'zone_code', 'address', 'contact_name', 'contact_tel'],
        check: (b) => warehouseUpdateProblem(b),
        note: '编辑一个仓库的名称 / 区域 / 地址 / 联系人（仓库管理「编辑仓库」）：页面把整张表单发出（编码输入框禁用、原值发回；其余字段是行里的值或改后的值），命令照做：没给的字段取列表行的值，'
            + '行里没有地址等必填项（没见过的行结构）时拒绝而不是发空；全部与行相同时 NO_CHANGE_NEEDED。写回旧值即复原（撤销提示带名称与区域，地址与联系人不打印，--raw 的列表里有）。'
            + '读回同 warehouse.create：仓库列表该编码的行逐项比对。账号没有自建仓库，行结构没见过；没有真实发送过',
        evidence: 'fulfillmentlogisticsark 仓库管理「编辑仓库」（分块 all/6541.f6b6a6a3.js 模块 73980：同一个 WarehouseModal，type EDIT；预填 @4932-5227 取行的 code / name / provinceCode / cityCode / areaCode / townCode / address / contactName / contactTel，'
            + '提交 @5888，POST seller_warehouse/update @6876，transform:true 即线上 snake_case，体与 create 同样六个键）；页面代码，没有抓到实时请求',
        live: null,
    },
    {
        id: 'warehouse.coverage.update', method: 'POST', path: '/api/edith/logistics/warehouse/warehouse_coverage/update', risk: RISK.CONFIG, undo: 'self', read: 'warehouses', keys: ['wh_code', 'zone_list'],
        check: (b) => warehouseCoverageProblem(b),
        note: '整表替换一个仓库的配送地区（仓库管理「配置配送地区」）：zone_list 是该仓库全部覆盖的区域码，页面的弹窗用行里已有的 coverageList 预填、再取每条选中路径的最后一级发出，所以是整表替换；'
            + '空选择页面拦截（配送地区必填），本命令同样拒绝。决定哪些地区能由这个仓库发货与仓库优先级的候选（配送地区之外的仓库不参与该地区）：卖家后台配置，买家不直接看到；写回读到的旧列表即复原。'
            + '命令提供 --zones（整表）与 --add / --remove（在行里的现有列表上增减，等同页面预填后勾选 / 取消），新增的路径逐级核对平台区域字典（最多三级到区县）。'
            + '页面「选中父级是发父级码还是发全部子级码」没验证，读回不符判 ACCEPTED_UNVERIFIED 并给出两个列表。账号没有自建仓库，行结构没见过；没有真实发送过',
        evidence: 'fulfillmentlogisticsark 仓库管理「配置配送地区」弹窗 DeliveryAreaModal（分块 all/6541.f6b6a6a3.js 模块 73980 @11361：预填 l @11645 取 coverageList 每项 [provinceCode, cityCode, areaCode]，'
            + '提交 @12249：zoneList = 选中路径的最后一级，POST warehouse_coverage/update @12639 {whCode: 仓库编码, zoneList}，transform:true 即线上 snake_case；多选级联 level 3、checkStrictly:false）；页面代码，没有抓到实时请求',
        live: null,
    },
    {
        id: 'warehouse.priority.create', method: 'POST', path: '/api/edith/logistics/warehouse/warehouse_priority/create', risk: RISK.CONFIG, undo: 'warehouse.priority.delete', read: 'warehouses',
        keys: ['zone_code', 'warehouse_priority_list'],
        check: (b) => priorityCreateProblem(b),
        note: '给一个配送地区设置仓库优先级（仓库优先级「设置仓库优先级」）：决定该地区的订单先选哪个仓库（页面横幅：未配置优先级的地区默认选库存最高的仓）。页面把覆盖该地区的全部仓库（GET list_by_zone）按拖动后的顺序整表放进去，'
            + '不能选子集；命令要求 --order 恰好是这些仓库的一个排列。页面不拦「这个地区已经有设置」，平台对此的行为没见过，命令在已有设置时拒绝（改用 update）。撤销 = warehouse.priority.delete 删掉这个地区的设置。'
            + '卖家后台配置，买家看不到。读回：优先级列表里该地区的行，仓库顺序等于所要求的。账号没有自建仓库，行结构没见过；没有真实发送过',
        evidence: 'fulfillmentlogisticsark 仓库优先级「设置仓库优先级」抽屉 PriorityDrawer（分块 all/6009.13ed9695.js 模块 32576 @6566：选区域后 GET seller_warehouse/list_by_zone @8500 取覆盖该区域的仓库，'
            + '确定 → POST warehouse_priority/create @7624 {zoneCode, warehousePriorityList: [{whCode, whName}]}，transform:true 即线上 snake_case）；GET list_by_zone 真实读 2026-10-13（一个省码答 {success, code, msg, data: []}）；没有抓到实时写请求',
        live: null,
    },
    {
        id: 'warehouse.priority.update', method: 'POST', path: '/api/edith/logistics/warehouse/warehouse_priority/update', risk: RISK.CONFIG, undo: 'self', read: 'warehouses',
        keys: ['zone_code', 'warehouse_priority_list'],
        check: (b) => priorityUpdateProblem(b),
        note: '调整一个已有优先级设置里仓库的顺序（仓库优先级行内「编辑」）：抽屉里区域选择禁用，列表是行自己的 warehousePriorityList（只能置顶 / 拖动改顺序，不能增删仓库），提交时每项带行里的 id；'
            + '命令要求 --order 恰好是行里的仓库的一个排列，名称与 id 取行里的值，顺序相同时 NO_CHANGE_NEEDED。写回旧顺序即复原（撤销提示带着旧顺序）。读回：优先级列表里该地区的行顺序等于所要求的。账号没有自建仓库，行结构没见过；没有真实发送过',
        evidence: 'fulfillmentlogisticsark 仓库优先级「编辑」抽屉（分块 all/6009.13ed9695.js 模块 32576 PriorityDrawer：EDIT 时 s.value 取行的 warehousePriorityList 并映射 {code: whCode, name: whName} @6566 起，'
            + '确定 → POST warehouse_priority/update @8013 {zoneCode, warehousePriorityList: [{whCode, whName, id}]}，transform:true 即线上 snake_case）；页面代码，没有抓到实时请求',
        live: null,
    },
    {
        id: 'warehouse.priority.delete', method: 'POST', path: '/api/edith/logistics/warehouse/warehouse_priority/delete', risk: RISK.CONFIG, undo: null, read: 'warehouses', keys: ['warehouse_priority_list'],
        check: (b) => priorityDeleteProblem(b),
        note: '删除一个配送地区的仓库优先级设置（仓库优先级行内「删除」，确认框「是否确认删除该设置？操作不可返回」）：该地区回到「库存最高的仓优先」。体没有 zone_code，只有行里 warehousePriorityList 的各项原样（线上 snake_case），'
            + '各项的字段是列表给的什么就发什么（没见过，账号没有仓库），守卫只要求每项有 wh_code、值是简单值、不带「继续 / 绕过」类键。页面文案写不可返回，所以 undo 是 null；技术上可以用 warehouse.priority.create 按原顺序重建（id 会变），命令的撤销提示带着删除前的顺序。'
            + '该地区没有设置时命令不发（NO_CHANGE_NEEDED，并列出有设置的地区）。读回：优先级列表里该地区的行消失。没有真实发送过',
        evidence: 'fulfillmentlogisticsark 仓库优先级列表行「删除」（分块 all/6009.13ed9695.js 模块 32576 @1915 的 i：POST warehouse_priority/delete @2057 {warehousePriorityList: rowData.warehousePriorityList}，transform:true 即线上 snake_case，'
            + '成功提示「删除成功」并重读列表）；确认文案 @2949；页面代码，没有抓到实时请求',
        live: null,
    },
    {
        id: 'item.channel.copy', method: 'POST', path: '/api/edith/product/copy_channel_sku', risk: RISK.BUYER_VISIBLE, undo: null, read: 'items', keys: ['itemIds', 'skuIds', 'isAsync', 'channel'],
        check: (b) => channelCopyProblem(b),
        note: '把主商品（商品维度）或主规格（规格维度）导入成新的渠道商品（商品管理「渠道商品」页签的「导入渠道品」）：创建新的渠道商品 / 规格，上架后买家可见；**不幂等**，同样的导入再发一次会再建一份。'
            + '体只有 itemIds 或 skuIds 之一（至多 30 个 24 位字母数字的 ID）、isAsync 恒 true、channel 恒 2（含义没有验证，页面恒发）；页面只校验 ID 格式与个数，命令另在发送前读列表确认 ID 是账号的主商品 / 主规格、'
            + '没有删除、不是渠道品（STATE_CONFLICT），并把已有渠道副本作为警告列出。没有撤销：这个流程里没有删除渠道品的调用（undo 是 null）。应答是 {taskId}，命令只用读去跟（GET product/query_task_status，页面每 800 ms 一次），'
            + '任务的 result.extraJson 是 {total, successCount, failCount, failUrl, failData}，失败文件（带签名的下载链接）只报「有」不下载；读回是渠道商品列表：每个请求的主商品新增了所要求的份数（渠道行的 orig_item_id 指向主商品）。'
            + '任务完成后的真实答案没见过（账号没跑过这类任务）；没有真实发送过：真实验证会创建一个删不掉的渠道品，要逐项书面约定',
        evidence: 'itemark 商品管理「渠道商品」页签「导入渠道品」（分块 all/4306.65f1bac8.js @31196：显示条件 页签为渠道商品且非供货商）→ ImportChannelModal（分块 all/2604.4ef20db4.js 模块 64534 @23328：'
            + '校验 @24095 起，每个 ID 24 位字母数字、至多 30 个；请求 POST copy_channel_sku @24960，体 {[商品维度 ? itemIds : skuIds]: ids, isAsync: true, channel: 2}，transform:false 即线上驼峰；'
            + '随后轮询 query_task_status，分块 all/9244.12c28c53.js 模块 6669（@1304）的 Ev @1761，每 800 ms，FINISHED 读 result.extraJson.failData）；渠道品列表的行有 orig_item_id（真实只读 2026-10-13：24 位文本）；没有抓到实时写请求',
        live: null,
    },
    {
        id: 'aftersale.negotiate.create', method: 'POST', path: '/api/edith/after-sales/create_negotiate', risk: RISK.BUYER_CONTACT, undo: null, read: 'aftersale',
        keys: [...NEGOTIATE_BODY_KEYS, 'package_id'],
        check: (b) => negotiateProblem(b, false),
        note: '向买家发起一次协商方案（页面「协商修改售后」抽屉的「确认发送」：确认发送后买家将即时收到协商消息提醒）：一次售后申请只能发起 1 次、之后只能改 1 次（aftersale.negotiate.update），买家在时效内接受后系统按方案自动推进售后流程——可能退款；页面没有撤回，所以没有撤销。'
            + '体按「场景号」限定字段集（同一路径，场景表来自页面的 switch：1 售后类型选错、2 运费、3 部分退款、5 消费者已知、6 退款变更、7 退货退款、8 其它、9 换货转仅退款、27 收货后快速改金额 = 类型 / 金额 / 原因 / 文案七项；'
            + '4 物流慢、24 协商取消退货、25 协商补发 = 变更说明 / 文案 / 状态；10–12、14 换货转退货 = 七项 + returns_address；20–23 换货延期或转退货 = 七项 + negotiate_delay_days + returns_address；'
            + '15–17、19 换货延期 = 类型 2 / cargo 0 / 变更说明 / 文案 / 天数；26 邀请买家补充凭证 = 变更说明 null / 文案）；场景 28 的表单要求上传凭证图片，不做，守卫拒绝。'
            + '金额是元（数字，两位小数，输入框 precision 2；页面不是分），不得超过平台模板给的 canApplyTotalAmount，国补订单只能全额；协商文案 ≤ 50 字（自定义）或平台模板文字；negotiate_change_comment 是表单自己生成的变更说明（「售后类型：…（原…），售后原因：…，退款金额：¥…」）。'
            + '「协商超时自动拒绝」模块（timeout_auto_reject_enabled，它开启后会在之后自动拒绝买家的售后申请）不做：体只在页面会带它时（灰度 after_sale_ark_negotiate 为 1 且订单不是换货）带 0，守卫拒绝 1，也拒绝它的 reason / audit_description / reject_proof_photos；'
            + '页面的「继续 / 绕过」类标志一个都没有，守卫拒绝带它们的体。只在服务端下发的 *_NEGOTIATE_START 按钮存在且 blocked 为 false、订单还没有协商方案、且平台模板列出该场景时才发；'
            + '读回：详情 after_sale.negotiate_order[0] 的 negotiate_scene / negotiate_returns_amount（按分比较）/ negotiate_returns_type；文案、原因、天数、地址卡片不显示，列为无法核验，所以最多 ACCEPTED_UNVERIFIED',
        evidence: 'fulfillmentaftersaleark 售后详情页「协商修改售后」抽屉：分块 194.f4d95bc7 模块 84015（NegotiateDrawer：提交 V @101267——先 isChanged（「当前方案与原方案一致，需要修改后才能提交」@101588）再校验再 C.submit(extra)，extra = 协商超时自动拒绝模块的 modelPayload，仅当订单类型不是换货且灰度 AFTER_SALE_ARK_NEGOTIATE 为 1），'
            + 'store 分块 970.0bbe54c5 模块 91253 的 class H.submit（@412716：{…stateForm.getFormData(), negotiateScene, returnsId, …extra}，新建再加 packageId = 场景 meta.packageId || state.packageId，修改再加 negotiateId），'
            + '各场景的表单类 W z Y $ J Z Q ee et en er ei eo el ec eu（同一模块，getFormData 的键与 validate 的话：请修改售后类型 / 请输入协商文案 / 退款金额须大于 0 / 退货金额不能大于订单商品总金额 / 请选择售后原因 / 请输入3-7天）；'
            + '请求封装 index.bc91e31f 模块 28512（m：httpPost("/api/edith/after-sales/create_negotiate", e, {transform: true}) @14933），缺省 transform（线上 snake_case），售后包装器不带 bill-type；按钮 *_OPERATOR_NEGOTIATE_START → openNegotiateDrawer（分块 970.0bbe54c5 模块 10825）；'
            + '页面代码，没有抓到实时请求（账号的 19 个售后单全部已完成或已取消：模板不答任何场景、没有按钮、没有协商方案）',
        live: null,
    },
    {
        id: 'aftersale.negotiate.update', method: 'POST', path: '/api/edith/after-sales/update_negotiate', risk: RISK.BUYER_CONTACT, undo: null, read: 'aftersale',
        keys: [...NEGOTIATE_BODY_KEYS, 'negotiate_id'],
        check: (b) => negotiateProblem(b, true),
        note: '修改已经发出的协商方案（页面协商方案卡片的「修改协商方案」：用户确认前可修改 1 次；确认修改售后方案吗？确认发送后，新方案将重新发送给用户，且不可再修改）：体与 create_negotiate 相同（同一场景的字段集，场景由卡片强制为原方案的场景），'
            + '但带 negotiate_id（取自详情 negotiate_order[0].negotiate_id）而不带 package_id；买家立即收到新方案，之后不能再改，也不能撤回，所以没有撤销。其余规则（金额元、文案、超时自动拒绝恒为 0 或不带、没有继续标志、不做场景 28）同 aftersale.negotiate.create。'
            + '只在卡片的 can_edit 为 true、场景与原方案一致且平台模板仍列出该场景时才发；读回：negotiate_order[0] 的 negotiate_id 不变、金额与类型为新值，can_edit 之后应为 false（页面文案「协商方案只可修改 1 次」，没有真实见过，只报告）',
        evidence: 'fulfillmentaftersaleark 售后详情页的协商方案卡片：分块 43.7955b3da 模块 74240 的 AfterSaleNegotiateInfo / AfterSaleNegotiateInfoV2（@127225 / @374161：handleEdit = forceSceneUpdate(negotiateScene) + setUpdateState(true) + setNegotiateId(negotiateId) 后打开抽屉，'
            + '按钮 disabled: !negotiateOrder.canEdit），抽屉与 store 同 aftersale.negotiate.create（store 的 submit 对 updateState 走 postUpdateNegotiate，index.bc91e31f 模块 28512 的 v：httpPost("/api/edith/after-sales/update_negotiate", e, {transform: true}) @15273）；'
            + '页面代码，没有抓到实时请求，negotiate_order 的行结构没有见过',
        live: null,
    },
    {
        id: 'aftersale.arbitrate.message', method: 'POST', path: '/api/edith/after-sale/arbitrate/supply_proof', risk: RISK.BUYER_CONTACT, undo: null, read: 'aftersale-arbitration',
        keys: ['supply_proof_desc', 'ticket_no', 'returns_id', 'supply_proof_type', 'proof_photos', 'proof_files'],
        check: (b) => supplyProofProblem(b, 2),
        note: '平台介入中（status 14）的售后单向平台留言（页面「留言」抽屉：说明必填、≤ 200 字，附件非必填）：留言进入平台的仲裁工单，平台据此裁决——可能判商家责任、动钱；提交后不可撤回，所以没有撤销。'
            + '同一路径 supply_proof_type 为 1 的是补充举证（aftersale.arbitrate.evidence）。体 {supply_proof_desc, ticket_no, returns_id, supply_proof_type: 2, proof_photos: [], proof_files: []}：ticket_no 取详情的 ticket_no，'
            + '附件（图片 ≤ 5 MB、文件 ≤ 10 MB，先传图床）是另一个写，两个列表恒为 []，守卫拒绝非空。只在服务端下发的 *_PLATFORM_INVOLVED_LEAVE_MESSAGE 按钮存在且 blocked 为 false、订单在平台介入中、详情带工单号时才发；'
            + '读回：GET after-sale/arbitrate/<id>/list 的当前记录里商家留言数比发送前多 1（文字本身没有已知的读回字段，列为无法核验，所以最多 ACCEPTED_UNVERIFIED）',
        evidence: 'fulfillmentaftersaleark 售后详情页「留言」：分块 43.7955b3da 模块 74240 的 MessageDrawer（@208373：{supplyProofDesc, ticketNo, returnsId, supplyProofType: 2} + proofPhotos / proofFiles，说明规则「请输入留言信息」、max-length 200）与 routeToDispute 时的 MessageDrawerNew（@392765，同键、表单库的顺序），'
            + '请求 cp（@208261：httpPost("/api/edith/after-sale/arbitrate/supply_proof", e, {transform: true})），缺省 transform（线上 snake_case），售后包装器不带 bill-type；按钮 handleMessageApply（@146562，*_PLATFORM_INVOLVED_LEAVE_MESSAGE，模块 10825）；'
            + '页面代码，没有抓到实时请求（账号没有平台介入中的单，没有工单号）',
        live: null,
    },
    {
        id: 'aftersale.arbitrate.evidence', method: 'POST', path: '/api/edith/after-sale/arbitrate/supply_proof', risk: RISK.BUYER_CONTACT, undo: null, read: 'aftersale-arbitration',
        keys: ['supply_proof_desc', 'ticket_no', 'returns_id', 'supply_proof_type', 'proof_photos', 'proof_files', 'reject_reason_desc', 'reject_reason_name', 'concat_user_type'],
        check: (b) => supplyProofProblem(b, 1),
        note: '平台介入中（status 14）的售后单向平台补充举证（页面「补充举证」抽屉，表单由 GET after-sale/arbitrate/supply_proof/config 下发）：举证进入平台的仲裁工单，平台据此裁决——可能判商家责任、动钱；提交后不可撤回，所以没有撤销。'
            + '灰度形式（详情 route_to_dispute 为真）只有说明 supply_proof_desc（必填、≤ 200 字）；非灰度形式另有 reject_reason_desc / reject_reason_name（二者都是 config 里拒绝原因的 name）与 concat_user_type（联系买家方式，config 里 arbitrate_concat_user_types 的 name），三者同在同缺。'
            + '图片与文件（≤ 9 张 5 MB、≤ 3 个 10 MB，非必填）是另一个写，proof_photos / proof_files 恒为 []，守卫拒绝非空。只在服务端下发的 *_PLATFORM_INVOLVED_REPLENISH 按钮存在且 blocked 为 false、订单在平台介入中、详情带工单号时才发；'
            + '读回：仲裁记录的当前记录里商家举证出现（merchantSupplyProof；发送前已有则无法区分，列入说明）；文字与两个选择值没有已知的读回字段，列为无法核验，所以最多 ACCEPTED_UNVERIFIED。非灰度形式的键名取自页面表单 schema 的解构路径「{ rejectReasonDesc, rejectReasonName }」，没有真实见过',
        evidence: 'fulfillmentaftersaleark 售后详情页「补充举证」：分块 43.7955b3da 模块 74240 的 cT（@217366：灰度 isGray = !!afterSaleInfo.routeToDispute @405250；表单 schema {"{ rejectReasonDesc, rejectReasonName }", "{ supplyProofDesc, proofPhotos, proofFiles }", concatUserType}，'
            + '提交 v：t.supplyProofType = 1, t.ticketNo, t.returnsId, proofPhotos 并入图片、proofFiles 留非图片 → cp(t)），config 读取 cB（GET after-sale/arbitrate/supply_proof/config {ticketNo, afterSaleId, supplyProofType: 1}，答 proofExamples / arbitrateSupplyProofRejectReasons / arbitrateConcatUserTypes / requireProofDesc），'
            + '按钮 handleProofApply（@146040：灰度 AFTERSALE_ARBITRATE_MODULE 开才开抽屉，否则跳 /app-merchant/cs/<ticketNo>；*_PLATFORM_INVOLVED_REPLENISH，模块 10825）；页面代码，没有抓到实时请求',
        live: null,
    },
    {
        id: 'aftersale.freight_claim.agree', method: 'POST', path: '/api/edith/promiss/express/agree', risk: RISK.MONEY, undo: null, read: 'aftersale-arbitration',
        keys: ['returns_id', 'approve_amount'],
        check: (b) => freightProblem(b, 'agree'),
        note: '同意买家的运费报销（页面退款弹窗在订单有运费报销窗口——new_reimbursement_window 且 promise_ship_fee——时换成的「退款退运费」弹窗，其「确认退款」就是这个请求）：同意即退款给买家并由商家承担买家退货运费，钱从卖家账户出、不可撤回，所以没有撤销。'
            + '体 {returns_id, approve_amount}：approve_amount 是分（整数，页面 Big(fee_detail_info.compensate_buyer_return_express_fee).times(100)，元文本 × 100；不是元），不得超过页面自己的 1000 元；'
            + '页面不发 update_at，也不带金额以外的东西；换货的两种弹窗（收货并发货、确认收货）还带 express_no / express_company_code，不做，守卫拒绝；ignore_warning 是页面在平台答 402 / 12 后点「继续发货」才带的标志，一律不带。'
            + '只在服务端下发的退款类按钮存在且 blocked 为 false、订单的运费报销窗口开着、报销单详情（POST promiss/express/detail）给得出运费与订单退款额时才发；'
            + '读回：订单 status 4、refunded true、refund_fee 等于弹窗的订单退款额（按分），报销卡片（GET after-sales/reimbursement）的 reimbursement_amount（分）等于 approve_amount；任何一项不符都是 ACCEPTED_UNVERIFIED',
        evidence: 'fulfillmentaftersaleark 退款弹窗（有运费报销窗口时）：分块 194.f4d95bc7 模块 88388 的 RefundWithFreightModal（agree：@52107，{returnsId, approveAmount: Number(Big(fee).times(100).toFixed(0))}，exchange 型再加 expressNo / expressCompanyCode，重发时 ignoreWarning），'
            + '开启条件 openRefundModal（分块 43.7955b3da 模块 74240 @182998：newReimbursementWindow && promiseShipFee → openRefundWithFreightModal(e, t, "refund")，调用 @183376，定义 @184423）；请求封装 index.bc91e31f 模块 92077（httpPost("/api/edith/promiss/express/agree", e, {transform: true}), showError false），'
            + '缺省 transform（线上 snake_case），售后包装器不带 bill-type；已见的一张有报销的单是已完成的（reimbursement_amount 为分，与弹窗的元文本相等）；页面代码，没有抓到实时写请求',
        live: null,
    },
    {
        id: 'aftersale.freight_claim.modify', method: 'POST', path: '/api/edith/promiss/express/modify', risk: RISK.MONEY, undo: null, read: 'aftersale-arbitration',
        keys: ['returns_id', 'modified_amount', 'modify_reason', 'modified_proof_photos'],
        check: (b) => freightProblem(b, 'modify'),
        note: '对买家的运费报销协商修改运费（页面弹窗开「运费协商」→「修改运费金额」）：体 {returns_id, modified_amount, modify_reason, modified_proof_photos}，modified_amount 是分（页面 Big(元).times(100).round()；输入 0–1000 元，不得低于 fee_detail_info.min_change_amount_fen），说明 ≤ 100 字。'
            + '页面要求至少一张修改凭证（校验 proofFiles 非空，「请上传修改凭证」，与其他字段无关），图片上传是另一个写：本命令把凭证列表恒发 []，因此在页面规则下这个请求永远不会被命令真正发出——命令读到订单状态后一律 STATE_CONFLICT「需要上传凭证，本命令不支持」，不发送；登记它是为了让守卫认得这条路径与体形、拒绝任何别的体。'
            + '不可撤回，没有撤销。守卫拒绝非空凭证、express_no / express_company_code（换货形式）、ignore_warning 与别的「继续」标志',
        evidence: 'fulfillmentaftersaleark 退款退运费弹窗的「协商」：分块 194.f4d95bc7 模块 88388（modify：@51069，{returnsId, modifiedAmount: Big(x).times(100).round().toNumber(), modifyReason, modifiedProofPhotos}；规则 eT：proofFiles required + validator 非空；'
            + '金额 min = minChangeAmountFen / 100、max = 1000，说明 max-length 100）；请求封装 index.bc91e31f 模块 92077，缺省 transform（线上 snake_case）；页面代码，没有抓到实时请求',
        live: null,
    },
    {
        id: 'aftersale.freight_claim.reject', method: 'POST', path: '/api/edith/promiss/express/reject', risk: RISK.MONEY, undo: null, read: 'aftersale-arbitration',
        keys: ['returns_id', 'reject_reason', 'reject_proof_photos'],
        check: (b) => freightProblem(b, 'reject'),
        note: '拒绝买家的运费报销（页面弹窗开「运费协商」→「拒绝退运费」）：体 {returns_id, reject_reason, reject_proof_photos}，拒绝原因 ≤ 200 字。页面要求至少一张拒绝凭证（「请上传拒绝凭证」，校验 proofFiles 非空），图片上传是另一个写：凭证列表恒发 []，'
            + '所以命令读到订单状态后一律 STATE_CONFLICT「需要上传凭证，本命令不支持」，不发送；登记它是为了让守卫认得这条路径与体形。不可撤回，没有撤销。守卫拒绝非空凭证、换货形式的 express_no / express_company_code、ignore_warning',
        evidence: 'fulfillmentaftersaleark 退款退运费弹窗的「协商」：分块 194.f4d95bc7 模块 88388（reject：@51562，{returnsId, rejectReason, rejectProofPhotos}；规则 eT：proofFiles required；原因 max-length 200）；请求封装 index.bc91e31f 模块 92077，缺省 transform（线上 snake_case）；'
            + '页面代码，没有抓到实时请求',
        live: null,
    },
    {
        id: 'aftersale.appeal.submit', method: 'POST', path: '/api/edith/governance/traction/batch_appeal', risk: RISK.MONEY, undo: null, read: 'aftersale-appeal',
        keys: ['summaryReason', 'orderId', 'compensateIds', 'appealReason', 'channel', 'sourceType', 'appealType', 'attchs'],
        check: (b) => appealProblem(b),
        note: '对平台就售后单作出的判责（赔付 / 处罚，「售后申诉」抽屉里的一条责任）发起申诉：申诉说明发给平台，平台的裁决可能动钱，提交后页面没有撤回，所以没有撤销。体是驼峰的（页面用启动器客户端、transform: false，键原样上线）：'
            + '{summaryReason, orderId, compensateIds: [bizId], appealReason, channel: 2, sourceType: "pc-aftersale", appealType: "1", attchs: []}——售后页的常量：channel 2（ORDER_REFUND）、sourceType "pc-aftersale"、appealType "1"（"2" 只在 sourceType 为 "pc-kf" 的客服页），'
            + 'compensateIds 恰为一个责任（责任行的 bizId，不做批量），appealReason ≤ 200 字，attchs 恒为 []（附件上传是另一个写）。守卫拒绝别的 channel / sourceType / appealType 与「继续」类标志。'
            + '只在 greyStatus.arbitrationGreyStatus 为 false（为 true 时页面把按钮换成「查看仲裁」）、责任行状态为 0「可申诉」、原因取自平台 query_guidance 的 reasonList 时才发；'
            + '读回：责任行（query_dutys）状态变为 1「申诉中」，申诉详情（query_guidance 的 appealDetails[0]）的 summaryReason / appealReason 等于所发；形状没有真实见过，不符判 ACCEPTED_UNVERIFIED',
        evidence: 'fulfillmentaftersaleark 售后详情页「售后申诉」：分块 43.7955b3da 模块 74240 的 AppealSubmit（@247613：h 提交体 {summaryReason, orderId, compensateIds: [compensateId], appealReason, channel, sourceType, appealType: sourceType !== "pc-kf" ? "1" : "2", attchs}，'
            + '规则「请选择申诉原因」「请输入申诉说明」、说明 max-length 200）与 s0（@251721：u8.LV.post("/api/edith/governance/traction/batch_appeal", e, {transform: false})），列表 AppealList（@269239：query_dutys @270389 {entityId: returnsId, orderId: packageId}，行的「发起申诉」仅 status APPEAL_WAIT 且灰度 arbitrationGreyStatus 为假，ArkDrawer 的 channel = ORDER_REFUND 2、source-type "pc-aftersale"，compensate-id = 行的 bizId），'
            + '打开按钮 V（@397978）读灰度 gx.S（分块 194.f4d95bc7 模块 70593：POST ark/violation/check_grey_status {scene: ["arbitrationGreyStatus"]}）；页面代码，没有抓到实时请求（账号没有可申诉的责任）',
        live: null,
    },
    {
        id: 'aftersale.assistant.change', method: 'POST', path: '/api/edith/after-sales/assistant/change', risk: RISK.MONEY, undo: 'self', read: 'aftersale-assistant', keys: ['strategy_id', 'change_status_type'],
        check: (b) => assistantChangeProblem(b),
        note: '售后助手策略的启用 / 停用 / 删除（change_status_type 1 / 2 / 3；页面策略列表的开关与「删除」）：一条启用的策略会对符合条件的售后单自动执行——包括自动退款——所以启用是长期授权动钱，不是一次性的动作；它之后处理哪些单、退多少，由策略自己的设置决定（策略与模板见 aftersale-assistant）。'
            + '启用（1）与停用（2）互为撤销（undo self：同一接口取反）；删除（3）后策略没有了，不可恢复（页面「删除后该策略将不会再覆盖售后活动，已生效的售后订单将不受影响」）。'
            + '页面规则：canEdit 为 false 且未启用（status ≠ 1）的策略开关置灰、点击直接返回——不能启用，但可以停用与删除；其余由平台判定。策略的新建与修改（assistant/create、assistant/update，体由模板下发、没有固定 schema）不做。'
            + '先读策略列表（query_assistant_strategy，读完整）确认存在；读回：启用 → 行 status 为 1，停用 → 行 status 不为 1，删除 → 完整的列表里不再有该策略',
        evidence: 'fulfillmentaftersaleark 售后助手首页的策略列表：分块 488.d2ec220f 模块 11194 的 AssistanceStrategyListPane（开关 _ @10901：canEdit === false && status !== 1 时直接返回，确认框后 updateAssistanceStrategyStatus({strategyId, changeStatusType: 1 === status ? 2 : 1})；删除 D：deleteAssistanceStrategy(strategyId)），'
            + 'store 分块 970.0bbe54c5 模块 91253 的 updateAssistanceStrategyStatus / deleteAssistanceStrategy（@399906 / @400173：postAssistantChange({strategyId, changeStatusType: 1|2|3}) 后重读列表）；请求封装 index.bc91e31f 模块 28512 的 N（httpPost("/api/edith/after-sales/assistant/change", e, {transform: true}) @17192），'
            + '缺省 transform（线上 snake_case），售后包装器不带 bill-type；页面代码，没有抓到实时请求（账号的两条策略未动）',
        live: null,
    },
    {
        id: 'users.plan.create', method: 'POST', path: '/api/edith/crm/activity', risk: RISK.BUYER_CONTACT, undo: 'users.plan.cancel', read: 'operation-plans', query: ['from'],
        keys: ['name', 'estimateCount', 'sellerId', 'recommendCrowdId', 'includeCoupon', 'couponPO', 'privateMessagePO', 'smsPO', 'contactTypes', 'activityType', 'sendTime'],
        check: (b, q) => planCreateProblem(b, q),
        note: '新建一个运营计划：到发送时间，平台把所选短信（可带薯券）发给人群里的每个成员，并按条按人扣费（页面：短信价格 0.03 元/条，将在下月账单中扣除；预估花销 = 人群预估人数 × 短信条数 × 0.03）；'
            + '薯券是商家负债（买家使用时由商家承担）。发出后页面没有办法撤回：只有状态 1（初始化，待发送）的计划能「终止」（users.plan.cancel），运行中与已完成的不能。'
            + '体照页面（transform:false，线上驼峰）：{name, estimateCount（取自人群行的预估人数）, sellerId 与 smsPO.shopName（会话的卖家 ID 与店铺名，执行时从 seller/info/v2 读，不打印不保存）, recommendCrowdId, includeCoupon, '
            + 'couponPO（不发券时是 {}，发券时是 {name, templateId, threshold 分, discount 分, amountConfig}）, privateMessagePO: ""（私信不提供）, smsPO {linkId, renderTemplateType 0 商详页 / 2 活动页, templateId, shopName}, '
            + 'contactTypes: [0], activityType: 0, sendTime（毫秒）}，查询串 ?from=ark 属签名输入。守卫把体限定为这份表单：链接不留空（页面允许留空，本工具不发）、不带任何「继续」类标志、名称 ≤ 20 字（旧表单的限制）、'
            + '人群预估人数必须是正整数（人数未知不发）。账号没有短信模板与运营计划：行结构按页面代码；sms_test_send（真实发短信到输入的手机号）永不调用',
        evidence: 'ark-app-circle 人群运营「定向运营」抽屉的「创建运营计划」：分块 8454 模块 79896 的 OperateStrategy（@63633 起，提交体 @66244，校验 @65972：请输入计划名称 / 请选择短信模版 / 请选择发送时间；发送时间选择器 @65222 禁用今天之前与 now+14 天之后），'
            + '请求在分块 9424 模块 87644 的 b（http.post("ECRM_OPERATION_PLANS_NEW", body, {params: {from: "ark"}, transform: false})，API 表分块 5011 模块 67430 @464）；预估花销公式 @67917；时段规则取自旧表单（ark-ecrm 分块 @104186 validateSendTime：hour >= 8 && hour < 22；名称上限 @99393）。'
            + '页面代码，没有抓到实时请求（账号没有短信模板、计划与可发送的人群）',
        live: null,
    },
    {
        id: 'users.plan.cancel', method: 'PUT', path: '/api/edith/crm/activity_cancel', risk: RISK.BUYER_CONTACT, undo: null, read: 'operation-plans', query: ['activityId', 'from'], keys: null,
        check: (b, q) => planCancelProblem(b, q),
        note: '终止一个还没发送的运营计划（页面只在状态 1「初始化」给「终止」，确认框「是否要终止该计划？」）：短信与薯券不再发出；页面没有「恢复」，要再发只能新建一个计划（新的名额与新的扣费）；已在运行 / 已完成的计划不在这里。'
            + '体是 {}，计划 ID 在查询串 activityId（与 from=ark 一起属签名输入）；平台是否退回名额与费用页面没说。读回：计划列表里该行的状态变为 7（已取消）',
        evidence: 'ark-app-circle 运营计划列表行的「终止」（分块 1486 模块 41486 的 PUSH_TASK_STATUS_INIT 与列表组件 @10800 起：actions 的 delete 项 show: status === 1，description 是否要终止该计划？），'
            + '请求在分块 9424 模块 87644 的 k（http.put("ECRM_OPERATION_PLANS_CANCEL", {}, {transform: false, params: {activityId, from: "ark"}})）；页面代码，没有抓到实时请求',
        live: null,
    },
    {
        id: 'fans.earlybird.upsert', method: 'POST', path: '/api/edith/earlybird/upsert', risk: RISK.MONEY, undo: 'fans.earlybird.invalid', read: 'fan-group-items',
        keys: ['benefit_name', 'role_type', 'claim_start_ts_second', 'claim_end_ts_second', 'from_level', 'to_level', 'rule_type', 'benefit_config', 'benefit_rule_id', 'exclusive_discount_benefit_config'],
        check: (b) => earlybirdUpsertProblem(b),
        note: '新建或编辑购物粉丝团的早鸟购（rule_type EARLY_BIRD_ACTIVITY）或专属折扣（EXCLUSIVE_DISCOUNT），同一个接口、两种体：早鸟购让所选商品在活动期内只有达到等级的粉丝团成员能买；专属折扣让所选等级的成员在全店或指定商品上享 8.6 – 9.9 折，'
            + '可设每人最高优惠（分 / 件）。都是粉丝看得见的价格与购买限制，让利由商家承担；没有「暂停」，结束用 fans.earlybird.invalid（结束后活动立即失效且不可恢复）。'
            + '早鸟购体：{benefit_name ≤ 20 字, role_type SELLER, claim_start_ts_second, claim_end_ts_second（秒）, from_level = to_level（等级号的文本，1 = 全部等级）, rule_type, benefit_config（商品 ID 数组的 JSON 文本，1 – 20 个）, [benefit_rule_id 仅编辑]}；'
            + '专属折扣体：{benefit_name ≤ 30 字, role_type, 起止秒, rule_type, [benefit_rule_id], exclusive_discount_benefit_config {target_config {target_scope SELLER | ITEM, [item_ids]}, [purchase_limit {user_max_discount {limit_type 1 金额（分）| 0 件数, limit_value}}], '
            + 'steps [{min_level, max_level, benefit = 折 × 10（86 – 99）}] 1 – 5 档、等级 LV1 – LV20 不重叠}}。页面规则：早鸟购开始时间须大于当前时间、结束大于开始、商品须是页面选择器列出的（通过资料审核 & 已下架 & 非黑品，有库存）；'
            + '专属折扣的编辑页面只对「待开始」开放，且范围（全店 / 指定商品）编辑时置灰。本工具的编辑只做待开始的活动。账号没有这两类活动：读回行的结构按页面代码',
        evidence: 'promotionark 购物粉丝团「权益管理」→ 早鸟购 / 专属折扣的新建与编辑页：早鸟购表单分块 3010（EarlyBirdCreate 的提交体 @27298，校验 @21509、@22805，商品选择器 @6000 – @14800，限制常量模块 62471：名称 20、商品 1 – 20），'
            + '专属折扣页分块 5271（提交 @3600 → 1.0aca 的 jJ 与 KZ 构造器，result.success 为 false 时抛错）与表单分块 1069（@41600 S()：名称 ≤ 30、结束晚于开始、商品、阶梯 ≤ 5 不重叠、折扣 > 8.5 且 ≤ 9.9、最高优惠 ≥ 1）；'
            + '请求封装分块 1.0aca（http.post("/api/edith/earlybird/upsert", body, {transform: true})）；列表的编辑入口只对 not-started 开放（分块 4352 @34700）；页面代码，没有抓到实时请求',
        live: null,
    },
    {
        id: 'fans.earlybird.invalid', method: 'POST', path: '/api/edith/earlybird/invalid', risk: RISK.BUYER_VISIBLE, undo: null, read: 'fan-group-items', keys: ['benefit_rule_id', 'create_source', 'rule_type'],
        check: (b) => earlybirdInvalidProblem(b),
        note: '结束一个早鸟购或专属折扣（页面：确认框「结束后早鸟购商品将恢复为所有人可购买」/「结束后活动将立即失效且不可恢复」）：待开始与进行中的都能结束，已结束的没有按钮；结束后立即失效、不可恢复，要再有只能新建。'
            + '体 {benefit_rule_id, create_source: "ARK", rule_type}（线上蛇形）；早鸟购的页面调用不检查 result.success，专属折扣的检查，读回为准（列表里该行状态变为 INVALID）',
        evidence: 'promotionark 早鸟购列表行「结束」（分块 6021 @9827 的 postEarlybirdInvalid，确认框 @10026）与专属折扣列表行「结束」（分块 4352 @33212 → 1.0aca 的 postEarlybirdInvalid，LZ 检查，确认框「确认结束专属折扣？」），'
            + '结束按钮的开放条件：早鸟购 status ≠ INVALID（getActionItems @10626），专属折扣 not-started / in-progress（@34700）；页面代码，没有抓到实时请求',
        live: null,
    },
    {
        id: 'fans.benefit.create', method: 'POST', path: '/api/edith/v1/fans_group/benefit/create', risk: RISK.MONEY, undo: 'fans.benefit.invalid', read: 'fan-group-items',
        keys: ['benefit_name', 'claim_start_ts_second', 'claim_end_ts_second', 'from_level', 'to_level', 'target_levels', 'benefit_rule_type', 'total_stock', 'max_receive_times', 'discount_type',
            'threshold_amount_fen', 'discount_amount_fen', 'use_time_type', 'use_start_ts_second', 'use_end_ts_second', 'valid_seconds_after_claim', 'auto_renew', 'auto_notify', 'create_source'],
        check: (b) => benefitCreateProblem(b),
        note: '新建一张粉丝团券（入团券 JOINING_COUPON / 升级券 UPGRADE_COUPON / 专享券 EXCLUSIVE_COUPON）：建成后领取窗口一到粉丝就能领，面额由商家承担，曝光 = 发行总量 × 面额，发行总量 -1（页面默认）没有上限；每人限领 1 张。'
            + '第一张入团券同时「开启购物粉丝团」（页面：创建入团券即可开启购物粉丝团，原互动粉丝团成员自动加入购物团并保留亲密度）；自动续期开启时平台会在券快到期时自己再建一张完全相同的券（继续累积负债）。'
            + '体照页面（线上蛇形）：入团券不带等级键，升级券带 to_level = target_levels，专享券带 from_level ≤ to_level；金额元 × 100 成分（满减 5 – 999 元、无门槛 1 – 9999 元），使用时间 = 领取后 N 天（≤ 730）或与领取时间一致。'
            + '守卫拒绝买手侧表单的键（fund_source、allowed_new_item_ids）。撤销是结束（fans.benefit.invalid，已领取的券是否收回页面没说）。账号没有粉丝团券：读回行结构按页面代码',
        evidence: 'promotionark 购物粉丝团券创建页（路由 ShoppingFanCreate，分块 5742 模块 23213：表单 schema @5400 – @13700，校验 ei @13600，体构造 ep.transformFormDataToServer @17445，提交 eg @47447 加 createSource: "ARK"，'
            + '成功提示「操作成功」，失败 e.message || "创建失败"），请求封装分块 2446 模块 14378（http.post("/api/edith/v1/fans_group/benefit/create", body, {transform: true})）；「创建入团券即可开启购物粉丝团」@41357；'
            + '首页「确认开启购物粉丝团吗?」确认框（分块 4352 @102835）；页面代码，没有抓到实时请求',
        live: null,
    },
    {
        id: 'fans.benefit.invalid', method: 'POST', path: '/api/edith/v1/fans_group/benefit/invalid', risk: RISK.BUYER_VISIBLE, undo: null, read: 'fan-group-items', keys: ['benefit_rule_id'],
        check: (b) => benefitInvalidProblem(b),
        note: '结束一张生效中的粉丝团券（页面：确认框「确认要终止…券？」，只对状态 VALID 给按钮）：粉丝不能再领取；已领取的券是否收回页面没说；页面没有恢复，要再有只能新建。体 {benefit_rule_id}。读回：列表里该行状态变为 INVALID',
        evidence: 'promotionark 购物粉丝团「权益管理」粉丝团券列表行「结束」（分块 4352 @55965：show: benefitRuleStatus === VALID，postBenefitInvalid({benefitRuleId})），请求封装分块 2880 模块 4507（http.post("/api/edith/v1/fans_group/benefit/invalid", body, {transform: true})）；页面代码，没有抓到实时请求',
        live: null,
    },
    {
        id: 'fans.benefit.ability', method: 'POST', path: '/api/edith/fans_group/benefit/ability/*', risk: RISK.MONEY, undo: 'self', read: 'fan-group-items', keys: ['benefit_rule_id', 'ability_type'],
        check: (b, q, pathname) => benefitAbilityProblem(b, q, pathname),
        note: '开 / 关一张粉丝团券的「自动续期」（AUTO_RENEW：开启后平台在券快到期时自己创建一张配置完全相同的新券 —— 持续产生让利负债，直到关闭）或「到期提醒」（AUTO_NOTIFY：券到期前 48 小时站内信）；路径 open 开、close 关，互为撤销。'
            + '页面只在行里 supportAutoRenew / supportAutoNotify 为 true 时给开关（已结束的券页面写「已结束的券不支持开启」），每次改动前有确认框。体 {benefit_rule_id, ability_type}；页面调用不检查 result.success，读回为准（列表行的 autoRenew / autoNotify）',
        evidence: 'promotionark 购物粉丝团「权益管理」粉丝团券列表的「到期设置」列（分块 4352 @52300 – @56000：开关 disabled: supportAutoRenew !== true，确认框文案 tQ，postBenefitExpireSetting），请求封装分块 2880 模块 4507 的 postBenefitExpireSetting'
            + '（open ? http.post("/api/edith/fans_group/benefit/ability/open", …) : …/close，体 {benefitRuleId, abilityType}，transform:true）；页面代码，没有抓到实时请求',
        live: null,
    },
    {
        id: 'fans.tier.rename', method: 'POST', path: '/api/edith/shopping_fans_group/tier/update', risk: RISK.BUYER_VISIBLE, undo: null, read: 'fan-group-items', keys: ['tier_list', 'shopping_fans_group_name'],
        check: (b) => tierRenameProblem(b),
        note: '修改购物粉丝团的名称与各等级的名称（粉丝看得见）：页面「30 天内可修改 N 次」，N 为 0 时写「不可修改，已达 30 天内最大修改次数」（tier/list 的 remainUpdateNum），每次保存消耗一次，所以没有撤销（改回旧名也消耗一次）；'
            + '体是全部等级的 {tier, name}（没改的原样带上）与新的团名；团名 2 – 5 字、等级名 2 – 4 字。读回：tier/list 的名称与剩余次数',
        evidence: 'promotionark 购物粉丝团配置页「设置」→「修改名称」抽屉（分块 4352 EditFanGroup @7578：postTierUpdate({tierList: items, shoppingFansGroupName: name})，规则 min 2 / max 5 与 min 2 / max 4，横幅 remainUpdateNum；'
            + '打开时 items = tier/list 各行的 {tier, name} @20037），请求封装分块 2880 模块 4507（http.post("/api/edith/shopping_fans_group/tier/update", body, {transform: true})）；页面代码，没有抓到实时请求',
        live: null,
    },
    {
        id: 'fans.task.set', method: 'POST', path: '/api/edith/shopping_fans_group/task/user/*', risk: RISK.BUYER_VISIBLE, undo: 'self', read: 'fan-group-items', keys: ['task_id'],
        check: (b, q, pathname) => taskSetProblem(b, q, pathname),
        note: '开 / 关一个亲密度任务（粉丝靠它积累亲密度与等级，改变的是粉丝怎么升级）：路径 create 开启、delete 关闭，互为撤销。页面规则：必选任务不能关（「该亲密度条件暂不支持关闭」）、常规任务最多开 6 个（任务 10 不计）；'
            + '体 {task_id}。读回：task/list 里该任务的 status（1 开 / 0 关）',
        evidence: 'promotionark 购物粉丝团配置页的任务卡片开关（分块 4352：TaskCard 的 update:status 事件 @4300 发 {id, status: +!!value}，处理函数 @20037 `1 === status ? postUserCreate : postUserDelete`，禁用规则 isRequired 与 6 个常规任务），'
            + '请求封装分块 2880 模块 4507（http.post("/api/edith/shopping_fans_group/task/user/create" | "/delete", {taskId}, {transform: true})）；页面代码，没有抓到实时请求',
        live: null,
    },
    {
        id: 'review.reply.batch', method: 'POST', path: '/api/edith/review/seller_reply', risk: RISK.BUYER_VISIBLE, undo: null, read: 'review', keys: ['seller_id', 'content', 'review_id'],
        check: (b) => batchReplyProblem(b),
        note: '批量回复（评价列表勾选多行后的「批量回复」弹窗）：同一段文字发给多条评价，买家和商品页在平台审核通过后看得到（审核中 → 审核通过 / 审核拒绝）；页面里没有编辑也没有删除，所以没有撤销。'
            + '与 review.reply.create 同路径同方法，由体区分：这里多 seller_id（账号标识，发送时才从 seller/info/v2 读，不进预览、结果与测试）且 review_id 是 1 到 10 条的列表（10 是本工具自设的上限：页面没有数量限制、服务端上限未知）；'
            + '单条形式（没有 seller_id，恰好一条）是 review.reply.create，守卫互相拒绝对方的体。文字框 300 字，计数口径页面库决定、没见过，所以按字符数与 UTF-16 单位都 ≤ 300 处理（emoji 至多 150 个）。页面的批量弹窗不读应答，所以部分成功 / 部分失败页面完全不展示——读回逐条核对每条评价多了一条文字相同、状态不是审核拒绝的回复，'
            + '并在发送的评价原本都没有回复时核对平台的已回复 / 未回复计数；页面不让勾选没有文字的评价，命令同样在发送前拒绝；回复按钮（类型 9）不存在或置灰、任一条不可回复 → 整批 STATE_CONFLICT；'
            + '已有同文有效回复的评价不重复发。应答的形状没有见过（是否逐条给结果、批量是否原子都不知道）',
        evidence: 'ark-app-item 评价列表「批量回复」（分块 4196：弹窗 batch-replay-container 的「确认回复」@109871 体 {sellerId, content: {text}, reviewId}，请求函数 $n @101127 = Vn("REPLY_REVIEW_V2", e, {transform: true})，'
            + '列表里的处理 @127400：$n(e).then(「批量回复成功」) 后重发列表、计数与卡片；勾选行必须有文字 @124072 getCheckboxProps；API 表 main.7856ce6.js@7145）；缺省 transform 即线上 snake_case；'
            + '页面代码，没有抓到实时请求；seller_id 取 userInfo.sellerId，即 GET seller/info/v2 的 seller_id（真实只读 2026-10-14：24 位文本）',
        live: null,
    },
    {
        id: 'review.appeal.create', method: 'POST', path: '/api/edith/cs/ticket/create', risk: RISK.BUYER_VISIBLE, undo: null, read: 'review',
        keys: ['businessLineId', 'ticketTemplateNo', 'fieldValues', 'businessType', 'sourceType'],
        check: (b) => appealCreateProblem(b),
        note: '评价申诉：评价行「申诉评价」按钮打开共享工单 SDK 的创建工单弹窗，创建一张 ARK_EVALUATION_APPEAL 工单（不是 review/create_appeal，那个只在 API 表里、没有调用点）。申诉成立时评价会被平台处理（买家可见的是评价的结果），'
            + '页面里没有撤回申诉的操作，所以没有撤销；同一评价同时只能有一张未结的申诉单，重复创建平台答 11112「该工单已存在未结单记录」（命令判 FAILED 并带平台原话）。'
            + '体由平台的模板驱动：命令先读 cs/businessline/list、cs/ticket/templates、cs/ticket/template，把页面自己用评价填的系统字段（评论ID、点评时间、商品ID、订单号、评分详情、相关工单）照样填入，'
            + '卖家自己写的字段用 --field，图片 / 文件字段没有上传链路——必填的 → STATE_CONFLICT，选填的略去并说明；问题分类（selectedList）页面对申诉隐藏，所以不带 issueLevel*No。'
            + '同一路径还创建笔记申诉与别的工单，所以守卫把 businessType 钉死为 ARK_EVALUATION_APPEAL、sourceType 为 ark，每个字段值只许 {name, value, visibleRange, filedNo, filedType}（filedNo / filedType 是平台的拼写）、'
            + '类型限于文本类与系统字段。评价文字在评分详情字段里（结果只显示字数）。读回：评价重读的 ticket_no 应等于应答的 ticketNumber；工单详情只作信息（形状没见过）——工单自己写了什么没有任何读取能核对，所以最多 ACCEPTED_UNVERIFIED。'
            + '页面隐藏的（visibleRange PLATFORM）必填系统字段是否随请求发出是推断（SDK 的模型含所有预填字段），首次真实发送前应与页面自己的请求抓包对照；没有创建过任何真实工单',
        evidence: 'ark-app-item 评价行「申诉评价」（分块 4196：行按钮 @87800、At.Oe 组件 biz-type ARK_EVALUATION_APPEAL @88519，商品抽屉 CommentItem @32850，fill-data 取行的评价号、时间、订单号、SKU、相关工单、评分与文字）；'
            + '共享工单 SDK（分块 8701）：PcCreateTicket V@1458079、请求助手 V@1456796（transform:false、头 x-subsystem: ark，baseURL ark）、createTicket V@1462322（fieldValues 的 fieldNo / fieldType 改名 filedNo / filedType，'
            + 'businessType，sourceType = 主机名第一段）、getSubmitData V@1447868、字段别名常量 V@1368199、重复码 11112 V@1444245；真实只读 2026-10-14：businessline/list 一条业务线、ticket/templates 一个模板、ticket/template 13 个字段（9 个 CREATE 阶段）',
        live: null,
    },
    {
        id: 'review.note.topping', method: 'POST', path: '/api/edith/review/topping/operator', risk: RISK.BUYER_VISIBLE, undo: 'self', read: 'review-note-ops', keys: ['main_item_id', 'note_id', 'operator_type'],
        check: (b) => noteToggleProblem(b),
        note: '晒单笔记的置顶 / 取消置顶（operator_type 1 / 0；页面按按钮的 status 取反发送：status 为真表示已置顶，发 0）：置顶的笔记在商品详情页排序更靠前，买家看得到；开关互为撤销，不花钱。'
            + '页面声明这套功能已下线：商品配置 NOTE_MATERIAL 为 "true" 时按钮被页面滤掉（原笔记精选、申诉功能已下线，改在「商品 → 商品素材 → 精选笔记」里设置），所以命令发送前先读配置，"true" → STATE_CONFLICT、什么都不发'
            + '（真实只读 2026-10-14：本账号 NOTE_MATERIAL 为 "true"，晒单笔记列表为空）；按钮由服务端下发，缺失或置灰 → STATE_CONFLICT；已是要求的状态 → NO_CHANGE_NEEDED。读回：GET show_note_detail 里同类型按钮的 status 翻转。'
            + '不是 item-note-set 的 batch_save_featured_note（商品素材里的精选笔记表，另一个接口与功能）。应答没有见过',
        evidence: 'ark-app-item 晒单笔记标签的行按钮与笔记抽屉（分块 4196：按钮分发 Pr @143556、行内处理 Qr @144384（operatorType @144685）`qn({mainItemId, noteId, operatorType: status ? 0 : 1})`，抽屉 @174221，请求函数 qn @100846 = Vn("OPERATION_TOPPING", t)，'
            + 'API 表 main.7856ce6.js@6791；行刷新 Kr @143922 取 show_note_manager 的 noteInfoList[0].buttonList，抽屉刷新 @173767 REVIEW_NOTE_DETAIL = GET show_note_manager/show_note_detail）；缺省 transform 即线上 snake_case；'
            + '开关 NOTE_MATERIAL：根组件 @234780（"true" === configInfo.NOTE_MATERIAL）与 main.7856ce6.js 模块 88522（POST get_common_config {}，transform:false）；页面代码，没有抓到实时请求',
        live: null,
    },
    {
        id: 'review.note.selected', method: 'POST', path: '/api/edith/review/selected/operator', risk: RISK.BUYER_VISIBLE, undo: 'self', read: 'review-note-ops', keys: ['main_item_id', 'note_id', 'operator_type'],
        check: (b) => noteToggleProblem(b),
        note: '晒单笔记的精选 / 取消精选，单条形式（体与置顶相同，operator_type 1 / 0；页面确认框写明精选后的晒单笔记在商品详情页的排序会更靠前）：买家看得到；开关互为撤销，不花钱。'
            + '与 review.note.selected_batch 同路径同方法，由体区分（这里有 main_item_id 与 note_id，批量形式只有 note_id_list），守卫互相拒绝。同样受 NOTE_MATERIAL 门限制：配置为 "true" 页面已下线，命令发送前先读、拒绝（STATE_CONFLICT）；'
            + '按钮缺失或置灰 → STATE_CONFLICT；已是要求的状态 → NO_CHANGE_NEEDED；读回：GET show_note_detail 里精选按钮的 status 翻转，置顶按钮的变化作副作用报告。'
            + '不是 item-note-set 的 batch_save_featured_note（商品素材里的精选笔记表）。应答没有见过',
        evidence: 'ark-app-item 晒单笔记标签的行按钮与笔记抽屉（分块 4196：行内处理 Jr @144930（operatorType @145233）`Qn({mainItemId, noteId, operatorType: status ? 0 : 1})`，抽屉 @174682，请求函数 Qn @100894 = Vn("OPERATION_FAV", t)，API 表 main.7856ce6.js@6846）；'
            + '缺省 transform 即线上 snake_case；NOTE_MATERIAL 同 review.note.topping；页面代码，没有抓到实时请求',
        live: null,
    },
    {
        id: 'review.note.selected_batch', method: 'POST', path: '/api/edith/review/selected/operator', risk: RISK.BUYER_VISIBLE, undo: 'review.note.selected', read: 'review-note-ops', keys: ['operator_type', 'note_id_list'],
        check: (b) => noteBatchSelectProblem(b),
        note: '批量精选（晒单笔记列表勾选多行后的「批量精选」，确认框：精选后的晒单笔记在商品详情页的排序会更靠前）：体 {operator_type: 1, note_id_list}，没有 main_item_id；页面只有批量精选，没有批量取消或批量置顶，所以 operator_type 恒为 1。'
            + '一次至多 10 条（本工具自设，页面没有限制）；撤销是对每条用 review.note.selected 发 operator_type 0（撤销提示带着命令行）。同样受 NOTE_MATERIAL 门限制（"true" 时页面不提供批量精选，命令拒绝）；'
            + '任一条的精选按钮缺失或置灰 → 整批 STATE_CONFLICT，已精选的略去；读回逐条重读 show_note_detail 核对精选按钮的 status。页面的批量请求不读应答，部分成功不展示，所以逐条读回是唯一证据。应答没有见过',
        evidence: 'ark-app-item 晒单笔记标签的「批量精选」（分块 4196：Gr @141369 / Hr @141416，行键 <noteId>-<searchId> 拆开取前半，体 u = {operatorType: 1, noteIdList}，Vn("/api/edith/review/selected/operator", u) 即缺省 transform，'
            + '成功提示「批量精选笔记成功」@141963，确认框 Yr @143063；工具栏的按钮在 NOTE_MATERIAL 为 "true" 时不出现 @197217）；页面代码，没有抓到实时请求',
        live: null,
    },
    {
        id: 'ad.standard.create', method: 'POST', path: '/api/edith/ad/ad/create', risk: RISK.MONEY, undo: 'ad.campaign.status', read: 'campaigns',
        // the top-level keys of the page's `to` (src/ad/standard-create.mjs BODY_KEYS: a test keeps them equal)
        keys: ['baseConfig', 'targetConfig', 'keywordInfo', 'creativityConfig', 'pageEnterTime', 'pageSubmitTime'],
        check: (b) => standardCreateProblem(b),
        note: '建一个标准投（r1）商品推广计划，建成即投放（页面没有「创建为暂停」），日预算按出价花钱，不限预算没有上限；撤销是暂停（ad.campaign.status），删除不能撤销，已经花掉的钱不退。'
            + '只收页面的一个可达状态（命令的 PROFILE）：新版创编（enableProductPriority 1）、商品推广 × 日常销售（marketingTarget 3，优化目标 86 / 88，ROI × 100）或 × 笔记加热（4，优化目标 1 互动量，出价是元 × 100）、'
            + '通投 + 托管 + 控成本投放、白盒 + 手动上传笔记（每篇笔记 multiSpuList 只挂所选的一个商品）、转化组件 商品组件 / 搜索组件 / 不使用组件、直播快投 / 搜索快投 / 新客快投 / AI 自动优化（页面打开时这四个默认是开的，这里是手动关掉的状态）和一键起量都关闭、'
            + '定向与时段是页面的未动默认；体里的值与页面的范围逐项核对（出价 0.1–100 或 0.1–499.99 且不高于预算、预算 300–999999 且不低于出价、不限预算时只能加速投放（页面选了不限预算就置加速并藏起速率控件）、'
            + '名称 ≤ 50、置顶评论 ≤ 30、搜索词 ≤ 20、至多 10 篇笔记，后者是本工具自设，页面允许 100），任何「继续 / 绕过」键（confirm / ignore / bypass / force / skip 开头）一律拒绝。'
            + '页面发送前的笔记预检与优选素材读取没有复现，photoFillInfo / titleFillInfo 发空；账号异常门与笔记加热的账号限制复现了（user/info、user/apply/status_v2、resource/info，页面的 userAccountAbnormalArr）。'
            + '应答只读 data.campaignId；读回 GET ad/detail 逐项比对（photoFillInfo / titleFillInfo / keywordInfo / liveUserId / 时段占位 / 页面时间戳无读回字段，只会 ACCEPTED_UNVERIFIED）。'
            + '被拒绝的笔记在 data.notesProhibited（页面让卖家剔除后重发；本命令不重发）',
        evidence: '乘风创编页的「立即投放」（ads-cf index.97c05c49.js 模块 79309：提交函数 eB @538378，体 `to` @540927–@549087，baseConfig 的拼法 @540927–@544010，targetConfig = 模块 22360 的 KS，keywordInfo @539626，'
            + 'creativityList @544159，exploreState @549089；发送 bi = 模块 82256 的 h @3658302：POST ${YA}/ad/create，transform:false，头 uploader-bizname ark-ad / uploader-scene ad_static / uploader-keys）；'
            + '默认值：模块 47006（eS @3279669、eN @3270263、eU / eP / eO / eR）、模块 65863、模块 64456（快投）、模块 12728（定向 k()）、模块 33998（时段占位）；页面代码。'
            + '2026-10-15 真实创建过一次（经书面约定：商品推广 × 日常销售、手选一篇笔记、商品组件 + 置顶评论区文字、日预算 300 元、ROI 4.56、qcpx 开、--pause-after-create）：答 code 0 success true、data 只有 campaignId，'
            + '创建后立即暂停（请求往返 296 毫秒，读回 campaignEnable 0），GET ad/detail 读回 37 个字段一致、baseConfig.exploreState 发 0 读回 -1（一键起量关在平台存成 -1），noteType 与素材清单长度读回里没有，所以行是 ACCEPTED_UNVERIFIED（VALIDATION F46）；笔记加热（marketingTarget 4）2026-10-15 另发过一次（经书面约定：手选一篇笔记、无转化组件、日预算 300 元、每次互动 1 元、--pause-after-create）：答 code 0 success true、data 只有 campaignId，创建后立即暂停（296 → 282 毫秒级往返）读回 campaignEnable 0，GET ad/detail 读回 33 个字段一致、没有不符，行 ACCEPTED_UNVERIFIED（VALIDATION F48）；其它形态没有真实发过',
        live: { date: '2026-10-15', section: '三十四' },
        http: { date: '2026-10-15', section: '三十四' },   // accepted over direct HTTP: VALIDATION F52 (create + pause + delete from a session file, the debug port unreachable)
    },
    // ── 买手合作 · 定向计划 (ark-distribution, src/ark/direct-plan.mjs): the plan group a seller makes for designated buyers. Commission and window are binding commitments ──
    {
        id: 'direct.plan.create', method: 'POST', path: '/api/edith/distribution/plans/create_group_with_plan', risk: RISK.BUYER_VISIBLE, undo: 'direct.plan.group.stop', read: 'direct-plans', keys: ['group_info', 'plan_infos'],
        check: (b) => directCreateProblem(b),
        note: '新建一个定向计划组（买手 → 商品合作 → 定向计划 → 创建计划）：计划名称 + 定向买手（1～200 个）+ 推广时间（长期有效的 end_time 是 32503651200000）+ 商品（1～80 个，每个一个推广佣金率，百分数文本）。'
            + '买手可见且有约束力：佣金全部由商家承担，买手选品后按它结算（页面列头提示原话），所以首次真实创建按具体买手、商品与佣金率书面约定（按金钱类写法约定）。**不幂等**：同一个请求发两次就是两个计划组。'
            + '应答只有 task_id（异步）：命令用 get_task 读到 status 2 / 3 / 4 / 5（只读），再按名字在 query_group_list 找新计划组，读 query_group 与 query_plan_list 逐字段读回（名称、买手集合、时间、商品集合、每个商品的佣金率）；'
            + 'status 3（部分成功）页面报失败但计划组已部分存在，以读回为准。体不带专属券、锁价锁库存、口播亮点、运费宝（页面的可选项，工具不做，守卫拒绝这些键）。'
            + '撤销：没有「撤回创建」的调用，只能终止（direct.plan.group.stop，不可逆）再删除（direct.plan.group.delete，要先终止）；已被买手选品的合约不受终止影响（页面原话）。'
            + '真实验证 2026-10-20（F68，W41，直连 HTTP 的验收运行）：创建 xhs-test 前缀的计划组，一个买手（操作者指定的以前合作过的买手）、一个商品 1%、待开始的未来窗口——应答 code 0 / success true、只带 task_id，任务第一次读就是 ALL_SUCCESS，按名字找到后名称 / 买手个数与摘要 / 时间 / 商品 / 佣金率逐项读回一致（VERIFIED_SUCCESS）；又创建过一个窗口 10:09 起、当天 23:59:59 止的计划组（F69），创建时状态「待开始」、约 1 分钟后平台把它变成「推广中」（读回一致，VERIFIED_SUCCESS）',
        evidence: 'ark-distribution 定向计划创建页（DirectPlanEditor）的提交：处理函数 eN @230100 → eE @231433 构造体（groupInfo{name, distributorIds, startTime, endTime, planType: 3, businessCode: 5}、planInfos[{distributorRate: String(rate), itemId}]，{transform: true}，@231598…@231971），'
            + '请求 POST create_group_with_plan @229520；页面只取应答的 taskId（@1602159），随后每 1000 ms GET get_task 到 status 2 / 3 / 4 / 5（任务运行器 @1601168，状态枚举 @1600761）；页面代码（index.146d73ee.js，应用 1.10.67，1.10.69 逐项相同），没有抓到实时写请求。'
            + '读 query_group_list / query_group / query_plan_list / get_task 与买手、商品校验的形状 2026-10-16 实机读过（HTTP，账号上六个进行中的计划只读）',
        live: { date: '2026-10-20', section: '三十五' },
        http: { date: '2026-10-20', section: '三十五' },   // accepted over direct HTTP: VALIDATION F68 (an acceptance run on a test plan group; the session read from the running browser, so not independent of it)
    },
    {
        id: 'direct.plan.group.update', method: 'POST', path: '/api/edith/distribution/plans/update_group', risk: RISK.BUYER_VISIBLE, undo: 'self', read: 'direct-plans', keys: ['group_info'],
        check: (b) => directUpdateGroupProblem(b),
        note: '改计划组的基础信息（名称 / 买手 / 推广时间）：页面「编辑基础信息 → 保存」，体是五个字段整份（name、distributor_ids、end_time、start_time、group_id）；命令先读当前值，没改的原样带上。同步，没有任务。'
            + '页面规则（命令在发送前照做）：只有待开始与推广中的计划组可编辑；开始时间只在待开始时可改；有锁价锁库存的计划组，买手与开始时间不可改、结束时间只能往后。同一个写再发一次可以改回（undo self）。'
            + '真实验证 2026-10-20（F68，W41，直连 HTTP 的验收运行）只有改名：同步应答 code 0、没有 data，买手个数与摘要和时间原样带回，读回一致（VERIFIED_SUCCESS）；改买手、改时间没有真实验证',
        evidence: 'ark-distribution 定向计划编辑页「编辑基础信息 → 保存」：保存处理 @191188 构造 groupInfo{name, distributorIds, endTime, startTime, groupId}（长期有效：endTime 32503651200000，@191362），请求封装 oJ @122040，POST update_group @122145，{transform: true}；成功提示「保存成功！」（@191362）、失败 e.message || 「保存失败，请重试！」（@191649）；'
            + '页面代码（index.146d73ee.js），没有抓到实时写请求',
        live: { date: '2026-10-20', section: '三十五' },
        http: { date: '2026-10-20', section: '三十五' },   // accepted over direct HTTP: VALIDATION F68 (an acceptance run on a test plan group; the session read from the running browser, so not independent of it)
    },
    {
        id: 'direct.plan.group.stop', method: 'POST', path: '/api/edith/distribution/plans/update_group', risk: RISK.BUYER_VISIBLE, undo: null, read: 'direct-plans', keys: ['group_info'],
        check: (b) => directGroupStateProblem(b, 3),
        note: '终止一个计划组（列表「终止」，确认框原话：终止后该计划组内的所有spu计划将一并终止，买手将无法再对此计划进行选品操作，已加入买手选品池的计划将不受影响，但配置的专属券将失效）：体 {group_info: {group_id, plan_status: 3}}。'
            + '**不可撤销**：没有任何调用重新开启计划组（已结束的计划组页面只提供查看 / 删除 / 复制）。只对待开始 / 推广中的计划组；有锁价锁库存（lock_status 1）时页面禁用「终止」。'
            + '真实验证 2026-10-20（F68，W41，直连 HTTP 的验收运行）：待开始 → 已结束（读回 status 3，VERIFIED_SUCCESS），同步应答没有 data',
        evidence: 'ark-distribution 定向计划列表的「终止」：确认框 @173172，调用 E(groupId, sP.Finished) @173879 → 体 groupInfo{groupId, planStatus: 3} @166347（{transform: true}），POST update_group @122145；成功提示「终止计划组成功」（@166434）；锁定时禁用的提示 @173568；页面代码（index.146d73ee.js），没有抓到实时写请求',
        live: { date: '2026-10-20', section: '三十五' },
        http: { date: '2026-10-20', section: '三十五' },   // accepted over direct HTTP: VALIDATION F68 (an acceptance run on a test plan group; the session read from the running browser, so not independent of it)
    },
    {
        id: 'direct.plan.group.delete', method: 'POST', path: '/api/edith/distribution/plans/update_group', risk: RISK.BUYER_VISIBLE, undo: null, read: 'direct-plans', keys: ['group_info'],
        check: (b) => directGroupStateProblem(b, 4),
        note: '删除一个计划组（列表「删除」，确认框原话：确认要删除计划组吗？删除后，内部所有SPU计划都会一起删除）：体 {group_info: {group_id, plan_status: 4}}，页面只对已结束 / 已关闭的计划组提供（要先终止）。'
            + '软删还是硬删没见过（状态码 4 Deleted 提示软删）；读回：query_group 读到 status 4 才是正面证据，只从列表消失只算 ACCEPTED_UNVERIFIED。不可撤销。'
            + '真实验证 2026-10-20（F68，W41，直连 HTTP 的验收运行）：已结束 → 已删除，是**软删**——删后 query_group 仍读得到（status 4「已删除」，商品读空），默认列表与按名字搜都不再列出（VERIFIED_SUCCESS）',
        evidence: 'ark-distribution 定向计划列表的「删除」：确认框 @173930，调用 E(groupId, sP.Deleted) @174130 → 体 groupInfo{groupId, planStatus: 4}（@166347），POST update_group @122145；成功提示「删除计划组成功」；页面代码（index.146d73ee.js），没有抓到实时写请求',
        live: { date: '2026-10-20', section: '三十五' },
        http: { date: '2026-10-20', section: '三十五' },   // accepted over direct HTTP: VALIDATION F68 (an acceptance run on a test plan group; the session read from the running browser, so not independent of it)
    },
    {
        id: 'direct.plan.items.add', method: 'POST', path: '/app_api/edith/distribution/plans/batch_create_plan', risk: RISK.BUYER_VISIBLE, undo: 'direct.plan.items.remove', read: 'direct-plans', keys: ['group_id', 'plan_infos'],
        check: (b) => directItemsAddProblem(b),
        note: '给已有计划组添加商品（编辑计划 → 添加商品）：体 {group_id, plan_infos: [{item_id, distributor_rate}]}，每次至多 80 个；异步（task_id）。页面新添加的行默认是最低合法佣金率，这里每个商品都显式给一个佣金率。'
            + '对买手可见、立即生效（页面条幅：新增 / 删除商品，或编辑商品的佣金率与专属券，将在您的操作完成后立即生效）。撤销：direct.plan.items.remove（再添加会得到新的 plan_id，原有的专属券等不恢复）。'
            + '真实验证 2026-10-20（F68，W41，直连 HTTP 的验收运行）：在待开始的计划组里加一个商品 1%，应答只带 result 与 task_id，任务第一次读 ALL_SUCCESS，商品**立即**出现在读回的商品列表里（VERIFIED_SUCCESS）；同一天又在**推广中**的计划组上加了一次（F69，窗口 10:09 起、买手可以选品），同样立即读回（VERIFIED_SUCCESS）',
        evidence: 'ark-distribution 定向计划编辑页「添加商品」：任务运行器 ec @226660 → 封装 o0 @122399，POST batch_create_plan @122513，体 groupId、planInfos[{itemId, distributorRate}]（@122399 family，默认佣金率 @228412）；应答只取 taskId，之后轮询 get_task；成功提示「批量添加商品成功」；页面代码（index.146d73ee.js），没有抓到实时写请求',
        live: { date: '2026-10-20', section: '三十五' },
        http: { date: '2026-10-20', section: '三十五' },   // accepted over direct HTTP: VALIDATION F68 (an acceptance run on a test plan group; the session read from the running browser, so not independent of it)
    },
    {
        id: 'direct.plan.items.rate', method: 'POST', path: '/app_api/edith/distribution/plans/batch_update_plan', risk: RISK.BUYER_VISIBLE, undo: 'self', read: 'direct-plans', keys: ['group_id', 'plan_infos'],
        check: (b) => directItemsRateProblem(b),
        note: '改计划组里已有商品的佣金率（设置 / 批量设置佣金率）：体 {group_id, plan_infos: [{distributor_rate, plan_id, item_id}]}，plan_id 来自 query_plan_list；异步。佣金由商家承担、对买手有约束力；'
            + '页面每次都提示「您发起的合作计划信息变更需获得买手同意，并在买手确认同意后生效」——是否立即生效没有实测，读回为准（读到旧值就是旧值，不重发）。同一个写再发一次可以改回（undo self）。'
            + '真实验证 2026-10-20（F68，W41，直连 HTTP 的验收运行）：待开始的计划组里 1% → 1.5%，读回**立即**是 1.5%（VERIFIED_SUCCESS），没有等买手同意；又在**推广中**的计划组上改了一次（F69，同一个买手、窗口已开始），同样立即读回 1.5%（VERIFIED_SUCCESS）；已有买手选品的计划没测',
        evidence: 'ark-distribution 定向计划编辑页「设置佣金率 / 批量设置佣金率」：佣金率弹窗 CommissionModal @126674（规则 @127161），运行器 T @218307（提示 @218697），封装 o$ @122213，POST batch_update_plan @122323，体 groupId、planInfos[{distributorRate: String(x), planId, itemId}]（@225362）；页面代码（index.146d73ee.js），没有抓到实时写请求',
        live: { date: '2026-10-20', section: '三十五' },
        http: { date: '2026-10-20', section: '三十五' },   // accepted over direct HTTP: VALIDATION F68 (an acceptance run on a test plan group; the session read from the running browser, so not independent of it)
    },
    {
        id: 'direct.plan.items.remove', method: 'POST', path: '/app_api/edith/distribution/plans/batch_update_plan', risk: RISK.BUYER_VISIBLE, undo: 'direct.plan.items.add', read: 'direct-plans', keys: ['group_id', 'plan_infos'],
        check: (b) => directItemsRemoveProblem(b),
        note: '把商品从计划组里删除（行「删除」）：体 {group_id, plan_infos: [{plan_id, plan_status: 4, item_id}]}；异步。锁价锁库存的商品页面不允许删除（命令也拒绝）。'
            + '撤销：direct.plan.items.add（得到新的 plan_id）。读回：query_plan_list 里该商品的行消失或状态为 4。'
            + '真实验证 2026-10-20（F68，W41，直连 HTTP 的验收运行）：删掉刚加的商品，读回商品行消失、计划组回到一个商品（VERIFIED_SUCCESS）；推广中的计划组上同样（F69，VERIFIED_SUCCESS）',
        evidence: 'ark-distribution 定向计划编辑页行「删除」：运行器 T @218307，封装 o$ @122213，POST batch_update_plan @122323，体 groupId、planInfos[{planId, planStatus: 4, itemId}]；锁价锁库存的商品不可删除的提示 @148158 / @148229；页面代码（index.146d73ee.js），没有抓到实时写请求',
        live: { date: '2026-10-20', section: '三十五' },
        http: { date: '2026-10-20', section: '三十五' },   // accepted over direct HTTP: VALIDATION F68 (an acceptance run on a test plan group; the session read from the running browser, so not independent of it)
    },
    {
        id: 'direct.plan.coupon.create', method: 'POST', path: '/api/edith/distribution/plans/batch-create-coupons', risk: RISK.MONEY, undo: null, read: 'direct-plans', keys: ['coupons', 'target_id', 'distribution_plan_id'],
        check: (b) => directCouponProblem(b),
        note: '给定向计划组里的一个商品建专属券（编辑计划 → 商品行「专属券设置」抽屉 → 确认）：体 {coupons: [一张券], target_id: 商品 ID, distribution_plan_id: 该商品在计划组里那一行的 plan_id}；'
            + '券只收抓到的那一种形状：coupon_type 200、seller_member_ship_levels [1]、channel 57（页面勾了「直播」59 +「笔记」58，合并成 57 的规则不清楚，只见过两者都勾 = 57）、满减一档（grads，分）、限本商品（limit IN type 11）、'
            + '发行量 / 每人 / 每日都不限（amount_config 全 0）、领取与使用同一段时间（秒）。涉及资金：减额由商家承担。同步应答 {code 0, success true, msg ok}、没有 data。'
            + '读回：query_plan_list 该商品行的 coupons[{template_id, name（= coupon_name）, threshold, discount, claim_start_ts, claim_end_ts}]，活动名、渠道、使用时间、发行量读不回（列为无法核验）。'
            + '已有券的商品命令拒绝（不重复建）。撤销：没有做（operate/coupon 未登记；计划组终止时页面说配置的专属券失效）。本工具还没有真实发送过',
        evidence: '页面抓包 2026-11-27：点「专属券设置」抽屉的「确认」时发出 POST /api/edith/distribution/plans/batch-create-coupons（体即上面的形状，满 212 减 22、北京时间 2026-11-27 00:00 ～ 2027-01-01 00:00），应答 {code 0, success true, msg ok}；'
            + '抽屉打开时页面另发 POST /app_api/edith/distribution/coupon_template/list {}（读，命令不发）；同日 query_plan_list 的行读到 coupons 的形状',
        live: null,
    },
]);

const templateText = (c) => {
    if (typeof c !== 'string' || c.trim() === '') return 'content must be a non-empty text';
    return [...c].length > 300 ? `content is ${[...c].length} characters; the page's text box takes 300` : null;
};
const templateId = (id) => (typeof id === 'string' && id !== '') || Number.isSafeInteger(id);
const templateCategory = (c) => (typeof c === 'string' && /^[A-Za-z0-9_-]+$/.test(c) ? null : 'categoryId must be the leaf category id (a text)');
const templateIdProblem = (id) => (templateId(id) && /^[A-Za-z0-9_-]+$/.test(String(id)) ? null : 'templateId must be the template\'s id (a text or a whole number)');
const productTemplateName = (n) => {
    if (typeof n !== 'string' || n.trim() === '') return 'name must be a non-empty text';
    return [...n].length > 20 ? `name is ${[...n].length} characters; the page takes at most 20` : null;
};

/** 修改运单 (order.express.update): the page's body — the continue flag is never raised, the 无物流发货 form and the link form are not built. */
function expressUpdateProblem(b) {
    if (typeof b.uid !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(b.uid)) return 'uid must be a UUID';
    if (typeof b.package_id !== 'string' || !/^[A-Za-z0-9_-]+$/.test(b.package_id)) return 'package_id must be the order\'s package id';
    if (b.confirm_delivery !== false) return 'confirm_delivery must be false: the page sends true only after the platform answered 402 and the seller pressed 继续发货; this tool never carries it';
    const list = b.update_express_info_list;
    if (!Array.isArray(list) || list.length < 1 || list.length > 50) return 'update_express_info_list must be a list of 1 to 50 delivery packages';
    const seen = new Set();
    for (const x of list) {
        if (!x || typeof x !== 'object' || Array.isArray(x)) return 'an update_express_info_list entry must be an object';
        const extra = Object.keys(x).filter((k) => !['express_no', 'express_company_code', 'delivery_package_id'].includes(k));
        if (extra.length) return `an entry carries ${extra.join(', ')}: this write sends express_no, express_company_code and delivery_package_id (express_url_proof_list is the link form of a virtual-document order: not built)`;
        for (const k of ['express_no', 'express_company_code', 'delivery_package_id']) if (typeof x[k] !== 'string' || x[k] === '') return `${k} must be a non-empty text`;
        if (/\s/u.test(x.express_no)) return 'express_no must not contain spaces';
        if ([...x.express_no].length > 64) return `express_no is ${[...x.express_no].length} characters; this write takes at most 64`;
        if (x.express_company_code === 'selfdelivery') return 'express_company_code selfdelivery is the 无物流发货 form (a delivery content text, not a waybill): not built';
        if (!/^[\p{L}\p{N}_-]{1,40}$/u.test(x.express_company_code)) return 'express_company_code must be a carrier code (letters of any script — the platform\'s own list has codes in Chinese —, digits, _ and -)';
        if (!/^[A-Za-z0-9_-]+$/.test(x.delivery_package_id)) return 'delivery_package_id must be a delivery package id';
        if (seen.has(x.delivery_package_id)) return `delivery_package_id ${x.delivery_package_id} is listed twice`;
        seen.add(x.delivery_package_id);
    }
    return null;
}

/** 取消取件 (pickup.order.cancel): the new 在线寄件 page's body. */
function pickupCancelProblem(b) {
    if (typeof b.business_no !== 'string' || !/^[A-Za-z0-9_-]+$/.test(b.business_no)) return 'business_no must be the order\'s business number';
    if (typeof b.pickup_order_no !== 'string' || !/^[A-Za-z0-9_-]+$/.test(b.pickup_order_no)) return 'pickup_order_no must be the pickup order number (order.order_no of the 在线寄件 list)';
    if (b.request_platform !== 2) return 'request_platform must be 2, as the page sends it';
    if (b.version !== 1) return 'version must be 1: the new 在线寄件 page\'s form (the old 发货中心 page sends none)';
    return null;
}

// The title-only draft form (src/ark/product-drafts.mjs documents where each value comes from): the guard holds a draft body to exactly this, plus a categoryId, a name that starts with
// xhs-test and — for a save — the draft's own id as itemId. A key that is not here (productUnionType, sourceId, spuId, opportunityId, isChannel, brandId, a price, an image …) is refused.
const DRAFT_TEST_PREFIX = 'xhs-test';
const DRAFT_NAME_MAX_UNITS = 60;
const DRAFT_FORM_FIXED = Object.freeze({
    isGeneralSettings: { deliveryTime: true, whcode: true, imageBindSpu: true, imagesDesc: true, imagesDescV2: false, logisticsPlanId: true },
    nutritionFacts: null,
    attributes: [],
    stockType: 1,
    qualifications: [],
    usePlayback: 1,
    deliveryMode: 0,
    variantIds: [],
    mainSpecEnable: 2,
    skuData: [{
        ipq: 1, price: { includeTax: false, priceInfo: {} }, deliveryTime: { type: 4 }, variants: [], available: true, images: [], imageDescriptions: [], stockChange: 0, stock: 0,
    }],
    source: 2,
    enableMultiWarehouse: false,
    images: [],
    imageDescriptions: [],
});
const draftIdOk = (id) => (typeof id === 'string' && /^[A-Za-z0-9_-]+$/.test(id)) || Number.isSafeInteger(id);
function draftBodyProblem(b, { save }) {
    const d = b.draft;
    if (!d || typeof d !== 'object' || Array.isArray(d)) return 'draft must be the form data (an object)';
    const allowed = ['itemId', 'categoryId', 'name', ...Object.keys(DRAFT_FORM_FIXED)];
    const extra = Object.keys(d).filter((k) => !allowed.includes(k));
    if (extra.length) return `the draft carries ${extra.join(', ')}: this write sends the title-only form of a single good, and such a key would put content in it or tie it to another object`;
    if (save) {
        if (!draftIdOk(d.itemId)) return 'itemId must be the draft\'s id (a text or a whole number): a save names the draft in the form';
    } else if ('itemId' in d) {
        return 'itemId must be absent: a new draft has no id yet';
    }
    if (typeof d.categoryId !== 'string' || !/^[A-Za-z0-9_-]+$/.test(d.categoryId)) return 'categoryId must be the leaf category id (a text)';
    if (typeof d.name !== 'string' || d.name === '') return 'name must be a non-empty text';
    if (/[\r\n]/.test(d.name)) return 'name must be one line, as the page sends it';
    if (!d.name.startsWith(DRAFT_TEST_PREFIX)) return `name must start with "${DRAFT_TEST_PREFIX}": this write only makes and changes drafts of its own, told from the seller's real drafts by that name`;
    const units = d.name.replace(/[^\x00-\xFF]/g, '**').length;
    if (units > DRAFT_NAME_MAX_UNITS) return `name is ${units} units long (a Chinese character counts 2); the page's default title rule is ${DRAFT_NAME_MAX_UNITS}`;
    for (const [k, v] of Object.entries(DRAFT_FORM_FIXED)) {
        if (JSON.stringify(d[k]) !== JSON.stringify(v)) return `${k} must be ${JSON.stringify(v)}, the value of the page's untouched form (got ${JSON.stringify(d[k])})`;
    }
    return null;
}

// 发货 (order.ship.whole / order.ship.unpack): the 发货 drawer's body. The page's "continue / bypass" flags are never raised (the page sets them only after the platform prompted and the
// seller pressed 继续发货), the 商品识别码 form (69码 / SN码 / IMEI) is not built, and a SKU is on one waybill. The carrier code is a letter-or-digit word of any script (the platform's
// list has 小飞侠速递); `selfdelivery` is the 无物流发货 form and its express_no is the delivery content text (≤ 200 characters, the buyer reads it).
const SHIP_ID = /^[A-Za-z0-9_-]+$/;
const SHIP_CARRIER = /^[\p{L}\p{N}_-]{1,40}$/u;
const SHIP_CONTINUE_FLAGS = [
    'confirm_delivery', 'is_confirm_delivery', 'bypass_express_no_verification', 'ignore_warning', 'ignore_notice', 'force', 'skip_check',
    'confirmDelivery', 'isConfirmDelivery', 'bypassExpressNoVerification', 'ignoreWarning', 'ignoreNotice', 'skipCheck',
];
const SHIP_NUMBER_MAX = 64;
const SHIP_CONTENT_MAX = 200;
const SHIP_SKU_MAX = 200;
const SHIP_WAYBILL_MAX = 50;

function shipWaybillProblem(code, no, where) {
    if (typeof code !== 'string' || !SHIP_CARRIER.test(code)) return `${where}express_company_code must be a carrier code`;
    if (typeof no !== 'string' || no === '') return `${where}express_no must be a non-empty text`;
    const n = [...no].length;
    if (code === 'selfdelivery') {
        if (no.trim() === '') return `${where}express_no is the 无物流发货 content: it must not be blank`;
        return n > SHIP_CONTENT_MAX ? `${where}express_no (the 无物流发货 content) is ${n} characters; the page's text box takes ${SHIP_CONTENT_MAX}` : null;
    }
    if (/\s/u.test(no)) return `${where}express_no must not contain spaces`;
    return n > SHIP_NUMBER_MAX ? `${where}express_no is ${n} characters; this write takes at most ${SHIP_NUMBER_MAX}` : null;
}

function shipCommonProblem(b) {
    for (const k of SHIP_CONTINUE_FLAGS) {
        if (k in b) return `${k} is a continue / bypass flag: the page sends it only after the platform asked (402 / 403 / -22) and the seller pressed 继续发货; this tool never carries it`;
    }
    if ('sku_identify_code_info' in b) return 'sku_identify_code_info is the 商品识别码 form (69码 / SN码 / IMEI): not built';
    if (typeof b.package_id !== 'string' || !SHIP_ID.test(b.package_id)) return 'package_id must be the order\'s package id';
    if (typeof b.delivery_package_id !== 'string' || !SHIP_ID.test(b.delivery_package_id)) return 'delivery_package_id must be the un-shipped delivery package\'s id (a text)';
    if (b.delivery_group !== false) return 'delivery_group must be false, as the 发货中心 drawer sends it';
    if ('plan_info_id' in b && (typeof b.plan_info_id !== 'string' || !SHIP_ID.test(b.plan_info_id))) return 'plan_info_id must be the order\'s plan id (a text), or absent';
    return null;
}

function shipWholeProblem(b) {
    const common = shipCommonProblem(b);
    if (common) return common;
    return shipWaybillProblem(b.express_company_code, b.express_no, '');
}

function shipUnpackProblem(b) {
    const common = shipCommonProblem(b);
    if (common) return common;
    const list = b.unpack_infos;
    if (!Array.isArray(list) || list.length < 1 || list.length > SHIP_WAYBILL_MAX) return `unpack_infos must be a list of 1 to ${SHIP_WAYBILL_MAX} waybills`;
    const skus = new Set();
    const waybills = new Set();
    for (const [i, e] of list.entries()) {
        const where = `unpack_infos[${i}]: `;
        if (!e || typeof e !== 'object' || Array.isArray(e)) return `${where}an entry must be an object`;
        const extra = Object.keys(e).filter((k) => !['express_company_code', 'express_no', 'sku_id_list'].includes(k));
        if (extra.length) return `${where}the entry carries ${extra.join(', ')}: the page's entry is express_company_code, express_no and sku_id_list`;
        const problem = shipWaybillProblem(e.express_company_code, e.express_no, where);
        if (problem) return problem;
        const ids = e.sku_id_list;
        if (!Array.isArray(ids) || ids.length < 1 || ids.length > SHIP_SKU_MAX || ids.some((x) => typeof x !== 'string' || !SHIP_ID.test(x))) return `${where}sku_id_list must be a list of 1 to ${SHIP_SKU_MAX} SKU ids`;
        for (const id of ids) {
            if (skus.has(id)) return `SKU ${id} is on two waybills (or twice on one): a SKU goes on one waybill`;
            skus.add(id);
        }
        const key = JSON.stringify([e.express_company_code, e.express_no]);
        if (waybills.has(key)) return `${where}the same carrier and waybill number as another entry: list a waybill once, with all its SKUs`;
        waybills.add(key);
    }
    return null;
}

// ── 活动报名的后续动作与买贵必赔 (src/ark/activity-write.mjs, src/ark/price-guarantee.mjs): the page's body shapes ──

const REG_WEB_ID = /^[A-Za-z0-9_-]{6,64}$/;
const REG_WITHDRAW_PATH = /^\/api\/edith\/campaign\/sub_activity\/([A-Za-z0-9_-]{6,64})\/target\/([A-Za-z0-9_-]{6,64})$/;
const REG_EDIT_PATH = /^\/api\/edith\/campaign\/v2\/sub_activity\/([A-Za-z0-9_-]{6,64})\/target\/([A-Za-z0-9_-]{6,64})$/;
/** The two sub-activities the page's 一键延期 hook is written for (activityark chunk 5696 module 30449 @54811: the 2024 双十一 单品直降 and 跨店满减). */
const ITEM_CARRY_ORIGIN_IDS = Object.freeze(['66f3f8ca318b980001bc6ba2', '66f3f89ae74f1b000109ee6d']);
const regPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const regExactKeys = (o, keys) => Object.keys(o).length === keys.length && keys.every((k) => Object.hasOwn(o, k));
const regCharCount = (s) => [...s].length;

/** 撤销报名 (activity.registration.withdraw): the two ids of the path and the item of the query. */
function registrationWithdrawProblem(q, pathname) {
    if (!REG_WITHDRAW_PATH.test(String(pathname ?? ''))) return 'the sub-activity id and the target id in the path must be ids (letters, digits, - and _; 6 to 64 characters)';
    if (typeof q.item_id !== 'string' || !REG_WEB_ID.test(q.item_id)) return 'item_id (the query) must be the item\'s id (letters, digits, - and _; 6 to 64 characters)';
    return null;
}

/** 修改设置 (activity.registration.edit): the ids twice, a price in 元, a stock in pieces, the primary key echo, the form_value text of "__" fields. */
function registrationEditProblem(b, q, pathname) {
    const m = REG_EDIT_PATH.exec(String(pathname ?? ''));
    if (m === null) return 'the sub-activity id and the target id in the path must be ids (letters, digits, - and _; 6 to 64 characters)';
    if (b.sub_activity_id !== m[1] || b.target_id !== m[2]) return 'sub_activity_id and target_id in the body must be the two ids of the path (the page sends both)';
    const price = b.activity_price;
    const stock = b.activity_stock;
    if (price === undefined && stock === undefined && b.form_value === undefined) return 'the body carries no field to change (activity_price, activity_stock or form_value)';
    if (price !== undefined) {
        if (typeof price !== 'number' || !Number.isFinite(price)) return 'activity_price must be a number of 元';
        if (Math.round(price * 100) / 100 !== price) return `activity_price must have at most 2 decimals (got ${price})`;
        if (price < 0.1 || price > 99999999) return `activity_price must be from 0.1 to 99999999 元 (the page: 活动价需高于0.1; the form schema's maximum) (got ${price})`;
    }
    if (stock !== undefined && (!Number.isSafeInteger(stock) || stock < 1)) return `activity_stock must be a whole number of pieces, 1 or more (got ${JSON.stringify(stock)})`;
    if (b.sku_id !== undefined && b.item_id !== undefined) return 'the body names both sku_id and item_id: a form has one primary key';
    for (const k of ['sku_id', 'item_id']) if (b[k] !== undefined && b[k] !== b.target_id) return `${k} (the form's primary key echo) must be the target id`;
    if (b.form_value !== undefined) {
        if (typeof b.form_value !== 'string') return 'form_value must be the JSON text of an object (the page sends JSON.stringify of the "__" fields)';
        let v;
        try { v = JSON.parse(b.form_value); } catch { return 'form_value must be the JSON text of an object'; }
        if (!regPlainObject(v) || Object.keys(v).length === 0) return 'form_value must be the JSON text of an object with at least one field';
        const bad = Object.keys(v).filter((k) => !k.startsWith('__'));
        if (bad.length) return `form_value carries ${bad.join(', ')}: only the form's "__" fields go into form_value (the page splits them off)`;
    }
    return null;
}

/** 价格反馈 (activity.price.appeal): the drawer's body, every limit of its form. */
function priceAppealProblem(b) {
    for (const k of ['sub_activity_id', 'target_id']) if (typeof b[k] !== 'string' || !REG_WEB_ID.test(b[k])) return `${k} must be an id (letters, digits, - and _; 6 to 64 characters)`;
    const p = b.appeal_param;
    if (!regPlainObject(p) || !regExactKeys(p, ['reason_text', 'reason_images', 'appeal_outer_sku_info'])) return 'appeal_param must be exactly {reason_text, reason_images, appeal_outer_sku_info}';
    if (typeof p.reason_text !== 'string' || p.reason_text !== p.reason_text.trim() || regCharCount(p.reason_text) < 20 || regCharCount(p.reason_text) > 200) {
        return 'reason_text must be a trimmed text of 20 to 200 characters (the page: 请输入20字以上反馈原因; its text box takes 200)';
    }
    const images = p.reason_images;
    if (!Array.isArray(images) || images.length < 1 || images.length > 9) return 'reason_images must be 1 to 9 uploaded images (the page: 请上传 1~9 张反馈图片)';
    for (const i of images) {
        if (!regPlainObject(i) || !regExactKeys(i, ['uploader_info_model']) || !regPlainObject(i.uploader_info_model) || !regExactKeys(i.uploader_info_model, ['url'])
            || typeof i.uploader_info_model.url !== 'string' || !/^https?:\/\/\S+$/.test(i.uploader_info_model.url)) return 'each reason_images entry must be {uploader_info_model: {url: an http(s) URL}}';
    }
    const o = p.appeal_outer_sku_info;
    if (!regPlainObject(o) || !regExactKeys(o, ['item_id', 'outer_shop_name', 'outer_shop_url', 'outer_product_link', 'platform'])) {
        return 'appeal_outer_sku_info must be exactly {item_id, outer_shop_name, outer_shop_url, outer_product_link, platform}';
    }
    if (o.item_id !== b.target_id) return 'appeal_outer_sku_info.item_id must be the item of target_id (the page sends the item id in both)';
    for (const k of ['outer_shop_name', 'outer_shop_url', 'outer_product_link']) {
        if (typeof o[k] !== 'string' || o[k] !== o[k].trim() || o[k] === '' || regCharCount(o[k]) > 200) return `${k} must be a trimmed, non-empty text of at most 200 characters (the page: required, 200)`;
    }
    if (o.platform !== 2) return 'platform must be 2 (淘宝/天猫), the only option the page has';
    return null;
}

/** 一键延期 (activity.item.carry): only the two sub-activities the page's hook names. */
function itemCarryProblem(b) {
    return typeof b.origin_sub_activity_id === 'string' && ITEM_CARRY_ORIGIN_IDS.includes(b.origin_sub_activity_id) ? null
        : `origin_sub_activity_id must be one of the two sub-activities the page offers 一键延期 for (${ITEM_CARRY_ORIGIN_IDS.join(', ')})`;
}

const hubbleOneSku = (list, key) => (Array.isArray(list) && list.length === 1 && typeof list[0] === 'string' && REG_WEB_ID.test(list[0]) ? null
    : `${key} must be a list of exactly one SKU id (the page's batch form is not built)`);

/** 买贵必赔报名 (hubble.sku.enroll): one SKU, and submitSource 2 only. */
function hubbleEnrollProblem(b) {
    const bad = hubbleOneSku(b.skuIds, 'skuIds');
    if (bad) return bad;
    if (Object.hasOwn(b, 'submitSource') && b.submitSource !== 2) return `submitSource must be 2 (平台特邀) when it is there: the page sends no other (got ${JSON.stringify(b.submitSource)})`;
    return null;
}

/** 自动报名开关 (hubble.auto_submit.set): changeType 1 open / 2 close. */
function hubbleAutoProblem(b) {
    return b.changeType === 1 || b.changeType === 2 ? null : `changeType must be 1 (开启) or 2 (关闭) (got ${JSON.stringify(b.changeType)})`;
}

/** 退出买贵必赔 (hubble.sku.cancel): one SKU in skuIds; the item-row form {itemIds} is not this write. */
function hubbleCancelProblem(b) {
    return hubbleOneSku(b.skuIds, 'skuIds');
}

/** 价优改价 (hubble.price.change): one SKU entry, the page's five fields, all 分 and whole. */
function hubbleChangePriceProblem(b) {
    const list = b.changePriceSkus;
    if (!Array.isArray(list) || list.length !== 1) return 'changePriceSkus must be a list of exactly one SKU entry (the page\'s batch form is not built)';
    const x = list[0];
    const keys = ['skuId', 'currentPriceCent', 'currentDiscountPriceCent', 'baseTargetDiscountPriceCent', 'finalTargetDiscountPriceCent'];
    if (!regPlainObject(x) || !regExactKeys(x, keys)) return `the entry must be exactly {${keys.join(', ')}}, picked unchanged from the price list's row`;
    if (typeof x.skuId !== 'string' || !REG_WEB_ID.test(x.skuId)) return 'skuId must be the SKU\'s id';
    for (const k of keys.slice(1)) if (!Number.isSafeInteger(x[k]) || x[k] < 0) return `${k} must be a whole number of 分, 0 or more (got ${JSON.stringify(x[k])})`;
    return null;
}

const pattern = (path) => new RegExp(`^${path.split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('[^/]+')}$`);
const compiled = new Map(WRITES.map((w) => [w.id, { ...w, re: pattern(w.path) }]));

export function writeEntry(id) {
    return compiled.get(id) ?? null;
}

/**
 * May a run of this write go over direct HTTP (--transport http, XHS_TRANSPORT=http)? Pure. The default is no: a write has only ever been checked through the page transport.
 *   * a write with an `http` record in the registry has been accepted over HTTP: it may;
 *   * any other write may only be sent by its ACCEPTANCE run, which the operator asks for with --http-acceptance (one run per write; the outcome goes into
 *     docs/VALIDATION.md and, when it holds, the registry's `http` record — a person's edit, never the run's);
 *   * an app whose signature needs the page's own script (XYS: x3 comes from window.mnsv2) is no exception since 2026-10-19 (the operator's authorization), but its request goes
 *     UNSIGNED — `unsigned: true` in the answer, said in the run's announcement and result — and the platform may refuse it (a read of such an endpoint answers HTTP 406): the
 *     acceptance run is how that is found out, write by write. A write whose app has no signing profile, or signs in a format other than md5 and xys, never goes.
 * @returns {{ ok: true, acceptanceRun: boolean, unsigned: boolean } | { ok: false, reason: string }}
 */
export function httpWriteGate({ entry, profile, acceptance = false }) {
    if (!entry) return { ok: false, reason: 'it is not a registered write' };
    if (!profile) return { ok: false, reason: 'its app has no signing profile (src/sign.mjs): there is nothing to say how a direct send would be signed' };
    if (profile.format !== 'md5' && profile.format !== 'xys') {
        return { ok: false, reason: `its app (${profile.appId}) signs with ${profile.format ?? 'an unknown format'}: this tool signs a direct send only for md5 (locally) and sends an xys app's request unsigned in its acceptance run; nothing else goes over HTTP` };
    }
    const unsigned = profile.format === 'xys';
    if (entry.http) return { ok: true, acceptanceRun: false, unsigned };
    if (acceptance) return { ok: true, acceptanceRun: true, unsigned };
    return {
        ok: false,
        reason: `"${entry.id}" has not been accepted over HTTP (the registry has no \`http\` record for it); its acceptance run is asked for with --http-acceptance${unsigned ? ` — its app (${profile.appId}) signs with ${profile.format}, which only the page's script can compute, so that run is sent UNSIGNED and the platform may refuse it` : ''}`,
    };
}

/** The registry entries in the order they were registered (for the generated map and the tests). */
export function listWrites() {
    return WRITES;
}

export function validRisk(risk) {
    return RISKS.has(risk);
}

function bodyObject(body) {
    if (body === undefined || body === null || body === '') return null;
    let v = body;
    if (typeof body === 'string') {
        try { v = JSON.parse(body); } catch { return null; }
    }
    return v && typeof v === 'object' && !Array.isArray(v) ? v : null;
}

function bodyKeys(body) {
    if (body === undefined || body === null || body === '') return null;
    let v = body;
    if (typeof body === 'string') {
        try { v = JSON.parse(body); } catch { return null; }
    }
    return v && typeof v === 'object' && !Array.isArray(v) ? Object.keys(v) : null;
}

/**
 * Throw before anything is sent unless `request` is the registered request of the write `id`. Returns the registry entry.
 * @param {{method: string, url: string, body?: *}} request  a built request (src/request.mjs)
 * @param {string} id  the write the command says it is doing
 */
export function assertWriteRequest(request, id) {
    const entry = compiled.get(id);
    if (!entry) {
        throw new XhsError('WRITE_GUARD', `"${id}" is not a registered write; nothing was sent`,
            { exitCode: EXIT.USAGE, requestNotSent: true, hint: 'A write is registered in src/write-guard.mjs in the same change as its command, with the page request it copies.' });
    }
    if (entry.retired) {
        throw new XhsError('WRITE_GUARD', `the write "${id}" is retired: ${entry.retired}; nothing was sent`,
            { exitCode: EXIT.USAGE, requestNotSent: true, hint: 'A retired write stays in the registry as a record (src/write-guard.mjs).' });
    }
    const method = String(request?.method ?? '').toUpperCase();
    if (!isSiteUrl(request?.url)) {
        let origin = '(unreadable url)';
        try { origin = new URL(request.url).origin; } catch { /* keep the placeholder */ }
        throw new XhsError('WRITE_GUARD', `the write "${id}" was about to go to ${origin}, which is not an origin of a covered site; nothing was sent`,
            { exitCode: EXIT.USAGE, requestNotSent: true, hint: 'Requests go to the site\'s own origin only (src/sites.mjs).' });
    }
    let pathname = '';
    let params = new URLSearchParams();
    try { const u = new URL(request.url); pathname = u.pathname; params = u.searchParams; } catch { /* refused below */ }
    if (method !== entry.method || !entry.re.test(pathname)) {
        throw new XhsError('WRITE_GUARD', `the write "${id}" is ${entry.method} ${entry.path}, but the command was about to send ${method} ${pathname || '(unreadable url)'}; nothing was sent`,
            { exitCode: EXIT.USAGE, requestNotSent: true, hint: 'Only the registered request of a registered write is sent (src/write-guard.mjs).' });
    }
    const asked = [...params.keys()];
    // a repeated key is read one way here (Object.fromEntries keeps the last) and may be read the other on the platform: only one value of a key goes out
    if (new Set(asked).size !== asked.length) {
        throw new XhsError('WRITE_GUARD', `the write "${id}" carries a repeated query key (${asked.filter((k, i) => asked.indexOf(k) !== i).join(', ')}); nothing was sent`,
            { exitCode: EXIT.USAGE, requestNotSent: true, hint: 'One value per query key (src/write-guard.mjs).' });
    }
    const wanted = entry.query ?? [];
    const strayQuery = asked.filter((k) => !wanted.includes(k));
    const missingQuery = wanted.filter((k) => !asked.includes(k));
    if (strayQuery.length || missingQuery.length) {
        throw new XhsError('WRITE_GUARD', `the write "${id}" carries the query ${asked.length ? asked.join(', ') : '(none)'} but the page's request carries ${wanted.length ? wanted.join(', ') : 'none'}; nothing was sent`,
            { exitCode: EXIT.USAGE, requestNotSent: true, hint: 'The query is part of the registered request (src/write-guard.mjs).' });
    }
    if (entry.noBody) {
        if (request.body !== undefined && request.body !== null && request.body !== '') {
            throw new XhsError('WRITE_GUARD', `the write "${id}" is a request with no body, but the command was about to send one; nothing was sent`,
                { exitCode: EXIT.USAGE, requestNotSent: true, hint: 'The page sends this write without a body (src/write-guard.mjs).' });
        }
    }
    if (entry.check) {
        const body = entry.noBody ? {} : bodyObject(request.body);
        const problem = body ? entry.check(body, Object.fromEntries(params), pathname) : 'the body is not a JSON object';
        if (problem) {
            throw new XhsError('WRITE_GUARD', `the write "${id}" was about to send a body that is not the page's: ${problem}; nothing was sent`,
                { exitCode: EXIT.USAGE, requestNotSent: true, hint: 'The body shape is part of the registered request (src/write-guard.mjs).' });
        }
    }
    if (entry.keys && !entry.noBody) {
        const keys = bodyKeys(request.body);
        // the keys are a list of the page's body keys: a body that is not a JSON object has no keys to be the page's (an array, a form, text) — it fails closed
        if (keys === null) {
            throw new XhsError('WRITE_GUARD', `the write "${id}" was about to send a body that is not a JSON object; nothing was sent`,
                { exitCode: EXIT.USAGE, requestNotSent: true, hint: `The page's body is a JSON object with the keys ${entry.keys.join(', ') || '(none)'} (src/write-guard.mjs).` });
        }
        const extra = keys.filter((k) => !entry.keys.includes(k));
        if (extra.length) {
            throw new XhsError('WRITE_GUARD', `the write "${id}" carries the body key(s) ${extra.join(', ')} that the page's request does not have; nothing was sent`,
                { exitCode: EXIT.USAGE, requestNotSent: true, hint: `The page's body keys: ${entry.keys.join(', ')}.` });
        }
    }
    return entry;
}

// ── after-sales agreements and refusals (aftersale-agree, aftersale-reject) ──
// The order id is the platform's (letters and digits, 6 to 32). The paths' `*` matches any text of one segment, so the id in the path is checked here, and held to the id in the body.
const AFTERSALE_RETURNS_ID = /^[A-Za-z0-9]{6,32}$/;
const afterSaleEpochMs = (v) => Number.isSafeInteger(v) && v >= 1e12 && v < 1e14;
const afterSaleContinueFlag = (b) => Object.keys(b).find((k) => /^(ignore|confirm|bypass|force|skip)/i.test(k));
const afterSalePathId = (pathname, re) => re.exec(String(pathname))?.[1];

/** The id in the body (and the path's, when the request has one in both): the order's id, the same on both sides. */
function afterSaleIdProblem(id, pathId) {
    if (typeof id !== 'string' || !AFTERSALE_RETURNS_ID.test(id)) return 'returns_id must be the after-sales order\'s id (letters and digits, 6 to 32, as "xhs aftersales" lists it)';
    if (pathId !== undefined && pathId !== id) return `the id in the path (${pathId}) must be the body's returns_id (${id}): the page's path takes its id from the body`;
    return null;
}

function emptyList(v) {
    return Array.isArray(v) && v.length === 0;
}

/** 同意退款 (audit): {audit_result: 200, returns_id, ship_needed: 0, update_at}; the path's id is the body's. */
function agreeRefundProblem(b, pathname) {
    const flag = afterSaleContinueFlag(b);
    if (flag) return `the body carries ${flag}: a continue / bypass flag, which this tool never raises (the page does not set one on a first request)`;
    if (b.audit_result !== 200) return `audit_result must be 200 (agree) (got ${JSON.stringify(b.audit_result)}): 500 is the refusal, another write`;
    if (b.ship_needed !== 0) return `ship_needed must be 0, the refund with no return shipment (got ${JSON.stringify(b.ship_needed)}): 1 with an address is the agree-return write`;
    const id = afterSaleIdProblem(b.returns_id, afterSalePathId(pathname, /^\/api\/edith\/after-sales\/audit\/([^/]+)$/));
    if (id) return id;
    return afterSaleEpochMs(b.update_at) ? null : 'update_at must be the order\'s update time read just before (epoch milliseconds, 13 digits): the audit call\'s lock token';
}

/** 换货转退款: {returns_id, goods: []}, no id in the path. */
function transferProblem(b) {
    const flag = afterSaleContinueFlag(b);
    if (flag) return `the body carries ${flag}: a continue / bypass flag, which this tool never raises`;
    const id = afterSaleIdProblem(b.returns_id, undefined);
    if (id) return id;
    return emptyList(b.goods) ? null : 'goods must be [] (the page\'s whole-order form): a goods list is a partial refund, which is not built';
}

/** 确认收货并退款 (reception_v2): {returns_id, goods: []}; the path's id is the body's. */
function confirmRefundProblem(b, pathname) {
    const flag = afterSaleContinueFlag(b);
    if (flag) return `the body carries ${flag}: a continue / bypass flag, which this tool never raises`;
    const id = afterSaleIdProblem(b.returns_id, afterSalePathId(pathname, /^\/api\/edith\/after-sales\/returns\/([^/]+)\/reception_v2$/));
    if (id) return id;
    return emptyList(b.goods) ? null : 'goods must be [] (the page\'s whole-order form): a goods list is a partial receipt, which is not built';
}

/** 同意退货 / 同意换货 (audit with the seller's address): the page's sixteen keys; ship_needed 1; the address parts are the text of a record. */
function agreeReturnProblem(b, pathname) {
    const flag = afterSaleContinueFlag(b);
    if (flag) return `the body carries ${flag}: a continue / bypass flag, which this tool never raises`;
    if (b.audit_result !== 200) return `audit_result must be 200 (agree) (got ${JSON.stringify(b.audit_result)}): 500 is the refusal, another write`;
    if (b.ship_needed !== 1) return `ship_needed must be 1, the form that gives the buyer a return address (got ${JSON.stringify(b.ship_needed)}): 0 is the refund form, another write`;
    const id = afterSaleIdProblem(b.returns_id, afterSalePathId(pathname, /^\/api\/edith\/after-sales\/audit\/([^/]+)$/));
    if (id) return id;
    for (const k of ['wh_code', 'receiver_name', 'receiver_phone', 'street', 'province', 'city', 'district', 'address']) {
        if (typeof b[k] !== 'string' || b[k].trim() === '') return `${k} must be a non-empty text (a part of the seller's return-address record)`;
    }
    if (typeof b.town !== 'string') return 'town must be a text (it may be empty, as the page sends the record\'s own townName)';
    if (typeof b.audit_message !== 'string') return 'audit_message must be a text (it may be empty)';
    // typed text takes 60 (the command holds --message to it); the text the page prefills from the address record is sent as it is, so the guard's bound is the looser one
    if (b.audit_message.length > 200) return `audit_message is ${b.audit_message.length} characters; the page's box takes 60 typed and the record's own prefill is not seen above 200`;
    if (!Number.isSafeInteger(b.seller_address_record_id) || b.seller_address_record_id <= 0) return 'seller_address_record_id must be the address record\'s whole-number id';
    if (!Number.isSafeInteger(b.seller_address_record_version) || b.seller_address_record_version < 0) return 'seller_address_record_version must be the address record\'s whole-number version';
    return afterSaleEpochMs(b.update_at) ? null : 'update_at must be the order\'s update time read just before (epoch milliseconds, 13 digits): the audit call\'s lock token';
}

/** The refuse dialog's own rules, on both forms: a reason id, 说明 of 10–100 characters, no photos, the warning flag false. */
function refuseDialogProblem(reason, text, photos, ignoreWarning) {
    if (!Number.isSafeInteger(reason) || reason <= 0) return 'reason must be the platform\'s reject reason id (a whole number)';
    if (typeof text !== 'string') return 'the refusal text must be a text';
    if ([...text.trim()].length < 10) return `the refusal text has ${[...text.trim()].length} characters after a trim; the page asks for at least 10`;
    if (text.length > 100) return `the refusal text has ${text.length} characters; the page's box takes at most 100`;
    if (!emptyList(photos)) return 'reject_proof_photos must be [] (a photo upload is another write, which this tool does not build)';
    if (ignoreWarning !== false) return `ignore_warning must be false (got ${JSON.stringify(ignoreWarning)}): the page sets true only after the platform asked for a second confirmation and the seller pressed 继续提交; this tool never does`;
    return null;
}

/** 拒绝申请 (audit_with_dialog): the audit form's body; the path's id is the body's; no reject_instruction. */
function auditRejectProblem(b, pathname) {
    const flag = Object.keys(b).find((k) => k !== 'ignore_warning' && /^(ignore|confirm|bypass|force|skip)/i.test(k));
    if (flag) return `the body carries ${flag}: a continue / bypass flag, which this tool never raises`;
    if (b.audit_result !== 500) return `audit_result must be 500 (refuse) (got ${JSON.stringify(b.audit_result)}): 200 is the agreement, another write`;
    if (b.ship_needed !== -1) return `ship_needed must be -1, the refusal's value (got ${JSON.stringify(b.ship_needed)})`;
    const id = afterSaleIdProblem(b.returns_id, afterSalePathId(pathname, /^\/api\/edith\/after-sales\/audit_with_dialog\/([^/]+)$/));
    if (id) return id;
    const dialog = refuseDialogProblem(b.reason, b.audit_description, b.reject_proof_photos, b.ignore_warning);
    if (dialog) return dialog;
    return afterSaleEpochMs(b.update_at) ? null : 'update_at must be the order\'s update time read just before (epoch milliseconds, 13 digits): the audit call\'s lock token';
}

/** 拒绝收货 (reject_with_dialog): {reason, description, reject_proof_photos, ignore_warning}; the id is in the path only. */
function receptionRejectProblem(b, pathname) {
    const flag = Object.keys(b).find((k) => k !== 'ignore_warning' && /^(ignore|confirm|bypass|force|skip)/i.test(k));
    if (flag) return `the body carries ${flag}: a continue / bypass flag, which this tool never raises`;
    const pathId = afterSalePathId(pathname, /^\/api\/edith\/after-sales\/returns\/([^/]+)\/reception\/reject_with_dialog$/);
    if (pathId === undefined || !AFTERSALE_RETURNS_ID.test(pathId)) return 'the after-sales order id in the path must be letters and digits (6 to 32), as "xhs aftersales" lists it';
    return refuseDialogProblem(b.reason, b.description, b.reject_proof_photos, b.ignore_warning);
}

/** The page's rules for one entry of a budgetList — shared by the single write (exactly one entry) and the batch write (1 to BATCH_MAX entries). */
function budgetEntryProblem(x) {
    if (!x || typeof x !== 'object' || Array.isArray(x)) return 'a budgetList entry must be an object';
    const extra = Object.keys(x).filter((k) => !['campaignId', 'campaignDayBudget', 'limitDayBudget'].includes(k));
    if (extra.length) return `the entry carries ${extra.join(', ')}, which the page's entry {campaignId, campaignDayBudget, limitDayBudget} does not`;
    if (!Number.isSafeInteger(x.campaignId) || x.campaignId <= 0) return 'campaignId must be the campaign\'s id, a positive whole number';
    if (![0, 1].includes(x.limitDayBudget)) return 'limitDayBudget must be 0 (不限预算) or 1 (指定预算)';
    if (x.limitDayBudget === 0) return 'campaignDayBudget' in x ? 'an unlimited budget carries no campaignDayBudget (the page sends none)' : null;
    if (!Number.isSafeInteger(x.campaignDayBudget)) return 'campaignDayBudget must be a whole number of 分 (the page sends 元 × 100)';
    return x.campaignDayBudget < 30000 || x.campaignDayBudget > 99999900
        ? `campaignDayBudget must be from 30000 (300 元) to 99999900 (999999 元), the page's bounds (got ${x.campaignDayBudget})` : null;
}

/** The page's rules for one entry of the bid_v2 campaignList — shared by the single write (exactly one entry) and the batch write (1 to BATCH_MAX entries). */
function bidEntryProblem(x) {
    if (!x || typeof x !== 'object' || Array.isArray(x)) return 'a campaignList entry must be an object';
    const linked = ['newCustomerFlag', 'newCustomerConstraintValue', 'newCustomerBidRatio'];
    const extra = Object.keys(x).filter((k) => !['campaignId', 'constraintValue', ...linked].includes(k));
    if (extra.length) return `the entry carries ${extra.join(', ')}: this write sends constraintValue and, for a plan whose 新客快投 is on, the three new-customer fields (the 直播快投 / 搜索快投 linkage of a 标准投 plan is not built)`;
    if (!Number.isSafeInteger(x.campaignId) || x.campaignId <= 0) return 'campaignId must be the campaign\'s id, a positive whole number';
    if (!Number.isSafeInteger(x.constraintValue) || x.constraintValue < 10 || x.constraintValue > 10000) {
        return `constraintValue (the ROI × 100) must be a whole number from 10 (ROI 0.1) to 10000 (ROI 100), the page's bounds (got ${JSON.stringify(x.constraintValue)})`;
    }
    const given = linked.filter((k) => k in x);
    if (given.length === 0) return null;
    if (given.length !== linked.length) return `the new-customer linkage is all of ${linked.join(', ')} or none (got ${given.join(', ')})`;
    if (x.newCustomerFlag !== 1) return 'newCustomerFlag must be 1: the page sends the linkage only for a plan whose 新客快投 is on';
    if (!Number.isSafeInteger(x.newCustomerConstraintValue) || x.newCustomerConstraintValue < 10 || x.newCustomerConstraintValue > 10000) {
        return `newCustomerConstraintValue (the bid × 100) must be a whole number from 10 (0.1) to 10000 (100), the page's clamp (got ${JSON.stringify(x.newCustomerConstraintValue)})`;
    }
    const r = x.newCustomerBidRatio;
    if (typeof r !== 'number' || !(r > 0 && r < 2) || Math.round(r * 100) / 100 !== r) {
        return `newCustomerBidRatio must be a factor above 0 and below 2 with at most two decimals, round(c, 2) of the page (got ${JSON.stringify(r)})`;
    }
    return null;
}

/**
 * The list of a batch write: 1 to BATCH_MAX entries (the batch bar's request; the page's code has no limit, BATCH_MAX is this tool's own), each entry passing the entry rules of the single
 * write, no campaign twice.
 */
function batchListProblem(list, key, entryProblem) {
    if (!Array.isArray(list) || list.length < 1 || list.length > BATCH_MAX) {
        return `${key} must be a list of 1 to ${BATCH_MAX} campaigns (one request of the batch bar; ${BATCH_MAX} is this tool's own limit per request, the page's code has none)`;
    }
    const seen = new Set();
    for (const [i, x] of list.entries()) {
        const why = entryProblem(x);
        if (why) return `${key}[${i}]: ${why}`;
        if (seen.has(x.campaignId)) return `${key} carries campaign ${x.campaignId} twice: one entry per campaign`;
        seen.add(x.campaignId);
    }
    return null;
}
