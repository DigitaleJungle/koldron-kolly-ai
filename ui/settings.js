// Kolly's settings: the provider, AI search and Remember chats are declared settings (`settings.*`, Settings → Integrations draws them); the rest is in
// `storage.*`: `{ chatgptModel, geminiModel }`. The Gemini key is a secret.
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

/** The model chosen for the provider. */
export const modelOf = (settings) => (settings.provider === "chatgpt" ? settings.chatgptModel : settings.geminiModel);
