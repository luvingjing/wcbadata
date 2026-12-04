CREATE TABLE IF NOT EXISTS admin_trash (
 id INTEGER PRIMARY KEY,
 table_name TEXT NOT NULL,
 record_id INTEGER NOT NULL,
 record_json TEXT NOT NULL,
 deleted_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 purge_after TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_admin_trash_purge ON admin_trash(purge_after);
CREATE INDEX IF NOT EXISTS idx_admin_trash_table_record ON admin_trash(table_name,record_id);
