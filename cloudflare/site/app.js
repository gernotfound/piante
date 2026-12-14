import { node, plantCard, plantDetail, CLASS_LABELS, POT_LABELS } from "./catalog-view.js";

"use strict";

const grid = document.getElementById("catalog-grid");
const status = document.getElementById("catalog-status");
const moreButton = document.getElementById("more-button");
const retryButton = document.getElementById("retry-button");
const catalog = document.getElementById("catalogo");
const detail = document.getElementById("plant-detail");
const detailTitle = document.getElementById("detail-title");
const detailBody = document.getElementById("detail-body");
const backCatalog = document.getElementById("back-catalog");
const retryDetail = document.getElementById("retry-detail");
const skipLink = document.querySelector(".skip-link");
const categoryLinks = document.querySelectorAll(".category-nav [data-class]");
const pageTitle = document.title;
let lastCatalogFocus = null;
let lastCatalogScroll = 0;
let loadedFilterKey = null;
const filterForm = document.getElementById("catalog-filters");
const searchQuery = document.getElementById("search-query");
const categoryFilter = document.getElementById("category-filter");
const pollinationFilter = document.getElementById("pollination-filter");
const coldFilterInput = document.getElementById("cold-filter");
const classFilter = document.getElementById("class-filter");
const harvestFilter = document.getElementById("harvest-filter");
const potFilter = document.getElementById("pot-filter");
const FILTER_KEYS = ["q","category","pollination","cold_at_c","catalog_class","harvest_month","pot_suitability"];
const emptyFilters = () => Object.fromEntries(FILTER_KEYS.map(key=>[key,""]));
const POLLINATION_FILTERS = new Set(["autofertile", "incrociata"]);
const COLD_FILTER_PATTERN = /^-?\d{1,2}(?:\.\d{1,2})?$/;
function normalizeCold(value) {
  const raw = value.trim();
  if (!COLD_FILTER_PATTERN.test(raw)) return "";
  const numeric = Number(raw);
  return numeric >= -90 && numeric <= 70 ? String(numeric) : "";
}
const clearFilters = document.getElementById("clear-filters");
const categoryHint = document.getElementById("category-hint");
const advancedFilters = document.getElementById("advanced-filters");
const ADVANCED_KEYS = ["category", "pollination", "cold_at_c", "harvest_month", "pot_suitability"];

const state = {
  loading: false, items: [], nextCursor: null, hasLoaded: false,
  error: false, restartRequired: false, filterError: "", seenIds: new Set(), seenCursors: new Set(),
  applied: emptyFilters(), revision: 0
};
let detailRequest = null;
let catalogRequest = null;


function updateUi() {
  const showMore = state.hasLoaded && !state.error && Boolean(state.nextCursor);
  grid.setAttribute("aria-busy", String(state.loading));
  moreButton.hidden = !showMore;
  moreButton.disabled = state.loading;
  retryButton.hidden = !state.error || Boolean(state.filterError);
  retryButton.disabled = state.loading;
  retryButton.textContent = state.restartRequired ? "Ricarica risultati" : "Riprova";
  if (state.loading) status.textContent = state.items.length ? "Caricamento di altre piante…" : "Caricamento del catalogo…";
  else if (state.filterError) status.textContent = state.filterError;
  else if (state.restartRequired) status.textContent = "La pagina successiva non è più disponibile. Ricarica i risultati per continuare; i filtri in modifica verranno conservati.";
  else if (state.error) status.textContent = state.items.length
    ? "Non è stato possibile caricare altre piante. Puoi riprovare; quelle già caricate sono conservate."
    : "Il catalogo non è disponibile al momento. Riprova.";
  else if (!state.items.length && state.hasLoaded) status.textContent =
    Object.values(state.applied).some(Boolean)
      ? "Nessuna pianta corrisponde ai filtri applicati."
      : "Non ci sono ancora piante pubblicate.";
  else status.textContent = state.items.length === 1 ? "1 pianta mostrata" : state.items.length + " piante mostrate";
}

