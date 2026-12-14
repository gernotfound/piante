function node(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined && text !== null) element.textContent = String(text);
  return element;
}

function text(value) {
  return typeof value === "string" ? value.trim() : "";
}

function httpsImageUrl(raw,detail=false) {
  // Internally managed covers are referenced by an opaque UUID and version.
  // Never accept an arbitrary relative URL or expose the private image route.
  if(typeof raw==="string"&&/^\/api\/v1\/catalog\/photos\/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\/[1-9][0-9]{0,15}\/thumbnail$/.test(raw))
    return detail?raw.replace(/thumbnail$/,"image"):raw;
  try {
    const url = new URL(String(raw));
    return url.protocol === "https:" ? url.href : "";
  } catch {
    return "";
  }
}

function plantImage(record, detail = false) {
  const wrapper = node("div", "plant-image");
  const imageUrl = httpsImageUrl(record.photo_url,detail);
  if (!imageUrl) {
    wrapper.classList.add("is-placeholder");
    wrapper.textContent = "Fotografia non disponibile";
    return wrapper;
  }
  const image = document.createElement("img");
  image.alt = "Fotografia di " + (text(record.taxon_name) || "pianta");
  image.loading = detail ? "eager" : "lazy";
  image.decoding = "async";
  image.referrerPolicy = "no-referrer";
  image.addEventListener("error", () => {
    wrapper.classList.add("is-placeholder");
    wrapper.replaceChildren(node("span", "", "Fotografia non disponibile"));
  }, { once: true });
  image.src = imageUrl;
  wrapper.append(image);
  return wrapper;
}

const CLASS_LABELS = Object.freeze({"fruit":"Piante da frutto","fruit_citrus":"Agrumi","fruit_tropical":"Tropicali e subtropicali","fruit_mediterranean":"Mediterranee","fruit_temperate":"Temperate","fruit_berries":"Piccoli frutti","vegetable":"Orto e tuberi","other":"Altre piante"});
const POT_LABELS = Object.freeze({"suitable":"Adatta","conditional":"Adatta con accorgimenti","not_recommended":"Non consigliata"});
const MONTH_LABELS = Object.freeze(["Gennaio","Febbraio","Marzo","Aprile","Maggio","Giugno","Luglio","Agosto","Settembre","Ottobre","Novembre","Dicembre"]);
function classLabel(value) { return Object.hasOwn(CLASS_LABELS,value) ? CLASS_LABELS[value] : ""; }
function potLabel(value) { return Object.hasOwn(POT_LABELS,value) ? POT_LABELS[value] : ""; }
function harvestLabel(months) {
  return Array.isArray(months) ? months.filter(month=>Number.isInteger(month)&&month>=1&&month<=12).map(month=>MONTH_LABELS[month-1]).join(", ") : "";
}
function botanicalName(record) {
  return [text(record.scientific_name), text(record.cultivar_name)].filter(Boolean).join(" · ");
}

const ICON_PATHS = Object.freeze({
  cold: "M10 14.5V5a2 2 0 0 1 4 0v9.5a4 4 0 1 1-4 0ZM12 10v7m0 0a1 1 0 1 0 0 2 1 1 0 0 0 0-2",
  light: "M12 2v3m0 14v3M2 12h3m14 0h3M5 5l2 2m10 10 2 2M19 5l-2 2M7 17l-2 2M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10",
  pot: "M5 10h14l-2 10H7L5 10Zm-1 0h16M12 10V4m0 3C8 7 6 5 6 2c4 0 6 2 6 5Zm0-1c0-3 2-4 5-4 0 3-2 4-5 4Z",
  harvest: "M4 5h16v16H4V5ZM8 2v6m8-6v6M4 10h16m-12 5h2m4 0h2"
});

function botanicalIcon(name) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("class", "botanical-icon");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", ICON_PATHS[name]);
  svg.append(path);
  return svg;
}

function plantCard(record, onDetails) {
  const article = node("article", "plant-card");
  const link = node("a", "plant-link");
  const url = new URL(location.href);
  url.searchParams.set("pianta", record.id);
  url.hash = "";
  link.href = url.href;
  link.setAttribute("aria-label", "Dettagli di " + (text(record.taxon_name) || "questa pianta") + (text(record.code) ? ", #" + record.code : ""));
  link.addEventListener("click", event => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    onDetails(record.id, link);
  });
  const content = node("div", "plant-content");
  content.append(node("h2", "", text(record.taxon_name) || "Nome non disponibile"));
  const subtitle = botanicalName(record);
  if (subtitle) content.append(node("p", "plant-subtitle", subtitle));
  const category = classLabel(record.catalog_class) || text(record.category);
  if (category) content.append(node("p", "plant-category", category));
  const cold = temperature(text(record.cultivar_name) ? record.cultivar_cold_min_c : record.taxon_cold_min_c);
  if (cold) {
    const indicator = node("span", "plant-temperature");
    indicator.append(botanicalIcon("cold"), node("span", "", "Min. " + cold));
    content.append(indicator);
  }
  const meta = node("div", "plant-meta");
  if (text(record.code)) meta.append(node("span", "plant-code", "#" + record.code));
  const arrow = node("span", "plant-arrow", "↗");
  arrow.setAttribute("aria-hidden", "true");
  meta.append(arrow);
  content.append(meta);
  link.append(plantImage(record), content);
  article.append(link);
  return article;
}

