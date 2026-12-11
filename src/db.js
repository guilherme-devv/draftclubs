import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

export const DATA_DIR = process.env.DATA_DIR || '/data';
fs.mkdirSync(DATA_DIR, { recursive: true });

export const db = new DatabaseSync(path.join(DATA_DIR, 'hub.db'));
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  pass_hash TEXT NOT NULL,
  name TEXT,
  gamertag TEXT,
  platform TEXT NOT NULL DEFAULT 'common-gen5',
  positions TEXT NOT NULL DEFAULT '[]',          -- ["VOL","ZAG"] (1ª = principal)
  region TEXT,
  timezone TEXT DEFAULT 'America/Sao_Paulo',
  avail_days TEXT NOT NULL DEFAULT '[]',         -- [0..6] (0 = domingo)
  avail_from TEXT,                               -- "21:00"
  avail_to TEXT,                                 -- "23:30" (pode virar a meia-noite)
  market_status TEXT NOT NULL DEFAULT 'open',    -- looking | open | unavailable
  has_mic INTEGER NOT NULL DEFAULT 1,
  discord TEXT,
  whatsapp TEXT,
  bio TEXT,
  club_id TEXT REFERENCES clubs(id) ON DELETE SET NULL,
  club_link_status TEXT NOT NULL DEFAULT 'none', -- none | pending | verified
  is_admin INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  last_seen_at INTEGER
);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);

-- Identidade própria do clube (id interno) desacoplada do ID da EA, que muda a cada edição anual.
CREATE TABLE IF NOT EXISTS clubs (
  id TEXT PRIMARY KEY,                -- internal_club_uuid
  lineage_id TEXT,                    -- liga o mesmo clube entre edições (fc27 → fc28)
  edition TEXT NOT NULL,              -- fc27
  platform TEXT NOT NULL,             -- common-gen5 | nx
  ea_club_id TEXT NOT NULL,
  name TEXT NOT NULL,
  crest_asset_id TEXT,
  team_id INTEGER,
  region_id INTEGER,
  stadium TEXT,
  kit_color1 INTEGER, kit_color2 INTEGER,
  division INTEGER,
  best_division INTEGER,
  skill_rating INTEGER,
  games INTEGER, wins INTEGER, ties INTEGER, losses INTEGER,
  goals INTEGER, goals_against INTEGER,
  win_streak INTEGER, unbeaten_streak INTEGER,
  promotions INTEGER, relegations INTEGER,
  playoff_json TEXT,
  overall_json TEXT,
  info_json TEXT,
  captain_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  last_synced_at INTEGER,
  last_sync_status TEXT,              -- ok | partial | error
  last_sync_error TEXT,
  last_viewed_at INTEGER,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  UNIQUE (edition, platform, ea_club_id)
);

CREATE TABLE IF NOT EXISTS club_members (
  club_id TEXT NOT NULL REFERENCES clubs(id) ON DELETE CASCADE,
  gamertag TEXT NOT NULL,
  pro_name TEXT, pro_pos INTEGER, pro_overall INTEGER, pro_height INTEGER, pro_nationality INTEGER,
  favorite_position TEXT,
  games INTEGER DEFAULT 0, win_rate INTEGER DEFAULT 0,
  goals INTEGER DEFAULT 0, assists INTEGER DEFAULT 0,
  rating REAL DEFAULT 0,
  shot_rate INTEGER DEFAULT 0,
  passes_made INTEGER DEFAULT 0, pass_rate INTEGER DEFAULT 0,
  tackles_made INTEGER DEFAULT 0, tackle_rate INTEGER DEFAULT 0,
  clean_sheets_gk INTEGER DEFAULT 0, clean_sheets_def INTEGER DEFAULT 0,
  motm INTEGER DEFAULT 0, red_cards INTEGER DEFAULT 0,
  career_games INTEGER, career_goals INTEGER, career_assists INTEGER, career_motm INTEGER, career_rating REAL,
  active INTEGER NOT NULL DEFAULT 1,
  updated_at INTEGER,
  PRIMARY KEY (club_id, gamertag)
);
CREATE INDEX IF NOT EXISTS ix_members_tag ON club_members(gamertag COLLATE NOCASE);

