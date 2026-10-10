import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as planEditDetail from '../src/commands/qianchuan/plan-edit-detail.mjs';
import * as planEditFormAigc from '../src/commands/qianchuan/plan-edit-form-aigc.mjs';
import * as planEditProducts from '../src/commands/qianchuan/plan-edit-products.mjs';
import * as planEditQcpx from '../src/commands/qianchuan/plan-edit-qcpx.mjs';
import * as planEditSchedule from '../src/commands/qianchuan/plan-edit-schedule.mjs';
import * as planEditStart from '../src/commands/qianchuan/plan-edit-start.mjs';
import { pageFactory, runAt } from './qianchuan-edit-overall-helpers.mjs';

// What the help of the six form-level edit commands says about a 乘方 plan (I1 and I2 of the coordinator's reading of the help texts): a 乘方 plan is NOT among the plans the run refuses — it takes the
// 乘方 branch, described in the paragraph below the sentence that lists the refusals — and plan-edit-detail's help describes what the command reads of a 乘方 plan. Every id here is made up.

const helpOf = async (module, name) => (await runAt(['--help'], module, name, pageFactory(() => ({})))).out.replace(/\s+/g, ' ');

test('I2: the help of the four whole-form commands does not list 乘方 among the plans the run refuses — it says a 乘方 plan takes the 乘方 branch described below', async () => {
    for (const [module, name] of [[planEditQcpx, 'plan-edit-qcpx'], [planEditFormAigc, 'plan-edit-form-aigc'], [planEditStart, 'plan-edit-start'], [planEditProducts, 'plan-edit-products']]) {
        const flat = await helpOf(module, name);
        assert.doesNotMatch(flat, /\(放量, 乘方, 全店托管/, `${name}: 乘方 is not a refusal`);
        assert.match(flat, /a 乘方 plan is not one of these refusals: it takes the 乘方 branch described below/, name);
        assert.ok(flat.indexOf('it takes the 乘方 branch described below') < flat.indexOf('乘方 plans (adlabScene 1): a plan whose first read'), `${name}: the sentence stands above the paragraph it points to`);
    }
});

test('I2: no help text, note or comment of the six command sources and the edit-form modules still says a 乘方 plan is refused or not written by these commands', () => {
    const dir = new URL('../src/commands/qianchuan/', import.meta.url);
    const files = ['plan-edit-detail', 'plan-edit-qcpx', 'plan-edit-form-aigc', 'plan-edit-start', 'plan-edit-products', 'plan-edit-schedule', 'edit-form-write', 'edit-form-body', 'edit-form-detail', 'edit-form-reads'];
    const stale = [
        /\(放量, 乘方, 全店托管/, /a 乘方 plan is BLOCKED \(nothing sent\), whatever its end date/, /\(a 放量 or 推直播间 plan, a 乘方 plan, or any other block above\) is BLOCKED/,
        /whose form is not copied'\);/, /whose form this tool does not build\. So a 乘方 plan/,
    ];
    for (const f of files) {
        const text = fs.readFileSync(new URL(`${f}.mjs`, dir), 'utf8');
        for (const re of stale) assert.doesNotMatch(text, re, `${f}.mjs: ${re}`);
    }
});

test('I1: the help of plan-edit-detail has its 乘方 paragraph — the second read with the multi edit page\'s own request, scene: overall, the pairs with the 抖音号 id plan-edit-products --pair takes, aweme, and editForm.reasons judged from the detail alone', async () => {
    const flat = await helpOf(planEditDetail, 'plan-edit-detail');
    assert.match(flat, /乘方 plans: a plan whose first GET \(adDetail\) says adlabScene 1 is read once more with the multi edit page's own request \(POST \/ad\/api\/creation\/v1\/ad\/adDetailSectional\)/);
    assert.match(flat, /scene: overall/);
    assert.match(flat, /pairs \(one per product and 抖音号, with the 抖音号's user id — the id plan-edit-products --pair takes; a write command's result prints an index instead\)/);
    assert.match(flat, /aweme \(bound, distinct, multi, noAweme, autoPull, brother\)/);
    assert.match(flat, /editForm\.reasons is what the 乘方 branch of the write commands refuses, judged from this detail alone/);
    assert.match(flat, /scene neither 0 nor 1/);
    assert.match(flat, /for real on 2026-10-11/);
});
