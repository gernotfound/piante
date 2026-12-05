# Piantee

Catalogo botanico pubblico e gestionale personale con una sola identità amministrativa, senza e-commerce. Fresh Start su Cloudflare Workers, Static Assets, D1 (SQL) e Kinde.

## Architettura

- `cloudflare/site/`: sito pubblico e area privata Mobile First (320 px). Catalogo anonimo tramite API pubblica; gestione owner di specie, cultivar, esemplari, pubblicazioni, lotti e diario (PR #54 e #55 già integrate).
- `cloudflare/worker/`: API isolate con controlli di sessione Kinde su tutte le route private.
- `cloudflare/migrations/0001_initial.sql`: schema D1 per specie, cultivar, esemplari, codici riservati, lotti, diario e pubblicazioni. Nessuna importazione di dati preesistenti.
- `cloudflare.config.ts`: Worker `piantee`, D1 `piantee-db`, configurazione Kinde separata da TheLogBook.
- `tests/`: unit/contratti, browser E2E, Worker+D1 nativi con workerd. `scripts/`: build Cloudflare con allowlist e controlli sugli asset privati.

## Comandi

`npm run check`, `npm run build`, `npm test`, `npm run test:browser`, `npm run build:cloudflare:cf`, `npm run test:cloudflare`.

La build locale Cloudflare non pubblica risorse. Su GitHub, il workflow `main` pubblica automaticamente il solo Worker `piantee` **dopo** Canonical Verification con credenziali dedicate, senza eseguire migrazioni D1. Nessun sito di sviluppo pubblico. Per lo stato live e le limitazioni dei collaudi consultare il [registro servizi](docs/operations/external-services-register.md); codice, CI e deployment non provano da soli il funzionamento autenticato.

L'accesso amministrativo usa Kinde, email/password e **un solo account** creato manualmente. Registrazione pubblica disabilitata. Campi botanici sconosciuti non vengono inventati, note private non entrano nella vista pubblica e le fotografie devono corrispondere alla pianta reale.
