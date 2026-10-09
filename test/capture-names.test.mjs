import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import * as tool from '../tools/capture-names.mjs';
import { RUN0_ARGV, canaryRegistry, deepBody, plantExtras, privateFile, realRun0, scratchDir } from './capture-names-fixture.mjs';

// tools/capture-names.mjs is W0-1 (the minimal version) of docs/EVIDENCE-CAMPAIGN.md section 7: the reader of a capture result file that prints names and shapes and no value. These tests are offline: no browser,
// no platform, no file of the operator. Every file is made up here; every value in them is a made-up string, and the ones that matter are CANARIES (test/capture-names-fixture.mjs): unique, obviously fake strings
// planted in every slot where a real file would hold something that must not be printed. What was NOT done: the tool has never read a real capture file.
const ROOT = path.resolve(import.meta.dirname, '..');
const TOOL = path.join(ROOT, 'tools/capture-names.mjs');
const HERMETIC = path.join(ROOT, 'test/hermetic.mjs');
const DIR = scratchDir();
let seq = 0;
const put = (content, mode = 0o600) => privateFile(DIR, `r${(seq += 1)}.json`, content, mode);

/** The smallest object the tool takes for a capture result of a --block-writes run (the writer's own keys, nothing in them). */
const minimal = () => ({
    site: 'fxg', seconds: 5, filter: null, requests: 0, endpoints: [], blocked: [], blockedRaw: [], notBlocked: [],
    blockWrites: {
        armAfterSeconds: 1, armed: true, complete: true, notCovered: [], bypassServiceWorker: false, interceptedWrites: 0, notFailed: [], connectionLost: false, autoAttach: { on: true }, attached: [],
        uncovered: [], beforeArming: [], escaped: [], servedByServiceWorker: [], afterWindow: [], websocketFrames: [], note: 'n',
    },
});

/** Run main() with collectors for the two streams. */
function run(argv, deps = {}) {
    const out = [];
    const err = [];
    const code = tool.main(argv, { stdout: { write: (s) => out.push(String(s)) }, stderr: { write: (s) => err.push(String(s)) }, ...deps });
    return { code, out: out.join(''), err: err.join('') };
}

let cachedRun0;
/** The real run-0 result (written by the real writer against the model of Chrome), computed once for the file; callers take a copy. */
const run0 = async () => { cachedRun0 ??= await realRun0(); return { ...cachedRun0, result: structuredClone(cachedRun0.result) }; };

// ---- masking: the one way a name from the file reaches an output

test('maskName: ordinary names pass through unchanged', () => {
    for (const n of ['send-self-customer-award', 'x-csrftoken', 'batch_get_activity_hit_info', 'ids[]', 'aavid', 'a_bogus', 'Content-Type', 'v1', 'index.html', 'ns:key', 'planId', 'check_adv_pop_up', 'getSecsdkCsrfToken', 'getAccountRiskDefense']) {
        assert.equal(tool.maskName(n), n, n);
    }
});

// The names of endpoints the repository itself calls (src/commands, reference/): the first version hid 110 of the 959 words of 12 or more characters in the repository's own path and name lists — among them
// the endpoint run 0 reads on its first page — because it took every long word, however it was spelled, for a token. A name is what this tool is for.
const REAL_ENDPOINT_NAMES = [
    'getInActiveCrowdOnAudiencePackage', 'BatchDeleteInefficientPlan', 'updateExclusivePlanAuthorStatus', 'getSelectionSquareDataOverview', 'batchEditStrategyCosRatio', 'BatchCreateAutoAwemeOrders',
    'GetAutoAwemeGuideRecommendProducts', 'batchUpdateAdDailyDeliverySeconds', 'getLiveRoomMainStatForLiveReview', 'getLogisticsDiagnosisSmartAnalysisResult', 'QueryCommissionKeyProducts', 'getSummaryForTrialDelivery',
    'getBindAwemeUsersByDateTime', 'getUserConfAndDataSetByFrameId', 'getBrandPromotionTaskStatus', 'batchGetUserConfAndDataSet', 'updateXdPromotionsCosRatio', 'getRoomListByAwemeUserId', 'getFrontPageOperatingData',
    'EnableAigcCreativeCreateOrderForUniPromProduct', 'MaterialTypeValueChangeByAwemeInfoForUniPromLive', 'OrderNameAutoGenTransformerForOverallShop',
    // with a version digit in them (one or two digits, never three in a row): identifiers, not tokens
    'ListRoi2ProductNotDeleted', 'getForbidRoi1AdInfo', 'getBizUserListv2', 'BatchAdUpdateRoi2GoalPayToPure', 'AdUpdateRoi2Goal', 'isRoi2GroupCreated', 'NewCustomerOverallShopRoi2Creation', 'DeliveryPackage7Day',
    'Roi2GoalCreateOrderForUniPromShop', 'roi2GoalOperation', 'encodeSignatureForMd5',
    // with a version suffix of a capital V and one or two digits (the checker of the fixed tools found them hidden as <id>)
    'getSubScoreMetricsV10', 'getDiagnosisInfoV5', 'getProductListV2', 'auditSuggestionV3',
    // snake_case and kebab-case with digits, and one that mixes the two
    'unsatisfied_cmnt_cate1_convcmnt_cnt', 'is_alliance_menu_v2', 'sale_d30_low_settle', 'core_data_scale_refund_v2', 'exclusive-plan-form2-input', 'total_prepay_and_pay_settle_roi2_1h', 'all_submit_recordLatest30_cnt',
];

test('maskName: the endpoint and field names of the repository\'s own sources are printed as they are — long camelCase words, words with a version digit, snake_case and kebab-case with digits', () => {
    for (const n of REAL_ENDPOINT_NAMES) {
        assert.ok(n.length <= tool.NAME_CAP, `${n} is within the cap of a name`);
        assert.equal(tool.maskName(n), n, n);
        assert.equal(tool.maskPath(`/ad/api/${n}`), `/ad/api/${n}`, n);
    }
    assert.equal(tool.maskPath('/ad/api/creation/agw/targetPkg/getInActiveCrowdOnAudiencePackage'), '/ad/api/creation/agw/targetPkg/getInActiveCrowdOnAudiencePackage', 'the name on the first page of run 0');
});

test('maskName: a word of letters only is a name, however long (up to the cap of a name); a word with a digit in it is a token from 16 characters on unless it is built like an identifier with at most two digits and a capital', () => {
    assert.equal(tool.maskName('ZXCVBNMASDFGHJKLQWERTYUIOPzxcvbn'), 'ZXCVBNMASDFGHJKLQWERTYUIOPzxcvbn', 'letters only: a name');
    assert.equal(tool.maskName('x'.repeat(tool.NAME_CAP)), 'x'.repeat(tool.NAME_CAP));
    assert.equal(tool.maskName('ZXCVBNMASDFGHJKLQWERTYUIOPzxcvb9'), '<id>', 'the same word with one digit and capitals side by side is not built like an identifier');
    assert.equal(tool.maskName('k3j9x2m7q1p8z4w6'), '<id>', 'a base36 token');
    assert.equal(tool.maskName('getbizuserlistv2batchx'), '<id>', 'one digit but no capital: not a camelCase name');
    assert.equal(tool.maskName('ListRoi2ProductNotDeleted'), 'ListRoi2ProductNotDeleted', 'one digit, camelCase');
    assert.equal(tool.maskName('ListRoi2ProductNot9Deleted'), 'ListRoi2ProductNot9Deleted', 'two digits, camelCase');
    assert.equal(tool.maskName('ListRoi2ProductNot9Deleted7'), '<id>', 'three digits');
    assert.equal(tool.maskName('ListRoi234ProductNotDeleted'), '<id>', 'three digits in a row');
    assert.equal(tool.maskName('ListR2ProductNotDeleted'), '<id>', 'a capital followed by a digit');
    assert.equal(tool.maskName('getUserIDWithRoi2Info'), '<id>', 'an acronym: two capitals side by side');
    assert.equal(tool.maskName('totalPrepayAndPaySettleRoi21H'), '<id>', 'ends in a capital');
    assert.equal(tool.maskName('2ListRoi2ProductNotDeleted'), '<id>', 'begins with a digit');
    assert.equal(tool.maskName('3b1f09d2c7a84e6f95d0a1b2c3d4e5f6'), '<id>', 'a hex digest');
    assert.equal(tool.maskName('0123456789abcdef0123456789abcdef'), '<id>');
    assert.equal(tool.maskName('ListRoi2ProdNtD'), 'ListRoi2ProdNtD', 'a short word (15) with a digit is a name whatever it looks like');
    assert.equal(tool.maskName('ListRoi2ProductNotD'), '<id>', 'the same at 19, ending in a capital');
    assert.equal(tool.maskName('Ab3Dk9Qw2Er5Ty7U'), '<id>', '16 characters, digits and capitals mixed');
    assert.equal(tool.maskName('Ab3Dk9Qw2Er5Ty7'), 'Ab3Dk9Qw2Er5Ty7', '15');
});

test('maskName: a token cut into short words by - or _ is judged by its letters and digits all together — capitals and small letters and a digit, 16 or more, not built like an identifier; names of small letters only (snake_case, kebab-case) are left alone', () => {
    assert.equal(tool.maskName('aB3-dE5_gH7jK9mN1pQ3rS5'), '<id>', 'the longest word has 15 characters; together there are 20');
    assert.equal(tool.maskName('Zx9-Ab3dE5gH7jK9mN1pQ3rS5-q'), '<id>');
    assert.equal(tool.maskName('cdn-Ab3dE5gH7jK9mN1pQ3rS5.example.test', 'host'), '<id>', 'a host with such a label');
    assert.equal(tool.maskName('aB3-dE5_gH7jK9'), 'aB3-dE5_gH7jK9', 'together 11: too short to say');
    assert.equal(tool.maskName('aB3-dE5_gH7jK9mN1p'), '<id>', 'together 16: the limit');
    assert.equal(tool.maskName('aB3-dE5_gH7jK9mN1'), 'aB3-dE5_gH7jK9mN1', 'together 15: one short of it');
    assert.equal(tool.maskName('all_submit.recordLatest30_cnt'), 'all_submit.recordLatest30_cnt', 'the dots are not letters or digits: the rest is built like an identifier');
    assert.equal(tool.maskName('aB-dE_gH-jK_mN-pQ_rS-tU'), 'aB-dE_gH-jK_mN-pQ_rS-tU', 'no digit: letters only');
    assert.equal(tool.maskName('x-ab3-de5_gh7jk9mn1pq3rs5'), 'x-ab3-de5_gh7jk9mn1pq3rs5', 'small letters and digits only (a snake_case name with numbers in it)');
    assert.equal(tool.maskName('X-Tt-Logid-V2-Header-Name'), '<id>', 'a known false alarm: a Title-Case header with a digit is not built like an identifier');
    assert.equal(tool.maskName('all_submit_recordLatest30_cnt'), 'all_submit_recordLatest30_cnt', 'snake_case with a camelCase part and two digits: built like an identifier');
    assert.equal(tool.maskName('Content-Type'), 'Content-Type');
    // the separator must be - or _ : a dot does not count (a host or a dotted path has labels of its own)
    assert.equal(tool.maskName('aB3.dE5.gH7jK9mN1pQ3rS5'), 'aB3.dE5.gH7jK9mN1pQ3rS5');
});

test('maskName: of random tokens (a seeded generator) that get into a name, the share that is printed stays small — measured for the alphabets that tokens come in; the real names above are not among the hidden', (t) => {
    let seed = 20261008;
    const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
    const alphabets = {
        base62: 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789',
        base36: 'abcdefghijklmnopqrstuvwxyz0123456789',
        'lower hex': '0123456789abcdef',
        'upper hex': '0123456789ABCDEF',
        base64url: 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_',
    };
    // the largest share (percent) of 4000 tokens of that length that may be printed: about twice what was measured with 20000 (docs/VALIDATION.md section 26)
    const allowed = {
        base62: { 24: 3, 32: 1, 40: 0.5 }, base36: { 24: 1.5, 32: 0.5, 40: 0.3 }, 'lower hex': { 24: 0.2, 32: 0.2, 40: 0.2 }, 'upper hex': { 24: 0.2, 32: 0.2, 40: 0.2 }, base64url: { 24: 5, 32: 2, 40: 1 },
    };
    const report = [];
    for (const [name, alphabet] of Object.entries(alphabets)) {
        for (const length of [24, 32, 40]) {
            let printed = 0;
            for (let i = 0; i < 4000; i += 1) {
                const token = Array.from({ length }, () => alphabet[Math.floor(random() * alphabet.length)]).join('');
                if (tool.maskName(token) === token) printed += 1;
            }
            const share = (100 * printed) / 4000;
            report.push(`${name} ${length}: ${share.toFixed(2)}%`);
            assert.ok(share <= allowed[name][length], `${name} of ${length} characters: ${share}% printed (allowed ${allowed[name][length]}%)`);
        }
    }
    t.diagnostic(`random tokens printed as they are: ${report.join(', ')}`);
});

