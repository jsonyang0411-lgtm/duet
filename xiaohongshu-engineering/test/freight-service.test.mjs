// `freight-service` (the 运费宝 page of the fourth order frontend), against a simulated platform shaped like the live answers of 2026-10-13 (docs/VALIDATION.md): the eight reads of the
// page's load, plus the click-time reads (items, records, pre-checks, operation log). Every value is invented; the shapes (snake_case keys, camelCase where the page's request layer does
// not transform, the outer `total` of the operation log, `data: {}` of the deposit pre-check) are the live ones. Asserted: what is sent (paths, query keys in the page's order, the signing
// app of each request), the strict readings, what is withheld, and that nothing is switched.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isReadRequest } from '../src/read-guard.mjs';
import { decodeXsCommon } from '../src/sign.mjs';
import {
    ACTIVITY_TYPES, FAQ_KEY, INSURANCE_TYPES, OPEN_CHECK_CODES, RECORD_STATUSES, SERVICE_APP, SERVICE_PATHS, bareLink, faqLine, itemsQuery, kvQuery, monthToDateWindow, oneYearWindow, openCheckRefusal,
    operationLogBody, pageText, privilegeQuery, readCancelReasons, readFaq, readItems, readKv, readNotice, readOpenCheck, readOperationLog, readPlatformStatistics, readPrivilegeActivity, readRecords,
    readRiskCheck, readSellerStatistics, readServiceStatus, readTabs, recordsQuery, sellerStatisticsQuery,
} from '../src/ark/freight-service.mjs';
import * as serviceCmd from '../src/commands/freight-service.mjs';
import { cli } from './support/cli.mjs';
import { NOW, failsWith as failsWithPlatform, mismatch, ok, runWith as runWithPlatform, usage } from './support/http-harness.mjs';

const P = Object.fromEntries(Object.entries(SERVICE_PATHS).map(([k, v]) => [k, v.replace('edith:', '/api/edith')]));
const NOW_MS = NOW.getTime();
const DAY = 86400e3;

// ── invented answers, in the live shapes ──

const tabs = (list = [{ tab_text: '全店开通运费宝', tab_value: 'SELLER' }]) => ({ tab_list: list });
const status = (over = {}) => ({ seller_carriage_insurance: { itemOpenCount: 2, insurance_update_time: NOW_MS, carriage_insurance_enabled: false, finance_balance_fen: 0, ...over } });
const activity = (over = {}) => ({
    activity: {
        activity_type: 3, create_time: NOW_MS - 90 * DAY, id: 901, privilege_key: 7, start_time: NOW_MS - 60 * DAY, discount: 0, priority: 1, discount_fixed_amount: 0, name: 'fake activity',
        status: 1, end_time: NOW_MS + 300 * DAY, discount_day: 30, update_time: NOW_MS - 30 * DAY, seller_pool_id: 42,
        carriage_insurance_extra_attr: { banner_image: 'https://img.example/fake-banner.jpg', tiered_quantitys: [{ quantity: 10, value: 0 }, { quantity: 20, value: 50 }], activity_sub_type: 304 },
        display_status: 3, modifier: 'fake-staff-name', ...over,
    },
    estimated_discount_premium: 0,
    economy_estimated_discount_premium: 0,
});
const privilege = (over = {}) => ({
    carriage_insurance_activity_record: {
        red_premium: 111, external_premium: 109, enable_risk_rate_premium: false, red_origin_premium: 111, carriage_insurance_enabled: false, is_annual_frame: false,
        applicable_activity_list: [activity()], economy_premium: 133, economy_origin_premium: 133, valid_types: ['STANDARD'],
        activity_text_ext: {
            close_checkbox: false,
            sub_title: '加入后可享{{ "type":"text","color":"#3c66ff", "content": "前10单免费" }}优惠',
            tag_text: '专属优惠',
            setting_btn_list: [
                { action: { type: 'ConfirmModal', content: '确认加入{{ "type":"text","color":"#f03860", "content": "活动期内无法退出" }}', filter_config: { checkbox: false } }, with_activity: true, disable: false, hint: '', button_name: '开通前10单免费优惠' },
                { button_name: '原价开通全店服务', action: { type: 'ConfirmModal', content: '您即将开通{{ "type":"text","content": "运费宝" }}', filter_config: { checkbox: true } }, with_activity: false, disable: true, hint: 'fake hint' },
            ],
            prompt_text: '加入后30天内，可享受阶梯式优惠',
            notice_promotion_text: '恭喜您获得{{ "type":"text","content": "专属优惠" }}',
            close_price_info: true,
        },
        ...over,
    },
});
const sellerStats = (over = {}) => ({ statistics: { insurance_num: 0, claim_num: 0, claim_amount_fen: 0, ...over } });
const platformStats = (n = 1234567) => ({ statistics: { platform_seller_num: n } });
const notice = (list) => ({
    notice: {
        notifications: list ?? [
            { content: 'fake notice one', web: { text: '去看看', link: 'https://school.xiaohongshu.com/rule/detail/1/2?type=collect&uba_pre=8.x..1&uba_index=10', action: 'jump' }, app: { link: 'https://school.xiaohongshu.com/rule/detail/1/2?x=1', action: 'jump', text: '去看看' } },
            { content: 'fake notice two', web: { text: 'go', link: 'https://pgy.xiaohongshu.com/fake/path', action: 'jump' } },
        ],
    },
});
const reasons = (over = {}) => ({
    closeReasons: [
        { type: 'text', retention: '更低价格{{ "type":"highlight",  "content": "11%" }}', code: 1, message: 'fake reason one' },
        { code: 2, message: 'fake reason two', type: 'text', retention: 'fake retention' },
        { type: 'input_text', retention: '', code: 3, message: '其他' },
    ],
    open: true,
    ...over,
});
const faqDoc = () => ({
    type: 'custom', key: FAQ_KEY, version: 1,
    value: [
        { title: 'fake question one?', contents: ['fake answer line'] },
        {
            title: 'fake question two?',
            contents: ['see the fee note ', JSON.stringify({ version: '1', key: 'LINK', type: 'DynamicString', content: '{{CONTENT_LINK}}', props: {}, dataBinding: {}, components: { CONTENT_LINK: { type: 'link', props: { href: 'https://school.xiaohongshu.com/rule/detail/9?from=unique', content: '《fake note》', target: '_blank' } } } })],
        },
    ],
});
const kv = (keys, docs = { [FAQ_KEY]: faqDoc() }) => ({ kvList: keys.filter((k) => docs[k] !== undefined).map((key) => ({ biz: 'fulfillment', scene: 'service', key, value: JSON.stringify(docs[key]) })) });
const itemRow = (n, over = {}) => ({
    carriage_insurance_status: 0, item_id: `item-${String(n).padStart(3, '0')}`, image: `http://img.example/${n}`, price: '¥ 10.00-10.00', stock: '5', check_box: false, item_status_text: '在售中',
    item_name: `fake item name ${n}`, carriage_insurance_status_text: '未开通', item_status: 1, ...over,
});

