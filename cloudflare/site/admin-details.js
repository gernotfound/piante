import { CLASS_LABELS, POT_LABELS, MONTH_LABELS } from "./catalog-view.js";
import { renderClassification } from "./admin-classification.js";

// Detail forms and journal share the owner-only API and draft guards from the controller.
export function createAdminDetails({ $, details, detailBaselines, api, isBusy,
  mayReplaceDetail, sendWrite, formSnapshot, clearDetails, selectType, writeMessage, waitForWrite }) {
  function field(form, key, value, labelText, multiline = false) {
    const lbl = document.createElement("label");
    lbl.textContent = labelText;
    const choices=key==="catalog_class"?CLASS_LABELS:key==="pot_suitability"?POT_LABELS:null;
    const control = document.createElement(choices || key === "kind" && form.dataset.editType === "taxa" ? "select" : multiline ? "textarea" : "input");
    if(choices) {
      if(value!==null && !Object.hasOwn(choices,value))throw new Error("invalid_response");
      for(const [code,name] of [["","Non documentata"],...Object.entries(choices)])control.append(new Option(name,code));
    }
    if (key === "kind" && form.dataset.editType === "taxa") {
      for (const [value,name] of [["unverified","Non verificato"],["species","Specie"],["hybrid","Ibrido"]]) {
        const option=document.createElement("option");option.value=value;option.textContent=name;control.append(option);
      }
    }
    control.name = key;
    control.id = form.dataset.fieldPrefix ? form.dataset.fieldPrefix + "-" + key : "edit-" + key;
    const maxLengths={name:120,label:120,source_details:2000,propagation_method:120,
      growth_habit:300,cold_notes:2000,cold_source_url:2048,
      source_cultivar_label:200,private_notes:10000,internal_notes:10000,fruit_notes:3000,
      display_label:180,private_location:500,note:10000,scientific_name:180,
      category:120,description:3000,light:300,water:300,pollination:1000,
      life_stage:80,image_url:2048,summary:2500,photo_url:2048,pot_notes:2000,aliases:2419};
    if(maxLengths[key])control.maxLength=key==="source_details" && form.dataset.editType==="specimens" ? 1500 : maxLengths[key];
    if(key==="kind" && form.dataset.editType!=="taxa")control.maxLength=100;
    if(["name","label","kind","event_on"].includes(key))control.required=true;
    lbl.htmlFor = control.id;
    if (multiline) control.rows = 3;
    if (key === "sown_on") control.type = "date";
    const rangeLimits={"temperature_min_c":[-90,70],"temperature_max_c":[-90,70],"soil_ph_min":[0,14],"soil_ph_max":[0,14],"wind_min_kmh":[0,1000],"wind_max_kmh":[0,1000]};
    if(key==="cold_min_c"||Object.hasOwn(rangeLimits,key)){
      control.type="number";control.step="any";
      [control.min,control.max]=rangeLimits[key]||[-90,70];
    }
    if (key.endsWith("_url") || key === "image_url" || key === "photo_url") control.type = "url";
    control.value = value === null || value === undefined ? (key === "kind" && form.dataset.editType === "taxa" ? "unverified" : "") : String(value);
    if (key === "pollination") {
      const hint = document.createElement("small");
      hint.id = control.id + "-filter-hint";
      hint.className = "filter-hint";
      hint.textContent = "Solo 'Autofertile' o 'Impollinazione incrociata' sono filtrabili nel catalogo quando dichiarati esattamente; inseriscili soltanto se verificati. Altri testi rimangono descrittivi.";
      control.setAttribute("aria-describedby", hint.id);
      form.append(lbl, control, hint);
    } else if (key==="pot_suitability"||key==="aliases") {
      const hint=document.createElement("small");hint.id=control.id+"-hint";hint.className="filter-hint";
      hint.textContent=key==="aliases"?"Un nome pubblico verificato per riga (massimo 20). Non inserire dati privati.":"Indicazione per questo profilo, non garanzia: considerare portainnesto, età, contenitore, substrato, potatura e clima.";
      control.setAttribute("aria-describedby",hint.id);form.append(lbl,control,hint);
    } else form.append(lbl, control);
  }
  function harvestField(form, months) {
    if (!Array.isArray(months) || months.some((month,index) =>
      !Number.isInteger(month) || month<1 || month>12 || (index>0 && month<=months[index-1]))) {
      throw new Error("invalid_response");
    }
    const group=document.createElement("fieldset");
    group.className="harvest-months";
    const legend=document.createElement("legend");
    legend.textContent="Mesi indicativi di raccolta";
    const hint=document.createElement("p");
    hint.className="filter-hint";
    hint.id=(form.dataset.fieldPrefix || "edit") + "-harvest-hint";
    group.setAttribute("aria-describedby",hint.id);
    hint.textContent="Seleziona solo mesi pubblicabili e documentati per questo profilo. Nessuna selezione significa dato sconosciuto. Le raccolte effettive restano nel diario.";
    const grid=document.createElement("div");
    grid.className="harvest-month-grid";
    const labels=["Gen","Feb","Mar","Apr","Mag","Giu","Lug","Ago","Set","Ott","Nov","Dic"];
    const full=MONTH_LABELS;
    labels.forEach((label,index)=>{
      const wrapper=document.createElement("label");
      const control=document.createElement("input");
      control.type="checkbox";
      control.name="harvest_months";
      control.value=String(index+1);
      control.checked=months.includes(index+1);
      control.setAttribute("aria-label",full[index]);
      wrapper.append(control,document.createTextNode(label));
      grid.append(wrapper);
    });
    group.append(legend,hint,grid);
    form.append(group);
  }
  function harvestValues(data) {
    return data.getAll("harvest_months").map(Number);
  }
  function formAction(form, text) {
    const btn = document.createElement("button");
    btn.type = "submit";
    btn.className = "button button-primary";
    btn.textContent = text;
    form.append(btn);
  }
  function renderTaxonCultivars(taxon) {
    const section=document.createElement("section");
    section.className="admin-edit-form cultivar-section";
    const title=document.createElement("h3");title.textContent="Cultivar della specie";
    const note=document.createElement("p");note.setAttribute("role","status");
    const reload=document.createElement("button");reload.type="button";reload.className="button button-secondary";
    reload.textContent="Carica cultivar";reload.hidden=false;
    const forms=document.createElement("div");forms.className="cultivar-forms";
    section.append(title,note,reload,forms);details.append(section);
    let editsRevision=0;
    reload.addEventListener("click",async()=>{
      if(!mayReplaceDetail())return;
      const stamp=editsRevision;
      const beforeReload=new Map([...forms.querySelectorAll("form")].map(form=>[form,formSnapshot(form)]));
      reload.disabled=true;
      note.textContent="Caricamento…";
      try{
        const data=await api("/api/v1/admin/cultivars?taxon_id="+encodeURIComponent(taxon.id));
        if(!section.isConnected)return;
        if(!Array.isArray(data.items)||data.items.some(item=>!item||item.taxon_id!==taxon.id||!Number.isSafeInteger(item.version)))throw new Error("invalid_response");
        const next=data.items.map(item=>{
          const form=document.createElement("form");form.className="admin-form";form.dataset.fieldPrefix="cultivar-"+item.id;
          const heading=document.createElement("h3");heading.textContent=item.name;form.append(heading);
          field(form,"name",item.name,"Nome cultivar");
          field(form,"fruit_notes",item.fruit_notes,"Caratteristiche del frutto",true);
          field(form,"pollination",item.pollination,"Impollinazione",true);
          field(form,"cold_min_c",item.cold_min_c,"Temperatura minima documentata (°C)");
          field(form,"cold_notes",item.cold_notes,"Note sulla resistenza al freddo",true);
          field(form,"cold_source_url",item.cold_source_url,"Fonte temperatura HTTPS");
          field(form,"pot_suitability",item.pot_suitability,"Idoneità al vaso");
          field(form,"pot_notes",item.pot_notes,"Accorgimenti pubblici per il vaso",true);
          harvestField(form,item.harvest_months);
          formAction(form,"Salva cultivar esistente");
          form.addEventListener("submit",async event=>{
            event.preventDefault();
            if(isBusy())return;
            editsRevision++;
            const formData=new FormData(form);
            const fields=Object.fromEntries(formData);
            const saved=await sendWrite(form,"/api/v1/admin/cultivars/"+encodeURIComponent(item.id),
              {version:item.version,name:String(fields.name).trim(),fruit_notes:String(fields.fruit_notes).trim()||null,
                 pollination:String(fields.pollination).trim()||null,
                 cold_min_c:fields.cold_min_c===""?null:Number(fields.cold_min_c),
                 cold_notes:String(fields.cold_notes).trim()||null,
                 cold_source_url:String(fields.cold_source_url).trim()||null,
                 pot_suitability:fields.pot_suitability||null,pot_notes:String(fields.pot_notes).trim()||null,
                 harvest_months:harvestValues(formData)},"PATCH",taxon.id);
            if(!saved)return;
            item.version=saved.version;
            heading.textContent=String(fields.name).trim();
            detailBaselines.set(form,formSnapshot(form));
          });
          detailBaselines.set(form,formSnapshot(form));
          return form;
        });
        // The owner may have explicitly accepted discarding the initial draft.
        // Protect only changes made after that confirmation while the read was pending.
        const currentForms=[...forms.querySelectorAll("form")];
        if(isBusy() || stamp!==editsRevision || currentForms.length!==beforeReload.size ||
            currentForms.some(form=>beforeReload.get(form)!==formSnapshot(form))) {
          note.textContent="Le modifiche non salvate sono state conservate.";return;
        }
        forms.replaceChildren(...next);
        note.textContent=next.length?next.length+" cultivar registrate.":"Nessuna cultivar registrata.";
        reload.textContent="Aggiorna cultivar";
      }catch{if(section.isConnected)note.textContent="Cultivar non disponibili. Riprova.";}
      finally{if(section.isConnected)reload.disabled=false;}
    });
  }
  function renderEditForms(data, type) {
    if (!Number.isSafeInteger(data.version)) return;
    const root = $("admin-detail");
    for (const old of root.querySelectorAll(".admin-edit-form")) old.remove();
    const form = document.createElement("form");
    form.className = "admin-form admin-edit-form";
    form.dataset.editType = type;
    form.noValidate = false;
    const title = document.createElement("h3");
    title.textContent = "Modifica scheda";
    form.append(title);
    const config = type === "seed-lots" ? [
      ["label","Nome lotto"],["source_details","Provenienza privata",true],
      ["source_cultivar_label","Cultivar del frutto sorgente"],["private_notes","Note private",true],
      ["sown_on","Data semina"]
    ] : type === "taxa" ? [
      ["name","Nome comune"], ["kind","Tipo botanico"], ["scientific_name","Nome scientifico"],
      ["catalog_class","Gruppo del catalogo"], ["category","Categoria specifica"], ["description","Descrizione",true],
      ["growth_habit","Portamento"], ["light","Esposizione"], ["water","Acqua"],
      ["pollination","Impollinazione",true], ["cold_min_c","Minima documentata (°C)"],
      ["cold_notes","Note sulla resistenza al freddo",true], ["cold_source_url","Fonte temperatura HTTPS"],
      ["pot_suitability","Idoneità al vaso"],["pot_notes","Accorgimenti pubblici per il vaso",true]
    ] : [
      ["display_label","Etichetta"],["life_stage","Stato della pianta"],
      ["propagation_method","Metodo di propagazione"],["source_details","Provenienza",true],
      ["private_location","Posizione privata"],["internal_notes","Note interne",true],
      ["sown_on","Data semina"],["image_url","Foto HTTPS"],
      ["temperature_min_c","Temperatura minima (°C)"],
      ["temperature_max_c","Temperatura massima (°C)"],
      ["soil_ph_min","pH minimo del terreno"],
      ["soil_ph_max","pH massimo del terreno"],
      ["wind_min_kmh","Vento minimo (km/h)"],
      ["wind_max_kmh","Vento massimo (km/h)"]
    ];
    for (const [key,labelText,multi] of config) field(form,key,data[key],labelText,multi);
    if(type==="specimens"&&data.taxon_id===null)form.elements.namedItem("display_label").required=true;
    if(type==="taxa") {
      if(!Array.isArray(data.aliases)||data.aliases.some(alias=>typeof alias!=="string"))throw new Error("invalid_response");
      field(form,"aliases",data.aliases.join("\n"),"Nomi alternativi pubblici",true);
      harvestField(form,data.harvest_months);
    }
    if(type==="specimens")form.addEventListener("input",()=>{
      for(const key of ["temperature_min_c","soil_ph_min","wind_min_kmh"])form.elements.namedItem(key).setCustomValidity("");
    });
    formAction(form,"Salva modifiche");
    form.addEventListener("submit", async event => {
      event.preventDefault();
      if (!mayReplaceDetail(form)) return;
      const formData = new FormData(form);
      const fields = Object.fromEntries(formData);
      delete fields.harvest_months;
      delete fields.aliases;
      for (const [key,value] of Object.entries(fields)) {
        if (["cold_min_c","temperature_min_c","temperature_max_c","soil_ph_min","soil_ph_max","wind_min_kmh","wind_max_kmh"].includes(key)) {
          if(key!=="cold_min_c"&&value===""&&data[key]==null)delete fields[key];
          else fields[key]=value===""?null:Number(value);
        }
        else fields[key] = String(value).trim() || null;
      }
      if(type==="specimens"){
        for(const [min,max] of [["temperature_min_c","temperature_max_c"],["soil_ph_min","soil_ph_max"],["wind_min_kmh","wind_max_kmh"]]){
          if(fields[min]!=null&&fields[max]!=null&&fields[min]>fields[max]){
            form.elements.namedItem(min).setCustomValidity("Il limite minimo non può superare quello massimo.");
            form.elements.namedItem(min).reportValidity();return;
          }
        }
      }
      if(type==="taxa") {
        fields.harvest_months=harvestValues(formData);
        fields.aliases=String(formData.get("aliases")).split(/\r?\n/u).map(alias=>alias.trim()).filter(Boolean).sort();
      }
      const saved = await sendWrite(form, "/api/v1/admin/" + type + "/" + data.id,
        { version:data.version, ...fields }, "PATCH");
      if (!saved) return;
      clearDetails();
      selectType(type, true);
    });
    root.append(form);

    if (type !== "specimens") return;
    renderClassification({root,data,api,isBusy,waitForWrite,mayReplaceDetail,sendWrite,clearDetails,selectType});
    if(!data.taxon_id&&!data.published_at){
      const note=document.createElement("p");note.className="admin-edit-form";
      note.textContent="Per pubblicare la pianta, associa prima la specie.";
      root.append(note);return;
    }
    const publicationForm = document.createElement("form");
    publicationForm.className = "admin-form admin-edit-form";
    const pubTitle = document.createElement("h3");
    pubTitle.textContent = "Catalogo pubblico";
    publicationForm.append(pubTitle);
    field(publicationForm,"summary",data.publication_summary,"Descrizione pubblica",true);
    field(publicationForm,"photo_url",data.publication_photo_url,"Foto pubblica HTTPS");
    formAction(publicationForm,data.published_at ? "Aggiorna pubblicazione" : "Pubblica pianta");
    publicationForm.addEventListener("submit", async event => {
      event.preventDefault();
      if (!mayReplaceDetail(publicationForm)) return;
      const fields = Object.fromEntries(new FormData(publicationForm));
      const saved = await sendWrite(publicationForm,
        "/api/v1/admin/specimens/" + data.id + "/publication",
        {version:data.version,summary:String(fields.summary).trim() || null,
          photo_url:String(fields.photo_url).trim() || null},"PUT");
      if (!saved) return;
      clearDetails();
      selectType("specimens", true);
    });
    if (data.published_at) {
      const remove = document.createElement("button");
      remove.className = "button button-secondary";
      remove.type = "button";
      remove.textContent = "Ritira dal catalogo";
      remove.addEventListener("click", async () => {
        if (!mayReplaceDetail() || !window.confirm("Ritirare la pianta dal catalogo pubblico?")) return;
        const saved = await sendWrite(publicationForm, "/api/v1/admin/specimens/" + data.id + "/publication",
          {version:data.version}, "DELETE");
        if(!saved)return;
        if(!saved.stateVerified)writeMessage("Pianta ritirata dal catalogo.");
        clearDetails();
        selectType("specimens", true);
      });
      publicationForm.append(remove);
    }
    root.append(publicationForm);
  }


  function journalItem(record) {
    const li=document.createElement("li");
    const title=document.createElement("strong");
    title.textContent=(record.event_on || "")+" — "+(record.kind || "Osservazione");
    li.append(title);
    if(record.note){
      const note=document.createElement("p");
      note.textContent=record.note;
      li.append(note);
    }
    return li;
  }
  function renderJournal(specimen) {
    const previous=$("admin-detail").querySelector(".admin-journal");
    previous?.remove();
    const section=document.createElement("section");
    section.className="admin-journal";
    const title=document.createElement("h3");
    title.textContent="Diario di coltivazione";
    const hint=document.createElement("p");
    hint.textContent="Osservazioni libere. Per interventi, fioritura, raccolta e stato sanitario usa il modulo strutturato del ciclo di vita.";
    section.append(title,hint);
    const list=document.createElement("ul");
    list.className="admin-journal-list";
    section.append(list);
    const message=document.createElement("p");
    message.setAttribute("role","status");
    section.append(message);
    const form=document.createElement("form");
    form.className="admin-form";
    field(form,"kind","","Intervento o osservazione");
    const today = new Date();
    const localDate = [today.getFullYear(), String(today.getMonth()+1).padStart(2,"0"),
      String(today.getDate()).padStart(2,"0")].join("-");
    field(form,"event_on",localDate,"Data dell'evento");
    form.elements.namedItem("event_on").type="date";
    field(form,"note","","Note (facoltative)",true);
    formAction(form,"Registra nel diario");
    section.append(form);
    $("admin-detail").append(section);
    const journalMore=document.createElement("button");
    journalMore.type="button";
    journalMore.className="button button-secondary";
    journalMore.hidden=true;
    journalMore.textContent="Altri eventi";
    journalMore.addEventListener("click",()=>loadJournal());
    section.insertBefore(journalMore,form);
    let cursor=null, journalRevision=0, restartPending=false;
    const seen=new Set();
    const seenItems=new Set();
    async function loadJournal(restart=false){
      if(restart)restartPending=true;
      const fromStart=restartPending;
      const stamp=++journalRevision;
      journalMore.disabled=true;
      const params=new URLSearchParams({limit:"20"});
      if(cursor && !fromStart)params.set("cursor",cursor);
      try{
        const result=await api("/api/v1/admin/specimens/"+specimen.id+"/journal?"+params);
        if(stamp!==journalRevision || !section.isConnected)return;
        if(!Array.isArray(result.items) || !(result.nextCursor===null || typeof result.nextCursor==="string") ||
          result.items.some(item=>!item || typeof item.id!=="string") ||
          (!fromStart && result.nextCursor && seen.has(result.nextCursor)))throw new Error("invalid_response");
        // A confirmed new entry requires a fresh first page, but a failed read
        // must not erase the previously observed events or lose the retry target.
        if(fromStart){
          list.replaceChildren();
          seen.clear();
          seenItems.clear();
          restartPending=false;
        }
        for(const item of result.items) {
          if(seenItems.has(item.id))continue;
          seenItems.add(item.id);
          list.append(journalItem(item));
        }
        cursor=result.nextCursor;
        if(cursor)seen.add(cursor);
        message.textContent=list.children.length?list.children.length+" eventi": "Nessun evento registrato.";
        journalMore.textContent="Altri eventi";
        journalMore.hidden=!cursor;
      }catch{
        if(stamp!==journalRevision || !section.isConnected)return;
        message.textContent="Diario non disponibile. Gli eventi già caricati sono conservati.";
        journalMore.textContent="Riprova diario";
        journalMore.hidden=false;
      }finally{
        if(stamp===journalRevision && section.isConnected)journalMore.disabled=false;
      }
    }
    form.addEventListener("submit",async event=>{
      event.preventDefault();
      const formData=new FormData(form);
      const saved=await sendWrite(form,"/api/v1/admin/specimens/"+specimen.id+"/journal",{
        kind:String(formData.get("kind")).trim(),event_on:String(formData.get("event_on")),
        note:String(formData.get("note")).trim()||null
      });
      if(!saved)return;
      form.elements.namedItem("kind").value="";
      form.elements.namedItem("note").value="";
      detailBaselines.set(form, formSnapshot(form));
      await loadJournal(true);
    });
    loadJournal();
  }
  return { renderTaxonCultivars, renderEditForms, renderJournal };
}
