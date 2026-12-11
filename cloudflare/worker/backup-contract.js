// Versioned logical export: explicit application tables and column order.
// The schema hash and contract are checked against the migrations in CI.
// Session records, provider tables, views and credentials are never exported.
export const BACKUP_FORMAT = "piantee-logical-backup-v1";
export const BACKUP_SCHEMA_VERSION = 9;
export const BACKUP_SCHEMA_SHA256 = "60adbe1d6f6162541ddce284dbe9e8a48592e6c803c766c1b8ae198c02b7bf32";
export const MAX_BACKUP_TABLE_ROWS = 5000;
export const MAX_BACKUP_TABLE_BYTES = 512_000;
export const MAX_BACKUP_PAYLOAD_BYTES = 1_000_000;
export const MAX_BACKUP_FILE_BYTES = 2_100_000;

function table(name, fields, primaryKey) {
  return Object.freeze({name, columns: Object.freeze(fields.split(" ").map(field => {
    const [name, type = "T"] = field.split(":");
    return Object.freeze({name, type});
  })), primaryKey: Object.freeze(primaryKey.split(" "))});
}

export const BACKUP_TABLES = Object.freeze([
  table("container_placements", "id container_id location_id placed_on created_at supersedes_id sequence_at sequence_id voided:I", "id"),
  table("cultivar_harvest_months", "cultivar_id month:I", "cultivar_id month"),
  table("cultivars", "id taxon_id name name_key fruit_notes cold_min_c:R cold_source_url cold_notes pollination created_at updated_at version:I pot_suitability pot_notes", "id"),
  table("cultivation_batches", "id kind request_digest receipt_json created_at", "id"),
  table("cultivation_containers", "id name capacity_l:R diameter_cm:R height_cm:R material substrate created_at updated_at version:I", "id"),
  table("cultivation_events", "id specimen_id kind event_on acquisition_source rootstock method scion_label flower_count:I fruit_count:I weight_g:R water_l:R product dose:R dose_unit target pollen_source outcome propagule_count:I health_status symptoms death_cause note created_at supersedes_id sequence_at sequence_id voided:I", "id"),
  table("cultivation_locations", "id parent_id name created_at updated_at version:I", "id"),
  table("journal_entries", "id specimen_id origin kind note event_on created_at", "id"),
  table("public_listings", "specimen_id summary photo_url published_at updated_at", "specimen_id"),
  table("seed_lots", "id taxon_id label source_details source_cultivar_label private_notes sown_on created_at updated_at version:I", "id"),
  table("specimen_code_reservations", "code specimen_id reserved_at", "code"),
  table("specimen_measurements", "id specimen_id measured_on height_cm:R stem_diameter_mm:R crown_width_cm:R created_at version:I", "id"),
  table("specimen_placements", "id specimen_id mode container_id location_id placed_on created_at supersedes_id sequence_at sequence_id voided:I", "id"),
  table("specimens", "id taxon_id cultivar_id seed_lot_id code display_label life_stage propagation_method source_details private_location internal_notes image_url sown_on created_at updated_at version:I", "id"),
  table("taxa", "id kind name name_key scientific_name category description growth_habit light water pollination cold_min_c:R cold_source_url cold_notes created_at updated_at version:I catalog_class pot_suitability pot_notes", "id"),
  table("taxon_aliases", "taxon_id alias alias_key", "taxon_id alias_key"),
  table("taxon_harvest_months", "taxon_id month:I", "taxon_id month"),
]);

export const BACKUP_SCHEMA_QUERY = "SELECT type,name,tbl_name,sql FROM main.sqlite_schema WHERE name NOT GLOB 'sqlite_*' AND name <> '_cf_KV' ORDER BY type,name";

export function backupTableQuery(table) {
  // All identifiers come from the reviewed constant above, never a request.
  // Encode integers exactly and finite REAL values with round-trip precision;
  // JSON numeric parsing in JS must not silently round SQLite values.
  const allowed = table.columns.map(({name,type}) => type === "R"
    ? "(typeof("+name+")='null' OR (typeof("+name+") IN ('real','integer') AND abs("+name+") <= 1.7976931348623157e308))"
    : "typeof("+name+") IN ('null','"+(type === "I" ? "integer" : "text")+"')").join(" AND ");
  const values = table.columns.map(({name,type}) => type === "I"
    ? "CAST("+name+" AS TEXT)"
    : type === "R" ? "CASE WHEN "+name+" IS NULL THEN NULL ELSE printf('%!.17g',"+name+") END"
    : name).join(",");
  // A bounded sample detects overflow, not a truncated successful export.
  // Return at most one small JSON array per table; skip aggregate construction
  // if the sample contains invalid types or would exceed its byte budget.
  return "WITH sample AS MATERIALIZED (SELECT CASE WHEN "+allowed+" THEN json_array("+values+") ELSE NULL END AS row_json FROM main."+table.name+
    " ORDER BY "+table.primaryKey.join(",")+" LIMIT "+(MAX_BACKUP_TABLE_ROWS+1)+
    "), stats AS (SELECT count(*) AS n, count(row_json) AS valid, coalesce(sum(length(CAST(row_json AS BLOB))+1),0)+2 AS bytes FROM sample) "+
    "SELECT n, valid, bytes, CASE WHEN n <= "+MAX_BACKUP_TABLE_ROWS+" AND valid=n AND bytes <= "+MAX_BACKUP_TABLE_BYTES+
    " THEN (SELECT json_group_array(json(row_json)) FROM sample) ELSE NULL END AS payload FROM stats";
}
