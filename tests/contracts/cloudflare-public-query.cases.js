import test from "node:test";
import assert from "node:assert/strict";
import { syntheticDatabase, seed, request, NOW } from "./cloudflare-public-support.js";

test("paginazione keyset senza duplicazioni anche con date identiche", async () => {
  const { db, sql, close } = syntheticDatabase();
  try {
    seed(sql, 11);
    let cursor = null;
    const seen = [];
    for (let page = 0; page < 6; page++) {
      const url = `/api/v1/catalog?limit=3${cursor ? `&cursor=${cursor}` : ""}`;
      const out = await request(url, { DB: db });
      assert.equal(out.status, 200);
      seen.push(...out.body.items.map(item => item.id));
      cursor = out.body.nextCursor;
      if (!cursor) break;
    }
    assert.equal(seen.length, 11);
    assert.equal(new Set(seen).size, 11);
    assert.deepEqual(seen, ["plant-001", "plant-000", "plant-003", "plant-002",
      "plant-005", "plant-004", "plant-007", "plant-006", "plant-009", "plant-008", "plant-010"]);
  } finally { close(); }
});

test("limiti, parametri doppi/sconosciuti e cursori malevoli respinti", async () => {
  const { db, close } = syntheticDatabase();
  try {
    for (const query of ["limit=0", "limit=41", "limit=-1", "limit=1.2", "limit=0003",
      "limit=99999", "limit=3&limit=4", "cursor=", "cursor=%25", "cursor=not-a-cursor",
      "q=", "q=%20", "q=%23", "q=%00", "q=" + "q".repeat(81),
      "category=", "category=%20", "category=" + "x".repeat(121),
      "category=Fruttifere&category=Ornamentali", "q=x&q=y",
      "pollination=", "pollination=unknown", "pollination=Autofertile", "pollination=autofertile&pollination=incrociata",
      "cold_at_c=", "cold_at_c=NaN", "cold_at_c=Infinity", "cold_at_c=1e2", "cold_at_c=--5",
      "cold_at_c=-91", "cold_at_c=71", "cold_at_c=1.234", "cold_at_c=0&cold_at_c=-5",
      "limit=4&foo=bar", "cursor=" + "x".repeat(513)]) {
      const out = await request(`/api/v1/catalog?${query}`, { DB: db });
      assert.equal(out.status, 400, query);
      assert.deepEqual(out.body, { error: { code: "invalid_request" } });
    }
    assert.equal((await request("/api/v1/catalog/plant-001?bad=1", { DB: db })).status, 400);
    assert.equal((await request("/api/v1/catalog/%2Fadmin", { DB: db })).status, 404);
  } finally { close(); }
});

test("ricerca anonima su campi pubblici, codice con # e LIKE letterale", async () => {
  const { db, sql, close } = syntheticDatabase();
  try {
    seed(sql, 2);
    sql.prepare("UPDATE taxa SET category = ? WHERE id = 'taxon-1'").run("Fruttifere");
    sql.prepare(`INSERT INTO taxa (id,kind,name,name_key,category,created_at,updated_at)
      VALUES ('taxon-2','unverified','Esemplare_%!','esemplare_%!','Ornamentali',?,?)`).run(NOW,NOW);
    sql.prepare(`INSERT INTO specimen_code_reservations (code,specimen_id,reserved_at)
      VALUES ('V00001','plant-999',?)`).run(NOW);
    sql.prepare(`INSERT INTO specimens (id,taxon_id,code,created_at,updated_at)
      VALUES ('plant-999','taxon-2','V00001',?,?)`).run(NOW,NOW);
    sql.prepare(`INSERT INTO public_listings (specimen_id,published_at,updated_at)
      VALUES ('plant-999',?,?)`).run(NOW,NOW);

    const list = async query => (await request("/api/v1/catalog?" + query, { DB: db })).body.items.map(x => x.id);
    assert.deepEqual(await list("q=Pianta"), ["plant-001", "plant-000"]);
    assert.deepEqual(await list("q=%23T00001"), ["plant-001"]);
    assert.deepEqual(await list("q=%23Pianta"), [], "Il prefisso # deve cercare esclusivamente i codici");
    assert.deepEqual(await list("q=%23Esemplare"), [], "Il prefisso # non deve cercare il nome botanico");
    assert.deepEqual(await list("q=T00000"), ["plant-000"]);
    assert.deepEqual(await list("q=Riservato"), []);
    assert.deepEqual(await list("q=%25"), ["plant-999"], "% deve restare letterale");
    assert.deepEqual(await list("q=_"), ["plant-999"], "_ deve restare letterale");
    assert.deepEqual(await list("q=!"), ["plant-999"], "! deve restare letterale");
    assert.deepEqual(await list("category=Fruttifere"), ["plant-001", "plant-000"]);
    assert.deepEqual(await list("category=Ornamentali"), ["plant-999"]);
    assert.deepEqual(await list("category=fruttifere&q=%23T00001"), ["plant-001"]);
    assert.deepEqual(await list("category=Fruttifere&q=Esemplare"), []);
    assert.deepEqual(await list("category=Ornamentali&q=Esemplare"), ["plant-999"]);
  } finally { close(); }
});


