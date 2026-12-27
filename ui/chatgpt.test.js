import { describe, expect, it } from "vitest";
import { ACCOUNT, REFRESH, authorizeUrl, idClaims, refreshAccess, signIn } from "./chatgpt.js";

const b64url = (text) => Buffer.from(text).toString("base64url");
const idToken = (claims) => `e30.${b64url(JSON.stringify(claims))}.sig`;
const json = (status, data) => ({ status, body: new TextEncoder().encode(JSON.stringify(data)).buffer });

/** A fake Koldron: secrets in a map, `auth.signIn` and the token endpoint answered by the test. */
function koldron({ callback, token }) {
  const secrets = new Map();
  const calls = [];
  const call = async (name, ...args) => {
    calls.push([name, ...args]);
    if (name === "secrets.get") return secrets.get(args[0]) ?? null;
    if (name === "secrets.set") return void secrets.set(args[0], args[1]);
    if (name === "secrets.delete") return void secrets.delete(args[0]);
    if (name === "auth.signIn") return callback(new URL(args[0].replace("{redirect_uri}", "x")));
    if (name === "auth.cancel") return null;
    if (name === "net.fetch") return token(Object.fromEntries(new URLSearchParams(args[1].body)));
    throw new Error(`unexpected ${name}`);
  };
  return { call, secrets, calls };
}

describe("Sign in with ChatGPT", () => {
  it("checks the ID token is from OpenAI, for this app and this sign-in", () => {
    const good = { sub: "u1", email: "dm@example.com", nonce: "n1", aud: ["app1"], azp: "app1", iss: "https://auth.openai.com" };
    expect(idClaims(idToken(good), "app1", "n1")).toEqual({ sub: "u1", email: "dm@example.com" });
    for (const [key, value] of [["iss", "https://evil.example"], ["aud", "app2"], ["azp", "app2"], ["nonce", "n2"]]) {
      expect(() => idClaims(idToken({ ...good, [key]: value }), "app1", "n1")).toThrow();
    }
    expect(() => idClaims("not-a-token", "app1", null)).toThrow("malformed");
  });

  it("registers the first time and hints the account later, leaving room for the callback address", () => {
    const base = { clientId: "c", state: "s", nonce: "n", challenge: "ch" };
    const first = authorizeUrl({ ...base, registering: true, email: "" });
    expect(first).toContain("agent_name_hint=Kolly");
    expect(first.endsWith("&redirect_uri={redirect_uri}")).toBe(true);
    expect(first).toContain("scope=openid%20profile");
    const later = authorizeUrl({ ...base, registering: false, email: "dm@example.com" });
    expect(later).toContain("login_hint=dm%40example.com");
    expect(later).not.toContain("agent_name_hint");
  });

  it("signs in: keeps the given client id, checks the answer and keeps the account and refresh token", async () => {
    let sent;
    const fake = koldron({
      callback: (url) => {
        sent = url.searchParams;
        return { redirectUri: "http://127.0.0.1:5/auth/callback", params: { state: sent.get("state"), code: "code1", client_id: "app1" } };
      },
      token: (form) => {
        expect(form).toMatchObject({ grant_type: "authorization_code", client_id: "app1", code: "code1", redirect_uri: "http://127.0.0.1:5/auth/callback" });
        expect(form.code_verifier.length).toBeGreaterThan(40);
        const claims = { sub: "u1", email: "dm@example.com", nonce: sent.get("nonce"), aud: "app1", iss: "https://auth.openai.com" };
        return json(200, { access_token: "a1", refresh_token: "r1", id_token: idToken(claims), scope: "openid chatgpt.tokens.use.direct" });
      },
    });
    expect(await signIn(fake.call)).toEqual({ signedIn: true, email: "dm@example.com" });
    expect(sent.get("client_id")).toBe("dynamic_agent_client");
    expect(sent.get("code_challenge_method")).toBe("S256");
    expect(fake.secrets.get(REFRESH)).toBe("r1");
    expect(JSON.parse(fake.secrets.get(ACCOUNT))).toEqual({ clientId: "app1", subject: "u1", email: "dm@example.com" });
  });

  it("refuses an answer to another sign-in and a plan that isn't shared", async () => {
    const wrongState = koldron({ callback: () => ({ redirectUri: "r", params: { state: "other", code: "c", client_id: "app1" } }), token: () => json(500, {}) });
    await expect(signIn(wrongState.call)).rejects.toThrow("doesn't match");
    let nonce;
    const noPlan = koldron({
      callback: (url) => ((nonce = url.searchParams.get("nonce")), { redirectUri: "r", params: { state: url.searchParams.get("state"), code: "c", client_id: "app1" } }),
      token: () => json(200, { access_token: "a", id_token: idToken({ sub: "u", nonce, aud: "app1", iss: "https://auth.openai.com" }), scope: "openid" }),
    });
    await expect(signIn(noPlan.call)).rejects.toThrow("didn't allow Kolly");
    expect(noPlan.secrets.has(REFRESH)).toBe(false);
  });

  it("refreshes with the kept token and forgets a session that has ended", async () => {
    const fake = koldron({ callback: () => null, token: (form) => (form.refresh_token === "r1" ? json(200, { access_token: "a2", refresh_token: "r2", expires_in: 60 }) : json(400, { error: "invalid_grant" })) });
    await expect(refreshAccess(fake.call)).rejects.toMatchObject({ scope: "run", message: expect.stringContaining("Not signed in") });
    fake.secrets.set(REFRESH, "r1");
    fake.secrets.set(ACCOUNT, JSON.stringify({ clientId: "app1", subject: "u1", email: "" }));
    expect((await refreshAccess(fake.call)).token).toBe("a2");
    expect(fake.secrets.get(REFRESH)).toBe("r2");
    // Signed out while the refresh was on its way: the new token isn't kept.
    const leaving = koldron({ callback: () => null, token: () => (leaving.secrets.delete(REFRESH), json(200, { access_token: "a", refresh_token: "r9" })) });
    leaving.secrets.set(REFRESH, "r1");
    await expect(refreshAccess(leaving.call)).rejects.toThrow("Not signed in");
    expect(leaving.secrets.has(REFRESH)).toBe(false);
    fake.secrets.set(REFRESH, "spent");
    await expect(refreshAccess(fake.call)).rejects.toMatchObject({ scope: "run", message: expect.stringContaining("ended") });
    expect(fake.secrets.has(REFRESH)).toBe(false);
  });
});
