// Settings → Integrations → Kolly AI → Connection: how Kolly reaches the provider picked above it (a declared setting the
// app draws; this page follows it as it's edited, `{ settings }` in its context). Model and the Gemini key wait for the
// Settings dialog's Save (the key is checked with Gemini first); signing in and out of ChatGPT happen when pressed. Models
// and the test go through Kolly's background page, the one page that calls the AI.
import { askKolly, call, onContext, onSettings, onSettingsChanged, setUnsaved, useTheme } from "./koldron.js";
import * as chatgpt from "./chatgpt.js";
import { GEMINI_KEY, loadSettings } from "./settings.js";

const $ = (id) => document.getElementById(id);
const field = (provider) => (provider === "chatgpt" ? "chatgptModel" : "geminiModel");
const isGemini = (provider) => provider === "gemini" || provider === "gemini_free";

/** What's saved, and the changes waiting for Save. */
let saved = null; // { settings, keySaved }
let draft = null; // { settings, replacing, removing } (the typed key is in its field)
let account = { signedIn: false, email: "" };
let waiting = false;
let loadingModels = false;
let testing = false;
/** The test's answer, until something changes. */
let tested = "";
/** The models loaded this time, per provider. */
const loaded = {};

const typedKey = () => $("key").value.trim();
/** This page's own changes (the provider is the app's). */
const ownOf = ({ provider, ...rest }) => JSON.stringify(rest);
const hasChanges = () => !!draft && (ownOf(draft.settings) !== ownOf(saved.settings) || !!typedKey() || draft.removing);
/** The test uses what's saved: not while anything here or the provider above waits for Save. */
const testable = () => !hasChanges() && draft.settings.provider === saved.settings.provider;

function showError(e) {
  $("error").textContent = e ? String(e.message ?? e) : "";
  $("error").hidden = !e;
}

function changed() {
  tested = "";
  setUnsaved(hasChanges());
  render();
}

function render() {
  const { provider } = draft.settings;

  $("chatgpt").hidden = provider !== "chatgpt";
  $("account").textContent = waiting
    ? "Waiting for you to sign in in your browser…"
    : account.signedIn
      ? account.email
        ? `Signed in as ${account.email}`
        : "Signed in"
      : "Not signed in";
  $("sign-in").hidden = waiting || account.signedIn;
  $("cancel-sign-in").hidden = !waiting;
  $("sign-out").hidden = waiting || !account.signedIn;

  $("gemini").hidden = !isGemini(provider);
  const { replacing, removing } = draft;
  $("key-saved").hidden = !saved.keySaved || replacing || removing;
  $("key-removed").hidden = !removing;
  $("key-entry").hidden = (saved.keySaved && !replacing) || removing;
  $("cancel-key").hidden = !replacing;
  $("free").hidden = provider !== "gemini_free";

  // ChatGPT's models come with the account: none to pick before signing in.
  $("model-field").hidden = provider === "chatgpt" && !account.signedIn;
  const chosen = draft.settings[field(provider)];
  const list = loaded[provider] ?? [];
  const options = chosen && !list.some((m) => m.id === chosen) ? [{ id: chosen, name: chosen }, ...list] : list;
  const select = $("model");
  select.replaceChildren(
    ...(options.length
      ? options.map((m) => new Option(m.name === m.id ? m.id : `${m.name} (${m.id})`, m.id))
      : [new Option("Load the models to pick one.", "")]),
  );
  select.value = chosen;
  select.disabled = !options.length;
  $("load-models").disabled = loadingModels;
  $("load-models").textContent = loadingModels ? "Loading…" : "Load models";

  $("test").disabled = testing || !testable();
  $("test-result").textContent = testing ? "Asking…" : !testable() ? "Save your changes to test them." : tested;
}

async function loadModels() {
  const { provider } = draft.settings;
  loadingModels = true;
  showError(null);
  render();
  try {
    loaded[provider] = await askKolly({ type: "models", provider, key: isGemini(provider) ? typedKey() || undefined : undefined });
    // Nothing picked yet: the first one.
    if (!draft.settings[field(provider)] && loaded[provider].length) draft.settings[field(provider)] = loaded[provider][0].id;
  } catch (e) {
    showError(e);
  } finally {
    loadingModels = false;
    changed();
  }
}

