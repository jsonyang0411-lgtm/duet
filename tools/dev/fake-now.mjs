// Preload for a date-sensitivity sweep of the test suite: moves the wall clock to DY_FAKE_NOW (ISO text) and lets it run on from there.
// Date.now() and `new Date()` are shifted; `new Date(x)`, Date.UTC and Date.parse are the real ones. Timers are untouched.
const fake = process.env.DY_FAKE_NOW;
if (fake) {
  const RealDate = Date;
  const realNow = RealDate.now.bind(RealDate);
  const shift = RealDate.parse(fake) - realNow();
  if (Number.isNaN(shift)) throw new Error('DY_FAKE_NOW is not a date: ' + fake);
  globalThis.Date = class extends RealDate {
    constructor(...args) { if (args.length === 0) super(realNow() + shift); else super(...args); }
    static now() { return realNow() + shift; }
  };
}
