import { ID, Invalid, Conflict, NotFound, respond, checkKeys, ident, version, text,
  parseDate, parseBody, safeError, changed, versionAfterMiss, createInput, insertCreate } from "./admin-write-common.js";

import { batchQuantity,commitCultivationBatch } from "./admin-batch.js";
import { harvestMonthsProjection, storedHarvestMonths, normalizeHarvestMonths, normalizeAliases, patchProfileLists } from "./harvest-months.js";
import { CATALOG_CLASSES, POT_SUITABILITY } from "./catalog-traits.js";

// Trusted owner-only writes; Kinde subject verification occurs in the Worker router.
const ROOT = "/api/v1/admin/";
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const TAXON = { name:120, scientific_name:180, category:120,
  description:3000, growth_habit:300, light:300, water:300,
  pollination:1000, cold_notes:2000, cold_source_url:2048, catalog_class:40, pot_suitability:40, pot_notes:2000 };
const RANGE_LIMITS = {"temperature_min_c":[-90,70],"temperature_max_c":[-90,70],"soil_ph_min":[0,14],"soil_ph_max":[0,14],"wind_min_kmh":[0,1000],"wind_max_kmh":[0,1000]};
function validateRanges(values){
  for(const [min,max] of [["temperature_min_c","temperature_max_c"],["soil_ph_min","soil_ph_max"],["wind_min_kmh","wind_max_kmh"]]){
    if(values[min]!=null&&values[max]!=null&&values[min]>values[max])throw new Invalid();
  }
}
const PLANT = { display_label:180, life_stage:80, propagation_method:120,
  source_details:1500, private_location:500, internal_notes:10000,
  image_url:2048, sown_on:10, ...RANGE_LIMITS };
const CULTIVAR = { name:120, fruit_notes:3000, cold_notes:2000,
  cold_source_url:2048, pollination:1000, pot_suitability:40, pot_notes:2000 };
