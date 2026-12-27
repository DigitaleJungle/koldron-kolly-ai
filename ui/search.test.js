import { describe, expect, it } from "vitest";
import { offered, readPicks, readWords, searchContent, searchItems } from "./search.js";

const hit = (name, kind = "monsters", pack = "srd") => ({ kind, pack, source: pack, index: name.toLowerCase(), name, excerpt: `About ${name}` });

describe("AI search", () => {
  it("searches the AI's words and shows only its picks that were found", async () => {
    const prompts = [];
    const answers = ['```json\n{"words": ["swamp", "undead"], "kinds": ["monsters", "nonsense"]}\n```', '{"picks": [{"number": 2, "why": "Rises from the mud."}, {"number": 9, "why": "?"}, {"number": 2, "why": "again"}]}'];
    const ask = async (prompt) => (prompts.push(prompt), answers.shift());
    const queried = [];
    const query = async (...args) => (queried.push(args), [hit("Ghast"), hit("Zombie"), hit("Ghast", "monsters", "xmm"), hit("Ghoul", "monsters", "off")]);
    const picks = await searchContent({ question: "something in a swamp", kinds: ["monsters", "spells"], packsOff: ["off"] }, ask, query);
    expect(queried).toEqual([["swamp undead", 300, ["monsters"]]]);
    expect(picks).toEqual([hit("Zombie")]);
    expect(prompts[1]).toContain("1. Ghast (Monsters, srd): About Ghast\n2. Zombie");
    expect(prompts[1]).not.toContain("Ghoul");
  });

  it("doesn't ask the AI to pick when nothing was found", async () => {
    let asked = 0;
    expect(await searchContent({ question: "x", kinds: ["spells"] }, async () => (asked++, '{"words": ["zzz"], "kinds": []}'), async () => [])).toEqual([]);
    expect(asked).toBe(1);
  });

  it("picks from a campaign's own list in one ask, each text cut so a long list fits", async () => {
    const items = Array.from({ length: 300 }, (_, i) => ({ id: `n${i}`, name: `NPC ${i}`, text: `Job: smith\n${"x".repeat(900)}` }));
    let prompt = "";
    const ids = await searchItems({ question: "a smith", items }, async (p) => ((prompt = p), '{"picks": [{"number": 3, "why": "A smith."}, {"number": 1}, {"number": 301}]}'));
    expect(ids).toEqual(["n2", "n0"]);
    expect(prompt).toContain("1. NPC 0: Job: smith x");
    expect(prompt.length).toBeLessThan(65_000);
    const long = [{ id: "a", name: "Ada", text: `${"x".repeat(5000)} knows the hidden door` }];
    await searchItems({ question: "x", items: long }, async (p) => ((prompt = p), '{"picks": []}'));
    expect(prompt).toContain("knows the hidden door"); // a short list goes whole
    expect(await searchItems({ question: "x", items: [] }, () => expect.unreachable())).toEqual([]);
  });

  it("falls back to every kind when the one asked for has nothing", async () => {
    const queried = [];
    const query = async (_words, _limit, kinds) => (queried.push(kinds), kinds.includes("spells") ? [hit("Fireball", "spells")] : []);
    const answers = ['{"words": ["fire"], "kinds": ["feats"]}', '{"picks": [{"number": 1, "why": "Burns."}]}'];
    expect(await searchContent({ question: "x", kinds: ["feats", "spells"] }, async () => answers.shift(), query)).toMatchObject([{ name: "Fireball" }]);
    expect(queried).toEqual([["feats"], ["feats", "spells"]]);
  });

  it("offers each entry once, but both rules with one name, and says so when an answer can't be read", () => {
    const rule = (chapterName, pack) => ({ ...hit("Proficiency", "rule-sections", pack), chapterName });
    expect(offered([rule("Playing the Game"), rule("Equipment"), rule("Equipment", "other")])).toHaveLength(2);
    expect(offered(Array.from({ length: 60 }, (_, i) => hit(`M${i}`)))).toHaveLength(40);
    expect(readWords('{"words": "swamp"}', [])).toEqual({ words: "", kinds: [] });
    for (const bad of ["", "no idea", '{"picks": 3}', "{broken}"]) expect(() => readPicks(bad, [])).toThrow("couldn't be read");
  });
});
