import { test } from 'node:test';
import assert from 'node:assert/strict';
import { audienceSpec, ruleSpec } from '../src/commands/qianchuan/tools-spec.mjs';
import {
    ACTION_DAYS, AWEME_FAN_BEHAVIORS, EXTRA_AUDIENCE_FIELDS, audienceFieldEvidence, audienceFromForm, audienceWriteEvidence, compareAudience, crowdSystemCount, emptyForm,
    formFromAudience, normalizeAudience, validateExtras, weightedLength,
} from '../src/commands/qianchuan/tools2-audience-form.mjs';

// Made-up ids: every id list of a fixture holds its own values, so a test that swaps two lists cannot pass by accident.
const T = { tagIn: '9300000000000511', tagOut: '9300000000000512', own: '9300000000000513', fanAccount: '9300000000000514' };
const N = { actionCat: 30011, actionWord: 30021, interestCat: 30031, interestWord: 30041, fanCat: 30051 };
const CITIES = ['310000', '440300'];
const REVERSED = ['110000', '120000', '130000'];
const REGION_VER = 'region-fixture-1';

const spec = (audience, extra = {}) => ({ name: 'Fixture-pkg', desc: 'Synthetic', audience, ...extra });
const basic = () => ({ audienceType: 0, district: 'all', qcLimitedRegion: 1, autoExtendEnabled: 0 });
const throwsUsage = (fn, re) => assert.throws(fn, (e) => e.code === 'USAGE' && (re === undefined || re.test(e.message)), String(re));

/** A form model with every group switched on (distinct values everywhere). */
function fullForm() {
    const f = emptyForm();
    f.audience.liteSwitch = 2;
    f.audience.gender.gender = 2;
    f.audience.age.age = [false, true, true, false, true];
    f.audience.platform.platform = 1;
    f.audience.accessType.accessType = [true, false, true, false, true];
    f.audience.autoExtend = { autoExtendEnabled: 1, autoExtendTargets: ['region', 'age'] };
    f.audience.newGuest.value = 1;
    f.audience.name.name = 'Fixture-pkg'; f.audience.desc.desc = 'Synthetic';
    Object.assign(f.audience.area, { district: 'select', locationType: 4, cityAll: CITIES, qcLimitedRegion: 2, regionVer: REGION_VER });
    f.audience.customCrowd = { customCrowdEnabled: 1, chosenArr: [
        { id: T.tagIn, type: 'target' }, { id: T.tagOut, type: 'exclude' },
        { id: 'HIGH_FOLLOW', type: 'exclude' }, { id: 'HIGH_ACTIVE', type: 'exclude' }, { id: 'AWEME_FANS', type: 'exclude' }] };
    f.actionsInterest = { tabIndex: -1, actionScene: [1, 3], actionDays: 90, actionCategories: [N.actionCat], actionWords: [N.actionWord],
        interestCategories: [N.interestCat], interestWords: [N.interestWord] };
    f.awemeFans = { selectStatus: -1, accounts: [T.fanAccount], behaviors: [2, 13], categories: [N.fanCat], timeScope: 2 };
    return f;
}
const ioFull = { reverseDistricts: async (codes) => { assert.deepEqual(codes, CITIES); return REVERSED; }, ownAwemeNumber: T.own };
const splitPackage = (wire) => { const { name, desc, ...audience } = wire; return { name, desc, audience }; };

test('the fixture tells its id fields apart', () => {
    const ids = [T.tagIn, T.tagOut, T.own, T.fanAccount, ...Object.values(N).map(String)];
    assert.equal(new Set(ids).size, ids.length);
    assert.equal(new Set([...CITIES, ...REVERSED]).size, CITIES.length + REVERSED.length);
});

test('weightedLength is the page\'s E_: CJK and full-width punctuation count 2, others 1, halved and rounded up', () => {
    assert.equal(weightedLength(''), 0);
    assert.equal(weightedLength('a'), 1); // ceil(1/2)
    assert.equal(weightedLength('ab'), 1);
    assert.equal(weightedLength('abc'), 2);
    assert.equal(weightedLength('测试'), 2);
    assert.equal(weightedLength('测试a'), 3); // (2 + 2 + 1) / 2 -> 3
    assert.equal(weightedLength('测，试'), 3); // the full-width comma counts as a CJK character
    assert.equal(weightedLength(',,'), 1); // the ASCII comma does not
    assert.equal('x'.repeat(40).length, 40); assert.equal(weightedLength('x'.repeat(40)), 20); assert.equal(weightedLength('x'.repeat(41)), 21);
});

test('package name and description limits are the page\'s own count, not the UTF-16 length', () => {
    const named = (name, desc = '') => spec(basic(), { name, desc });
    audienceSpec(named('x'.repeat(40))); // 40 ASCII letters = 20 by the page's count (an earlier round refused them)
    audienceSpec(named('测'.repeat(20)));
    throwsUsage(() => audienceSpec(named('x'.repeat(41))), /name/);
    throwsUsage(() => audienceSpec(named('测'.repeat(21))), /name/);
    audienceSpec(named('n', 'y'.repeat(100)));
    throwsUsage(() => audienceSpec(named('n', 'y'.repeat(101))), /desc/);
    throwsUsage(() => audienceSpec(named(' padded')), /name/);
    throwsUsage(() => audienceSpec(named('')), /name/);
    throwsUsage(() => audienceSpec(named('a\u0007b')), /name/);
});

