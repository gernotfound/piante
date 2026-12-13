import { fixtureWrite } from "../support/sqlite-fixture-grant.js";
import test from "node:test";
import assert from "node:assert/strict";
import { fixture, SITE, ISSUER, OWNER } from "./cloudflare-kinde-support.js";
import { handleKindeAuth, verifyKindeOwner } from "../../cloudflare/worker/kinde-auth.js";
import worker from "../../cloudflare/worker/index.js";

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
  assert.equal((await f.dispatch("/api/v1/admin/session", { headers: { Cookie: session } })).status, 403);
  assert.equal(f.sql.prepare("SELECT count(*) AS n FROM owner_sessions").get().n, 0);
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
  const good = { purpose: "session", sub: OWNER, iat: now - 2, exp: now + 600,
    id: Buffer.alloc(32, 19).toString("base64url") };
  const hash = Buffer.from(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(good.id))).toString("hex");
  fixtureWrite(f.sql,()=>f.sql.prepare("INSERT INTO owner_sessions(session_hash,expires_at) VALUES (?,?)").run(hash,good.exp));
  const valid = await makeCookie(good);
  const request = (cookie, site = SITE) => new Request(site + "/api/v1/admin/session",
    { headers: { Cookie: cookie } });
  assert.equal(await verifyKindeOwner(request(valid), f.env, now), true);
  assert.equal((await f.dispatch("/api/v1/admin/session", { headers: { Cookie: valid } })).status, 200);
  for (const payload of [
    { ...good, purpose: "flow" },
    { ...good, id: undefined },
    { ...good, id: Buffer.alloc(32, 20).toString("base64url") },
    { ...good, exp: good.exp + 1 },
    { ...good, sub: "kp_another_owner_1234" },
    { ...good, exp: now },
    // Dispatch uses the live clock, which can cross a one-second boundary after "now".
    { ...good, iat: now + 120 },
    { ...good, iat: now - 2592001, exp: now + 1 },
    { ...good, iat: "not-an-integer" },
    { ...good, exp: now + 2592001 }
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
  assert.equal((await f.dispatch("/api/v1/admin/specimens", { headers: { Cookie: valid } }, { ...f.env, DB: undefined })).status, 503,
    "A signed session without a D1 binding must receive a failure, never an empty inventory");
  assert.equal((await f.dispatch("/api/v1/admin/session", { headers: { Cookie: valid } }, { ...f.env, DB: undefined })).status, 503);
  assert.equal((await f.dispatch("/api/v1/admin/specimens")).status, 403,
    "An unauthenticated caller must not reach D1");
});

test("Kinde: callback browser fallito recupera senza URL OAuth e senza invalidare altri flow", async t => {
  const f = await fixture(t);
  const oldFlow = await f.start();
  const firstState = f.state();
  const newestFlow = await f.start();
  const newestState = f.state();
  const stale = await f.dispatch("/api/auth/callback?code=unused-code&state=" + firstState, {
    headers: { Cookie: newestFlow, Accept: "text/html" }
  });
  assert.equal(stale.status, 303);
  assert.equal(stale.headers.get("Location"), SITE + "/admin.html?auth=failed");
  assert.equal(stale.headers.get("Set-Cookie"), null, "A stale tab must not erase the current login flow");
  assert.equal(stale.headers.get("Location").includes("unused-code"), false);
  assert.notEqual(oldFlow, newestFlow);

  const refused = await f.dispatch("/api/auth/callback?error=access_denied&state=" + newestState, {
    headers: { Cookie: newestFlow, Accept: "text/html" }
  });
  assert.equal(refused.status, 303);
  assert.equal(refused.headers.get("Location"), SITE + "/admin.html?auth=failed");
  assert.ok(refused.headers.getSetCookie().some(c => c.startsWith("__Host-piantee_flow=;")));
  assert.ok(!refused.headers.getSetCookie().some(c => c.startsWith("__Host-piantee_session=")));

  assert.equal((await f.finish(await f.start())).status, 303, "A fresh code and PKCE flow recovers");
});

test("Kinde: i log applicativi del callback contengono solo categorie di errore", async t => {
  const f = await fixture(t);
  const warnings = [];
  t.mock.method(console,"warn",(...args)=>warnings.push(args));
  const flow = await f.start();
  const invalid = await f.dispatch("/api/auth/callback?code=PRIVATE_CODE&state=PRIVATE_STATE", {
    headers: { Cookie: flow, Accept: "text/html" }
  });
  assert.equal(invalid.status,303);
  f.setTokenFault("fetch");
  assert.equal((await f.finish(flow)).status,403);
  assert.deepEqual(warnings.map(args => args.map(arg=>JSON.parse(arg))), [
    [{event:"piantee_kinde_callback_rejected",reason:"state_mismatch"}],
    [{event:"piantee_kinde_callback_rejected",reason:"token_fetch_exception"}]
  ]);
});

