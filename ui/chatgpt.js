// "Sign in with ChatGPT" (OpenAI's open-source token sharing), ported from Masters Companion's `chatgpt.rs`: use the
// DM's ChatGPT plan, no API key. https://developers.openai.com/siwc/token-sharing-open-source/sign-in
//
// 1. `auth.signIn`: Koldron listens on 127.0.0.1 and opens OpenAI's sign-in page (PKCE, nonce, state). The first time,
//    OpenAI registers "Kolly" in the ChatGPT account and hands back a client id of its own; later sign-ins reuse it.
// 2. Trade the code for tokens. The account (client id, subject, email) and the refresh token go in the keychain
//    (`secrets.*`); the access token (about an hour) stays in the background page's memory. Only that page refreshes:
//    a refresh token works once, so two pages refreshing would end the session.
import { AskError, CHATGPT_BASE, errorText, reachScope } from "./providers.js";

const ISSUER = "https://auth.openai.com";
const AUTHORIZE_URL = "https://auth.openai.com/api/accounts/authorize";
const TOKEN_URL = "https://auth.openai.com/api/accounts/oauth/token";
const SCOPES = "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct";
const PLAN_SCOPE = "chatgpt.tokens.use.direct";
const REGISTRATION_CLIENT_ID = "dynamic_agent_client";
const AGENT_NAME = "Kolly";
/** Refresh the access token a little before it really runs out. */
export const EXPIRY_MARGIN_MS = 60_000;
const DEAD_SESSION = ["invalid_grant", "invalid_refresh_token", "token_expired", "refresh_token_expired", "refresh_token_invalidated", "refresh_token_reused"];

export const ACCOUNT = "chatgpt-account";
export const REFRESH = "chatgpt-refresh-token";
const NOT_SIGNED_IN = "Not signed in to ChatGPT. Sign in under Settings → Integrations → Kolly.";
const SESSION_ENDED = "Your ChatGPT session has ended. Sign in again under Settings → Integrations → Kolly.";

/** A failed step, with OpenAI's error code when there is one (to decide on a retry). */
class Failure extends Error {
  constructor(message, code = null) {
    super(message);
    this.code = code;
  }
}

const base64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

function randomToken() {
  return base64url(crypto.getRandomValues(new Uint8Array(32)));
}

async function challengeOf(verifier) {
  if (!crypto.subtle) throw new Failure("Sign-in needs the browser's crypto.subtle, which this page doesn't have.");
  return base64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
}

/** The sign-in address, with `{redirect_uri}` where Koldron puts its callback address. */
export function authorizeUrl({ clientId, state, nonce, challenge, registering, email }) {
  const params = [
    ["client_id", clientId],
    ["response_type", "code"],
    ["scope", SCOPES],
    ["resource", CHATGPT_BASE],
    ["state", state],
    ["nonce", nonce],
    ["code_challenge_method", "S256"],
    ["code_challenge", challenge],
  ];
  if (registering) params.push(["agent_name_hint", AGENT_NAME]);
  else if (email) params.push(["login_hint", email]);
  const query = params.map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("&");
  return `${AUTHORIZE_URL}?${query}&redirect_uri={redirect_uri}`;
}

/** What the ID token says, after checking it's for this sign-in and this app. It comes straight from OpenAI's token
 *  endpoint over HTTPS, which OpenID Connect accepts in place of checking its signature (Core 3.1.3.7). */
export function idClaims(idToken, clientId, nonce) {
  let claims;
  try {
    const payload = idToken.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    claims = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(payload), (c) => c.charCodeAt(0))));
  } catch {
    throw new Failure("Sign-in failed: the ID token is malformed.");
  }
  if (String(claims.iss ?? "").replace(/\/$/, "") !== ISSUER) throw new Failure("Sign-in failed: the ID token isn't from OpenAI.");
  const audience = Array.isArray(claims.aud) ? claims.aud.includes(clientId) : claims.aud === clientId;
  if (!audience || (claims.azp !== undefined && claims.azp !== clientId)) throw new Failure("Sign-in failed: the ID token was issued to a different app.");
  if (nonce && claims.nonce !== nonce) throw new Failure("Sign-in failed: the ID token doesn't belong to this sign-in.");
  return { sub: String(claims.sub ?? ""), email: String(claims.email ?? "") };
}

async function tokenRequest(call, form) {
  const answer = await call("net.fetch", TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(form).toString(),
    errors: "return",
  });
  let data = null;
  try {
    data = JSON.parse(new TextDecoder().decode(answer.body));
  } catch {
    // not JSON: handled below
  }
  if (answer.status !== 200) {
    const code = data?.error?.code ?? (typeof data?.error === "string" ? data.error : null) ?? data?.code ?? null;
    throw new Failure(`ChatGPT sign-in error (${answer.status}): ${errorText(data)}`, code);
  }
  if (!data?.access_token) throw new Failure("Sign-in failed: an unexpected answer from OpenAI.");
  return data;
}

export async function loadAccount(call) {
  try {
    return { clientId: "", subject: "", email: "", ...JSON.parse((await call("secrets.get", ACCOUNT)) ?? "{}") };
  } catch {
    return { clientId: "", subject: "", email: "" };
  }
}

