// Settings → Integrations → Kolly AI → Search: the switch AI search, which waits for the dialog's Save, and how many of
// Local PDF's PDFs are indexed. A page of Kolly's own because the app's declared switches can't show that number.
import { askKolly, call, onSettings, setUnsaved, useTheme } from "./koldron.js";
import { saveSearchOn, searchOn } from "./settings.js";

const $ = (id) => document.getElementById(id);
const count = new Intl.NumberFormat();
let saved = false;

$("search").onchange = () => setUnsaved($("search").checked !== saved);

onSettings(async (action) => {
  if (action === "save") {
    await saveSearchOn(call, $("search").checked);
    saved = $("search").checked;
    askKolly({ type: "searchChanged" }).catch(() => {}); // only shows or hides the search button and the PDFs' entries
  }
  $("search").checked = saved;
  setUnsaved(false);
});

async function showIndexed() {
  const { pdfs, indexed } = await call("addons.request", "local-pdfs", { type: "status" });
  if (!pdfs || indexed === undefined) return; // no PDFs, or an older Local PDF's
  $("help").textContent = "Lets you ask Kolly in the search fields, and find creatures, NPCs, locations and items inside your indexed PDFs.";
  $("indexed").textContent = `${count.format(indexed)} / ${count.format(pdfs)} Indexed`;
  $("indexed").hidden = false;
}

// The panel's frame is as tall as its content.
new ResizeObserver(() => call("ui.setHeight", Math.ceil($("panel").getBoundingClientRect().height) + 4).catch(() => {})).observe($("panel"));

useTheme();
showIndexed().catch(() => {}); // no Local PDF's
searchOn(call).then(
  (on) => {
    $("search").checked = saved = on;
    $("search").disabled = false;
  },
  (e) => {
    $("error").textContent = String(e.message ?? e);
    $("error").hidden = false;
  },
);
