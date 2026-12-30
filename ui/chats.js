// Previous chats, kept while Remember chats is on: each in a file of its own, `chat-<id>.json`:
// `{ id, at, history, refs }`, `at` the time of its last answer, `refs` what its answers link to.
const NAME = /^chat-\d+\.json$/;

export function saveChat(call, { id, history, refs }) {
  const said = JSON.stringify(history); // the versions that aren't shown too; a link may lack its koldron: (placeOf)
  const linked = [...refs].filter(([ref]) => said.includes(ref));
  const chat = { id, at: Date.now(), history, refs: linked };
  return call("storage.putFile", `chat-${id}.json`, new TextEncoder().encode(JSON.stringify(chat)).buffer);
}

export const deleteChat = (call, id) => call("storage.deleteFile", `chat-${id}.json`);

/** The names of the kept chats' files, the last used first. */
export async function listChats(call) {
  const files = (await call("storage.listFiles")).filter((f) => NAME.test(f.name));
  return files.sort((a, b) => b.modified - a.modified).map((f) => f.name);
}

/** The chats in these files; a damaged or deleted one is left out. */
export async function readChats(call, names) {
  const chats = await Promise.all(
    names.map(async (name) => {
      const bytes = await call("storage.getFile", name);
      try {
        const chat = JSON.parse(new TextDecoder().decode(bytes));
        return chat.history.length && Array.isArray(chat.refs) ? chat : null;
      } catch {
        return null;
      }
    }),
  );
  return chats.filter(Boolean);
}