const saveAccount = (call, account) => call("secrets.set", ACCOUNT, JSON.stringify(account));

/** Signed in (a refresh token is kept), and as whom. */
export async function status(call) {
  return { signedIn: !!(await call("secrets.get", REFRESH)), email: (await loadAccount(call)).email };
}

/** Keeps a new refresh token (they're used once); the access token and when it runs out (ms). */
async function keepTokens(call, tokens) {
  if (tokens.refresh_token) await call("secrets.set", REFRESH, tokens.refresh_token);
  return { token: tokens.access_token, expires: Date.now() + (tokens.expires_in ?? 3600) * 1000 };
}

/** One sign-in in the browser, and the code traded for tokens. */
async function authorize(call) {
  const account = await loadAccount(call);
  const [state, nonce, verifier] = [randomToken(), randomToken(), randomToken()];
  const registering = !account.clientId;
  const requestClientId = registering ? REGISTRATION_CLIENT_ID : account.clientId;
  const url = authorizeUrl({ clientId: requestClientId, state, nonce, challenge: await challengeOf(verifier), registering, email: account.email });
  const { redirectUri, params } = await call("auth.signIn", url);

  if (params.state !== state) throw new Failure("Sign-in failed: the answer doesn't match this sign-in.");
  if (params.error) {
    throw new Failure(params.error === "access_denied" ? "Sign-in was cancelled in the browser." : `Sign-in failed: ${params.error_description ?? params.error}`);
  }
  if (!params.code) throw new Failure("Sign-in failed: no authorization code came back.");

  // The first time, the callback brings the newly given client id: keep it before trading the code.
  let clientId = requestClientId;
  if (params.client_id && params.client_id !== REGISTRATION_CLIENT_ID) clientId = params.client_id;
  else if (registering) throw new Failure("Sign-in failed: OpenAI didn't hand back a client id.");
  if (account.clientId !== clientId) {
    account.clientId = clientId;
    await saveAccount(call, account);
  }

  const tokens = await tokenRequest(call, {
    grant_type: "authorization_code",
    client_id: clientId,
    code: params.code,
    code_verifier: verifier,
    redirect_uri: redirectUri,
    resource: CHATGPT_BASE,
  });
  if (!String(tokens.scope ?? "").split(/\s+/).includes(PLAN_SCOPE)) throw new Failure("This ChatGPT account didn't allow Kolly to use its plan.");
  if (!tokens.id_token) throw new Failure("Sign-in failed: no ID token came back.");
  const claims = idClaims(tokens.id_token, clientId, nonce);
  if (account.subject && account.subject !== claims.sub) throw new Failure("You signed in with another ChatGPT account than before. Sign out first to switch accounts.");
  await saveAccount(call, { ...account, subject: claims.sub, email: claims.email });
  await keepTokens(call, tokens);
  return { signedIn: true, email: claims.email };
}

/** Signs in in the browser (a sign-in still waiting stops). From a page on screen: the Settings panel. */
export async function signIn(call) {
  const registering = !(await loadAccount(call)).clientId;
  try {
    return await authorize(call);
  } catch (e) {
    // Right after registering, the code can already be spent; like OpenAI's sample, retry once with the client id
    // just given, without registering again.
    if (e.code === "invalid_grant" && registering && (await loadAccount(call)).clientId) {
      try {
        return await authorize(call);
      } catch (again) {
        e = again;
      }
    }
    throw e.code === "invalid_grant" ? new Error("ChatGPT didn't accept this sign-in. Please try again.") : e;
  }
}

/** Forgets the account; the next sign-in registers again, so it can be another ChatGPT account. */
export async function signOut(call) {
  await call("auth.cancel").catch(() => {});
  await call("secrets.delete", REFRESH);
  await call("secrets.delete", ACCOUNT);
}

/** A new access token from the keychain's refresh token. Only the background page calls this. */
export async function refreshAccess(call) {
  const refresh = await call("secrets.get", REFRESH);
  if (!refresh) throw new AskError("run", NOT_SIGNED_IN);
  const account = await loadAccount(call);
  let tokens;
  try {
    tokens = await tokenRequest(call, { grant_type: "refresh_token", client_id: account.clientId, refresh_token: refresh, resource: CHATGPT_BASE });
  } catch (e) {
    // The session is over: forget it; the account stays, so signing in again reuses the registration.
    if (DEAD_SESSION.includes(e.code)) {
      await call("secrets.delete", REFRESH);
      throw new AskError("run", SESSION_ENDED);
    }
    throw e instanceof Failure ? new AskError("item", e.message) : new AskError(reachScope(e.message), `Couldn't reach ChatGPT: ${e.message}`);
  }
  if (tokens.id_token) {
    let claims;
    try {
      claims = idClaims(tokens.id_token, account.clientId, null);
    } catch (e) {
      throw new AskError("run", e.message);
    }
    if (claims.sub !== account.subject) throw new AskError("run", "The refreshed session belongs to another ChatGPT account.");
  }
  // Signed out meanwhile: keeping the new token would sign in again.
  if ((await call("secrets.get", REFRESH)) !== refresh) throw new AskError("run", NOT_SIGNED_IN);
  return keepTokens(call, tokens);
}
