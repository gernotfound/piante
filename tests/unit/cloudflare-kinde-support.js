import assert from "node:assert/strict";
import worker from "../../cloudflare/worker/index.js";
import { database } from "./cloudflare-owner-support.js";

export const SITE = "https://piantee.example.test";
export const ISSUER = "https://piantee-tests.kinde.com";
export const OWNER = "kp_piantee_test_owner_1";
export const CLIENT = "piantee-only-client";
export const SECRET = Buffer.alloc(32, 21).toString("base64url");
export const KEY_ID = "aa:bb:cc:dd";

export async function fixture(t) {
  const pair = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048,
    publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
  const jwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
  const db = database();
  t.after(() => db.close());
  const env = { DB: db.d1, KINDE_ISSUER: ISSUER, KINDE_SITE_ORIGIN: SITE,
    KINDE_CLIENT_ID: CLIENT, KINDE_CLIENT_SECRET: "synthetic-client-secret",
    KINDE_OWNER_SUB: OWNER, KINDE_SESSION_KEY: SECRET };
  let authorizeUrl, claims = {}, jwksBroken = false, jwksFault = null,
    tokenBroken = false, tokenFault = null, tokenKeyId = KEY_ID;
  const originalFetch = globalThis.fetch;
  let tokenRequests = 0, jwksRequests = 0, cancelledBodies = 0;
  const oversized = size => new Response(new ReadableStream({
    start(controller) { controller.enqueue(new Uint8Array(size + 1)); },
    cancel() { cancelledBodies++; }
  }));
  const brokenBody = () => new Response(new ReadableStream({
    start(controller) { controller.error(Error("synthetic response body failure")); }
  }));
  const b64 = value => Buffer.from(JSON.stringify(value)).toString("base64url");
  async function signedId() {
    const now = Math.floor(Date.now() / 1000);
    const header = b64({ alg: "RS256", typ: "JWT", kid: tokenKeyId });
    const payload = b64({ iss: ISSUER, aud: [ISSUER], azp: CLIENT, sub: OWNER,
      iat: now - 2, exp: now + 600,
      nonce: authorizeUrl.searchParams.get("nonce"), ...claims });
    const value = header + "." + payload;
    const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", pair.privateKey,
      new TextEncoder().encode(value));
    return value + "." + Buffer.from(signature).toString("base64url");
  }
  globalThis.fetch = async (target, options = {}) => {
    if (target === ISSUER + "/oauth2/token") {
      tokenRequests++;
      assert.ok(options.signal instanceof AbortSignal);
      options.signal.throwIfAborted();
      assert.equal(options.method, "POST");
      assert.equal(options.redirect, "manual");
      const data = new URLSearchParams(options.body);
      assert.equal(data.get("client_id"), CLIENT);
      assert.equal(data.get("client_secret"), env.KINDE_CLIENT_SECRET);
      assert.equal(data.get("redirect_uri"), SITE + "/api/auth/callback");
      const pkce = Buffer.from(await crypto.subtle.digest("SHA-256",
        new TextEncoder().encode(data.get("code_verifier")))).toString("base64url");
      assert.equal(pkce, authorizeUrl.searchParams.get("code_challenge"));
      if (tokenFault === "fetch") throw Error("synthetic outbound network failure");
      if (tokenFault === "response") return {};
      if (tokenFault === "body") return brokenBody();
      if (tokenFault === "oversized") return oversized(32000);
      if (tokenFault === "redirect") return Response.redirect(ISSUER + "/login", 302);
      if (tokenFault === "json") return new Response("not-json", { status: 200 });
      if (tokenBroken) return Response.json({ error: "invalid_grant" }, { status: 400 });
      const idToken = await signedId();
      return Response.json({ id_token: tokenFault === "signature" ?
        idToken.replace(/\.([A-Za-z0-9_-]+)$/, (_, sig) =>
          "." + (sig[0] === "A" ? "B" : "A") + sig.slice(1)) : idToken });
    }
    if (target === ISSUER + "/.well-known/jwks") {
      jwksRequests++;
      assert.ok(options.signal instanceof AbortSignal);
      options.signal.throwIfAborted();
      // Production on compatibilityDate 2026-08-06 rejects redirect:"error" before fetch.
      assert.equal(options.redirect, "manual");
      if (jwksFault === "fetch") throw Error("synthetic JWKS fetch failure");
      if (jwksFault === "response") return {};
      if (jwksFault === "redirect") return Response.redirect(ISSUER + "/untrusted", 302);
      if (jwksFault === "body") return brokenBody();
      if (jwksFault === "oversized") return oversized(64000);
      if (jwksFault === "json") return new Response("invalid JSON", { status: 200 });
      if (jwksFault === "format") return Response.json({ keys: {} });
      if (jwksFault === "null_key") return Response.json({ keys: [null] });
      if (jwksFault === "import") return Response.json({ keys: [{ kty: "RSA",
        kid: KEY_ID, alg: "RS256", use: "sig", n: "!!!", e: "AQAB" }] });
      return jwksBroken ? new Response("offline", { status: 503 }) :
        Response.json({ keys: [{ kty: "RSA", n: jwk.n, e: jwk.e, kid: KEY_ID,
          alg: "RS256", use: "sig" }] });
    }
    throw Error("Unexpected request to " + target);
  };
  t.after(() => { globalThis.fetch = originalFetch; });
  const req = (path, init = {}) => new Request(SITE + path, init);
  const dispatch = (path, init = {}, settings = env) => worker.fetch(req(path, init), settings);
  async function start(settings = env) {
    const login = await dispatch("/api/auth/login", {}, settings);
    assert.equal(login.status, 303);
    authorizeUrl = new URL(login.headers.get("Location"));
    assert.equal(authorizeUrl.origin, ISSUER);
    assert.equal(authorizeUrl.pathname, "/oauth2/auth");
    assert.equal(authorizeUrl.searchParams.get("prompt"), "login");
    assert.equal(authorizeUrl.searchParams.get("code_challenge_method"), "S256");
    assert.equal(authorizeUrl.searchParams.get("client_id"), CLIENT);
    const flowCookie = login.headers.get("Set-Cookie");
    assert.match(flowCookie, /HttpOnly; Secure; SameSite=Lax/);
    return flowCookie.split(";")[0];
  }
  async function finish(flowCookie, state = authorizeUrl.searchParams.get("state")) {
    return dispatch("/api/auth/callback?code=valid_abc.123&state=" + encodeURIComponent(state),
      { headers: { Cookie: flowCookie } });
  }
  return { env, sql: db.sql, req, dispatch, start, finish,
    state: () => authorizeUrl.searchParams.get("state"),
    setClaims: v => { claims = v; }, setBadJwks: v => { jwksBroken = v; },
    setJwksFault: v => { jwksFault = v; },
    setBadToken: v => { tokenBroken = v; }, setTokenKeyId: v => { tokenKeyId = v; },
    setTokenFault: v => { tokenFault = v; },
    count: () => ({ tokenRequests, jwksRequests }),
    cancelled: () => cancelledBodies };
}
