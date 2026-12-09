# Kolly: the AI addon for DM's Koldron

Kolly connects DM's Koldron to an AI: Sign in with ChatGPT (the DM's ChatGPT plan, no API key) or a Gemini API key (paid or free tier). Other addons ask Kolly; Kolly asks the AI. It works on its own: without the Local PDF's addon, the PDF features simply aren't there.

Ported from Masters Companion's AI code (`src-tauri/src/commands/ai.rs`, `ai_call.rs`, `ai_tag.rs`, `chatgpt.rs`; read only).

Install: this folder is `addons/kolly-ai/` in Koldron's data folder (see Koldron's `addons/addons.md`).

Status: 0.0.0, an empty scaffold. The plan is in `PLAN.md`.

Development: plain JS modules, no build step, like the other addons. Pure logic in modules with Vitest tests (`npx vitest run` in the Koldron repo against this folder).
