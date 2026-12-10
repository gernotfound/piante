// Imports install triggers after inserting rows. Validate the invariants that
// INSERT triggers (and foreign keys alone) cannot establish retrospectively.
const histories = {
  container_placements: ["location_id", "placed_on"],
  specimen_placements: ["mode", "container_id", "location_id", "placed_on"],
  cultivation_events: ["kind", "event_on", "acquisition_source", "rootstock",
    "method", "scion_label", "flower_count", "fruit_count", "weight_g",
    "water_l", "product", "dose", "dose_unit", "target", "pollen_source",
    "outcome", "propagule_count", "health_status", "symptoms", "death_cause", "note"]
};

export function invalidHistory(db) {
  // A cycle disconnected from any root is impossible through the normal API,
  // even if its foreign keys and inherited sequence values are consistent.
  function disconnected(table, parent) {
    return db.prepare("WITH RECURSIVE reachable(id) AS (" +
      "SELECT id FROM main." + table + " WHERE " + parent + " IS NULL UNION ALL " +
      "SELECT child.id FROM main." + table + " child JOIN reachable r ON child." + parent + "=r.id" +
      ") SELECT (SELECT count(*) FROM reachable) <> (SELECT count(*) FROM main." + table + ") AS invalid").get().invalid === 1;
  }
  if (disconnected("cultivation_locations", "parent_id")) return "cultivation_locations";
  for (const [table, fields] of Object.entries(histories)) {
    if (disconnected(table, "supersedes_id")) return table;
    const differences = fields.map(key => "child." + key + " IS NOT previous." + key).join(" OR ");
    if (db.prepare("SELECT 1 FROM main." + table + " child JOIN main." + table +
      " previous ON child.supersedes_id=previous.id WHERE " +
      "child.sequence_at IS NOT COALESCE(previous.sequence_at,previous.created_at) OR " +
      "child.sequence_id IS NOT COALESCE(previous.sequence_id,previous.id) OR " +
      "(child.voided=1 AND (previous.voided<>0 OR " + differences + ")) LIMIT 1").get()) return table;
  }
  return null;
}
