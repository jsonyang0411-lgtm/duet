// The guarantee programs of the fourth order frontend (`fulfillmentserviceark`): 假一赔四 (/app-order/compensate/four), 坏损包赔 (/app-fulfillment-service/damage_compensation), 消费者权益
// (/app-fulfillment-service/consumer_equity), the 正品保障 agreement page (/app-order/others/guarantee) and 安心购 (/app-order/relieved/shopping, which the page code says is offline).
// Pure — no browser, no network. Read only: switching 假一赔四 (POST fake_one_compensate_four — the same path as the read, another method), switching 坏损包赔
// (set_seller_damage_compensate) and signing the agreement (POST /edith/api/seller) are writes and are neither built nor registered.
//
// Where it comes from (page code of formula-static/fulfillmentserviceark, downloaded bundles 2026-10-13; every request below was also read live that day):
//   /app-order/compensate/four            GET  fulfillment-data/fake_one_compensate_four        (the page asks it with force: it bypasses the page's cache)
//                                         GET  fulfillment-data/fake_one_compensate_four/check  the "may the shop open it" check: {permitted, not_permitted_code}
//   /app-fulfillment-service/damage_compensation   GET fulfillment-data/get_seller_damage_compensate ?include_text_info=true
//   /app-fulfillment-service/consumer_equity       GET get_seller_carriage_insurance_v2 + fake_one_compensate_four + get_seller_damage_compensate ?include_text_info=false
//                                         + GET kv/common ?biz=fulfillment&scene=service&keys=FULFILLMENT_SERVICE_CONSUMER_EQUITY   the page's card text and layout
//   /app-order/others/guarantee           GET  /edith/api/seller/agreement/template ?type=authenticGuarantee      the agreement's link and version
//                                         GET  /edith/api/seller/agreement/sealrecord ?type=authenticGuarantee    the shop's seal record
//   /app-order/relieved/shopping          NO request: the route's component renders a 404 result titled 「业务已下线」 with a back button (module 48329)
// What the 安心购 rights list the platform keeps (GET fulfillment-info/secure_purchase_status) is read by `fulfillment-programs`; no page of the downloaded bundles calls it.

import { changed, isObject, boolOf, listOf, numberOf, objectOf, optional, stringOf, updateStamp } from './fulfillment-common.mjs';
import { bareLink, pageText } from './freight-service.mjs';

export const GUARANTEE_APP = 'fulfillmentserviceark';

export const GUARANTEE_PATHS = Object.freeze({
    fakeOne: 'edith:/fulfillment-data/fake_one_compensate_four',
    fakeOneCheck: 'edith:/fulfillment-data/fake_one_compensate_four/check',
    damage: 'edith:/fulfillment-data/get_seller_damage_compensate',
    agreementTemplate: '/edith/api/seller/agreement/template',
    agreementRecord: '/edith/api/seller/agreement/sealrecord',
});

export const EQUITY_KEY = 'FULFILLMENT_SERVICE_CONSUMER_EQUITY';
/** The page's agreement type constant (module 48424: n = "authenticGuarantee"). */
export const AGREEMENT_TYPE = 'authenticGuarantee';

/** The two query shapes the page sends to get_seller_damage_compensate: the damage page asks for the texts, the consumer-equity page does not. */
export const damageQuery = ({ withText }) => ({ include_text_info: withText });
export const agreementQuery = () => ({ type: AGREEMENT_TYPE });

// ── dictionaries read from the page code (module 89604 of chunk 884: `su`, `O4`, `Kt`, `AJ`, `Oy`) ──

