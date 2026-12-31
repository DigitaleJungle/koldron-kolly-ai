// The chat in the popup under Koldron's global search, where the questions are typed. The app keeps this page loaded
// after the first one, so the conversation stays until New chat or the app closes; with Remember chats on it's also kept
// (chats.js). Its AI requests go through Kolly's background page.
import { converse, pdfCards, placeOf, THINKING } from "./chat.js";
import { deleteChat, listChats, readChats, saveChat } from "./chats.js";
import { askKolly, call, onContext, onSettingsChanged } from "./koldron.js";
import { render } from "./markdown.js";
import { MAX_QUESTION } from "./search.js";
import { available, loadSources, partsInside, saveSources, sourcesFor } from "./sources.js";
import { addVersion, showVersion, versionsOf } from "./versions.js";

const $ = (id) => document.getElementById(id);

let context = { campaign: null, packsOff: [] };
/** `{ from: "dm" | "kolly", text }`, oldest first: only questions that were answered. Questions can have `versions`
 *  (versions.js). */
let history = [];
/** What was found in this chat that opens, by ref: what its links open. */
let refs = new Map();
/** The question being answered (`{ text, at }`, `at` the place in `history` of the question it's a new version of, or
 *  null), or null; another one, or null, means the old one is stopped. */
let current = null;
/** The last question when it was stopped or went wrong (`{ text, at }`), else null. */
let failed = null;
/** The last question that came from the global search. */
let asked = 0;
/** Remember chats is on (a declared setting, also in Settings → Integrations); and the name this chat is kept under, once it is. */
let remember = false;
let chatId = null;

const linkOf = (href) => {
  const hit = placeOf(refs, href);
  return hit ? () => call("ui.openEntry", hit).catch(showError) : null;
};

/** An answer as elements, with a card under it for each PDF, page or index entry of a PDF it links; pressing one opens it. */
function answerNodes(text) {
  const hrefs = [];
  const nodes = render(text, (href) => (hrefs.push(href), linkOf(href)));
  const cards = pdfCards(refs, hrefs);
  if (!cards.length) return nodes;
  const list = Object.assign(document.createElement("ul"), { className: "pdf-cards", ariaLabel: "From your PDFs" });
  for (const { title, about, summary, hit } of cards) {
    const span = (className, textContent) => Object.assign(document.createElement("span"), { className, textContent });
    const button = Object.assign(document.createElement("button"), { type: "button", onclick: () => call("ui.openEntry", hit).catch(showError) });
    button.append(span("title", title), span("muted", about.join(" · ")), ...(summary ? [span("summary", summary)] : []));
    const item = document.createElement("li");
    item.append(button);
    list.append(item);
  }
  return [...nodes, list];
}

/** The popup is as high as the conversation; Koldron keeps it inside the window, and #messages then scrolls. Said at
 *  every change: the webview may hold a ResizeObserver back while the popup is closed. */
const fit = () => call("ui.setHeight", $("header").offsetHeight + document.querySelector("body > div:not([hidden])").firstElementChild.offsetHeight).catch(() => {});

function showError(e) {
  $("error").textContent = e ? String(e.message ?? e) : "";
  $("error").hidden = !e;
  fit();
}

/** What's shown after THINKING while the AI is asked, a few seconds each, in a new order every time. */
const THOUGHTS = [
  "stirring the cauldron",
  "weighing the options",
  "pondering",
  "consulting the stars",
  "lighting another candle",
  "brewing an answer",
  "dusting off old scrolls",
  "rolling for insight",
  "sharpening the quill",
  "reading the tea leaves",
  "asking the familiar",
  "adding a pinch of magic",
  "gazing into the crystal ball",
  "untangling the threads",
  "following a hunch",
  "deciphering the runes",
  "connecting the dots",
  "waiting for it to bubble",
  "scratching some notes",
  "mixing the ingredients",
  "chasing a stray thought",
  "muttering an incantation",
  "letting it simmer",
].map((thought) => `Kolly is ${thought}…`);
const THOUGHT_MS = 4000; // as long as chat.css's `appear`
/** What Kolly is doing, as last reported; and the timer that shows its text again, or the next one. */
let doing = "";
let turning = 0;