test("filtro impollinazione: solo dichiarazioni esatte, cultivar prevale e ignoti esclusi", async () => {
  const { db, sql, close } = syntheticDatabase();
  try {
    seed(sql, 3);
    sql.prepare("UPDATE taxa SET pollination='Autofertile' WHERE id='taxon-1'").run();
    sql.prepare("INSERT INTO taxa (id,kind,name,name_key,created_at,updated_at) VALUES ('unknown','unverified','Sconosciuta','sconosciuta',?,?)").run(NOW,NOW);
    sql.prepare("UPDATE specimens SET taxon_id='unknown' WHERE id='plant-002'").run();
    sql.prepare("INSERT INTO cultivars (id,taxon_id,name,name_key,pollination,created_at,updated_at) VALUES ('cultivar-cross','taxon-1','Varieta esplicita','varieta esplicita','Impollinazione incrociata',?,?)").run(NOW,NOW);
    sql.prepare("UPDATE specimens SET cultivar_id='cultivar-cross' WHERE id='plant-001'").run();
    const ids = async suffix => {
      const response = await request("/api/v1/catalog?" + suffix, { DB: db });
      assert.equal(response.status, 200);
      return response.body.items.map(item => item.id);
    };
    assert.deepEqual(await ids("pollination=autofertile"), ["plant-000"]);
    assert.deepEqual(await ids("pollination=incrociata"), ["plant-001"]);
    assert.deepEqual(await ids("pollination=incrociata&q=Pianta"), ["plant-001"]);
    assert.deepEqual(await ids("pollination=autofertile&q=Sconosciuta"), []);
    sql.prepare("UPDATE cultivars SET pollination=NULL WHERE id='cultivar-cross'").run();
    assert.deepEqual(await ids("pollination=autofertile"), ["plant-000"],
      "Non assumere l'autofertilità della cultivar dal valore generale della specie");
    assert.deepEqual(await ids("pollination=incrociata"), [],
      "Senza dichiarazione cultivar il filtro non deve inventarla");
    sql.prepare("UPDATE cultivars SET pollination='Autofertile (da verificare)' WHERE id='cultivar-cross'").run();
    assert.deepEqual(await ids("pollination=autofertile"), ["plant-000"],
      "Un testo descrittivo non equivale a una dichiarazione canonica");
    sql.prepare("DELETE FROM public_listings WHERE specimen_id='plant-000'").run();
    assert.deepEqual(await ids("pollination=autofertile"), [],
      "Il filtro anonimo non mostra un esemplare ritirato");
  } finally { close(); }
});

