// Talking to Koldron (addons/addons.md): calls answered once, and the context the app sends when it changes.
let next = 0;
const waiting = new Map();
const contextHandlers = [];

addEventListener("message", (event) => {
  if (event.source !== parent || event.data?.koldron !== 1) return;
  const { id, ok, result, error, event: kind, context, action } = event.data;
  if (kind === "context") return contextHandlers.forEach((handler) => handler(context));
  if (kind === "settings") return answerSettings(action, id);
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