test('maskName: a run of six or more digits becomes <digits>; five stay; a name with eight or more digits in all has every run of digits in it masked, so that an id split by separators is not shown in pieces', () => {
    assert.equal(tool.maskName('12345'), '12345');
    assert.equal(tool.maskName('123456'), '<digits>');
    assert.equal(tool.maskName('plan_1234567'), 'plan_<digits>');
    assert.equal(tool.maskName('6100000000000777'), '<digits>');
    assert.equal(tool.maskName('a123456b'), 'a<digits>b');
    assert.equal(tool.maskName('v1.2.3'), 'v1.2.3');
    assert.equal(tool.maskName('12.34.56'), '12.34.56', 'six digits in short runs: a version, a name');
    assert.equal(tool.maskName('127.0.0.1'), '127.0.0.1');
    assert.equal(tool.maskName('123-456-789'), '<d>-<d>-<d>');
    assert.equal(tool.maskName('4455_6677'), '<d>_<d>');
    assert.equal(tool.maskName('1_2_3_4_5_6_7_8'), '<d>_<d>_<d>_<d>_<d>_<d>_<d>_<d>');
    assert.equal(tool.maskName('1_2_3_4_5_6_7'), '1_2_3_4_5_6_7', 'seven are not enough');
    assert.equal(tool.maskName('2026-10-08'), '<d>-<d>-<d>');
    assert.equal(tool.maskName('item_12345_67890_x'), 'item_<d>_<d>_x');
    assert.equal(tool.maskName('plan_1234567_89'), 'plan_<digits>_89', 'what the long run took is not counted again');
    assert.equal(tool.maskName('x1y2z3w4v5u6'), 'x1y2z3w4v5u6');
});

test('maskName: a long hex-like or mixed letters-and-digits word becomes <id>; the boundaries', () => {
    assert.equal(tool.maskName('0123456789abcdef0123456789abcdef'), '<id>');
    assert.equal(tool.maskName('abcdefghijklmnopqrstuvwxyzabcde'), 'abcdefghijklmnopqrstuvwxyzabcde', '31 lower-case letters are a word');
    assert.equal(tool.maskName('abcdefghijklmnopqrstuvwxyzabcdef'), 'abcdefghijklmnopqrstuvwxyzabcdef', '32 are a word too: letters only is a name (the first version took it for a token)');
    assert.equal(tool.maskName('Ab3Dk9Qw2Er5Ty7U'), '<id>', '16 letters and digits mixed');
    assert.equal(tool.maskName('Ab3Dk9Qw2Er5Ty7'), 'Ab3Dk9Qw2Er5Ty7', '15 are not');
    assert.equal(tool.maskName('deadbeefcafe'), '<id>', '12 hex characters');
    assert.equal(tool.maskName('123456789012'), '<digits>', 'twelve digits are digits, not a token');
    assert.equal(tool.maskName('deadbeefcaf'), 'deadbeefcaf', '11 are not');
    assert.equal(tool.maskName('DEADBEEF1234'), '<id>', '12 hex characters in capitals, with digits');
    assert.equal(tool.maskName('DEADBEEFCAF'), 'DEADBEEFCAF', '11 are not');
    assert.equal(tool.maskName('123e4567-e89b-12d3-a456-426614174000'), '<id>', 'a UUID is one id, not five words');
    assert.equal(tool.maskPath('/api/item/123E4567-E89B-12D3-A456-426614174000/detail'), '/api/item/<id>/detail', 'also in capitals, as a segment of a path');
    assert.equal(tool.maskName('getAccountRiskDefenseInfo'), 'getAccountRiskDefenseInfo', '25 characters with four capitals and no digit: a name');
    assert.equal(tool.maskName('X-ZXCVBNMASDFGHJKLQWERTYUIOP9ZXCVBN'), 'X-<id>', 'a word of a name is judged by itself (no small letters in the name: it is not one cut token)');
    assert.equal(tool.maskName('x-ZXCVBNMASDFGHJKLQWERTYUIOPzxcv9'), '<id>', 'with small letters as well the whole name is judged first, and is one token cut by a dash');
    assert.equal(tool.maskName('x-ZXCVBNMASDFGHJKLQWERTYUIOPzxcvbn'), 'x-ZXCVBNMASDFGHJKLQWERTYUIOPzxcvbn');
});

test('maskName: a character outside the alphabet, or a name over the cap, is replaced by a placeholder that says only the kind of name and how many characters', () => {
    for (const [name, n] of [['a b', 3], ['k=v', 3], ['键', 1], ['a%20b', 5], ['a?b', 3], ['a&b', 3], ['a\nb', 3], ['a\u0000b', 3], ['a\u202eb', 3], ['😀', 2], ['a/b', 3], ['a,b', 3], ['"q"', 3], ['é', 1]]) {
        assert.equal(tool.maskName(name), `<key:${n} chars>`, JSON.stringify(name));
    }
    const atCap = 'ab-'.repeat(tool.NAME_CAP / 3);
    assert.equal(atCap.length, tool.NAME_CAP);
    assert.equal(tool.maskName(atCap), atCap);
    assert.equal(tool.maskName(`${atCap}a`), `<key:${tool.NAME_CAP + 1} chars>`);
    assert.equal(tool.maskName('x'.repeat(tool.NAME_CAP)), 'x'.repeat(tool.NAME_CAP), 'letters only, at the cap: a name');
    assert.equal(tool.maskName('x'.repeat(tool.NAME_CAP + 1)), `<key:${tool.NAME_CAP + 1} chars>`, 'one more: too long');
    assert.equal(tool.maskName('x'.repeat(100000)), '<key:>=1e5 chars>', 'a length of six digits is not printed either');
    assert.equal(tool.maskName('a/b', 'segment'), '<segment:3 chars>');
    assert.equal(tool.maskName('ids[]', 'header'), '<header:5 chars>');
    assert.equal(tool.maskName('ids[]', 'segment'), '<segment:5 chars>');
    assert.equal(tool.maskName('a:b', 'host'), '<host:3 chars>');
    assert.equal(tool.maskName('ids[]', 'key'), 'ids[]');
    assert.equal(tool.maskName('a.b-c', 'host'), 'a.b-c');
});

test('maskName: what is not a string is not printed, and an empty name is said to be empty', () => {
    for (const v of [1, null, undefined, {}, [], true, 6100000000000777]) assert.equal(tool.maskName(v), '<not a string>', String(v));
    assert.equal(tool.maskName(''), '<empty>');
});

test('maskPath: segments are masked one by one; the number of segments and the length are capped', () => {
    assert.equal(tool.maskPath('/ad/ecom/marketing/api/v1/audience/del'), '/ad/ecom/marketing/api/v1/audience/del');
    assert.equal(tool.maskPath('/plan/9988776655/edit'), '/plan/<digits>/edit');
    assert.equal(tool.maskPath('/'), '/');
    assert.equal(tool.maskPath('//a//b'), '//a//b');
    assert.equal(tool.maskPath('/a b/c'), '/<segment:3 chars>/c');
    assert.equal(tool.maskPath('/collect/ZXCVBNMASDFGHJKLQWERTYUIOPzxcvb9'), '/collect/<id>');
    assert.equal(tool.maskPath('/collect/ZXCVBNMASDFGHJKLQWERTYUIOPzxcvbn'), '/collect/ZXCVBNMASDFGHJKLQWERTYUIOPzxcvbn', 'letters only is a name');
    assert.equal(tool.maskPath(`/${Array(30).fill('seg').join('/')}`), `/${Array(tool.SEGMENT_CAP - 1).fill('seg').join('/')}/…`);
    assert.equal(tool.maskPath('/x'.repeat(tool.PATH_CAP)), `<path:${2 * tool.PATH_CAP} chars>`);
    assert.equal(tool.maskPath(''), '<empty>');
    assert.equal(tool.maskPath(null), '<not a string>');
    assert.equal(tool.maskPath('/p?q=1'), '/<segment:5 chars>', 'a query string is not a path: the segment is outside the alphabet');
});

test('maskHost: a host is masked as a name, its port (up to five digits) is kept; nothing means "-"', () => {
    assert.equal(tool.maskHost('qianchuan.jinritemai.com'), 'qianchuan.jinritemai.com');
    assert.equal(tool.maskHost('127.0.0.1:8443'), '127.0.0.1:8443');
    assert.equal(tool.maskHost('192.168.100.200'), '<d>.<d>.<d>.<d>');
    assert.equal(tool.maskHost('192.168.100.200:8080'), '<d>.<d>.<d>.<d>:8080');
    assert.equal(tool.maskHost('h8899001122.example.test'), 'h<digits>.example.test');
    assert.equal(tool.maskHost('exam ple.com'), '<host:12 chars>');
    assert.equal(tool.maskHost('[::1]:8080'), '<host:5 chars>:8080');
    assert.equal(tool.maskHost('example.com:123456'), '<host:18 chars>', 'six digits are no port');
    for (const v of [null, undefined, '']) assert.equal(tool.maskHost(v), '-');
    assert.equal(tool.maskHost(5), '<not a string>');
});

test('num, yesNo and word: a number is printed only when it is a small count; a boolean only as yes / no; a word only when it is in the fixed vocabulary', () => {
    assert.equal(tool.num(0), '0');
    assert.equal(tool.num(99999), '99999');
    assert.equal(tool.num(100000), '>=1e5');
    assert.equal(tool.num(6100000000000777), '>=1e5');
    assert.equal(tool.num(-1), '<number>');
    assert.equal(tool.num(1.5), '<number>');
    assert.equal(tool.num(Number.NaN), '<number>');
    assert.equal(tool.num(Infinity), '<number>');
    for (const v of ['5', null, undefined, true, [], {}]) assert.equal(tool.num(v), '<not a number>', String(v));
    assert.equal(tool.yesNo(true), 'yes');
    assert.equal(tool.yesNo(false), 'no');
    for (const v of [null, undefined]) assert.equal(tool.yesNo(v), '-');
    for (const v of ['true', 1, 0, [], {}]) assert.equal(tool.yesNo(v), '<not a boolean>', String(v));
    const vocabulary = new Set(['a', 'b']);
    assert.equal(tool.word('a', vocabulary), 'a');
    assert.equal(tool.word('c', vocabulary), '<other>');
    assert.equal(tool.word(null, vocabulary), '-');
    assert.equal(tool.word(5, vocabulary), '<not a string>');
});

// ---- the shape of a value: types, never the value

test('valueType: what a query or form value is, by its lexical form', () => {
    const table = [['', 'empty'], ['<dropped, 24 chars>', 'dropped'], ['123', 'digits'], ['-5', 'digits'], ['1.5', 'number'], ['true', 'bool'], ['FALSE', 'bool'], ['{"a":1}', 'json'], ['[1,2]', 'json'], ['{bad', 'string'],
        ['abc', 'string'], ['1e5', 'string'], ['0x10', 'string'], [' 12', 'string'], ['12 ', 'string'], ['<dropped, x chars>', 'string']];
    for (const [value, type] of table) assert.equal(tool.valueType(value), type, JSON.stringify(value));
    assert.equal(tool.valueType(5), 'string');
});

