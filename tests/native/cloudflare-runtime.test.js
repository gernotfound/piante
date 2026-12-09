import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Miniflare, createFetchMock } from "miniflare";

const workerPath = fileURLToPath(new URL("../../cloudflare/worker/index.js", import.meta.url));
const schema = readFileSync(new URL("../../cloudflare/migrations/0001_initial.sql", import.meta.url), "utf8") + "\n" +
  readFileSync(new URL("../../cloudflare/migrations/0002_publication_version.sql", import.meta.url), "utf8");
const NOW = "2026-11-13T10:00:00.000Z";

function simulator({ withDb = true, owner = false, fetchMock } = {}) {
  return new Miniflare({
    scriptPath: workerPath,
    modules: true,
    modulesRules: [{ type: "ESModule", include: ["**/*.js"] }],
    // The pinned stable workerd build supports dates up to 2026-08-06.
    compatibilityDate: "2026-08-06",
    ...(fetchMock ? { fetchMock } : {}),
    ...(withDb ? { d1Databases: { DB: "00000000-0000-4000-8000-000000000047" } } : {}),
    ...(owner ? { bindings: {
      KINDE_ISSUER: "https://piantee-native.kinde.com",
      KINDE_SITE_ORIGIN: "https://piantee.example.test",
      KINDE_CLIENT_ID: "piantee-native",
      KINDE_CLIENT_SECRET: "synthetic-client-secret",
      KINDE_OWNER_SUB: "kp_native_owner12345",
      KINDE_SESSION_KEY: Buffer.alloc(32, 13).toString("base64url")
    } } : {})
  });
}

async function setup(t, { withDb = true, owner = false, fetchMock } = {}) {
  const worker = simulator({ withDb, owner, fetchMock });
  t.after(() => worker.dispose());
  if (!withDb) return { worker };
  const db = await worker.getD1Database("DB");
  // D1.exec interprets multiline statements as separate queries. The v1
  // migration contains only top-level CREATE TABLE/INDEX/TRIGGER/VIEW statements.
  // Prepare each complete statement without modifying the source migration.
  const executable = schema.split(/\r?\n/)
    .filter(line => !line.trimStart().startsWith("--")).join("\n");
  const statements = executable.split(/(?=^CREATE (?:TABLE|INDEX|TRIGGER|VIEW)\b)/gm)
    .map(statement => statement.trim()).filter(Boolean);
  assert.equal(statements.length, 27, "Review the loader when migration v1 changes");
  assert.ok(statements.every(statement => /^CREATE (?:TABLE|INDEX|TRIGGER|VIEW)\b/.test(statement)
    && statement.endsWith(";")), "Unexpected SQL in initial migration");
  const applied = await db.batch(statements.map(statement =>
    db.prepare(statement.replace(/\r?\n/g, " "))));
  assert.equal(applied.length, statements.length);
  assert.ok(applied.every(result => result.success === true));
  return { worker, db };
}

async function get(worker, path, init) {
  const response = await worker.dispatchFetch("https://piantee.example.test" + path, init);
  return { status: response.status, headers: response.headers, body: await response.json() };
}

async function ownerSessionCookie() {
  const now = Math.floor(Date.now() / 1000);
  const payload = Buffer.from(JSON.stringify({ purpose: "session",
    sub: "kp_native_owner12345", iat: now - 2, exp: now + 600 })).toString("base64url");
  const key = await crypto.subtle.importKey("raw", Buffer.alloc(32, 13),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload));
  return "__Host-piantee_session=" + payload + "." + Buffer.from(sig).toString("base64url");
}

