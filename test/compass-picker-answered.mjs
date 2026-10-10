// A test helper for the 罗盘 commands that read their page's date picker first (src/commands/compass/picker-window.mjs) AND whose answers carry the days of the window (a daily series
// labelled "MM/DD", a chart whose positions name the window): not a test file (no ".test." in the name). Every date here is made up.
//
// Why it exists. compass-analysis-harness.mjs readMatrix() can take `picker`, and then adds the tests every picker command gets - among them one whose last day with data is TWO days before
// today (LATEST_EARLY). It answers that run with `cfg.answer()`, which has no way to know the window the request asks for, so a command whose answer is checked against the window's days
// (talent-overview / talent-audience cards, account-trade-trend) cannot take `picker` there: with the early window its fixed answer is refused as SCHEMA_MISMATCH, rightly. Those commands'
// matrices run on `pickerAnswered(mod)` instead - the same command, whose date-configuration request is answered by the stand-in platform itself (the usual configuration: the last day with
// data is yesterday of the test clock) on either transport - and the tests that a picker command gets (the order of the requests, the early window, the note, the configurations that cannot
// be read, HTTP) are written by hand in the test file, with answers built for the window the request carries. If the harness one day hands `cfg.answer` the request, this file goes.

import { RANGE, pickerConfig, withPickerConfig } from './compass-picker-fixtures.mjs';

/** A copy of the command module `mod` whose run answers its page's date configuration itself on the page transport (ctx.makeTransport) and over HTTP (ctx.fetch). Help, options and exports are the command's own. */
export function pickerAnswered(mod, config = null) {
    return {
        ...mod,
        run(opts, ctx) {
            const next = { ...ctx };
            if (typeof ctx.makeTransport === 'function') {
                const holder = withPickerConfig({ make: ctx.makeTransport }, { config });
                next.makeTransport = holder.make;
            }
            if (typeof ctx.fetch === 'function') {
                next.fetch = async (url, init) => {
                    if (new URL(url).pathname !== RANGE) return ctx.fetch(url, init);
                    return new Response(JSON.stringify(config ?? pickerConfig()), { status: 200, headers: { 'content-type': 'application/json' } });
                };
            }
            return mod.run(opts, next);
        },
    };
}
