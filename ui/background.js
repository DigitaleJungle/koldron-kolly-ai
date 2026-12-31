// Kolly's background page: the one page that makes AI calls. It alone refreshes the ChatGPT access token (a refresh
// token works once) and keeps the Gemini free tier's pace. It answers `addons.request` messages:
//   { type: "status" }                  → { provider, model, signedIn, keySaved, ready, search, vocabulary } (`search`: AI search is on; `vocabulary`: vocabulary.js)
//   { type: "models", provider, key? }  → [{ id, name }] (`key`: a Gemini key not saved yet)
//   { type: "ask", prompt, parts }      → { text } or { error: { scope: "run" | "item", message } }
//   { type: "screen" }                  → the path of the screen shown, for the chat
//   { type: "sessionChanged" }          → null: the ChatGPT session changed (sign-in, sign-out): forget the access token
//   { type: "settingsChanged" }         → null: the model or the Gemini key was saved
// And Koldron's own (from null), from a search field with Kolly's button on:
//   { type: "search", question, kinds, packsOff } → results of `search.query` that fit
//   { type: "search", question, items }           → the ids of the `items` ({ id, name, text }) that fit
import { call, onContext, onRequest, onSettingsChanged } from "./koldron.js";
import * as P from "./providers.js";
import { EXPIRY_MARGIN_MS, REFRESH, refreshAccess } from "./chatgpt.js";
import { MAX_QUESTION, searchContent, searchItems } from "./search.js";
import { VOCABULARY } from "./vocabulary.js";
import { GEMINI_KEY, loadSettings, modelOf } from "./settings.js";

/** The addons Kolly answers: itself (its Settings panel) and the ones that use it. */
const KNOWN = ["kolly-ai", "local-pdfs"];

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const decode = (bytes) => new TextDecoder().decode(bytes);

/** A request whose error answers come back too: `{ status, data, raw }` (`data`: the JSON, or null). */
async function request(url, options, who) {
  let answer;
  try {
    answer = await call("net.fetch", url, { ...options, errors: "return" });
  } catch (e) {
    throw new P.AskError(P.reachScope(e.message), `Couldn't reach ${who}: ${e.message}`);
  }
  const raw = decode(answer.body);
  let data = null;
  try {
    data = JSON.parse(raw);
  } catch {
    // not JSON (a stream, an error page)
  }
  return { status: answer.status, data, raw };
}

const postJson = (url, headers, body, who) => request(url, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) }, who);

// --- ChatGPT: the access token, in memory only -------------------------------------------------------------------------

let access = null;
let refreshing = null;

async function accessToken() {
  if (access && access.expires - EXPIRY_MARGIN_MS > Date.now()) return access.token;
  // One refresh at a time: a refresh token works only once.
  refreshing ??= refreshAccess(call).finally(() => (refreshing = null));
  access = await refreshing;
  return access.token;
}

async function askChatgpt(settings, prompt, parts) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await askChatgptOnce(settings, prompt, parts);
    } catch (e) {
      if (!P.chatgptRetries(e, attempt)) throw e;
      await sleep(10_000 * (attempt + 1));
    }
  }
}

async function askChatgptOnce(settings, prompt, parts, retried = false) {
  const model = P.chosenModel(settings.chatgptModel);
  const token = await accessToken();
  const { status, data, raw } = await postJson(`${P.CHATGPT_BASE}/responses`, { Authorization: `Bearer ${token}` }, P.chatgptBody(model, prompt, parts), "ChatGPT");
  // A refused token (the session ended early): once more with a new one; a session that's over fails that refresh.
  if (status === 401 && !retried) {
    if (access?.token === token) access = null;
    return askChatgptOnce(settings, prompt, parts, true);
  }
  if (status !== 200) throw P.chatgptError(data?.error?.code ?? data?.code, `ChatGPT answered with error ${status}: ${P.errorText(data)}`, status);
  return P.chatgptStreamText(raw);
}

// --- Gemini ------------------------------------------------------------------------------------------------------------

let geminiLast = 0;
let pacing = Promise.resolve();

/** On the free tier: wait until 6.5 seconds after the last request, one ask after the other. */
function pace() {
  const turn = pacing.then(async () => {
    const wait = geminiLast + P.GEMINI_FREE_INTERVAL_MS - Date.now();
    if (wait > 0) await sleep(wait);
    geminiLast = Date.now();
  });
  pacing = turn;
  return turn;
}

async function geminiKey() {
  const key = await call("secrets.get", GEMINI_KEY);
  if (!key) throw new P.AskError("run", "No Gemini API key is saved. Add it under Settings → Integrations → Kolly.");
  return key;
}

