// The LAYERED part of `buyin promotion-strategy-create` (公开分层佣金): a double commission for the default (其余达人) strategy and the 圈选达人 (condition circle) strategies, which
// the command takes beside — and never instead of — the all-creator fixed commission it has always made. Function BY-04.09. This file is a helper module: it has no `run` and is registered
// nowhere; promotion-strategy-create.mjs routes to it (and only when the input asks for it: a double default, circles, --end, --ad-requirement; every other input goes the old way, byte for
// byte). EVIDENCE GRADE B: the body is the page's layered builder `v` (module 161264 of 481_ab448a41d8.js, described in promotion-layered-common.mjs); it has never been captured, and no
// answer of the reads it makes has ever been seen. It has been verified OFFLINE only; real execution is NOT authorized.
//
// WHEN THE PAGE OFFERS IT. The mode is offered only on the layered page (is_multi_level true) and by the products' state: with no product with circles (bool_has_circle_strategy) and either
// no product or every product having a public commission (cos_ratio above -1) — "editable": the default is required, circles optional — or "read-only default" (singleAll / batchAll): the
// default already exists, all_kol_strategy is {}, at least one circle is required and --to is refused. A product with circles, or a selection of both kinds, disables 公开分层佣金 (指定达人佣金
// stays possible: `buyin promotion-strategy-create-designated`). The command reads getPromotionData for that (the page's own rows), and blocks every product of a selection the page refuses.
// Each circle's conditions are named by the field names of the strategy circle's filter (GET /square_pc_api/square/filter, type 1, req_scene 10007; `buyin author-filters --scene strategy`)
// and converted exactly as the page converts its form's values (promotion-circle-conditions.mjs); a circle must narrow at least one condition (请选择达人圈选条件). One value for every product,
// the same ad_requirement for every double strategy of the request. There is NO end time in this mode: the page disables 设置结束时间 for 公开分层佣金 (佣金策略为公开分层佣金时不允许设置结束时间)
// and its submit gives every circle the long-term constant, so --end / the agreement's "end" take "long" only and anything else is refused with the page's sentence. At most FOUR circles
// go into one create (the page's add button stops there: 最多支持 4 个人群策略). The page's low-commission wrapper applies to every value (see promotion-layered-common.mjs): in the
// shop's low-commission EFFECT period a value below the products' highest low_cos_limit is refused, in its WARNING period it is said in the preview.
//
// READ-BACK: the default through the 已推广商品 row as the command always did (a strategy, the commission, and for a double one cos_info.cos_ratio_ad) and, when a 投放内容要求 was asked for a
// double default, through the new kind-1 strategy of the drawer (its strategy_info.ad_requirement; not given back is not a success); the circles through the strategy drawer — the new
// kind-3 strategies (an id that was not in the list before the send), whose commission values and end_time must be exactly the requested circles' (as a set) and whose
// circle_condition.condition_circle_info must be the sent conditions of the circle they pair with (compared as canonicalCondition: numbers and digit texts alike, lists in any order; a row that
// does not carry them leaves the circle at "conditions not compared", never a success; other conditions are reported as they are). A new strategy of another kind, a missing or an extra
// circle, or a list that is not complete is reported as it is, never as a success.
// NOT KNOWN: the real answers of every read (in particular what the drawer gives back of a circle's conditions); the wire form of the body; what succ_strategy_count counts for several
// strategies of one request (the read-back decides); the real filter answer; whether the platform moves or merges anything it was not asked to; and what the page's public submit adds that this command does not: for a shop
// whose 可屏蔽达人 scope is editable (its riskCreatorScopeEditable) the page puts open_status (default 全部) into the body — this command never sends it, as it never did, and a shop
// that needs it may see the platform refuse or default it:
// CITE 481_ab448a41d8.js @193227 O=(0,M.dQ)({productIds:U,strategyProductCount:V,strategies:S,adRequirement:T,endTime:z,publicModeState:Y});er&&(O.open_status=null!==(t=null==j?void 0:j.open_status)&&void 0!==t?t:P.eh.All),void 0!==I&&(O.strategy_source=I),void 0!==A&&Object.assign(O,{source:A}),X(!0),s.buyin_plan_api_ser

