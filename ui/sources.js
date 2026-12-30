// What Kolly's chat may look things up in while no campaign is open, chosen behind the settings icon in the chat. Only
// the rules are on at first: nothing of the DM's own goes to the AI before they switch it on. Inside a campaign the chat
// reads that campaign and the rules, whatever is chosen here, and its LegendKeeper pages only when chosen.
const FILE = "sources.json";
const PDFS = "local-pdfs";
const LEGENDKEEPER = "legendkeeper";
/** What can be chosen in every campaign; `legendkeeper` too in one linked to a LegendKeeper world. */
const PARTS = ["sessions", "characters", "encounters"];

/** `{ rules, pdfs, campaigns: { id: [part] } }` as chosen. In a file of its own: the settings page saves all of `storage.set`. */
export async function loadSources(call) {
  const bytes = await call("storage.getFile", FILE);
  let saved = null;
  try {
    saved = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    // none yet, or damaged: as at first
  }
  return {
    rules: saved?.rules !== false,
    pdfs: saved?.pdfs === true,
    campaigns: Object.fromEntries(Object.entries(saved?.campaigns ?? {}).filter(([, parts]) => Array.isArray(parts))),
  };
}

export const saveSources = (call, sources) => call("storage.putFile", FILE, new TextEncoder().encode(JSON.stringify(sources)).buffer);

/** What there is to choose from: the active campaigns (`[{ id, name, parts }]`), and whether Local PDF's is there. */
export async function available(call) {
  const [campaigns, pdfs, linked] = await Promise.all([
    call("campaigns.list"),
    call("addons.request", PDFS, { type: "status" }).then(
      () => true,
      () => false, // not installed, switched off, or too old to answer
    ),
    call("addons.request", LEGENDKEEPER, { type: "status" }).then(
      (status) => status.campaigns,
      () => [], // the same
    ),
  ]);
  return { campaigns: campaigns.map((c) => ({ ...c, parts: linked.includes(c.id) ? [...PARTS, LEGENDKEEPER] : PARTS })), pdfs };
}

/** What a question asked now may use, for chat.js: `{ rules, pdfs, campaigns: [{ id, name, parts }] }`, and
 *  inside a campaign `lore`: its LegendKeeper pages too. */
export async function sourcesFor(campaign, call) {
  const chosen = await loadSources(call);
  if (campaign) {
    const lore = !!chosen.campaigns[campaign]?.includes(LEGENDKEEPER) && (await available(call)).campaigns.some((c) => c.id === campaign && c.parts.includes(LEGENDKEEPER));
    return { rules: true, pdfs: false, campaigns: [], lore };
  }
  const there = await available(call);
  const campaigns = there.campaigns.map((c) => ({ ...c, parts: c.parts.filter((p) => chosen.campaigns[c.id]?.includes(p)) }));
  return { rules: chosen.rules, pdfs: chosen.pdfs && there.pdfs, campaigns: campaigns.filter((c) => c.parts.length) };
}
