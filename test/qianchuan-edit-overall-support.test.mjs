import { test } from 'node:test';
import assert from 'node:assert/strict';
import { overallFacts } from '../src/commands/qianchuan/edit-overall-detail.mjs';
import { overallSupportReasons } from '../src/commands/qianchuan/edit-overall-body.mjs';
import {
    AWEME, AWEME2, BROTHER_AD, P1, P2, P3, PLAN, overallPlan, pair, sectionalOf,
} from './qianchuan-edit-overall-helpers.mjs';

// The 乘方 branch of the edit form, step 2: what the tool does NOT rebuild, each refusal with its reason (the field and the page-code place), before anything is sent. The plan is judged
// from its detail (overallFacts) and, where a refusal needs a read, from the reads of the edit page (the 抖音号 lookup, the excluded materials, the account's flags). A plan the page itself would
// refuse to save is refused with the page's words. Every id, name and number here is made up.

const factsOf = (over = {}, mutate = null) => {
    const f = overallFacts(sectionalOf(PLAN, overallPlan(over)), PLAN, 'w');
    return mutate === null ? f : mutate(f);
};
const FLAGS = Object.freeze({
    inAutoAwemeMaterial: true, overall_product_multi_material_pair_relaxation: true, overall_product_multi_unlimit_material: true, uni_material_unlimited: false,
    inSmartShippingInsuranceWhiteList: false, inSmartInstallmentWhiteList: false, isHitCofundedAdWhiteList: false, create_ad_migrate_product: false, Hit24PurPayROI: false,
});
const reads = (over = {}) => ({
    found: new Set([AWEME, AWEME2]), blocks: { videos: [], atlases: [], grayVideos: [], grayImages: [] }, flags: FLAGS, ...over,
});
const why = (facts, r = reads()) => overallSupportReasons(facts, r).join(' | ');

test('a plan the form can be rebuilt for has no reason against it: 推商品 控成本 乘方, multi-抖音号, no auto-pull, no material, a 抖音号 the lookup returns, none of the flags that move the page', () => {
    assert.deepEqual(overallSupportReasons(factsOf(), reads()), []);
    assert.deepEqual(overallSupportReasons(factsOf(), null), [], 'from the detail alone (the read command) a supported plan has none either');
    assert.deepEqual(overallSupportReasons(factsOf({ pairs: [pair(P1, AWEME), pair(P1, AWEME2), pair(P2, AWEME)] }), reads()), [], 'several pairs');
    assert.deepEqual(overallSupportReasons(factsOf({ scheduleType: 1, startTime: String(1789500000), endTime: '1924991999' }), reads()), [], 'a long-term plan');
});

