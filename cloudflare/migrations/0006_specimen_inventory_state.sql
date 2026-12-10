-- Current private state is derived from dated observations, not duplicated on specimens.
CREATE VIEW specimen_cultivation_state AS
SELECT s.id AS specimen_id,
       p.mode AS cultivation_mode,
       p.container_id AS container_id,
       c.name AS container_name,
       c.capacity_l AS capacity_l,
       CASE WHEN p.mode='container' THEN cp.location_id ELSE p.location_id END AS location_id,
       l.name AS location_name,
       m.height_cm AS height_cm,
       m.measured_on AS height_measured_on,
       h.health_status AS health_status,
       h.event_on AS health_on,
       (SELECT MAX(e.event_on) FROM cultivation_events e WHERE e.specimen_id=s.id AND e.voided=0 AND NOT EXISTS(SELECT 1 FROM cultivation_events successor WHERE successor.supersedes_id=e.id) AND e.kind='death') AS death_on,
       (SELECT MIN(e.event_on) FROM cultivation_events e WHERE e.specimen_id=s.id AND e.voided=0 AND NOT EXISTS(SELECT 1 FROM cultivation_events successor WHERE successor.supersedes_id=e.id) AND e.kind='germination') AS germinated_on
FROM specimens s
LEFT JOIN specimen_placements p ON p.id=(
  SELECT x.id FROM specimen_placements x WHERE x.specimen_id=s.id AND x.voided=0 AND NOT EXISTS(SELECT 1 FROM specimen_placements successor WHERE successor.supersedes_id=x.id)
  ORDER BY x.placed_on DESC,COALESCE(x.sequence_at,x.created_at) DESC,COALESCE(x.sequence_id,x.id) DESC LIMIT 1
)
LEFT JOIN cultivation_containers c ON c.id=p.container_id
LEFT JOIN container_placements cp ON cp.id=(
  SELECT x.id FROM container_placements x WHERE x.container_id=c.id AND x.voided=0 AND NOT EXISTS(SELECT 1 FROM container_placements successor WHERE successor.supersedes_id=x.id)
  ORDER BY x.placed_on DESC,COALESCE(x.sequence_at,x.created_at) DESC,COALESCE(x.sequence_id,x.id) DESC LIMIT 1
)
LEFT JOIN cultivation_locations l ON l.id=CASE WHEN p.mode='container' THEN cp.location_id ELSE p.location_id END
LEFT JOIN specimen_measurements m ON m.id=(
  SELECT x.id FROM specimen_measurements x WHERE x.specimen_id=s.id AND x.height_cm IS NOT NULL
  ORDER BY x.measured_on DESC,x.created_at DESC,x.id DESC LIMIT 1
)
LEFT JOIN cultivation_events h ON h.id=(
  SELECT x.id FROM cultivation_events x WHERE x.specimen_id=s.id AND x.kind='health' AND x.voided=0 AND NOT EXISTS(SELECT 1 FROM cultivation_events successor WHERE successor.supersedes_id=x.id)
  ORDER BY x.event_on DESC,COALESCE(x.sequence_at,x.created_at) DESC,COALESCE(x.sequence_id,x.id) DESC LIMIT 1
);
