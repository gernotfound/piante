"use strict";

const $ = id => document.getElementById(id);
const status = $("auth-status"), guest = $("admin-guest"), owner = $("admin-owner");
const list = $("admin-list"), listStatus = $("admin-list-status");
const details = $("admin-detail"), detailFields = $("admin-detail-fields");
const more = $("load-more");
let selected = "specimens", cursor = null, busy = false, generation = 0;
let detailRevision = 0, writing = false, loggingOut = false;
const detailBaselines = new WeakMap();
const seenIds = new Set(), seenCursors = new Set();

function message(text) { listStatus.textContent = text; }
function clearDetails() {
  detailRevision++;
  details.hidden = true;
  detailFields.replaceChildren();
  for (const element of details.querySelectorAll(".admin-edit-form, .admin-journal")) element.remove();
}
function formSnapshot(form) { return JSON.stringify([...new FormData(form)]); }
function trackDetailForms() {
  for (const form of details.querySelectorAll("form")) detailBaselines.set(form, formSnapshot(form));
}
function mayReplaceDetail(except = null) {
  if (writing || loggingOut) return false;
  const dirty = [...details.querySelectorAll("form")].some(form =>
    form !== except && detailBaselines.has(form) && detailBaselines.get(form) !== formSnapshot(form));
  return !dirty || window.confirm("Scartare le modifiche non salvate nella scheda?");
}

async function api(path, options) {
  const response = await fetch(path, { ...options, credentials: "same-origin",
    cache: "no-store", headers: { Accept: "application/json", ...(options?.headers || {}) } });
  if (!response.ok) {
    if (response.status === 403) throw new Error("access_denied");
    if (response.status === 409) throw new Error("conflict");
    if (response.status === 400) throw new Error("invalid_request");
    throw new Error("server_unavailable");
  }
  return response.json();
}

function label(record, type) {
  if (type === "taxa") return record.name || record.scientific_name || record.id;
  if (type === "seed-lots") return record.label || record.id;
  return record.display_label || record.taxon_name || record.code || record.id;
}

async function showDetail(id, type) {
  if (!mayReplaceDetail()) return;
  clearDetails();
  const stamp = detailRevision;
  try {
    const data = await api("/api/v1/admin/" + type + "/" + encodeURIComponent(id));
    if (stamp !== detailRevision) return;
    $("admin-detail-title").textContent = label(data, type);
    for (const [key, value] of Object.entries(data)) {
      if (value === null || value === "" || key === "id") continue;
      const dt = document.createElement("dt"), dd = document.createElement("dd");
      dt.textContent = key.replaceAll("_", " ");
      dd.textContent = String(value);
      detailFields.append(dt, dd);
    }
    renderEditForms(data, type);
    if (type === "specimens") renderJournal(data);
    trackDetailForms();
    details.hidden = false;
    details.scrollIntoView({ block: "nearest", behavior: "auto" });
  } catch {
    if (stamp === detailRevision) message("Impossibile caricare il dettaglio. Riprova.");
  }
}

async function loadPage() {
  if (busy) return;
  busy = true;
  more.disabled = true;
  const stamp = generation;
  const type = selected;
  message("Caricamento…");
  try {
    const params = new URLSearchParams({ limit: "20" });
    if (cursor) params.set("cursor", cursor);
    const data = await api("/api/v1/admin/" + type + "?" + params);
    if (stamp !== generation) return;
    if (!Array.isArray(data.items) ||
        !(data.nextCursor === null || typeof data.nextCursor === "string") ||
        data.items.some(item => !item || typeof item.id !== "string") ||
        (data.nextCursor && (data.nextCursor === cursor || seenCursors.has(data.nextCursor)))) {
      throw new Error("invalid_response");
    }
    for (const item of data.items) {
      if (seenIds.has(item.id)) continue;
      seenIds.add(item.id);
      const li = document.createElement("li"), button = document.createElement("button");
      button.type = "button";
      button.className = "admin-row";
      button.textContent = label(item, type);
      button.addEventListener("click", () => showDetail(item.id, type));
      li.append(button);
      list.append(li);
    }
    if (cursor) seenCursors.add(cursor);
    cursor = data.nextCursor;
    more.textContent = "Carica altre";
    more.hidden = !cursor;
    message(list.children.length ? "Risultati: " + list.children.length : "Nessun elemento registrato.");
  } catch (error) {
    if (stamp === generation) {
      message(error.message === "access_denied" ? "Sessione scaduta. Ricarica per accedere." :
        "Il database non è disponibile. Riprova.");
      more.textContent = "Riprova";
      more.hidden = false;
    }
  } finally {
    if (stamp === generation) {
      busy = false;
      more.disabled = false;
    }
  }
}

