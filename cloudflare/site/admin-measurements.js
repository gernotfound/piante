const FIELDS=[
  ["height_cm","Altezza (cm)","cm"],
  ["stem_diameter_mm","Diametro del fusto (mm)","mm"],
  ["crown_width_cm","Larghezza della chioma (cm)","cm"]
];

export function renderMeasurements({details,specimen,api,sendWrite,formSnapshot,detailBaselines,isBusy}) {
  const section=document.createElement("section");
  section.className="admin-measurements admin-edit-form";
  const title=document.createElement("h3");
  title.textContent="Misurazioni e crescita";
  const note=document.createElement("p");
  note.textContent="Registra almeno una misura. Lascia vuoti i valori non rilevati.";
  const status=document.createElement("p");
  status.setAttribute("role","status");
  const list=document.createElement("ul");
  list.className="admin-journal-list";
  const more=document.createElement("button");
  more.type="button";more.className="button button-secondary";more.textContent="Carica storico misurazioni";
  const form=document.createElement("form");
  form.className="admin-form";
  const day=new Date();
  const today=[day.getFullYear(),String(day.getMonth()+1).padStart(2,"0"),String(day.getDate()).padStart(2,"0")].join("-");
  function input(key,label,type) {
    const control=document.createElement("input"), caption=document.createElement("label");
    control.id="measurement-"+key;control.name=key;control.type=type;
    caption.htmlFor=control.id;caption.textContent=label;
    form.append(caption,control);
    return control;
  }
  const date=input("measured_on","Data misurazione","date");
  date.required=true;date.value=today;
  for(const [key,label] of FIELDS) {
    const control=input(key,label,"number");
    control.min="0";control.max="100000";control.step="any";
  }
  const save=document.createElement("button");
  save.type="submit";save.className="button button-primary";save.textContent="Registra misurazione";
  form.append(save);
  section.append(title,note,status,list,more,form);
  details.append(section);
  const path="/api/v1/admin/specimens/"+encodeURIComponent(specimen.id)+"/measurements";
  let cursor=null, restartPending=false, revision=0;
  const ids=new Set(),cursors=new Set();
  const number=new Intl.NumberFormat("it-IT",{maximumFractionDigits:3});
  function validRow(row) {
    return row && typeof row.id==="string" && row.specimen_id===specimen.id &&
      /^\d{4}-\d{2}-\d{2}$/.test(row.measured_on) &&
      FIELDS.every(([key])=>row[key]===null || (typeof row[key]==="number"&&Number.isFinite(row[key])&&row[key]>=0&&row[key]<=100000)) &&
      FIELDS.some(([key])=>row[key]!==null);
  }
  function render(row) {
    const li=document.createElement("li"), heading=document.createElement("strong");
    heading.textContent=row.measured_on.split("-").reverse().join("/");
    li.append(heading);
    for(const [key,label,unit] of FIELDS) {
      if(row[key]===null)continue;
      const p=document.createElement("p");
      p.textContent=label.split(" (")[0]+": "+number.format(row[key])+" "+unit;
      li.append(p);
    }
    return li;
  }
  async function load(restart=false) {
    if(restart)restartPending=true;
    const fromStart=restartPending, stamp=++revision;
    more.disabled=true;status.textContent="Caricamento misurazioni…";
    const params=new URLSearchParams({limit:"20"});
    if(cursor&&!fromStart)params.set("cursor",cursor);
    try {
      const data=await api(path+"?"+params);
      if(stamp!==revision||!section.isConnected)return;
      if(!Array.isArray(data?.items)||data.items.length>20||!data.items.every(validRow)||
          !(data.nextCursor===null||(typeof data.nextCursor==="string"&&data.nextCursor))||
          (!fromStart&&data.nextCursor&&(data.nextCursor===cursor||cursors.has(data.nextCursor))))throw Error("invalid_response");
      // A failed refresh never clears previously confirmed observations.
      if(fromStart){list.replaceChildren();ids.clear();cursors.clear();restartPending=false;}
      for(const row of data.items) {
        if(ids.has(row.id))continue;
        ids.add(row.id);list.append(render(row));
      }
      cursor=data.nextCursor;
      if(cursor)cursors.add(cursor);
      status.textContent=ids.size?ids.size+" misurazioni caricate.":"Nessuna misurazione registrata.";
      more.textContent=cursor?"Altre misurazioni":"Aggiorna storico";
    }catch{
      if(stamp!==revision||!section.isConnected)return;
      status.textContent="Storico non disponibile. Le misurazioni già caricate sono conservate.";
      more.textContent="Riprova storico";
    }finally{
      if(stamp===revision&&section.isConnected)more.disabled=false;
    }
  }
  more.addEventListener("click",()=>{if(!isBusy())load(!cursor&&!restartPending);});
  form.addEventListener("submit",async event=>{
    event.preventDefault();
    if(isBusy())return;
    const body={measured_on:date.value};
    for(const [key] of FIELDS) {
      const control=form.elements.namedItem(key);
      body[key]=control.value===""?null:control.valueAsNumber;
    }
    if(FIELDS.every(([key])=>body[key]===null)){
      status.textContent="Inserisci almeno una misurazione.";
      form.elements.namedItem(FIELDS[0][0]).focus();return;
    }
    const saved=await sendWrite(form,path,body);
    if(!saved)return;
    for(const [key] of FIELDS)form.elements.namedItem(key).value="";
    detailBaselines.set(form,formSnapshot(form));
    await load(true);
  });
}
