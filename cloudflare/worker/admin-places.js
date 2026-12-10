// Owner-only space inventory and dated placements. Table names and projections are fixed here.
import { Invalid, Conflict, NotFound, respond, checkKeys, ident, version, text,
  parseDate, parseBody, safeError, changed, versionAfterMiss, createInput, insertCreate, correctionFields } from "./admin-write-common.js";
const ROOT="/api/v1/admin/";
const ENTITIES={
  locations:{table:"cultivation_locations",fields:["name","parent_id"],
    select:"SELECT x.id,x.name,x.parent_id,p.name AS parent_name,x.created_at,x.updated_at,x.version FROM cultivation_locations x LEFT JOIN cultivation_locations p ON p.id=x.parent_id"},
  containers:{table:"cultivation_containers",fields:["name","capacity_l","diameter_cm","height_cm","material","substrate"],
    select:"SELECT x.id,x.name,x.capacity_l,x.diameter_cm,x.height_cm,x.material,x.substrate,x.created_at,x.updated_at,x.version FROM cultivation_containers x"}
};
const ENTITY=/^\/api\/v1\/admin\/(locations|containers)(?:\/([A-Za-z0-9_-]{1,96}))?$/;
const HISTORY=/^\/api\/v1\/admin\/(specimens|containers)\/([A-Za-z0-9_-]{1,96})\/placements$/;
const B64=/^[A-Za-z0-9_-]{1,512}$/;
const nullableId=value=>value===null?null:ident(value);
function optionalNumber(value){
  if(value===null)return null;
  if(typeof value!=="number"||!Number.isFinite(value)||value<=0||value>100000)throw new Invalid();
  return value;
}
function entityFields(type,input){
  const result={};
  for(const [key,value] of Object.entries(input)){
    result[key]=key==="parent_id"?nullableId(value):
      ["capacity_l","diameter_cm","height_cm"].includes(key)?optionalNumber(value):
      text(value,key==="substrate"?2000:120,key==="name");
  }
  return result;
}
function parsePage(params,history){
  for(const key of params.keys())if(!["limit","cursor"].includes(key)||params.getAll(key).length!==1)throw new Invalid();
  const raw=params.get("limit"), limit=raw===null?20:Number(raw);
  if(raw!==null&&!/^[1-9][0-9]?$/.test(raw)||!Number.isSafeInteger(limit)||limit<1||limit>40)throw new Invalid();
  const encoded=params.get("cursor");
  if(encoded===null)return {limit,cursor:null};
  try{
    if(!B64.test(encoded))throw new Invalid();
    const cursor=JSON.parse(atob(encoded.replaceAll("-","+").replaceAll("_","/")));
    if(!Array.isArray(cursor)||cursor.length!==(history?3:2)||
      cursor.some(v=>typeof v!=="string"||!v||v.length>96))throw new Invalid();
    ident(cursor.at(-1));
    if(history&&!parseDate(cursor[0]))throw new Invalid();
    const timestamp=cursor[history?1:0];
    if(timestamp.length>40||!Number.isFinite(Date.parse(timestamp)))throw new Invalid();
    return {limit,cursor};
  }catch{throw new Invalid();}
}
function cursorFor(row,history){
  const tuple=history?[row.placed_on,row.created_at,row.id]:[row.updated_at,row.id];
  return btoa(JSON.stringify(tuple)).replaceAll("+","-").replaceAll("/","_").replace(/=+$/,"");
}
async function page(db,sql,bind,limit,history){
  const result=await db.prepare(sql).bind(...bind,limit+1).all();
  if(result?.success!==true||!Array.isArray(result.results)||result.results.length>limit+1)throw Error("D1 page");
  const items=result.results.slice(0,limit);
  return respond({items,nextCursor:result.results.length>limit?cursorFor(items.at(-1),history):null});
}
async function listEntities(db,type,params){
  const config=ENTITIES[type], {limit,cursor}=parsePage(params,false);
  const where=cursor?" WHERE (x.updated_at<? OR (x.updated_at=? AND x.id<?))":"";
  return page(db,config.select+where+" ORDER BY x.updated_at DESC,x.id DESC LIMIT ?",
    cursor?[cursor[0],cursor[0],cursor[1]]:[],limit,false);
}
async function detailEntity(db,type,id){
  const row=await db.prepare(ENTITIES[type].select+" WHERE x.id=? LIMIT 1").bind(id).first();
  if(!row)throw new NotFound();
  return respond(row);
}
async function createEntity(db,type,data,now){
  const config=ENTITIES[type], identity=createInput(data,config.fields,["id","name"]);
  const {id,content}=identity, fields=entityFields(type,content);
  const expected=Object.fromEntries(config.fields.map(key=>[key,fields[key]??null]));
  const keys=config.fields;
  return insertCreate(db,identity,config.table,expected,{id,version:1},async()=>{
    const count=await changed(db,"INSERT INTO "+config.table+" (id,"+keys.join(",")+",created_at,updated_at) VALUES ("+
      Array(keys.length+3).fill("?").join(",")+")",[id,...keys.map(k=>expected[k]),now,now]);
    if(count!==1)throw Error("D1 create space");
  });
}
async function editEntity(db,type,id,data,now){
  const config=ENTITIES[type], allowed=config.fields.filter(key=>key!=="parent_id");
  checkKeys(data,["version",...allowed],["version"]);
  const ver=version(data.version), fields=entityFields(type,Object.fromEntries(Object.entries(data).filter(([k])=>k!=="version")));
  const keys=Object.keys(fields);
  if(!keys.length)throw new Invalid();
  const count=await changed(db,"UPDATE "+config.table+" SET "+keys.map(k=>k+"=?").join(",")+",updated_at=?,version=version+1 WHERE id=? AND version=?",
    [...keys.map(k=>fields[k]),now,id,ver]);
  if(count!==1)await versionAfterMiss(db,config.table,id,ver);
  return respond({id,version:ver+1});
}
function placementConfig(type){
  return type==="specimens"?{table:"specimen_placements",target:"specimen_id",parent:"specimens",
    select:"SELECT x.id,x.specimen_id,x.mode,x.container_id,c.name AS container_name,c.capacity_l,x.location_id,l.name AS location_name,x.placed_on,x.created_at,x.supersedes_id,x.voided,EXISTS(SELECT 1 FROM specimen_placements successor WHERE successor.supersedes_id=x.id) AS superseded FROM specimen_placements x LEFT JOIN cultivation_containers c ON c.id=x.container_id LEFT JOIN cultivation_locations l ON l.id=x.location_id"}:
    {table:"container_placements",target:"container_id",parent:"cultivation_containers",
    select:"SELECT x.id,x.container_id,x.location_id,l.name AS location_name,x.placed_on,x.created_at,x.supersedes_id,x.voided,EXISTS(SELECT 1 FROM container_placements successor WHERE successor.supersedes_id=x.id) AS superseded FROM container_placements x LEFT JOIN cultivation_locations l ON l.id=x.location_id"};
}
async function listPlacements(db,type,id,params){
  const config=placementConfig(type),{limit,cursor}=parsePage(params,true);
  if(!await db.prepare("SELECT id FROM "+config.parent+" WHERE id=?").bind(id).first())throw new NotFound();
  const tail=cursor?" AND (x.placed_on<? OR (x.placed_on=? AND (x.created_at<? OR (x.created_at=? AND x.id<?))))":"";
  const bind=cursor?[id,cursor[0],cursor[0],cursor[1],cursor[1],cursor[2]]:[id];
  return page(db,config.select+" WHERE x."+config.target+"=?"+tail+" ORDER BY x.placed_on DESC,x.created_at DESC,x.id DESC LIMIT ?",bind,limit,true);
}
async function addPlacement(db,type,id,data,now){
  const plant=type==="specimens",config=placementConfig(type);
  const allowed=plant?["mode","container_id","location_id","placed_on"]:["location_id","placed_on"];
  const identity=createInput(data,[...allowed,"supersedes_id","voided"],["id",...allowed]),content=identity.content;
  const placedOn=parseDate(content.placed_on);
  if(!placedOn)throw new Invalid();
  const location=nullableId(content.location_id);
  const fields={location_id:location,placed_on:placedOn};
  if(plant){
    const mode=content.mode, container=nullableId(content.container_id);
    if(!["ground","container","unknown"].includes(mode)||
      (mode==="container"&&(!container||location!==null))||
      (mode==="ground"&&container!==null)||
      (mode==="unknown"&&(container!==null||location!==null)))throw new Invalid();
    Object.assign(fields,{mode,container_id:container});
  }
  const expected={[config.target]:id,...fields,...await correctionFields(db,config.table,config.target,id,content)};
  const keys=Object.keys(expected);
  return insertCreate(db,identity,config.table,expected,{id:identity.id,...expected},async()=>{
    const count=await changed(db,"INSERT INTO "+config.table+" (id,"+keys.join(",")+",created_at) VALUES ("+
      Array(keys.length+2).fill("?").join(",")+")",[identity.id,...keys.map(key=>expected[key]),now]);
    if(count!==1)throw Error("D1 placement");
  });
}
export async function adminPlaces(request,db,url,now=new Date().toISOString()){
  const entity=url.pathname.match(ENTITY),history=url.pathname.match(HISTORY);
  if(!entity&&!history)return null;
  const method=request.method;
  if(!["GET","POST","PATCH"].includes(method)||method==="PATCH"&&(!entity||!entity[2])||
    method==="POST"&&entity?.[2])return respond({error:{code:"method_not_allowed"}},405);
  if(method!=="GET"&&(url.search||request.headers.get("Origin")!==url.origin||
    ![null,"same-origin"].includes(request.headers.get("Sec-Fetch-Site"))))return respond({error:{code:"forbidden"}},403);
  try{
    if(method==="GET"){
      if(history)return await listPlacements(db,history[1],history[2],url.searchParams);
      if(!entity[2])return await listEntities(db,entity[1],url.searchParams);
      if(url.search)throw new Invalid();
      return await detailEntity(db,entity[1],entity[2]);
    }
    const data=await parseBody(request);
    if(history)return await addPlacement(db,history[1],history[2],data,now);
    return method==="POST"?await createEntity(db,entity[1],data,now):
      await editEntity(db,entity[1],entity[2],data,now);
  }catch(error){return safeError(error);}
}
