// An old request may outlive a deployment while awaiting Kinde, the body or
// D1. Bound the admission of each new D1 operation, not just request entry.
// This adds no D1 queries or writes; it is not cancellation of in-flight SQL.
export const MAX_D1_REQUEST_AGE_MS = 120_000;

export function requestEnvironment(env, clock = () => performance.now()) {
  const started = clock();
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
    function wrap(statement) {
      const facade = {
        bind(...args) { return wrap(statement.bind(...args)); },
        async first(...args) { check(); return statement.first(...args); },
        async all(...args) { check(); return statement.all(...args); },
        async run(...args) { check(); return statement.run(...args); }
      };
      statements.set(facade, statement);
      return facade;
    }
    wrapped = {
      prepare(sql) { check(); return wrap(db.prepare(sql)); },
      async batch(batch) {
        const original = batch.map(statement => {
          if (!statements.has(statement)) throw new Error("unexpected_d1_statement");
          return statements.get(statement);
        });
        check();
        return db.batch(original);
      }
    };
    return wrapped;
  } } });
}