function uri(value) {
  if(value===null||value==="")return null;
  const raw=text(value,2048);
  try {
    const u=new URL(raw);
    if(u.protocol!=="https:"||u.username||u.password)throw new Invalid();
    return u.href;
  } catch {throw new Invalid();}
}
function normalized(key,value,group) {
  if(key==="kind") {
    if(!["unverified","species","hybrid"].includes(value))throw new Invalid();
    return value;
  }
  if(key==="catalog_class"||key==="pot_suitability") {
    if(value===null)return null;
    if(!(key==="catalog_class"?CATALOG_CLASSES:POT_SUITABILITY).includes(value))throw new Invalid();
    return value;
  }
  if(Object.hasOwn(RANGE_LIMITS,key)) {
    if(value===null)return null;
    const [min,max]=RANGE_LIMITS[key];
    if(typeof value!=="number"||!Number.isFinite(value)||value<min||value>max)throw new Invalid();
    return value;
  }
  if(key==="cold_min_c") {
    if(value===null)return null;
    if(typeof value!=="number"||!Number.isFinite(value)||value< -90||value>70)throw new Invalid();
    return value;
  }
  if(["taxon_id","cultivar_id","seed_lot_id"].includes(key))
    return value===null&&(key!=="taxon_id"||group===PLANT)?null:ident(value);
  if(key==="sown_on")return parseDate(value);
  if(key.endsWith("_url")||key==="image_url")return uri(value);
  const result=text(value,group[key],key==="name");
  // A stored category must be representable by the public single-line filter.
  if(key==="category"&&result!==null&&/[\r\n\t]/u.test(result))throw new Invalid();
  return result;
}
function fields(source,group,extras=[]) {
  const allowed=[...Object.keys(group),...extras];
  checkKeys(source,allowed);
  return Object.fromEntries(Object.entries(source).map(([k,v])=>[k,normalized(k,v,group)]));
}
const nameKey=name=>name.normalize("NFKC").toLocaleLowerCase("it");
const selectorFields={taxa:TAXON,cultivars:CULTIVAR,specimens:PLANT};
async function addTaxon(db,data,now) {
  const identity=createInput(data,["kind","cold_min_c",...Object.keys(TAXON)],["name"]);
  const {id,content}=identity;
  const v=fields(content,TAXON,["kind","cold_min_c"]);
  const keys=Object.keys(TAXON).filter(k=>k!=="name");
  const values=[id,v.kind??"unverified",v.name,nameKey(v.name),v.cold_min_c??null,
    ...keys.map(k=>v[k]??null),now,now];
  const cols=["id","kind","name","name_key","cold_min_c",...keys,"created_at","updated_at"];
  const sql="INSERT INTO taxa ("+cols.join(",")+") VALUES ("+cols.map(()=>"?").join(",")+")";
  const expected=Object.fromEntries(cols.slice(1,-2).map((key,i)=>[key,values[i+1]]));
  return insertCreate(db,identity,"taxa",expected,{id,version:1},async()=>{
    if(await changed(db,sql,values)!==1)throw Error("unexpected insert");
  });
}
async function addCultivar(db,data,now) {
  const identity=createInput(data,["taxon_id","cold_min_c",...Object.keys(CULTIVAR)],["taxon_id","name"]);
  const {id,content}=identity;
  const v=fields(content,CULTIVAR,["taxon_id","cold_min_c"]);
  const keys=Object.keys(CULTIVAR).filter(k=>k!=="name");
  const cols=["id","taxon_id","name","name_key","cold_min_c",...keys,"created_at","updated_at"];
  const vals=[id,v.taxon_id,v.name,nameKey(v.name),v.cold_min_c??null,
    ...keys.map(k=>v[k]??null),now,now];
  const expected=Object.fromEntries(cols.slice(1,-2).map((key,i)=>[key,vals[i+1]]));
  return insertCreate(db,identity,"cultivars",expected,{id,version:1},async()=>{
    if(await changed(db,"INSERT INTO cultivars ("+cols.join(",")+") VALUES ("+
      cols.map(()=>"?").join(",")+")",vals)!==1)throw Error("Unexpected insert");
  });
}
function plantFields(content){
  const v=fields(content,PLANT,["taxon_id","cultivar_id","seed_lot_id"]);
  validateRanges(v);
  if(!v.display_label||(!v.taxon_id&&(v.cultivar_id||v.seed_lot_id)))throw new Invalid();
  return {taxon_id:v.taxon_id??null,cultivar_id:v.cultivar_id??null,seed_lot_id:v.seed_lot_id??null,
    ...Object.fromEntries(Object.keys(PLANT).map(key=>[key,v[key]??null]))};
}
function plantStatements(db,id,expected,now){
  const code=Array.from(crypto.getRandomValues(new Uint8Array(6)),
    byte=>CODE_ALPHABET[byte%CODE_ALPHABET.length]).join("");
  const cols=["id","code",...Object.keys(expected),"created_at","updated_at"];
  return {item:{id,code,version:1},statements:[
    db.prepare("INSERT INTO specimen_code_reservations (code,specimen_id,reserved_at) VALUES (?,?,?)").bind(code,id,now),
    db.prepare("INSERT INTO specimens ("+cols.join(",")+") VALUES ("+cols.map(()=>"?").join(",")+")")
      .bind(id,code,...Object.values(expected),now,now)
  ]};
}
async function addPlant(db,data,now){
  const allowed=["taxon_id","cultivar_id","seed_lot_id",...Object.keys(PLANT)];
  if(data&&typeof data==="object"&&Object.hasOwn(data,"quantity")){
    const identity=createInput(data,[...allowed,"quantity"],["id","display_label","quantity"]);
    const quantity=batchQuantity(identity.content.quantity);
    const expected=plantFields(Object.fromEntries(Object.entries(identity.content).filter(([key])=>key!=="quantity")));
    if(expected.display_label.length+(" "+quantity+"/"+quantity).length>180)throw new Invalid();
    // Keep previously recorded batch digests stable when optional ranges are absent.
    return commitCultivationBatch(db,{id:identity.id,kind:"specimens",canonical:{quantity,...Object.fromEntries(Object.entries(expected).filter(([key,value])=>!Object.hasOwn(RANGE_LIMITS,key)||value!==null))},quantity,now,build:()=>{
      const items=[],statements=[];
      for(let index=0;index<quantity;index++){
        const display_label=expected.display_label+" "+(index+1)+"/"+quantity;
        const built=plantStatements(db,crypto.randomUUID(),{...expected,display_label},now);
        items.push(built.item);statements.push(...built.statements);
      }
      return {items,statements};
    }});
  }
  const identity=createInput(data,allowed,["display_label"]);
  const expected=plantFields(identity.content);
  const {item,statements}=plantStatements(db,identity.id,expected,now);
  return insertCreate(db,identity,"specimens",expected,item,async()=>{
    const results=await db.batch(statements);
    if(!Array.isArray(results)||results.length!==2||
        results.some(r=>r.success!==true||r.meta?.changes!==1))
      throw Error("Unexpected transaction");
  });
}

