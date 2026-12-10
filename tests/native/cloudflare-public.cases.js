import test from "node:test";
import assert from "node:assert/strict";
import { setup, get, seed } from "./support.js";
import { listCatalog, listCategories, parseListParams } from "../../cloudflare/worker/public-catalog.js";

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


test("workerd + D1: priorità fruttifere prima della paginazione, anche se pubblicate prima", async t => {
  const { worker, db } = await setup(t);
  await seed(db);
  await db.prepare("UPDATE taxa SET category='Piante da frutto' WHERE id='taxon-1'").run();
  await db.prepare("UPDATE taxa SET category=NULL WHERE id='taxon-3'").run();
  const first = await get(worker, "/api/v1/catalog?limit=1");
  assert.equal(first.status, 200);
  assert.deepEqual(first.body.items.map(row => row.id), ["plant-1"]);
  assert.ok(first.body.nextCursor);
  assert.equal(Object.hasOwn(first.body.items[0], "fruit_priority"), false);
  const second = await get(worker, "/api/v1/catalog?limit=1&cursor=" + first.body.nextCursor);
  assert.equal(second.status, 200);
  assert.deepEqual(second.body.items.map(row => row.id), ["plant-3"]);
  assert.equal(second.body.nextCursor, null);
});

test("workerd + D1: costo catalogo sintetico, alias e filtri combinati", async t => {
  const { worker, db } = await setup(t);
  const words = ["uno", "due", "tre", "quattro", "cinque", "sei", "sette", "otto", "nove", "dieci", "undici", "dodici"];
  const date = "2026-01-01T00:00:00Z";
  const seq = max => "WITH RECURSIVE seq(n) AS (SELECT 0 UNION ALL SELECT n+1 FROM seq WHERE n<" + max + ") ";
  const inserts = [
    db.prepare(seq(19) + "INSERT INTO taxa(id,kind,name,name_key,category,catalog_class,pot_suitability,pollination,cold_min_c,created_at,updated_at) SELECT 'bench-t-'||n,'species','Botanica '||n,'botanica '||n,'Test',CASE WHEN n%2=0 THEN 'fruit' ELSE 'other' END,'suitable','Autofertile',-5,?,? FROM seq").bind(date,date),
    ...[...words, ...Array.from({length:8},(_,i)=>"alias "+i)].map(word =>
      db.prepare("INSERT INTO taxon_aliases(taxon_id,alias,alias_key) SELECT id,?,? FROM taxa").bind(word,word)),
    db.prepare("INSERT INTO taxon_harvest_months(taxon_id,month) SELECT id,12 FROM taxa"),
    db.prepare("INSERT INTO cultivars(id,taxon_id,name,name_key,pot_suitability,pollination,cold_min_c,created_at,updated_at) SELECT 'c-'||id,id,'Cultivar','cultivar','suitable','Autofertile',-5,?,? FROM taxa").bind(date,date),
    db.prepare("INSERT INTO cultivar_harvest_months(cultivar_id,month) SELECT id,12 FROM cultivars"),
    db.prepare(seq(499) + "INSERT INTO specimen_code_reservations(code,specimen_id,reserved_at) SELECT printf('B%05d',n),'bench-p-'||n,? FROM seq").bind(date),
    db.prepare(seq(499) + "INSERT INTO specimens(id,taxon_id,cultivar_id,code,internal_notes,created_at,updated_at) SELECT 'bench-p-'||n,'bench-t-'||(n%20),CASE WHEN n%3=0 THEN 'c-bench-t-'||(n%20) END,printf('B%05d',n),'PRIVATE_BENCH',?,? FROM seq").bind(date,date),
    db.prepare(seq(399) + "INSERT INTO public_listings(specimen_id,published_at,updated_at) SELECT 'bench-p-'||n,?,? FROM seq").bind(date,date)
  ];
  const created = await db.batch(inserts);
  assert.ok(created.every(result => result.success));
  const measurements = [];
  let label;
  const measured = { prepare(query) {
    return { bind(...args) {
      const bound = db.prepare(query).bind(...args);
      return { async all() {
        const start = performance.now();
        const result = await bound.all();
        measurements.push({ scenario: label, binds: args.length,
          rowsRead: result.meta?.rows_read ?? null, rowsWritten: result.meta?.rows_written ?? null,
          d1DurationMs: result.meta?.duration ?? null, elapsedMs: performance.now()-start });
        return result;
      } };
    } };
  } };
  const page = async (scenario, params) => {
    label = scenario;
    return listCatalog(measured, parseListParams(params));
  };
  const first = await page("unfiltered", new URLSearchParams({limit:"40"}));
  assert.equal(first.items.length,40);
  assert.ok(first.items.every(item => item.catalog_class === "fruit"));
  assert.ok(first.nextCursor);
  const combined = new URLSearchParams({limit:"40",q:words.join(" "),category:"Test",
    pollination:"autofertile",cold_at_c:"-5",harvest_month:"12",pot_suitability:"suitable",catalog_class:"fruit"});
  const filtered = await page("12 distinct aliases + filters",combined);
  assert.equal(filtered.items.length,40);
  assert.ok(filtered.nextCursor);
  assert.deepEqual(filtered.items,first.items);
  combined.set("cursor",filtered.nextCursor);
  const second = await page("12 distinct aliases + filters + cursor",combined);
  assert.equal(second.items.length,40);
  assert.ok(second.items.every(item => !filtered.items.some(previous => previous.id===item.id)));
  combined.delete("cursor");
  combined.set("q","uno due");
  const twoWords = await page("2 distinct aliases + filters",combined);
  assert.deepEqual(twoWords.items,filtered.items);
  combined.set("q","uno due tre");
  const threeWords = await page("3 distinct aliases + filters",combined);
  assert.deepEqual(threeWords.items,filtered.items);
  combined.set("q","inesistente uno due");
  assert.deepEqual(await page("selective first word + aliases",combined),{items:[],nextCursor:null});
  combined.set("q",Array(12).fill("uno").join(" "));
  const repeated = await page("12 identical aliases + filters",combined);
  assert.deepEqual(repeated.items,filtered.items);
  const liveContract = await get(worker,"/api/v1/catalog?"+combined);
  assert.equal(liveContract.status,200);
  assert.deepEqual(liveContract.body,repeated);
  assert.equal(JSON.stringify(liveContract.body).includes("PRIVATE_BENCH"),false);
  combined.set("q","Botanica");
  assert.deepEqual((await page("single taxon name + filters",combined)).items,filtered.items);
  combined.set("q","inesistente");
  assert.deepEqual(await page("single absent term + filters",combined),{items:[],nextCursor:null});
  const codeOnly = await page("code-only",new URLSearchParams({q:"#B00001"}));
  assert.deepEqual(codeOnly.items.map(item=>item.code),["B00001"]);
  label = "categories";
  assert.deepEqual(await listCategories(measured),{categories:["Test"]});
  assert.ok(measurements.every(m=>m.binds<=100 && (m.rowsWritten===null || m.rowsWritten===0)));
  // A generous row-read budget for the fixed fixture detects a return to per-specimen alias scans.
  // No wall-clock threshold: runner load and production billing are separate concerns.
  for (const m of measurements.filter(m=>m.scenario.includes("aliases") && m.scenario.includes("filters"))) {
    assert.ok(Number.isInteger(m.rowsRead) && m.rowsRead < 20000, JSON.stringify(m));
  }
  // Emulator timing and counters are diagnostic evidence, not a production CPU/price guarantee.
  t.diagnostic("CF07 synthetic: "+JSON.stringify({publications:400,privateSpecimens:100,taxa:20,aliasesPerTaxon:20,measurements}));
});