/** cfg: any answer can be overridden (tab, status, privilege …); items is a list of rows (all pages), records / log likewise. */
function platform(cfg = {}) {
    const items = cfg.items ?? Array.from({ length: 3 }, (_, i) => itemRow(i + 1));
    return (r) => {
        const key = `${r.method} ${r.pathname}`;
        if (key === `GET ${P.tab}`) return ok(cfg.tab ?? tabs());
        if (key === `GET ${P.status}`) return ok(cfg.status ?? status());
        if (key === `GET ${P.privilege}`) return ok(cfg.privilege ?? privilege());
        if (key === `GET ${P.sellerStatistics}`) {
            if (cfg.sellerStatistics) return ok(cfg.sellerStatistics);
            return ok(r.query.need_claim_amount ? { statistics: { claim_num: 0, claim_amount_fen: 0 } } : sellerStats());     // the board's answer carries only what the board asked
        }
        if (key === `GET ${P.platformStatistics}`) return ok(cfg.platformStatistics ?? platformStats());
        if (key === `GET ${P.notice}`) return ok(cfg.notice ?? notice());
        if (key === `GET ${P.cancelReasons}`) return ok(cfg.cancelReasons ?? reasons());
        if (key === `GET ${P.kv}`) return ok(cfg.kv ?? kv(r.query.keys.split(',')));
        if (key === `GET ${P.items}`) {
            const size = Number(r.query.page_size);
            const no = Number(r.query.page_no);
            const filtered = cfg.itemFilter ? items.filter((it) => cfg.itemFilter(it, r.query)) : items;
            const take = cfg.itemsOverfill ? size + 2 : size;
            return ok({ item_info: { items: filtered.slice((no - 1) * size, (no - 1) * size + take), count: cfg.itemCount ?? filtered.length } });
        }
        if (key === `GET ${P.records}`) {
            const rows = cfg.records ?? [];
            const size = Number(r.query.page_size);
            const no = Number(r.query.page_index);
            const take = cfg.recordsOverfill ? size + 2 : size;
            return ok({ total_count: cfg.recordsTotal ?? rows.length, insurances: rows.slice((no - 1) * size, (no - 1) * size + take) });
        }
        if (key === `GET ${P.openCheck}`) {
            if (cfg.openCheckError) return { code: cfg.openCheckError.code, success: false, msg: cfg.openCheckError.msg, data: null };
            return ok(cfg.openCheck ?? {});
        }
        if (key === `GET ${P.riskCheck}`) return ok(cfg.riskCheck ?? { allowOpen: true });
        if (key === `GET ${P.sellerInfo}`) return ok(cfg.sellerInfo ?? { seller_id: 'seller-fake-001', seller_name: 'fake shop' });
        if (key === `POST ${P.operationLog}`) {
            const rows = cfg.log ?? [];
            const size = r.body.page_size;
            const no = r.body.page_num;
            return { code: 0, success: true, msg: '成功', total: cfg.logTotal ?? rows.length, data: rows.slice((no - 1) * size, no * size) };
        }
        throw new Error(`unexpected request ${key}`);
    };
}
const runWith = (opts, cfg) => runWithPlatform(serviceCmd, platform, opts, cfg);
const failsWith = (opts, cfg, check) => failsWithPlatform(serviceCmd, platform, opts, cfg, check);
const sent = (h) => h.seen.map((s) => `${s.method} ${s.pathname.replace('/api/edith/', '')}`);

// ════════ the pure parts ════════

test('the request builders: the page\'s keys in the page\'s order, absent filters not sent, the all-statuses choice not sent', () => {
    assert.deepEqual(Object.entries(sellerStatisticsQuery({ startMs: 1, endMs: 2 })), [['start_time', 1], ['end_time', 2], ['need_claim_num', true], ['need_insurance_num', true]]);
    assert.deepEqual(Object.entries(sellerStatisticsQuery({ startMs: 1, endMs: 2, board: true })), [['start_time', 1], ['end_time', 2], ['need_claim_num', true], ['need_claim_amount', true]]);
    assert.deepEqual(Object.entries(privilegeQuery(123)), [['need_applicable_activity', true], ['t', 123]]);
    assert.deepEqual(Object.entries(kvQuery([FAQ_KEY, 'B'])), [['biz', 'fulfillment'], ['scene', 'service'], ['keys', `${FAQ_KEY},B`]]);
    assert.deepEqual(Object.entries(itemsQuery({ pageNo: 2, pageSize: 10, tab: 'OPEN' })), [['page_no', 2], ['page_size', 10], ['tab_value', 'OPEN']]);
    assert.deepEqual(Object.entries(itemsQuery({ pageNo: 1, pageSize: 10, tab: 'TOTAL', search: 'abc' })).at(-1), ['search_key', 'abc']);
    assert.deepEqual(Object.keys(recordsQuery({ pageIndex: 1, pageSize: 10, status: 2, insuranceType: 1 })), ['page_index', 'page_size', 'need_total', 'status', 'insurance_type']);
    assert.deepEqual(Object.keys(recordsQuery({ pageIndex: 1, pageSize: 10, insuranceType: 2 })), ['page_index', 'page_size', 'need_total', 'insurance_type'], 'no status key for "all"');
    assert.deepEqual(Object.keys(recordsQuery({
        pageIndex: 1, pageSize: 10, status: 3, insuranceType: 1, packageId: 'P1', effectFromMs: 1, effectToMs: 2, claimFromMs: 3, claimToMs: 4,
    })), ['page_index', 'page_size', 'effect_start_time', 'effect_end_time', 'need_total', 'claim_start_time', 'claim_end_time', 'package_id', 'status', 'insurance_type']);
    assert.deepEqual(operationLogBody({ pageNum: 1, pageSize: 10, sellerId: 'x' }), { page_num: 1, page_size: 10, seller_id: 'x' });
    assert.deepEqual(Object.keys(operationLogBody({ pageNum: 1, pageSize: 10, sellerId: 'x' })), ['page_num', 'page_size', 'seller_id']);
});

test('the windows: one year back from 00:00 of today (the day clamps like dayjs), the board from the first of the month to 23:59:59 today — Beijing time, milliseconds', () => {
    const w = oneYearWindow(NOW);                                   // 2026-10-08 14:35:50 Beijing
    assert.deepEqual([w.from, w.to], ['2025-10-08', '2026-10-08']);
    assert.equal(w.startMs, Date.parse('2025-10-08T00:00:00+08:00'));
    assert.equal(w.endMs, NOW.getTime());
    const leap = oneYearWindow(new Date('2028-02-29T03:00:00Z'));   // a year before Feb 29 is Feb 28 (dayjs subtract(1,'year') clamps)
    assert.equal(leap.from, '2027-02-28');
    const m = monthToDateWindow(NOW);
    assert.deepEqual([m.from, m.to], ['2026-10-01', '2026-10-08']);
    assert.equal(m.startMs, Date.parse('2026-10-01T00:00:00+08:00'));
    assert.equal(m.endMs, Date.parse('2026-10-08T23:59:59+08:00'));
});

test('tabs: the live shape; sub-tabs with counts and the agreement text; the page shows tabs only when there are two; unknown values are named; bad shapes are SCHEMA_MISMATCH', () => {
    const one = readTabs(tabs());
    assert.deepEqual([one.tabsShown, one.hasSellerTab, one.hasItemTab, one.tabs[0].value, one.tabs[0].text], [false, true, false, 'SELLER', '全店开通运费宝']);
    const two = readTabs(tabs([
        { tab_text: '全店', tab_value: 'SELLER' },
        { tab_text: '商品', tab_value: 'ITEM', sub_tab_list: [{ tab_value: 'TOTAL', tab_text: '全部', tab_count: 0 }, { tab_value: 'OPEN', tab_text: '已开通', tab_count: 3, agreement_text: '同意{{ "type":"text","content": "协议" }}' }] },
        { tab_text: 'x', tab_value: 'NEW' },
    ]));
    assert.deepEqual([two.tabsShown, two.hasItemTab, two.unknownTabValues], [true, true, ['NEW']]);
    assert.deepEqual(two.tabs[1].subTabs.map((s) => [s.value, s.count]), [['TOTAL', 0], ['OPEN', 3]], 'a zero count is a count');
    assert.equal(two.tabs[1].subTabs[1].agreement.text, '同意协议');
    for (const bad of [null, {}, { tab_list: null }, tabs([{ tab_text: 'x' }]), tabs([{ tab_value: 'SELLER' }]), tabs([null]), tabs([{ tab_value: '', tab_text: 'x' }]),
        tabs([{ tab_value: 'ITEM', tab_text: 'x', sub_tab_list: [{ tab_value: '', tab_text: 'y' }] }]), tabs([{ tab_value: 'ITEM', tab_text: 'x', sub_tab_list: [{ tab_text: 'y' }] }]),
        tabs([{ tab_value: 'ITEM', tab_text: 'x', sub_tab_list: {} }]), tabs([{ tab_value: 'ITEM', tab_text: 'x', sub_tab_list: [null] }])]) assert.throws(() => readTabs(bad), mismatch, JSON.stringify(bad));
    assert.deepEqual(readTabs({ tab_list: [] }).tabs, [], 'a present empty list is an empty list');
    assert.equal(readTabs(tabs([{ tab_text: '', tab_value: 'SELLER' }])).tabs[0].text, '', 'a words field may be empty; only the value may not');
});

