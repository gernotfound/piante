// A dated event can be known even when its measurements or product details are not.
const TYPES={
  acquisition:["Acquisto / acquisizione",["acquisition_source"]],
  germination:["Germinazione",[]],
  graft:["Innesto",["rootstock","method","scion_label"]],
  flowering:["Fioritura",["flower_count"]],
  fruit_set:["Allegagione",["fruit_count"]],
  harvest:["Raccolta",["fruit_count","weight_g"]],
  watering:["Irrigazione",["water_l"]],
  fertilization:["Concimazione",["product","dose","dose_unit"]],
  pruning:["Potatura",["method"]],
  treatment:["Trattamento fitosanitario",["product","dose","dose_unit","target"]],
  pollination:["Impollinazione manuale",["method","pollen_source","outcome"]],
  propagation:["Propagazione",["method","propagule_count"]],
  health:["Stato sanitario",["health_status","symptoms"]],
  death:["Morte della pianta",["death_cause"]]
};
const FIELDS={
  acquisition_source:["Provenienza","textarea"],rootstock:["Portainnesto","text"],
  method:["Metodo","text"],scion_label:["Marza / varietà dichiarata","text"],
  flower_count:["Numero di fiori","integer"],fruit_count:["Numero di frutti","integer"],
  weight_g:["Peso raccolto (g)","number","g"],water_l:["Acqua (L)","number","L"],
  product:["Prodotto","text"],dose:["Dose","number"],dose_unit:["Unità della dose","select",{mg:"mg",g:"g",kg:"kg",ml:"mL",l:"L"}],
  target:["Obiettivo del trattamento","text"],pollen_source:["Provenienza del polline","text"],
  outcome:["Esito osservato","select",{not_assessed:"Non valutato",successful:"Riuscito",failed:"Non riuscito"}],
  propagule_count:["Numero di propaguli","integer"],
  health_status:["Condizione sanitaria","select",{healthy:"Sana",stressed:"Stressata",diseased:"Malata",pest_damage:"Danni da parassiti",unknown:"Non conosciuta"}],
  symptoms:["Sintomi","textarea"],death_cause:["Causa della morte (se conosciuta)","textarea"]
};
const node=(tag,text)=>{const element=document.createElement(tag);if(text!==undefined)element.textContent=text;return element;};
function button(label,type="button"){
  const el=node("button",label);el.type=type;el.className="button "+(type==="submit"?"button-primary":"button-secondary");return el;
}
function option(select,value,label){const el=node("option",label);el.value=value;select.append(el);}
function control(root,key,label,type="text",options){
  const caption=node("label",label),el=node(type==="select"?"select":type==="textarea"?"textarea":"input");
  el.id="cultivation-event-"+key;el.name=key;caption.htmlFor=el.id;
  if(type==="select"){
    option(el,"","Non specificato");
    for(const [value,name] of Object.entries(options))option(el,value,name);
  }else if(type!=="textarea"){
    el.type=type==="integer"?"number":type;
  }
  if(type==="number"||type==="integer"){
    el.min=key==="dose"?"0":"0";el.max="1000000";el.step=type==="integer"?"1":"any";
  }else if(type==="textarea"||type==="text"){
    el.maxLength=key==="note"?10000:type==="textarea"?2000:300;
  }
  if(key==="event_on"||key==="kind"||key==="health_status")el.required=true;
  root.append(caption,el);return el;
}
function dateNow(){
  const d=new Date();return [d.getFullYear(),String(d.getMonth()+1).padStart(2,"0"),String(d.getDate()).padStart(2,"0")].join("-");
}
function readEvent(form){
  const kind=form.elements.namedItem("kind").value;
  const body={kind,event_on:form.elements.namedItem("event_on").value,note:form.elements.namedItem("note").value.trim()||null};
  for(const key of TYPES[kind][1]){
    const el=form.elements.namedItem(key),type=FIELDS[key][1];
    body[key]=el.value===""?null:type==="number"||type==="integer"?el.valueAsNumber:el.value.trim()||null;
  }
  return body;
}
function validDose(body){
  return !Object.hasOwn(body,"dose")||((body.dose===null)===(body.dose_unit===null)&&body.dose!==0);
}
const formatted=new Intl.NumberFormat("it-IT",{maximumFractionDigits:6});
function describe(key,value){
  const [label,type,extra]=FIELDS[key];
  return label+": "+(type==="select"?extra[value]:typeof value==="number"?formatted.format(value)+(extra?" "+extra:""):value);
}
export function renderCultivationEvents({details,specimen,api,sendWrite,formSnapshot,detailBaselines,isBusy,refreshSpecimenInventory}){
  const section=node("section");section.className="admin-edit-form admin-cultivation-events";
  const title=node("h3","Ciclo di vita e interventi");
  const help=node("p","Per semina e rinvasi usa la data di semina e lo storico degli spostamenti. Registra solo i dati che conosci.");
  const status=node("p");status.setAttribute("role","status");
  const filterLabel=node("label","Filtra eventi"),filter=node("select");
  filter.id="cultivation-event-filter";filterLabel.htmlFor=filter.id;
  option(filter,"","Tutti gli eventi");
  for(const [key,[label]] of Object.entries(TYPES))option(filter,key,label);
  const filters=node("div");filters.className="admin-form";filters.append(filterLabel,filter);
  const list=node("ul");list.className="admin-journal-list";
  const open=button("Carica eventi di coltivazione"),more=button("Altri eventi strutturati");more.hidden=true;
  const form=node("form");form.className="admin-form";form.hidden=true;
  const kinds=Object.fromEntries(Object.entries(TYPES).map(([key,[label]])=>[key,label]));
  const kind=control(form,"kind","Tipo di evento","select",kinds);
  kind.options[0].textContent="Seleziona evento";
  const date=control(form,"event_on","Data evento","date");date.value=dateNow();
  const dynamic=node("div");dynamic.className="cultivation-event-fields";form.append(dynamic);
  const note=control(form,"note","Note integrative (facoltative)","textarea");
  const save=button("Registra evento","submit"),cancel=button("Esci dalla correzione"),voidButton=button("Annulla registrazione");
  const marker=node("input");marker.type="hidden";marker.name="supersedes_id";
  const correctionHint=node("p");correctionHint.hidden=true;cancel.hidden=true;voidButton.hidden=true;
  form.append(marker,correctionHint,save,cancel,voidButton);
  section.append(title,help,filters,status,open,list,more,form);details.append(section);
  const path="/api/v1/admin/specimens/"+encodeURIComponent(specimen.id)+"/cultivation-events";
  let activeKind="",cursor=null,revision=0,restartPending=false,loaded=false;
  const ids=new Set(),cursors=new Set();
  let correcting=null;
  function resetEditor(){
    correcting=null;marker.value="";correctionHint.hidden=true;cancel.hidden=true;voidButton.hidden=true;
    save.textContent="Registra evento";kind.value="";activeKind="";rebuild();note.value="";date.value=dateNow();
    detailBaselines.set(form,formSnapshot(form));
  }
  function canReplaceEditor(){
    return detailBaselines.get(form)===formSnapshot(form)||window.confirm("Scartare i dati non salvati nel modulo eventi?");
  }
  function openCorrection(row){
    if(isBusy()||!canReplaceEditor())return;
    correcting=row;marker.value=row.id;form.hidden=false;
    kind.value=row.kind;activeKind=row.kind;rebuild();date.value=row.event_on;note.value=row.note??"";
    for(const key of TYPES[row.kind][1])form.elements.namedItem(key).value=row[key]??"";
    correctionHint.textContent="Correzione di "+TYPES[row.kind][0]+" del "+row.event_on.split("-").reverse().join("/")+". L'originale resterà nello storico.";
    correctionHint.hidden=false;cancel.hidden=false;voidButton.hidden=row.voided===1;
    save.textContent=row.voided===1?"Ripristina evento":"Salva correzione evento";
    kind.focus();
  }
  cancel.addEventListener("click",()=>{if(!isBusy()&&canReplaceEditor()){resetEditor();open.focus();}});
  voidButton.addEventListener("click",async()=>{
    if(isBusy()||!correcting||!window.confirm("Annullare questa registrazione? I valori originali saranno conservati nello storico, ma esclusi dal riepilogo."))return;
    const row=correcting,body={kind:row.kind,event_on:row.event_on,note:row.note,supersedes_id:row.id,voided:1};
    for(const key of TYPES[row.kind][1])body[key]=row[key];
    const saved=await sendWrite(form,path,body);
    if(!saved)return;
    resetEditor();refreshSpecimenInventory();await load(true);
  });
  function rebuild(){
    dynamic.replaceChildren();
    for(const key of TYPES[activeKind]?.[1]||[])control(dynamic,key,...FIELDS[key]);
    if(activeKind==="death")dynamic.append(node("p","La registrazione conserva la storia della pianta e non modifica automaticamente la pubblicazione."));
  }
  kind.addEventListener("change",()=>{
    if(isBusy()){kind.value=activeKind;return;}
    if([...dynamic.querySelectorAll("input,textarea,select")].some(el=>el.value!=="")&&
      !window.confirm("Cambiare tipo di evento? I campi specifici già compilati verranno scartati.")){
      kind.value=activeKind;return;
    }
    activeKind=kind.value;rebuild();
  });
  function validRow(row){
    if(!row||typeof row.id!=="string"||row.specimen_id!==specimen.id||!Object.hasOwn(TYPES,row.kind)||
      typeof row.event_on!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(row.event_on)||
      row.note!==null&&typeof row.note!=="string"||
      ![0,1].includes(row.voided)||![0,1].includes(row.superseded)||
      !(row.supersedes_id===null||typeof row.supersedes_id==="string"))return false;
    return Object.entries(FIELDS).every(([key,[,type,options]])=>{
      if(!Object.hasOwn(row,key))return false;
      const value=row[key];
      if(value===null)return true;
      if(!TYPES[row.kind][1].includes(key))return false;
      if(type==="number"||type==="integer")return typeof value==="number"&&Number.isFinite(value)&&value>=0&&value<=1000000&&(type!=="integer"||Number.isSafeInteger(value));
      if(type==="select")return Object.hasOwn(options,value);
      return typeof value==="string";
    });
  }
  function render(row){
    const li=node("li"),label=TYPES[row.kind][0];
    li.append(node("strong",row.event_on.split("-").reverse().join("/")+" — "+label));
    for(const key of TYPES[row.kind][1])if(row[key]!==null)li.append(node("p",describe(key,row[key])));
    if(row.note)li.append(node("p",row.note));
    if(row.superseded===1)li.append(node("p","Registrazione sostituita — non conteggiata"));
    else{
      if(row.voided===1)li.append(node("p","Registrazione annullata — non conteggiata"));
      else if(row.supersedes_id)li.append(node("p","Registrazione corretta"));
      const edit=button(row.voided===1?"Ripristina":"Correggi evento");
      edit.setAttribute("aria-label",(row.voided===1?"Ripristina evento ":"Correggi evento ")+label+" "+row.event_on);
      edit.addEventListener("click",()=>openCorrection(row));li.append(edit);
    }
    return li;
  }
  async function load(restart=false){
    if(restart)restartPending=true;
    const fromStart=restartPending,stamp=++revision,selected=filter.value;
    const params=new URLSearchParams({limit:"20"});
    if(selected)params.set("kind",selected);
    if(cursor&&!fromStart)params.set("cursor",cursor);
    open.disabled=true;more.disabled=true;
    try{
      const data=await api(path+"?"+params);
      if(stamp!==revision||!section.isConnected)return;
      if(!Array.isArray(data?.items)||data.items.length>20||
        !data.items.every(row=>validRow(row)&&(!selected||row.kind===selected))||
        !(data.nextCursor===null||typeof data.nextCursor==="string"&&data.nextCursor)||
        (!fromStart&&data.nextCursor&&(data.nextCursor===cursor||cursors.has(data.nextCursor))))throw Error("invalid_response");
      if(fromStart){list.replaceChildren();ids.clear();cursors.clear();restartPending=false;}
      for(const row of data.items)if(!ids.has(row.id)){ids.add(row.id);list.append(render(row));}
      cursor=data.nextCursor;if(cursor)cursors.add(cursor);
      loaded=true;open.textContent="Aggiorna eventi di coltivazione";more.hidden=!cursor;more.textContent="Altri eventi strutturati";
      status.textContent=ids.size?ids.size+" eventi caricati.":"Nessun evento registrato per questo filtro.";
    }catch{
      if(stamp!==revision||!section.isConnected)return;
      status.textContent="Eventi non disponibili. Le registrazioni già caricate sono conservate e potrebbero appartenere al filtro precedente.";
      more.hidden=false;more.textContent="Riprova eventi";
    }finally{if(stamp===revision&&section.isConnected){open.disabled=false;more.disabled=false;}}
  }
  open.addEventListener("click",()=>{if(!isBusy()){form.hidden=false;load(true);}});
  more.addEventListener("click",()=>{if(!isBusy())load();});
  filter.addEventListener("change",()=>{if(loaded||form.hidden===false)load(true);});
  form.addEventListener("submit",async event=>{
    event.preventDefault();
    if(isBusy()||!Object.hasOwn(TYPES,kind.value))return;
    const body=readEvent(form);
    if(!validDose(body)){
      status.textContent="Indica una dose positiva e la relativa unità, oppure lascia vuoti entrambi i campi.";return;
    }
    if(correcting)Object.assign(body,{supersedes_id:correcting.id,voided:0});
    const saved=await sendWrite(form,path,body);
    if(!saved)return;
    resetEditor();
    // Show the confirmed event even when the previous filter would exclude it.
    if(filter.value&&filter.value!==body.kind)filter.value=body.kind;
    refreshSpecimenInventory();
    await load(true);
  });
}

