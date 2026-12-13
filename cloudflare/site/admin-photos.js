import {prepareCover,prepareArchivePhoto,PHOTO_PROFILES} from "./photo-preparation.js";
import {photoUploadBody} from "./photo-upload-format.js";
import {photoDigest,photoDescriptors,PHOTO_BACKUP_MAX_BYTES,PHOTO_BACKUP_MAX_COUNT} from "./photo-backup-format.js";

function node(tag,text,className){
  const element=document.createElement(tag);
  if(text!==undefined)element.textContent=text;
  if(className)element.className=className;
  return element;
}
function button(text){const b=node("button",text,"button button-secondary");b.type="button";return b;}
function photoPath(specimen){return "/api/v1/admin/specimens/"+encodeURIComponent(specimen)+"/photos";}
function dateText(value){return value?value.split("-").reverse().join("/"):"Data scatto non indicata";}
function sizeText(bytes){return new Intl.NumberFormat("it-IT",{maximumFractionDigits:2}).format(bytes/1000000)+" MB";}
export function photoError(error){
  if(error.message==="photo_size_budget_exceeded")return "L'immagine non rientra nel limite di qualità e dimensione previsto. Scegli un'altra foto.";
  if(error.message==="webp_encoding_unavailable"||error.message==="unsupported_photo_type"||error.message==="photo_decode_failed")return "Il formato non è supportato da questo browser. Prova con una foto JPEG, PNG o WebP.";
  if(error.message==="photo_budget_exceeded")return "Lo spazio fotografico disponibile è terminato. Nessun dato esistente è stato modificato.";
  if(error.message==="photo_archive_too_large")return "La versione compressa è più grande della copertina. La copertina è rimasta intatta.";
  if(error.message==="specimen_not_published")return "Pubblica prima la pianta nel catalogo; la copertina è ancora privata.";
  if(error.message==="conflict")return "La fotografia o la copertina è cambiata. Controlla lo stato registrato prima di riprovare.";
  if(["access_denied","request_forbidden"].includes(error.message))return "Accesso non confermato. La bozza resta disponibile in questa scheda.";
  if(["invalid_photo_size","invalid_photo_dimensions","invalid_request"].includes(error.message))return "Fotografia o dati non validi. Controlla il file e i campi.";
  return "Operazione non confermata. Controlla le fotografie registrate prima di riprovare.";
}
export async function makePhotoDraft(file,kind,{taken_on=null,note=null}={}){
  const prepared=kind==="cover"?await prepareCover(file):{cover:await prepareArchivePhoto(file),thumbnail:null};
  const image=prepared.cover,thumbnail=prepared.thumbnail;
  const sha256=await photoDigest(await image.blob.arrayBuffer());
  const thumb_sha256=thumbnail?await photoDigest(await thumbnail.blob.arrayBuffer()):null;
  return {id:crypto.randomUUID(),kind,taken_on:taken_on||null,note:note?.trim()||null,image,thumbnail,sha256,thumb_sha256};
}
function receiptMatches(row,specimen,draft){
  return row?.id===draft.id&&row.specimen_id===specimen&&row.kind===draft.kind&&row.version===1&&row.is_public===0&&
    row.taken_on===draft.taken_on&&row.note===draft.note&&row.sha256===draft.sha256&&row.thumb_sha256===draft.thumb_sha256&&
    row.width===draft.image.width&&row.height===draft.image.height&&row.image_bytes===draft.image.blob.size&&
    row.thumb_bytes===(draft.thumbnail?.blob.size??null)&&row.thumb_width===(draft.thumbnail?.width??null)&&row.thumb_height===(draft.thumbnail?.height??null);
}
export async function uploadPhotoDraft(api,specimen,draft){
  const path=photoPath(specimen);
  const payload=photoUploadBody({id:draft.id,kind:draft.kind,taken_on:draft.taken_on,note:draft.note},draft.image.blob,draft.thumbnail?.blob??null);
  try{
    const row=await api(path,{method:"POST",headers:{"Content-Type":"application/octet-stream"},body:payload});
    if(!receiptMatches(row,specimen,draft))throw Error("invalid_photo_receipt");
    return row;
  }catch(error){
    if(["access_denied","request_forbidden","invalid_request","photo_budget_exceeded"].includes(error.message))throw error;
    // A missing acknowledgement does not authorize a new UUID. Read back the
    // exact attempted photo and compare normalized metadata plus both digests.
    try{
      const row=await api(path+"/"+draft.id);
      if(receiptMatches(row,specimen,draft))return row;
    }catch{/* Preserve the original draft and its UUID. */}
    throw error;
  }
}
function checkMeta(row,specimen,kind){
  photoDescriptors(row,1);
  if(row.specimen_id!==specimen||row.kind!==kind)throw Error("invalid_photo_response");
}
function ownImage(path,row,variant){
  const image=node("img");image.alt="Fotografia della pianta";
  image.loading="lazy";image.decoding="async";image.src=path+"/"+row.id+"/"+variant;
  return image;
}
function imageLink(path,row,variant,label){
  const link=node("a",label,"button button-secondary");link.href=path+"/"+row.id+"/"+variant;
  link.target="_blank";link.rel="noopener noreferrer";return link;
}