test("filtro freddo: confronto inclusivo, zero e dichiarazioni cultivar non ereditate", async () => {
  const { db, sql, close } = syntheticDatabase();
  try {
    seed(sql, 5);
    sql.prepare("UPDATE taxa SET cold_min_c=-5 WHERE id='taxon-1'").run();
    sql.prepare("INSERT INTO taxa (id,kind,name,name_key,cold_min_c,created_at,updated_at) VALUES ('cold-unknown','unverified','Ignota','ignota',NULL,?,?)").run(NOW,NOW);
    sql.prepare("UPDATE specimens SET taxon_id='cold-unknown' WHERE id='plant-004'").run();
    sql.prepare("INSERT INTO cultivars (id,taxon_id,name,name_key,cold_min_c,created_at,updated_at) VALUES ('cold-known','taxon-1','Resistente','resistente',-10,?,?)").run(NOW,NOW);
    sql.prepare("INSERT INTO cultivars (id,taxon_id,name,name_key,cold_min_c,created_at,updated_at) VALUES ('cold-missing','taxon-1','Da verificare','da verificare',NULL,?,?)").run(NOW,NOW);
    sql.prepare("UPDATE specimens SET cultivar_id='cold-known' WHERE id='plant-001'").run();
    sql.prepare("UPDATE specimens SET cultivar_id='cold-missing' WHERE id='plant-002'").run();
    const ids = async query => {
      const out = await request("/api/v1/catalog?" + query, { DB: db });
      assert.equal(out.status, 200);
      return out.body.items.map(item => item.id);
    };
    assert.deepEqual(await ids("cold_at_c=-10"), ["plant-001"]);
    assert.deepEqual(await ids("cold_at_c=-5"), ["plant-001", "plant-000", "plant-003"]);
    assert.deepEqual(await ids("cold_at_c=0"), ["plant-001", "plant-000", "plant-003"]);
    assert.deepEqual(await ids("cold_at_c=-5.00"), ["plant-001", "plant-000", "plant-003"]);
    assert.deepEqual(await ids("cold_at_c=-6"), ["plant-001"]);
    assert.deepEqual(await ids("cold_at_c=-5&q=Pianta"), ["plant-001", "plant-000", "plant-003"]);
    sql.prepare("UPDATE taxa SET cold_min_c=0 WHERE id='taxon-1'").run();
    assert.deepEqual(await ids("cold_at_c=-5"), ["plant-001"],
      "Lo zero è un valore dichiarato, non un campo assente");
    assert.deepEqual(await ids("cold_at_c=0"), ["plant-001", "plant-000", "plant-003"]);
    sql.prepare("DELETE FROM public_listings WHERE specimen_id='plant-001'").run();
    assert.deepEqual(await ids("cold_at_c=-10"), [], "La ricerca non include i record ritirati");
  } finally { close(); }
});

test("categorie suggerite: solo catalogo pubblico, senza categorie private", async () => {
  const { db, sql, close } = syntheticDatabase();
  try {
    seed(sql, 2);
    sql.prepare("UPDATE taxa SET category = 'Fruttifere' WHERE id = 'taxon-1'").run();
    sql.prepare("INSERT INTO taxa (id,kind,name,name_key,category,created_at,updated_at) VALUES ('case-taxon','unverified','Seconda pianta','seconda pianta','fruttifere',?,?)").run(NOW, NOW);
    sql.prepare("INSERT INTO specimen_code_reservations (code,specimen_id,reserved_at) VALUES ('U00001','case-plant',?)").run(NOW);
    sql.prepare("INSERT INTO specimens (id,taxon_id,code,created_at,updated_at) VALUES ('case-plant','case-taxon','U00001',?,?)").run(NOW, NOW);
    sql.prepare("INSERT INTO public_listings (specimen_id,published_at,updated_at) VALUES ('case-plant',?,?)").run(NOW, NOW);
    sql.prepare(`INSERT INTO taxa (id,kind,name,name_key,category,created_at,updated_at)
      VALUES ('unpublished','unverified','Segreta','segreta','SEGRETO',?,?)`).run(NOW, NOW);
    const response = await request("/api/v1/catalog/categories", { DB: db });
    assert.equal(response.status, 200);
    assert.deepEqual(response.body, { categories: ["Fruttifere"] }, "Le varianti di maiuscole non devono generare opzioni duplicate");
    assert.equal(JSON.stringify(response.body).includes("SEGRETO"), false);
    const filtered = await request("/api/v1/catalog?category=FRUTTIFERE", { DB: db });
    assert.equal(filtered.status, 200);
    assert.equal(filtered.body.items.length, 3, "Il filtro deve trovare entrambe le varianti della categoria");
    assert.equal((await request("/api/v1/catalog/categories?bad=1", { DB: db })).status, 400);
    assert.equal((await request("/api/v1/catalog/categories", { DB: db }, { method: "POST" })).status, 405);
    sql.prepare("DELETE FROM public_listings").run();
    assert.deepEqual((await request("/api/v1/catalog/categories", { DB: db })).body, { categories: [] });
  } finally { close(); }
});

