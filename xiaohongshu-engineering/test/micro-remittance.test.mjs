// `micro-remittance` (the 小额打款 page, served by the AFTER-SALE frontend), against a simulated platform shaped like the live answers of 2026-10-13: the switch ({micro_remittance_enabled})
// and the frontend's gray lookup (configs + inner success / code). Asserted: what is sent (one GET by default, the gray POST only with --gray, the signing app is the after-sale one), that a
// missing flag is not "off", the page's own words are in the result, and that no payment, switch or record read exists.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isReadRequest } from '../src/read-guard.mjs';
import { decodeXsCommon } from '../src/sign.mjs';
import { FAQ, FRONTEND_GRAY_KEY, OPEN_PAGE, PAGE_VOCABULARY, REMITTANCE_APP, REMITTANCE_PATHS, pageState, readSwitch } from '../src/ark/micro-remittance.mjs';
import * as remitCmd from '../src/commands/micro-remittance.mjs';
import { cli } from './support/cli.mjs';
import { failsWith as failsWithPlatform, mismatch, ok, runWith as runWithPlatform } from './support/http-harness.mjs';

const SWITCH = '/api/edith/micro_remittance/switch';
const GRAY = '/api/edith/after-sales/gray/config/get_by_scene_keys';

function platform(cfg = {}) {
    return (r) => {
        const key = `${r.method} ${r.pathname}`;
        if (key === `GET ${SWITCH}`) return ok(cfg.switch ?? { micro_remittance_enabled: false });
        if (key === `POST ${GRAY}`) return ok(cfg.gray ?? { configs: { after_sale_ark_detail: 1, arbitration: 1, other_key: 0 }, success: true, code: 0 });
        throw new Error(`unexpected request ${key}`);
    };
}
const runWith = (opts, cfg) => runWithPlatform(remitCmd, platform, opts, cfg);
const failsWith = (opts, cfg, check) => failsWithPlatform(remitCmd, platform, opts, cfg, check);

test('the switch: the flag is required (a missing one is not "off"), under either casing; unknown fields are named', () => {
    assert.deepEqual(readSwitch({ micro_remittance_enabled: false }), { enabled: false });
    assert.deepEqual(readSwitch({ microRemittanceEnabled: true }), { enabled: true });
    assert.deepEqual(readSwitch({ micro_remittance_enabled: true, extra: 1 }), { enabled: true, otherFields: ['extra'] });
    for (const bad of [null, {}, { micro_remittance_enabled: 'false' }, { micro_remittance_enabled: null }, { other: true }]) assert.throws(() => readSwitch(bad), mismatch, JSON.stringify(bad));
    assert.throws(() => readSwitch({}), /"micro_remittance_enabled" is not a boolean \(absent\)/);
    assert.throws(() => readSwitch({ micro_remittance_enabled: 'false' }), /is not a boolean/);
});

test('the page states: the pay page when on, the open page (with the button that is never pressed) when off', () => {
    assert.equal(pageState(true).openPage, false);
    assert.match(pageState(true).shows, /pay page/);
    assert.equal(pageState(false).openPage, true);
    assert.match(pageState(false).shows, /never pressed/);
});

test('the page\'s own words are kept: the open page\'s four problems and the FAQ with its amount limits (元), word for word', () => {
    assert.deepEqual(OPEN_PAGE.solves.map((s) => s.title), ['运费补偿', '差价补偿', '商品质量问题补偿', '商品描述差异问题补偿']);
    const limits = FAQ.find((f) => f.title === '小额打款有什么限制？').lines.join('\n');
    for (const piece of ['店铺单日累计打款上限10000元', '单笔打款不超过30元', '全额退款前单笔订单赔付金额不能超过500元', '全额退款后单笔订单赔付金额不能超过200元', '单笔订单最多支持打款20次', '创建时间2年以内']) {
        assert.ok(limits.includes(piece), piece);
    }
    assert.equal(FAQ.find((f) => f.title === '小额打款的金额从哪里支出？').lines[0], '小额打款的出款账户为商家的店铺余额。');
    assert.deepEqual(PAGE_VOCABULARY, {
        compensationType: { 1: 'MICRO_REMITTANCE' },
        reason: { 1: 'COMPENSATION_DIFFERENCE 差价补偿', 2: 'COMPENSATION_FREIGHT 运费补偿', 3: 'COMPENSATION_GOODS 商品质量问题补偿', 4: 'OTHER 其他' },
        operatorRole: { 1: 'MERCHANT', 2: 'STAFF' },
        recordStatus: { 0: 'CREATED', 1: 'PENDING', 2: 'SUCCESS', 3001: 'FAILED_FINANCIAL_NOTIFY', 3002: 'FAILED_RISK_MANAGEMENT' },
    });
});