test('the service state: the flag and the balance are required, the count / stamp / type are typed when present; the request-time stamp says so; unknown fields are named', () => {
    const r = readServiceStatus(status(), NOW);
    assert.deepEqual([r.enabled, r.financeBalanceFen, r.openItemCount, r.updateTime.isRequestTime], [false, 0, 2, true]);
    const typed = readServiceStatus(status({ type: 'ECONOMY', insurance_update_time: NOW_MS - 3 * 3600e3 }), NOW);
    assert.deepEqual([typed.type.value, typed.type.name, typed.updateTime.isRequestTime], ['ECONOMY', '低价版', false]);
    assert.equal(readServiceStatus(status({ type: 'WEIRD' }), NOW).type.name, null, 'a type the page does not name has no name');
    assert.equal(readServiceStatus(status({ itemOpenCount: 0 }), NOW).openItemCount, 0, 'a zero count is a count');
    assert.equal(readServiceStatus(status({ itemOpenCount: undefined }), NOW).openItemCount, undefined);
    assert.deepEqual(readServiceStatus(status({ brand_new: 1 }), NOW).otherFields, ['brand_new']);
    for (const bad of [null, {}, { seller_carriage_insurance: {} }, status({ carriage_insurance_enabled: undefined }), status({ carriage_insurance_enabled: 'false' }), status({ finance_balance_fen: undefined }),
        status({ finance_balance_fen: '0' }), status({ itemOpenCount: 'x' }), status({ type: 5 })]) {
        assert.throws(() => readServiceStatus(bad, NOW), mismatch, JSON.stringify(bad));
    }
});

test('the quote and the activities: premiums are numbers (分), an activity keeps its identity / type / window / tiers, the staff name, the pool and the banner are withheld, unknown fields are named', () => {
    const r = readPrivilegeActivity(privilege());
    assert.deepEqual(r.quote, { redPremiumFen: 111, redOriginPremiumFen: 111, economyPremiumFen: 133, economyOriginPremiumFen: 133, externalPremium: 109, validTypes: ['STANDARD'], riskRatePremiumEnabled: false });
    assert.equal(r.enabled, false);
    assert.equal(r.applied, null);
    assert.equal(r.applicable.length, 1);
    const a = r.applicable[0];
    assert.deepEqual([a.id, a.name, a.type, a.typeName, a.status, a.discount, a.discountDays, a.estimatedDiscountPremiumFen], [901, 'fake activity', 3, 'TIERED_DISCOUNT', 1, 0, 30, 0]);
    assert.equal(a.startTime.beijing.length, 19);
    assert.deepEqual(a.extra.tieredQuantities, [{ quantity: 10, value: 0 }, { quantity: 20, value: 50 }]);
    assert.equal(a.extra.activitySubType, 304);
    assert.deepEqual(a.withheld, ['modifier', 'seller_pool_id']);
    assert.deepEqual(a.extra.withheld, ['banner_image']);
    const text = JSON.stringify(r);
    for (const secret of ['fake-staff-name', 'img.example', '"seller_pool_id":42']) assert.equal(text.includes(secret), false, secret);
    assert.equal(r.annualFrame.isAnnualFrame, false);
    assert.equal(r.pageTexts.tagText, '专属优惠');
    assert.equal(r.pageTexts.subTitle.text, '加入后可享前10单免费优惠');
    assert.equal(r.pageTexts.closePriceInfo, true);
    assert.deepEqual(r.pageTexts.buttons.map((b) => [b.name, b.disabled, b.withActivity, b.action.checkbox, b.action.type]), [['开通前10单免费优惠', false, true, false, 'ConfirmModal'], ['原价开通全店服务', true, false, true, 'ConfirmModal']]);
    assert.equal(r.pageTexts.buttons[1].hint, 'fake hint');
    assert.equal('hint' in r.pageTexts.buttons[0], false, 'an empty hint is not shown');
    assert.equal(r.pageTexts.buttons[0].action.content.text, '确认加入活动期内无法退出');
    assert.deepEqual(Object.keys(ACTIVITY_TYPES).map(Number), [1, 2, 3, 4, 5]);
    assert.deepEqual(readPrivilegeActivity(privilege({ brand_new_field: 1 })).otherFields, ['brand_new_field']);
});

test('the dictionaries are the page\'s, whole', () => {
    assert.deepEqual(RECORD_STATUSES, { 1: '待生效', 2: '生效中', 3: '已补贴', 4: '补贴异常', 5: '已取消', 6: '已终止', 7: '生效异常' });
    assert.deepEqual(ACTIVITY_TYPES, { 1: 'LONG_TERM', 2: 'SHORT_TERM', 3: 'TIERED_DISCOUNT', 4: 'SPOT_INCENTIVE', 5: 'FIXED_PRICE' });
    assert.deepEqual(INSURANCE_TYPES, { 1: 'SELLER', 2: 'PLATFORM' });
    assert.deepEqual(OPEN_CHECK_CODES[510].slice(0, 12), '你的店铺余额账户存在欠款');
});

test('an activity may carry no id (null), a string id is kept, an id of another type is SCHEMA_MISMATCH', () => {
    const withId = (id) => privilege({ applicable_activity_list: [{ activity: { ...activity().activity, id } }] });
    const noId = privilege({ applicable_activity_list: [{ activity: (({ id, ...rest }) => rest)(activity().activity) }] });
    assert.equal(readPrivilegeActivity(noId).applicable[0].id, null);
    assert.equal(readPrivilegeActivity(withId('act-7')).applicable[0].id, 'act-7');
    for (const bad of [true, {}, []]) assert.throws(() => readPrivilegeActivity(withId(bad)), mismatch, JSON.stringify(bad));
});

test('a zero premium is a premium; the record, the premium and the activity list are required; wrong types are SCHEMA_MISMATCH', () => {
    assert.equal(readPrivilegeActivity(privilege({ red_premium: 0 })).quote.redPremiumFen, 0);
    const rec = (over) => ({ carriage_insurance_activity_record: { ...privilege().carriage_insurance_activity_record, ...over } });
    for (const bad of [null, {}, { carriage_insurance_activity_record: null }, { carriage_insurance_activity_record: [] }, rec({ red_premium: undefined }), rec({ red_premium: '111' }),
        rec({ applicable_activity_list: undefined }), rec({ applicable_activity_list: {} }), rec({ applicable_activity_list: [null] }), rec({ applicable_activity_list: [{ activity: null }] }),
        rec({ applicable_activity_list: [{ activity: { name: 'n' } }] }), rec({ applicable_activity_list: [{ activity: { activity_type: 3 } }] }), rec({ valid_types: 'STANDARD' }),
        rec({ valid_types: [1] }), rec({ enable_risk_rate_premium: 'no' }), rec({ is_annual_frame: 1 }), rec({ activity_text_ext: [] }), rec({ activity_text_ext: { setting_btn_list: [{ hint: 'x' }] } }), rec({ activity_text_ext: { setting_btn_list: [null] } }),
        rec({ activity_text_ext: { setting_btn_list: [5] } }),
        rec({ applicable_activity_list: [{ activity: { ...activity().activity, carriage_insurance_extra_attr: { tiered_quantitys: [null] } } }] }),
        rec({ applicable_activity_list: [{ activity: { ...activity().activity, carriage_insurance_extra_attr: { tiered_quantitys: [{ quantity: 1 }] } } }] }),
        rec({ applicable_activity_list: [{ activity: { ...activity().activity, carriage_insurance_extra_attr: [] } }] }),
        rec({ applicable_activity_list: [{ activity: { ...activity().activity, discount: 'x' } }] })]) {
        assert.throws(() => readPrivilegeActivity(bad), mismatch, JSON.stringify(bad)?.slice(0, 90));
    }
    // a record with no activity text block or annual-frame fields still reads
    const bare = readPrivilegeActivity({ carriage_insurance_activity_record: { red_premium: 5, applicable_activity_list: [] } });
    assert.deepEqual([bare.applicable, bare.annualFrame, bare.pageTexts, bare.enabled], [[], {}, undefined, undefined]);
});

test('a joined activity (never seen live) is read by the page\'s names, leniently: wrong types are named, not fatal; the annual-frame fields are typed', () => {
    const r = readPrivilegeActivity(privilege({
        applied_activity: { activity_id: 7, activity_type: 1, discount_day: 365, discount: 85, start_time: NOW_MS - DAY, end_time: NOW_MS + DAY, discount_count: 'x', extra: 1 },
        is_annual_frame: true, annual_frame_target_order_count: 500, annual_frame_saved_amount: 1234, annual_frame_saved_order_count: 7, annual_frame_estimated_savings: 9999, is_rectifying: false,
        can_upgrade_to_annual_frame: true, rectify_deadline: '2026-12-31 00:00:00', cancel_action: { content: '有效期内不支持关闭' },
    }));
    assert.deepEqual([r.applied.activityId, r.applied.activityType, r.applied.typeName, r.applied.discountDays, r.applied.discount], [7, 1, 'LONG_TERM', 365, 85]);
    assert.deepEqual(r.applied.unreadable, ['discount_count']);
    assert.match(r.applied.shapeSource, /never seen live/);
    assert.deepEqual(r.annualFrame, {
        isAnnualFrame: true, canUpgradeToAnnualFrame: true, isRectifying: false, rectifyDeadline: '2026-12-31 00:00:00', targetOrderCount: 500, estimatedSavingsFen: 9999, savedAmountFen: 1234, savedOrderCount: 7,
    });
    assert.equal(r.cancelAction.content.text, '有效期内不支持关闭');
});

