// 人群运营 · 自定义人群 的写 (the 创建人群 page and the 删除 button of the 自定义人群 tab): the requests and the rules around them. Pure — no browser, no network.
//
// A custom crowd is a rule the seller keeps in the back office (shop tags joined by 且 or 或): it reaches no buyer and costs nothing until something is sent TO it (an 运营计划 is a
// different write, not built). Page code (ark-app-circle chunks 9424 / 7691 / 8454 / 5006; the spec read from it is in docs/REVERSE-ENGINEERING.md §第十九轮), `transform:false`, so the
// keys are the camelCase of the code on the wire:
//
//   POST   /api/edith/crm/crowd           {recCrowdInfo: {name, custom: true, crowdDesc, baseCondition}}       baseCondition is JSON TEXT
//   DELETE /api/edith/crm/crowd?id=<id>   no body                                                              the page says 删除后不可恢复
//
// baseCondition is built exactly as the page builds it: {relation: "and"|"or", children: [...]}, a leaf {k, v, o} per tag — a shop label (认知 兴趣 意向 新客 老客 流失 分享 忠诚 粉丝) is
// {k: <id>, v: 1, o: "EQUAL"}; a time-window tag (浏览商详 浏览店铺页 加购, 近 7 / 30 / 90 / 180 天) is {k: <id of that window>, v: 0, o: "GREATER"}; 支付 (a window and a count range) is ONE
// child {relation: "and", children: [{k, v: min, o: "GREATER"}, {k, v: max, o: "LESS_EQUAL"}]}. crowdDesc is the sentence the page writes from the same tags
// ("近30天支付2-5次且新客"). The tags built here are the shop labels the page offers; the member levels and the 策略人群 (personas) are not built.
//
// The same path with overrideCrowdId is the page's 编辑老客 (it rewrites the OFFICIAL 老客 tiers, and what is bound to them): not this write, and the write guard refuses a body that has it.

import { usageError } from '../errors.mjs';

export const CROWD_APP = 'ark-app-circle';
export const CROWD_WRITE_PATH = 'edith:/crm/crowd';

/** 店铺标签 that are a plain yes: the tag ids of the page (chunk 5006). */
export const SHOP_LABELS = Object.freeze({ 认知: 7000038, 兴趣: 7000039, 意向: 7000040, 新客: 7000033, 老客: 7000034, 流失: 7000035, 分享: 7000043, 忠诚: 7000044, 粉丝: 7000007 });
/** 店铺标签 over a time window: one tag id per window (chunk 9424), and the page's sentence for it (N = days, M = the count range). */
export const WINDOW_TAGS = Object.freeze({
    浏览商详: Object.freeze({ ids: Object.freeze({ 7: 7000023, 30: 7000024, 90: 7000025, 180: 7000026 }), desc: '近N天浏览过商详' }),
    浏览店铺页: Object.freeze({ ids: Object.freeze({ 7: 7000015, 30: 7000016, 90: 7000017, 180: 7000018 }), desc: '近N天浏览过店铺页' }),
    加购: Object.freeze({ ids: Object.freeze({ 7: 7000019, 30: 7000020, 90: 7000021, 180: 7000022 }), desc: '近N天加购过商品' }),
    支付: Object.freeze({ ids: Object.freeze({ 7: 7000027, 30: 7000028, 90: 7000029, 180: 7000030 }), desc: '近N天支付M次', counted: true }),
});
export const WINDOWS = Object.freeze([7, 30, 90, 180]);
/** The page lets at most one of these be chosen ("新客、老客、流失至多可选择一个标签"). */
const ONE_OF = Object.freeze(['新客', '老客', '流失']);
export const RELATIONS = Object.freeze({ and: '且', or: '或' });

/**
 * `--tag` texts → tags. A label is its name ("新客"); a window tag adds the days ("浏览商详:30"); 支付 adds the days and the count range ("支付:30:2-5", whole numbers 1..100, min <= max, as the page
 * checks). Each tag at most once; at most one of 新客 / 老客 / 流失.
 */
