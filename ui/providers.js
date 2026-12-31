// Asking an AI provider, ported from Masters Companion's `ai.rs` and `ai_call.rs`: request bodies, answer texts,
// model lists and what an error means. Pure: the background page sends the requests (`net.fetch`).

export const GEMINI_BASE = "https://generativelanguage.googleapis.com/v1beta";
export const CHATGPT_BASE = "https://api.openai.com/v1";
/** The free tier allows about 10 requests a minute: one every 6.5 seconds. */
export const GEMINI_FREE_INTERVAL_MS = 6500;

const FIX = "under Settings → Integrations → Kolly";

/** Why an ask failed. `scope`: "item" for this one thing only (the run goes on), "run" for every ask (a wrong key,
 *  a daily limit, not signed in…), which stops a run. */
export class AskError extends Error {
  constructor(scope, message) {
    super(message);
    this.scope = scope;
  }
}

/** The scope of a `net.fetch` that failed: without a connection every ask fails; one that timed out, was cut off or was
 *  too large to send says something of this ask only (a big file). */
export const reachScope = (message) => (/timeout|disconnected|peer closed|net\.fetch|larger than|os error (10053|10054|32|53|54|104)\b/i.test(message) ? "item" : "run");

/** A provider's error message from its answer. */
export function errorText(data) {
  const found = [data?.error?.message, data?.error_description, data?.error, data?.message].find((v) => typeof v === "string");
  return found ?? "no details";
}

// --- Models ---------------------------------------------------------------------------------------------------------

/** Gemini models that write text (generateContent), without image, audio, embedding and similar ones; the free tier
 *  has no Pro models. */
