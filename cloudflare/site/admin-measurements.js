const FIELDS=[
  ["height_cm","Altezza (cm)","cm"],
  ["stem_diameter_mm","Diametro del fusto (mm)","mm"],
  ["crown_width_cm","Larghezza della chioma (cm)","cm"]
];

export function renderMeasurements({details,specimen,api,sendWrite,formSnapshot,detailBaselines,isBusy,refreshSpecimenInventory}) {
  const section=document.createElement("section");
  section.className="admin-measurements admin-edit-form";
  const title=document.createElement("h3");
  title.textContent="Misurazioni e crescita";
  const note=document.createElement("p");
  note.textContent="Registra almeno una misura. Lascia vuoti i valori non rilevati.";
  const status=document.createElement("p");
  status.setAttribute("role","status");
  const charts=document.createElement("div");
  charts.className="measurement-charts";
  const correction=document.createElement("div");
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
  section.append(title,note,status,charts,list,more,correction,form);
  details.append(section);
  const path="/api/v1/admin/specimens/"+encodeURIComponent(specimen.id)+"/measurements";
  let cursor=null, restartPending=false, revision=0;
  const rows=new Map(),cursors=new Set();
  const number=new Intl.NumberFormat("it-IT",{maximumFractionDigits:3});
  function validRow(row) {
    return row && typeof row.id==="string" && row.specimen_id===specimen.id &&
      Number.isSafeInteger(row.version)&&row.version>=1 &&
      /^\d{4}-\d{2}-\d{2}$/.test(row.measured_on) &&
      FIELDS.every(([key])=>row[key]===null || (typeof row[key]==="number"&&Number.isFinite(row[key])&&row[key]>=0&&row[key]<=100000)) &&
      FIELDS.some(([key])=>row[key]!==null);
  }
  function readFields(source) {
    return Object.fromEntries([["measured_on",source.elements.namedItem("measured_on").value],
      ...FIELDS.map(([key])=>{const control=source.elements.namedItem(key);return [key,control.value===""?null:control.valueAsNumber];})]);
  }
  function canDiscardCorrection() {
    const current=correction.querySelector("form");
    return !current || detailBaselines.get(current)===formSnapshot(current) ||
      window.confirm("Scartare la correzione non salvata?");
  }
  function openCorrection(row) {
    if(isBusy()||!canDiscardCorrection())return;
    const editor=document.createElement("form");
    editor.className="admin-form";
    const heading=document.createElement("h4");
    heading.textContent="Correggi misurazione";
    editor.append(heading);
    for(const [key,label] of [["measured_on","Data corretta"],...FIELDS.map(([key,label])=>[key,"Correggi "+label.toLowerCase()])]) {
      const control=document.createElement("input"), caption=document.createElement("label");
      control.id="measurement-edit-"+key;control.name=key;
      control.type=key==="measured_on"?"date":"number";
      if(key==="measured_on")control.required=true;
      else {control.min="0";control.max="100000";control.step="any";}
      control.value=row[key]??"";
      caption.htmlFor=control.id;caption.textContent=label;
      editor.append(caption,control);
    }
    const submit=document.createElement("button"), cancel=document.createElement("button");
    submit.type="submit";submit.className="button button-primary";submit.textContent="Salva correzione";
    cancel.type="button";cancel.className="button button-secondary";cancel.textContent="Annulla correzione";
    editor.append(submit,cancel);
    cancel.addEventListener("click",()=>{if(!isBusy()&&canDiscardCorrection()){correction.replaceChildren();more.focus();}});
    editor.addEventListener("submit",async event=>{
      event.preventDefault();
      if(isBusy())return;
      const fields=readFields(editor);
      if(FIELDS.every(([key])=>fields[key]===null)){
        status.textContent="Inserisci almeno una misurazione.";return;
      }
      const saved=await sendWrite(editor,path+"/"+encodeURIComponent(row.id),{version:row.version,...fields},"PATCH");
      if(!saved)return;
      correction.replaceChildren();
      refreshSpecimenInventory();
      await load(true);
      if(section.isConnected)more.focus();
    });
    correction.replaceChildren(editor);
    detailBaselines.set(editor,formSnapshot(editor));
    editor.elements.namedItem("measured_on").focus();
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
    const button=document.createElement("button");
    button.type="button";button.className="button button-secondary";
    button.textContent="Correggi";
    button.setAttribute("aria-label","Correggi misurazione "+heading.textContent);
    button.addEventListener("click",()=>openCorrection(row));
    li.append(button);
    return li;
  }
  function renderCharts() {
    charts.replaceChildren();
    const ns="http://www.w3.org/2000/svg";
    for(const [key,label,unit] of FIELDS) {
      const points=[...rows.values()].filter(row=>row[key]!==null)
        .sort((a,b)=>a.measured_on.localeCompare(b.measured_on)||a.id.localeCompare(b.id));
      if(points.length<2||points[0].measured_on===points.at(-1).measured_on)continue;
      const first=points[0],last=points.at(-1);
      const start=Date.parse(first.measured_on),end=Date.parse(last.measured_on);
      const low=Math.min(...points.map(row=>row[key])),high=Math.max(...points.map(row=>row[key]));
      const x=row=>12+256*(Date.parse(row.measured_on)-start)/(end-start);
      const y=row=>high===low?48:84-72*(row[key]-low)/(high-low);
      const figure=document.createElement("figure"),caption=document.createElement("figcaption");
      caption.textContent=label+" — "+points.length+" misure caricate";
      const svg=document.createElementNS(ns,"svg");
      svg.setAttribute("viewBox","0 0 280 96");
      svg.setAttribute("role","img");
      svg.setAttribute("aria-label",label+" da "+number.format(low)+" a "+number.format(high)+", dal "+first.measured_on+" al "+last.measured_on);
      const line=document.createElementNS(ns,"polyline");
      line.setAttribute("points",points.map(row=>x(row)+","+y(row)).join(" "));
      line.setAttribute("fill","none");line.setAttribute("stroke","currentColor");line.setAttribute("stroke-width","2");
      svg.append(line);
      for(const row of points) {
        const dot=document.createElementNS(ns,"circle");
        dot.setAttribute("cx",x(row));dot.setAttribute("cy",y(row));dot.setAttribute("r","2.5");dot.setAttribute("fill","currentColor");
        svg.append(dot);
      }
      const range=document.createElement("p");
      range.textContent="Min "+number.format(low)+" "+unit+" · Max "+number.format(high)+" "+unit;
      const period=document.createElement("p");
      period.textContent=first.measured_on.split("-").reverse().join("/")+" – "+last.measured_on.split("-").reverse().join("/");
      figure.append(caption,svg,range,period);
      // Without a time of day, multiple observations on one date cannot establish a unique last measurement.
      if(points.filter(row=>row.measured_on===last.measured_on).length===1) {
        const previous=points.filter(row=>row.measured_on<last.measured_on);
        const prior=previous.at(-1);
        if(prior&&previous.filter(row=>row.measured_on===prior.measured_on).length===1){
          const delta=document.createElement("p"),change=last[key]-prior[key];
          delta.textContent="Variazione dall'ultima data: "+(change>0?"+":"")+number.format(change)+" "+unit;
          figure.append(delta);
        }
      }
      charts.append(figure);
    }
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
      if(fromStart){list.replaceChildren();rows.clear();cursors.clear();restartPending=false;}
      for(const row of data.items) {
        if(rows.has(row.id))continue;
        rows.set(row.id,row);list.append(render(row));
      }
      cursor=data.nextCursor;
      if(cursor)cursors.add(cursor);
      renderCharts();
      status.textContent=rows.size?rows.size+" misurazioni caricate.":"Nessuna misurazione registrata.";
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
    const body=readFields(form);
    if(FIELDS.every(([key])=>body[key]===null)){
      status.textContent="Inserisci almeno una misurazione.";
      form.elements.namedItem(FIELDS[0][0]).focus();return;
    }
    const saved=await sendWrite(form,path,body);
    if(!saved)return;
    for(const [key] of FIELDS)form.elements.namedItem(key).value="";
    detailBaselines.set(form,formSnapshot(form));
    refreshSpecimenInventory();
    await load(true);
  });
}
