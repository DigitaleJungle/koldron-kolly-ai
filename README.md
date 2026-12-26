# Kolly: the AI addon for DM's Koldron

Kolly connects DM's Koldron to an AI: Sign in with ChatGPT (the DM's ChatGPT plan, no API key) or a Gemini API key (paid or free tier). Other addons ask Kolly; Kolly asks the AI. It works on its own: without the Local PDF's addon, the PDF features simply aren't there.

Ported from Masters Companion's AI code (`src-tauri/src/commands/ai.rs`, `ai_call.rs`, `ai_tag.rs`, `chatgpt.rs`; read only).

Install: this folder is `addons/kolly-ai/` in Koldron's data folder (see Koldron's `addons/addons.md`).

Status: 0.1.7, needs DM's Koldron 1.2.5 or later. Settings → Integrations → Kolly AI picks the provider (ChatGPT by signing in, Gemini with an API key, or Gemini's free tier) and the model, with a Test button. Local PDF's uses it for Kolly AI (tags, names and descriptions for PDFs). The plan is in `PLAN.md`.

For addons that ask Kolly (manifest permission `addons:kolly-ai`; Kolly answers only the addons it knows), `addons.request("kolly-ai", message)`:

| Message | Answer |
|---|---|
| `{ type: "status" }` | `{ provider, model, signedIn, keySaved, ready }`: offer AI only when `ready`. |
| `{ type: "ask", prompt, parts }` | `{ text }`, or `{ error: { scope, message } }`: `scope` `"run"` (a wrong key, a daily limit, not signed in, no model: stop the whole run) or `"item"` (only this one). `parts`: `{ image, detail? }` (a base64 JPEG; `detail: "high"` for text to read, else ChatGPT looks at it in low detail) and `{ pdf, fileName }` (a base64 PDF). |

Development: plain JS modules, no build step, like the other addons. Pure logic in modules with Vitest tests (`npx vitest run` in the Koldron repo against this folder).
