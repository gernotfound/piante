# Servizi esterni e segreti — Piantee

- Cloudflare account condiviso con TheLogBook; Piantee usa solo Worker `piantee` e D1 `piantee-db` EU. Le quote a livello account possono essere condivise; monitorare i consumi senza presumere il piano Free, che non è stato verificato nel registro provider. Non modificare risorse di TheLogBook.
- Kinde è il solo identity provider di Piantee: applicazione e identità owner distinte da TheLogBook, self-signup **da mantenere disabilitato** e da ricontrollare nel tenant prima di considerarlo verificato oggi, password e client secret configurati nel provider, mai in Git.
- Accesso amministrativo **solo** dopo verifica lato Worker della sessione firmata per il subject owner; non bastano email, parametri URL o privilegi frontend.
- Provider e repository non provano l'uno lo stato dell'altro: controllare direttamente configuration, bindings, deployments e behavior, citando data e SHA.
- Pubblicare solo output Cloudflare verificato per `main`. Non riutilizzare token di altri progetti, non allargare IAM, non introdurre servizi a pagamento senza autorizzazione.
- Per modifiche dei provider registrare nel [registro servizi](../../docs/operations/external-services-register.md) data, prove, limiti e rischi, senza identità personali o segreti.
- Firebase Auth/Firestore/Hosting, Vercel e Cloudflare Access **non sono servizi del nuovo Piantee**. Il vecchio progetto Firebase è stato eliminato dall'owner il 30/11/2026, ma il provider lo indicava ancora ripristinabile. Non riattivare servizi legacy, non toccare risorse di altri prodotti e non dedurre la cancellazione definitiva dal solo stato del codice; verificare il [registro](../../docs/operations/external-services-register.md) prima di ogni operazione esterna.
