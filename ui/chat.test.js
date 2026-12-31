import { describe, expect, it } from "vitest";
import { asText, chatPrompt, converse, lookUp, pdfCards, placeOf, readAnswer, readLookups } from "./chat.js";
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
const open = (...parts) => [{ id: "c1", name: "", parts }];
const chat = (over = {}) => ({
  history: [],
  question: "a monster I don't have",
  campaign: "c1",
  campaigns: over.campaign === null ? [] : open("sessions", "characters", "encounters", "locations", "npcs"),
  packsOff: ["off"],
  refs: new Map(),
  ...over,
});
const run = (c, answers, extra = {}) => {
  const [prompts, steps] = [[], []];
  const { call } = koldron();
  return converse(c, { ask: async (p) => (prompts.push(p), answers.shift()), call, report: (s) => steps.push(s), stopped: () => false, ...extra }).then((answer) => ({ answer, prompts, steps }));
};

describe("the chat", () => {
  it("runs the lookups the AI asks for, gives it their results, and returns its answer", async () => {
    const c = chat({ history: [{ from: "dm", text: "Hi" }, { from: "kolly", text: "Hello" }] });
    const { answer, prompts, steps } = await run(c, ['Let me look.\n```json\n{"lookups": [{"do": "have", "names": ["Ghast", "Bodak"]}, {"do": "campaign", "what": "sessions"}]}\n```', "ANSWER:\n Try a **Bodak**. "]);
    expect(answer).toBe("Try a **Bodak**.");
    expect(prompts[0]).toContain("DM: Hi\n\nKolly: Hello\n\nDM: a monster I don't have");
    expect(prompts[1]).toContain("- Ghast: yes, Ghast [monsters/srd/ghast]\n- Bodak: no");
    expect(prompts[1]).toContain("Session 3: The mill");
    expect(steps).toEqual(["Kolly is thinking…", "Kolly is checking what you have…", "Kolly is reading your sessions…", "Kolly is thinking…"]);
    expect([...c.refs.keys()]).toEqual(["monsters/srd/ghast", "sessions/c1/s"]);
    expect(prompts[1]).toContain("- sessions/c1/s: Session 3");
    expect(placeOf(c.refs, "koldron:sessions/c1/s")).toMatchObject({ kind: "sessions", campaign: "c1", index: "s" });
    expect(placeOf(c.refs, "koldron:sessions/c1/other")).toBeUndefined();
  });

  it("answers after the last round at most, goes on after a failed or unreadable lookup, and stops when asked", async () => {
    const again = '{"lookups": [{"do": "search", "words": "ape"}]}';
    await expect(run(chat(), Array(9).fill(again))).rejects.toThrow("more specific");
    const { prompts } = await run(chat(), ['{"lookups": [oops]}', '{"lookups": [{"do": "read", "refs": ["monsters/srd/nope"]}, {"do": "dance"}]}', "ANSWER: Done"]);
    expect(prompts[1]).toContain("couldn't be read");
    expect(prompts[2]).toContain("not a ref from a lookup");
    expect(prompts[2]).toContain('no lookup "dance"');
    expect((await run(chat(), ["Answer"], { stopped: () => true })).answer).toBeNull();
  });

  it("sends the AI back when it only announces a lookup or says nothing", async () => {
    const { answer, prompts } = await run(chat(), ["I need to read the page first.", "", "ANSWER:\nThe flood."]);
    expect(answer).toBe("The flood.");
    expect(prompts[1]).toContain('Your last reply was "I need to read the page first."');
    expect(prompts[2]).toContain("Your last reply was empty");
    expect((await run(chat(), Array(3).fill("Unmarked"))).answer).toBe("Unmarked");
    await expect(run(chat(), Array(3).fill(""))).rejects.toThrow("empty answer");
    expect(readAnswer("Sure.\n**ANSWER:** Yes")).toBe("Yes");
    expect(readAnswer("The ANSWER: no")).toBeNull();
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

  it("outside a campaign reads only the chosen ones, by name when there are more", async () => {
    const campaigns = [{ id: "c1", name: "The Mill", parts: ["sessions"] }, { id: "c2", name: "The Sea", parts: ["characters", "npcs"] }];
    const c = { ...chat({ campaign: null, campaigns }), ...koldron() };
    expect(await lookUp({ do: "campaign", what: "npcs" }, c, 9999)).toBe('"campaign" is one of: The Mill, The Sea.');
    expect(c.calls).toEqual([]);
    expect(await lookUp({ do: "campaign", campaign: "the sea", what: "npcs", names: ["Ada"] }, c, 9999)).toContain("Miller");
    expect(c.calls.every(([, id]) => id === "c2")).toBe(true);
    expect(chatPrompt(c, [], false)).toContain('campaigns of the DM, only what\'s listed for each: "The Mill" (sessions and the locations and NPCs linked to them), "The Sea" (characters, NPCs)');
    expect(chatPrompt(c, [], false)).toContain('"campaign": "The Mill", "what": "sessions"'); // the example is one it may use
  });

  it("reads only the chosen parts of a campaign", async () => {
    const c = { ...chat({ campaign: null, campaigns: [{ id: "c1", name: "The Mill", parts: ["sessions"] }] }), ...koldron() };
    for (const lookup of [{ do: "campaign", what: "characters" }, { do: "lore", words: "mill" }, { do: "readLore", id: "p" }]) {
      expect(await lookUp(lookup, c, 9999)).toBe("The DM has switched this off.");
    }
    expect(c.calls).toEqual([]);
    expect(await lookUp({ do: "campaign", what: "sessions" }, c, 9999)).toContain("Session 3: The mill");
    const prompt = chatPrompt(c, [], false);
    expect(prompt).toContain('"what": sessions, locations, npcs. ');
    expect(prompt).not.toContain('"lore"');
  });

  it("reads only the chosen parts of the open campaign, or nothing of it", async () => {
    const some = { ...chat({ campaigns: open("characters") }), ...koldron() };
    expect(await lookUp({ do: "campaign", what: "sessions" }, some, 9999)).toBe("The DM has switched this off.");
    expect(await lookUp({ do: "campaign", what: "characters" }, some, 9999)).toBe("None yet.");
    expect(chatPrompt(some, [], false)).toContain("only in its characters.");
    const none = { ...chat({ campaigns: [] }), ...koldron() };
    for (const lookup of [{ do: "campaign", what: "characters" }, { do: "lore", words: "mill" }]) {
      expect(await lookUp(lookup, none, 9999)).toBe("The DM has switched this off.");
    }
    expect(none.calls).toEqual([]);
    expect(chatPrompt(none, [], false)).toContain("switched off looking things up in it");
    expect(chatPrompt(none, [], false)).not.toContain('"do": "campaign"');
  });

  it("with the sessions reads the NPCs and locations their scenes link, and no others", async () => {
    const world = { ...WORLD, npcs: [...WORLD.npcs, { id: "n2", name: "Bo", job: "Spy" }], locations: [...WORLD.locations, { id: "l2", name: "Crypt" }] };
    const base = koldron().call;
    const call = async (name, ...args) => (args[1] === "world" ? world : base(name, ...args));
    const c = { ...chat({ campaigns: open("sessions") }), call };
    expect(await lookUp({ do: "campaign", what: "npcs" }, c, 9999)).toMatch(/^- Ada\. (?!.*Bo)/);
    expect(await lookUp({ do: "campaign", what: "npcs", names: ["Bo"] }, c, 9999)).toBe("None with that name. There are: Ada");
    expect(await lookUp({ do: "campaign", what: "locations" }, c, 9999)).toMatch(/^- Old Mill\. (?!.*Crypt)/);
    expect(chatPrompt(c, [], false)).toContain("only in its sessions and the locations and NPCs linked to them.");
    const all = { ...c, campaigns: open("sessions", "locations", "npcs") };
    expect(await lookUp({ do: "campaign", what: "npcs", names: ["Bo"] }, all, 9999)).toContain("Spy");
  });

  it("looks only in the Catalog and rules, or only in homebrew, when the other is off", async () => {
    // "Hidden" is in the homebrew book here.
    const only = (over) => ({ ...chat({ campaign: null, packsOff: [], books: ["off"], ...over }), ...koldron() });
    const catalog = only({ homebrew: false });
    expect(await lookUp({ do: "search", words: "hidden ghast" }, catalog, 9999)).toBe("- monsters/srd/ghast: Ghast (SRD). About Ghast");
    expect(await lookUp({ do: "have", names: ["Hidden"] }, catalog, 9999)).toBe("- Hidden: no"); // not even that it's there
    const homebrew = only({ rules: false });
    expect(await lookUp({ do: "search", words: "hidden ghast" }, homebrew, 9999)).toBe("- monsters/off/hidden: Hidden (OFF). About Hidden");
    // found before the DM switched homebrew off
    expect(await lookUp({ do: "read", refs: ["monsters/off/hidden"] }, { ...catalog, refs: homebrew.refs }, 9999)).toBe("monsters/off/hidden: the DM has switched this off.");
    expect(chatPrompt(catalog, [], false)).toContain("switched off looking in their homebrew");
    expect(chatPrompt(homebrew, [], false)).toContain("switched off looking in the official rules and Catalog");
  });

  it("knows the selected PDFs, and without the whole library reads only those", async () => {
    const asked = [];
    const call = async (name, addon, m) => (asked.push(m), m.type === "find" ? [] : { name: "Mill", state: "S", total: 1, pages: [], scanned: false });
    const selected = [{ id: "p1", name: "Mill", tags: ["undead"], summary: "Spooky.", state: "S" }];
    const c = { ...chat({ campaign: null, selected }), call };
    const { prompts } = await run(c, ["ANSWER: [Mill](koldron:pdf/p1)"]);
    expect(prompts[0]).toContain("- pdf/p1: Mill [undead]. Spooky.");
    expect(prompts[0]).toContain('"do": "readPdf"');
    expect(prompts[0]).not.toContain("also has a library of PDF books");
    expect(placeOf(c.refs, "koldron:pdf/p1")).toMatchObject({ kind: "addon:local-pdfs", state: "S" });
    await lookUp({ do: "pdfs", words: "mill" }, c, 9999);
    expect(await lookUp({ do: "readPdf", ref: "pdf/p2" }, c, 9999)).toContain("only read the selected PDFs");
    expect(await lookUp({ do: "readPdf", ref: "pdf/p1" }, c, 9999)).toContain("pdf/p1: Mill");
    await lookUp({ do: "pdfs", words: "mill" }, { ...c, pdfs: true }, 9999);
    expect(asked.map((m) => m.only)).toEqual([["p1"], undefined, null]);
  });

  it("finds and reads a campaign's LegendKeeper pages", async () => {
    const asked = [];
    const call = async (name, addon, m) => {
      asked.push([name, addon, m.type, m.campaign]);
      return m.type === "find" ? (m.words === "story" ? [] : [{ id: "p1", name: "Old Mill", tags: ["Location"], excerpt: "a cellar" }]) : { name: "Old Mill", text: "The wheel creaks." };
    };
    const c = { ...chat({ campaign: null, campaigns: [{ id: "c1", name: "The Mill", parts: ["legendkeeper"] }] }), call };
    const prompt = chatPrompt(c, [], false);
    expect(prompt).toContain('{"do": "lore", "campaign": "The Mill"');
    expect(prompt).not.toContain('"do": "campaign"');
    expect(await lookUp({ do: "lore", words: "mill" }, c, 9999)).toBe("- lore/c1/p1: Old Mill [Location]. …a cellar…");
    expect(await lookUp({ do: "readLore", ref: "lore/c1/p1" }, c, 9999)).toBe("lore/c1/p1: Old Mill\nThe wheel creaks.");
    expect(placeOf(c.refs, "koldron:lore/c1/p1")).toMatchObject({ kind: "addon:legendkeeper", campaign: "c1", state: "p=p1" });
    expect(asked).toEqual([["addons.request", "legendkeeper", "find", "c1"], ["addons.request", "legendkeeper", "read", "c1"]]);
    expect(await lookUp({ do: "lore", words: "story" }, c, 9999)).toBe("No page has those words. The pages are:\n- lore/c1/p1: Old Mill [Location]. …a cellar…");
    const inside = { ...chat({ campaigns: open("legendkeeper") }), call };
    expect(chatPrompt(inside, [], false)).toContain('{"do": "lore", "words"');
    expect(await lookUp({ do: "lore", words: "mill" }, inside, 9999)).toContain("Old Mill");
    expect(await lookUp({ do: "lore", words: "mill" }, { ...inside, campaigns: open("sessions") }, 9999)).toBe("The DM has switched this off.");
  });

  it("looks nothing up in what the DM switched off, and doesn't offer it", async () => {
    const c = { ...chat({ campaign: null, rules: false, homebrew: false }), ...koldron() };
    for (const lookup of [{ do: "search", words: "ape" }, { do: "have", names: ["Ape"] }, { do: "read", refs: [] }, { do: "pdfs", words: "ape" }, { do: "readPdf", id: "x" }]) {
      expect(await lookUp(lookup, c, 9999)).toBe("The DM has switched this off.");
    }
    expect(c.calls).toEqual([]);
    expect(chatPrompt(c, [], false)).not.toContain('"do"');
  });

  it("finds and reads PDFs through Local PDF's", async () => {
    const asked = [];
    const call = async (name, addon, m) => {
      asked.push([name, addon, m.type]);
      return m.type === "find"
        ? [{ id: "p1", name: "Mill", tags: ["undead"], summary: "Spooky.", state: "S", textRead: true, pages: [{ page: 3, excerpt: "a specter", state: "S3" }] }, { id: "p2", name: "Sea", tags: [], summary: "", textRead: false, pages: [] }]
        : { name: "Mill", state: "S", total: 9, pages: [{ page: 3, text: "A specter.", state: "S3" }], scanned: m.id === "scan" };
    };
    const c = { ...chat({ campaign: null, pdfs: true }), call };
    expect(chatPrompt(c, [], false)).toContain('"do": "readPdf"');
    expect(await lookUp({ do: "pdfs", words: "mill" }, c, 9999)).toBe("- pdf/p1: Mill [undead]. Spooky.\n  page 3 [pdf/p1/3]: …a specter…\n- pdf/p2: Sea.  (not read yet)");
    expect(placeOf(c.refs, "koldron:pdf/p1/3")).toMatchObject({ kind: "addon:local-pdfs", state: "S3", name: "Mill" });
    expect(placeOf(c.refs, "koldron:pdf/p1/8")).toMatchObject({ state: "S" }); // a page that wasn't looked up
    expect(placeOf(c.refs, "koldron:pdf/p2")).toBeUndefined(); // no state from an older Local PDF's
    expect(await lookUp({ do: "readPdf", ref: "pdf/p1", words: "specter" }, c, 9999)).toBe("pdf/p1: Mill (9 pages)\n--- page 3 [pdf/p1/3] ---\nA specter.");
    expect(await lookUp({ do: "readPdf", ref: "pdf/scan" }, c, 9999)).toContain("probably scanned");
    expect(asked[0]).toEqual(["addons.request", "local-pdfs", "find"]);
  });

  it("shows a card for each thing of a PDF an answer links, the most precise one", async () => {
    const vane = { id: 4, name: "Vane", kind: "NPC", page: 3, summary: "A captain.", state: "S3" };
    const call = async (name, addon, m) => (m.type === "find" ? [{ id: "p1", name: "Sea", tags: [], summary: "Salt.", state: "S", textRead: true, pages: [3, 5].map((page) => ({ page, excerpt: "x", state: `S${page}` })), entries: [vane] }] : null);
    const c = { ...chat({ campaign: null, pdfs: true }), call };
    expect(await lookUp({ do: "pdfs", words: "sea" }, c, 9999)).toContain("entry [pdf/p1/entry-4]: Vane (NPC, page 3). A captain.");
    c.refs.set("monsters/srd/ghast", hit("Ghast"));
    const of = (...hrefs) => pdfCards(c.refs, hrefs.map((h) => `koldron:${h}`)).map(({ title, about, summary }) => [title, about.join(" · "), summary]);
    const card = ["Vane", "NPC · Sea · Page 3", "A captain."];
    expect(of("pdf/p1", "monsters/srd/ghast", "pdf/nope/2")).toEqual([["Sea", "PDF", "Salt."]]);
    expect(of("pdf/p1", "pdf/p1/3", "pdf/p1/entry-4", "pdf/p1/5", "pdf/p1/entry-4")).toEqual([card, ["Sea", "PDF · Page 5", "Salt."]]);
    expect(of("pdf/p1/77")).toEqual([["Sea", "PDF", "Salt."]]); // a page that wasn't looked up
    expect(pdfCards(c.refs, ["koldron:pdf/p1/entry-4"])[0].hit).toMatchObject({ kind: "addon:local-pdfs", state: "S3" });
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
    expect(inline("[Mill [v2]](koldron:pdf/a/3)")).toEqual([{ tag: "a", href: "koldron:pdf/a/3", inside: ["Mill [v2]"] }]);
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
