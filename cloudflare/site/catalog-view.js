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
  image.loading = "lazy";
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

function plantCard(record, onDetails) {
  const article = node("article", "plant-card");
  const content = node("div", "plant-content");
  const title = node("h3", "", text(record.taxon_name) || "Nome non disponibile");
  const category = classLabel(record.catalog_class) || text(record.category);
  if (category) content.append(node("p", "plant-category", category));
  content.append(title);
  const subtitle = botanicalName(record);
  if (subtitle) content.append(node("p", "plant-subtitle", subtitle));
  const description = text(record.summary) || text(record.taxon_description);
  if (description) content.append(node("p", "plant-description", description));
  if (text(record.code)) content.append(node("span", "plant-code", "#" + record.code));
  const details = node("button", "button button-secondary", "Dettagli");
  details.type = "button";
  details.setAttribute("aria-label", "Dettagli di " + (text(record.taxon_name) || "questa pianta"));
  details.addEventListener("click", () => onDetails(record.id));
  content.append(details);
  article.append(plantImage(record), content);
  return article;
}


function temperature(value) {
  return typeof value === "number" && Number.isFinite(value)
    ? new Intl.NumberFormat("it-IT", { maximumFractionDigits: 2 }).format(value) + " °C" : "";
}

function detailField(label, value) {
  const valueText = text(value);
  if (!valueText) return null;
  const fragment = document.createDocumentFragment();
  fragment.append(node("p", "detail-label", label), node("p", "", valueText));
  return fragment;
} 

export { node, text, plantImage, plantCard, temperature, detailField, CLASS_LABELS, POT_LABELS, MONTH_LABELS, classLabel, potLabel, harvestLabel };
