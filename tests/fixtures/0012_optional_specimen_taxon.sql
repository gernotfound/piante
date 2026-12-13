-- Candidate migration 0012: run all statements in ONE transaction (D1 batch).
-- Defer FK checks, never disable them. Snapshot child rows before dropping tables:
-- ON DELETE CASCADE still executes even when FK checks are deferred.
-- Restore rows before installing triggers, preserving versions, photo budget and histories.
-- Compare every row in both directions before dropping staging copies.
PRAGMA defer_foreign_keys=ON;

CREATE TABLE migration_0012_specimens AS SELECT * FROM specimens;

CREATE TABLE migration_0012_cultivation_events AS SELECT * FROM cultivation_events;

CREATE TABLE migration_0012_journal_entries AS SELECT * FROM journal_entries;

CREATE TABLE migration_0012_public_listings AS SELECT * FROM public_listings;

CREATE TABLE migration_0012_specimen_measurements AS SELECT * FROM specimen_measurements;

CREATE TABLE migration_0012_specimen_photos AS SELECT * FROM specimen_photos;

CREATE TABLE migration_0012_specimen_placements AS SELECT * FROM specimen_placements;

DROP VIEW public_specimen_photos;

DROP VIEW public_catalog;

DROP VIEW specimen_cultivation_state;

DROP TRIGGER cultivation_events_no_delete;

DROP TRIGGER cultivation_events_no_replace;

DROP TRIGGER cultivation_events_no_update;

DROP TRIGGER journal_entries_no_delete;

DROP TRIGGER journal_entries_no_replace;

DROP TRIGGER journal_entries_no_update;

DROP TRIGGER public_listing_version_delete;

DROP TRIGGER public_listing_version_insert;

DROP TRIGGER public_listing_version_update;

DROP TRIGGER recovery_guard_cultivation_events_delete;

DROP TRIGGER recovery_guard_cultivation_events_insert;

DROP TRIGGER recovery_guard_cultivation_events_update;

DROP TRIGGER recovery_guard_journal_entries_delete;

DROP TRIGGER recovery_guard_journal_entries_insert;

DROP TRIGGER recovery_guard_journal_entries_update;

DROP TRIGGER recovery_guard_public_listings_delete;

DROP TRIGGER recovery_guard_public_listings_insert;

DROP TRIGGER recovery_guard_public_listings_update;

DROP TRIGGER recovery_guard_specimen_measurements_delete;

DROP TRIGGER recovery_guard_specimen_measurements_insert;

DROP TRIGGER recovery_guard_specimen_measurements_update;

DROP TRIGGER recovery_guard_specimen_photos_delete;

DROP TRIGGER recovery_guard_specimen_photos_insert;

DROP TRIGGER recovery_guard_specimen_photos_update;

DROP TRIGGER recovery_guard_specimen_placements_delete;

DROP TRIGGER recovery_guard_specimen_placements_insert;

DROP TRIGGER recovery_guard_specimen_placements_update;

DROP TRIGGER recovery_guard_specimens_delete;

DROP TRIGGER recovery_guard_specimens_insert;

DROP TRIGGER recovery_guard_specimens_update;

DROP TRIGGER specimen_id_not_batch;

DROP TRIGGER specimen_photos_insert;

DROP TRIGGER specimen_photos_insert_budget;

DROP TRIGGER specimen_photos_no_delete;

DROP TRIGGER specimen_photos_update;

DROP TRIGGER specimen_photos_update_budget;

DROP TRIGGER specimen_photos_withdraw;

DROP TRIGGER specimen_placements_no_delete;

DROP TRIGGER specimen_placements_no_replace;

DROP TRIGGER specimen_placements_no_update;

DROP TABLE cultivation_events;

DROP TABLE journal_entries;

DROP TABLE public_listings;

DROP TABLE specimen_measurements;

DROP TABLE specimen_photos;

DROP TABLE specimen_placements;

DROP TABLE specimens;

CREATE TABLE specimens (
  id TEXT PRIMARY KEY NOT NULL,
  taxon_id TEXT REFERENCES taxa(id) ON DELETE RESTRICT,
  cultivar_id TEXT,
  seed_lot_id TEXT,
  code TEXT NOT NULL UNIQUE,
  display_label TEXT,
  life_stage TEXT,
  propagation_method TEXT,
  source_details TEXT,
  private_location TEXT,
  internal_notes TEXT,
  image_url TEXT,
  sown_on TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  FOREIGN KEY (taxon_id, cultivar_id) REFERENCES cultivars(taxon_id, id),
  FOREIGN KEY (taxon_id, seed_lot_id) REFERENCES seed_lots(taxon_id, id),
  FOREIGN KEY (code, id) REFERENCES specimen_code_reservations(code, specimen_id)
,
  CHECK (taxon_id IS NOT NULL OR (cultivar_id IS NULL AND seed_lot_id IS NULL
    AND typeof(display_label) = 'text' AND length(trim(display_label)) BETWEEN 1 AND 180))
);