test("cursor con filtri combinati non miscela pagine né duplica esemplari", async () => {
  const { db, sql, close } = syntheticDatabase();
  try {
    seed(sql, 9);
    sql.prepare("UPDATE taxa SET category = 'Fruttifere', pollination='Autofertile', cold_min_c=-5 WHERE id = 'taxon-1'").run();
    const seen = new Set();
    let cursor;
    do {
      const params = new URLSearchParams({ limit: "3", q: "Pianta", category: "Fruttifere", pollination: "autofertile", cold_at_c: "-5" });
      if (cursor) params.set("cursor", cursor);
      const response = await request("/api/v1/catalog?" + params, { DB: db });
      assert.equal(response.status, 200);
      for (const row of response.body.items) {
        assert.equal(seen.has(row.id), false);
        seen.add(row.id);
      }
      cursor = response.body.nextCursor;
    } while (cursor);
    assert.equal(seen.size, 9);
  } finally { close(); }
});


test("priorità globale alle fruttifere dichiarate, cursore su tutti i gruppi e nessuna inferenza", async () => {
  const { db, sql, close } = syntheticDatabase();
  try {
    seed(sql, 6);
    for (const [id, category, plant] of [
      ["fruit-1", "Piante da frutto", "plant-002"],
      ["fruit-2", "FRUTTIFERE", "plant-004"],
      ["fruit-3", "fruttifere", "plant-005"],
      ["other", "Tropicali", "plant-003"]
    ]) {
      sql.prepare("INSERT INTO taxa (id,kind,name,name_key,category,created_at,updated_at) VALUES (?,'species','Pianta fittizia',?,?,?,?)")
        .run(id, id, category, NOW, NOW);
      sql.prepare("UPDATE specimens SET taxon_id=? WHERE id=?").run(id, plant);
    }
    const seen = [];
    let cursor = null;
    do {
      const params = new URLSearchParams({limit: "2", q: "Pianta"});
      if (cursor) params.set("cursor", cursor);
      const response = await request("/api/v1/catalog?" + params, { DB: db });
      assert.equal(response.status, 200);
      for (const row of response.body.items) {
        assert.equal(Object.hasOwn(row, "fruit_priority"), false);
        seen.push(row.id);
      }
      cursor = response.body.nextCursor;
      assert.ok(seen.length <= 6, "Cursore non deve ripetere pagine");
    } while (cursor);
    assert.deepEqual(seen, ["plant-002", "plant-005", "plant-004", "plant-001", "plant-000", "plant-003"]);
    const filtered = await request("/api/v1/catalog?category=fruttifere", { DB: db });
    assert.deepEqual(filtered.body.items.map(row => row.id), ["plant-005", "plant-004"]);
    for (const invalid of [[NOW,"plant-002"], [2,NOW,"plant-002"], ["0",NOW,"plant-002"]]) {
      const old = Buffer.from(JSON.stringify(invalid)).toString("base64url");
      assert.equal((await request("/api/v1/catalog?cursor=" + old, { DB: db })).status, 400);
    }
  } finally { close(); }
});

