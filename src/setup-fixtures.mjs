import { playbookSetupNames } from './playbook-policy.mjs';
import { detectLongSetup } from './setups.mjs';
import { readSetupWindow } from './setup-input.mjs';

function fixtureSessions() {
  const sessions = [];
  for (const day = new Date('2026-11-18T00:00:00Z'); sessions.length < 60; day.setUTCDate(day.getUTCDate() - 1)) {
    if (day.getUTCDay() !== 0 && day.getUTCDay() !== 6) sessions.unshift(day.toISOString().slice(0, 10));
  }
  return sessions;
}

export async function reviewedSetupFixture(setup, input, observations) {
  const window = await readSetupWindow(input);
  return { ...input, review: { setup, asOfSession: input.asOfSession,
    windowDigest: window.digest, reference: 'fixture-reviewed-pattern', observations } };
}

export async function setupFixtures() {
  const sessions = fixtureSessions();
  async function example(setup, update, observations, reject) {
    const input = { schema: 'playbook-setup-window/v1', source: 'SYNTHETIC', symbol: 'TEST.PBK',
      asOfSession: sessions.at(-1), sessions, bars: sessions.map(session => ({
        session, open: 100, high: 102, low: 98, close: 100, volume: 100,
      })) };
    update(input.bars);
    const negative = structuredClone(input), refused = structuredClone(observations);
    reject(negative.bars, refused);
    return { setup, positive: await reviewedSetupFixture(setup, input, observations),
      negative: await reviewedSetupFixture(setup, negative, refused), unreviewed: input };
  }
  const set = (bars, i, values) => Object.assign(bars.at(i), values);
  const breakAtClose = bars => set(bars, -1, { high: 105, close: 104, volume: 150 });
  const base = { start: sessions[0], end: sessions.at(-2) };
  return Promise.all([
    example('Reversal Extension', bars => set(bars, -1, { open: 92, high: 99, low: 90, close: 98, volume: 400 }),
      { extensionFrom10Ema: true, reversalBar: true, higherTimeframeSupport: true, heavyVolume: true },
      (_, review) => { review.higherTimeframeSupport = false; }),
    example('Wedge Pop', breakAtClose,
      { emaConvergence: true, tightRange: true, indexRelativeStrength: true, consolidation: { start: sessions.at(-7), end: base.end } },
      bars => set(bars, -1, { close: 99 })),
    example('EMA Crossback', bars => {
      set(bars, -2, { close: 104, high: 106 });
      set(bars, -1, { open: 104, low: 100, close: 105, high: 107 });
    }, { priorWedgePop: true, wedgeSession: sessions.at(-2) },
    bars => set(bars, -1, { low: 104 })),
    example('Base n’ Break', breakAtClose,
      { multiWeekBase: true, emaSupport: true, base, supportEma: 20 },
      bars => set(bars, -1, { close: 102 })),
    example('CAN SLIM breakout', breakAtClose, { pattern: 'FLAT_BASE', base, qualifiedPattern: true, pivot: 102 },
      bars => set(bars, -1, { volume: 149 })),
    example('Buyable gap-up', bars => set(bars, -1, { open: 104, high: 108, low: 103, close: 107 }),
      { qualifiedBase: true, base, catalyst: true, resistance: 102 },
      bars => set(bars, -1, { open: 102, low: 101 })),
    example('Ignite Bar', bars => set(bars, -1, { high: 111, low: 97, close: 110, volume: 300 }),
      { wideRange: true, heavyVolume: true, continuation: true },
      (_, review) => { review.continuation = false; }),
    example('Volatility contraction', bars => {
      set(bars, -4, { high: 120, low: 94, volume: 200 });
      set(bars, -3, { high: 112, low: 96, volume: 150 });
      set(bars, -2, { high: 108, low: 98, volume: 130 });
      set(bars, -1, { high: 115, close: 113 });
    }, { advance: true, dryingVolume: true }, bars => set(bars, -2, { volume: 150 })),
  ]);
}

export async function setupFixtureReport() {
  const fixtures = await setupFixtures();
  const matches = new Map(fixtures.map(item => [item.setup, item]));
  return { schema: 'playbook-setup-fixtures/v1', source: 'SYNTHETIC', results: await Promise.all(
    playbookSetupNames.map(async setup => {
      const { positive, negative, unreviewed } = matches.get(setup);
      const [detected, rejected, unresolved] = await Promise.all(
        [positive, negative, unreviewed].map(window => detectLongSetup(setup, window)));
      return { setup, detected, rejected, unresolved };
    }),
  ) };
}
