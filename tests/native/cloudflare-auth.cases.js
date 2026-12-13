import test from "node:test";
import assert from "node:assert/strict";
import { createFetchMock } from "miniflare";
import { setup, get, ownerSessionCookie } from "./support.js";

test("workerd: logout owner cancella i cookie e blocca richieste CSRF", async t => {
  const { worker, db } = await setup(t, { owner: true });
  const session = await ownerSessionCookie(db);
  const route = "https://piantee.example.test/api/auth/logout";
  const before = await get(worker, "/api/v1/admin/session", { headers: { Cookie: session } });
  assert.equal(before.status, 200);
  for (const headers of [
    { Cookie: session },
    { Cookie: session, Origin: "https://other.example.test" },
    { Cookie: session, Origin: "https://piantee.example.test", "Sec-Fetch-Site": "cross-site" }
  ]) {
    const rejected = await worker.dispatchFetch(route, { method: "POST", headers });
    assert.equal(rejected.status, 403);
    assert.equal(rejected.headers.getSetCookie().length, 0);
  }
  assert.equal((await worker.dispatchFetch(route)).status, 405);

  const response = await worker.dispatchFetch(route, { method: "POST", headers: {
    Cookie: session, Origin: "https://piantee.example.test", "Sec-Fetch-Site": "same-origin"
  } });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    logoutUrl: "https://piantee-native.kinde.com/logout?redirect=" +
      encodeURIComponent("https://piantee.example.test/")
  });
  for (const name of ["__Host-piantee_session", "__Host-piantee_flow"]) {
    const cleared = response.headers.getSetCookie().find(value => value.startsWith(name + "=;"));
    assert.ok(cleared, "Il logout deve cancellare " + name);
    assert.match(cleared, /Path=\/; HttpOnly; Secure; SameSite=Lax; Max-Age=0/);
  }
  assert.equal((await get(worker, "/api/v1/admin/session")).status, 403);
  assert.equal((await get(worker, "/api/v1/admin/session",{headers:{Cookie:session}})).status,403,
    "Una copia sottratta non deve più accedere dopo il logout");
  assert.equal((await db.prepare("SELECT count(*) AS n FROM owner_sessions").first()).n,0);
});


