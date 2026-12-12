import { createHash } from "node:crypto";
import { constants as fsConstants } from "node:fs";
import { lstat, open, rm, mkdtemp, link } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { validateBackup,recoverySchema } from "./verify-d1-recovery.mjs";

// Validate and read the same opened file. The owner-only directory remains
// a prerequisite; never execute a dump directly from a shared writable path.
export async function readBounded(path, maximum) {
  const file = await open(path, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0) | (fsConstants.O_NONBLOCK ?? 0));
  try {
    const info = await file.stat();
    const entry = await lstat(path);
    if (!info.isFile() || !entry.isFile() || entry.isSymbolicLink() ||
        info.dev !== entry.dev || info.ino !== entry.ino || info.nlink !== 1)
      throw new Error("File backup non regolare");
    if (info.size > maximum) throw new Error("File backup troppo grande");
    const buffer = Buffer.alloc(info.size + 1);
    let offset = 0;
    while (offset < buffer.length) {
      const { bytesRead } = await file.read(buffer, offset, buffer.length - offset, offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    const after = await file.stat();
    if (offset !== info.size || after.size !== info.size || after.mtimeMs !== info.mtimeMs ||
        after.ctimeMs !== info.ctimeMs) throw new Error("File backup modificato durante la lettura");
    return buffer.subarray(0, offset);
  } finally { await file.close(); }
}


export async function publishLocalDatabase(folder,filename,populate,{backupSha256,byteLength,started=performance.now(),validate=validateBackup}) {
  const path=join(folder,filename);
  // Publish only a closed, validated database. An interruption during import
  // must not leave a partially populated file under the final name.
  const stage=await mkdtemp(join(folder,".restore-"));
  const temporary=join(stage,"candidate.sqlite");
  let db, file;
  try {
    // The staging directory is exclusive. Keep the created descriptor through
    // validation and fsync instead of reopening the path after validation.
    file=await open(temporary,"wx+",0o600);
    db=new DatabaseSync(temporary,{enableForeignKeyConstraints:false,allowExtension:false});
    db.exec("PRAGMA trusted_schema=OFF");
    await populate(db);
    if(db.isTransaction) throw new Error("Transazione import incompleta");
    db.exec("PRAGMA foreign_keys=ON");
    await validate(db);
    const schema = recoverySchema(db);
    // A shareable report contains evidence of this isolated import, never row
    // values, session hashes, local paths, signed URLs or credentials.
    const evidence = {
      format: "piantee-d1-import-evidence-v1",
      backupSha256,
      byteLength,
      schemaSha256: createHash("sha256").update(JSON.stringify(schema)).digest("hex"),
      schemaObjects: schema.length,
      tables: schema.filter(object => object.type === "table").length,
      counts: db.prepare("SELECT (SELECT count(*) FROM main.specimens) AS specimens, (SELECT count(*) FROM main.specimen_code_reservations) AS reserved_codes, (SELECT count(*) FROM main.public_listings) AS published, (SELECT count(*) FROM main.owner_sessions) AS sessions").get(),
      integrity: "ok", foreignKeys: "ok", invariants: "ok",
      reconciliation: "not_verified", liveRestore: "not_performed"
    };
    db.close(); db=undefined;
    await file.sync();
    await file.close(); file=undefined;
    // Same-directory hard link is exclusive; never replace an existing result.
    await link(temporary,path);
    return {path,evidence:{...evidence,importVerificationMs:Math.round(performance.now()-started)}};
  } finally {
    try { db?.close(); }
    finally {
      try { await file?.close(); } finally { await rm(stage,{recursive:true,force:true}); }
    }
  }
}
