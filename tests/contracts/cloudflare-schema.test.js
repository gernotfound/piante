import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

const sql = readFileSync(new URL("../../cloudflare/migrations/0001_initial.sql", import.meta.url), "utf8") + "\n" +
  readFileSync(new URL("../../cloudflare/migrations/0002_publication_version.sql", import.meta.url), "utf8") + "\n" +
  readFileSync(new URL("../../cloudflare/migrations/0003_specimen_measurements.sql", import.meta.url), "utf8") + "\n" +
  readFileSync(new URL("../../cloudflare/migrations/0004_cultivation_places.sql", import.meta.url), "utf8") + "\n" +
  readFileSync(new URL("../../cloudflare/migrations/0005_cultivation_events.sql", import.meta.url), "utf8") + "\n" +
  readFileSync(new URL("../../cloudflare/migrations/0006_specimen_inventory_state.sql", import.meta.url), "utf8") + "\n" +
  readFileSync(new URL("../../cloudflare/migrations/0007_cultivation_batches.sql", import.meta.url), "utf8");
const migration8 = readFileSync(new URL("../../cloudflare/migrations/0008_public_botanical_profiles.sql", import.meta.url), "utf8");
const migration9 = readFileSync(new URL("../../cloudflare/migrations/0009_owner_sessions.sql", import.meta.url), "utf8");
const NOW = "2026-01-01T00:00:00Z";

function newDatabase({beforeBotanicalProfiles=false,beforeOwnerSessions=false}={}) {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec(sql);
  if(!beforeBotanicalProfiles) {
    db.exec(migration8);
    if(!beforeOwnerSessions) db.exec(migration9);
  }
  return db;
}

function taxon(db, id = "t1", name = "Pianta esemplificativa") {
  db.prepare(`INSERT INTO taxa (id, kind, name, name_key, created_at, updated_at)
    VALUES (?, 'unverified', ?, ?, ?, ?)`).run(id, name, name.toLowerCase(), NOW, NOW);
}

function cultivar(db, id = "c1", taxonId = "t1") {
  db.prepare(`INSERT INTO cultivars (id, taxon_id, name, name_key, created_at, updated_at)
    VALUES (?, ?, 'Cultivar di esempio', 'cultivar di esempio', ?, ?)`).run(id, taxonId, NOW, NOW);
}

function reserve(db, code = "ABC123", id = "p1") {
  db.prepare(`INSERT INTO specimen_code_reservations (code, specimen_id, reserved_at)
    VALUES (?, ?, ?)`).run(code, id, NOW);
}

function specimen(db, { id = "p1", taxonId = "t1", cultivarId = null, lotId = null, code = "ABC123" } = {}) {
  db.prepare(`INSERT INTO specimens
    (id, taxon_id, cultivar_id, seed_lot_id, code, internal_notes, source_details, private_location,
     created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, 'NOTA PRIVATA', 'PROVENIENZA PRIVATA', 'POSIZIONE PRIVATA', ?, ?)`)
    .run(id, taxonId, cultivarId, lotId, code, NOW, NOW);
}

function publish(db, id = "p1") {
  db.prepare(`INSERT INTO public_listings (specimen_id, summary, photo_url, published_at, updated_at)
    VALUES (?, 'Descrizione pubblica', 'https://example.test/photo.jpg', ?, ?)`).run(id, NOW, NOW);
}