async function seed(db) {
  const tables = [
    ["taxon-1", "Pianta_%!", "pianta-1", "Fruttifere"],
    ["taxon-2", "Pianta privata", "pianta-2", "SEGRETO"],
    ["taxon-3", "Seconda pianta", "pianta-3", "fruttifere"]
  ];
  const statements = [];
  for (let i = 0; i < tables.length; i++) {
    const [id, name, key, category] = tables[i];
    const specimenId = "plant-" + String(i + 1);
    const code = "T" + String(i + 1).padStart(5, "0");
    statements.push(
      db.prepare("INSERT INTO taxa (id,kind,name,name_key,category,created_at,updated_at) VALUES (?,'unverified',?,?,?,?,?)")
        .bind(id, name, key, category, NOW, NOW),
      db.prepare("INSERT INTO specimen_code_reservations (code,specimen_id,reserved_at) VALUES (?,?,?)")
        .bind(code, specimenId, NOW),
      db.prepare("INSERT INTO specimens (id,taxon_id,code,internal_notes,created_at,updated_at) VALUES (?,?,?,?,?,?)")
        .bind(specimenId, id, code, "NOTE_PRIVATE_CONFIDENTIAL", NOW, NOW)
    );
    if (i !== 1) {
      statements.push(
        db.prepare("INSERT INTO public_listings (specimen_id,summary,published_at,updated_at) VALUES (?,?,?,?)")
          .bind(specimenId, "Pubblicata", NOW, NOW)
      );
    }
  }
  const result = await db.batch(statements);
  assert.equal(result.length, statements.length);
  assert.ok(result.every(item => item.success === true));
}

test("workerd + D1: filtro freddo usa solo record pubblici e soglie esplicite", async t => {
  const { worker, db } = await setup(t);
  await seed(db);
  await db.prepare("UPDATE taxa SET cold_min_c=-5 WHERE id='taxon-1'").run();
  await db.prepare("UPDATE taxa SET cold_min_c=0 WHERE id='taxon-3'").run();
  const ids = async value => {
    const out = await get(worker, "/api/v1/catalog?cold_at_c=" + value);
    assert.equal(out.status, 200);
    return out.body.items.map(item => item.id);
  };
  assert.deepEqual(await ids("-10"), []);
  assert.deepEqual(await ids("-5"), ["plant-1"]);
  assert.deepEqual(await ids("0"), ["plant-3", "plant-1"]);
  assert.equal((await get(worker, "/api/v1/catalog?cold_at_c=-91")).status, 400);
});

test("workerd + D1: migration effettiva, catalogo realmente vuoto, policy privata chiusa", async t => {
  const { worker, db } = await setup(t);
  const tables = await db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'public_listings'").all();
  assert.deepEqual(tables.results.map(row => row.name), ["public_listings"]);
  const empty = await get(worker, "/api/v1/catalog");
  assert.equal(empty.status, 200);
  assert.deepEqual(empty.body, { items: [], nextCursor: null });
  assert.equal(empty.headers.get("Cache-Control"), "no-store, max-age=0");
  assert.equal((await get(worker, "/api/v1/catalog/categories")).status, 200);
  assert.deepEqual((await get(worker, "/api/v1/catalog/categories")).body, { categories: [] });
  assert.equal((await get(worker, "/api/v1/admin/plants", {
    headers: { "Cf-Access-Jwt-Assertion": "forged", Cookie: "CF_Authorization=fake" }
  })).status, 403);
  assert.equal((await get(worker, "/api/v1/admin/session")).status, 403);
  for (const path of ["/api/v1/admin/specimens", "/api/v1/admin/specimens/plant-1",
    "/api/v1/admin/taxa", "/api/v1/admin/taxa/taxon-1"]) {
    assert.equal((await get(worker, path)).status, 403);
    assert.equal((await get(worker, path, {
      headers: { "Cf-Access-Jwt-Assertion": "forged", Cookie: "CF_Authorization=fake" }
    })).status, 403);
  }
  assert.equal((await get(worker, "/api/v1/admin/session", {
    headers: { "Cf-Access-Jwt-Assertion": "forged" }
  })).status, 403);
  assert.equal((await get(worker, "/api/v1/missing")).status, 404);
});