test('rule names use the same count (50)', () => {
    const rule = () => ({ Name: 'n', ObjectType: 3, ObjectIds: ['9300000000000101'], ExecuteLogic: 1,
        Conditions: [{ Subject: 1, Options: 2, TimeScope: 1, ConditionType: 1, Value: '300', ValueType: 0 }], actions: [{ Subject: 3, ActionType: 4 }],
        ExecuteTime: { ExecuteTimeType: 1, ExecuteWeek: [1], PeriodTime: ['00:00', '23:59'] }, NoticeType: 0, NoticeTerminals: [], NoticeFrequencyRule: 0 });
    const withName = (Name) => ({ ...rule(), Name });
    ruleSpec(withName('x'.repeat(100)));
    ruleSpec(withName('测'.repeat(50)));
    throwsUsage(() => ruleSpec(withName('x'.repeat(101))), /Name/);
    throwsUsage(() => ruleSpec(withName('测'.repeat(51))), /Name/);
});

test('golden: the converter\'s wire for three small forms, written out by hand', async () => {
    const f1 = emptyForm(); f1.audience.name.name = 'Fixture-pkg';
    assert.deepEqual(await audienceFromForm(f1), { audienceType: 0, district: 'all', qcLimitedRegion: 1, name: 'Fixture-pkg', desc: '', autoExtendEnabled: 0 });

    const f2 = emptyForm();
    Object.assign(f2.audience.area, { district: 'county', locationType: 1, cityAll: ['310101'], qcLimitedRegion: 2 });
    f2.audience.gender.gender = 1; f2.audience.age.age = [true, false, false, false, true]; f2.audience.platform.platform = 2;
    assert.deepEqual(await audienceFromForm(f2), {
        audienceType: 0, locationType: 1, city: ['310101'], cityDivide: 0, district: 'county', areaReverse: false, gender: 1, age: [2, 6], name: '', desc: '',
        platform: [2], autoExtendEnabled: 0,
    }); // locationType 1: no qcLimitedRegion; the absent regionVer is dropped

    const f3 = emptyForm();
    f3.actionsInterest.tabIndex = 1;
    f3.audience.customCrowd = { customCrowdEnabled: 1, chosenArr: [{ id: 'HIGH_ACTIVE', type: 'exclude' }] };
    assert.deepEqual(await audienceFromForm(f3), {
        audienceType: 0, district: 'all', qcLimitedRegion: 1, name: '', desc: '', autoExtendEnabled: 0, smartInterestAction: 1,
        customCrowdEnabled: 1, filterAwemeAbnormalActive: 1, retargetingTags: [], retargetingTagsExclude: [],
    });
});

test('fidelity: everything the converter emits for a form with every group on is accepted by the spec validator, unchanged', async () => {
    const wire = await audienceFromForm(fullForm(), ioFull);
    assert.deepEqual(Object.keys(wire).filter((k) => !['name', 'desc'].includes(k)).sort(), [
        'ac', 'age', 'audienceType', 'actionCategories', 'actionDays', 'actionScene', 'actionWords', 'autoExtendEnabled', 'autoExtendTargets', 'awemeFanAccounts',
        'awemeFanBehaviors', 'awemeFanCategories', 'awemeFanTimeScope', 'city', 'cityDivide', 'customCrowdEnabled', 'district', 'ecomGuestType',
        'filterAwemeAbnormalActive', 'filterAwemeFansCount', 'filterOwnAwemeFansVTwo', 'gender', 'interestCategories', 'interestWords', 'locationType',
        'ownAwemeNumber', 'platform', 'qcLimitedRegion', 'regionVer', 'retargetingTagsExclude', 'retargetingTags', 'smartInterestAction', 'areaReverse',
    ].sort());
    const s = splitPackage(wire);
    assert.deepEqual(audienceSpec(structuredClone(s)), s);
    for (const k of Object.keys(s.audience)) assert.ok(EXTRA_AUDIENCE_FIELDS.includes(k) || ['audienceType', 'district', 'locationType', 'city', 'cityDivide', 'areaReverse', 'qcLimitedRegion', 'regionVer', 'gender', 'age', 'platform', 'ac', 'autoExtendEnabled', 'autoExtendTargets', 'customCrowdEnabled', 'retargetingTags', 'retargetingTagsExclude', 'smartInterestAction'].includes(k), k);
    assert.equal(wire.actionScene[0], 0, 'the page prefixes 0 to the chosen scenes');
    assert.deepEqual(wire.actionScene, [0, 1, 3]);
    assert.equal(wire.filterOwnAwemeFansVTwo, 1);
    assert.equal(wire.ownAwemeNumber, T.own);
    assert.equal(wire.awemeFanTimeScope, 2);
});

