// Private structured cultivation events. The Worker authenticates the owner before routing here.
import { Invalid, NotFound, respond, checkKeys, ident, text, parseDate, parseBody,
  safeError, changed, createInput, insertCreate, correctionFields } from "./admin-write-common.js";
import { batchQuantity,commitCultivationBatch } from "./admin-batch.js";
const BATCH_ROUTE="/api/v1/admin/cultivation-events/batch";
const BULK_KINDS=new Set(["watering","fertilization","pruning","treatment","pollination"]);
export function isBulkEventKind(kind){return BULK_KINDS.has(kind);}
const ROUTE=/^\/api\/v1\/admin\/specimens\/([A-Za-z0-9_-]{1,96})\/cultivation-events$/;
const RULES={
  "acquisition": [
    "acquisition_source"
  ],
  "germination": [],
  "graft": [
    "rootstock",
    "method",
    "scion_label"
  ],
  "flowering": [
    "flower_count"
  ],
  "fruit_set": [
    "fruit_count"
  ],
  "harvest": [
    "fruit_count",
    "weight_g"
  ],
  "watering": [
    "water_l"
  ],
  "fertilization": [
    "product",
    "dose",
    "dose_unit"
  ],
  "pruning": [
    "method"
  ],
  "treatment": [
    "product",
    "dose",
    "dose_unit",
    "target"
  ],
  "pollination": [
    "method",
    "pollen_source",
    "outcome"
  ],
  "propagation": [
    "method",
    "propagule_count"
  ],
  "health": [
    "health_status",
    "symptoms"
  ],
  "death": [
    "death_cause"
  ]
};
const FIELDS=["acquisition_source","rootstock","method","scion_label","flower_count","fruit_count","weight_g","water_l","product","dose","dose_unit","target","pollen_source","outcome","propagule_count","health_status","symptoms","death_cause"];
const COUNTS=new Set(["flower_count","fruit_count","propagule_count"]);
const NUMBERS=new Set(["weight_g","water_l","dose"]);
const ENUMS={"dose_unit":["mg","g","kg","ml","l"],"outcome":["not_assessed","successful","failed"],"health_status":["healthy","stressed","diseased","pest_damage","unknown"]};
const LONG_TEXT=new Set(["symptoms","death_cause","acquisition_source"]);
const COLUMNS=["id","specimen_id","kind","event_on",...FIELDS,"note","created_at","supersedes_id","voided"];
function fieldValue(key,value){
  if(value===null)return null;
  if(COUNTS.has(key)||NUMBERS.has(key)){
    if(typeof value!=="number"||!Number.isFinite(value)||value<0||value>1000000||
      (COUNTS.has(key)&&!Number.isSafeInteger(value))||(key==="dose"&&value===0))throw new Invalid();
    return value;
  }
  if(Object.hasOwn(ENUMS,key)){
    if(!ENUMS[key].includes(value))throw new Invalid();
    return value;
  }
  return text(value,LONG_TEXT.has(key)?2000:300);
}
function eventFields(content){
  if(typeof content.kind!=="string"||!Object.hasOwn(RULES,content.kind))throw new Invalid();
  const kind=content.kind, permitted=RULES[kind];
  checkKeys(content,["kind","event_on","note",...permitted],["kind","event_on"]);
  const eventOn=parseDate(content.event_on);
  if(!eventOn)throw new Invalid();
  const result={kind,event_on:eventOn};
  for(const key of FIELDS)result[key]=Object.hasOwn(content,key)?fieldValue(key,content[key]):null;
  if((result.dose===null)!==(result.dose_unit===null)||kind==="health"&&result.health_status===null)throw new Invalid();
  result.note=Object.hasOwn(content,"note")?text(content.note,10000):null;
  return result;
}
// The immutable receipt digest commits to this exact key order. Recovery
// reconstructs it from the original stored event, not a later correction.
export function bulkEventCanonical(targets,fields){
  return {targets,kind:fields.kind,event_on:fields.event_on,
    ...Object.fromEntries(FIELDS.map(key=>[key,fields[key]])),note:fields.note};
}
function encode(row){
  return btoa(JSON.stringify([row.event_on,row.created_at,row.id])).replaceAll("+","-").replaceAll("/","_").replace(/=+$/,"");
}
function readOptions(params){
  for(const key of params.keys())if(!["limit","cursor","kind"].includes(key)||params.getAll(key).length!==1)throw new Invalid();
  const raw=params.get("limit"),limit=raw===null?20:Number(raw),kind=params.get("kind"),token=params.get("cursor");
  if(raw!==null&&!/^[1-9][0-9]?$/.test(raw)||!Number.isSafeInteger(limit)||limit<1||limit>40||
    kind!==null&&!Object.hasOwn(RULES,kind))throw new Invalid();
  if(token===null)return {limit,kind,cursor:null};
  try{
    if(!/^[A-Za-z0-9_-]{1,512}$/.test(token))throw new Invalid();
    const cursor=JSON.parse(atob(token.replaceAll("-","+").replaceAll("_","/")));
    if(!Array.isArray(cursor)||cursor.length!==3||!parseDate(cursor[0])||
      typeof cursor[1]!=="string"||cursor[1].length>40||!Number.isFinite(Date.parse(cursor[1])))throw new Invalid();
    ident(cursor[2]);
    return {limit,kind,cursor};
  }catch{throw new Invalid();}
}
async function list(db,specimen,params){
  const {limit,kind,cursor}=readOptions(params);
  if(!await db.prepare("SELECT id FROM specimens WHERE id=? LIMIT 1").bind(specimen).first())throw new NotFound();
  const where=["specimen_id=?"],bind=[specimen];
  if(kind!==null){where.push("kind=?");bind.push(kind);}
  if(cursor){where.push("(event_on<? OR (event_on=? AND (created_at<? OR (created_at=? AND id<?))))");
    bind.push(cursor[0],cursor[0],cursor[1],cursor[1],cursor[2]);}
  const result=await db.prepare("SELECT "+COLUMNS.map(key=>"e."+key).join(",")+
    ",EXISTS(SELECT 1 FROM cultivation_events successor WHERE successor.supersedes_id=e.id) AS superseded FROM cultivation_events e WHERE "+where.join(" AND ")+
    " ORDER BY event_on DESC,created_at DESC,id DESC LIMIT ?").bind(...bind,limit+1).all();
  if(result?.success!==true||!Array.isArray(result.results)||result.results.length>limit+1)throw Error("D1 event list");
  const items=result.results.slice(0,limit);
  return respond({items,nextCursor:result.results.length>limit?encode(items.at(-1)):null});
}
async function create(db,specimen,data,now){
  const identity=createInput(data,["kind","event_on","note","supersedes_id","voided",...FIELDS],["id","kind","event_on"]);
  const correction=await correctionFields(db,"cultivation_events","specimen_id",specimen,identity.content);
  const event=Object.fromEntries(Object.entries(identity.content).filter(([key])=>!["supersedes_id","voided"].includes(key)));
  const expected={specimen_id:specimen,...eventFields(event),...correction};
  const keys=Object.keys(expected);
  return insertCreate(db,identity,"cultivation_events",expected,{id:identity.id,...expected},async()=>{
    const count=await changed(db,"INSERT INTO cultivation_events(id,"+keys.join(",")+",created_at) VALUES ("+
      Array(keys.length+2).fill("?").join(",")+")",[identity.id,...keys.map(key=>expected[key]),now]);
    if(count!==1)throw Error("D1 event insert");
  });
}
async function createBatch(db,data,now){
  const identity=createInput(data,["kind","event_on","note","specimen_ids",...FIELDS],["id","kind","event_on","specimen_ids"]);
  const {specimen_ids:raw,...content}=identity.content;
  if(!Array.isArray(raw))throw new Invalid();
  const quantity=batchQuantity(raw.length),targets=raw.map(ident).sort();
  if(new Set(targets).size!==quantity||!isBulkEventKind(content.kind))throw new Invalid();
  const fields=eventFields(content);
  return commitCultivationBatch(db,{id:identity.id,kind:"events",canonical:bulkEventCanonical(targets,fields),quantity,targets,now,build:()=>{
    const items=[],statements=[];
    for(const specimen_id of targets){
      const id=crypto.randomUUID(),expected={specimen_id,...fields};
      const keys=Object.keys(expected);
      items.push({id,specimen_id});
      statements.push(db.prepare("INSERT INTO cultivation_events(id,"+keys.join(",")+",created_at) VALUES ("+
        Array(keys.length+2).fill("?").join(",")+")").bind(id,...keys.map(key=>expected[key]),now));
    }
    return {items,statements};
  }});
}
export async function adminEvents(request,db,url,now=new Date().toISOString()){
  const match=url.pathname.match(ROUTE),bulk=url.pathname===BATCH_ROUTE;
  if(!match&&!bulk)return null;
  const method=request.method;
  if(!["GET","POST"].includes(method)||bulk&&method!=="POST")return respond({error:{code:"method_not_allowed"}},405);
  if(method==="POST"&&(url.search||request.headers.get("Origin")!==url.origin||
    ![null,"same-origin"].includes(request.headers.get("Sec-Fetch-Site"))))return respond({error:{code:"forbidden"}},403);
  try{
    if(bulk)return await createBatch(db,await parseBody(request),now);
    return method==="GET"?await list(db,match[1],url.searchParams):await create(db,match[1],await parseBody(request),now);
  }catch(error){return safeError(error);}
}
