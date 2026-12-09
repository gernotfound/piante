"use strict";

const $ = id => document.getElementById(id);
const status = $("auth-status"), guest = $("admin-guest"), owner = $("admin-owner");
const list = $("admin-list"), listStatus = $("admin-list-status");
const details = $("admin-detail"), detailFields = $("admin-detail-fields");
const more = $("load-more");
let selected = "specimens", cursor = null, busy = false, generation = 0;
let detailRevision = 0, writing = false, loggingOut = false;
const detailBaselines = new WeakMap();
const pendingCreateIds = new WeakMap();
const CREATE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const PENDING_CREATE_PREFIX = "piantee:pending-create:v1:";
function rememberedCreateId(path) {
  try {
    const id = sessionStorage.getItem(PENDING_CREATE_PREFIX + path);
    return id && CREATE_UUID.test(id) ? id : null;
  } catch { return null; }
}
function rememberCreateId(path, id) {
  // Persist only the tab-scoped operation ID, never the draft's private fields.
  try { sessionStorage.setItem(PENDING_CREATE_PREFIX + path, id); } catch { /* Storage may be disabled. */ }
}
function forgetCreateId(path) {
  try { sessionStorage.removeItem(PENDING_CREATE_PREFIX + path); } catch { /* Best effort. */ }
}
const seenIds = new Set(), seenCursors = new Set();
let panel = "inventory", inventoryRows = [];
let dashboardRevision = 0;
const filterDrafts = new Map();

function activate(button, active) {
  button.setAttribute("aria-pressed", String(active));
  button.classList.toggle("button-primary", active);
  button.classList.toggle("button-secondary", !active);
}
function showPanel(next, focus = true) {
  if (writing || loggingOut || next === panel) return;
  if (panel === "inventory" && !mayReplaceDetail()) return;
  if (panel === "inventory") clearDetails();
  panel = next;
  for (const name of ["dashboard","inventory","create"]) {
    $(name+"-panel").hidden = name !== next;
    activate($("show-"+name), name === next);
  }
  if (next === "dashboard") loadDashboard();
  if (next === "create") refreshTaxa();
  if (focus) $(next === "inventory" ? "admin-list-title" : next === "create" ? "admin-create-title" : "dashboard-title").focus();
}
function chooseCreate(id) {
  if (writing || loggingOut) return;
  for (const button of owner.querySelectorAll("[data-create]")) {
    const active = button.dataset.create === id;
    activate(button, active);
    $(button.dataset.create).hidden = !active;
  }
}
$("show-dashboard").addEventListener("click", () => showPanel("dashboard"));
$("show-inventory").addEventListener("click", () => showPanel("inventory"));
$("show-create").addEventListener("click", () => showPanel("create"));
for (const button of owner.querySelectorAll("[data-create]")) button.addEventListener("click", () => chooseCreate(button.dataset.create));
$("dashboard-retry").addEventListener("click", loadDashboard);

