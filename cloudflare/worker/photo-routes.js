import {ID,Invalid,Conflict,NotFound,respond,parseBody,checkKeys,version,safeError} from "./admin-write-common.js";
import {PHOTO_ID,PHOTO_VARIANT_LIMITS} from "../site/photo-backup-format.js";
import {parsePhotoUpload} from "./photo-upload.js";
import {readPhotoBackupStart} from "./photo-backup-snapshot.js";
import {readPhotoBackupPage,readPhotoBackupPart} from "./photo-backup-parts.js";
import {BackupTooLarge} from "./admin-backup.js";

const ROOT="/api/v1/admin/specimens/";
const BACKUP_ROOT="/api/v1/admin/photo-backup/";
const META="id,specimen_id,kind,is_public,taken_on,note,created_at,version,width,height,sha256,thumb_width,thumb_height,thumb_sha256,length(image) AS image_bytes,length(thumbnail) AS thumb_bytes,byte_count";
const photoMeta=(db,specimen,id)=>db.prepare("SELECT "+META+" FROM specimen_photos WHERE specimen_id=? AND id=?").bind(specimen,id);
function error(status,code){return respond({error:{code}},status);}
function integer(n,min,max){return Number.isSafeInteger(n)&&n>=min&&n<=max;}
function input(ok){if(!ok)throw new Invalid();}
function origin(request,url){return request.headers.get("Origin")===url.origin&&[null,"same-origin"].includes(request.headers.get("Sec-Fetch-Site"));}
function changed(error){return /Photo budget exceeded/.test(String(error?.message));}
function stateMatches(row,data){
  const {image,thumbnail}=data;
  return row&&row.sha256===image.sha256&&row.width===image.width&&row.height===image.height&&row.image_bytes===image.bytes.length&&
    row.thumb_sha256===(thumbnail?.sha256??null)&&row.thumb_width===(thumbnail?.width??null)&&
    row.thumb_height===(thumbnail?.height??null)&&row.thumb_bytes===(thumbnail?.bytes.length??null);
}
function createMatches(row,data){
  return row?.version===1&&row.kind===data.kind&&row.is_public===0&&row.taken_on===data.taken_on&&row.note===data.note&&stateMatches(row,data);
}
async function readAfter(db,specimen,id,statement){
  const results=await db.batch([statement,photoMeta(db,specimen,id)]);
  if(!Array.isArray(results)||results.length!==2||results.some(r=>r?.success!==true)||
      !Array.isArray(results[1].results)||results[1].results.length>1)throw Error("photo_write_unconfirmed");
  return results[1].results[0]??null;
}
async function createPhoto(db,specimen,data,now){
  const {id,kind,taken_on,note,image,thumbnail}=data;
  const previous=await photoMeta(db,specimen,id).first();
  if(previous){if(createMatches(previous,data))return respond(previous,201);throw new Conflict();}
  if(!await db.prepare("SELECT id FROM specimens WHERE id=?").bind(specimen).first())throw new NotFound();
  const statement=db.prepare(`INSERT INTO specimen_photos
    (id,specimen_id,kind,taken_on,note,created_at,width,height,sha256,image,thumb_width,thumb_height,thumb_sha256,thumbnail,byte_count)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(id,specimen,kind,taken_on,note,now,image.width,image.height,image.sha256,image.bytes.buffer,
      thumbnail?.width??null,thumbnail?.height??null,thumbnail?.sha256??null,thumbnail?.bytes.buffer??null,image.bytes.length+(thumbnail?.bytes.length??0));
  let row;
  try{row=await readAfter(db,specimen,id,statement);}
  catch(e){
    // A lost response after commit can be acknowledged by matching the same
    // UUID and normalized content. Never allocate a replacement UUID here.
    row=await photoMeta(db,specimen,id).first();
    if(!row){if(changed(e))return error(409,"photo_budget_exceeded");if(/Photo already recorded/.test(String(e?.message)))throw new Conflict();throw e;}
  }
  if(!createMatches(row,data))throw new Conflict();
  return respond(row,201);
}
async function archivePhoto(db,specimen,id,data){
  const {version:expected,image}=data;
  const statement=db.prepare(`UPDATE specimen_photos SET kind='archive',is_public=0,version=version+1,width=?,height=?,sha256=?,image=?,
    thumb_width=NULL,thumb_height=NULL,thumb_sha256=NULL,thumbnail=NULL,byte_count=?
    WHERE specimen_id=? AND id=? AND version=? AND kind='cover'`)
    .bind(image.width,image.height,image.sha256,image.bytes.buffer,image.bytes.length,specimen,id,expected);
  let row;
  try{row=await readAfter(db,specimen,id,statement);}
  catch(e){
    row=await photoMeta(db,specimen,id).first();
    if(!row)throw e;
    if(/Archive cannot increase photo size/.test(String(e?.message)))return error(409,"photo_archive_too_large");
  }
  if(!row)throw new NotFound();
  if(row.version!==expected+1||row.kind!=="archive"||row.is_public!==0||!stateMatches(row,{image,thumbnail:null}))throw new Conflict();
  return respond(row);
}
async function visibility(db,specimen,id,data){
  checkKeys(data,["version","is_public"],["version","is_public"]);
  const expected=version(data.version);input(typeof data.is_public==="boolean");
  const value=data.is_public?1:0;
  const statement=db.prepare(`UPDATE specimen_photos SET is_public=?,version=version+1
    WHERE specimen_id=? AND id=? AND version=? AND kind='cover' AND is_public<>?`)
    .bind(value,specimen,id,expected,value);
  let row;
  try{row=await readAfter(db,specimen,id,statement);}
  catch(e){
    if(/Specimen is not published/.test(String(e?.message)))return error(409,"specimen_not_published");
    row=await photoMeta(db,specimen,id).first();if(!row)throw e;
  }
  if(!row)throw new NotFound();
  if(row.version!==expected+1||row.kind!=="cover"||row.is_public!==value)throw new Conflict();
  return respond(row);
}
function queryParams(url,allowed){
  const values={};
  for(const [key,value] of url.searchParams){
    input(allowed.includes(key)&&!Object.hasOwn(values,key));
    values[key]=value;
  }
  return values;
}
async function listPhotos(db,specimen,url){
  const params=queryParams(url,["after"]);
  input(params.after===undefined||PHOTO_ID.test(params.after));
  const result=await db.readBatch([
    db.prepare("SELECT id FROM specimens WHERE id=?").bind(specimen),
    db.prepare("SELECT "+META+" FROM specimen_photos WHERE specimen_id=? AND kind='cover'").bind(specimen),
    db.prepare("SELECT "+META+` FROM specimen_photos WHERE specimen_id=? AND kind='archive' AND
      (? IS NULL OR (coalesce(taken_on,substr(created_at,1,10)),created_at,id) <
        (SELECT coalesce(taken_on,substr(created_at,1,10)),created_at,id FROM specimen_photos WHERE specimen_id=? AND id=? AND kind='archive'))
      ORDER BY coalesce(taken_on,substr(created_at,1,10)) DESC,created_at DESC,id DESC LIMIT 21`)
      .bind(specimen,params.after??null,specimen,params.after??null),
    db.prepare("SELECT bytes_used,photo_count,revision FROM specimen_photo_budget WHERE id=1"),
    db.prepare("SELECT id FROM specimen_photos WHERE specimen_id=? AND id=? AND kind='archive'").bind(specimen,params.after??null)
  ]);
  if(!Array.isArray(result)||result.length!==5||result.some(r=>r?.success!==true||!Array.isArray(r.results)))throw Error("photo_list_unconfirmed");
  if(result[0].results.length!==1)throw new NotFound();
  if(result[1].results.length>1||result[3].results.length!==1||result[2].results.length>21)throw Error("photo_list_unconfirmed");
  if(params.after!==undefined&&result[4].results.length!==1)throw new Invalid();
  const archive=result[2].results.slice(0,20);
  return respond({cover:result[1].results[0]??null,archive,nextCursor:result[2].results.length>20?archive.at(-1).id:null,budget:result[3].results[0]});
}
function imageResponse(row,variant){
  if(!row||row.data===null)return error(404,"not_found");
  if(!Object.hasOwn(PHOTO_VARIANT_LIMITS,variant)||!(Array.isArray(row.data)||row.data instanceof Uint8Array)||
    !integer(row.data.length,1,PHOTO_VARIANT_LIMITS[variant]))throw Error("invalid_photo_bytes");
  return new Response(new Uint8Array(row.data),{headers:{"Content-Type":"image/webp","Cache-Control":"no-store, max-age=0",
    "X-Content-Type-Options":"nosniff","Cross-Origin-Resource-Policy":"same-origin"}});
}
async function privateImage(db,specimen,id,variant){
  const col=variant==="image"?"image":"thumbnail";
  const row=await db.prepare("SELECT "+col+" AS data FROM specimen_photos WHERE specimen_id=? AND id=?").bind(specimen,id).first();
  return imageResponse(row,variant);
}
async function backupRoute(request,db,url,recheck){
  const action=url.pathname.slice(BACKUP_ROOT.length);
  if(!["start","page","part"].includes(action))return error(404,"not_found");
  if(request.method!=="POST")return error(405,"method_not_allowed");
  if(url.search||!origin(request,url))return error(403,"forbidden");
  try{
    let result;
    if(action==="start"){
      // No request body or caller-supplied schema configuration.
      // workerd may expose an empty stream for a bodyless POST.
      if(request.body){
        const reader=request.body.getReader();
        try{
          while(true){
            const {done,value}=await reader.read();
            if(done)break;
            if(value.byteLength){await reader.cancel();throw new Invalid();}
          }
        }finally{reader.releaseLock();}
      }
      result=await readPhotoBackupStart(db);
    }else{
      const data=await parseBody(request);
      if(action==="page"){
        checkKeys(data,["revision","after"],["revision","after"]);
        result=await readPhotoBackupPage(db,data);
      }else{
        checkKeys(data,["id","version","revision","variant","offset"],["id","version","revision","variant","offset"]);
        result=await readPhotoBackupPart(db,data);
      }
    }
    if(!await recheck())return error(403,"forbidden");
    return respond(result);
  }catch(e){
    if(e instanceof BackupTooLarge)return error(413,"backup_too_large");
    if(e?.message==="photo_backup_snapshot_changed")return error(409,"photo_backup_snapshot_changed");
    if(["invalid_photo_backup_page","invalid_photo_backup_part"].includes(e?.message))return error(400,"invalid_request");
    return safeError(e);
  }
}

// Router calls this only after the Kinde owner check. Every private response
// rechecks the session after reading, and mutations recheck after body parsing.
export async function adminPhotoRoute(request,db,url,recheck,now=new Date().toISOString()){
  if(url.pathname.startsWith(BACKUP_ROOT))return backupRoute(request,db,url,recheck);
  if(!url.pathname.startsWith(ROOT))return null;
  const [specimen,kind,id,action,...extra]=url.pathname.slice(ROOT.length).split("/");
  if(kind!=="photos"||!ID.test(specimen))return null;
  if(extra.length||id!==undefined&&!PHOTO_ID.test(id))return error(404,"not_found");
  const method=request.method;
  try{
    if(method==="GET"){
      let result;
      if(id===undefined)result=await listPhotos(db,specimen,url);
      else if(action===undefined&&!url.search){
        const row=await photoMeta(db,specimen,id).first();result=row?respond(row):error(404,"not_found");
      }else if(["image","thumbnail"].includes(action)&&!url.search)result=await privateImage(db,specimen,id,action);
      else return error(404,"not_found");
      return await recheck()?result:error(403,"forbidden");
    }
    if(url.search||!origin(request,url))return error(403,"forbidden");
    if(method==="POST"&&id===undefined){
      const data=await parsePhotoUpload(request);
      return await recheck()?await createPhoto(db,specimen,data,now):error(403,"forbidden");
    }
    if(method==="POST"&&id&&action==="archive"){
      const data=await parsePhotoUpload(request,{archive:true});
      return await recheck()?await archivePhoto(db,specimen,id,data):error(403,"forbidden");
    }
    if(method==="PUT"&&id&&action==="visibility"){
      const data=await parseBody(request);
      return await recheck()?await visibility(db,specimen,id,data):error(403,"forbidden");
    }
    return error(405,"method_not_allowed");
  }catch(e){return safeError(e);}
}

export async function publicPhotoRoute(request,db,url){
  const match=url.pathname.match(/^\/api\/v1\/catalog\/photos\/([^/]+)\/([1-9][0-9]{0,15})\/(image|thumbnail)$/);
  if(!match)return null;
  if(request.method!=="GET")return error(405,"method_not_allowed");
  const [,id,rawVersion,variant]=match;
  if(url.search||!PHOTO_ID.test(id)||!integer(Number(rawVersion),1,Number.MAX_SAFE_INTEGER))return error(400,"invalid_request");
  try{
    const col=variant==="image"?"image":"thumbnail";
    // Only the public view may be queried on the anonymous path.
    const row=await db.prepare("SELECT "+col+" AS data FROM public_specimen_photos WHERE id=? AND version=?").bind(id,Number(rawVersion)).first();
    return imageResponse(row,variant);
  }catch{return error(503,"service_unavailable");}
}
