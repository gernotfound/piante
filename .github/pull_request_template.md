## Scopo e modifiche

Descrivere cosa cambia e perché, distinguendo modifiche estetiche, funzionali e di sicurezza.

## Sicurezza e rischio

- [ ] Nessuna credenziale privata, token, JSON di service account o dati personali nel diff
- [ ] Verificato che il diff non reintroduca Firebase, Vercel o Cloudflare Access nel runtime e nei workflow Piantee
- [ ] Sessione Kinde, dati privati, schema D1 e binding Cloudflare protetti dai test pertinenti
- [ ] Nessuna modifica non autorizzata a ruoli IAM, billing o dati di produzione
- [ ] Dipendenze e GitHub Actions aggiornate con versioni controllate

## Verifiche sul candidato

- [ ] Individuati i contratti coinvolti; per modifiche solo documentali, nessun test manuale o runtime non pertinente è dichiarato eseguito
- [ ] Sintassi, unit test, workerd/D1 isolato, browser E2E, packaging Cloudflare e CodeQL riusciti sullo SHA candidato tramite i gate CI obbligatori
- [ ] Gate `Canonical Verification` verde
- [ ] Diff, effetti collaterali e procedure di recupero controllati
- [ ] I controlli browser/manuali non eseguiti sono dichiarati esplicitamente

## Rilascio

- [ ] Merge verso `main` autorizzato
- [ ] Dopo il merge: controllati SHA di `main`, CI post-merge ed esito del job `Publish Piantee production` (pubblicazione, skip motivato o errore); se pubblicato, verificati read-back e smoke live
- [ ] Distinti prove locali, CI, Worker pubblicato e comportamento nel browser reale

> Il repository è pubblico: non registrare token, cookie, valori dei secret Kinde/Cloudflare, dati personali o credenziali amministrative.
