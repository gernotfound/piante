# GitHub — sicurezza e controllo rilascio Piantee

- `main` protetto: cambi su branch, PR draft durante le verifiche, nessun push diretto, nessun bypass dei controlli.
- La CI `.github/workflows/ci.yml` richiede Static/unit, browser E2E, Cloudflare workerd/D1, packaging e CodeQL; il job `Canonical Verification` fallisce se anche solo uno non riesce. Ogni nuovo commit invalida le verifiche precedenti.
- Le GitHub Actions usano SHA fissi, privilegi minimi e `persist-credentials: false`. CodeQL con query `security-extended`.
- Nessun deploy automatico da PR. Il workflow pubblica in automatico soltanto da `main` dopo Canonical Verification, usando il Build Output verificato dello stesso SHA, credenziali dedicate al solo Worker `piantee` e smoke anonimi. Le evidenze datate di SHA e release sono nel [registro provider](external-services-register.md), non in questo runbook; riconfermare lo stato live quando necessario; il login owner post-deploy e il CRUD Production restano verifiche separate.
- Non versionare chiavi Cloudflare, credenziali Kinde, sessioni o token. L'account Cloudflare è condiviso con TheLogBook, ma lo script `piantee`, il database `piantee-db`, gli accessi e le procedure di rollback devono restare distinti.
