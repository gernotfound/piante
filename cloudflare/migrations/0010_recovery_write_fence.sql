-- A grant exists only inside the same D1 batch as its protected writes.
-- The database clock rejects an old request even if its query was queued.
CREATE TABLE recovery_write_grant (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  expires_at INTEGER NOT NULL CHECK (typeof(expires_at) = 'integer' AND expires_at > 1),
  -- The only possible parent key is 1. This deferred violation must be
  -- removed by the end of the batch, even if the caller omits cleanup.
  FOREIGN KEY (expires_at) REFERENCES recovery_write_grant(id) DEFERRABLE INITIALLY DEFERRED
);

CREATE TRIGGER recovery_grant_insert BEFORE INSERT ON recovery_write_grant
WHEN NEW.expires_at <= unixepoch() OR NEW.expires_at > unixepoch() + 120
BEGIN
  SELECT RAISE(ABORT, 'Recovery write grant expired');
END;

CREATE TRIGGER recovery_grant_no_update BEFORE UPDATE ON recovery_write_grant
BEGIN
  SELECT RAISE(ABORT, 'Recovery write grant immutable');
END;

CREATE TRIGGER recovery_grant_delete BEFORE DELETE ON recovery_write_grant
WHEN OLD.expires_at <= unixepoch()
BEGIN
  SELECT RAISE(ABORT, 'Recovery write grant expired');
END;

-- All application writes, including triggers and session registration, must
-- share the transient grant. Pre-fence Worker versions cannot write.
CREATE TRIGGER recovery_guard_container_placements_insert BEFORE INSERT ON container_placements
WHEN NOT EXISTS (SELECT 1 FROM recovery_write_grant WHERE id = 1 AND expires_at > unixepoch())
BEGIN
  SELECT RAISE(ABORT, 'Recovery write grant required');
END;

CREATE TRIGGER recovery_guard_container_placements_update BEFORE UPDATE ON container_placements
WHEN NOT EXISTS (SELECT 1 FROM recovery_write_grant WHERE id = 1 AND expires_at > unixepoch())
BEGIN
  SELECT RAISE(ABORT, 'Recovery write grant required');
END;

CREATE TRIGGER recovery_guard_container_placements_delete BEFORE DELETE ON container_placements
WHEN NOT EXISTS (SELECT 1 FROM recovery_write_grant WHERE id = 1 AND expires_at > unixepoch())
BEGIN
  SELECT RAISE(ABORT, 'Recovery write grant required');
END;

CREATE TRIGGER recovery_guard_cultivar_harvest_months_insert BEFORE INSERT ON cultivar_harvest_months
WHEN NOT EXISTS (SELECT 1 FROM recovery_write_grant WHERE id = 1 AND expires_at > unixepoch())
BEGIN
  SELECT RAISE(ABORT, 'Recovery write grant required');
END;

CREATE TRIGGER recovery_guard_cultivar_harvest_months_update BEFORE UPDATE ON cultivar_harvest_months
WHEN NOT EXISTS (SELECT 1 FROM recovery_write_grant WHERE id = 1 AND expires_at > unixepoch())
BEGIN
  SELECT RAISE(ABORT, 'Recovery write grant required');
END;

CREATE TRIGGER recovery_guard_cultivar_harvest_months_delete BEFORE DELETE ON cultivar_harvest_months
WHEN NOT EXISTS (SELECT 1 FROM recovery_write_grant WHERE id = 1 AND expires_at > unixepoch())
BEGIN
  SELECT RAISE(ABORT, 'Recovery write grant required');
END;

CREATE TRIGGER recovery_guard_cultivars_insert BEFORE INSERT ON cultivars
WHEN NOT EXISTS (SELECT 1 FROM recovery_write_grant WHERE id = 1 AND expires_at > unixepoch())
BEGIN
  SELECT RAISE(ABORT, 'Recovery write grant required');
END;

