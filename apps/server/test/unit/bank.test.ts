import {
  DEFAULT_CATEGORIES,
  ROUND_CHOICES,
  WORD_CATEGORY_IDS,
  WORD_OPTION_COUNT,
  WordSchema,
} from "@doodle/protocol";
import type { Settings, WordCategoryId } from "@doodle/protocol";
import { describe, expect, it } from "vitest";
import { newRoom } from "../../src/core/state";
import { wordPool } from "../../src/core/words";
import { bank } from "../../src/words/bank";

const unique = (ids: readonly WordCategoryId[]) => new Set(ids.flatMap((id) => bank[id]));

function settings(patch: Partial<Settings>): Settings {
  return { ...newRoom("ABCD", 0, "ok").settings, ...patch };
}

describe("word bank", () => {
  it("has exactly one list per category and no actions list", () => {
    expect(Object.keys(bank)).toEqual([...WORD_CATEGORY_IDS]);
    expect(bank).not.toHaveProperty("actions");
  });

  it("has the approved number of words per category", () => {
    expect(Object.fromEntries(Object.entries(bank).map(([id, words]) => [id, words.length]))).toEqual({
      animals: 25,
      objects: 51,
      food: 24,
      nature: 18,
      places: 8,
      fantasy: 10,
    });
  });

  it.each(WORD_CATEGORY_IDS)("has no duplicates and only valid, normalized words in %s", (id) => {
    const words = bank[id];
    expect(new Set(words).size).toBe(words.length);
    for (const word of words) expect(WordSchema.parse(word)).toBe(word);
  });

  it("has 124 unique words overall and 111 over the default categories", () => {
    expect(unique(WORD_CATEGORY_IDS).size).toBe(124);
    expect(unique(DEFAULT_CATEGORIES).size).toBe(111);
  });

  it("shares exactly the approved words between categories", () => {
    const seen = new Map<string, number>();
    for (const id of WORD_CATEGORY_IDS)
      for (const word of bank[id]) seen.set(word, (seen.get(word) ?? 0) + 1);
    const shared = [...seen].filter(([, count]) => count > 1).map(([word]) => word);
    expect(shared.sort()).toEqual(
      [
        "sun",
        "moon",
        "star",
        "house",
        "tree",
        "flower",
        "cloud",
        "crown",
        "sword",
        "egg",
        "tent",
        "castle",
      ].sort(),
    );
  });

  it.each(WORD_CATEGORY_IDS)("has enough words in %s alone for the longest game", (id) => {
    const needed = Math.max(...ROUND_CHOICES) + WORD_OPTION_COUNT - 1;
    expect(unique([id]).size).toBeGreaterThanOrEqual(needed);
    expect(
      wordPool(
        settings({
          categories: [id],
          customWords: [],
          rounds: Math.max(...ROUND_CHOICES) as Settings["rounds"],
        }),
      ).length,
    ).toBeGreaterThanOrEqual(needed);
  });

  it("counts a custom word that is already in the bank once", () => {
    const places = wordPool(settings({ categories: ["places"], customWords: [] }));
    const withCustom = wordPool(settings({ categories: ["places"], customWords: ["castle", "submarine"] }));
    expect(withCustom).toHaveLength(places.length + 1);
    expect(withCustom.filter((word) => word === "castle")).toHaveLength(1);
    expect(withCustom).toContain("submarine");
  });
});