/** The service status of 假一赔四 / 假一赔十: the page's constant names (F.su). */
export const SERVICE_STATUS = Object.freeze({ 0: 'CLOSED', 1: 'OPEN', 2: 'EXCEPTION_CLOSED' });
/** The not-permitted codes of the open check and the page's words for each: the toast (Kt) and the modal text (AJ). */
export const NOT_PERMITTED = Object.freeze({
    0: { name: 'PERMITTED', toast: null, modal: null },
    1: { name: 'FAKE', toast: '假货处罚中，开通失败', modal: '店铺内存在假货相关违规处罚，假一赔四服务已被关闭' },
    2: {
        name: 'DEPOSIT_SHORTAGE', toast: '保证金未足额缴纳或不足3000元，开通失败',
        modal: '你的店铺未足额缴纳保证金或保证金金额<3000元，暂不支持开通。只有保证金足额缴纳且保证金金额>=3000元，并且店铺余额账户不欠费，才可以开通假一赔四。请先补充店铺保证金',
    },
    3: {
        name: 'BALANCE_SHORTAGE', toast: '店铺余额账户欠费，开通失败',
        modal: '你的店铺余额账户欠费，暂不支持开通。只有保证金足额缴纳且保证金金额>=3000元，并且店铺余额账户不欠费，才可以开通假一赔四。请先充值店铺余额账户至不欠费',
    },
    4: {
        name: 'BOTH_SHORTAGE', toast: '保证金未足额缴纳或不足3000元，且店铺余额账户欠费，开通失败',
        modal: '你的店铺未足额缴纳保证金或保证金金额<3000元，而且店铺余额账户欠费，暂不支持开通。只有保证金足额缴纳且保证金金额>=3000元，并且店铺余额账户不欠费，才可以开通假一赔四。请先充值保证金和店铺余额账户',
    },
});
/** The page's words for the two flags of the 服务表现 block (module 78942 `ek`) — shown only while the service is open — and the brand-error banner. */
export const FAKE_ONE_PAGE_WORDS = Object.freeze({
    hasNegativeFeedbackTrue: '品质负反馈率未达标，不支持透传假一赔四标签（降低店铺品质负反馈率，提升行业内排名至前80%。）',
    hasNegativeFeedbackFalse: '品质负反馈率已达标，支持有品牌资质的商品透传假一赔四标签',
    cleanTagFalse: '由于店铺内存在商品品牌错误情况，因此商品无法透出假一赔四标签。',
    exceptionClosedTen: '由于店内商品存在假货山寨风险，假一赔十服务已被关闭。',
    exceptionClosedFour: '店铺内存在假货相关违规处罚，假一赔四服务己被关闭',
});

// ── 假一赔四 ──

const KNOWN_FAKE_ONE = ['fake_one_compensate_four_status', 'fake_one_compensate_ten_status', 'fake_one_compensate_ten_updateTime', 'can_set_fake_one_compensate_ten', 'clean_tag',
    'has_negative_feedback', 'service_description', 'update_time'];

const named = (code) => ({ code, name: SERVICE_STATUS[code] ?? null });

/**
 * fake_one_compensate_four: the status of 假一赔四 and 假一赔十 (0 CLOSED, 1 OPEN, 2 EXCEPTION_CLOSED — the page's constants), whether the shop may switch to 假一赔十, the two flags the page
 * words as 「品质负反馈率」 and 「商品品牌错误」, the platform's conditions text, and the two update times (the time of the request when the program was never set).
 */
export function readFakeOneStatus(data, now) {
    const what = '假一赔四 fake_one_compensate_four';
    const d = objectOf(data, what);
    const four = numberOf(d, 'fake_one_compensate_four_status', what);
    const out = { four: named(four) };
    const ten = optional(d, 'fake_one_compensate_ten_status', 'number', what);
    if (ten !== undefined) out.ten = named(ten);
    for (const [key, name] of [['can_set_fake_one_compensate_ten', 'canSetTen'], ['clean_tag', 'cleanTag'], ['has_negative_feedback', 'hasNegativeFeedback']]) {
        const v = optional(d, key, 'boolean', what);
        if (v !== undefined) out[name] = v;
    }
    const description = optional(d, 'service_description', 'string', what);
    if (description !== undefined) out.conditionsText = pageText(description);
    const upd = optional(d, 'update_time', 'number', what);
    if (upd !== undefined) out.updateTime = updateStamp(upd, now);
    const tenUpd = optional(d, 'fake_one_compensate_ten_updateTime', 'number', what);
    if (tenUpd !== undefined) out.tenUpdateTime = updateStamp(tenUpd, now);
    // the page's own reading of the flags (words, not a judgement of this tool)
    const pageSays = [];
    if (out.hasNegativeFeedback !== undefined) pageSays.push(out.hasNegativeFeedback ? FAKE_ONE_PAGE_WORDS.hasNegativeFeedbackTrue : FAKE_ONE_PAGE_WORDS.hasNegativeFeedbackFalse);
    if (out.cleanTag === false) pageSays.push(FAKE_ONE_PAGE_WORDS.cleanTagFalse);
    if (out.four.code === 2) pageSays.push(FAKE_ONE_PAGE_WORDS.exceptionClosedFour);
    if (out.ten?.code === 2) pageSays.push(FAKE_ONE_PAGE_WORDS.exceptionClosedTen);
    if (pageSays.length) out.pageSays = pageSays;
    const others = Object.keys(d).filter((k) => !KNOWN_FAKE_ONE.includes(k)).sort();
    return others.length ? { ...out, otherFields: others } : out;
}