test('fidelity matrix: interest tabs, fans, system crowds, regions and switches all pass the validator', async () => {
    const variants = [];
    for (const tabIndex of [0, 1, -1]) variants.push((f) => { f.actionsInterest = { ...fullForm().actionsInterest, tabIndex }; });
    for (const behaviors of [[1], [1, 2], [24, 34]]) variants.push((f) => { f.awemeFans = { selectStatus: -1, accounts: [T.fanAccount], behaviors, categories: [], timeScope: 3 }; });
    for (const chosen of [['HIGH_FOLLOW'], ['HIGH_ACTIVE'], ['AWEME_FANS'], ['HIGH_FOLLOW', 'HIGH_ACTIVE', 'AWEME_FANS']]) {
        variants.push((f) => { f.audience.customCrowd = { customCrowdEnabled: 1, chosenArr: chosen.map((id) => ({ id, type: 'exclude' })) }; });
    }
    for (const district of ['all', 'select', 'county']) for (const locationType of [1, 2, 3, 4]) for (const qcLimitedRegion of [0, 1, 2]) {
        variants.push((f) => { Object.assign(f.audience.area, { district, locationType, qcLimitedRegion, cityAll: CITIES, regionVer: REGION_VER }); });
    }
    for (const value of [undefined, 0, 1]) variants.push((f) => { f.audience.newGuest.value = value; });
    for (const platform of [null, 1, 2]) variants.push((f) => { f.audience.platform.platform = platform; });
    for (const flags of [[false, false, false, false, false], [true, true, true, true, true], [false, false, false, true, false]]) variants.push((f) => { f.audience.accessType.accessType = flags; });
    variants.push((f) => { f.audience.autoExtend = { autoExtendEnabled: 0, autoExtendTargets: [] }; });
    variants.push((f) => { f.audience.area.areaReverse = true; });
    let checked = 0;
    for (const apply of variants) {
        const f = fullForm();
        apply(f);
        if (f.audience.area.district === 'all') f.audience.area.cityAll = [];
        const wire = await audienceFromForm(f, { reverseDistricts: async () => REVERSED, ownAwemeNumber: T.own });
        const s = splitPackage(wire);
        assert.deepEqual(audienceSpec(structuredClone(s)), s, JSON.stringify(s.audience));
        checked += 1;
    }
    assert.equal(checked, variants.length);
    assert.ok(checked >= 57);
});

test('a reversed region: the spec carries the list AS SENT and only with the regionVer it was computed for', async () => {
    const f = fullForm(); f.audience.area.areaReverse = true;
    const wire = await audienceFromForm(f, ioFull);
    assert.deepEqual(wire.city, REVERSED); assert.equal(wire.areaReverse, true); assert.equal(wire.regionVer, REGION_VER);
    const s = splitPackage(wire);
    audienceSpec(structuredClone(s));
    delete s.audience.regionVer;
    throwsUsage(() => audienceSpec(structuredClone(s)), /areaReverse/);
    // without the platform's answer the port refuses instead of guessing (the page would use a local region table)
    await assert.rejects(audienceFromForm(f, { ownAwemeNumber: T.own }), (e) => e.code === 'USAGE');
    await assert.rejects(audienceFromForm(f, { reverseDistricts: async () => { throw new Error('no answer'); }, ownAwemeNumber: T.own }), /no answer/);
    const g = fullForm(); g.audience.area.areaReverse = true; g.audience.area.regionVer = undefined;
    await assert.rejects(audienceFromForm(g, ioFull), (e) => e.code === 'USAGE');
});

test('the own-fans crowd needs the authorised account\'s user id', async () => {
    const f = fullForm();
    await assert.rejects(audienceFromForm(f, { reverseDistricts: async () => REVERSED }), (e) => e.code === 'USAGE' && /AWEME_FANS/.test(e.message));
});

