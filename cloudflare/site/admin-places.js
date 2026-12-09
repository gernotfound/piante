const ROOT="/api/v1/admin/";
const CONTAINER_FIELDS=[
  ["name","Nome contenitore"],["capacity_l","Capacità (L)","number"],
  ["diameter_cm","Diametro (cm)","number"],["height_cm","Altezza contenitore (cm)","number"],
  ["material","Materiale"],["substrate","Substrato","textarea"]
];
function node(tag,text){const el=document.createElement(tag);if(text!==undefined)el.textContent=text;return el;}
function button(text,type="button"){
  const el=node("button",text);el.type=type;
  el.className="button "+(type==="submit"?"button-primary":"button-secondary");return el;
}
function today(){
  const d=new Date();return [d.getFullYear(),String(d.getMonth()+1).padStart(2,"0"),String(d.getDate()).padStart(2,"0")].join("-");
}
function values(form,fields){
  return Object.fromEntries(fields.map(([key,,type])=>{
    const control=form.elements.namedItem(key);
    return [key,type==="number"?(control.value===""?null:control.valueAsNumber):control.value.trim()||null];
  }));
}
function control(form,prefix,key,label,type="text",value=""){
  const caption=node("label",label),input=node(type==="textarea"?"textarea":type==="select"?"select":"input");
  input.id=prefix+"-"+key;input.name=key;caption.htmlFor=input.id;
  if(type!=="textarea"&&type!=="select")input.type=type;
  if(type==="number"){input.min="0.001";input.max="100000";input.step="any";}
  if(type==="text"||type==="textarea")input.maxLength=key==="substrate"?2000:120;
  if(key==="name"||type==="date")input.required=true;
  if(type!=="select")input.value=value??"";
  form.append(caption,input);
  return input;
}
function option(select,value,label){
  const el=node("option",label);el.value=value;select.append(el);
}
export async function choices(api,type){
  const records=new Map(),seen=new Set();let cursor=null;
  do{
    const params=new URLSearchParams({limit:"40"});
    if(cursor)params.set("cursor",cursor);
    const data=await api(ROOT+type+"?"+params);
    if(!Array.isArray(data?.items)||data.items.length>40||
      !(data.nextCursor===null||typeof data.nextCursor==="string"&&data.nextCursor)||
      data.items.some(x=>!x||typeof x.id!=="string"||typeof x.name!=="string"||
        (type==="locations"&&x.parent_id!==null&&typeof x.parent_id!=="string")))throw Error("invalid_response");
    for(const row of data.items)records.set(row.id,row);
    cursor=data.nextCursor;
    if(cursor&&(seen.has(cursor)||seen.size>=19))throw Error("too_many_choices");
    if(cursor)seen.add(cursor);
  }while(cursor);
  function locationPath(row){
    const labels=[],visited=new Set();
    for(let item=row;item;item=item.parent_id===null?null:records.get(item.parent_id)){
      if(visited.has(item.id)||item.parent_id!==null&&!records.has(item.parent_id))throw Error("invalid_location_tree");
      visited.add(item.id);labels.unshift(item.name);
    }
    return labels.join(" / ");
  }
  return [...records.values()].map(row=>({id:row.id,label:type==="locations"?locationPath(row):
    row.name+(row.capacity_l==null?"":" · "+row.capacity_l+" L")})).sort((a,b)=>a.label.localeCompare(b.label,"it"));
}
export function fill(select,items,empty){
  const prior=select.value;
  if(prior&&!items.some(x=>x.id===prior))throw Error("missing_choice");
  select.replaceChildren();option(select,"",empty);
  for(const item of items)option(select,item.id,item.label);
  select.value=prior;
}
export function createPlaceEditor({$,api,sendWrite,markCreationSaved,selectType,getSelected,isBusy,waitForWrite}){
  const form=$("location-create"),parent=$("new-location-parent"),status=$("location-choices-status"),retry=$("location-choices-retry");
  const save=form.querySelector('button[type="submit"]');
  let ready=false,revision=0;
  async function refreshPlaces(){
    if(isBusy())return;
    const stamp=++revision;ready=false;save.disabled=true;
    status.textContent="Caricamento ubicazioni…";retry.hidden=true;
    try{
      const data=await choices(api,"locations");
      await waitForWrite();
      if(stamp!==revision)return;
      if(isBusy())throw Error("busy");
      fill(parent,data,"Nessuna (principale)");
      ready=true;status.textContent="";
    }catch{
      try{await waitForWrite();}catch{return;}
      if(stamp!==revision)return;
      status.textContent="Ubicazioni non disponibili. Riprova senza perdere la bozza.";retry.hidden=false;
    }finally{if(stamp===revision)save.disabled=!ready||isBusy();}
  }
  retry.addEventListener("click",refreshPlaces);
  form.addEventListener("submit",async event=>{
    event.preventDefault();
    if(isBusy()||!ready)return;
    const saved=await sendWrite(form,ROOT+"locations",{name:form.elements.namedItem("name").value.trim(),parent_id:parent.value||null});
    if(!saved)return;
    form.reset();markCreationSaved(form);
    if(getSelected()==="locations")selectType("locations",true);
    await refreshPlaces();
  });
  const container=$("container-create");
  container.addEventListener("submit",async event=>{
    event.preventDefault();
    if(isBusy())return;
    const saved=await sendWrite(container,ROOT+"containers",values(container,CONTAINER_FIELDS));
    if(!saved)return;
    container.reset();markCreationSaved(container);
    if(getSelected()==="containers")selectType("containers",true);
  });
  return {refreshPlaces};
}
export function renderPlaceDetail({details,data,type,sendWrite,mayReplaceDetail,clearDetails,selectType}){
  if(!Number.isSafeInteger(data.version))return;
  const form=node("form");form.className="admin-form admin-edit-form";
  form.append(node("h3",type==="locations"?"Modifica ubicazione":"Modifica contenitore"));
  const fields=type==="locations"?[["name","Nome ubicazione"]]:CONTAINER_FIELDS;
  if(type==="locations"&&data.parent_name)form.append(node("p","Ubicazione superiore: "+data.parent_name));
  for(const [key,label,kind] of fields)control(form,"place-edit",key,label,kind,data[key]);
  form.append(button("Salva modifiche","submit"));
  form.addEventListener("submit",async event=>{
    event.preventDefault();
    if(!mayReplaceDetail(form))return;
    const saved=await sendWrite(form,ROOT+type+"/"+encodeURIComponent(data.id),{version:data.version,...values(form,fields)},"PATCH");
    if(!saved)return;
    clearDetails();selectType(type,true);
  });
  details.append(form);
}
export function renderPlacementHistory({details,data,type,api,sendWrite,formSnapshot,detailBaselines,isBusy,refreshSpecimenInventory,waitForWrite}){
  const plant=type==="specimens",path=ROOT+type+"/"+encodeURIComponent(data.id)+"/placements";
  const section=node("section");section.className="admin-edit-form";
  const heading=node("h3",plant?"Coltivazione e spostamenti":"Ubicazione del contenitore");
  const status=node("p");status.setAttribute("role","status");
  const list=node("ul");list.className="admin-journal-list";
  const open=button("Carica spostamenti"),more=button("Altri spostamenti");
  more.hidden=true;
  const form=node("form");form.className="admin-form";form.hidden=true;
  const date=control(form,"placement","placed_on","Data spostamento","date",today());
  const mode=plant?control(form,"placement","mode","Modalità di coltivazione","select"):null;
  if(mode){option(mode,"ground","Piena terra");option(mode,"container","Vaso o contenitore");option(mode,"unknown","Non conosciuta");}
  const loc=control(form,"placement","location_id","Ubicazione","select");
  option(loc,"","Non conosciuta");
  const pot=plant?control(form,"placement","container_id","Contenitore","select"):null;
  if(pot)option(pot,"","Seleziona contenitore");
  const save=button("Registra spostamento","submit"),refresh=button("Ricarica ubicazioni e contenitori"),
    cancel=button("Esci dalla correzione"),voidButton=button("Annulla spostamento");
  const marker=node("input");marker.type="hidden";marker.name="supersedes_id";
  const correctionHint=node("p");correctionHint.hidden=true;cancel.hidden=true;voidButton.hidden=true;
  form.append(marker,correctionHint,refresh,save,cancel,voidButton);section.append(heading,status,open,list,more,form);details.append(section);
  let ready=false,choiceRevision=0,historyRevision=0,cursor=null,restartPending=false;
  const seen=new Set(),cursors=new Set();
  let correcting=null;
  function resetCorrection(){
    correcting=null;marker.value="";correctionHint.hidden=true;cancel.hidden=true;voidButton.hidden=true;
    save.textContent="Registra spostamento";
  }
  function canReplaceEditor(){
    return detailBaselines.get(form)===formSnapshot(form)||window.confirm("Scartare i dati non salvati nel modulo spostamenti?");
  }
  function openCorrection(row){
    if(isBusy()||!ready||!canReplaceEditor())return;
    if(row.location_id&&!Array.from(loc.options).some(option=>option.value===row.location_id)||
      plant&&row.container_id&&!Array.from(pot.options).some(option=>option.value===row.container_id)){
      status.textContent="Ricarica ubicazioni e contenitori prima di correggere.";return;
    }
    correcting=row;marker.value=row.id;form.hidden=false;date.value=row.placed_on;
    loc.value=row.location_id??"";
    if(plant){mode.value=row.mode;pot.value=row.container_id??"";}
    correctionHint.textContent="Correzione dello spostamento del "+row.placed_on.split("-").reverse().join("/")+". L'originale resterà nello storico.";
    correctionHint.hidden=false;cancel.hidden=false;voidButton.hidden=row.voided===1;
    save.textContent=row.voided===1?"Ripristina spostamento":"Salva correzione spostamento";
    syncFields();date.focus();
  }
  cancel.addEventListener("click",()=>{
    if(isBusy()||!canReplaceEditor())return;
    resetCorrection();date.value=today();loc.value="";
    if(plant){mode.value="ground";pot.value="";}
    syncFields();detailBaselines.set(form,formSnapshot(form));open.focus();
  });
  voidButton.addEventListener("click",async()=>{
    if(isBusy()||!correcting||!window.confirm("Annullare questo spostamento? L'originale resterà nello storico, ma non determinerà la collocazione."))return;
    const row=correcting,body={placed_on:row.placed_on,location_id:row.location_id,supersedes_id:row.id,voided:1};
    if(plant)Object.assign(body,{mode:row.mode,container_id:row.container_id});
    const saved=await sendWrite(form,path,body);
    if(!saved)return;
    resetCorrection();detailBaselines.set(form,formSnapshot(form));if(plant)refreshSpecimenInventory();await load(true);
  });
  function syncFields(){
    const useLocation=!plant||mode.value==="ground",usePot=plant&&mode.value==="container";
    loc.hidden=!useLocation;loc.previousElementSibling.hidden=!useLocation;loc.disabled=isBusy()||!useLocation;
    if(pot){pot.hidden=!usePot;pot.previousElementSibling.hidden=!usePot;pot.disabled=isBusy()||!usePot;pot.required=usePot;}
    save.disabled=!ready||isBusy();
  }
  if(mode)mode.addEventListener("change",syncFields);
  syncFields();
  async function refreshChoices(){
    if(isBusy())return;
    const stamp=++choiceRevision;ready=false;save.disabled=true;refresh.disabled=true;
    try{
      const [locations,containers]=await Promise.all([choices(api,"locations"),plant?choices(api,"containers"):[]]);
      await waitForWrite();
      if(stamp!==choiceRevision||!section.isConnected)return;
      if(isBusy())throw Error("busy");
      if(loc.value&&!locations.some(row=>row.id===loc.value)||pot?.value&&!containers.some(row=>row.id===pot.value))throw Error("missing_choice");
      fill(loc,locations,"Non conosciuta");
      if(pot)fill(pot,containers,"Seleziona contenitore");
      ready=true;
    }catch{
      try{await waitForWrite();}catch{return;}
      if(stamp===choiceRevision&&section.isConnected)status.textContent="Associazioni non disponibili. Ricaricale prima di salvare.";
    }
    finally{if(stamp===choiceRevision&&section.isConnected){refresh.disabled=false;syncFields();}}
  }
  function validRow(row){
    return row&&typeof row.id==="string"&&row[plant?"specimen_id":"container_id"]===data.id&&
      /^\d{4}-\d{2}-\d{2}$/.test(row.placed_on)&&
      (!plant||["ground","container","unknown"].includes(row.mode))&&
      [0,1].includes(row.voided)&&[0,1].includes(row.superseded)&&
      (row.supersedes_id===null||typeof row.supersedes_id==="string");
  }
  function render(row){
    const li=node("li"),description=!plant?(row.location_name||"Ubicazione non conosciuta"):
      row.mode==="container"?"Vaso: "+row.container_name+(row.capacity_l==null?"":" · "+row.capacity_l+" L"):
      row.mode==="ground"?"Piena terra"+(row.location_name?" · "+row.location_name:""):"Modalità non conosciuta";
    li.append(node("strong",row.placed_on.split("-").reverse().join("/")),node("p",description));
    if(row.superseded===1)li.append(node("p","Spostamento sostituito — non conteggiato"));
    else{
      if(row.voided===1)li.append(node("p","Spostamento annullato — non conteggiato"));
      else if(row.supersedes_id)li.append(node("p","Spostamento corretto"));
      const edit=button(row.voided===1?"Ripristina":"Correggi spostamento");
      edit.setAttribute("aria-label",(row.voided===1?"Ripristina spostamento ":"Correggi spostamento ")+row.placed_on);
      edit.addEventListener("click",()=>openCorrection(row));li.append(edit);
    }
    return li;
  }
  async function load(restart=false){
    if(restart)restartPending=true;
    const fromStart=restartPending,stamp=++historyRevision;
    const params=new URLSearchParams({limit:"20"});
    if(cursor&&!fromStart)params.set("cursor",cursor);
    more.disabled=true;open.disabled=true;
    try{
      const result=await api(path+"?"+params);
      if(stamp!==historyRevision||!section.isConnected)return;
      if(!Array.isArray(result?.items)||result.items.length>20||!result.items.every(validRow)||
        !(result.nextCursor===null||typeof result.nextCursor==="string"&&result.nextCursor)||
        (!fromStart&&result.nextCursor&&(result.nextCursor===cursor||cursors.has(result.nextCursor))))throw Error("invalid_response");
      if(fromStart){list.replaceChildren();seen.clear();cursors.clear();restartPending=false;}
      for(const row of result.items){if(!seen.has(row.id)){seen.add(row.id);list.append(render(row));}}
      cursor=result.nextCursor;if(cursor)cursors.add(cursor);
      more.hidden=!cursor;more.textContent="Altri spostamenti";
      open.textContent="Aggiorna spostamenti";
      status.textContent=seen.size?seen.size+" registrazioni caricate, incluse le eventuali correzioni.":"Nessuno spostamento registrato.";
    }catch{
      if(stamp!==historyRevision||!section.isConnected)return;
      status.textContent="Storico non disponibile. Le registrazioni già caricate sono conservate.";
      more.hidden=false;more.textContent="Riprova spostamenti";
    }finally{if(stamp===historyRevision&&section.isConnected){more.disabled=false;open.disabled=false;}}
  }
  open.addEventListener("click",()=>{
    if(isBusy())return;
    form.hidden=false;load(true);refreshChoices();
  });
  more.addEventListener("click",()=>{if(!isBusy())load();});
  refresh.addEventListener("click",refreshChoices);
  form.addEventListener("submit",async event=>{
    event.preventDefault();
    if(isBusy()||!ready)return;
    const body={placed_on:date.value,location_id:!plant||mode.value==="ground"?loc.value||null:null};
    if(plant)Object.assign(body,{mode:mode.value,container_id:mode.value==="container"?pot.value||null:null});
    if(plant&&mode.value==="container"&&!body.container_id)return;
    if(correcting)Object.assign(body,{supersedes_id:correcting.id,voided:0});
    const saved=await sendWrite(form,path,body);
    if(!saved)return;
    resetCorrection();detailBaselines.set(form,formSnapshot(form));
    if(plant)refreshSpecimenInventory();
    await load(true);
  });
}