test("workerd + D1: query pubblica, filtri, ritiro e protezione delle note", async t => {
  const { worker, db } = await setup(t);
  await seed(db);
  const all = await get(worker, "/api/v1/catalog");
  assert.equal(all.status, 200);
  assert.equal(all.body.items.length, 2);
  assert.equal(JSON.stringify(all.body).includes("NOTE_PRIVATE_CONFIDENTIAL"), false);
  assert.equal(JSON.stringify(all.body).includes("Pianta privata"), false);
  assert.deepEqual((await get(worker, "/api/v1/catalog/categories")).body, { categories: ["Fruttifere"] });
  assert.equal((await get(worker, "/api/v1/catalog?category=FRUTTIFERE")).body.items.length, 2);
  assert.deepEqual(
    (await get(worker, "/api/v1/catalog?q=%23T00001")).body.items.map(item => item.code),
    ["T00001"]
  );
  assert.deepEqual((await get(worker, "/api/v1/catalog?q=%23Pianta")).body.items, []);
  assert.deepEqual(
    (await get(worker, "/api/v1/catalog?q=%25")).body.items.map(item => item.code),
    ["T00001"]
  );
  const detail = await get(worker, "/api/v1/catalog/plant-1");
  assert.equal(detail.status, 200);
  assert.equal(JSON.stringify(detail.body).includes("NOTE_PRIVATE_CONFIDENTIAL"), false);
  await db.prepare("UPDATE taxa SET pollination='Autofertile' WHERE id='taxon-1'").run();
  assert.equal((await get(worker, "/api/v1/catalog?pollination=autofertile")).body.items.length, 1);
  assert.deepEqual((await get(worker, "/api/v1/catalog?pollination=incrociata")).body.items, []);
  assert.equal((await get(worker, "/api/v1/catalog?pollination=unknown")).status, 400);
  await db.prepare("DELETE FROM public_listings WHERE specimen_id = ?").bind("plant-1").run();
  assert.deepEqual((await get(worker, "/api/v1/catalog?pollination=autofertile")).body.items, [],
    "Un esemplare ritirato non deve apparire nel filtro");
  assert.equal((await get(worker, "/api/v1/catalog/plant-1")).status, 404);
  assert.equal((await get(worker, "/api/v1/catalog")).body.items.length, 1);
  assert.equal((await get(worker, "/api/v1/catalog?limit=0")).status, 400);
  assert.equal((await get(worker, "/api/v1/catalog", { method: "POST" })).status, 405);
});

test("workerd: un binding D1 mancante restituisce 503 e non catalogo vuoto", async t => {
  const { worker } = await setup(t, { withDb: false });
  assert.equal((await get(worker, "/api/v1/catalog")).status, 503);
  assert.equal((await get(worker, "/api/v1/catalog/categories")).status, 503);
  assert.equal((await get(worker, "/api/v1/admin")).status, 403);
});

test("workerd: logout owner cancella i cookie e blocca richieste CSRF", async t => {
  const { worker } = await setup(t, { withDb: false, owner: true });
  const session = await ownerSessionCookie();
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
  assert.equal((await get(worker, "/api/v1/admin/session")).status, 403,
    "Dopo la rimozione dei cookie il browser non deve più accedere all'area privata");
});


