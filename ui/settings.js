// Kolly's settings: the provider and Remember chats are declared settings (`settings.*`, Settings → Integrations draws them); the rest is in
// `storage.*`: `{ chatgptModel, geminiModel }`, and AI search in a file of its own, as another panel saves it (aisearch.js). The Gemini key is a secret.
export const DEFAULTS = { provider: "chatgpt", chatgptModel: "", geminiModel: "" };
export const GEMINI_KEY = "gemini-api-key";

export async function loadSettings(call) {
  const saved = await call("storage.get");
  const stored = saved && typeof saved === "object" ? saved : {};
  if ("provider" in stored) {
    // Kept in storage before it was declared (up to 0.1.3): carried over once.
    await call("settings.set", { provider: stored.provider }).catch(() => {}); // one Kolly no longer knows stays the default
    delete stored.provider;
    await call("storage.set", stored);
  }
  const { provider } = await call("settings.get");
  return { ...DEFAULTS, ...stored, provider };
}

const SEARCH = "search.json";
/** AI search is on; off when it was never saved, or the file is damaged. */
export async function searchOn(call) {
  const bytes = await call("storage.getFile", SEARCH);
  return !!bytes && new TextDecoder().decode(bytes) === "true";
}
export const saveSearchOn = (call, on) => call("storage.putFile", SEARCH, new TextEncoder().encode(String(on)).buffer);

/** The model chosen for the provider. */
export const modelOf = (settings) => (settings.provider === "chatgpt" ? settings.chatgptModel : settings.geminiModel);
