// Talking to Koldron (addons/addons.md): calls answered once, and the context the app sends when it changes.
let next = 0;
const waiting = new Map();
const contextHandlers = [];
const changedHandlers = [];

addEventListener("message", (event) => {
  if (event.source !== parent || event.data?.koldron !== 1) return;
  const { id, ok, result, error, event: kind, context, action, from, message } = event.data;
  if (kind === "context") return contextHandlers.forEach((handler) => handler(context));
  if (kind === "settings") return answerSettings(action, id);
  if (kind === "request") return answerRequest(id, from, message);
  if (kind === "settings-changed") return changedHandlers.forEach((handler) => handler(event.data.ids));
  if (kind) return; // an event this page doesn't know: never an answer
  waiting.get(id)?.[ok ? 0 : 1](ok ? result : new Error(error));
  waiting.delete(id);
});

export function call(name, ...args) {
  return new Promise((resolve, reject) => {
    const id = ++next;
    waiting.set(id, [resolve, reject]);
    parent.postMessage({ koldron: 1, id, call: name, args }, "*");
  });
}

export function onContext(handler) {
  contextHandlers.push(handler);
}

/** `handler(ids)` runs when Settings saved declared settings: the ids of those that changed. */
export function onSettingsChanged(handler) {
  changedHandlers.push(handler);
}

// --- A Settings panel: changes wait for the dialog's Save ----------------------------------------------------------

let settingsHandler = async () => {};

/** `handler("save" | "discard")` runs when the Settings dialog's Save or Cancel is pressed; what it throws is shown. */
export function onSettings(handler) {
  settingsHandler = handler;
}

function answerSettings(action, id) {
  Promise.resolve()
    .then(() => settingsHandler(action))
    .then(
      () => call("ui.settingsDone", id, null),
      (e) => call("ui.settingsDone", id, String(e?.message ?? e)),
    )
    .catch(() => {}); // the dialog says the panel didn't answer
}

/** Tells the Settings dialog whether this panel has changes that aren't saved. */
export const setUnsaved = (has) => call("ui.setUnsaved", has).catch(() => {});

/** Follows the app's light or dark theme (asked once, when the page opens). */
export async function useTheme() {
  document.documentElement.dataset.theme = await call("ui.theme").catch(() => "light");
}

// --- The background page: other addons' requests (`addons.request`) ---------------------------------------------------

let requestHandler = null;

/** `handler(message, from)` answers requests sent to this addon; what it returns is the answer, what it throws the
 *  asker's error. Only the background page gets requests. */
export function onRequest(handler) {
  requestHandler = handler;
}

function answerRequest(id, from, message) {
  Promise.resolve()
    .then(() => (requestHandler ? requestHandler(message, from) : Promise.reject(new Error("Kolly isn't ready yet."))))
    .then(
      (result) => call("addons.respond", id, result ?? null),
      (e) => call("addons.respond", id, null, String(e?.message ?? e)),
    )
    .catch(() => {}); // the asker's request fails on its own after 10 minutes
}

/** Asks Kolly's own background page (the Settings panel's way to load models, test, or say the session changed). */
export const askKolly = (message) => call("addons.request", "kolly-ai", message);