test('extras: manual behaviour and interest', () => {
    const custom = () => ({ ...basic(), smartInterestAction: 0, actionScene: [0, 2], actionDays: 30, actionCategories: [N.actionCat], actionWords: [],
        interestCategories: [], interestWords: [N.interestWord] });
    audienceSpec(spec(custom()));
    for (const days of ACTION_DAYS) audienceSpec(spec({ ...custom(), actionDays: days }));
    const bads = [
        (a) => { a.actionDays = 31; }, (a) => { a.actionDays = '30'; },
        (a) => { a.actionScene = [1, 2]; }, (a) => { a.actionScene = [0]; }, (a) => { a.actionScene = [0, 4]; }, (a) => { a.actionScene = [0, 1, 1]; },
        (a) => { a.actionScene = [0, 1, 2, 3, 3]; },
        (a) => { a.actionCategories = []; }, (a) => { a.interestWords = []; },
        (a) => { a.actionCategories = ['x']; }, (a) => { a.actionCategories = [0]; }, (a) => { a.actionCategories = [1.5]; }, (a) => { a.actionCategories = [9007199254740993]; },
        (a) => { a.actionCategories = ['01']; }, (a) => { a.actionWords = [N.actionCat, N.actionCat]; a.actionCategories = []; },
        (a) => { delete a.actionWords; }, (a) => { delete a.actionDays; },
        (a) => { a.actionCategories = Array.from({ length: 351 }, (_, i) => i + 1); },
        (a) => { a.smartInterestAction = 1; }, (a) => { delete a.smartInterestAction; }, (a) => { a.smartInterestAction = 2; }, (a) => { a.smartInterestAction = '0'; },
    ];
    for (const edit of bads) { const a = custom(); edit(a); throwsUsage(() => audienceSpec(spec(a))); }
    // 350 is the page's own ceiling for the categories plus words of one kind
    audienceSpec(spec({ ...custom(), actionCategories: Array.from({ length: 350 }, (_, i) => i + 1) }));
    throwsUsage(() => audienceSpec(spec({ ...custom(), actionCategories: Array.from({ length: 350 }, (_, i) => i + 1), actionWords: [N.actionWord] })));
    // smart (1) with a manual field
    throwsUsage(() => audienceSpec(spec({ ...basic(), smartInterestAction: 1, actionDays: 30 })), /actionScene|smartInterestAction/);
    audienceSpec(spec({ ...basic(), smartInterestAction: 1 }));
    // manual fields without the mode
    throwsUsage(() => audienceSpec(spec({ ...basic(), actionDays: 30 })), /smartInterestAction/);
});

test('extras: author fans', () => {
    const fans = () => ({ ...basic(), awemeFanCategories: [N.fanCat], awemeFanAccounts: [T.fanAccount], awemeFanBehaviors: [2, 3], awemeFanTimeScope: 2 });
    audienceSpec(spec(fans()));
    for (const behavior of AWEME_FAN_BEHAVIORS) audienceSpec(spec({ ...fans(), awemeFanBehaviors: [behavior], awemeFanTimeScope: behavior === 1 ? 1 : 3 }));
    const bads = [
        (a) => { delete a.awemeFanTimeScope; }, (a) => { delete a.awemeFanAccounts; },
        (a) => { a.awemeFanCategories = []; a.awemeFanAccounts = []; },
        (a) => { a.awemeFanCategories = Array.from({ length: 30 }, (_, i) => i + 1); }, // 30 + 1 account
        (a) => { a.awemeFanBehaviors = []; }, (a) => { a.awemeFanBehaviors = [0]; }, (a) => { a.awemeFanBehaviors = [35]; }, (a) => { a.awemeFanBehaviors = [2, 2]; },
        (a) => { a.awemeFanTimeScope = 15; }, (a) => { a.awemeFanTimeScope = '1'; }, (a) => { a.awemeFanTimeScope = 0; },
        (a) => { a.awemeFanBehaviors = [1]; a.awemeFanTimeScope = 2; },
    ];
    for (const edit of bads) { const a = fans(); edit(a); throwsUsage(() => audienceSpec(spec(a))); }
    audienceSpec(spec({ ...fans(), awemeFanCategories: Array.from({ length: 29 }, (_, i) => i + 1) }));
});

test('extras: system crowd flags and ecomGuestType', () => {
    const crowd = (extra) => ({ ...basic(), customCrowdEnabled: 1, retargetingTags: [], retargetingTagsExclude: [], ...extra });
    audienceSpec(spec(crowd({ filterAwemeFansCount: 1000 })));
    audienceSpec(spec(crowd({ filterAwemeAbnormalActive: 1 })));
    audienceSpec(spec(crowd({ ownAwemeNumber: T.own, filterOwnAwemeFansVTwo: 1 })));
    audienceSpec(spec(crowd({ retargetingTags: [T.tagIn], retargetingTagsExclude: [T.tagOut], filterAwemeFansCount: 1000 })));
    throwsUsage(() => audienceSpec(spec(crowd({}))), /selected crowd/); // enabled with nothing chosen
    for (const bad of [{ filterAwemeFansCount: 999 }, { filterAwemeFansCount: '1000' }, { filterAwemeAbnormalActive: 2 }, { filterAwemeAbnormalActive: true },
        { ownAwemeNumber: T.own }, { filterOwnAwemeFansVTwo: 1 }, { ownAwemeNumber: T.own, filterOwnAwemeFansVTwo: 2 }, { ownAwemeNumber: '007', filterOwnAwemeFansVTwo: 1 }]) {
        throwsUsage(() => audienceSpec(spec(crowd(bad))));
    }
    throwsUsage(() => audienceSpec(spec({ ...basic(), filterAwemeFansCount: 1000 })), /customCrowdEnabled/); // flags belong to the enabled section
    assert.equal(crowdSystemCount({ filterAwemeFansCount: 1000, ownAwemeNumber: T.own }), 2);
    audienceSpec(spec({ ...basic(), ecomGuestType: 0 })); audienceSpec(spec({ ...basic(), ecomGuestType: 1 }));
    for (const bad of [2, '1', -1, null, true]) throwsUsage(() => audienceSpec(spec({ ...basic(), ecomGuestType: bad })), /ecomGuestType/);
});