export function geminiModels(data, free) {
  const SKIP = ["embedding", "image", "tts", "audio", "live", "computer-use", "robotics", "aqa", "transcribe", "customtools"];
  const models = [];
  for (const m of data?.models ?? []) {
    const writes = (m.supportedGenerationMethods ?? []).includes("generateContent");
    const id = String(m.name ?? "").replace(/^models\//, "");
    if (!writes || !id.startsWith("gemini") || SKIP.some((x) => id.includes(x)) || (free && id.includes("-pro")) || models.some((x) => x.id === id)) continue;
    models.push({ id, name: m.displayName ?? id });
  }
  return models;
}

/** The models a ChatGPT account offers: the listed ones. */
export function chatgptModels(data) {
  const list = data?.models ?? data?.data ?? [];
  return list
    .filter((m) => m.visibility === undefined || m.visibility === "list")
    .map((m) => ({ id: m.slug ?? m.id, name: m.display_name ?? m.slug ?? m.id }))
    .filter((m) => m.id);
}

// --- Request bodies -------------------------------------------------------------------------------------------------

/** `parts`: `{ image: base64 jpeg, label? }` (`label`: a line of text before it) and `{ pdf: base64, fileName }`. */
export function geminiBody(prompt, parts) {
  const out = [{ text: prompt }];
  for (const p of parts) {
    if (p.label) out.push({ text: p.label });
    if (p.image) out.push({ inlineData: { mimeType: "image/jpeg", data: p.image } });
    if (p.pdf) out.push({ inlineData: { mimeType: "application/pdf", data: p.pdf } });
  }
  return { contents: [{ role: "user", parts: out }] };
}

/** Signed in, the Responses API needs store: false and stream: true, and takes no temperature or token limit. An
 *  image is looked at in low detail, unless its part says `detail: "high"` (text to read). */
export function chatgptBody(model, prompt, parts) {
  const content = [];
  for (const p of parts) {
    if (p.label) content.push({ type: "input_text", text: p.label });
    if (p.image) content.push({ type: "input_image", image_url: `data:image/jpeg;base64,${p.image}`, detail: p.detail === "high" ? "high" : "low" });
    if (p.pdf) content.push({ type: "input_file", filename: p.fileName ?? "file.pdf", file_data: `data:application/pdf;base64,${p.pdf}` });
  }
  content.push({ type: "input_text", text: prompt });
  return { model, input: [{ role: "user", content }], store: false, stream: true };
}

// --- Answers --------------------------------------------------------------------------------------------------------

/** Gemini's answer text, without its "thought" parts. */
export function geminiText(data) {
  const reason = data?.promptFeedback?.blockReason;
  if (reason) throw new AskError("item", `Gemini blocked this request (${reason}).`);
  const candidate = data?.candidates?.[0];
  const text = (candidate?.content?.parts ?? [])
    .filter((p) => p.thought !== true)
    .map((p) => p.text ?? "")
    .join("");
  if (!text) throw new AskError("item", `Gemini gave no answer (${candidate?.finishReason ?? "no reason given"}).`);
  return text;
}

/** What Gemini's error means, and whether it's the whole run's (a wrong key, a daily limit, a model not offered). */
export function geminiError(status, data, raw) {
  const message = data?.error?.message ?? "";
  if (status === 401 || status === 403) return new AskError("run", `Gemini didn't accept the API key, or it has no access. Check it ${FIX}.`);
  if (status === 400 && message.toLowerCase().includes("api key")) return new AskError("run", `Gemini didn't accept the API key. Check it ${FIX}.`);
  if (status === 402) return new AskError("run", "Gemini's prepaid credit is used up. Add credit in Google AI Studio.");
  if (status === 404) return new AskError("run", `This Gemini model isn't available any more. Choose another ${FIX}.`);
  if (status === 429 && raw.includes("limit: 0")) return new AskError("run", `This Gemini model isn't in your plan (the free tier has no quota for it). Choose another ${FIX}.`);
  if (status === 429 && (raw.includes("PerDay") || raw.toLowerCase().includes("per day")))
    return new AskError("run", "Gemini's daily limit is reached. Try again tomorrow, or turn on billing for the key's Google Cloud project.");
  if (status === 429) return new AskError("item", "Gemini's rate limit is reached. Try again in a minute.");
  if ([500, 503, 504].includes(status)) return new AskError("item", "Gemini is busy right now. Try again later.");
  return new AskError("item", `Gemini answered with error ${status}: ${message || raw}`);
}

/** Seconds Gemini asks to wait ("31s" in its RetryInfo), or null. */
export function geminiRetryDelay(data) {
  for (const d of data?.error?.details ?? []) {
    const seconds = parseFloat(String(d.retryDelay ?? "").replace(/s$/, ""));
    if (Number.isFinite(seconds)) return Math.ceil(seconds);
  }
  return null;
}

/** Whether to wait and try a Gemini error again (a rate limit per minute or a busy moment), twice at most. */
export const geminiRetries = (status, error, attempt) => error.scope === "item" && attempt < 2 && (status === 429 || status >= 500);

/** ChatGPT's codes for a busy moment or a rate limit, which can also come inside an answer that started well. */
const CHATGPT_BUSY = ["rate_limit_exceeded", "server_error", "server_is_overloaded", "slow_down"];

/** Whether to wait and try a ChatGPT error again, twice at most. */
export const chatgptRetries = (error, attempt) => error.busy === true && attempt < 2;

/** `status`: the answer's, for a code Kolly doesn't know. */
export function chatgptError(code, fallback, status) {
  switch (code) {
    case "subscription_sharing_usage_limit_exceeded":
      return new AskError("run", "The ChatGPT plan's usage limit for Kolly is reached. Check ChatGPT's Settings → Usage, or try again later.");
    case "subscription_sharing_usage_unavailable":
    case "subscription_sharing_user_unavailable":
      return new AskError("run", "ChatGPT plan usage is unavailable right now. Try again later.");
    case "subscription_sharing_user_not_eligible":
      return new AskError("run", "This ChatGPT account can't use its plan in other apps.");
    case "subscription_sharing_unsupported_capability":
      return new AskError("item", 'ChatGPT sign-in doesn\'t support this. If the Local PDF method sends images or the file, switch to "Text only".');
    case "subscription_sharing_invalid_user":
      return new AskError("run", `Your ChatGPT session isn't valid any more. Sign in again ${FIX}.`);
    case "model_not_found":
      return new AskError("run", `This ChatGPT model isn't available any more. Choose another ${FIX}.`);
    default:
      if (status === 401) return chatgptError("subscription_sharing_invalid_user"); // refused with a new token too
      if (status === 404) return chatgptError("model_not_found");
      return Object.assign(new AskError("item", fallback), { busy: status === 429 || status >= 500 || CHATGPT_BUSY.includes(code) });
  }
}

/** The text of a streamed (SSE) Responses API answer; only an answer that says it's complete counts. */
export function chatgptStreamText(body) {
  let output = "";
  let completed = false;
  for (const line of body.split(/\r?\n/)) {
    if (!line.startsWith("data:")) continue;
    let event;
    try {
      event = JSON.parse(line.slice(5).trim());
    } catch {
      continue;
    }
    switch (event?.type) {
      case "response.output_text.delta":
        output += event.delta ?? "";
        break;
      case "response.completed":
        completed = true;
        break;
      case "response.failed":
      case "error": {
        const error = typeof event.response?.error === "object" && event.response.error ? event.response.error : (event.error ?? {});
        const code = error.code ?? event.code;
        throw chatgptError(code, `ChatGPT error: ${error.message ?? event.message ?? "unknown error"}`);
      }
      case "response.incomplete":
        throw new AskError("item", "ChatGPT's answer was incomplete.");
    }
  }
  if (!completed) throw new AskError("item", "ChatGPT's answer stopped unexpectedly.");
  return output;
}

/** A model must be chosen. */
export function chosenModel(model) {
  if (!model?.trim()) throw new AskError("run", `No model is chosen. Pick one ${FIX}.`);
  return model.trim();
}
