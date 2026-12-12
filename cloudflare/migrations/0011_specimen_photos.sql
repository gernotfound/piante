-- Photo storage is additive; existing botanical records and publication versions are preserved.
-- The two WebP variants fit below D1's 2 MB row limit together.
CREATE TABLE specimen_photo_budget (
  id INTEGER PRIMARY KEY CHECK (id=1),
  bytes_used INTEGER NOT NULL CHECK (typeof(bytes_used)='integer' AND bytes_used BETWEEN 0 AND 250000000),
  photo_count INTEGER NOT NULL CHECK (typeof(photo_count)='integer' AND photo_count BETWEEN 0 AND 10000),
  revision INTEGER NOT NULL CHECK (typeof(revision)='integer' AND revision BETWEEN 0 AND 9007199254740991)
);
INSERT INTO specimen_photo_budget VALUES (1,0,0,0);

CREATE TABLE specimen_photos (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id)=36 AND id GLOB '????????-????-4???-[89ab]???-????????????' AND length(replace(id,'-',''))=32 AND id NOT GLOB '*[^0-9a-f-]*'),
  specimen_id TEXT NOT NULL REFERENCES specimens(id) ON DELETE RESTRICT,
  kind TEXT NOT NULL CHECK (kind IN ('cover','archive')),
  is_public INTEGER NOT NULL DEFAULT 0 CHECK (typeof(is_public)='integer' AND is_public IN (0,1)),
  taken_on TEXT CHECK (taken_on IS NULL OR (length(taken_on)=10 AND date(taken_on,'+0 days') IS NOT NULL AND date(taken_on,'+0 days')=taken_on)),
  note TEXT CHECK (note IS NULL OR (typeof(note)='text' AND length(note)<=500)),
  created_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK (typeof(version)='integer' AND version BETWEEN 1 AND 9007199254740991),
  width INTEGER NOT NULL CHECK (typeof(width)='integer' AND width>0),
  height INTEGER NOT NULL CHECK (typeof(height)='integer' AND height>0),
  sha256 TEXT NOT NULL CHECK (length(sha256)=64 AND sha256 NOT GLOB '*[^0-9a-f]*'),
  image BLOB NOT NULL CHECK (typeof(image)='blob' AND length(image)>0),
  thumb_width INTEGER,
  thumb_height INTEGER,
  thumb_sha256 TEXT,
  thumbnail BLOB,
  byte_count INTEGER NOT NULL CHECK (typeof(byte_count)='integer' AND byte_count=length(image)+coalesce(length(thumbnail),0)),
  CHECK (
    (kind='cover' AND max(width,height)<=3840 AND length(image)<=1400000
      AND typeof(thumbnail)='blob' AND length(thumbnail) BETWEEN 1 AND 80000
      AND typeof(thumb_width)='integer' AND thumb_width BETWEEN 1 AND 640
      AND typeof(thumb_height)='integer' AND thumb_height BETWEEN 1 AND 640
      AND typeof(thumb_sha256)='text' AND length(thumb_sha256)=64 AND thumb_sha256 NOT GLOB '*[^0-9a-f]*')
    OR
    (kind='archive' AND is_public=0 AND max(width,height)<=1600 AND length(image)<=200000
      AND thumbnail IS NULL AND thumb_width IS NULL AND thumb_height IS NULL AND thumb_sha256 IS NULL)
  )
);
CREATE UNIQUE INDEX idx_specimen_photos_cover ON specimen_photos(specimen_id) WHERE kind='cover';
CREATE INDEX idx_specimen_photos_history ON specimen_photos(specimen_id,taken_on DESC,created_at DESC,id DESC);

-- Public binary reads use a narrow projection gated by both publication
-- decisions. Metadata, notes and archived bytes are not public columns.
CREATE VIEW public_specimen_photos AS
SELECT p.id,p.specimen_id,p.version,p.image,p.thumbnail
FROM specimen_photos p JOIN public_catalog c ON c.id=p.specimen_id
WHERE p.kind='cover' AND p.is_public=1;

CREATE TRIGGER recovery_guard_specimen_photos_insert BEFORE INSERT ON specimen_photos
WHEN NOT EXISTS (SELECT 1 FROM recovery_write_grant WHERE id=1 AND expires_at>unixepoch())
BEGIN
  SELECT RAISE(ABORT,'Recovery write grant required');
END;