async function loadPage() {
  if (state.filterError || state.loading || (state.hasLoaded && !state.error && !state.nextCursor)) return;
  const cursor = state.nextCursor;
  if (cursor && state.seenCursors.has(cursor)) {
    state.restartRequired = true;
    state.error = true;
    updateUi();
    return;
  }
  const revision = state.revision;
  const controller = new AbortController();
  catalogRequest = controller;
  state.loading = true;
  state.error = false;
  updateUi();
  try {
    const url = new URL("/api/v1/catalog", location.origin);
    url.searchParams.set("limit", "20");
    if (cursor) url.searchParams.set("cursor", cursor);
    for (const key of FILTER_KEYS) if (state.applied[key]) url.searchParams.set(key,state.applied[key]);
    const response = await fetch(url.href, {
      headers: { Accept: "application/json" }, cache: "no-store", signal: controller.signal
    });
    // A deployment may change the opaque cursor format while this tab is open.
    // Keep the current cards until the visitor explicitly reloads from page one.
    if (response.status === 400 && revision === state.revision && !controller.signal.aborted) {
      if (cursor) {
        state.restartRequired = true;
        state.error = true;
      } else {
        state.filterError = "I filtri applicati non sono validi. Modificali o azzerali.";
      }
      return;
    }
    if (!response.ok) throw new Error("Catalog HTTP error");
    const body = await response.json();
    if (revision !== state.revision || controller.signal.aborted) return;
    if (!Array.isArray(body.items) ||
        !(body.nextCursor === null || typeof body.nextCursor === "string") ||
        body.items.some(item => !item || typeof item.id !== "string" || !item.id)) {
      throw new Error("Invalid catalog response");
    }
    if (body.nextCursor && (body.nextCursor === cursor || state.seenCursors.has(body.nextCursor))) {
      state.restartRequired = true;
      state.error = true;
      return;
    }
    const added = [];
    for (const item of body.items) {
      if (!state.seenIds.has(item.id)) {
        state.seenIds.add(item.id);
        added.push(item);
      }
    }
    state.items.push(...added);
    for (const item of added) grid.append(plantCard(item, openDetails));
    if (cursor) state.seenCursors.add(cursor);
    state.nextCursor = body.nextCursor;
    state.hasLoaded = true;
  } catch {
    if (revision === state.revision && !controller.signal.aborted) state.error = true;
  } finally {
    if (revision === state.revision) {
      state.loading = false;
      catalogRequest = null;
      updateUi();
    }
  }
}

// SQLite NOCASE only folds ASCII, so the selector must not merge Unicode categories.
function categoryKey(value) {
  return value.replace(/[A-Z]/g, letter => letter.toLowerCase());
}

function selectedCategory(value) {
  const match = Array.from(categoryFilter.options)
    .find(option => categoryKey(option.value) === categoryKey(value));
  if (value && !match) categoryFilter.add(new Option(value, value));
  categoryFilter.value = match ? match.value : value;
}

function searchProblem(value) {
  if (value.length > 80 || /[\u0000-\u001f\u007f]/u.test(value)) return "La ricerca deve contenere al massimo 80 caratteri e una sola riga.";
  if (value === "#") return "Inserisci il codice dopo #.";
  if (!value.startsWith("#") && value.split(/\s+/u).length > 12) return "Inserisci al massimo 12 parole.";
  return "";
}
function categoryProblem(value) {
  return value.length > 120 || /[\u0000-\u001f\u007f]/u.test(value) ? "Categoria non valida: selezionala di nuovo o azzera i filtri." : "";
}
function filtersFromUrl() {
  const params = new URL(location.href).searchParams;
  const filters = {
    q: (params.get("q") || "").trim(),
    category: (params.get("category") || "").trim(),
    pollination: POLLINATION_FILTERS.has(params.get("pollination")) ? params.get("pollination") : "",
    cold_at_c: normalizeCold(params.get("cold_at_c") || ""),
    catalog_class: Object.hasOwn(CLASS_LABELS,params.get("catalog_class")) ? params.get("catalog_class") : "",
    harvest_month: /^(?:[1-9]|1[0-2])$/.test(params.get("harvest_month")||"") ? params.get("harvest_month") : "",
    pot_suitability: Object.hasOwn(POT_LABELS,params.get("pot_suitability")) ? params.get("pot_suitability") : ""
  };
  // Do not turn a malformed shared link into a broader catalog search.
  // Empty fields are equivalent to no filter in a browser URL.
  const duplicated=FILTER_KEYS.some(key=>params.getAll(key).length>1);
  const invalid=["pollination","cold_at_c","catalog_class","harvest_month","pot_suitability"]
    .some(key=>Boolean(params.get(key))&&!filters[key]);
  return {filters,problem:duplicated||invalid?"Il link contiene filtri non validi o duplicati. Correggili e applicali, oppure azzerali.":""};
}