CREATE TRIGGER recovery_guard_cultivars_update BEFORE UPDATE ON cultivars
WHEN NOT EXISTS (SELECT 1 FROM recovery_write_grant WHERE id = 1 AND expires_at > unixepoch())
BEGIN
  SELECT RAISE(ABORT, 'Recovery write grant required');
END;

CREATE TRIGGER recovery_guard_cultivars_delete BEFORE DELETE ON cultivars
WHEN NOT EXISTS (SELECT 1 FROM recovery_write_grant WHERE id = 1 AND expires_at > unixepoch())
BEGIN
  SELECT RAISE(ABORT, 'Recovery write grant required');
END;

CREATE TRIGGER recovery_guard_cultivation_batches_insert BEFORE INSERT ON cultivation_batches
WHEN NOT EXISTS (SELECT 1 FROM recovery_write_grant WHERE id = 1 AND expires_at > unixepoch())
BEGIN
  SELECT RAISE(ABORT, 'Recovery write grant required');
END;

CREATE TRIGGER recovery_guard_cultivation_batches_update BEFORE UPDATE ON cultivation_batches
WHEN NOT EXISTS (SELECT 1 FROM recovery_write_grant WHERE id = 1 AND expires_at > unixepoch())
BEGIN
  SELECT RAISE(ABORT, 'Recovery write grant required');
END;

CREATE TRIGGER recovery_guard_cultivation_batches_delete BEFORE DELETE ON cultivation_batches
WHEN NOT EXISTS (SELECT 1 FROM recovery_write_grant WHERE id = 1 AND expires_at > unixepoch())
BEGIN
  SELECT RAISE(ABORT, 'Recovery write grant required');
END;

CREATE TRIGGER recovery_guard_cultivation_containers_insert BEFORE INSERT ON cultivation_containers
WHEN NOT EXISTS (SELECT 1 FROM recovery_write_grant WHERE id = 1 AND expires_at > unixepoch())
BEGIN
  SELECT RAISE(ABORT, 'Recovery write grant required');
END;

CREATE TRIGGER recovery_guard_cultivation_containers_update BEFORE UPDATE ON cultivation_containers
WHEN NOT EXISTS (SELECT 1 FROM recovery_write_grant WHERE id = 1 AND expires_at > unixepoch())
BEGIN
  SELECT RAISE(ABORT, 'Recovery write grant required');
END;

CREATE TRIGGER recovery_guard_cultivation_containers_delete BEFORE DELETE ON cultivation_containers
WHEN NOT EXISTS (SELECT 1 FROM recovery_write_grant WHERE id = 1 AND expires_at > unixepoch())
BEGIN
  SELECT RAISE(ABORT, 'Recovery write grant required');
END;

CREATE TRIGGER recovery_guard_cultivation_events_insert BEFORE INSERT ON cultivation_events
WHEN NOT EXISTS (SELECT 1 FROM recovery_write_grant WHERE id = 1 AND expires_at > unixepoch())
BEGIN
  SELECT RAISE(ABORT, 'Recovery write grant required');
END;

CREATE TRIGGER recovery_guard_cultivation_events_update BEFORE UPDATE ON cultivation_events
WHEN NOT EXISTS (SELECT 1 FROM recovery_write_grant WHERE id = 1 AND expires_at > unixepoch())
BEGIN
  SELECT RAISE(ABORT, 'Recovery write grant required');
END;

CREATE TRIGGER recovery_guard_cultivation_events_delete BEFORE DELETE ON cultivation_events
WHEN NOT EXISTS (SELECT 1 FROM recovery_write_grant WHERE id = 1 AND expires_at > unixepoch())
BEGIN
  SELECT RAISE(ABORT, 'Recovery write grant required');
END;

CREATE TRIGGER recovery_guard_cultivation_locations_insert BEFORE INSERT ON cultivation_locations
WHEN NOT EXISTS (SELECT 1 FROM recovery_write_grant WHERE id = 1 AND expires_at > unixepoch())
BEGIN
  SELECT RAISE(ABORT, 'Recovery write grant required');
