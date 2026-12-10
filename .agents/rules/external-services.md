# Servizi esterni e segreti — Piantee

- Cloudflare account condiviso con TheLogBook; Piantee usa solo Worker `piantee` e D1 `piantee-db` EU. Le quote a livello account possono essere condivise; valutare i consumi quando emergono segnali concreti e verificare il piano dal provider, senza dedurlo dalle quote o dallo storico. Non modificare risorse di TheLogBook; anche recovery e rollback devono restare confinati a Piantee.
- Kinde è il solo identity provider di Piantee: applicazione e identità owner distinte da TheLogBook, self-signup **da mantenere disabilitato** (riconfermarlo nel tenant prima di attestarlo). Password e client secret configurati nel provider, mai in Git.
- Accesso amministrativo **solo** dopo verifica lato Worker della sessione firmata per il subject owner; non bastano email, parametri URL o privilegi frontend.
- Per decisioni sui provider, verificare direttamente configurazione, binding, deployment e comportamento pertinente; annotare data/SHA e limiti. La presenza dei nomi dei secret prova solo i binding, **non** valori corretti o accesso owner funzionante.
- Pubblicare solo output Cloudflare verificato per `main` nel percorso CI previsto. Non riutilizzare o revocare token di altri progetti, non ruotare credenziali Piantee funzionanti senza necessità/piano di recupero, non allargare IAM né introdurre servizi a pagamento senza autorizzazione.
- Per modifiche dei provider registrare nel [registro servizi](../../docs/operations/external-services-register.md) data, prove, limiti e rischi, senza identità personali o segreti.
- Non trattare infrastrutture e credenziali storiche come configurazione operativa; ogni operazione esterna richiede una verifica attuale del provider competente e il mandato pertinente.
