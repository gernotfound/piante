# GitHub — sicurezza e controllo rilascio Piantee

- `main` protetto: cambi su branch, PR draft durante le verifiche, nessun push diretto, nessun bypass dei controlli.
- La CI `.github/workflows/ci.yml` richiede Static/unit, browser E2E, Cloudflare workerd/D1, packaging e CodeQL; il job `Canonical Verification` fallisce se anche solo uno non riesce. Ogni nuovo commit invalida le verifiche precedenti.
- Le GitHub Actions usano SHA fissi, privilegi minimi e `persist-credentials: false`. CodeQL con query `security-extended`.
- Nessun deploy automatico da PR. Su `main` il job `Publish Piantee production` tenta il rilascio dello **SHA esatto** solo dopo Canonical Verification, verificando binding D1, secret Kinde per nome/tipo e smoke test pubblici. Il primo tentativo post-merge #77 è fallito per un conflitto tra upload tramite script API e CLI; la CI di codice verde non equivale a deploy riuscito. Dettagli e limiti nel [runbook](automatic-deploy.md).
- Non versionare chiavi Cloudflare, credenziali Kinde, sessioni o token. L'account Cloudflare è condiviso con TheLogBook, ma lo script `piantee`, il database `piantee-db`, gli accessi e le procedure di rollback devono restare distinti.
- I vecchi workflow Firebase/Firestore/Hosting e le rispettive identità WIF **non sono pipeline operative** del repository. Non ripristinarle per Piantee. Il progetto Firebase precedente è stato eliminato dall'owner il 30/11/2026, ma il provider lo mostrava ancora recuperabile; eventuali operazioni sul legacy richiedono un mandato distinto e una nuova verifica.
