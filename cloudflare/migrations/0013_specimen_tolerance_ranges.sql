-- Optional private specimen data: no inference or backfill from botanical profiles.
ALTER TABLE specimens ADD COLUMN temperature_min_c REAL CHECK (temperature_min_c BETWEEN -90 AND 70);
ALTER TABLE specimens ADD COLUMN temperature_max_c REAL CHECK (temperature_max_c BETWEEN -90 AND 70 AND (temperature_min_c IS NULL OR temperature_min_c <= temperature_max_c));
ALTER TABLE specimens ADD COLUMN soil_ph_min REAL CHECK (soil_ph_min BETWEEN 0 AND 14);
ALTER TABLE specimens ADD COLUMN soil_ph_max REAL CHECK (soil_ph_max BETWEEN 0 AND 14 AND (soil_ph_min IS NULL OR soil_ph_min <= soil_ph_max));
ALTER TABLE specimens ADD COLUMN wind_min_kmh REAL CHECK (wind_min_kmh BETWEEN 0 AND 1000);
ALTER TABLE specimens ADD COLUMN wind_max_kmh REAL CHECK (wind_max_kmh BETWEEN 0 AND 1000 AND (wind_min_kmh IS NULL OR wind_min_kmh <= wind_max_kmh));
