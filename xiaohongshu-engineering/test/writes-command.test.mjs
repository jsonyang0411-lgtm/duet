// `writes`: the registry as a command. Local: it never touches the browser.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as cmd from '../src/commands/writes.mjs';
import { listWrites } from '../src/write-guard.mjs';
import { cli, fakeChrome } from './support/cli.mjs';
import { usage } from './support/http-harness.mjs';

test('writes lists every registered write with how far it reaches, how to undo it, what reads it back and whether it was run live', async () => {
    const { result } = await cmd.run({});
    assert.equal(result.count, listWrites().length);
    assert.deepEqual(result.writes.map((w) => w.id), listWrites().map((w) => w.id));
    const stock = result.writes.find((w) => w.id === 'item.stock.adjust');
    assert.deepEqual([stock.request, stock.risk, stock.undo, stock.read, stock.bodyKeys], ['POST /api/edith/product/adjust_sku_stock', 'buyer-visible', 'self', 'stock', ['adjustStockInfo']]);
    assert.equal(typeof stock.evidence, 'string');
    // `retired` appears only on a write that is no longer sent
    for (const w of result.writes) assert.deepEqual(Object.keys(w).sort(), ['bodyKeys', 'evidence', 'id', 'live', 'note', 'read', 'request', ...(w.retired ? ['retired'] : []), 'risk', 'undo'].sort());
    assert.deepEqual(result.writes.filter((w) => w.retired).map((w) => w.id), ['item.price.original_zero'], 'the experiment that is over is the only retired write');
});

test('writes filters by id, by risk and by whether the write was run on the real platform; an unknown id or value is a usage error', async () => {
    assert.deepEqual((await cmd.run({ id: 'ad.r2.create' })).result.writes.map((w) => w.id), ['ad.r2.create']);
    assert.ok((await cmd.run({ risk: 'money' })).result.writes.every((w) => w.risk === 'money'));
    const live = (await cmd.run({ live: 'yes' })).result.writes;
    const notLive = (await cmd.run({ live: 'no' })).result.writes;
    assert.equal(live.length + notLive.length, listWrites().length);
    assert.ok(live.every((w) => w.live) && notLive.every((w) => w.live === null));
    assert.equal((await cmd.run({ risk: 'internal', id: 'ad.r2.create' })).result.count, 0, 'filters combine');
    for (const opts of [{ id: 'ad.nothing' }, { risk: 'harmless' }, { live: 'maybe' }]) await assert.rejects(() => cmd.run(opts), usage, JSON.stringify(opts));
});

test('through the CLI: it runs without a browser and is listed', async () => {
    const chrome = await fakeChrome();
    try {
        const out = await cli(['writes', '--id', 'ad.campaign.status'], { XHS_CDP_ENDPOINT: chrome.endpoint });
        assert.equal(out.code, 0);
        assert.equal(JSON.parse(out.stdout).writes[0].id, 'ad.campaign.status');
        assert.equal((await cli(['writes', '--risk', 'nope'], { XHS_CDP_ENDPOINT: chrome.endpoint })).code, 2);
        assert.equal(chrome.count(), 0);
        assert.match((await cli(['--help'], {})).stdout, /\n  writes /);
    } finally { await chrome.close(); }
});