CREATE TABLE cultivation_events (   id TEXT PRIMARY KEY NOT NULL,   specimen_id TEXT NOT NULL REFERENCES specimens(id) ON DELETE RESTRICT,   kind TEXT NOT NULL CHECK(kind IN ('acquisition','germination','graft','flowering','fruit_set','harvest','watering','fertilization','pruning','treatment','pollination','propagation','health','death')),   event_on TEXT NOT NULL CHECK(length(event_on)=10 AND date(event_on) IS NOT NULL AND date(event_on)=event_on),   acquisition_source TEXT CHECK(acquisition_source IS NULL OR (kind IN ('acquisition') AND typeof(acquisition_source)='text' AND length(trim(acquisition_source)) BETWEEN 1 AND 2000)),   rootstock TEXT CHECK(rootstock IS NULL OR (kind IN ('graft') AND typeof(rootstock)='text' AND length(trim(rootstock)) BETWEEN 1 AND 300)),   method TEXT CHECK(method IS NULL OR (kind IN ('graft','pruning','pollination','propagation') AND typeof(method)='text' AND length(trim(method)) BETWEEN 1 AND 300)),   scion_label TEXT CHECK(scion_label IS NULL OR (kind IN ('graft') AND typeof(scion_label)='text' AND length(trim(scion_label)) BETWEEN 1 AND 300)),   flower_count INTEGER CHECK(flower_count IS NULL OR (kind IN ('flowering') AND typeof(flower_count)='integer' AND flower_count BETWEEN 0 AND 1000000)),   fruit_count INTEGER CHECK(fruit_count IS NULL OR (kind IN ('fruit_set','harvest') AND typeof(fruit_count)='integer' AND fruit_count BETWEEN 0 AND 1000000)),   weight_g REAL CHECK(weight_g IS NULL OR (kind IN ('harvest') AND typeof(weight_g) IN ('integer','real') AND weight_g  BETWEEN 0 AND 1000000)),   water_l REAL CHECK(water_l IS NULL OR (kind IN ('watering') AND typeof(water_l) IN ('integer','real') AND water_l  BETWEEN 0 AND 1000000)),   product TEXT CHECK(product IS NULL OR (kind IN ('fertilization','treatment') AND typeof(product)='text' AND length(trim(product)) BETWEEN 1 AND 300)),   dose REAL CHECK(dose IS NULL OR (kind IN ('fertilization','treatment') AND typeof(dose) IN ('integer','real') AND dose  > 0 AND dose <= 1000000)),   dose_unit TEXT CHECK(dose_unit IS NULL OR (kind IN ('fertilization','treatment') AND dose_unit IN ('mg','g','kg','ml','l'))),   target TEXT CHECK(target IS NULL OR (kind IN ('treatment') AND typeof(target)='text' AND length(trim(target)) BETWEEN 1 AND 300)),   pollen_source TEXT CHECK(pollen_source IS NULL OR (kind IN ('pollination') AND typeof(pollen_source)='text' AND length(trim(pollen_source)) BETWEEN 1 AND 300)),   outcome TEXT CHECK(outcome IS NULL OR (kind IN ('pollination') AND outcome IN ('not_assessed','successful','failed'))),   propagule_count INTEGER CHECK(propagule_count IS NULL OR (kind IN ('propagation') AND typeof(propagule_count)='integer' AND propagule_count BETWEEN 0 AND 1000000)),   health_status TEXT CHECK(health_status IS NULL OR (kind IN ('health') AND health_status IN ('healthy','stressed','diseased','pest_damage','unknown'))),   symptoms TEXT CHECK(symptoms IS NULL OR (kind IN ('health') AND typeof(symptoms)='text' AND length(trim(symptoms)) BETWEEN 1 AND 2000)),   death_cause TEXT CHECK(death_cause IS NULL OR (kind IN ('death') AND typeof(death_cause)='text' AND length(trim(death_cause)) BETWEEN 1 AND 2000)),   note TEXT CHECK(note IS NULL OR (typeof(note)='text' AND length(note)<=10000)),   created_at TEXT NOT NULL,   supersedes_id TEXT UNIQUE,   sequence_at TEXT,   sequence_id TEXT,   voided INTEGER NOT NULL DEFAULT 0 CHECK(voided IN (0,1)),   UNIQUE(id,specimen_id),   FOREIGN KEY(supersedes_id,specimen_id) REFERENCES cultivation_events(id,specimen_id) ON DELETE RESTRICT,   CHECK(supersedes_id IS NULL OR supersedes_id<>id),   CHECK((supersedes_id IS NULL AND sequence_at IS NULL AND sequence_id IS NULL) OR         (supersedes_id IS NOT NULL AND sequence_at IS NOT NULL AND sequence_id IS NOT NULL)),   CHECK(voided=0 OR supersedes_id IS NOT NULL),   CHECK((dose IS NULL) = (dose_unit IS NULL)),   CHECK(kind<>'health' OR health_status IS NOT NULL) );

