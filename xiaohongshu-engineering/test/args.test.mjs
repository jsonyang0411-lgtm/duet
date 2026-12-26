// The option parser (src/args.mjs): the shapes every command relies on, and `once` — a single-object option given twice is a usage error, not "the last one wins".

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseArgs } from '../src/args.mjs';
import * as channelItem from '../src/commands/channel-item.mjs';
import * as channelItems from '../src/commands/channel-items.mjs';
import * as directPlan from '../src/commands/direct-plan.mjs';
import * as directPlans from '../src/commands/direct-plans.mjs';
import * as itemDelete from '../src/commands/item-delete.mjs';

const usage = (e) => e.code === 'USAGE' && e.exitCode === 2;

test('values, booleans, lists and positionals; an unknown option is a usage error', () => {
    const spec = { a: { type: 'string' }, b: { type: 'boolean' }, c: { type: 'list' } };
    assert.deepEqual(parseArgs(['--a', 'x', '--b', '--c', '1', '--c=2', 'pos'], spec), { opts: { a: 'x', b: true, c: ['1', '2'] }, positionals: ['pos'] });
    assert.deepEqual(parseArgs(['--a=y', '--b=false'], spec).opts, { a: 'y', b: false });
    assert.throws(() => parseArgs(['--nope'], spec), usage);
    assert.throws(() => parseArgs(['--a'], spec), usage);
});

test('a string option without `once` still takes the last value (the existing behaviour of every other command)', () => {
    assert.equal(parseArgs(['--a', '1', '--a', '2'], { a: { type: 'string' } }).opts.a, '2');
});

test('once: a single-object option given twice (in either spelling) is refused, given once is as before, and lists are not affected', () => {
    const spec = { 'item-id': { type: 'string', once: true }, 'sku-id': { type: 'list' } };
    assert.equal(parseArgs(['--item-id', 'A'], spec).opts['item-id'], 'A');
    assert.equal(parseArgs(['--item-id=A'], spec).opts['item-id'], 'A');
    for (const argv of [['--item-id', 'A', '--item-id', 'B'], ['--item-id=A', '--item-id=B'], ['--item-id', 'A', '--item-id=A']]) {
        assert.throws(() => parseArgs(argv, spec), (e) => usage(e) && /--item-id is given twice: it names one object/.test(e.message), argv.join(' '));
    }
    assert.deepEqual(parseArgs(['--sku-id', '1', '--sku-id', '2'], spec).opts['sku-id'], ['1', '2']);
});

test('the commands that create, change or delete one object take the options that name it once: a repeated id or action is a usage error, whichever command it is given to', () => {
    const named = [
        [channelItem, ['action', 'main-item', 'item-id']], [channelItems, ['item-id', 'main-item']], [directPlan, ['action', 'group-id']], [directPlans, ['item-id', 'group-id']], [itemDelete, ['item-id']],
    ];
    for (const [mod, names] of named) {
        for (const name of names) {
            assert.equal(mod.options[name].once, true, `${name} names one object`);
            assert.throws(() => parseArgs([`--${name}`, 'A', `--${name}`, 'B'], mod.options), (e) => usage(e) && new RegExp(`--${name} is given twice`).test(e.message), name);
            assert.equal(parseArgs([`--${name}`, 'A'], mod.options).opts[name], 'A');
        }
    }
    // what is a value, not an object, keeps the last one as every other command does
    assert.equal(parseArgs(['--title', 'x', '--title', 'y'], channelItem.options).opts.title, 'y');
});
