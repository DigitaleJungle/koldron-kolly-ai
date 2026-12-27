// The chat in Koldron's side panel. The app keeps this page loaded once it was opened, so the conversation stays until
// New chat or the app closes. Its AI requests go through Kolly's background page.
import { converse } from "./chat.js";
import { askKolly, call, onContext } from "./koldron.js";
import { render } from "./markdown.js";
import { MAX_QUESTION } from "./search.js";

const $ = (id) => document.getElementById(id);

let context = { campaign: null, packsOff: [] };
/** `{ from: "dm" | "kolly", text }`, oldest first: only questions that were answered. */
let history = [];
/** The Library entries found in this chat, by ref: what its links open. */
let refs = new Map();
/** The question being answered (`{ text, node }`), or null; another one, or null, means the old one is stopped. */
let current = null;
/** The last question that came from the global search. */
let asked = 0;

const linkOf = (href) => {
  const hit = refs.get(href.replace(/^koldron:/, ""));
  return hit ? () => call("ui.openEntry", hit).catch(showError) : null;
};

function showError(e) {
  $("error").textContent = e ? String(e.message ?? e) : "";
  $("error").hidden = !e;
}

function update(step = "") {
  $("step").textContent = step;
  $("send").hidden = !!current;
  $("stop").hidden = !current;
  $("new").hidden = !current && !history.length;
}

function add(from, nodes) {
  const node = document.createElement("div");
  node.className = `message ${from}`;
  node.append(...nodes);
  $("messages").append(node);
  // Its start, so a long answer is read from the top.
  node.scrollIntoView({ block: from === "dm" ? "end" : "start" });
  return node;
}

async function ask(prompt) {
  const { text, error } = await askKolly({ type: "ask", prompt });
  if (error) throw new Error(error.message);
  return text;
}

/** Takes the question being answered back: out of the conversation, into the field unless the DM is typing. */
function takeBack() {
  if (!current) return;
  current.node.remove();
  if (!$("question").value.trim()) $("question").value = current.text;
  current = null;
  update();
}

async function send(text) {
  const mine = (current = { text, node: add("dm", [text]) });
  const chat = { history: [...history], question: text, campaign: context.campaign, packsOff: context.packsOff, refs };
  showError(null);
  update();
  try {
    const answer = await converse(chat, { ask, call, report: (step) => current === mine && update(step), stopped: () => current !== mine });
    if (answer === null) return;
    history.push({ from: "dm", text }, { from: "kolly", text: answer });
    current = null;
    add("kolly", render(answer, linkOf));
    update();
  } catch (e) {
    if (current !== mine) return;
    takeBack();
    showError(e);
  }
}

$("question").maxLength = MAX_QUESTION;
$("form").onsubmit = (e) => {
  e.preventDefault();
  const text = $("question").value.trim();
  if (!text || current) return;
  $("question").value = "";
  void send(text);
};
$("question").onkeydown = (e) => {
  if (e.key !== "Enter" || e.shiftKey || e.isComposing) return;
  e.preventDefault();
  $("form").requestSubmit();
};
$("stop").onclick = () => {
  takeBack();
  $("question").focus();
};
$("new").onclick = () => {
  current = null;
  [history, refs] = [[], new Map()];
  $("messages").replaceChildren();
  showError(null);
  update();
  $("question").focus();
};

onContext((next) => {
  context = next;
  if (next.theme) document.documentElement.dataset.theme = next.theme;
  if (!next.ask || next.ask.id === asked) return;
  asked = next.ask.id;
  // A new question from the global search goes first; the one being answered makes way.
  current?.node.remove();
  void send(next.ask.text.slice(0, MAX_QUESTION));
});

// The app gives this frame the focus when the panel opens.
const focusField = () => document.activeElement === document.body && $("question").focus();
addEventListener("focus", focusField);
if (document.hasFocus()) focusField();
