# Architettura Piantee — Cloudflare Fresh Start

**Sistema adottato:** Cloudflare Worker `piantee` + Static Assets + database D1 `piantee-db` (UE), con Kinde come unico provider d'identità. `main`, CI e deployment live devono essere verificati separatamente; vedere il [registro provider](../operations/external-services-register.md).

- `cloudflare/site/`: catalogo pubblico (API `GET /api/v1/catalog`, categorie e dettaglio) e gestionale Mobile First per l'amministratore (`admin.html`, `admin.js`).
- `cloudflare/worker/index.js`: router delle API; la vista D1 `public_catalog` è l'unica fonte di dati pubblici. Tutte le route amministrative richiedono una sessione valida dell'unico proprietario Kinde.
- `cloudflare/worker/kinde-auth.js`: Authorization Code con PKCE, `state` e `nonce`, verifica ID token RS256 e subject owner, sessione HTTP-only firmata e registrata sul D1 primario; `owner-session-store.js` gestisce registrazione, revoca e scadenza. Kinde gestisce le password, che non sono conservate nel Worker o in D1.
- `cloudflare/worker/admin-inventory.js` e `admin-specimen-search.js`: letture private e ricerca globale degli esemplari; `admin-writes.js` e `harvest-months.js`: profili botanici, esemplari, pubblicazione/ritiro e aggiornamenti CAS.
- `cloudflare/worker/admin-cultivation.js`, `admin-places.js`, `admin-events.js` e `admin-batch.js`: lotti, diario, misurazioni, ubicazioni/contenitori, spostamenti, eventi tipizzati e operazioni multiple atomiche. Storico append-only ove previsto; note e dati gestionali non entrano nelle API pubbliche.
- `cloudflare/migrations/`: sequenza SQL completa, comprendente schema relazionale, vincoli, prenotazioni dei codici, versioni, storico di coltivazione, viste derivate e profili pubblicabili. Per i dettagli e gli invarianti consultare il [modello dati](cloudflare-data-model.md). Le migrazioni configurano lo **schema**, non importano record.
- `cloudflare.config.ts`, `vite.config.mjs`, `scripts/build-cloudflare-site.mjs`, `scripts/assemble-cloudflare-output.mjs`: build verificata con allowlist degli asset, senza includere codice server o secret nella distribuzione statica.
- `.github/workflows/ci.yml`: unità/contratti, Chrome E2E isolato e regressioni geometriche WebKit, workerd+D1 locale, packaging, CodeQL e Canonical Verification. Le PR non pubblicano il Worker; su `main` il job Publish autorizzato distribuisce il Build Output verificato, oppure salta motivatamente un rilascio già verificato e invariato; non applica migrazioni D1.

**Prove:** codice, test, CI, provider e browser reale sono fonti distinte. Stato live datato nel [registro servizi](../operations/external-services-register.md); collaudo CRUD reale concluso nella [#38](https://github.com/gernotfound/piante/issues/38), condizioni di protezione dati futuri in [#41](https://github.com/gernotfound/piante/issues/41) e accettazione residua in [#42](https://github.com/gernotfound/piante/issues/42).

Per i contratti effettivi consultare [API](cloudflare-api.md), [schema](cloudflare-data-model.md), codice e test.
