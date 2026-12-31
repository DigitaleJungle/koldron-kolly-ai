# Kolly: TODO

Changes decided on 2026-12-22. They touch the Local PDF's addon (methods, extraction) and Kolly (search, answers).

## 1. Local PDF methods: four instead of five (Local PDF's)

Status: built 2026-12-26 (Local PDF's `ai.js`, `aicontent.js`, `aidialog.js`, `settings.js`; Kolly `providers.js` takes `detail: "high"` on an image part). Tests pass. Committed 2026-12-26.

- [x] Try Hybrid in the running app. Checked by David 2026-12-26: works as expected.

Differences from the plan below: Hybrid's image step stops once it has 100,000 characters of text, the most a prompt takes (kept that way for tagging, see section 2). The card doesn't show which step gave the result.

New list: **Filename only**, **Text only**, **Full PDF**, **Hybrid**. Drop "Filename + cover image" (`thumbnail`) and "first 50 pages as images" (`pages`).

- [x] `ui/ai.js`: `METHODS = ["filename", "text", "pdf", "hybrid"]` and `METHOD_NAMES`.
- [x] `ui/settings.js`: `METHOD_HELP` and `METHOD_COST` for the four. Remove the `thumbnail` and `pages` entries.
- [x] `ui/aicontent.js` `prepare`: remove the `thumbnail` branch and add `hybrid`. Keep page rendering (`renderJpeg`), because Hybrid's last step uses it.
- [x] `ui/aidialog.js`: the method list, plus the `case "pages"` step text (about line 341). Add step texts for Hybrid's steps.
- [x] Saved settings: a saved `thumbnail` or `pages` currently falls back to `filename` (`taggingOf`). Map both to `hybrid` instead, which is closer to what the DM chose. (The window doesn't remember its own method: it starts at the setting.)
- [x] Tests (`ai.test.js` and others): update them for the new list and the mapping of old values.

### Hybrid

Sends the text first. If that doesn't work, it sends the PDF file. If that doesn't work either, it sends an image of every page.

1. **Text**: the text layer, as in Text only.
2. **PDF**: the original file, as in Full PDF.
3. **Images**: every page rendered as a JPEG, sent in batches. Each batch's answer is that batch's text, so this step works as OCR. The batch texts are joined in page order into one long text, and that text is then used to continue, as in step 1: the actual ask (tags, name, descriptions) gets the text, not the images.

- [x] Batches: the page count and image bytes per batch stay under the providers' request limits (the current 15 MB per request is a starting point). Keep `stopped()` checks between batches.
- [x] A batch's prompt asks only for the pages' text in reading order, nothing else.
- [x] The card shows progress per batch ("Reading pages 21–40 of 312").
- [x] Keep the joined text, so a retry or a later run doesn't OCR the same PDF again. Built in section 2.
- [x] Bigger images for this step: about 1200–1500 px wide, and normal detail on ChatGPT instead of `detail: "low"`. Step 1's and other uses keep their own size.

When a step "doesn't work" (as built):
- Text → PDF: the text layer is (almost) empty, for example fewer than 100 characters per page on average (`MIN_CHARS_PER_PAGE`), which means a scan. This is checked locally, before asking anything. Also when the AI's answer for the text can't be read or is empty.
- PDF → Images: the file is too large (over `MAX_PDF_BYTES`, 30 MB), or the provider refuses the file (for example ChatGPT's `subscription_sharing_unsupported_capability`), or an "item" error.
- A "run" error (wrong key, daily limit, not signed in) stops the run at once. It doesn't fall through to the next step.
- [ ] The card shows which step gave the result: not built; add it if wanted.

Default:
- [x] Hybrid is the default method: `TAGGING.method = "hybrid"` in `ui/ai.js`, and the window's starting `method` in `ui/aidialog.js` (now `"filename"`).

Decided 2026-12-22: every page in batches, turned into one text; bigger images for the image step; Hybrid is the default. ChatGPT sign-in has accepted files and images in use so far, so Hybrid needs no special case for it. It handles a refusal like any other "item" error.

## 2. Extract once, keep it (Local PDF's)

Status: built 2026-12-26 (Local PDF's `pdftext.js`, `aicontent.js`, `store.js`, and the page prompt in `ai.js`). Tests pass. Committed in Local PDF's 1.4.0. Closed by David 2026-12-26.

- [x] Try in the running app: Hybrid or Full PDF on a scanned PDF, then Text only on it (it should work), and what the extra text does to the time and cost.

- [x] Keep each PDF's text per page in `storage.*File`, as `text-<MD5>-<size>.json`: `{ total, layer, ai }`, the text layer and the pages the AI read. The MD5 (`folders.hash`) is remembered with the PDF's details while its size and date don't change.
- [x] Keep each batch the AI reads as it comes in, so a stopped run goes on from there. An empty answer isn't kept.
- [x] Reuse it in Text only and Hybrid (text the AI read goes before the text layer), and later for search (3).
- [x] Scan folders removes the text of PDFs that are gone or changed. A moved PDF keeps it, and so does one in a folder that can't be read.

- [x] Full PDF, and Hybrid's PDF step: for a PDF without enough text, the AI also writes out the text of its first 20 pages in the same answer, after the tags (`PDF_TEXT_PAGES`: the app stops a request after 5 minutes). A cut-off page isn't kept. If that request fails, the PDF is sent once more for the tags only.

Decided 2026-12-26: Hybrid's order stays text, PDF, page images. The AI makes the text along with the PDF file, not a local OCR library (Tesseract.js was tried: feasible, good on a crisp scan, about 5.5 seconds a page, 6-7 MB).

Decided 2026-12-26: tagging still stops reading pages at `MAX_TEXT_CHARS`, since the prompt takes no more. The AI search index (section 3) reads the rest.

When the AI's answer has no usable page lines, the whole batch is kept under its first page, so an index entry's page number can be up to 9 pages off. The AI can also put two pages under one line: *A Ship in the Mist* sent as a PDF came back with pages 4 and 5 together, so every page after it is one too low and page 17 is empty. Solve this before index entries link to pages.

## 3. AI search (decided 2026-12-23)

The DM describes a scene or asks a question ("a monster that fits this scene"), and Kolly answers from the rules, homebrew and the DM's PDFs. No embeddings: the AI writes search keywords ahead of time (for PDF index) and at search time (for the question), and the core's FTS5 search does the finding.

Flow:
1. **Keywords:** the AI turns the scene and question into search keywords.
2. **Search:** the core search runs them over everything it already finds (rules, homebrew, campaign data, addon entries), including the new `keywords` column.
3. **Pick:** the AI gets the top ~20–30 hits (name, kind, source, summary), picks the best ones and says why, with links that open them.

Steps 1 and 2 of the flow use the same short vocabulary (terrain, mood, role in a scene, theme) plus free words, so an index entry's keywords and a question's keywords meet. Keep it in one place in Kolly, used by both prompts. (Comes with the index entries: rules and homebrew are found by the words in their own text, so the question's prompt has no vocabulary yet.)

### Build order (decided 2026-12-26)

1. **Core hook B**, `search.query`. Built 2026-12-26. Hook A (`keywords`) waits for step 4.
2. **AI search over rules and homebrew only**, with its switch, from Koldron's search fields. Built 2026-12-26; tests pass, not tried with a real AI yet. Check that the answers are useful before any PDF is indexed.
3. **Make indexing safe** (Local PDF's and Kolly): see "Before indexing" below. Built 2026-12-31.
4. **PDF index:** hook A, then the **Fill in** option for a few PDFs. Note the time and cost per book.
5. **The index job and the Metadata filter**, once the cost per book is known.

### Enabling (Kolly)

- [x] A switch **AI search** in Settings → Integrations → Kolly AI, off by default (a declared field, under Search).
- [x] Kolly's `status` answer gains `search: true|false`. Local PDF's makes index entries only while it's on.
- [x] Off: no index is made and no AI search is offered. Indexes already made are kept, but hidden from search, and come back when it's switched on again (changed 2026-12-31; it deleted them before, and making them again costs AI requests). The extracted text (section 2) stays.
- [x] Privacy: the red (!) note on Gemini's free tier should say that what's sent may be used for training, before index entries are made for a library.

### Core hooks (Koldron, approved 2026-12-23; follow the addon-development skill)

- [x] **A. `keywords` in `search.setEntries`** (built 2026-12-31 with weight 0.05: at 0.2 a word repeated in the keywords beat the word itself in another entry's text): an optional entry field, never shown, found with a very low weight. A fourth FTS5 column in `src-tauri/src/commands/search.rs` (`docs` table), with a weight well below body, e.g. `bm25(docs, 10.0, 3.0, 1.0, 0.2)`. Set a limit (e.g. 2,000 characters) and count it in the 50 MB total. Check that this low weight doesn't keep PDF index out of the top hits AI search gets. Tests: an entry found by a keyword only ranks below one found by its name or body for the same word. Document it in `addons/addons.md` and `docs/SPEC.md`.
- [x] **B. `search.query`** (built differently, see below): an addon runs the global search and gets the hits back: kind, pack, source, id, name, summary or detail, and how to open it. Needs a new permission (e.g. `search:read`). It searches what normal search does, campaign-aware (a campaign id or none). The limit on the number of results is in the call. Tests for the permission check. Same docs. It also needs:
  - **Any-word matching.** Normal search needs every word to match (`fts_query` in `search.rs`), so a list of AI keywords would find almost nothing. An option in the call; normal search stays as it is.
  - **An excerpt per hit.** A hit has no text or summary now, so the AI would pick rules entries mostly by name.
  - **A way to open a hit.** An addon can only open its own screens now (`ui.openLibrary`, `ui.openCampaignScreen`), not a rules or homebrew entry.
- [x] **C. Where the DM asks:** in Koldron's own search fields (decided by David 2026-12-26; replaces the Library tab built earlier that day, and `ui.openEntry` with it). The hook: `search` in the manifest (`label`, `icon`, `class`), `search.setVisible`, and the app's request `{ type: "search", … }` to the background page. All search fields have it.
  - Campaign data (decided by David 2026-12-26): yes, in the campaign's own lists (characters, encounters, locations, NPCs; permission `search:campaign`). The global search still leaves characters out while Kolly's button is on.
  - As built: `search.query(words, limit, kinds)` (permission `search:read`) always matches any word. Its results are rules, Catalog entries and homebrew only, and no addon entries. It doesn't need to return Local PDF's index entries: the chat asks Local PDF's for them (`find` and `read` in its `ui/lookup.js`), so the core stays as it is (built so 2026-12-31).
  - Found while building: most monsters have no description, so normal search finds them by name only. `search.query` also looks at their type, size, traits and actions, in an index of its own; normal search is unchanged.
- [x] Kolly's `minApp` is 1.3.0, the Koldron version with `search.query` (an older app refuses the `search:read` permission).
- [x] Kolly's `minApp` is 1.6.0, the Koldron version with the manifest's `style` (an older app refuses the field). The search field's look is in `ui/app.css`.
- [x] Local PDF's `minApp` is 1.8.0, the Koldron version with hook A: an older app refuses a list with `keywords`.

### Kolly in the search fields (Kolly)

- [x] The button shows while AI search is on and Kolly is ready.
- [x] Only picks that are among what was sent to the AI.
- [x] Checked in the real frontend with a stand-in backend and a fake AI: every kind of field, Back, off again.
- [ ] Try in the running app with a real AI: a monster for a scene, a rules question, a magic item, an NPC; open a pick and go Back; switch AI search off and on.

### The chat (decided by David 2026-12-27)

Built 2026-12-27: `ui/chat.html`, `chatpage.js` (the page), `chat.js` (the conversation and its lookups), `markdown.js` (the answers). In the popup under Koldron's global search (`search.entry` in the manifest; a side panel until 2026-12-30); replaces the answers on the search screen. Lookups are JSON in the AI's text, not the services' own tool calls: the same for ChatGPT and Gemini.

- [ ] Try in the running app with a real AI, ChatGPT and Gemini: a monster not in the Catalog for a scene of the campaign, a follow-up, a link, Stop.
- [x] What Kolly may look in while no campaign is open, behind a settings icon (`ui/sources.js`; decided by David 2026-12-30): the rules, the PDFs with their pages (Local PDF's `ui/lookup.js`, read without AI when Kolly asks), and per campaign its sessions, characters, encounters and LegendKeeper pages (LegendKeeper's `ui/lookup.js`; only for a campaign linked to a world).
- [x] Changed by David 2026-12-30: the app-wide Library has choices of its own, only **Catalog & Rules**, **Homebrew**, **Local** and **Include selected/active PDF's**; no campaign data. The other screens keep theirs. Local PDF's says which PDFs are selected or open (`active` in its `ui/background.js`).
- [ ] Try in the running app: each of the four alone, with a PDF open and with a few selected.
- [x] The options inside a campaign (asked by David 2026-12-31): **Sessions** (with the NPCs and locations their scenes link), **Characters**, **Encounters**, **NPCs & Locations** (all of them), **LegendKeeper**, kept per campaign, apart from the choices outside it.
- [ ] Try them in the running app, also switching to another campaign with the settings open.
- [x] Open a PDF at its page from an answer, and LegendKeeper pages.
- [x] Raise Kolly's `minApp` to 1.7.0, whose `ui.openEntry` opens campaign items and addon places, and that has `ui.openSearch` and `ui.setBadge`.
- [x] Keep chats after the app closes: **Remember chats** behind the settings icon (off at first), and a list of the previous chats (`ui/chats.js`).
- [x] Delete a kept chat, from the list.
- [x] Edit a question, ask it again, and go through its versions (`ui/versions.js`).
- [ ] Encrypt the kept chats (future plan). They're plain files on the device now (`chat-<id>.json`) and can hold a DM's secrets. **Depends on** an account tied to the addon, which doesn't exist yet: the key belongs to it.
- [x] Links to characters, encounters and sessions in answers.
- [ ] Links to locations and NPCs in answers: they have no address in Koldron yet.
- [ ] Streaming answers: the text appears as it's written, and Kolly's thinking shows meanwhile. `net.fetch` gives an answer only once it's complete, so this needs a core hook.
- Full interaction with DM's Koldron: decided 2026-12-30, see sections 6 (the open page) and 7 (write).

### Before indexing (Local PDF's and Kolly)

Status: built 2026-12-31 (Kolly 0.4.1, Local PDF's 1.6.1). Tests pass.

- [x] **Never save the library data from the job.** MD5s are kept in a file of their own (`ui/md5.js`, used by the Library, tagging and the chat), so reading a PDF's text (`ui/aicontent.js`) no longer saves the library. The job must keep its index entries in files of its own too.
- [x] One page sends `search.setEntries`: Local PDF's background page, asked by the others after each save (`{ type: "publish" }`). Index entries join the list there (`publish` in `ui/background.js`).
- [x] **Stop on a connection error.** No connection is a "run" error now (`reachScope` in Kolly's `ui/providers.js`). A request that timed out, was cut off or was too large stays an "item" error: it can be that one PDF.
- [x] **Retry ChatGPT** when it's busy or rate-limited: twice, after 10 and 20 seconds (`chatgptRetries`).
- [x] **Right page numbers.** Each page image is labelled with its page number: a `label` on the image part instead of a `{ text }` part, which an older Kolly would refuse. The kept text notes which pages are certain (`sure` in `ui/pdftext.js`): never those written out along with a PDF file, nor text the AI read before this. Index entries made from other pages don't link to a page.
- [x] Tagging with the network off stops the run at once. Checked by David 2026-12-31.
- [ ] Try in the running app: tag a scanned PDF with Hybrid; change a PDF's name and find it in search.

### PDF index (Local PDF's)

Called "cards" until 2026-12-31. A card is now only what the chat shows under an answer.

Lightweight entries that live only in the background: not in the Catalog, the Homebrew or the Library list. They are found in normal search and by AI search.

Status: built 2026-12-31, except the index job and the Metadata filter (step 5). Tests pass; not tried with a real AI yet. In Local PDF's: `ui/pdfindex.js` (what an entry is, the prompt), `ui/makeindex.js` (making them), `ui/background.js` (search). In Kolly: `ui/vocabulary.js`, and `pdfCards` in `ui/chat.js`.

- [x] Kolly's chat shows a card under an answer for every PDF it references (asked by David 2026-12-31): the creature, NPC, location or item when the PDF is indexed, else the page or the PDF itself.
- [ ] Try in the running app: index a few PDFs with **Fill in**, also a scan, and note the entries, AI requests and time each PDF's line shows. Then find an index entry in search, and ask Kolly about something in those PDFs.

- [x] Entry: `{ name, kind (creature | npc | location | item | other), page, summary (one line), keywords }`, kept per PDF with its extracted text (section 2), keyed by the file's MD5.
- [x] First read the pages tagging left out: `readPages` and `readText` in Local PDF's `ui/aicontent.js` stop at `MAX_TEXT_CHARS`, so they need a way to read every page.
- [x] Made from the extracted text (section 2), in chunks of N pages per request, asking for JSON. Only while AI search is on. A PDF tagged before gets index entries from its kept text, without reading it again.
- [x] Each index entry is a `search.setEntries` entry of Local PDF's: `name`; `summary` the line plus "Book, p. 42"; `keywords`; `state` opening the reader at that page (`{ pdf, page }`, which the reader must accept). It's sent with the PDF entries, in one list. Check the 50,000-entry limit (PDFs plus index entries); past it, keep the PDFs and leave out index entries (from the oldest books?).
- [x] The PDF's own entry also gets `keywords` (from the same run).
- [x] The preview page (`ui/preview.js`) shows an index entry: the book, the page, the line, and Open at the page.
- [ ] (2 is built, 1 not yet) The DM never writes or edits index entries. The AI makes them when the DM starts it, in one of two ways (decided 2026-12-23, replacing "automatic"):
  1. **AI search index** job: a button next to the AI search switch in Settings → Integrations → Kolly AI. It indexes every PDF without index entries. It's shown only while AI search is on and Local PDF's is installed (Kolly asks it). It shows progress ("12 of 340 PDFs") and has Stop.
  2. **AI search index** in the Kolly AI window's **Fill in** (`FILL` in `ui/aidialog.js`, next to Tags, Name, Short and Long description). It's shown only while AI search is on. It makes index entries for the run's PDFs, which lets the DM index a few PDFs at a time. A PDF that already has index entries counts as done for it (`wanted` in `ui/ai.js`). Remembered with the window's other choices.
  - New or changed PDFs aren't indexed on their own. They show up in the Metadata filter (below) as not indexed.
  - The job keeps running when Settings closes (a Settings panel's work stops then). So the job runs in a Local PDF's background page (manifest `background`), and Kolly's button asks it: `addons.request("local-pdfs", { type: "index" | "indexStatus" | "stopIndex" })`. Kolly needs the permission `addons:local-pdfs` and `local-pdfs` in its own `KNOWN`. The window's run (2) runs where the window does.
  - Without Local PDF's, Kolly shows no index button (it knows nothing about PDFs). AI search still works over rules and homebrew.
  - Use the kept text (section 2). Pages with no kept text are read first: the text layer, else page images (the PDF step gives at most the first 20 pages).
  - One PDF after the other. A "run" error (daily limit, signed out) stops the job with its message. An "item" error skips that PDF, which stays not indexed.
- [ ] **Metadata** filter in the Library's side column: rename "Filter by description" (`library.html`, `data-section="description"`) to **Metadata**, and add a yes/no **Kolly AI search index** (`data-filter`, as `short` and `long` in `ui/filters.js`) next to Short description and Description. It's shown only while Kolly is ready and AI search is on. Update `filters.test.js`.
- [x] Trashed or missing PDFs: their index entries leave search with them.

### Not doing

- Embeddings, a vector store, a local model.
- Search keywords for rules, homebrew or other pack entries: step 1's keywords find them through their own text.
- Index entries in the Catalog or as homebrew.
- Automatic indexing: indexing is always started by the DM (the job or the Fill in option), never on its own, not even for new or changed PDFs.

## 4. Rewrite (idea 2026-12-27, wanted by David 2026-12-30)

Every rich text field in Koldron gets a **Rewrite** option: the DM selects text and Kolly rewrites it ("make this more ominous", "shorter"). Spelling and grammar checking is not part of this: that's a separate addon on Koldron's roadmap.

- [ ] In all rich text fields: encounter notes, homebrew entries and chapters, session scenes, locations and NPCs. They share `RichText.svelte`, so one hook there reaches them all.
- [ ] Works whatever the two switches of section 5 say (decided 2026-12-30; before, only with the guardrails off). It rewords the text that's there and adds no new facts, characters or events.
- [ ] Work out where the DM asks (the editor or the chat) and which rewrites are offered.
- [ ] The DM sees the new text before it replaces the old, and can undo it.
- [ ] Core hook: an addon reads the selected text in Koldron's editor (`RichText.svelte`) and puts text back in its place.

## 5. Blocker and creativity guardrails (decided by David 2026-12-27, two switches since 2026-12-30)

Two separate switches in Settings:

1. **Blocker**: a hard block. While it's on, Kolly can't generate anything in the app: no monsters, entries, homebrew, characters, NPCs, locations, sessions or encounters. Only rewriting text (section 4) still works. Koldron itself enforces this, not only Kolly.
2. **Guardrails**: what Kolly may make up. While it's on, Kolly doesn't invent sessions or content out of thin air, in the chat or in what it writes. It finds, explains, summarises and rewrites what exists. This one works through Kolly's prompts.

With the blocker off and the guardrails on, Kolly may still write, but only from what the DM gives it or what already exists (assumed: for example, the DM's own notes turned into a session). With both off, it may also invent.

Today Kolly can't create anything: it has no write permission. **Build the blocker before Kolly gets its first one.**

### The blocker: Koldron (core hook; follow the addon-development skill)

- [ ] The switch belongs to the core: kept in Koldron's own settings, not in Kolly's storage, and drawn by the app. No addon call changes it, so Kolly can't switch it off. A missing or unreadable value counts as on.
- [ ] The core knows which addons are AI, from a field in the manifest (e.g. `ai: true`), so it isn't tied to the id `kolly-ai`.
- [ ] While it's on, Rust refuses every call from an AI addon that creates or changes the DM's content, whatever its permissions: today `homebrew.*`, `characters.save`, `characters.setPicture`, `world.setPicture`, `packs.install`, `packs.remove` and `packs.putImages`, and every such call added later. One check in one place, on each call, so switching takes effect at once.
- [ ] A new write call must be refused by default: a test fails when a call isn't marked as reading or writing.
- [ ] Tests: on refuses each write call, off allows it with the right permission, a missing setting counts as on, an addon can't change the switch.
- [ ] While it's off, a write call still needs its permission. Calls to create sessions, encounters, NPCs and locations don't exist yet; each needs its own core hook (section 7).
- [ ] Rewrite stays possible while it's on: the DM accepts the new text in the editor, and the app puts it there. That hook only replaces the selected text and can't create anything.
- [ ] Document it in `addons/addons.md` and `docs/SPEC.md`.

### The guardrails: Kolly

- [ ] The second switch, and follow it in every prompt that writes text, the chat's (`ui/chat.js`) first: while it's on, Kolly doesn't invent monsters, NPCs, plots, scenes or read-aloud text, also not as text in the chat. It says why, and offers what exists in the Library instead.
- [ ] Read the blocker too (needs a way to ask the core). While it's on, hide everything that creates (section 7, and session drafts in `PLAN.md`, step 3). Rewrite stays.
- [ ] Other addons: `ask` lets an addon get text from Kolly and save it with its own permissions (Local PDF's has `homebrew`). While either switch is on, Kolly answers only requests that aren't creative, such as tagging PDFs and reading their text.

### Limits

- The blocker can stop saving, not what the AI writes. Creative text in the chat is held back only by the prompt, which an AI can get wrong, and the DM can always copy text by hand.
- The core can't tell that text another addon saves came from Kolly. That rests on Kolly's check of `ask`.

### To decide

- [ ] Where the switches are: Settings → Integrations → Kolly AI, drawn by the app, or a section of the core.
- [ ] The defaults: the single switch was on by default, so both are assumed on.
- [ ] PDF tagging also writes names and descriptions for the DM's PDFs. Assumed allowed: it describes what exists.

## 6. Know the open page (wanted by David 2026-12-30)

Kolly knows which page the DM is on and has all of that page's content, so "this monster" or "make this scene shorter" needs no explanation.

- [ ] Core hook: an addon asks what is open: the kind of page, the campaign, the item's id and name, and its content. Needs its own permission.
- [ ] Every page: rules chapters, Catalog entries, homebrew, characters, encounters (Prepare and Run), sessions, NPCs, locations, campaign Home, and addon pages (a PDF in Local PDF's, a LegendKeeper page).
- [ ] The content as it is on the screen, edits not saved yet included.
- [ ] The chat gets it with each question, for the page open at that moment.
- [ ] Decide: how this goes with the chat's sources (`ui/sources.js`), where campaign data is off at first. The open page can hold a DM's secrets, and it goes to the AI service.
- [ ] Decide: what to send when a page is too long for a prompt.

## 7. Write in the app (wanted by David 2026-12-30)

Kolly gets full write abilities: it creates monsters and other homebrew, sessions, encounters, NPCs, locations, characters and so on. **Build the blocker (section 5) first.**

- [ ] Core hooks to create sessions, encounters, NPCs and locations: they don't exist yet. Homebrew (`homebrew.*`) and characters (`characters.save`) have calls already, but `homebrew.openDraft` works only from an addon's `library` page, not from the chat.
- [ ] Each kind has its own permission, and Rust validates everything before it's saved, as for the DM's own edits.
- [ ] The chat can create each kind, and its answer links to what it made (NPCs and locations have no address yet, see section 3).
- [ ] An encounter uses monsters that exist in the Catalog or homebrew.
- [ ] Decide: does the DM see a draft and confirm before it's saved, or does Kolly save at once?
- [ ] Decide: may Kolly also change or delete what exists, or only create?