CREATE TRIGGER recovery_guard_specimen_photos_update BEFORE UPDATE ON specimen_photos
WHEN NOT EXISTS (SELECT 1 FROM recovery_write_grant WHERE id=1 AND expires_at>unixepoch())
BEGIN
  SELECT RAISE(ABORT,'Recovery write grant required');
END;

CREATE TRIGGER recovery_guard_specimen_photos_delete BEFORE DELETE ON specimen_photos
WHEN NOT EXISTS (SELECT 1 FROM recovery_write_grant WHERE id=1 AND expires_at>unixepoch())
BEGIN
  SELECT RAISE(ABORT,'Recovery write grant required');
END;

CREATE TRIGGER recovery_guard_specimen_photo_budget_insert BEFORE INSERT ON specimen_photo_budget
WHEN NOT EXISTS (SELECT 1 FROM recovery_write_grant WHERE id=1 AND expires_at>unixepoch())
BEGIN
  SELECT RAISE(ABORT,'Recovery write grant required');
END;

CREATE TRIGGER recovery_guard_specimen_photo_budget_update BEFORE UPDATE ON specimen_photo_budget
WHEN NOT EXISTS (SELECT 1 FROM recovery_write_grant WHERE id=1 AND expires_at>unixepoch())
BEGIN
  SELECT RAISE(ABORT,'Recovery write grant required');
END;

CREATE TRIGGER recovery_guard_specimen_photo_budget_delete BEFORE DELETE ON specimen_photo_budget
WHEN NOT EXISTS (SELECT 1 FROM recovery_write_grant WHERE id=1 AND expires_at>unixepoch())
BEGIN
  SELECT RAISE(ABORT,'Recovery write grant required');
END;

-- Do not allow INSERT OR REPLACE to bypass archival or reuse an identity.
CREATE TRIGGER specimen_photos_insert BEFORE INSERT ON specimen_photos
BEGIN
  SELECT CASE WHEN NEW.version<>1 OR NEW.is_public<>0
    THEN RAISE(ABORT,'New photo must be private version 1') END;
  SELECT CASE WHEN EXISTS (SELECT 1 FROM specimen_photos WHERE id=NEW.id OR (NEW.kind='cover' AND kind='cover' AND specimen_id=NEW.specimen_id))
    THEN RAISE(ABORT,'Photo already recorded') END;
  SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM specimen_photo_budget WHERE id=1 AND bytes_used+NEW.byte_count<=250000000 AND photo_count<10000)
    THEN RAISE(ABORT,'Photo budget exceeded') END;
END;

CREATE TRIGGER specimen_photos_insert_budget AFTER INSERT ON specimen_photos
BEGIN
  UPDATE specimen_photo_budget SET bytes_used=bytes_used+NEW.byte_count,photo_count=photo_count+1,revision=revision+1 WHERE id=1;
END;

-- A cover can change visibility, or be converted once to an archive photo.
-- Identity, original date and note survive compression. Old bytes are replaced
-- only in the same transaction as the new archive bytes and accounting.
CREATE TRIGGER specimen_photos_update BEFORE UPDATE ON specimen_photos
BEGIN
  SELECT CASE WHEN NEW.id IS NOT OLD.id OR NEW.specimen_id IS NOT OLD.specimen_id OR NEW.created_at IS NOT OLD.created_at
    OR NEW.taken_on IS NOT OLD.taken_on OR NEW.note IS NOT OLD.note OR NEW.version<>OLD.version+1 OR OLD.kind<>'cover'
    THEN RAISE(ABORT,'Invalid photo transition') END;
  SELECT CASE WHEN NEW.kind='cover' AND
    (NEW.image IS NOT OLD.image OR NEW.thumbnail IS NOT OLD.thumbnail OR NEW.width IS NOT OLD.width
     OR NEW.height IS NOT OLD.height OR NEW.sha256 IS NOT OLD.sha256 OR NEW.thumb_width IS NOT OLD.thumb_width
     OR NEW.thumb_height IS NOT OLD.thumb_height OR NEW.thumb_sha256 IS NOT OLD.thumb_sha256
     OR NEW.is_public=OLD.is_public)
    THEN RAISE(ABORT,'Invalid cover change') END;
  SELECT CASE WHEN NEW.is_public=1 AND NOT EXISTS (SELECT 1 FROM public_listings WHERE specimen_id=NEW.specimen_id)
    THEN RAISE(ABORT,'Specimen is not published') END;
  SELECT CASE WHEN NEW.kind='archive' AND (NEW.byte_count>OLD.byte_count OR max(NEW.width,NEW.height)>max(OLD.width,OLD.height))
    THEN RAISE(ABORT,'Archive cannot increase photo size') END;
  SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM specimen_photo_budget WHERE id=1 AND bytes_used>=OLD.byte_count AND bytes_used-OLD.byte_count+NEW.byte_count<=250000000)
    THEN RAISE(ABORT,'Photo budget exceeded') END;
