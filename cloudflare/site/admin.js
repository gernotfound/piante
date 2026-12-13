import { bindBackup } from "./admin-backup.js";
import { renderPhotos } from "./admin-photos.js";
import { createAdminDetails } from "./admin-details.js";
import { createAdminEditor } from "./admin-editor.js";
import { renderMeasurements } from "./admin-measurements.js";
import { renderPlaceDetail, renderPlacementHistory, choices as loadPlaceChoices, fill as fillPlaceChoices } from "./admin-places.js";
import { renderCultivationEvents,renderBulkEvents } from "./admin-events.js";

"use strict";

const $ = id => document.getElementById(id);
const status = $("auth-status"), guest = $("admin-guest"), owner = $("admin-owner");
const recovery = $("admin-reauth"), reauthStatus = $("reauth-status");
const accessRetry = $("access-retry");
let authenticated = false, sessionRevision = 0;
const list = $("admin-list"), listStatus = $("admin-list-status");
const details = $("admin-detail"), detailFields = $("admin-detail-fields");
const more = $("load-more");
let selected = "specimens", cursor = null, busy = false, generation = 0;
let detailRevision = 0, stateRevision=0, loggingOut = false;
let selectedDetailId = null, selectedDetailType = null;
let bulkSelection=null;
const detailBaselines = new WeakMap();
const seenIds = new Set(), seenCursors = new Set();
let panel = "inventory", inventoryRows = [];
let dashboardRevision = 0;
const filterDrafts = new Map();
const FILTER_CONTROLS={
  q:"inventory-query",sort:"inventory-sort",publication:"inventory-publication",
  mode:"filter-mode",health:"filter-health",death:"filter-death",
  location_id:"filter-location",container_id:"filter-container",
  min_capacity_l:"filter-min-capacity",max_capacity_l:"filter-max-capacity",
  min_height_cm:"filter-min-height",max_height_cm:"filter-max-height",
  propagation:"filter-propagation",germinated_from:"filter-germinated-from",germinated_to:"filter-germinated-to"
};
const emptyFilters=()=>Object.fromEntries(Object.keys(FILTER_CONTROLS).map(key=>[key,key==="sort"?"recent":""]));
let appliedSpecimenFilters=emptyFilters(),pendingSpecimenFilters=null;
let placeFilterRevision=0;
const HEALTH_LABELS={healthy:"Sana",stressed:"Stressata",diseased:"Malata",pest_damage:"Danni da parassiti",unknown:"Stato sanitario non conosciuto"};
const MODE_LABELS={ground:"Piena terra",container:"Vaso",unknown:"Modalità non conosciuta"};

const editor = createAdminEditor({
  $, owner, details, api,
  isLoggingOut: () => loggingOut,
  getSelected: () => selected,
  showPanel, selectType, onWriteStateChange: syncInventoryInteraction
});
const { sendWrite, refreshTaxa, syncAssociationControls, writeMessage } = editor;
const cancelBackup = bindBackup({button:$("download-backup"),link:$("save-backup"),status:$("backup-status"),api,
  sessionStamp:()=>sessionRevision,isCurrent:stamp=>authenticated&&!loggingOut&&stamp===sessionRevision,
  isBusy:()=>editor.writing||loggingOut});

const { renderTaxonCultivars, renderEditForms, renderJournal } = createAdminDetails({
  $, details, detailBaselines, api,
  isBusy: () => editor.writing || loggingOut,
  mayReplaceDetail, sendWrite, formSnapshot, clearDetails, selectType, writeMessage,
  waitForWrite:editor.waitForWrite
});

