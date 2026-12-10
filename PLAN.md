# Kolly: implementation plan

Kolly is DM's Koldron's AI, as a standalone addon (`kolly-ai`). It ports Masters Companion's AI code. Reference (read only): Masters Companion's `src-tauri/src/commands/ai.rs` (keys, models), `ai_call.rs` (provider calls, errors, Gemini pace and retries), `chatgpt.rs` (Sign in with ChatGPT), `ai_tag.rs` (PDF content, prompt, reading the answer), `src/lib/views/library/PdfAiDialog.svelte`, `src/lib/components/AiSettings.svelte`, and the AI auto and Integrations → AI parts of its `docs/wireframes/SPEC.md`.

Ground rules:
- Kolly works on its own. Without the Local PDF's addon, nothing about PDFs shows. Without Kolly, Local PDF's shows no AI.
- Kolly owns reaching the AI: providers, sign-in, keys, models, calls. What an AI is asked, and why, belongs to the addon that asks (PDF tagging lives in Local PDF's).
- Secrets only in the keychain (`secrets.*`): the Gemini key, the ChatGPT refresh token and account. Never in `storage.*`, a message, a log or an error.
- One page makes every AI call: Kolly's background page. It alone refreshes ChatGPT tokens (a refresh token works only once, so two pages refreshing would end the session) and keeps the Gemini free tier's pace.
- Plain JS modules, no build step. Pure logic in modules with Vitest tests, Masters Companion's Rust tests ported.
- Every view handles empty, loading and error states. Follow the app's theme (`?theme=`) and Animations (`?motion=`). No hover tooltips: `aria-label` instead.
- Core changes follow the addon-development skill: generic, minimal, permission-checked in Rust, documented in `addons/addons.md` and `docs/SPEC.md`.

## Step 1: providers and PDF tagging

### 1a. Core hooks (Koldron repo, approved 2026-12-09)

Status: committed in Koldron v1.0.2. `net.fetch`'s error answer is `{ status, body }` with `body` an `ArrayBuffer`.

| Hook | What | Why an addon can't do without it |
|---|---|---|
| A. `net.fetch` body | Optional `body` in the options: a string or an `ArrayBuffer`, at most 50 MB, with `POST`. | AI calls and the token exchange are POSTs with a body; today a POST goes out empty. |
| B. `net.fetch` error answers | Option `errors: "return"`: the result is `{ status, body }` for every status, instead of an error for 4xx/5xx. | The provider's error code decides the message and whether a run stops; Gemini's retry delay is in the body. |
| C. `auth.signIn(url)`, `auth.cancel()` | Permission `auth`, plus `links:<host>` for the URL's host. The core listens on `http://127.0.0.1:<free port>/auth/callback`, puts that address in the URL where it says `{redirect_uri}` (URL-encoded), opens the system browser, waits at most 5 minutes, answers the browser with a short page ("You can close this tab and go back to DM's Koldron."), and returns `{ redirectUri, params }` (the callback's query). A newer `auth.signIn` or `auth.cancel()` stops a waiting one. Not from the `background` page. | A sandboxed page can't listen on a port. OAuth for desktop apps (RFC 8252), generic: PKCE, state, nonce, the token exchange and the ID-token checks stay in the addon. |
| D. `addons.request(id, message)`, `addons.respond(requestId, result, error?)` | Permission `addons:<id>` to call that addon (an addon may always call itself). The target's background page gets `{ koldron: 1, event: "request", from, id, message }` and answers with `addons.respond`. Fails with "not installed" (missing, disabled or invalid target) or "no background page". At most 50 MB per message and per answer; a request not answered in 10 minutes fails. | Addons can't reach each other. Local PDF's asks Kolly; Kolly's Settings panel asks Kolly's background page (Load models, sign-in status). |

Done when: each hook is in `src-tauri/src/addons.rs` (permissions, with the manifest test), `src-tauri/src/commands/addons.rs` (`require(...)`, limits, tests for the security checks), `src/lib/api/addons.ts`, `src/lib/components/addonBridge.ts`, `addons/addons.md` and `docs/SPEC.md`; `npm run verify` passes.

### 1b. Kolly: connection and the ask service

Status: built 2026-12-09 as Kolly 0.1.0 (needs Koldron 1.0.2), tests pass (`providers`, `chatgpt`, `background`); still to try in the running app: signing in with ChatGPT, a Gemini key, Load models, Test, and whether `crypto.subtle` exists in the sandboxed frame (the panel says so when it doesn't). Differences from the plan below: the panel tells the background page `{ type: "sessionChanged" }` after signing in or out; an `ask` takes no `maxTokens` (neither ChatGPT nor Gemini uses one; it comes back with the providers of step 4); an ask's provider error is an answer, `{ error: { scope, message } }`, as `addons.respond` errors carry only a message; `models` takes an optional `key`, so a Gemini key can be checked before it's saved. The default provider is ChatGPT.

Manifest:
```json
"permissions": ["secrets", "auth", "net:auth.openai.com", "net:api.openai.com", "net:generativelanguage.googleapis.com", "links:auth.openai.com"],
"settings": { "section": "integrations", "entry": "ui/integrations.html", "label": "Kolly" },
"background": "ui/background.html"
```
(`auth` and the new options only once Koldron has hooks A–D: an unknown permission makes the addon invalid.)

**Settings → Integrations → Kolly** (as Masters Companion's AI tab, without the Activate switch: Settings → Addons disables the addon):
- **Provider**: ChatGPT (Sign in with ChatGPT), Gemini (API key), Gemini free tier.
- ChatGPT: "Signed in as …" or "Not signed in", **Sign in with ChatGPT** (Cancel while waiting), **Sign out**, and a **Model** once signed in.
- Gemini: **API key** ("Saved in the system keychain" with **Replace** and **Remove**), **Model** with **Load models** (text models; no Pro models on the free tier, whose rate limit and privacy note sit behind a red (!)).
- Provider and model wait for the dialog's Save (`ui.setUnsaved`); the key is checked and kept on Save. Sign in and Sign out are actions: they happen when pressed.
- Settings in `storage`: `{ provider, chatgptModel, geminiModel }`.

**Sign in with ChatGPT** (`ui/chatgpt.js`, from `chatgpt.rs`), in the Settings panel:
- PKCE (S256 via `crypto.subtle`), state and nonce from `crypto.getRandomValues`.
- First sign-in registers with `client_id=dynamic_agent_client` and `agent_name_hint=Kolly`; the callback's `client_id` is kept and reused. Later sign-ins send `login_hint`.
- `auth.signIn` → check state and error → token exchange (POST form to `https://auth.openai.com/api/accounts/oauth/token`, hooks A+B) → check scope `chatgpt.tokens.use.direct` → check the ID token (issuer, audience, azp, nonce) → refuse another account than before.
- Secrets: `chatgpt-account` (client id, subject, email as JSON) and `chatgpt-refresh-token`. The panel tells the background page (hook D) to drop its access token.
- Retry once on `invalid_grant` right after registering, as Masters Companion does.

**The background page** (`ui/background.js`) answers hook D requests:
- `{ type: "status" }`: provider, model, signed in / key saved; what the asker needs to decide whether to offer AI.
- `{ type: "models", provider }`: as `ai_models` / `chatgpt::models`.
- `{ type: "ask", prompt, parts }` → `{ text }`, or an error `{ scope: "run" | "item", message }`. `parts`: `{ image: base64 jpeg }` and `{ pdf: base64, fileName }`. `scope` is Masters Companion's `CallError::Run` / `Pdf`: "run" stops the whole run (wrong key, daily limit, not signed in, no model).
- `{ type: "sessionChanged" }` from the panel (sign-in or sign-out): forget the access token.
- Access token in memory, refreshed from the keychain's refresh token 60 s before it runs out; a dead session clears the refresh token ("Your ChatGPT session has ended. Sign in again under Settings → Integrations → Kolly.").
- Gemini: free-tier pace (6.5 s between requests), two retries on 429/5xx with the body's retry delay.
- Callers are other addons: only answer `from` values Kolly knows (itself, `local-pdfs`).

Modules with tests: `providers.js` (request bodies, answer texts, error mapping, retry delay, SSE stream reading: the tests of `ai_call.rs`), `chatgpt.js` (ID-token checks: the test of `chatgpt.rs`).

Done when: signing in with ChatGPT and saving a Gemini key work and survive a restart; Load models lists models; an `ask` from Kolly's own panel (a small "Test" button) answers; a wrong key shows Masters Companion's message.

### 1c. Local PDF's: Kolly AI (was "AI auto") (in the `local-pdfs` addon)

Status: built 2026-12-10 in Local PDF's (`ui/ai.js` with tests, `ui/aicontent.js`, `ui/aidialog.js`, Settings → Library's Kolly AI tagging); still to try in the running app with both providers and every method. Differences: it's called Kolly AI (the button, the window and the settings), not AI auto; the default Local PDF method is a tagging setting in Settings → Library; the window's choices (Fill in, Apply results immediately, the instructions, the failed tag) are remembered with the library's view; a card's steps are Local PDF's own (reading the text, rendering pages…) then "Waiting for ChatGPT's answer".

- Manifest: `addons:kolly-ai`. On load, `addons.request("kolly-ai", { type: "status" })`; any failure means no Kolly: nothing about AI shows.
- **✨ Kolly AI** in the toolbar (the selection, else the PDFs shown) and in the details panel (that PDF), only with Kolly ready.
- The dialog as Masters Companion's spec (AI auto): PDFs, Fill in (Tags, Name, Short description, Long description), Apply results immediately, Local PDF method, Saved prompt, Advanced (extra instructions, Save prompt, vocabulary for this run), Start (four at a time; one at a time on the Gemini free tier), cards per PDF with a timer, Stop, Apply all, Retry failed, Tag failed and close.
- What the AI gets, built in Local PDF's with its PDF.js: Filename only, + PDF text, + cover image, + all pages (first 50, as JPEG), + PDF file. With ChatGPT, image methods may be refused (`subscription_sharing_unsupported_capability`): the card says to switch to "Filename + PDF text".
- Prompt, answer reading, tag limits and vocabulary matching ported from `ai_tag.rs` with its tests.
- Tagging settings in its Settings → Library panel: tag language, skip PDFs with at least N tags, max tags, Only use tags from the vocabulary, saved AI prompts with their vocabularies.

Done when: a run over a few PDFs with each method and both providers gives tags, names and descriptions that apply; Stop, Retry failed and Tag failed work; with Kolly removed, Local PDF's looks as before.

Not in step 1: the step messages during a call ("Waiting for the free tier's pace (about 6 s)"); a card shows "Waiting for the answer… 0:42". Ollama and OpenAI API keys (step 4).

## Step 2: AI-enabled search

The DM asks a question in plain words and Kolly answers from the rules, homebrew and the DM's own data, with links to the entries it used. Needs a core hook for an addon to run a search (or to join the search screen); designed when step 1 is in.

## Step 3: session planning

A `campaign` screen for Kolly that drafts a session from the campaign's NPCs, locations, past sessions and characters. Needs read access to campaign data (a core hook); designed at this step.

## Step 4: more (to be chosen)

- More providers: OpenAI API key; Ollama on this computer (needs `http://localhost` in `net.fetch`, a core hook).
- PDF rule books into homebrew: Kolly fills the Homebrew form from a PDF page, beside Local PDF's reader.
- NPCs and locations: a `world` tab that drafts a description, personality or hooks for an entry.

## Open points

- Check early in 1b that `crypto.subtle` works in the sandboxed frame (it needs a secure context). If not, a small SHA-256 in JS.
- Kolly's version needs a minimum Koldron version once it uses hooks A–D; note it in each commit, as the other addons do.