test('basic specs keep their meaning: what an earlier round refused is still refused', () => {
    throwsUsage(() => audienceSpec(spec({ ...basic(), gender: 0 })));
    throwsUsage(() => audienceSpec(spec({ ...basic(), city: ['310000'] })));
    throwsUsage(() => audienceSpec(spec({ ...basic(), autoExtendEnabled: 1 })));
    throwsUsage(() => audienceSpec(spec({ ...basic(), age: [3, 3] })));
    throwsUsage(() => audienceSpec(spec({ ...basic(), retargetingTags: [T.tagIn] })));
    throwsUsage(() => audienceSpec(spec({ ...basic(), unknownTargeting: 1 })));
    throwsUsage(() => audienceSpec({ ...spec(basic()), advertiserId: T.own }));
    throwsUsage(() => audienceSpec(spec({ ...basic(), qcLimitedRegion: 3 })));
    throwsUsage(() => audienceSpec(spec({ audienceType: 0, district: 'select', locationType: 4, city: CITIES, cityDivide: 1, areaReverse: false, qcLimitedRegion: 1, autoExtendEnabled: 0 })));
    throwsUsage(() => audienceSpec(spec({ audienceType: 0, district: 'select', locationType: 2, city: CITIES, cityDivide: 0, areaReverse: false, qcLimitedRegion: 1, autoExtendEnabled: 0 })), /qcLimitedRegion/);
    audienceSpec(spec({ audienceType: 0, district: 'select', locationType: 4, city: CITIES, cityDivide: 0, areaReverse: false, qcLimitedRegion: 1, autoExtendEnabled: 0 }));
});

test('normalizeAudience: each read-side change carries its evidence grade, and requested input is mirrored without notes', () => {
    const read = { audienceType: 2, gender: '2', district: 'all', locationType: 0, autoExtendEnabled: 0, cityDivide: undefined };
    const notes = new Set();
    const n = normalizeAudience(read, { side: 'read', notes });
    assert.deepEqual(n.gender, 2);
    assert.ok(!('locationType' in n));
    assert.deepEqual([...notes].sort(), ['A: district all states locationType 0', 'A: gender returned as text']);
    const quiet = new Set();
    normalizeAudience({ audienceType: 0, gender: '1', district: 'all' }, { side: 'requested', notes: quiet });
    assert.equal(quiet.size, 0);
});

test('compareAudience: the live representations match, the page-reader ones match and say so, everything else is a difference', () => {
    const requested = { audienceType: 0, district: 'all', qcLimitedRegion: 1, gender: 2, age: [3, 4], autoExtendEnabled: 0 };
    const live = { gender: '2', age: [4, 3], district: 'all', locationType: 0, autoExtendEnabled: 0, audienceType: 2 };
    const same = compareAudience(live, requested);
    assert.equal(same.equal, true);
    assert.deepEqual(same.differences, []);
    assert.ok(same.normalizations.every((x) => x.startsWith('A:')), 'only live-seen representations were needed');

    const wire = { ...requested, smartInterestAction: 0, actionScene: [0, 2, 3], actionDays: 30, actionCategories: [1], actionWords: [2], interestCategories: [3], interestWords: [4],
        awemeFanCategories: [5], awemeFanAccounts: [6], awemeFanBehaviors: [3, 2], awemeFanTimeScope: 2, customCrowdEnabled: 1, filterAwemeFansCount: 1000,
        filterAwemeAbnormalActive: 1, retargetingTags: ['7'], retargetingTagsExclude: ['8'] };
    const readish = { ...live, smartInterestAction: '0', actionScene: ['0', '3', '2'], actionDays: '30', actionCategories: [1], actionWords: [2], interestCategories: [3], interestWords: [4],
        awemeFanCategories: [5], awemeFanAccounts: [6], awemeFanBehaviors: [2, 3], awemeFanTimeScope: 30, customCrowdEnabled: 1, filterAwemeFansCount: '1000',
        filterAwemeAbnormalActive: true, retargetingTags: ['7'], retargetingTagsExclude: ['8'] };
    const page = compareAudience(readish, wire);
    assert.deepEqual(page.differences, []);
    assert.ok(page.normalizations.some((x) => x.startsWith('B:')) && page.normalizations.some((x) => x.startsWith('A:')));

    const differs = (patch) => compareAudience({ ...readish, ...patch }, wire);
    for (const patch of [{ actionDays: '31' }, { actionScene: [0, 2] }, { actionCategories: ['1'] }, { awemeFanTimeScope: 60 }, { awemeFanTimeScope: 2, awemeFanBehaviors: [2] },
        { filterAwemeFansCount: '999' }, { filterAwemeAbnormalActive: 2 }, { retargetingTags: ['8'], retargetingTagsExclude: ['7'] }, { unknownDefault: 1 }, { gender: '1' }, { age: [3] }]) {
        const r = differs(patch);
        assert.equal(r.equal, false, JSON.stringify(patch));
        assert.ok(r.differences.length >= 1);
    }
    // a key the request never set is a difference too, whatever it is called
    assert.deepEqual(compareAudience({ ...live, ecomGuestType: 0 }, requested).differences.map((d) => d.field), ['ecomGuestType']);
    // a requested key the server did not keep
    assert.deepEqual(compareAudience({ ...live }, { ...requested, ecomGuestType: 1 }).differences.map((d) => d.field), ['ecomGuestType']);
});