function activate(button, active) {
  button.setAttribute("aria-pressed", String(active));
  button.classList.toggle("button-primary", active);
  button.classList.toggle("button-secondary", !active);
}
function focusPanelTitle() {
  $(panel === "inventory" ? "admin-list-title" : panel === "create" ? "admin-create-title" : "dashboard-title").focus();
}
function showPanel(next, focus = true) {
  if (editor.writing || loggingOut || next === panel) return;
  if (panel === "inventory" && !mayReplaceDetail()) return;
  if (panel === "inventory") clearDetails();
  panel = next;
  for (const name of ["dashboard","inventory","create"]) {
    $(name+"-panel").hidden = name !== next;
    activate($("show-"+name), name === next);
  }
  if (next === "dashboard") loadDashboard();
  if (next === "create") {
    refreshTaxa();
    if(!$("location-create").hidden)editor.refreshPlaces();
  }
  if (focus) focusPanelTitle();
}
function chooseCreate(id) {
  if (editor.writing || loggingOut) return;
  for (const button of owner.querySelectorAll("[data-create]")) {
    const active = button.dataset.create === id;
    activate(button, active);
    $(button.dataset.create).hidden = !active;
  }
  if(id==="location-create")editor.refreshPlaces();
}
$("show-dashboard").addEventListener("click", () => showPanel("dashboard"));
$("show-inventory").addEventListener("click", () => showPanel("inventory"));
$("show-create").addEventListener("click", () => showPanel("create"));
$("specimen-add-taxon").addEventListener("click", () => {
  if (!authenticated || editor.writing || loggingOut || panel !== "create") return;
  chooseCreate("taxon-create");
  $("new-taxon-name").focus();
});
for (const button of owner.querySelectorAll("[data-create]")) button.addEventListener("click", () => chooseCreate(button.dataset.create));
$("dashboard-retry").addEventListener("click", loadDashboard);
$("dashboard-open-inventory").addEventListener("click", () => showPanel("inventory"));
$("dashboard-add-specimen").addEventListener("click", () => {
  showPanel("create");
  if (panel === "create") chooseCreate("specimen-create");
});
$("inventory-new").addEventListener("click", () => {
  const createId = selected === "taxa" ? "taxon-create" :
    selected === "seed-lots" ? "lot-create" :
    selected === "locations" ? "location-create" : selected === "containers" ? "container-create" : "specimen-create";
  showPanel("create");
  if (panel === "create") chooseCreate(createId);
});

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
  return Object.fromEntries(Object.entries(FILTER_CONTROLS).map(([key,id])=>[key,$(id).value]));
}
function normalizedFilters(values){
  return {...values,q:values.q.trim(),propagation:values.propagation.trim()};
}
function setFilters(values){
  for(const [key,id] of Object.entries(FILTER_CONTROLS))$(id).value=values[key]??"";
}
function syncInventoryFilters() {
  setFilters(filterDrafts.get(selected)||emptyFilters());
  const specimen=selected==="specimens";
  $("inventory-publication-field").hidden=!specimen;
  $("bulk-interventions").hidden=!specimen;
  $("inventory-advanced").hidden=!specimen;
  $("inventory-apply-actions").hidden=!specimen;
  $("inventory-query-label").textContent=specimen?"Cerca nell'inventario":"Cerca nei risultati caricati";
  $("inventory-sort-label").textContent=specimen?"Ordina piante":"Ordina risultati caricati";
}
function filterStatus(count){
  const specimen=selected==="specimens";
  const draftDirty=specimen&&JSON.stringify(normalizedFilters(filterValues()))!==JSON.stringify(appliedSpecimenFilters);
  const text=specimen?count+" piante caricate"+(cursor?" · altre corrispondenze disponibili":""):
    count+" di "+inventoryRows.length+" risultati caricati"+(cursor?" · altre pagine disponibili":"");
  $("inventory-filter-status").textContent=text+"."+(draftDirty?" Filtri modificati, non ancora applicati.":"");
}
async function refreshFilterPlaces(){
  if(editor.writing||loggingOut||selected!=="specimens")return;
  const stamp=++placeFilterRevision,button=$("inventory-place-choices"),status=$("inventory-place-status");
  button.disabled=true;status.textContent="Caricamento…";
  try{
    const [locations,containers]=await Promise.all([loadPlaceChoices(api,"locations"),loadPlaceChoices(api,"containers")]);
    await editor.waitForWrite();
    if(stamp!==placeFilterRevision||selected!=="specimens")return;
    if(editor.writing||loggingOut)throw Error("busy");
    const location=$("filter-location"),container=$("filter-container");
    if(location.value&&!locations.some(row=>row.id===location.value)||container.value&&!containers.some(row=>row.id===container.value))throw Error("missing_choice");
    fillPlaceChoices(location,locations,"Tutte");
    fillPlaceChoices(container,containers,"Tutti");
    status.textContent="";
    button.textContent="Aggiorna ubicazioni e vasi";
  }catch{if(stamp===placeFilterRevision)status.textContent="Associazioni non disponibili. Le scelte precedenti sono conservate.";}
  finally{if(stamp===placeFilterRevision)button.disabled=false;}
}
function syncInventoryInteraction() {
  const locked = editor.writing || loggingOut;
  for (const row of list.querySelectorAll(".admin-row")) row.disabled = locked;
  more.disabled = busy || locked;
}
function specimenCover(item) {
  const frame=document.createElement("span");
  frame.className="specimen-row-cover";
  frame.setAttribute("aria-hidden","true");
  const placeholder=document.createElement("span");
  placeholder.textContent="Senza foto";
  frame.append(placeholder);
  if(typeof item.cover_photo_id==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(item.cover_photo_id)){
    const image=document.createElement("img");
    image.alt="";image.width=72;image.height=72;image.loading="lazy";image.decoding="async";
    image.addEventListener("load",()=>{placeholder.hidden=true;image.classList.add("is-loaded");},{once:true});
    image.addEventListener("error",()=>{image.remove();placeholder.hidden=false;},{once:true});
    image.src="/api/v1/admin/specimens/"+encodeURIComponent(item.id)+"/photos/"+item.cover_photo_id+"/thumbnail";
    frame.append(image);
  }
  return frame;
}
function profileTemperature(value,label="Min. profilo: "){
  const element=document.createElement("span");
  element.className="specimen-row-temperature";
  const ns="http://www.w3.org/2000/svg";
  const icon=document.createElementNS(ns,"svg");
  icon.setAttribute("viewBox","0 0 24 24");icon.setAttribute("aria-hidden","true");
  icon.setAttribute("fill","none");icon.setAttribute("stroke","currentColor");
  icon.setAttribute("stroke-width","1.8");icon.setAttribute("stroke-linecap","round");
  const shape=document.createElementNS(ns,"path");
  shape.setAttribute("d","M9 14.5V5a3 3 0 0 1 6 0v9.5a5 5 0 1 1-6 0ZM12 10v7");
  icon.append(shape);
  element.append(icon,document.createTextNode(label+new Intl.NumberFormat("it-IT",{maximumFractionDigits:2}).format(value)+" °C"));
  return element;
}
function renderInventory() {
  const focusedId = list.contains(document.activeElement) ? document.activeElement.dataset.recordId : null;
  const f=filterValues();
  const q=f.q.trim().toLocaleLowerCase("it");
  let rows=selected==="specimens"?inventoryRows:inventoryRows.filter(row=>{
    const searchable=[label(row,selected),row.code,row.code?"#"+row.code:"",row.taxon_name,row.cultivar_name,row.scientific_name,row.category,row.parent_name,row.material,row.substrate].filter(Boolean).join(" ").toLocaleLowerCase("it");
    return searchable.includes(q);
  });
  if(selected!=="specimens"&&f.sort==="name")rows=rows.slice().sort((a,b)=>label(a,selected).localeCompare(label(b,selected),"it"));
  const type=selected;
  const nodes=rows.map(item=>{
    const li=document.createElement("li"), button=document.createElement("button");
    button.type="button";button.className="admin-row";button.dataset.recordId=item.id;
    if(bulkSelection&&type==="specimens")button.setAttribute("aria-pressed",String(bulkSelection.targets.has(item.id)));
    else button.setAttribute("aria-current",String(item.id===selectedDetailId && type===selectedDetailType));
    const head=document.createElement("span");head.className="admin-row-main";
    const title=document.createElement("strong");title.className="admin-row-title";
    title.textContent=label(item,type);
    head.append(title);
    if(bulkSelection&&type==="specimens"){
      const badge=document.createElement("span");badge.className="admin-row-status";
      badge.textContent=bulkSelection.targets.has(item.id)?"Selezionata":"Seleziona";
      badge.id="admin-bulk-selection-"+item.id;button.setAttribute("aria-describedby",badge.id);
      head.append(badge);
    }
    if(type==="specimens" && Object.hasOwn(item,"published_at")){
      const badge=document.createElement("span");badge.className="admin-row-status";
      badge.textContent=item.published_at?"Pubblicata":"Privata";
      if(item.published_at)badge.classList.add("is-public");
      badge.id="admin-row-status-"+item.id;
      button.setAttribute("aria-describedby",[button.getAttribute("aria-describedby"),badge.id].filter(Boolean).join(" "));
      head.append(badge);
    }
    const isSpecimen=type==="specimens";
    const content=isSpecimen?document.createElement("span"):button;
    if(isSpecimen){
      button.classList.add("specimen-row");
      content.className="specimen-row-content";
      button.append(specimenCover(item),content);
    }
    content.append(head);
    button.setAttribute("aria-label",label(item,type));
    const meta=(isSpecimen
      ? [item.taxon_name||"Da classificare",item.code?"#"+item.code:"",item.death_on?"Morte registrata":""]
      : [item.code?"#"+item.code:"",item.taxon_name!==title.textContent?item.taxon_name:"",item.cultivar_name,item.scientific_name,item.category,item.parent_name,item.container_name,item.location_name,item.capacity_l==null?"":item.capacity_l+" L"]).filter(Boolean);
    if(meta.length){
      const sub=document.createElement("span");
      sub.className="admin-row-meta";sub.id="admin-row-meta-"+item.id;sub.textContent=meta.join(" · ");
      const descriptions=[button.getAttribute("aria-describedby"),sub.id].filter(Boolean);
      button.setAttribute("aria-describedby",descriptions.join(" "));
      content.append(sub);
    }
    if(isSpecimen){
      const values=Number.isFinite(item.temperature_min_c)||Number.isFinite(item.temperature_max_c)
        ? [[item.temperature_min_c,"Min. "],[item.temperature_max_c,"Max. "]]
        : [[item.profile_cold_min_c,"Min. profilo: "]];
      const temperatures=values.filter(([value])=>Number.isFinite(value));
      if(temperatures.length){
        const line=document.createElement("span");line.className="specimen-row-temperatures";
        line.id="admin-row-temperature-"+item.id;
        for(const [value,label] of temperatures)line.append(profileTemperature(value,label));
        button.setAttribute("aria-describedby",[button.getAttribute("aria-describedby"),line.id].filter(Boolean).join(" "));
        content.append(line);
      }
    }
    button.addEventListener("click",()=>{
      if(bulkSelection&&type==="specimens")toggleBulkTarget(item);
      else showDetail(item.id,type);
    });
    li.append(button);return li;
  });
  list.replaceChildren(...nodes);
  syncInventoryInteraction();
  if (focusedId && !editor.writing && !loggingOut) {
    const row = [...list.querySelectorAll(".admin-row")].find(node => node.dataset.recordId === focusedId);
    (row || $("inventory-query")).focus({preventScroll:true});
  }
  filterStatus(rows.length);
}
for(const id of Object.values(FILTER_CONTROLS)){
  $(id).addEventListener($(id).tagName==="INPUT"?"input":"change",()=>{
    filterDrafts.set(selected,filterValues());
    if(selected==="specimens")filterStatus(inventoryRows.length);
    else renderInventory();
  });
}
$("inventory-place-choices").addEventListener("click",refreshFilterPlaces);
$("inventory-filters").addEventListener("submit",event=>{
  event.preventDefault();
  if(editor.writing||loggingOut||selected!=="specimens")return;
  const next=normalizedFilters(filterValues());
  for(const [min,max] of [["min_height_cm","max_height_cm"],["min_capacity_l","max_capacity_l"]]){
    if(next[min]!==""&&next[max]!==""&&Number(next[min])>Number(next[max])){
      message("Il valore minimo non può superare quello massimo.");return;
    }
  }
  if(next.germinated_from&&next.germinated_to&&next.germinated_from>next.germinated_to){
    message("La data iniziale non può superare quella finale.");return;
  }
  loadPage(true,next);
});
$("inventory-filter-reset").addEventListener("click",()=>{
  if(editor.writing||loggingOut||selected!=="specimens")return;
  setFilters(emptyFilters());
  filterDrafts.set(selected,filterValues());
  loadPage(true,emptyFilters());
});
const fieldNames = {
 code:"Codice identificativo", name:"Nome comune", scientific_name:"Nome scientifico",
 kind:"Tipo botanico", category:"Categoria", description:"Descrizione", growth_habit:"Portamento",
 light:"Esposizione", water:"Irrigazione", pollination:"Impollinazione", cold_min_c:"Temperatura minima (°C)",
 temperature_min_c:"Temperatura minima (°C)", temperature_max_c:"Temperatura massima (°C)", soil_ph_min:"pH minimo del terreno", soil_ph_max:"pH massimo del terreno", wind_min_kmh:"Vento minimo (km/h)", wind_max_kmh:"Vento massimo (km/h)",
 cold_notes:"Note sulla resistenza al freddo", cold_source_url:"Fonte della temperatura",
 taxon_name:"Specie", cultivar_name:"Cultivar", display_label:"Etichetta", life_stage:"Stato della pianta",
 propagation_method:"Metodo di propagazione", source_details:"Provenienza", private_location:"Posizione privata",
 internal_notes:"Note interne", image_url:"Foto", sown_on:"Data semina", created_at:"Creata il",
 updated_at:"Ultimo aggiornamento", published_at:"Pubblicata il", publication_summary:"Descrizione pubblica",
 publication_photo_url:"Foto pubblica", seed_lot_label:"Lotto di semina", label:"Nome lotto",
 source_cultivar_label:"Cultivar del frutto sorgente", private_notes:"Note private", fruit_notes:"Caratteristiche del frutto",
 cultivation_mode:"Ultima modalità di coltivazione",container_name:"Contenitore",capacity_l:"Capacità (L)",
 location_name:"Ubicazione registrata",height_cm:"Ultima altezza (cm)",height_measured_on:"Data dell'altezza",
 health_status:"Ultimo stato sanitario",health_on:"Data dello stato sanitario",death_on:"Morte registrata il",germinated_on:"Germinazione"
};
function fieldDisplay(key,value){
  if(key==="kind")return ({unverified:"Non verificato",species:"Specie",hybrid:"Ibrido"})[value]||String(value);
  if(key==="code")return "#"+value;
  if(key==="cultivation_mode")return MODE_LABELS[value]||String(value);
  if(key==="health_status")return HEALTH_LABELS[value]||String(value);
  if(key.endsWith("_at") && typeof value==="string"){
    const date=new Date(value);
    if(Number.isFinite(date.getTime()))return date.toLocaleString("it-IT");
  }
  return String(value);
}

