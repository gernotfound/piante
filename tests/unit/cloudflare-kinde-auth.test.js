import test from "node:test";
import assert from "node:assert/strict";
import worker from "../../cloudflare/worker/index.js";
import { handleKindeAuth, verifyKindeOwner } from "../../cloudflare/worker/kinde-auth.js";

const SITE = "https://piantee.example.test";
const ISSUER = "https://piantee-tests.kinde.com";
const OWNER = "kp_piantee_test_owner_1";
const CLIENT = "piantee-only-client";
const SECRET = Buffer.alloc(32, 21).toString("base64url");
const KEY_ID = "aa:bb:cc:dd";

async function fixture(t) {
  const pair = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048,
    publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
  const jwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
  const env = { KINDE_ISSUER: ISSUER, KINDE_SITE_ORIGIN: SITE,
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
  return { env, req, dispatch, start, finish,
    state: () => authorizeUrl.searchParams.get("state"),
    setClaims: v => { claims = v; }, setBadJwks: v => { jwksBroken = v; },
    setJwksFault: v => { jwksFault = v; },
    setBadToken: v => { tokenBroken = v; }, setTokenKeyId: v => { tokenKeyId = v; },
    setTokenFault: v => { tokenFault = v; },
    count: () => ({ tokenRequests, jwksRequests }),
    cancelled: () => cancelledBodies };
}

test("Kinde: ID token con kid che contiene due punti, PKCE, nonce e owner verificati", async t => {
  const f = await fixture(t);
  assert.equal((await f.dispatch("/api/v1/admin/session")).status, 403);
  const pending = await f.start();
  const callback = await f.finish(pending);
  assert.equal(callback.status, 303);
  assert.equal(callback.headers.get("Location"), SITE + "/admin.html");
  const issued = callback.headers.getSetCookie();
  const session = issued.find(value => value.startsWith("__Host-piantee_session=")).split(";")[0];
  assert.ok(issued.some(value => value.startsWith("__Host-piantee_flow=;")));
  assert.match(session, /__Host-piantee_session=/);
  assert.equal((await f.dispatch("/api/v1/admin/session", { headers: { Cookie: session } })).status, 200);
  assert.equal((await f.dispatch("/api/v1/admin/session", {
    headers: { "Cf-Access-Jwt-Assertion": "forged", Authorization: "Bearer forged" }
  })).status, 403);
  assert.deepEqual(f.count(), { tokenRequests: 1, jwksRequests: 1 });
  const offOrigin = await f.dispatch("/api/auth/logout", { method: "POST",
    headers: { Origin: "https://other.example.test", Cookie: session } });
  assert.equal(offOrigin.status, 403);
  const logout = await f.dispatch("/api/auth/logout", { method: "POST",
    headers: { Origin: SITE, "Sec-Fetch-Site": "same-origin", Cookie: session } });
  assert.equal(logout.status, 200);
  assert.equal((await logout.json()).logoutUrl, ISSUER + "/logout?redirect=" +
    encodeURIComponent(SITE + "/"));
  assert.ok(logout.headers.getSetCookie().some(v => v.startsWith("__Host-piantee_session=;")));
});

test("Kinde: sub diverso, email non verificata e nonce errato non creano sessioni", async t => {
  const f = await fixture(t);
  for (const wrong of [
    { sub: "kp_different_owner_2" }, { email_verified: false },
    { nonce: "forged-nonce" }, { aud: "another-application" },
    { azp: "another_application" },
    { iss: "https://another-tenant.kinde.com" }, { exp: 1 }
  ]) {
    const pending = await f.start();
    f.setClaims(wrong);
    const callback = await f.finish(pending);
    assert.equal(callback.status, 403);
    assert.equal(callback.headers.get("Set-Cookie")?.includes("__Host-piantee_session="), false);
    assert.equal((await f.dispatch("/api/v1/admin/session")).status, 403);
  }
  f.setClaims({});
  f.setBadJwks(true);
  assert.equal((await f.finish(await f.start())).status, 403);
  f.setBadJwks(false);
  f.setBadToken(true);
  assert.equal((await f.finish(await f.start())).status, 403);
  f.setBadToken(false);
  for (const id of ["", "unexpected", "x".repeat(129)]) {
    f.setTokenKeyId(id);
    assert.equal((await f.finish(await f.start())).status, 403);
  }
});

test("Kinde: state mancante o manipolato, cookie falso, origine alternativa e config assente negati", async t => {
  const f = await fixture(t);
  const pending = await f.start();
  assert.equal((await f.finish(pending, "wrong-state")).status, 403);
  // The final base64url character has unused bits; change significant HMAC bits.
  const forgedCookie = pending.replace(/\.([A-Za-z0-9_-])/, (_, first) =>
    "." + (first === "A" ? "B" : "A"));
  assert.notEqual(forgedCookie, pending);
  assert.equal((await f.finish(forgedCookie)).status, 403);
  assert.equal((await f.dispatch("/api/auth/callback?code=abc")).status, 403);
  assert.equal((await f.dispatch("/api/auth/login", { method: "POST" })).status, 405);
  assert.equal((await f.dispatch("/api/auth/logout", { method: "GET" })).status, 405);
  assert.equal((await f.dispatch("/api/auth/login?q=other")).status, 400);
  assert.equal((await f.dispatch("/api/auth/login", {}, {})).status, 503);
  assert.equal((await f.dispatch("/api/auth/login", {}, { ...f.env,
    KINDE_ISSUER: "https://other.kinde.com.evil.test" })).status, 503);
  const foreign = new Request("https://preview.example.test/api/auth/login");
  assert.equal((await worker.fetch(foreign, f.env)).status, 403);
  const forged = new Request(SITE + "/api/v1/admin/session", {
    headers: { Cookie: "__Host-piantee_session=forged" }
  });
  assert.equal(await verifyKindeOwner(forged, f.env), false);
  assert.equal((await handleKindeAuth(f.req("/api/auth/callback?code=a&state=s"), f.env, {
    now: Math.floor(Date.now() / 1000) + 301
  })).status, 403);
});

test("Kinde: callback distingue le fasi del rifiuto senza registrare dati OAuth", async t => {
  const f = await fixture(t);
  const messages = [];
  t.mock.method(console, "warn", message => messages.push(message));

  assert.equal((await f.finish(await f.start(), "wrong-state")).status, 403);
  f.setBadToken(true);
  assert.equal((await f.finish(await f.start())).status, 403);
  f.setBadToken(false);
  f.setClaims({ sub: "kp_unexpected_owner" });
  assert.equal((await f.finish(await f.start())).status, 403);
  f.setClaims({ nonce: "unexpected" });
  assert.equal((await f.finish(await f.start())).status, 403);
  f.setClaims({ aud: "unrelated" });
  assert.equal((await f.finish(await f.start())).status, 403);
  f.setClaims({});
  f.setBadJwks(true);
  assert.equal((await f.finish(await f.start())).status, 403);

  assert.deepEqual(messages.map(message => JSON.parse(message)), [
    "state_mismatch", "token_exchange_http", "owner_subject", "nonce", "audience", "jwks_http"
  ].map(reason => ({ event: "piantee_kinde_callback_rejected", reason })));
  // The fixed-schema logs contain no state, code, nonce, subject, token or cookies.
  for (const message of messages) {
    assert.deepEqual(Object.keys(JSON.parse(message)).sort(), ["event", "reason"]);
  }
});

test("Kinde: JWKS non segue redirect; errori di rete, parsing e import falliscono chiusi", async t => {
  const f = await fixture(t);
  const messages = [];
  t.mock.method(console, "warn", message => messages.push(JSON.parse(message)));
  const realImport = crypto.subtle.importKey;
  t.mock.method(crypto.subtle, "importKey", (format, material, ...args) => {
    if (format === "jwk" && material.n === "!!!") throw Error("synthetic key import failure");
    return realImport.call(crypto.subtle, format, material, ...args);
  });
  for (const [fault, reason] of [
    ["fetch", "jwks_fetch_exception"], ["response", "jwks_response_invalid"],
    ["redirect", "jwks_redirect"], ["body", "jwks_body_exception"],
    ["json", "jwks_json_invalid"], ["format", "jwks_format"],
    ["null_key", "jwks_key"], ["import", "jwks_key_import_exception"]
  ]) {
    f.setJwksFault(fault);
    const response = await f.finish(await f.start());
    assert.equal(response.status, 403, fault);
    assert.deepEqual(await response.json(), { error: { code: "authentication_failed" } });
    assert.equal(response.headers.getSetCookie().some(c =>
      c.startsWith("__Host-piantee_session=")), false);
    assert.ok(response.headers.getSetCookie().some(c =>
      c.startsWith("__Host-piantee_flow=;")));
    assert.equal(messages.at(-1)?.reason, reason);
  }
  f.setJwksFault(null);
  assert.equal((await f.finish(await f.start())).status, 303);
  assert.deepEqual(messages.map(({ event, reason }) => ({ event, reason })), [
    "jwks_fetch_exception", "jwks_response_invalid", "jwks_redirect", "jwks_body_exception",
    "jwks_json_invalid", "jwks_format", "jwks_key", "jwks_key_import_exception"
  ].map(reason => ({ event: "piantee_kinde_callback_rejected", reason })));
  for (const message of messages) assert.deepEqual(Object.keys(message).sort(), ["event", "reason"]);
});

test("Kinde: eccezioni di rete, lettura, JSON e sessione hanno diagnostica distinta e falliscono chiuse", async t => {
  const f = await fixture(t);
  const messages = [];
  t.mock.method(console, "warn", message => messages.push(JSON.parse(message)));
  for (const [fault, reason] of [
    ["fetch", "token_fetch_exception"], ["response", "token_response_invalid"],
    ["body", "token_body_exception"], ["json", "token_json_invalid"],
    ["redirect", "token_exchange_redirect"], ["signature", "id_token_signature"]
  ]) {
    f.setTokenFault(fault);
    const response = await f.finish(await f.start());
    assert.equal(response.status, 403);
    assert.ok(response.headers.getSetCookie().some(v => v.startsWith("__Host-piantee_flow=;")));
    assert.equal(response.headers.getSetCookie().some(v => v.startsWith("__Host-piantee_session=")), false);
  }

  f.setTokenFault(null);
  const pending = await f.start();
  const realSign = crypto.subtle.sign;
  t.mock.method(crypto.subtle, "sign", (algorithm, ...args) => {
    if (algorithm === "HMAC" || algorithm?.name === "HMAC") {
      throw Error("synthetic session signing failure");
    }
    return realSign.call(crypto.subtle, algorithm, ...args);
  });
  assert.equal((await f.finish(pending)).status, 403);
  assert.deepEqual(messages, [
    "token_fetch_exception", "token_response_invalid", "token_body_exception",
    "token_json_invalid", "token_exchange_redirect", "id_token_signature", "session_create_exception"
  ].map(reason => ({ event: "piantee_kinde_callback_rejected", reason })));
});

test("Kinde: il callback di una scheda obsoleta non cancella il flow della scheda nuova", async t => {
  const f = await fixture(t);
  const firstCookie = await f.start();
  const firstState = f.state();
  const newestCookie = await f.start();
  const staleCallback = await f.finish(newestCookie, firstState);
  assert.equal(staleCallback.status, 403);
  assert.equal(staleCallback.headers.has("Set-Cookie"), false);
  assert.equal((await f.finish(newestCookie)).status, 303);
  assert.notEqual(firstCookie, newestCookie);
});


test("Kinde: risposte eccessive annullano lo stream senza creare sessione; nuovo login recuperabile", async t => {
  const f = await fixture(t);
  const logs = [];
  t.mock.method(console, "warn", message => logs.push(JSON.parse(message)));
  f.setTokenFault("oversized");
  const token = await f.finish(await f.start());
  assert.equal(token.status, 403);
  assert.ok(!token.headers.getSetCookie().some(c => c.startsWith("__Host-piantee_session=")));
  assert.equal(f.cancelled(), 1);
  assert.deepEqual(f.count(), { tokenRequests: 1, jwksRequests: 0 });
  f.setTokenFault(null);
  f.setJwksFault("oversized");
  const jwks = await f.finish(await f.start());
  assert.equal(jwks.status, 403);
  assert.ok(!jwks.headers.getSetCookie().some(c => c.startsWith("__Host-piantee_session=")));
  assert.equal(f.cancelled(), 2);
  assert.deepEqual(logs.map(x => x.reason), ["token_response_format", "jwks_format"]);
  f.setJwksFault(null);
  assert.equal((await f.finish(await f.start())).status, 303);
});

test("Kinde: il timeout del provider non viene ritentato e non crea una sessione", async t => {
  const f = await fixture(t);
  const logs = [];
  t.mock.method(console, "warn", message => logs.push(JSON.parse(message)));
  let call = 0, abortAt = 1;
  t.mock.method(AbortSignal, "timeout", ms => {
    assert.equal(ms, 10000);
    call++;
    return call === abortAt ? AbortSignal.abort(new DOMException("Timeout", "TimeoutError")) :
      new AbortController().signal;
  });
  const token = await f.finish(await f.start());
  assert.equal(token.status, 403);
  assert.ok(!token.headers.getSetCookie().some(c => c.startsWith("__Host-piantee_session=")));
  assert.deepEqual(f.count(), { tokenRequests: 1, jwksRequests: 0 });
  abortAt = 3;
  const jwks = await f.finish(await f.start());
  assert.equal(jwks.status, 403);
  assert.ok(!jwks.headers.getSetCookie().some(c => c.startsWith("__Host-piantee_session=")));
  assert.deepEqual(f.count(), { tokenRequests: 2, jwksRequests: 1 });
  assert.deepEqual(logs.map(x => x.reason), ["token_fetch_exception", "jwks_fetch_exception"]);
  abortAt = -1;
  assert.equal((await f.finish(await f.start())).status, 303);
});


test("Kinde: cookie firmati scaduti, origin alternativi e D1 assente restano chiusi", async t => {
  const f = await fixture(t);
  const now = Math.floor(Date.now() / 1000);
  const key = await crypto.subtle.importKey("raw", Buffer.alloc(32, 21),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const makeCookie = async payload => {
    const encoded = Buffer.from(JSON.stringify(payload)).toString("base64url");
    const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(encoded));
    return "__Host-piantee_session=" + encoded + "." + Buffer.from(mac).toString("base64url");
  };
  const good = { purpose: "session", sub: OWNER, iat: now - 2, exp: now + 600 };
  const valid = await makeCookie(good);
  const request = (cookie, site = SITE) => new Request(site + "/api/v1/admin/session",
    { headers: { Cookie: cookie } });
  assert.equal(await verifyKindeOwner(request(valid), f.env, now), true);
  assert.equal((await f.dispatch("/api/v1/admin/session", { headers: { Cookie: valid } })).status, 200);
  for (const payload of [
    { ...good, purpose: "flow" },
    { ...good, sub: "kp_another_owner_1234" },
    { ...good, exp: now },
    // Dispatch uses the live clock, which can cross a one-second boundary after "now".
    { ...good, iat: now + 120 },
    { ...good, iat: now - 3601, exp: now + 1 },
    { ...good, iat: "not-an-integer" },
    { ...good, exp: now + 3601 }
  ]) {
    const cookie = await makeCookie(payload);
    assert.equal(await verifyKindeOwner(request(cookie), f.env, now), false);
    assert.equal((await f.dispatch("/api/v1/admin/session", { headers: { Cookie: cookie } })).status, 403);
  }
  assert.equal(await verifyKindeOwner(request(valid + "; " + valid), f.env, now), false,
    "Duplicate session cookies must fail closed");
  assert.equal(await verifyKindeOwner(request(valid, "https://preview.example.test"), f.env, now), false);
  assert.equal(await verifyKindeOwner(request(valid), { ...f.env,
    KINDE_SESSION_KEY: Buffer.alloc(32, 22).toString("base64url") }, now), false);
  assert.equal((await f.dispatch("/api/v1/admin/specimens", { headers: { Cookie: valid } })).status, 503,
    "A valid owner without a D1 binding must receive a failure, never an empty inventory");
  assert.equal((await f.dispatch("/api/v1/admin/specimens")).status, 403,
    "An unauthenticated caller must not reach D1");
});
