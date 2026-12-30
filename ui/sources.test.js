import { expect, it } from "vitest";
import { available, loadSources, saveSources, sourcesFor } from "./sources.js";

const koldron = (addons = true) => {
  const files = new Map();
  return async (name, a, b) => {
    if (name === "storage.getFile") return files.get(a) ?? null;
    if (name === "storage.putFile") return void files.set(a, b);
    if (name === "campaigns.list") return [{ id: "c1", name: "The Mill" }, { id: "c2", name: "The Sea" }];
    if (name === "addons.request" && addons) return a === "legendkeeper" ? { campaigns: ["c2"] } : { pdfs: 3 };
    throw new Error("not installed");
  };
};

it("uses only the rules until the DM switches more on", async () => {
  const call = koldron();
  expect(await loadSources(call)).toEqual({ rules: true, pdfs: false, campaigns: {} });
  expect(await sourcesFor(null, call)).toEqual({ rules: true, pdfs: false, campaigns: [] });
});

it("offers LegendKeeper only for a campaign linked to it", async () => {
  const parts = async (call) => (await available(call)).campaigns.map((c) => c.parts);
  expect(await parts(koldron())).toEqual([["sessions", "characters", "encounters"], ["sessions", "characters", "encounters", "legendkeeper"]]);
  expect(await parts(koldron(false))).toEqual([["sessions", "characters", "encounters"], ["sessions", "characters", "encounters"]]);
});

it("uses what's chosen and still there, and only the open campaign inside one", async () => {
  const chosen = { rules: false, pdfs: true, campaigns: { c1: ["legendkeeper"], c2: ["legendkeeper", "sessions"], gone: ["sessions"] } };
  for (const addons of [true, false]) {
    const call = koldron(addons);
    await saveSources(call, chosen);
    const parts = addons ? ["sessions", "legendkeeper"] : ["sessions"];
    expect(await sourcesFor(null, call)).toEqual({ rules: false, pdfs: addons, campaigns: [{ id: "c2", name: "The Sea", parts }] });
    expect(await sourcesFor("c1", call)).toEqual({ rules: true, pdfs: false, campaigns: [], lore: false }); // not linked
    expect(await sourcesFor("c2", call)).toEqual({ rules: true, pdfs: false, campaigns: [], lore: addons });
  }
});

it("takes nothing from the list of whole campaigns saved before", async () => {
  const call = koldron();
  await saveSources(call, { campaigns: ["c1"] });
  expect((await loadSources(call)).campaigns).toEqual({});
});
