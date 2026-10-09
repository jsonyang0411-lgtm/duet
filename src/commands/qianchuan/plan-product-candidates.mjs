// `qianchuan plan-product-candidates`: the products the 全域推广 · 推商品 create page's product picker (its 「添加商品」 drawer) offers for one 抖音号, each with
// the page's own availability and the words the page writes under a product that cannot be picked (QC-06-a, QC-14). Read only.
//
// WHAT IT ASKS (all GETs, in this order): user/info and get-whitelist — the page's start-up reads, from which the drawer takes the account type (its 「全部」
// tab is All4Fxg for a 抖店 account) and the whitelist flags that go into the list request; get-aweme-list-v2 (marGoal 1) — the chosen 抖音号's row as the
// page's 抖音号 picker lists it (create-reads.mjs readAwemeRow: the row is checked in full); then GET /ad/api/creation/v1/product/list-products page by page,
// with the query the drawer's 「全部」 tab of a 抖店 account sends (product-picker.mjs pickerQuery: keyword, sort by 首次上架时间 newest first, page, page
// size 30 — or 10 / 20, the pager's other sizes, and no other —, the 抖音号, tab 1, 「只看未投放商品」 as createRoi2LimitProduct, and the page's constant flags),
// aavid and gfversion appended as the request layer does. Every page is checked against the shape the page's code reads (product-picker.mjs pickerPage /
// pickerRow) before the next one is asked.
//
// WHAT IT DOES NOT DO: it does not open the page and sends nothing the page would not send to list its products; it does not model the 达人 tabs (an account
// that is not a 抖店 account, a 抖音号 that is only a 联盟达人 — another request with cursor paging: NOT_MODELLED, before list-products is asked), the
// recommendation tabs (店铺新品 / 破圈尖货 / 搜索趋势 / 跑量优选) or the page's other sort orders. It takes no bid type: the picker's request carries none and the
// page's availability rule does not look at one (a product with a 控成本 or a 放量 plan under this 抖音号 is unavailable either way when the platform says
// isCreateRoi2Limit; the reason names the plan).
//
// THE 抖音号 ID is the caller's input and is handled as the module handles account ids (src/qianchuan-account.mjs): checked as digits before anything is opened,
// used in the requests at run time, and never repeated in the result (--raw returns the platform's rows as sent: whatever they carry) or in this command's
// own errors and notes. One exception lies in shared code and has never been seen: were the platform to send the chosen row's userId as a JSON number
// instead of text, the 抖音号 list check (create-reads.mjs readAwemeRow → aweme-accounts.mjs awemeRow) quotes that number in its SCHEMA_MISMATCH; past 2^53
// the number has lost digits before anything reads it and no row matches (AWEME_NOT_FOUND). Either way list-products is not asked. The help says so.
//
// GRADE OF THE EVIDENCE: B for list-products (no capture holds it; product-picker.mjs cites the page code for every field), and answered by the platform as built on the live reads of 2026-10-09
// (docs/VALIDATION.md sections 34, 36 and 41: one 抖音号 — its first pages, searches by product id, the whole list with --include-delivered, --page-size 50); A for the account type, the three
// captured whitelist flags and the 抖音号 row. The HTTP form has not been sampled.
//
// PAGE SIZE (measured live 2026-10-09, read-only probes of list-products, page transport): pageSize 30 and 50 answer (30 and 50 rows); 100 and 200 are REFUSED
// (status_code 90001 「获取商品列表失败」). The pager's own sizes are 10 / 20 / 30 (module 40227); 50 is no size of the pager, it was tried and answered, and this command
// sends it when asked. How many requests a read takes at each size is the total over the size: a bigger page, fewer requests. A few requests in flight at once
// (--concurrency) was NOT measured on this endpoint: it is offered (1 to 4, default 1: one after another) and the help says so.