function message(text) { listStatus.textContent = text; }
function clearDetails() {
  const wasBulk=Boolean(bulkSelection);
  bulkSelection=null;
  $("bulk-interventions").setAttribute("aria-pressed","false");
  detailRevision++;
  selectedDetailId = null;
  selectedDetailType = null;
  $("inventory-browser").classList.remove("has-detail");
  for (const row of list.querySelectorAll(".admin-row[aria-current='true']")) row.setAttribute("aria-current","false");
  details.hidden = true;
  $("inventory-detail-status").textContent = "";
  detailFields.replaceChildren();
  for (const element of details.querySelectorAll(".admin-edit-form, .admin-journal, .admin-photo-section")) element.remove();
  if(wasBulk)renderInventory();
}
function toggleBulkTarget(item){
  if(!bulkSelection||editor.writing||loggingOut)return;
  const targets=bulkSelection.targets;
  if(targets.has(item.id))targets.delete(item.id);
  else if(targets.size<20)targets.set(item.id,{id:item.id,label:label(item,"specimens"),code:item.code});
  else{bulkSelection.limit();return;}
  bulkSelection.update();renderInventory();
}
function startBulk(){
  if(selected!=="specimens"||bulkSelection||!mayReplaceDetail())return;
  clearDetails();
  const targets=new Map();
  const controller=renderBulkEvents({details,targets,sendWrite,formSnapshot,detailBaselines,
    isBusy:()=>editor.writing||loggingOut,
    remove:id=>{if(!bulkSelection||editor.writing||loggingOut)return;targets.delete(id);bulkSelection.update();renderInventory();},
    onSaved:()=>{targets.clear();bulkSelection.update();renderInventory();refreshSpecimenInventory();}});
  bulkSelection={targets,...controller};
  $("admin-detail-title").textContent="Interventi multipli";
  $("bulk-interventions").setAttribute("aria-pressed","true");
  $("inventory-browser").classList.add("has-detail");
  details.hidden=false;trackDetailForms();renderInventory();
  $("admin-detail-title").focus();
}
$("bulk-interventions").addEventListener("click",startBulk);
function formSnapshot(form) {
  // A disabled control can still contain unsaved information during asynchronous refresh.
  return JSON.stringify([...form.elements].filter(control=>control.name)
    .map(control=>[control.name,control.value,...(["checkbox","radio"].includes(control.type)?[control.checked]:[])]));
}
function trackDetailForms() {
  for (const form of details.querySelectorAll("form")) detailBaselines.set(form, formSnapshot(form));
}
function hasDetailDrafts(except = null) {
  return [...details.querySelectorAll("form")].some(form =>
    form !== except && detailBaselines.has(form) && detailBaselines.get(form) !== formSnapshot(form));
}
function mayReplaceDetail(except = null) {
  if (editor.writing || loggingOut) return false;
  return !hasDetailDrafts(except) || window.confirm("Scartare le modifiche non salvate nella scheda?");
}
for (const link of document.querySelectorAll('.admin-site-header a[href="/"]')) {
  link.addEventListener("click", event => {
    // Opening the catalog in another tab does not discard the current workspace.
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    if (editor.writing || loggingOut) {
      event.preventDefault();
      return;
    }
    if ((editor.hasCreationDrafts() || hasDetailDrafts()) &&
        !window.confirm("Aprire il catalogo? Le modifiche non salvate in questa scheda andranno perse.")) {
      event.preventDefault();
    }
  });
}

