export const CATALOG_CLASSES = Object.freeze(["fruit","fruit_citrus","fruit_tropical","fruit_mediterranean","fruit_temperate","fruit_berries","vegetable","other"]);
export const POT_SUITABILITY = Object.freeze(["suitable","conditional","not_recommended"]);

export function aliasKey(value) {
  return value.normalize("NFKD").replace(/\p{M}/gu,"").toLocaleLowerCase("it");
}
export function readAliases(raw) {
  if(typeof raw!=="string")throw new Error("Missing botanical aliases");
  const values=JSON.parse(raw);
  if(!Array.isArray(values)||values.length>20||
      values.some(value=>typeof value!=="string"||!value.trim()||value.length>120)||
      new Set(values.map(aliasKey)).size!==values.length)throw new Error("Invalid stored botanical aliases");
  return values.sort();
}