/**
 * fake_one_compensate_four/check: {permitted, not_permitted_code}. permitted false names the reason by the page's code table; a code the table does not name is reported as it is.
 * `permitted: true` may carry no code (the page's default is 0, PERMITTED).
 */
export function readFakeOneCheck(data) {
    const what = '假一赔四 fake_one_compensate_four/check';
    const d = objectOf(data, what);
    const permitted = boolOf(d, 'permitted', what);
    const code = optional(d, 'not_permitted_code', 'number', what);
    if (!permitted && code === undefined) throw changed(`${what}: permitted is false and no not_permitted_code says why; a missing reason is not "permitted"`);
    const out = { permitted, notPermittedCode: code ?? null };
    if (code !== undefined) {
        const entry = NOT_PERMITTED[code];
        out.reason = entry ? { name: entry.name, toast: entry.toast, modal: entry.modal } : { name: null, toast: null, modal: null, note: 'a code the page\'s table does not name' };
        if (permitted && code !== 0) out.reasonNote = `permitted is true although not_permitted_code is ${code}`;
        if (!permitted && code === 0) out.reasonNote = 'permitted is false although not_permitted_code is 0 (PERMITTED)';
    }
    const others = Object.keys(d).filter((k) => !['permitted', 'not_permitted_code'].includes(k)).sort();
    return others.length ? { ...out, otherFields: others } : out;
}

// ── 坏损包赔 ──

/**
 * get_seller_damage_compensate: {seller_damage_compensate?: {damage_compensate_enabled, …text infos}, damage_offline_info: {offline, warn_text?}}. The live answer of the checked account is
 * {damage_offline_info: {offline: true}} alone: the service is offline and there is no seller block — absence is not "disabled", it is "not answered". The text infos (home page, support,
 * not support, close — the page reads content, a button list with name / actionCode / hoverText) have not been seen: they are named, not read.
 */
export function readDamageCompensate(data) {
    const what = '坏损包赔 get_seller_damage_compensate';
    const d = objectOf(data, what);
    const seller = d.seller_damage_compensate;
    const offline = d.damage_offline_info;
    if ((seller === undefined || seller === null) && (offline === undefined || offline === null)) {
        throw changed(`${what}: the answer has neither seller_damage_compensate nor damage_offline_info; an answer with neither says nothing`);
    }
    const out = { sellerBlock: null, offline: null };
    if (seller !== undefined && seller !== null) {
        if (!isObject(seller)) throw changed(`${what}: seller_damage_compensate is not an object`);
        const block = { enabled: boolOf(seller, 'damage_compensate_enabled', `${what}: seller_damage_compensate`) };
        const textInfos = ['home_page_text_info', 'not_support_text_info', 'support_text_info', 'close_text_info'].filter((k) => seller[k] !== undefined && seller[k] !== null);
        if (textInfos.length) block.textInfoBlocks = textInfos;
        const others = Object.keys(seller).filter((k) => !['damage_compensate_enabled', 'home_page_text_info', 'not_support_text_info', 'support_text_info', 'close_text_info'].includes(k)).sort();
        if (others.length) block.otherFields = others;
        out.sellerBlock = block;
    }
    if (offline !== undefined && offline !== null) {
        if (!isObject(offline)) throw changed(`${what}: damage_offline_info is not an object`);
        const info = { offline: boolOf(offline, 'offline', `${what}: damage_offline_info`) };
        const warn = optional(offline, 'warn_text', 'string', `${what}: damage_offline_info`);
        if (warn !== undefined && warn !== '') info.warnText = pageText(warn);
        out.offline = info;
    }
    const top = Object.keys(d).filter((k) => !['seller_damage_compensate', 'damage_offline_info'].includes(k)).sort();
    return top.length ? { ...out, otherFields: top } : out;
}

// ── 正品保障 agreement ──

/** agreement/template: {type, version, agreementContent} — the agreement's version and the link of its text (a public terms page). */
export function readAgreementTemplate(data) {
    const what = '正品保障 agreement/template';
    const d = objectOf(data, what);
    const out = { version: numberOf(d, 'version', what), href: bareLink(stringOf(d, 'agreementContent', what, { nonEmpty: true })) };
    const type = d.type;
    if (type !== undefined && type !== null) {
        if (typeof type !== 'number' && typeof type !== 'string') throw changed(`${what}: type is neither a number nor a string`);
        out.type = type;
    }
    const others = Object.keys(d).filter((k) => !['type', 'version', 'agreementContent'].includes(k)).sort();
    return others.length ? { ...out, otherFields: others } : out;
}

