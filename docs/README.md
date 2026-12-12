# Documentazione Piantee

| Documento | Contenuto |
| --- | --- |
| [README principale](../README.md) | Obiettivo del prodotto, stack e comandi locali |
| [AGENTS.md](../AGENTS.md) | Regole operative e contratti di sicurezza |
| [Regole servizi esterni](../.agents/rules/external-services.md) | Confine Cloudflare/Kinde, segreti, IAM |
| [Architettura](architecture/overview.md) | Worker, frontend e flussi dati |
| [Schema D1](architecture/cloudflare-data-model.md) | Relazioni botaniche, vincoli e integrità |
| [API](architecture/cloudflare-api.md) | Endpoint e autorizzazioni |
| [Registro servizi](operations/external-services-register.md) | Evidenze provider datate e limiti |
| [Template PR](../.github/pull_request_template.md) | Checklist per diff, rischio, CI e post-merge |
| [Template issue](../.github/ISSUE_TEMPLATE/attivita.md) | Obiettivo, lavoro residuo, responsabilità e accettazione |
| [Deployment automatico](operations/automatic-deploy.md) | CI, condizioni di pubblicazione e recupero autorizzato |
| [Backup e recovery D1](operations/d1-recovery.md) | Backup facoltativo in sviluppo; procedure condizionali di verifica, arresto e riconciliazione |
| [Fotografie](design/fotografie.md) | Preparazione locale, visibilità, archiviazione, budget e recovery delle immagini |
| [Mobile First](design/mobile-first.md) | Linee guida di layout e accessibilità |
| [Ricerca fruttifere](design/ricerca-fruttifere.md) | Regole agronomiche e dei filtri |

## Responsabilità delle fonti

- **Regole del lavoro:** `AGENTS.md` e `.agents/rules/` definiscono vincoli permanenti; la procedura di deployment dettaglia i passaggi di pubblicazione e recupero. Leggere i documenti pertinenti al task, non l'intero storico.
- **Contratti applicativi:** `cloudflare/worker/`, `cloudflare/site/`, migrazioni SQL, configurazioni e test sono le evidenze del comportamento del codice sullo SHA esaminato. I documenti di architettura e design ne spiegano invarianti e requisiti, ma non sostituiscono il codice.
- **Stato live:** interrogare il provider competente. Il registro dei servizi esterni conserva **prove datate**, non certifica lo stato futuro e non va usato per dedurre che una PR sia già in produzione.
- **Attività aperte:** l'[EPIC #32](https://github.com/gernotfound/piante/issues/32) indirizza alle issue operative, che custodiscono una sola checklist corrente per attività e i criteri di chiusura. I commenti delle issue sono evidenze storiche, non mandati correnti; PR e commit conservano lo sviluppo. Le motivazioni tecniche ancora valide sono nei documenti di contratto e nei commenti prossimi al codice. Regole redazionali in `AGENTS.md`.