test("mesi esatti e filtri combinati: 1 non equivale a 11, e classe esplicita prevale",async()=>{
  const {db,sql,close}=syntheticDatabase();
  try {
    seed(sql,3);
    sql.prepare("UPDATE taxa SET catalog_class='fruit_tropical',pot_suitability='conditional' WHERE id='taxon-1'").run();
    sql.prepare("INSERT INTO taxon_harvest_months (taxon_id,month) VALUES ('taxon-1',11)").run();
    const ids=async query=>{
      const response=await request("/api/v1/catalog?"+query,{DB:db});
      assert.equal(response.status,200);
      return response.body.items.map(x=>x.id);
    };
    assert.deepEqual(await ids("harvest_month=1"),[]);
    assert.equal((await ids("harvest_month=11&pot_suitability=conditional&catalog_class=fruit")).length,3);
    sql.prepare("UPDATE taxa SET catalog_class='other',category='Fruttifere' WHERE id='taxon-1'").run();
    assert.deepEqual(await ids("catalog_class=fruit"),[]);
    assert.equal((await ids("catalog_class=other")).length,3);
    for(const query of ["harvest_month=0","harvest_month=13","harvest_month=1.0","harvest_month=1&harvest_month=11","pot_suitability=unknown","catalog_class=unknown"]){
      assert.equal((await request("/api/v1/catalog?"+query,{DB:db})).status,400);
    }
  }finally{close();}
});

test("il cursore pubblico appartiene ai filtri applicati, ma non alla dimensione della pagina",async()=>{
  const {db,sql,close}=syntheticDatabase();
  try {
    seed(sql,5);
    sql.prepare("UPDATE taxa SET catalog_class='fruit_tropical',pot_suitability='conditional',category='Fruttifere',pollination='Autofertile',cold_min_c=-5 WHERE id='taxon-1'").run();
    sql.prepare("INSERT INTO taxon_harvest_months (taxon_id,month) VALUES ('taxon-1',11)").run();
    const params=new URLSearchParams({limit:"1",q:"Pianta",category:"Fruttifere",pollination:"autofertile",cold_at_c:"-5",catalog_class:"fruit",harvest_month:"11",pot_suitability:"conditional"});
    const requestPage=p=>request("/api/v1/catalog?"+p,{DB:db});
    const first=await requestPage(params);
    assert.equal(first.status,200);
    assert.ok(first.body.nextCursor);
    params.set("cursor",first.body.nextCursor);
    params.set("limit","2");
    const second=await requestPage(params);
    assert.equal(second.status,200);
    assert.equal(second.body.items.length,2);
    assert.ok(second.body.items.every(item=>item.id!==first.body.items[0].id));
    const equivalent=new URLSearchParams(params);
    equivalent.set("cold_at_c","-5.00");
    assert.equal((await requestPage(equivalent)).status,200);
    for(const [key,value] of Object.entries({q:"Altro",category:"Orto",pollination:"incrociata",cold_at_c:"0",catalog_class:"other",harvest_month:"1",pot_suitability:"suitable"})){
      const altered=new URLSearchParams(params);
      altered.set(key,value);
      assert.equal((await requestPage(altered)).status,400,key);
    }
    const old=Buffer.from(JSON.stringify([0,NOW,"plant-000"])).toString("base64url");
    assert.equal((await request("/api/v1/catalog?cursor="+old,{DB:db})).status,400);
  }finally{close();}
});