CREATE TABLE journal_entries (
  id TEXT PRIMARY KEY NOT NULL,
  specimen_id TEXT NOT NULL REFERENCES specimens(id) ON DELETE RESTRICT,
  origin TEXT NOT NULL CHECK (origin IN ('manual', 'automatic')),
  kind TEXT NOT NULL CHECK (length(trim(kind)) > 0),
  note TEXT,
  event_on TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE public_listings (
  specimen_id TEXT PRIMARY KEY NOT NULL REFERENCES specimens(id) ON DELETE CASCADE,
  summary TEXT,
  photo_url TEXT CHECK (photo_url IS NULL OR substr(photo_url, 1, 8) = 'https://'),
  published_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE specimen_measurements (   id TEXT PRIMARY KEY NOT NULL,   specimen_id TEXT NOT NULL REFERENCES specimens(id) ON DELETE RESTRICT,   measured_on TEXT NOT NULL CHECK (length(measured_on) = 10 AND date(measured_on) IS NOT NULL AND date(measured_on) = measured_on),   height_cm REAL CHECK (height_cm IS NULL OR (typeof(height_cm) IN ('integer','real') AND height_cm BETWEEN 0 AND 100000)),   stem_diameter_mm REAL CHECK (stem_diameter_mm IS NULL OR (typeof(stem_diameter_mm) IN ('integer','real') AND stem_diameter_mm BETWEEN 0 AND 100000)),   crown_width_cm REAL CHECK (crown_width_cm IS NULL OR (typeof(crown_width_cm) IN ('integer','real') AND crown_width_cm BETWEEN 0 AND 100000)),   created_at TEXT NOT NULL,   version INTEGER NOT NULL DEFAULT 1 CHECK (typeof(version) = 'integer' AND version > 0),   CHECK (height_cm IS NOT NULL OR stem_diameter_mm IS NOT NULL OR crown_width_cm IS NOT NULL) );

CREATE TABLE specimen_photos (   id TEXT PRIMARY KEY NOT NULL CHECK (length(id)=36 AND id GLOB '????????-????-4???-[89ab]???-????????????' AND length(replace(id,'-',''))=32 AND id NOT GLOB '*[^0-9a-f-]*'),   specimen_id TEXT NOT NULL REFERENCES specimens(id) ON DELETE RESTRICT,   kind TEXT NOT NULL CHECK (kind IN ('cover','archive')),   is_public INTEGER NOT NULL DEFAULT 0 CHECK (typeof(is_public)='integer' AND is_public IN (0,1)),   taken_on TEXT CHECK (taken_on IS NULL OR (length(taken_on)=10 AND date(taken_on,'+0 days') IS NOT NULL AND date(taken_on,'+0 days')=taken_on)),   note TEXT CHECK (note IS NULL OR (typeof(note)='text' AND length(note)<=500)),   created_at TEXT NOT NULL,   version INTEGER NOT NULL DEFAULT 1 CHECK (typeof(version)='integer' AND version BETWEEN 1 AND 9007199254740991),   width INTEGER NOT NULL CHECK (typeof(width)='integer' AND width>0),   height INTEGER NOT NULL CHECK (typeof(height)='integer' AND height>0),   sha256 TEXT NOT NULL CHECK (length(sha256)=64 AND sha256 NOT GLOB '*[^0-9a-f]*'),   image BLOB NOT NULL CHECK (typeof(image)='blob' AND length(image)>0),   thumb_width INTEGER,   thumb_height INTEGER,   thumb_sha256 TEXT,   thumbnail BLOB,   byte_count INTEGER NOT NULL CHECK (typeof(byte_count)='integer' AND byte_count=length(image)+coalesce(length(thumbnail),0)),   CHECK (     (kind='cover' AND max(width,height)<=3840 AND length(image)<=1400000       AND typeof(thumbnail)='blob' AND length(thumbnail) BETWEEN 1 AND 80000       AND typeof(thumb_width)='integer' AND thumb_width BETWEEN 1 AND 640       AND typeof(thumb_height)='integer' AND thumb_height BETWEEN 1 AND 640       AND typeof(thumb_sha256)='text' AND length(thumb_sha256)=64 AND thumb_sha256 NOT GLOB '*[^0-9a-f]*')     OR     (kind='archive' AND is_public=0 AND max(width,height)<=1600 AND length(image)<=200000       AND thumbnail IS NULL AND thumb_width IS NULL AND thumb_height IS NULL AND thumb_sha256 IS NULL)   ) );

CREATE TABLE specimen_placements (   id TEXT PRIMARY KEY NOT NULL,   specimen_id TEXT NOT NULL REFERENCES specimens(id) ON DELETE RESTRICT,   mode TEXT NOT NULL CHECK(mode IN ('ground','container','unknown')),   container_id TEXT REFERENCES cultivation_containers(id) ON DELETE RESTRICT,   location_id TEXT REFERENCES cultivation_locations(id) ON DELETE RESTRICT,   placed_on TEXT NOT NULL CHECK(length(placed_on)=10 AND date(placed_on) IS NOT NULL AND date(placed_on)=placed_on),   created_at TEXT NOT NULL,   supersedes_id TEXT UNIQUE,   sequence_at TEXT,   sequence_id TEXT,   voided INTEGER NOT NULL DEFAULT 0 CHECK(voided IN (0,1)),   UNIQUE(id,specimen_id),   FOREIGN KEY(supersedes_id,specimen_id) REFERENCES specimen_placements(id,specimen_id) ON DELETE RESTRICT,   CHECK(supersedes_id IS NULL OR supersedes_id<>id),   CHECK((supersedes_id IS NULL AND sequence_at IS NULL AND sequence_id IS NULL) OR         (supersedes_id IS NOT NULL AND sequence_at IS NOT NULL AND sequence_id IS NOT NULL)),   CHECK(voided=0 OR supersedes_id IS NOT NULL),   CHECK((mode='container' AND container_id IS NOT NULL AND location_id IS NULL)     OR (mode='ground' AND container_id IS NULL)     OR (mode='unknown' AND container_id IS NULL AND location_id IS NULL)) );

INSERT INTO specimens SELECT * FROM migration_0012_specimens;

INSERT INTO cultivation_events SELECT * FROM migration_0012_cultivation_events;

INSERT INTO journal_entries SELECT * FROM migration_0012_journal_entries;

INSERT INTO public_listings SELECT * FROM migration_0012_public_listings;

INSERT INTO specimen_measurements SELECT * FROM migration_0012_specimen_measurements;

INSERT INTO specimen_photos SELECT * FROM migration_0012_specimen_photos;

INSERT INTO specimen_placements SELECT * FROM migration_0012_specimen_placements;

CREATE TABLE migration_0012_assertion (ok INTEGER NOT NULL CHECK (ok=1));

INSERT INTO migration_0012_assertion VALUES (CASE WHEN
  (SELECT count(*) FROM specimens)=(SELECT count(*) FROM migration_0012_specimens)
  AND NOT EXISTS (SELECT * FROM specimens EXCEPT SELECT * FROM migration_0012_specimens)
  AND NOT EXISTS (SELECT * FROM migration_0012_specimens EXCEPT SELECT * FROM specimens)
  THEN 1 ELSE 0 END);

INSERT INTO migration_0012_assertion VALUES (CASE WHEN
  (SELECT count(*) FROM cultivation_events)=(SELECT count(*) FROM migration_0012_cultivation_events)
  AND NOT EXISTS (SELECT * FROM cultivation_events EXCEPT SELECT * FROM migration_0012_cultivation_events)
  AND NOT EXISTS (SELECT * FROM migration_0012_cultivation_events EXCEPT SELECT * FROM cultivation_events)
  THEN 1 ELSE 0 END);

INSERT INTO migration_0012_assertion VALUES (CASE WHEN
  (SELECT count(*) FROM journal_entries)=(SELECT count(*) FROM migration_0012_journal_entries)
  AND NOT EXISTS (SELECT * FROM journal_entries EXCEPT SELECT * FROM migration_0012_journal_entries)
  AND NOT EXISTS (SELECT * FROM migration_0012_journal_entries EXCEPT SELECT * FROM journal_entries)
  THEN 1 ELSE 0 END);

INSERT INTO migration_0012_assertion VALUES (CASE WHEN
  (SELECT count(*) FROM public_listings)=(SELECT count(*) FROM migration_0012_public_listings)
  AND NOT EXISTS (SELECT * FROM public_listings EXCEPT SELECT * FROM migration_0012_public_listings)
  AND NOT EXISTS (SELECT * FROM migration_0012_public_listings EXCEPT SELECT * FROM public_listings)
  THEN 1 ELSE 0 END);

INSERT INTO migration_0012_assertion VALUES (CASE WHEN
  (SELECT count(*) FROM specimen_measurements)=(SELECT count(*) FROM migration_0012_specimen_measurements)
  AND NOT EXISTS (SELECT * FROM specimen_measurements EXCEPT SELECT * FROM migration_0012_specimen_measurements)
  AND NOT EXISTS (SELECT * FROM migration_0012_specimen_measurements EXCEPT SELECT * FROM specimen_measurements)
  THEN 1 ELSE 0 END);

INSERT INTO migration_0012_assertion VALUES (CASE WHEN
  (SELECT count(*) FROM specimen_photos)=(SELECT count(*) FROM migration_0012_specimen_photos)
  AND NOT EXISTS (SELECT * FROM specimen_photos EXCEPT SELECT * FROM migration_0012_specimen_photos)
  AND NOT EXISTS (SELECT * FROM migration_0012_specimen_photos EXCEPT SELECT * FROM specimen_photos)
  THEN 1 ELSE 0 END);

INSERT INTO migration_0012_assertion VALUES (CASE WHEN
  (SELECT count(*) FROM specimen_placements)=(SELECT count(*) FROM migration_0012_specimen_placements)
  AND NOT EXISTS (SELECT * FROM specimen_placements EXCEPT SELECT * FROM migration_0012_specimen_placements)
  AND NOT EXISTS (SELECT * FROM migration_0012_specimen_placements EXCEPT SELECT * FROM specimen_placements)
  THEN 1 ELSE 0 END);

DROP TABLE migration_0012_specimens;

DROP TABLE migration_0012_cultivation_events;

DROP TABLE migration_0012_journal_entries;

DROP TABLE migration_0012_public_listings;

DROP TABLE migration_0012_specimen_measurements;

DROP TABLE migration_0012_specimen_photos;

DROP TABLE migration_0012_specimen_placements;

DROP TABLE migration_0012_assertion;

CREATE INDEX idx_cultivation_events_date ON cultivation_events(specimen_id,event_on DESC,created_at DESC,id DESC);

CREATE INDEX idx_cultivation_events_kind ON cultivation_events(specimen_id,kind,event_on DESC);

CREATE INDEX idx_journal_specimen_date ON journal_entries(specimen_id, event_on DESC, id DESC);

CREATE INDEX idx_measurements_specimen_date ON specimen_measurements(specimen_id, measured_on DESC, id DESC);

CREATE INDEX idx_public_listings_date ON public_listings(published_at DESC, specimen_id DESC);

CREATE UNIQUE INDEX idx_specimen_photos_cover ON specimen_photos(specimen_id) WHERE kind='cover';

CREATE INDEX idx_specimen_photos_history ON specimen_photos(specimen_id,taken_on DESC,created_at DESC,id DESC);

CREATE INDEX idx_specimen_placements_container ON specimen_placements(container_id) WHERE container_id IS NOT NULL;

CREATE INDEX idx_specimen_placements_date ON specimen_placements(specimen_id,placed_on DESC,created_at DESC,id DESC);

CREATE INDEX idx_specimens_lot ON specimens(seed_lot_id) WHERE seed_lot_id IS NOT NULL;

CREATE INDEX idx_specimens_stage ON specimens(life_stage, id);

CREATE INDEX idx_specimens_taxon ON specimens(taxon_id, id);

CREATE VIEW public_catalog AS SELECT l.specimen_id AS id,        s.code AS code,        t.name AS taxon_name,        t.scientific_name AS scientific_name,        t.kind AS taxon_kind,        t.category AS category,        t.description AS taxon_description,        t.growth_habit AS growth_habit,        t.light AS light,        t.water AS water,        t.pollination AS taxon_pollination,        t.cold_min_c AS taxon_cold_min_c,        c.name AS cultivar_name,        c.fruit_notes AS cultivar_fruit_notes,        c.cold_min_c AS cultivar_cold_min_c,        c.pollination AS cultivar_pollination,        l.summary AS summary,        COALESCE((SELECT '/api/v1/catalog/photos/' || p.id || '/' || p.version || '/thumbnail'            FROM specimen_photos AS p WHERE p.specimen_id=l.specimen_id AND p.kind='cover' AND p.is_public=1),l.photo_url) AS photo_url,        l.published_at AS published_at,        t.catalog_class AS catalog_class,        CASE WHEN c.id IS NULL THEN t.pot_suitability ELSE c.pot_suitability END AS pot_suitability,        CASE WHEN c.id IS NULL THEN t.pot_notes ELSE c.pot_notes END AS pot_notes,        CASE WHEN c.id IS NULL THEN (SELECT group_concat(month) FROM taxon_harvest_months WHERE taxon_id=t.id)             ELSE (SELECT group_concat(month) FROM cultivar_harvest_months WHERE cultivar_id=c.id) END AS harvest_months,        (SELECT json_group_array(alias) FROM taxon_aliases WHERE taxon_id=t.id) AS taxon_aliases,        (SELECT json_group_array(alias_key) FROM taxon_aliases WHERE taxon_id=t.id) AS taxon_alias_keys,        t.name_key AS taxon_name_key,        c.name_key AS cultivar_name_key FROM public_listings AS l JOIN specimens AS s ON s.id = l.specimen_id JOIN taxa AS t ON t.id = s.taxon_id LEFT JOIN cultivars AS c ON c.id = s.cultivar_id;

CREATE VIEW public_specimen_photos AS SELECT p.id,p.specimen_id,p.version,p.image,p.thumbnail FROM specimen_photos p JOIN public_catalog c ON c.id=p.specimen_id WHERE p.kind='cover' AND p.is_public=1;

CREATE VIEW specimen_cultivation_state AS SELECT s.id AS specimen_id,        p.mode AS cultivation_mode,        p.container_id AS container_id,        c.name AS container_name,        c.capacity_l AS capacity_l,        CASE WHEN p.mode='container' THEN cp.location_id ELSE p.location_id END AS location_id,        l.name AS location_name,        m.height_cm AS height_cm,        m.measured_on AS height_measured_on,        h.health_status AS health_status,        h.event_on AS health_on,        (SELECT MAX(e.event_on) FROM cultivation_events e WHERE e.specimen_id=s.id AND e.voided=0 AND NOT EXISTS(SELECT 1 FROM cultivation_events successor WHERE successor.supersedes_id=e.id) AND e.kind='death') AS death_on,        (SELECT MIN(e.event_on) FROM cultivation_events e WHERE e.specimen_id=s.id AND e.voided=0 AND NOT EXISTS(SELECT 1 FROM cultivation_events successor WHERE successor.supersedes_id=e.id) AND e.kind='germination') AS germinated_on FROM specimens s LEFT JOIN specimen_placements p ON p.id=(   SELECT x.id FROM specimen_placements x WHERE x.specimen_id=s.id AND x.voided=0 AND NOT EXISTS(SELECT 1 FROM specimen_placements successor WHERE successor.supersedes_id=x.id)   ORDER BY x.placed_on DESC,COALESCE(x.sequence_at,x.created_at) DESC,COALESCE(x.sequence_id,x.id) DESC LIMIT 1 ) LEFT JOIN cultivation_containers c ON c.id=p.container_id LEFT JOIN container_placements cp ON cp.id=(   SELECT x.id FROM container_placements x WHERE x.container_id=c.id AND x.voided=0 AND NOT EXISTS(SELECT 1 FROM container_placements successor WHERE successor.supersedes_id=x.id)   ORDER BY x.placed_on DESC,COALESCE(x.sequence_at,x.created_at) DESC,COALESCE(x.sequence_id,x.id) DESC LIMIT 1 ) LEFT JOIN cultivation_locations l ON l.id=CASE WHEN p.mode='container' THEN cp.location_id ELSE p.location_id END LEFT JOIN specimen_measurements m ON m.id=(   SELECT x.id FROM specimen_measurements x WHERE x.specimen_id=s.id AND x.height_cm IS NOT NULL   ORDER BY x.measured_on DESC,x.created_at DESC,x.id DESC LIMIT 1 ) LEFT JOIN cultivation_events h ON h.id=(   SELECT x.id FROM cultivation_events x WHERE x.specimen_id=s.id AND x.kind='health' AND x.voided=0 AND NOT EXISTS(SELECT 1 FROM cultivation_events successor WHERE successor.supersedes_id=x.id)   ORDER BY x.event_on DESC,COALESCE(x.sequence_at,x.created_at) DESC,COALESCE(x.sequence_id,x.id) DESC LIMIT 1 );

CREATE TRIGGER cultivation_events_no_delete BEFORE DELETE ON cultivation_events BEGIN SELECT RAISE(ABORT,'Cultivation events are append-only'); END;

CREATE TRIGGER cultivation_events_no_replace BEFORE INSERT ON cultivation_events WHEN EXISTS(SELECT 1 FROM cultivation_events WHERE id=NEW.id OR (NEW.supersedes_id IS NOT NULL AND supersedes_id=NEW.supersedes_id))   OR (NEW.supersedes_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM cultivation_events previous WHERE previous.id=NEW.supersedes_id AND previous.specimen_id=NEW.specimen_id     AND NEW.sequence_at=COALESCE(previous.sequence_at,previous.created_at)     AND NEW.sequence_id=COALESCE(previous.sequence_id,previous.id)     AND (NEW.voided=0 OR (previous.voided=0 AND NEW.kind IS previous.kind AND NEW.event_on IS previous.event_on AND NEW.acquisition_source IS previous.acquisition_source AND NEW.rootstock IS previous.rootstock AND NEW.method IS previous.method AND NEW.scion_label IS previous.scion_label AND NEW.flower_count IS previous.flower_count AND NEW.fruit_count IS previous.fruit_count AND NEW.weight_g IS previous.weight_g AND NEW.water_l IS previous.water_l AND NEW.product IS previous.product AND NEW.dose IS previous.dose AND NEW.dose_unit IS previous.dose_unit AND NEW.target IS previous.target AND NEW.pollen_source IS previous.pollen_source AND NEW.outcome IS previous.outcome AND NEW.propagule_count IS previous.propagule_count AND NEW.health_status IS previous.health_status AND NEW.symptoms IS previous.symptoms AND NEW.death_cause IS previous.death_cause AND NEW.note IS previous.note)))) BEGIN SELECT RAISE(ABORT,'Historical registration conflict'); END;

CREATE TRIGGER cultivation_events_no_update BEFORE UPDATE ON cultivation_events BEGIN SELECT RAISE(ABORT,'Cultivation events are append-only'); END;

CREATE TRIGGER journal_entries_no_delete
  BEFORE DELETE ON journal_entries
  BEGIN SELECT RAISE(ABORT, 'journal entries are append-only'); END;

CREATE TRIGGER journal_entries_no_replace
  BEFORE INSERT ON journal_entries
  WHEN EXISTS (SELECT 1 FROM journal_entries WHERE id = NEW.id)
  BEGIN SELECT RAISE(ABORT, 'journal entry already recorded'); END;

CREATE TRIGGER journal_entries_no_update
  BEFORE UPDATE ON journal_entries
  BEGIN SELECT RAISE(ABORT, 'journal entries are append-only'); END;

CREATE TRIGGER public_listing_version_delete AFTER DELETE ON public_listings
BEGIN UPDATE specimens SET version=version+1, updated_at=OLD.updated_at WHERE id=OLD.specimen_id; END;

CREATE TRIGGER public_listing_version_insert AFTER INSERT ON public_listings
BEGIN UPDATE specimens SET version=version+1, updated_at=NEW.updated_at WHERE id=NEW.specimen_id; END;

CREATE TRIGGER public_listing_version_update AFTER UPDATE ON public_listings
BEGIN UPDATE specimens SET version=version+1, updated_at=NEW.updated_at WHERE id=NEW.specimen_id; END;

CREATE TRIGGER recovery_guard_cultivation_events_delete BEFORE DELETE ON cultivation_events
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

CREATE TRIGGER recovery_guard_journal_entries_delete BEFORE DELETE ON journal_entries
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

CREATE TRIGGER recovery_guard_public_listings_delete BEFORE DELETE ON public_listings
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

CREATE TRIGGER recovery_guard_specimen_measurements_delete BEFORE DELETE ON specimen_measurements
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

CREATE TRIGGER recovery_guard_specimen_photos_delete BEFORE DELETE ON specimen_photos WHEN NOT EXISTS (SELECT 1 FROM recovery_write_grant WHERE id=1 AND expires_at>unixepoch()) BEGIN   SELECT RAISE(ABORT,'Recovery write grant required'); END;

CREATE TRIGGER recovery_guard_specimen_photos_insert BEFORE INSERT ON specimen_photos WHEN NOT EXISTS (SELECT 1 FROM recovery_write_grant WHERE id=1 AND expires_at>unixepoch()) BEGIN   SELECT RAISE(ABORT,'Recovery write grant required'); END;

CREATE TRIGGER recovery_guard_specimen_photos_update BEFORE UPDATE ON specimen_photos WHEN NOT EXISTS (SELECT 1 FROM recovery_write_grant WHERE id=1 AND expires_at>unixepoch()) BEGIN   SELECT RAISE(ABORT,'Recovery write grant required'); END;

CREATE TRIGGER recovery_guard_specimen_placements_delete BEFORE DELETE ON specimen_placements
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

CREATE TRIGGER recovery_guard_specimens_delete BEFORE DELETE ON specimens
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

CREATE TRIGGER specimen_id_not_batch BEFORE INSERT ON specimens WHEN EXISTS(SELECT 1 FROM cultivation_batches WHERE kind='specimens' AND id=NEW.id) BEGIN SELECT RAISE(ABORT,'Cultivation batch conflict'); END;

CREATE TRIGGER specimen_photos_insert BEFORE INSERT ON specimen_photos BEGIN   SELECT CASE WHEN NEW.version<>1 OR NEW.is_public<>0     THEN RAISE(ABORT,'New photo must be private version 1') END;   SELECT CASE WHEN EXISTS (SELECT 1 FROM specimen_photos WHERE id=NEW.id OR (NEW.kind='cover' AND kind='cover' AND specimen_id=NEW.specimen_id))     THEN RAISE(ABORT,'Photo already recorded') END;   SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM specimen_photo_budget WHERE id=1 AND bytes_used+NEW.byte_count<=250000000 AND photo_count<10000)     THEN RAISE(ABORT,'Photo budget exceeded') END; END;

