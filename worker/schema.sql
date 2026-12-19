-- One row per garden. The server is the only thing that changes state (the whole garden as JSON, a few KB).
CREATE TABLE IF NOT EXISTS gardens (
  public_id    TEXT PRIMARY KEY,
  rev          INTEGER NOT NULL,            -- bumps on every change; a change is saved only if rev hasn't moved
  state        TEXT NOT NULL,
  created_at   INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL,
  seen_at      INTEGER NOT NULL,            -- when the owner last opened or played it (guest gardens expire from this)
  visit_at     INTEGER NOT NULL DEFAULT 0,  -- when a visitor last watered it (through an embed)
  last_aid     TEXT,                        -- the last action's id and result, so a retried request isn't applied twice
  last_result  TEXT,
  google_sub   TEXT UNIQUE,                 -- the Google account it's linked to (Google's account id). NULL: a guest garden
  email        TEXT                         -- that account's verified email: the owner checks it with the Player ID before a gift
);
CREATE INDEX IF NOT EXISTS gardens_guests ON gardens (seen_at) WHERE google_sub IS NULL;

-- Keys that can play a garden: one per device. Only SHA-256 hashes are stored; the keys stay on the devices.
CREATE TABLE IF NOT EXISTS keys (
  key_hash     TEXT PRIMARY KEY,
  public_id    TEXT NOT NULL REFERENCES gardens (public_id),
  created_at   INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS keys_by_garden ON keys (public_id);
