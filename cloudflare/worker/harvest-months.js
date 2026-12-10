import { Invalid, Conflict, NotFound, respond, text } from "./admin-write-common.js";
import { aliasKey, readAliases } from "./catalog-traits.js";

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

export const aliasesProjection = "(SELECT json_group_array(alias) FROM taxon_aliases WHERE taxon_id=taxa.id) AS aliases";
export function normalizeAliases(values) {
  if(!Array.isArray(values)||values.length>20)throw new Invalid();
  const aliases=values.map(value=>{
    const alias=text(value,120,true);
    if(/[\r\n\t]/u.test(alias)||!aliasKey(alias).trim())throw new Invalid();
    return alias;
  });
  if(new Set(aliases.map(aliasKey)).size!==aliases.length)throw new Invalid();
  return aliases.sort();
}
export async function patchProfileLists(db, { parent, id, expected, months, aliases, updateSql, updateArgs }) {
  const { table, foreignKey } = config(parent);
  const guard = `EXISTS (SELECT 1 FROM ${parent} WHERE id=? AND version=?)`;
  // Every child mutation is conditional on the same parent CAS. The parent
  // version changes last, inside one D1 batch, so stale requests touch no months.
  const statements = [], expectedWrites=[];
  if(months!==undefined) {
    statements.push(db.prepare(`DELETE FROM ${table} WHERE ${foreignKey}=? AND ${guard}`).bind(id,id,expected));
    expectedWrites.push(null);
    for(const month of months) {
      statements.push(db.prepare(`INSERT INTO ${table} (${foreignKey},month) SELECT ?,? WHERE ${guard}`).bind(id,month,id,expected));
      expectedWrites.push(1);
    }
  }
  if(aliases!==undefined) {
    if(parent!=="taxa")throw new Error("Aliases require a taxon");
    statements.push(db.prepare(`DELETE FROM taxon_aliases WHERE taxon_id=? AND ${guard}`).bind(id,id,expected));
    expectedWrites.push(null);
    for(const alias of aliases) {
      statements.push(db.prepare(`INSERT INTO taxon_aliases (taxon_id,alias,alias_key) SELECT ?,?,? WHERE ${guard}`).bind(id,alias,aliasKey(alias),id,expected));
      expectedWrites.push(1);
    }
  }
  statements.push(db.prepare(updateSql).bind(...updateArgs));
  expectedWrites.push(1);
  const projection=["version",...(months!==undefined?[harvestMonthsProjection(parent)]:[]),...(aliases!==undefined?[aliasesProjection]:[])].join(", ");
  statements.push(db.prepare(`SELECT ${projection} FROM ${parent} WHERE id=? LIMIT 1`).bind(id));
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
  const receipt={id,version:expected+1};
  if(months!==undefined)receipt.harvest_months=months;
  if(aliases!==undefined)receipt.aliases=aliases;
  if(writes.some((n,i)=>expectedWrites[i]!==null&&n!==expectedWrites[i]) ||
      readback[0]?.version!==receipt.version ||
      (months!==undefined&&JSON.stringify(storedHarvestMonths(readback[0].harvest_months))!==JSON.stringify(months)) ||
      (aliases!==undefined&&JSON.stringify(readAliases(readback[0].aliases))!==JSON.stringify(aliases))) {
    throw new Error("Botanical profile postcondition mismatch");
  }
  return respond(receipt);
}