async function patch(db,table,id,data,now) {
  const extra=table==="taxa"?["kind","cold_min_c"]:
    table==="cultivars"?["cold_min_c"]:["taxon_id","cultivar_id","seed_lot_id"];
  const supportsHarvest=table==="taxa"||table==="cultivars";
  checkKeys(data,["version",...Object.keys(selectorFields[table]),...extra,...(supportsHarvest?["harvest_months"]:[]),...(table==="taxa"?["aliases"]:[])],["version"]);
  const expected=version(data.version);
  const months=Object.hasOwn(data,"harvest_months")?normalizeHarvestMonths(data.harvest_months):undefined;
  const aliases=Object.hasOwn(data,"aliases")?normalizeAliases(data.aliases):undefined;
  const copy=Object.fromEntries(Object.entries(data).filter(([k])=>!["version","harvest_months","aliases"].includes(k)));
  if(!Object.keys(copy).length&&months===undefined&&aliases===undefined)throw new Invalid();
  const v=fields(copy,selectorFields[table],extra);
  if(table==="specimens")validateRanges(v);
  if(Object.hasOwn(v,"name"))v.name_key=nameKey(v.name);
  const pairs=Object.entries(v);
  const assignments=[...pairs.map(([key])=>key+"=?"),"updated_at=?","version=version+1"];
  const sql="UPDATE "+table+" SET "+assignments.join(",")+" WHERE id=? AND version=?";
  const args=[...pairs.map(([,val])=>val),now,id,expected];
  if(months!==undefined||aliases!==undefined)return patchProfileLists(db,{parent:table,id,expected,months,aliases,updateSql:sql,updateArgs:args});
  const rows=await changed(db,sql,args);
  if(rows!==1)await versionAfterMiss(db,table,id,expected);
  return respond({id,version:expected+1});
}
async function publish(db,method,id,data,now) {
  checkKeys(data,method==="PUT"?["version","summary","photo_url"]:["version"],["version"]);
  const expected=version(data.version);
  let mutation;
  if(method==="PUT"){
    const summary=text(data.summary??null,2500),photo=uri(data.photo_url??null);
    mutation=db.prepare(
      "INSERT INTO public_listings(specimen_id,summary,photo_url,published_at,updated_at) "+
      "SELECT id,?,?,?,? FROM specimens WHERE id=? AND version=? "+
      "ON CONFLICT(specimen_id) DO UPDATE SET summary=excluded.summary,"+
      "photo_url=excluded.photo_url,updated_at=excluded.updated_at "+
      "WHERE EXISTS (SELECT 1 FROM specimens WHERE id=excluded.specimen_id AND version=?)")
      .bind(summary,photo,now,now,id,expected,expected);
  } else {
    mutation=db.prepare(
      "DELETE FROM public_listings WHERE specimen_id=? AND "+
      "EXISTS (SELECT 1 FROM specimens WHERE id=? AND version=?)")
      .bind(id,id,expected);
  }
  // The installed DELETE trigger copies the old listing timestamp to the specimen.
  // Correct it only after a successful DELETE, before the transactional readback.
  // SQLite changes() excludes the trigger's changes and sees the preceding DELETE.
  const restoreEditTime=method==="DELETE"
    ? db.prepare("UPDATE specimens SET updated_at=? WHERE id=? AND version=? AND changes()=1")
      .bind(now,id,expected+1)
    : null;
  const statements=[mutation];
  if(restoreEditTime)statements.push(restoreEditTime);
  statements.push(db.prepare(
    "SELECT version,updated_at,EXISTS (SELECT 1 FROM public_listings WHERE specimen_id=?) AS published FROM specimens WHERE id=?"
  ).bind(id,id));
  // The mutation, timestamp correction and version readback share one D1 batch.
  const results=await db.batch(statements);
  const readback=Array.isArray(results)?results[results.length-1]:null;
  if(!Array.isArray(results)||results.length!==statements.length||
     results.some(r=>r?.success!==true)||
     !Number.isSafeInteger(results[0].meta?.changes)||results[0].meta.changes<0||
     !Array.isArray(readback?.results)||readback.results.length>1)
    throw Error("Unexpected transaction");
  const rows=results[0].meta.changes,updated=readback.results[0];
  if(restoreEditTime){
    const fixed=results[1].meta?.changes;
    if(!Number.isSafeInteger(fixed)||(rows===0?fixed!==0:fixed!==1))
      throw Error("Unexpected withdrawal timestamp update");
  }
  if(updated&&(!Number.isSafeInteger(updated.version)||updated.version<1||
      ![0,1].includes(updated.published)))throw Error("Invalid publication readback");
  if(rows===0){
    if(!updated)throw new NotFound();
    if(updated.version!==expected||(method==="DELETE"&&updated.published===0))throw new Conflict();
    throw Error("Unexpected publication write count");
  }
  // D1 may count trigger changes too; verify the exact version and visibility
  // instead of requiring a single affected row.
  if(updated?.version!==expected+1||updated.published!==(method==="PUT"?1:0)||
     (method==="DELETE"&&updated.updated_at!==now))
    throw Error("Publication postcondition mismatch");
  return respond({id,published:method==="PUT",version:updated.version});
}
async function cultivars(db,search){
  const keys=[...search.keys()];
  if(keys.length>1||(keys.length===1&&keys[0]!=="taxon_id"))throw new Invalid();
  const filter=search.has("taxon_id")?ident(search.get("taxon_id")):null;
  const sql="SELECT id,taxon_id,name,fruit_notes,pollination,cold_min_c,cold_notes,cold_source_url,pot_suitability,pot_notes,version, "+harvestMonthsProjection("cultivars")+" FROM cultivars "+
    (filter?"WHERE taxon_id=? ":"")+"ORDER BY name COLLATE NOCASE,id LIMIT 201";
  const result=await db.prepare(sql).bind(...(filter?[filter]:[])).all();
  if(result?.success!==true||!Array.isArray(result.results)||result.results.length>200)
    throw Error("Unexpected result");
  return respond({items:result.results.map(row=>({...row,harvest_months:storedHarvestMonths(row.harvest_months)}))});
}
export async function adminMutation(request,db,url,now=new Date().toISOString()){
  const path=url.pathname;
  if(!path.startsWith(ROOT))return null;
  const parts=path.slice(ROOT.length).split("/");
  const table=parts[0],entry=parts[1],kind=parts[2];
  if(!["taxa","cultivars","specimens"].includes(table)||parts.length>3||
      (parts.length===3&&(table!=="specimens"||kind!=="publication"))||
      (entry!==undefined&&!ID.test(entry)))return null;
  if(request.method==="GET"&&table==="cultivars"&&parts.length===1){
    try{return await cultivars(db,url.searchParams);}catch(e){return safeError(e);}
  }
  if(request.method==="GET")return null;
  const method=request.method;
  const valid=(method==="POST"&&parts.length===1)||
    (method==="PATCH"&&parts.length===2)||
    ((method==="PUT"||method==="DELETE")&&parts.length===3);
  if(!valid)return null;
  if(url.search||request.headers.get("Origin")!==url.origin||
    ![null,"same-origin"].includes(request.headers.get("Sec-Fetch-Site")))
    return respond({error:{code:"forbidden"}},403);
  try {
    // A complete botanical profile can contain 13k+ UTF-16 code units.
    // Allow their JSON-escaped representation, but retain a bounded stream and
    // the smaller default for specimen/publication and other owner operations.
    const profile=table==="taxa"||table==="cultivars";
    const data=await parseBody(request,profile?96*1024:undefined);
    if(method==="POST"){
      if(table==="taxa")return await addTaxon(db,data,now);
      if(table==="cultivars")return await addCultivar(db,data,now);
      return await addPlant(db,data,now);
    }
    if(method==="PATCH")return await patch(db,table,ident(entry),data,now);
    return await publish(db,method,ident(entry),data,now);
  } catch(e){return safeError(e);}
}