$("admin-home-link").addEventListener("click", event => {
  if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  if (editor.writing || loggingOut || !authenticated) return;
  if (panel === "inventory" && selected === "specimens") {
    if (!mayReplaceDetail()) return;
    clearDetails();
  } else {
    if (panel !== "inventory") showPanel("inventory", false);
    if (panel !== "inventory") return;
    if (selected !== "specimens") selectType("specimens");
    if (selected !== "specimens") return;
  }
  focusPanelTitle();
});

function setAuthStatus(message, quiet = false) {
  status.classList.toggle("auth-status-quiet", quiet);
  status.textContent = message;
}
function renderAccessView(view) {
  $("admin-content").dataset.accessView = view;
  $("logout").hidden = view !== "owner";
  $("admin-login-heading").hidden = view !== "checking" && view !== "guest";
  guest.hidden = view !== "guest";
  recovery.hidden = view !== "recovery";
  owner.hidden = view !== "owner";
  accessRetry.hidden = true;
}

function sessionExpired() {
  sessionRevision++;
  cancelBackup();
  authenticated = false;
  renderAccessView("recovery");
  reauthStatus.textContent = "";
  setAuthStatus("Sessione scaduta: accesso sospeso. I campi compilati restano in questa scheda.");
  $("reauth-title").focus();
}

