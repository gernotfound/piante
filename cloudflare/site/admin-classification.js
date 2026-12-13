// The classification editor is independent from private notes and publication.
const ID=/^[A-Za-z0-9_-]{1,96}$/;
async function readChoice(api,path){
  const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),15000);
  try{return await api(path,{signal:controller.signal});}
  finally{clearTimeout(timeout);}
}
function rows(items,key,taxon=null){
  if(!Array.isArray(items)||items.some(x=>!x||typeof x.id!=="string"||!ID.test(x.id)||
    typeof x[key]!=="string"||!x[key].trim()||(taxon!==null&&x.taxon_id!==taxon)))throw Error("invalid_response");
  return items.map(x=>({id:x.id,name:x[key]}));
}
async function pages(api,path,key,taxon=null){
  const result=[],ids=new Set(),cursors=new Set();let cursor=null;
  do{
    const params=new URLSearchParams({limit:"40"});
    if(taxon!==null)params.set("taxon_id",taxon);
    if(cursor)params.set("cursor",cursor);
    const page=await readChoice(api,path+"?"+params);
    if(!page||!Array.isArray(page.items)||page.items.length>40||
      !(page.nextCursor===null||typeof page.nextCursor==="string"&&page.nextCursor))throw Error("invalid_response");
    for(const row of rows(page.items,key,taxon)){
      if(ids.has(row.id))throw Error("invalid_response");
      ids.add(row.id);result.push(row);
    }
    cursor=page.nextCursor;
    if(cursor&&(cursors.has(cursor)||cursors.size>=19||result.length>=800))throw Error("invalid_cursor");
    if(cursor)cursors.add(cursor);
  }while(cursor);
  return result;
}
function replaceChoices(select,choices,label){
  const prior=select.value;
  if(prior&&!choices.some(x=>x.id===prior))throw Error("missing_choice");
  const empty=new Option(label,"");
  select.replaceChildren(empty,...choices.map(x=>new Option(x.name,x.id)));
  select.value=prior;
}
export function renderClassification({root,data,api,isBusy,waitForWrite,mayReplaceDetail,sendWrite,clearDetails,selectType}){
  const form=document.createElement("form");
  form.className="admin-form admin-edit-form";
  const title=document.createElement("h3");title.textContent="Classificazione botanica";
  const load=document.createElement("button");load.type="button";load.className="button button-secondary";load.textContent="Modifica classificazione";
  const fields=document.createElement("div");fields.className="admin-classification-fields";fields.hidden=true;
  const status=document.createElement("p");status.className="admin-form-status";status.setAttribute("role","status");
  function choice(key,label,empty,name){
    const select=document.createElement("select"),lbl=document.createElement("label");
    select.id="classification-"+key;select.name=key;select.disabled=true;
    lbl.htmlFor=select.id;lbl.textContent=label;
    select.append(new Option(empty,""));
    if(data[key]){select.append(new Option(name||data[key],data[key]));select.value=data[key];}
    fields.append(lbl,select);return select;
  }
  const taxon=choice("taxon_id","Specie","Da classificare",data.taxon_name);
  const cultivar=choice("cultivar_id","Cultivar (facoltativa)","Cultivar non specificata",data.cultivar_name);
  const lot=choice("seed_lot_id","Lotto (facoltativo)","Nessun lotto associato",data.seed_lot_label);
  const save=document.createElement("button");save.type="submit";save.className="button button-primary";save.textContent="Salva classificazione";save.disabled=true;
  fields.append(status,save);
  form.append(title,load,fields);root.append(form);
  let loading=false,ready=false;
  async function loadOptions(includeTaxa){
    if(loading||isBusy())return;
    fields.hidden=false;loading=true;ready=false;
    load.disabled=taxon.disabled=cultivar.disabled=lot.disabled=save.disabled=true;
    status.textContent="Caricamento delle associazioni…";
    try{
      const taxonRows=includeTaxa?await pages(api,"/api/v1/admin/taxa","name"):null;
      const chosen=taxon.value;
      const associated=chosen?await Promise.all([
        readChoice(api,"/api/v1/admin/cultivars?taxon_id="+encodeURIComponent(chosen)).then(value=>{
          if(!Array.isArray(value?.items)||value.items.length>200)throw Error("invalid_response");
          return rows(value.items,"name",chosen);
        }),
        pages(api,"/api/v1/admin/seed-lots","label",chosen)
      ]):[[],[]];
      await waitForWrite();
      if(!form.isConnected)return;
      // Validate all selected IDs before replacing any list; an incomplete
      // response must not silently erase the current classification.
      for(const [select,options] of [[taxon,taxonRows],[cultivar,associated[0]],[lot,associated[1]]])
        if(options&&select.value&&!options.some(x=>x.id===select.value))throw Error("missing_choice");
      if(taxonRows)replaceChoices(taxon,taxonRows,"Da classificare");
      replaceChoices(cultivar,associated[0],"Cultivar non specificata");
      replaceChoices(lot,associated[1],"Nessun lotto associato");
      taxon.options[0].disabled=Boolean(data.published_at);
      ready=true;status.textContent="";
    }catch{
      status.textContent="Impossibile verificare la classificazione. Riprova.";
    }finally{
      try{await waitForWrite();}catch{return;}
      if(!form.isConnected)return;
      loading=false;load.disabled=false;load.textContent=ready?"Aggiorna opzioni":"Riprova classificazione";
      taxon.disabled=!ready;cultivar.disabled=lot.disabled=!ready||!taxon.value;
      save.disabled=!ready;
    }
  }
  load.addEventListener("click",()=>loadOptions(true));
  taxon.addEventListener("change",()=>{
    if(isBusy()||loading)return;
    cultivar.replaceChildren(new Option("Cultivar non specificata",""));
    lot.replaceChildren(new Option("Nessun lotto associato",""));
    loadOptions(false);
  });
  form.addEventListener("submit",async event=>{
    event.preventDefault();
    if(isBusy()||loading||!ready||!mayReplaceDetail(form))return;
    const selected=taxon.value||null;
    if(!selected&&(data.published_at||!String(data.display_label??"").trim())){
      status.textContent=data.published_at?"Ritira prima la pianta dal catalogo.":"Inserisci prima un’etichetta nella scheda della pianta.";return;
    }
    const result=await sendWrite(form,"/api/v1/admin/specimens/"+data.id,{
      version:data.version,taxon_id:selected,cultivar_id:selected?cultivar.value||null:null,seed_lot_id:selected?lot.value||null:null
    },"PATCH");
    if(result){clearDetails();selectType("specimens",true);}
  });
}