const DETAIL_REFUSALS = [
    ['推直播间', { marGoal: 2 }, /not a 推商品 plan \(marGoal 2\)/],
    ['放量', { smartBidType: 7 }, /not 控成本 \(smartBidType 7\).*no 放量 乘方 plan/],
    ['not a 乘方 plan', { adlabScene: 0 }, /not a 乘方 plan \(adlabScene 0\)/],
    ['single-抖音号 form', { multi: false }, /not on the multi-抖音号 form \(adDetailInfo\.isMultiAwemeUid is false\).*single-抖音号 form/],
    ['仅投商城 (noAwemeUid)', { noAweme: true }, /仅投商城 plan \(autoManageCmd\.noAwemeUid true\)/],
    ['仅投商城 (no bound 抖音号)', { boundUsers: [] }, /仅投商城.*boundUser is empty/],
    ['auto-pull', { autoAweme: true }, /自动拉取抖音号 open \(adDetailInfo\.autoAwemeMaterial true\).*index~101 @8429/],
    ['system-source entry', { pairs: [pair(P1, AWEME), pair(P2, AWEME, { awemeSource: 1 })] }, /1 creative entry comes from the auto-pull \(awemeSource 1\).*index~98/],
    ['placeholder entry', { pairs: [pair(P1, AWEME), pair(P2, '0')] }, /awemeUid "0".*index~98 @28452/],
    ['self-selected video', { pairs: [pair(P1, AWEME, { proceduralCreative: { videoMaterial: [{ videoId: 'v' }] } })] }, /self-selected materials or titles.*module 89841.*module 14866/],
    ['self-selected image', { pairs: [pair(P1, AWEME, { proceduralCreative: { imageMaterial: [{ imageId: 'i' }] } })] }, /self-selected materials or titles/],
    ['self-selected title', { pairs: [pair(P1, AWEME, { proceduralCreative: { titleMaterial: [{ title: 't' }] } })] }, /self-selected materials or titles/],
    ['schedule 3', { scheduleType: 3 }, /schedule type is 3, neither 1 \(long-term\) nor 2/],
    ['cost item 星选素材', { costItems: [1, 3, 4] }, /cost item 星选素材 \(overallRoiCostItems contains 1\).*index~98 @13599/],
    ['star creative on', { star: true }, /enableStarCreative is true/],
    ['brother plan', { brother: BROTHER_AD }, new RegExp(`names a brother plan \\(adDetailInfo\\.roi2BrotherAdInfo\\.adId ${BROTHER_AD}\\).*本计划所选的商品和抖音号组合在全域下存在放量投放计划，该计划将被删除.*index~101 @68814.*index~13 @60047.*index~19 @53181.*DELETE the brother`)],
    ['全店托管 (uniPromShopId)', { uniPromShopId: '9500000000000001' }, /全店托管 plan \(adDetailInfo\.uniPromShopId is set\).*index~105 @33195/],
    ['no product', { products: [], pairs: [] }, /lists no product.*请添加商品/],
    ['a listed product without a 抖音号', { products: [P1, P2], pairs: [pair(P1, AWEME)] }, /product\(s\) \d+.*请为该商品选择要投放的抖音号/],
    ['an entry of a product that is not listed', { products: [P2], pairs: [pair(P1, AWEME)] }, /creative entries for product\(s\) \d+ that goodsInfos does not list/],
    ['the same pair twice', { pairs: [pair(P1, AWEME), pair(P1, AWEME)] }, /names the same pair twice/],
    ['another deep goal', { deepExternalAction: 326 }, /deep conversion goal is not 净成交ROI \(deepExternalAction 326/],
    ['locked', { editable: false, editMsg: '计划审核中' }, /cannot be edited \(operation\.editOperation\.editable false: 计划审核中\).*disables 保存/],
    ['empty name', { name: '' }, /name fails the edit form's own validator.*请输入计划名称/],
    ['emoji in the name', { name: '测试😀' }, /禁止输入emoji表情/],
    ['budget below the lowest', { budget: '29900000' }, /day budget fails the edit form's own validator.*预算不少于300元/],
    ['ROI out of range', { ecpRoi2Goal: 10001 }, /ROI goal fails the edit form's own validator/],
];

test('each refusal that the detail alone settles has a reason that names the field and the page-code place — and the reason is there without any other read (the read command shows it too)', () => {
    for (const [label, over, words] of DETAIL_REFUSALS) {
        const facts = factsOf(over);
        assert.match(overallSupportReasons(facts, null).join(' | '), words, label);
        assert.match(overallSupportReasons(facts, reads()).join(' | '), words, `${label} (with the reads)`);
    }
});

test('more than the page\'s limits: 31 products, or 31 抖音号 under one product, is refused with the page\'s numbers', () => {
    const ids = Array.from({ length: 31 }, (_, i) => `37000000000000000${String(i).padStart(2, '0')}`);
    const many = factsOf({ pairs: ids.map((id) => pair(id, AWEME)) });
    assert.match(why(many), /31 products.*at most 30.*maxSize.*index~106 @69676/);
    const uids = Array.from({ length: 31 }, (_, i) => `92000000000001${String(i).padStart(2, '0')}`);
    const crowded = factsOf({ pairs: uids.map((u) => pair(P1, u)) });
    assert.match(why(crowded, reads({ found: new Set(uids) })), /31 抖音号 under product \d+.*at most 30.*index~100 @63688/);
    const thirty = factsOf({ pairs: ids.slice(0, 30).map((id) => pair(id, AWEME)) });
    assert.deepEqual(overallSupportReasons(thirty, null), [], 'thirty products are allowed');
});

test('what a read settles: a 抖音号 the lookup does not return (the page would drop the pair silently), excluded materials of any list, and the account\'s flags that move the page', () => {
    const facts = factsOf({ pairs: [pair(P1, AWEME), pair(P2, AWEME2)] });
    assert.match(why(facts, reads({ found: new Set([AWEME]) })), /the 抖音号 lookup \(get-aweme-list-v2, action 20\) does not return 1 of the plan's 抖音号.*silently drops that pair/);
    assert.match(why(facts, reads({ found: new Set() })), /does not return 2 of the plan's 抖音号/);
    for (const [label, blocks, words] of [
        ['excluded video', { videos: [{ videoId: 'v' }], atlases: [], grayVideos: [], grayImages: [] }, /excluded materials \(blockVideoMaterial: 1 video\(s\), 0 image set\(s\), 0 gray-excluded\).*module 14037.*module 89841/],
        ['excluded atlas', { videos: [], atlases: [{ awemeItemId: 'a' }], grayVideos: [], grayImages: [] }, /0 video\(s\), 1 image set\(s\)/],
        ['gray video', { videos: [], atlases: [], grayVideos: [{ videoId: 'g' }], grayImages: [] }, /1 gray-excluded/],
        ['gray image', { videos: [], atlases: [], grayVideos: [], grayImages: [{ awemeItemId: 'g' }] }, /1 gray-excluded/],
    ]) assert.match(why(facts, reads({ blocks })), words, label);
    for (const [flag, words] of [
        ['create_ad_migrate_product', /create_ad_migrate_product.*\/create-ad\/overall-product/],
        ['Hit24PurPayROI', /Hit24PurPayROI.*\/create-ad\/overall-product/],
        ['isHitCofundedAdWhiteList', /isHitCofundedAdWhiteList.*onlyCofundedAd/],
    ]) assert.match(why(facts, reads({ flags: { ...FLAGS, [flag]: true } })), words, flag);
    // the shipping-insurance flag adds a key whose value the detail must show: without it the tool cannot tell what the plan holds
    assert.match(why(facts, reads({ flags: { ...FLAGS, inSmartShippingInsuranceWhiteList: true } })), /inSmartShippingInsuranceWhiteList.*smartShippingInsuranceMode.*detail carries none/);
    const withMode = factsOf({ shippingMode: 2 });
    assert.deepEqual(overallSupportReasons(withMode, reads({ flags: { ...FLAGS, inSmartShippingInsuranceWhiteList: true } })), []);
    assert.deepEqual(overallSupportReasons(factsOf(), reads({ flags: { ...FLAGS, inSmartInstallmentWhiteList: true } })), [], 'the installment key is omitted when the plan holds none, as the page omits it');
});

test('a plan with several reasons lists them all, once each, in the order of the page\'s fields', () => {
    const f = factsOf({ marGoal: 2, smartBidType: 7, brother: BROTHER_AD, autoAweme: true });
    const reasons = overallSupportReasons(f, reads());
    assert.ok(reasons.length >= 4);
    assert.equal(new Set(reasons).size, reasons.length);
    assert.match(reasons[0], /not a 推商品 plan/);
    assert.match(reasons[1], /not 控成本/);
});

test('the support reasons do not change a fact: the facts object is left as it was', () => {
    const f = factsOf({ pairs: [pair(P1, AWEME), pair(P3, AWEME)] });
    const before = JSON.stringify(f);
    overallSupportReasons(f, reads());
    assert.equal(JSON.stringify(f), before);
});
