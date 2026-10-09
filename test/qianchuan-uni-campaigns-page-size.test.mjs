// `qianchuan uni-campaigns --page-size`: the plan list's list-required answered page_size 50 and 100 when they were tried live (2026-10-09); the command allows at most 100.
// Its code is not changed by the concurrent paging work (it reads each view one page after another); only its help is. The platform here is a stand-in; every id is made up.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { main } from '../src/cli.mjs';
import * as uniCampaigns from '../src/commands/qianchuan/uni-campaigns.mjs';

const COMMANDS = { qianchuan: { 'uni-campaigns': uniCampaigns } };
const answerOf = (ads, totalNum) => ({ data: { adInfos: ads, adStatsMap: {}, adGoodsMap: {}, moduleErrors: {}, sessionId: 's', pagination: { page: 1, pageSize: 10, totalNum } }, status_code: 0, message: 'success' });
const ad = (id) => ({
    id, name: `plan ${id}`, marGoal: 1, smartBidType: 0, budget: '1230000', budgetMode: 0, ecpRoi2Goal: 2, externalActionName: 'x', adOptType: 0, adDeliveryType: 0, adDeliveryName: '投放中',
    frozenReasonType: 0, operation: { optStatusOperation: { editable: true, code: 0, msg: '' } }, createTime: '1790000000', modifyTime: '1790000000',
});

async function run(argv, total = 3) {
    const sent = [];
    const out = [];
    const err = [];
    let made = 0;
    const code = await main(['qianchuan', 'uni-campaigns', '--view', 'product', '--bid', 'custom', '--no-optional', ...argv], {
        stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) }, env: {}, commands: COMMANDS,
        makeTransport: () => {
            made += 1;
            return {
                async request(req) {
                    sent.push(req);
                    const body = JSON.parse(req.body);
                    const from = (body.page - 1) * body.page_size;
                    const ids = Array.from({ length: Math.max(0, Math.min(body.page_size, total - from)) }, (_, i) => String(from + i + 1));
                    return { sent: true, status: 200, text: JSON.stringify(answerOf(ids.map(ad), String(total))), responseURL: req.url, signing: {} };
                },
                async evaluate() { return { aavid: '777', gfversion: '1.0.0.1' }; },
                close() {},
            };
        },
    });
    return { code, out: out.join(''), err: err.join(''), sent, made, json: () => JSON.parse(out.join('')) };
}

test('--page-size 50 and 100 are sent as page_size (both answered live on 2026-10-09); 20 is still the default', async () => {
    for (const [argv, size] of [[[], 20], [['--page-size', '50'], 50], [['--page-size', '100'], 100]]) {
        const r = await run(argv, 120);
        assert.equal(r.code, 0, `${argv.join(' ')}: ${r.err}`);
        assert.ok(r.sent.every((req) => JSON.parse(req.body).page_size === size), `page_size ${size}`);
        assert.equal(r.sent.length, Math.ceil(120 / size), `${Math.ceil(120 / size)} requests of ${size}`);
        assert.deepEqual([r.json().listings[0].returned, r.json().listings[0].complete], [120, true]);
    }
});

test('more than 100 is a usage error before anything is opened', async () => {
    const r = await run(['--page-size', '101']);
    assert.equal(r.code, 2);
    assert.match(r.err, /--page-size must be at most 100/);
    assert.equal(r.made, 0);
    assert.equal(r.sent.length, 0);
});

test('the help says that 50 and 100 answered live (2026-10-09), that 100 is the most (and the default with --scene overall), and that each view is read one page after another', () => {
    const h = uniCampaigns.help.replace(/\s+/g, ' ');
    assert.ok(h.includes('--page-size: at most 100 (default 20; 100 with --scene overall). The 全域 table\'s list-required answered page_size 50 and 100 when they were tried live (2026-10-09, VALIDATION section 36); '
        + 'the 商品乘方 table\'s answered 100 (one page held all of its rows, same section). Each view is read one page after another.'));
    assert.ok(!h.includes('--concurrency'), 'this command offers no --concurrency: its views are read one page after another');
    assert.equal('concurrency' in uniCampaigns.options, false);
});