test('shapeOf: scalars as types, arrays as one element shape and a count, objects as masked keys in order with the shape of each value; depth, key count and length are capped', () => {
    assert.equal(tool.shapeOf({ uid: 'x', n: 1, ok: true, z: null }), '{uid:str,n:num,ok:bool,z:null}');
    assert.equal(tool.shapeOf([1, 2, 3]), '[num×3]');
    assert.equal(tool.shapeOf([1, 'a']), '[mixed×2]');
    assert.equal(tool.shapeOf([]), '[]');
    assert.equal(tool.shapeOf({}), '{}');
    assert.equal(tool.shapeOf('x'), 'str');
    assert.equal(tool.shapeOf(5), 'num');
    assert.equal(tool.shapeOf(null), 'null');
    assert.equal(tool.shapeOf([{ id: 1, n: 'a' }, { id: 2, n: 'b' }]), '[{id:num,n:str}×2]');
    assert.equal(tool.shapeOf({ ids: ['6100000000000777', 'CANARY-B'], tags: ['x'] }), '{ids:[str×2],tags:[str×1]}', 'an array of strings: a type and a count, never an element');
    assert.equal(tool.shapeOf(['6100000000000777']), '[str×1]');
    assert.equal(tool.shapeOf({ '6100000000000777': 1, 'k=v': 2, ok: 3 }), '{<digits>:num,<key:3 chars>:num,ok:num}', 'keys are names: masked');
    assert.equal(tool.shapeOf({ a: { b: { c: { d: { e: 1 } } } } }), '{a:{b:{c:{d:{…1 key(s)}}}}}', 'four levels, then a count');
    assert.equal(tool.shapeOf([[[[[1]]]]]), '[[[[[…1]×1]×1]×1]×1]');
    const many = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`k${i}`, i]));
    assert.match(tool.shapeOf(many), /^\{k0:num,.*,k23:num,…\+6\}$/);
    const wide = Object.fromEntries(Array.from({ length: 24 }, (_, i) => [`${String.fromCharCode(97 + (i % 26))}${'x'.repeat(29)}`, 'v']));
    const clipped = tool.shapeOf(wide);
    assert.equal(clipped.length, tool.SHAPE_CHARS + 1);
    assert.ok(clipped.endsWith('…'));
});

test('shapeOf: a body 50 levels deep is cut at the depth cap and never overflows; a very long string is a str', () => {
    const deep = deepBody(50, 'LEAF', '6100000000000777');
    const shape = tool.shapeOf(deep);
    assert.ok(shape.length <= tool.SHAPE_CHARS + 1);
    assert.doesNotMatch(shape, /LEAF|6100000000000777/);
    let nest = 'x';
    for (let i = 0; i < 100000; i += 1) nest = [nest];
    assert.doesNotThrow(() => tool.shapeOf(nest));
    assert.equal(tool.shapeOf('y'.repeat(5_000_000)), 'str');
});

test('queryShape: the keys in order with the type of each value; a credential value the writer dropped is "dropped"; repeated keys are counted', () => {
    assert.equal(tool.queryShape(''), '(none)');
    assert.equal(tool.queryShape('aavid=123&a_bogus=<dropped, 24 chars>&flag=true&e='), 'aavid:digits a_bogus:dropped flag:bool e:empty');
    assert.equal(tool.queryShape('a=1&a_bogus=%3Cdropped%2C%2024%20chars%3E'), 'a:digits a_bogus:dropped', 'encoded the same');
    assert.equal(tool.queryShape('ids[]=1&ids[]=2&ids[]=3'), 'ids[]:digits×3');
    assert.equal(tool.queryShape('ids%5B%5D=1&ids%5B%5D=x'), 'ids[]:digits ids[]:string');
    assert.equal(tool.queryShape('a=1&&b=2&c'), 'a:digits b:digits c:empty');
    assert.equal(tool.queryShape('6100000000000777=1&k%3Dv=2&%E9%94%AE=3'), '<digits>:digits <key:3 chars>:digits <key:1 chars>:digits');
    assert.equal(tool.queryShape('%zz=1'), '<key:3 chars>:digits', 'a broken escape is kept as it is, and masked');
    const many = Array.from({ length: 40 }, (_, i) => `k${i}=1`).join('&');
    assert.match(tool.queryShape(many), / …\+16$/);
});

test('bodyShape: json as its shape, a form as keys with value types, multipart as field names with value types ("file" for a file part), text and binary as a size, nothing as "none"', () => {
    assert.equal(tool.bodyShape({ postData: '{"uid":"u","items":[{"id":1},{"id":2}]}' }).text, 'json {uid:str,items:[{id:num}×2]}');
    assert.equal(tool.bodyShape({ postData: '[1,2]' }).text, 'json [num×2]');
    assert.equal(tool.bodyShape({ postData: '123' }).text, 'json num');
    assert.equal(tool.bodyShape({ postData: 'a=1&b=x%20y&b=2' }).text, 'form a:digits b:string b:digits');
    const boundary = '----WebKitFormBoundaryQ1';
    const multipart = [`--${boundary}`, 'Content-Disposition: form-data; name="name"', '', 'abc', `--${boundary}`, 'Content-Disposition: form-data; name="file"; filename="x.png"', 'Content-Type: image/png', '', 'PNGDATA', `--${boundary}`,
        'Content-Disposition: form-data; name="n"', '', '42', `--${boundary}--`, ''].join('\r\n');
    assert.equal(tool.bodyShape({ postData: multipart }).text, 'multipart name:string file:file n:digits');
    assert.equal(tool.bodyShape({ postData: multipart.replace(/\r\n/g, '\n') }).text, 'multipart name:string file:file n:digits', 'also with bare line feeds');
    assert.equal(tool.bodyShape({ postData: 'hello world' }).text, 'text 11 chars');
    assert.equal(tool.bodyShape({ postData: null }).text, 'none');
    assert.equal(tool.bodyShape({ postData: '' }).text, 'none');
    assert.equal(tool.bodyShape({}).text, 'none');
    assert.equal(tool.bodyShape({ postData: null, postDataBase64: 'AAEC', postDataBytes: 3 }).text, 'binary 3 bytes');
    assert.equal(tool.bodyShape({ postData: null, postDataBase64: 'AAEC' }).text, 'binary');
    assert.equal(tool.bodyShape({ postData: 5 }).text, 'unreadable');
    assert.equal(tool.bodyShape(null).text, 'unreadable');
});

// ---- the vocabulary of what the writer can say is uncovered

test('notCoveredLabel: a sentence the writer writes is said in its own words with its small numbers; a sentence with free text in it is said without the text; anything else is not said at all', () => {
    const say = tool.notCoveredLabel;
    assert.equal(say('open WebSocket'), 'open WebSocket');
    assert.equal(say('3 request(s) that escaped'), '3 request(s) that escaped');
    assert.equal(say('1 request(s) that could not be failed'), '1 request(s) that could not be failed');
    assert.equal(say('WebSocket messages sent after arming (12 over 2 connection(s))'), 'WebSocket messages sent after arming (12 over 2 connection(s))');
    assert.equal(say('the connection to the tab was lost'), 'the connection to the tab was lost');
    assert.equal(say('the window was never armed: nothing but the --block texts was intercepted'), 'the window was never armed: nothing but the --block texts was intercepted');
    assert.equal(say('the run failed (anything at all here 6100000000000777): what happened after that is not known'), 'the run failed (text omitted): what happened after that is not known');
    assert.equal(say('the tab this run opened was closed without having been left under the interception (CANARY): what its pagehide / unload handlers sent as it closed was not stopped'),
        'the tab this run opened was closed without having been left under the interception (text omitted): what its pagehide / unload handlers sent as it closed was not stopped');
    assert.equal(say('999999 request(s) that escaped'), '<unrecognised: 30 chars>', 'six digits are not a count');
    assert.equal(say('something else entirely'), '<unrecognised: 23 chars>');
    assert.equal(say(5), '<not a string>');
    assert.equal(say('x'.repeat(5000)), '<unrecognised: 5000 chars>');
    assert.equal(say('x'.repeat(500000)), '<unrecognised: >=1e5 chars>');
});

test('failureWord and whyWord: a failure only in Chrome\'s words (net::ERR_… and a CORS error), a reason of notSent only in fixed words; anything else, a run of three digits, a canary — not said', () => {
    assert.equal(tool.failureWord('net::ERR_FAILED (PreflightMissingAllowOriginHeader)'), 'net::ERR_FAILED (PreflightMissingAllowOriginHeader)');
    assert.equal(tool.failureWord('net::ERR_BLOCKED_BY_CLIENT.Inspector'), 'net::ERR_BLOCKED_BY_CLIENT.Inspector');
    assert.equal(tool.failureWord('net::ERR_HTTP2_PROTOCOL_ERROR'), 'net::ERR_HTTP2_PROTOCOL_ERROR');
    for (const bad of ['net::ERR_7788990011', 'net::ERR_FAILED (aavid=7788990011)', 'net::ERR_FAILED (Preflight 1)', 'ERR_FAILED', 'net::ERR_failed', 'boom', '', `net::ERR_${'A'.repeat(61)}`]) assert.equal(tool.failureWord(bad), '<other failure>', bad);
    assert.equal(tool.failureWord(5), '<not a string>');
    assert.equal(tool.whyWord('its CORS preflight was refused (HeaderDisallowedByPreflightResponse)'), 'preflight refused');
    assert.equal(tool.whyWord('its CORS preflight failed (net::ERR_CONNECTION_REFUSED)'), 'preflight failed');
    assert.equal(tool.whyWord('its CORS preflight was failed by this run (net::ERR_BLOCKED_BY_CLIENT.Inspector)'), 'preflight failed by the run');
    assert.equal(tool.whyWord('it was given up while its CORS preflight still waited for an answer (net::ERR_ABORTED)'), 'given up while the preflight waited');
    assert.equal(tool.whyWord('its CORS preflight was answered 500 (net::ERR_FAILED)'), 'preflight answered without 2xx');
    for (const bad of ['its CORS preflight was refused (7788990011)', 'its CORS preflight failed (QABC-123)', 'its CORS preflight was failed by this run (7788990011)', 'its CORS preflight was failed by this run (QABC-123)', 'anything', '']) assert.equal(tool.whyWord(bad), '<other reason>', bad);
    assert.equal(tool.whyWord(null), '<not a string>');
    // a status is an HTTP status (100 to 599): anything else in the list is not printed
    const r = minimal();
    r.blockWrites.escaped = [{ method: 'POST', host: 'a.example.test', path: '/p', type: 'XHR', count: 1, statuses: [99, 600, 7788, 1.5, -1, '200', null, 204], failures: [], via: ['page'] }];
    const line = tool.summarize(r).split('\n').find((l) => l.startsWith('POST /p x1'));
    assert.equal(line, 'POST /p x1 | host a.example.test | type XHR | via page | answered 204');
});