test("Kinde: logout concorrente e idempotente, copie revocate e sessioni indipendenti", async t => {
  const f = await fixture(t);
  const issue = async () => {
    const response = await f.finish(await f.start());
    assert.equal(response.status,303);
    return response.headers.getSetCookie().find(c=>c.startsWith("__Host-piantee_session=")).split(";")[0];
  };
  const first = await issue(), second = await issue();
  assert.notEqual(first,second);
  const check = cookie => f.dispatch("/api/v1/admin/session",{headers:{Cookie:cookie}});
  const logout = cookie => f.dispatch("/api/auth/logout",{method:"POST",headers:{Cookie:cookie,Origin:SITE}});
  assert.equal((await check(first)).status,200);
  assert.equal((await check(second)).status,200);
  assert.equal(f.sql.prepare("SELECT count(*) AS n FROM owner_sessions").get().n,2);
  assert.equal((await logout(first+"; "+second)).status,400);
  assert.equal((await check(first)).status,200);
  const results = await Promise.all([logout(first),logout(first)]);
  assert.ok(results.every(response=>response.status===200));
  assert.equal((await check(first)).status,403);
  assert.equal((await check(second)).status,200);
  const replay = await f.dispatch("/api/v1/admin/taxa",{method:"POST",headers:{Cookie:first,Origin:SITE,"Content-Type":"application/json"},body:JSON.stringify({name:"Replay"})});
  assert.equal(replay.status,403);
  assert.equal(f.sql.prepare("SELECT count(*) AS n FROM taxa").get().n,0);
  assert.equal((await logout(first)).status,200);
  assert.equal(f.sql.prepare("SELECT count(*) AS n FROM owner_sessions").get().n,1);
});

test("Kinde: D1 indisponibile non autorizza, non conferma logout e non emette cookie", async t => {
  const f = await fixture(t);
  const original = f.env.DB;
  const issued = await f.finish(await f.start());
  const cookie = issued.headers.getSetCookie().find(c=>c.startsWith("__Host-piantee_session=")).split(";")[0];
  const check = () => f.dispatch("/api/v1/admin/session",{headers:{Cookie:cookie}});
  const logout = () => f.dispatch("/api/auth/logout",{method:"POST",headers:{Cookie:cookie,Origin:SITE}});
  f.env.DB = {prepare(){throw new Error("PRIVATE_DB_ERROR");}};
  const blocked = await check();
  assert.equal(blocked.status,503);
  assert.deepEqual(await blocked.json(),{error:{code:"service_unavailable"}});
  const failed = await logout();
  assert.equal(failed.status,503);
  assert.equal(failed.headers.has("Set-Cookie"),false);
  const callback = await f.finish(await f.start());
  assert.equal(callback.status,503);
  assert.ok(!callback.headers.getSetCookie().some(c=>c.startsWith("__Host-piantee_session=")));
  f.env.DB = original;
  assert.equal((await check()).status,200);
  assert.equal((await logout()).status,200);
  assert.equal((await check()).status,403);
});

test("Kinde: nuovo login nello stesso browser revoca la sessione sostituita e pulisce le scadute", async t => {
  const f = await fixture(t);
  const first = await f.finish(await f.start());
  const old = first.headers.getSetCookie().find(c=>c.startsWith("__Host-piantee_session=")).split(";")[0];
  fixtureWrite(f.sql,()=>f.sql.prepare("INSERT INTO owner_sessions(session_hash,expires_at) VALUES (?,?)").run("f".repeat(64),1));
  const flow = await f.start();
  const response = await f.dispatch("/api/auth/callback?code=valid_abc.123&state="+encodeURIComponent(f.state()),{headers:{Cookie:flow+"; "+old}});
  assert.equal(response.status,303);
  const fresh = response.headers.getSetCookie().find(c=>c.startsWith("__Host-piantee_session=")).split(";")[0];
  assert.notEqual(old,fresh);
  const check = cookie => f.dispatch("/api/v1/admin/session",{headers:{Cookie:cookie}});
  assert.equal((await check(old)).status,403);
  assert.equal((await check(fresh)).status,200);
  assert.equal(f.sql.prepare("SELECT count(*) AS n FROM owner_sessions").get().n,1);
});

test("Kinde: perdita della ricevuta di revoca non rende riutilizzabile una sessione", async t => {
  const f = await fixture(t);
  const response = await f.finish(await f.start());
  const cookie = response.headers.getSetCookie().find(c=>c.startsWith("__Host-piantee_session=")).split(";")[0];
  const db = f.env.DB;
  f.env.DB = {prepare:db.prepare.bind(db),async batch(statements) {
    await db.batch(statements);
    throw new Error("synthetic response lost after commit");
  }};
  const logout = () => f.dispatch("/api/auth/logout",{method:"POST",headers:{Cookie:cookie,Origin:SITE}});
  const ambiguous = await logout();
  assert.equal(ambiguous.status,503);
  assert.equal(ambiguous.headers.has("Set-Cookie"),false);
  assert.equal((await f.dispatch("/api/v1/admin/session",{headers:{Cookie:cookie}})).status,403);
  f.env.DB = db;
  assert.equal((await logout()).status,200);
});