test('seller statistics: the counts asked for are required (0 is a count), the amount is 分 and required for the board; the platform count shows 万 to two decimals', () => {
    assert.deepEqual(readSellerStatistics(sellerStats()), { claimNum: 0, insuranceNum: 0, claimAmountFen: 0 });
    assert.deepEqual(readSellerStatistics(sellerStats({ insurance_num: 12, claim_num: 3, claim_amount_fen: 2100 })), { claimNum: 3, insuranceNum: 12, claimAmountFen: 2100 });
    assert.deepEqual(readSellerStatistics({ statistics: { insurance_num: 1, claim_num: 2 } }), { claimNum: 2, insuranceNum: 1 }, 'the amount is optional on the one-year card');
    assert.deepEqual(readSellerStatistics(sellerStats({ claim_num: 4, claim_amount_fen: 50 }), { board: true }), { claimNum: 4, claimAmountFen: 50 });
    for (const bad of [null, {}, { statistics: null }, sellerStats({ claim_num: undefined }), sellerStats({ insurance_num: undefined }), sellerStats({ claim_num: '0' })]) assert.throws(() => readSellerStatistics(bad), mismatch);
    assert.throws(() => readSellerStatistics({ statistics: { claim_num: 1 } }, { board: true }), mismatch, 'the board needs its amount');
    assert.deepEqual(readSellerStatistics(sellerStats({ brand_new: 1 })).otherFields, ['brand_new']);
    assert.deepEqual(readPlatformStatistics(platformStats(1234567)), { platformSellerNum: 1234567, platformSellerWan: 123.46 });
    assert.equal(readPlatformStatistics(platformStats(0)).platformSellerWan, 0);
    for (const bad of [null, {}, { statistics: {} }, platformStats('1')]) assert.throws(() => readPlatformStatistics(bad), mismatch);
});

test('the notice: text with its links (queries dropped), an app block when the answer has one, an empty list is an empty list, a missing list is SCHEMA_MISMATCH', () => {
    const r = readNotice(notice());
    assert.equal(r.notifications.length, 2);
    assert.equal(r.notifications[0].content.text, 'fake notice one');
    assert.deepEqual(r.notifications[0].web, { action: 'jump', text: { text: '去看看' }, href: 'https://school.xiaohongshu.com/rule/detail/1/2' });
    assert.equal(r.notifications[0].app.href, 'https://school.xiaohongshu.com/rule/detail/1/2');
    assert.equal(r.notifications[1].app, undefined);
    assert.equal(JSON.stringify(r).includes('uba_pre'), false, 'the tracking query is not output');
    assert.deepEqual(readNotice(notice([])).notifications, []);
    for (const bad of [null, {}, { notice: null }, { notice: {} }, notice([{ web: {} }]), notice([null]), notice([{ content: 'x', web: [] }]), notice([{ content: 'x', web: { link: 3 } }])]) assert.throws(() => readNotice(bad), mismatch, JSON.stringify(bad));
    assert.equal(bareLink('/app-merchant/deposit?x=1'), '/app-merchant/deposit');
    assert.equal(bareLink('not a link'), null);
    assert.equal(bareLink(''), null);
    assert.equal(bareLink(undefined), null);
    assert.equal(bareLink(5), null);
    assert.deepEqual(pageText('a{{ "type":"link","href":"https://x.xiaohongshu.com/p?q=1","content":"b" }}c'), { text: 'abc', links: [{ text: 'b', href: 'https://x.xiaohongshu.com/p' }] });
});

test('the close reasons: code, words, input type and the retention words (markup flattened); a repeated code is a problem; a missing flag or list is SCHEMA_MISMATCH', () => {
    const r = readCancelReasons(reasons());
    assert.equal(r.open, true);
    assert.deepEqual(r.reasons.map((x) => [x.code, x.inputType, x.retention?.text]), [[1, 'text', '更低价格11%'], [2, 'text', 'fake retention'], [3, 'input_text', undefined]]);
    assert.equal(r.reasons[2].text, '其他');
    assert.deepEqual(r.problems, []);
    const dup = readCancelReasons(reasons({ closeReasons: [{ code: 1, message: 'a', type: 'text' }, { code: 1, message: 'b', type: 'text' }] }));
    assert.match(dup.problems[0], /code 1 is listed twice/);
    assert.deepEqual(readCancelReasons({ open: false, closeReasons: [] }).reasons, []);
    for (const bad of [null, {}, { open: true }, { closeReasons: [] }, reasons({ open: 'yes' }), reasons({ closeReasons: [{ message: 'a', type: 'text' }] }), reasons({ closeReasons: [{ code: 1, type: 'text' }] }), reasons({ closeReasons: [null] })]) {
        assert.throws(() => readCancelReasons(bad), mismatch, JSON.stringify(bad));
    }
});

test('kv/common: the asked key\'s JSON text is parsed; an absent key is null (and listed); a value that is not JSON text is SCHEMA_MISMATCH; other keys are named', () => {
    const r = readKv(kv([FAQ_KEY, 'OTHER'], { [FAQ_KEY]: faqDoc(), OTHER: { a: 1 } }), [FAQ_KEY]);
    assert.equal(r.docs[FAQ_KEY].key, FAQ_KEY);
    assert.deepEqual([r.missing, r.otherKeys], [[], ['OTHER']]);
    const gone = readKv({ kvList: [] }, [FAQ_KEY]);
    assert.deepEqual([gone.docs[FAQ_KEY], gone.missing], [null, [FAQ_KEY]]);
    for (const bad of [null, {}, { kvList: [{ key: FAQ_KEY, value: 'not json' }] }, { kvList: [{ key: FAQ_KEY }] }, { kvList: [{ value: '{}' }] }, { kvList: [7] }, { kvList: [null] }, { kvList: [[]] }, { kvList: [{ key: '', value: '{}' }] }]) {
        assert.throws(() => readKv(bad, [FAQ_KEY]), mismatch, JSON.stringify(bad));
    }
});

test('the FAQ: plain lines, {{ }} markup, and DynamicString JSON lines (link components resolved, queries dropped); a bad document is SCHEMA_MISMATCH', () => {
    const f = readFaq(faqDoc());
    assert.equal(f.version, 1);
    assert.deepEqual(f.items.map((i) => i.title), ['fake question one?', 'fake question two?']);
    assert.deepEqual(f.items[0].lines, [{ text: 'fake answer line' }]);
    assert.deepEqual(f.items[1].lines[1], { text: '《fake note》', links: [{ text: '《fake note》', href: 'https://school.xiaohongshu.com/rule/detail/9' }] });
    const dyn = (components) => JSON.stringify({ type: 'DynamicString', content: '{{A}}', components });
    assert.deepEqual(faqLine(dyn({ A: { type: 'text', props: { content: 'plain', href: 'https://x.xiaohongshu.com/p' } } })), { text: 'plain' }, 'a component that is not a link carries no link');
    assert.deepEqual(faqLine(dyn({ A: { type: 'link', props: { content: 'no target' } } })), { text: 'no target' }, 'a link component without an href carries no link');
    assert.deepEqual(faqLine(dyn({})), { text: '{{A}}' }, 'a placeholder with no component stays as it is');
    assert.deepEqual(faqLine('{"not":"a dynamic string"}'), { text: '{"not":"a dynamic string"}' }, 'JSON that is not a DynamicString stays text');
    assert.deepEqual(faqLine('{broken'), { text: '{broken' });
    for (const bad of [null, [], {}, { value: [{ title: 'x' }] }, { value: [{ contents: [] }] }, { value: [{ title: 'x', contents: [5] }] }, { value: [null] }]) assert.throws(() => readFaq(bad), mismatch, JSON.stringify(bad));
    assert.throws(() => faqLine(5), mismatch);
});

