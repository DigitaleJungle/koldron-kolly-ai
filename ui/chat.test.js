import { describe, expect, it } from "vitest";
import { asText, converse, lookUp, readLookups } from "./chat.js";
import { blocks, inline } from "./markdown.js";

const hit = (name, kind = "monsters", pack = "srd") => ({ kind, pack, source: pack.toUpperCase(), index: name.toLowerCase().replace(/ /g, "-"), name, excerpt: `About ${name}` });
const LIBRARY = [hit("Ghast"), hit("Giant Ape"), hit("Ape"), hit("Hidden", "monsters", "off")];
const WORLD = {
  locations: [{ id: "l1", parent: null, name: "Old Mill", secrets: "<p>A <b>trapdoor</b></p>", npcIds: ["n1"], pins: [{ x: 0.1, y: 0.2, title: "Door", text: "" }] }],
  npcs: [{ id: "n1", parent: null, name: "Ada", job: "Miller", backstory: "x".repeat(5000) }],
  npcGroups: [],
};

function koldron() {
  const calls = [];
  const call = async (name, ...args) => {
    calls.push([name, ...args]);
    if (name === "search.query") return LIBRARY.filter((h) => args[0].toLowerCase().split(" ").some((w) => h.name.toLowerCase().includes(w)));
    if (name === "packs.readEntry") return { pack: "srd", source: "SRD", entry: { name: "Ghast", hit_points: 36, url: "/x" }, related: [] };
    if (name === "campaign.read") return { world: WORLD, characters: [], encounters: [], sessions: [{ id: "s", number: 3, title: "The mill", scenes: [{ id: "c", title: "Arrival", locationId: "l1", npcIds: ["n1"] }] }] }[args[1]];
    throw new Error(`unexpected ${name}`);
  };
  return { call, calls };
}
const chat = (over = {}) => ({ history: [], question: "a monster I don't have", campaign: "c1", packsOff: ["off"], refs: new Map(), ...over });
const run = (c, answers, extra = {}) => {
  const [prompts, steps] = [[], []];
  const { call } = koldron();
  return converse(c, { ask: async (p) => (prompts.push(p), answers.shift()), call, report: (s) => steps.push(s), stopped: () => false, ...extra }).then((answer) => ({ answer, prompts, steps }));
};

