// Seed lots and append-only journal. Router authenticates one Kinde owner before entry.
import { Invalid, Conflict, NotFound, respond, checkKeys, ident, version, text,
  parseDate, parseBody, safeError, changed, versionAfterMiss, createInput, insertCreate } from "./admin-write-common.js";

const LOT_LIST="/api/v1/admin/seed-lots";
const JOURNAL=/^\/api\/v1\/admin\/specimens\/([A-Za-z0-9_-]{1,96})\/journal$/;
const MEASUREMENTS=/^\/api\/v1\/admin\/specimens\/([A-Za-z0-9_-]{1,96})\/measurements$/;
const MEASUREMENT_DETAIL=/^\/api\/v1\/admin\/specimens\/([A-Za-z0-9_-]{1,96})\/measurements\/([A-Za-z0-9_-]{1,96})$/;
const LOT_DETAIL=/^\/api\/v1\/admin\/seed-lots\/([A-Za-z0-9_-]{1,96})$/;
const B64=/^[A-Za-z0-9_-]{1,512}$/;
const MAX_PAGE=40;
function encodeCursor(row,key) {
  return btoa(JSON.stringify([row[key],row.id])).replaceAll("+","-").replaceAll("/","_").replace(/=+$/,"");
}
function decodeCursor(value,maxStamp=40) {
  if(!B64.test(value)) throw new Invalid();
  try {
    const v=JSON.parse(atob(value.replaceAll("-","+").replaceAll("_","/")));
    if(!Array.isArray(v)||v.length!==2||typeof v[0]!=="string"||
      v[0].length>maxStamp||!v[0]||typeof v[1]!=="string")throw new Invalid();
    return [v[0],ident(v[1])];
  } catch{throw new Invalid();}
}
function parsePage(params, extra) {
  const allowed=["limit","cursor",...extra];
  for(const key of params.keys())
    if(!allowed.includes(key)||params.getAll(key).length!==1)throw new Invalid();
  const raw=params.get("limit");
  const limit=raw===null?20:Number(raw);
  if(raw!==null&&!/^[1-9][0-9]?$/.test(raw)||
      !Number.isSafeInteger(limit)||limit<1||limit>MAX_PAGE)throw new Invalid();
  const token=params.get("cursor");
  return {limit,cursor:token===null?null:decodeCursor(token)};
}
async function listLots(db,params) {
  const {limit,cursor}=parsePage(params,["taxon_id"]);
  const taxon=params.get("taxon_id");
  const where=[];
  const bind=[];
  if(taxon!==null) {where.push("taxon_id=?");bind.push(ident(taxon));}
  if(cursor) {where.push("(updated_at<? OR (updated_at=? AND id<?))");bind.push(cursor[0],cursor[0],cursor[1]);}
  const sql="SELECT id,taxon_id,label,source_details,source_cultivar_label,private_notes,sown_on,created_at,updated_at,version FROM seed_lots "+
    (where.length?"WHERE "+where.join(" AND ")+" ":"")+"ORDER BY updated_at DESC,id DESC LIMIT ?";
  const result=await db.prepare(sql).bind(...bind,limit+1).all();
  if(result?.success!==true||!Array.isArray(result.results))throw Error("D1 list error");
  const items=result.results.slice(0,limit);
  return respond({items,nextCursor:result.results.length>limit?encodeCursor(items[items.length-1],"updated_at"):null});
}
async function detailLot(db,id) {
  const result=await db.prepare("SELECT id,taxon_id,label,source_details,source_cultivar_label,private_notes,sown_on,created_at,updated_at,version FROM seed_lots WHERE id=? LIMIT 1").bind(id).first();
  if(!result)throw new NotFound();
  return respond(result);
}
const LOT_FIELDS={label:120,source_details:2000,source_cultivar_label:200,
  private_notes:10000,sown_on:10};