import { DyError, usageError } from '../../errors.mjs';
import { pageWasTaken } from '../../paging.mjs';
import { LIST_HELP, LIST_OPTIONS, haltOn, listOptions, readJson, readList } from '../../read.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { ACCOUNT_HELP, ACCOUNT_OPTIONS, checkAccountOption, qianchuanContext } from './common.mjs';
import { awemeIneligibleReason } from './create-body.mjs';
import { readAwemeRow } from './create-reads.mjs';
import {
    FIELD_EVIDENCE, PAGE_TEXTS, SHOP_PLAN_NOTICE, availability, notModelled, pickerPage, pickerRequest, pickerSetup, projectRow, readPickerFacts, searchReasons,
} from './product-picker.mjs';

/**
 * The page sizes this command sends: the pager's own (module 40227: 10 / 20 / 30) and 50, which is no size of the pager but answered when it was tried live (2026-10-09). 100 and
 * 200 were refused by the platform (status_code 90001); no other size was tried, so none is sent.
 */
const PAGE_SIZES = Object.freeze([10, 20, 30, 50]);
/** The most requests in flight with --concurrency: not measured on this endpoint, so a small number. */
export const MAX_CONCURRENCY = 4;
/** The page's first request asks 30. */
const PAGE_SIZE = 30;
/** A keyword is the page's search box; this tool takes at most this many characters of it (a URL limit of its own, not the page's). */
const MAX_KEYWORD = 100;
/** How a 抖音号 id must look: digits, not zero, no leading zero (the module's id rule). */
const ID = /^[1-9]\d{0,31}$/;

