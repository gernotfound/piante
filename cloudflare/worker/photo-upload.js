import {Invalid,checkKeys,version,text,parseDate} from "./admin-write-common.js";
import {photoDigest,PHOTO_ID} from "../site/photo-backup-format.js";

const MAX_HEADER=4096,MAX_UPLOAD=1480000+MAX_HEADER+4;
function requireInput(ok){if(!ok)throw new Invalid();}
function matches(bytes,offset,ascii){return [...ascii].every((c,i)=>bytes[offset+i]===c.charCodeAt(0));}

// Accept still WebP from a canvas. Chromium emits a VP8X/ICCP wrapper
// for its generated sRGB profile; retaining that profile preserves colors.
// No EXIF/XMP, animation, unknown chunks or trailing data are accepted.
// The Worker checks structure and dimensions, not decompressed pixels.
export function webpDimensions(bytes){
  requireInput(bytes instanceof Uint8Array&&bytes.length>=26&&matches(bytes,0,"RIFF")&&matches(bytes,8,"WEBP"));
  const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  requireInput(v.getUint32(4,true)===bytes.length-8);
  let position=12,extended=null,icc=false,frame=null;
  while(position<bytes.length){
    requireInput(!frame&&position+8<=bytes.length);
    const size=v.getUint32(position+4,true),start=position+8,end=start+size,next=end+(size%2);
    requireInput(size>0&&next<=bytes.length&&(!(size%2)||bytes[end]===0));
    if(matches(bytes,position,"VP8X")){
      requireInput(position===12&&size===10&&[0,32].includes(bytes[start])&&
        bytes[start+1]===0&&bytes[start+2]===0&&bytes[start+3]===0);
      const u24=i=>bytes[i]+bytes[i+1]*256+bytes[i+2]*65536;
      extended={icc:bytes[start]===32,width:u24(start+4)+1,height:u24(start+7)+1};
    }else if(matches(bytes,position,"ICCP")){
      requireInput(extended?.icc&&!icc&&size>=128&&size<=65536&&
        v.getUint32(start)===size&&matches(bytes,start+36,"acsp"));
      icc=true;
    }else if(matches(bytes,position,"VP8 ")){
      requireInput(size>10&&(bytes[start]&1)===0&&bytes[start+3]===0x9d&&bytes[start+4]===1&&bytes[start+5]===0x2a);
      frame={width:v.getUint16(start+6,true)&0x3fff,height:v.getUint16(start+8,true)&0x3fff};
    }else if(matches(bytes,position,"VP8L")){
      requireInput(size>5&&bytes[start]===0x2f);
      const bits=v.getUint32(start+1,true);
      requireInput((bits>>>29)===0);
      frame={width:(bits&0x3fff)+1,height:((bits>>>14)&0x3fff)+1};
    }else throw new Invalid();
    position=next;
  }
  requireInput(position===bytes.length&&frame&&frame.width>0&&frame.height>0&&
    (!extended||(extended.icc===icc&&extended.width===frame.width&&extended.height===frame.height)));
  return frame;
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