function lotValues(data) {
  const entries={};
  for(const [key,value] of Object.entries(data)){
    if(key==="sown_on")entries[key]=parseDate(value);
    else entries[key]=text(value,LOT_FIELDS[key],key==="label");
  }
  return entries;
}
async function createLot(db,data,now) {
  const identity=createInput(data,["taxon_id",...Object.keys(LOT_FIELDS)],["taxon_id","label"]);
  const {id,content}=identity;
  const taxon=ident(content.taxon_id), vals=lotValues(Object.fromEntries(
    Object.entries(content).filter(([k])=>k!=="taxon_id")));
  const keys=Object.keys(LOT_FIELDS);
  const cols=["id","taxon_id",...keys,"created_at","updated_at"];
  const expected={taxon_id:taxon,...Object.fromEntries(keys.map(key=>[key,vals[key]??null]))};
  return insertCreate(db,identity,"seed_lots",expected,{id,version:1},async()=>{
    const res=await changed(db,"INSERT INTO seed_lots ("+cols.join(",")+") VALUES ("+
      cols.map(()=>"?").join(",")+")",[id,taxon,...keys.map(k=>vals[k]??null),now,now]);
    if(res!==1)throw Error("D1 insert");
  });
}
async function editLot(db,id,data,now) {
  checkKeys(data,["version",...Object.keys(LOT_FIELDS)],["version"]);
  const ver=version(data.version);
  const edits=Object.fromEntries(Object.entries(data).filter(([k])=>k!=="version"));
  if(!Object.keys(edits).length)throw new Invalid();
  const fields=lotValues(edits),keys=Object.keys(fields);
  const res=await changed(db,"UPDATE seed_lots SET "+
    keys.map(k=>k+"=?").join(",")+",updated_at=?,version=version+1 WHERE id=? AND version=?",
    [...keys.map(k=>fields[k]),now,id,ver]);
  if(res!==1)await versionAfterMiss(db,"seed_lots",id,ver);
  return respond({id,version:ver+1});
}
async function listJournal(db,specimen,params) {
  const {limit,cursor}=parsePage(params,[]);
  const bind=[specimen],where=["specimen_id=?"];
  if(cursor){where.push("(event_on<? OR (event_on=? AND id<?))");bind.push(cursor[0],cursor[0],cursor[1]);}
  const result=await db.prepare("SELECT id,specimen_id,origin,kind,note,event_on,created_at FROM journal_entries WHERE "+
    where.join(" AND ")+" ORDER BY event_on DESC,id DESC LIMIT ?").bind(...bind,limit+1).all();
  if(result?.success!==true||!Array.isArray(result.results))throw Error("D1 journal failure");
  const items=result.results.slice(0,limit);
  return respond({items,nextCursor:result.results.length>limit?encodeCursor(items[items.length-1],"event_on"):null});
}
async function addEntry(db,specimen,data,now) {
  const identity=createInput(data,["kind","note","event_on"],["kind","event_on"]);
  const {id,content}=identity;
  const kind=text(content.kind,100,true);
  const eventOn=parseDate(content.event_on);
  if(!eventOn)throw new Invalid();
  const note=content.note===undefined?null:text(content.note,10000);
  const receipt={id,specimen_id:specimen,origin:"manual",kind,event_on:eventOn};
  return insertCreate(db,identity,"journal_entries",{
    specimen_id:specimen,origin:"manual",kind,note,event_on:eventOn
  },receipt,async()=>{
    const res=await changed(db,"INSERT INTO journal_entries (id,specimen_id,origin,kind,note,event_on,created_at) VALUES (?,?,'manual',?,?,?,?)",
      [id,specimen,kind,note,eventOn,now]);
    if(res!==1)throw Error("D1 journal insert");
  });
}
const MEASUREMENT_FIELDS=["height_cm","stem_diameter_mm","crown_width_cm"];
function measurementValue(value) {
  if(value===null)return null;
  if(typeof value!=="number"||!Number.isFinite(value)||value<0||value>100000)throw new Invalid();
  return value;
}
async function listMeasurements(db,specimen,params) {
  const {limit,cursor}=parsePage(params,[]);
  if(cursor&&!parseDate(cursor[0]))throw new Invalid();
  if(!await db.prepare("SELECT id FROM specimens WHERE id=? LIMIT 1").bind(specimen).first())throw new NotFound();
  const bind=[specimen],where=["specimen_id=?"];
  if(cursor){where.push("(measured_on<? OR (measured_on=? AND id<?))");bind.push(cursor[0],cursor[0],cursor[1]);}
  const result=await db.prepare("SELECT id,specimen_id,measured_on,height_cm,stem_diameter_mm,crown_width_cm,created_at,version FROM specimen_measurements WHERE "+
    where.join(" AND ")+" ORDER BY measured_on DESC,id DESC LIMIT ?").bind(...bind,limit+1).all();
  if(result?.success!==true||!Array.isArray(result.results)||result.results.length>limit+1)throw Error("D1 measurements");
  const items=result.results.slice(0,limit);
  return respond({items,nextCursor:result.results.length>limit?encodeCursor(items[items.length-1],"measured_on"):null});
}
function measurementFields(content) {
  const measuredOn=parseDate(content.measured_on);
  if(!measuredOn)throw new Invalid();
  const fields=Object.fromEntries(MEASUREMENT_FIELDS.map(key=>[key,measurementValue(Object.hasOwn(content,key)?content[key]:null)]));
  if(Object.values(fields).every(value=>value===null))throw new Invalid();
  return {measured_on:measuredOn,...fields};
}
async function addMeasurement(db,specimen,data,now) {
  const identity=createInput(data,["measured_on",...MEASUREMENT_FIELDS],["id","measured_on"]);
  const {id,content}=identity;
  const expected={specimen_id:specimen,...measurementFields(content)};
  return insertCreate(db,identity,"specimen_measurements",expected,{id,...expected,version:1},async()=>{
    const res=await changed(db,"INSERT INTO specimen_measurements (id,specimen_id,measured_on,height_cm,stem_diameter_mm,crown_width_cm,created_at) VALUES (?,?,?,?,?,?,?)",
      [id,specimen,expected.measured_on,...MEASUREMENT_FIELDS.map(key=>expected[key]),now]);
    if(res!==1)throw Error("D1 measurement insert");
  });
}
async function editMeasurement(db,specimen,id,data) {
  const keys=["measured_on",...MEASUREMENT_FIELDS];
  checkKeys(data,["version",...keys],["version",...keys]);
  const ver=version(data.version), fields=measurementFields(data);
  const count=await changed(db,"UPDATE specimen_measurements SET measured_on=?,height_cm=?,stem_diameter_mm=?,crown_width_cm=?,version=version+1 WHERE id=? AND specimen_id=? AND version=?",
    [...keys.map(key=>fields[key]),id,specimen,ver]);
  if(count!==1){
    const row=await db.prepare("SELECT version,measured_on,height_cm,stem_diameter_mm,crown_width_cm FROM specimen_measurements WHERE id=? AND specimen_id=?").bind(id,specimen).first();
    if(!row)throw new NotFound();
    if(row.version===ver+1&&keys.every(key=>row[key]===fields[key]))
      return respond({id,specimen_id:specimen,...fields,version:ver+1});
    if(row.version!==ver)throw new Conflict();
    throw Error("D1 measurement update");
  }
  return respond({id,specimen_id:specimen,...fields,version:ver+1});
}
export async function adminCultivation(request,db,url,now=new Date().toISOString()) {
  const lot=url.pathname===LOT_LIST;
  const lotId=url.pathname.match(LOT_DETAIL)?.[1];
  const journalId=url.pathname.match(JOURNAL)?.[1];
  const measurementId=url.pathname.match(MEASUREMENTS)?.[1];
  const measurementDetail=url.pathname.match(MEASUREMENT_DETAIL);
  if(!lot&&!lotId&&!journalId&&!measurementId&&!measurementDetail)return null;
  const method=request.method;
  const isRead=method==="GET"&&!measurementDetail;
  const isCreate=method==="POST"&&(lot||journalId||measurementId);
  const isPatch=method==="PATCH"&&!!(lotId||measurementDetail);
  if(!isRead&&!isCreate&&!isPatch)return respond({error:{code:"method_not_allowed"}},405);
  if(!isRead&&(url.search||request.headers.get("Origin")!==url.origin||
      ![null,"same-origin"].includes(request.headers.get("Sec-Fetch-Site"))))
    return respond({error:{code:"forbidden"}},403);
  try {
    if(isRead) {
      if(lot)return await listLots(db,url.searchParams);
      if(lotId) {
        if(url.search)return respond({error:{code:"invalid_request"}},400);
        return await detailLot(db,lotId);
      }
      if(measurementId)return await listMeasurements(db,measurementId,url.searchParams);
      return await listJournal(db,journalId,url.searchParams);
    }
    const body=await parseBody(request);
    if(isCreate){
      if(lot)return await createLot(db,body,now);
      if(measurementId)return await addMeasurement(db,measurementId,body,now);
      return await addEntry(db,journalId,body,now);
    }
    if(measurementDetail)return await editMeasurement(db,measurementDetail[1],measurementDetail[2],body);
    return await editLot(db,lotId,body,now);
  } catch(e){return safeError(e);}
}