test('the page ignores auto-extend targets while the switch is off; the comparison does too, and only then', () => {
    const requested = { audienceType: 0, district: 'all', qcLimitedRegion: 1, autoExtendEnabled: 0 };
    assert.equal(compareAudience({ audienceType: 2, district: 'all', autoExtendEnabled: 0, autoExtendTargets: ['region'] }, requested).equal, true);
    const on = { ...requested, autoExtendEnabled: 1, autoExtendTargets: ['age', 'region'] };
    assert.equal(compareAudience({ audienceType: 2, district: 'all', autoExtendEnabled: 1, autoExtendTargets: ['region', 'age'] }, on).equal, true);
    assert.equal(compareAudience({ audienceType: 2, district: 'all', autoExtendEnabled: 1, autoExtendTargets: ['region'] }, on).equal, false);
});

test('regional read-back: an absent cityDivide reads 0 and an absent areaReverse reads false (the page\'s own defaults); anything else differs', () => {
    const requested = { audienceType: 0, district: 'select', locationType: 4, city: CITIES, cityDivide: 0, areaReverse: false, qcLimitedRegion: 1, autoExtendEnabled: 0 };
    const read = { audienceType: 2, district: 'select', locationType: 4, city: [...CITIES].reverse(), qcLimitedRegion: 1, autoExtendEnabled: 0 };
    const r = compareAudience(read, requested);
    assert.equal(r.equal, true);
    assert.ok(r.normalizations.some((x) => /cityDivide absent/.test(x)) && r.normalizations.some((x) => /areaReverse absent/.test(x)));
    assert.equal(compareAudience({ ...read, cityDivide: '0' }, requested).equal, true);
    assert.equal(compareAudience({ ...read, cityDivide: 1 }, requested).equal, false);
    assert.equal(compareAudience({ ...read, areaReverse: true }, requested).equal, false);
    assert.equal(compareAudience({ ...read, city: [CITIES[0]] }, requested).equal, false);
});

test('formFromAudience -> audienceFromForm: the page\'s own round trip gives the same wire back, from a stored package as well', async () => {
    const wire = await audienceFromForm(fullForm(), ioFull);
    const again = await audienceFromForm(formFromAudience(wire), { reverseDistricts: async (c) => c, ownAwemeNumber: T.own });
    assert.deepEqual(again, wire);
    // the reversed area stays the wire list
    const f = fullForm(); f.audience.area.areaReverse = true;
    const reversed = await audienceFromForm(f, ioFull);
    const model = formFromAudience(reversed);
    assert.deepEqual(model.audience.area.cityAll, REVERSED); assert.equal(model.audience.area.areaReverse, true);
    assert.deepEqual(await audienceFromForm(model, { reverseDistricts: async (c) => c, ownAwemeNumber: T.own }), reversed);
    // a stored package in the server's representation (text gender, locationType 0, no qcLimitedRegion, audienceType 2)
    const stored = { gender: '2', age: [3, 4], district: 'all', locationType: 0, autoExtendEnabled: 0, audienceType: 2 };
    const copy = await audienceFromForm(formFromAudience(stored));
    assert.deepEqual(copy, { audienceType: 2, district: 'all', qcLimitedRegion: 1, gender: 2, age: [3, 4], name: '', desc: '', autoExtendEnabled: 0 });
    const { name: _n, desc: _d, ...copiedAudience } = copy;
    assert.equal(compareAudience(stored, copiedAudience).equal, true, 'a copy made the page\'s way reads back as the source');
    // formFromAudience keeps what the page would silently drop: a tag the dictionary does not list
    const withTags = { ...stored, customCrowdEnabled: 1, retargetingTags: [T.tagIn], retargetingTagsExclude: [T.tagOut] };
    const copied = await audienceFromForm(formFromAudience(withTags));
    assert.deepEqual([copied.retargetingTags, copied.retargetingTagsExclude], [[T.tagIn], [T.tagOut]]);
});

test('validateExtras alone: an audience without the added groups passes untouched', () => {
    validateExtras(basic());
    validateExtras({ ...basic(), smartInterestAction: 1 });
});

// ---------------------------------------------------------------------------------------------------------------------
// the fix round after the independent reviews: evidence by value, the description's emoji rule, regionDiffInfo, the author-fan window

/** The one spec that real writes carried and read back (2026-09-30, standalone basic packages; the committed example's values). */
const liveBasic = () => ({ audienceType: 0, district: 'all', qcLimitedRegion: 1, gender: 2, age: [3, 4], autoExtendEnabled: 0 });
const regional = (over = {}) => ({ audienceType: 0, district: 'county', locationType: 4, city: ['110101'], cityDivide: 0, areaReverse: false, qcLimitedRegion: 2, gender: 1, age: [3], autoExtendEnabled: 1, autoExtendTargets: ['region'], ...over });

