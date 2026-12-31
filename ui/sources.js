// What Kolly's chat may look things up in, chosen behind the settings icon in the chat. The app-wide Library has choices
// of its own, and uses no campaign; the other screens outside a campaign share theirs, and there nothing of the DM's
// campaigns or PDFs goes to the AI before they switch it on. Inside a campaign the chat reads the rules, the Catalog and
// homebrew, and what's chosen of that campaign there: at first all of it but its LegendKeeper pages.
const FILE = "sources.json";
const PDFS = "local-pdfs";
const LEGENDKEEPER = "legendkeeper";
/** What can be chosen in every campaign (`world`: all its NPCs and locations); `legendkeeper` too in one linked to a
 *  LegendKeeper world. */
const PARTS = ["sessions", "characters", "encounters", "world"];
/** The parts as chat.js names them. */
const forChat = (parts) => parts.flatMap((p) => (p === "world" ? ["locations", "npcs"] : p));

/** `{ rules, pdfs, campaigns: { id: [part] }, inside: { id: [part] }, library: { rules, homebrew, pdfs, selected } }` as chosen.
 *  `campaigns`: for outside a campaign; `inside`: for in it (`partsInside`). Outside the Library `rules` is homebrew too;
 *  `selected`: the PDFs selected or open in Local PDF's. In a file of its own: the settings page saves all of `storage.set`. */
export async function loadSources(call) {
  const bytes = await call("storage.getFile", FILE);
  let saved = null;
  try {
    saved = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    // none yet, or damaged: as at first
  }
  const library = saved?.library;
  const parts = (of) => Object.fromEntries(Object.entries(of ?? {}).filter(([, list]) => Array.isArray(list)));
  return {
    rules: saved?.rules !== false,
    pdfs: saved?.pdfs === true,
    campaigns: parts(saved?.campaigns),
    inside: parts(saved?.inside),
    library: { rules: library?.rules !== false, homebrew: library?.homebrew !== false, pdfs: library?.pdfs === true, selected: library?.selected === true },
  };
}

export const saveSources = (call, sources) => call("storage.putFile", FILE, new TextEncoder().encode(JSON.stringify(sources)).buffer);

/** What's chosen in an open campaign. LegendKeeper follows the choice outside it until the DM chooses here. */
export const partsInside = (chosen, id) => chosen.inside[id] ?? [...PARTS, ...(chosen.campaigns[id]?.includes(LEGENDKEEPER) ? [LEGENDKEEPER] : [])];

/** An addon's answer, or null when it isn't installed, is switched off, or is too old to know the request. */
const ask = (call, addon, type) => call("addons.request", addon, { type }).catch(() => null);

/** These campaigns (`[{ id, … }]`) with what can be chosen of each, as `parts`. */
async function withParts(campaigns, call) {
  const linked = await ask(call, LEGENDKEEPER, "status");
  return campaigns.map((c) => ({ ...c, parts: linked?.campaigns.includes(c.id) ? [...PARTS, LEGENDKEEPER] : PARTS }));
}

/** What there is to choose from: inside a campaign its `parts`; else whether Local PDF's is there (`pdfs`), and in the
 *  Library whether it can say which PDFs are selected or open (`selected`), elsewhere the active `campaigns`. */
export async function available({ campaign, library }, call) {
  if (campaign) return { parts: (await withParts([{ id: campaign }], call))[0].parts };
  const more = library ? ask(call, PDFS, "active") : call("campaigns.list").then((campaigns) => withParts(campaigns, call));
  const [status, there] = await Promise.all([ask(call, PDFS, "status"), more]);
  return library ? { pdfs: !!status, selected: !!there } : { pdfs: !!status, campaigns: there };
}

/** What a question asked now may use, for chat.js: `{ rules, homebrew, books, pdfs, selected, campaigns: [{ id, name, parts }] }`;
 *  inside a campaign `campaigns` is that one, without a name. `books`: the ids of the homebrew books, when only one of
 *  `rules` and `homebrew` is on. `selected`: the PDFs selected or open now, as Local PDF's gives them. */
export async function sourcesFor({ campaign, library }, call) {
  const chosen = await loadSources(call);
  const none = { books: [], pdfs: false, selected: [], campaigns: [] };
  if (campaign) {
    const picked = partsInside(chosen, campaign);
    const parts = (await available({ campaign }, call)).parts.filter((p) => picked.includes(p));
    return { ...none, rules: true, homebrew: true, campaigns: parts.length ? [{ id: campaign, name: "", parts: forChat(parts) }] : [] };
  }
  if (library) {
    const { rules, homebrew, pdfs, selected } = chosen.library;
    const [packs, status, active] = await Promise.all([
      rules === homebrew ? [] : call("packs.list"),
      pdfs ? ask(call, PDFS, "status") : null,
      selected ? ask(call, PDFS, "active") : null,
    ]);
    return { ...none, rules, homebrew, books: packs.filter((p) => p.homebrew).map((p) => p.id), pdfs: !!status, selected: active ?? [] };
  }
  const there = await available({ library }, call);
  const campaigns = there.campaigns.map((c) => ({ ...c, parts: forChat(c.parts.filter((p) => chosen.campaigns[c.id]?.includes(p))) }));
  return { ...none, rules: chosen.rules, homebrew: chosen.rules, pdfs: chosen.pdfs && there.pdfs, campaigns: campaigns.filter((c) => c.parts.length) };
}
