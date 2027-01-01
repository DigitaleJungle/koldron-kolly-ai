import { saveSearchOn } from "./settings.js";
import { beforeAll, describe, expect, it, vi } from "vitest";

// `settings` as Kolly kept them before the provider was declared: each load carries it over into `declared`.
const state = vi.hoisted(() => ({ handler: null, answers: [], secrets: new Map(), settings: null, searchFile: null, asked: [], declared: { provider: "chatgpt" }, fetched: [], visible: [], queried: [] }));
vi.mock("./koldron.js", () => ({
  onRequest: (handler) => (state.handler = handler),
  onSettingsChanged: () => {},
  onContext: (handler) => handler({ screen: "/library" }),
  call: async (name, ...args) => {
    if (name === "storage.get") return state.settings;
    if (name === "storage.set") return void (state.settings = args[0]);
    if (name === "storage.getFile" && args[0] === "search.json") return state.searchFile;
    if (name === "storage.putFile" && args[0] === "search.json") return void (state.searchFile = args[1]);
    if (name === "addons.request") return void state.asked.push(args);
    if (name === "settings.get") return state.declared;
    if (name === "settings.set") return void Object.assign(state.declared, args[0]);
    if (name === "secrets.get") return state.secrets.get(args[0]) ?? null;
    if (name === "secrets.set") return void state.secrets.set(args[0], args[1]);
    if (name === "search.setVisible") return void state.visible.push(args[0]);
    if (name === "search.query") return state.queried.push(args[0]), [{ kind: "monsters", pack: "srd", source: "SRD", index: "ghast", name: "Ghast", excerpt: "Medium undead" }];
    if (name === "net.fetch") {
      state.fetched.push(args);
      const answer = state.answers.shift();
      if (answer instanceof Error) throw answer;
      const [status, data] = answer;
      return { status, body: new TextEncoder().encode(typeof data === "string" ? data : JSON.stringify(data)).buffer };
    }
    throw new Error(`unexpected ${name}`);
  },
}));

beforeAll(async () => {
  await import("./background.js");
});