async function loadDashboard() {
  const stamp = ++dashboardRevision;
  const status = $("dashboard-status");
  const retry = $("dashboard-retry");
  const metrics = ["metric-plants","metric-public","metric-private"].map($);
  for (const el of metrics) el.textContent = "—";
  status.textContent = "Lettura inventario…";
  retry.hidden = true;
  const ids = new Set(), cursors = new Set();
  let next = null, published = 0;
  try {
    do {
      const params = new URLSearchParams({limit:"40"});
      if(next) params.set("cursor",next);
      const data = await api("/api/v1/admin/specimens?"+params);
      if(stamp !== dashboardRevision || panel !== "dashboard") return;
      if(!Array.isArray(data.items) || !(data.nextCursor === null || typeof data.nextCursor === "string") ||
        data.items.some(item=>!item || typeof item.id!=="string" || !Object.hasOwn(item,"published_at"))) throw new Error("invalid_response");
      for(const row of data.items) {
        if(ids.has(row.id)) continue;
        ids.add(row.id);
        if(row.published_at !== null) published++;
      }
      next=data.nextCursor;
      if(next && cursors.has(next)) throw new Error("invalid_cursor");
      if(next) cursors.add(next);
    } while(next && ids.size < 800 && cursors.size < 20);
    const suffix=next ? "+" : "";
    metrics[0].textContent=ids.size+suffix;
    metrics[1].textContent=published+suffix;
    metrics[2].textContent=(ids.size-published)+suffix;
    status.textContent=next ? "Riepilogo parziale: limite di lettura raggiunto." : "Riepilogo dell'inventario al momento della lettura.";
  }catch{
    if(stamp !== dashboardRevision || panel !== "dashboard")return;
    status.textContent="Riepilogo non disponibile.";
    retry.hidden=false;
  }
}
function filterValues() {
  return {query:$("inventory-query").value, sort:$("inventory-sort").value, publication:$("inventory-publication").value};
}
function syncInventoryFilters() {
  const f=filterDrafts.get(selected)||{query:"",sort:"recent",publication:""};
  $("inventory-query").value=f.query;
  $("inventory-sort").value=f.sort;
  $("inventory-publication").value=f.publication;
  $("inventory-publication").hidden=selected!=="specimens";
  $("inventory-publication-label").hidden=selected!=="specimens";
}
function renderInventory() {
  const f=filterValues();
  const q=f.query.trim().toLocaleLowerCase("it");
  let rows=inventoryRows.filter(row=>{
    const searchable=[label(row,selected),row.code,row.code?"#"+row.code:"",row.taxon_name,row.cultivar_name,row.scientific_name,row.category].filter(Boolean).join(" ").toLocaleLowerCase("it");
    return searchable.includes(q) && (!f.publication || selected!=="specimens" ||
      (Object.hasOwn(row,"published_at") && (f.publication==="public" ? Boolean(row.published_at) : row.published_at===null)));
  });
  if(f.sort==="name")rows=rows.slice().sort((a,b)=>label(a,selected).localeCompare(label(b,selected),"it"));
  const type=selected;
  const nodes=rows.map(item=>{
    const li=document.createElement("li"), button=document.createElement("button");
    button.type="button";button.className="admin-row";
    const title=document.createElement("strong");
    title.textContent=label(item,type);
    button.append(title);
    button.setAttribute("aria-label",label(item,type));
    const meta=[item.code?"#"+item.code:"",item.taxon_name!==title.textContent?item.taxon_name:"",item.cultivar_name,item.scientific_name,item.category,
      type==="specimens" && Object.hasOwn(item,"published_at")?(item.published_at?"Pubblicata":"Privata"):""].filter(Boolean);
    if(meta.length){const sub=document.createElement("span");sub.className="admin-row-meta";sub.textContent=meta.join(" · ");button.append(sub);}
    button.addEventListener("click",()=>showDetail(item.id,type));
    li.append(button);return li;
  });
  list.replaceChildren(...nodes);
  $("inventory-filter-status").textContent=rows.length+" di "+inventoryRows.length+" risultati caricati"+(cursor?" · altre pagine disponibili":"")+".";
}
for(const id of ["inventory-query","inventory-sort","inventory-publication"]){
  $(id).addEventListener(id==="inventory-query"?"input":"change",()=>{filterDrafts.set(selected,filterValues());renderInventory();});
}
const fieldNames = {
 code:"Codice identificativo", name:"Nome comune", scientific_name:"Nome scientifico",
 kind:"Tipo botanico", category:"Categoria", description:"Descrizione", growth_habit:"Portamento",
 light:"Esposizione", water:"Irrigazione", pollination:"Impollinazione", cold_min_c:"Temperatura minima (°C)",
 cold_notes:"Note sulla resistenza al freddo", cold_source_url:"Fonte della temperatura",
 taxon_name:"Specie", cultivar_name:"Cultivar", display_label:"Etichetta", life_stage:"Stato della pianta",
 propagation_method:"Metodo di propagazione", source_details:"Provenienza", private_location:"Posizione privata",
 internal_notes:"Note interne", image_url:"Foto", sown_on:"Data semina", created_at:"Creata il",
 updated_at:"Ultimo aggiornamento", published_at:"Pubblicata il", publication_summary:"Descrizione pubblica",
 publication_photo_url:"Foto pubblica", seed_lot_label:"Lotto di semina", label:"Nome lotto",
 source_cultivar_label:"Cultivar del frutto sorgente", private_notes:"Note private", fruit_notes:"Caratteristiche del frutto"
};
function fieldDisplay(key,value){
  if(key==="kind")return ({unverified:"Non verificato",species:"Specie",hybrid:"Ibrido"})[value]||String(value);
  if(key==="code")return "#"+value;
  if(key.endsWith("_at") && typeof value==="string"){
    const date=new Date(value);
    if(Number.isFinite(date.getTime()))return date.toLocaleString("it-IT");
  }
  return String(value);
}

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
      if (value === null || value === "" || !Object.hasOwn(fieldNames,key)) continue;
      const dt = document.createElement("dt"), dd = document.createElement("dd");
      dt.textContent = fieldNames[key];
      dd.textContent = fieldDisplay(key,value);
      detailFields.append(dt, dd);
    }
    renderEditForms(data, type);
    if (type === "specimens") renderJournal(data);
    if (type === "taxa") renderTaxonCultivars(data);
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
      inventoryRows.push(item);
    }
    if (cursor) seenCursors.add(cursor);
    cursor = data.nextCursor;
    more.textContent = "Carica altre";
    more.hidden = !cursor;
    renderInventory();
    message(inventoryRows.length ? "" : "Nessun elemento registrato.");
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
  inventoryRows = [];
  syncInventoryFilters();
  $("inventory-filter-status").textContent = "";
  seenIds.clear();
  seenCursors.clear();
  list.replaceChildren();
  if (!preserveDetail) clearDetails();
  for (const [id, value] of [["show-specimens","specimens"], ["show-taxa","taxa"], ["show-lots","seed-lots"]]) {
    const active = value === type;
    const button = $(id);
    activate(button, active);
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
    syncAssociationControls();
    status.textContent = "Non è stato possibile disconnettersi. Riprova.";
  }
});

