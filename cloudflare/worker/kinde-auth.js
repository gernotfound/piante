// The Worker, not client state or a proxy header, authorizes the unique Kinde subject.
import { registerOwnerSession, isOwnerSessionActive, revokeOwnerSession } from "./owner-session-store.js";

const FLOW = "__Host-piantee_flow", SESSION = "__Host-piantee_session";
const MAX_FLOW = 300, MAX_SESSION = 30 * 24 * 60 * 60;
const PROVIDER_TIMEOUT_MS = 10000, TOKEN_MAX_BYTES = 32000, JWKS_MAX_BYTES = 64000;
const encoder = new TextEncoder();
const encode = bytes => btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
function decode(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]+$/.test(value)) throw Error("encoding");
  return Uint8Array.from(atob(value.replaceAll("-", "+").replaceAll("_", "/")), c => c.charCodeAt(0));
}
const random = (n = 32) => encode(crypto.getRandomValues(new Uint8Array(n)));
function origin(value, kinde = false) {
  if (typeof value !== "string") return null;
  try {
    const u = new URL(value);
    if (u.protocol !== "https:" || u.username || u.password || u.port ||
        u.pathname !== "/" || u.search || u.hash ||
        (kinde && !/^[a-z0-9-]+\.kinde\.com$/i.test(u.hostname))) return null;
    return u.origin;
  } catch { return null; }
}
function config(env) {
  const issuer = origin(env?.KINDE_ISSUER, true), site = origin(env?.KINDE_SITE_ORIGIN);
  const clientId = env?.KINDE_CLIENT_ID, clientSecret = env?.KINDE_CLIENT_SECRET;
  const owner = env?.KINDE_OWNER_SUB, secret = env?.KINDE_SESSION_KEY;
  if (!issuer || !site || typeof clientId !== "string" ||
      !/^[A-Za-z0-9_-]{8,200}$/.test(clientId) ||
      typeof clientSecret !== "string" || clientSecret.length < 12 ||
      typeof owner !== "string" || !/^kp_[A-Za-z0-9_-]{6,200}$/.test(owner) ||
      typeof secret !== "string" || secret.length > 128) return null;
  try {
    const bytes = decode(secret);
    return bytes.length === 32 ? { issuer, site, clientId, clientSecret, owner, bytes } : null;
  } catch { return null; }
}
function cookieValues(request, key) {
  return (request.headers.get("Cookie") || "").split(";")
    .map(x => x.trim()).filter(x => x.startsWith(key + "="))
    .map(x => x.slice(key.length + 1));
}
function readCookie(request, key) {
  const matched = cookieValues(request, key);
  return matched.length === 1 ? matched[0] : null;
}
const cookie = (key, val, seconds) =>
  key + "=" + val + "; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=" + seconds;
