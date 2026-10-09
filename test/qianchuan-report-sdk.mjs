// A test helper (not a test file: no ".test." in the name) for the `sdk` diagnostic of the write commands: it makes the fake tab answer the page-SDK probe
// (readSdkProtection in src/commands/qianchuan/report-common.mjs, recognised by "shouldProtectRequest") with a chosen answer, and every other expression as before.
/**
 * @param factory a pageFactory result (qianchuan-write-helpers.mjs)
 * @param answer  what the probe evaluates to: true, false, 'no-sdk', anything else ('unknown'), or a function (expression) => value that may throw (a tab that cannot be asked)
 */
export function withSdk(factory, answer) {
    const make = factory.make;
    factory.make = (site) => {
        const t = make(site);
        const evaluate = t.evaluate.bind(t);
        t.evaluate = async (expression, ...rest) => {
            if (String(expression).includes('shouldProtectRequest')) return typeof answer === 'function' ? answer(expression) : answer;
            return evaluate(expression, ...rest);
        };
        return t;
    };
    return factory;
}