describe("Kolly's background page", () => {
  it("answers only the addons it knows", async () => {
    await expect(state.handler({ type: "status" }, "someone-else")).rejects.toThrow("doesn't answer");
    state.settings = { provider: "gemini", geminiModel: "gemini-flash" };
    expect(await state.handler({ type: "status" }, "local-pdfs")).toMatchObject({ provider: "gemini", ready: false, keySaved: false });
    state.secrets.set("gemini-api-key", "k");
    expect(await state.handler({ type: "status" }, "local-pdfs")).toMatchObject({ ready: true });
  });

  it("tells the chat which screen is shown: the Library has sources of its own", async () => {
    expect(await state.handler({ type: "screen" }, "kolly-ai")).toBe("/library");
  });

  it("tries a busy Gemini again and hands the answer back", async () => {
    vi.useFakeTimers();
    state.answers = [
      [503, { error: { message: "busy", details: [{ retryDelay: "2s" }] } }],
      [200, { candidates: [{ content: { parts: [{ text: "ready" }] } }] }],
    ];
    const asked = state.handler({ type: "ask", prompt: "hi", parts: [{ pdf: "PDF", fileName: "a.pdf" }] }, "kolly-ai");
    await vi.advanceTimersByTimeAsync(2000);
    expect(await asked).toEqual({ text: "ready" });
    expect(state.fetched.at(-1)[1].headers["x-goog-api-key"]).toBe("k");
    vi.useRealTimers();
  });

  it("hands errors back with their scope, and refuses a malformed ask", async () => {
    state.answers = [[403, { error: { message: "denied" } }]];
    expect(await state.handler({ type: "ask", prompt: "hi" }, "local-pdfs")).toEqual({ error: { scope: "run", message: expect.stringContaining("API key") } });
    state.settings = { provider: "chatgpt", chatgptModel: "" };
    expect((await state.handler({ type: "ask", prompt: "hi" }, "local-pdfs")).error.scope).toBe("run");
    await expect(state.handler({ type: "ask", parts: [] }, "local-pdfs")).rejects.toThrow("prompt");
  });

  it("refreshes ChatGPT's token once for asks at the same time, and again when it's refused", async () => {
    const stream = 'data: {"type":"response.output_text.delta","delta":"hi"}\n\ndata: {"type":"response.completed"}\n\n';
    const tokenCalls = () => state.fetched.filter(([url]) => url.includes("/oauth/token")).length;
    state.settings = { provider: "chatgpt", chatgptModel: "gpt" };
    state.secrets.set("chatgpt-refresh-token", "r1");
    state.secrets.set("chatgpt-account", JSON.stringify({ clientId: "c", subject: "s" }));
    state.fetched = [];
    state.answers = [[200, { access_token: "a1", refresh_token: "r2", expires_in: 3600 }], [200, stream], [200, stream]];
    const both = await Promise.all([1, 2].map(() => state.handler({ type: "ask", prompt: "hi" }, "local-pdfs")));
    expect(both).toEqual([{ text: "hi" }, { text: "hi" }]);
    expect(tokenCalls()).toBe(1);
    expect(state.secrets.get("chatgpt-refresh-token")).toBe("r2");

    state.answers = [[401, { error: { message: "expired" } }], [200, { access_token: "a2", refresh_token: "r3", expires_in: 3600 }], [200, stream]];
    expect(await state.handler({ type: "ask", prompt: "hi" }, "local-pdfs")).toEqual({ text: "hi" });
    expect(tokenCalls()).toBe(2);
    expect(state.fetched.at(-1)[1].headers.Authorization).toBe("Bearer a2");

    vi.useFakeTimers();
    state.answers = [[503, { error: { message: "busy" } }], [200, stream]];
    const asked = state.handler({ type: "ask", prompt: "hi" }, "local-pdfs");
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await asked).toEqual({ text: "hi" });
    vi.useRealTimers();

    state.answers = [new Error("https://api.openai.com/v1/responses: host not found")];
    expect((await state.handler({ type: "ask", prompt: "hi" }, "local-pdfs")).error.scope).toBe("run");
  });

  it("shows its search button only while AI search is on and ready, and answers the app's search fields", async () => {
    const gemini = (text) => [200, { candidates: [{ content: { parts: [{ text }] } }] }];
    state.settings = { geminiModel: "gemini-flash" };
    state.declared = { provider: "gemini" };
    state.secrets.set("gemini-api-key", "k");
    const shown = async () => (await state.handler({ type: "settingsChanged" }, "kolly-ai"), await vi.waitFor(() => expect(state.visible).toHaveLength(1)), state.visible.pop());
    state.visible = [];
    expect(await shown()).toBe(false);
    await saveSearchOn((await import("./koldron.js")).call, true);
    expect(await shown()).toBe(true);
    await state.handler({ type: "searchChanged" }, "kolly-ai"); // Local PDF's shows or hides its index entries
    await vi.waitFor(() => expect(state.visible.pop()).toBe(true));
    expect(state.asked).toEqual([["local-pdfs", { type: "searchChanged" }]]);
    state.secrets.delete("gemini-api-key");
    expect(await shown()).toBe(false);
    state.secrets.set("gemini-api-key", "k");

    state.answers = [gemini('{"words": ["undead"], "kinds": []}'), gemini('{"picks": [{"number": 1, "why": "Fits."}]}')];
    expect(await state.handler({ type: "search", question: "swamp", kinds: ["monsters"], packsOff: [] }, null)).toMatchObject([{ name: "Ghast" }]);
    expect(state.queried).toEqual(["undead"]);
    state.answers = [gemini('{"picks": [{"number": 1, "why": "Fits."}]}')];
    expect(await state.handler({ type: "search", question: "smith", items: [{ id: "a", name: "Ada", text: "Job: smith" }] }, null)).toEqual(["a"]);
    state.answers = [[403, { error: { message: "denied" } }]];
    await expect(state.handler({ type: "search", question: "x", kinds: ["monsters"], packsOff: [] }, null)).rejects.toThrow("API key");
    await expect(state.handler({ type: "search", question: "x", items: [] }, "local-pdfs")).rejects.toThrow("doesn't know");
  });
});
