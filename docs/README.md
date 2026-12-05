# Documentazione Piantee

| Documento | Contenuto |
| --- | --- |
| [README principale](../README.md) | Obiettivo del prodotto, stack e comandi locali |
| [AGENTS.md](../AGENTS.md) | Regole operative e contratti di sicurezza |
| [Regole servizi esterni](../.agents/rules/external-services.md) | Confine Cloudflare/Kinde, segreti, IAM |
| [Architettura](architecture/overview.md) | Worker, frontend e flussi dati |
| [Schema D1](architecture/cloudflare-data-model.md) | Relazioni botaniche, vincoli e integrità |
| [API](architecture/cloudflare-api.md) | Endpoint e autorizzazioni |
| [Contesto migrazione](operations/cloudflare-migration-context.md) | Decisioni permanenti, cause tecniche da preservare e attività residue |
| [Registro servizi](operations/external-services-register.md) | Stato provider verificato e blocchi |
| [Sicurezza GitHub](operations/github-security-runbook.md) | CI, CodeQL, revisione e rilascio |
| [Template PR](../.github/pull_request_template.md) | Checklist per diff, rischio, CI e post-merge |
| [Deployment automatico](operations/automatic-deploy.md) | Prerequisiti, condizioni e controlli della pubblicazione |
| [Mobile First](design/mobile-first.md) | Linee guida di layout e accessibilità |
| [Ricerca fruttifere](design/ricerca-fruttifere.md) | Regole agronomiche e dei filtri |

## Responsabilità delle fonti

- **Regole del lavoro:** `AGENTS.md` e `.agents/rules/` definiscono vincoli permanenti; il runbook GitHub e la procedura di deployment dettagliano i passaggi operativi.
- **Contratti applicativi:** `cloudflare/worker/`, `cloudflare/site/`, migrazioni SQL, configurazioni e test sono le evidenze del comportamento del codice sullo SHA esaminato. I documenti di architettura e design ne spiegano invarianti e requisiti, ma non sostituiscono il codice.
- **Stato live:** interrogare il provider competente. Il registro dei servizi esterni conserva **prove datate**, non certifica lo stato futuro e non va usato per dedurre che una PR sia già in produzione.
- **Decisioni e lavori aperti:** il contesto migrazione conserva motivazioni non ovvie; l'[EPIC #32](https://github.com/gernotfound/piante/issues/32) indirizza alle issue con checklist e criteri di chiusura. PR e commit conservano lo storico senza trasformarlo in istruzioni correnti.

Firebase, Vercel e Cloudflare Access non fanno parte del runtime adottato. Per lo stato del progetto legacy e dei servizi esterni consultare il registro aggiornato con data e limiti, senza inferire la cancellazione definitiva dal solo repository.