test('items: the live row (ids, states with the platform\'s words, the tick box) without name / picture / price / stock; the count is required; a zero count is a count', () => {
    const r = readItems({ item_info: { items: [itemRow(1), itemRow(2, { check_box: true, check_box_text: 'fake reason', linked: true, strategy_name: 'fake strategy' })], count: 7 } });
    assert.equal(r.total, 7);
    assert.deepEqual(r.rows[0], { itemId: 'item-001', itemStatus: 1, itemStatusText: '在售中', serviceStatus: 0, serviceStatusText: '未开通', tickDisabled: false, withheld: ['item_name', 'image', 'price', 'stock'] });
    assert.deepEqual([r.rows[1].tickDisabled, r.rows[1].tickDisabledText, r.rows[1].linkedToStrategy, r.rows[1].strategyName], [true, 'fake reason', true, 'fake strategy']);
    const text = JSON.stringify(r.rows);
    for (const secret of ['fake item name', 'img.example', '¥ 10.00']) assert.equal(text.includes(secret), false, secret);
    assert.equal(r.rawRows.length, 2);
    assert.equal(readItems({ item_info: { items: [], count: 0 } }).total, 0);
    assert.deepEqual(readItems({ item_info: { items: [{ item_id: 'i' }], count: 1 } }).rows[0], { itemId: 'i', serviceStatus: null, serviceStatusText: null });
    for (const bad of [null, {}, { item_info: null }, { item_info: { count: 1 } }, { item_info: { items: [] } }, { item_info: { items: [], count: '1' } }, { item_info: { items: [null], count: 1 } },
        { item_info: { items: [{ item_name: 'x' }], count: 1 } }, { item_info: { items: [itemRow(1, { item_status: 'x' })], count: 1 } }, { item_info: { items: [itemRow(1, { check_box: 'no' })], count: 1 } },
        { item_info: { items: [itemRow(1, { item_id: '' })], count: 1 } }, { item_info: { items: [itemRow(1, { item_id: 5 })], count: 1 } }]) {
        assert.throws(() => readItems(bad), mismatch, JSON.stringify(bad)?.slice(0, 80));
    }
});

test('records (no row seen): total and list are required; a row is read by the page\'s columns, a column of another type is named, the rest by name; an empty answer says the shape is the page code\'s', () => {
    const empty = readRecords({ total_count: 0, insurances: [] });
    assert.deepEqual([empty.total, empty.rows, empty.fieldNames], [0, [], []]);
    assert.match(empty.shapeSource, /no row has been seen/);
    const r = readRecords({
        total_count: 2,
        insurances: [{ policy_no: 'fake-no-1', status: 3, status_name: 'x', red_premium: 111, effective_date: NOW_MS - DAY, give_money_at: NOW_MS, user_indemnity: 700, premium_type: 'STANDARD', brand_new: 1 },
            { policyNo: 'fake-no-2', status: 'bad', redPremium: 5 }],
    });
    assert.deepEqual([r.rows[0].policyNo, r.rows[0].status, r.rows[0].statusLabel, r.rows[0].redPremiumFen, r.rows[0].userIndemnityFen, r.rows[0].premiumType], ['fake-no-1', 3, RECORD_STATUSES[3], 111, 700, 'STANDARD']);
    assert.equal(r.rows[0].effectiveDate.beijing.length, 19);
    assert.deepEqual(r.rows[0].otherFields, ['brand_new']);
    assert.deepEqual([r.rows[1].policyNo, r.rows[1].redPremiumFen, r.rows[1].unreadable, 'status' in r.rows[1]], ['fake-no-2', 5, ['status'], false]);
    assert.ok(r.fieldNames.includes('brand_new'));
    for (const bad of [null, {}, { total_count: 1 }, { insurances: [] }, { total_count: '1', insurances: [] }, { total_count: 1, insurances: [null] }, { total_count: 1, insurances: 'x' }]) assert.throws(() => readRecords(bad), mismatch);
});

test('the open pre-check: ok with `data: {}` passes; the platform\'s 510 / 511 / 512 are the page\'s words (never seen live); another code is not a refusal; the risk pre-check needs allowOpen', () => {
    assert.deepEqual(readOpenCheck({}), { passed: true, answered: 'ok-with-empty-data' });
    assert.deepEqual(readOpenCheck(undefined), { passed: true, answered: 'ok-without-data' });
    assert.deepEqual(readOpenCheck({ x: 1 }), { passed: true, answered: 'data', fieldNames: ['x'] });
    assert.throws(() => readOpenCheck([1]), mismatch);
    for (const code of [510, 511, 512]) {
        const r = openCheckRefusal(code, 'fake words');
        assert.deepEqual([r.passed, r.code, r.platformSaid, r.pageWords, r.seenLive], [false, code, 'fake words', OPEN_CHECK_CODES[code], false]);
    }
    assert.equal(openCheckRefusal(500, 'x'), null);
    assert.equal(openCheckRefusal(0, 'x'), null);
    assert.deepEqual(readRiskCheck({ allowOpen: true }), { allowOpen: true });
    assert.deepEqual(readRiskCheck({ allowOpen: false, title: 'fake title', content: 'fake{{ "type":"text","content": " body" }}' }), { allowOpen: false, title: { text: 'fake title' }, content: { text: 'fake body' } });
    for (const bad of [null, {}, { allowOpen: 'true' }, { allowOpen: true, title: 3 }]) assert.throws(() => readRiskCheck(bad), mismatch);
});

test('the operation log: the total is the OUTER one, the data is a list; rows are withheld without raw (they carry the operator\'s name); a missing list or total is SCHEMA_MISMATCH', () => {
    const rows = [{ id: 1, porch_user_name: 'fake-operator', operation_time: NOW_MS, operation_type: 'x', operation_content: 'y' }];
    const r = readOperationLog({ data: rows, total: 1 });
    assert.deepEqual([r.total, r.read, r.rows, r.fieldNames], [1, 1, null, ['id', 'operation_content', 'operation_time', 'operation_type', 'porch_user_name']]);
    const { rawRows, ...shown } = r;                                  // rawRows is for the command's pager fingerprint and for --raw; it is never printed
    assert.equal(rawRows.length, 1);
    assert.equal(JSON.stringify(shown).includes('fake-operator'), false);
    assert.deepEqual(readOperationLog({ data: rows, total: 1 }, { raw: true }).rows, rows);
    assert.deepEqual([readOperationLog({ data: [], total: 0 }).total, readOperationLog({ data: [], total: 0 }).read], [0, 0]);
    for (const bad of [{ data: null, total: 0 }, { data: {}, total: 0 }, { data: [], total: undefined }, { data: [], total: -1 }, { data: [], total: '0' }]) assert.throws(() => readOperationLog(bad), mismatch);
});

// ════════ the command ════════

test('overview: the page\'s eight loads in the page\'s order, signed as the fourth order frontend, with the page\'s query keys; the result reads the live shapes', async () => {
    const { r, h } = await runWith({});
    assert.deepEqual(sent(h), [
        'GET fulfillment-data/tab', 'GET fulfillment-data/insurance/list_cancel_reason', 'GET fulfillment-data/carriage_insurance/seller_statistics',
        'GET fulfillment-data/carriage_insurance/paltform_statistics', 'GET fulfillment-data/carriage_insurance/notice',
        'GET fulfillment-data/freight_insurance/get_seller_carriage_insurance_v2', 'GET fulfillment-data/privilege_activity', 'GET kv/common',
    ]);
    for (const s of h.seen) {
        assert.equal(decodeXsCommon(s.headers['x-s-common']).x3, SERVICE_APP);
        assert.equal(s.rawBody, null);
    }
    const w = oneYearWindow(NOW);
    assert.equal(h.seen[2].search, `?start_time=${w.startMs}&end_time=${w.endMs}&need_claim_num=true&need_insurance_num=true`);
    assert.equal(h.seen[6].search, `?need_applicable_activity=true&t=${NOW_MS}`);
    assert.equal(h.seen[7].search, `?biz=fulfillment&scene=service&keys=${FAQ_KEY}`);
    const o = r.overview;
    assert.deepEqual([o.tabs.tabsShown, o.service.enabled, o.service.financeBalanceFen, o.service.openItemCount], [false, false, 0, 2]);
    assert.deepEqual([o.quote.redPremiumFen, o.quote.pageShows.premiumYuan, o.quote.pageShows.originPremiumYuan, o.quote.pageShows.economyPremiumYuan, o.quote.pageShows.economyOriginPremiumYuan, o.quote.pageShows.financeYuan],
        [111, '1.11', '1.11', '1.33', '1.33', '0.00']);
    assert.equal(o.otherFields, undefined, 'no unknown field, no list of them');
    assert.equal(o.activities.applicable.length, 1);
    assert.equal(o.activities.applied, null);
    assert.deepEqual([o.statistics.insuranceNum, o.statistics.claimNum, o.statistics.claimAmountFen, o.statistics.platformSellerWan], [0, 0, 0, 123.46]);
    assert.deepEqual([o.statistics.window.from, o.statistics.window.to, o.statistics.window.echoedByPlatform], ['2025-10-08', '2026-10-08', false]);
    assert.equal(o.notifications.length, 2);
    assert.deepEqual([o.cancelReasons.open, o.cancelReasons.reasons.length], [true, 3]);
    assert.equal(o.faq.items.length, 2);
    assert.deepEqual(r.crossChecks.map((c) => c.agree), [true]);
    assert.deepEqual(r.problems, []);
    assert.equal(r.notes, undefined, 'nothing to note on the ordinary answer');
    assert.equal(r.complete, true);
    assert.ok(r.units.premium && r.units.window && r.units.balance);
    assert.equal(r.records, undefined);
    const odd = await runWith({}, { tab: tabs([{ tab_text: 'x', tab_value: 'SELLER' }, { tab_text: 'y', tab_value: 'WEIRD' }]) });
    assert.match(odd.r.notes[0], /does not know: WEIRD/);
    const extra = await runWith({}, { status: status({ brand_new: 1 }), platformStatistics: { statistics: { platform_seller_num: 5, other: 1 } } });
    assert.deepEqual(extra.r.overview.otherFields, { serviceStatus: ['brand_new'], platformStatistics: ['other'] });
});

