# Kolly: TODO

Changes decided on 2026-12-22. They touch the Local PDF's addon (methods, extraction) and Kolly (search, answers).

## 1. Local PDF methods: four instead of five (Local PDF's)

Status: built 2026-12-26 (Local PDF's `ai.js`, `aicontent.js`, `aidialog.js`, `settings.js`; Kolly `providers.js` takes `detail: "high"` on an image part). Tests pass. Committed 2026-12-26.

- [ ] Try in the running app: a PDF with text, a scanned PDF (the image step, and what it costs), a PDF over 30 MB.

Differences from the plan below: Hybrid's image step stops once it has 100,000 characters of text, the most a prompt takes (a `shortcut:` until section 2 keeps the text). The card doesn't show which step gave the result.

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
- [ ] Keep the joined text (see 2), so a retry or a later run doesn't OCR the same PDF again. Moved to section 2.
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

- [ ] Keep each PDF's text per page in `storage.*File`, keyed by `folders.hash` (MD5), so text and OCR results are made once per file.
- [ ] Keep OCR results (pages read by the AI because they had no text layer) in the same place.
- [ ] Reuse it in Text only and Hybrid, and later for search (3).
- [ ] Then Hybrid's image step reads every page: remove its `shortcut:` that stops at `MAX_TEXT_CHARS` (`readPages` in Local PDF's `ui/aicontent.js`).

## 3. AI search (decided 2026-12-23)

The DM describes a scene or asks a question ("a monster that fits this scene"), and Kolly answers from the rules, homebrew and the DM's PDFs. No embeddings: the AI writes search keywords ahead of time (for PDF cards) and at search time (for the question), and the core's FTS5 search does the finding.

Flow:
1. **Keywords:** the AI turns the scene and question into search keywords.
2. **Search:** the core search runs them over everything it already finds (rules, homebrew, campaign data, addon entries), including the new `keywords` column.
3. **Pick:** the AI gets the top ~20–30 hits (name, kind, source, summary), picks the best ones and says why, with links that open them.

Steps 1 and 2 use the same short vocabulary (terrain, mood, role in a scene, theme) plus free words, so a card's keywords and a question's keywords meet. Keep it in one place in Kolly, used by both prompts.

### Enabling (Kolly)

- [ ] A switch **AI search** in Settings → Integrations → Kolly AI, off by default. Declared as a field in `addon.json` if the declared settings allow it.
- [ ] Kolly's `status` answer gains `search: true|false`. Local PDF's makes cards only while it's on.
- [ ] Off: no cards are made and no AI search is offered. Cards already made are removed, from search and from Local PDF's storage. Switching back on makes them again. The extracted text (section 2) stays.
- [ ] Privacy: the red (!) note on Gemini's free tier should say that what's sent may be used for training, before cards are made for a library.

### Core hooks (Koldron, approved 2026-12-23; follow the addon-development skill)

- [ ] **A. `keywords` in `search.setEntries`:** an optional entry field, never shown, found with a very low weight. A fourth FTS5 column in `src-tauri/src/commands/search.rs` (`docs` table), with a weight well below body, e.g. `bm25(docs, 10.0, 3.0, 1.0, 0.2)`. Set a limit (e.g. 2,000 characters) and count it in the 50 MB total. Tests: an entry found by a keyword only ranks below one found by its name or body for the same word. Document it in `addons/addons.md` and `docs/SPEC.md`.
- [ ] **B. `search.query`:** an addon runs the global search and gets the hits back: kind, pack, source, id, name, summary or detail, and how to open it. Needs a new permission (e.g. `search:read`). It searches what normal search does, campaign-aware (a campaign id or none). The limit on the number of results is in the call. Tests for the permission check. Same docs.
- [ ] **C. Where the DM asks:** the search screen needs a way into AI search: a core contribution point for an addon, or Kolly's own Library tab or campaign screen with a box. **Open: not decided yet.**
- [ ] Raise Kolly's and Local PDF's `minApp` to the Koldron version with these hooks.

### PDF cards (Local PDF's)

Lightweight entries that live only in the background: not in the Catalog, the Homebrew or the Library list. They are found in normal search and by AI search.

- [ ] Card: `{ name, kind (creature | npc | location | item | other), page, summary (one line), keywords }`, kept per PDF with its extracted text (section 2), keyed by the file's MD5.
- [ ] Made from the extracted text (section 2), in chunks of N pages per request, asking for JSON. Only while AI search is on. A PDF tagged before gets cards from its kept text, without reading it again.
- [ ] Each card is a `search.setEntries` entry of Local PDF's: `name`; `summary` the line plus "Book, p. 42"; `keywords`; `state` opening the reader at that page (`{ pdf, page }`, which the reader must accept). It's sent with the PDF entries, in one list. Check the 50,000-entry limit (PDFs plus cards); past it, keep the PDFs and leave out cards (from the oldest books?).
- [ ] The PDF's own entry also gets `keywords` (from the same run).
- [ ] The preview page (`ui/preview.js`) shows a card: the book, the page, the line, and Open at the page.
- [ ] The DM never writes or edits cards. The AI makes them when the DM starts it, in one of two ways (decided 2026-12-23, replacing "automatic"):
  1. **AI search index** job: a button next to the AI search switch in Settings → Integrations → Kolly AI. It indexes every PDF without cards. It's shown only while AI search is on and Local PDF's is installed (Kolly asks it). It shows progress ("12 of 340 PDFs") and has Stop.
  2. **AI search index** in the Kolly AI window's **Fill in** (`FILL` in `ui/aidialog.js`, next to Tags, Name, Short and Long description). It's shown only while AI search is on. It makes cards for the run's PDFs, which lets the DM index a few PDFs at a time. A PDF that already has cards counts as done for it (`wanted` in `ui/ai.js`). Remembered with the window's other choices.
  - New or changed PDFs aren't indexed on their own. They show up in the Metadata filter (below) as not indexed.
  - The job keeps running when Settings closes (a Settings panel's work stops then). So the job runs in a Local PDF's background page (manifest `background`), and Kolly's button asks it: `addons.request("local-pdfs", { type: "index" | "indexStatus" | "stopIndex" })`. Kolly needs the permission `addons:local-pdfs` and `local-pdfs` in its own `KNOWN`. The window's run (2) runs where the window does.
  - Without Local PDF's, Kolly shows no index button (it knows nothing about PDFs). AI search still works over rules and homebrew.
  - Use the kept text (section 2). A PDF with no kept text is read first, the way Hybrid reads it (text, PDF, page images).
  - One PDF after the other. A "run" error (daily limit, signed out) stops the job with its message. An "item" error skips that PDF, which stays not indexed.
- [ ] **Metadata** filter in the Library's side column: rename "Filter by description" (`library.html`, `data-section="description"`) to **Metadata**, and add a yes/no **Kolly AI search index** (`data-filter`, as `short` and `long` in `ui/filters.js`) next to Short description and Description. It's shown only while Kolly is ready and AI search is on. Update `filters.test.js`.
- [ ] Trashed or missing PDFs: their cards leave search with them.

### Not doing

- Embeddings, a vector store, a local model.
- Search keywords for rules, homebrew or other pack entries: step 1's keywords find them through their own text.
- Cards in the Catalog or as homebrew.
- Automatic indexing: indexing is always started by the DM (the job or the Fill in option), never on its own, not even for new or changed PDFs.