(async () => {
  try {
    await api("/api/v1/admin/session");
    owner.hidden = false;
    status.textContent = "Accesso verificato.";
    selectType("specimens");
  } catch (error) {
    guest.hidden = false;
    status.textContent = error.message === "access_denied" ?
      "Accedi per gestire le tue piante." : "Servizio di accesso non disponibile.";
  }
})();


const formTaxon = $("taxon-create"), formCultivar = $("cultivar-create");
const formSpecimen = $("specimen-create"), writeStatus = $("admin-write-status");
const resetPendingCreate = document.createElement("button");
resetPendingCreate.type = "button";
resetPendingCreate.className = "button button-secondary";
resetPendingCreate.textContent = "Nuova creazione dopo verifica";
resetPendingCreate.hidden = true;
writeStatus.insertAdjacentElement("afterend", resetPendingCreate);
let pendingCreateReset = null;
resetPendingCreate.addEventListener("click", () => {
  if (writing || loggingOut || !pendingCreateReset) return;
  if (!window.confirm("Controlla prima nell'inventario o nel diario che il salvataggio precedente non sia già avvenuto. Avviare una nuova creazione potrebbe duplicare i dati. Hai completato la verifica?")) return;
  const {form, path} = pendingCreateReset;
  pendingCreateIds.delete(form);
  forgetCreateId(path);
  pendingCreateReset = null;
  resetPendingCreate.hidden = true;
  writeMessage("Identificativo precedente scartato. Procedi soltanto dopo aver verificato i dati registrati.");
});
let taxaRevision = 0;
let cultivarRevision = 0;