test('fieldEvidence is judged by key AND value: a key counts as live-verified only with a value a real write carried and had read back', () => {
    const live = audienceFieldEvidence(liveBasic());
    assert.deepEqual(live.liveVerified, ['audienceType', 'district', 'qcLimitedRegion', 'gender', 'age', 'autoExtendEnabled']);
    assert.deepEqual(live.pageCodeOnly, []);
    assert.equal(live.warnings, undefined);
    // the regional / smart-extension branches reuse key NAMES of the verified set with values nobody ran: they are page-code only
    const r = audienceFieldEvidence(regional());
    assert.deepEqual(r.liveVerified, ['audienceType', 'gender', 'age'], 'gender 1 and age [3] are values the live runs used; district county, qcLimitedRegion 2 and autoExtendEnabled 1 are not');
    for (const k of ['district', 'qcLimitedRegion', 'autoExtendEnabled', 'locationType', 'city', 'cityDivide', 'areaReverse', 'autoExtendTargets']) assert.ok(r.pageCodeOnly.includes(k), k);
    // one value at a time off the verified spec
    const only = (over, key, verified) => {
        const e = audienceFieldEvidence({ ...liveBasic(), ...over });
        assert.equal(e.liveVerified.includes(key), verified, `${key} = ${JSON.stringify(over[key])}`);
        assert.equal(e.pageCodeOnly.includes(key), !verified, `${key} = ${JSON.stringify(over[key])}`);
    };
    only({ audienceType: 2 }, 'audienceType', false); only({ audienceType: 0 }, 'audienceType', true);
    only({ qcLimitedRegion: 2 }, 'qcLimitedRegion', false);
    only({ gender: 1 }, 'gender', true); only({ gender: 2 }, 'gender', true);
    only({ age: [2] }, 'age', false); only({ age: [3] }, 'age', true); only({ age: [4, 3] }, 'age', true); only({ age: [3, 4, 6] }, 'age', false); only({ age: [5, 6] }, 'age', false);
    only({ autoExtendEnabled: 1, autoExtendTargets: ['age'] }, 'autoExtendEnabled', false);
    // qcLimitedRegion 1 was verified only WITH district all (the server then leaves it out)
    const selectOne = audienceFieldEvidence({ audienceType: 0, district: 'select', locationType: 4, city: ['310000'], cityDivide: 0, areaReverse: false, qcLimitedRegion: 1, autoExtendEnabled: 0 });
    assert.ok(selectOne.pageCodeOnly.includes('qcLimitedRegion') && selectOne.pageCodeOnly.includes('district'));
    assert.match(selectOne.note, /never answered/);
    // the note names the values, so a reader sees what "live-verified" covers
    assert.match(live.note, /audienceType 0/); assert.match(live.note, /district all/); assert.match(live.note, /autoExtendEnabled 0/);
    assert.ok(Object.isFrozen(EXTRA_AUDIENCE_FIELDS), 'the set of added keys is unchanged');
});

test('the top-level evidence follows the spec: live-verified only for a spec made of live-verified values; a copy is never live-verified; nothing is ever upgraded', () => {
    const base = { grade: 'A+B', nativeWriteCaptured: true, liveWriteVerified: true, source: 'docs/QIANCHUAN-TOOLS.md', scope: 'the historical scope' };
    assert.deepEqual(audienceWriteEvidence(base, liveBasic()), base, 'the spec of the live runs keeps the evidence it had, byte for byte');
    for (const [label, audience] of [['regional', regional()], ['qcLimitedRegion 2', { ...liveBasic(), qcLimitedRegion: 2 }], ['smart extension', { ...liveBasic(), autoExtendEnabled: 1, autoExtendTargets: ['age'] }],
        ['another age code', { ...liveBasic(), age: [2] }], ['an added group', { ...liveBasic(), ecomGuestType: 1 }], ['audienceType 2', { ...liveBasic(), audienceType: 2 }]]) {
        const e = audienceWriteEvidence(base, audience);
        assert.equal(e.grade, 'B', label); assert.equal(e.liveWriteVerified, false, label); assert.equal(e.nativeWriteCaptured, false, label);
        assert.match(e.scope, /pageCodeOnly/, label); assert.match(e.scope, /never answered|grade B/, label); assert.equal(e.source, base.source, label);
    }
    for (const audience of [liveBasic(), regional()]) {
        const copy = audienceWriteEvidence(base, audience, { copy: true });
        assert.deepEqual([copy.grade, copy.nativeWriteCaptured, copy.liveWriteVerified], ['B', false, false]);
        assert.match(copy.scope, /copy/); assert.match(copy.scope, /refused it/);
    }
    const legacy = { grade: 'B', nativeWriteCaptured: false, liveWriteVerified: false, source: 'docs/QIANCHUAN-TOOLS.md' };
    assert.deepEqual(audienceWriteEvidence(legacy, liveBasic()), legacy); assert.deepEqual(audienceWriteEvidence(legacy, regional()), legacy);
    assert.deepEqual(audienceWriteEvidence(legacy, liveBasic(), { copy: true }), legacy);
});

