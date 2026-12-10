-- Locations and containers are independent of specimens. Historical placements reference them.
CREATE TABLE cultivation_locations (
  id TEXT PRIMARY KEY NOT NULL,
  parent_id TEXT REFERENCES cultivation_locations(id) ON DELETE RESTRICT,
  name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 120),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version > 0),
  CHECK(parent_id IS NULL OR parent_id <> id)
);
CREATE UNIQUE INDEX idx_cultivation_location_name ON cultivation_locations(COALESCE(parent_id,''),name COLLATE NOCASE);
CREATE TRIGGER cultivation_location_parent_immutable BEFORE UPDATE OF parent_id ON cultivation_locations
WHEN NEW.parent_id IS NOT OLD.parent_id
BEGIN SELECT RAISE(ABORT,'Location parent is immutable'); END;
CREATE TABLE cultivation_containers (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL COLLATE NOCASE UNIQUE CHECK(length(trim(name)) BETWEEN 1 AND 120),
  capacity_l REAL CHECK(capacity_l IS NULL OR (typeof(capacity_l) IN ('integer','real') AND capacity_l > 0 AND capacity_l <= 100000)),
  diameter_cm REAL CHECK(diameter_cm IS NULL OR (typeof(diameter_cm) IN ('integer','real') AND diameter_cm > 0 AND diameter_cm <= 100000)),
  height_cm REAL CHECK(height_cm IS NULL OR (typeof(height_cm) IN ('integer','real') AND height_cm > 0 AND height_cm <= 100000)),
  material TEXT,
  substrate TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version > 0)
);
CREATE TABLE container_placements (
  id TEXT PRIMARY KEY NOT NULL,
  container_id TEXT NOT NULL REFERENCES cultivation_containers(id) ON DELETE RESTRICT,
  location_id TEXT REFERENCES cultivation_locations(id) ON DELETE RESTRICT,
  placed_on TEXT NOT NULL CHECK(length(placed_on)=10 AND date(placed_on) IS NOT NULL AND date(placed_on)=placed_on),
  created_at TEXT NOT NULL,
  supersedes_id TEXT UNIQUE,
  sequence_at TEXT,
  sequence_id TEXT,
  voided INTEGER NOT NULL DEFAULT 0 CHECK(voided IN (0,1)),
  UNIQUE(id,container_id),
  FOREIGN KEY(supersedes_id,container_id) REFERENCES container_placements(id,container_id) ON DELETE RESTRICT,
  CHECK(supersedes_id IS NULL OR supersedes_id<>id),
  CHECK((supersedes_id IS NULL AND sequence_at IS NULL AND sequence_id IS NULL) OR
        (supersedes_id IS NOT NULL AND sequence_at IS NOT NULL AND sequence_id IS NOT NULL)),
  CHECK(voided=0 OR supersedes_id IS NOT NULL)
);
CREATE INDEX idx_container_placements_date ON container_placements(container_id,placed_on DESC,created_at DESC,id DESC);
CREATE TABLE specimen_placements (
  id TEXT PRIMARY KEY NOT NULL,
  specimen_id TEXT NOT NULL REFERENCES specimens(id) ON DELETE RESTRICT,
  mode TEXT NOT NULL CHECK(mode IN ('ground','container','unknown')),
  container_id TEXT REFERENCES cultivation_containers(id) ON DELETE RESTRICT,
  location_id TEXT REFERENCES cultivation_locations(id) ON DELETE RESTRICT,
  placed_on TEXT NOT NULL CHECK(length(placed_on)=10 AND date(placed_on) IS NOT NULL AND date(placed_on)=placed_on),
  created_at TEXT NOT NULL,
  supersedes_id TEXT UNIQUE,
  sequence_at TEXT,
  sequence_id TEXT,
  voided INTEGER NOT NULL DEFAULT 0 CHECK(voided IN (0,1)),
  UNIQUE(id,specimen_id),
  FOREIGN KEY(supersedes_id,specimen_id) REFERENCES specimen_placements(id,specimen_id) ON DELETE RESTRICT,
  CHECK(supersedes_id IS NULL OR supersedes_id<>id),
  CHECK((supersedes_id IS NULL AND sequence_at IS NULL AND sequence_id IS NULL) OR
        (supersedes_id IS NOT NULL AND sequence_at IS NOT NULL AND sequence_id IS NOT NULL)),
  CHECK(voided=0 OR supersedes_id IS NOT NULL),
  CHECK((mode='container' AND container_id IS NOT NULL AND location_id IS NULL)
    OR (mode='ground' AND container_id IS NULL)
    OR (mode='unknown' AND container_id IS NULL AND location_id IS NULL))
);
CREATE INDEX idx_specimen_placements_date ON specimen_placements(specimen_id,placed_on DESC,created_at DESC,id DESC);
CREATE INDEX idx_specimen_placements_container ON specimen_placements(container_id) WHERE container_id IS NOT NULL;

CREATE TRIGGER container_placements_no_replace BEFORE INSERT ON container_placements
WHEN EXISTS(SELECT 1 FROM container_placements WHERE id=NEW.id OR (NEW.supersedes_id IS NOT NULL AND supersedes_id=NEW.supersedes_id))
  OR (NEW.supersedes_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM container_placements previous WHERE previous.id=NEW.supersedes_id AND previous.container_id=NEW.container_id
    AND NEW.sequence_at=COALESCE(previous.sequence_at,previous.created_at)
    AND NEW.sequence_id=COALESCE(previous.sequence_id,previous.id)
    AND (NEW.voided=0 OR (previous.voided=0 AND NEW.location_id IS previous.location_id AND NEW.placed_on IS previous.placed_on))))
BEGIN SELECT RAISE(ABORT,'Historical registration conflict'); END;
CREATE TRIGGER container_placements_no_update BEFORE UPDATE ON container_placements
BEGIN SELECT RAISE(ABORT,'Historical registrations are append-only'); END;
CREATE TRIGGER container_placements_no_delete BEFORE DELETE ON container_placements
BEGIN SELECT RAISE(ABORT,'Historical registrations are append-only'); END;

CREATE TRIGGER specimen_placements_no_replace BEFORE INSERT ON specimen_placements
WHEN EXISTS(SELECT 1 FROM specimen_placements WHERE id=NEW.id OR (NEW.supersedes_id IS NOT NULL AND supersedes_id=NEW.supersedes_id))
  OR (NEW.supersedes_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM specimen_placements previous WHERE previous.id=NEW.supersedes_id AND previous.specimen_id=NEW.specimen_id
    AND NEW.sequence_at=COALESCE(previous.sequence_at,previous.created_at)
    AND NEW.sequence_id=COALESCE(previous.sequence_id,previous.id)
    AND (NEW.voided=0 OR (previous.voided=0 AND NEW.mode IS previous.mode AND NEW.container_id IS previous.container_id AND NEW.location_id IS previous.location_id AND NEW.placed_on IS previous.placed_on))))
BEGIN SELECT RAISE(ABORT,'Historical registration conflict'); END;
CREATE TRIGGER specimen_placements_no_update BEFORE UPDATE ON specimen_placements
BEGIN SELECT RAISE(ABORT,'Historical registrations are append-only'); END;
CREATE TRIGGER specimen_placements_no_delete BEFORE DELETE ON specimen_placements
BEGIN SELECT RAISE(ABORT,'Historical registrations are append-only'); END;