function selectType(type, preserveDetail = false) {
  if (!preserveDetail && !mayReplaceDetail()) return;
  generation++;
  busy = false;
  selected = type;
  cursor = null;
  seenIds.clear();
  seenCursors.clear();
  list.replaceChildren();
  if (!preserveDetail) clearDetails();
  for (const [id, value] of [["show-specimens","specimens"], ["show-taxa","taxa"], ["show-lots","seed-lots"]]) {
    const active = value === type;
    const button = $(id);
    button.setAttribute("aria-pressed", String(active));
    button.classList.toggle("button-primary", active);
    button.classList.toggle("button-secondary", !active);
  }
  $("admin-list-title").textContent = type === "taxa" ? "Specie e cultivar" :
    type === "seed-lots" ? "Lotti di semina" : "Le mie piante";
  more.hidden = true;
  loadPage();
}

$("show-specimens").addEventListener("click", () => selectType("specimens"));
$("show-taxa").addEventListener("click", () => selectType("taxa"));
$("show-lots").addEventListener("click", () => selectType("seed-lots"));
$("close-detail").addEventListener("click", () => { if (mayReplaceDetail()) clearDetails(); });
more.addEventListener("click", loadPage);
$("logout").addEventListener("click", async () => {
  if (writing || loggingOut) return;
  if (!window.confirm("Vuoi uscire dal gestionale? Le modifiche non salvate andranno perse.")) return;
  loggingOut = true;
  $("logout").disabled = true;
  try {
    const data = await api("/api/auth/logout", { method: "POST" });
    if (!data.logoutUrl || !data.logoutUrl.startsWith("https://")) throw new Error("invalid_logout");
    window.location.assign(data.logoutUrl);
  } catch {
    loggingOut = false;
    $("logout").disabled = false;
    status.textContent = "Non è stato possibile disconnettersi. Riprova.";
  }
});

(async () => {
  try {
    await api("/api/v1/admin/session");
    owner.hidden = false;
    status.textContent = "Accesso verificato.";
    selectType("specimens");
    refreshTaxa();
  } catch (error) {
    guest.hidden = false;
    status.textContent = error.message === "access_denied" ?
      "Accedi per gestire le tue piante." : "Servizio di accesso non disponibile.";
  }
})();


const formTaxon = $("taxon-create"), formCultivar = $("cultivar-create");
const formSpecimen = $("specimen-create"), writeStatus = $("admin-write-status");
let taxaRevision = 0;
let cultivarRevision = 0;

