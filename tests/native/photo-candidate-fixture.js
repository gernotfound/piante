import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const migration=readFileSync(new URL("../../cloudflare/migrations/0011_specimen_photos.sql",import.meta.url),"utf8");
export async function applyPhotoCandidate(rawDb){
  const statements=migration.split(/\r?\n/).filter(line=>!line.trimStart().startsWith("--")).join("\n")
    .split(/(?=^(?:CREATE (?:TABLE|(?:UNIQUE )?INDEX|TRIGGER|VIEW)|INSERT INTO|DROP VIEW)\b)/gm)
    .map(x=>x.trim()).filter(Boolean);
  assert.ok(statements.every(x=>x.endsWith(";")));
  const applied=await rawDb.batch(statements.map(x=>rawDb.prepare(x.replace(/\r?\n/g," "))));
  assert.ok(applied.every(x=>x.success));
}
