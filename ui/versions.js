// Versions of a question: asked again or edited, each keeps its own answer and what was said after it. The conversation
// stays the list of what's shown; its question holds the others: `versions: { at, tails }`, `at` the one shown (null in
// `tails`), each other tail the messages from that version's question on (which can have versions further down too).

/** `{ at, count }` of the question at `i`; 0 and 1 for one asked once. */
export const versionsOf = (history, i) => ({ at: history[i]?.versions?.at ?? 0, count: history[i]?.versions?.tails.length ?? 1 });

/** Every version of the question at `i` as a tail, the one shown included. */
function tailsOf(history, i) {
  const { versions = { at: 0, tails: [null] }, ...question } = history[i];
  return versions.tails.map((tail, n) => (n === versions.at ? [question, ...history.slice(i + 1)] : tail));
}

function showing(history, i, tails, at) {
  const [question, ...rest] = tails[at];
  return [...history.slice(0, i), { ...question, versions: { at, tails: tails.map((tail, n) => (n === at ? null : tail)) } }, ...rest];
}

/** The conversation with `messages` (a question and its answer) as the newest version of the question at `i`, shown. */
export function addVersion(history, i, messages) {
  const tails = tailsOf(history, i);
  return showing(history, i, [...tails, messages], tails.length);
}

/** The conversation with version `at` of the question at `i` shown. */
export const showVersion = (history, i, at) => showing(history, i, tailsOf(history, i), at);