async function mac(config) {
  return crypto.subtle.importKey("raw", config.bytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}
async function seal(config, payload) {
  const value = encode(encoder.encode(JSON.stringify(payload)));
  const signature = await crypto.subtle.sign("HMAC", await mac(config), encoder.encode(value));
  return value + "." + encode(new Uint8Array(signature));
}
async function open(config, raw) {
  if (typeof raw !== "string" || raw.length > 1400) return null;
  try {
    const parts = raw.split(".");
    if (parts.length !== 2 || !(await crypto.subtle.verify("HMAC",
      await mac(config), decode(parts[1]), encoder.encode(parts[0])))) return null;
    const value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(decode(parts[0])));
    return value && typeof value === "object" && !Array.isArray(value) ? value : null;
  } catch { return null; }
}
const json = (code, status) => new Response(JSON.stringify({ error: { code } }), {
  status, headers: { "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store, max-age=0", "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff" }
});
function redirect(location, cookies = []) {
  const headers = new Headers({ Location: location, "Cache-Control": "no-store, max-age=0",
    "Referrer-Policy": "no-referrer" });
  for (const c of cookies) headers.append("Set-Cookie", c);
  return new Response(null, { status: 303, headers });
}
function invalidClaimsReason(c, cfg, nonce, now) {
  const audiences = Array.isArray(c?.aud) ? c.aud : [c?.aud];
  if (!c || typeof c !== "object" || Array.isArray(c)) return "claims_shape";
  if (c.iss !== cfg.issuer) return "issuer";
  if (c.sub !== cfg.owner) return "owner_subject";
  if (c.nonce !== nonce) return "nonce";
  if (c.azp !== cfg.clientId) return "authorized_party";
  // Kinde uses its issuer as an ID-token audience; some clients also use client ID.
  if (!audiences.includes(cfg.issuer) && !audiences.includes(cfg.clientId)) return "audience";
  // Kinde may omit email_verified, but must never explicitly deny verification.
  if (c.email_verified === false) return "email_unverified";
  if (!Number.isSafeInteger(c.iat) || c.iat > now + 30 ||
      !Number.isSafeInteger(c.exp) || c.exp <= now ||
      (Object.hasOwn(c, "nbf") && (!Number.isSafeInteger(c.nbf) || c.nbf > now + 30))) {
    return "token_time";
  }
  return null;
}
// Bound decoded provider bytes before accumulating them in memory. A response
// body can outlive its headers, so the fetch signal must cover the body too.
async function boundedProviderText(response, maxBytes) {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0, text = "", complete = false;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) {
        text += decoder.decode();
        complete = true;
        return text;
      }
      size += value.byteLength;
      if (size > maxBytes) return null;
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    if (!complete) void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
async function verifyId(raw, cfg, nonce, now, fetcher) {
  if (typeof raw !== "string" || raw.length > 12000) return { failure: "id_token_missing" };
  const parts = raw.split(".");
  if (parts.length !== 3) return { failure: "id_token_format" };
  let hdr, claims;
  try {
    const parse = s => JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(decode(s)));
    hdr = parse(parts[0]);
    claims = parse(parts[1]);
  } catch { return { failure: "id_token_parse_exception" }; }
  // Kinde uses colon-delimited kid values; they are opaque keys matched against trusted JWKS.
  if (!hdr || hdr.alg !== "RS256" || typeof hdr.kid !== "string" ||
      hdr.kid.length < 1 || hdr.kid.length > 128 || Object.hasOwn(hdr, "crit")) {
    return { failure: "id_token_header" };
  }
  let response;
  try {
    // Older Workers compatibility dates reject redirect:"error" before issuing a request.
    // "manual" plus explicit rejection preserves the no-redirect JWKS trust boundary.
    response = await fetcher(cfg.issuer + "/.well-known/jwks", {
      redirect: "manual", signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS)
    });
  } catch { return { failure: "jwks_fetch_exception" }; }
  if (!(response instanceof Response)) {
    return { failure: "jwks_response_invalid" };
  }
  if (response.status >= 300 && response.status < 400) return { failure: "jwks_redirect" };
  if (!response.ok) return { failure: "jwks_http" };
  let text;
  try { text = await boundedProviderText(response, JWKS_MAX_BYTES); }
  catch { return { failure: "jwks_body_exception" }; }
  if (text === null) return { failure: "jwks_format" };
  let keys;
  try { keys = JSON.parse(text)?.keys; }
  catch { return { failure: "jwks_json_invalid" }; }
  if (!Array.isArray(keys)) return { failure: "jwks_format" };
  const matches = keys.filter(k => k && k.kid === hdr.kid && k.kty === "RSA" &&
    k.alg === "RS256" && k.use === "sig" && typeof k.n === "string" && typeof k.e === "string");
  if (matches.length !== 1) return { failure: "jwks_key" };
  let key;
  try {
    key = await crypto.subtle.importKey("jwk", { kty: "RSA",
      n: matches[0].n, e: matches[0].e, alg: "RS256", ext: true },
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  } catch { return { failure: "jwks_key_import_exception" }; }
  let valid;
  try {
    valid = await crypto.subtle.verify("RSASSA-PKCS1-v1_5",
      key, decode(parts[2]), encoder.encode(parts[0] + "." + parts[1]));
  } catch { return { failure: "id_token_verify_exception" }; }
  if (!valid) return { failure: "id_token_signature" };
  const claimsFailure = invalidClaimsReason(claims, cfg, nonce, now);
  return claimsFailure ? { failure: claimsFailure } : { claims };
}
async function signedOwnerSession(request, cfg, now) {
  const session = await open(cfg, readCookie(request, SESSION));
  return session && session.purpose === "session" && session.sub === cfg.owner &&
    typeof session.id === "string" && /^[A-Za-z0-9_-]{43}$/.test(session.id) &&
    Number.isSafeInteger(session.iat) && session.iat > 0 && session.iat <= now &&
    Number.isSafeInteger(session.exp) && session.exp > now &&
    session.exp - session.iat <= MAX_SESSION ? session : null;
}
export async function verifyKindeOwner(request, env, now = Math.floor(Date.now() / 1000)) {
  const cfg = config(env);
  if (!cfg || new URL(request.url).origin !== cfg.site) return false;
  const session = await signedOwnerSession(request, cfg, now);
  if (!session) return false;
  // A valid signature alone is no longer sufficient. A database failure must
  // propagate to the router as unavailable, never as an authorization grant.
  return isOwnerSessionActive(env.DB, session);
}
export async function handleKindeAuth(request, env, {
  fetcher = fetch, now = Math.floor(Date.now() / 1000)
} = {}) {
  const url = new URL(request.url);
  if (!["/api/auth/login", "/api/auth/callback", "/api/auth/logout"].includes(url.pathname)) return null;
  const cfg = config(env);
  if (!cfg) return json("authentication_unavailable", 503);
  if (url.origin !== cfg.site) return json("forbidden", 403);
  if (url.pathname === "/api/auth/login") {
    if (request.method !== "GET") return json("method_not_allowed", 405);
    if (url.search) return json("invalid_request", 400);
    const state = random(), nonce = random(), verifier = random();
    const digest = await crypto.subtle.digest("SHA-256", encoder.encode(verifier));
    const login = new URL(cfg.issuer + "/oauth2/auth");
    login.search = new URLSearchParams({ response_type: "code", client_id: cfg.clientId,
      redirect_uri: cfg.site + "/api/auth/callback", scope: "openid email",
      state, nonce, prompt: "login", code_challenge: encode(new Uint8Array(digest)),
      code_challenge_method: "S256" }).toString();
    const flow = await seal(cfg, { purpose: "flow", state, nonce, verifier, exp: now + MAX_FLOW });
    return redirect(login.href, [cookie(FLOW, flow, MAX_FLOW)]);
  }
  if (url.pathname === "/api/auth/logout") {
    if (request.method !== "POST") return json("method_not_allowed", 405);
    if (url.search || request.headers.get("Origin") !== cfg.site ||
        ![null, "same-origin"].includes(request.headers.get("Sec-Fetch-Site"))) {
      return json("forbidden", 403);
    }
    if (cookieValues(request, SESSION).length > 1) return json("invalid_request", 400);
    const session = await signedOwnerSession(request, cfg, now);
    if (session) {
      try { await revokeOwnerSession(env.DB, session); }
      catch { return json("service_unavailable", 503); }
    }
    // Clear the browser cookie only after confirmed revocation (or if no valid
    // session exists). Retaining it on failure permits an idempotent retry.
    const location = new URL(cfg.issuer + "/logout");
    location.searchParams.set("redirect", cfg.site + "/");
    const response = new Response(JSON.stringify({ logoutUrl: location.href }), {
      headers: { "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store, max-age=0", "Referrer-Policy": "no-referrer",
        "X-Content-Type-Options": "nosniff" }
    });
    response.headers.append("Set-Cookie", cookie(SESSION, "", 0));
    response.headers.append("Set-Cookie", cookie(FLOW, "", 0));
    return response;
  }
  if (request.method !== "GET") return json("method_not_allowed", 405);
  const flow = await open(cfg, readCookie(request, FLOW));
  const invalid = (reason, clearFlow = true, status = 403) => {
    // Fixed, non-identifying failure categories support live diagnosis without OAuth material.
    console.warn(JSON.stringify({ event: "piantee_kinde_callback_rejected", reason }));
    // Browser callbacks must leave OAuth code/state behind without retrying a one-use code.
    // API clients keep the existing 403 JSON contract for diagnostics and tests.
    const response = request.headers.get("Accept")?.includes("text/html")
      ? redirect(cfg.site + "/admin.html?auth=failed") : json(status === 503 ? "service_unavailable" : "authentication_failed", status);
    if (clearFlow) response.headers.append("Set-Cookie", cookie(FLOW, "", 0));
    return response;
  };
  if (!flow || flow.purpose !== "flow" || !Number.isSafeInteger(flow.exp) ||
      typeof flow.nonce !== "string" || typeof flow.verifier !== "string") return invalid("flow_cookie");
  if (flow.exp <= now || flow.exp > now + MAX_FLOW) return invalid("flow_expired");
  // A stale tab must not erase the newer, still-valid login flow's cookie.
  if (url.searchParams.getAll("state").length !== 1 ||
      url.searchParams.get("state") !== flow.state) return invalid("state_mismatch", false);
  if (url.searchParams.getAll("code").length !== 1) return invalid("code_missing");
  const code = url.searchParams.get("code");
  if (!/^[A-Za-z0-9._~-]{1,2048}$/.test(code)) return invalid("code_format");
  let response;
  try {
    response = await fetcher(cfg.issuer + "/oauth2/token", {
      // Inspect but never follow an unexpected token-endpoint redirect.
      method: "POST", redirect: "manual", signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "authorization_code",
        client_id: cfg.clientId, client_secret: cfg.clientSecret, code,
        code_verifier: flow.verifier,
        redirect_uri: cfg.site + "/api/auth/callback" }).toString()
    });
  } catch { return invalid("token_fetch_exception"); }
  if (!(response instanceof Response)) return invalid("token_response_invalid");
  if (response.status >= 300 && response.status < 400) return invalid("token_exchange_redirect");
  if (!response.ok) return invalid("token_exchange_http");
  let body;
  try { body = await boundedProviderText(response, TOKEN_MAX_BYTES); }
  catch { return invalid("token_body_exception"); }
  if (body === null) return invalid("token_response_format");
  let tokenResponse;
  try { tokenResponse = JSON.parse(body); }
  catch { return invalid("token_json_invalid"); }
  const verified = await verifyId(tokenResponse?.id_token, cfg, flow.nonce, now, fetcher);
  if (!verified.claims) return invalid(verified.failure);
  let payload, sealed, previous;
  try {
    // The verified ID token establishes identity at login; the independently
    // revocable Piantee session has its own absolute lifetime. Never reuse
    // the provider token or extend the session on ordinary requests.
    const exp = now + MAX_SESSION;
    payload = { purpose: "session", sub: cfg.owner, iat: now, exp, id: random() };
    sealed = await seal(cfg, payload);
    previous = await signedOwnerSession(request, cfg, now);
  } catch { return invalid("session_create_exception"); }
  try {
    await registerOwnerSession(env.DB, payload, previous, now);
  } catch { return invalid("session_store_unavailable", true, 503); }
  return redirect(cfg.site + "/admin.html", [
    cookie(FLOW, "", 0), cookie(SESSION, sealed, payload.exp - now)
  ]);
}
