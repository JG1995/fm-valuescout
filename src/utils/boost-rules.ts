/**
 * Boost rules the confirmations explain. Rust applies them; `boost-rules.test.ts` keeps
 * these copies equal to `player/service.rs` and `player/dynamic_pa.rs`.
 */
export const SQUAD_CA_BOOST_RULES = {
  peakAge: 25,
  maxIncrement: 20,
  ageLimit: 29,
} as const;

export const DYNAMIC_PA_RULES = {
  minutesBases: [
    { minutes: 900, base: 1 },
    { minutes: 1800, base: 2 },
    { minutes: 2700, base: 3 },
  ],
  ratingMultipliers: [
    { percentile: 0, multiplier: 0 },
    { percentile: 50, multiplier: 1 },
    { percentile: 75, multiplier: 1.5 },
    { percentile: 90, multiplier: 2 },
  ],
  ageCaps: [
    { oldestAge: 20, cap: 6 },
    { oldestAge: 22, cap: 4 },
    { oldestAge: 23, cap: 2 },
  ],
  lifetimeAllowance: 15,
  maxGap: 2,
} as const;
