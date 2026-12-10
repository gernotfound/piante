import test from "node:test";
import assert from "node:assert/strict";
import { setup, get, seed } from "./support.js";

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