describe("the chat", () => {
  it("runs the lookups the AI asks for, gives it their results, and returns its answer", async () => {
    const c = chat({ history: [{ from: "dm", text: "Hi" }, { from: "kolly", text: "Hello" }] });
    const { answer, prompts, steps } = await run(c, ['Let me look.\n```json\n{"lookups": [{"do": "have", "names": ["Ghast", "Bodak"]}, {"do": "campaign", "what": "sessions"}]}\n```', " Try a **Bodak**. "]);
    expect(answer).toBe("Try a **Bodak**.");
    expect(prompts[0]).toContain("DM: Hi\n\nKolly: Hello\n\nDM: a monster I don't have");
    expect(prompts[1]).toContain("- Ghast: yes, Ghast [monsters/srd/ghast]\n- Bodak: no");
    expect(prompts[1]).toContain("Session 3: The mill");
    expect(steps).toEqual(["Thinking…", "Checking what you have…", "Reading your sessions…", "Thinking…"]);
    expect([...c.refs.keys()]).toEqual(["monsters/srd/ghast"]);
  });

  it("answers after the last round at most, goes on after a failed or unreadable lookup, and stops when asked", async () => {
    const again = '{"lookups": [{"do": "search", "words": "ape"}]}';
    await expect(run(chat(), Array(9).fill(again))).rejects.toThrow("more specific");
    const { prompts } = await run(chat(), ['{"lookups": [oops]}', '{"lookups": [{"do": "read", "refs": ["monsters/srd/nope"]}, {"do": "dance"}]}', "Done"]);
    expect(prompts[1]).toContain("couldn't be read");
    expect(prompts[2]).toContain("not a ref from a lookup");
    expect(prompts[2]).toContain('no lookup "dance"');
    expect((await run(chat(), ["Answer"], { stopped: () => true })).answer).toBeNull();
  });

  it("tells an exact name from a similar one, and what's switched off for the campaign", async () => {
    const c = { ...chat(), ...koldron() };
    const text = await lookUp({ do: "have", names: ["ape", "Hidden", "Giant"] }, c, 9999);
    expect(text).toBe("- ape: yes, Ape [monsters/srd/ape]\n- Hidden: only in a pack that's switched off for this campaign (OFF)\n- Giant: no, but there is Giant Ape [monsters/srd/giant-ape]");
    expect(await lookUp({ do: "search", words: "hidden" }, c, 9999)).toBe("Nothing found.");
    expect(c.refs.has("monsters/off/hidden")).toBe(false);
    expect(await lookUp({ do: "read", refs: ["monsters/srd/ape"] }, c, 9999)).toBe('monsters/srd/ape (SRD): {"name":"Ghast","hit_points":36}');
  });

  it("reads the campaign as text, with names for ids, and nothing of it outside one", async () => {
    const c = { ...chat(), ...koldron() };
    expect(await lookUp({ do: "campaign", what: "locations" }, c, 9999)).toBe("- Old Mill. name: Old Mill; secrets: A trapdoor; npc: Ada; pins: title: Door");
    expect(await lookUp({ do: "campaign", what: "sessions", names: ["mill"] }, c, 9999)).toContain("scenes: title: Arrival; location: Old Mill; npc: Ada");
    expect(await lookUp({ do: "campaign", what: "npcs", names: ["Bo"] }, c, 9999)).toBe("None with that name. There are: Ada");
    expect((await lookUp({ do: "campaign", what: "npcs" }, c, 500)).length).toBe(500);
    expect(await lookUp({ do: "campaign", what: "constructor" }, c, 9999)).toContain('"what" is one of');
    const outside = { ...chat({ campaign: null }), ...koldron() };
    expect(await lookUp({ do: "campaign", what: "npcs" }, outside, 9999)).toBe("No campaign is open.");
    expect(outside.calls).toEqual([]);
    expect(asText({ hp: 0, tags: [], note: null }, new Map())).toBe("hp: 0");
  });

  it("takes only lookups as lookups", () => {
    expect(readLookups("Use {braces} freely.")).toBeNull();
    expect(readLookups('{ "lookups": "x" }')).toEqual([]);
    expect(readLookups(`{"lookups": [${Array(9).fill('{"do":"have"}').join(",")}]}`)).toHaveLength(6);
  });
});

describe("an answer's Markdown", () => {
  it("reads bold, italics, code and links, and leaves loose signs alone", () => {
    expect(inline("A **big [Ghast](koldron:monsters/srd/ghast)** at *night*, `2d6`.")).toEqual([
      "A ",
      { tag: "strong", inside: ["big ", { tag: "a", href: "koldron:monsters/srd/ghast", inside: ["Ghast"] }] },
      " at ",
      { tag: "em", inside: ["night"] },
      ", ",
      { tag: "code", inside: ["2d6"] },
      ".",
    ]);
    expect(inline("2 * 3 * 4 and snake_case_name <b>x</b>")).toEqual(["2 * 3 * 4 and snake_case_name <b>x</b>"]);
  });

  it("reads headings, paragraphs and lists", () => {
    expect(blocks("## Why\nOne\ntwo\n\n---\n1. A\n   - deep\n\n2. B\n- C")).toEqual([
      { tag: "h3", inside: ["Why"] },
      { tag: "p", inside: ["One", "\n", "two"] },
      { tag: "ol", start: 1, items: [["A", "\n• ", "deep"], ["B"]] },
      { tag: "ul", items: [["C"]] },
    ]);
  });
});