function writeMessage(value) { writeStatus.textContent = value; }
function lockWrite(form) {
  writing = true;
  const selectors = details.contains(form) ? "form input, form select, form textarea, form button" : "input, select, textarea, button";
  const controls = new Set([
    ...(details.contains(form) ? details : form).querySelectorAll(selectors),
    ...owner.querySelectorAll('button[type="submit"], .admin-actions button, #close-detail, .admin-row, #load-more')
  ]);
  const enabled = [...controls].filter(control => !control.disabled);
  for (const control of enabled) control.disabled = true;
  return () => {
    writing = false;
    for (const control of enabled) control.disabled = false;
    syncAssociationControls();
  };
}
let cultivarPending = false, lotPending = false;
function syncAssociationControls() {
  const locked = writing && $("new-specimen-taxon").disabled;
  $("new-specimen-cultivar").disabled = locked || cultivarPending;
  $("new-specimen-lot").disabled = locked || lotPending;
}
function writeError(error) {
  if (error.message === "conflict") return "Conflitto: il record è stato modificato o è già presente. Ricarica e verifica prima di riprovare.";
  if (error.message === "invalid_request") return "Controlla i campi e le associazioni inserite.";
  if (error.message === "access_denied") return "Sessione scaduta. Ricarica e accedi nuovamente.";
  return "Salvataggio non riuscito. I campi compilati sono stati conservati.";
}
function choices(select, items, empty) {
  const prior = select.value;
  select.replaceChildren();
  const first = document.createElement("option");
  first.value = "";
  first.textContent = empty;
  select.append(first);
  for (const data of items) {
    const option = document.createElement("option");
    option.value = data.id;
    option.textContent = data.name;
    select.append(option);
  }
  if (items.some(item => item.id === prior)) select.value = prior;
}
async function refreshTaxa() {
  const stamp = ++taxaRevision;
  const records = [];
  let next = null;
  const seen = new Set();
  try {
    do {
      const params = new URLSearchParams({ limit: "40" });
      if (next) params.set("cursor", next);
      const data = await api("/api/v1/admin/taxa?" + params);
      if (!Array.isArray(data.items)) throw new Error("invalid_response");
      records.push(...data.items);
      next = data.nextCursor;
      if (next && seen.has(next)) throw new Error("invalid_cursor");
      if (next) seen.add(next);
    } while (next && records.length < 800);
    if (stamp !== taxaRevision) return;
    if (next) throw new Error("too_many_taxa");
    const values = records.map(item => ({ id: item.id, name: item.name }));
    choices($("new-cultivar-taxon"), values, "Seleziona specie");
    choices($("new-specimen-taxon"), values, "Seleziona specie");
    choices($("new-lot-taxon"), values, "Seleziona specie");
    refreshCultivars();
    refreshLots();
  } catch {
    if (stamp === taxaRevision) writeMessage("Impossibile caricare le specie. Le informazioni già inserite sono state conservate.");
  }
}
async function refreshCultivars() {
  const taxonId = $("new-specimen-taxon").value;
  const stamp = ++cultivarRevision;
  const select = $("new-specimen-cultivar");
  cultivarPending = Boolean(taxonId);
  syncAssociationControls();
  if (!taxonId) {
    choices(select, [], "Non specificata / pianta da seme");
    return;
  }
  try {
    const data = await api("/api/v1/admin/cultivars?taxon_id=" + encodeURIComponent(taxonId));
    if (stamp !== cultivarRevision || taxonId !== $("new-specimen-taxon").value) return;
    choices(select, data.items, "Non specificata / pianta da seme");
  } catch {
    if (stamp === cultivarRevision) writeMessage("Cultivar non disponibili. Controlla la connessione.");
  } finally {
    if (stamp === cultivarRevision) {
      cultivarPending = false;
      syncAssociationControls();
    }
  }
}
$("new-specimen-taxon").addEventListener("change", () => {
  choices($("new-specimen-cultivar"), [], "Non specificata / pianta da seme");
  choices($("new-specimen-lot"), [], "Nessun lotto associato");
  refreshCultivars();
  refreshLots();
});

async function sendWrite(form, path, body, method = "POST") {
  if (writing || loggingOut) return null;
  const unlock = lockWrite(form);
  writeMessage("Salvataggio…");
  try {
    const saved = await api(path, { method, headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body) });
    writeMessage("Salvato correttamente.");
    return saved;
  } catch (error) {
    writeMessage(writeError(error));
    return null;
  } finally {
    unlock();
  }
}
formTaxon.addEventListener("submit", async event => {
  event.preventDefault();
  const data = new FormData(formTaxon);
  const saved = await sendWrite(formTaxon, "/api/v1/admin/taxa", {
    name: String(data.get("name")).trim(),
    scientific_name: String(data.get("scientific_name")).trim() || null,
    category: String(data.get("category")).trim() || null
  });
  if (!saved) return;
  formTaxon.reset();
  await refreshTaxa();
  if (selected === "taxa") selectType("taxa", true);
});
formCultivar.addEventListener("submit", async event => {
  event.preventDefault();
  const data = new FormData(formCultivar);
  const saved = await sendWrite(formCultivar, "/api/v1/admin/cultivars", {
    taxon_id: String(data.get("taxon_id")), name: String(data.get("name")).trim()
  });
  if (!saved) return;
  formCultivar.elements.namedItem("name").value = "";
  await refreshCultivars();
});
formSpecimen.addEventListener("submit", async event => {
  event.preventDefault();
  if ($("new-specimen-cultivar").disabled || $("new-specimen-lot").disabled) {
    writeMessage("Attendi il caricamento delle associazioni della specie.");
    return;
  }
  const data = new FormData(formSpecimen);
  const saved = await sendWrite(formSpecimen, "/api/v1/admin/specimens", {
    taxon_id: String(data.get("taxon_id")),
    cultivar_id: String(data.get("cultivar_id")) || null,
    seed_lot_id: String(data.get("seed_lot_id")) || null,
    display_label: String(data.get("display_label")).trim() || null,
    private_location: String(data.get("private_location")).trim() || null,
    internal_notes: String(data.get("internal_notes")).trim() || null
  });
  if (!saved) return;
  formSpecimen.elements.namedItem("display_label").value = "";
  formSpecimen.elements.namedItem("private_location").value = "";
  formSpecimen.elements.namedItem("internal_notes").value = "";
  if (selected === "specimens") selectType("specimens", true);
});