async function api(path, options, responseType="json") {
  const sessionAtRequest = sessionRevision;
  const photoRequest=path.startsWith("/api/v1/admin/photo-backup/")||/^\/api\/v1\/admin\/specimens\/[^/]+\/photos(?:[/?]|$)/.test(path);
  const response = await fetch(path, { ...options, credentials: "same-origin",
    cache: "no-store", headers: { Accept: "application/json", ...(options?.headers || {}) } });
  if (!response.ok) {
    if (response.status === 403) {
      if (authenticated && !loggingOut && sessionAtRequest === sessionRevision &&
          path.startsWith("/api/v1/admin/") && path !== "/api/v1/admin/session") {
        // A CSRF or route rejection can also be 403: only a failed session
        // read-back justifies hiding an otherwise valid owner's draft.
        let stillValid = false;
        try {
          const check = await fetch("/api/v1/admin/session", {
            credentials: "same-origin", cache: "no-store",
            headers: { Accept: "application/json" }
          });
          stillValid = check.ok && (await check.json())?.authenticated === true;
        } catch { /* An uncertain session must not unlock admin controls. */ }
        // A delayed check from before recovery or logout cannot suspend the newer session.
        if (sessionAtRequest !== sessionRevision || loggingOut || !authenticated) {
          throw new Error(authenticated ? "request_forbidden" : "access_denied");
        }
        if (stillValid) throw new Error("request_forbidden");
        sessionExpired();
      }
      throw new Error(authenticated && sessionAtRequest !== sessionRevision ? "request_forbidden" : "access_denied");
    }
    if(photoRequest){
      if(response.status===404)throw new Error("not_found");
      if(response.status===409){
        let code;try{code=(await response.json())?.error?.code;}catch{/* Generic conflict. */}
        if(["photo_budget_exceeded","photo_archive_too_large","specimen_not_published","photo_backup_snapshot_changed"].includes(code))throw new Error(code);
      }
    }
    if (response.status === 413 && (path === "/api/v1/admin/backup"||path.startsWith("/api/v1/admin/photo-backup/"))) throw new Error("backup_too_large");
    if (response.status === 409) throw new Error("conflict");
    if (response.status === 400) throw new Error("invalid_request");
    throw new Error("server_unavailable");
  }
  let result;
  if(responseType==="blob"){
    if(response.headers.get("content-type")!=="image/webp")throw new Error("invalid_response");
    result=await response.blob();
  }else result=await response.json();
  if(photoRequest&&(!authenticated||loggingOut||sessionAtRequest!==sessionRevision))throw new Error("access_denied");
  return result;
}

