const ID = /^[A-Za-z0-9_-]{1,96}$/;

const CREATE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

class Invalid extends Error {}
class Conflict extends Error {}
class NotFound extends Error {}
function respond(data,status=200) {
  return Response.json(data,{status,headers:{"Cache-Control":"no-store, max-age=0",
    "X-Content-Type-Options":"nosniff"}});
}
function checkKeys(data,allowed,required=[]) {
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new Invalid();
  if (Object.keys(data).some(key=>!allowed.includes(key))) throw new Invalid();
  if (required.some(key=>!Object.hasOwn(data,key))) throw new Invalid();
}
function ident(value) {
  if(typeof value!=="string" || !ID.test(value)) throw new Invalid();
  return value;
}
function version(value) {
  if (!Number.isSafeInteger(value) || value<1) throw new Invalid();
  return value;
}
function text(value,max,required=false) {
  if(value===null&&!required)return null;
  if(typeof value!=="string"||value.length>max||
      /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\uD800-\uDFFF]/u.test(value)) throw new Invalid();
  const v=value.trim();
  if(required&&!v)throw new Invalid();
  return v||null;
}

function parseDate(value) {
  if(value===null||value==="")return null;
  if(typeof value!=="string"||! /^\d{4}-\d{2}-\d{2}$/.test(value)||
      !Number.isFinite(Date.parse(value+"T00:00:00Z")) ||
      new Date(value+"T00:00:00Z").toISOString().slice(0,10)!==value)throw new Invalid();
  return value;
}

async function parseBody(request, maxBytes = 16384) {
  if(!/^application\/json(?:\s*;.*)?$/i.test(request.headers.get("Content-Type")||""))throw new Invalid();
  if(!request.body)throw new Invalid();
  const reader=request.body.getReader();
  let total=0;
  const chunks=[];
  try{
    while(true){
      const {value,done}=await reader.read();
      if(done)break;
      total+=value.byteLength;
      if(total>maxBytes){await reader.cancel();throw new Invalid();}
      chunks.push(value);
    }
    if(total===0)throw new Invalid();
    const result=new Uint8Array(total);
    let offset=0;
    for(const bytes of chunks){result.set(bytes,offset);offset+=bytes.length;}
    return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(result));
  }catch{throw new Invalid();}
  finally{reader.releaseLock();}
}
function safeError(err){
  if(err instanceof Invalid)return respond({error:{code:"invalid_request"}},400);
  if(err instanceof Conflict||/Historical registration conflict|Cultivation batch conflict|Specimen classification required/.test(String(err?.message)))return respond({error:{code:"conflict"}},409);
  if(err instanceof NotFound)return respond({error:{code:"not_found"}},404);
  if(/\b(?:UNIQUE|FOREIGN KEY|CHECK) constraint failed\b/i.test(String(err?.message)))
    return respond({error:{code:"conflict"}},409);
  return respond({error:{code:"service_unavailable"}},503);
}
async function changed(db,sql,args) {
  const r=await db.prepare(sql).bind(...args).run();
  if(r?.success!==true||!Number.isSafeInteger(r.meta?.changes))throw Error("D1 error");
  return r.meta.changes;
}
async function versionAfterMiss(db,table,key,expected) {
  const current=await db.prepare("SELECT version FROM "+table+" WHERE id=? LIMIT 1").bind(key).first();
  if(!current)throw new NotFound();
  if(current.version!==expected)throw new Conflict();
  throw Error("D1 unexpected write count");
}

// Supersession inserts preserve the original; a void marker has no independent meaning.
async function correctionFields(db,table,target,owner,content) {
  const supersedes=Object.hasOwn(content,"supersedes_id")?ident(content.supersedes_id):null;
  const voided=Object.hasOwn(content,"voided")?content.voided:0;
  if(![0,1].includes(voided)||voided&&!supersedes)throw new Invalid();
  if(!supersedes)return {supersedes_id:null,voided,sequence_at:null,sequence_id:null};
  // The predecessor is immutable. Its original insertion order survives every correction.
  const previous=await db.prepare("SELECT COALESCE(sequence_at,created_at) AS sequence_at,COALESCE(sequence_id,id) AS sequence_id FROM "+
    table+" WHERE id=? AND "+target+"=?").bind(supersedes,owner).first();
  if(!previous)throw new Conflict();
  return {supersedes_id:supersedes,voided,sequence_at:previous.sequence_at,sequence_id:previous.sequence_id};
}
 
// A caller-supplied UUID binds retries to one creation without new D1 tables.
function createInput(data,allowed,required) {
  checkKeys(data,["id",...allowed],required);
  const clientId=Object.hasOwn(data,"id")?ident(data.id):null;
  if(clientId&&!CREATE_ID.test(clientId))throw new Invalid();
  const content=Object.fromEntries(Object.entries(data).filter(([key])=>key!=="id"));
  return {id:clientId??crypto.randomUUID(),clientId,content};
}
async function insertCreate(db,identity,table,expected,receipt,write) {
  try {
    await write();
    return respond(receipt,201);
  } catch(error) {
    if(!identity.clientId)throw error;
    const columns=[...Object.keys(expected),...(table==="specimens"?["code"]:[]),
      ...(Object.hasOwn(receipt,"version")?["version"]:[])];
    const stored=await db.prepare("SELECT "+columns.join(",")+" FROM "+table+
      " WHERE id=? LIMIT 1").bind(identity.id).first();
    if(!stored)throw error;
    // A conflicting UUID or a later edit must not be acknowledged as this create.
    if(Object.entries(expected).some(([key,value])=>stored[key]!==value)||
        (Object.hasOwn(receipt,"version")&&stored.version!==receipt.version))throw new Conflict();
    return respond(table==="specimens"?{...receipt,code:stored.code}:receipt,201);
  }
}

// A shared contract keeps owner CRUD and cultivation errors, validation and retries equivalent.
export { ID, Invalid, Conflict, NotFound, respond, checkKeys, ident, version, text,
  parseDate, parseBody, safeError, changed, versionAfterMiss, createInput, insertCreate, correctionFields };