/**
 * agreement/sealrecord: the page's code reads `data.record` (truthy = the agreement is signed: the "I agree" button stays disabled). The live answer has NO `record`; it carries
 * `agreement: {agreementContent, type: "authenticGuarantee", version}`. So the page's own rule cannot be applied as written — this reader reports what the answer has and does not say
 * "signed": `hasRecordKey` and `agreement` are the facts, `pageRule` is the page's rule applied to them.
 */
export function readAgreementRecord(data) {
    const what = '正品保障 agreement/sealrecord';
    const d = objectOf(data, what);
    const hasRecordKey = d.record !== undefined && d.record !== null;
    const out = { hasRecordKey, agreement: null };
    const a = d.agreement;
    if (a !== undefined && a !== null) {
        if (!isObject(a)) throw changed(`${what}: agreement is not an object`);
        out.agreement = {
            type: stringOf(a, 'type', `${what}: agreement`),
            version: numberOf(a, 'version', `${what}: agreement`),
            href: bareLink(stringOf(a, 'agreementContent', `${what}: agreement`, { nonEmpty: true })),
        };
    }
    out.pageRule = hasRecordKey
        ? 'the page code reads data.record and it is present: the page treats the agreement as signed (the agree button is disabled)'
        : 'the page code reads data.record and it is absent: by that rule the page shows the agree button enabled (not signed); the platform\'s answer carries an agreement object instead — whether that object is the signed record is not stated';
    const others = Object.keys(d).filter((k) => !['record', 'agreement'].includes(k)).sort();
    return others.length ? { ...out, otherFields: others } : out;
}

// ── 消费者权益 ──

const CARD_ORDER = Object.freeze(['freightServiceV2', 'oneFour', 'damageCompensate']);

/**
 * The consumer-equity page's layout and words: {isBanner, bannerLink, bannerUrl, header: {title, text}, cardConfig: {statusText, statusColor, btnText}, cards: {key: {title, text, joinLink,
 * notJoinLink, key, featureList: [{text, url}]}}, container: [{title, titleText, lineData: [card keys], hideTitle?}]}. Pictures are not output; links lose their queries.
 */
export function readEquityConfig(doc) {
    const what = `kv ${EQUITY_KEY}`;
    if (!isObject(doc)) throw changed(`${what}: the document is not an object`);
    const header = objectOf(doc.header, `${what}: header`);
    const cards = objectOf(doc.cards, `${what}: cards`);
    const cardConfig = objectOf(doc.cardConfig, `${what}: cardConfig`);
    const container = listOf(doc, 'container', what);
    const status = (key) => {
        const o = cardConfig[key];
        if (!isObject(o)) throw changed(`${what}: cardConfig.${key} is not an object`);
        return Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'string' ? v : null]));
    };
    const cardList = Object.entries(cards).map(([key, c]) => {
        const where = `${what}: cards.${key}`;
        if (!isObject(c)) throw changed(`${where} is not an object`);
        const out = { key, title: stringOf(c, 'title', where), text: stringOf(c, 'text', where) };
        for (const [name, field] of [['joinPage', 'joinLink'], ['notJoinPage', 'notJoinLink']]) {
            if (typeof c[field] === 'string') out[name] = bareLink(c[field]);
        }
        if (Array.isArray(c.featureList)) {
            out.features = c.featureList.map((f, i) => {
                if (!isObject(f) || typeof f.text !== 'string') throw changed(`${where}.featureList[${i}] has no text`);
                return f.text.trim();
            });
        }
        return out;
    });
    const groups = container.map((g, i) => {
        const where = `${what}: container[${i}]`;
        if (!isObject(g)) throw changed(`${where} is not an object`);
        const out = { title: stringOf(g, 'title', where), cards: listOf(g, 'lineData', where) };
        if (typeof g.titleText === 'string' && g.titleText !== '') out.titleText = g.titleText;
        if (g.hideTitle === true) out.hideTitle = true;
        return out;
    });
    return {
        header: { title: stringOf(header, 'title', `${what}: header`), text: stringOf(header, 'text', `${what}: header`) },
        banner: { shown: doc.isBanner === true, page: typeof doc.bannerLink === 'string' ? bareLink(doc.bannerLink) : null },
        statusWords: { text: status('statusText'), button: status('btnText') },
        cards: cardList,
        groups,
        knownCards: CARD_ORDER,
    };
}

