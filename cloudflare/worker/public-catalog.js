import { CATALOG_CLASSES, POT_SUITABILITY, aliasKey, readAliases } from "./catalog-traits.js";
import { storedHarvestMonths } from "./harvest-months.js";

const ID_PATTERN = /^[A-Za-z0-9_-]{1,96}$/;
const CURSOR_PATTERN = /^[A-Za-z0-9_-]{1,512}$/;
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 40;
const MAX_SEARCH_LENGTH = 80;
const MAX_CATEGORY_LENGTH = 120;
const MAX_CATEGORY_OPTIONS = 200;
const POLLINATION_VALUES = Object.freeze({ autofertile: "Autofertile", incrociata: "Impollinazione incrociata" });
const COLD_FILTER_PATTERN = /^-?\d{1,2}(?:\.\d{1,2})?$/;

// An explicit public allowlist provides a second defense if the SQL view evolves.
// Anonymous queries must never read private specimen, lot or journal tables.
const PUBLIC_FIELDS = [
  "id", "code", "taxon_name", "scientific_name", "taxon_kind",
  "category", "taxon_description", "growth_habit", "light", "water",
  "taxon_pollination", "taxon_cold_min_c", "cultivar_name", "cultivar_fruit_notes",
  "cultivar_cold_min_c", "cultivar_pollination", "summary", "photo_url", "published_at",
  "catalog_class", "pot_suitability", "pot_notes", "harvest_months", "taxon_aliases"
];
const PUBLIC_COLUMNS = PUBLIC_FIELDS.join(", ");
const QUALIFIED_PUBLIC_COLUMNS = PUBLIC_FIELDS.map(field => "catalog." + field).join(", ");

function publicRow(row) {
  if (!row || typeof row !== "object" ||
      typeof row.id !== "string" || !ID_PATTERN.test(row.id) ||
      typeof row.published_at !== "string" || row.published_at.length > 40) {
    throw new Error("Database returned an invalid public row");
  }
  const projected = {};
  for (const field of PUBLIC_FIELDS) {
    if (!Object.hasOwn(row, field)) throw new Error("Database omitted a public field");
    projected[field] = row[field];
  }
  if ((projected.catalog_class !== null && !CATALOG_CLASSES.includes(projected.catalog_class)) ||
      (projected.pot_suitability !== null && !POT_SUITABILITY.includes(projected.pot_suitability))) throw new Error("Invalid public botanical profile");
  projected.harvest_months = storedHarvestMonths(projected.harvest_months);
  projected.taxon_aliases = readAliases(projected.taxon_aliases);
  return projected;
}

// Only fixed fragments appear in SQL; user input always goes through bind().
// Category is owner-declared; do not infer a fruiting plant from its name or habit.
const FRUIT_PRIORITY_SQL = "CASE WHEN catalog_class IN ('fruit', 'fruit_citrus', 'fruit_tropical', 'fruit_mediterranean', 'fruit_temperate', 'fruit_berries') OR (catalog_class IS NULL AND category COLLATE NOCASE IN ('Fruttifere', 'Piante da frutto')) THEN 0 ELSE 1 END";
const ORDER_SQL = "ORDER BY fruit_priority ASC, published_at DESC, id DESC LIMIT ?";
const SEARCH_SQL = "(taxon_name LIKE ? ESCAPE '!' OR scientific_name LIKE ? ESCAPE '!' OR cultivar_name LIKE ? ESCAPE '!' OR code LIKE ? ESCAPE '!' OR taxon_name_key LIKE ? ESCAPE '!' OR cultivar_name_key LIKE ? ESCAPE '!' OR EXISTS (SELECT 1 FROM json_each(taxon_alias_keys) WHERE value LIKE ? ESCAPE '!'))";
// Taxon name, normalized name and aliases are shared by all specimens of the
// same taxon. Keep cultivar and code matching at the specimen level.
const TAXON_SEARCH_SQL = "(taxon_name LIKE ? ESCAPE '!' OR scientific_name LIKE ? ESCAPE '!' OR taxon_name_key LIKE ? ESCAPE '!' OR EXISTS (SELECT 1 FROM json_each(taxon_alias_keys) WHERE value LIKE ? ESCAPE '!'))";
const SPECIMEN_SEARCH_SQL = "(cultivar_name LIKE ? ESCAPE '!' OR code LIKE ? ESCAPE '!' OR cultivar_name_key LIKE ? ESCAPE '!')";
const CODE_SEARCH_SQL = "code LIKE ? ESCAPE '!'";
const AFTER_SQL = `(${FRUIT_PRIORITY_SQL} > ? OR (${FRUIT_PRIORITY_SQL} = ? AND (published_at < ? OR (published_at = ? AND id < ?))))`;
// Match only explicitly entered canonical text. A linked cultivar never inherits the
// taxon's pollination claim when its own value is missing.
const POLLINATION_SQL = "trim(CASE WHEN cultivar_name IS NOT NULL THEN cultivar_pollination ELSE taxon_pollination END) = ? COLLATE NOCASE";
// A linked cultivar with unknown resistance cannot inherit an unverified claim from its taxon.
const COLD_SQL = "(CASE WHEN cultivar_name IS NOT NULL THEN cultivar_cold_min_c ELSE taxon_cold_min_c END) <= ?";
const CATEGORIES_SQL = `SELECT MIN(category) AS category FROM public_catalog
  WHERE category IS NOT NULL AND trim(category) != ''
  GROUP BY category COLLATE NOCASE
  ORDER BY category COLLATE NOCASE, category LIMIT ?`;
