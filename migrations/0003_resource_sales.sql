CREATE TABLE IF NOT EXISTS new_items (
  id TEXT PRIMARY KEY,
  pack_id TEXT NOT NULL REFERENCES packs(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  item_type TEXT NOT NULL CHECK(item_type IN ('pdf', 'image', 'xlsx', 'pptx')),
  r2_key TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  file_size INTEGER NOT NULL,
  allow_download INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

-- Chunked file storage in D1 so no external/card-gated object storage is required

CREATE TABLE IF NOT EXISTS new_chunks (
  item_id TEXT NOT NULL REFERENCES new_items(id) ON DELETE CASCADE,
  chunk_index INTEGER NOT NULL,
  data BLOB NOT NULL,
  PRIMARY KEY (item_id, chunk_index)
);

INSERT INTO new_items SELECT * FROM pack_items;
INSERT INTO new_chunks SELECT * FROM pack_item_chunks;
DROP TABLE pack_item_chunks;
DROP TABLE pack_items;
ALTER TABLE new_items RENAME TO pack_items;
ALTER TABLE new_chunks RENAME TO pack_item_chunks;
CREATE INDEX idx_pack_items_pack ON pack_items(pack_id, sort_order, created_at);
ALTER TABLE orders ADD COLUMN refunded INTEGER NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN receipt_sent INTEGER NOT NULL DEFAULT 0;
CREATE UNIQUE INDEX unique_payment ON orders(razorpay_payment_id);
CREATE VIEW order_history AS SELECT o.*, CASE
 WHEN refunded >= amount_paise THEN 'refunded'
 WHEN refunded > 0 THEN 'partially refunded'
 WHEN status='created' THEN 'pending'
 ELSE status END AS display_status FROM orders o;

-- Run in the order update transaction. Retries never change the grant date.
CREATE TRIGGER grant_on_capture AFTER UPDATE OF status ON orders
WHEN OLD.status <> 'paid' AND NEW.status='paid' AND NEW.refunded < NEW.amount_paise
BEGIN
 INSERT INTO entitlements(id,user_id,pack_id,order_id,granted_at,expires_at)
 SELECT lower(hex(randomblob(12))),NEW.user_id,NEW.pack_id,NEW.id,NEW.paid_at,
        NEW.paid_at + validity_days * 86400000 FROM packs WHERE id=NEW.pack_id
 ON CONFLICT(user_id,pack_id) DO UPDATE SET order_id=excluded.order_id,
 granted_at=excluded.granted_at,expires_at=excluded.expires_at
 WHERE entitlements.expires_at <= NEW.paid_at;
END;
CREATE TRIGGER revoke_on_full_refund AFTER UPDATE OF refunded ON orders
WHEN NEW.refunded >= NEW.amount_paise AND OLD.refunded < NEW.amount_paise
BEGIN
 DELETE FROM entitlements WHERE order_id=NEW.id;
END;