/**
 * The three cards the consumer-equity page shows, with the status each is computed from — the page's own rules (module 72325): 运费宝 = get_seller_carriage_insurance_v2
 * seller_carriage_insurance.carriage_insurance_enabled; 假一赔四 = fake_one_compensate_four_status === OPEN (1); 坏损包赔 = seller_damage_compensate.damage_compensate_enabled === true
 * (an answer without the block — the service offline — is not enabled). The page hides the 「特色权益」 group when damage_offline_info.offline is true.
 */
export function equityCards(config, { freightEnabled, fakeOneStatus, damage }) {
    const open = {
        freightServiceV2: freightEnabled,
        oneFour: fakeOneStatus === 1,
        damageCompensate: damage.sellerBlock !== null ? damage.sellerBlock.enabled === true : false,
    };
    const sellerBlockAnswered = damage.sellerBlock !== null;
    const offline = damage.offline?.offline === true;
    return config.cards.map((c) => {
        const isOpen = open[c.key];
        if (isOpen === undefined) return { key: c.key, title: c.title, status: null, statusText: null, note: 'a card the page code does not compute a status for' };
        const word = isOpen ? 'open' : 'notOpen';
        return {
            key: c.key,
            title: c.title,
            open: isOpen,
            statusText: config.statusWords.text[word] ?? null,
            buttonText: config.statusWords.button[word] ?? null,
            page: isOpen ? c.joinPage ?? null : c.notJoinPage ?? null,
            ...(c.key === 'damageCompensate' ? { computedFrom: sellerBlockAnswered ? 'damage_compensate_enabled' : 'no seller_damage_compensate block in the answer (the page reads that as not enabled)' } : {}),
            ...(c.key === 'damageCompensate' && offline ? { offline: true } : {}),
        };
    });
}

/** The pages this command covers, with the page code's own statement of what each shows and which requests it makes — a static table, source: the downloaded bundle. */
export const PAGES = Object.freeze([
    { page: '/app-order/relieved/shopping', title: '安心购', route: 'ArkAppOrderRelievedShopping', state: 'offline', says: '业务已下线（the route renders a 404 result titled 业务已下线 with a 返回上一页 button)', requests: [] },
    { page: '/app-order/compensate/four', title: '假一赔四', route: 'ArkAppOrderCompensateFour', state: 'live', requests: ['fulfillment-data/fake_one_compensate_four', 'fulfillment-data/fake_one_compensate_four/check'] },
    { page: '/app-fulfillment-service/damage_compensation', title: '坏损包赔', route: 'ArkAppOrderDamageCompensation', state: 'live', requests: ['fulfillment-data/get_seller_damage_compensate?include_text_info=true'] },
    {
        page: '/app-fulfillment-service/consumer_equity', title: '消费者权益', route: 'ArkAppOrderConsumerEquity', state: 'live',
        requests: ['fulfillment-data/freight_insurance/get_seller_carriage_insurance_v2', 'fulfillment-data/fake_one_compensate_four', 'fulfillment-data/get_seller_damage_compensate?include_text_info=false', 'kv/common (FULFILLMENT_SERVICE_CONSUMER_EQUITY)'],
    },
    { page: '/app-order/others/guarantee', title: '正品保障商家服务条款', route: 'ArkAppOrderGuarantee', state: 'live', requests: ['/edith/api/seller/agreement/template', '/edith/api/seller/agreement/sealrecord'] },
]);

export const GUARANTEE_UNITS = Object.freeze({
    statuses: 'four / ten (假一赔四 / 假一赔十): the page\'s constants 0 CLOSED, 1 OPEN, 2 EXCEPTION_CLOSED (module 89604 `su`); the platform states no words of its own for them in the answer',
    notPermitted: 'notPermittedCode: 1 FAKE, 2 DEPOSIT_SHORTAGE, 3 BALANCE_SHORTAGE, 4 BOTH_SHORTAGE, 0 PERMITTED — the page\'s table (module 89604 `O4`, words `Kt` and `AJ`); the 3000元 deposit threshold is in the page\'s words',
    times: 'milliseconds since the epoch, shown in Beijing time; an update_time within two minutes of the request is the request time (isRequestTime): the program was never set',
    agreement: 'the agreement text is a public terms page (its link is returned without a query); nothing is signed',
    equity: 'the three cards are computed from the three status reads as the page computes them (module 72325); the words and layout are the kv document the page loads',
});
