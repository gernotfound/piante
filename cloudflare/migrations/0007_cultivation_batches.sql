-- The batch receipt is committed with its rows. Only the normalized request digest is retained.
CREATE TABLE cultivation_batches (
  id TEXT PRIMARY KEY NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('specimens','events')),
  request_digest TEXT NOT NULL CHECK(length(request_digest)=64 AND request_digest NOT GLOB '*[^0-9a-f]*'),
  receipt_json TEXT NOT NULL CHECK(length(receipt_json)<=8192 AND json_valid(receipt_json)),
  created_at TEXT NOT NULL
);
CREATE TRIGGER cultivation_batches_no_replace BEFORE INSERT ON cultivation_batches
WHEN EXISTS(SELECT 1 FROM cultivation_batches WHERE id=NEW.id)
 OR (NEW.kind='specimens' AND EXISTS(SELECT 1 FROM specimens WHERE id=NEW.id))
BEGIN SELECT RAISE(ABORT,'Cultivation batch conflict'); END;
CREATE TRIGGER cultivation_batches_no_update BEFORE UPDATE ON cultivation_batches
BEGIN SELECT RAISE(ABORT,'Cultivation batch receipts are immutable'); END;
CREATE TRIGGER cultivation_batches_no_delete BEFORE DELETE ON cultivation_batches
BEGIN SELECT RAISE(ABORT,'Cultivation batch receipts are permanent'); END;
-- A lost single-create response must not be reinterpreted as a bulk creation, or vice versa.
CREATE TRIGGER specimen_id_not_batch BEFORE INSERT ON specimens
WHEN EXISTS(SELECT 1 FROM cultivation_batches WHERE kind='specimens' AND id=NEW.id)
BEGIN SELECT RAISE(ABORT,'Cultivation batch conflict'); END;