export function parseTags(texts) {
    if (!Array.isArray(texts) || texts.length === 0) throw usageError('--tag is required (at least one: 认知 兴趣 意向 新客 老客 流失 分享 忠诚 粉丝, or 浏览商详:30 浏览店铺页:7 加购:90 支付:30:2-5)');
    const tags = [];
    for (const raw of texts) {
        const [label, days, range, ...rest] = String(raw).trim().split(':');
        if (rest.length) throw usageError(`--tag "${raw}" has too many parts`);
        if (Object.hasOwn(SHOP_LABELS, label)) {
            if (days !== undefined) throw usageError(`--tag ${label} takes no window`);
            tags.push({ kind: 'label', label, id: SHOP_LABELS[label] });
            continue;
        }
        const w = Object.hasOwn(WINDOW_TAGS, label) ? WINDOW_TAGS[label] : null;
        if (!w) throw usageError(`--tag "${raw}" is not a tag: ${Object.keys(SHOP_LABELS).join(' ')}, ${Object.keys(WINDOW_TAGS).filter((k) => k !== '支付').map((k) => `${k}:<${WINDOWS.join('|')}>`).join(' ')}, 支付:<days>:<min>-<max>`);
        if (!/^\d+$/.test(days ?? '') || !WINDOWS.includes(Number(days))) throw usageError(`--tag ${label} needs the days: ${label}:${WINDOWS.join('|')}`);
        const d = Number(days);
        if (w.counted) {
            const m = /^(\d+)-(\d+)$/.exec(range ?? '');
            if (!m) throw usageError('--tag 支付 needs the count range: 支付:<days>:<min>-<max>, whole numbers 1 to 100');
            const [min, max] = [Number(m[1]), Number(m[2])];
            if (min < 1 || max > 100 || min > max) throw usageError('the 支付 range is whole numbers 1 to 100 with min <= max (the page: 请输入1～100的整数)');
            tags.push({ kind: 'pay', label, days: d, id: w.ids[d], min, max });
        } else {
            if (range !== undefined) throw usageError(`--tag ${label} takes only the days`);
            tags.push({ kind: 'window', label, days: d, id: w.ids[d] });
        }
    }
    const names = tags.map((t) => t.label + (t.days ? `:${t.days}` : ''));
    if (new Set(names).size !== names.length) throw usageError('the same tag is given twice');
    if (tags.filter((t) => ONE_OF.includes(t.label)).length > 1) throw usageError('至多选择一个 of 新客 / 老客 / 流失 (the page: 新客、老客、流失至多可选择一个标签)');
    return tags;
}

/** The rule, as the page's builder makes it. */
export function buildCondition(relation, tags) {
    if (!Object.hasOwn(RELATIONS, relation)) throw usageError('--relation must be and or or');
    const children = tags.map((t) => {
        if (t.kind === 'label') return { k: t.id, v: 1, o: 'EQUAL' };
        if (t.kind === 'window') return { k: t.id, v: 0, o: 'GREATER' };
        return { relation: 'and', children: [{ k: t.id, v: t.min, o: 'GREATER' }, { k: t.id, v: t.max, o: 'LESS_EQUAL' }] };
    });
    return { relation, children };
}

/** The sentence the page writes from the tags: "近30天支付2-5次且新客". */
export function describeCrowd(relation, tags) {
    const part = (t) => {
        if (t.kind === 'label') return t.label;
        const base = WINDOW_TAGS[t.label].desc.replace('N', String(t.days));
        return t.kind === 'pay' ? base.replace('M', `${t.min}-${t.max}`) : base;
    };
    return tags.map(part).join(RELATIONS[relation]);
}

/** The create body, as the page builds it. */
export function createBody({ name, relation = 'and', tags }) {
    if (typeof name !== 'string' || name.trim() === '') throw usageError('--name is required (the crowd\'s name)');
    return { recCrowdInfo: { name, custom: true, crowdDesc: describeCrowd(relation, tags), baseCondition: JSON.stringify(buildCondition(relation, tags)) } };
}

export function deleteQuery(id) {
    if (typeof id !== 'string' || !/^[A-Za-z0-9_-]+$/.test(id)) throw usageError('--id is required (the custom crowd\'s id, as "xhs crowds --tab custom" lists it)');
    return { id };
}

/** A rule with its keys in a fixed order, as text: the platform may write the JSON back differently (spaces, key order), which is not a different rule. */
export function canonicalRule(rule) {
    const sort = (v) => {
        if (Array.isArray(v)) return v.map(sort);
        if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v).sort().map((k) => [k, sort(v[k])]));
        return v;
    };
    return JSON.stringify(sort(rule));
}

const sameId = (a, b) => String(a) === String(b);

/**
 * Before anything is sent. `custom` / `recommended` are the rows of the two tabs now (src/ark/users.mjs readCrowds).
 * create: a custom crowd with the same name AND the same rule → at desired (it is there). delete: an id of an official crowd → conflict (the page has no delete for them); an id in
 * neither list → at desired (already gone, or never there: the end state is the same); an id of a custom crowd → the row.
 */
export function judgeCrowd(action, { custom, recommended, name, rule, id }) {
    if (action === 'create') {
        const same = custom.find((c) => c.name === name && canonicalRule(c.rule) === canonicalRule(rule));
        return same ? { atDesired: true, row: same } : {};
    }
    if (recommended.some((c) => sameId(c.id, id))) return { conflict: `crowd ${id} is an official recommended crowd: the page has no delete for it and neither does this command` };
    const row = custom.find((c) => sameId(c.id, id)) ?? null;
    return row ? { row } : { atDesired: true };
}

/** What the custom list after the write says. */
export function observedAfter(action, { before, after, name, rule, id }) {
    const count = after.length;
    if (action === 'create') {
        const known = new Set(before.map((c) => String(c.id)));
        const mine = after.find((c) => !known.has(String(c.id)) && c.name === name && canonicalRule(c.rule) === canonicalRule(rule)) ?? null;
        return { id: mine ? mine.id : null, observed: { ruleOfNew: mine ? canonicalRule(mine.rule) : undefined, descriptionOfNew: mine ? mine.description : undefined, count } };
    }
    return { id, observed: { present: after.some((c) => sameId(c.id, id)), count } };
}

export function requestedAfter(action, { before, rule, crowdDesc }) {
    if (action === 'create') return { ruleOfNew: canonicalRule(rule), descriptionOfNew: crowdDesc, count: before.length + 1 };
    return { present: false, count: before.length - 1 };
}