END;

CREATE TRIGGER recovery_guard_cultivation_locations_update BEFORE UPDATE ON cultivation_locations
WHEN NOT EXISTS (SELECT 1 FROM recovery_write_grant WHERE id = 1 AND expires_at > unixepoch())
BEGIN
  SELECT RAISE(ABORT, 'Recovery write grant required');
END;

CREATE TRIGGER recovery_guard_cultivation_locations_delete BEFORE DELETE ON cultivation_locations
WHEN NOT EXISTS (SELECT 1 FROM recovery_write_grant WHERE id = 1 AND expires_at > unixepoch())
BEGIN
  SELECT RAISE(ABORT, 'Recovery write grant required');
END;

CREATE TRIGGER recovery_guard_journal_entries_insert BEFORE INSERT ON journal_entries
WHEN NOT EXISTS (SELECT 1 FROM recovery_write_grant WHERE id = 1 AND expires_at > unixepoch())
BEGIN
  SELECT RAISE(ABORT, 'Recovery write grant required');
END;

CREATE TRIGGER recovery_guard_journal_entries_update BEFORE UPDATE ON journal_entries
WHEN NOT EXISTS (SELECT 1 FROM recovery_write_grant WHERE id = 1 AND expires_at > unixepoch())
BEGIN
  SELECT RAISE(ABORT, 'Recovery write grant required');
END;

CREATE TRIGGER recovery_guard_journal_entries_delete BEFORE DELETE ON journal_entries
WHEN NOT EXISTS (SELECT 1 FROM recovery_write_grant WHERE id = 1 AND expires_at > unixepoch())
BEGIN
  SELECT RAISE(ABORT, 'Recovery write grant required');
END;

CREATE TRIGGER recovery_guard_owner_sessions_insert BEFORE INSERT ON owner_sessions
WHEN NOT EXISTS (SELECT 1 FROM recovery_write_grant WHERE id = 1 AND expires_at > unixepoch())
BEGIN
  SELECT RAISE(ABORT, 'Recovery write grant required');
END;

CREATE TRIGGER recovery_guard_owner_sessions_update BEFORE UPDATE ON owner_sessions
WHEN NOT EXISTS (SELECT 1 FROM recovery_write_grant WHERE id = 1 AND expires_at > unixepoch())
BEGIN
  SELECT RAISE(ABORT, 'Recovery write grant required');
END;

CREATE TRIGGER recovery_guard_owner_sessions_delete BEFORE DELETE ON owner_sessions
WHEN NOT EXISTS (SELECT 1 FROM recovery_write_grant WHERE id = 1 AND expires_at > unixepoch())
BEGIN
  SELECT RAISE(ABORT, 'Recovery write grant required');
END;

CREATE TRIGGER recovery_guard_public_listings_insert BEFORE INSERT ON public_listings
WHEN NOT EXISTS (SELECT 1 FROM recovery_write_grant WHERE id = 1 AND expires_at > unixepoch())
BEGIN
  SELECT RAISE(ABORT, 'Recovery write grant required');
END;

CREATE TRIGGER recovery_guard_public_listings_update BEFORE UPDATE ON public_listings
WHEN NOT EXISTS (SELECT 1 FROM recovery_write_grant WHERE id = 1 AND expires_at > unixepoch())
BEGIN
  SELECT RAISE(ABORT, 'Recovery write grant required');
END;

CREATE TRIGGER recovery_guard_public_listings_delete BEFORE DELETE ON public_listings
WHEN NOT EXISTS (SELECT 1 FROM recovery_write_grant WHERE id = 1 AND expires_at > unixepoch())
BEGIN
  SELECT RAISE(ABORT, 'Recovery write grant required');
END;

CREATE TRIGGER recovery_guard_seed_lots_insert BEFORE INSERT ON seed_lots
WHEN NOT EXISTS (SELECT 1 FROM recovery_write_grant WHERE id = 1 AND expires_at > unixepoch())
BEGIN
  SELECT RAISE(ABORT, 'Recovery write grant required');
