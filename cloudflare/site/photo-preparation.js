// Browser-side preparation only: source files and their original metadata must not be uploaded.
export const PHOTO_PROFILES = Object.freeze({
  cover: Object.freeze({ maxEdge: 3840, maxBytes: 1400000, qualities: Object.freeze([.92,.88,.84,.80]) }),
  archive: Object.freeze({ maxEdge: 1600, maxBytes: 200000, qualities: Object.freeze([.80,.72,.64,.56]) }),
  thumbnail: Object.freeze({ maxEdge: 640, maxBytes: 80000, qualities: Object.freeze([.82,.74,.66,.58]) })
});
const MAX_SOURCE_BYTES = 30_000_000;
const MAX_SOURCE_PIXELS = 50_000_000;

export function photoDimensions(width, height, maxEdge) {
  if (![width,height,maxEdge].every(Number.isSafeInteger) || width<1 || height<1 || maxEdge<1)
    throw new Error("invalid_photo_dimensions");
  const scale=Math.min(1,maxEdge/Math.max(width,height));
  return {width:Math.max(1,Math.round(width*scale)),height:Math.max(1,Math.round(height*scale))};
}

async function decodePhoto(source) {
  if (!(source instanceof Blob) || !source.size || source.size>MAX_SOURCE_BYTES)
    throw new Error("invalid_photo_size");
  // SVG/HTML and arbitrary uploaded document formats are not accepted as photos.
  if (!["image/jpeg","image/png","image/webp","image/heic","image/heif","image/avif",""].includes(source.type))
    throw new Error("unsupported_photo_type");
  // Only accept recognized raster signatures, including when a phone omits MIME.
  const header=new Uint8Array(await source.slice(0,32).arrayBuffer());
  const match=(offset,values)=>values.every((value,i)=>header[offset+i]===value);
  const jpeg=match(0,[255,216,255]);
  const png=match(0,[137,80,78,71,13,10,26,10]);
  const webp=match(0,[82,73,70,70])&&match(8,[87,69,66,80]);
  const iso=match(4,[102,116,121,112])&&["heic","heix","hevc","hevx","mif1","msf1","avif","avis"].includes(String.fromCharCode(...header.slice(8,12)));
  if (!jpeg&&!png&&!webp&&!iso) throw new Error("unsupported_photo_type");
  // HTMLImageElement uses the browser's image orientation handling and supports
  // HEIF only on browsers that provide a decoder. Never send the original as fallback.
  const url=URL.createObjectURL(source);
  const image=new Image();
  try {
    image.src=url;
    try { await image.decode(); }
    catch { throw new Error("photo_decode_failed"); }
    const width=image.naturalWidth,height=image.naturalHeight;
    if (!width||!height||width*height>MAX_SOURCE_PIXELS) throw new Error("invalid_photo_dimensions");
    return {image,width,height,release:()=>URL.revokeObjectURL(url)};
  } catch(error) {
    URL.revokeObjectURL(url);
    throw error;
  }
}

function encode(canvas,quality) {
  return new Promise((resolve,reject)=>{
    canvas.toBlob(blob=>{
      if (!blob||blob.type!=="image/webp"||!blob.size) reject(new Error("webp_encoding_unavailable"));
      else resolve(blob);
    },"image/webp",quality);
  });
}

async function render(decoded,profile) {
  const {width,height}=photoDimensions(decoded.width,decoded.height,profile.maxEdge);
  const canvas=document.createElement("canvas");
  canvas.width=width;
  canvas.height=height;
  try {
    const context=canvas.getContext("2d",{alpha:false,colorSpace:"srgb"});
    if (!context) throw new Error("photo_canvas_unavailable");
    context.fillStyle="#ffffff";
    context.fillRect(0,0,width,height);
    context.imageSmoothingQuality="high";
    context.drawImage(decoded.image,0,0,width,height);
    for(const quality of profile.qualities) {
      const blob=await encode(canvas,quality);
      if(blob.size<=profile.maxBytes) return {blob,width,height};
    }
    // Never silently shrink a requested 4K cover beyond the agreed resolution cap.
    throw new Error("photo_size_budget_exceeded");
  } finally { canvas.width=0; canvas.height=0; }
}

export async function prepareCover(source) {
  const decoded=await decodePhoto(source);
  try {
    const cover=await render(decoded,PHOTO_PROFILES.cover);
    const thumbnail=await render(decoded,PHOTO_PROFILES.thumbnail);
    return {cover,thumbnail};
  } finally { decoded.release(); }
}

export async function prepareArchivePhoto(source) {
  const decoded=await decodePhoto(source);
  try { return await render(decoded,PHOTO_PROFILES.archive); }
  finally { decoded.release(); }
}
