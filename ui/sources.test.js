import { expect, it } from "vitest";
import { available, loadSources, saveSources, sourcesFor } from "./sources.js";

const ACTIVE = [{ id: "p1", name: "Mill" }];
const koldron = (addons = true) => {
  const files = new Map();
  const asked = [];
  const call = async (name, a, b) => {
    asked.push(name === "addons.request" ? `${a} ${b.type}` : name);
    if (name === "storage.getFile") return files.get(a) ?? null;
    if (name === "storage.putFile") return void files.set(a, b);
    if (name === "campaigns.list") return [{ id: "c1", name: "The Mill" }, { id: "c2", name: "The Sea" }];
    if (name === "packs.list") return [{ id: "srd", homebrew: false }, { id: "mine", homebrew: true }];
    if (name === "addons.request" && addons) {
      if (a === "legendkeeper") return { campaigns: ["c2"] };
      if (b.type === "status") return { pdfs: 3 };
      if (addons !== "old") return ACTIVE;
    }
    throw new Error("not installed");
  };
  return Object.assign(call, { asked });
};
const HOME = { campaign: null, library: false };
const LIBRARY = { campaign: null, library: true };
const inside = (campaign) => ({ campaign, library: false });
const FIRST = { rules: true, homebrew: true, books: [], pdfs: false, selected: [], campaigns: [] };

it("uses only the rules, Catalog and homebrew until the DM switches more on", async () => {
  const call = koldron();
  const library = { rules: true, homebrew: true, pdfs: false, selected: false };
  expect(await loadSources(call)).toEqual({ rules: true, pdfs: false, campaigns: {}, inside: {}, library });
  expect(await sourcesFor(HOME, call)).toEqual(FIRST);
  expect(await sourcesFor(LIBRARY, call)).toEqual(FIRST);
});

it("offers only what's there", async () => {
  expect(await available(LIBRARY, koldron())).toEqual({ pdfs: true, selected: true });
  expect(await available(LIBRARY, koldron("old"))).toEqual({ pdfs: true, selected: false });
  expect(await available(LIBRARY, koldron(false))).toEqual({ pdfs: false, selected: false });
  const parts = async (call) => (await available(HOME, call)).campaigns.map((c) => c.parts);
  expect(await parts(koldron())).toEqual([["sessions", "characters", "encounters", "world"], ["sessions", "characters", "encounters", "world", "legendkeeper"]]);
  expect(await parts(koldron(false))).toEqual([["sessions", "characters", "encounters", "world"], ["sessions", "characters", "encounters", "world"]]);
});

it("keeps the Library's choices apart from those of the other screens, and uses no campaign there", async () => {
  const chosen = {
    rules: false,
    pdfs: true,
    campaigns: { c1: ["legendkeeper"], c2: ["legendkeeper", "sessions"], gone: ["sessions"] },
    library: { rules: false, homebrew: true, pdfs: false, selected: true },
  };
  for (const addons of [true, false]) {
    const call = koldron(addons);
    await saveSources(call, chosen);
    expect(await sourcesFor(LIBRARY, call)).toEqual({ ...FIRST, rules: false, books: ["mine"], selected: addons ? ACTIVE : [] });
    expect(call.asked.some((c) => /campaign|legendkeeper/.test(c))).toBe(false);
    const parts = addons ? ["sessions", "legendkeeper"] : ["sessions"];
    expect(await sourcesFor(HOME, call)).toEqual({ ...FIRST, rules: false, homebrew: false, pdfs: addons, campaigns: [{ id: "c2", name: "The Sea", parts }] });
  }
});

it("uses in an open campaign only what's chosen there, at first all but its LegendKeeper pages", async () => {
  const WORLD = ["locations", "npcs"]; // the part `world`, for chat.js
  const parts = async (call, id) => (await sourcesFor(inside(id), call)).campaigns;
  const call = koldron();
  expect(await sourcesFor(inside("c2"), call)).toEqual({ ...FIRST, campaigns: [{ id: "c2", name: "", parts: ["sessions", "characters", "encounters", ...WORLD] }] });
  // LegendKeeper switched on outside the campaign, before it could be inside; c1 has no linked world
  await saveSources(call, { campaigns: { c1: ["legendkeeper"], c2: ["legendkeeper"] } });
  expect((await parts(call, "c1"))[0].parts).toEqual(["sessions", "characters", "encounters", ...WORLD]);
  expect((await parts(call, "c2"))[0].parts).toEqual(["sessions", "characters", "encounters", ...WORLD, "legendkeeper"]);
  await saveSources(call, { campaigns: { c2: ["world", "legendkeeper"] }, inside: { c1: [], c2: ["characters"] } });
  expect(await parts(call, "c1")).toEqual([]);
  expect(await parts(call, "c2")).toEqual([{ id: "c2", name: "", parts: ["characters"] }]);
  expect((await sourcesFor(HOME, call)).campaigns).toEqual([{ id: "c2", name: "The Sea", parts: [...WORLD, "legendkeeper"] }]);
  expect((await available(inside("c1"), call)).parts).toEqual(["sessions", "characters", "encounters", "world"]);
  expect((await available(inside("c2"), call)).parts).toEqual(["sessions", "characters", "encounters", "world", "legendkeeper"]);
});

it("takes nothing from the list of whole campaigns saved before", async () => {
  const call = koldron();
  await saveSources(call, { campaigns: ["c1"] });
  expect((await loadSources(call)).campaigns).toEqual({});
});
