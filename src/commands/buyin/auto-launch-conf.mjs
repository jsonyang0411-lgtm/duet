// `buyin auto-launch-conf`: the shop's 一键自动推广 setting (the promote-manage page, /dashboard/product/promote-manage; function BY-04).
//
// Same request the page sends (captured 2026-09-28): GET /pc/api/autolaunch/getAutoLaunchConf — no query at all. 百应 enforces the page signature on
// most endpoints; whether this one accepts an unsigned request over HTTP has not been tried: an empty 200 is reported as SCHEMA_MISMATCH.
//
// Answer contract (seen once, 2026-09-28, non-empty): { st, code, msg, data: { cos_ratio, sample_configure: { sample_type, apply_style, buy_volume_limit,
// buy_style, operate_free_type }, status, auto_num, is_low_cos, low_cos_limit }, total, extra: { log_id, now } }. With one captured answer, every key
// of it is required and typed as it was seen (numbers as whole numbers, is_low_cos true/false): a missing or retyped one is SCHEMA_MISMATCH, never a
// null in the projection.
//
// Enumerations and units — nothing here is shown by an answer:
// - status: the page's component offers the button 一键自动推广 (to switch it on) when status is 2, and otherwise shows "自动推广已开启" with a hover
//   panel; for status 1 it also renders a "paused" panel that takes is_low_cos. The captured answer's status was not 2. Codes are passed on; no name is given.
// - cos_ratio: the commission the automatic promotion sets; the page's modals take whole percent (1-50 elsewhere on the page); unit unverified here.
// - sample_configure.*, auto_num, low_cos_limit: the platform's numbers, meaning unverified (the page reads sample_configure as the sample rules the
//   automatic promotion applies, and shows auto_num as a count of products).
// What was not seen: any other status, a shop that never switched it on, and the write side (POST /pc/api/autolaunch/operateAutoLaunchConf).

import { objectField, readJson } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { mismatch } from './data-common.mjs';

export const options = { raw: { type: 'boolean' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy buyin auto-launch-conf — the shop's 一键自动推广 setting (read only)

  --raw                keep the platform's whole answer instead of the projected fields
  --no-open            do not open a background tab when no 百应 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Fields: status (the platform's code: the page's component offers 一键自动推广 for 2 and shows the setting as switched on otherwise; no name is
given), cosRatio, autoNum, isLowCos, lowCosLimit, sampleConfigure { sampleType, applyStyle, buyVolumeLimit, buyStyle, operateFreeType } — the platform's
numbers, unit and meaning unverified. Every key of the one captured answer is required: a missing or retyped one is SCHEMA_MISMATCH. Not verified:
other status codes, a shop that never switched it on, and the HTTP form (百应 enforces the page signature on most endpoints; an empty 200 is
reported as SCHEMA_MISMATCH, never as no data).
`;

const kindOf = (v) => (v === undefined ? 'missing' : v === null ? 'null' : Array.isArray(v) ? 'a list' : typeof v === 'object' ? 'an object' : `a ${typeof v}`);

/** The keys of the captured setting: exactly what `autoLaunchOf` projects. Any other key of an answer is "unprojected". */
const PROJECTED_KEYS = Object.freeze(['status', 'cos_ratio', 'auto_num', 'is_low_cos', 'low_cos_limit', 'sample_configure']);
const PROJECTED_SAMPLE_KEYS = Object.freeze(['sample_type', 'apply_style', 'buy_volume_limit', 'buy_style', 'operate_free_type']);

/**
 * The setting of one answer as a RECORD: the projection (the fields this tool knows), `raw` — the platform's whole setting object (`data`) exactly as
 * answered — and `unprojected`, the paths of the keys the projection does not carry (`data.<key>`, `data.sample_configure.<key>`). A write that cannot be
 * undone by this tool (switching the automatic promotion off) keeps this as the record of what the setting was: the page's setting form reads more keys than the
 * one capture shows (sale_30_day, sell_score, level, fans_num, default_sus_audit and others), and a shop with customised rules may carry them.
 */
export function autoLaunchRecord(json, what = '一键自动推广设置') {
    const projected = autoLaunchOf(json, what);
    const data = json.data;
    const unprojected = [
        ...Object.keys(data).filter((k) => !PROJECTED_KEYS.includes(k)).map((k) => `data.${k}`),
        ...Object.keys(data.sample_configure).filter((k) => !PROJECTED_SAMPLE_KEYS.includes(k)).map((k) => `data.sample_configure.${k}`),
    ];
    return { ...projected, raw: structuredClone(data), unprojected };
}

/** The setting of one answer, checked against the captured shape and projected. */
export function autoLaunchOf(json, what = '一键自动推广设置') {
    const data = objectField(json, 'data', what);
    const whole = (obj, key, path) => {
        if (!Number.isInteger(obj[key])) throw mismatch(what, `"${path}" is ${kindOf(obj[key])}, not a whole number`);
        return obj[key];
    };
    const sample = objectField(data, 'sample_configure', what);
    if (typeof data.is_low_cos !== 'boolean') throw mismatch(what, `"data.is_low_cos" is ${kindOf(data.is_low_cos)}, not true or false`);
    return {
        status: whole(data, 'status', 'data.status'),
        cosRatio: whole(data, 'cos_ratio', 'data.cos_ratio'),
        autoNum: whole(data, 'auto_num', 'data.auto_num'),
        isLowCos: data.is_low_cos,
        lowCosLimit: whole(data, 'low_cos_limit', 'data.low_cos_limit'),
        sampleConfigure: {
            sampleType: whole(sample, 'sample_type', 'data.sample_configure.sample_type'),
            applyStyle: whole(sample, 'apply_style', 'data.sample_configure.apply_style'),
            buyVolumeLimit: whole(sample, 'buy_volume_limit', 'data.sample_configure.buy_volume_limit'),
            buyStyle: whole(sample, 'buy_style', 'data.sample_configure.buy_style'),
            operateFreeType: whole(sample, 'operate_free_type', 'data.sample_configure.operate_free_type'),
        },
    };
}

export async function run(opts, ctx) {
    const site = SITES.buyin;
    const t = await makeTransport(site, opts, ctx);
    try {
        const what = '一键自动推广设置';
        const json = await readJson(t, site, buildRequest({ site, path: '/pc/api/autolaunch/getAutoLaunchConf' }), { what });
        const setting = autoLaunchOf(json, what);
        return { result: { site: site.id, command: 'auto-launch-conf', ...(opts.raw ? { raw: json } : { setting }) } };
    } finally {
        t.close();
    }
}