import fs from 'node:fs';
import { usageError } from '../../errors.mjs';
import { readJson } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { parseIdList } from '../../write-command.mjs';
import { conditionDifferences, conditionKey, filterModels, circleDefaults, circleFromConditions } from './promotion-circle-conditions.mjs';
import { navigationOf } from './promotion-features.mjs';
import {
    MAX_CIRCLES, NAVIGATION_PATH, TYPE, adWords, boundProblems, commissionKey, commissionWords, floorWarnings, lowCosRule, parseAdRequirement, parseCommission, publicBounds, publicEndOf,
    publicLayeredRequest, publicModeOf, readCosLimits, readFilterConfig, readLayeredAgreement, readPromotionData, strategyLine,
} from './promotion-layered-common.mjs';
import { runCreateFlow } from './promotion-layered-run.mjs';
import { kindText, statusText } from './promotion-strategy-common.mjs';
import { MAX_TARGETS, SITE, statusWords } from './promotion-write-common.mjs';

const NEW_TOP_KEYS = ['circles', 'end', 'adRequirement'];

/**
 * Whether an agreement file asks for the layered public create: its top level has circles, end or adRequirement, or a target's "to" is a double commission ("20/30"). Never throws: a file that
 * cannot be read or parsed is the old path's to report (its own words, unchanged).
 */
function agreementAsksLayered(file) {
    try {
        const stat = fs.statSync(file);
        if (!stat.isFile() || stat.size > 1_000_000) return false;
        const data = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (data === null || typeof data !== 'object' || Array.isArray(data)) return false;
        if (NEW_TOP_KEYS.some((k) => Object.hasOwn(data, k))) return true;
        return Array.isArray(data.targets) && data.targets.some((t) => t !== null && typeof t === 'object' && typeof t.to === 'string' && t.to.includes('/'));
    } catch {
        return false;
    }
}

/**
 * The input of a layered public create, or null when the command line asks for what the command has always done (a fixed commission for the all-creator strategy: no circle, no double, no
 * --end, no --ad-requirement), which then runs unchanged. Usage errors only: nothing is made or read here.
 */