test('overview: a service state that disagrees with the activity record\'s flag is a problem the result carries; a kv answer without the FAQ key is a problem, not a crash', async () => {
    const a = await runWith({}, { status: status({ carriage_insurance_enabled: true }) });
    assert.deepEqual(a.r.crossChecks.map((c) => [c.service, c.activityRecord, c.agree]), [[true, false, false]]);
    assert.match(a.r.problems[0], /different carriage_insurance_enabled/);
    const b = await runWith({}, { kv: { kvList: [] } });
    assert.equal(b.r.overview.faq, null);
    assert.match(b.r.problems[0], /did not answer FULFILLMENT_SERVICE_OPEN_GUIDE_FAQ/);
    const c = await runWith({}, { privilege: { carriage_insurance_activity_record: { red_premium: 9, applicable_activity_list: [] } } });
    assert.deepEqual(c.r.crossChecks, [], 'no flag in the record: nothing to compare');
});

test('overview: a changed answer stops the run as SCHEMA_MISMATCH (a missing statistics count, a non-list tab list)', async () => {
    await failsWith({}, { sellerStatistics: { statistics: { claim_num: 0 } } }, mismatch);
    await failsWith({}, { tab: { tab_list: 'x' } }, mismatch);
    await failsWith({}, { cancelReasons: { open: true } }, mismatch);
});

test('records: the board (month to date, 23:59:59 today) then the list with the page\'s defaults (生效中, 商家版); filters report unverified on an empty answer; rows are the page\'s columns', async () => {
    const { r, h } = await runWith({ view: 'records' });
    assert.deepEqual(sent(h), ['GET fulfillment-data/carriage_insurance/seller_statistics', 'GET fulfillment-data/carraige_insurance/list']);
    const m = monthToDateWindow(NOW);
    assert.equal(h.seen[0].search, `?start_time=${m.startMs}&end_time=${m.endMs}&need_claim_num=true&need_claim_amount=true`);
    assert.equal(h.seen[1].search, '?page_index=1&page_size=10&need_total=true&status=2&insurance_type=1');
    assert.deepEqual([r.records.board.claimNum, r.records.board.claimAmountFen, r.records.board.claimAmountYuan, r.records.board.window.from], [0, 0, '0.00', '2026-10-01']);
    assert.equal('insuranceNum' in r.records.board, false);
    assert.deepEqual([r.records.total, r.records.read, r.records.complete, r.records.filters.status, r.records.filters.insuranceType], [0, 0, true, { code: 2, label: '生效中' }, { code: 1, name: 'SELLER' }]);
    assert.deepEqual(r.filtersChecked.map((f) => [f.filter, f.verdict]), [['status', 'unverified'], ['insurance type', 'unverified']]);
    const typeOnly = r.filtersChecked.find((f) => f.filter === 'insurance type');
    assert.match(typeOnly.unverifiable.find((u) => u.reason === 'no_row_check').detail, /the row field that names the version/);
    const pkg = await runWith({ view: 'records', package: 'P100000000000000001' });
    assert.match(pkg.r.filtersChecked.find((f) => f.filter === 'package').unverifiable.find((u) => u.reason === 'no_row_check').detail, /policyNo is the package id is not established/);
    assert.ok(r.filtersChecked.every((f) => f.unverifiable.some((u) => u.reason === 'no_rows')));
    assert.match(r.notes[0], /no policy record/);
    assert.equal(r.overview, undefined);
});

test('records: the options become the page\'s keys — all statuses sends none, a package, windows as day start / day end in ms, the board\'s own window', async () => {
    const { h } = await runWith({
        view: 'records', status: 'all', 'insurance-type': 'platform', package: 'P100000000000000001', 'effect-from': '2026-09-01', 'effect-to': '2026-09-30', 'claim-from': '2026-10-01', 'claim-to': '2026-10-08',
        'board-from': '2026-10-02', 'board-to': '2026-10-03',
    });
    const q = h.seen[1].query;
    assert.deepEqual(Object.keys(q), ['page_index', 'page_size', 'effect_start_time', 'effect_end_time', 'need_total', 'claim_start_time', 'claim_end_time', 'package_id', 'insurance_type']);
    assert.equal(q.effect_start_time, String(Date.parse('2026-09-01T00:00:00.000+08:00')));
    assert.equal(q.effect_end_time, String(Date.parse('2026-09-30T23:59:59.999+08:00')));
    assert.equal(q.insurance_type, '2');
    assert.equal(h.seen[0].query.start_time, String(Date.parse('2026-10-02T00:00:00+08:00')));
    assert.equal(h.seen[0].query.end_time, String(Date.parse('2026-10-03T23:59:59.999+08:00')));
});

test('records: rows are held to the status asked; a row of another status, or outside the window, means the platform did not apply the filter', async () => {
    const rowOf = (over) => ({ policy_no: 'fake-no', status: 2, status_name: 'x', red_premium: 111, effective_date: Date.parse('2026-10-05T10:00:00+08:00'), give_money_at: Date.parse('2026-10-06T10:00:00+08:00'), ...over });
    const good = await runWith({ view: 'records', 'effect-from': '2026-10-01', 'effect-to': '2026-10-08' }, { records: [rowOf({}), rowOf({ policy_no: 'fake-no-2' })] });
    assert.deepEqual(good.r.filtersChecked.map((f) => [f.filter, f.verdict, f.rows_checked]), [['status', 'verified', 2], ['effect window', 'partial', 2], ['insurance type', 'unverified', 0]]);
    assert.equal(good.r.records.rows.length, 2);
    await failsWith({ view: 'records' }, { records: [rowOf({ status: 5 })] }, mismatch);
    await failsWith({ view: 'records', 'effect-from': '2026-10-01', 'effect-to': '2026-10-02' }, { records: [rowOf({})] }, mismatch);
    const partial = await runWith({ view: 'records' }, { records: [{ policy_no: 'fake-no' }] });
    assert.deepEqual(partial.r.filtersChecked[0].unverifiable[0].reason, 'field_missing');
});

test('records: a page with more rows than the page size is a problem; a row exactly at the end of the window is inside it (closed interval)', async () => {
    const over = await runWith({ view: 'records', 'page-size': '2' }, { records: Array.from({ length: 6 }, (_, i) => ({ policy_no: `fake-${i}`, status: 2 })), recordsOverfill: true });
    assert.ok(over.r.problems.some((p) => /records: page 1 returned 4 rows for a page size of 2/.test(p)));
    const end = Date.parse('2026-10-08T23:59:59.999+08:00');
    const start = Date.parse('2026-10-01T00:00:00.000+08:00');
    const edge = await runWith({ view: 'records', 'effect-from': '2026-10-01', 'effect-to': '2026-10-08' }, { records: [{ policy_no: 'a', status: 2, effective_date: end }, { policy_no: 'b', status: 2, effective_date: start }] });
    assert.equal(edge.r.filtersChecked.find((f) => f.filter === 'effect window').rows_checked, 2);
    await failsWith({ view: 'records', 'effect-from': '2026-10-01', 'effect-to': '2026-10-08' }, { records: [{ policy_no: 'a', status: 2, effective_date: end + 1 }] }, mismatch);
    await failsWith({ view: 'records', 'effect-from': '2026-10-01', 'effect-to': '2026-10-08' }, { records: [{ policy_no: 'a', status: 2, effective_date: start - 1 }] }, mismatch);
});

