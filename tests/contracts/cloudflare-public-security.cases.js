import test from "node:test";
import assert from "node:assert/strict";
import { syntheticDatabase, seed, request } from "./cloudflare-public-support.js";
import { readFileSync } from "node:fs";
import worker from "../../cloudflare/worker/index.js";

test("D1 nuovo e vuoto: catalogo restituisce elenco vero, mai demo", async () => {
  const { db, close } = syntheticDatabase();
  try {
    const out = await request("/api/v1/catalog", { DB: db });
    assert.equal(out.status, 200);
    assert.deepEqual(out.body, { items: [], nextCursor: null });
    assert.equal(out.headers.get("Cache-Control"), "no-store, max-age=0");
    assert.equal(out.headers.get("Access-Control-Allow-Origin"), null);
  } finally { close(); }
});

test("pubblica solo la vista pubblica, senza dati riservati, e consente ritiro", async () => {
  const { db, sql, close } = syntheticDatabase();
  try {
    seed(sql, 2);
    const list = await request("/api/v1/catalog", { DB: db });
    assert.equal(list.status, 200);
    assert.equal(list.body.items.length, 2);
    const item = await request("/api/v1/catalog/plant-000", { DB: db });
    assert.equal(item.status, 200);
    assert.equal(item.body.id, "plant-000");
    assert.equal(item.body.scientific_name, null);
    const combined = JSON.stringify([list.body, item.body]);
    for (const secret of ["RISERVATO", "PROVENIENZA SEGRETA", "POSIZIONE SEGRETA", "internal_notes", "seed_lot_id"]) {
      assert.equal(combined.includes(secret), false, secret);
    }
    sql.prepare("DELETE FROM public_listings WHERE specimen_id = ?").run("plant-000");
    assert.equal((await request("/api/v1/catalog/plant-000", { DB: db })).status, 404);
  } finally { close(); }
});

test("API private sempre bloccate e metodi pubblici di scrittura negati", async () => {
  const { db, close } = syntheticDatabase();
  try {
    for (const method of ["GET", "POST", "PUT", "DELETE", "OPTIONS", "HEAD"]) {
      const response = await worker.fetch(new Request("https://piantee.example.test/api/v1/admin/plants", {
        method, headers: { "Cf-Access-Jwt-Assertion": "forged", "Cookie": "CF_Authorization=fake" }
      }), { DB: db });
      assert.equal(response.status, 403, method);
    }
    for (const method of ["POST", "PUT", "DELETE", "OPTIONS"]) {
      const response = await request("/api/v1/catalog", { DB: db }, { method });
      assert.equal(response.status, 405, method);
      assert.equal(response.headers.get("Allow"), "GET");
    }
    assert.equal((await request("/api/v1/secret", { DB: db })).status, 404);
    assert.equal((await request("/api/v1/admin%2Fplants", { DB: db })).status, 404);
  } finally { close(); }
});

test("binding D1 assente, query fallita e risposta malformata non fanno trapelare errori", async () => {
  assert.equal((await request("/api/v1/catalog", {})).status, 503);
  assert.equal((await request("/api/v1/catalog?limit=0", {})).status, 400);
  assert.equal((await request("/api/v1/catalog?q=%23", {})).status, 400);
  assert.equal((await request("/api/v1/catalog?q="+Array(13).fill("a").join("+"), {})).status, 400);
  const failure = { prepare() { throw new Error("DB_SECRET 123"); } };
  const out = await request("/api/v1/catalog", { DB: failure });
  assert.equal(out.status, 503);
  assert.equal(JSON.stringify(out.body).includes("DB_SECRET"), false);
  const failedResult = { prepare() { return { bind() { return { all: async () => ({ success: false, results: [] }) }; } }; } };
  assert.equal((await request("/api/v1/catalog", { DB: failedResult })).status, 503);
  const badDetail = { prepare() { return { bind() { return { first: async () => ({ id: "other", internal_notes: "PRIVATE" }) }; } }; } };
  const detail = await request("/api/v1/catalog/plant-001", { DB: badDetail });
  assert.equal(detail.status, 503);
  assert.equal(JSON.stringify(detail.body).includes("PRIVATE"), false);
});

