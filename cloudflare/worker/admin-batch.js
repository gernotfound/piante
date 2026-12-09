import { Conflict,Invalid,respond } from "./admin-write-common.js";
export const MAX_BATCH=20;
export function batchQuantity(value){
  if(!Number.isSafeInteger(value)||value<2||value>MAX_BATCH)throw new Invalid();
  return value;
}
const ID=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const CODE=/^[A-HJ-NP-Z2-9]{6}$/;
function validReceipt(receipt,id,kind,quantity,targets){
  if(receipt?.id!==id||receipt.quantity!==quantity||!Array.isArray(receipt.items)||receipt.items.length!==quantity||
    receipt.items.some(row=>!row||typeof row.id!=="string"||!ID.test(row.id))||
    new Set(receipt.items.map(row=>row.id)).size!==quantity)return false;
  if(kind==="specimens")return receipt.items.every(row=>row.version===1&&typeof row.code==="string"&&CODE.test(row.code))&&
    new Set(receipt.items.map(row=>row.code)).size===quantity;
  return receipt.items.every((row,index)=>row.specimen_id===targets[index]);
}
// The canonical payload is built by the caller in fixed key order after validation.
export async function commitCultivationBatch(db,{id,kind,canonical,quantity,targets,now,build}){
  const digest=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify(canonical)))),
    byte=>byte.toString(16).padStart(2,"0")).join("");
  async function recover(){
    const row=await db.prepare("SELECT kind,request_digest,receipt_json FROM cultivation_batches WHERE id=? LIMIT 1").bind(id).first();
    if(!row)return null;
    if(row.kind!==kind||row.request_digest!==digest)throw new Conflict();
    const receipt=JSON.parse(row.receipt_json);
    if(!validReceipt(receipt,id,kind,quantity,targets))throw Error("Invalid batch receipt");
    return respond(receipt,201);
  }
  const existing=await recover();
  if(existing)return existing;
  const {items,statements}=build();
  const receipt={id,quantity,items};
  if(!validReceipt(receipt,id,kind,quantity,targets))throw Error("Invalid prepared batch");
  try{
    const result=await db.batch([
      db.prepare("INSERT INTO cultivation_batches(id,kind,request_digest,receipt_json,created_at) VALUES (?,?,?,?,?)")
        .bind(id,kind,digest,JSON.stringify(receipt),now),
      ...statements
    ]);
    if(!Array.isArray(result)||result.length!==statements.length+1||
      result.some(row=>row?.success!==true||row.meta?.changes!==1))throw Error("Invalid batch result");
    return respond(receipt,201);
  }catch(error){
    // A competing transaction or a lost response may have committed the whole batch.
    // The receipt is immutable and was inserted in that same transaction.
    const committed=await recover();
    if(committed)return committed;
    throw error;
  }
}
