-- Preserve existing records and the original public columns for the live Worker.
ALTER TABLE taxa ADD COLUMN catalog_class TEXT CHECK (catalog_class IS NULL OR catalog_class IN ('fruit', 'fruit_citrus', 'fruit_tropical', 'fruit_mediterranean', 'fruit_temperate', 'fruit_berries', 'vegetable', 'other'));
ALTER TABLE taxa ADD COLUMN pot_suitability TEXT CHECK (pot_suitability IS NULL OR pot_suitability IN ('suitable', 'conditional', 'not_recommended'));
ALTER TABLE taxa ADD COLUMN pot_notes TEXT;
ALTER TABLE cultivars ADD COLUMN pot_suitability TEXT CHECK (pot_suitability IS NULL OR pot_suitability IN ('suitable', 'conditional', 'not_recommended'));
ALTER TABLE cultivars ADD COLUMN pot_notes TEXT;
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
       l.photo_url AS photo_url,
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