function field(form, key, value, labelText, multiline = false) {
  const lbl = document.createElement("label");
  lbl.textContent = labelText;
  const control = document.createElement(multiline ? "textarea" : "input");
  control.name = key;
  control.id = "edit-" + key;
  const maxLengths={name:120,kind:100,label:120,source_details:2000,
    source_cultivar_label:200,private_notes:10000,internal_notes:10000,
    display_label:180,private_location:500,note:10000,scientific_name:180,
    category:120,description:3000,light:300,water:300,pollination:1000,
    life_stage:80,image_url:2048,summary:2500,photo_url:2048};
  if(maxLengths[key])control.maxLength=maxLengths[key];
  if(["name","label","kind","event_on"].includes(key))control.required=true;
  lbl.htmlFor = control.id;
  if (multiline) control.rows = 3;
  if (key === "sown_on") control.type = "date";
  if (key === "cold_min_c") { control.type = "number"; control.step = "any"; control.min = "-90"; control.max = "70"; }
  if (key === "image_url" || key === "photo_url") control.type = "url";
  control.value = value === null || value === undefined ? "" : String(value);
  form.append(lbl, control);
}
function formAction(form, text) {
  const btn = document.createElement("button");
  btn.type = "submit";
  btn.className = "button button-primary";
  btn.textContent = text;
  form.append(btn);
}
function renderEditForms(data, type) {
  if (!Number.isSafeInteger(data.version)) return;
  const root = $("admin-detail");
  for (const old of root.querySelectorAll(".admin-edit-form")) old.remove();
  const form = document.createElement("form");
  form.className = "admin-form admin-edit-form";
  form.noValidate = false;
  const title = document.createElement("h3");
  title.textContent = "Modifica scheda";
  form.append(title);
  const config = type === "seed-lots" ? [
    ["label","Nome lotto"],["source_details","Provenienza privata",true],
    ["source_cultivar_label","Cultivar del frutto sorgente"],["private_notes","Note private",true],
    ["sown_on","Data semina"]
  ] : type === "taxa" ? [
    ["name","Nome comune"], ["scientific_name","Nome scientifico"],
    ["category","Categoria"], ["description","Descrizione",true],
    ["light","Esposizione"], ["water","Acqua"],
    ["pollination","Impollinazione",true], ["cold_min_c","Minima documentata (°C)"]
  ] : [
    ["display_label","Etichetta"],["life_stage","Stato della pianta"],
    ["private_location","Posizione privata"],["internal_notes","Note interne",true],
    ["sown_on","Data semina"],["image_url","Foto HTTPS"]
  ];
  for (const [key,labelText,multi] of config) field(form,key,data[key],labelText,multi);
  formAction(form,"Salva modifiche");
  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (!mayReplaceDetail(form)) return;
    const fields = Object.fromEntries(new FormData(form));
    for (const [key,value] of Object.entries(fields)) {
      if (key === "cold_min_c") fields[key] = value === "" ? null : Number(value);
      else fields[key] = String(value).trim() || null;
    }
    const saved = await sendWrite(form, "/api/v1/admin/" + type + "/" + data.id,
      { version:data.version, ...fields }, "PATCH");
    if (!saved) return;
    clearDetails();
    selectType(type, true);
  });
  root.append(form);

  if (type !== "specimens") return;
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
      const unlock = lockWrite(publicationForm);
      try {
        const response = await api("/api/v1/admin/specimens/" + data.id + "/publication",
          {method:"DELETE",headers:{"Content-Type":"application/json"},
            body:JSON.stringify({version:data.version})});
        if (response.published !== false) throw new Error("unexpected_response");
        writeMessage("Pianta ritirata dal catalogo.");
        clearDetails();
        selectType("specimens", true);
      } catch(error) {
        writeMessage(writeError(error));
      } finally {
        unlock();
      }
    });
    publicationForm.append(remove);
  }
  root.append(publicationForm);
}


