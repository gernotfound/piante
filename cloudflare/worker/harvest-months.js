import { Invalid, Conflict, NotFound, respond } from "./admin-write-common.js";

const MONTH_TABLES = Object.freeze({
  taxa: { table: "taxon_harvest_months", foreignKey: "taxon_id" },
  cultivars: { table: "cultivar_harvest_months", foreignKey: "cultivar_id" }
});
function config(parent) {
  if (!Object.hasOwn(MONTH_TABLES, parent)) throw new Error("Unsupported harvest parent");
  return MONTH_TABLES[parent];
}
function validMonths(months) {
  return Array.isArray(months) && months.length <= 12 &&
    months.every(month => Number.isInteger(month) && month >= 1 && month <= 12) &&
    new Set(months).size === months.length;
}
export function normalizeHarvestMonths(months) {
  if (!validMonths(months)) throw new Invalid();
  return [...months].sort((a,b) => a-b);
}
export function harvestMonthsProjection(parent) {
  const { table, foreignKey } = config(parent);
  return `(SELECT group_concat(month) FROM ${table} WHERE ${foreignKey}=${parent}.id) AS harvest_months`;
}
export function storedHarvestMonths(raw) {
  if (raw === null) return [];
  if (typeof raw !== "string" || !/^(?:[1-9]|1[0-2])(?:,(?:[1-9]|1[0-2]))*$/.test(raw)) {
    throw new Error("Invalid stored harvest months");
  }
  const months = raw.split(",").map(Number);
  if (!validMonths(months)) throw new Error("Invalid stored harvest months");
  return months.sort((a,b) => a-b);
}

export async function patchHarvestMonths(db, { parent, id, expected, months, updateSql, updateArgs }) {
  const { table, foreignKey } = config(parent);
  const guard = `EXISTS (SELECT 1 FROM ${parent} WHERE id=? AND version=?)`;
  // Every child mutation is conditional on the same parent CAS. The parent
  // version changes last, inside one D1 batch, so stale requests touch no months.
  const statements = [
    db.prepare(`DELETE FROM ${table} WHERE ${foreignKey}=? AND ${guard}`).bind(id,id,expected),
    ...months.map(month => db.prepare(
      `INSERT INTO ${table} (${foreignKey},month) SELECT ?,? WHERE ${guard}`
    ).bind(id,month,id,expected)),
    db.prepare(updateSql).bind(...updateArgs),
    db.prepare(`SELECT version, ${harvestMonthsProjection(parent)} FROM ${parent} WHERE id=? LIMIT 1`).bind(id)
  ];
  const results = await db.batch(statements);
  if (!Array.isArray(results) || results.length !== statements.length || results.some(r => r?.success !== true)) {
    throw new Error("Unexpected harvest transaction");
  }
  const writes = results.slice(0,-1).map(result => result.meta?.changes);
  const readback = results.at(-1).results;
  if (!writes.every(n => Number.isSafeInteger(n) && n >= 0) || !Array.isArray(readback) || readback.length > 1) {
    throw new Error("Invalid harvest transaction result");
  }
  if (writes.at(-1) === 0) {
    if (writes.some(n => n !== 0)) throw new Error("Harvest CAS mismatch");
    if (!readback.length) throw new NotFound();
    if (readback[0].version !== expected) throw new Conflict();
    throw new Error("Unexpected harvest CAS result");
  }
  if (writes[0] > 12 || writes.slice(1).some(n => n !== 1) ||
      readback[0]?.version !== expected + 1 ||
      JSON.stringify(storedHarvestMonths(readback[0].harvest_months)) !== JSON.stringify(months)) {
    throw new Error("Harvest postcondition mismatch");
  }
  return respond({ id, version: expected + 1, harvest_months: months });
}