$("reauth-check").addEventListener("click", async () => {
  const check = $("reauth-check");
  check.disabled = true;
  reauthStatus.textContent = "Verifica della nuova sessione…";
  try {
    const session = await api("/api/v1/admin/session");
    if (session?.authenticated !== true) throw new Error("invalid_session");
    sessionRevision++;
    authenticated = true;
    renderAccessView("owner");
    setAuthStatus("Accesso ripristinato. Controlla la bozza prima di riprovare il salvataggio.");
    focusPanelTitle();
  } catch (error) {
    reauthStatus.textContent = error.message === "access_denied"
      ? "La nuova sessione non è ancora attiva. Completa il login nell'altra scheda."
      : "Impossibile verificare l'accesso. Riprova senza ricaricare questa pagina.";
  } finally {
    check.disabled = false;
  }
});

function label(record, type) {
  if (["taxa","locations","containers"].includes(type)) return record.name || record.scientific_name || record.id;
  if (type === "seed-lots") return record.label || record.id;
  return record.display_label || record.taxon_name || record.code || record.id;
}

async function showDetail(id, type) {
  if (!mayReplaceDetail()) return;
  clearDetails();
  const stamp = detailRevision;
  const detailStatus = $("inventory-detail-status");
  detailStatus.textContent = "Caricamento scheda…";
  try {
    const data = await api("/api/v1/admin/" + type + "/" + encodeURIComponent(id));
    if (stamp !== detailRevision) return;
    if (!data || data.id !== id) throw new Error("invalid_response");
    $("admin-detail-title").textContent = label(data, type);
    for (const [key, value] of Object.entries(data)) {
      if (value === null || value === "" || !Object.hasOwn(fieldNames,key)) continue;
      const dt = document.createElement("dt"), dd = document.createElement("dd");
      dt.textContent = fieldNames[key];
      dd.textContent = fieldDisplay(key,value);
      dd.dataset.field=key;
      detailFields.append(dt, dd);
    }
    const placeOptions={details,data,type,api,sendWrite,formSnapshot,detailBaselines,
      isBusy:()=>editor.writing||loggingOut,mayReplaceDetail,clearDetails,selectType,
      refreshSpecimenInventory,waitForWrite:editor.waitForWrite};
    if(["locations","containers"].includes(type))renderPlaceDetail(placeOptions);
    else renderEditForms(data, type);
    if(["specimens","containers"].includes(type))renderPlacementHistory(placeOptions);
    if (type === "specimens") {
      renderPhotos({details,specimen:data,api,runPhotoWrite:editor.runPhotoWrite,
        isBusy:()=>editor.writing||loggingOut,sessionStamp:()=>sessionRevision,
        isCurrent:stamp=>authenticated&&!loggingOut&&stamp===sessionRevision,formSnapshot,detailBaselines,
        onCoverChange:()=>{if(selected==="specimens")loadPage(true,pendingSpecimenFilters||appliedSpecimenFilters);}});
      renderMeasurements({details, specimen:data, api, sendWrite, formSnapshot, detailBaselines,
        isBusy:()=>editor.writing||loggingOut,refreshSpecimenInventory});
      renderCultivationEvents({details,specimen:data,api,sendWrite,formSnapshot,detailBaselines,
        isBusy:()=>editor.writing||loggingOut,refreshSpecimenInventory});
      renderJournal(data);
    }
    if (type === "taxa") renderTaxonCultivars(data);
    trackDetailForms();
    selectedDetailId = id;
    selectedDetailType = type;
    for (const row of list.querySelectorAll(".admin-row")) {
      row.setAttribute("aria-current",String(row.dataset.recordId === id));
    }
    $("inventory-browser").classList.add("has-detail");
    details.hidden = false;
    detailStatus.textContent = "";
    const active = document.activeElement;
    if (authenticated && !loggingOut &&
        (active === document.body || (list.contains(active) && active.dataset.recordId === id))) {
      details.scrollIntoView({ block: "nearest", behavior: "auto" });
      $("admin-detail-title").focus({preventScroll:true});
    }
  } catch {
    if (stamp === detailRevision) detailStatus.textContent = "Impossibile caricare il dettaglio. Riprova selezionando la pianta o la scheda.";
  }
}