test("schema Fresh Start vuoto, FK valide e nessuna dipendenza/seed preesistente", () => {
  const db = newDatabase();
  try {
    const names = db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`).all().map(x => x.name);
    assert.deepEqual(names.sort(), ["cultivar_harvest_months", "cultivars", "journal_entries", "public_listings",
      "seed_lots", "specimen_code_reservations", "specimens", "specimen_measurements", "cultivation_locations", "cultivation_containers", "cultivation_events", "cultivation_batches", "container_placements", "specimen_placements", "taxa", "taxon_aliases", "taxon_harvest_months", "owner_sessions"].sort());
    assert.equal(db.prepare("SELECT count(*) AS n FROM taxa").get().n, 0);
    assert.equal(db.prepare("SELECT count(*) AS n FROM specimens").get().n, 0);
    assert.equal(db.prepare("SELECT count(*) AS n FROM public_catalog").get().n, 0);
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
    assert.equal(db.prepare("SELECT count(*) AS n FROM specimen_code_reservations").get().n, 0);
    assert.equal(db.prepare("SELECT count(*) AS n FROM journal_entries").get().n, 0);
    assert.equal(db.prepare("SELECT count(*) AS n FROM seed_lots").get().n, 0);
  } finally { db.close(); }
});

test("profili botanici e dati sconosciuti rimangono condivisi, senza inferenze", () => {
  const db = newDatabase();
  try {
    taxon(db);
    cultivar(db);
    reserve(db);
    specimen(db, { cultivarId: "c1" });
    publish(db);
    const before = db.prepare("SELECT * FROM public_catalog WHERE id='p1'").get();
    assert.equal(before.taxon_name, "Pianta esemplificativa");
    assert.equal(before.cultivar_name, "Cultivar di esempio");
    assert.equal(before.taxon_cold_min_c, null);
    assert.equal(before.cultivar_cold_min_c, null);
    assert.equal(before.cultivar_fruit_notes, null);
    assert.equal(before.summary, "Descrizione pubblica");
    db.prepare("UPDATE taxa SET name = ?, version=version+1 WHERE id = ?").run("Nome condiviso corretto", "t1");
    assert.equal(db.prepare("SELECT taxon_name FROM public_catalog WHERE id='p1'").get().taxon_name,
      "Nome condiviso corretto");
    db.prepare("DELETE FROM public_listings WHERE specimen_id='p1'").run();
    assert.equal(db.prepare("SELECT count(*) AS n FROM public_catalog").get().n, 0);
  } finally { db.close(); }
});

test("la vista anonima non espone inventario, diario, lotti o informazioni private", () => {
  const db = newDatabase();
  try {
    taxon(db);
    reserve(db);
    specimen(db);
    const cols = db.prepare("PRAGMA table_info(public_catalog)").all().map(x => x.name);
    for (const privateColumn of ["internal_notes", "source_details", "private_location", "seed_lot_id",
      "image_url", "source_cultivar_label", "private_notes", "note", "event_on", "life_stage"]) {
      assert.ok(!cols.includes(privateColumn), `Il catalogo espone ${privateColumn}`);
    }
    assert.equal(db.prepare("SELECT count(*) AS n FROM public_catalog").get().n, 0);
    publish(db);
    const exposed = JSON.stringify(db.prepare("SELECT * FROM public_catalog").all());
    for (const secret of ["NOTA PRIVATA", "PROVENIENZA PRIVATA", "POSIZIONE PRIVATA"]) {
      assert.equal(exposed.includes(secret), false);
    }
    assert.throws(() => db.prepare(`INSERT INTO public_listings
      (specimen_id, photo_url, published_at, updated_at) VALUES ('bad', 'https://example.test/a', ?, ?)`)
      .run(NOW, NOW), /FOREIGN KEY/);
    assert.throws(() => db.prepare(`UPDATE public_listings SET photo_url = 'http://not-secure.test' WHERE specimen_id='p1'`).run(), /CHECK/);
  } finally { db.close(); }
});

test("coltivar e lotti non possono appartenere a una specie diversa", () => {
  const db = newDatabase();
  try {
    taxon(db);
    taxon(db, "t2", "Altra pianta");
    cultivar(db, "c1", "t2");
    db.prepare(`INSERT INTO seed_lots (id, taxon_id, label, created_at, updated_at)
      VALUES ('lot2', 't2', 'Lotto di prova', ?, ?)`).run(NOW, NOW);
    reserve(db);
    assert.throws(() => specimen(db, { cultivarId: "c1" }), /FOREIGN KEY/);
    assert.throws(() => specimen(db, { lotId: "lot2" }), /FOREIGN KEY/);
    specimen(db);
    assert.equal(db.prepare("SELECT cultivar_id, seed_lot_id FROM specimens").get().cultivar_id, null);
  } finally { db.close(); }
});

test("alias ambiguo non diventa un'identità o un collegamento automatico", () => {
  const db = newDatabase();
  try {
    taxon(db);
    taxon(db, "t2", "Pianta alternativa");
    const stmt = db.prepare(`INSERT INTO taxon_aliases(taxon_id, alias, alias_key) VALUES (?, 'Nome ambiguo', 'nome ambiguo')`);
    stmt.run("t1");
    stmt.run("t2");
    const matches = db.prepare("SELECT taxon_id FROM taxon_aliases WHERE alias_key='nome ambiguo'").all();
    assert.equal(matches.length, 2);
    assert.throws(() => stmt.run("t1"), /UNIQUE/);
  } finally { db.close(); }
});

test("codici di sei caratteri: unicità, identità immutabile e non riciclo dopo cancellazione", () => {
  const db = newDatabase();
  try {
    taxon(db);
    for (const bad of ["abc123", "ABCDE", "ABC1234", "AB-123", "ÀBC123"]) {
      assert.throws(() => reserve(db, bad, "x"), /CHECK/);
    }
    reserve(db);
    assert.throws(() => reserve(db, "ABC123", "p2"), /already reserved/);
    assert.throws(() => reserve(db, "ABC124", "p1"), /already reserved/);
    // SQLite REPLACE otherwise deletes the previous reservation behind the
    // BEFORE DELETE trigger unless recursive_triggers happens to be enabled.
    assert.throws(() => db.prepare(`INSERT OR REPLACE INTO specimen_code_reservations
      (code, specimen_id, reserved_at) VALUES ('ABC123', 'p2', ?)`)
      .run(NOW), /already reserved/);
    assert.throws(() => db.prepare(`INSERT OR REPLACE INTO specimen_code_reservations
      (code, specimen_id, reserved_at) VALUES ('ABC124', 'p1', ?)`)
      .run(NOW), /already reserved/);
    assert.throws(() => specimen(db, { id: "p2" }), /FOREIGN KEY/);
    specimen(db);
    db.prepare("DELETE FROM specimens WHERE id='p1'").run();
    assert.equal(db.prepare("SELECT count(*) AS n FROM specimen_code_reservations").get().n, 1);
    assert.throws(() => db.prepare("DELETE FROM specimen_code_reservations").run(), /permanent/);
    assert.throws(() => db.prepare("UPDATE specimen_code_reservations SET specimen_id='p2'").run(), /immutable/);
    assert.throws(() => reserve(db, "ABC123", "p2"), /already reserved/);
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
  } finally { db.close(); }
});

test("diario append-only blocca perdite accidentali e cancellazione di un esemplare osservato", () => {
  const db = newDatabase();
  try {
    taxon(db);
    reserve(db);
    specimen(db);
    db.prepare(`INSERT INTO journal_entries(id, specimen_id, origin, kind, note, event_on, created_at)
      VALUES ('j1', 'p1', 'manual', 'Osservazione', 'Promemoria', ?, ?)`).run(NOW, NOW);
    assert.throws(() => db.prepare(`INSERT OR REPLACE INTO journal_entries
      (id, specimen_id, origin, kind, note, event_on, created_at)
      VALUES ('j1', 'p1', 'manual', 'Correzione', 'NOTA CAMBIATA', ?, ?)`)
      .run(NOW, NOW), /already recorded/);
    assert.throws(() => db.prepare("UPDATE journal_entries SET note='cambiata' WHERE id='j1'").run(), /append-only/);
    assert.throws(() => db.prepare("DELETE FROM journal_entries WHERE id='j1'").run(), /append-only/);
    assert.throws(() => db.prepare("DELETE FROM specimens WHERE id='p1'").run(), /FOREIGN KEY/);
  } finally { db.close(); }
});

test("un vincolo fallito può annullare l'intera creazione in transazione", () => {
  const db = newDatabase();
  try {
    taxon(db);
    db.exec("BEGIN");
    try {
      reserve(db);
      specimen(db, { cultivarId: "no-such-cultivar" });
      db.exec("COMMIT");
      assert.fail("La transazione avrebbe dovuto fallire");
    } catch (error) {
      assert.match(error.message, /FOREIGN KEY/);
      db.exec("ROLLBACK");
    }
    assert.equal(db.prepare("SELECT count(*) AS n FROM specimen_code_reservations").get().n, 0);
    assert.equal(db.prepare("SELECT count(*) AS n FROM specimens").get().n, 0);
    assert.equal(db.prepare("SELECT count(*) AS n FROM taxa").get().n, 1);
  } finally { db.close(); }
});

test("versioni CAS e indici: i conflitti sono riconoscibili, non errori SQL automatici", () => {
  const db = newDatabase();
  try {
    taxon(db);
    const update = db.prepare("UPDATE taxa SET description=?, version=version+1 WHERE id=? AND version=?");
    assert.equal(update.run("Prima modifica", "t1", 1).changes, 1);
    assert.equal(update.run("Seconda modifica obsoleta", "t1", 1).changes, 0);
    assert.equal(db.prepare("SELECT description FROM taxa WHERE id='t1'").get().description, "Prima modifica");
    const plan = db.prepare(`EXPLAIN QUERY PLAN SELECT specimen_id FROM public_listings
      ORDER BY published_at DESC, specimen_id DESC LIMIT 20`).all();
    assert.ok(plan.some(row => String(row.detail).includes("idx_public_listings_date")));
  } finally { db.close(); }
});

test("misurazioni private: FK, date, valori numerici e zero esplicito", () => {
  const db=newDatabase();
  try {
    taxon(db);reserve(db);specimen(db);publish(db);
    const insert=db.prepare("INSERT INTO specimen_measurements(id,specimen_id,measured_on,height_cm,stem_diameter_mm,crown_width_cm,created_at) VALUES(?,?,?,?,?,?,?)");
    insert.run("m1","p1","2026-01-01",0,null,null,NOW);
    insert.run("m2","p1","2026-02-01",35.5,4,null,NOW);
    assert.throws(()=>insert.run("m3","p1","2026-02-30",12,null,null,NOW));
    assert.throws(()=>insert.run("m3","p1","2026-02-01",null,null,null,NOW));
    assert.throws(()=>insert.run("m3","p1","2026-02-01",-1,null,null,NOW));
    assert.throws(()=>insert.run("m3","absent","2026-02-01",12,null,null,NOW));
    assert.equal(db.prepare("SELECT count(*) AS n FROM specimen_measurements").get().n,2);
    assert.equal(db.prepare("SELECT height_cm FROM specimen_measurements WHERE id='m1'").get().height_cm,0);
    assert.ok(!Object.hasOwn(db.prepare("SELECT * FROM public_catalog").get(),"height_cm"));
  }finally{db.close();}
});

test("ubicazioni gerarchiche, contenitori condivisi e vincoli sulle collocazioni",()=>{
  const db=newDatabase();
  try {
    taxon(db);reserve(db);specimen(db);
    reserve(db,"DEF234","p2");specimen(db,{id:"p2",code:"DEF234"});
    db.prepare("INSERT INTO cultivation_locations(id,name,created_at,updated_at) VALUES('l1','Casa',?,?)").run(NOW,NOW);
    db.prepare("INSERT INTO cultivation_locations(id,parent_id,name,created_at,updated_at) VALUES('l2','l1','Balcone',?,?)").run(NOW,NOW);
    assert.throws(()=>db.prepare("UPDATE cultivation_locations SET parent_id='l2' WHERE id='l1'").run());
    assert.throws(()=>db.prepare("INSERT INTO cultivation_containers(id,name,capacity_l,created_at,updated_at) VALUES('bad','Vaso',-2,?,?)").run(NOW,NOW));
    db.prepare("INSERT INTO cultivation_containers(id,name,capacity_l,created_at,updated_at) VALUES('v1','Vaso 001',60,?,?)").run(NOW,NOW);
    const place=db.prepare("INSERT INTO specimen_placements(id,specimen_id,mode,container_id,location_id,placed_on,created_at) VALUES(?,?,?,?,?,?,?)");
    place.run("a1","p1","container","v1",null,"2026-01-01",NOW);
    place.run("a2","p2","container","v1",null,"2026-01-01",NOW);
    assert.throws(()=>place.run("bad","p1","container","v1","l2","2026-01-01",NOW));
    assert.throws(()=>place.run("bad","p1","container",null,null,"2026-01-01",NOW));
    assert.throws(()=>place.run("bad","p1","ground","v1","l2","2026-01-01",NOW));
    place.run("a3","p1","ground",null,"l2","2026-02-01",NOW);
    assert.equal(db.prepare("SELECT count(*) AS n FROM specimen_placements").get().n,3);
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
  }finally{db.close();}
});

test("eventi di coltivazione: vincoli tipizzati, quantità, date e immutabilità",()=>{
  const db=newDatabase();
  try{
    taxon(db);reserve(db);specimen(db);
    const insert=db.prepare("INSERT INTO cultivation_events(id,specimen_id,kind,event_on,fruit_count,weight_g,water_l,dose,dose_unit,health_status,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)");
    insert.run("h","p1","harvest","2026-01-03",2,123.5,null,null,null,null,NOW);
    insert.run("w","p1","watering","2026-01-04",null,null,0,null,null,null,NOW);
    assert.throws(()=>insert.run("bad","p1","watering","2026-01-04",2,null,null,null,null,null,NOW));
    assert.throws(()=>insert.run("bad","p1","harvest","2026-01-04",1.5,null,null,null,null,null,NOW));
    assert.throws(()=>insert.run("bad","p1","harvest","2026-02-30",null,null,null,null,null,null,NOW));
    assert.throws(()=>insert.run("bad","p1","fertilization","2026-01-04",null,null,null,1,null,null,NOW));
    assert.throws(()=>insert.run("bad","p1","health","2026-01-04",null,null,null,null,null,null,NOW));
    assert.throws(()=>db.prepare("UPDATE cultivation_events SET fruit_count=3 WHERE id='h'").run());
    assert.throws(()=>db.prepare("DELETE FROM cultivation_events WHERE id='h'").run());
    assert.throws(()=>db.prepare("INSERT OR REPLACE INTO cultivation_events(id,specimen_id,kind,event_on,created_at) VALUES('h','p1','death','2026-02-01',?)").run(NOW));
    assert.equal(db.prepare("SELECT count(*) AS n FROM cultivation_events").get().n,2);
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
  }finally{db.close();}
});

test("migration 0008 conserva profili, mesi, alias, codici e pubblicazioni già presenti",()=>{
  const db=newDatabase({beforeBotanicalProfiles:true});
  try {
    taxon(db);cultivar(db);reserve(db);specimen(db,{cultivarId:"c1"});publish(db);
    db.prepare("INSERT INTO taxon_harvest_months(taxon_id,month) VALUES ('t1',11)").run();
    db.prepare("INSERT INTO cultivar_harvest_months(cultivar_id,month) VALUES ('c1',2)").run();
    db.prepare("INSERT INTO taxon_aliases(taxon_id,alias,alias_key) VALUES ('t1','Mélia','melia')").run();
    const oldPublic=db.prepare("SELECT * FROM public_catalog").get();
    const tables=["specimens","specimen_code_reservations","public_listings","taxon_aliases","taxon_harvest_months","cultivar_harvest_months"];
    const before=tables.map(name=>db.prepare("SELECT * FROM "+name).all());
    const profiles=["taxa","cultivars"].map(name=>db.prepare("SELECT * FROM "+name).all());
    db.exec(migration8);
    assert.deepEqual(tables.map(name=>db.prepare("SELECT * FROM "+name).all()),before);
    for(const [index,name] of ["taxa","cultivars"].entries()){
      const current=db.prepare("SELECT * FROM "+name).all();
      assert.deepEqual(current.map(row=>Object.fromEntries(Object.keys(profiles[index][0]).map(key=>[key,row[key]]))),profiles[index].map(row=>({...row})));
    }
    const after=db.prepare("SELECT * FROM public_catalog").get();
    for(const [key,value] of Object.entries(oldPublic))assert.equal(after[key],value,key);
    assert.equal(after.catalog_class,null);
    assert.equal(after.pot_suitability,null);
    assert.equal(after.pot_notes,null);
    assert.equal(after.harvest_months,"2");
    assert.deepEqual(JSON.parse(after.taxon_aliases),["Mélia"]);
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
    assert.throws(()=>db.prepare("UPDATE taxa SET catalog_class='unknown'").run(),/CHECK constraint failed/);
    assert.throws(()=>db.prepare("UPDATE cultivars SET pot_suitability='unknown'").run(),/CHECK constraint failed/);
  }finally{db.close();}
});

test("migration 0009 aggiunge soltanto un registro sessioni privato e vuoto", () => {
  const db = newDatabase({beforeOwnerSessions:true});
  try {
    taxon(db); reserve(db); specimen(db); publish(db);
    const before = db.prepare("SELECT type,name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY name").all();
    const publicBefore = db.prepare("SELECT * FROM public_catalog").all();
    db.exec(migration9);
    const after = db.prepare("SELECT type,name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' AND name NOT IN ('owner_sessions','idx_owner_sessions_expiry') ORDER BY name").all();
    assert.deepEqual(after,before);
    assert.deepEqual(db.prepare("SELECT * FROM public_catalog").all(),publicBefore);
    assert.equal(db.prepare("SELECT count(*) AS n FROM owner_sessions").get().n,0);
    const insert = db.prepare("INSERT INTO owner_sessions(session_hash,expires_at) VALUES (?,?)");
    for (const [hash,exp] of [["invalid",1],["g".repeat(64),1],["a".repeat(64),0],["a".repeat(64),1.5]]) {
      assert.throws(()=>insert.run(hash,exp));
    }
    insert.run("a".repeat(64),100);
    assert.throws(()=>insert.run("a".repeat(64),200));
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
    assert.deepEqual(db.prepare("SELECT * FROM public_catalog").all(),publicBefore);
  } finally { db.close(); }
});
