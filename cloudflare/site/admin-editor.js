import {makePhotoDraft,uploadPhotoDraft,photoError} from "./admin-photos.js";
// Creation workflows keep the tab-scoped retry ID and input-locking state together.
import { createPlaceEditor } from "./admin-places.js";

const RANGE_KEYS=["temperature_min_c","temperature_max_c","soil_ph_min","soil_ph_max","wind_min_kmh","wind_max_kmh"];

function recoveryRead(path,method,taxonId) {
  const match=/^\/api\/v1\/admin\/(taxa|cultivars|specimens|seed-lots|locations|containers)\/([A-Za-z0-9_-]{1,96})(\/publication)?$/.exec(path);
  if(!match)return null;
  const [,type,id,publication]=match;
  if(publication)return type==="specimens"&&["PUT","DELETE"].includes(method)
    ? {id,path:path.slice(0,-publication.length),publication:true} : null;
  if(method!=="PATCH")return null;
  if(type==="cultivars")return typeof taxonId==="string"&&/^[A-Za-z0-9_-]{1,96}$/.test(taxonId)
    ? {id,path:"/api/v1/admin/cultivars?taxon_id="+encodeURIComponent(taxonId),taxonId} : null;
  return {id,path};
}

function sameStoredValue(key,actual,expected) {
  if(Array.isArray(expected))return Array.isArray(actual)&&actual.length===expected.length&&
    expected.every((value,index)=>actual[index]===value);
  if(expected!==null&&(key.endsWith("_url")||key==="image_url")){
    try{
      const normalized=new URL(expected);
      if(normalized.protocol!=="https:"||normalized.username||normalized.password)return false;
      expected=normalized.href;
    }catch{return false;}
  }
  return actual===expected;
}

