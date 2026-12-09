// Kolly's settings (`storage.*`): `{ provider, chatgptModel, geminiModel }`. The Gemini key is a secret.
export const DEFAULTS = { provider: "chatgpt", chatgptModel: "", geminiModel: "" };
export const GEMINI_KEY = "gemini-api-key";

export async function loadSettings(call) {
  const saved = await call("storage.get");
  return { ...DEFAULTS, ...(saved && typeof saved === "object" ? saved : {}) };
}

/** The model chosen for the provider. */
export const modelOf = (settings) => (settings.provider === "chatgpt" ? settings.chatgptModel : settings.geminiModel);