test('records: paging is the page\'s (page_index from 1) and reads on to the total; a page cap says the read is not complete', async () => {
    const rows = Array.from({ length: 25 }, (_, i) => ({ policy_no: `fake-${i}`, status: 2 }));
    const all = await runWith({ view: 'records', all: true, 'page-size': '10' }, { records: rows });
    assert.deepEqual([all.r.records.total, all.r.records.read, all.r.records.complete], [25, 25, true]);
    assert.deepEqual(all.r.problems, [], 'pages of exactly the page size are not a problem');
    assert.deepEqual(all.h.seen.filter((s) => s.pathname.endsWith('/list')).map((s) => s.query.page_index), ['1', '2', '3']);
    const one = await runWith({ view: 'records' }, { records: rows });
    assert.deepEqual([one.r.records.read, one.r.records.complete, one.r.complete], [10, false, false]);
    assert.ok(one.h.notes.some((n) => /^\[INCOMPLETE\]/.test(n)));
});

test('items: the page\'s query (page_no from 1, ten rows, the sub-tab); names, pictures, prices and stock are not output; the total and paging come from item_info.count', async () => {
    const rows = Array.from({ length: 23 }, (_, i) => itemRow(i + 1));
    const { r, h } = await runWith({ view: 'items', all: true }, { items: rows });
    assert.deepEqual(h.seen.map((s) => s.search), ['?page_no=1&page_size=10&tab_value=TOTAL', '?page_no=2&page_size=10&tab_value=TOTAL', '?page_no=3&page_size=10&tab_value=TOTAL']);
    assert.deepEqual([r.items.total, r.items.read, r.items.pages, r.items.complete, r.items.tab], [23, 23, 3, true, 'TOTAL']);
    assert.deepEqual(r.problems, []);
    assert.equal('search' in r.items, false);
    assert.deepEqual(r.items.byServiceStatus, { 未开通: 23 });
    assert.equal(r.items.rows[0].itemId, 'item-001');
    const text = JSON.stringify(r);
    for (const secret of ['fake item name', 'img.example', '¥ 10.00']) assert.equal(text.includes(secret), false, secret);
    assert.deepEqual(r.filtersChecked.map((f) => [f.filter, f.verdict]), [['tab', 'unverified']]);
});

test('items: a page with more rows than the page size is a problem the result carries; the tab rule is worded per tab; an empty status text is bucketed by its number', async () => {
    const over = await runWith({ view: 'items', 'page-size': '2' }, { items: Array.from({ length: 6 }, (_, i) => itemRow(i + 1)), itemsOverfill: true });
    assert.ok(over.r.problems.some((p) => /returned 4 rows for a page size of 2/.test(p)));
    const total = await runWith({ view: 'items' });
    assert.match(total.r.filtersChecked[0].rule, /TOTAL tab lists every item/);
    const open = await runWith({ view: 'items', tab: 'OPEN' }, { items: [itemRow(1, { carriage_insurance_status: 1, carriage_insurance_status_text: '已开通' })] });
    assert.match(open.r.filtersChecked[0].rule, /listed under 已开通商品 states 未开通/);
    const blank = await runWith({ view: 'items' }, { items: [itemRow(1, { carriage_insurance_status: 4, carriage_insurance_status_text: '' }), itemRow(2, { carriage_insurance_status: 4, carriage_insurance_status_text: '' })] });
    assert.deepEqual(blank.r.items.byServiceStatus, { 4: 2 });
    assert.deepEqual([blank.r.items.rows[0].serviceStatus, blank.r.items.rows[0].serviceStatusText], [4, ''], 'an empty word is kept as it came');
});

test('items: the OPEN tab — a row that says 未开通 contradicts it (the platform did not apply the tab); rows that say anything else pass as "partial" (only one vocabulary word is known)', async () => {
    await failsWith({ view: 'items', tab: 'open' }, {}, mismatch);
    const opened = [itemRow(1, { carriage_insurance_status: 1, carriage_insurance_status_text: '已开通' })];
    const { r, h } = await runWith({ view: 'items', tab: 'OPEN' }, { items: opened });
    assert.equal(h.seen[0].query.tab_value, 'OPEN');
    assert.deepEqual([r.filtersChecked[0].verdict, r.filtersChecked[0].rows_checked, r.filtersChecked[0].strength], ['partial', 1, 'partial']);
    assert.deepEqual(r.items.byServiceStatus, { 已开通: 1 });
});

test('items: the search text must be in the id or the (unprinted) name of every row — a row without it means the search was not applied', async () => {
    const rows = [itemRow(1), itemRow(2, { item_name: 'other thing' })];
    const { r, h } = await runWith({ view: 'items', search: 'fake item' }, { items: rows, itemFilter: (it) => it.item_name.includes('fake item') });
    assert.equal(h.seen[0].query.search_key, 'fake item');
    assert.equal(r.items.search, 'fake item');
    const s = r.filtersChecked.find((f) => f.filter === 'search');
    assert.deepEqual([s.verdict, s.rows_checked], ['partial', 1]);
    await failsWith({ view: 'items', search: 'zzz' }, { items: rows, itemFilter: () => true }, mismatch);
    const byId = await runWith({ view: 'items', search: 'item-002' }, { items: rows, itemFilter: (it) => it.item_id === 'item-002' });
    assert.equal(byId.r.items.rows.length, 1);
    const { item_name: _name, ...nameless } = itemRow(5);
    const noName = await runWith({ view: 'items', search: 'item-005' }, { items: [nameless] });
    assert.deepEqual([noName.r.filtersChecked.find((f) => f.filter === 'search').rows_checked, noName.r.items.rows.length], [1, 1], 'the id alone answers the search');
});

test('items: the error for a missing count names the keys the answer has (names only), so a renamed total can be found', () => {
    assert.throws(() => readItems({ item_info: { items: [], total: 4 } }), (e) => e.code === 'SCHEMA_MISMATCH' && /keys of item_info are items, total/.test(e.message));
    assert.throws(() => readItems({ item_info: { items: [], count: -1 } }), mismatch);
});

test('items: a count the answer does not carry is SCHEMA_MISMATCH (a missing total is not "the end")', async () => {
    const bare = (r) => (r.pathname.endsWith('/items') ? ok({ item_info: { items: [itemRow(1)] } }) : ok({}));
    await failsWithPlatform(serviceCmd, () => bare, { view: 'items' }, {}, mismatch);
});

test('checks: the deposit pre-check\'s ok answer and the risk pre-check\'s verdict — reads only', async () => {
    const { r, h } = await runWith({ view: 'checks' });
    assert.deepEqual(sent(h), ['GET fulfillment-data/carriage_insurance/check', 'GET sltms/pre_check_open_carriage_insurance']);
    assert.deepEqual(r.checks.openCheck, { passed: true, answered: 'ok-with-empty-data' });
    assert.deepEqual(r.checks.riskCheck, { allowOpen: true });
    assert.match(r.checks.meaning, /presses nothing/);
});

test('checks: the platform\'s 511 is the page\'s "no" with its words; a code the page does not map (or a failure that is not the platform\'s own statement) stays an error', async () => {
    const no = await runWith({ view: 'checks' }, { openCheckError: { code: 511, msg: 'fake platform words' } });
    assert.deepEqual([no.r.checks.openCheck.passed, no.r.checks.openCheck.code, no.r.checks.openCheck.platformSaid, no.r.checks.openCheck.seenLive], [false, 511, 'fake platform words', false]);
    assert.match(no.r.checks.openCheck.pageWords, /未足额缴纳保证金/);
    assert.equal(no.h.seen.length, 2, 'the risk pre-check is still read');
    await failsWith({ view: 'checks' }, { openCheckError: { code: 500, msg: 'fake failure' } }, (e) => e.code === 'PLATFORM_ERROR');
});