test('the description is refused when it holds an emoji, as the name is (the page: 不支持输入 emoji 字符); ordinary text with digits and symbols stays', () => {
    const named = (name, desc) => spec(basic(), { name, desc });
    for (const desc of ['hello \u{1F600}', '\u{1F600}', 'flag \u{1F1E8}\u{1F1F3}', 'keycap 1️⃣', 'heart ❤️', 'family \u{1F468}‍\u{1F469}‍\u{1F467}', 'sun ☀️']) {
        throwsUsage(() => audienceSpec(named('n', desc)), /desc/, JSON.stringify(desc));
    }
    for (const name of ['n\u{1F600}', 'keycap 1️⃣', 'flag \u{1F1E8}\u{1F1F3}']) throwsUsage(() => audienceSpec(named(name, 'd')), /name/, JSON.stringify(name));
    audienceSpec(named('n', 'plain text, digits 123, # and * signs, a-b (c); 中文，标点。'));
    audienceSpec(named('n', ''));
    // the limit of 50 by the page's count is still checked first, and the message names the option when it is an option
    throwsUsage(() => audienceSpec(named('n', 'y'.repeat(101))), /desc/);
});

test('a server-added, read-only regionDiffInfo on a stored package is not a difference (the page reads it for a tip and sends it nowhere), and the result says so; anything else stays one', () => {
    const requested = { audienceType: 0, district: 'select', locationType: 4, city: CITIES, cityDivide: 0, areaReverse: false, qcLimitedRegion: 1, autoExtendEnabled: 0 };
    const read = { audienceType: 2, district: 'select', locationType: 4, city: CITIES, cityDivide: 0, areaReverse: false, qcLimitedRegion: 1, autoExtendEnabled: 0 };
    assert.equal(compareAudience(read, requested).equal, true, 'the fixture itself is equal');
    for (const tip of [{ hasDiffToLatestVer: true }, { hasDiffToLatestVer: false }, {}, null]) {
        const r = compareAudience({ ...read, regionDiffInfo: tip }, requested);
        assert.equal(r.equal, true, JSON.stringify(tip)); assert.deepEqual(r.differences, []);
        assert.ok(r.normalizations.some((x) => /^B: regionDiffInfo/.test(x)), 'the note carries its evidence grade');
    }
    // an unknown representation of it is not waved through
    for (const tip of ['yes', 1, true, [], { hasDiffToLatestVer: 'yes' }, { hasDiffToLatestVer: 1 }]) {
        const r = compareAudience({ ...read, regionDiffInfo: tip }, requested);
        assert.equal(r.equal, false, JSON.stringify(tip)); assert.deepEqual(r.differences.map((d) => d.field), ['regionDiffInfo']);
    }
    // read side only: a request that carries it is a difference, and a spec cannot carry it at all
    assert.equal(compareAudience(read, { ...requested, regionDiffInfo: { hasDiffToLatestVer: true } }).equal, false);
    throwsUsage(() => audienceSpec(spec({ ...requested, regionDiffInfo: {} })), /unsupported field/);
    assert.deepEqual(normalizeAudience({ ...read, regionDiffInfo: { hasDiffToLatestVer: true } }, { side: 'requested' }).regionDiffInfo, { hasDiffToLatestVer: true }, 'mirroring our own input never drops anything');
});

test('author fans: behaviours and time scope are not cross-checked (the page\'s behaviour picker is not among the saved scripts), so a pair whose codes belong to another window is flagged in fieldEvidence and never refused', () => {
    const fans = (awemeFanBehaviors, awemeFanTimeScope) => ({ ...basic(), awemeFanCategories: [N.fanCat], awemeFanAccounts: [], awemeFanBehaviors, awemeFanTimeScope });
    for (const [b, t] of [[[1], 1], [[2, 3], 1], [[1, 2], 1], [[13, 14], 2], [[1, 13], 2], [[24, 34], 3], [[12], 1], [[23], 2], [[34], 3]]) {
        assert.equal(audienceFieldEvidence(fans(b, t)).warnings, undefined, `${b} with scope ${t} is a consistent pair`);
    }
    for (const [b, t, re] of [[[2, 3], 2, /15-day/], [[24, 34], 1, /60-day/], [[2, 13], 2, /15-day/], [[13], 3, /30-day/], [[12, 23], 1, /30-day/], [[1, 34], 2, /60-day/]]) {
        const w = audienceFieldEvidence(fans(b, t)).warnings;
        assert.equal(w?.length, 1, `${b} with scope ${t}`); assert.match(w[0], re); assert.match(w[0], /awemeFanTimeScope/); assert.match(w[0], /not (?:known|checked)/i);
        audienceSpec(spec(fans(b, t))); // flagged, not refused
    }
    assert.equal(audienceFieldEvidence(basic()).warnings, undefined);
});
