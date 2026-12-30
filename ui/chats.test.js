import { expect, it, vi } from "vitest";
import { deleteChat, listChats, readChats, saveChat } from "./chats.js";

it("keeps each chat with the entries it links to, lists the last used first, and leaves other and damaged files out", async () => {
  const modified = new Map([["chat-9.json", 5]]);
  const files = new Map([["sources.json", new TextEncoder().encode("{}").buffer], ["chat-9.json", new TextEncoder().encode("{oops").buffer]]);
  const call = async (name, a, b) => {
    if (name === "storage.putFile") return void (files.set(a, b), modified.set(a, Date.now()));
    if (name === "storage.deleteFile") return void files.delete(a);
    if (name === "storage.getFile") return files.get(a) ?? null;
    return [...files.keys()].map((n) => ({ name: n, modified: modified.get(n) ?? 0 }));
  };
  const history = [{ from: "dm", text: "A ghost?", versions: { at: 1, tails: [[{ from: "dm", text: "An owl?" }, { from: "kolly", text: "[Owl](monsters/srd/owl)" }], null] } }, { from: "kolly", text: "[Ghast](koldron:monsters/srd/ghast)" }];
  const refs = new Map([["monsters/srd/ghast", { name: "Ghast" }], ["monsters/srd/ape", { name: "Ape" }], ["monsters/srd/owl", { name: "Owl" }]]);
  const now = vi.spyOn(Date, "now");
  for (const [id, at] of [[1, 10], [2, 20], [1, 30]]) {
    now.mockReturnValue(at);
    await saveChat(call, { id, history, refs });
  }
  now.mockRestore();
  const names = await listChats(call);
  expect(names).toEqual(["chat-1.json", "chat-2.json", "chat-9.json"]);
  expect(await readChats(call, names)).toEqual([1, 2].map((id) => ({ id, at: id === 1 ? 30 : 20, history, refs: [["monsters/srd/ghast", { name: "Ghast" }], ["monsters/srd/owl", { name: "Owl" }]] })));
  await deleteChat(call, 1);
  expect((await readChats(call, names)).map((c) => c.id)).toEqual([2]);
  expect(await listChats(call)).toEqual(["chat-2.json", "chat-9.json"]);
});