END;

CREATE TRIGGER recovery_guard_seed_lots_update BEFORE UPDATE ON seed_lots
WHEN NOT EXISTS (SELECT 1 FROM recovery_write_grant WHERE id = 1 AND expires_at > unixepoch())
BEGIN
  SELECT RAISE(ABORT, 'Recovery write grant required');
END;

CREATE TRIGGER recovery_guard_seed_lots_delete BEFORE DELETE ON seed_lots
WHEN NOT EXISTS (SELECT 1 FROM recovery_write_grant WHERE id = 1 AND expires_at > unixepoch())
BEGIN
  SELECT RAISE(ABORT, 'Recovery write grant required');
END;

CREATE TRIGGER recovery_guard_specimen_code_reservations_insert BEFORE INSERT ON specimen_code_reservations
WHEN NOT EXISTS (SELECT 1 FROM recovery_write_grant WHERE id = 1 AND expires_at > unixepoch())
BEGIN
  SELECT RAISE(ABORT, 'Recovery write grant required');
END;

CREATE TRIGGER recovery_guard_specimen_code_reservations_update BEFORE UPDATE ON specimen_code_reservations
WHEN NOT EXISTS (SELECT 1 FROM recovery_write_grant WHERE id = 1 AND expires_at > unixepoch())
BEGIN
  SELECT RAISE(ABORT, 'Recovery write grant required');
END;

CREATE TRIGGER recovery_guard_specimen_code_reservations_delete BEFORE DELETE ON specimen_code_reservations
WHEN NOT EXISTS (SELECT 1 FROM recovery_write_grant WHERE id = 1 AND expires_at > unixepoch())
BEGIN
  SELECT RAISE(ABORT, 'Recovery write grant required');
END;

CREATE TRIGGER recovery_guard_specimen_measurements_insert BEFORE INSERT ON specimen_measurements
WHEN NOT EXISTS (SELECT 1 FROM recovery_write_grant WHERE id = 1 AND expires_at > unixepoch())
BEGIN
  SELECT RAISE(ABORT, 'Recovery write grant required');
END;

CREATE TRIGGER recovery_guard_specimen_measurements_update BEFORE UPDATE ON specimen_measurements
WHEN NOT EXISTS (SELECT 1 FROM recovery_write_grant WHERE id = 1 AND expires_at > unixepoch())
BEGIN
  SELECT RAISE(ABORT, 'Recovery write grant required');
END;

CREATE TRIGGER recovery_guard_specimen_measurements_delete BEFORE DELETE ON specimen_measurements
WHEN NOT EXISTS (SELECT 1 FROM recovery_write_grant WHERE id = 1 AND expires_at > unixepoch())
BEGIN
  SELECT RAISE(ABORT, 'Recovery write grant required');
END;

CREATE TRIGGER recovery_guard_specimen_placements_insert BEFORE INSERT ON specimen_placements
WHEN NOT EXISTS (SELECT 1 FROM recovery_write_grant WHERE id = 1 AND expires_at > unixepoch())
BEGIN
  SELECT RAISE(ABORT, 'Recovery write grant required');
END;

CREATE TRIGGER recovery_guard_specimen_placements_update BEFORE UPDATE ON specimen_placements
WHEN NOT EXISTS (SELECT 1 FROM recovery_write_grant WHERE id = 1 AND expires_at > unixepoch())
BEGIN
  SELECT RAISE(ABORT, 'Recovery write grant required');
END;

CREATE TRIGGER recovery_guard_specimen_placements_delete BEFORE DELETE ON specimen_placements
WHEN NOT EXISTS (SELECT 1 FROM recovery_write_grant WHERE id = 1 AND expires_at > unixepoch())
BEGIN
  SELECT RAISE(ABORT, 'Recovery write grant required');
END;