CREATE TABLE IF NOT EXISTS favorites (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  club_id TEXT NOT NULL REFERENCES clubs(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (user_id, club_id)
);

CREATE TABLE IF NOT EXISTS matches (
  id INTEGER PRIMARY KEY,
  edition TEXT NOT NULL,
  platform TEXT NOT NULL,
  ea_match_id TEXT NOT NULL,
  match_type TEXT NOT NULL,           -- leagueMatch | playoffMatch | friendlyMatch
  played_at INTEGER NOT NULL,         -- unix UTC
  home_ea_id TEXT NOT NULL, away_ea_id TEXT NOT NULL,
  home_club_id TEXT REFERENCES clubs(id) ON DELETE SET NULL,
  away_club_id TEXT REFERENCES clubs(id) ON DELETE SET NULL,
  home_name TEXT, away_name TEXT,
  home_crest TEXT, away_crest TEXT,
  home_goals INTEGER, away_goals INTEGER,
  is_dnf INTEGER NOT NULL DEFAULT 0,
  dnf_winner_ea_id TEXT,
  raw_json TEXT,                      -- JSON bruto arquivado p/ reprocessamento
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  UNIQUE (edition, platform, ea_match_id)
);
CREATE INDEX IF NOT EXISTS ix_matches_home ON matches(home_ea_id, played_at);
CREATE INDEX IF NOT EXISTS ix_matches_away ON matches(away_ea_id, played_at);

CREATE TABLE IF NOT EXISTS match_player_stats (
  match_id INTEGER NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  ea_club_id TEXT NOT NULL,
  gamertag TEXT NOT NULL,
  pos TEXT,
  rating REAL, goals INTEGER, assists INTEGER, shots INTEGER,
  passes_made INTEGER, pass_attempts INTEGER,
  tackles_made INTEGER, tackle_attempts INTEGER,
  saves INTEGER, goals_conceded INTEGER, clean_sheet INTEGER,
  mom INTEGER, red_cards INTEGER, seconds_played INTEGER,
  PRIMARY KEY (match_id, ea_club_id, gamertag)
);
CREATE INDEX IF NOT EXISTS ix_mps_tag ON match_player_stats(gamertag COLLATE NOCASE, ea_club_id);

CREATE TABLE IF NOT EXISTS recruitment_posts (
  id INTEGER PRIMARY KEY,
  club_id TEXT NOT NULL REFERENCES clubs(id) ON DELETE CASCADE,
  author_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  positions TEXT NOT NULL DEFAULT '[]',
  title TEXT NOT NULL,
  description TEXT,
  days TEXT NOT NULL DEFAULT '[]',
  time_from TEXT, time_to TEXT,
  min_rating REAL, min_games INTEGER,
  mic_required INTEGER NOT NULL DEFAULT 0,
  contact TEXT,
  status TEXT NOT NULL DEFAULT 'open', -- open | closed
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE TABLE IF NOT EXISTS applications (
  id INTEGER PRIMARY KEY,
  post_id INTEGER NOT NULL REFERENCES recruitment_posts(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  message TEXT,
  status TEXT NOT NULL DEFAULT 'pending', -- pending | accepted | rejected
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  UNIQUE (post_id, user_id)
);
CREATE TABLE IF NOT EXISTS invites (
  id INTEGER PRIMARY KEY,
  club_id TEXT NOT NULL REFERENCES clubs(id) ON DELETE CASCADE,
  from_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  to_user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  to_gamertag TEXT,
  message TEXT,
  status TEXT NOT NULL DEFAULT 'pending', -- pending | accepted | declined
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE TABLE IF NOT EXISTS share_events (
  id INTEGER PRIMARY KEY,
  user_id INTEGER,
  kind TEXT NOT NULL,                     -- player_card | compare_card | match_card
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);

-- ===== Fase 2 (Ligas) — estrutura pronta, sem telas ainda =====
CREATE TABLE IF NOT EXISTS leagues (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  owner_user_id INTEGER REFERENCES users(id),
  platform TEXT NOT NULL DEFAULT 'common-gen5',
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE TABLE IF NOT EXISTS league_seasons (
  id INTEGER PRIMARY KEY,
  league_id INTEGER NOT NULL REFERENCES leagues(id) ON DELETE CASCADE,
  edition TEXT NOT NULL,
  name TEXT NOT NULL,
  format TEXT NOT NULL DEFAULT 'round_robin', -- round_robin | groups_knockout | cup
  status TEXT NOT NULL DEFAULT 'draft'
);
CREATE TABLE IF NOT EXISTS league_teams (
  season_id INTEGER NOT NULL REFERENCES league_seasons(id) ON DELETE CASCADE,
  club_id TEXT NOT NULL REFERENCES clubs(id),
  PRIMARY KEY (season_id, club_id)
);
CREATE TABLE IF NOT EXISTS league_registrations (  -- BID
  season_id INTEGER NOT NULL REFERENCES league_seasons(id) ON DELETE CASCADE,
  club_id TEXT NOT NULL REFERENCES clubs(id),
  gamertag TEXT NOT NULL,
  registered_at INTEGER NOT NULL DEFAULT (unixepoch()),
  released_at INTEGER,
  PRIMARY KEY (season_id, club_id, gamertag)
);
CREATE TABLE IF NOT EXISTS league_fixtures (
  id INTEGER PRIMARY KEY,
  season_id INTEGER NOT NULL REFERENCES league_seasons(id) ON DELETE CASCADE,
  round INTEGER,
  home_club_id TEXT NOT NULL REFERENCES clubs(id),
  away_club_id TEXT NOT NULL REFERENCES clubs(id),
  scheduled_at INTEGER,
  match_id INTEGER REFERENCES matches(id),   -- súmula verificada (friendlyMatch importado)
  home_goals INTEGER, away_goals INTEGER,
  status TEXT NOT NULL DEFAULT 'scheduled'   -- scheduled | played | wo | dnf
);
`);

// ---------- migrações incrementais (ADD COLUMN se faltar) ----------
function addCols(table, cols) {
  const have = new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name));
  for (const [name, def] of cols) if (!have.has(name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${def}`);
}
// v2: build do jogador (declarado) + arquétipo (vem da EA nas partidas)
addCols('users', [
  ['console', 'TEXT'],              // PS5 | XBOX | PC | SWITCH
  ['build_name', 'TEXT'],
  ['ovr', 'INTEGER'], ['height_cm', 'INTEGER'], ['weight_kg', 'INTEGER'],
  ['attrs', "TEXT NOT NULL DEFAULT '{}'"],   // {"RIT":73,"FIN":68,...}
  ['archetype_id', 'INTEGER'],
  ['playstyles', "TEXT NOT NULL DEFAULT '[]'"],
]);
addCols('match_player_stats', [['archetype_id', 'INTEGER']]);
addCols('club_members', [['archetype_id', 'INTEGER']]);
// v3: elenco descoberto pelo crawler de adversários
addCols('clubs', [['roster_synced_at', 'INTEGER'], ['discovered', 'INTEGER NOT NULL DEFAULT 0']]);
// v4: push + modo jogo + PSN
db.exec(`CREATE TABLE IF NOT EXISTS push_subscriptions (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL UNIQUE, p256dh TEXT NOT NULL, auth TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()))`);
addCols('clubs', [['live_until', 'INTEGER'], ['live_by_user_id', 'INTEGER'], ['live_polled_at', 'INTEGER']]);
addCols('users', [['psn_code', 'TEXT'], ['psn_verified', 'INTEGER NOT NULL DEFAULT 0'], ['psn_online_id', 'TEXT'],
  ['psn_account_id', 'TEXT'], ['psn_avatar', 'TEXT'], ['psn_checked_at', 'INTEGER'], ['notify_matches', 'INTEGER NOT NULL DEFAULT 1']]);
// backfill do arquétipo a partir do JSON bruto arquivado (uma vez)
if (db.prepare('SELECT 1 FROM match_player_stats WHERE archetype_id IS NULL LIMIT 1').get()) {
  const upd = db.prepare('UPDATE match_player_stats SET archetype_id=? WHERE match_id=? AND ea_club_id=? AND gamertag=?');
  db.exec('BEGIN');
  for (const r of db.prepare('SELECT id, raw_json FROM matches').all()) {
    let m; try { m = JSON.parse(r.raw_json); } catch { continue; }
    for (const [cid, ps] of Object.entries(m.players || {})) for (const p of Object.values(ps)) {
      const a = Number(p.archetypeid);
      if (Number.isFinite(a)) upd.run(a, r.id, cid, p.playername);
    }
  }
  db.exec('COMMIT');
}
// arquétipo atual de cada membro = o da partida mais recente
export function refreshMemberArchetypes(clubId) {
  db.prepare(`UPDATE club_members SET archetype_id = (
      SELECT p.archetype_id FROM match_player_stats p JOIN matches m ON m.id=p.match_id JOIN clubs c ON c.id=club_members.club_id
      WHERE p.ea_club_id=c.ea_club_id AND p.gamertag=club_members.gamertag COLLATE NOCASE AND p.archetype_id IS NOT NULL
      ORDER BY m.played_at DESC LIMIT 1) ${clubId ? 'WHERE club_id=?' : ''}`).run(...(clubId ? [clubId] : []));
}
refreshMemberArchetypes();

export const one = (sql, ...a) => db.prepare(sql).get(...a);
export const all = (sql, ...a) => db.prepare(sql).all(...a);
export const run = (sql, ...a) => db.prepare(sql).run(...a);
export function tx(fn) {
  db.exec('BEGIN');
  try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
}