test("workerd + D1: API scrittura owner, CAS, trigger pubblicazione, rollback su FK",async t=>{
  const {worker,db}=await setup(t,{owner:true});
  const cookie=await ownerSessionCookie();
  const post=async(method,path,data,withSession=true)=>{
    const response=await worker.dispatchFetch("https://piantee.example.test"+path,{
      method,headers:{"Content-Type":"application/json",Origin:"https://piantee.example.test",
        ...(withSession?{Cookie:cookie}:{})},body:JSON.stringify(data)
    });
    return {status:response.status,body:await response.json()};
  };
  const prefix="/api/v1/admin/";
  assert.equal((await post("POST",prefix+"taxa",{name:"Mango"},false)).status,403);
  const taxon=await post("POST",prefix+"taxa",{name:"Mango",category:"Fruttifere"});
  assert.equal(taxon.status,201);
  const bad=await post("POST",prefix+"specimens",{taxon_id:"not-found"});
  assert.equal(bad.status,409);
  const reservationCount=await db.prepare("SELECT count(*) AS n FROM specimen_code_reservations").first();
  assert.equal(reservationCount.n,0,"Failed transactional insert cannot reserve a code");
  const plant=await post("POST",prefix+"specimens",{taxon_id:taxon.body.id,
    display_label:"Mango vaso",internal_notes:"NON PUBBLICA"});
  assert.equal(plant.status,201);
  const published=await post("PUT",prefix+"specimens/"+plant.body.id+"/publication",
    {version:1,summary:"Pianta fruttifera",photo_url:null});
  assert.equal(published.status,200);
  assert.equal(published.body.version,2);
  const page=await get(worker,"/api/v1/catalog");
  assert.equal(page.body.items.length,1);
  assert.equal(JSON.stringify(page.body).includes("NON PUBBLICA"),false);
  assert.equal((await post("PATCH",prefix+"specimens/"+plant.body.id,
    {version:1,display_label:"Tentativo obsoleto"})).status,409);
  const current=await db.prepare("SELECT version FROM specimens WHERE id=?").bind(plant.body.id).first();
  assert.equal(current.version,2);
  const lot=await post("POST",prefix+"seed-lots",{
    taxon_id:taxon.body.id,label:"Lotto Mango",private_notes:"LOTTO NON PUBBLICO"});
  assert.equal(lot.status,201);
  const record=await post("PATCH",prefix+"specimens/"+plant.body.id,{
    version:2,seed_lot_id:lot.body.id});
  assert.equal(record.status,200);
  const journal=await post("POST",prefix+"specimens/"+plant.body.id+"/journal",{
    kind:"Irrigazione",event_on:"2026-11-18",note:"NOTA PRIVATA GIORNALE"});
  assert.equal(journal.status,201);
  const journalRes=await get(worker,prefix+"specimens/"+plant.body.id+"/journal",{
    headers:{Cookie:cookie}});
  assert.equal(journalRes.status,200);
  assert.equal(journalRes.body.items.length,1);
  assert.equal(journalRes.body.items[0].note,"NOTA PRIVATA GIORNALE");
  const publicCatalog=await get(worker,"/api/v1/catalog");
  assert.equal(JSON.stringify(publicCatalog.body).includes("LOTTO NON PUBBLICO"),false);
  assert.equal(JSON.stringify(publicCatalog.body).includes("NOTA PRIVATA GIORNALE"),false);
});

test("workerd + D1: retry di creazioni con UUID non duplica codici o diario",async t=>{
  const {worker,db}=await setup(t,{owner:true});
  const cookie=await ownerSessionCookie(),base="/api/v1/admin/";
  const write=async(path,data)=>{
    const response=await get(worker,path,{method:"POST",headers:{
      Cookie:cookie,Origin:"https://piantee.example.test","Content-Type":"application/json"
    },body:JSON.stringify(data)});
    return response;
  };
  const taxonBody={id:crypto.randomUUID(),name:"Avocado"};
  const taxon=await write(base+"taxa",taxonBody);
  assert.equal(taxon.status,201);
  assert.deepEqual((await write(base+"taxa",taxonBody)).body,taxon.body);
  const specimenBody={id:crypto.randomUUID(),taxon_id:taxon.body.id,
    display_label:"Dal seme"};
  const simultaneous=await Promise.all([
    write(base+"specimens",specimenBody),
    write(base+"specimens",specimenBody)
  ]);
  assert.deepEqual(simultaneous.map(result=>result.status),[201,201]);
  assert.deepEqual(simultaneous[0].body,simultaneous[1].body);
  const reservation=await db.prepare("SELECT count(*) AS n FROM specimen_code_reservations").first();
  assert.equal(reservation.n,1);
  assert.equal((await db.prepare("SELECT count(*) AS n FROM specimens").first()).n,1);
  const path=base+"specimens/"+specimenBody.id+"/journal";
  const entry={id:crypto.randomUUID(),kind:"Rinvaso",event_on:"2026-12-05",note:"Privata"};
  const first=await write(path,entry);
  assert.equal(first.status,201);
  assert.deepEqual((await write(path,entry)).body,first.body);
  assert.equal((await db.prepare("SELECT count(*) AS n FROM journal_entries").first()).n,1);
  assert.equal((await write(path,{...entry,note:"Tentativo modificato"})).status,409);
});