CREATE TRIGGER recovery_guard_specimens_insert BEFORE INSERT ON specimens
WHEN NOT EXISTS (SELECT 1 FROM recovery_write_grant WHERE id = 1 AND expires_at > unixepoch())
BEGIN
  SELECT RAISE(ABORT, 'Recovery write grant required');
END;

CREATE TRIGGER recovery_guard_specimens_update BEFORE UPDATE ON specimens
WHEN NOT EXISTS (SELECT 1 FROM recovery_write_grant WHERE id = 1 AND expires_at > unixepoch())
BEGIN
  SELECT RAISE(ABORT, 'Recovery write grant required');
END;

CREATE TRIGGER recovery_guard_specimens_delete BEFORE DELETE ON specimens
WHEN NOT EXISTS (SELECT 1 FROM recovery_write_grant WHERE id = 1 AND expires_at > unixepoch())
BEGIN
  SELECT RAISE(ABORT, 'Recovery write grant required');
END;

CREATE TRIGGER recovery_guard_taxa_insert BEFORE INSERT ON taxa
WHEN NOT EXISTS (SELECT 1 FROM recovery_write_grant WHERE id = 1 AND expires_at > unixepoch())
BEGIN
  SELECT RAISE(ABORT, 'Recovery write grant required');
END;

CREATE TRIGGER recovery_guard_taxa_update BEFORE UPDATE ON taxa
WHEN NOT EXISTS (SELECT 1 FROM recovery_write_grant WHERE id = 1 AND expires_at > unixepoch())
BEGIN
  SELECT RAISE(ABORT, 'Recovery write grant required');
END;

CREATE TRIGGER recovery_guard_taxa_delete BEFORE DELETE ON taxa
WHEN NOT EXISTS (SELECT 1 FROM recovery_write_grant WHERE id = 1 AND expires_at > unixepoch())
BEGIN
  SELECT RAISE(ABORT, 'Recovery write grant required');
END;

CREATE TRIGGER recovery_guard_taxon_aliases_insert BEFORE INSERT ON taxon_aliases
WHEN NOT EXISTS (SELECT 1 FROM recovery_write_grant WHERE id = 1 AND expires_at > unixepoch())
BEGIN
  SELECT RAISE(ABORT, 'Recovery write grant required');
END;

CREATE TRIGGER recovery_guard_taxon_aliases_update BEFORE UPDATE ON taxon_aliases
WHEN NOT EXISTS (SELECT 1 FROM recovery_write_grant WHERE id = 1 AND expires_at > unixepoch())
BEGIN
  SELECT RAISE(ABORT, 'Recovery write grant required');
END;

CREATE TRIGGER recovery_guard_taxon_aliases_delete BEFORE DELETE ON taxon_aliases
WHEN NOT EXISTS (SELECT 1 FROM recovery_write_grant WHERE id = 1 AND expires_at > unixepoch())
BEGIN
  SELECT RAISE(ABORT, 'Recovery write grant required');
END;

CREATE TRIGGER recovery_guard_taxon_harvest_months_insert BEFORE INSERT ON taxon_harvest_months
WHEN NOT EXISTS (SELECT 1 FROM recovery_write_grant WHERE id = 1 AND expires_at > unixepoch())
BEGIN
  SELECT RAISE(ABORT, 'Recovery write grant required');
END;

CREATE TRIGGER recovery_guard_taxon_harvest_months_update BEFORE UPDATE ON taxon_harvest_months
WHEN NOT EXISTS (SELECT 1 FROM recovery_write_grant WHERE id = 1 AND expires_at > unixepoch())
BEGIN
  SELECT RAISE(ABORT, 'Recovery write grant required');
END;

CREATE TRIGGER recovery_guard_taxon_harvest_months_delete BEFORE DELETE ON taxon_harvest_months
WHEN NOT EXISTS (SELECT 1 FROM recovery_write_grant WHERE id = 1 AND expires_at > unixepoch())
BEGIN
  SELECT RAISE(ABORT, 'Recovery write grant required');
END;