const shuffled = (list) => list.map((item) => [Math.random(), item]).sort(([a], [b]) => a - b).map(([, item]) => item);

function showStep(step) {
  if (step === doing) return;
  doing = step;
  clearInterval(turning);
  $("said").textContent = step; // read out once, not at every change
  const texts = step === THINKING ? [THINKING, ...shuffled(THOUGHTS)] : [step];
  let i = 0;
  // A new element each time, so it appears again.
  const appear = () => $("step").replaceChildren(...(step ? [Object.assign(document.createElement("span"), { textContent: texts[i++ % texts.length] })] : []));
  appear();
  if (current) turning = setInterval(appear, THOUGHT_MS);
}

function update(step = "") {
  const focused = document.activeElement;
  showStep(step);
  $("step").classList.toggle("working", !!current);
  $("classic").hidden = !current && !failed;
  $("stop").hidden = !current;
  $("retry").hidden = !failed;
  $("list").classList.toggle("busy", !!current);
  $("new").hidden = !$("list").childElementCount;
  $("history").hidden = !remember;
  fit();
  if (focused?.hidden) (current ? $("stop") : failed ? $("retry") : $("messages")).focus(); // the button pressed is gone
}

/** The newest message is on top, right under the search bar: an answer above its question. */
function add(from, nodes) {
  const node = document.createElement("div");
  node.className = `message ${from}`;
  node.append(...nodes);
  $("list").prepend(node);
  $("messages").scrollTop = 0;
  return node;
}

function toolButton(icon, label, onclick) {
  const button = Object.assign(document.createElement("button"), { type: "button", className: "btn btn-small btn-icon", title: label, onclick });
  button.setAttribute("aria-label", label);
  button.append($(icon).content.cloneNode(true));
  return button;
}

/** A question with its buttons: edit, ask again, and the arrows between its versions. `i`: its place in `history`, or
 *  where it goes once it's answered; `versions`: `{ at, count }`. */
function addQuestion(text, i, { at, count }) {
  const bubble = Object.assign(document.createElement("div"), { className: "bubble", textContent: text });
  const tools = Object.assign(document.createElement("div"), { className: "tools" });
  const node = add("dm", [bubble, tools]);
  const again = (question) => {
    void send(question, i < history.length ? i : null);
    $("messages").focus();
  };
  const go = (to) => {
    failed = null;
    history = showVersion(history, i, to);
    draw();
    showError(null);
    update();
    keepChat();
    $("messages").focus();
  };
  const edit = toolButton("pencil", "Edit question", () => editQuestion(node, text, again));
  tools.append(edit, toolButton("again", "Ask again", () => again(text)));
  if (count > 1) {
    const back = toolButton("left", "Previous version", () => go(at - 1));
    const on = toolButton("right", "Next version", () => go(at + 1));
    back.disabled = at === 0;
    on.disabled = at === count - 1;
    tools.append(back, Object.assign(document.createElement("span"), { className: "muted", textContent: `${at + 1}/${count}` }), on);
  }
}

/** Makes a question's balloon a field; Enter or Send asks it, Escape or Cancel leaves it as it was. */
function editQuestion(node, text, again) {
  const before = [...node.childNodes];
  const field = Object.assign(document.createElement("textarea"), { value: text, maxLength: MAX_QUESTION, rows: 2 });
  field.setAttribute("aria-label", "Question");
  const cancel = Object.assign(document.createElement("button"), { type: "button", className: "btn btn-small", textContent: "Cancel" });
  const ask = Object.assign(document.createElement("button"), { type: "button", className: "btn btn-small btn-primary", textContent: "Send" });
  const buttons = Object.assign(document.createElement("div"), { className: "actions" });
  buttons.append(cancel, ask);
  cancel.onclick = () => {
    node.classList.remove("editing");
    node.replaceChildren(...before);
    node.querySelector(".tools button").focus();
    fit();
  };
  ask.onclick = () => field.value.trim() && again(field.value.trim());
  field.oninput = () => (ask.disabled = !field.value.trim());
  node.onkeydown = (e) => {
    if (!node.classList.contains("editing")) return;
    if (e.key === "Escape") {
      e.stopPropagation(); // else the popup closes
      cancel.click();
    } else if (e.key === "Enter" && !e.shiftKey && !e.isComposing && e.target === field) {
      e.preventDefault();
      ask.click();
    }
  };
  node.classList.add("editing");
  node.replaceChildren(field, buttons);
  field.focus();
  fit();
}

