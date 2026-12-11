import { fixtureWrite } from "../support/sqlite-fixture-grant.js";
import { createHash } from "node:crypto";

export const now = "2026-12-01T10:00:00Z";
export const p1="10000000-0000-4000-8000-000000000001", p2="10000000-0000-4000-8000-000000000002";
export const p3="10000000-0000-4000-8000-000000000003", p4="10000000-0000-4000-8000-000000000004";
export const b1="20000000-0000-4000-8000-000000000001", b2="20000000-0000-4000-8000-000000000002";


export function batch(db,id,items) {
  // Same normalized property order and initial version as the Worker batch receipt.
  const canonical={quantity:2,taxon_id:"t",cultivar_id:"c",seed_lot_id:"l",display_label:null,
    life_stage:null,propagation_method:null,source_details:null,private_location:null,
    internal_notes:"Privato",image_url:null,sown_on:null};
  const digest=createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
  fixtureWrite(db,()=>{
  db.prepare("INSERT INTO cultivation_batches(id,kind,request_digest,receipt_json,created_at) VALUES (?,'specimens',?,?,?)")
    .run(id,digest,JSON.stringify({id,quantity:2,items:items.map(([id,code])=>({id,code,version:1}))}),now);
  for (const [id,code] of items) {
    db.prepare("INSERT INTO specimen_code_reservations VALUES (?,?,?)").run(code,id,now);
    db.prepare("INSERT INTO specimens(id,taxon_id,cultivar_id,seed_lot_id,code,internal_notes,created_at,updated_at) VALUES (?,'t','c','l',?,'Privato',?,?)")
      .run(id,code,now,now);
  }
  });
}
export function seed(db) {
  fixtureWrite(db,()=>db.exec(`
    INSERT INTO taxa(id,kind,name,name_key,created_at,updated_at,catalog_class,pot_suitability)
      VALUES ('t','species','Avocado','avocado','${now}','${now}','fruit_tropical','conditional');
    INSERT INTO taxon_aliases VALUES ('t','Avocato','avocato');
    INSERT INTO taxon_harvest_months VALUES ('t',12);
    INSERT INTO cultivars(id,taxon_id,name,name_key,created_at,updated_at,pot_notes)
      VALUES ('c','t','Bacon','bacon','${now}','${now}','Nota sintetica');
    INSERT INTO cultivar_harvest_months VALUES ('c',11);
    INSERT INTO seed_lots(id,taxon_id,label,created_at,updated_at)
      VALUES ('l','t','Lotto','${now}','${now}');
  `));
  batch(db,b1,[[p1,"ABC234"],[p2,"BCD234"]]);
  fixtureWrite(db,()=>db.exec(`
    INSERT INTO journal_entries(id,specimen_id,origin,kind,note,event_on,created_at)
      VALUES ('j','${p1}','manual','Osservazione','Nota','2026-12-01','${now}');
    INSERT INTO public_listings(specimen_id,summary,published_at,updated_at)
      VALUES ('${p1}','Pubblica','${now}','${now}');
    INSERT INTO specimen_measurements(id,specimen_id,measured_on,height_cm,created_at)
      VALUES ('m','${p1}','2026-12-01',0,'${now}');
    INSERT INTO cultivation_locations(id,name,created_at,updated_at) VALUES ('loc','Casa','${now}','${now}');
    INSERT INTO cultivation_containers(id,name,capacity_l,created_at,updated_at)
      VALUES ('pot','Vaso',60,'${now}','${now}');
    INSERT INTO container_placements(id,container_id,location_id,placed_on,created_at)
      VALUES ('cp','pot','loc','2026-12-01','${now}');
    INSERT INTO specimen_placements(id,specimen_id,mode,container_id,placed_on,created_at)
      VALUES ('sp','${p1}','container','pot','2026-12-01','${now}');
    INSERT INTO cultivation_events(id,specimen_id,kind,event_on,water_l,created_at)
      VALUES ('e','${p1}','watering','2026-12-01',0,'${now}');
    INSERT INTO cultivation_events(id,specimen_id,kind,event_on,water_l,created_at,supersedes_id,sequence_at,sequence_id)
      VALUES ('e2','${p1}','watering','2026-12-01',1,'${now}','e','${now}','e');
    INSERT INTO owner_sessions VALUES ('${"b".repeat(64)}',2000000000);
  `));
}