function writeMessage(value) { writeStatus.textContent = value; }
function lockWrite(form) {
  writing = true;
  const selectors = details.contains(form) ? "form input, form select, form textarea, form button" : "input, select, textarea, button";
  const controls = new Set([
    ...(details.contains(form) ? details : form).querySelectorAll(selectors),
    ...owner.querySelectorAll('button[type="submit"], .admin-navigation button, .admin-tabs button, #close-detail, .admin-row, #load-more')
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
let cultivarReady = false, lotReady = false;
const RECORD_ID = /^[A-Za-z0-9_-]{1,96}$/;
function syncAssociationControls() {
  const hasTaxon = Boolean($("new-specimen-taxon").value);
  const locked = writing && $("new-specimen-taxon").disabled;
  const pending = cultivarPending || lotPending;
  const ready = hasTaxon && cultivarReady && lotReady;
  $("new-specimen-cultivar").disabled = locked || !cultivarReady;
  $("new-specimen-lot").disabled = locked || !lotReady;
  $("specimen-save").disabled = writing || loggingOut || !ready;
  const retry = $("specimen-associations-retry");
  retry.hidden = !hasTaxon || pending || ready;
  retry.disabled = writing || loggingOut;
  $("specimen-association-status").textContent = !hasTaxon || ready ? "" :
    pending ? "Caricamento delle cultivar e dei lotti…" :
    "Impossibile verificare tutte le associazioni. Riprova prima di salvare.";
}
function writeError(error) {
  if (error.message === "conflict") return "Conflitto: il record è stato modificato o è già presente. Ricarica e verifica prima di riprovare.";
  if (error.message === "invalid_request") return "Controlla i campi e le associazioni inserite.";
  if (error.message === "access_denied") return "Sessione scaduta. Ricarica e accedi nuovamente.";
  // A lost response or a D1 failure after commit is not evidence that no write occurred.
  return "Esito del salvataggio non confermato. I campi compilati sono stati conservati. Controlla l’inventario o il diario prima di riprovare.";
}
function choiceRows(items, labelKey, taxonId = null) {
  if (!Array.isArray(items) || items.some(item => !item ||
      typeof item.id !== "string" || !RECORD_ID.test(item.id) ||
      typeof item[labelKey] !== "string" || !item[labelKey].trim() ||
      (taxonId !== null && item.taxon_id !== taxonId))) throw new Error("invalid_response");
  return items.map(item => ({id:item.id,name:item[labelKey]}));
}
function validPage(data) {
  return data && Array.isArray(data.items) && data.items.length <= 40 &&
    (data.nextCursor === null || (typeof data.nextCursor === "string" && Boolean(data.nextCursor)));
}
function choices(select, items, empty) {
  const prior = select.value;
  select.replaceChildren();
  const first = document.createElement("option");
  first.value = "";
  first.textContent = empty;
  select.append(first);
  const seen = new Set();
  for (const data of items) {
    if (seen.has(data.id)) continue;
    seen.add(data.id);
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
      if (stamp !== taxaRevision) return;
      if (!validPage(data)) throw new Error("invalid_response");
      records.push(...choiceRows(data.items, "name"));
      next = data.nextCursor;
      if (next && seen.has(next)) throw new Error("invalid_cursor");
      if (next) seen.add(next);
    } while (next && records.length < 800 && seen.size < 20);
    if (stamp !== taxaRevision) return;
    if (next) throw new Error("too_many_taxa");
    choices($("new-cultivar-taxon"), records, "Seleziona specie");
    choices($("new-specimen-taxon"), records, "Seleziona specie");
    choices($("new-lot-taxon"), records, "Seleziona specie");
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
  cultivarReady = false;
  cultivarPending = Boolean(taxonId);
  syncAssociationControls();
  if (!taxonId) {
    choices(select, [], "Cultivar non specificata");
    return;
  }
  try {
    const data = await api("/api/v1/admin/cultivars?taxon_id=" + encodeURIComponent(taxonId));
    if (stamp !== cultivarRevision || taxonId !== $("new-specimen-taxon").value) return;
    choices(select, choiceRows(data?.items, "name", taxonId), "Cultivar non specificata");
    cultivarReady = true;
  } catch {
    // Keep the previous selection, but do not mistake a failed read for an empty list.
  } finally {
    if (stamp === cultivarRevision) {
      cultivarPending = false;
      syncAssociationControls();
    }
  }
}
$("new-specimen-taxon").addEventListener("change", () => {
  choices($("new-specimen-cultivar"), [], "Cultivar non specificata");
  choices($("new-specimen-lot"), [], "Nessun lotto associato");
  refreshCultivars();
  refreshLots();
});
$("specimen-associations-retry").addEventListener("click", () => {
  if (writing || loggingOut || cultivarPending || lotPending) return;
  refreshCultivars();
  refreshLots();
});

function validWriteReceipt(path, method, body, saved) {
  if (!saved || typeof saved.id !== "string" || !RECORD_ID.test(saved.id)) return false;
  const [table,id,operation] = path.slice("/api/v1/admin/".length).split("/");
  if (method === "POST") {
    if (saved.id !== body.id) return false;
    if (table === "specimens" && operation === "journal") {
      return saved.specimen_id === id && saved.origin === "manual" &&
        saved.kind === body.kind && saved.event_on === body.event_on;
    }
    return !id && ["taxa","cultivars","seed-lots","specimens"].includes(table) &&
      saved.version === 1 && (table !== "specimens" ||
        (typeof saved.code === "string" && /^[A-HJ-NP-Z2-9]{6}$/.test(saved.code)));
  }
  if (saved.id !== id || !Number.isSafeInteger(saved.version) || saved.version !== body.version + 1) return false;
  if (method === "PATCH") return !operation;
  return table === "specimens" && operation === "publication" &&
    (method === "PUT" || method === "DELETE") && saved.published === (method === "PUT");
}
async function sendWrite(form, path, body, method = "POST") {
  if (writing || loggingOut) return null;
  const unlock = lockWrite(form);
  writeMessage("Salvataggio…");
  pendingCreateReset = null;
  resetPendingCreate.hidden = true;
  try {
    // Reuse the same ID until the server confirms the create, even after errors.
    // A changed draft must not silently become a second record after a lost ACK.
    let payload = body;
    if (method === "POST") {
      const remembered = rememberedCreateId(path);
      if (remembered && !pendingCreateIds.get(form) &&
          !window.confirm("Questa scheda conserva l'identificativo di una creazione precedente non confermata. Hai verificato inventario o diario e vuoi riprovare ESATTAMENTE quella creazione? Se vuoi iniziarne una nuova, annulla e usa «Nuova creazione dopo verifica».")) {
        // A new record with identical input could otherwise receive the old 201 receipt.
        pendingCreateReset = {form, path};
        resetPendingCreate.hidden = false;
        writeMessage("Invio annullato. Verifica prima inventario o diario: puoi riprovare la creazione precedente oppure avviarne una nuova dopo la verifica.");
        return null;
      }
      let id = pendingCreateIds.get(form) || remembered;
      if (!id) id = crypto.randomUUID();
      pendingCreateIds.set(form, id);
      rememberCreateId(path, id);
      payload = {...body, id};
    }
    const saved = await api(path, { method, headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload) });
    if (!validWriteReceipt(path, method, payload, saved)) throw new Error("invalid_receipt");
    if (method === "POST") {
      pendingCreateIds.delete(form);
      forgetCreateId(path);
    }
    writeMessage("Salvato correttamente.");
    return saved;
  } catch (error) {
    writeMessage(writeError(error));
    if (method === "POST" && error.message === "conflict") {
      // Only a deliberate action may replace the ID of an ambiguous creation.
      pendingCreateReset = {form, path};
      resetPendingCreate.hidden = false;
    }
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
    kind: String(data.get("kind")),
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
  if (writing || loggingOut || !$("new-specimen-taxon").value || !cultivarReady || !lotReady) {
    writeMessage("Verifica le associazioni della specie prima di salvare.");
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
  selectType("specimens", true);
  showPanel("inventory");
});

function field(form, key, value, labelText, multiline = false) {
  const lbl = document.createElement("label");
  lbl.textContent = labelText;
  const control = document.createElement(key === "kind" && form.dataset.editType === "taxa" ? "select" : multiline ? "textarea" : "input");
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
    life_stage:80,image_url:2048,summary:2500,photo_url:2048};
  if(maxLengths[key])control.maxLength=key==="source_details" && form.dataset.editType==="specimens" ? 1500 : maxLengths[key];
  if(key==="kind" && form.dataset.editType!=="taxa")control.maxLength=100;
  if(["name","label","kind","event_on"].includes(key))control.required=true;
  lbl.htmlFor = control.id;
  if (multiline) control.rows = 3;
  if (key === "sown_on") control.type = "date";
  if (key === "cold_min_c") { control.type = "number"; control.step = "any"; control.min = "-90"; control.max = "70"; }
  if (key.endsWith("_url") || key === "image_url" || key === "photo_url") control.type = "url";
  control.value = value === null || value === undefined ? (key === "kind" && form.dataset.editType === "taxa" ? "unverified" : "") : String(value);
  if (key === "pollination") {
    const hint = document.createElement("small");
    hint.id = control.id + "-filter-hint";
    hint.className = "filter-hint";
    hint.textContent = "Solo 'Autofertile' o 'Impollinazione incrociata' sono filtrabili nel catalogo quando dichiarati esattamente; inseriscili soltanto se verificati. Altri testi rimangono descrittivi.";
    control.setAttribute("aria-describedby", hint.id);
    form.append(lbl, control, hint);
  } else form.append(lbl, control);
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
        formAction(form,"Salva cultivar esistente");
        form.addEventListener("submit",async event=>{
          event.preventDefault();
          if(writing || loggingOut)return;
          editsRevision++;
          const fields=Object.fromEntries(new FormData(form));
          const saved=await sendWrite(form,"/api/v1/admin/cultivars/"+encodeURIComponent(item.id),
            {version:item.version,name:String(fields.name).trim(),fruit_notes:String(fields.fruit_notes).trim()||null,
               pollination:String(fields.pollination).trim()||null,
               cold_min_c:fields.cold_min_c===""?null:Number(fields.cold_min_c),
               cold_notes:String(fields.cold_notes).trim()||null,
               cold_source_url:String(fields.cold_source_url).trim()||null},"PATCH");
          if(!saved)return;
          item.version=saved.version;
          heading.textContent=String(fields.name).trim();
          detailBaselines.set(form,formSnapshot(form));
        });
        detailBaselines.set(form,formSnapshot(form));
        return form;
      });
      // Do not discard other unsaved forms or an edit typed while the list was loading.
      if(writing || stamp!==editsRevision || [...forms.querySelectorAll("form")].some(form=>detailBaselines.get(form)!==formSnapshot(form))) {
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
    ["category","Categoria"], ["description","Descrizione",true],
    ["growth_habit","Portamento"], ["light","Esposizione"], ["water","Acqua"],
    ["pollination","Impollinazione",true], ["cold_min_c","Minima documentata (°C)"],
    ["cold_notes","Note sulla resistenza al freddo",true], ["cold_source_url","Fonte temperatura HTTPS"]
  ] : [
    ["display_label","Etichetta"],["life_stage","Stato della pianta"],
    ["propagation_method","Metodo di propagazione"],["source_details","Provenienza",true],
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
      const saved = await sendWrite(publicationForm, "/api/v1/admin/specimens/" + data.id + "/publication",
        {version:data.version}, "DELETE");
      if(!saved)return;
      writeMessage("Pianta ritirata dal catalogo.");
      clearDetails();
      selectType("specimens", true);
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
  lotReady = false;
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
      if(stamp !== lotRevision || taxonId !== $("new-specimen-taxon").value) return;
      if(!validPage(data))throw new Error("invalid_response");
      records.push(...choiceRows(data.items, "label", taxonId));
      cursor=data.nextCursor;
      if(cursor && seen.has(cursor))throw new Error("invalid_cursor");
      if(cursor)seen.add(cursor);
      if(cursor && (records.length>=800 || seen.size>=20))throw new Error("too_many_lots");
    }while(cursor);
    choices(select,records,"Nessun lotto associato");
    lotReady = true;
  } catch {
    // Preserve the draft; the retry control is shown only when current reads settle.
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