export function layeredPublicInput(opts) {
    const asked = opts['ad-requirement'] !== undefined || opts.end !== undefined || (typeof opts.to === 'string' && opts.to.includes('/')) || (opts.agreement !== undefined && agreementAsksLayered(opts.agreement));
    if (!asked) return null;
    let data = {};
    let given;
    if (opts.agreement !== undefined) {
        if (opts.id !== undefined || opts.to !== undefined) throw usageError('give --agreement, or --id (with --to), not both');
        const read = readLayeredAgreement(opts.agreement, { topKeys: ['targets', 'circles', 'end', 'adRequirement', 'note'], max: MAX_TARGETS, requireTo: false });
        data = read.data;
        for (const [key, flag] of [['end', 'end'], ['adRequirement', 'ad-requirement']]) {
            if (data[key] !== undefined && opts[flag] !== undefined) throw usageError(`the agreement gives "${key}": do not give --${flag} next to it`);
        }
        given = read.targets;
    } else {
        if (opts.id === undefined) throw usageError('--id (product ids, as "buyin delivered-products" prints them) or --agreement is required');
        given = parseIdList(opts.id, { name: 'id', max: MAX_TARGETS }).map((id) => ({ id, to: opts.to ?? null, note: null }));
    }
    // the default (其余达人) strategy: one value for every product (the page's builder has no per-product branch), or none
    let def = null;
    const withTo = given.filter((x) => x.to !== null);
    if (withTo.length > 0) {
        if (withTo.length !== given.length) throw usageError(`the targets ${given.filter((x) => x.to === null).map((x) => x.id).join(', ')} have no "to" while others do: the layered builder has one default commission for every product, give it to all or to none`);
        const parsed = given.map((x) => parseCommission(x.to, `target ${x.id}: to`, { allowLadder: false }));
        if (new Set(parsed.map(commissionKey)).size > 1) {
            throw usageError('the targets ask for different default commissions: the layered builder (公开分层佣金, a double commission or circles) has one value for every product — run it once per value (a fixed commission without circles may differ per product, as always)');
        }
        def = parsed[0];
    }
    const circlesRaw = data.circles;
    const circles = [];
    if (circlesRaw !== undefined) {
        if (!Array.isArray(circlesRaw) || circlesRaw.length === 0) throw usageError('the agreement\'s "circles" must be a non-empty list of { "conditions": { "<field_name>": value }, "to": 25 | "20/30", "note": "…" }');
        circlesRaw.forEach((c, i) => {
            const where = `circle ${i + 1}`;
            if (c === null || typeof c !== 'object' || Array.isArray(c)) throw usageError(`${where} is not an object`);
            const extra = Object.keys(c).filter((k) => !['conditions', 'to', 'note'].includes(k));
            if (extra.length > 0) throw usageError(`${where} has unknown key(s): ${extra.slice(0, 3).map((k) => k.slice(0, 40)).join(', ')} (allowed: conditions, to, note)`);
            if (c.conditions === undefined) throw usageError(`${where}: "conditions" is required`);
            if (c.to === undefined || c.to === null) throw usageError(`${where}: "to" (the circle's commission) is required`);
            if (c.note !== undefined && typeof c.note !== 'string') throw usageError(`${where}: "note" must be text`);
            circles.push({ conditions: c.conditions, commission: parseCommission(c.to, `${where}: to`, { allowLadder: false }), note: c.note ?? null });
        });
    }
    if (circles.length > MAX_CIRCLES) throw usageError(`the agreement lists ${circles.length} circles; the page takes at most ${MAX_CIRCLES} in one create (its add button stops there: 最多支持 ${MAX_CIRCLES} 个人群策略)`);
    if (def === null && circles.length === 0) throw usageError('--to is required: the default commission (其余达人), as 25 or 20/30 — or circles in the agreement');
    const anyDouble = (def !== null && def.type === TYPE.double) || circles.some((c) => c.commission.type === TYPE.double);
    const adSource = data.adRequirement !== undefined ? data.adRequirement : opts['ad-requirement'];
    let ad = [];
    if (adSource !== undefined) {
        if (!anyDouble) throw usageError('--ad-requirement (投放内容要求) is drawn by the page only for a double commission: none of the strategies is one');
        ad = parseAdRequirement(adSource, data.adRequirement !== undefined ? 'agreement "adRequirement"' : '--ad-requirement');
    }
    // the page has no end time in this mode: "long" (or nothing) is what its submit sends for every circle, anything else is refused in the page's words
    const end = publicEndOf(data.end !== undefined ? data.end : opts.end, data.end !== undefined ? 'agreement "end"' : '--end');
    return { targets: given.map((x) => ({ id: x.id, note: x.note })), def, circles, ad, end };
}

const circleWords = (c) => `${commissionWords(c.commission)}`;
/** The key a circle strategy is compared by: type, commission, second value, end (every requested circle is long-term: the mode has no end time). */
const circleKey = (type, ratio, second, endText, long) => `${type}:${ratio}:${type === TYPE.fixed ? 0 : second}:${long ? 'long' : endText}`;