test("workerd: login Kinde mockato con verifica firma e limite risposta token reale", async t => {
  const fetchMock = createFetchMock();
  fetchMock.disableNetConnect();
  const { worker, db } = await setup(t, { owner: true, fetchMock });
  const issuer = "https://piantee-native.kinde.com", site = "https://piantee.example.test";
  const origin = fetchMock.get(issuer);
  const key = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048,
    publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
  const jwk = await crypto.subtle.exportKey("jwk", key.publicKey);
  const b64 = value => Buffer.from(JSON.stringify(value)).toString("base64url");
  async function start() {
    const login = await worker.dispatchFetch(site + "/api/auth/login", { redirect: "manual" });
    assert.equal(login.status, 303);
    return { url: new URL(login.headers.get("Location")),
      cookie: login.headers.getSetCookie()[0].split(";")[0] };
  }
  async function callback(flow) {
    return worker.dispatchFetch(site + "/api/auth/callback?code=synthetic_code&state=" +
      encodeURIComponent(flow.url.searchParams.get("state")), { redirect: "manual", headers: { Cookie: flow.cookie } });
  }
  origin.intercept({ method: "POST", path: "/oauth2/token" }).reply(200, "x".repeat(32001));
  const tooLarge = await callback(await start());
  assert.equal(tooLarge.status, 403);
  assert.ok(!tooLarge.headers.getSetCookie().some(c => c.startsWith("__Host-piantee_session=")));
  const flow = await start();
  const now = Math.floor(Date.now() / 1000);
  const input = b64({ alg: "RS256", kid: "native:key" }) + "." + b64({
    iss: issuer, aud: [issuer], azp: "piantee-native", sub: "kp_native_owner12345",
    nonce: flow.url.searchParams.get("nonce"), iat: now - 2, exp: now + 600
  });
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key.privateKey, new TextEncoder().encode(input));
  origin.intercept({ method: "POST", path: "/oauth2/token" }).reply(200,
    JSON.stringify({ id_token: input + "." + Buffer.from(sig).toString("base64url") }));
  origin.intercept({ method: "GET", path: "/.well-known/jwks" }).reply(200,
    JSON.stringify({ keys: [{ ...jwk, kid: "native:key", alg: "RS256", use: "sig" }] }));
  const accepted = await callback(flow);
  assert.equal(accepted.status, 303);
  const session = accepted.headers.getSetCookie().find(c => c.startsWith("__Host-piantee_session="));
  assert.ok(session);
  assert.match(session,/; Max-Age=2592000$/);
  const cookie = session.split(";")[0];
  assert.equal((await get(worker, "/api/v1/admin/session", { headers: { Cookie: cookie } })).status, 200);
  const post = (path, data, extra = {}) => get(worker, path, {
    method: "POST",
    headers: { Cookie: cookie, Origin: site, "Content-Type": "application/json", ...extra },
    body: JSON.stringify(data)
  });
  const denied = await post("/api/v1/admin/taxa", { name: "Non deve essere creata" },
    { Origin: "https://other.example.test" });
  assert.equal(denied.status, 403);
  const taxon = await post("/api/v1/admin/taxa", { name: "Specie di prova" });
  assert.equal(taxon.status, 201);
  const plant = await post("/api/v1/admin/specimens", { display_label:"Pianta sintetica",taxon_id: taxon.body.id,
    internal_notes: "NOTA PRIVATA" });
  assert.equal(plant.status, 201);
  assert.equal((await db.prepare("SELECT count(*) AS n FROM specimens").first()).n, 1);
  assert.equal((await get(worker, "/api/v1/catalog")).body.items.length, 0,
    "Il CRUD autenticato non rende pubbliche le note prima della pubblicazione");
  assert.equal((await get(worker, "/api/v1/admin/specimens", { headers: { Cookie: cookie } })).body.items[0].id,
    plant.body.id);
  const logout = await get(worker, "/api/auth/logout", { method: "POST",
    headers: { Cookie: cookie, Origin: site } });
  assert.equal(logout.status, 200);
  assert.ok(logout.headers.getSetCookie().some(c => c.startsWith("__Host-piantee_session=;")));
  assert.equal((await get(worker, "/api/v1/admin/session")).status, 403);
  assert.equal((await get(worker, "/api/v1/admin/session",{headers:{Cookie:cookie}})).status,403);
  assert.equal((await db.prepare("SELECT count(*) AS n FROM owner_sessions").first()).n,0);

  // A fresh OAuth flow must work after clearing the browser cookie.
  const secondFlow = await start();
  const renewedPayload = b64({ alg: "RS256", kid: "native:key" }) + "." + b64({
    iss: issuer, aud: [issuer], azp: "piantee-native", sub: "kp_native_owner12345",
    nonce: secondFlow.url.searchParams.get("nonce"), iat: now - 2, exp: now + 600
  });
  const renewedSig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key.privateKey,
    new TextEncoder().encode(renewedPayload));
  origin.intercept({ method: "POST", path: "/oauth2/token" }).reply(200,
    JSON.stringify({ id_token: renewedPayload + "." + Buffer.from(renewedSig).toString("base64url") }));
  origin.intercept({ method: "GET", path: "/.well-known/jwks" }).reply(200,
    JSON.stringify({ keys: [{ ...jwk, kid: "native:key", alg: "RS256", use: "sig" }] }));
  const renewed = await callback(secondFlow);
  assert.equal(renewed.status, 303);
  const renewedCookie = renewed.headers.getSetCookie()
    .find(c => c.startsWith("__Host-piantee_session="))?.split(";")[0];
  assert.ok(renewedCookie);
  assert.notEqual(renewedCookie, cookie);
  assert.equal((await get(worker, "/api/v1/admin/session",
    { headers: { Cookie: renewedCookie } })).status, 200);
});

test("workerd + D1: revoca atomica, doppio logout e registro indisponibile",async t=>{
  const {worker,db}=await setup(t,{owner:true});
  const first=await ownerSessionCookie(db),other=await ownerSessionCookie(db);
  const check=Cookie=>get(worker,"/api/v1/admin/session",{headers:{Cookie}});
  const logout=Cookie=>get(worker,"/api/auth/logout",{method:"POST",headers:{Cookie,Origin:"https://piantee.example.test"}});
  const results=await Promise.all([logout(first),logout(first)]);
  assert.ok(results.every(x=>x.status===200));
  assert.equal((await check(first)).status,403);
  assert.equal((await check(other)).status,200);
  await db.prepare("DROP TABLE owner_sessions").run();
  assert.equal((await check(other)).status,503);
  const failed=await logout(other);
  assert.equal(failed.status,503);
  assert.equal(failed.headers.getSetCookie().length,0);
  assert.equal((await get(worker,"/api/v1/catalog")).status,200);
});
