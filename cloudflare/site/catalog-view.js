function node(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined && text !== null) element.textContent = String(text);
  return element;
}

function text(value) {
  return typeof value === "string" ? value.trim() : "";
}

function httpsImageUrl(raw) {
  try {
    const url = new URL(String(raw));
    return url.protocol === "https:" ? url.href : "";
  } catch {
    return "";
  }
}

function plantImage(record) {
  const wrapper = node("div", "plant-image");
  const imageUrl = httpsImageUrl(record.photo_url);
  if (!imageUrl) {
    wrapper.textContent = "Fotografia non disponibile";
    return wrapper;
  }
  const image = document.createElement("img");
  image.alt = "Fotografia di " + (text(record.taxon_name) || "pianta");
  image.loading = "lazy";
  image.decoding = "async";
  image.referrerPolicy = "no-referrer";
  image.addEventListener("error", () => {
    wrapper.replaceChildren(node("span", "", "Fotografia non disponibile"));
  }, { once: true });
  image.src = imageUrl;
  wrapper.append(image);
  return wrapper;
}

function botanicalName(record) {
  return [text(record.scientific_name), text(record.cultivar_name)].filter(Boolean).join(" · ");
}

function plantCard(record, onDetails) {
  const article = node("article", "plant-card");
  const content = node("div", "plant-content");
  const title = node("h3", "", text(record.taxon_name) || "Nome non disponibile");
  content.append(title);
  const subtitle = botanicalName(record);
  if (subtitle) content.append(node("p", "plant-subtitle", subtitle));
  const category = text(record.category);
  if (category) content.append(node("p", "plant-category", category));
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

export { node, text, plantImage, plantCard, temperature, detailField };