export async function runPublicLayered(input, opts, ctx) {
    const desiredOf = (prepared) => {
        const parts = [];
        if (prepared.mode.mode === 'editable' && input.def !== null) parts.push(`an all-creator strategy (the default, 其余达人) with ${commissionWords(input.def)}`);
        else if (prepared.mode.mode === 'readonly') parts.push('the existing public commission unchanged');
        if (input.circles.length > 0) parts.push(`${input.circles.length} new circle strateg${input.circles.length === 1 ? 'y' : 'ies'} (kind 3: ${input.circles.map(circleWords).join('; ')}; long-term) and no other new strategy`);
        return parts.join(' and ');
    };
    const hooks = {
        command: 'promotion-strategy-create',
        targets: input.targets.map((x) => ({ id: x.id, note: x.note })),
        async prepare(t, { ids }) {
            const nav = navigationOf(await readJson(t, SITE, buildRequest({ site: SITE, path: NAVIGATION_PATH }), { what: '推广管理 店铺开关' }), '推广管理 店铺开关');
            const pd = await readPromotionData(t, ids, { required: ['subsidy', 'circle', 'cos'] });
            const limits = await readCosLimits(t, ids);
            let circles = [];
            let filter = null;
            if (input.circles.length > 0) {
                const models = filterModels(await readFilterConfig(t));
                const defaults = circleDefaults(models);
                circles = input.circles.map((c, i) => ({ ...circleFromConditions(c.conditions, models, defaults, `circle ${i + 1}`), commission: c.commission, note: c.note }));
                filter = { defaults, circles: circles.map((c) => ({ info: c.info })) };
            }
            const rows = ids.map((id) => pd.byProduct.get(id)).filter((x) => x !== undefined);
            const mode = rows.length === 0 ? { mode: 'editable', why: 'no product is known to the create form' } : publicModeOf(rows);
            const bounds = publicBounds([...limits.public.values()], rows.map((r) => r.lowCosLimit));
            // the page's low-commission wrapper: the shop's low_cos_status (navigation) and the highest low_cos_limit of the form's products
            const rule = lowCosRule(nav.lowCosConfig.status, rows.map((r) => r.lowCosLimit));
            const runBlocked = [];
            if (!nav.isMultiLevel) runBlocked.push('the shop\'s create page is the legacy one (is_multi_level is false): 公开分层佣金 is the layered page\'s mode, and a double default or circles are specified only there, so nothing is sent');
            const double = (input.def !== null && input.def.type === TYPE.double) || circles.some((c) => c.commission.type === TYPE.double);
            if (double && !nav.isAdDoubleCos) runBlocked.push('the shop is not offered the double commission (is_ad_double_cos is false): the page does not show 双佣金');
            if (mode.mode === 'blocked') runBlocked.push(mode.why);
            else if (mode.mode === 'editable' && input.def === null) runBlocked.push('the default (其余达人) strategy is required for products without a public commission — give --to (the page: 请填写其余达人策略)');
            else if (mode.mode === 'readonly') {
                if (input.def !== null) runBlocked.push('the products already have a public commission, so the default (其余达人) strategy is read-only here: --to is refused (change it with "buyin promotion-cos-ratio"); give circles only');
                if (circles.length === 0) runBlocked.push('请至少添加一条圈选达人策略: with a read-only default the request needs at least one circle');
            }
            const floorNotes = [];
            if (mode.mode !== 'blocked') {
                const rowsToCheck = [...(mode.mode === 'editable' && input.def !== null ? [{ name: 'the default (其余达人) strategy', c: input.def }] : []), ...circles.map((c, i) => ({ name: `circle ${i + 1}`, c: c.commission }))];
                for (const r of rowsToCheck) {
                    for (const p of boundProblems(r.c, bounds, rule)) runBlocked.push(`${r.name}: ${p} (${bounds.source})`);
                    for (const w of floorWarnings(r.c, rule)) floorNotes.push(`${r.name}: ${w}`);
                }
            }
            return { nav, pd, limits, circles, filter, mode, bounds, rule, floorNotes, runBlocked };
        },
        evaluate({ state, target, prepared, list, matchSample }) {
            const id = target.id;
            const blocked = [...prepared.runBlocked];
            if (state.status !== 2 && state.status !== 3) blocked.push(`${statusWords(state.status)}: the page's 批量新增策略 is enabled only for status 2 and 3`);
            const pd = prepared.pd.byProduct.get(id);
            if (pd === undefined) blocked.push('the product is not among the products the create form gets (getPromotionData): the page answers 商品状态异常 and leaves');
            else {
                if (pd.needsAgreement) blocked.push('the product asks for the 《精选联盟服务协议补充协议》 (need_show_subsidy_agreement): the page signs it the moment its box is ticked and this tool never signs an agreement — sign it in the page, then run again');
                const rowHasAll = state.strategyId !== null || state.cosRatio > -1;
                const pdHasAll = pd.cosRatio > -1;
                if (rowHasAll !== pdHasAll) blocked.push(`the 已推广商品 row ${rowHasAll ? 'shows a public commission' : 'shows none'} (strategy_id ${state.strategyId ?? 'absent'}, cos_ratio ${state.cosRatio}) while the create form's product ${pdHasAll ? 'has one' : 'has none'} (cos_ratio ${pd.cosRatio}): the two reads disagree, nothing is sent`);
            }
            if (!list.complete) blocked.push(`the product's strategy list is not known to be complete (${list.rows.length} rows over ${list.pages} page(s)${list.total === null ? '' : `, the answer's total is ${list.total}`}): a new strategy could not be told from an old one`);
            const where = `product ${id}, ${statusWords(state.status)}, ${list.rows.length} strateg${list.rows.length === 1 ? 'y' : 'ies'} in its drawer`;
            const warn = (matchSample === false ? '; WARNING 样品规则: match_sample is false for this product — the page forces its 样品规则 step first, this command never saves sample rules' : '')
                + prepared.floorNotes.map((note) => `; WARNING 低佣金门槛: ${note}`).join('');
            return {
                blocked,
                desired: desiredOf(prepared),
                previewDetail: blocked.length > 0 ? `blocked — ${blocked.join('; ')}; nothing is sent for it (${where})` : `${where} -> create ${desiredOf(prepared)}${warn}`,
            };
        },
        request: (accepted, { prepared }) => publicLayeredRequest({
            productIds: accepted.map((a) => a.id), mode: prepared.mode.mode, def: input.def, ad: input.ad,
            circles: prepared.circles.map((c) => ({ info: c.info, type: c.commission.type, ratio: c.commission.ratio, second: c.commission.second })),
        }),
        async observe({ row, before, after, prepared }) {
            const desired = desiredOf(prepared);
            const described = (s) => ({
                strategyId: s.strategyId, kind: s.kind, status: s.status, type: s.cosRatioType, ratio: s.cosRatio, second: s.ladderCosRatio, endTime: s.endTime,
                ...(s.kind === 3 ? { conditions: s.conditionInfo } : {}),
            });
            if (before === null || !before.complete) return { text: 'the strategy list before the write was not complete, so no strategy can be told to be new', created: [] };
            const beforeIds = new Set(before.rows.map((r) => r.strategyId));
            const fresh = after.rows.filter((r) => !beforeIds.has(r.strategyId));
            const created = fresh.map(described);
            if (!after.complete) return { text: `the strategy list after the write is not known to be complete (${after.rows.length} rows over ${after.pages} page(s)${after.total === null ? '' : `, the answer's total is ${after.total}`}), so the new strategies cannot be told`, created };
            const problems = [];
            const gaps = [];
            const editableDefault = prepared.mode.mode === 'editable' && input.def !== null;
            const newAll = fresh.filter((s) => s.kind === 1);
            const newCircles = fresh.filter((s) => s.kind === 3);
            const newOther = fresh.filter((s) => s.kind !== 1 && s.kind !== 3);
            if (newOther.length > 0) problems.push(`${newOther.length} new strateg${newOther.length === 1 ? 'y' : 'ies'} of another kind appeared: ${newOther.map(strategyLine).join('; ')}`);
            if (editableDefault ? newAll.length > 1 : newAll.length > 0) problems.push(`${newAll.length} new all-creator strateg${newAll.length === 1 ? 'y' : 'ies'} appeared${editableDefault ? ', not one' : ' although the default is not being created'}: ${newAll.map(strategyLine).join('; ')}`);
            // the circles: the new kind-3 strategies must be exactly the requested ones, as a set of (type, commission, second value, end)
            const wantedKey = (c) => circleKey(c.commission.type, c.commission.ratio, c.commission.second, input.end.text, input.end.long);
            const gotKey = (s) => circleKey(s.cosRatioType, s.cosRatio, s.ladderCosRatio ?? 0, s.endTime ?? '?', typeof s.endTime === 'string' && s.endTime.startsWith('3000-'));
            const wanted = prepared.circles.map(wantedKey).sort();
            const got = newCircles.map(gotKey).sort();
            if (wanted.join('|') !== got.join('|')) problems.push(`the new circle strategies are ${newCircles.length === 0 ? 'none' : newCircles.map(strategyLine).join('; ')}, not the ${wanted.length} requested (${prepared.circles.map(circleWords).join('; ') || 'none'})`);
            else {
                // the values are the requested ones: each new circle must also carry the conditions of the requested circle of its values that it pairs with (compared as canonicalCondition)
                const pool = prepared.circles.map((c) => ({ key: wantedKey(c), info: c.info, cond: conditionKey(c.info), taken: false }));
                const unread = [];
                for (const s of newCircles) {
                    if (s.conditionInfo === null) { unread.push(s); continue; }
                    const key = gotKey(s);
                    const cond = conditionKey(s.conditionInfo);
                    const hit = pool.find((x) => !x.taken && x.key === key && x.cond === cond);
                    if (hit !== undefined) { hit.taken = true; continue; }
                    const near = pool.filter((x) => !x.taken && x.key === key).map((x) => conditionDifferences(x.info, s.conditionInfo)).sort((a, b) => a.length - b.length)[0] ?? [];
                    problems.push(`strategy ${s.strategyId} carries other conditions than the circle of its values that was requested (circle_condition.condition_circle_info differs in: ${near.join(', ') || 'its shape'})`);
                }
                if (unread.length > 0) gaps.push(`conditions not compared: ${unread.map((s) => `strategy ${s.strategyId}`).join(', ')} give${unread.length === 1 ? 's' : ''} back no circle_condition.condition_circle_info`);
            }
            for (const s of newCircles) {
                if (s.status !== 1 && s.status !== 4) problems.push(`new strategy ${s.strategyId} has status ${s.status}${statusText(s.status) ? ` (${statusText(s.status)})` : ''}, not 1 (生效中) or 4 (待生效)`);
                if (s.kind !== 3) problems.push(`strategy ${s.strategyId} is kind ${s.kind} (${kindText(s.kind) ?? '?'})`);
            }
            if (input.ad.length > 0) {
                for (const s of newCircles.filter((x) => x.cosRatioType === TYPE.double)) {
                    if (s.adRequirement === null) gaps.push(`the 投放内容要求 of strategy ${s.strategyId} is not given back`);
                    else if (s.adRequirement.join(',') !== input.ad.join(',')) problems.push(`strategy ${s.strategyId} has 投放内容要求 ${adWords(s.adRequirement)}, not ${adWords(input.ad)}`);
                }
            }
            // the default: through the row, as the command always read it
            if (editableDefault) {
                if (row === null) gaps.push('the 已推广商品 row could not be read again, so the default commission is not checked');
                else {
                    if (row.strategyId === null) problems.push('the row shows no all-creator strategy after the write');
                    if (row.cosRatio !== input.def.ratio) problems.push(`the row's commission is ${row.cosRatio}, not ${input.def.ratio}`);
                    if (input.def.type === TYPE.double) {
                        if (row.cosRatioAd === null) gaps.push('the row does not carry the double commission\'s second value (cos_info.cos_ratio_ad)');
                        else if (row.cosRatioAd !== input.def.second) problems.push(`the row's second value is ${row.cosRatioAd}, not ${input.def.second}`);
                        if (row.cosRatioType !== null && row.cosRatioType !== TYPE.double) problems.push(`the row's commission type is ${row.cosRatioType}, not double (3)`);
                    }
                }
                // a 投放内容要求 asked for a double default is read through the new kind-1 strategy of the drawer (the row does not carry it); what cannot be read is not a success
                if (input.def.type === TYPE.double && input.ad.length > 0) {
                    if (newAll.length === 0) gaps.push('the new default (all-creator) strategy is not in the drawer\'s list, so its 投放内容要求 is not read back');
                    for (const s of newAll) {
                        if (s.adRequirement === null) gaps.push(`the 投放内容要求 of the default strategy ${s.strategyId} is not given back`);
                        else if (s.adRequirement.join(',') !== input.ad.join(',')) problems.push(`the default strategy ${s.strategyId} has 投放内容要求 ${adWords(s.adRequirement)}, not ${adWords(input.ad)}`);
                    }
                }
            }
            if (problems.length > 0) return { text: `read back: ${problems.join('; ')}`, created };
            if (gaps.length > 0) return { text: `read back as requested, but not everything could be compared: ${gaps.join('; ')}`, created };
            return { text: desired, created };
        },
        // a read-only default must not move at all; an editable one is created, so the row's strategy, commission and status are expected to change
        watchFields: ({ prepared }) => (prepared.mode.mode === 'readonly' ? ['promotionId', 'strategyId', 'cosRatio'] : ['promotionId']),
        expectFields: ({ prepared }) => (prepared.mode.mode === 'readonly' ? ['status'] : ['status', 'strategyId', 'cosRatio']),
        extra({ observed, prepared }) {
            const created = observed === null ? [] : [...observed].flatMap(([productId, o]) => (o.created ?? []).map((s) => ({ productId, ...s })));
            return {
                evidence: 'grade B: the layered body is what the create page\'s own code builds; no answer of getPromotionData, allKolCosLimit (with product ids), the strategy circle\'s filter or the strategy drawer\'s list has ever been captured, and the layered mode has never been run against the platform',
                navigation: { isMultiLevel: prepared.nav.isMultiLevel, isAdDoubleCos: prepared.nav.isAdDoubleCos },
                layered: {
                    mode: prepared.mode.mode, why: prepared.mode.why,
                    default: input.def === null ? null : { type: input.def.type, ratio: input.def.ratio, second: input.def.second },
                    circles: prepared.circles.map((c) => ({ commission: { type: c.commission.type, ratio: c.commission.ratio, second: c.commission.second }, conditionCircleInfo: c.info })),
                    filterDefaults: prepared.filter?.defaults ?? null,
                    end: { text: input.end.text, longTerm: input.end.long }, adRequirement: input.ad, bounds: prepared.bounds,
                    lowCommission: { status: prepared.rule.status, floor: prepared.rule.floor, rule: prepared.rule.mode === 'refuse' ? 'effect period: a value below the floor is refused' : prepared.rule.mode === 'warn' ? 'warning period: a value below the floor is only warned about' : 'not in a low-commission period: no floor' },
                },
                ...(created.length > 0 ? { createdStrategies: created } : {}),
                undoHint: 'read the new strategies\' ids with "buyin promotion-strategy-state --product <product id>", then "buyin promotion-strategy-close --product <product id> --id <strategy id>" '
                    + '(reversible with "buyin promotion-strategy-recover") or "buyin promotion-strategy-delete" (cannot be undone)',
            };
        },
    };
    return runCreateFlow(hooks, opts, ctx);
}