export const options = {
    aweme: { type: 'string' }, keyword: { type: 'string' }, 'include-delivered': { type: 'boolean' },
    ...LIST_OPTIONS, concurrency: { type: 'string' }, ...ACCOUNT_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy qianchuan plan-product-candidates — the products the 推商品 全域 create page's picker offers for one 抖音号, each with the page's availability and reason (read only)

  --aweme <id>         the 抖音号 (its user id: the "userId" of qianchuan aweme-accounts; required). Used in the requests only: neither the result (--raw
                       aside: the platform's rows as sent) nor this command's own messages repeat it. (Never seen: were the platform to send the chosen row's
                       userId as a JSON number instead of text, the shared 抖音号 list check would quote that number in a SCHEMA_MISMATCH — or, past 2^53,
                       find no row. No product is asked then)
  --include-delivered  untick the page's 「${PAGE_TEXTS.undeliveredOnly}」 (createRoi2LimitProduct false). Ticked, the platform leaves products out: which ones is
                       inferred (the parameter's name, the checkbox component limit-product-filter), not seen live — most likely those that already have a
                       plan under this 抖音号. Without this option the request is the page's own when the drawer opens: ticked (true) — except on a
                       supermarket-supplier account (whitelist supermarket_supplier_adv / supermarket_brand_shop_supplier_adv), where the page has no such
                       box and sends false. With the box ticked and the answer saying overCreateRoi2LimitProduct, the page's hint
                       「${PAGE_TEXTS.undeliveredNotFiltered}」 is "picker.undeliveredNotFiltered"
  --keyword <text>     the picker's search box (「请输入商品名称/ID搜索」, at most ${MAX_KEYWORD} characters here). The platform may say why a product is not offered
                       (searchProductCheckResults): "search.reasons". "search.pageShowsReasons": whether the page shows them — only when nothing is listed
                       for a 19-digit keyword and the answer has searchProductCheckResults, under 「${PAGE_TEXTS.searchNotFound.replace('{id}', '…')}」; else it writes
                       「${PAGE_TEXTS.searchNotFoundCheck}」 (19 digits) or 「${PAGE_TEXTS.searchNotFoundTryId}」 (module 17334)
${ACCOUNT_HELP}${LIST_HELP}  --concurrency <n>    page requests in flight at once, 1 to ${MAX_CONCURRENCY} (default 1: one page after another). NOT measured on this endpoint: the one request in flight is what
                       was always done, more is offered and untried. With more than one, page 1 is read alone (it gives the total), then at most <n> of the other pages are in
                       flight; the pages are put together in page order, whatever order they answer in, and complete, the duplicate ids and the total mean what they mean one
                       page after another. A read that ends early may have asked up to 2 x <n> - 1 pages more, and those are dropped. A request that fails (a wall, a login answer, a
                       refusal, a changed answer) stops new requests from starting (over --transport http the requests still waiting for their turn in the transport's pause between
                       requests are not sent either); the ones in flight are waited for, nothing is retried, and the error is the most urgent of the pages that failed — a wall, then a
                       login that is gone, then the rest, and of equal urgency the lowest page's
  --no-open            do not open a background tab when no 千川 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

What it asks, in order (all GETs): user/info and get-whitelist (the account type and the whitelist flags the picker is built from), get-aweme-list-v2
(marGoal 1: the chosen 抖音号's row, as the page's 抖音号 picker lists them), then list-products page by page as the drawer's 「全部」 tab of a 抖店 account
pages it (sorted by 首次上架时间, newest first; total = pagination.totalNum; --page-size one of ${PAGE_SIZES.join(' / ')}, ${PAGE_SIZE} by default, the page's first request;
10 / 20 / 30 are the pager's own sizes, 50 is not one of them but answered 50 rows when it was tried live on 2026-10-09; 100 and 200 were tried then and the platform refused
them (status_code 90001 「获取商品列表失败」), so they are not sent, and no other size is). A bigger page is fewer requests: the total over the size.
Not modelled (NOT_MODELLED, list-products is not asked): an account that is not a 抖店 account, and a 抖音号 that is only a 联盟达人 — the page uses another
tab and another request (cursor paging) for them. Nor the recommendation tabs and the other sort orders.
No --bid: the picker's request carries no bid type and the page's rule does not look at one; when the platform says isCreateRoi2Limit the product is
unavailable for a 控成本 and a 放量 plan alike, and the reason names the plan that holds it.

Rows: productId, name, priceYuan (priceLower ÷ 100), sellNum, stock (purchasableStockNum), firstListedAt (首次上架时间), category, tags, channel (a 渠道品: the
page prints its figures instead of the product's), available, unavailableBecause, reason, inShopPlan, existingPlans, shopAuthorization, grayOut, flags,
starTask. The product's status is no column of the picker: its 「找不到商品」 help lists what a 抖店 product needs to be listed —
「${PAGE_TEXTS.requirementsFxg}」.
available — the page's own rule (module 83501) for a plan being created; a product is NOT available when any of these holds:
  gray-out             the platform sent a check (grayOutCheckResults) the page has words for, or one with a non-empty desc (the first check decides)
  existing-plan        isCreateRoi2Limit: a 全域 推商品 plan of this 抖音号 already holds the product
  roi2-limit           isRoi2Limit (the request asks needRoi2LimitStatus false; an answer that still says true disables the row)
  channel-unavailable  the 渠道品's putStatus is "1"
  shop-authorization   roi2ShopAuthStatus is set and is not Authorized (1)
reason — what the page writes under the row, in its order: the 全店托管 notice for an AVAILABLE product in the shop's 全店托管 plan (「${SHOP_PLAN_NOTICE}」:
picking it takes it over from the 全店托管 plan); else the existing-plan or authorization sentence (module 39349); else the gray-out sentence (module 94401:
the page's words for the first check's type, else the platform's desc). The words the page knows for an unavailable product:
  existing plan    当前商品在该抖音号下已存在全域推商品-控成本投放计划 | 当前商品在该抖音号下已存在全域推商品-放量投放计划 | 当前商品在该抖音号下已存在商品全域投放 (both)
                   | 当前商品在该抖音号下已存在商品乘方计划 | 当前商品在该抖音号下已存在商品乘方和全域投放-放量投放计划
  authorization    暂无权限，可向所选抖音号申请商品全域投放权限 | 暂无权限，已提交的商品全域投放授权申请待处理 | 暂无权限，所选抖音号已授权给其他账户，如需投放需先解除对其他
                   账户的授权 | 暂无使用所选抖音号投放商品所属店铺的全域投放权限，请耐心等待权限配置生效 (the page adds the shop's name; this tool does not print it —
                   except with --raw, which returns the rows as sent)
  gray-out types   23 Roi2Limit 「该商品正在使用商品全域投放，当前计划受互斥影响，暂不支持创建」 (mutual exclusion) | 8 店铺体验分低于60分 | 7 / 6 / 15 the category | 3 定金预售
                   的虚拟商品 | 25 渠道品信息异常 | 26 跨供应商组套商品 — any other type is shown with the platform's own desc
小店随心推 and the standard plans: none of these words is about them, and the picker's answer carries nothing about them. The 发布 dialog of a create
(module 7210) says 「${PAGE_TEXTS.publishNotice}」 —
without saying which plans or orders (a 转投 says 「同抖音号×商品的…并终止小店随心推-商品全域投放订单（如有）」). This command reads neither the standard
(标准投放) plans nor the 小店随心推 orders.
全店托管: inShopPlan is the answer's own mark of a product in the shop's 全店托管 plan. Nothing in the answer is about the 全店托管 plan's 排除商品 list: a product
the operator EXCLUDED from 全店托管 is not marked here — read the shop plan's excluded products before picking.
Evidence: grade B — the request, the answer and every field are what the page's code builds and reads; no capture holds list-products. The platform has answered it, as built, on the live reads
of 2026-10-09 (docs/VALIDATION.md sections 34, 36 and 41: one 抖音号 — its first pages, searches by product id, the whole list with --include-delivered; --page-size 50). A flag the platform
does not send reads as the page reads it (absent = not limited): "flags" shows null for an absent flag and "summary.flagsSent" counts the rows that carried
each. A field of another type than the page's code handles, a missing productListInfos or a missing pagination.totalNum is a SCHEMA_MISMATCH naming it —
never an empty list. --raw returns the rows as the platform sent them, shopName included (checked all the same).
--transport http: allowed, never sampled. The page signs this GET (a_bogus …); whether the platform needs that is not known: an empty 200 is reported as
SCHEMA_MISMATCH, nothing is retried and nothing falls back to the page.
`;

/** The 抖音号 option: one id of digits. The value is not quoted back (the module never repeats an account id). */
export function awemeOption(opts) {
    const v = opts.aweme;
    if (v === undefined || v === '') throw usageError('--aweme is required (the 抖音号\'s user id: the "userId" of qianchuan aweme-accounts)');
    if (!ID.test(String(v).trim())) throw usageError('--aweme must be one 抖音号 user id: digits, no leading zero (the "userId" of qianchuan aweme-accounts)');
    return String(v).trim();
}

function keywordOption(opts) {
    if (opts.keyword === undefined) return '';
    const text = String(opts.keyword).trim();
    if (text === '') throw usageError('--keyword needs some text (a product name or id)');
    if (text.length > MAX_KEYWORD) throw usageError(`--keyword takes at most ${MAX_KEYWORD} characters`);
    if (/[\u0000-\u001f\u007f]/.test(text)) throw usageError('--keyword must not hold control characters');
    return text;
}

/** The constant caveats of every result (the facts of the page this command cannot read), and the ones of this run. */
function caveatsOf({ undeliveredOnly, notFiltered, ineligible }) {
    const list = [
        'available is the page\'s own rule for a plan being created (module 83501): it does not apply the picker\'s 30-product limit or the products already chosen.',
        `小店随心推 and the standard plans: the 发布 dialog of a create (module 7210) says 「${PAGE_TEXTS.publishNotice}」 without saying which plans or orders; nothing in the picker's answer or words is about them, and this command reads neither the standard (标准投放) plans nor the 小店随心推 orders.`,
        '全店托管: inShopPlan marks a product in the shop\'s 全店托管 plan (picking it takes it over); the answer carries nothing about the 全店托管 plan\'s 排除商品 list, so a product the operator excluded from 全店托管 is not marked here.',
        'Evidence grade B: no capture holds list-products; a flag the platform does not send reads as the page reads it (absent = not limited) — see flags and summary.flagsSent.',
    ];
    if (undeliveredOnly) list.push(`「${PAGE_TEXTS.undeliveredOnly}」 was on (createRoi2LimitProduct true): which products the platform then leaves out is inferred (the parameter's name, the checkbox component limit-product-filter), not seen live — most likely those that already have a plan under this 抖音号; --include-delivered lists every product with its reason.`);
    // the page shows its hint only with the box ticked (module 98424: modelValue && overCreateRoi2LimitProduct)
    if (undeliveredOnly && notFiltered) list.push(`The platform said overCreateRoi2LimitProduct: 「${PAGE_TEXTS.undeliveredNotFiltered}」 — some products that already have a plan may be listed all the same (their reason says so).`);
    if (ineligible) list.push(`The page would not let this 抖音号 publish a 推商品 全域 plan: ${ineligible}. The products are listed as the picker lists them.`);
    return list;
}

/**
 * `transport` (the third argument; the CLI passes none): a transport the caller made for this site and checked itself — `dy overview products` reads this list on the 千川
 * transport it prepared with the other two sites. The command then reads on it and leaves it open (the caller closes it); without one it makes and closes its own, as always.
 */
export async function run(opts, ctx, { transport = null } = {}) {
    const site = SITES.qianchuan;
    // Every check of the arguments comes before a transport exists: nothing is opened, nothing is asked.
    checkAccountOption(opts);
    const aweme = awemeOption(opts);
    const keyword = keywordOption(opts);
    // the set of sizes is the rule, not a ceiling: listOptions only parses the numbers here
    const paging = listOptions(opts, { defaultPageSize: PAGE_SIZE, maxPageSize: Infinity, concurrency: { max: MAX_CONCURRENCY, fallback: 1 } });
    if (!PAGE_SIZES.includes(paging.pageSize)) {
        throw usageError(`--page-size must be one of ${PAGE_SIZES.join(', ')} (the pager's 10, 20 and 30, and 50, which answered when tried live; 100 and 200 were refused by the platform)`);
    }
    const t = transport ?? await makeTransport(site, opts, ctx);
    try {
        const account = await qianchuanContext(t, opts);
        const facts = await readPickerFacts(t, account);
        const { row: awemeRow, complete: awemeListComplete } = await readAwemeRow(t, account, aweme);
        if (awemeRow === null) {
            throw new DyError('AWEME_NOT_FOUND', awemeListComplete
                ? 'the 抖音号 given with --aweme is not among the 抖音号 bound to this account for 推商品 (get-aweme-list-v2, marGoal 1, read to its end); no product request was sent'
                : 'the 抖音号 given with --aweme was not found in the pages of bound 抖音号 that were read (get-aweme-list-v2, marGoal 1; the list was not read to its end); no product request was sent',
            { hint: 'List the account\'s 抖音号 with qianchuan aweme-accounts and give one of their userId values.' });
        }
        const setup = pickerSetup(facts, awemeRow);
        if (!setup.modelled.ok) throw notModelled(setup.modelled.why);
        const undeliveredOnly = opts['include-delivered'] ? false : setup.undeliveredOnlyDefault;
        const input = { keyword, awemeId: aweme, singleVideoAuth: setup.singleVideoAuth, undeliveredOnly, needCosRatio: setup.needCosRatio, needRelatedStarTask: setup.needRelatedStarTask, tab: setup.tab };

        // the platform's rows are what the paging sees (its repeated-first-row check compares them); what this run holds of each row is kept beside them
        const heldOf = new WeakMap();
        // what was held of each returned row and its projection, in the order the rows are returned (readList calls `project` once for each returned row)
        const held = [];
        const projected = [];
        const saidOver = []; // the pages whose answer said overCreateRoi2LimitProduct: only the pages the read took count (with --concurrency a page can come back after the read is over)
        let searchChecks = null;
        const list = await readList({
            name: '推商品选品列表', ...paging, firstPage: 1, onHalt: haltOn(t),
            readPage: async (page, pageSize) => {
                const what = `推商品选品 list-products page ${page}`;
                const answer = pickerPage(await readJson(t, site, pickerRequest(account, { ...input, page, pageSize }), { what }), what);
                if (answer.overCreateRoi2LimitProduct === true) saidOver.push(page);
                if (page === 1) searchChecks = answer.searchChecks;
                answer.list.forEach((row, i) => heldOf.set(row, { ...answer.held[i], at: `${what} row ${i}` }));
                return { list: answer.list, total: answer.total };
            },
            rowKey: (row) => heldOf.get(row).product.id,
            // Every returned row is projected — also with --raw, which then returns the platform's rows: the projection is where the page's rules are applied, and
            // the summary is made from what was held of the returned rows. It is readList's `project`, so `--format ndjson` writes each row as its page is read.
            project: (row) => {
                const h = heldOf.get(row);
                const shown = projectRow(h, { official: setup.official }, h.at);
                held.push(h);
                projected.push(shown);
                return opts.raw ? row : shown;
            },
        });

        const notFiltered = saidOver.some((page) => pageWasTaken(page, { firstPage: 1, pages: list.pages }));
        const byReason = {};
        const flagsSent = { isCreateRoi2Limit: 0, isRoi2Limit: 0, isInUniPromShop: 0 };
        for (const h of held) {
            for (const why of availability(h.product, h.channel).unavailableBecause) byReason[why] = (byReason[why] ?? 0) + 1;
            for (const f of Object.keys(flagsSent)) if (h.product[f] !== undefined && h.product[f] !== null) flagsSent[f] += 1;
        }
        const availableCount = projected.filter((r) => r.available).length;
        const inShopPlan = projected.filter((r) => r.inShopPlan === true).length;
        const ineligible = awemeIneligibleReason(awemeRow);
        // module 17334: the reasons are shown only when nothing is listed for a 19-digit keyword (module 15598 `DW`) and the answer has searchProductCheckResults
        // (the outer list's length); otherwise the page writes one of its two not-found sentences
        const exactId = /^\d{19}$/.test(keyword);
        const pageShowsReasons = exactId && list.returned === 0 && (searchChecks?.length ?? 0) > 0;
        return {
            result: {
                site: site.id, command: 'plan-product-candidates',
                aweme: { found: true, eligible: ineligible === null, ineligibleReason: ineligible, authTypes: awemeRow.authTypes, official: setup.official, singleVideoAuth: setup.singleVideoAuth },
                picker: {
                    tab: 'All4Fxg (全部)', keyword: keyword === '' ? null : keyword,
                    undeliveredOnly, undeliveredOnlyDefault: setup.undeliveredOnlyDefault, undeliveredFilterOffered: setup.undeliveredFilterOffered,
                    undeliveredNotFiltered: undeliveredOnly && notFiltered ? PAGE_TEXTS.undeliveredNotFiltered : null,
                    request: {
                        createRoi2LimitProduct: undeliveredOnly, isAwemeSingleVideoAuth: setup.singleVideoAuth ? '1' : '0', needCosRatio: setup.needCosRatio,
                        needRelatedStarTask: setup.needRelatedStarTask, pageSize: paging.pageSize, sort: 'audit_time desc',
                    },
                },
                total: list.total, returned: list.returned, complete: list.complete, pages: list.pages,
                ...(list.duplicateIds ? { duplicateIds: list.duplicateIds } : {}),
                ...(list.totalExceeded ? { totalExceeded: list.totalExceeded } : {}),
                summary: { available: availableCount, unavailable: projected.length - availableCount, unavailableBecause: byReason, inShopPlan, flagsSent },
                search: keyword === '' ? null : { exactId, reasons: searchReasons(searchChecks), pageShowsReasons },
                rows: list.rows,
                evidence: FIELD_EVIDENCE,
                caveats: caveatsOf({ undeliveredOnly, notFiltered, ineligible }),
            },
        };
    } finally {
        if (transport === null) t.close();
    }
}