test('default: ONE request — the switch — signed as the after-sale frontend; the result carries the state, the page\'s state for it and the page\'s words', async () => {
    const { r, h } = await runWith({});
    assert.equal(h.seen.length, 1);
    assert.deepEqual([h.seen[0].method, h.seen[0].pathname, h.seen[0].rawBody], ['GET', SWITCH, null]);
    assert.equal(decodeXsCommon(h.seen[0].headers['x-s-common']).x3, REMITTANCE_APP);
    assert.deepEqual(r.service, { enabled: false });
    assert.equal(r.page.openPage, true);
    assert.equal(r.openPage.title, '小额打款');
    assert.equal(r.faq.length, 5);
    assert.equal(r.gray, undefined);
    assert.ok(r.units.amounts && r.units.source);
    assert.equal(REMITTANCE_PATHS.switch.endsWith('/micro_remittance/switch'), true);
});

test('--gray: the frontend\'s own scene key as one POST body, read through the shared gate reader; a key the answer does not name is null, never "off"', async () => {
    const { r, h } = await runWith({ gray: true });
    assert.equal(h.seen.length, 2);
    assert.deepEqual([h.seen[1].method, h.seen[1].pathname, h.seen[1].rawBody], ['POST', GRAY, `{"scene_keys":["${FRONTEND_GRAY_KEY}"]}`]);
    assert.deepEqual([r.gray.asked, r.gray.switches, r.gray.enabled, r.gray.missing], [[FRONTEND_GRAY_KEY], { after_sale_ark_detail: 1 }, { after_sale_ark_detail: true }, []]);
    assert.deepEqual(r.gray.others, { arbitration: 1, other_key: 0 });
    const absent = await runWith({ gray: true }, { gray: { configs: { other_key: 1 }, success: true, code: 0 } });
    assert.deepEqual([absent.r.gray.switches, absent.r.gray.enabled, absent.r.gray.missing], [{ after_sale_ark_detail: null }, { after_sale_ark_detail: null }, [FRONTEND_GRAY_KEY]]);
});

test('the pay page: when the switch is on the page says so and nothing of the records is asked', async () => {
    const { r, h } = await runWith({}, { switch: { micro_remittance_enabled: true } });
    assert.equal(r.service.enabled, true);
    assert.equal(r.page.openPage, false);
    assert.equal(h.seen.length, 1);
});

test('a changed answer stops the run: no flag, a non-boolean flag, a gray answer whose inner verdict is not success', async () => {
    await failsWith({}, { switch: {} }, mismatch);
    await failsWith({}, { switch: { micro_remittance_enabled: 1 } }, mismatch);
    await failsWith({ gray: true }, { gray: { configs: {}, success: false, code: 0 } }, mismatch);
});

test('nothing is paid or switched: only the registered reads are sent, and the pay flow\'s paths exist nowhere in the command', async () => {
    const { h } = await runWith({ gray: true });
    for (const s of h.seen) assert.equal(isReadRequest(s.method, s.pathname, s.body), true, `${s.method} ${s.pathname}`);
    const fs = await import('node:fs');
    const src = fs.readFileSync(new URL('../src/commands/micro-remittance.mjs', import.meta.url), 'utf8') + fs.readFileSync(new URL('../src/ark/micro-remittance.mjs', import.meta.url), 'utf8');
    for (const word of ['/compensation', 'compensations', 'pre_check', 'method: \'PUT\'', 'method: \'DELETE\'', 'callPlatform(', 'writePlatform(', 'probeRead(', '.request(']) {
        assert.equal(src.replace(/\/\/.*$/gm, '').includes(word), false, `${word} appears outside a comment`);
    }
});

test('--raw: the answers as they are, marked sensitive; through the CLI the command is listed and answers --help', async () => {
    const { out, r, h } = await runWith({ raw: true, gray: true });
    assert.equal(out.sensitive, true);
    assert.ok(h.notes.some((n) => /^\[RAW\]/.test(n)));
    assert.deepEqual(r.raw.microRemittanceSwitch, { micro_remittance_enabled: false });
    const help = await cli(['micro-remittance', '--help'], {});
    assert.equal(help.code, 0);
    assert.match(help.stdout, /micro-remittance/);
});