CREATE TRIGGER specimen_photos_insert_budget AFTER INSERT ON specimen_photos BEGIN   UPDATE specimen_photo_budget SET bytes_used=bytes_used+NEW.byte_count,photo_count=photo_count+1,revision=revision+1 WHERE id=1; END;

CREATE TRIGGER specimen_photos_no_delete BEFORE DELETE ON specimen_photos BEGIN   SELECT RAISE(ABORT,'Photo history is permanent'); END;

CREATE TRIGGER specimen_photos_update BEFORE UPDATE ON specimen_photos BEGIN   SELECT CASE WHEN NEW.id IS NOT OLD.id OR NEW.specimen_id IS NOT OLD.specimen_id OR NEW.created_at IS NOT OLD.created_at     OR NEW.taken_on IS NOT OLD.taken_on OR NEW.note IS NOT OLD.note OR NEW.version<>OLD.version+1 OR OLD.kind<>'cover'     THEN RAISE(ABORT,'Invalid photo transition') END;   SELECT CASE WHEN NEW.kind='cover' AND     (NEW.image IS NOT OLD.image OR NEW.thumbnail IS NOT OLD.thumbnail OR NEW.width IS NOT OLD.width      OR NEW.height IS NOT OLD.height OR NEW.sha256 IS NOT OLD.sha256 OR NEW.thumb_width IS NOT OLD.thumb_width      OR NEW.thumb_height IS NOT OLD.thumb_height OR NEW.thumb_sha256 IS NOT OLD.thumb_sha256      OR NEW.is_public=OLD.is_public)     THEN RAISE(ABORT,'Invalid cover change') END;   SELECT CASE WHEN NEW.is_public=1 AND NOT EXISTS (SELECT 1 FROM public_listings WHERE specimen_id=NEW.specimen_id)     THEN RAISE(ABORT,'Specimen is not published') END;   SELECT CASE WHEN NEW.kind='archive' AND (NEW.byte_count>OLD.byte_count OR max(NEW.width,NEW.height)>max(OLD.width,OLD.height))     THEN RAISE(ABORT,'Archive cannot increase photo size') END;   SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM specimen_photo_budget WHERE id=1 AND bytes_used>=OLD.byte_count AND bytes_used-OLD.byte_count+NEW.byte_count<=250000000)     THEN RAISE(ABORT,'Photo budget exceeded') END; END;

