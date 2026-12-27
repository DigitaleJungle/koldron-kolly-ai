# Kolly: the AI addon for DM's Koldron

Kolly connects DM's Koldron to an AI: Sign in with ChatGPT (the DM's ChatGPT plan, no API key) or a Gemini API key (paid or free tier). Other addons ask Kolly; Kolly asks the AI. It works on its own: without the Local PDF's addon, the PDF features simply aren't there.

Ported from Masters Companion's AI code (`src-tauri/src/commands/ai.rs`, `ai_call.rs`, `ai_tag.rs`, `chatgpt.rs`; read only).

Install: this folder is `addons/kolly-ai/` in Koldron's data folder (see Koldron's `addons/addons.md`).

Status: 0.2.0, needs DM's Koldron 1.3.0. Settings → Integrations → Kolly AI picks the provider (ChatGPT by signing in, Gemini with an API key, or Gemini's free tier) and the model, with a Test button. Kolly's button right of Koldron's global search opens a **chat** over any screen: ask anything ("a monster that isn't in my Catalog yet and fits the mill scene"), and Kolly looks up what it needs in the rules, the Catalog, homebrew and the open campaign, then answers with links to the entries. One question takes a few AI requests (at most 7). The conversation is kept until the app closes. What it looks up goes to the AI service, a DM's secrets included. With **AI search** on, Koldron's search fields have Kolly's button at their right end: with it on (the field turns green), describe a scene or ask a question and press Enter, and the AI picks what fits. In the global search the question goes to the chat. In the rules and the Catalog it sends the question and up to 40 matching entries to the AI service; in a campaign's lists (characters, encounters, locations, NPCs) the question and the texts of everything in that list, a DM's secrets included. Local PDF's uses it for Kolly AI (tags, names and descriptions for PDFs). The plan is in `PLAN.md`.

For addons that ask Kolly (manifest permission `addons:kolly-ai`; Kolly answers only the addons it knows), `addons.request("kolly-ai", message)`:

| Message | Answer |
|---|---|
| `{ type: "status" }` | `{ provider, model, signedIn, keySaved, ready, search }`: offer AI only when `ready`; `search` is whether AI search is on. |
| `{ type: "ask", prompt, parts }` | `{ text }`, or `{ error: { scope, message } }`: `scope` `"run"` (a wrong key, a daily limit, not signed in, no model: stop the whole run) or `"item"` (only this one). `parts`: `{ image, detail? }` (a base64 JPEG; `detail: "high"` for text to read, else ChatGPT looks at it in low detail) and `{ pdf, fileName }` (a base64 PDF). |

Development: plain JS modules, no build step, like the other addons. Pure logic in modules with Vitest tests (`npx vitest run` in the Koldron repo against this folder).
