// Loaded with --import: moves JavaScript's clock SKELLY_CLOCK_SHIFT_DAYS days ahead, so a test can be
// run as if on a later day (test/clock-free.test.mjs). Dates built from a value are left alone.
const shift = Number(process.env.SKELLY_CLOCK_SHIFT_DAYS || 0) * 86_400_000;
const Real = Date;
class Shifted extends Real {
  constructor(...args) { if (args.length === 0) super(Real.now() + shift); else super(...args); }
  static now() { return Real.now() + shift; }
}
globalThis.Date = Shifted;