/** Draws the conversation afresh, up to the message at `end`. */
function draw(end = history.length) {
  $("list").replaceChildren();
  history.slice(0, end).forEach(({ from, text }, i) => (from === "dm" ? addQuestion(text, i, versionsOf(history, i)) : add(from, answerNodes(text))));
}

async function ask(prompt) {
  const { text, error } = await askKolly({ type: "ask", prompt });
  if (error) throw new Error(error.message);
  return text;
}

/** A dot on Kolly's button when the popup is closed by now. */
const tellReady = () => call("ui.setBadge").catch(() => {});

/** The question being answered stays unanswered, to try again. */
function giveUp(step) {
  [failed, current] = [current, null];
  update(step);
}

/** Asks a question: a new one, or a new version of the one at `at` in `history`, which stays until this one's answered. */
async function send(text, at = null) {
  // A new question goes first: the one being answered, or left without an answer, makes way.
  failed = null;
  const mine = (current = { text, at });
  const place = at ?? history.length;
  const { count } = versionsOf(history, place);
  draw(place);
  addQuestion(text, place, at === null ? { at: 0, count: 1 } : { at: count, count: count + 1 });
  show("messages");
  const chat = { history: history.slice(0, place), question: text, campaign: context.campaign, packsOff: context.packsOff, refs };
  showError(null);
  update(THINKING);
  try {
    Object.assign(chat, await sourcesFor({ campaign: chat.campaign, library: await inLibrary() }, call));
    if (current !== mine) return;
    const answer = await converse(chat, { ask, call, report: (step) => current === mine && update(step), stopped: () => current !== mine });
    if (answer === null) return;
    const said = [{ from: "dm", text }, { from: "kolly", text: answer }];
    history = at === null ? [...history, ...said] : addVersion(history, at, said);
    current = null;
    add("kolly", answerNodes(answer));
    update();
    tellReady();
    keepChat();
  } catch (e) {
    if (current !== mine) return;
    giveUp();
    showError(e);
    tellReady();
  }
}

/** Shows one of the page's parts under the top bar: `messages`, `sources` (the settings) or `chats`. */
function show(part) {
  for (const id of ["messages", "sources", "chats"]) $(id).hidden = id !== part;
  for (const id of ["settings", "history"]) $(id).setAttribute("aria-expanded", String($(id).getAttribute("aria-controls") === part));
  fit();
}

/** Takes the place of the chat shown; a question still being answered is dropped. */
function replaceChat(chat) {
  [current, failed, chatId, history, refs] = [null, null, chat?.id ?? null, chat?.history ?? [], new Map(chat?.refs)];
  draw();
  showError(null);
  show("messages");
  update();
}

// --- Previous chats -------------------------------------------------------------------------------------------------------

function keepChat() {
  if (!remember || !history.length) return;
  chatId ??= Date.now();
  saveChat(call, { id: chatId, history, refs }).catch(showError);
}

/** A chat's delete button: the first press asks, the second deletes; leaving it takes the question back. */
function deleteButton(chat) {
  const button = Object.assign(document.createElement("button"), { type: "button" });
  const reset = () => {
    button.className = "btn btn-small btn-icon";
    button.replaceChildren($("trash").content.cloneNode(true));
    button.title = "Delete";
    button.setAttribute("aria-label", `Delete ${chat.history[0].text.slice(0, 100)}`);
  };
  reset();
  button.onblur = reset;
  button.onclick = async () => {
    if (button.classList.contains("btn-icon")) {
      button.className = "btn btn-small btn-danger";
      button.textContent = "Delete?";
      button.removeAttribute("title");
      button.removeAttribute("aria-label");
      return;
    }
    try {
      await deleteChat(call, chat.id);
      if (chat.id === chatId) replaceChat(null); // else its next answer would keep it again
      button.closest("li").remove();
      if (!$("previous").childElementCount) await openChats();
      show("chats");
      $("history").focus();
    } catch (e) {
      showError(e);
    }
  };
  return button;
}