test("API sconosciute non ricadono nel fallback SPA; asset separati", async () => {
  let calls = 0;
  const env = { ASSETS: { fetch: async () => { calls++; return new Response("static", { status: 200 }); } } };
  assert.equal((await request("/api/v1/missing", env)).status, 404);
  assert.equal(calls, 0);
  const response = await worker.fetch(new Request("https://piantee.example.test/"), env);
  assert.equal(response.status, 200);
  assert.equal(await response.text(), "static");
  assert.equal(calls, 1);
});

test("query pubbliche parametrizzate e nessun SELECT da tabelle private", () => {
  const source = readFileSync(new URL("../../cloudflare/worker/public-catalog.js", import.meta.url), "utf8");
  assert.match(source, /FROM public_catalog/);
  assert.doesNotMatch(source, /FROM\s+(?:specimens|seed_lots|journal_entries|specimen_code_reservations)\b/i);
  assert.doesNotMatch(source, /SELECT\s+\*/i);
  assert.match(source, /\.prepare\(DETAIL_SQL\)\.bind\(id\)/);
  assert.match(source, /\.bind\(\.\.\.binds, limit \+ 1\)/);
  assert.match(source, /binds\.push\(cursor\[0\], cursor\[0\], cursor\[1\], cursor\[1\], cursor\[2\]\)/);
  assert.match(source, /FROM public_catalog/);
});


test("il risultato JSON applica una seconda allowlist anche se D1 restituisse campi extra", async () => {
  const { db, sql, close } = syntheticDatabase();
  try {
    seed(sql, 1);
    const extra = {
      prepare(query) {
        const statement = db.prepare(query);
        return {
          bind(...args) {
            const bound = statement.bind(...args);
            return {
              async all() {
                const result = await bound.all();
                return { ...result, results: result.results.map(row => ({ ...row, internal_notes: "PRIVATE" })) };
              },
              async first() {
                return { ...await bound.first(), internal_notes: "PRIVATE" };
              }
            };
          }
        };
      }
    };
    const list = await request("/api/v1/catalog", { DB: extra });
    const detail = await request("/api/v1/catalog/plant-000", { DB: extra });
    assert.equal(list.status, 200);
    assert.equal(detail.status, 200);
    assert.equal(JSON.stringify([list.body, detail.body]).includes("PRIVATE"), false);
    assert.equal(Object.hasOwn(detail.body, "internal_notes"), false);
  } finally { close(); }
});

test("errori della lista categorie non vengono mascherati come lista vuota", async () => {
  const noDb = await request("/api/v1/catalog/categories", {});
  assert.equal(noDb.status, 503);
  const failure = { prepare() { throw new Error("PRIVATE_SQL_DETAILS"); } };
  const response = await request("/api/v1/catalog/categories", { DB: failure });
  assert.equal(response.status, 503);
  assert.equal(JSON.stringify(response.body).includes("PRIVATE_SQL_DETAILS"), false);
});

test("alias pubblicabili solo di taxa pubblicati e chiavi normalizzate mai serializzate",async()=>{
  const {db,sql,close}=syntheticDatabase();
  try {
    seed(sql,1);
    sql.prepare("INSERT INTO taxa(id,kind,name,name_key,created_at,updated_at) VALUES ('private-taxon','species','Privata','privata',?,?)").run("2026-01-01","2026-01-01");
    sql.prepare("INSERT INTO taxon_aliases(taxon_id,alias,alias_key) VALUES ('private-taxon','SECRETOALIAS','secretoalias'),('taxon-1','Mélia','melia')").run();
    const result=await request("/api/v1/catalog?q=melia",{DB:db});
    assert.equal(result.status,200);
    assert.equal(result.body.items.length,1);
    assert.deepEqual(result.body.items[0].taxon_aliases,["Mélia"]);
    for(const key of ["taxon_alias_keys","taxon_name_key","cultivar_name_key"]){
      assert.equal(Object.hasOwn(result.body.items[0],key),false);
    }
    assert.equal((await request("/api/v1/catalog?q=secretoalias",{DB:db})).body.items.length,0);
    sql.prepare("DELETE FROM public_listings").run();
    assert.equal((await request("/api/v1/catalog?q=melia",{DB:db})).body.items.length,0);
  }finally{close();}
});
