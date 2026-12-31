import { describe, expect, it } from "vitest";
import { chatgptBody, chatgptError, chatgptModels, chatgptRetries, chatgptStreamText, chosenModel, geminiBody, geminiError, geminiModels, geminiRetries, geminiRetryDelay, geminiText, reachScope } from "./providers.js";

describe("providers", () => {
  it("keeps Gemini's text models and drops Pro on the free tier", () => {
    const model = (name, methods) => ({ name: `models/${name}`, displayName: name, supportedGenerationMethods: methods });
    const data = { models: [model("gemini-flash", ["generateContent"]), model("gemini-pro", ["generateContent"]), model("gemini-embedding", ["embedContent"]), model("gemini-flash-image", ["generateContent"])] };
    expect(geminiModels(data, false).map((m) => m.id)).toEqual(["gemini-flash", "gemini-pro"]);
    expect(geminiModels(data, true).map((m) => m.id)).toEqual(["gemini-flash"]);
    expect(chatgptModels({ models: [{ slug: "gpt-a", display_name: "A" }, { slug: "gpt-b", visibility: "hidden" }] })).toEqual([{ id: "gpt-a", name: "A" }]);
  });

  it("stops the run for a wrong key or a daily limit, only the item otherwise", () => {
    expect(geminiError(429, null, "Quota exceeded for metric PerDay").scope).toBe("run");
    expect(geminiError(429, null, "slow down").scope).toBe("item");
    expect(geminiError(400, { error: { message: "API key not valid" } }, "").scope).toBe("run");
    expect(geminiError(403, null, "").scope).toBe("run");
    expect(geminiError(503, null, "").scope).toBe("item");
    expect(chatgptError("subscription_sharing_usage_limit_exceeded", "x").scope).toBe("run");
    expect(chatgptError("subscription_sharing_unsupported_capability", "x").scope).toBe("item");
    expect([401, 404, 500].map((status) => chatgptError(undefined, "x", status).scope)).toEqual(["run", "run", "item"]);
    expect(chatgptError("subscription_sharing_user_not_eligible", "x", 401).message).toContain("can't use its plan"); // the code says more
    expect(() => chosenModel(" ")).toThrow(expect.objectContaining({ scope: "run" }));
  });

  it("retries a busy or rate-limited Gemini twice, with its delay", () => {
    expect(geminiRetryDelay({ error: { details: [{ retryDelay: "30.2s" }] } })).toBe(31);
    expect(geminiRetryDelay({})).toBe(null);
    const busy = geminiError(503, null, "");
    expect([0, 1, 2].map((attempt) => geminiRetries(503, busy, attempt))).toEqual([true, true, false]);
    expect(geminiRetries(429, geminiError(429, null, "PerDay"), 0)).toBe(false);
  });

  it("retries a busy or rate-limited ChatGPT twice, also when the answer had started", () => {
    const busy = chatgptError(undefined, "x", 503);
    expect([0, 1, 2].map((attempt) => chatgptRetries(busy, attempt))).toEqual([true, true, false]);
    expect(chatgptRetries(chatgptError("rate_limit_exceeded", "x"), 0)).toBe(true);
    expect(chatgptRetries(chatgptError(undefined, "x", 400), 0)).toBe(false);
    expect(chatgptRetries(chatgptError("subscription_sharing_usage_limit_exceeded", "x", 429), 0)).toBe(false);
  });

  it("stops the run without a connection, not for a request that timed out, was cut off or is too large", () => {
    const at = "https://api.openai.com/v1/responses: ";
    expect(["host not found", "connection failed", "io: No such host is known. (os error 11001)", "io: refused (os error 10061)"].map((m) => reachScope(at + m))).toEqual(Array(4).fill("run"));
    expect([`${at}timeout: global`, `${at}io: Peer disconnected`, `${at}io: reset (os error 10054)`, "net.fetch sends a body of at most 50 MB."].map(reachScope)).toEqual(Array(4).fill("item"));
  });

  it("reads answers and leaves out Gemini's thoughts", () => {
    expect(geminiText({ candidates: [{ content: { parts: [{ text: "hmm", thought: true }, { text: "[\"Maps\"]" }] } }] })).toBe('["Maps"]');
    expect(() => geminiText({ candidates: [{ finishReason: "SAFETY" }] })).toThrow("SAFETY");
    expect(() => geminiText({ promptFeedback: { blockReason: "OTHER" } })).toThrow("blocked");
  });

  it("counts a ChatGPT stream only when complete", () => {
    const ok = 'event: x\ndata: {"type":"response.output_text.delta","delta":"[\\"Ma"}\ndata: {"type":"response.output_text.delta","delta":"ps\\"]"}\ndata: {"type":"response.completed"}\n';
    expect(chatgptStreamText(ok)).toBe('["Maps"]');
    expect(() => chatgptStreamText('data: {"type":"response.output_text.delta","delta":"x"}\n')).toThrow("stopped");
    const limited = 'data: {"type":"response.failed","response":{"error":{"code":"subscription_sharing_usage_limit_exceeded"}}}\n';
    expect(() => chatgptStreamText(limited)).toThrow(expect.objectContaining({ scope: "run" }));
  });

  it("puts images and PDFs in each provider's form", () => {
    const parts = [{ image: "IMG" }, { pdf: "PDF", fileName: "a.pdf" }];
    expect(geminiBody("hi", parts).contents[0].parts).toEqual([{ text: "hi" }, { inlineData: { mimeType: "image/jpeg", data: "IMG" } }, { inlineData: { mimeType: "application/pdf", data: "PDF" } }]);
    const body = chatgptBody("gpt", "hi", parts);
    expect(body).toMatchObject({ model: "gpt", store: false, stream: true });
    expect(body.input[0].content.map((c) => c.type)).toEqual(["input_image", "input_file", "input_text"]);
    expect(body.input[0].content[1].file_data).toBe("data:application/pdf;base64,PDF");
    expect(body.input[0].content[0].detail).toBe("low");
    expect(chatgptBody("gpt", "hi", [{ image: "IMG", detail: "high" }]).input[0].content[0].detail).toBe("high");
    const labelled = [{ image: "IMG", label: "Page 7" }];
    expect(geminiBody("hi", labelled).contents[0].parts[1]).toEqual({ text: "Page 7" });
    expect(chatgptBody("gpt", "hi", labelled).input[0].content.map((c) => c.text ?? c.type)).toEqual(["Page 7", "input_image", "hi"]);
  });
});
