-- Dated, private typed observations. Generic journal entries remain free observations.
CREATE TABLE cultivation_events (
  id TEXT PRIMARY KEY NOT NULL,
  specimen_id TEXT NOT NULL REFERENCES specimens(id) ON DELETE RESTRICT,
  kind TEXT NOT NULL CHECK(kind IN ('acquisition','germination','graft','flowering','fruit_set','harvest','watering','fertilization','pruning','treatment','pollination','propagation','health','death')),
  event_on TEXT NOT NULL CHECK(length(event_on)=10 AND date(event_on) IS NOT NULL AND date(event_on)=event_on),
  acquisition_source TEXT CHECK(acquisition_source IS NULL OR (kind IN ('acquisition') AND typeof(acquisition_source)='text' AND length(trim(acquisition_source)) BETWEEN 1 AND 2000)),
  rootstock TEXT CHECK(rootstock IS NULL OR (kind IN ('graft') AND typeof(rootstock)='text' AND length(trim(rootstock)) BETWEEN 1 AND 300)),
  method TEXT CHECK(method IS NULL OR (kind IN ('graft','pruning','pollination','propagation') AND typeof(method)='text' AND length(trim(method)) BETWEEN 1 AND 300)),
  scion_label TEXT CHECK(scion_label IS NULL OR (kind IN ('graft') AND typeof(scion_label)='text' AND length(trim(scion_label)) BETWEEN 1 AND 300)),
  flower_count INTEGER CHECK(flower_count IS NULL OR (kind IN ('flowering') AND typeof(flower_count)='integer' AND flower_count BETWEEN 0 AND 1000000)),
  fruit_count INTEGER CHECK(fruit_count IS NULL OR (kind IN ('fruit_set','harvest') AND typeof(fruit_count)='integer' AND fruit_count BETWEEN 0 AND 1000000)),
  weight_g REAL CHECK(weight_g IS NULL OR (kind IN ('harvest') AND typeof(weight_g) IN ('integer','real') AND weight_g  BETWEEN 0 AND 1000000)),
  water_l REAL CHECK(water_l IS NULL OR (kind IN ('watering') AND typeof(water_l) IN ('integer','real') AND water_l  BETWEEN 0 AND 1000000)),
  product TEXT CHECK(product IS NULL OR (kind IN ('fertilization','treatment') AND typeof(product)='text' AND length(trim(product)) BETWEEN 1 AND 300)),
  dose REAL CHECK(dose IS NULL OR (kind IN ('fertilization','treatment') AND typeof(dose) IN ('integer','real') AND dose  > 0 AND dose <= 1000000)),
  dose_unit TEXT CHECK(dose_unit IS NULL OR (kind IN ('fertilization','treatment') AND dose_unit IN ('mg','g','kg','ml','l'))),
  target TEXT CHECK(target IS NULL OR (kind IN ('treatment') AND typeof(target)='text' AND length(trim(target)) BETWEEN 1 AND 300)),
  pollen_source TEXT CHECK(pollen_source IS NULL OR (kind IN ('pollination') AND typeof(pollen_source)='text' AND length(trim(pollen_source)) BETWEEN 1 AND 300)),
  outcome TEXT CHECK(outcome IS NULL OR (kind IN ('pollination') AND outcome IN ('not_assessed','successful','failed'))),
  propagule_count INTEGER CHECK(propagule_count IS NULL OR (kind IN ('propagation') AND typeof(propagule_count)='integer' AND propagule_count BETWEEN 0 AND 1000000)),
  health_status TEXT CHECK(health_status IS NULL OR (kind IN ('health') AND health_status IN ('healthy','stressed','diseased','pest_damage','unknown'))),
  symptoms TEXT CHECK(symptoms IS NULL OR (kind IN ('health') AND typeof(symptoms)='text' AND length(trim(symptoms)) BETWEEN 1 AND 2000)),
  death_cause TEXT CHECK(death_cause IS NULL OR (kind IN ('death') AND typeof(death_cause)='text' AND length(trim(death_cause)) BETWEEN 1 AND 2000)),
  note TEXT CHECK(note IS NULL OR (typeof(note)='text' AND length(note)<=10000)),
  created_at TEXT NOT NULL,
  supersedes_id TEXT UNIQUE,
  sequence_at TEXT,
  sequence_id TEXT,
  voided INTEGER NOT NULL DEFAULT 0 CHECK(voided IN (0,1)),
  UNIQUE(id,specimen_id),
  FOREIGN KEY(supersedes_id,specimen_id) REFERENCES cultivation_events(id,specimen_id) ON DELETE RESTRICT,
  CHECK(supersedes_id IS NULL OR supersedes_id<>id),
  CHECK((supersedes_id IS NULL AND sequence_at IS NULL AND sequence_id IS NULL) OR
        (supersedes_id IS NOT NULL AND sequence_at IS NOT NULL AND sequence_id IS NOT NULL)),
  CHECK(voided=0 OR supersedes_id IS NOT NULL),
  CHECK((dose IS NULL) = (dose_unit IS NULL)),
  CHECK(kind<>'health' OR health_status IS NOT NULL)
);
CREATE INDEX idx_cultivation_events_date ON cultivation_events(specimen_id,event_on DESC,created_at DESC,id DESC);
CREATE INDEX idx_cultivation_events_kind ON cultivation_events(specimen_id,kind,event_on DESC);
CREATE TRIGGER cultivation_events_no_replace BEFORE INSERT ON cultivation_events
WHEN EXISTS(SELECT 1 FROM cultivation_events WHERE id=NEW.id OR (NEW.supersedes_id IS NOT NULL AND supersedes_id=NEW.supersedes_id))
  OR (NEW.supersedes_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM cultivation_events previous WHERE previous.id=NEW.supersedes_id AND previous.specimen_id=NEW.specimen_id
    AND NEW.sequence_at=COALESCE(previous.sequence_at,previous.created_at)
    AND NEW.sequence_id=COALESCE(previous.sequence_id,previous.id)
    AND (NEW.voided=0 OR (previous.voided=0 AND NEW.kind IS previous.kind AND NEW.event_on IS previous.event_on AND NEW.acquisition_source IS previous.acquisition_source AND NEW.rootstock IS previous.rootstock AND NEW.method IS previous.method AND NEW.scion_label IS previous.scion_label AND NEW.flower_count IS previous.flower_count AND NEW.fruit_count IS previous.fruit_count AND NEW.weight_g IS previous.weight_g AND NEW.water_l IS previous.water_l AND NEW.product IS previous.product AND NEW.dose IS previous.dose AND NEW.dose_unit IS previous.dose_unit AND NEW.target IS previous.target AND NEW.pollen_source IS previous.pollen_source AND NEW.outcome IS previous.outcome AND NEW.propagule_count IS previous.propagule_count AND NEW.health_status IS previous.health_status AND NEW.symptoms IS previous.symptoms AND NEW.death_cause IS previous.death_cause AND NEW.note IS previous.note))))
BEGIN SELECT RAISE(ABORT,'Historical registration conflict'); END;
CREATE TRIGGER cultivation_events_no_update BEFORE UPDATE ON cultivation_events
BEGIN SELECT RAISE(ABORT,'Cultivation events are append-only'); END;
CREATE TRIGGER cultivation_events_no_delete BEFORE DELETE ON cultivation_events
BEGIN SELECT RAISE(ABORT,'Cultivation events are append-only'); END;
