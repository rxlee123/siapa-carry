-- 001: every table in the spec's data model.
-- Timestamps are UTC ISO-8601 strings (new Date().toISOString()), so they sort as text.

CREATE TABLE accounts (
  id            INTEGER PRIMARY KEY,
  provider      TEXT NOT NULL CHECK (provider IN ('google', 'microsoft', 'dev')),
  subject       TEXT NOT NULL,
  display_name  TEXT NOT NULL,
  created_at    TEXT NOT NULL,
  last_seen_at  TEXT NOT NULL,
  UNIQUE (provider, subject)
);

CREATE TABLE sessions (
  token_hash  TEXT PRIMARY KEY,
  account_id  INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  created_at  TEXT NOT NULL,
  expires_at  TEXT NOT NULL
);
CREATE INDEX sessions_by_account ON sessions(account_id);

CREATE TABLE groups (
  id                       TEXT PRIMARY KEY,
  title                    TEXT NOT NULL,
  brief                    TEXT NOT NULL DEFAULT '',
  due_date                 TEXT NOT NULL,
  is_sample                INTEGER NOT NULL DEFAULT 0 CHECK (is_sample IN (0, 1)),
  lecturer_token           TEXT UNIQUE,
  lecturer_link_on_at      TEXT,
  lecturer_last_opened_at  TEXT,
  redrafts_used            INTEGER NOT NULL DEFAULT 0,
  created_at               TEXT NOT NULL,
  updated_at               TEXT NOT NULL
);
CREATE INDEX groups_by_due_date ON groups(due_date);

-- A Member is one row per person per Group. Rows are never deleted while the Group exists:
-- removed Members keep removed_at, and Members whose account was deleted keep account_id NULL.
-- Made-up Members in Sample Groups have sample_name and no account.
CREATE TABLE members (
  id                            INTEGER PRIMARY KEY,
  group_id                      TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  account_id                    INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
  sample_name                   TEXT,
  role                          TEXT NOT NULL CHECK (role IN ('leader', 'member')),
  joined_at                     TEXT NOT NULL,
  removed_at                    TEXT,
  lecturer_prompt_dismissed_at  TEXT
);
CREATE INDEX members_by_group ON members(group_id);
CREATE UNIQUE INDEX members_one_row_per_account ON members(group_id, account_id) WHERE account_id IS NOT NULL;

CREATE TABLE tasks (
  id                INTEGER PRIMARY KEY,
  group_id          TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  position          INTEGER NOT NULL,
  title             TEXT NOT NULL,
  description       TEXT NOT NULL DEFAULT '',
  effort            INTEGER NOT NULL CHECK (effort IN (1, 2, 3, 5, 8)),
  status            TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'proposed', 'claimed', 'done')),
  holder_member_id  INTEGER REFERENCES members(id),
  evidence_url      TEXT,
  done_at           TEXT,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL,
  CHECK ((status = 'open') = (holder_member_id IS NULL)),
  CHECK ((status = 'done') = (done_at IS NOT NULL))
);
CREATE INDEX tasks_by_group ON tasks(group_id, position);

CREATE TABLE events (
  id          INTEGER PRIMARY KEY,
  group_id    TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  member_id   INTEGER REFERENCES members(id),
  task_id     INTEGER REFERENCES tasks(id) ON DELETE SET NULL,
  kind        TEXT NOT NULL,
  detail      TEXT NOT NULL DEFAULT '{}',
  created_at  TEXT NOT NULL
);
CREATE INDEX events_by_group ON events(group_id, id);

CREATE TABLE ai_calls (
  id          INTEGER PRIMARY KEY,
  account_id  INTEGER REFERENCES accounts(id) ON DELETE CASCADE,
  group_id    TEXT REFERENCES groups(id) ON DELETE SET NULL,
  kind        TEXT NOT NULL CHECK (kind IN ('draft', 'image')),
  created_at  TEXT NOT NULL
);
CREATE INDEX ai_calls_by_account ON ai_calls(account_id, created_at);
