CREATE TABLE IF NOT EXISTS player_name_alignment (
  player_id INTEGER PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
  original_name TEXT,
  suggested_name TEXT,
  manual_name TEXT,
  surname_pinyin TEXT,
  alignment_status TEXT NOT NULL DEFAULT 'unchecked',
  spacing_status TEXT NOT NULL DEFAULT 'unchecked',
  review_status TEXT NOT NULL DEFAULT 'pending',
  review_note TEXT,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_player_name_alignment_review
  ON player_name_alignment(review_status, alignment_status, spacing_status);