/** The files of the chats not listed yet, the last used first. */
let unread = [];
const PAGE = 10;

/** Reads the next chats, and gives their rows. */
async function nextChats() {
  const when = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
  const chats = await readChats(call, unread.splice(0, PAGE));
  $("more").hidden = !unread.length;
  return chats.map((chat) => {
    const button = Object.assign(document.createElement("button"), { type: "button", className: "chat" });
    const title = Object.assign(document.createElement("span"), { className: "title", textContent: chat.history[0].text });
    button.append(title, Object.assign(document.createElement("span"), { className: "muted", textContent: when.format(chat.at) }));
    button.onclick = () => {
      replaceChat(chat);
      $("messages").focus();
    };
    const row = document.createElement("li");
    row.append(button, deleteButton(chat));
    return row;
  });
}

async function openChats() {
  unread = await listChats(call);
  const rows = await nextChats();
  if (!rows.length && !unread.length) {
    rows.push(document.createElement("li"));
    rows[0].append(Object.assign(document.createElement("p"), { className: "muted", textContent: "No chats yet" }));
  }
  $("previous").replaceChildren(...rows);
  show("chats");
}

$("more").onclick = async () => {
  try {
    const rows = await nextChats();
    $("previous").append(...rows);
    rows[0]?.querySelector("button").focus();
    fit();
  } catch (e) {
    showError(e);
  }
};

$("history").onclick = () => ($("chats").hidden ? openChats().catch(showError) : show("messages"));

// --- Settings: what Kolly looks in, and whether chats are kept --------------------------------------------------------------

const PART_LABELS = { sessions: "Sessions", characters: "Characters", encounters: "Encounters", world: "NPCs & Locations", legendkeeper: "LegendKeeper" };

/** The app-wide Library is shown: it has sources of its own. */
const inLibrary = async () => (await askKolly({ type: "screen" })) === "/library";

/** A card of the app's Settings with one row (`tag`) per `[name, control]`; `title` (optional) goes over it. */
function card(title, tag, rows) {
  const box = Object.assign(document.createElement("div"), { className: "settings-card" });
  for (const [text, control] of rows) {
    const row = Object.assign(document.createElement(tag), { className: "settings-row" });
    row.append(Object.assign(document.createElement("span"), { className: "settings-name", textContent: text }), control);
    box.append(row);
  }
  if (!title) return box;
  const section = Object.assign(document.createElement("section"), { className: "settings-section" });
  section.append(Object.assign(document.createElement("h3"), { textContent: title }), box);
  return section;
}

/** The app's segmented control, but each button (`[label, on, change(on)]`) goes on and off by itself. */
function toggles(label, options) {
  const group = Object.assign(document.createElement("div"), { className: "segmented", ariaLabel: label });
  group.setAttribute("role", "group");
  for (const [text, on, change] of options) {
    const button = Object.assign(document.createElement("button"), { type: "button", textContent: text, ariaChecked: String(on) });
    button.setAttribute("role", "checkbox");
    button.onclick = () => {
      const next = button.ariaChecked !== "true";
      button.ariaChecked = String(next);
      change(next);
    };
    group.append(button);
  }
  return group;
}

function rememberSwitch() {
  const kept = Object.assign(document.createElement("input"), { type: "checkbox", checked: remember });
  kept.setAttribute("role", "switch");
  kept.onchange = () => {
    remember = kept.checked;
    update(doing);
    keepChat();
    call("settings.set", { remember }).then(() => showError(null), showError);
  };
  return kept;
}

/** Where the settings are for: the open campaign's id, "library", or "" on the other screens. */
const placeNow = async () => context.campaign ?? ((await inLibrary()) ? "library" : "");
/** Where those shown are for. */
let shownFor = null;