async function signIn() {
  waiting = true;
  showError(null);
  render();
  try {
    account = await chatgpt.signIn(call);
    await askKolly({ type: "sessionChanged" });
    waiting = false;
    await loadModels();
  } catch (e) {
    showError(e);
  } finally {
    waiting = false;
    render();
  }
}

async function signOut() {
  showError(null);
  try {
    await chatgpt.signOut(call);
    await askKolly({ type: "sessionChanged" });
    loaded.chatgpt = null;
  } catch (e) {
    showError(e);
  }
  account = await chatgpt.status(call).catch(() => account);
  render();
}

async function test() {
  [testing, tested] = [true, ""];
  showError(null);
  render();
  try {
    const answer = await askKolly({ type: "ask", prompt: "Answer with one short sentence: which AI model are you?", parts: [] });
    if (answer.error) showError(new Error(answer.error.message));
    else tested = answer.text.trim().slice(0, 300);
  } catch (e) {
    showError(e);
  } finally {
    testing = false;
    render();
  }
}

function reset() {
  // The provider stays as drafted above: it's saved or discarded by the app.
  draft = { settings: { ...saved.settings, provider: draft?.settings.provider ?? saved.settings.provider }, replacing: false, removing: false };
  $("key").value = "";
}

onSettings(async (action) => {
  showError(null);
  if (action === "save") {
    const key = typedKey();
    // A new key is checked first: a refused key saves nothing.
    if (key) {
      const provider = isGemini(draft.settings.provider) ? draft.settings.provider : "gemini";
      await askKolly({ type: "models", provider, key });
      await call("secrets.set", GEMINI_KEY, key);
    } else if (draft.removing) {
      await call("secrets.delete", GEMINI_KEY);
    }
    const { provider, ...own } = draft.settings;
    await call("storage.set", own);
    saved = { settings: { ...draft.settings, provider: saved.settings.provider }, keySaved: !!(await call("secrets.get", GEMINI_KEY)) };
    askKolly({ type: "settingsChanged" }).catch(() => {}); // only shows or hides the search button
  }
  reset();
  setUnsaved(false);
  render();
});

onContext(({ settings }) => {
  if (!draft || !settings || settings.provider === draft.settings.provider) return;
  draft.settings.provider = settings.provider;
  changed();
});
onSettingsChanged(async (ids) => {
  if (!saved || !ids.includes("provider")) return;
  saved.settings.provider = (await call("settings.get")).provider;
  render();
});
$("model").onchange = (e) => {
  draft.settings[field(draft.settings.provider)] = e.currentTarget.value;
  changed();
};
$("key").oninput = changed;
$("replace-key").onclick = () => {
  draft.replacing = true;
  changed();
  $("key").focus();
};
$("cancel-key").onclick = () => {
  draft.replacing = false;
  $("key").value = "";
  changed();
  $("replace-key").focus();
};
$("remove-key").onclick = () => {
  draft.removing = true;
  changed();
  $("undo-remove").focus();
};
$("undo-remove").onclick = () => {
  draft.removing = false;
  changed();
  $("remove-key").focus();
};
$("free-toggle").onclick = (e) => {
  const open = e.currentTarget.getAttribute("aria-expanded") !== "true";
  e.currentTarget.setAttribute("aria-expanded", String(open));
  $("free-note").hidden = !open;
};
$("load-models").onclick = loadModels;
$("sign-in").onclick = signIn;
$("cancel-sign-in").onclick = () => call("auth.cancel").catch(showError);
$("sign-out").onclick = signOut;
$("test").onclick = test;

// The panel's frame is as tall as its content.
new ResizeObserver(() => call("ui.setHeight", Math.ceil($("panel").getBoundingClientRect().height) + 4).catch(() => {})).observe($("panel"));

useTheme();
(async () => {
  try {
    saved = { settings: await loadSettings(call), keySaved: !!(await call("secrets.get", GEMINI_KEY)) };
    account = await chatgpt.status(call);
    reset();
    render();
    $("form").hidden = false;
  } catch (e) {
    showError(e);
  } finally {
    $("loading").hidden = true;
  }
})();