const DETAIL_SQL = `SELECT ${PUBLIC_COLUMNS} FROM public_catalog WHERE id = ? LIMIT 1`;

export class InvalidInput extends Error {}

function parseLimit(params) {
  const raw = params.get("limit");
  if (raw === null) return DEFAULT_LIMIT;
  if (!/^[1-9][0-9]{0,1}$/.test(raw)) throw new InvalidInput("Invalid limit");
  const value = Number(raw);
  if (value > MAX_LIMIT) throw new InvalidInput("Page too large");
  return value;
}

function parseCursor(raw) {
  if (raw === null) return null;
  if (!CURSOR_PATTERN.test(raw)) throw new InvalidInput("Invalid cursor");
  try {
    const decoded = JSON.parse(atob(raw.replaceAll("-", "+").replaceAll("_", "/")));
    if (!Array.isArray(decoded) || decoded.length !== 4 || ![0, 1].includes(decoded[0]) ||
        typeof decoded[1] !== "string" || decoded[1].length < 1 || decoded[1].length > 40 ||
        typeof decoded[2] !== "string" || !ID_PATTERN.test(decoded[2]) ||
        typeof decoded[3] !== "string" || !/^[a-f0-9]{64}$/.test(decoded[3])) {
      throw new InvalidInput("Invalid cursor content");
    }
    return decoded;
  } catch {
    throw new InvalidInput("Invalid cursor encoding");
  }
}