async function verifiedWriteState(api,read,method,body) {
  const response=await api(read.path);
  let row=response;
  if(read.taxonId){
    if(!Array.isArray(response?.items))return null;
    const matches=response.items.filter(item=>item?.id===read.id);
    if(matches.length!==1||matches[0].taxon_id!==read.taxonId)return null;
    row=matches[0];
  }
  // An exact successor and the complete intended values establish observed
  // state, not the identity of the write that produced it. Never rebase a draft
  // or infer success from a later version, missing field, or status alone.
  if(row?.id!==read.id||!Number.isSafeInteger(body.version)||body.version<1||
      !Number.isSafeInteger(row.version)||row.version!==body.version+1)return null;
  const receipt={id:row.id,version:row.version,stateVerified:true};
  if(read.publication){
    const published=method==="PUT";
    if(published ? !(typeof row.published_at==="string"&&Number.isFinite(Date.parse(row.published_at))) :
        row.published_at!==null)return null;
    if(!sameStoredValue("summary",row.publication_summary,published?body.summary:null)||
        !sameStoredValue("photo_url",row.publication_photo_url,published?body.photo_url:null))return null;
    return {...receipt,published};
  }
  const fields=Object.entries(body).filter(([key])=>key!=="version");
  if(!fields.length||!fields.every(([key,value])=>
      Object.hasOwn(row,key)&&sameStoredValue(key,row[key],value)))return null;
  return receipt;
}
export function createAdminEditor({ $, owner, details, api, isLoggingOut,
  getSelected, showPanel, selectType, onWriteStateChange }) {
  let writing = false;
  let pendingPhoto=null;
  let writeSettled=Promise.resolve();
  async function waitForWrite(){
    while(writing)await writeSettled;
    if(isLoggingOut())throw Error("logging_out");
  }
  const pendingCreateIds = new WeakMap();
  const uncertainVersionedWrites = new WeakMap();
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

  const formTaxon = $("taxon-create"), formCultivar = $("cultivar-create");
  const formSpecimen = $("specimen-create"), writeStatus = $("admin-write-status");
  const creationForms = [formTaxon, formCultivar, formSpecimen, $("lot-create"),$("location-create"),$("container-create")];
  const creationBaselines = new WeakMap();
  function creationSnapshot(form) {
    // Disabled associations still belong to the in-memory draft during a refresh.
    return JSON.stringify([...form.elements].filter(control => control.name)
      .map(control => [control.name, control.value]));
  }
  function markCreationSaved(form) { creationBaselines.set(form, creationSnapshot(form)); }
  for (const form of creationForms) markCreationSaved(form);
  function hasCreationDrafts() {
    return creationForms.some(form => creationBaselines.get(form) !== creationSnapshot(form));
  }
  const resetPendingCreate = document.createElement("button");
  resetPendingCreate.type = "button";
  resetPendingCreate.className = "button button-secondary";
  resetPendingCreate.textContent = "Nuova creazione dopo verifica";
  resetPendingCreate.hidden = true;
  writeStatus.insertAdjacentElement("afterend", resetPendingCreate);
  let pendingCreateReset = null;
  resetPendingCreate.addEventListener("click", () => {
    if (writing || isLoggingOut() || !pendingCreateReset) return;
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
    let settled;
    writeSettled=new Promise(resolve=>{settled=resolve;});
    const controls = new Set([
      $("logout"),
      ...owner.querySelectorAll("form input, form select, form textarea, form button, .admin-photo-section button"),
      ...owner.querySelectorAll('button[type="submit"], .admin-navigation button, #inventory-new, #bulk-interventions, .admin-tabs button, #close-detail, .admin-row, #load-more, #inventory-filter-reset, .inventory-tools input, .inventory-tools select')
    ]);
    const enabled = [...controls].filter(control => !control.disabled);
    for (const control of enabled) control.disabled = true;
    syncAssociationControls();
    onWriteStateChange();
    return () => {
      writing = false;
      for (const control of enabled) control.disabled = false;
      syncAssociationControls();
      onWriteStateChange();
      settled();
    };
  }
  async function runPhotoWrite(form,operation){
    if(writing||isLoggingOut())throw Error("request_forbidden");
    const unlock=lockWrite(form);
    try{return await operation();}finally{unlock();}
  }
  let cultivarPending = false, lotPending = false;
  let cultivarReady = false, lotReady = false;
  let taxaState = "idle";
  const taxaLoadError = "Impossibile caricare le specie. Le informazioni già inserite sono state conservate.";
  const RECORD_ID = /^[A-Za-z0-9_-]{1,96}$/;
  function syncAssociationControls() {
    const hasTaxon = Boolean($("new-specimen-taxon").value);
    const locked = writing || isLoggingOut();
    const pending = cultivarPending || lotPending;
    const ready = !hasTaxon || (cultivarReady && lotReady);
    const hasLabel = Boolean($("new-specimen-label").value.trim());
    $("new-specimen-cultivar").disabled = locked || !hasTaxon || !cultivarReady;
    $("new-specimen-lot").disabled = locked || !hasTaxon || !lotReady;
    const save = $("specimen-save");
    save.disabled = locked || !hasLabel || !ready || Boolean(pendingPhoto);
    save.setAttribute("aria-busy", String(writing || (!pendingPhoto && hasTaxon && pending)));
    $("specimen-save-status").textContent = writing ? "Operazione in corso…" :
      isLoggingOut() ? "Disconnessione in corso…" :
      pendingPhoto ? "La pianta è già registrata. Completa o verifica la fotografia." :
      !hasLabel ? "Inserisci l’etichetta per salvare." :
      hasTaxon && pending ? "Attendi la verifica delle associazioni." :
      !ready ? "Riprova la verifica delle associazioni prima di salvare." : "";
    $("specimen-taxa-status").textContent = taxaState === "loading" && !hasTaxon ? "Caricamento delle specie…" :
      taxaState === "error" ? "Impossibile aggiornare le specie. Riprova." :
      taxaState === "ready" && $("new-specimen-taxon").options.length === 1 ?
        "Nessuna specie registrata. Puoi salvare la pianta senza specie." : "";
    $("specimen-taxa-retry").hidden = taxaState !== "error";
    $("specimen-taxa-retry").disabled = locked || Boolean(pendingPhoto);
    $("specimen-add-taxon").disabled = locked || Boolean(pendingPhoto);
    // A confirmed plant cannot be edited or submitted again while its photo
    // remains pending. Retry only the original photo UUID.
    for(const id of ["new-specimen-taxon","new-specimen-quantity","new-specimen-label","new-specimen-location","new-specimen-notes",...RANGE_KEYS.map(key=>"new-specimen-"+key)])
      $(id).disabled=writing||isLoggingOut()||Boolean(pendingPhoto);
    if(pendingPhoto){
      $("new-specimen-cultivar").disabled=true;
      $("new-specimen-lot").disabled=true;
    }
    $("new-specimen-photo").disabled=writing||isLoggingOut()||Boolean(pendingPhoto);
    $("new-specimen-photo-date").disabled=writing||isLoggingOut()||Boolean(pendingPhoto);
    $("new-specimen-photo-note").disabled=writing||isLoggingOut()||Boolean(pendingPhoto);
    $("retry-specimen-photo").disabled=writing||isLoggingOut()||!pendingPhoto;
    $("finish-specimen-photo").disabled=writing||isLoggingOut()||!pendingPhoto;
    const retry = $("specimen-associations-retry");
    retry.hidden = !hasTaxon || pending || ready;
    retry.disabled = writing || isLoggingOut();
    $("specimen-association-status").textContent = !hasTaxon || ready ? "" :
      pending ? "Caricamento delle cultivar e dei lotti…" :
      "Impossibile verificare tutte le associazioni. Riprova prima di salvare.";
  }
  function writeError(error) {
    if (error.message === "conflict") return "Conflitto: il record è stato modificato o è già presente. La bozza resta in questa scheda. Controlla il record aggiornato in un’altra scheda prima di riprovare o scartare i campi.";
    if (error.message === "invalid_request") return "Controlla i campi e le associazioni inserite.";
    if (error.message === "access_denied") return "Sessione scaduta. Accedi nell'altra scheda, poi verifica qui prima di riprovare. La bozza resta in questa pagina.";
    if (error.message === "request_forbidden") return "Richiesta rifiutata con sessione ancora valida. Verifica le condizioni dell'operazione; la bozza non è stata scartata.";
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
  function choices(select, items, empty, preserve=true) {
    const prior=preserve?select.value:"";
    if(prior&&!items.some(item=>item.id===prior))throw Error("missing_choice");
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
  async function readChoice(path) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    try { return await api(path, { signal: controller.signal }); }
    finally { clearTimeout(timeout); }
  }
  async function refreshTaxa() {
    const stamp = ++taxaRevision;
    taxaState = "loading";
    syncAssociationControls();
    const records = [];
    let next = null;
    const seen = new Set();
    try {
      do {
        const params = new URLSearchParams({ limit: "40" });
        if (next) params.set("cursor", next);
        const data = await readChoice("/api/v1/admin/taxa?" + params);
        if (stamp !== taxaRevision) return;
        if (!validPage(data)) throw new Error("invalid_response");
        records.push(...choiceRows(data.items, "name"));
        next = data.nextCursor;
        if (next && seen.has(next)) throw new Error("invalid_cursor");
        if (next) seen.add(next);
      } while (next && records.length < 800 && seen.size < 20);
      if (stamp !== taxaRevision) return;
      if (next) throw new Error("too_many_taxa");
      await waitForWrite();
      if(stamp!==taxaRevision)return;
      // A reordered or incomplete page must not silently erase an existing association.
      for(const id of ["new-cultivar-taxon","new-specimen-taxon","new-lot-taxon"]){
        const prior=$(id).value;
        if(prior&&!records.some(row=>row.id===prior))throw Error("missing_choice");
      }
      choices($("new-cultivar-taxon"), records, "Seleziona specie");
      choices($("new-specimen-taxon"), records, "Da classificare");
      choices($("new-lot-taxon"), records, "Seleziona specie");
      taxaState = "ready";
      if (writeStatus.textContent === taxaLoadError) writeMessage("");
      refreshCultivars();
      refreshLots();
    } catch {
      if (stamp === taxaRevision) {
        taxaState = "error";
        writeMessage(taxaLoadError);
      }
    } finally {
      if (stamp === taxaRevision) syncAssociationControls();
    }
  }
  $("specimen-taxa-retry").addEventListener("click", () => {
    if (writing || isLoggingOut() || taxaState === "loading") return;
    refreshTaxa();
  });
  async function refreshCultivars() {
    const taxonId = $("new-specimen-taxon").value;
    const stamp = ++cultivarRevision;
    const select = $("new-specimen-cultivar");
    cultivarReady = false;
    cultivarPending = Boolean(taxonId);
    syncAssociationControls();
    if (!taxonId) {
      choices(select, [], "Cultivar non specificata",false);
      return;
    }
    try {
      const data = await readChoice("/api/v1/admin/cultivars?taxon_id=" + encodeURIComponent(taxonId));
      await waitForWrite();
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
  $("new-specimen-label").addEventListener("input",syncAssociationControls);
  $("new-specimen-taxon").addEventListener("change", () => {
    choices($("new-specimen-cultivar"), [], "Cultivar non specificata",false);
    choices($("new-specimen-lot"), [], "Nessun lotto associato",false);
    refreshCultivars();
    refreshLots();
  });
  $("specimen-associations-retry").addEventListener("click", () => {
    if (writing || isLoggingOut() || cultivarPending || lotPending) return;
    refreshCultivars();
    refreshLots();
  });

  function validWriteReceipt(path, method, body, saved) {
    if (!saved || typeof saved.id !== "string" || !RECORD_ID.test(saved.id)) return false;
    const [table,id,operation] = path.slice("/api/v1/admin/".length).split("/");
    if (method === "POST") {
      if (saved.id !== body.id) return false;
      if((table==="specimens"&&!id&&Object.hasOwn(body,"quantity"))||
          (table==="cultivation-events"&&id==="batch"&&!operation)){
        const quantity=table==="specimens"?body.quantity:body.specimen_ids.length;
        if(saved.quantity!==quantity||!Array.isArray(saved.items)||saved.items.length!==quantity||
          !saved.items.every(row=>row&&typeof row.id==="string"&&CREATE_UUID.test(row.id))||
          new Set(saved.items.map(row=>row.id)).size!==quantity)return false;
        if(table==="specimens")return saved.items.every(row=>row.version===1&&typeof row.code==="string"&&/^[A-HJ-NP-Z2-9]{6}$/.test(row.code))&&
          new Set(saved.items.map(row=>row.code)).size===quantity;
        return [...body.specimen_ids].sort().every((target,index)=>saved.items[index].specimen_id===target);
      }
      if (table === "specimens" && operation === "measurements") {
        return saved.version === 1 && saved.specimen_id === id && saved.measured_on === body.measured_on &&
          ["height_cm","stem_diameter_mm","crown_width_cm"].every(key=>Object.hasOwn(saved,key)&&saved[key]===body[key]);
      }
      if (["specimens","containers"].includes(table) && operation === "placements") {
        const target=table==="specimens"?"specimen_id":"container_id";
        return saved[target]===id && Object.entries(body).every(([key,value])=>Object.hasOwn(saved,key)&&saved[key]===value);
      }
      if (table === "specimens" && operation === "cultivation-events") {
        return saved.specimen_id===id && Object.entries(body).every(([key,value])=>Object.hasOwn(saved,key)&&saved[key]===value);
      }
      if (table === "specimens" && operation === "journal") {
        return saved.specimen_id === id && saved.origin === "manual" &&
          saved.kind === body.kind && saved.event_on === body.event_on;
      }
      return !id && ["taxa","cultivars","seed-lots","specimens","locations","containers"].includes(table) &&
        saved.version === 1 && (table !== "specimens" ||
          (typeof saved.code === "string" && /^[A-HJ-NP-Z2-9]{6}$/.test(saved.code)));
    }
    if (method === "PATCH" && table === "specimens" && operation === "measurements") {
      const measurementId=path.split("/").at(-1);
      return saved.id===measurementId && saved.specimen_id===id && saved.version===body.version+1 &&
        saved.measured_on===body.measured_on &&
        ["height_cm","stem_diameter_mm","crown_width_cm"].every(key=>Object.hasOwn(saved,key)&&saved[key]===body[key]);
    }
    if (saved.id !== id || !Number.isSafeInteger(saved.version) || saved.version !== body.version + 1) return false;
    if (method === "PATCH") {
      if(operation)return false;
      for(const key of ["harvest_months","aliases"]) {
        if(Object.hasOwn(body,key) && (!Array.isArray(saved[key]) || saved[key].length!==body[key].length ||
          !saved[key].every((value,index)=>value===body[key][index])))return false;
      }
      return true;
    }
    return table === "specimens" && operation === "publication" &&
      (method === "PUT" || method === "DELETE") && saved.published === (method === "PUT");
  }
  async function sendWrite(form, path, body, method = "POST", taxonId = null) {
    if (writing || isLoggingOut()) return null;
    const unlock = lockWrite(form);
    writeMessage("Salvataggio…");
    pendingCreateReset = null;
    resetPendingCreate.hidden = true;
    const read=recoveryRead(path,method,taxonId);
    const fingerprint=read?JSON.stringify([method,path,body]):null;
    const earlierUncertain=read&&uncertainVersionedWrites.get(form)===fingerprint;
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
      uncertainVersionedWrites.delete(form);
      writeMessage("Salvato correttamente.");
      return saved;
    } catch (error) {
      const ambiguous=!["conflict","invalid_request","access_denied","request_forbidden"].includes(error.message);
      if(read&&(ambiguous||error.message==="conflict"&&earlierUncertain)){
        if(ambiguous)uncertainVersionedWrites.set(form,fingerprint);
        try{
          const state=await verifiedWriteState(api,read,method,body);
          if(state){
            uncertainVersionedWrites.delete(form);
            writeMessage("Stato registrato verificato. La risposta del salvataggio non era confermata.");
            return state;
          }
        }catch{/* An unavailable read-back must not clear the draft or confirm a write. */}
      }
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
      category: String(data.get("category")).trim() || null,
      ...(data.get("catalog_class")?{catalog_class:String(data.get("catalog_class"))}:{})
    });
    if (!saved) return;
    formTaxon.reset();
    markCreationSaved(formTaxon);
    if (getSelected() === "taxa") selectType("taxa", true);
    await refreshTaxa();
  });
  formCultivar.addEventListener("submit", async event => {
    event.preventDefault();
    const data = new FormData(formCultivar);
    const saved = await sendWrite(formCultivar, "/api/v1/admin/cultivars", {
      taxon_id: String(data.get("taxon_id")), name: String(data.get("name")).trim()
    });
    if (!saved) return;
    formCultivar.elements.namedItem("name").value = "";
    markCreationSaved(formCultivar);
    await refreshCultivars();
  });
  function finishCreation(){
    pendingPhoto=null;
    for(const id of ["new-specimen-photo","new-specimen-photo-date","new-specimen-photo-note"])$(id).value="";
    $("retry-specimen-photo").hidden=true;$("finish-specimen-photo").hidden=true;
    $("new-specimen-photo-status").textContent="";
    markCreationSaved(formSpecimen);syncAssociationControls();
    selectType("specimens",true);showPanel("inventory");
  }
  async function retryCreatedPhoto(){
    if(!pendingPhoto||writing||isLoggingOut())return;
    const attempt=pendingPhoto;
    $("new-specimen-photo-status").textContent="Pianta creata. Caricamento della foto…";
    try{
      await runPhotoWrite(formSpecimen,()=>uploadPhotoDraft(api,attempt.specimen,attempt.draft));
      writeMessage("Pianta e fotografia salvate.");finishCreation();
    }catch(error){
      $("new-specimen-photo-status").textContent="Pianta già creata (#"+attempt.code+"). "+photoError(error)+" Riprova solo la fotografia.";
      $("retry-specimen-photo").hidden=false;$("finish-specimen-photo").hidden=false;syncAssociationControls();
    }
  }
  $("retry-specimen-photo").addEventListener("click",retryCreatedPhoto);
  $("finish-specimen-photo").addEventListener("click",()=>{
    if(!pendingPhoto||writing||isLoggingOut())return;
    if(!window.confirm("Aprire l'inventario? La pianta è già stata creata. Verifica nella sua scheda se la fotografia è presente."))return;
    writeMessage("Pianta già creata. Verifica la fotografia nell'inventario.");finishCreation();
  });
  formSpecimen.addEventListener("submit", async event => {
    event.preventDefault();
    if (writing || isLoggingOut() || pendingPhoto) return;
    const taxonId=$("new-specimen-taxon").value;
    if(taxonId&&(!cultivarReady||!lotReady)){
      writeMessage("Verifica le associazioni della specie prima di salvare.");return;
    }
    const data = new FormData(formSpecimen);
    const quantity=Number(data.get("quantity"));
    const label=String(data.get("display_label")??"").trim();
    if(!label){writeMessage("Inserisci l’etichetta per salvare.");return;}
    if(!Number.isSafeInteger(quantity)||quantity<1||quantity>20){
      writeMessage("Indica da 1 a 20 esemplari.");return;
    }
    if(quantity>1&&label.length+(" "+quantity+"/"+quantity).length>180){
      writeMessage("Accorcia l'etichetta per lasciare spazio alla numerazione.");return;
    }
    const ranges=Object.fromEntries(RANGE_KEYS.filter(key=>data.has(key)&&data.get(key)!=="").map(key=>[key,Number(data.get(key))]));
    for(let i=0;i<RANGE_KEYS.length;i+=2){
      if(ranges[RANGE_KEYS[i]]>ranges[RANGE_KEYS[i+1]]){
        writeMessage("Il limite minimo non può superare quello massimo.");return;
      }
    }
    const file=$("new-specimen-photo").files[0];
    if(quantity>1&&file){writeMessage("La foto è riferita a un solo esemplare. Rimuovi la foto o indica una sola pianta.");return;}
    if(quantity>1&&!window.confirm("Creare "+quantity+" esemplari distinti con le associazioni e le informazioni indicate?"))return;
    let draft=null;
    if(file){
      try{
        writeMessage("Preparazione della fotografia…");
        draft=await runPhotoWrite(formSpecimen,()=>makePhotoDraft(file,"cover",{
          taken_on:$("new-specimen-photo-date").value,note:$("new-specimen-photo-note").value}));
      }catch(error){writeMessage(photoError(error));return;}
    }
    const saved = await sendWrite(formSpecimen, "/api/v1/admin/specimens", {
      ...(quantity>1?{quantity}:{}),
      taxon_id: taxonId || null,
      cultivar_id: taxonId ? data.get("cultivar_id") || null : null,
      seed_lot_id: taxonId ? data.get("seed_lot_id") || null : null,
      display_label: label,
      ...ranges,
      private_location: String(data.get("private_location")).trim() || null,
      internal_notes: String(data.get("internal_notes")).trim() || null
    });
    if (!saved) return;
    if(quantity>1)writeMessage(quantity+" esemplari creati. Ogni pianta ha un codice individuale.");
    formSpecimen.elements.namedItem("quantity").value="1";
    formSpecimen.elements.namedItem("display_label").value = "";
    formSpecimen.elements.namedItem("private_location").value = "";
    formSpecimen.elements.namedItem("internal_notes").value = "";
    for(const key of RANGE_KEYS)formSpecimen.elements.namedItem(key).value="";
    if(draft){pendingPhoto={specimen:saved.id,code:saved.code,draft};syncAssociationControls();await retryCreatedPhoto();return;}
    finishCreation();
  });


  let lotRevision = 0;
  async function refreshLots() {
    const taxonId = $("new-specimen-taxon").value;
    const stamp = ++lotRevision;
    const select = $("new-specimen-lot");
    lotReady = false;
    lotPending = Boolean(taxonId);
    syncAssociationControls();
    if (!taxonId) {
      choices(select, [], "Nessun lotto associato",false);
      return;
    }
    try {
      const records = [];
      const seen = new Set();
      let cursor = null;
      do {
        const params = new URLSearchParams({limit:"40",taxon_id:taxonId});
        if(cursor)params.set("cursor",cursor);
        const data=await readChoice("/api/v1/admin/seed-lots?"+params);
        if(stamp !== lotRevision || taxonId !== $("new-specimen-taxon").value) return;
        if(!validPage(data))throw new Error("invalid_response");
        records.push(...choiceRows(data.items, "label", taxonId));
        cursor=data.nextCursor;
        if(cursor && seen.has(cursor))throw new Error("invalid_cursor");
        if(cursor)seen.add(cursor);
        if(cursor && (records.length>=800 || seen.size>=20))throw new Error("too_many_lots");
      }while(cursor);
      await waitForWrite();
      if(stamp!==lotRevision||taxonId!==$("new-specimen-taxon").value)return;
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
    markCreationSaved(form);
    if(getSelected()==="seed-lots")selectType("seed-lots", true);
    await refreshLots();
  });
  const {refreshPlaces}=createPlaceEditor({$,api,sendWrite,markCreationSaved,selectType,getSelected,
    isBusy:()=>writing||isLoggingOut(),waitForWrite});
  return { get writing() { return writing; }, sendWrite, refreshTaxa, refreshPlaces, syncAssociationControls, writeMessage, hasCreationDrafts,waitForWrite,runPhotoWrite };
}
