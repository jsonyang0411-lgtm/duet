#!/usr/bin/env node
// tools/by-orient-mutants.mjs — hand-written mutants of the two layered creates of the 百应 推广管理 create page (`buyin promotion-strategy-create-designated` and the layered part of
// `buyin promotion-strategy-create`: promotion-layered-common.mjs, promotion-layered-run.mjs, promotion-circle-conditions.mjs, promotion-public-layered.mjs, promotion-strategy-create-designated.mjs, the
// parseAnswer of promotion-write-common.mjs, the strategy scene of author-filters.mjs), and the runner that applies them one at a time to scratch copies.
//
//   node tools/by-orient-mutants.mjs                       run every mutant (3 at a time)
//   node tools/by-orient-mutants.mjs --only D01,P05        some of them
//   node tools/by-orient-mutants.mjs --jobs 2 --timeout 120000 --scratch <dir>
//   node tools/by-orient-mutants.mjs --list                the table, nothing is run
//   node tools/by-orient-mutants.mjs --check               only look that every `find` occurs exactly once in the file it is for (seconds; nothing is run)
//
// The runner is the one of tools/w0-tools-mutants.mjs (see its header): a mutant is a change of ONE exact piece of one source file (`find` must occur exactly once, else the mutant is BAD and nothing
// is run); it is applied to a scratch copy of this working tree — in a directory under the temporary folder, never in the working tree — and the test files below are run against it with the hermetic
// loader; a failing run (or a timeout) means the mutant was KILLED. A mutant that SURVIVES must carry `explained`. Run it under `nice -n 15`.
//
// The tests that hold each mutant: the two files of the layered creates, the older tests of the public create (every old input must still send the old body) and the author-filters tests.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { main as runMutants } from './w0-tools-mutants.mjs';

const DIR = 'src/commands/buyin/';
const COMMON = `${DIR}promotion-layered-common.mjs`;
const RUN = `${DIR}promotion-layered-run.mjs`;
const CIRCLE = `${DIR}promotion-circle-conditions.mjs`;
const PUBLIC = `${DIR}promotion-public-layered.mjs`;
const DESIGNATED = `${DIR}promotion-strategy-create-designated.mjs`;
const WRITE = `${DIR}promotion-write-common.mjs`;
const FILTERS = `${DIR}author-filters.mjs`;

export const TESTS = [
    'test/buyin-promo-designated.test.mjs',
    'test/buyin-promo-layered.test.mjs',
    'test/buyin-promo-new.test.mjs',
    'test/buyin-author-filters.test.mjs',
];

/** [id, what the change does, find, replace, explained?] */
const m = (file) => (id, what, find, replace, explained) => ({ id, file, tests: TESTS, what, find, replace, explained });
const C = m(COMMON);
const R = m(RUN);
const K = m(CIRCLE);
const P = m(PUBLIC);
const D = m(DESIGNATED);
const W = m(WRITE);
const F = m(FILTERS);