test("Kinde: una registrazione fallita non revoca la sessione precedente",async t=>{
  const f=await fixture(t);
  const oldResponse=await f.finish(await f.start());
  const old=oldResponse.headers.getSetCookie().find(c=>c.startsWith("__Host-piantee_session=")).split(";")[0];
  f.sql.exec("CREATE TRIGGER synthetic_insert_failure BEFORE INSERT ON owner_sessions BEGIN SELECT RAISE(ABORT,'synthetic failure'); END;");
  const flow=await f.start();
  const rejected=await f.dispatch("/api/auth/callback?code=valid_abc.123&state="+encodeURIComponent(f.state()),{headers:{Cookie:flow+"; "+old}});
  assert.equal(rejected.status,503);
  assert.ok(!rejected.headers.getSetCookie().some(c=>c.startsWith("__Host-piantee_session=")));
  assert.equal((await f.dispatch("/api/v1/admin/session",{headers:{Cookie:old}})).status,200);
  assert.equal(f.sql.prepare("SELECT count(*) AS n FROM owner_sessions").get().n,1);
});

test("Kinde: cookie anonimo o non verificabile non consuma il registro D1",async t=>{
  const f=await fixture(t);
  let queries=0;
  f.env.DB={prepare(){queries++;throw new Error("unexpected database access");}};
  for(const headers of [{},{Cookie:"__Host-piantee_session=forged"}]){
    assert.equal((await f.dispatch("/api/v1/admin/session",{headers})).status,403);
    assert.equal((await f.dispatch("/api/v1/admin/specimens",{headers})).status,403);
  }
  assert.equal(queries,0);
});


test("Kinde: sessione locale assoluta di 30 giorni indipendente dal token iniziale, senza estensione implicita", async t => {
  const f = await fixture(t);
  const started = Math.floor(Date.now()/1000);
  f.setClaims({ exp: started + 60 });
  const result = await f.finish(await f.start());
  assert.equal(result.status, 303);
  const header = result.headers.getSetCookie().find(c=>c.startsWith("__Host-piantee_session="));
  assert.match(header,/; Path=\/; HttpOnly; Secure; SameSite=Lax; Max-Age=2592000$/);
  const cookie = header.split(";")[0];
  const payload = JSON.parse(Buffer.from(cookie.split("=")[1].split(".")[0],"base64url").toString("utf8"));
  assert.equal(payload.exp-payload.iat,2592000);
  assert.ok(payload.iat>=started);
  assert.equal(f.sql.prepare("SELECT expires_at FROM owner_sessions").get().expires_at,payload.exp);
  const req = f.req("/api/v1/admin/session",{headers:{Cookie:cookie}});
  for(const now of [started+61,payload.iat+3601,payload.exp-1])
    assert.equal(await verifyKindeOwner(req,f.env,now),true);
  assert.equal(await verifyKindeOwner(req,f.env,payload.exp),false);
  assert.deepEqual(f.count(),{tokenRequests:1,jwksRequests:1});
  assert.equal(f.sql.prepare("SELECT expires_at FROM owner_sessions").get().expires_at,payload.exp);
  const logout=await f.dispatch("/api/auth/logout",{method:"POST",headers:{Cookie:cookie,Origin:SITE}});
  assert.equal(logout.status,200);
  assert.equal(await verifyKindeOwner(req,f.env,payload.iat+3601),false);
  assert.equal(f.sql.prepare("SELECT count(*) AS n FROM owner_sessions").get().n,0);
});

test("Kinde: anche una sessione firmata e registrata oltre 30 giorni è negata", async t => {
  const f=await fixture(t);
  const now=Math.floor(Date.now()/1000);
  const payload={purpose:"session",sub:OWNER,iat:now,exp:now+2592001,id:Buffer.alloc(32,23).toString("base64url")};
  const key=await crypto.subtle.importKey("raw",Buffer.alloc(32,21),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
  const encoded=Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig=await crypto.subtle.sign("HMAC",key,new TextEncoder().encode(encoded));
  const hash=Buffer.from(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(payload.id))).toString("hex");
  fixtureWrite(f.sql,()=>f.sql.prepare("INSERT INTO owner_sessions(session_hash,expires_at) VALUES (?,?)").run(hash,payload.exp));
  const cookie="__Host-piantee_session="+encoded+"."+Buffer.from(sig).toString("base64url");
  assert.equal(await verifyKindeOwner(f.req("/api/v1/admin/session",{headers:{Cookie:cookie}}),f.env,now),false);
});