CREATE TRIGGER specimen_photos_update_budget AFTER UPDATE ON specimen_photos BEGIN   UPDATE specimen_photo_budget SET bytes_used=bytes_used-OLD.byte_count+NEW.byte_count,revision=revision+1 WHERE id=1; END;

CREATE TRIGGER specimen_photos_withdraw AFTER DELETE ON public_listings BEGIN   UPDATE specimen_photos SET is_public=0,version=version+1     WHERE specimen_id=OLD.specimen_id AND kind='cover' AND is_public=1; END;

CREATE TRIGGER specimen_placements_no_delete BEFORE DELETE ON specimen_placements BEGIN SELECT RAISE(ABORT,'Historical registrations are append-only'); END;

CREATE TRIGGER specimen_placements_no_replace BEFORE INSERT ON specimen_placements WHEN EXISTS(SELECT 1 FROM specimen_placements WHERE id=NEW.id OR (NEW.supersedes_id IS NOT NULL AND supersedes_id=NEW.supersedes_id))   OR (NEW.supersedes_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM specimen_placements previous WHERE previous.id=NEW.supersedes_id AND previous.specimen_id=NEW.specimen_id     AND NEW.sequence_at=COALESCE(previous.sequence_at,previous.created_at)     AND NEW.sequence_id=COALESCE(previous.sequence_id,previous.id)     AND (NEW.voided=0 OR (previous.voided=0 AND NEW.mode IS previous.mode AND NEW.container_id IS previous.container_id AND NEW.location_id IS previous.location_id AND NEW.placed_on IS previous.placed_on)))) BEGIN SELECT RAISE(ABORT,'Historical registration conflict'); END;

CREATE TRIGGER specimen_placements_no_update BEFORE UPDATE ON specimen_placements BEGIN SELECT RAISE(ABORT,'Historical registrations are append-only'); END;

CREATE TRIGGER specimen_classification_publication_guard
  BEFORE UPDATE OF taxon_id ON specimens
  WHEN NEW.taxon_id IS NULL AND EXISTS (SELECT 1 FROM public_listings WHERE specimen_id=OLD.id)
  BEGIN SELECT RAISE(ABORT, 'Specimen classification required'); END;

CREATE TRIGGER public_listing_classification_insert
  BEFORE INSERT ON public_listings
  WHEN NOT EXISTS (SELECT 1 FROM specimens WHERE id=NEW.specimen_id AND taxon_id IS NOT NULL)
  BEGIN SELECT RAISE(ABORT, 'Specimen classification required'); END;

CREATE TRIGGER public_listing_classification_update
  BEFORE UPDATE OF specimen_id ON public_listings
  WHEN NOT EXISTS (SELECT 1 FROM specimens WHERE id=NEW.specimen_id AND taxon_id IS NOT NULL)
  BEGIN SELECT RAISE(ABORT, 'Specimen classification required'); END;