test('the vocabulary of uncovered kinds holds every kind the writer names: the literals of src/commands/capture.mjs, the worker kinds built from their parts, and the kinds of a real run', async () => {
    const source = fs.readFileSync(path.join(ROOT, 'src/commands/capture.mjs'), 'utf8');
    const parts = new Set(['shared worker', 'service worker', 'dedicated worker']); // (the names the worker kinds are built from: not kinds by themselves)
    const literals = [...source.matchAll(/'((?:service worker|shared worker|dedicated worker|out-of-process|window opened|new window|other tab|frame closed|frames of other|open WebSocket)[^'\\$]*)'/g)].map((m) => m[1]).filter((k) => !parts.has(k) && !/[ ,]$/.test(k)); // (a fragment of a sentence ends in a space or a comma: it is no kind)
    assert.ok(literals.length >= 12, `the writer's kinds were found (${literals.length})`);
    const unchecked = [...source.matchAll(/unchecked\('([^']+)'/g)].map((m) => m[1]);
    assert.equal(unchecked.length, 3);
    for (const what of unchecked) assert.ok(tool.UNCOVERED_KINDS.has(`could not check: ${what}`), `could not check: ${what}`);
    for (const kind of literals) assert.ok(tool.UNCOVERED_KINDS.has(kind), `not in the vocabulary: ${kind}`);
    for (const what of ['shared worker', 'service worker', 'dedicated worker']) {
        for (const whose of ['of the site', 'of unknown origin', 'of a frame of this tab', 'of a related origin']) {
            for (const state of ['started while armed', 'already gone', 'not attached, started while armed', 'not attached, already gone']) assert.ok(tool.UNCOVERED_KINDS.has(`${what} ${whose} (${state})`), `${what} ${whose} (${state})`);
        }
    }
    const { result } = await run0();
    for (const u of result.blockWrites.uncovered) assert.ok(tool.UNCOVERED_KINDS.has(u.kind), `a kind of the real run: ${u.kind}`);
    for (const n of result.blockWrites.notCovered) assert.doesNotMatch(tool.notCoveredLabel(n), /^<unrecognised/, `a notCovered sentence of the real run: ${n}`);
});

// ---- reading the file: what it refuses, and what it says when it does

test('readCaptureFile: a private regular file outside every git tree, within the cap, holding the JSON of a capture result, is read', () => {
    const r = tool.readCaptureFile(put(minimal()));
    assert.equal(r.ok, true);
    assert.deepEqual(r.result, minimal());
});

test('readCaptureFile: a path inside the repository of the tool is refused before anything is read; so is a path inside any git working tree', () => {
    const inRepo = tool.readCaptureFile(path.join(ROOT, 'package.json'));
    assert.equal(inRepo.ok, false);
    assert.match(inRepo.reason, /inside the repository of this tool/);
    assert.match(tool.readCaptureFile(path.join(ROOT, 'tools', 'dev', 'gate.sh')).reason, /inside the repository of this tool/, 'also a file deeper down in it');
    const relative = path.relative(process.cwd(), path.join(ROOT, 'package.json'));
    assert.match(tool.readCaptureFile(relative).reason, /inside the repository of this tool/, 'a relative path is resolved first');
    const tree = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-capnames-tree-'));
    fs.mkdirSync(path.join(tree, '.git'));
    fs.mkdirSync(path.join(tree, 'deep/er'), { recursive: true });
    const inside = privateFile(path.join(tree, 'deep/er'), 'result.json', minimal());
    assert.match(tool.readCaptureFile(inside).reason, /inside a git working tree/);
    const worktree = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-capnames-wt-'));
    fs.writeFileSync(path.join(worktree, '.git'), 'gitdir: /elsewhere\n');
    assert.match(tool.readCaptureFile(privateFile(worktree, 'result.json', minimal())).reason, /inside a git working tree/, 'a linked worktree has a .git file');
    assert.match(tool.readCaptureFile(put(minimal()), { repoRoot: DIR }).reason, /inside the repository of this tool/, 'the root can be told (tests)');
    const through = path.join(DIR, 'repo-link');
    fs.symlinkSync(ROOT, through);
    assert.match(tool.readCaptureFile(path.join(through, 'package.json')).reason, /inside the repository of this tool/, 'a directory that is a link into the repository: the real path counts');
    const toTools = path.join(DIR, 'tools-link');
    fs.symlinkSync(path.join(ROOT, 'tools'), toTools);
    assert.match(tool.readCaptureFile(path.join(toTools, 'capture-names.mjs')).reason, /inside the repository of this tool/, 'a link to a directory deeper in the repository: the directories above its real path are the ones that count, not those above the link');
});

test('readCaptureFile: the repository is recognised by what the file system says it is, not by how a path is spelled — in another letter case, on a file system that does not tell cases apart (macOS), a file in it is inside it all the same, also in a tree with no .git above it (an export)', (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-capnames-case-'));
    const file = privateFile(root, 'result.json', minimal());
    const spelled = file.toUpperCase();
    if (!fs.existsSync(spelled)) { t.diagnostic('this file system tells upper case from lower case: the upper-case spelling is no path here, so there is nothing to find'); return; }
    // nothing but the check of the place can refuse this file: no .git above it, a private mode, a capture result
    assert.equal(tool.readCaptureFile(file).ok, true, 'readable where nobody says it is the repository');
    assert.match(tool.readCaptureFile(file, { repoRoot: root }).reason, /inside the repository of this tool/);
    const r = tool.readCaptureFile(spelled, { repoRoot: root });
    assert.equal(r.ok, false, 'the same file, spelled in capitals');
    assert.match(r.reason, /inside the repository of this tool/);
    // and a sibling whose name only begins with the same letters is not inside it
    const sibling = fs.mkdtempSync(`${root}-sibling-`);
    assert.equal(tool.readCaptureFile(privateFile(sibling, 'result.json', minimal()), { repoRoot: root }).ok, true);
});

test('readCaptureFile: a symbolic link (also a dangling one), a directory and any other file that is not a regular file are refused without being followed or opened', (t) => {
    const good = put(minimal());
    const link = path.join(DIR, 'link.json');
    fs.symlinkSync(good, link);
    assert.match(tool.readCaptureFile(link).reason, /symbolic link/);
    const dangling = path.join(DIR, 'dangling.json');
    fs.symlinkSync(path.join(DIR, 'no-such-file.json'), dangling);
    assert.match(tool.readCaptureFile(dangling).reason, /symbolic link/);
    assert.match(tool.readCaptureFile(DIR).reason, /directory/);
    const fifo = path.join(DIR, 'fifo.json');
    const made = spawnSync('mkfifo', [fifo]);
    if (made.status !== 0) { t.diagnostic('mkfifo is not available: the fifo case is skipped'); return; }
    fs.chmodSync(fifo, 0o600);
    const started = Date.now();
    assert.match(tool.readCaptureFile(fifo).reason, /not a regular file/);
    assert.ok(Date.now() - started < 2000, 'a fifo is refused at once: opening it for reading would wait for a writer');
});

test('readCaptureFile: a file that group or others can touch is refused, every bit of it; the owner\'s own bits do not matter', () => {
    for (const mode of [0o644, 0o640, 0o604, 0o660, 0o666, 0o610, 0o601, 0o602]) {
        const r = tool.readCaptureFile(put(minimal(), mode));
        assert.equal(r.ok, false, mode.toString(8));
        assert.match(r.reason, /group or others/, mode.toString(8));
    }
    for (const mode of [0o600, 0o400, 0o700]) assert.equal(tool.readCaptureFile(put(minimal(), mode)).ok, true, mode.toString(8));
    // the mode is looked at before the size and the text: a loose file that is also empty, or over the cap, is said to be loose (the mode is looked at once more on the file that was opened, with the same words)
    for (const mode of [0o644, 0o640, 0o604, 0o660]) {
        assert.match(tool.readCaptureFile(put('', mode)).reason, /group or others/, `empty and ${mode.toString(8)}`);
        assert.match(tool.readCaptureFile(put(JSON.stringify(minimal()), mode), { maxBytes: 5 }).reason, /group or others/, `over the cap and ${mode.toString(8)}`);
    }
});

test('readCaptureFile: what was checked is what is read — a file that is swapped for another (renamed over, or a hard link) or made open to group or others between the check and the open is refused; with nothing in between it is read', () => {
    const realOpen = fs.openSync;
    /** read `file`, doing `between(file)` once just before the file is opened (after every check the tool makes on the path) */
    const attempt = (between) => {
        const file = put(minimal());
        let done = false;
        fs.openSync = (p, ...rest) => { if (!done && p === file) { done = true; between(file); } return realOpen(p, ...rest); };
        try { return tool.readCaptureFile(file); } finally { fs.openSync = realOpen; }
    };
    assert.equal(attempt(() => {}).ok, true, 'nothing in between: read');
    const renamedOver = attempt((file) => { const other = put(minimal()); fs.renameSync(other, file); });
    assert.equal(renamedOver.ok, false, 'another regular file renamed over it');
    assert.equal(renamedOver.reason, 'the file changed while it was being opened');
    const linked = attempt((file) => { const other = put(minimal()); const link = `${file}.link`; fs.linkSync(other, link); fs.renameSync(link, file); });
    assert.equal(linked.ok, false, 'a hard link to another file put in its place');
    assert.equal(linked.reason, 'the file changed while it was being opened');
    for (const mode of [0o644, 0o640, 0o660, 0o604, 0o602, 0o610]) {
        const opened = attempt((file) => fs.chmodSync(file, mode));
        assert.equal(opened.ok, false, `made open to group or others after the check (${mode.toString(8)})`);
        assert.equal(opened.reason, 'the file must not be accessible by group or others (chmod 600)');
    }
});

test('readCaptureFile: an empty file, a file over the cap, a file that does not exist: each refused with its own words', () => {
    assert.match(tool.readCaptureFile(put('')).reason, /empty/);
    const big = put(JSON.stringify(minimal()));
    assert.equal(tool.readCaptureFile(big, { maxBytes: fs.statSync(big).size }).ok, true, 'exactly the cap is read');
    assert.match(tool.readCaptureFile(big, { maxBytes: fs.statSync(big).size - 1 }).reason, /larger than the cap/);
    assert.equal(tool.MAX_BYTES, 32 * 1024 * 1024);
    assert.match(tool.readCaptureFile(path.join(DIR, 'missing.json')).reason, /could not be read \(ENOENT\)/);
    assert.match(tool.readCaptureFile('').reason, /no file/);
    assert.match(tool.readCaptureFile(undefined).reason, /no file/);
});

test('readCaptureFile: a file that is not JSON is refused with a fixed sentence — the parser\'s own message quotes the text, so it is never passed on', () => {
    const canaries = canaryRegistry();
    const secret = canaries.plant('text of a broken file');
    for (const text of [`{"a": ${secret}`, secret, `{"a":"${secret}"`, `${secret}${secret}`, '\u0000\u0001\u0002', '{"a":1}}']) {
        const r = tool.readCaptureFile(put(text));
        assert.equal(r.ok, false);
        assert.equal(r.reason, 'the file is not JSON', JSON.stringify(text.slice(0, 20)));
        assert.deepEqual(canaries.leaks(r.reason), []);
    }
    const binary = path.join(DIR, 'binary.json');
    fs.writeFileSync(binary, Buffer.from([0x7b, 0x22, 0xff, 0xfe, 0x22, 0x3a, 0x31, 0x7d]), { mode: 0o600 });
    assert.equal(tool.readCaptureFile(binary).reason, 'the file is not JSON', 'invalid UTF-8');
});

test('readCaptureFile: JSON that is not the result of a --block-writes run is refused, and the message names the fields that are missing or of the wrong type — names of the tool, never anything of the file', () => {
    const canaries = canaryRegistry();
    const key = canaries.plant('a key of a file of the wrong shape', 'id');
    const wrongType = (path_) => { const m = minimal(); const keys = path_.split('.'); let at = m; for (const k of keys.slice(0, -1)) at = at[k]; at[keys.at(-1)] = 'x'; return m; };
    const without = (path_) => { const m = minimal(); const keys = path_.split('.'); let at = m; for (const k of keys.slice(0, -1)) at = at[k]; delete at[keys.at(-1)]; return m; };
    for (const [content, expected] of [
        [[], /the JSON is not an object/], [1, /the JSON is not an object/], [null, /the JSON is not an object/], ['"str"', /the JSON is not an object/],
        [{}, /missing or wrong type: blockedRaw \(array\), notBlocked \(array\), blockWrites \(object\)/],
        [{ [key]: 1, blockedRaw: [] }, /missing or wrong type: notBlocked \(array\), blockWrites \(object\)/],
        [without('blockWrites'), /missing or wrong type: blockWrites \(object\)/],
        [without('blockedRaw'), /missing or wrong type: blockedRaw \(array\)/],
        [wrongType('notBlocked'), /missing or wrong type: notBlocked \(array\)/],
        [without('blockWrites.beforeArming'), /missing or wrong type: blockWrites\.beforeArming \(array\)/],
        [without('blockWrites.uncovered'), /missing or wrong type: blockWrites\.uncovered \(array\)/],
        [without('blockWrites.escaped'), /missing or wrong type: blockWrites\.escaped \(array\)/],
        [without('blockWrites.afterWindow'), /missing or wrong type: blockWrites\.afterWindow \(array\)/],
        [without('blockWrites.notCovered'), /missing or wrong type: blockWrites\.notCovered \(array\)/],
        [wrongType('blockWrites.complete'), /missing or wrong type: blockWrites\.complete \(boolean\)/],
        [wrongType('blockWrites.armed'), /missing or wrong type: blockWrites\.armed \(boolean\)/],
        [{ status: 'running', pid: 1, startedAt: 'x' }, /the placeholder of a run that has not finished/],
    ]) {
        const r = tool.readCaptureFile(put(content));
        assert.equal(r.ok, false, JSON.stringify(content)?.slice(0, 60));
        assert.match(r.reason, expected);
        assert.match(r.reason, /not a capture result|the JSON is not an object|placeholder/);
        assert.deepEqual(canaries.leaks(r.reason), []);
    }
    assert.equal(tool.readCaptureFile(put(wrongType('blockWrites.interceptedWrites'))).ok, true, 'the fields only the summary uses are not required');
});

test('readCaptureFile: nothing is printed from a file that is refused, and no exception text is passed on (a number of failure modes, each with a canary in the file)', () => {
    const canaries = canaryRegistry();
    const c = canaries.plant('anything in a refused file');
    const cases = [
        { [c]: c }, [c], c, { blockedRaw: c }, { blockedRaw: [], notBlocked: c, blockWrites: c }, { blockedRaw: [], notBlocked: [], blockWrites: { [c]: c } },
        { blockedRaw: [], notBlocked: [], blockWrites: { beforeArming: c, uncovered: [], escaped: [], afterWindow: [], notCovered: [], complete: c, armed: c } },
    ];
    for (const content of cases) {
        const r = tool.readCaptureFile(put(content));
        assert.equal(r.ok, false);
        assert.deepEqual(canaries.leaks(JSON.stringify(r)), []);
    }
});

// ---- the command line

test('main: --help prints the help to stdout and exits 0; the help says what is read, what is printed, what is refused and what was not tested', () => {
    const r = run(['--help']);
    assert.equal(r.code, 0);
    assert.equal(r.err, '');
    assert.equal(r.out, tool.HELP);
    for (const phrase of [/blockedRaw/, /beforeArming/, /uncovered/, /notBlocked/, /never printed/i, /masked/, /inside the repository/, /symbolic link/, /chmod 600/, /exit codes/, /never been run on a real capture file/]) assert.match(r.out, phrase);
    const flat = r.out.replace(/\s+/g, ' '); // (the help is wrapped by hand: a phrase may be cut by a line end)
    for (const phrase of [
        // what is masked, in words that match the rules
        /a word of 16 or more letters and digits that has a digit in it becomes <id>/, /ListRoi2ProductNotDeleted is a name/, /cut by - or _/, /snake_case and kebab-case names of small letters are names/,
        /A name made of letters only is printed as it is, however long/, /N is its length/,
        // the end of an output
        /recap/, /"complete yes" and empty lists do not show that nothing reached the platform/, /not a guarantee|no claim that nothing was written/i,
        // what it does not read
        /does not read the raw of a --with-values run \(the page's reads and their answers\) or the driver block of a --script run/, /does not compare/,
        /the real path of the directories above it, their device and inode numbers, and whether one of them holds a \.git/,
    ]) assert.match(flat, phrase);
    assert.doesNotMatch(flat, /\bsafe\b|cannot leak|zero leak/i, 'no claim the tests do not show');
    assert.deepEqual(run(['-h']), { code: 0, out: tool.HELP, err: '' });
    assert.equal(run(['x.json', '--help']).code, 0);
});

test('main: usage errors exit 2 with a sentence that does not repeat the argument', () => {
    const canaries = canaryRegistry();
    const odd = `--${canaries.plant('an option name typed by mistake')}`;
    for (const argv of [[], ['--nope'], [odd], ['a.json', 'b.json'], ['--out', 'x.json'], ['--'], ['-x']]) {
        const r = run(argv);
        assert.equal(r.code, 2, JSON.stringify(argv));
        assert.equal(r.out, '');
        assert.match(r.err, /^capture-names: .*\nusage: node tools\/capture-names\.mjs <capture-result-file>\n$/s);
        assert.deepEqual(canaries.leaks(r.err), []);
    }
});

test('main: a refused file exits 3 with the reason on stderr and nothing on stdout', () => {
    for (const [file, pattern] of [[path.join(DIR, 'nope.json'), /could not be read \(ENOENT\)/], [put(minimal(), 0o644), /group or others/], [put('not json'), /not JSON/], [path.join(ROOT, 'package.json'), /inside the repository/], [DIR, /directory/]]) {
        const r = run([file]);
        assert.equal(r.code, 3);
        assert.equal(r.out, '');
        assert.match(r.err, pattern);
        assert.match(r.err, /^capture-names: /);
    }
    assert.equal(run([put(minimal())], { maxBytes: 5 }).code, 3);
});

test('main: an unexpected exception while summarising is said with a fixed sentence (exit 3), never with its message', () => {
    const canaries = canaryRegistry();
    const c = canaries.plant('text of an exception');
    for (const thrown of [new TypeError(`cannot read ${c}`), new RangeError(c), Object.assign(new Error(c), { code: c }), c, { message: c }, null]) {
        const r = run([put(minimal())], { summarize: () => { throw thrown; } });
        assert.equal(r.code, 3);
        assert.equal(r.out, '');
        assert.deepEqual(canaries.leaks(r.err), []);
        assert.match(r.err, /^capture-names: the file could not be summarised\n$/);
    }
});

test('the CLI of the file: run as a process it prints the same, exits with the same codes, and does not hold the process open', () => {
    const file = put(minimal());
    const ok = spawnSync(process.execPath, ['--import', HERMETIC, TOOL, file], { encoding: 'utf8', timeout: 20000 });
    assert.equal(ok.status, 0, ok.stderr);
    assert.equal(ok.stderr, '');
    assert.equal(ok.stdout, run([file]).out);
    const help = spawnSync(process.execPath, ['--import', HERMETIC, TOOL, '--help'], { encoding: 'utf8', timeout: 20000 });
    assert.equal(help.status, 0);
    assert.equal(help.stdout, tool.HELP);
    const usage = spawnSync(process.execPath, ['--import', HERMETIC, TOOL], { encoding: 'utf8', timeout: 20000 });
    assert.equal(usage.status, 2);
    assert.equal(usage.stdout, '');
    const refused = spawnSync(process.execPath, ['--import', HERMETIC, TOOL, put(minimal(), 0o644)], { encoding: 'utf8', timeout: 20000 });
    assert.equal(refused.status, 3);
    assert.match(refused.stderr, /group or others/);
    assert.equal(refused.stdout, '');
});

// ---- the text, exactly

/** A result with something in every list, in the shapes the writer gives them (made-up names and values). */
function goldenResult() {
    const group = (o) => ({ method: 'POST', host: 'qianchuan.example.test', path: '/p', type: 'XHR', count: 1, statuses: [], queryKeys: [], bodyKinds: [], bodyKeys: [], headerNames: [], ...o });
    return {
        sensitive: 'S', site: 'qianchuan', seconds: 50, filter: null,
        landing: { page: 'https://qianchuan.example.test/tools/audience-package/package-manage/pkg-manage', onLoginPage: false, sdk: {} },
        requests: 31, endpoints: [], blocked: [],
        blockedRaw: [
            { type: 'XHR', method: 'POST', url: 'https://qianchuan.example.test/ad/ecom/marketing/api/v1/send-self-customer-award?aavid=7788990011&a_bogus=<dropped, 24 chars>', headers: { 'Content-Type': 'application/json', 'X-Request-Id': 'rq-1' }, postData: '{"uid":"u1","items":[{"id":1,"n":"a"},{"id":2,"n":"b"}],"opts":{"on":true}}', pattern: 'send-self-customer-award', reason: 'pattern', answered: true },
            { type: 'XHR', method: 'POST', url: 'https://qianchuan.example.test/ad/api/pkg/save?aavid=7788990011', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, postData: 'name=n1&ids=1&ids=2&flag=true', pattern: null, reason: 'write', answered: true },
            { type: 'XHR', method: 'POST', url: 'https://qianchuan.example.test/ad/api/pkg/save?aavid=7788990011', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, postData: 'name=n2&ids=3&flag=false', pattern: null, reason: 'write', answered: true },
            { type: 'Ping', method: 'POST', url: 'https://ec.example.test/beacon', headers: {}, postData: null, pattern: null, reason: 'write', context: { kind: 'iframe', url: 'https://ec.example.test/frame' }, leaving: true, answered: false, answerError: 'E' },
            { type: 'XHR', method: 'POST', url: 'https://qianchuan.example.test/ad/api/upload', headers: { 'Content-Type': 'multipart/form-data; boundary=x' }, postData: '--x\r\nContent-Disposition: form-data; name="file"; filename="a.png"\r\n\r\nPNG\r\n--x--\r\n', postDataMissing: true, postDataPartsMissing: 1, pattern: null, reason: 'write', answered: true },
        ],
        notBlocked: [group({ path: '/ad/api/track', count: 2, queryKeys: ['b', 'a'], bodyKinds: ['json'], bodyKeys: ['k2', 'k1'] }), group({ method: 'PUT', path: '/ad/api/x', host: 'ec.example.test', type: 'Ping' })],
        notSent: [group({ path: '/list', host: 'mcs.example.test', count: 3, queryKeys: ['aid'], via: ['page'], failures: ['net::ERR_FAILED (PreflightMissingAllowOriginHeader)', 'net::ERR_CONNECTION_REFUSED'], why: ['its CORS preflight failed (net::ERR_CONNECTION_REFUSED)', 'its CORS preflight was refused (PreflightMissingAllowOriginHeader)'] })],
        block: ['send-self-customer-award'],
        blockWrites: {
            armAfterSeconds: 20, armed: true, complete: false, notCovered: ['open WebSocket', '1 request(s) that escaped'], bypassServiceWorker: true, interceptedWrites: 4,
            notFailed: [{ method: 'POST', host: 'ec.example.test', path: '/beacon', error: 'E' }], connectionLost: false, autoAttach: { on: true }, attached: [{ kind: 'iframe', url: 'https://ec.example.test/frame' }],
            uncovered: [{ kind: 'open WebSocket', reason: 'r', targetId: null, url: 'wss://qianchuan.example.test/ws' }, { kind: 'other tab of the site', reason: 'r', targetId: 'T1', url: 'https://qianchuan.example.test/tools/other' }],
            leftPage: { navigated: true, scriptsOff: { in: 2, of: 2 }, frames: { navigated: 1, of: 1 }, intercepted: 0, error: null },
            beforeArming: [group({ path: '/ad/api/track', count: 2, queryKeys: ['b', 'a'], bodyKinds: ['json'], bodyKeys: ['k2', 'k1'], via: ['page'] })],
            escaped: [group({ method: 'PUT', path: '/ad/api/x', host: 'ec.example.test', type: 'Ping', via: ['service_worker'], count: 2, statuses: [500, 200], failures: ['net::ERR_BLOCKED_BY_CLIENT'] })],
            servedByServiceWorker: [], afterWindow: [], websocketFrames: [{ url: 'wss://qianchuan.example.test/ws', frames: 12, bytes: 800 }], note: 'n',
        },
    };
}

/** The last line of every output: what the lists above do not say. Fixed text (docs/EVIDENCE-CAMPAIGN.md section 2, rule 21: "N requests were intercepted", never "nothing was written"). */
const NOTE = 'note: the lists above are what the run recorded, by name. "complete yes" and empty lists mean only that the run found none of the gaps it looks for inside the window; they do not show that nothing reached the platform '
    + '(what went out before arming or after the window, other tabs, workers it could not see, WebSocket messages and a GET used as a write are outside the interception: see dy capture --help).';

const GOLDEN = [
    'capture-names: names and shapes of one capture result; masked names, counts and fixed words only, no value of the file',
    'run: site qianchuan | seconds 50 | recorded (all methods) 31 | interrupted no | with-values no | login-page no | logout-calls 0',
    'block texts (1): send-self-customer-award',
    'blockWrites: armed yes (after 20 s) | complete no | interceptedWrites 4',
    'blockWrites: bypassServiceWorker yes | connectionLost no | autoAttach on | attached 1 (iframe x1)',
    'blockWrites: escaped 1 group(s) / 2 request(s) | notFailed 1 | afterWindow 0 group(s) / 0 request(s) | servedByServiceWorker 0 group(s) / 0 request(s)',
    'notSent 1 group(s) / 3 request(s) (the file lists them as refused by the browser before they left, on four signals of the run: their CORS preflight did not succeed; not re-checked here)',
    'blockWrites: websocketFrames 1 connection(s) / 12 frame(s)',
    'blockWrites: leftPage navigated yes | scriptsOff in 2 of 2 | frames navigated 1 of 1 | intercepted 0 | error no',
    'blockWrites: logoutGuard -',
    'notCovered (2):',
    '  - 1 request(s) that escaped',
    '  - open WebSocket',
    'notFailed (1):',
    '  - POST ec.example.test /beacon',
    '== beforeArming: 1 group(s) / 2 request(s)',
    'POST /ad/api/track x2 | host qianchuan.example.test | type XHR | via page | query a, b | body json: k1, k2',
    '== uncovered: 2 item(s)',
    'open WebSocket x1 | qianchuan.example.test /ws',
    'other tab of the site x1 | qianchuan.example.test /tools/other',
    '== notBlocked: 2 group(s) / 3 request(s)',
    'POST /ad/api/track x2 | host qianchuan.example.test | type XHR | query a, b | body json: k1, k2',
    'PUT /ad/api/x x1 | host ec.example.test | type Ping',
    '== escaped: 1 group(s) / 2 request(s)',
    'PUT /ad/api/x x2 | host ec.example.test | type Ping | via service_worker | answered 200,500 | failed net::ERR_BLOCKED_BY_CLIENT',
    '== notSent: 1 group(s) / 3 request(s)',
    'POST /list x3 | host mcs.example.test | type XHR | via page | query aid | failed net::ERR_CONNECTION_REFUSED, net::ERR_FAILED (PreflightMissingAllowOriginHeader)',
    '    why: preflight failed x1, preflight refused x1',
    '== blockedRaw: 5 request(s) in 4 group(s)',
    'POST /ad/api/pkg/save x2 | host qianchuan.example.test | type XHR x2 | reason write x2 | answered yes x2 | leaving 0 | context page x2',
    '    query x2: aavid:digits',
    '    body x1: form name:string ids:digits flag:bool',
    '    body x1: form name:string ids:digits×2 flag:bool',
    '    headers: Content-Type',
    'POST /ad/api/upload x1 | host qianchuan.example.test | type XHR x1 | reason write x1 | answered yes x1 | leaving 0 | context page x1 | body-incomplete 1 (parts missing 1)',
    '    query x1: (none)',
    '    body x1: multipart file:file',
    '    headers: Content-Type',
    'POST /ad/ecom/marketing/api/v1/send-self-customer-award x1 | host qianchuan.example.test | type XHR x1 | reason pattern x1 | answered yes x1 | leaving 0 | context page x1 | pattern send-self-customer-award',
    '    query x1: aavid:digits a_bogus:dropped',
    '    body x1: json {uid:str,items:[{id:num,n:str}×2],opts:{on:bool}}',
    '    headers: Content-Type, X-Request-Id',
    'POST /beacon x1 | host ec.example.test | type Ping x1 | reason write x1 | answered no x1 | leaving 1 | context iframe x1',
    '    query x1: (none)',
    '    body x1: none',
    '    headers: -',
    'recap: complete no | interceptedWrites 4 | blockedRaw 5 | escaped 2 | notFailed 1 | afterWindow 0 | connectionLost no | uncovered 2 | websocketFrames 12 | notSent 3',
    NOTE,
    '',
].join('\n');

const GOLDEN_EMPTY = [
    'capture-names: names and shapes of one capture result; masked names, counts and fixed words only, no value of the file',
    'run: site fxg | seconds 5 | recorded (all methods) 0 | interrupted no | with-values no | login-page - | logout-calls 0',
    'blockWrites: armed yes (after 1 s) | complete yes | interceptedWrites 0',
    'blockWrites: bypassServiceWorker no | connectionLost no | autoAttach on | attached 0',
    'blockWrites: escaped 0 group(s) / 0 request(s) | notFailed 0 | afterWindow 0 group(s) / 0 request(s) | servedByServiceWorker 0 group(s) / 0 request(s)',
    'notSent 0 group(s) / 0 request(s) (the file lists them as refused by the browser before they left, on four signals of the run: their CORS preflight did not succeed; not re-checked here)',
    'blockWrites: websocketFrames 0 connection(s) / 0 frame(s)',
    'blockWrites: leftPage -',
    'blockWrites: logoutGuard -',
    'notCovered (0):',
    '== beforeArming: 0 group(s) / 0 request(s)',
    '== uncovered: 0 item(s)',
    '== notBlocked: 0 group(s) / 0 request(s)',
    '== blockedRaw: 0 request(s) in 0 group(s)',
    'recap: complete yes | interceptedWrites 0 | blockedRaw 0 | escaped 0 | notFailed 0 | afterWindow 0 | connectionLost no | uncovered 0 | websocketFrames 0 | notSent 0',
    NOTE,
    '',
].join('\n');

test('summarize: a result with something in every list prints exactly these lines — the groups by (method, path) with how many, the keys in order with the types of their values, the flags, the summary', () => {
    const input = goldenResult();
    const before = structuredClone(input);
    assert.equal(tool.summarize(input), GOLDEN);
    assert.deepEqual(input, before, 'the result is not changed by reading it');
});

test('summarize: a result with nothing in it prints every section, empty, and says so; the same through the file and the command line', () => {
    assert.equal(tool.summarize(minimal()), GOLDEN_EMPTY);
    const file = put(minimal());
    assert.deepEqual(run([file]), { code: 0, out: GOLDEN_EMPTY, err: '' });
    const golden = put(goldenResult());
    const before = fs.readFileSync(golden);
    assert.deepEqual(run([golden]), { code: 0, out: GOLDEN, err: '' });
    assert.deepEqual(fs.readFileSync(golden), before, 'and the file is as it was');
});

test('summarize: the lists keep what they must — an address without its query or fragment, a group per method, a count that is a count, a notFailed that is a count of what is there', () => {
    const group = (o) => ({ method: 'POST', host: 'a.example.test', path: '/p', type: 'XHR', count: 1, statuses: [], queryKeys: [], bodyKinds: [], bodyKeys: [], headerNames: [], ...o });
    const m = minimal();
    m.blockWrites.uncovered = [{ kind: 'other tab of the site', reason: 'r', targetId: 'T', url: 'https://user:secret@a.example.test:8443/p/q?x=1&y=2#frag' }, { kind: 'open WebSocket', reason: 'r', targetId: null, url: 'wss://b.example.test/ws?token=1' }];
    m.blockWrites.beforeArming = [group({}), group({ method: 'PUT' }), group({ method: 'GET' }), group({ path: '/q', count: 99999 }), group({ path: '/r', count: 100000 }), group({ path: '/s', count: 6100000000000777 }), group({ path: '/t', count: -1 }), group({ path: '/u', count: 'x' })];
    const text = tool.summarize(m);
    assert.match(text, /^other tab of the site x1 \| a\.example\.test:8443 \/p\/q$/m, 'host and path: no credentials, no query, no fragment');
    assert.match(text, /^open WebSocket x1 \| b\.example\.test \/ws$/m);
    assert.doesNotMatch(text, /secret|token|frag|x=1/);
    assert.match(text, /^GET \/p x1 \|/m);
    assert.match(text, /^POST \/p x1 \|/m);
    assert.match(text, /^PUT \/p x1 \|/m);
    assert.match(text, /^POST \/q x99999 \|/m);
    assert.match(text, /^POST \/r x>=1e5 \|/m);
    assert.match(text, /^POST \/s x>=1e5 \|/m, 'a count that is an id is not printed (it was cut to a billion first, which is also no count)');
    assert.match(text, /^POST \/t x1 \|/m, 'a count that is no count is one request, and the entry is said to be not read');
    assert.match(text, /^POST \/u x1 \|/m);
    assert.match(text, /^entries not read \(not objects, or a count that is no count\): 2$/m);
    // notFailed: a count of what is there, whatever else is in the field
    for (const [value, shown] of [[undefined, 0], [null, 0], [5, 0], ['x', 0], [{}, 0], [[], 0], [[{ method: 'POST', host: 'a.example.test', path: '/p', error: 'e' }, 5], 2]]) {
        const copy = minimal();
        if (value !== undefined) copy.blockWrites.notFailed = value;
        assert.match(tool.summarize(copy), new RegExp(`\\| notFailed ${shown} \\|`), JSON.stringify(value));
    }
});

test('summarize: the host of an uncovered address is a name — an id in a label of it is masked, so is a label that is a token, a port is kept; a host the URL parser refuses is only counted', () => {
    const m = minimal();
    m.blockWrites.uncovered = [
        { kind: 'other tab of the site', reason: 'r', targetId: 'T', url: 'https://h4455667788.example.test/p' },
        { kind: 'open WebSocket', reason: 'r', targetId: null, url: 'wss://Ab3Dk9Qw2Er5Ty7UiOp.example.test:8443/ws' },
        { kind: 'out-of-process iframe', reason: 'r', targetId: null, url: 'https://192.168.100.200/x' },
        { kind: 'other tab of the site', reason: 'r', targetId: 'T2', url: 'not a url 4455667788' },
    ];
    const text = tool.summarize(m);
    assert.match(text, /^other tab of the site x1 \| h<digits>\.example\.test \/p$/m);
    assert.match(text, /^open WebSocket x1 \| <id>\.example\.test:8443 \/ws$/m);
    assert.match(text, /^out-of-process iframe x1 \| <d>\.<d>\.<d>\.<d> \/x$/m);
    assert.match(text, /^other tab of the site x1 \| <url:20 chars>$/m);
    assert.doesNotMatch(text, /4455667788|Ab3Dk9|ab3dk9/i);
});

test('summarize: requests of one (method, path) are one group whatever their hosts, bodies and queries; two entries differ by method or by masked path; the shapes of a group are listed by how many entries have each', () => {
    const entry = (o) => ({ type: 'XHR', method: 'POST', url: 'https://a.example.test/save', headers: {}, postData: '{"a":1}', pattern: null, reason: 'write', answered: true, ...o });
    const m = minimal();
    m.blockedRaw = [
        entry({}), entry({ url: 'https://b.example.test/save?x=1' }), entry({ postData: '{"a":"s"}' }), entry({ method: 'PUT' }), entry({ url: 'https://a.example.test/save/123456789' }), entry({ url: 'https://a.example.test/save/987654321' }),
        entry({ postData: '{"a":1}' }),
    ];
    const text = tool.summarize(m);
    assert.match(text, /^== blockedRaw: 7 request\(s\) in 3 group\(s\)$/m);
    assert.match(text, /^POST \/save x4 \| host a\.example\.test,b\.example\.test \|/m);
    assert.match(text, /^POST \/save\/<digits> x2 \|/m);
    assert.match(text, /^PUT \/save x1 \|/m);
    assert.match(text, /^    body x3: json \{a:num\}\n    body x1: json \{a:str\}\n/m, 'the shape most entries have first');
    assert.match(text, /^    query x3: \(none\)\n    query x1: x:digits\n/m);
});

test('summarize: the counts and orders an operator reads — a repeated item is counted, groups are in the order of path and then method, an answer that never came is "unconfirmed", a pair says what it is a pair of', () => {
    const group = (o) => ({ method: 'POST', host: 'a.example.test', path: '/p', type: 'XHR', count: 1, statuses: [], queryKeys: [], bodyKinds: [], bodyKeys: [], headerNames: [], ...o });
    const entry = (o) => ({ type: 'XHR', method: 'POST', url: 'https://a.example.test/save', headers: {}, postData: '{"a":1}', pattern: null, reason: 'write', answered: true, ...o });
    const m = minimal();
    const bw = m.blockWrites;
    bw.leftPage = { navigated: true, scriptsOff: { in: 1, of: 2 }, frames: { navigated: 0, of: 3 }, intercepted: 4, error: null };
    bw.uncovered = [
        { kind: 'other tab of the site', reason: 'r', targetId: 'T1', url: 'https://a.example.test/tab' }, { kind: 'other tab of the site', reason: 'r', targetId: 'T2', url: 'https://a.example.test/tab' },
        { kind: 'open WebSocket', reason: 'r', targetId: null, url: 'wss://a.example.test/ws' },
    ];
    bw.beforeArming = [group({ method: 'POST', path: '/b' }), group({ method: 'PUT', path: '/a' }), group({ method: 'PUT', path: '/b' }), group({ method: 'DELETE', path: '/b' })];
    bw.afterWindow = [group({ path: '/late', count: 3 })];
    bw.notCovered = ['open WebSocket', 'open WebSocket', 'the connection to the tab was lost']; // (a file of another writer, or edited: the same sentence twice is said once with its count)
    bw.notFailed = [{ method: 'POST', host: 'a.example.test', path: '/p', error: 'e' }, { method: 'POST', host: 'a.example.test', path: '/p', error: 'e' }];
    bw.attached = [{ kind: 'iframe', url: 'https://a.example.test/f' }, { kind: 'iframe', url: 'https://a.example.test/g' }, { kind: 'service_worker', url: 'https://a.example.test/w' }];
    m.blockedRaw = [entry({ answered: null }), entry({ url: 'https://a.example.test/save2', postDataMissing: true, postDataPartsMissing: 1 }), entry({ url: 'https://a.example.test/save2', postDataMissing: true, postDataPartsMissing: 2 })];
    const lines = tool.summarize(m).split('\n');
    const at = (line) => { const i = lines.indexOf(line); assert.ok(i >= 0, `missing line: ${line}`); return i; };
    at('blockWrites: leftPage navigated yes | scriptsOff in 1 of 2 | frames navigated 0 of 3 | intercepted 4 | error no');
    assert.ok(at('== uncovered: 3 item(s)') < at('open WebSocket x1 | a.example.test /ws'), 'the head line says three items');
    assert.ok(at('open WebSocket x1 | a.example.test /ws') < at('other tab of the site x2 | a.example.test /tab'), 'two alike are one line, counted twice');
    // path first, then method: PUT /a comes before DELETE /b, which comes before POST /b and PUT /b
    const order = ['PUT /a x1', 'DELETE /b x1', 'POST /b x1', 'PUT /b x1'].map((start) => lines.findIndex((l) => l.startsWith(`${start} | host a.example.test`)));
    assert.ok(order.every((i) => i >= 0) && order.every((i, k) => k === 0 || order[k - 1] < i), `the order of the groups: ${order}`);
    assert.match(lines.find((l) => l.startsWith('blockWrites: escaped')), /\| notFailed 2 \|/, 'two entries of notFailed are two, alike or not');
    at('notCovered (2):');
    assert.ok(at('  - open WebSocket x2') < at('  - the connection to the tab was lost'), 'the same sentence twice is one line with its count, in the order of the words');
    at('notFailed (1):');
    at('  - POST a.example.test /p x2');
    assert.match(lines.find((l) => l.startsWith('blockWrites: bypassServiceWorker')), /\| attached 3 \(iframe x2, service_worker x1\)$/);
    assert.match(lines.find((l) => l.startsWith('POST /save x1 |')), /\| answered unconfirmed x1 \|/, 'an answer that never came is not "no"');
    assert.match(lines.find((l) => l.startsWith('POST /save2 x2 |')), /\| body-incomplete 2 \(parts missing 3\)$/, 'two bodies, one and two parts missing');
    assert.ok(lines.some((l) => l.startsWith('recap: complete yes | interceptedWrites 0 | blockedRaw 3 | escaped 0 | notFailed 2 | afterWindow 3 | connectionLost no | uncovered 3 |')), 'the recap repeats the numbers that decide a stop');
});

test('summarize: what is cut says what it cuts — hidden groups say how many requests they hold by method, a long list of names and a long list of shapes say how many more there are', () => {
    const group = (o) => ({ method: 'POST', host: 'a.example.test', path: '/p', type: 'XHR', count: 1, statuses: [], queryKeys: [], bodyKinds: [], bodyKeys: [], headerNames: [], ...o });
    const entry = (o) => ({ type: 'XHR', method: 'POST', url: 'https://a.example.test/save', headers: {}, postData: '{"a":1}', pattern: null, reason: 'write', answered: true, ...o });
    const m = minimal();
    // 83 groups: the last three by path are cut — 1 POST and 2 PUT, 7 requests of the PUT
    m.blockWrites.beforeArming = Array.from({ length: 83 }, (_, i) => group({ method: i === 80 || i === 82 ? 'PUT' : 'POST', path: `/p${String(i).padStart(2, '0')}`, count: i === 80 ? 2 : i === 82 ? 5 : 1 }));
    // 83 uncovered items: two open WebSockets, then 81 other tabs; the last three tabs are cut
    m.blockWrites.uncovered = [
        ...[0, 1].map((i) => ({ kind: 'open WebSocket', reason: 'r', targetId: null, url: `wss://a.example.test/w${i}` })),
        ...Array.from({ length: 81 }, (_, i) => ({ kind: 'other tab of the site', reason: 'r', targetId: `T${i}`, url: `https://a.example.test/t${String(i).padStart(2, '0')}` })),
    ];
    // 30 body keys in one group
    m.notBlocked = [group({ path: '/keys', bodyKinds: ['json'], bodyKeys: Array.from({ length: 30 }, (_, i) => `k${String(i).padStart(2, '0')}`) })];
    // 7 different bodies for one path
    m.blockedRaw = Array.from({ length: 7 }, (_, i) => entry({ postData: JSON.stringify({ [`a${i}`]: 1 }) }));
    const text = tool.summarize(m);
    const lines = text.split('\n');
    assert.equal(lines.filter((l) => /^(POST|PUT) \/p\d\d x/.test(l)).length, 80, 'eighty groups are printed in the one list');
    assert.ok(lines.includes('... and 3 more group(s) (8 request(s): POST x1, PUT x7)'), 'and the three that are cut hold eight requests: one POST, seven by PUT');
    assert.ok(lines.includes('== uncovered: 83 item(s)'));
    assert.ok(lines.includes('... and 3 more line(s) (3 item(s): other tab of the site x3)'), 'the cut of the uncovered list names the kinds it holds');
    assert.equal(lines.filter((l) => /^(open WebSocket|other tab of the site) x1 \| a\.example\.test \/[wt]\d+$/.test(l)).length, 80);
    const keys = lines.find((l) => l.startsWith('POST /keys x1 |'));
    assert.match(keys, /\| body json: k00, k01, .*, k23, …\+6$/, 'twenty-four names and six more');
    assert.ok(lines.includes('    body …+2 more shape(s)'), 'five shapes printed, two more');
    assert.equal(lines.filter((l) => /^    body x1: json \{a\d:num\}$/.test(l)).length, 5);
});

test('the CLI of the file on a result of the real writer with a canary in every slot: the process\'s stdout and stderr, its exit code, and the same bytes as the call inside this process', async () => {
    const base = await run0();
    plantExtras(base.result, base.canaries);
    const file = put(base.result);
    const child = spawnSync(process.execPath, ['--import', HERMETIC, TOOL, file], { encoding: 'utf8', timeout: 60000 });
    assert.equal(child.status, 0, child.stderr);
    assert.equal(child.stderr, '');
    assert.equal(child.stdout, run([file]).out);
    assert.deepEqual(base.canaries.leaks(child.stdout), []);
    assert.ok(child.stdout.length > 1500);
    // a refused file of the same kind: the exit path of a real process holds no canary either
    const refused = put(JSON.stringify(base.result).slice(0, 5000));
    const bad = spawnSync(process.execPath, ['--import', HERMETIC, TOOL, refused], { encoding: 'utf8', timeout: 60000 });
    assert.equal(bad.status, 3);
    assert.equal(bad.stdout, '');
    assert.equal(bad.stderr, 'capture-names: the file is not JSON\n');
    assert.deepEqual(base.canaries.leaks(bad.stdout + bad.stderr), []);
});

// ---- the canary matrix

test('canary matrix: the result file of run 0 written by the real writer, with a canary in every slot a page fills, and more planted in the slots only a hand-edited file would hold — nothing of any canary is printed, anywhere', async () => {
    const base = await run0();
    const c = base.canaries;
    // not vacuous: the writer keeps the canaries it keeps, and drops the ones it drops
    const written = fs.readFileSync(base.file, 'utf8');
    for (const item of c.items) {
        if (item.expect === 'file') assert.ok(written.includes(item.text), `the writer should have kept: ${item.slot}`);
        if (item.expect === 'dropped') assert.ok(!written.includes(item.text), `the writer should have dropped: ${item.slot}`);
    }
    assert.ok(c.items.filter((i) => i.expect === 'file').length >= 25);
    const before = c.items.length;
    plantExtras(base.result, c);
    const file = put(base.result);
    const text = fs.readFileSync(file, 'utf8');
    for (const item of c.items.slice(before)) assert.ok(text.includes(item.text), `planted but not in the file: ${item.slot}`);
    assert.ok(c.items.length - before >= 35, 'many slots');
    const r = run([file]);
    assert.equal(r.code, 0, r.err);
    assert.equal(r.err, '');
    assert.deepEqual(c.leaks(r.out), [], 'the output');
    assert.deepEqual(c.leaks(JSON.stringify(tool.digest(JSON.parse(text)))), [], 'the digest the output is made from');
    assert.ok(r.out.length > 1500, 'and there is something printed');
    // the names that are meant to be printed are printed
    for (const shown of ['/ad/api/send-self-customer-award', '/ad/api/plan/update', '/ad/api/pkg/save', '/ad/api/upload', '/ad/api/deep', 'plan_id', 'send-self-customer-award', 'other tab of the site', 'shared worker of the site']) {
        assert.ok(r.out.includes(shown), `should be printed: ${shown}`);
    }
});

test('canary matrix: the same canaries in a file that has the real writer\'s cookie and authorization values dropped, and in one whose every string slot is a canary of one kind — the output holds none', async () => {
    const base = await run0();
    const c = base.canaries;
    const r = run([put(base.result)]);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(c.leaks(r.out), []);
    // every string anywhere in the file replaced by a canary of a name-safe kind (digits): none of them is printed in any slot, value or name
    const flood = canaryRegistry();
    const replaced = JSON.parse(JSON.stringify(base.result), (key, value) => (typeof value === 'string' ? flood.plant(`string at ${key}`, 'id') : value));
    const out = run([put(replaced)]);
    assert.ok(out.code === 0 || out.code === 3, out.err);
    assert.deepEqual(flood.leaks(out.out), []);
    assert.deepEqual(flood.leaks(out.err), []);
});

test('canary matrix: wrong types in every slot — null, a number, a negative, a fraction, a string, an array, an object, a boolean, each carrying a canary — never throw and never print a canary', async (t) => {
    const flood = canaryRegistry();
    const idCanary = flood.plant('replacement digits', 'id');
    const tokenCanary = flood.plant('replacement token', 'token');
    const weirdCanary = flood.plant('replacement weird', 'weird');
    const DELETE = Symbol('the slot is missing');
    const replacements = [null, undefined, DELETE, 5, -1, 1.5, -0, Number.NaN, Infinity, 1e999, 'NaN', 'undefined', 'null', true, false, idCanary, tokenCanary, weirdCanary, Number(idCanary), [idCanary], [[tokenCanary]], { [idCanary]: tokenCanary }, { k: [weirdCanary] }, [], {}];
    const base = minimal();
    // a small file with something in every list, so that every slot exists
    Object.assign(base, {
        landing: { page: 'https://a.example.test/p', onLoginPage: false }, logoutCalls: ['a.example.test/logout'], block: ['t'], driver: { ran: true },
        blockedRaw: [{ type: 'XHR', method: 'POST', url: 'https://a.example.test/p/q?k=v&a=%3Cdropped,%2024%20chars%3E', headers: { 'Content-Type': 'application/json' }, postData: '{"k":{"a":[1]}}', postDataBytes: 5, postDataMissing: true, postDataPartsMissing: 1, pattern: 'p', reason: 'pattern', answered: true, answerError: 'e', context: { kind: 'iframe', url: 'https://b.example.test/f' }, leaving: true }],
        notBlocked: [{ method: 'POST', host: 'a.example.test', path: '/p', type: 'XHR', count: 2, statuses: [], queryKeys: ['k'], bodyKinds: ['json'], bodyKeys: ['k'], headerNames: ['h'] }],
    });
    Object.assign(base.blockWrites, {
        notCovered: ['open WebSocket', '2 request(s) that escaped'], uncovered: [{ kind: 'other tab of the site', reason: 'r', targetId: 'T', url: 'https://a.example.test/t' }],
        beforeArming: base.notBlocked, escaped: base.notBlocked, afterWindow: base.notBlocked, servedByServiceWorker: base.notBlocked, notFailed: [{ method: 'POST', host: 'a.example.test', path: '/p', error: 'e' }],
        attached: [{ kind: 'iframe', url: 'https://b.example.test/f' }], websocketFrames: [{ url: 'wss://a.example.test/w', frames: 3, bytes: 9 }], leftPage: { navigated: true, scriptsOff: { in: 1, of: 1 }, frames: { navigated: 0, of: 0 }, intercepted: 0, error: null },
        logoutGuard: { active: true, intercepted: 0 },
    });
    base.blockWrites.beforeArming = [{ ...base.notBlocked[0], via: ['page'], statuses: [200], failures: ['net::ERR_FAILED'] }];
    base.blockWrites.escaped = base.blockWrites.afterWindow = base.blockWrites.beforeArming;
    base.notSent = [{ ...base.notBlocked[0], via: ['page'], failures: ['net::ERR_FAILED (PreflightInvalidStatus)'], why: ['its CORS preflight was refused (PreflightInvalidStatus)'] }];
    const paths = [];
    const walk = (node, at) => {
        paths.push(at);
        if (node !== null && typeof node === 'object' && at.length < 5) for (const k of Object.keys(node)) walk(node[k], [...at, k]);
    };
    walk(base, []);
    assert.ok(paths.length > 100, `slots (${paths.length})`);
    const problems = [];
    let runs = 0;
    for (const at of paths) {
        if (at.length === 0) continue;
        for (const replacement of replacements) {
            const copy = structuredClone(base);
            let node = copy;
            for (const k of at.slice(0, -1)) node = node[k];
            if (replacement === DELETE) delete node[at.at(-1)]; else node[at.at(-1)] = structuredClone(replacement);
            runs += 1;
            let text;
            try { text = tool.summarize(copy); } catch (error) { problems.push(`${at.join('.')} <- ${JSON.stringify(replacement)}: threw ${error?.constructor?.name}`); continue; }
            const leaked = flood.leaks(text);
            if (leaked.length) problems.push(`${at.join('.')} <- ${JSON.stringify(replacement)}: ${leaked.join('; ')}`);
        }
    }
    t.diagnostic(`${paths.length} slots x ${replacements.length} replacements = ${runs} runs of summarize()`);
    assert.ok(runs > 3000, `runs (${runs})`);
    assert.deepEqual(problems.slice(0, 10), []);
});

test('canary matrix: the same wrong types in every slot, this time through a file and the command line — whatever comes out on stdout or stderr holds no canary, the exit code is 0 or 3, and nothing is thrown', (t) => {
    const flood = canaryRegistry();
    const idCanary = flood.plant('replacement digits', 'id');
    const tokenCanary = flood.plant('replacement token', 'token');
    const weirdCanary = flood.plant('replacement weird', 'weird');
    const valueCanary = flood.plant('replacement text in a place that takes no text', 'id');
    const base = goldenResult();
    const paths = [];
    const walk = (node, at) => {
        paths.push(at);
        if (node !== null && typeof node === 'object' && at.length < 5) for (const k of Object.keys(node)) walk(node[k], [...at, k]);
    };
    walk(base, []);
    const file = put(base);
    const codes = new Map();
    for (const at of paths) {
        if (at.length === 0) continue;
        for (const replacement of [null, -1, 1.5, idCanary, tokenCanary, weirdCanary, Number(idCanary), [valueCanary], { [valueCanary]: [tokenCanary] }, []]) {
            const copy = structuredClone(base);
            let node = copy;
            for (const k of at.slice(0, -1)) node = node[k];
            node[at.at(-1)] = replacement;
            fs.writeFileSync(file, JSON.stringify(copy));
            let r;
            try { r = run([file]); } catch (error) { assert.fail(`${at.join('.')} <- ${JSON.stringify(replacement)}: threw ${error?.constructor?.name}`); }
            codes.set(r.code, (codes.get(r.code) ?? 0) + 1);
            assert.ok(r.code === 0 || r.code === 3, `${at.join('.')}: exit ${r.code}`);
            assert.deepEqual(flood.leaks(r.out), [], `${at.join('.')} <- ${JSON.stringify(replacement)}: stdout`);
            assert.deepEqual(flood.leaks(r.err), [], `${at.join('.')} <- ${JSON.stringify(replacement)}: stderr`);
        }
    }
    t.diagnostic(`through the command line: ${[...codes].map(([code, n]) => `${n} runs ended with ${code}`).join(', ')}`);
    assert.ok(codes.get(0) > 500 && codes.get(3) > 20, `both outcomes happen (${JSON.stringify([...codes])})`);
});

test('hostile sizes and depths: 50 levels of nesting, a megabyte string, ten thousand entries, a name of ten thousand characters — handled, bounded, and nothing of the file in the output', async () => {
    const flood = canaryRegistry();
    const secret = flood.plant('a big value');
    const deepKey = flood.plant('a deep key', 'id');
    const m = minimal();
    const entry = (i) => ({ type: 'XHR', method: 'POST', url: `https://a.example.test/p/${i}?k=${secret}`, headers: { [`h${i}`]: secret }, postData: JSON.stringify(deepBody(50, secret, deepKey)), pattern: null, reason: 'write', answered: true });
    m.blockedRaw = Array.from({ length: 10000 }, (_, i) => entry(i % 50));
    m.blockedRaw.push({ ...entry(1), url: `https://a.example.test/${'x'.repeat(10000)}`, postData: secret.repeat(100000), headers: { ['k'.repeat(10000)]: secret } });
    const started = Date.now();
    const out = tool.summarize(m);
    assert.ok(Date.now() - started < 20000, 'bounded');
    assert.deepEqual(flood.leaks(out), []);
    assert.ok(out.split('\n').length < 400, `the output stays short (${out.split('\n').length} lines)`);
    assert.ok(out.length < 60000, `and small (${out.length} characters)`);
});

// ---- what the tool does not do

test('the tool writes nothing, contacts nothing and reads no file but the one it is given', () => {
    const file = put(minimal());
    const writers = ['writeFileSync', 'appendFileSync', 'createWriteStream', 'mkdirSync', 'renameSync', 'unlinkSync', 'rmSync', 'rmdirSync', 'writeSync', 'copyFileSync', 'truncateSync', 'chmodSync', 'utimesSync', 'symlinkSync', 'linkSync', 'ftruncateSync', 'fchmodSync', 'mkdtempSync', 'cpSync', 'futimesSync'];
    const saved = new Map();
    const calls = [];
    for (const name of writers) { saved.set(name, fs[name]); fs[name] = (...args) => { calls.push(name); throw new Error(`the tool must not call fs.${name}`); }; }
    const opened = [];
    const readers = [];
    const realOpen = fs.openSync;
    const realReadFile = fs.readFileSync;
    const realReaddir = fs.readdirSync;
    const connections = [];
    const realConnect = net.Socket.prototype.connect;
    fs.openSync = (p, ...rest) => { opened.push([String(p), rest[0]]); return realOpen(p, ...rest); };
    fs.readFileSync = (p, ...rest) => { readers.push(String(p)); return realReadFile(p, ...rest); };
    fs.readdirSync = (...args) => { readers.push('readdir'); return realReaddir(...args); };
    net.Socket.prototype.connect = function spy(...args) { connections.push(args); return realConnect.apply(this, args); };
    let r;
    try { r = run([file]); } finally {
        for (const [name, fn] of saved) fs[name] = fn;
        fs.openSync = realOpen; fs.readFileSync = realReadFile; fs.readdirSync = realReaddir; net.Socket.prototype.connect = realConnect;
    }
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(calls, []);
    assert.deepEqual(opened.map(([p]) => p), [file], 'one file opened: the one given');
    const flags = opened[0][1];
    assert.equal(typeof flags, 'number');
    assert.equal(flags & (fs.constants.O_WRONLY | fs.constants.O_RDWR | fs.constants.O_CREAT | fs.constants.O_TRUNC | fs.constants.O_APPEND), 0, 'for reading only');
    assert.notEqual(flags & fs.constants.O_NOFOLLOW, 0, 'a link swapped in after the check is not followed');
    assert.notEqual(flags & fs.constants.O_NONBLOCK, 0, 'and a fifo swapped in after the check is not waited on');
    assert.deepEqual(readers, [], 'and no other read');
    assert.deepEqual(connections, []);
});

test('the source of the tool imports nothing that could reach a network, a browser, another process or a file writer', () => {
    const source = fs.readFileSync(TOOL, 'utf8');
    const imports = [...source.matchAll(/^import .* from '([^']+)'/gm)].map((m) => m[1]).sort();
    assert.deepEqual(imports, ['node:fs', 'node:path', 'node:url']);
    for (const banned of [/\bfetch\(/, /WebSocket\(/, /XMLHttpRequest/, /child_process/, /node:net/, /node:http/, /node:dns/, /node:tls/, /\bimport\(/, /\brequire\(/, /process\.env/, /process\.stdin/, /writeFile|appendFile|createWriteStream|mkdir|unlink|rename|copyFile|truncate/]) {
        assert.doesNotMatch(source, banned);
    }
});

test('neither tool of the evidence campaign is reachable from a registered command: nothing in src/ or bin/ names them or imports from tools/', () => {
    const hits = [];
    const walk = (dir) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            const p = path.join(dir, entry.name);
            if (entry.isDirectory()) walk(p);
            else if (/\.(mjs|js|json)$/.test(entry.name)) {
                const text = fs.readFileSync(p, 'utf8');
                if (/capture-names|with-identity|(?:from|import\()\s*['"](?:\.\.?\/)+tools\//.test(text)) hits.push(path.relative(ROOT, p));
            }
        }
    };
    walk(path.join(ROOT, 'src'));
    walk(path.join(ROOT, 'bin'));
    assert.deepEqual(hits, []);
    const cli = fs.readFileSync(path.join(ROOT, 'src/cli.mjs'), 'utf8');
    assert.doesNotMatch(cli, /capture-names|with-identity/);
});

test('the output is a function of the names and shapes: the same on a second run, with the lists in another order, and with another modification time', async () => {
    const base = await run0();
    plantExtras(base.result, base.canaries);
    const file = put(base.result);
    const first = run([file]);
    fs.utimesSync(file, new Date(2001, 1, 1), new Date(2001, 1, 1));
    assert.deepEqual(run([file]), first);
    const shuffled = structuredClone(base.result);
    for (const list of [shuffled.blockedRaw, shuffled.notBlocked, shuffled.block, shuffled.blockWrites.beforeArming, shuffled.blockWrites.uncovered, shuffled.blockWrites.escaped, shuffled.blockWrites.notCovered, shuffled.blockWrites.notFailed, shuffled.blockWrites.attached]) list.reverse();
    assert.deepEqual(run([put(shuffled)]), first, 'sorted by name, not by the order of the file');
    assert.doesNotMatch(first.out, /\b20\d\d-\d\d-\d\d|T\d\d:\d\d:\d\d/, 'no date or time');
});

test('summarize: an uncovered kind that is free text (a hand-edited file) is said as <other kind>, never in its own words', () => {
    const m = minimal();
    m.blockWrites.uncovered = [{ kind: 'a free text kind', reason: 'r', targetId: null, url: 'https://a.example.test/x' }];
    const text = tool.summarize(m);
    assert.match(text, /<other kind>/);
    assert.doesNotMatch(text, /free text/);
});

test('the CLI of the file: a reader that goes away early (| head) on a long output leaves exit 0 and an empty stderr — no stack', async () => {
    const { spawn } = await import('node:child_process');
    const entry = (o) => ({ type: 'XHR', method: 'POST', url: 'https://a.example.test/save', headers: {}, postData: '{"a":1}', pattern: null, reason: 'write', answered: true, ...o });
    const m = minimal();
    // 80 groups, 5 bodies of 40 keys each: far more than a pipe holds (about 64 KiB)
    m.blockedRaw = [];
    for (let g = 0; g < 80; g += 1) for (let s = 0; s < 5; s += 1) m.blockedRaw.push(entry({ url: `https://a.example.test/p${String(g).padStart(2, '0')}`, postData: JSON.stringify(Object.fromEntries(Array.from({ length: 40 }, (_, k) => [`field${s}_${k}`, 1]))) }));
    assert.ok(tool.summarize(m).length > 128 * 1024, 'the output is longer than a pipe holds');
    const file = put(m);
    const child = spawn(process.execPath, ['--import', HERMETIC, TOOL, file], { stdio: ['ignore', 'pipe', 'pipe'] });
    let err = '';
    child.stderr.on('data', (d) => { err += d; });
    child.stdout.once('data', () => child.stdout.destroy());
    const code = await new Promise((resolve) => child.on('close', resolve));
    assert.equal(code, 0, err);
    assert.equal(err, '');
});