function applyUrlFilters() {
  const {filters,problem}=filtersFromUrl();
  const key = JSON.stringify([filters, problem]);
  if (loadedFilterKey === key) return;
  if (problem || ADVANCED_KEYS.some(key => filters[key]) ||
      (filters.catalog_class && !Array.from(categoryLinks).some(link => link.dataset.class === filters.catalog_class))) advancedFilters.open = true;
  applyFilters(filters,{syncControls:true,urlProblem:problem});
}

function applyFilters(filters, { writeHistory = false, syncControls = false, urlProblem = "" } = {}) {
  if (catalogRequest) catalogRequest.abort();
  state.revision++;
  state.loading = false;
  state.error = false;
  state.restartRequired = false;
  state.filterError = urlProblem || searchProblem(filters.q) || categoryProblem(filters.category);
  state.items = [];
  state.nextCursor = null;
  state.hasLoaded = false;
  state.seenIds.clear();
  state.seenCursors.clear();
  state.applied = { ...emptyFilters(), ...filters };
  loadedFilterKey = JSON.stringify([state.applied, urlProblem]);
  for (const link of categoryLinks) {
    if (link.dataset.class === filters.catalog_class && !urlProblem) link.setAttribute("aria-current", "true");
    else link.removeAttribute("aria-current");
  }
  grid.replaceChildren();
  if (syncControls) {
    searchQuery.value = filters.q;
    searchQuery.setCustomValidity("");
    selectedCategory(categoryProblem(filters.category) ? "" : filters.category);
    pollinationFilter.value = filters.pollination;
    coldFilterInput.value = filters.cold_at_c;
    classFilter.value = filters.catalog_class;
    harvestFilter.value = filters.harvest_month;
    potFilter.value = filters.pot_suitability;
  }
  if (writeHistory) {
    const next = new URL(location.href);
    for (const key of FILTER_KEYS) {
      if (filters[key]) next.searchParams.set(key, filters[key]);
      else next.searchParams.delete(key);
    }
    if (next.href !== location.href) history.pushState(null, "", next);
  }
  updateUi();
  loadPage();
}

async function loadCategories() {
  try {
    const response = await fetch("/api/v1/catalog/categories", {
      headers: { Accept: "application/json" }, cache: "no-store"
    });
    if (!response.ok) throw new Error("Categories HTTP error");
    const body = await response.json();
    if (!Array.isArray(body.categories) || body.categories.length > 200 ||
        body.categories.some(value => typeof value !== "string" || !value || value.length > 120)) {
      throw new Error("Invalid categories response");
    }
    // Preserve a category the user selected while the request was in flight.
    const selected = categoryFilter.value;
    const match = body.categories.find(category => categoryKey(category) === categoryKey(selected));
    const options = [new Option("Tutte le categorie", "")];
    for (const category of body.categories) options.push(new Option(category, category));
    if (selected && !match) options.push(new Option(selected, selected));
    categoryFilter.replaceChildren(...options);
    categoryFilter.value = match || selected;
    categoryHint.textContent = "";
  } catch {
    categoryHint.textContent = "Categorie non disponibili: la ricerca per nome rimane utilizzabile.";
  }
}


function catalogUrl() {
  const url = new URL(location.href);
  url.searchParams.delete("pianta");
  url.hash = "";
  return url;
}

function openDetails(id, link) {
  lastCatalogFocus = link;
  lastCatalogScroll = window.scrollY;
  const url = catalogUrl();
  url.searchParams.set("pianta", id);
  history.pushState({ catalogDetail: true }, "", url);
  renderRoute();
}

function returnToCatalog(event) {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  if (history.state?.catalogDetail) history.back();
  else {
    history.replaceState(null, "", catalogUrl());
    renderRoute();
  }
}

function renderRoute({ initial = false } = {}) {
  const params = new URL(location.href).searchParams;
  if (params.has("pianta")) {
    catalog.hidden = true;
    detail.hidden = false;
    skipLink.href = "#plant-detail";
    skipLink.textContent = "Vai ai dettagli";
    backCatalog.href = catalogUrl().href;
    showDetails(params.getAll("pianta").length === 1 ? params.get("pianta") : "");
    if (!initial) {
      detailTitle.focus({ preventScroll: true });
      window.scrollTo({ top: 0, behavior: "instant" });
    }
  } else {
    const wasDetail = !detail.hidden;
    detailRequest?.abort();
    detailRequest = null;
    detail.hidden = true;
    detailBody.replaceChildren();
    catalog.hidden = false;
    skipLink.href = "#catalogo";
    skipLink.textContent = "Vai al catalogo";
    document.title = pageTitle;
    applyUrlFilters();
    if (wasDetail) {
      if (lastCatalogFocus?.isConnected) {
        lastCatalogFocus.focus({ preventScroll: true });
        window.scrollTo({ top: lastCatalogScroll, behavior: "instant" });
      } else {
        document.getElementById("catalog-title").focus({ preventScroll: true });
        window.scrollTo({ top: 0, behavior: "instant" });
      }
    }
  }
}

