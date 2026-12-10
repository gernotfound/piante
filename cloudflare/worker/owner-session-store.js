// The regular D1 binding (without withSession) reads the primary database, even
// if read replication is enabled later. Never cache authorization decisions.
async function sessionHash(id) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(id));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

export async function registerOwnerSession(db, session, previous, now) {
  const hash = await sessionHash(session.id);
  const statements = [db.prepare("DELETE FROM owner_sessions WHERE expires_at <= ?").bind(now)];
  if (previous) {
    statements.push(db.prepare("DELETE FROM owner_sessions WHERE session_hash = ?").bind(await sessionHash(previous.id)));
  }
  statements.push(db.prepare("INSERT INTO owner_sessions(session_hash, expires_at) VALUES (?, ?)").bind(hash, session.exp));
  // Registration and replacing the previous browser session are atomic. An
  // ambiguous/failed commit never permits emitting an unconfirmed new cookie.
  const results = await db.batch(statements);
  if (!Array.isArray(results) || results.length !== statements.length ||
      results.some(result => result?.success !== true) || results.at(-1)?.meta?.changes !== 1) {
    throw new Error("session_store_unavailable");
  }
}

export async function isOwnerSessionActive(db, session) {
  const row = await db.prepare("SELECT expires_at FROM owner_sessions WHERE session_hash = ?")
    .bind(await sessionHash(session.id)).first();
  if (row === null) return false;
  if (!Number.isSafeInteger(row?.expires_at)) throw new Error("session_store_unavailable");
  return row.expires_at === session.exp;
}

export async function revokeOwnerSession(db, session) {
  const result = await db.prepare("DELETE FROM owner_sessions WHERE session_hash = ?")
    .bind(await sessionHash(session.id)).run();
  // Zero changes is an idempotent success: the session is already absent.
  if (result?.success !== true || ![0, 1].includes(result.meta?.changes)) {
    throw new Error("session_store_unavailable");
  }
}