const BULK_TYPES=["watering","fertilization","pruning","treatment","pollination"];
export function renderBulkEvents({details,targets,sendWrite,formSnapshot,detailBaselines,isBusy,remove,onSaved}){
  const section=node("section");section.className="admin-edit-form";
  const help=node("p","Seleziona da 2 a 20 piante nell'inventario, anche in pagine diverse. Le quantità dell'intervento sono riferite a ogni singola pianta, non al totale.");
  const form=node("form");form.className="admin-form";
  const selection=node("input");selection.type="hidden";selection.name="specimen_ids";selection.value="[]";
  const summary=node("p","0 piante selezionate"),list=node("ul");list.className="bulk-selection-list";
  const status=node("p");status.setAttribute("role","status");
  form.append(selection,summary,list);
  const kinds=Object.fromEntries(BULK_TYPES.map(key=>[key,TYPES[key][0]]));
  const kind=control(form,"kind","Tipo di intervento","select",kinds);kind.options[0].textContent="Seleziona intervento";
  const date=control(form,"event_on","Data intervento","date");date.value=dateNow();
  const dynamic=node("div");dynamic.className="cultivation-event-fields";form.append(dynamic);
  const note=control(form,"note","Note integrative (facoltative)","textarea");
  const save=button("Registra intervento multiplo","submit");form.append(save,status);
  section.append(help,form);details.append(section);
  let activeKind="";
  function rebuild(){
    dynamic.replaceChildren();
    for(const key of TYPES[activeKind]?.[1]||[])control(dynamic,key,...FIELDS[key]);
  }
  kind.addEventListener("change",()=>{
    if(isBusy()){kind.value=activeKind;return;}
    if([...dynamic.querySelectorAll("input,textarea,select")].some(el=>el.value!=="")&&
      !window.confirm("Cambiare tipo di intervento? I campi specifici compilati verranno scartati.")){
      kind.value=activeKind;return;
    }
    activeKind=kind.value;rebuild();
  });
  function update(){
    selection.value=JSON.stringify([...targets.keys()].sort());
    summary.textContent=targets.size+" piante selezionate";
    list.replaceChildren();
    for(const [id,row] of targets){
      const li=node("li",row.label+(row.code?" #"+row.code:""));
      const buttonRemove=button("Rimuovi");
      buttonRemove.setAttribute("aria-label","Rimuovi "+row.label+(row.code?" #"+row.code:""));
      buttonRemove.addEventListener("click",()=>remove(id));li.append(buttonRemove);list.append(li);
    }
    status.textContent="";
    save.disabled=targets.size<2||isBusy();
  }
  form.addEventListener("submit",async event=>{
    event.preventDefault();
    if(isBusy()||targets.size<2||targets.size>20||!BULK_TYPES.includes(kind.value))return;
    const body={...readEvent(form),specimen_ids:[...targets.keys()].sort()};
    if(!validDose(body)){
      status.textContent="Indica una dose positiva e la relativa unità, oppure lascia vuoti entrambi i campi.";return;
    }
    if(!window.confirm("Registrare "+TYPES[body.kind][0].toLowerCase()+" su "+targets.size+" piante? I valori indicati saranno registrati per ciascuna pianta."))return;
    const saved=await sendWrite(form,"/api/v1/admin/cultivation-events/batch",body);
    if(!saved)return;
    kind.value="";activeKind="";rebuild();note.value="";date.value=dateNow();
    onSaved();detailBaselines.set(form,formSnapshot(form));
    status.textContent=saved.quantity+" interventi registrati.";
  });
  update();
  return {update,limit:()=>{status.textContent="Puoi selezionare al massimo 20 piante per operazione."; }};
}