// The digest binds continuation to the parsed filters, not to a user/session.
async function filterFingerprint(filters) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(filters)));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}
function encodeCursor(row, fingerprint) {
  return btoa(JSON.stringify([row.fruit_priority, row.published_at, row.id, fingerprint]))
    .replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

function optionalFilter(params, key, maxLength) {
  if (!params.has(key)) return null;
  const value = params.get(key).trim();
  if (!value || value.length > maxLength || /[\u0000-\u001f\u007f]/.test(value)) {
    throw new InvalidInput("Invalid filter");
  }
  return value;
}

export function parseListParams(params) {
  for (const key of params.keys()) {
    if (!["limit", "cursor", "q", "category", "pollination", "cold_at_c", "harvest_month", "pot_suitability", "catalog_class"].includes(key) || params.getAll(key).length !== 1) {
      throw new InvalidInput("Unknown or duplicated parameter");
    }
  }
  return {
    limit: parseLimit(params),
    cursor: parseCursor(params.get("cursor")),
    q: optionalSearch(params),
    category: optionalFilter(params, "category", MAX_CATEGORY_LENGTH),
    pollination: params.has("pollination") ? optionalPollination(params.get("pollination")) : null,
    coldAtC: params.has("cold_at_c") ? optionalCold(params.get("cold_at_c")) : null,
    harvestMonth: params.has("harvest_month") ? optionalMonth(params.get("harvest_month")) : null,
    potSuitability: optionalChoice(params, "pot_suitability", POT_SUITABILITY),
    catalogClass: optionalChoice(params, "catalog_class", CATALOG_CLASSES)
  };
}

function optionalSearch(params) {
  const value = optionalFilter(params, "q", MAX_SEARCH_LENGTH);
  if (value === "#" || (value && !value.startsWith("#") && value.split(/\s+/u).length > 12)) {
    throw new InvalidInput("Invalid search terms");
  }
  return value;
}
function optionalChoice(params,key,values) {
  if(!params.has(key))return null;
  const value=params.get(key);
  if(!values.includes(value))throw new InvalidInput("Invalid botanical filter");
  return value;
}
function optionalMonth(raw) {
  if(!/^(?:[1-9]|1[0-2])$/.test(raw))throw new InvalidInput("Invalid harvest month");
  return Number(raw);
}
function optionalPollination(value) {
  if (!Object.hasOwn(POLLINATION_VALUES, value)) throw new InvalidInput("Invalid pollination filter");
  return POLLINATION_VALUES[value];
}

function optionalCold(raw) {
  if (!COLD_FILTER_PATTERN.test(raw)) throw new InvalidInput("Invalid cold filter");
  const value = Number(raw);
  if (value < -90 || value > 70) throw new InvalidInput("Invalid cold range");
  return value;
}

// LIKE metacharacters are literal user text, not a user-controlled wildcard.
function literalLike(value) {
  return "%" + value.replace(/[!%_]/g, char => "!" + char) + "%";
}

export async function listCatalog(db, { limit, cursor, q, category, pollination, coldAtC, harvestMonth, potSuitability, catalogClass }) {
  const fingerprint = await filterFingerprint([q, category, pollination, coldAtC, harvestMonth, potSuitability, catalogClass]);
  if (cursor && cursor[3] !== fingerprint) throw new InvalidInput("Cursor belongs to different filters");
  const clauses = [];
  const binds = [];
  const search = [];
  if (q) {
    const codeOnly = q.startsWith("#");
    const term = codeOnly ? q.slice(1) : q;
    if (!term) throw new InvalidInput("Invalid code search");
    if(codeOnly) {
      search.push({ sql: CODE_SEARCH_SQL, binds: [literalLike(term)] });
    } else {
      // Limit bound parameters below D1's 100-parameter ceiling, including filters and cursor.
      const tokens=term.split(/\s+/u);
      if(tokens.length>12)throw new InvalidInput("Too many search words");
      // Repeating an identical AND predicate adds work (including alias scans),
      // not selectivity. Keep the original filters for cursor compatibility.
      for(const token of new Set(tokens)) {
        const pattern=literalLike(token);
        const key=literalLike(token.normalize("NFKC").toLocaleLowerCase("it"));
        const alias=aliasKey(token);
        const aliasPattern = alias ? literalLike(alias) : null;
        search.push({ sql: SEARCH_SQL, binds: [pattern,pattern,pattern,pattern,key,key,aliasPattern],
          taxonBinds: [pattern,pattern,key,aliasPattern], specimenBinds: [pattern,pattern,key] });
      }
    }
  }
  if (category) {
    clauses.push("category = ? COLLATE NOCASE");
    binds.push(category);
  }
  if (pollination) {
    clauses.push(POLLINATION_SQL);
    binds.push(pollination);
  }
  if (coldAtC !== null) {
    clauses.push(COLD_SQL);
    binds.push(coldAtC);
  }
  if (harvestMonth !== null) {
    clauses.push("instr(',' || harvest_months || ',', ',' || ? || ',') > 0");
    // D1 and node:sqlite may bind JS numbers as REAL; concatenating 1.0
    // would not match the stored integer month token "1".
    binds.push(String(harvestMonth));
  }
  if (potSuitability !== null) {
    clauses.push("pot_suitability = ?");
    binds.push(potSuitability);
  }
  if (catalogClass === "fruit") clauses.push(FRUIT_PRIORITY_SQL + " = 0");
  else if (catalogClass !== null) {
    clauses.push("catalog_class = ?");
    binds.push(catalogClass);
  }
  if (cursor) {
    clauses.push(AFTER_SQL);
    binds.push(cursor[0], cursor[0], cursor[1], cursor[1], cursor[2]);
  }
  let sql;
  if (search.length > 2) {
    // taxa.name_key is unique and public_catalog contains only published rows.
    // Pick a representative from the already-filtered candidates for each taxon.
    // This evaluates its alias projection and word matches once per taxon,
    // not once per specimen and word. The entire page remains one SQL snapshot.
    const taxonMatches = search.map((_, i) => TAXON_SEARCH_SQL + " AS match_" + i);
    const specimenMatches = search.map((_, i) => "(matches.match_" + i + " OR " + SPECIMEN_SEARCH_SQL + ")");
    binds.push(...search.flatMap(term => term.taxonBinds), ...search.flatMap(term => term.specimenBinds));
    sql = `WITH candidates AS MATERIALIZED (
      SELECT id, published_at, ${FRUIT_PRIORITY_SQL} AS fruit_priority,
        taxon_name_key, cultivar_name, cultivar_name_key, code
      FROM public_catalog ${clauses.length ? "WHERE " + clauses.join(" AND ") : ""}
    ), taxa_search AS MATERIALIZED (
      SELECT catalog.taxon_name_key, catalog.taxon_name, catalog.scientific_name, catalog.taxon_alias_keys
      FROM (SELECT MIN(id) AS id FROM candidates GROUP BY taxon_name_key) AS representatives
      JOIN public_catalog AS catalog ON catalog.id = representatives.id
    ), matches AS MATERIALIZED (
      SELECT taxon_name_key, ${taxonMatches.join(", ")} FROM taxa_search
    ), page AS MATERIALIZED (
      SELECT candidates.id, candidates.published_at, candidates.fruit_priority FROM candidates
      JOIN matches USING (taxon_name_key)
      WHERE ${specimenMatches.join(" AND ")}
      ${ORDER_SQL}
    )
    SELECT ${QUALIFIED_PUBLIC_COLUMNS}, page.fruit_priority
    FROM page JOIN public_catalog AS catalog ON catalog.id = page.id
    ORDER BY page.fruit_priority ASC, page.published_at DESC, page.id DESC`;
  } else {
    clauses.unshift(...search.map(term => term.sql));
    binds.unshift(...search.flatMap(term => term.binds));
    sql = `SELECT ${PUBLIC_COLUMNS}, ${FRUIT_PRIORITY_SQL} AS fruit_priority FROM public_catalog
      ${clauses.length ? "WHERE " + clauses.join(" AND ") : ""}
      ${ORDER_SQL}`;
  }
  const result = await db.prepare(sql).bind(...binds, limit + 1).all();
  if (result?.success !== true || !Array.isArray(result.results)) {
    throw new Error("Database returned an unexpected result");
  }
  const hasMore = result.results.length > limit;
  const page = result.results.slice(0, limit);
  const items = page.map(row => {
    if (![0, 1].includes(row?.fruit_priority)) throw new Error("Database returned an invalid priority");
    return publicRow(row);
  });
  return { items, nextCursor: hasMore ? encodeCursor(page[page.length - 1], fingerprint) : null };
}

export async function listCategories(db) {
  const result = await db.prepare(CATEGORIES_SQL).bind(MAX_CATEGORY_OPTIONS + 1).all();
  if (result?.success !== true || !Array.isArray(result.results) ||
      result.results.length > MAX_CATEGORY_OPTIONS) {
    throw new Error("Category list is not available");
  }
  const categories = result.results.map(row => {
    if (!row || typeof row.category !== "string" ||
        !row.category.trim() || row.category.length > MAX_CATEGORY_LENGTH) {
      throw new Error("Invalid category");
    }
    return row.category;
  });
  return { categories };
}

export async function getCatalogItem(db, id) {
  const row = await db.prepare(DETAIL_SQL).bind(id).first();
  if (row === null) return null;
  const publicRecord = publicRow(row);
  if (publicRecord.id !== id) throw new Error("Database returned an unexpected row");
  return publicRecord;
}
