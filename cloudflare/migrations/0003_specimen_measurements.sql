-- Private dated observations, separate from the current botanical description.
CREATE TABLE specimen_measurements (
  id TEXT PRIMARY KEY NOT NULL,
  specimen_id TEXT NOT NULL REFERENCES specimens(id) ON DELETE RESTRICT,
  measured_on TEXT NOT NULL CHECK (length(measured_on) = 10 AND date(measured_on) IS NOT NULL AND date(measured_on) = measured_on),
  height_cm REAL CHECK (height_cm IS NULL OR (typeof(height_cm) IN ('integer','real') AND height_cm BETWEEN 0 AND 100000)),
  stem_diameter_mm REAL CHECK (stem_diameter_mm IS NULL OR (typeof(stem_diameter_mm) IN ('integer','real') AND stem_diameter_mm BETWEEN 0 AND 100000)),
  crown_width_cm REAL CHECK (crown_width_cm IS NULL OR (typeof(crown_width_cm) IN ('integer','real') AND crown_width_cm BETWEEN 0 AND 100000)),
  created_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK (typeof(version) = 'integer' AND version > 0),
  CHECK (height_cm IS NOT NULL OR stem_diameter_mm IS NOT NULL OR crown_width_cm IS NOT NULL)
);
CREATE INDEX idx_measurements_specimen_date ON specimen_measurements(specimen_id, measured_on DESC, id DESC);
