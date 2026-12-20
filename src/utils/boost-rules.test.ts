import { describe, expect, it } from "vitest";
import rustDynamicPaSource from "../../src-tauri/src/features/player/dynamic_pa.rs?raw";
import rustPlayerServiceSource from "../../src-tauri/src/features/player/service.rs?raw";
import { DYNAMIC_PA_RULES, SQUAD_CA_BOOST_RULES } from "./boost-rules";

function rustInteger(source: string, name: string) {
  const value = source.match(
    new RegExp(`const ${name}: (?:i64|usize) = ([\\d_]+);`),
  )?.[1];
  expect(value, name).toBeDefined();
  return Number((value ?? "").replaceAll("_", ""));
}

function rustPairs(source: string, name: string) {
  const block = source.match(
    new RegExp(`const ${name}: \\[[^\\]]+\\] = \\[([^\\]]*)\\];`),
  )?.[1];
  expect(block, name).toBeDefined();
  return [...(block ?? "").matchAll(/\(([\d_]+), ([\d_]+)\)/g)].map(
    ([, first, second]) => [
      Number(first.replaceAll("_", "")),
      Number(second.replaceAll("_", "")),
    ],
  );
}

describe("boost rules shown in confirmations", () => {
  it("match the Rust squad CA boost", () => {
    expect(SQUAD_CA_BOOST_RULES).toEqual({
      peakAge: rustInteger(rustPlayerServiceSource, "SQUAD_BOOST_PEAK_AGE"),
      maxIncrement: rustInteger(
        rustPlayerServiceSource,
        "SQUAD_BOOST_MAX_INCREMENT",
      ),
      ageLimit: rustInteger(rustPlayerServiceSource, "CA_BOOST_AGE_LIMIT"),
    });
  });

  it("match the Rust dynamic PA rule", () => {
    expect(
      DYNAMIC_PA_RULES.minutesBases.map(({ minutes, base }) => [minutes, base]),
    ).toEqual(rustPairs(rustDynamicPaSource, "MINUTES_BASES"));
    expect(
      DYNAMIC_PA_RULES.ratingMultipliers.map(({ percentile, multiplier }) => [
        percentile,
        multiplier * 2,
      ]),
    ).toEqual(rustPairs(rustDynamicPaSource, "RATING_MULTIPLIER_HALVES"));
    expect(
      DYNAMIC_PA_RULES.ageCaps.map(({ oldestAge, cap }) => [oldestAge, cap]),
    ).toEqual(rustPairs(rustDynamicPaSource, "AGE_CAPS"));
    expect(DYNAMIC_PA_RULES.lifetimeAllowance).toBe(
      rustInteger(rustDynamicPaSource, "LIFETIME_ALLOWANCE"),
    );
    expect(DYNAMIC_PA_RULES.maxGap).toBe(
      rustInteger(rustDynamicPaSource, "MAX_GAP"),
    );
  });
});