async function loadPage(replace=false,requested=null) {
  if(editor.writing||loggingOut)return;
  if(replace){generation++;busy=false;}
  if(busy)return;
  busy=true;
  syncInventoryInteraction();
  const stamp=generation,type=selected;
  const filters=type==="specimens"?(requested||appliedSpecimenFilters):null;
  if(replace&&type==="specimens")pendingSpecimenFilters=filters;
  const oldCursor=replace?null:cursor;
  const previousMore={hidden:more.hidden,text:more.textContent};
  message("Caricamento…");
  try {
    const params = new URLSearchParams({ limit: "20" });
    if(filters)for(const [key,value] of Object.entries(filters)){
      if(value!==""&&!(key==="sort"&&value==="recent"))params.set(key,value);
    }
    if(oldCursor)params.set("cursor",oldCursor);
    const data = await api("/api/v1/admin/" + type + "?" + params);
    if (stamp !== generation) return;
    if (!Array.isArray(data.items) || data.items.length>20 ||
        !(data.nextCursor === null || typeof data.nextCursor === "string"&&data.nextCursor) ||
        data.items.some(item => !item || typeof item.id !== "string") ||
        (!replace&&data.nextCursor&&(data.nextCursor===oldCursor||seenCursors.has(data.nextCursor)))) {
      throw new Error("invalid_response");
    }
    if(replace){
      inventoryRows=[];seenIds.clear();seenCursors.clear();
      if(type==="specimens")appliedSpecimenFilters=filters;
    }
    for (const item of data.items) {
      if (seenIds.has(item.id)) continue;
      seenIds.add(item.id);
      inventoryRows.push(item);
    }
    if(oldCursor)seenCursors.add(oldCursor);
    cursor=data.nextCursor;
    more.textContent = "Carica altre";
    more.hidden = !cursor;
    renderInventory();
    message(inventoryRows.length?"":type==="specimens"?"Nessuna pianta corrisponde ai filtri applicati.":"Nessun elemento registrato.");
  } catch (error) {
    if (stamp === generation) {
      message(error.message === "access_denied" ? "Sessione scaduta: recupera l'accesso senza ricaricare." :
        error.message === "request_forbidden" ? "Richiesta non consentita; la sessione è ancora valida." :
        error.message==="invalid_request"?"Controlla i valori dei filtri. I risultati precedenti sono conservati.":
        replace?"Ricerca non riuscita. I risultati precedenti sono conservati: riprova Applica filtri.":
        "Il database non è disponibile. Riprova.");
      more.textContent=replace?previousMore.text:"Riprova";
      more.hidden=replace?previousMore.hidden:false;
    }
  } finally {
    if(stamp===generation){
      busy=false;pendingSpecimenFilters=null;
      syncInventoryInteraction();
    }
  }
}
function refreshSpecimenInventory(){
  if(selected!=="specimens"||editor.writing||loggingOut)return;
  loadPage(true,pendingSpecimenFilters||appliedSpecimenFilters);
  const id=selectedDetailId,stamp=detailRevision,revision=++stateRevision;
  if(!id||selectedDetailType!=="specimens")return;
  const keys=["cultivation_mode","container_name","capacity_l","location_name","height_cm","height_measured_on",
    "health_status","health_on","death_on","germinated_on"];
  api("/api/v1/admin/specimens/"+encodeURIComponent(id)).then(data=>{
    if(stamp!==detailRevision||revision!==stateRevision||selectedDetailId!==id||!authenticated)return;
    if(data?.id!==id)throw Error("invalid_response");
    for(const key of keys){
      if(!Object.hasOwn(data,key))continue;
      const existing=[...detailFields.querySelectorAll("dd")].find(dd=>dd.dataset.field===key);
      if(data[key]===null){
        if(existing){existing.previousElementSibling.remove();existing.remove();}
      }else if(existing)existing.textContent=fieldDisplay(key,data[key]);
      else{
        const dt=document.createElement("dt"),dd=document.createElement("dd");
        dt.textContent=fieldNames[key];dd.dataset.field=key;dd.textContent=fieldDisplay(key,data[key]);
        detailFields.append(dt,dd);
      }
    }
  }).catch(()=>{
    if(stamp===detailRevision&&revision===stateRevision)
      $("inventory-detail-status").textContent="Salvataggio confermato; riepilogo non aggiornato. Riapri la scheda per verificarlo.";
  });
}
function selectType(type, preserveDetail = false) {
  if (!preserveDetail && !mayReplaceDetail()) return;
  generation++;
  busy = false;
  pendingSpecimenFilters=null;
  selected = type;
  cursor = null;
  inventoryRows = [];
  syncInventoryFilters();
  $("inventory-filter-status").textContent = "";
  seenIds.clear();
  seenCursors.clear();
  list.replaceChildren();
  if (!preserveDetail) clearDetails();
  for (const [id, value] of [["show-specimens","specimens"], ["show-taxa","taxa"], ["show-lots","seed-lots"],["show-locations","locations"],["show-containers","containers"]]) {
    const active = value === type;
    const button = $(id);
    activate(button, active);
  }
  $("admin-list-title").textContent = type === "taxa" ? "Specie e cultivar" :
    type === "seed-lots" ? "Lotti di semina" : type==="locations"?"Ubicazioni":type==="containers"?"Vasi e contenitori":"Le mie piante";
  $("inventory-new").textContent = type === "taxa" ? "Nuova specie" :
    type === "seed-lots" ? "Nuovo lotto" : type==="locations"?"Nuova ubicazione":type==="containers"?"Nuovo vaso":"Nuova pianta";
  more.hidden = true;
  loadPage();
}