END;

CREATE TRIGGER specimen_photos_update_budget AFTER UPDATE ON specimen_photos
BEGIN
  UPDATE specimen_photo_budget SET bytes_used=bytes_used-OLD.byte_count+NEW.byte_count,revision=revision+1 WHERE id=1;
END;

CREATE TRIGGER specimen_photos_no_delete BEFORE DELETE ON specimen_photos
BEGIN
  SELECT RAISE(ABORT,'Photo history is permanent');
END;

CREATE TRIGGER specimen_photo_budget_no_insert BEFORE INSERT ON specimen_photo_budget
BEGIN
  SELECT RAISE(ABORT,'Photo budget singleton');
END;
CREATE TRIGGER specimen_photo_budget_no_delete BEFORE DELETE ON specimen_photo_budget
BEGIN
  SELECT RAISE(ABORT,'Photo budget singleton');
END;
CREATE TRIGGER specimen_photo_budget_update BEFORE UPDATE ON specimen_photo_budget
WHEN NEW.id IS NOT OLD.id OR NEW.revision<>OLD.revision+1
BEGIN
  SELECT RAISE(ABORT,'Photo budget revision conflict');
END;

-- Withdrawing a listing also withdraws its photo consent. Publishing the same
-- specimen again must not expose the old cover without a new owner decision.
CREATE TRIGGER specimen_photos_withdraw AFTER DELETE ON public_listings
BEGIN
  UPDATE specimen_photos SET is_public=0,version=version+1
    WHERE specimen_id=OLD.specimen_id AND kind='cover' AND is_public=1;
END;

-- Only an explicitly authorized cover gets an internal versioned URL.
-- Keep the existing public URL fallback and every other public field.
DROP VIEW public_catalog;
CREATE VIEW public_catalog AS
SELECT l.specimen_id AS id,
       s.code AS code,
       t.name AS taxon_name,
       t.scientific_name AS scientific_name,
       t.kind AS taxon_kind,
       t.category AS category,
       t.description AS taxon_description,
       t.growth_habit AS growth_habit,
       t.light AS light,
       t.water AS water,
       t.pollination AS taxon_pollination,
       t.cold_min_c AS taxon_cold_min_c,
       c.name AS cultivar_name,
       c.fruit_notes AS cultivar_fruit_notes,
       c.cold_min_c AS cultivar_cold_min_c,
       c.pollination AS cultivar_pollination,
       l.summary AS summary,
       COALESCE((SELECT '/api/v1/catalog/photos/' || p.id || '/' || p.version || '/thumbnail'
           FROM specimen_photos AS p WHERE p.specimen_id=l.specimen_id AND p.kind='cover' AND p.is_public=1),l.photo_url) AS photo_url,
       l.published_at AS published_at,
       t.catalog_class AS catalog_class,
       CASE WHEN c.id IS NULL THEN t.pot_suitability ELSE c.pot_suitability END AS pot_suitability,
       CASE WHEN c.id IS NULL THEN t.pot_notes ELSE c.pot_notes END AS pot_notes,
       CASE WHEN c.id IS NULL THEN (SELECT group_concat(month) FROM taxon_harvest_months WHERE taxon_id=t.id)
            ELSE (SELECT group_concat(month) FROM cultivar_harvest_months WHERE cultivar_id=c.id) END AS harvest_months,
       (SELECT json_group_array(alias) FROM taxon_aliases WHERE taxon_id=t.id) AS taxon_aliases,
       (SELECT json_group_array(alias_key) FROM taxon_aliases WHERE taxon_id=t.id) AS taxon_alias_keys,
       t.name_key AS taxon_name_key,
       c.name_key AS cultivar_name_key
FROM public_listings AS l
JOIN specimens AS s ON s.id = l.specimen_id
JOIN taxa AS t ON t.id = s.taxon_id
LEFT JOIN cultivars AS c ON c.id = s.cultivar_id;