test("workerd + D1: pubblicazione e ritiro concorrenti hanno una sola ricevuta valida per versione",async t=>{
  const {worker,db}=await setup(t,{owner:true});
  const cookie=await ownerSessionCookie();
  const base="/api/v1/admin/";
  const write=(method,path,data)=>get(worker,path,{method,headers:{
    Cookie:cookie,Origin:"https://piantee.example.test","Content-Type":"application/json"
  },body:JSON.stringify(data)});
  const taxon=await write("POST",base+"taxa",{name:"Avocado"});
  assert.equal(taxon.status,201);
  const plant=await write("POST",base+"specimens",{taxon_id:taxon.body.id});
  assert.equal(plant.status,201);
  const id=plant.body.id,path=base+"specimens/"+id+"/publication";
  const publish=await Promise.all(["Prima","Seconda"].map(summary=>write("PUT",path,{version:1,summary})));
  assert.deepEqual(publish.map(x=>x.status).sort(),[200,409]);
  assert.deepEqual(publish.find(x=>x.status===200).body,{id,published:true,version:2});
  const listed=await get(worker,"/api/v1/catalog/"+id);
  assert.equal(listed.status,200);
  assert.ok(["Prima","Seconda"].includes(listed.body.summary));
  const withdraw=await Promise.all([write("DELETE",path,{version:2}),write("DELETE",path,{version:2})]);
  assert.deepEqual(withdraw.map(x=>x.status).sort(),[200,409]);
  assert.deepEqual(withdraw.find(x=>x.status===200).body,{id,published:false,version:3});
  assert.equal((await get(worker,"/api/v1/catalog/"+id)).status,404);
  assert.equal((await write("DELETE",path,{version:3})).status,409);
  assert.equal((await write("PUT",base+"specimens/missing/publication",{version:1})).status,404);
  assert.equal((await db.prepare("SELECT version FROM specimens WHERE id=?").bind(id).first()).version,3);
  assert.equal((await db.prepare("SELECT count(*) AS n FROM public_listings").first()).n,0);
});




test("workerd + D1: il ritiro aggiorna il timestamp senza rompere CAS o paginazione",async t=>{
  const {worker,db}=await setup(t,{owner:true});
  const cookie=await ownerSessionCookie();
  const base="/api/v1/admin/";
  const write=(method,path,data)=>get(worker,path,{method,headers:{
    Cookie:cookie,Origin:"https://piantee.example.test","Content-Type":"application/json"
  },body:JSON.stringify(data)});
  const taxon=await write("POST",base+"taxa",{name:"Avocado"});
  assert.equal(taxon.status,201);
  const plant=await write("POST",base+"specimens",{taxon_id:taxon.body.id});
  assert.equal(plant.status,201);
  const id=plant.body.id;
  const old="2020-01-01T00:00:00.000Z",edited="2024-06-01T00:00:00.000Z";
  await db.prepare("INSERT INTO public_listings(specimen_id,summary,published_at,updated_at) VALUES (?,?,?,?)")
    .bind(id,"Pubblicata",old,old).run();
  await db.prepare("UPDATE specimens SET updated_at=?,version=version+1 WHERE id=?").bind(edited,id).run();
  const path=base+"specimens/"+id+"/publication";
  const before=await db.prepare("SELECT version,updated_at FROM specimens WHERE id=?").bind(id).first();
  assert.equal(before.version,3);
  assert.equal(before.updated_at,edited);
  const withdrawal=await write("DELETE",path,{version:3});
  assert.equal(withdrawal.status,200);
  assert.deepEqual(withdrawal.body,{id,published:false,version:4});
  const after=await db.prepare("SELECT version,updated_at FROM specimens WHERE id=?").bind(id).first();
  assert.equal(after.version,4);
  assert.ok(after.updated_at>edited);
  assert.equal((await get(worker,"/api/v1/catalog/"+id)).status,404);
  assert.equal((await write("DELETE",path,{version:4})).status,409);
  assert.deepEqual(await db.prepare("SELECT version,updated_at FROM specimens WHERE id=?").bind(id).first(),after);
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
  const plant = await post("/api/v1/admin/specimens", { taxon_id: taxon.body.id,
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
