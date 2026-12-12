import {Invalid,checkKeys,version,text,parseDate} from "./admin-write-common.js";
import {photoDigest,PHOTO_ID} from "../site/photo-backup-format.js";

const MAX_HEADER=4096,MAX_UPLOAD=1480000+MAX_HEADER+4;
function requireInput(ok){if(!ok)throw new Invalid();}
function matches(bytes,offset,ascii){return [...ascii].every((c,i)=>bytes[offset+i]===c.charCodeAt(0));}

// Accept only the simple, still WebP container produced by the browser canvas.
// Do not accept EXIF/XMP, animation, SVG, arbitrary RIFF chunks or trailing data.
// The Worker checks the container and dimensions, not decompressed pixels.
export function webpDimensions(bytes){
  requireInput(bytes instanceof Uint8Array&&bytes.length>=26&&matches(bytes,0,"RIFF")&&matches(bytes,8,"WEBP"));
  const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  requireInput(v.getUint32(4,true)===bytes.length-8);
  const chunk=v.getUint32(16,true);
  requireInput(chunk>5&&20+chunk+(chunk%2)===bytes.length&&(! (chunk%2)||bytes.at(-1)===0));
  let width,height;
  if(matches(bytes,12,"VP8 ")){
    requireInput(chunk>10&&(bytes[20]&1)===0&&bytes[23]===0x9d&&bytes[24]===1&&bytes[25]===0x2a);
    width=v.getUint16(26,true)&0x3fff;height=v.getUint16(28,true)&0x3fff;
  }else if(matches(bytes,12,"VP8L")){
    requireInput(bytes[20]===0x2f);
    const bits=v.getUint32(21,true);
    requireInput((bits>>>29)===0);
    width=(bits&0x3fff)+1;height=((bits>>>14)&0x3fff)+1;
  }else throw new Invalid();
  requireInput(width>0&&height>0);
  return {width,height};
}
async function boundedBody(request){
  requireInput(request.headers.get("Content-Type")==="application/octet-stream"&&request.body);
  const reader=request.body.getReader(),chunks=[];
  let total=0;
  try{
    while(true){
      const {value,done}=await reader.read();if(done)break;
      total+=value.byteLength;
      if(total>MAX_UPLOAD){await reader.cancel();throw new Invalid();}
      chunks.push(value);
    }
    const bytes=new Uint8Array(total);let offset=0;
    for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}
    return bytes;
  }catch{throw new Invalid();}
  finally{reader.releaseLock();}
}
async function variant(bytes,maxEdge,maxBytes){
  requireInput(bytes.length>0&&bytes.length<=maxBytes);
  const {width,height}=webpDimensions(bytes);
  requireInput(Math.max(width,height)<=maxEdge);
  return {bytes,width,height,sha256:await photoDigest(bytes)};
}
export async function parsePhotoUpload(request,{archive=false}={}){
  const bytes=await boundedBody(request);
  requireInput(bytes.length>4);
  const size=new DataView(bytes.buffer).getUint32(0);
  requireInput(size>0&&size<=MAX_HEADER&&4+size<bytes.length);
  let header;
  try{header=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes.subarray(4,4+size)));}
  catch{throw new Invalid();}
  checkKeys(header,archive?["version","image_bytes"]:["id","kind","taken_on","note","image_bytes","thumb_bytes"],
    archive?["version","image_bytes"]:["id","kind","image_bytes","thumb_bytes"]);
  const kind=archive?"archive":header.kind;
  requireInput(["cover","archive"].includes(kind)&&Number.isSafeInteger(header.image_bytes)&&header.image_bytes>0);
  const thumbBytes=archive?0:header.thumb_bytes;
  requireInput(Number.isSafeInteger(thumbBytes)&&thumbBytes>=0&&
    (kind==="cover"?thumbBytes>0:thumbBytes===0)&&
    4+size+header.image_bytes+thumbBytes===bytes.length);
  const image=await variant(bytes.slice(4+size,4+size+header.image_bytes),kind==="cover"?3840:1600,kind==="cover"?1400000:200000);
  const thumbnail=kind==="cover"?await variant(bytes.slice(4+size+header.image_bytes),640,80000):null;
  if(archive)return {version:version(header.version),image};
  requireInput(typeof header.id==="string"&&PHOTO_ID.test(header.id));
  return {id:header.id,kind,taken_on:parseDate(header.taken_on??null),note:text(header.note??null,500),image,thumbnail};
}
