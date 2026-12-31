-- Keep manually granted trials separate from purchases.
UPDATE packs SET validity_days = NULL;
UPDATE entitlements SET expires_at = NULL
WHERE order_id IN (SELECT id FROM orders WHERE status='paid' AND refunded < amount_paise);

DROP TRIGGER grant_on_capture;
CREATE TRIGGER grant_on_capture AFTER UPDATE OF status ON orders
WHEN OLD.status <> 'paid' AND NEW.status='paid' AND NEW.refunded < NEW.amount_paise
BEGIN
 INSERT INTO entitlements(id,user_id,pack_id,order_id,granted_at,expires_at)
 VALUES(lower(hex(randomblob(12))),NEW.user_id,NEW.pack_id,NEW.id,NEW.paid_at,NULL)
 ON CONFLICT(user_id,pack_id) DO UPDATE SET order_id=excluded.order_id,
 granted_at=excluded.granted_at,expires_at=NULL
 WHERE entitlements.expires_at IS NOT NULL;
END;