let lotRevision = 0;
async function refreshLots() {
  const taxonId = $("new-specimen-taxon").value;
  const stamp = ++lotRevision;
  const select = $("new-specimen-lot");
  lotPending = Boolean(taxonId);
  syncAssociationControls();
  if (!taxonId) {
    choices(select, [], "Nessun lotto associato");
    return;
  }
  try {
    const records = [];
    const seen = new Set();
    let cursor = null;
    do {
      const params = new URLSearchParams({limit:"40",taxon_id:taxonId});
      if(cursor)params.set("cursor",cursor);
      const data=await api("/api/v1/admin/seed-lots?"+params);
      if(!Array.isArray(data.items))throw new Error("invalid_response");
      records.push(...data.items);
      cursor=data.nextCursor;
      if(cursor && seen.has(cursor))throw new Error("invalid_cursor");
      if(cursor)seen.add(cursor);
      if(records.length>=800 && cursor)throw new Error("too_many_lots");
    }while(cursor);
    if (stamp !== lotRevision || taxonId !== $("new-specimen-taxon").value) return;
    choices(select,records.map(item=>({id:item.id,name:item.label})),"Nessun lotto associato");
  } catch {
    if (stamp === lotRevision) {
      writeMessage("Impossibile verificare i lotti. Controlla la connessione.");
    }
  } finally {
    if (stamp === lotRevision) {
      lotPending = false;
      syncAssociationControls();
    }
  }
}
$("lot-create").addEventListener("submit", async event => {
  event.preventDefault();
  const form = $("lot-create"), data = new FormData(form);
  const saved = await sendWrite(form, "/api/v1/admin/seed-lots", {
    taxon_id: String(data.get("taxon_id")),
    label: String(data.get("label")).trim(),
    sown_on: String(data.get("sown_on")) || null,
    source_details: String(data.get("source_details")).trim() || null,
    source_cultivar_label: String(data.get("source_cultivar_label")).trim() || null,
    private_notes: String(data.get("private_notes")).trim() || null
  });
  if (!saved) return;
  for(const key of ["label","sown_on","source_details","source_cultivar_label","private_notes"])
    form.elements.namedItem(key).value="";
  await refreshLots();
  if(selected==="seed-lots")selectType("seed-lots", true);
});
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
  section.append(title);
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
  journalMore.addEventListener("click",loadJournal);
  section.insertBefore(journalMore,form);
  let cursor=null, journalRevision=0;
  const seen=new Set();
  const seenItems=new Set();
  async function loadJournal(){
    const stamp=++journalRevision;
    journalMore.disabled=true;
    const params=new URLSearchParams({limit:"20"});
    if(cursor)params.set("cursor",cursor);
    try{
      const result=await api("/api/v1/admin/specimens/"+specimen.id+"/journal?"+params);
      if(stamp!==journalRevision || !section.isConnected)return;
      if(!Array.isArray(result.items) || !(result.nextCursor===null || typeof result.nextCursor==="string") ||
        result.items.some(item=>!item || typeof item.id!=="string") ||
        (result.nextCursor && seen.has(result.nextCursor)))throw new Error("invalid_response");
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
    list.replaceChildren();
    cursor=null;
    seen.clear();
    seenItems.clear();
    journalMore.hidden=true;
    await loadJournal();
  });
  loadJournal();
}
