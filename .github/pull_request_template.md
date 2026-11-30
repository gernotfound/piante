## Scopo e modifiche

Descrivere cosa cambia e perché, distinguendo modifiche estetiche, funzionali e di sicurezza.

## Sicurezza e rischio

- [ ] Nessuna credenziale privata, token, JSON di service account o dati personali nel diff
- [ ] Verificato che il diff non reintroduca Firebase, Vercel o Cloudflare Access nel runtime e nei workflow Piantee
- [ ] Sessione Kinde, dati privati, schema D1 e binding Cloudflare protetti dai test pertinenti
- [ ] Nessuna modifica non autorizzata a ruoli IAM, billing o dati di produzione
- [ ] Dipendenze e GitHub Actions aggiornate con versioni controllate

## Verifiche sul candidato

- [ ] Sintassi, unit test, workerd/D1 isolato, browser E2E, packaging Cloudflare e CodeQL riusciti sullo SHA candidato
- [ ] Gate `Canonical Verification` verde
- [ ] Diff, effetti collaterali e procedure di recupero controllati
- [ ] I controlli browser/manuali non eseguiti sono dichiarati esplicitamente

## Rilascio

- [ ] Merge verso `main` autorizzato
- [ ] Dopo il merge: controllati nuovo SHA di `main` e CI post-merge; deployment del solo Worker `piantee` con autorizzazione separata, se necessario
- [ ] Distinti prove locali, CI, Worker pubblicato e comportamento nel browser reale

> Il repository è pubblico: non registrare token, cookie, valori dei secret Kinde/Cloudflare, dati personali o credenziali amministrative. Il precedente progetto Firebase è stato eliminato dall'owner (al 30/11/2026 risultava ancora recuperabile): nessuna riconfigurazione o riattivazione del legacy da questa PR.
