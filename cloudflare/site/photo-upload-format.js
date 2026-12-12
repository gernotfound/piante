// Client-side binary upload framing, independent of HTTP. The server validates
// the declared lengths, actual WebP container, dimensions and digest.
export function photoUploadBody(header,image,thumbnail=null){
  if(!(image instanceof Blob)||image.type!=="image/webp"||!image.size||
     (thumbnail!==null&&(!(thumbnail instanceof Blob)||thumbnail.type!=="image/webp"||!thumbnail.size)))
    throw Error("invalid_photo_upload");
  const metadata={...header,image_bytes:image.size,...(Object.hasOwn(header,"version")?{}:{thumb_bytes:thumbnail?.size??0})};
  const json=new TextEncoder().encode(JSON.stringify(metadata));
  if(!json.length||json.length>4096)throw Error("invalid_photo_upload");
  const prefix=new Uint8Array(4);new DataView(prefix.buffer).setUint32(0,json.length);
  return new Blob([prefix,json,image,...(thumbnail?[thumbnail]:[])],{type:"application/octet-stream"});
}