$("show-specimens").addEventListener("click", () => selectType("specimens"));
$("show-taxa").addEventListener("click", () => selectType("taxa"));
$("show-lots").addEventListener("click", () => selectType("seed-lots"));
$("show-locations").addEventListener("click", () => selectType("locations"));
$("show-containers").addEventListener("click", () => selectType("containers"));
$("close-detail").addEventListener("click", () => {
  if (!mayReplaceDetail()) return;
  const previous = selectedDetailId;
  clearDetails();
  const row = [...list.querySelectorAll(".admin-row")].find(node => node.dataset.recordId === previous);
  (row || $("admin-list-title")).focus();
});
more.addEventListener("click",()=>loadPage());
$("logout").addEventListener("click", async () => {
  if (!authenticated || editor.writing || loggingOut) return;
  if (!window.confirm("Vuoi uscire dal gestionale? Le modifiche non salvate andranno perse.")) return;
  loggingOut = true;
  sessionRevision++;
  cancelBackup();
  $("logout").disabled = true;
  syncInventoryInteraction();
  try {
    const data = await api("/api/auth/logout", { method: "POST" });
    // The Worker confirms revocation before clearing the cookie.
    authenticated = false;
    renderAccessView("checking");
    const destination = new URL(data.logoutUrl);
    if (destination.protocol !== "https:" || !destination.hostname.endsWith(".kinde.com") ||
        destination.pathname !== "/logout" || destination.searchParams.get("redirect") !== location.origin + "/") {
      throw new Error("invalid_logout");
    }
    setAuthStatus("Sessione Piantee terminata. Completamento della disconnessione…");
    window.location.assign(destination.href);
  } catch {
    if (!authenticated) {
      renderAccessView("guest");
      setAuthStatus("Sessione Piantee terminata; uscita dal servizio di accesso non confermata.");
      return;
    }
    // A lost response may follow a successful cookie deletion: read back local
    // session state before claiming that logout failed or allowing more edits.
    try {
      const current = await api("/api/v1/admin/session");
      if (current?.authenticated !== true) throw new Error("invalid_session");
      loggingOut = false;
      $("logout").disabled = false;
      syncInventoryInteraction();
      syncAssociationControls();
      setAuthStatus("Non è stato possibile disconnettersi. Riprova.");
    } catch (error) {
      authenticated = false;
      renderAccessView("guest");
      setAuthStatus(error.message === "access_denied" ?
        "Sessione Piantee terminata; uscita dal servizio di accesso non confermata." :
        "Esito della disconnessione incerto. Riapri il gestionale per verificare l'accesso.");
    }
  }
});

async function verifyInitialAccess(callbackFailed = false, fromRetry = false) {
  renderAccessView("checking");
  setAuthStatus("Verifica accesso…");
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const session = await api("/api/v1/admin/session", { signal: controller.signal });
    if (session?.authenticated !== true) throw new Error("invalid_session");
  } catch (error) {
    renderAccessView("guest");
    const unavailable = error.message !== "access_denied";
    setAuthStatus(unavailable ?
      "Non è stato possibile verificare l’accesso. Riprova." : callbackFailed ?
      "Accesso non completato. Riprova." : "Accesso riservato all’amministratore.");
    accessRetry.hidden = !unavailable;
    if (fromRetry) (unavailable ? accessRetry : $("login-link")).focus();
    return;
  } finally {
    clearTimeout(timeout);
  }
  authenticated = true;
  renderAccessView("owner");
  setAuthStatus("Accesso verificato.", true);
  if (fromRetry) focusPanelTitle();
  selectType("specimens");
}

accessRetry.addEventListener("click", () => verifyInitialAccess(false, true));
const callbackFailed = new URLSearchParams(location.search).get("auth") === "failed";
if (callbackFailed) history.replaceState(null, "", "/admin.html");
verifyInitialAccess(callbackFailed);