function temperature(value) {
  return typeof value === "number" && Number.isFinite(value)
    ? new Intl.NumberFormat("it-IT", { maximumFractionDigits: 2 }).format(value) + " °C" : "";
}

function detailSection(title, fields) {
  const rows = fields.filter(([, value]) => text(value));
  if (!rows.length) return null;
  const section = node("section", "detail-section");
  section.append(node("h2", "", title));
  const list = node("dl", "detail-specs");
  for (const [label, value] of rows) {
    const row = node("div", "spec-row");
    row.append(node("dt", "", label), node("dd", "", value));
    list.append(row);
  }
  section.append(list);
  return section;
}

function plantDetail(item) {
  const fragment = document.createDocumentFragment();
  const top = node("div", "detail-top");
  const intro = node("div", "detail-intro");
  const category = classLabel(item.catalog_class) || text(item.category);
  if (category) intro.append(node("p", "eyebrow", category));
  if (text(item.scientific_name)) intro.append(node("p", "detail-scientific", item.scientific_name));
  if (text(item.cultivar_name)) intro.append(node("p", "detail-cultivar", "Cultivar: " + item.cultivar_name));
  if (text(item.code)) intro.append(node("p", "plant-code", "#" + item.code));
  if (text(item.summary)) intro.append(node("p", "detail-summary", item.summary));
  const facts = node("div", "detail-facts");
  const cultivar = Boolean(text(item.cultivar_name));
  for (const [icon, label, value] of [
    ["cold", cultivar ? "Minima della cultivar" : "Minima della specie o gruppo", temperature(cultivar ? item.cultivar_cold_min_c : item.taxon_cold_min_c)],
    ["light", "Luce", text(item.light)],
    ["pot", "Coltivazione in vaso", potLabel(item.pot_suitability)],
    ["harvest", "Mesi indicativi di raccolta", harvestLabel(item.harvest_months)]
  ]) {
    if (!value) continue;
    const fact = node("div", "detail-fact");
    fact.append(botanicalIcon(icon), node("span", "", label), node("strong", "", value));
    facts.append(fact);
  }
  if (facts.childElementCount) intro.append(facts);
  top.append(plantImage(item, true), intro);
  fragment.append(top);
  const sections = node("div", "detail-sections");
  const story = node("div", "detail-story");
  if (text(item.taxon_description) && text(item.taxon_description) !== text(item.summary)) {
    const description = node("section", "detail-section");
    description.append(node("h2", "", "Descrizione botanica"), node("p", "", item.taxon_description));
    story.append(description);
  }
  for (const section of [
    detailSection("Coltivazione", [
      ["Crescita", item.growth_habit], ["Luce", item.light], ["Acqua", item.water],
      ["Coltivazione in vaso", potLabel(item.pot_suitability)],
      ["Accorgimenti per la coltivazione in vaso", item.pot_notes],
      ["Mesi indicativi di raccolta", harvestLabel(item.harvest_months)]
    ]),
    detailSection("Caratteristiche del frutto", [["Frutto", item.cultivar_fruit_notes]])
  ]) if (section) story.append(section);
  const specs = detailSection("Caratteristiche botaniche", [
    ["Nome scientifico", item.scientific_name], ["Cultivar", item.cultivar_name],
    ["Gruppo del catalogo", classLabel(item.catalog_class)], ["Categoria", item.category],
    ["Nomi alternativi", Array.isArray(item.taxon_aliases) ? item.taxon_aliases.join(", ") : ""],
    ["Impollinazione della specie o gruppo", item.taxon_pollination],
    ["Temperatura minima indicata per la specie o gruppo", temperature(item.taxon_cold_min_c)],
    ["Impollinazione della cultivar", item.cultivar_pollination],
    ["Temperatura minima indicata per la cultivar", temperature(item.cultivar_cold_min_c)]
  ]);
  if (story.childElementCount) sections.append(story);
  if (specs) sections.append(specs);
  if (sections.childElementCount === 2) sections.classList.add("has-columns");
  if (sections.childElementCount) fragment.append(sections);
  return fragment;
}

export { node, text, plantImage, plantCard, plantDetail, temperature, CLASS_LABELS, POT_LABELS, MONTH_LABELS, classLabel, potLabel, harvestLabel };
