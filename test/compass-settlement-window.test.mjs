import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SITES } from '../src/sites.mjs';
import * as settlementWindow from '../src/commands/compass/settlement-window.mjs';
import { checkPicker, configRequest } from '../src/commands/compass/date-windows.mjs';
import { assertConfigRequest } from './compass-picker-fixtures.mjs';

// src/commands/compass/settlement-window.mjs names the two date pickers of the 罗盘 结算分析 page, which ask GET /compass_api/config_center/date_range_v3 with scene_key - not data_range_v2 (capture
// settlement.json, 2026-09-28, records 62 and 68). It holds the two scene keys and nothing else: the request, the window, the note and the failures are the shared picker code's (picker-window.mjs,
// date-windows.mjs PICKER_ENDPOINTS), which every converted command goes through. Offline.

const site = SITES.compass;
const OVERVIEW = { endpoint: 'date_range_v3', sceneKey: 'trade_shop_trade_income_expense_overview' };
const AD = { endpoint: 'date_range_v3', sceneKey: 'trade_income_expense_ad_analysis' };

test('the two pickers of the page are the foundation\'s date_range_v3 pickers, named by the scene keys the page code and the capture show, frozen', () => {
    assert.deepEqual(settlementWindow.OVERVIEW_PICKER, OVERVIEW);
    assert.deepEqual(settlementWindow.AD_PICKER, AD);
    assert.equal(Object.isFrozen(settlementWindow.OVERVIEW_PICKER) && Object.isFrozen(settlementWindow.AD_PICKER), true);
});

test('settlement-window.mjs holds the two pickers and nothing else - no reader of the configuration of its own, no second copy of the request, no path', () => {
    assert.deepEqual(Object.keys(settlementWindow).sort(), ['AD_PICKER', 'OVERVIEW_PICKER']);
});

test('each picker is one the shared picker code accepts as a date_range_v3 picker, and the request it builds is the captured one byte for byte: GET, scene_key alone, x-e2e-platform and Agw-Js-Conv, no body', () => {
    for (const [picker, want] of [[settlementWindow.OVERVIEW_PICKER, OVERVIEW], [settlementWindow.AD_PICKER, AD]]) {
        assert.equal(checkPicker(picker).name, 'date_range_v3');
        const request = configRequest(site, picker);
        assertConfigRequest(request, want);
        // the request in full, as the family's own reader built it before the shared code took over (the whole object the transport is handed)
        assert.deepEqual(request, {
            method: 'GET', url: `https://compass.jinritemai.com/compass_api/config_center/date_range_v3?scene_key=${want.sceneKey}`,
            headers: [['x-e2e-platform', 'compass'], ['Agw-Js-Conv', 'str']], body: null, bodyType: null, sentQueryKeys: ['scene_key'],
        });
    }
});