test('log: the seller id is read from seller/info/v2 and goes into the body (never into the result); the total is the outer one; rows are withheld', async () => {
    const rows = [{ id: 1, porch_user_name: 'fake-operator', operation_time: NOW_MS, operation_type: 'open', operation_content: 'fake content' }];
    const { r, h } = await runWith({ view: 'log' }, { log: rows });
    assert.deepEqual(sent(h), ['GET seller/info/v2', 'POST fulfillment-data/list_seller_operation_log']);
    assert.equal(h.seen[1].rawBody, '{"page_num":1,"page_size":10,"seller_id":"seller-fake-001"}');
    assert.deepEqual([r.log.total, r.log.read, r.log.rows, r.log.complete], [1, 1, null, true]);
    assert.ok(r.log.fieldNames.includes('porch_user_name'));
    const text = JSON.stringify(r);
    for (const secret of ['fake-operator', 'seller-fake-001', 'fake content']) assert.equal(text.includes(secret), false, secret);
    const withRaw = await runWith({ view: 'log', raw: true }, { log: rows });
    assert.equal(withRaw.out.sensitive, true);
    assert.equal(withRaw.r.log.rows.length, 1);
});

test('log: no seller id in seller/info/v2 stops the run before the log is asked; paging follows the outer total', async () => {
    const h = await failsWith({ view: 'log' }, { sellerInfo: { seller_name: 'x' } }, mismatch);
    assert.equal(h.seen.length, 1);
    const rows = Array.from({ length: 12 }, (_, i) => ({ id: i }));
    const { r, h: h2 } = await runWith({ view: 'log', all: true }, { log: rows });
    assert.deepEqual([r.log.total, r.log.read, r.log.pages], [12, 12, 2]);
    assert.equal(h2.seen.filter((s) => s.method === 'POST').length, 2);
});

test('all: overview, records and items in order — NOT the operation log (its answer has not been read live) and NOT the two pre-checks (what the page asks when its open button is pressed): both only by name; the completeness is gathered', async () => {
    const { r, h } = await runWith({ view: 'all' });
    assert.equal(h.seen.length, 8 + 2 + 1);
    assert.equal(h.seen.some((s) => s.pathname.endsWith('list_seller_operation_log') || s.pathname.endsWith('/seller/info/v2')), false);
    assert.equal(h.seen.some((s) => /carriage_insurance\/check$|pre_check_open_carriage_insurance$/.test(s.pathname)), false);
    assert.deepEqual(Object.keys(r).filter((k) => ['overview', 'records', 'items', 'checks', 'log'].includes(k)), ['overview', 'records', 'items']);
    assert.equal(r.complete, true, 'one page of a 3-item list is complete, and so is the empty record list');
    // by name they are asked
    const checks = await runWith({ view: 'checks' });
    assert.equal(checks.h.seen.length, 2);
    assert.ok(checks.r.checks);
});

test('nothing is switched: every request is a registered read and none is a switch, a setter or an open', async () => {
    const { h } = await runWith({ view: 'all' });
    const log = await runWith({ view: 'log' }, { log: [] });
    for (const s of [...h.seen, ...log.h.seen]) {
        assert.equal(isReadRequest(s.method, s.pathname, s.body), true, `${s.method} ${s.pathname}`);
        assert.doesNotMatch(s.pathname, /switch|set_|update|create|upgrade/);
    }
    for (const path of Object.values(SERVICE_PATHS)) assert.doesNotMatch(path.split('/').at(-1), /^(switch|set|upgrade|update|create|cancel|delete|open|close|apply|sign)/, path);
});

test('--raw: the answers as they are, marked sensitive; without it no raw answer, no item name', async () => {
    const { out, r, h } = await runWith({ view: 'all', raw: true });
    assert.equal(out.sensitive, true);
    assert.ok(h.notes.some((n) => /^\[RAW\]/.test(n)));
    assert.equal(r.raw.tab.tab_list[0].tab_value, 'SELLER');
    assert.ok(r.raw['items[1]'] && r.raw.privilegeActivity && r.raw.kvFaq);
    const plain = await runWith({ view: 'overview' });
    assert.equal(plain.out.sensitive, false);
    assert.equal(plain.r.raw, undefined);
});

test('options are checked before anything is sent: view, tab, status, type, package, windows, and the options of a view that is not asked', async () => {
    for (const bad of [{ view: '' }, { view: 'nope' }, { tab: 'ALL', view: 'items' }, { search: ' ', view: 'items' }, { status: '9', view: 'records' }, { status: 'weird', view: 'records' },
        { 'insurance-type': 'x', view: 'records' }, { package: 'abc', view: 'records' }, { 'effect-from': '2026-09-01', view: 'records' }, { 'effect-from': '2026-09-02', 'effect-to': '2026-09-01', view: 'records' },
        { 'effect-from': '2026-02-30', 'effect-to': '2026-03-01', view: 'records' }, { 'effect-from': '2024-01-01', 'effect-to': '2024-01-02', view: 'records' }, { 'claim-from': '2026-10-01', 'claim-to': '2026-10-31', view: 'records' },
        { tab: 'OPEN' }, { status: '2' }, { 'board-from': '2026-10-01', 'board-to': '2026-10-02' }, { 'page-size': '5' }, { view: 'items', 'page-size': '21' }, { view: 'checks', pages: '2' }]) {
        const h = await failsWith(bad, {}, usage);
        assert.equal(h.seen.length, 0, JSON.stringify(bad));
    }
    assert.throws(() => serviceCmd.parseOptions({ view: 'records', 'effect-from': '2026-09-01' }, NOW), (e) => usage(e) && /go together/.test(e.message));
    assert.throws(() => serviceCmd.parseOptions({ view: 'records', 'claim-to': '2026-09-01' }, NOW), (e) => usage(e) && /go together/.test(e.message));
    const ok1 = serviceCmd.parseOptions({ view: 'records', status: 'compensated', 'insurance-type': '2' }, NOW);
    assert.deepEqual([ok1.status, ok1.insuranceType], [3, 2]);
    assert.equal(serviceCmd.parseOptions({ view: 'records', status: 'all' }, NOW).status, null);
    for (const [name, code] of Object.entries({ waiting: 1, effect: 2, compensated: 3, abnormal: 4, canceled: 5, ended: 6, 'effect-abnormal': 7 })) {
        assert.equal(serviceCmd.parseOptions({ view: 'records', status: name }, NOW).status, code, name);
        assert.equal(serviceCmd.parseOptions({ view: 'records', status: String(code) }, NOW).status, code, `${code}`);
    }
    assert.equal(serviceCmd.parseOptions({ view: 'records' }, NOW).status, 2, 'the page\'s default is 生效中');
    assert.equal(serviceCmd.parseOptions({ view: 'records', 'insurance-type': 'SELLER' }, NOW).insuranceType, 1);
    const earliest = serviceCmd.parseOptions({ view: 'records', 'effect-from': '2025-10-08', 'effect-to': '2025-10-09' }, NOW);
    assert.equal(earliest.effect.from, '2025-10-08', 'the same day a year ago is inside the picker\'s range');
    assert.throws(() => serviceCmd.parseOptions({ view: 'records', 'effect-from': '2025-10-07', 'effect-to': '2025-10-09' }, NOW), usage);
    assert.equal(serviceCmd.parseOptions({ view: 'records', 'claim-from': '2026-10-08', 'claim-to': '2026-10-08' }, NOW).claim.to, '2026-10-08', 'today is inside');
    assert.throws(() => serviceCmd.parseOptions({ view: 'records', 'claim-from': '2026-10-08', 'claim-to': '2026-10-09' }, NOW), usage);
    const sameDay = serviceCmd.parseOptions({ view: 'records', 'effect-from': '2026-10-05', 'effect-to': '2026-10-05' }, NOW);
    assert.deepEqual([sameDay.effect.from, sameDay.effect.to, sameDay.effect.endMs - sameDay.effect.startMs], ['2026-10-05', '2026-10-05', 86400e3 - 1], 'one day is a window of one whole day');
});

test('through the CLI: listed, with help, and a bad option is a usage error (exit 2) before a browser is touched', async () => {
    const help = await cli(['freight-service', '--help'], {});
    assert.equal(help.code, 0);
    assert.match(help.stdout, /freight-service/);
    const bad = await cli(['freight-service', '--view', 'nope'], { XHS_CDP_ENDPOINT: 'http://127.0.0.1:1' });
    assert.equal(bad.code, 2);
});
