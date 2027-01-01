CREATE TABLE IF NOT EXISTS subscriptions (
  id TEXT PRIMARY KEY, uid TEXT NOT NULL, endpoint TEXT NOT NULL, keys_json TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS subscriptions_uid ON subscriptions(uid);
CREATE TABLE IF NOT EXISTS jobs (
  uid TEXT NOT NULL, id TEXT NOT NULL, revision INTEGER NOT NULL, source TEXT NOT NULL,
  next_at INTEGER NOT NULL, event_at INTEGER NOT NULL DEFAULT 0, scheduled INTEGER NOT NULL DEFAULT 0,
  lease_until INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(uid,id)
);
CREATE INDEX IF NOT EXISTS jobs_due ON jobs(next_at,lease_until);
CREATE TABLE IF NOT EXISTS deliveries (
  uid TEXT NOT NULL, reminder_id TEXT NOT NULL, at INTEGER NOT NULL, subscription_id TEXT NOT NULL,
  created_at INTEGER NOT NULL, PRIMARY KEY(uid,reminder_id,at,subscription_id)
);