async function askGemini(settings, prompt, parts) {
  const free = settings.provider === "gemini_free";
  const [key, model] = [await geminiKey(), P.chosenModel(settings.geminiModel)];
  const url = `${P.GEMINI_BASE}/models/${encodeURIComponent(model)}:generateContent`;
  for (let attempt = 0; ; attempt++) {
    if (free) await pace();
    const { status, data, raw } = await postJson(url, { "x-goog-api-key": key }, P.geminiBody(prompt, parts), "Gemini");
    if (status === 200) return P.geminiText(data);
    const error = P.geminiError(status, data, raw);
    if (!P.geminiRetries(status, error, attempt)) throw error;
    await sleep(Math.min(P.geminiRetryDelay(data) ?? 10 * (attempt + 1), 60) * 1000);
  }
}

// --- Requests ----------------------------------------------------------------------------------------------------------

async function status() {
  const settings = await loadSettings(call);
  const signedIn = !!(await call("secrets.get", REFRESH));
  const keySaved = !!(await call("secrets.get", GEMINI_KEY));
  const model = modelOf(settings);
  const ready = !!model && (settings.provider === "chatgpt" ? signedIn : keySaved);
  const { search } = await call("settings.get");
  return { provider: settings.provider, model, signedIn, keySaved, ready, search: !!search, vocabulary: VOCABULARY };
}

async function models(provider, key) {
  if (provider === "chatgpt") {
    const { status, data } = await request(`${P.CHATGPT_BASE}/models`, { headers: { Authorization: `Bearer ${await accessToken()}` } }, "ChatGPT");
    if (status !== 200) throw new Error(`Couldn't load the ChatGPT models (${status}): ${P.errorText(data)}`);
    return P.chatgptModels(data);
  }
  if (provider !== "gemini" && provider !== "gemini_free") throw new Error(`"${provider}" isn't a provider Kolly knows.`);
  const { status, data } = await request(`${P.GEMINI_BASE}/models?pageSize=1000`, { headers: { "x-goog-api-key": key || (await geminiKey()) } }, "Gemini");
  if (status === 200) return P.geminiModels(data, provider === "gemini_free");
  if ([400, 401, 403].includes(status)) throw new Error(`Gemini didn't accept this API key: ${P.errorText(data)}`);
  throw new Error(`Gemini answered with error ${status}: ${P.errorText(data)}`);
}

/** `parts`: `{ image: base64 jpeg, detail?, label? }` and `{ pdf: base64, fileName }`. */
async function ask({ prompt, parts = [] }) {
  if (typeof prompt !== "string" || !Array.isArray(parts) || parts.some((p) => typeof p?.image !== "string" && typeof p?.pdf !== "string")) {
    throw new Error("Kolly's ask needs a prompt and a list of parts ({ image } or { pdf, fileName }).");
  }
  const settings = await loadSettings(call);
  try {
    const text = settings.provider === "chatgpt" ? await askChatgpt(settings, prompt, parts) : await askGemini(settings, prompt, parts);
    return { text };
  } catch (e) {
    return { error: { scope: e instanceof P.AskError ? e.scope : "item", message: String(e?.message ?? e) } };
  }
}

// --- AI search ---------------------------------------------------------------------------------------------------------

/** Kolly's button in the search fields shows while AI search is on and the AI can be asked. One check at a time, so
 *  the latest wins. */
let showing = Promise.resolve();
function showButton() {
  showing = showing
    .then(status)
    .then(({ search, ready }) => call("search.setVisible", search && ready))
    .catch(() => {}); // the button stays as it was; searching says what's wrong
  return showing;
}

async function search(message) {
  if (message.question.length > MAX_QUESTION) throw new Error(`A question is at most ${MAX_QUESTION} characters.`);
  const askText = async (prompt) => {
    const { text, error } = await ask({ prompt });
    if (error) throw new Error(error.message);
    return text;
  };
  return message.items ? searchItems(message, askText) : searchContent(message, askText, (...args) => call("search.query", ...args));
}

/** The path of the screen shown: the chat's page isn't told, and looks in other things in the Library. */
let screen = null;
onContext((context) => (screen = context.screen));

onRequest(async (message, from) => {
  if (from === null && message?.type === "search") return search(message);
  if (!KNOWN.includes(from)) throw new Error(`Kolly doesn't answer the addon "${from}".`);
  switch (message?.type) {
    case "status":
      return status();
    case "screen":
      return screen;
    case "models":
      return models(message.provider, message.key);
    case "ask":
      return ask(message);
    case "sessionChanged":
      access = null;
      showButton();
      return null;
    case "settingsChanged":
      showButton();
      return null;
    default:
      throw new Error(`Kolly doesn't know the request "${message?.type}".`);
  }
});

onSettingsChanged((ids) => {
  showButton();
  // Local PDF's hides its index entries from search while AI search is off; without that addon there are none.
  if (ids.includes("search")) call("addons.request", "local-pdfs", { type: "searchChanged" }).catch(() => {});
});
showButton();
