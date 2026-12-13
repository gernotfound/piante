import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const migration=readFileSync(new URL("../../cloudflare/migrations/0012_optional_specimen_taxon.sql",import.meta.url),"utf8");
export async function applyOptionalTaxon(rawDb){
  // The migration separates complete statements with a blank line; triggers
  // contain internal semicolons. Use one D1 batch, including the deferred FK check.
  const statements=migration.split(/\r?\n/).filter(l=>!l.startsWith("--")).join("\n").trim().split(/\n\s*\n/).map(x=>x.trim());
  assert.equal(statements.length,146);
  assert.ok(statements.every(x=>x.endsWith(";")));
  const result=await rawDb.batch(statements.map(x=>rawDb.prepare(x.replace(/\r?\n/g," "))));
  assert.ok(result.every(x=>x.success));
}
