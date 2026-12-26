// The reads the 购物粉丝团 commands share (fan-group-items, fan-group-write): the page's own lists and gates, each through `read` (the guarded read of a command: src/read-guard.mjs).
// Every request is the page's: the body keys are built camelCase as the page writes them and converted by the page's own converter (src/ark/wire-case.mjs). Nothing here changes anything.

import { XhsError } from '../errors.mjs';
import { toWire } from '../ark/wire-case.mjs';
import { SWITCH_QUERY, displayBody, readBenefitDisplay, readDisplay, readSwitchType } from '../ark/users.mjs';
import { FANS_PATHS, RULE_TYPE, readBenefitPage, readExclusiveItems, readItemPicker, readRuleGet, readRulePage, readTaskList, readTierList } from '../ark/fan-group-write.mjs';
import { readPages } from './named.mjs';

const POST = { method: 'POST' };

/** tier/list (no body): { tiers, groupName, remainUpdateNum }. */
export async function readTiers(read) {
    return readTierList((await read(FANS_PATHS.tierList, POST)).data);
}

/** task/list (no body): the tasks. */
export async function readTasks(read) {
    return readTaskList((await read(FANS_PATHS.taskList, POST)).data);
}

/** The page's 展示检查 for a rule type: { canDisplay, message }. */
export async function readDisplayGate(read, ruleType) {
    const d = readDisplay((await read(FANS_PATHS.display, { ...POST, body: displayBody(ruleType) })).data, ruleType);
    return { canDisplay: d.canDisplay, message: d.message };
}

/** The group's state as the home page reads it: benefit/display's canDisplay and the query form of switch_type's hasSwitchNewFansGroup. */
export async function readGroupState(read) {
    const benefit = readBenefitDisplay((await read(FANS_PATHS.benefitDisplay, { ...POST, body: {} })).data);
    const type = readSwitchType((await read(FANS_PATHS.switchType, { ...POST, body: { ...SWITCH_QUERY } })).data);
    return { canDisplay: benefit.canDisplay, opened: type.hasSwitchNewFansGroup };
}

/** earlybird/query body, key order as the page builds it (6021 @5200): currentPage, pageSize, ruleType, [ruleName], [ruleId], [ruleStatus], roleType. */
export function ruleQueryBody({ ruleType, page, pageSize, ruleName, ruleId, ruleStatus }) {
    return toWire({
        currentPage: page, pageSize, ruleType, ...(ruleName ? { ruleName } : {}), ...(ruleId ? { ruleId } : {}), ...(ruleStatus ? { ruleStatus } : {}), roleType: 'SELLER',
    });
}

/** Every activity of a kind (optionally filtered by name), whole. A list that could not be read whole is an error: what is judged from it is not judged from part. */
export async function readRules(read, ruleType, { ruleName, pageSize = 20 } = {}) {
    const r = await readPages({
        name: ruleType === RULE_TYPE.earlybird ? '早鸟购' : '专属折扣', pageSize, maxPages: 50, rowKey: (row) => row.id,
        readPage: async (page) => {
            const x = readRulePage((await read(FANS_PATHS.earlybirdQuery, { ...POST, body: ruleQueryBody({ ruleType, page, pageSize, ruleName }) })).data, ruleType);
            return { list: x.rows, total: x.total };
        },
    });
    if (!r.complete) throw new XhsError('INCOMPLETE_READ', `the ${ruleType === RULE_TYPE.earlybird ? '早鸟购' : '专属折扣'} list was not read whole (${r.problems.join('; ') || r.stop}): what is judged from it would be judged from part`, { hint: 'Nothing was sent.' });
    return r.rows;
}

/** One activity by id (earlybird/get, as the page's edit and view pages read it). */
export async function readRule(read, ruleType, id) {
    const body = ruleType === RULE_TYPE.discount
        ? toWire({ benefitRuleId: id, ruleType, roleType: 'SELLER' })
        : toWire({ benefitRuleId: id, ruleType });
    return readRuleGet((await read(FANS_PATHS.earlybirdGet, { ...POST, body })).data, ruleType);
}

/** The item ids of a 专属折扣 (exclusive/product/list as the edit page's loadDetail asks: page 1, 500). */
export async function readExclusiveItemIds(read, id) {
    const x = readExclusiveItems((await read(FANS_PATHS.exclusiveProducts, { ...POST, body: toWire({ currentPage: 1, pageSize: 500, benefitRuleId: id }) })).data);
    if (x.total !== null && x.total !== x.ids.length) throw new XhsError('SCHEMA_MISMATCH', `exclusive/product/list reports ${x.total} items for the activity but returned ${x.ids.length}: the item set is not read whole`, { hint: 'Nothing was sent.' });
    return x.ids;
}

/** The picker's page size when an item is looked for: 100 was accepted live (2026-10-14); the page's own options are 10 / 20 / 50. */
export const PICKER_PAGE = 100;
const PICKER_MAX_PAGES = 30;

/**
 * Look for item ids in the page's own item picker (earlybird/product/list for 早鸟购, product/query with source EXCLUSIVE_DISCOUNT for 专属折扣). The picker's search box matches names,
 * not ids (a keyword of an item id found nothing, live 2026-10-14), so the list is walked — 100 a page, stopping as soon as every id is found. Returns { found: Map, complete, total, read }:
 * complete is true when every id was found or the whole list was walked.
 */
export async function scanPicker(read, kind, ids) {
    const want = new Set(ids);
    const found = new Map();
    let total = 0;
    let readRows = 0;
    let complete = false;
    for (let page = 1; page <= PICKER_MAX_PAGES; page += 1) {
        const base = { currentPage: page, pageSize: PICKER_PAGE };
        const body = kind === 'earlybird' ? toWire(base) : toWire({ ...base, source: 'EXCLUSIVE_DISCOUNT' });
        const x = readItemPicker((await read(kind === 'earlybird' ? FANS_PATHS.earlybirdProducts : FANS_PATHS.productQuery, { ...POST, body })).data, kind);
        total = x.total;
        readRows += x.rows.length;
        for (const r of x.rows) if (want.has(r.itemId)) found.set(r.itemId, r);
        if (found.size === want.size || x.rows.length === 0 || readRows >= total) { complete = true; break; }
    }
    return { found, complete, total, read: readRows };
}

/** benefit/list body, key order as the page builds it (4352 @56700): currentPage, pageSize, benefitRuleType, benefitRuleName, benefitStatus, claimStartTsSecond, claimEndTsSecond. */
export function benefitQueryBody({ page, pageSize, type, name, status }) {
    return toWire({ currentPage: page, pageSize, ...(type ? { benefitRuleType: type } : {}), ...(name ? { benefitRuleName: name } : {}), ...(status ? { benefitStatus: status } : {}) });
}

/** Every 粉丝团券 (optionally of one type), whole. */
export async function readBenefits(read, { type, pageSize = 20 } = {}) {
    const r = await readPages({
        name: '粉丝团券', pageSize, maxPages: 50, rowKey: (row) => row.id,
        readPage: async (page) => {
            const x = readBenefitPage((await read(FANS_PATHS.benefitList, { ...POST, body: benefitQueryBody({ page, pageSize, type }) })).data);
            return { list: x.rows, total: x.total };
        },
    });
    if (!r.complete) throw new XhsError('INCOMPLETE_READ', `the coupon list was not read whole (${r.problems.join('; ') || r.stop}): what is judged from it would be judged from part`, { hint: 'Nothing was sent.' });
    return r.rows;
}