async function showDetails(id) {
  detailRequest?.abort();
  detailRequest = null;
  detailTitle.textContent = "Dettagli della pianta";
  document.title = pageTitle;
  retryDetail.hidden = true;
  detailBody.setAttribute("aria-busy", "false");
  // Use the same identifier contract as the public Worker route.
  if (!/^[A-Za-z0-9_-]{1,96}$/.test(id || "")) {
    detailBody.replaceChildren(node("p", "detail-notice", "Il collegamento alla pianta non è valido."));
    return;
  }
  const controller = new AbortController();
  detailRequest = controller;
  detailBody.setAttribute("aria-busy", "true");
  detailBody.replaceChildren(node("p", "detail-notice", "Caricamento dettagli…"));
  try {
    const response = await fetch("/api/v1/catalog/" + encodeURIComponent(id), {
      signal: controller.signal, cache: "no-store", headers: { Accept: "application/json" }
    });
    if (controller.signal.aborted || detailRequest !== controller || detail.hidden) return;
    if (response.status === 404) {
      detailBody.replaceChildren(node("p", "detail-notice", "Questa pianta non è più disponibile nel catalogo."));
      return;
    }
    if (!response.ok) throw new Error("Detail HTTP error");
    const item = await response.json();
    if (!item || item.id !== id) throw new Error("Invalid detail response");
    if (controller.signal.aborted || detailRequest !== controller || detail.hidden) return;
    const name = typeof item.taxon_name === "string" && item.taxon_name.trim() ? item.taxon_name.trim() : "Nome non disponibile";
    detailTitle.textContent = name;
    document.title = name + " — Piantee";
    detailBody.replaceChildren(plantDetail(item));
  } catch {
    if (controller.signal.aborted || detailRequest !== controller) return;
    detailBody.replaceChildren(node("p", "detail-notice", "Impossibile caricare i dettagli. Riprova."));
    retryDetail.hidden = false;
  } finally {
    if (detailRequest === controller) detailBody.setAttribute("aria-busy", "false");
  }
}

moreButton.addEventListener("click", loadPage);
retryButton.addEventListener("click", () => {
  if (state.restartRequired) applyFilters(state.applied);
  else loadPage();
});
searchQuery.addEventListener("input",()=>searchQuery.setCustomValidity(""));
filterForm.addEventListener("invalid", event => {
  if (advancedFilters.contains(event.target)) advancedFilters.open = true;
}, true);
filterForm.addEventListener("submit", event => {
  event.preventDefault();
  const term=searchQuery.value.trim();
  const problem=searchProblem(term);
  if(problem) {
    searchQuery.setCustomValidity(problem);
    searchQuery.reportValidity();
    return;
  }
  applyFilters({
    q: term,
    category: categoryFilter.value.trim(),
    pollination: pollinationFilter.value,
    cold_at_c: coldFilterInput.value === "" ? "" : normalizeCold(String(coldFilterInput.valueAsNumber)),
    catalog_class: classFilter.value, harvest_month: harvestFilter.value, pot_suitability: potFilter.value
  }, { writeHistory: true });
});
clearFilters.addEventListener("click", () => {
  applyFilters(emptyFilters(), { writeHistory: true, syncControls: true });
});
window.addEventListener("popstate", () => renderRoute());
backCatalog.addEventListener("click", returnToCatalog);
skipLink.addEventListener("click", event => {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  // Moving focus within a page must not add a history entry between catalog and detail.
  const heading = detail.hidden ? document.getElementById("catalog-title") : detailTitle;
  heading.focus({ preventScroll: true });
  heading.scrollIntoView({ block: "start" });
});
retryDetail.addEventListener("click", () => showDetails(new URL(location.href).searchParams.get("pianta")));

advancedFilters.open = false;
renderRoute({ initial: true });
loadCategories();
