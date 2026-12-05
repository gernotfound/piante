## Scopo e modifiche

Descrivere cosa cambia e perché, distinguendo modifiche estetiche, funzionali, documentali e di sicurezza. Per i controlli non pertinenti al diff indicare **N/A con motivazione**: una casella selezionata non deve far credere eseguito un test o una verifica non effettuati.

## Sicurezza e rischio

- [ ] Nessuna credenziale privata, token, JSON di service account o dati personali nel diff
- [ ] Verificato che il diff non reintroduca Firebase, Vercel o Cloudflare Access nel runtime e nei workflow Piantee
- [ ] Se il diff tocca autenticazione, dati privati, schema D1 o binding, rispettati i contratti e superati i test pertinenti (altrimenti N/A)
- [ ] Nessuna modifica non autorizzata a ruoli IAM, billing o dati di produzione
- [ ] Se il diff modifica dipendenze o GitHub Actions, versioni e permessi verificati (altrimenti N/A)

## Verifiche sul candidato

- [ ] Individuati i contratti coinvolti; per modifiche solo documentali, non attribuire alla CI prove manuali, provider o runtime che non ha svolto
- [ ] Sintassi, unit test, workerd/D1 isolato, browser E2E, packaging Cloudflare e CodeQL riusciti sullo SHA candidato tramite i gate CI obbligatori
- [ ] Gate `Canonical Verification` verde
- [ ] Diff, effetti collaterali e procedure di recupero controllati
- [ ] I controlli browser/manuali non eseguiti sono dichiarati esplicitamente

## Rilascio

Le caselle di merge e post-merge **restano aperte nella PR draft**: vanno compilate solo dopo le rispettive azioni e verifiche, senza usarle come condizione per pubblicare la PR.

- [ ] Merge verso `main` autorizzato
- [ ] Dopo il merge: controllati SHA di `main`, CI post-merge ed esito del job `Publish Piantee production` (pubblicazione, skip motivato o errore); se pubblicato, verificati read-back e smoke live
- [ ] Distinti prove locali, CI, Worker pubblicato e comportamento nel browser reale

> Il repository è pubblico: non registrare token, cookie, valori dei secret Kinde/Cloudflare, dati personali o credenziali amministrative.