export const MUTANTS = [
    // ---- the bodies (promotion-layered-common.mjs)
    C('C01', 'the designated body swaps all_kol_strategy and condition_circle_strategy (the key order of the page\'s builder `h` has condition_circle_strategy before orient_kol_strategy)', `        all_kol_strategy: {},\n        condition_circle_strategy: [],\n        orient_kol_strategy: [{`, `        condition_circle_strategy: [],\n        all_kol_strategy: {},\n        orient_kol_strategy: [{`),
    C('C02', 'a double commission sends ladder_bar 0 instead of null', `ladder_bar: fixed ? 0 : num(v.bar)`, `ladder_bar: 0`),
    C('C03', 'the 投放内容要求 list is never sent', `const adList = double ? (ad ?? []) : [];`, `const adList = [];`),
    C('C04', 'a fixed commission also carries the 投放内容要求 list', `const adList = double ? (ad ?? []) : [];`, `const adList = ad ?? [];`),
    C('C05', 'a creator is sent with kol_source 2 (智能推荐)', `export const KOL_SOURCE_UID = 1;`, `export const KOL_SOURCE_UID = 2;`),
    C('C06', 'the public body sends the default also when it is read-only', `all_kol_strategy: mode === 'editable' && def`, `all_kol_strategy: def`),
    C('C07', 'the circles of the public body carry no end_time', `            end_time: LONG_TERM,\n        })),`, `        })),`),
    C('C08', 'the circles of the public body carry another end than the page\'s long-term constant', `            end_time: LONG_TERM,\n        })),`, `            end_time: '2999-12-31 00:00:00',\n        })),`),
    // ---- the input (promotion-layered-common.mjs)
    C('C10', 'the end time needs no lead', `export const MIN_END_LEAD_SECONDS = 180;`, `export const MIN_END_LEAD_SECONDS = 0;`),
    C('C11', 'the end time is read as UTC, not Beijing time', `    return ms - 8 * 3600e3;\n}`, `    return ms;\n}`),
    C('C12', 'a UID may be more than 2000 in a list', `    if (list.length > HARD_UID_CAP) throw usageError(`, `    if (false) throw usageError(`),
    C('C13', 'a UID may be repeated', `    if (new Set(list).size !== list.length) throw usageError(\`\${where} names the same UID twice\`);`, ``),
    C('C14', 'a UID may be anything', `    for (const uid of list) if (!/^\\d+$/.test(uid)) throw usageError(`, `    for (const uid of list) if (false) throw usageError(`),
    C('C15', 'a ladder\'s upgraded value need not be above its default', `        if (second <= base) throw usageError(`, `        if (false) throw usageError(`),
    C('C16', 'the unified form\'s cap of a double commission\'s second value is 100, not 80', `        secondMax = 80;\n        source = ee === undefined ?`, `        secondMax = 100;\n        source = ee === undefined ?`),
    C('C17', 'the unified form\'s minimum is 5, not 0', `        cap = ee === undefined ? 80 : entryCap(ee);\n        min = 0;`, `        cap = ee === undefined ? 80 : entryCap(ee);\n        min = 5;`),
    C('C18', 'the activity cap is read as the raw number, not / 100', `    if (entry?.upperType === 2) return entry.activityUpper ? entry.activityUpper / 100 : 80;`, `    if (entry?.upperType === 2) return entry.activityUpper ? entry.activityUpper : 80;`),
    C('C19', 'the public bounds take the lowest lower_limit', `        const min = Math.max(...limits.map((e) => e.lower));`, `        const min = Math.min(...limits.map((e) => e.lower));`),
    C('C20', 'a mixed selection is read as an editable one', `        mode: 'blocked',\n        why: \`the selection is mixed`, `        mode: 'editable',\n        why: \`the selection is mixed`),
    C('C21', 'a product with circles does not disable the mode', `    if (withCircles.length > 0) {`, `    if (false) {`),
    C('C22', 'a creator that is not a key of user_success_result is addable', `            addable: Object.hasOwn(success, uid),`, `            addable: true,`),
    C('C23', 'getPromotionData: need_show_subsidy_agreement is not required for a command that decides on it', `if (wanted) throw mismatch(what, \`product \${row.product_id} has no "\${key}" (true or false): this command decides on it and reads no absence as a default\`);`, ``),
    // ---- the page's circle conditions (promotion-circle-conditions.mjs)
    K('K01', 'a circle that narrows nothing is accepted', `    return Boolean(info) && Object.entries(info).some(`, `    return true || Boolean(info) && Object.entries(info).some(`),
    K('K02', 'a value equal to the default counts as a condition', `        if (DEFAULTED.has(key) && isDefault(key, a, defaults)) return false;`, ``),
    K('K03', 'the texts "-1" and "" stay in a list of levels / categories', `const list = (Array.isArray(o) ? o : [o]).filter((x) => x !== undefined && x !== '' && x !== '-1').map(Number)`, `const list = (Array.isArray(o) ? o : [o]).map(Number)`),
    K('K04', 'levels and categories stay texts', `.map(Number).filter((x) => !Number.isNaN(x));\n            if (list.length > 0) info[key] = list;`, `.filter((x) => !Number.isNaN(Number(x)));\n            if (list.length > 0) info[key] = list;`),
    K('K05', 'the defaults of the unset keys are not filled in', `    if (defaults) {`, `    if (false) {`),
    K('K06', 'a band\'s bound is kept as the text', `            const n = Number(c);\n            if (!Number.isNaN(n)) info[key] = n;`, `            info[key] = c;`),
    K('K07', 'an unknown condition field is let through', `if (spec === undefined) { problems.push(`, `if (spec === undefined) { values[field] = given; continue; } if (false) { problems.push(`),
    K('K08', 'a value the field does not list is let through', `        const bad = texts.filter((x) => !listed.has(x));`, `        const bad = [];`),
    K('K09', 'a disabled (invalid) option is let through', `        const disabled = texts.filter((x) => listed.get(x).disabled);`, `        const disabled = [];`),
    K('K10', 'a single-choice field may be given several values', `        if (spec.kind === 'enum' && !spec.multiple && texts.length > 1) {`, `        if (false) {`),
    K('K11', 'a cascade field is taken', `        if (spec.kind === 'cascade') {`, `        if (false) {`),
    K('K12', 'a band whose bottom is not below its top is accepted', `    if ('sales_30d_bottom' in values && 'sales_30d_top' in values && !(Number(values.sales_30d_bottom) < Number(values.sales_30d_top))) {`, `    if (false) {`),
    K('K13', 'the defaults take the disabled options too', `            const values = n.options.filter((o) => o.value !== '-1' && !o.disabled).map((o) => o.value);`, `            const values = n.options.filter((o) => o.value !== '-1').map((o) => o.value);`),
    K('K14', 'the sales band is not merged into a range (so it has no default)', `            const peerName = Object.hasOwn(SALES, e.fieldName) ? SALES[e.fieldName] : undefined;`, `            const peerName = undefined;`),
    // ---- the run (promotion-layered-run.mjs)
    R('R01', 'a product that moved between the first read and the write is sent', `else if (currentText(state, list) !== String(p.current)) refusals.set(`, `else if (false) refusals.set(`),
    R('R02', 'a product that is blocked just before the write is sent', `if (e.blocked.length > 0) refusals.set(p.id, \`just before the write the target is no longer offered this action:`, `if (false) refusals.set(p.id, \`just before the write the target is no longer offered this action:`),
    R('R20', 'the read-back does not wait for a lagging drawer (a new strategy that shows a little later reads as none)', `export const LIST_WAITS_MS = Object.freeze([3000, 6000, 10000, 15000]);`, `export const LIST_WAITS_MS = Object.freeze([]);`),
    R('R03', 'the read-back compares with the first list, not the one read just before the send', `const beforeOf = (id) => fresh.lists?.get(id) ?? lists.get(id) ?? null;`, `const beforeOf = (id) => lists.get(id) ?? null;`,
        'the two lists are equal whenever the target was not refused as moved: a product whose list changed between the reads never reaches the read-back'),
    R('R04', 'a product with no row is not reported (it stays a plan)', `return { id: target.id, current: null, desired: null, located: false,`, `return { id: target.id, current: null, desired: null, located: true,`),
    // ---- the designated command
    D('D01', 'the legacy create page is not refused', `if (!nav.isMultiLevel) runBlocked.push('the shop\\'s create page is the legacy one`, `if (false) runBlocked.push('the shop\\'s create page is the legacy one`),
    D('D02', 'the double commission is offered to a shop without it', `if (input.type === TYPE.double && !nav.isAdDoubleCos) runBlocked.push(`, `if (false) runBlocked.push(`),
    D('D03', 'more creators than the account\'s limit are let through', `if (input.uids.length > limit) runBlocked.push(`, `if (false) runBlocked.push(`),
    D('D04', 'a limit of 0 is taken for 0', `const limit = nav.strategySingleEditLimit > 0 ? nav.strategySingleEditLimit : DEFAULT_UID_LIMIT;`, `const limit = nav.strategySingleEditLimit;`),
    D('D05', 'a product that asks for the subsidy agreement is sent', `else if (pd.needsAgreement) blocked.push(`, `else if (false) blocked.push(`),
    D('D06', 'the creators that fail the check do not block the run', `const problems = check.verdicts.filter((v) => !v.addable).map(`, `const problems = check.verdicts.filter((v) => false).map(`),
    D('D07', 'the check is asked for all the products, not for those that can be sent', `return state.length === 1 && (state[0].status === 2 || state[0].status === 3) && pd !== undefined && pd.needsAgreement === false;`, `return true;`),
    D('D08', 'a product whose drawer list is not complete is sent', `if (!list.complete) blocked.push(`, `if (false) blocked.push(`),
    D('D09', 'a status other than 2 and 3 is sent', `if (state.status !== 2 && state.status !== 3) blocked.push(`, `if (false) blocked.push(`),
    D('D10', 'a ladder with a long-term end is accepted', `if (type === TYPE.ladder && end.long) throw usageError(`, `if (false) throw usageError(`),
    D('D11', 'a ladder for 西瓜头条 creators is accepted', `if (type === TYPE.ladder && platform === 'xigua') throw usageError(`, `if (false) throw usageError(`),
    D('D12', 'the 投放内容要求 is taken for a fixed commission', `        if (type !== TYPE.double) throw usageError('--ad-requirement`, `        if (false) throw usageError('--ad-requirement`),
    D('D13', 'mixed commission types are let through', `    if (types.size > 1) {`, `    if (false) {`),
    D('D14', 'two new strategies are read as one', `            if (fresh.length > 1) return {`, `            if (false) return {`),
    D('D15', 'no new strategy is read as one', `            if (fresh.length === 0) return {`, `            if (false) return {`),
    D('D16', 'a strategy of another kind is accepted', `            else if (s.kind !== 2) differs.push(`, `            else if (false) differs.push(`),
    D('D17', 'a strategy with another commission is accepted', `            if (s.cosRatio !== c.ratio) differs.push(`, `            if (false) differs.push(`),
    D('D18', 'a strategy with another end is accepted', `            else if (input.end.long ? !s.endTime.startsWith('3000-') : s.endTime !== input.end.text) differs.push(`, `            else if (false) differs.push(`),
    D('D19', 'creators the list cannot show are read as shown', `            if (reason !== null || gaps.length > 0) {`, `            if (false) {`),
    D('D20', 'creators missing from the list are not noticed', `                const missing = input.uids.filter((u) => !have.has(u));`, `                const missing = [];`),
    D('D21', 'an extra creator is not noticed', `                const extra = creators.creators.filter((x) => !wanted.has(x.uid));`, `                const extra = [];`),
    D('D22', 'a wall met by the creators\' read is swallowed', `                if (stopOf(err)) throw err; // a wall or a login that has gone ends the run: it is never read as "the list could not show the creators"`, `                if (false) throw err;`),
    D('D23', 'a match_sample false is not said', `const warn = (matchSample === false ?`, `const warn = (false ?`),
    D('D24', 'the unified form\'s mode is always the per-product one', `const mode = new Set(given.map((x) => commissionKey(x.commission))).size === 1 ? 'same' : 'different';`, `const mode = 'different';`),
    D('D25', 'the bounds are not applied', `for (const problem of boundProblems(target.commission, bounds, prepared.rule)) blocked.push(`, `for (const problem of []) blocked.push(`),
    D('D26', 'the clock is not the context\'s', `const input = designatedInput(opts, (typeof ctx.now === 'function' ? ctx.now : Date.now)());`, `const input = designatedInput(opts, Date.now());`),
    D('D27', 'a flag next to an agreement that already gives the part is accepted', `            if (data[key] !== undefined && opts[flag] !== undefined) throw usageError(`, `            if (false) throw usageError(`),
    // ---- the public part
    P('P01', 'every input goes the layered way', `const asked = opts['ad-requirement'] !== undefined || opts.end !== undefined`, `const asked = true || opts['ad-requirement'] !== undefined || opts.end !== undefined`),
    P('P02', 'a double default does not ask for the layered way', `|| (typeof opts.to === 'string' && opts.to.includes('/'))`, ``),
    P('P03', 'an agreement with circles does not ask for the layered way', `if (NEW_TOP_KEYS.some((k) => Object.hasOwn(data, k))) return true;`, ``),
    P('P04', 'a read-only default accepts --to', `                if (input.def !== null) runBlocked.push('the products already have a public commission`, `                if (false) runBlocked.push('the products already have a public commission`),
    P('P05', 'a read-only default needs no circle', `                if (circles.length === 0) runBlocked.push('请至少添加一条圈选达人策略`, `                if (false) runBlocked.push('请至少添加一条圈选达人策略`),
    P('P06', 'an editable default may be missing', `else if (mode.mode === 'editable' && input.def === null) runBlocked.push(`, `else if (false) runBlocked.push(`),
    P('P07', 'a blocked selection is sent', `            if (mode.mode === 'blocked') runBlocked.push(mode.why);`, `            if (false) runBlocked.push(mode.why);`),
    P('P08', 'the circles of the drawer are not compared with the requested ones', `if (wanted.join('|') !== got.join('|')) problems.push(`, `if (false) problems.push(`),
    P('P09', 'a new strategy of another kind is accepted', `            if (newOther.length > 0) problems.push(`, `            if (false) problems.push(`),
    P('P10', 'the end option is not looked at (a dated --end is accepted and ignored: the page\'s public mode has no end time)', `    const end = publicEndOf(data.end !== undefined ? data.end : opts.end, data.end !== undefined ? 'agreement "end"' : '--end');`, `    const end = { text: '3000-01-01 00:00:00', long: true };`),
    P('P11', 'the table row and the create form may disagree', `                if (rowHasAll !== pdHasAll) blocked.push(`, `                if (false) blocked.push(`),
    P('P12', 'the bounds of the rows are not applied', `for (const p of boundProblems(r.c, bounds, rule)) runBlocked.push(`, `for (const p of []) runBlocked.push(`),
    P('P13', 'a read-only default may move without a word', `watchFields: ({ prepared }) => (prepared.mode.mode === 'readonly' ? ['promotionId', 'strategyId', 'cosRatio'] : ['promotionId']),`, `watchFields: ({ prepared }) => ['promotionId'],`),
    P('P14', 'the default\'s second value is not compared', `                        else if (row.cosRatioAd !== input.def.second) problems.push(`, `                        else if (false) problems.push(`),
    P('P15', 'the targets with different default commissions are let through', `        if (new Set(parsed.map(commissionKey)).size > 1) {`, `        if (false) {`),
    // ---- the fix round: the public mode has no end, at most four circles, the low-commission rule, the per-product forms without a fallback, the end's lead before the send
    C('C30', 'a dated end is let through in the public mode (it would be taken for the long-term one)', `    throw usageError(\`\${where}: \${PUBLIC_NO_END} (the page's 设置结束时间 button is disabled`, `    return { text: LONG_TERM, long: true };\n    throw usageError(\`\${where}: \${PUBLIC_NO_END} (the page's 设置结束时间 button is disabled`),
    C('C31', 'the page\'s sentence about the public end is another one', `export const PUBLIC_NO_END = '佣金策略为公开分层佣金时不允许设置结束时间';`, `export const PUBLIC_NO_END = '不允许设置结束时间';`),
    C('C32', 'five circles are allowed in one create', `export const MAX_CIRCLES = 4;`, `export const MAX_CIRCLES = 5;`),
    C('C33', 'an end exactly three minutes ahead is too close', `    if (ms - nowMs >= MIN_END_LEAD_SECONDS * 1000) return null;`, `    if (ms - nowMs > MIN_END_LEAD_SECONDS * 1000) return null;`),
    C('C34', 'the floor is judged even for a value outside the range (the page judges the range first)', `{ out.push(\`\${name} \${value} is outside the page's range \${range.min}-\${range.max}\`); return; }`, `{ out.push(\`\${name} \${value} is outside the page's range \${range.min}-\${range.max}\`); }`),
    C('C35', 'the ladder\'s threshold is held to the commission floor', `    if (c.bar !== null) check('升佣门槛订单量', c.bar, bounds.bar, false);`, `    if (c.bar !== null) check('升佣门槛订单量', c.bar, bounds.bar, true);`),
    C('C36', 'a value equal to the floor is refused', `rule.mode === 'refuse' && value < rule.floor) {`, `rule.mode === 'refuse' && value <= rule.floor) {`),
    C('C37', 'the floor is the lowest low_cos_limit, not the highest', `(lowCosLimits.length > 0 ? Math.max(...lowCosLimits.map((x) => x ?? 1)) : 1);`, `(lowCosLimits.length > 0 ? Math.min(...lowCosLimits.map((x) => x ?? 1)) : 1);`),
    C('C38', 'a product without a low_cos_limit counts for 0 in the floor', `(lowCosLimits.length > 0 ? Math.max(...lowCosLimits.map((x) => x ?? 1)) : 1);`, `(lowCosLimits.length > 0 ? Math.max(...lowCosLimits.map((x) => x ?? 0)) : 1);`),
    C('C39', 'the warning period refuses too', `mode: status === LOW_COS.effect ? 'refuse' : status === LOW_COS.warning ? 'warn' : 'none'`, `mode: status >= LOW_COS.warning ? 'refuse' : 'none'`),
    C('C40', 'a fixed commission of a product without a limit entry falls back to 0-80', `if (type === TYPE.fixed) return { ratio: noEntry ? { missing: NO_ENTRY_WORDS } : { min, max: cap }, second: null, bar: null, source };`, `if (type === TYPE.fixed) return { ratio: noEntry ? { min: 0, max: 80 } : { min, max: cap }, second: null, bar: null, source };`),
    C('C41', 'a double commission\'s second value without an upper_limit falls back to 80', `secondMax === null ? { missing: NO_UPPER_WORDS } : { min, max: secondMax }`, `secondMax === null ? { min, max: 80 } : { min, max: secondMax }`),
    C('C42', 'a double commission\'s second value of a product without an entry falls back to 0-80', `const second = noEntry ? { missing: NO_ENTRY_WORDS } : secondMax === null`, `const second = noEntry ? { min: 0, max: 80 } : secondMax === null`),
    C('C43', 'a ladder of a product without a limit entry is blocked too', `    return { ratio: { min: 1, max: mode === 'same' ? 79 : cap - 1 }, bar:`, `    if (noEntry) return { ratio: { missing: NO_ENTRY_WORDS }, bar: null, second: null, source };\n    return { ratio: { min: 1, max: mode === 'same' ? 79 : cap - 1 }, bar:`),
    C('C44', 'the unified ladder default goes up to the activity cap less one (X23)', `max: mode === 'same' ? 79 : cap - 1 }`, `max: cap - 1 }`),
    C('C45', 'a double commission\'s second value per product is held to the activity cap, not the raw upper_limit', `        secondMax = entry.upper;\n        source = \`this product's limit entry`, `        secondMax = cap;\n        source = \`this product's limit entry`),
    C('C46', 'readKolList: the list is always complete (X36)', `complete: total === null || total <= creators.length`, `complete: true`),
    C('C47', 'numbers with leading zeros are accepted (X34)', `if (!/^(0|[1-9]\\d{0,9})$/.test(text))`, `if (!/^\\d{1,10}$/.test(text))`),
    C('C48', 'POST bodies carry no JSON content type (X30)', `headers: JSON_HEADERS.map(([k, v]) => [k, v]) });\n}\nexport const STRATEGY_CREATE_PATH`, `});\n}\nexport const STRATEGY_CREATE_PATH`),
    C('C49', 'the drawer row\'s conditions are read from a key the page does not read', `const info = row.circle_condition?.condition_circle_info;`, `const info = row.circle_condition?.condition_circle_info_edit;`),
    K('K20', 'a digit text is not read as the number it spells when conditions are compared', `    if (typeof value === 'string') return /^-?\\d+(\\.\\d+)?$/.test(value) ? Number(value) : value;`, `    if (typeof value === 'string') return value;`),
    K('K21', 'a list of conditions is not sorted before it is compared', `    if (Array.isArray(value)) return value.map(canonicalCondition).sort(compareCanonical);`, `    if (Array.isArray(value)) return value.map(canonicalCondition);`),
    K('K22', 'a null member is a condition when conditions are compared', `            if (c !== null && c !== undefined) out[key] = c;`, `            out[key] = c;`),
    K('K23', 'the keys of a condition are not sorted before it is compared', `        for (const key of Object.keys(value).sort()) {`, `        for (const key of Object.keys(value)) {`),
    K('K24', 'a difference is told by its values only where the key exists on both sides', `    const keys = [...new Set([...Object.keys(x), ...Object.keys(y)])].sort();`, `    const keys = Object.keys(x).filter((k) => Object.hasOwn(y, k)).sort();`),
    R('R10', 'the flow\'s own check before the send is never called (the end\'s lead)', `const late = spec.beforeSend ? spec.beforeSend({`, `const late = false ? spec.beforeSend({`),
    R('R11', 'the reason of the check before the send refuses only the first product', `for (const p of accepted) if (!refusals.has(p.id)) refusals.set(p.id, \`just before the write \${late}; nothing was sent\`);`, `for (const p of accepted.slice(0, 1)) if (!refusals.has(p.id)) refusals.set(p.id, \`just before the write \${late}; nothing was sent\`);`),
    R('R12', 'the check before the send reads the real clock, not the context\'s', `spec.beforeSend({ nowMs: (typeof ctx.now === 'function' ? ctx.now : Date.now)(), prepared, inspected })`, `spec.beforeSend({ nowMs: Date.now(), prepared, inspected })`),
    R('R13', 'the check before the send overrides the product\'s own refusal', `for (const p of accepted) if (!refusals.has(p.id)) refusals.set(p.id, \`just before the write \${late}; nothing was sent\`);`, `for (const p of accepted) refusals.set(p.id, \`just before the write \${late}; nothing was sent\`);`),
    R('R14', 'the run says it can be restored (X70)', `maxTargets: MAX_TARGETS, restorable: false,`, `maxTargets: MAX_TARGETS, restorable: true,`),
    R('R15', 'the identity advice is dropped (X71)', `        identityAdvice(opts, ctx, t);`, ``),
    R('R16', 'the output file is not checked first (X72)', `    checkOut(opts);\n    const t = await makeWriteTransport`, `    const t = await makeWriteTransport`,
        'equivalent: makeWriteTransport checks --out itself, first of all, before any transport is made (write-command.mjs), so the explicit check only says it twice'),
    D('D30', 'the end\'s lead is not judged again before the send', `            return late === null ? null : \`the end time \${late}\`;`, `            return null;`),
    D('D31', 'the low-commission rule takes no part in the designated bounds (X-rule)', `for (const problem of boundProblems(target.commission, bounds, prepared.rule)) blocked.push(`, `for (const problem of boundProblems(target.commission, bounds)) blocked.push(`),
    D('D32', 'the designated rule is always the effect period', `const rule = lowCosRule(nav.lowCosConfig.status, [...pd.byProduct.values()].map((r) => r.lowCosLimit));`, `const rule = lowCosRule(2, [...pd.byProduct.values()].map((r) => r.lowCosLimit));`),
    D('D33', 'the designated floor takes the first product\'s low_cos_limit only', `[...pd.byProduct.values()].map((r) => r.lowCosLimit));`, `[...pd.byProduct.values()].slice(0, 1).map((r) => r.lowCosLimit));`),
    D('D34', 'the designated preview does not warn in the warning period', `floorWarnings(target.commission, prepared.rule).map((w) =>`, `[].map((w) =>`),
    D('D35', 'an incomplete creators list is fine (X11)', `if (!creators.complete) reason =`, `if (false) reason =`),
    D('D36', 'a fixed strategy with a second value is fine (X04)', `if (s.ladderCosRatio !== null && s.ladderCosRatio !== 0) differs.push(`, `if (false) differs.push(`),
    D('D37', 'a before list that is not complete is fine (X12)', `if (before === null || !before.complete) return {`, `if (false) return {`,
        'unreachable: a product whose strategy list is not known to be complete is blocked before the send (D08), so the list read just before the send — the one the read-back compares with — is complete whenever a request goes out'),
    P('P20', 'a circle\'s conditions are not compared with the requested ones', `const hit = pool.find((x) => !x.taken && x.key === key && x.cond === cond);`, `const hit = pool.find((x) => !x.taken && x.key === key);`),
    P('P21', 'a row without conditions is no gap', `if (unread.length > 0) gaps.push(`, `if (false) gaps.push(`),
    P('P22', 'a row without conditions is paired as if it had them', `if (s.conditionInfo === null) { unread.push(s); continue; }`, `if (s.conditionInfo === null) { continue; }`),
    P('P23', 'the default\'s 投放内容要求 is not compared', `else if (s.adRequirement.join(',') !== input.ad.join(',')) problems.push(\`the default strategy`, `else if (false) problems.push(\`the default strategy`),
    P('P24', 'a default whose 投放内容要求 is not given back is no gap', `if (s.adRequirement === null) gaps.push(\`the 投放内容要求 of the default strategy`, `if (false) gaps.push(\`the 投放内容要求 of the default strategy`),
    P('P25', 'a default that is not in the drawer is no gap', `if (newAll.length === 0) gaps.push('the new default (all-creator) strategy is not in the drawer\\'s list`, `if (false) gaps.push('the new default (all-creator) strategy is not in the drawer\\'s list`),
    P('P26', 'the default\'s 投放内容要求 is read back for a fixed default too', `if (input.def.type === TYPE.double && input.ad.length > 0) {\n                    if (newAll.length === 0)`, `if (input.ad.length > 0) {\n                    if (newAll.length === 0)`),
    P('P27', 'more than four circles are accepted', `if (circles.length > MAX_CIRCLES) throw usageError(`, `if (false) throw usageError(`),
    P('P28', 'the public rows are not held to the low-commission floor', `for (const p of boundProblems(r.c, bounds, rule)) runBlocked.push(`, `for (const p of boundProblems(r.c, bounds)) runBlocked.push(`),
    P('P29', 'the public preview does not warn in the warning period', `+ prepared.floorNotes.map((note) =>`, `+ [].map((note) =>`),
    P('P30', 'the public rule is always the effect period', `const rule = lowCosRule(nav.lowCosConfig.status, rows.map((r) => r.lowCosLimit));`, `const rule = lowCosRule(2, rows.map((r) => r.lowCosLimit));`),
    P('P31', 'the conditions of a new circle are not in the result', `                ...(s.kind === 3 ? { conditions: s.conditionInfo } : {}),`, ``),
    P('P32', 'the public rows are held to the floor of the first product only', `const rule = lowCosRule(nav.lowCosConfig.status, rows.map((r) => r.lowCosLimit));`, `const rule = lowCosRule(nav.lowCosConfig.status, rows.slice(0, 1).map((r) => r.lowCosLimit));`),
    P('P33', 'the table row and the create form: a strategy_id alone does not make a row "have" a public commission (X40)', `const rowHasAll = state.strategyId !== null || state.cosRatio > -1;`, `const rowHasAll = state.cosRatio > -1;`),
    P('P34', 'several new all-creator strategies are fine (X42)', `if (editableDefault ? newAll.length > 1 : newAll.length > 0) problems.push(`, `if (false) problems.push(`),
    P('P35', 'the end of a circle is not compared with the requested one', "`${type}:${ratio}:${type === TYPE.fixed ? 0 : second}:${long ? 'long' : endText}`", "`${type}:${ratio}:${type === TYPE.fixed ? 0 : second}:-`"),
    W('W05', 'the numeric apostrophe entity is not decoded (X80)', `.replace(/&#39;|&apos;/gi, "'")`, ``),
    // ---- the answer and the filter scene
    W('W01', 'the HTML reason of an error_strategy entry is not read', `firstText(plainReason(e.pro_error_reason), e.error_msg,`, `firstText(e.error_msg,`),
    W('W02', 'the strategy_type of an error entry is dropped', `msg: [said, kind].filter((x) => x !== '').join(' ') });`, `msg: said });`),
    W('W03', 'the entity &amp; is not decoded', `.replace(/&amp;/gi, '&')`, ``),
    W('W04', 'tags are not stripped', `        .replace(/<\\/?[A-Za-z][^>]*>/g, ' ')\n`, ``),
    F('F01', 'the strategy scene asks another req_scene', `strategy: { type: '1', req_scene: '10007',`, `strategy: { type: '1', req_scene: '10006',`),
];

/**
 * @param {string[]} argv  the options of tools/w0-tools-mutants.mjs
 * @param {{ mutants?: object[] }} [deps] another table (tests); the command line passes none
 */
export async function main(argv, deps = {}) {
    return runMutants(argv, { mutants: deps.mutants ?? MUTANTS });
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
    try { process.exitCode = await main(process.argv.slice(2)); } catch (error) { console.error(String(error?.message ?? error)); process.exitCode = 2; }
}