async function openSources() {
  const place = await placeNow();
  const library = place === "library";
  const campaign = library ? null : place;
  const [chosen, there] = await Promise.all([loadSources(call), available({ campaign, library }, call)]);
  shownFor = place;
  const keep = () => saveSources(call, chosen).then(() => showError(null), showError);
  const option = (of, label, id) => [label, of[id], (on) => ((of[id] = on), keep())];
  /** A campaign's parts; what's picked goes in `of[id]`. */
  const partToggles = (label, parts, of, id, picks) => {
    const picked = new Set(picks);
    const change = (part) => (on) => {
      picked[on ? "add" : "delete"](part);
      of[id] = [...picked];
      keep();
    };
    return toggles(label, parts.map((part) => [PART_LABELS[part], picked.has(part), change(part)]));
  };
  if (campaign) {
    const sources = partToggles("Sources", there.parts, chosen.inside, campaign, partsInside(chosen, campaign));
    $("choices").replaceChildren(card(null, "div", [["Sources", sources]]));
  } else if (library) {
    const of = chosen.library;
    const sources = [option(of, "Catalog & Rules", "rules"), option(of, "Homebrew", "homebrew")];
    if (there.pdfs) sources.push(option(of, "Local", "pdfs"));
    if (there.selected) sources.push(option(of, "Include selected/active PDF's", "selected"));
    $("choices").replaceChildren(card(null, "div", [["Sources", toggles("Sources", sources)]]));
  } else {
    const sources = [option(chosen, "Rules", "rules")];
    if (there.pdfs) sources.push(option(chosen, "Local library", "pdfs"));
    const campaigns = there.campaigns.map(({ id, name, parts }) => [name, partToggles(name, parts, chosen.campaigns, id, chosen.campaigns[id])]);
    $("choices").replaceChildren(
      card(null, "div", [["Sources", toggles("Sources", sources)]]),
      ...(campaigns.length ? [card("Campaigns", "div", campaigns)] : []),
      card("Chat", "label", [["Remember chats", rememberSwitch()]]),
    );
  }
  show("sources");
}

// The page isn't told when another screen is shown, and stays loaded: settings left open there become that screen's.
setInterval(async () => {
  if ($("sources").hidden) return;
  const place = await placeNow().catch(() => shownFor);
  if (place !== shownFor && !$("sources").hidden) openSources().catch(showError);
}, 1000);

$("settings").onclick = () => ($("sources").hidden ? openSources().catch(showError) : show("messages"));

// The app's own search for the same question; this page stays loaded, so Kolly goes on.
$("classic").onclick = () => call("ui.openSearch", (current ?? failed).text.slice(0, 2000)).catch(showError);
$("stop").onclick = () => giveUp("Stopped.");
$("retry").onclick = () => void send(failed.text, failed.at);
$("new").onclick = () => {
  replaceChat(null);
  call("ui.close").catch(showError);
};
addEventListener("keydown", (e) => {
  if (e.key === "Escape") call("ui.close").catch(showError);
});

onContext((next) => {
  context = next;
  if (next.theme) document.documentElement.dataset.theme = next.theme;
  update(doing);
  if (!next.ask || next.ask.id === asked) return;
  asked = next.ask.id;
  void send(next.ask.text.slice(0, MAX_QUESTION));
});

// Another width wraps the text differently.
const size = new ResizeObserver(fit);
size.observe($("list"));
size.observe($("choices"));
size.observe($("kept"));
size.observe($("header"));

// Arrow down in the search bar gives this frame the focus.
const focusMessages = () => document.activeElement === document.body && $("messages").focus();
addEventListener("focus", focusMessages);
if (document.hasFocus()) focusMessages();

async function readRemember() {
  remember = (await call("settings.get")).remember;
  update(doing);
}

onSettingsChanged(async (ids) => {
  if (!ids.includes("remember")) return;
  try {
    await readRemember();
    keepChat();
    if (!remember && !$("chats").hidden) show("messages");
    if (!$("sources").hidden) await openSources(); // its switch
  } catch (e) {
    showError(e);
  }
});

readRemember().catch(showError);
