// An old invocation can outlive a deployment while awaiting Kinde, the body or
// D1. A fixed request deadline is also enforced by the database inside every
// mutation batch: network delay cannot renew it and old schemas are rejected.
export const MAX_D1_REQUEST_AGE_MS = 120_000;

export function requestEnvironment(env, clock = () => performance.now(), wallClock = () => Date.now()) {
  const started = clock();
  const expiresAt = Math.floor((wallClock() + MAX_D1_REQUEST_AGE_MS) / 1000);
  let last = started, expired = false;
  function check() {
    const current = clock();
    if (expired || !Number.isFinite(started) || !Number.isFinite(current) ||
        current < last || current - started >= MAX_D1_REQUEST_AGE_MS) {
      expired = true;
      throw new Error("d1_request_expired");
    }
    last = current;
  }
  // Do not touch the private binding at all for static assets or invalid
  // sessions. All supported statements and batches remain on the same D1 binding.
  let wrapped, initialized = false;
  return Object.create(env ?? null, { DB: { get() {
    if (initialized) return wrapped;
    const db = env?.DB;
    initialized = true;
    if (!db || typeof db.prepare !== "function") return (wrapped = db);
    const statements = new WeakMap();
    function originals(batch) {
      return batch.map(statement => {
        if (!statements.has(statement)) throw new Error("unexpected_d1_statement");
        return statements.get(statement);
      });
    }
    async function writeBatch(batch) {
      check();
      if (!Number.isSafeInteger(expiresAt) || expiresAt <= 0) throw new Error("d1_request_expired");
      // D1 batch is one transaction. A successful commit cannot leave the
      // grant open, and errors roll back both the mutations and the grant.
      // Keep result indexes and changes() between application statements.
      const results = await db.batch([
        db.prepare("INSERT INTO recovery_write_grant(id,expires_at) VALUES (1,?)").bind(expiresAt),
        ...batch,
        db.prepare("DELETE FROM recovery_write_grant WHERE id=1").bind()
      ]);
      if (!Array.isArray(results) || results.length !== batch.length + 2 ||
          results.some(result => result?.success !== true) ||
          results[0]?.meta?.changes !== 1 || results.at(-1)?.meta?.changes !== 1)
        throw new Error("d1_write_grant_unconfirmed");
      return results.slice(1, -1);
    }
    function wrap(statement) {
      const facade = {
        bind(...args) { return wrap(statement.bind(...args)); },
        async first(...args) { check(); return statement.first(...args); },
        async all(...args) { check(); return statement.all(...args); },
        async run() { return (await writeBatch([statement]))[0]; }
      };
      statements.set(facade, statement);
      return facade;
    }
    wrapped = {
      prepare(sql) { check(); return wrap(db.prepare(sql)); },
      async batch(batch) { return writeBatch(originals(batch)); },
      // The backup uses an explicitly read-only batch. The SQL triggers still
      // reject mutations made without a grant, even through this path.
      async readBatch(batch) { check(); return db.batch(originals(batch)); }
    };
    return wrapped;
  } } });
}