export function renderPhotos({details,specimen,api,runPhotoWrite,isBusy,sessionStamp,isCurrent,formSnapshot,detailBaselines,onCoverChange}){
  const path=photoPath(specimen.id);
  const section=node("section",undefined,"admin-photo-section");
  const heading=node("h3","Fotografie");
  const status=node("p","","admin-status");status.setAttribute("role","status");status.setAttribute("aria-live","polite");
  const budget=node("p","","photo-budget");
  const coverRoot=node("div",undefined,"photo-cover");
  const history=node("div",undefined,"photo-history");
  const historyTitle=node("h4","Archivio privato");
  const reload=button("Aggiorna fotografie"),more=button("Altre fotografie");more.hidden=true;
  const form=node("form",undefined,"admin-form admin-photo-upload");
  const input=node("input");input.type="file";input.name="photo";input.accept="image/jpeg,image/png,image/webp,image/heic,image/heif,image/avif";input.id="specimen-photo-file";
  const label=node("label","Seleziona fotografia");label.htmlFor=input.id;
  const kind=node("select");kind.id="specimen-photo-kind";kind.name="kind";
  for(const [value,title] of [["cover","Copertina ad alta qualità"],["archive","Foto privata da archiviare"]]){const option=node("option",title);option.value=value;kind.append(option);}
  const kindLabel=node("label","Destinazione");kindLabel.htmlFor=kind.id;
  const date=node("input");date.type="date";date.id="specimen-photo-date";date.name="taken_on";
  const dateLabel=node("label","Data dello scatto (facoltativa)");dateLabel.htmlFor=date.id;
  const note=node("textarea");note.rows=2;note.maxLength=500;note.id="specimen-photo-note";note.name="note";
  const noteLabel=node("label","Descrizione privata (facoltativa)");noteLabel.htmlFor=note.id;
  const submit=node("button","Carica fotografia","button button-primary");submit.type="submit";
  const discard=button("Scarta bozza dopo verifica");discard.hidden=true;
  const preview=node("img");preview.alt="Anteprima della fotografia selezionata";preview.hidden=true;preview.className="photo-preview";
  const help=node("p","La copertina è privata finché non scegli di mostrarla nel catalogo. Le foto in archivio restano sempre private.","filter-hint");
  form.append(label,input,preview,kindLabel,kind,dateLabel,date,noteLabel,note,help,submit,discard);
  section.append(heading,status,budget,reload,coverRoot,form,historyTitle,history,more);
  details.append(section);
  let currentCover=null,cursor=null,loaded=false,loading=false,generation=0,pending=null,previewUrl=null;
  let observedCoverId=specimen.cover_photo_id??null;
  const seen=new Set();
  const valid=stamp=>section.isConnected&&isCurrent(stamp);
  function cleanPreview(){
    if(previewUrl!==null)URL.revokeObjectURL(previewUrl);
    previewUrl=null;preview.removeAttribute("src");preview.hidden=true;
  }
  input.addEventListener("change",()=>{
    if(pending)return;
    cleanPreview();
    if(input.files[0]){
      previewUrl=URL.createObjectURL(input.files[0]);preview.src=previewUrl;preview.hidden=false;
    }
  });
  // clearDetails removes the section; revoke the local preview without storing
  // original image bytes in sessionStorage or localStorage.
  const observer=new MutationObserver(()=>{if(!section.isConnected){cleanPreview();observer.disconnect();}});
  observer.observe(details,{childList:true});
  function sync(){
    const locked=Boolean(pending);
    for(const control of [input,kind,date,note])control.disabled=locked;
    discard.hidden=!locked;
    submit.textContent=locked?"Riprova caricamento":"Carica fotografia";
    if(!locked){
      kind.options[0].disabled=Boolean(currentCover);
      if(currentCover&&kind.value==="cover")kind.value="archive";
    }
    submit.disabled=!loaded;
    more.hidden=!cursor;
  }
  function showCover(){
    coverRoot.replaceChildren(node("h4","Copertina attuale"));
    if(!currentCover){coverRoot.append(node("p","Nessuna copertina registrata."));return;}
    const row=currentCover;
    coverRoot.append(ownImage(path,row,"thumbnail"),node("p",dateText(row.taken_on)+" · "+row.width+" × "+row.height+" px"),
      node("p",row.is_public?"Visibile nel catalogo pubblico":"Privata"));
    const actions=node("div",undefined,"photo-actions");
    const archive=button("Archivia foto"),visibility=button(row.is_public?"Rendi privata":"Mostra nel catalogo");
    visibility.disabled=!row.is_public&&!specimen.published_at;
    actions.append(imageLink(path,row,"image","Apri alta qualità"),archive,visibility);
    coverRoot.append(actions);
    archive.addEventListener("click",async()=>{
      if(isBusy()||!loaded)return;
      if(!window.confirm("Archiviare la copertina? Verrà conservata una versione compressa e rimossa quella ad alta qualità dal gestionale e dal catalogo."))return;
      const stamp=sessionStamp();
      try{
        status.textContent="Preparazione dell'archivio…";
        await runPhotoWrite(form,async()=>{
          const source=await api(path+"/"+row.id+"/image",undefined,"blob");
          const original={blob:source,width:row.width,height:row.height};
          // If already small, keep the exact image rather than re-encoding
          // needlessly or risking a larger archive. The thumbnail is removed.
          const reduced=Math.max(row.width,row.height)<=PHOTO_PROFILES.archive.maxEdge&&source.size<=PHOTO_PROFILES.archive.maxBytes
            ?original:await prepareArchivePhoto(source);
          const hash=await photoDigest(await reduced.blob.arrayBuffer());
          const body=photoUploadBody({version:row.version},reduced.blob);
          const saved=await api(path+"/"+row.id+"/archive",{method:"POST",headers:{"Content-Type":"application/octet-stream"},body});
          if(saved?.id!==row.id||saved.specimen_id!==specimen.id||saved.version!==row.version+1||saved.kind!=="archive"||
            saved.is_public!==0||saved.sha256!==hash||saved.image_bytes!==reduced.blob.size||saved.thumb_bytes!==null)
            throw Error("invalid_photo_receipt");
        });
        if(valid(stamp)){status.textContent="Foto archiviata. Puoi caricare una nuova copertina.";await load(true,true);}
      }catch(error){if(valid(stamp)){status.textContent=photoError(error);await load(true,true);}}
    });
    visibility.addEventListener("click",async()=>{
      if(isBusy()||!loaded)return;
      const stamp=sessionStamp(),next=!row.is_public;
      if(next&&!window.confirm("Rendere pubblica questa fotografia? Sarà visibile ai visitatori del catalogo."))return;
      try{
        await runPhotoWrite(form,async()=>{
          const saved=await api(path+"/"+row.id+"/visibility",{method:"PUT",headers:{"Content-Type":"application/json"},
            body:JSON.stringify({version:row.version,is_public:next})});
          if(saved?.id!==row.id||saved.version!==row.version+1||saved.kind!=="cover"||saved.is_public!==Number(next))throw Error("invalid_photo_receipt");
        });
        if(valid(stamp)){status.textContent=next?"Copertina resa pubblica.":"Copertina resa privata.";await load(true,true);}
      }catch(error){if(valid(stamp)){status.textContent=photoError(error);await load(true,true);}}
    });
  }
  function showArchive(row){
    const card=node("article",undefined,"photo-history-card");
    card.append(ownImage(path,row,"image"),node("p",dateText(row.taken_on)),imageLink(path,row,"image","Apri foto"));
    if(row.note)card.append(node("p",row.note));
    history.append(card);
  }
  async function load(reset=false,keepStatus=false){
    if(loading||isBusy())return;
    const token=++generation,stamp=sessionStamp();
    loading=true;reload.disabled=true;more.disabled=true;
    if(!keepStatus)status.textContent="Caricamento fotografie…";
    try{
      const list=await api(path+(!reset&&cursor?"?after="+encodeURIComponent(cursor):""));
      if(!valid(stamp)||token!==generation)return;
      if(isBusy()){if(!keepStatus)status.textContent="Aggiorna le foto al termine del salvataggio.";return;}
      if(list?.cover!==null)checkMeta(list?.cover,specimen.id,"cover");
      if(!Array.isArray(list?.archive)||list.archive.length>20||
        (list.nextCursor!==null&&list.nextCursor!==list.archive.at(-1)?.id)||
        !Number.isSafeInteger(list.budget?.bytes_used)||list.budget.bytes_used<0||list.budget.bytes_used>PHOTO_BACKUP_MAX_BYTES||
        !Number.isSafeInteger(list.budget?.photo_count)||list.budget.photo_count<0||list.budget.photo_count>PHOTO_BACKUP_MAX_COUNT)
        throw Error("invalid_photo_response");
      for(const row of list.archive)checkMeta(row,specimen.id,"archive");
      const wasClean=detailBaselines.get(form)===formSnapshot(form);
      if(reset){seen.clear();history.replaceChildren();}
      currentCover=list.cover;showCover();
      const coverId=currentCover?.id??null;
      if(coverId!==observedCoverId){observedCoverId=coverId;onCoverChange?.();}
      for(const row of list.archive)if(!seen.has(row.id)){seen.add(row.id);showArchive(row);}
      if(!seen.size)history.replaceChildren(node("p","Nessuna fotografia archiviata."));
      cursor=list.nextCursor;loaded=true;
      budget.textContent=sizeText(list.budget.bytes_used)+" di "+sizeText(PHOTO_BACKUP_MAX_BYTES)+" utilizzati · "+list.budget.photo_count+" fotografie nel gestionale";
      sync();
      if(wasClean)detailBaselines.set(form,formSnapshot(form));
      if(!keepStatus)status.textContent="";
    }catch{if(valid(stamp)&&token===generation&&!keepStatus)status.textContent="Impossibile leggere le fotografie. Le informazioni già caricate sono conservate.";}
    finally{if(token===generation){loading=false;reload.disabled=false;more.disabled=false;}}
  }
  reload.addEventListener("click",()=>load(true));more.addEventListener("click",()=>load());
  form.addEventListener("submit",async event=>{
    event.preventDefault();
    if(isBusy()||!loaded)return;
    const stamp=sessionStamp();
    if(!pending&&!input.files[0]){status.textContent="Seleziona una fotografia.";return;}
    if(!pending&&kind.value==="cover"&&currentCover){status.textContent="Archivia prima la copertina attuale.";return;}
    try{
      await runPhotoWrite(form,async()=>{
        status.textContent="Preparazione e caricamento della fotografia…";
        if(!pending)pending=await makePhotoDraft(input.files[0],kind.value,{taken_on:date.value,note:note.value});
        await uploadPhotoDraft(api,specimen.id,pending);
      });
      if(!valid(stamp))return;
      pending=null;form.reset();cleanPreview();sync();detailBaselines.set(form,formSnapshot(form));
      status.textContent="Fotografia salvata.";await load(true,true);
    }catch(error){if(valid(stamp)){sync();status.textContent=photoError(error);}}
  });
  discard.addEventListener("click",async()=>{
    if(isBusy()||!pending)return;
    if(!window.confirm("Verifica lo stato registrato e scarta la bozza di caricamento?"))return;
    const stamp=sessionStamp();
    try{
      try{await api(path+"/"+pending.id);}catch(error){if(error.message!=="not_found")throw error;}
      if(!valid(stamp))return;
      pending=null;form.reset();cleanPreview();sync();detailBaselines.set(form,formSnapshot(form));await load(true);
    }catch(error){if(valid(stamp))status.textContent=photoError(error);}
  });
  sync();
  detailBaselines.set(form,formSnapshot(form));
  load(true);
}