test("termini identici non moltiplicano le condizioni SQL né cambiano il cursore", async () => {
  const { db, sql, close } = syntheticDatabase();
  try {
    seed(sql, 3);
    sql.prepare("INSERT INTO taxon_aliases(taxon_id,alias,alias_key) VALUES ('taxon-1','Mélia','melia')").run();
    const counts = [];
    const measured = {
      prepare(query) {
        const statement = db.prepare(query);
        return {
          bind(...args) {
            counts.push(args.length);
            return statement.bind(...args);
          }
        };
      }
    };
    const repeated = new URLSearchParams({ q: Array(12).fill("melia").join(" "), limit: "1" });
    const first = await request("/api/v1/catalog?" + repeated, { DB: measured });
    assert.equal(first.status, 200);
    assert.deepEqual(first.body.items.map(item => item.id), ["plant-001"]);
    assert.ok(first.body.nextCursor);
    assert.equal(counts[0], 8, "one seven-parameter predicate and LIMIT");
    repeated.set("cursor", first.body.nextCursor);
    const second = await request("/api/v1/catalog?" + repeated, { DB: measured });
    assert.equal(second.status, 200);
    assert.deepEqual(second.body.items.map(item => item.id), ["plant-000"]);
    assert.equal(counts[1], 13, "one predicate, five cursor parameters and LIMIT");
    const single = await request("/api/v1/catalog?q=melia&limit=1", { DB: measured });
    assert.deepEqual(single.body.items, first.body.items);
    assert.notEqual(single.body.nextCursor, first.body.nextCursor, "original filter fingerprint remains unchanged");
    repeated.delete("cursor");
    repeated.set("q", Array(13).fill("melia").join(" "));
    assert.equal((await request("/api/v1/catalog?" + repeated, { DB: measured })).status, 400);
    assert.equal(counts.length, 3, "invalid input must not reach D1");
  } finally { close(); }
});

test("ricerca multi-parola materializzata conserva AND, alias, priorità e cursore", async () => {
  const { db, sql, close } = syntheticDatabase();
  try {
    seed(sql, 4);
    sql.prepare("UPDATE taxa SET catalog_class='fruit',category='Fruttifere' WHERE id='taxon-1'").run();
    sql.prepare("INSERT INTO taxon_aliases(taxon_id,alias,alias_key) VALUES ('taxon-1','Mélia','melia'),('taxon-1','Ali_%!','ali_%!')").run();
    sql.prepare("INSERT INTO taxa(id,kind,name,name_key,category,created_at,updated_at) VALUES ('other','species','Pianta fittizia altra','pianta fittizia altra','Fruttifere',?,?)").run(NOW,NOW);
    sql.prepare("INSERT INTO specimen_code_reservations(code,specimen_id,reserved_at) VALUES ('A00001','other-plant',?)").run(NOW);
    sql.prepare("INSERT INTO specimens(id,taxon_id,code,created_at,updated_at) VALUES ('other-plant','other','A00001',?,?)").run(NOW,NOW);
    sql.prepare("INSERT INTO public_listings(specimen_id,published_at,updated_at) VALUES ('other-plant',?,?)").run(NOW,NOW);
    const filters = new URLSearchParams({q:"Pianta melia _%!",limit:"2",category:"Fruttifere"});
    const first = await request("/api/v1/catalog?"+filters,{DB:db});
    assert.equal(first.status,200);
    assert.deepEqual(first.body.items.map(item=>item.id),["plant-001","plant-000"]);
    assert.ok(first.body.nextCursor);
    filters.set("cursor",first.body.nextCursor);
    const second = await request("/api/v1/catalog?"+filters,{DB:db});
    assert.equal(second.status,200);
    assert.deepEqual(second.body.items.map(item=>item.id),["plant-003","plant-002"]);
    assert.equal(second.body.nextCursor,null);
    filters.delete("cursor");
    filters.set("q","Pianta melia assente");
    assert.deepEqual((await request("/api/v1/catalog?"+filters,{DB:db})).body,{items:[],nextCursor:null});
    sql.prepare("INSERT INTO cultivars(id,taxon_id,name,name_key,created_at,updated_at) VALUES ('cv-test','taxon-1','Cultivar speciale','cultivar speciale',?,?)").run(NOW,NOW);
    sql.prepare("UPDATE specimens SET cultivar_id='cv-test' WHERE id='plant-000'").run();
    filters.set("q","Pianta melia speciale");
    const cultivar = await request("/api/v1/catalog?"+filters,{DB:db});
    assert.equal(cultivar.status,200);
    assert.deepEqual(cultivar.body.items.map(item=>item.id),["plant-000"]);
    filters.set("q","Pianta melia T00001");
    const code = await request("/api/v1/catalog?"+filters,{DB:db});
    assert.equal(code.status,200);
    assert.deepEqual(code.body.items.map(item=>item.id),["plant-001"]);
  } finally { close(); }
});
