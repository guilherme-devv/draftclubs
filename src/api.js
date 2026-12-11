import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { db, one, all, run, DATA_DIR } from './db.js';
import { ea, eaState, eaAvailable, EaError, EDITION, PLATFORMS, int, num, cleanName } from './ea.js';
import { syncClub, openClub, maybeBackgroundSync, isSyncing, outcome, COOLDOWN_MS, crawlState, LIVE_MAX, LIVE_HOURS } from './sync.js';
import { vapidPublicKey, sendToUsers } from './push.js';
import { psnState, configureNpsso, lookupProfile, presence, PsnError } from './psn.js';
import crypto from 'node:crypto';
import { hashPw, checkPw, createSession, destroySession, requireUser, loginLimiter } from './auth.js';
import { CHIPS, chipOf, codesOf, radar } from './positions.js';
import { ARCHETYPES, BUILD_PRESETS, ATTRS, CONSOLES, CONSOLE_LABEL, PLAYSTYLES, PLAYSTYLE_SET } from './catalog.js';

export const api = express.Router();
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const bad = (res, msg, code = 400) => res.status(code).json({ error: msg });
const str = (v, max = 200) => (v == null ? null : String(v).trim().slice(0, max) || null);
const json = (v, d) => { try { return JSON.parse(v); } catch { return d; } };
const platformOf = (p) => (PLATFORMS.includes(p) ? p : 'common-gen5');
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

// ---------- serializers ----------
function clubCard(c) {
  if (!c) return null;
  return {
    id: c.id, eaClubId: c.ea_club_id, platform: c.platform, edition: c.edition, name: c.name,
    crest: c.crest_asset_id, division: c.division, skillRating: c.skill_rating,
    games: c.games, wins: c.wins, ties: c.ties, losses: c.losses, goals: c.goals, goalsAgainst: c.goals_against,
    lastSyncedAt: c.last_synced_at, syncStatus: c.last_sync_status,
  };
}
function memberOut(m) {
  const r = radar(m);
  return {
    gamertag: m.gamertag, proName: m.pro_name, pos: r.chip, proPos: m.pro_pos, overall: m.pro_overall,
    games: m.games, goals: m.goals, assists: m.assists, rating: m.rating, winRate: m.win_rate,
    passRate: m.pass_rate, passesMade: m.passes_made, tacklesMade: m.tackles_made, tackleRate: m.tackle_rate,
    shotRate: m.shot_rate, motm: m.motm, redCards: m.red_cards, cleanSheetsGK: m.clean_sheets_gk, cleanSheetsDef: m.clean_sheets_def,
    career: m.career_games == null ? null : { games: m.career_games, goals: m.career_goals, assists: m.career_assists, motm: m.career_motm, rating: m.career_rating },
    active: !!m.active, radar: r.axes, group: r.group, height: m.pro_height, archetypeId: m.archetype_id ?? null,
  };
}
function publicUser(u, { contacts = false } = {}) {
  if (!u) return null;
  const o = {
    id: u.id, name: u.name, gamertag: u.gamertag, platform: u.platform, positions: json(u.positions, []),
    region: u.region, availDays: json(u.avail_days, []), availFrom: u.avail_from, availTo: u.avail_to,
    marketStatus: u.market_status, hasMic: !!u.has_mic, bio: u.bio, clubId: u.club_id, linkStatus: u.club_link_status,
    console: u.console, buildName: u.build_name, ovr: u.ovr, heightCm: u.height_cm, weightKg: u.weight_kg,
    attrs: json(u.attrs, {}), archetypeId: u.archetype_id, playstyles: json(u.playstyles, []),
  };
  o.psnVerified = !!(u.psn_verified && u.psn_online_id && u.gamertag && u.psn_online_id.toLowerCase() === u.gamertag.toLowerCase());
  o.psnAvatar = o.psnVerified ? u.psn_avatar : null;
  o.profileComplete = !!(u.gamertag && o.positions.length && u.build_name && Object.keys(o.attrs).length === ATTRS.length && (u.discord || u.whatsapp));
  if (contacts) Object.assign(o, { discord: u.discord, whatsapp: u.whatsapp });
  return o;
}
function matchOut(m, perspectiveEaId) {
  const homeSide = perspectiveEaId ? String(perspectiveEaId) === m.home_ea_id : true;
  const o = {
    id: m.id, eaMatchId: m.ea_match_id, type: m.match_type, playedAt: m.played_at, isDnf: !!m.is_dnf,
    home: { eaId: m.home_ea_id, clubId: m.home_club_id, name: m.home_name, crest: m.home_crest, goals: m.home_goals },
    away: { eaId: m.away_ea_id, clubId: m.away_club_id, name: m.away_name, crest: m.away_crest, goals: m.away_goals },
  };
  if (perspectiveEaId) {
    const me = homeSide ? o.home : o.away, op = homeSide ? o.away : o.home;
    o.us = me; o.them = op;
    o.result = outcome(me.goals, op.goals, m.dnf_winner_ea_id, perspectiveEaId);
  }
  return o;
}
function clubOr404(req, res) {
  const c = one('SELECT * FROM clubs WHERE id=?', req.params.id);
  if (!c) bad(res, 'Clube não encontrado.', 404);
  return c;
}
const isCaptain = (user, club) => user && club && club.captain_user_id === user.id;

// ---------- status / sessão ----------
api.get('/status', (_req, res) => {
  res.json({
    edition: EDITION,
    ea: { available: eaAvailable(), blockedUntil: eaState.blockedUntil || null, lastOkAt: eaState.lastOkAt, lastError: eaState.lastError, lastErrorAt: eaState.lastErrorAt },
    clubs: one('SELECT COUNT(*) n FROM clubs').n,
    matches: one('SELECT COUNT(*) n FROM matches').n,
    chips: CHIPS,
    psn: { configured: psnState.configured, ok: psnState.ok },
    push: { key: vapidPublicKey },
    catalog: { archetypes: ARCHETYPES, buildPresets: BUILD_PRESETS, attrs: ATTRS, consoles: CONSOLE_LABEL, playstyles: PLAYSTYLES },
  });
});

api.get('/me', (req, res) => {
  if (!req.user) return res.json({ user: null });
  const u = req.user;
  const club = u.club_id ? one('SELECT * FROM clubs WHERE id=?', u.club_id) : null;
  res.json({
    user: { ...publicUser(u, { contacts: true }), notifyMatches: !!u.notify_matches, psnCode: u.psn_code, email: u.email, isAdmin: !!u.is_admin, isCaptain: !!(club && club.captain_user_id === u.id) },
    club: clubCard(club),
    favorites: all('SELECT c.* FROM favorites f JOIN clubs c ON c.id=f.club_id WHERE f.user_id=? ORDER BY f.created_at DESC', u.id).map(clubCard),
  });
});

api.post('/auth/register', loginLimiter, (req, res) => {
  const email = str(req.body?.email, 120)?.toLowerCase();
  const password = String(req.body?.password || '');
  const name = str(req.body?.name, 60);
  if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return bad(res, 'E-mail inválido.');
  if (password.length < 8) return bad(res, 'A senha precisa de pelo menos 8 caracteres.');
  if (one('SELECT 1 FROM users WHERE email=?', email)) return bad(res, 'Já existe uma conta com esse e-mail.');
  const isAdmin = (process.env.ADMIN_EMAILS || '').toLowerCase().split(',').map((s) => s.trim()).includes(email) ? 1 : 0;
  const r = run('INSERT INTO users (email, pass_hash, name, is_admin) VALUES (?,?,?,?)', email, hashPw(password), name, isAdmin);
  // convites feitos antes do cadastro ficam ligados pela gamertag quando ela for vinculada
  createSession(res, r.lastInsertRowid, req.secure);
  res.json({ ok: true });
});
api.post('/auth/login', loginLimiter, (req, res) => {
  const u = one('SELECT * FROM users WHERE email=?', str(req.body?.email, 120)?.toLowerCase() || '');
  if (!u || !checkPw(String(req.body?.password || ''), u.pass_hash)) return bad(res, 'E-mail ou senha incorretos.', 401);
  createSession(res, u.id, req.secure);
  res.json({ ok: true });
});
api.post('/auth/logout', (req, res) => { destroySession(req, res); res.json({ ok: true }); });

// ---------- clubes ----------
function mapSearch(list, platform) {
  return (Array.isArray(list) ? list : []).map((c) => {
    const eaId = String(c.clubId);
    const local = one('SELECT id FROM clubs WHERE edition=? AND platform=? AND ea_club_id=?', EDITION, platform, eaId);
    return {
      eaClubId: eaId, id: local?.id || null, platform, name: cleanName(c.clubInfo?.name || c.clubName),
      crest: c.clubInfo?.customKit?.crestAssetId || null, division: c.currentDivision == null ? null : int(c.currentDivision),
      rank: c.rank ?? null, skillRating: c.skillRating == null ? null : int(c.skillRating),
      games: int(c.gamesPlayed), wins: int(c.wins), ties: int(c.ties), losses: int(c.losses),
      goals: int(c.goals), goalsAgainst: int(c.goalsAgainst),
    };
  });
}

// Busca de clubes. A busca da EA é por prefixo, devolve no máx. ~10 clubes (não necessariamente os mais
// relevantes) e diferencia espaços ("Tropa do goti" ≠ "Tropa  do goti"). Por isso combinamos:
// ID numérico · EA geral + temporada (texto digitado e com espaços colapsados) · base local (substring) ·
// gamertag de jogador já indexado · e, sem nada, a outra plataforma.
api.get('/clubs/search', wrap(async (req, res) => {
  const raw = String(req.query.q ?? '').slice(0, 40).trim();
  const platform = platformOf(req.query.platform);
  if (raw.length < 2) return bad(res, 'Digite pelo menos 2 letras.');
  const norm = raw.replace(/\s+/g, ' ');
  const found = new Map();
  const add = (c, extra = {}) => { const k = `${c.platform}:${c.eaClubId}`; if (!found.has(k)) found.set(k, { ...c, ...extra }); };
  let warning = null, eaOk = false;

  if (/^\d{3,12}$/.test(raw)) {
    const local = one('SELECT * FROM clubs WHERE edition=? AND platform=? AND ea_club_id=?', EDITION, platform, raw);
    if (local) add(clubCard(local), { exact: true });
    else {
      try { const info = await ea.info(platform, raw); if (info?.[raw]) add({ eaClubId: raw, id: null, platform, name: cleanName(info[raw].name), crest: info[raw].customKit?.crestAssetId || null }, { exact: true }); eaOk = true; }
      catch (e) { if (!(e instanceof EaError)) throw e; }
    }
  }
  outer: for (const v of [...new Set([raw, norm])]) {
    for (const fn of [ea.searchClubs, ea.searchClubsSeason]) {
      try { mapSearch(await fn(platform, v), platform).forEach((c) => add(c)); eaOk = true; }
      catch (e) {
        if (!(e instanceof EaError)) throw e;
        warning = e.message;
        if (e.code === 'blocked') break outer;
      }
    }
  }
  for (const c of all(`SELECT * FROM clubs WHERE platform=? AND edition=? AND name LIKE ? ORDER BY games DESC NULLS LAST LIMIT 20`, platform, EDITION, `%${norm}%`)) add(clubCard(c));
  for (const c of all(`SELECT c.*, cm.gamertag tag FROM club_members cm JOIN clubs c ON c.id=cm.club_id
      WHERE c.platform=? AND c.edition=? AND cm.active=1 AND (cm.gamertag LIKE ? OR cm.pro_name LIKE ?) ORDER BY cm.games DESC LIMIT 10`,
    platform, EDITION, `%${norm}%`, `%${norm}%`)) add(clubCard(c), { viaPlayer: c.tag });

  let otherPlatform = null;
  if (!found.size && eaOk) {
    const other = platform === 'nx' ? 'common-gen5' : 'nx';
    try { const r = mapSearch(await ea.searchClubs(other, raw), other); if (r.length) { otherPlatform = other; r.forEach((c) => add(c)); } } catch {}
  }
  const key = (n) => String(n || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim();
  const qk = key(raw);
  const results = [...found.values()].sort((a, b) =>
    (key(b.name) === qk) - (key(a.name) === qk) || (key(b.name).startsWith(qk)) - (key(a.name).startsWith(qk)) || (b.games || 0) - (a.games || 0));
  res.json({ source: eaOk ? 'ea' : 'local', warning: eaOk ? null : warning, otherPlatform, results: results.slice(0, 40) });
}));

api.get('/rankings', wrap(async (req, res) => {
  const platform = platformOf(req.query.platform);
  try {
    const list = await ea.leaderboard(platform, req.query.season === '1');
    res.json({ source: 'ea', results: mapSearch(list, platform).slice(0, 100) });
  } catch (e) {
    if (!(e instanceof EaError)) throw e;
    const rows = all('SELECT * FROM clubs WHERE platform=? AND edition=? ORDER BY skill_rating DESC NULLS LAST LIMIT 100', platform, EDITION);
    res.json({ source: 'local', warning: e.message, results: rows.map(clubCard) });
  }
}));

api.post('/clubs/open', wrap(async (req, res) => {
  const platform = platformOf(req.body?.platform);
  const eaId = String(req.body?.eaClubId || '');
  if (!/^\d{1,12}$/.test(eaId)) return bad(res, 'ID de clube inválido.');
  const division = req.body?.division == null ? null : int(req.body.division, null);
  try {
    const club = await openClub(platform, eaId, { division });
    res.json({ id: club.id });
  } catch (e) {
    if (e instanceof EaError) return bad(res, e.message, e.status === 404 ? 404 : 503);
    throw e;
  }
}));

function clubForm(club, n = 10) {
  return all(`SELECT * FROM matches WHERE platform=? AND edition=? AND (home_ea_id=? OR away_ea_id=?) ORDER BY played_at DESC LIMIT ?`,
    club.platform, club.edition, club.ea_club_id, club.ea_club_id, n).map((m) => matchOut(m, club.ea_club_id).result);
}

api.get('/clubs/:id', (req, res) => {
  const club = clubOr404(req, res); if (!club) return;
  run('UPDATE clubs SET last_viewed_at=unixepoch() WHERE id=?', club.id);
  maybeBackgroundSync(club);
  const members = all('SELECT * FROM club_members WHERE club_id=? ORDER BY active DESC, games DESC', club.id).map(memberOut);
  const linked = all("SELECT id, gamertag, club_link_status FROM users WHERE club_id=? AND club_link_status='verified'", club.id);
  const linkedSet = new Map(linked.map((u) => [u.gamertag?.toLowerCase(), u.id]));
  for (const m of members) m.userId = linkedSet.get(m.gamertag.toLowerCase()) || null;
  const matches = all(`SELECT * FROM matches WHERE platform=? AND edition=? AND (home_ea_id=? OR away_ea_id=?) ORDER BY played_at DESC LIMIT 15`,
    club.platform, club.edition, club.ea_club_id, club.ea_club_id).map((m) => matchOut(m, club.ea_club_id));
  const totals = one(`SELECT COUNT(*) n, MIN(played_at) first FROM matches WHERE platform=? AND edition=? AND (home_ea_id=? OR away_ea_id=?)`,
    club.platform, club.edition, club.ea_club_id, club.ea_club_id);
  const captain = club.captain_user_id ? one('SELECT * FROM users WHERE id=?', club.captain_user_id) : null;
  const posts = all("SELECT * FROM recruitment_posts WHERE club_id=? AND status='open' ORDER BY created_at DESC", club.id).map(postOut);
  res.json({
    club: { ...clubCard(club), stadium: club.stadium, bestDivision: club.best_division, winStreak: club.win_streak, unbeatenStreak: club.unbeaten_streak,
      promotions: club.promotions, relegations: club.relegations, playoffs: json(club.playoff_json, []), syncError: club.last_sync_error,
      kitColor1: club.kit_color1, kitColor2: club.kit_color2 },
    syncing: isSyncing(club.id),
    cooldownMs: club.last_synced_at ? Math.max(0, COOLDOWN_MS - (Date.now() - club.last_synced_at * 1000)) : 0,
    form: clubForm(club),
    members, matches, persisted: totals,
    captain: captain ? { id: captain.id, name: captain.name, gamertag: captain.gamertag } : null,
    favorite: !!(req.user && one('SELECT 1 FROM favorites WHERE user_id=? AND club_id=?', req.user.id, club.id)),
    isCaptain: isCaptain(req.user, club),
    live: club.live_until > Date.now() / 1000 ? { until: club.live_until, by: one('SELECT gamertag FROM users WHERE id=?', club.live_by_user_id)?.gamertag || null } : null,
    canLive: !!(req.user && req.user.club_id === club.id && req.user.club_link_status === 'verified'),
    posts,
  });
});

api.post('/clubs/:id/sync', wrap(async (req, res) => {
  const club = clubOr404(req, res); if (!club) return;
  const r = await syncClub(club);
  if (r.skipped) return res.status(429).json({ error: 'Esse clube foi atualizado há pouco.', retryInMs: r.retryInMs });
  res.json(r);
}));

api.get('/clubs/:id/matches', (req, res) => {
  const club = clubOr404(req, res); if (!club) return;
  const type = ['leagueMatch', 'playoffMatch', 'friendlyMatch'].includes(req.query.type) ? req.query.type : null;
  const before = int(req.query.before, 0) || 2e10;
  const rows = all(`SELECT * FROM matches WHERE platform=? AND edition=? AND (home_ea_id=? OR away_ea_id=?) AND played_at < ?
    ${type ? 'AND match_type=?' : ''} ORDER BY played_at DESC LIMIT 20`,
    ...[club.platform, club.edition, club.ea_club_id, club.ea_club_id, before, ...(type ? [type] : [])]);
  res.json({ matches: rows.map((m) => matchOut(m, club.ea_club_id)) });
});

api.get('/matches/:id', (req, res) => {
  const m = one('SELECT * FROM matches WHERE id=?', int(req.params.id));
  if (!m) return bad(res, 'Partida não encontrada.', 404);
  const players = all('SELECT * FROM match_player_stats WHERE match_id=? ORDER BY rating DESC', m.id);
  const side = (eaId) => players.filter((p) => p.ea_club_id === eaId).map((p) => ({
    gamertag: p.gamertag, pos: p.pos, rating: p.rating, goals: p.goals, assists: p.assists, shots: p.shots,
    passesMade: p.passes_made, passAttempts: p.pass_attempts, tacklesMade: p.tackles_made, tackleAttempts: p.tackle_attempts,
    saves: p.saves, mom: !!p.mom, redCards: p.red_cards,
  }));
  const persp = req.query.club ? one('SELECT ea_club_id FROM clubs WHERE id=?', req.query.club)?.ea_club_id : null;
  res.json({ match: matchOut(m, persp), homePlayers: side(m.home_ea_id), awayPlayers: side(m.away_ea_id) });
});

api.post('/clubs/:id/favorite', requireUser, (req, res) => {
  const club = clubOr404(req, res); if (!club) return;
  run('INSERT OR IGNORE INTO favorites (user_id, club_id) VALUES (?,?)', req.user.id, club.id);
  res.json({ ok: true });
});
api.delete('/clubs/:id/favorite', requireUser, (req, res) => {
  run('DELETE FROM favorites WHERE user_id=? AND club_id=?', req.user.id, req.params.id);
  res.json({ ok: true });
});

// ---------- jogadores ----------
api.get('/players/:clubId/:gamertag', (req, res) => {
  const club = one('SELECT * FROM clubs WHERE id=?', req.params.clubId);
  if (!club) return bad(res, 'Clube não encontrado.', 404);
  const m = one('SELECT * FROM club_members WHERE club_id=? AND gamertag=? COLLATE NOCASE', club.id, req.params.gamertag);
  if (!m) return bad(res, 'Jogador não encontrado nesse clube.', 404);
  const recent = all(`SELECT p.*, mt.played_at, mt.match_type, mt.home_ea_id, mt.away_ea_id, mt.home_name, mt.away_name,
      mt.home_goals, mt.away_goals, mt.dnf_winner_ea_id, mt.id mid
    FROM match_player_stats p JOIN matches mt ON mt.id=p.match_id
    WHERE p.gamertag=? COLLATE NOCASE AND p.ea_club_id=? ORDER BY mt.played_at DESC LIMIT 20`, m.gamertag, club.ea_club_id);
  const agg = one(`SELECT COUNT(*) n, AVG(rating) rating, SUM(goals) goals, SUM(assists) assists, SUM(passes_made) pm, SUM(pass_attempts) pa,
      SUM(tackles_made) tm, SUM(tackle_attempts) ta, SUM(saves) saves, SUM(mom) mom, SUM(red_cards) reds
    FROM match_player_stats p JOIN matches mt ON mt.id=p.match_id WHERE p.gamertag=? COLLATE NOCASE AND p.ea_club_id=?`, m.gamertag, club.ea_club_id);
  const user = one("SELECT * FROM users WHERE club_id=? AND gamertag=? COLLATE NOCASE AND club_link_status='verified'", club.id, m.gamertag);
  const otherClubs = all(`SELECT c.id, c.name, c.crest_asset_id crest, cm.games, cm.rating FROM club_members cm JOIN clubs c ON c.id=cm.club_id
    WHERE cm.gamertag=? COLLATE NOCASE AND cm.club_id<>? ORDER BY cm.updated_at DESC LIMIT 10`, m.gamertag, club.id);
  res.json({
    club: clubCard(club),
    player: memberOut(m),
    user: publicUser(user),
    persisted: agg.n ? { matches: agg.n, rating: agg.rating, goals: agg.goals, assists: agg.assists,
      passAcc: agg.pa ? Math.round((agg.pm / agg.pa) * 100) : null, tackleAcc: agg.ta ? Math.round((agg.tm / agg.ta) * 100) : null,
      saves: agg.saves, mom: agg.mom, reds: agg.reds } : null,
    recent: recent.map((r) => {
      const home = r.ea_club_id === r.home_ea_id;
      const gf = home ? r.home_goals : r.away_goals, ga = home ? r.away_goals : r.home_goals;
      return { matchId: r.mid, playedAt: r.played_at, type: r.match_type, opponent: home ? r.away_name : r.home_name, gf, ga,
        result: outcome(gf, ga, r.dnf_winner_ea_id, r.ea_club_id), rating: r.rating, goals: r.goals, assists: r.assists,
        pos: r.pos, mom: !!r.mom };
    }),
    otherClubs,
    canInvite: !!(req.user && req.user.club_id && one('SELECT 1 FROM clubs WHERE id=? AND captain_user_id=?', req.user.club_id, req.user.id) && req.user.club_id !== club.id),
  });
});

// Busca no "Mercado da Bola": jogadores de todos os clubes já salvos + usuários cadastrados sem clube.
function inWindow(from, to, hour) {
  if (!from || !to) return false;
  const f = int(from.slice(0, 2)), t = int(to.slice(0, 2)) + (to.slice(3) > '00' ? 1 : 0);
  return f <= t ? hour >= f && hour < t : hour >= f || hour < t;
}
api.get('/players/search', (req, res) => {
  const q = str(req.query.q, 40);
  const pos = CHIPS.includes(req.query.pos) ? req.query.pos : null;
  const minRating = num(req.query.minRating, 0);
  const minGames = int(req.query.minGames, 0);
  const platform = req.query.platform ? platformOf(req.query.platform) : null;
  const status = ['looking', 'open'].includes(req.query.status) ? req.query.status : null;
  const at = req.query.at === '' || req.query.at == null ? null : int(req.query.at, null);
  const arch = ARCHETYPES[req.query.arch] ? int(req.query.arch) : null;
  const onlyUsers = req.query.registered === '1' || !!status || at != null;

  const where = ['cm.games >= ?', 'cm.rating >= ?', 'c.edition = ?'];
  const args = [minGames, minRating, EDITION];
  if (q) { where.push('(cm.gamertag LIKE ? OR cm.pro_name LIKE ?)'); args.push(`%${q}%`, `%${q}%`); }
  if (platform) { where.push('c.platform = ?'); args.push(platform); }
  if (pos) {
    const codes = codesOf(pos);
    const fav = { GOL: 'goalkeeper', ZAG: 'defender', ATA: 'forward', MC: 'midfielder' }[pos];
    where.push(`(cm.pro_pos IN (${codes.join(',')})${fav ? ` OR (cm.pro_pos IS NULL AND cm.favorite_position='${fav}')` : ''} OR u.positions LIKE ?)`);
    args.push(`%"${pos}"%`);
  }
  if (onlyUsers) where.push('u.id IS NOT NULL');
  if (status) { where.push('u.market_status = ?'); args.push(status); }
  if (arch) { where.push('COALESCE(cm.archetype_id, u.archetype_id) = ?'); args.push(arch); }
  const rows = all(`SELECT cm.*, c.id cid, c.name club_name, c.crest_asset_id crest, c.platform plat,
      u.id uid, u.positions upos, u.market_status, u.avail_from, u.avail_to, u.has_mic, u.build_name, u.archetype_id uarch, u.ovr uovr
    FROM club_members cm JOIN clubs c ON c.id=cm.club_id
    LEFT JOIN users u ON u.club_id=cm.club_id AND u.gamertag=cm.gamertag COLLATE NOCASE AND u.club_link_status='verified'
    WHERE ${where.join(' AND ')} AND cm.active=1 ORDER BY (u.id IS NOT NULL) DESC, cm.rating DESC, cm.games DESC LIMIT 120`, ...args);
  let results = rows.map((r) => ({
    kind: 'member', clubId: r.cid, clubName: r.club_name, crest: r.crest, platform: r.plat,
    gamertag: r.gamertag, pos: chipOf(r.pro_pos, r.favorite_position), games: r.games, rating: r.rating,
    goals: r.goals, assists: r.assists, passRate: r.pass_rate, userId: r.uid || null,
    positions: json(r.upos, []), marketStatus: r.market_status || null, availFrom: r.avail_from, availTo: r.avail_to, hasMic: r.has_mic == null ? null : !!r.has_mic,
    archetypeId: r.archetype_id ?? r.uarch ?? null, buildName: r.build_name || null, overall: r.pro_overall ?? r.uovr ?? null,
  }));
  if (at != null) results = results.filter((r) => inWindow(r.availFrom, r.availTo, at));

  // agentes livres cadastrados (sem clube vinculado): sem números verificados, só aparecem sem filtro de nota/jogos
  if (!minRating && !minGames) {
    const w = ["u.market_status <> 'unavailable'", "(u.club_id IS NULL OR u.club_link_status <> 'verified')", 'u.gamertag IS NOT NULL'];
    const a = [];
    if (q) { w.push('u.gamertag LIKE ?'); a.push(`%${q}%`); }
    if (platform) { w.push('u.platform = ?'); a.push(platform); }
    if (pos) { w.push('u.positions LIKE ?'); a.push(`%"${pos}"%`); }
    if (status) { w.push('u.market_status = ?'); a.push(status); }
    if (arch) { w.push('u.archetype_id = ?'); a.push(arch); }
    let free = all(`SELECT * FROM users u WHERE ${w.join(' AND ')} ORDER BY u.last_seen_at DESC LIMIT 40`, ...a);
    if (at != null) free = free.filter((u) => inWindow(u.avail_from, u.avail_to, at));
    results = results.concat(free.map((u) => ({
      kind: 'free', userId: u.id, gamertag: u.gamertag, platform: u.platform, pos: json(u.positions, [])[0] || null,
      archetypeId: u.archetype_id, buildName: u.build_name, overall: u.ovr,
      positions: json(u.positions, []), marketStatus: u.market_status, availFrom: u.avail_from, availTo: u.avail_to, hasMic: !!u.has_mic,
    })));
  }
  res.json({ results: results.slice(0, 100) });
});

api.get('/users/:id', (req, res) => {
  const u = one('SELECT * FROM users WHERE id=?', int(req.params.id));
  if (!u) return bad(res, 'Usuário não encontrado.', 404);
  const club = u.club_id ? one('SELECT * FROM clubs WHERE id=?', u.club_id) : null;
  const me = req.user;
  const canInvite = !!(me && me.club_id && me.id !== u.id && one('SELECT 1 FROM clubs WHERE id=? AND captain_user_id=?', me.club_id, me.id));
  res.json({ user: publicUser(u), club: clubCard(club), canInvite });
});

// ---------- perfil / vínculo ----------
api.put('/me/profile', requireUser, (req, res) => {
  const b = req.body || {};
  const positions = (Array.isArray(b.positions) ? b.positions : []).filter((p) => CHIPS.includes(p)).slice(0, 3);
  const days = (Array.isArray(b.availDays) ? b.availDays : []).map(Number).filter((d) => d >= 0 && d <= 6);
  const from = TIME.test(b.availFrom || '') ? b.availFrom : null;
  const to = TIME.test(b.availTo || '') ? b.availTo : null;
  const status = ['looking', 'open', 'unavailable'].includes(b.marketStatus) ? b.marketStatus : 'open';
  const gamertag = str(b.gamertag, 40);
  const consoleKey = CONSOLES[b.console] ? b.console : null;
  const platform = consoleKey ? CONSOLES[consoleKey] : platformOf(b.platform);
  const n = (v, lo, hi) => { const x = int(v, NaN); return Number.isFinite(x) && x >= lo && x <= hi ? x : null; };
  const attrs = {};
  for (const [k] of ATTRS) { const v = n(b.attrs?.[k], 1, 99); if (v != null) attrs[k] = v; }
  const playstyles = [...new Set((Array.isArray(b.playstyles) ? b.playstyles : []).map(String)
    .filter((p) => PLAYSTYLE_SET.has(p.replace(/\+$/, ''))))].slice(0, 12);
  const u = req.user;
  // trocar a gamertag desfaz um vínculo verificado com outra gamertag
  const keepLink = !gamertag || !u.gamertag || gamertag.toLowerCase() === u.gamertag.toLowerCase();
  run(`UPDATE users SET name=?, gamertag=?, platform=?, positions=?, region=?, avail_days=?, avail_from=?, avail_to=?, market_status=?,
       has_mic=?, discord=?, whatsapp=?, bio=?, console=?, build_name=?, ovr=?, height_cm=?, weight_kg=?, attrs=?, archetype_id=?, playstyles=?
       ${keepLink ? '' : ", club_id=NULL, club_link_status='none'"} WHERE id=?`,
    str(b.name, 60), gamertag, platform, JSON.stringify(positions), str(b.region, 60), JSON.stringify(days), from, to,
    status, b.hasMic ? 1 : 0, str(b.discord, 60), str(b.whatsapp, 30)?.replace(/[^\d+]/g, '') || null, str(b.bio, 400),
    consoleKey, str(b.buildName, 40), n(b.ovr, 40, 99), n(b.heightCm, 150, 210), n(b.weightKg, 45, 120), JSON.stringify(attrs),
    ARCHETYPES[b.archetypeId] ? int(b.archetypeId) : null, JSON.stringify(playstyles), u.id);
  if (!keepLink) run('UPDATE clubs SET captain_user_id=NULL WHERE captain_user_id=?', u.id);
  res.json({ ok: true });
});

// Vínculo com o elenco: o 1º usuário de um clube sem capitão vira capitão (verificado);
// os demais ficam pendentes até o capitão aprovar.
api.post('/me/link', requireUser, (req, res) => {
  const club = one('SELECT * FROM clubs WHERE id=?', req.body?.clubId);
  if (!club) return bad(res, 'Clube não encontrado.', 404);
  const m = one('SELECT * FROM club_members WHERE club_id=? AND gamertag=? COLLATE NOCASE', club.id, String(req.body?.gamertag || ''));
  if (!m) return bad(res, 'Essa gamertag não está no elenco do clube.');
  const taken = one("SELECT id FROM users WHERE club_id=? AND gamertag=? COLLATE NOCASE AND club_link_status='verified' AND id<>?", club.id, m.gamertag, req.user.id);
  if (taken) return bad(res, 'Essa gamertag já foi vinculada por outra conta. Fale com o capitão do clube.');
  const becomeCaptain = !club.captain_user_id;
  const psnOk = !!(req.user.psn_verified && req.user.psn_online_id && req.user.psn_online_id.toLowerCase() === m.gamertag.toLowerCase());
  if (req.user.club_id && req.user.club_id !== club.id) run('UPDATE clubs SET captain_user_id=NULL WHERE id=? AND captain_user_id=?', req.user.club_id, req.user.id);
  run('UPDATE users SET club_id=?, gamertag=?, platform=?, club_link_status=? WHERE id=?',
    club.id, m.gamertag, club.platform, becomeCaptain || psnOk ? 'verified' : 'pending', req.user.id);
  if (becomeCaptain) run('UPDATE clubs SET captain_user_id=? WHERE id=?', req.user.id, club.id);
  // primeira posição sugerida a partir do jogo
  const chip = chipOf(m.pro_pos, m.favorite_position);
  if (chip && json(req.user.positions, []).length === 0) run('UPDATE users SET positions=? WHERE id=?', JSON.stringify([chip]), req.user.id);
  run('INSERT OR IGNORE INTO favorites (user_id, club_id) VALUES (?,?)', req.user.id, club.id);
  // convites que chegaram para a gamertag antes do cadastro
  run('UPDATE invites SET to_user_id=? WHERE to_user_id IS NULL AND to_gamertag=? COLLATE NOCASE', req.user.id, m.gamertag);
  res.json({ ok: true, captain: becomeCaptain, psn: psnOk, status: becomeCaptain || psnOk ? 'verified' : 'pending' });
});
api.delete('/me/link', requireUser, (req, res) => {
  run('UPDATE clubs SET captain_user_id=NULL WHERE captain_user_id=?', req.user.id);
  run("UPDATE users SET club_id=NULL, club_link_status='none' WHERE id=?", req.user.id);
  res.json({ ok: true });
});
api.post('/clubs/:id/links/:userId', requireUser, (req, res) => {
  const club = clubOr404(req, res); if (!club) return;
  if (!isCaptain(req.user, club)) return bad(res, 'Só o capitão pode aprovar vínculos.', 403);
  const u = one("SELECT * FROM users WHERE id=? AND club_id=? AND club_link_status='pending'", int(req.params.userId), club.id);
  if (!u) return bad(res, 'Solicitação não encontrada.', 404);
  if (req.body?.approve) {
    run("UPDATE users SET club_link_status='none', club_id=NULL WHERE id<>? AND club_id=? AND gamertag=? COLLATE NOCASE AND club_link_status='pending'", u.id, club.id, u.gamertag);
    run("UPDATE users SET club_link_status='verified' WHERE id=?", u.id);
  } else run("UPDATE users SET club_link_status='none', club_id=NULL WHERE id=?", u.id);
  res.json({ ok: true });
});
api.post('/clubs/:id/captain', requireUser, (req, res) => {
  const club = clubOr404(req, res); if (!club) return;
  if (!isCaptain(req.user, club) && !req.user.is_admin) return bad(res, 'Sem permissão.', 403);
  const to = req.body?.userId == null ? null : one("SELECT id FROM users WHERE id=? AND club_id=? AND club_link_status='verified'", int(req.body.userId), club.id);
  if (req.body?.userId != null && !to) return bad(res, 'O novo capitão precisa estar vinculado e verificado no clube.');
  run('UPDATE clubs SET captain_user_id=? WHERE id=?', to?.id ?? null, club.id);
  res.json({ ok: true });
});

// ---------- mural de vagas ----------
function postOut(p) {
  return {
    id: p.id, clubId: p.club_id, positions: json(p.positions, []), title: p.title, description: p.description,
    days: json(p.days, []), timeFrom: p.time_from, timeTo: p.time_to, minRating: p.min_rating, minGames: p.min_games,
    micRequired: !!p.mic_required, status: p.status, createdAt: p.created_at,
  };
}
api.get('/posts', (req, res) => {
  const pos = CHIPS.includes(req.query.pos) ? req.query.pos : null;
  const platform = req.query.platform ? platformOf(req.query.platform) : null;
  const where = ["p.status='open'"], args = [];
  if (pos) { where.push('p.positions LIKE ?'); args.push(`%"${pos}"%`); }
  if (platform) { where.push('c.platform=?'); args.push(platform); }
  const rows = all(`SELECT p.*, c.name club_name, c.crest_asset_id crest, c.division, c.platform plat,
      (SELECT COUNT(*) FROM applications a WHERE a.post_id=p.id) apps
    FROM recruitment_posts p JOIN clubs c ON c.id=p.club_id WHERE ${where.join(' AND ')} ORDER BY p.created_at DESC LIMIT 100`, ...args);
  const mine = req.user ? new Set(all('SELECT post_id FROM applications WHERE user_id=?', req.user.id).map((r) => r.post_id)) : new Set();
  res.json({ results: rows.map((r) => ({ ...postOut(r), clubName: r.club_name, crest: r.crest, division: r.division, platform: r.plat, applications: r.apps, applied: mine.has(r.id) })) });
});
api.post('/posts', requireUser, (req, res) => {
  const b = req.body || {};
  const club = one('SELECT * FROM clubs WHERE id=?', b.clubId || req.user.club_id);
  if (!club || !isCaptain(req.user, club)) return bad(res, 'Só o capitão verificado do clube pode publicar vagas.', 403);
  const positions = (Array.isArray(b.positions) ? b.positions : []).filter((p) => CHIPS.includes(p));
  if (!positions.length) return bad(res, 'Escolha pelo menos uma posição.');
  const title = str(b.title, 90) || `Procuramos ${positions.join(' e ')}`;
  const open = one("SELECT COUNT(*) n FROM recruitment_posts WHERE club_id=? AND status='open'", club.id).n;
  if (open >= 5) return bad(res, 'Limite de 5 vagas abertas por clube. Encerre alguma antes.');
  const r = run(`INSERT INTO recruitment_posts (club_id, author_user_id, positions, title, description, days, time_from, time_to, min_rating, min_games, mic_required)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)`, club.id, req.user.id, JSON.stringify(positions), title, str(b.description, 600),
    JSON.stringify((Array.isArray(b.days) ? b.days : []).map(Number).filter((d) => d >= 0 && d <= 6)),
    TIME.test(b.timeFrom || '') ? b.timeFrom : null, TIME.test(b.timeTo || '') ? b.timeTo : null,
    b.minRating ? num(b.minRating) : null, b.minGames ? int(b.minGames) : null, b.micRequired ? 1 : 0);
  res.json({ id: r.lastInsertRowid });
});
api.patch('/posts/:id', requireUser, (req, res) => {
  const p = one('SELECT p.*, c.captain_user_id FROM recruitment_posts p JOIN clubs c ON c.id=p.club_id WHERE p.id=?', int(req.params.id));
  if (!p) return bad(res, 'Vaga não encontrada.', 404);
  if (p.captain_user_id !== req.user.id) return bad(res, 'Sem permissão.', 403);
  run('UPDATE recruitment_posts SET status=? WHERE id=?', req.body?.status === 'open' ? 'open' : 'closed', p.id);
  res.json({ ok: true });
});
api.post('/posts/:id/apply', requireUser, (req, res) => {
  const p = one("SELECT p.*, c.captain_user_id FROM recruitment_posts p JOIN clubs c ON c.id=p.club_id WHERE p.id=? AND p.status='open'", int(req.params.id));
  if (!p) return bad(res, 'Vaga encerrada ou inexistente.', 404);
  if (p.captain_user_id === req.user.id) return bad(res, 'Essa vaga é do seu clube.');
  if (!req.user.gamertag) return bad(res, 'Preencha sua gamertag no Perfil antes de se candidatar.');
  if (!req.user.discord && !req.user.whatsapp) return bad(res, 'Informe Discord ou WhatsApp no Perfil para o capitão falar com você.');
  run('INSERT OR IGNORE INTO applications (post_id, user_id, message) VALUES (?,?,?)', p.id, req.user.id, str(req.body?.message, 400));
  res.json({ ok: true });
});
api.post('/applications/:id', requireUser, (req, res) => {
  const a = one(`SELECT a.*, c.captain_user_id FROM applications a JOIN recruitment_posts p ON p.id=a.post_id JOIN clubs c ON c.id=p.club_id WHERE a.id=?`, int(req.params.id));
  if (!a || a.captain_user_id !== req.user.id) return bad(res, 'Candidatura não encontrada.', 404);
  run('UPDATE applications SET status=? WHERE id=?', req.body?.status === 'accepted' ? 'accepted' : 'rejected', a.id);
  res.json({ ok: true });
});

// ---------- convites ----------
api.post('/invites', requireUser, (req, res) => {
  const club = req.user.club_id ? one('SELECT * FROM clubs WHERE id=?', req.user.club_id) : null;
  if (!club || !isCaptain(req.user, club)) return bad(res, 'Só capitães verificados podem convidar.', 403);
  let toUser = req.body?.toUserId ? one('SELECT * FROM users WHERE id=?', int(req.body.toUserId)) : null;
  const tag = toUser?.gamertag || str(req.body?.toGamertag, 40);
  if (!toUser && tag) toUser = one("SELECT * FROM users WHERE gamertag=? COLLATE NOCASE ORDER BY (club_link_status='verified') DESC, last_seen_at DESC", tag);
  if (!tag) return bad(res, 'Informe o jogador.');
  if (toUser?.id === req.user.id) return bad(res, 'Você não pode se convidar.');
  const dup = one("SELECT 1 FROM invites WHERE club_id=? AND status='pending' AND (to_user_id=? OR to_gamertag=? COLLATE NOCASE)", club.id, toUser?.id ?? -1, tag);
  if (dup) return bad(res, 'Já existe um convite pendente para esse jogador.');
  run('INSERT INTO invites (club_id, from_user_id, to_user_id, to_gamertag, message) VALUES (?,?,?,?,?)',
    club.id, req.user.id, toUser?.id ?? null, tag, str(req.body?.message, 400));
  res.json({ ok: true, delivered: !!toUser });
});
api.post('/invites/:id', requireUser, (req, res) => {
  const i = one('SELECT * FROM invites WHERE id=? AND to_user_id=?', int(req.params.id), req.user.id);
  if (!i) return bad(res, 'Convite não encontrado.', 404);
  run('UPDATE invites SET status=? WHERE id=?', req.body?.status === 'accepted' ? 'accepted' : 'declined', i.id);
  res.json({ ok: true });
});

// Caixa de entrada: candidaturas enviadas/recebidas, convites, pedidos de vínculo.
// Contatos (Discord/WhatsApp) só aparecem entre as duas pontas de uma candidatura ou convite.
api.get('/me/inbox', requireUser, (req, res) => {
  const me = req.user;
  const club = me.club_id ? one('SELECT * FROM clubs WHERE id=?', me.club_id) : null;
  const captain = !!isCaptain(me, club);
  const sent = all(`SELECT a.*, p.title, p.positions, c.id cid, c.name club_name, c.crest_asset_id crest, cap.discord cd, cap.whatsapp cw, cap.gamertag ctag
    FROM applications a JOIN recruitment_posts p ON p.id=a.post_id JOIN clubs c ON c.id=p.club_id LEFT JOIN users cap ON cap.id=c.captain_user_id
    WHERE a.user_id=? ORDER BY a.created_at DESC LIMIT 50`, me.id).map((a) => ({
    id: a.id, status: a.status, message: a.message, createdAt: a.created_at, postTitle: a.title, clubId: a.cid, clubName: a.club_name, crest: a.crest,
    contact: a.status === 'accepted' ? { gamertag: a.ctag, discord: a.cd, whatsapp: a.cw } : null,
  }));
  const invites = all(`SELECT i.*, c.name club_name, c.crest_asset_id crest, u.gamertag ftag, u.discord fd, u.whatsapp fw
    FROM invites i JOIN clubs c ON c.id=i.club_id JOIN users u ON u.id=i.from_user_id WHERE i.to_user_id=? ORDER BY i.created_at DESC LIMIT 50`, me.id)
    .map((i) => ({ id: i.id, status: i.status, message: i.message, createdAt: i.created_at, clubId: i.club_id, clubName: i.club_name, crest: i.crest,
      contact: { gamertag: i.ftag, discord: i.fd, whatsapp: i.fw } }));
  let received = [], links = [], sentInvites = [], myPosts = [];
  if (captain) {
    received = all(`SELECT a.*, p.title, u.gamertag, u.discord, u.whatsapp, u.positions, u.club_id ucid
      FROM applications a JOIN recruitment_posts p ON p.id=a.post_id JOIN users u ON u.id=a.user_id
      WHERE p.club_id=? ORDER BY a.created_at DESC LIMIT 100`, club.id).map((a) => ({
      id: a.id, status: a.status, message: a.message, createdAt: a.created_at, postTitle: a.title, userId: a.user_id,
      contact: { gamertag: a.gamertag, discord: a.discord, whatsapp: a.whatsapp }, positions: json(a.positions, []),
      playerClubId: a.ucid,
    }));
    links = all("SELECT id, name, gamertag, created_at FROM users WHERE club_id=? AND club_link_status='pending'", club.id);
    sentInvites = all(`SELECT i.*, u.discord, u.whatsapp FROM invites i LEFT JOIN users u ON u.id=i.to_user_id WHERE i.club_id=? ORDER BY i.created_at DESC LIMIT 50`, club.id)
      .map((i) => ({ id: i.id, status: i.status, toGamertag: i.to_gamertag, delivered: !!i.to_user_id, createdAt: i.created_at,
        contact: i.status === 'accepted' ? { discord: i.discord, whatsapp: i.whatsapp } : null }));
    myPosts = all('SELECT * FROM recruitment_posts WHERE club_id=? ORDER BY status DESC, created_at DESC LIMIT 30', club.id).map(postOut);
  }
  res.json({ captain, clubId: club?.id || null, sent, invites, received, links, sentInvites, myPosts });
});

// ---------- compartilhamento / escudos ----------
api.post('/share', (req, res) => {
  const kind = ['player_card', 'compare_card', 'match_card'].includes(req.body?.kind) ? req.body.kind : 'player_card';
  run('INSERT INTO share_events (user_id, kind) VALUES (?,?)', req.user?.id ?? null, kind);
  res.json({ ok: true });
});

const CREST_DIR = path.resolve(DATA_DIR, 'crests');
fs.mkdirSync(CREST_DIR, { recursive: true });
const crestFetching = new Map();
api.get('/crest/:asset', wrap(async (req, res) => {
  const id = String(req.params.asset).replace(/\.png$/, '');
  if (!/^\d{1,12}$/.test(id)) return res.status(404).end();
  const file = path.join(CREST_DIR, `${id}.png`);
  const miss = path.join(CREST_DIR, `${id}.miss`);
  res.setHeader('Cache-Control', 'public, max-age=604800');
  if (fs.existsSync(file)) return res.type('png').sendFile(file);
  if (fs.existsSync(miss) && Date.now() - fs.statSync(miss).mtimeMs < 86400e3) return res.status(404).end();
  if (!crestFetching.has(id)) {
    crestFetching.set(id, (async () => {
      const url = `https://eafc24.content.easports.com/fifa/fltOnlineAssets/24B23FDE-7835-41C2-87A2-F453DFDB2E82/2024/fcweb/crests/256x256/l${id}.png`;
      const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(10000) });
      if (!r.ok || !(r.headers.get('content-type') || '').includes('image')) { fs.writeFileSync(miss, ''); return false; }
      fs.writeFileSync(file, Buffer.from(await r.arrayBuffer()));
      return true;
    })().catch(() => false).finally(() => setTimeout(() => crestFetching.delete(id), 1000)));
  }
  const ok = await crestFetching.get(id);
  if (!ok) { res.setHeader('Cache-Control', 'public, max-age=3600'); return res.status(404).end(); }
  res.type('png').sendFile(file);
}));

// ---------- push ----------
api.post('/push/subscribe', requireUser, (req, res) => {
  const { endpoint, keys } = req.body || {};
  if (!/^https:\/\//.test(endpoint || '') || !keys?.p256dh || !keys?.auth) return bad(res, 'Inscrição inválida.');
  run(`INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth) VALUES (?,?,?,?)
       ON CONFLICT(endpoint) DO UPDATE SET user_id=excluded.user_id, p256dh=excluded.p256dh, auth=excluded.auth`,
    req.user.id, String(endpoint).slice(0, 1000), String(keys.p256dh).slice(0, 200), String(keys.auth).slice(0, 100));
  res.json({ ok: true });
});
api.delete('/push/subscribe', requireUser, (req, res) => {
  run('DELETE FROM push_subscriptions WHERE user_id=? AND endpoint=?', req.user.id, String(req.body?.endpoint || ''));
  res.json({ ok: true });
});
api.post('/push/test', requireUser, wrap(async (req, res) => {
  const n = await sendToUsers([req.user.id], { title: '🔔 Notificações ligadas', body: 'Você vai receber o placar e as notas quando o jogo acabar.', url: '/' });
  if (!n) return bad(res, 'Nenhum aparelho inscrito. Ative as notificações neste aparelho primeiro.');
  res.json({ ok: true, sent: n });
}));
api.post('/me/notify', requireUser, (req, res) => {
  run('UPDATE users SET notify_matches=? WHERE id=?', req.body?.on ? 1 : 0, req.user.id);
  res.json({ ok: true });
});

// ---------- modo jogo ----------
api.post('/clubs/:id/live', requireUser, wrap(async (req, res) => {
  const club = clubOr404(req, res); if (!club) return;
  if (req.user.club_id !== club.id || req.user.club_link_status !== 'verified') return bad(res, 'Só membros verificados do clube ativam o modo jogo.', 403);
  const now = Math.floor(Date.now() / 1000);
  if (!req.body?.on) {
    run('UPDATE clubs SET live_until=NULL WHERE id=?', club.id);
    return res.json({ ok: true, live: null });
  }
  const wasLive = club.live_until > now;
  if (!wasLive && one('SELECT COUNT(*) n FROM clubs WHERE live_until > ?', now).n >= LIVE_MAX) {
    return bad(res, `Muitos clubes em modo jogo agora (limite ${LIVE_MAX}). Tente em alguns minutos; o app segue atualizando a cada 20 min.`, 429);
  }
  run('UPDATE clubs SET live_until=?, live_by_user_id=?, live_polled_at=NULL WHERE id=?', now + LIVE_HOURS * 3600, req.user.id, club.id);
  let called = 0;
  if (!wasLive) {
    const mates = all("SELECT id FROM users WHERE club_id=? AND club_link_status='verified' AND notify_matches=1 AND id<>?", club.id, req.user.id).map((u) => u.id);
    called = await sendToUsers(mates, { title: `🎮 ${club.name}: bora jogar!`, body: `${req.user.gamertag || req.user.name} chamou o time — estamos jogando agora.`, url: `/clube/${club.id}`, tag: `live-${club.id}` });
  }
  res.json({ ok: true, live: { until: now + LIVE_HOURS * 3600 }, called });
}));

// ---------- PSN ----------
const psnErr = (res, e) => (e instanceof PsnError ? bad(res, e.message, e.code === 'off' || e.code === 'expired' ? 503 : e.code === 'notfound' ? 404 : 502) : Promise.reject(e));
api.post('/me/psn/start', requireUser, (req, res) => {
  if (!psnState.configured) return bad(res, 'Integração PSN ainda não configurada pelo administrador.', 503);
  if (!req.user.gamertag) return bad(res, 'Preencha sua PSN ID no perfil primeiro.');
  const code = req.user.psn_code || `DC-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  run('UPDATE users SET psn_code=? WHERE id=?', code, req.user.id);
  res.json({ code });
});
const psnChecks = new Map();
api.post('/me/psn/check', requireUser, wrap(async (req, res) => {
  const u = req.user;
  if (!u.psn_code) return bad(res, 'Gere o código primeiro.');
  const last = psnChecks.get(u.id) || 0;
  if (Date.now() - last < 20e3) return bad(res, 'Aguarde alguns segundos antes de conferir de novo.', 429);
  psnChecks.set(u.id, Date.now());
  let p;
  try { p = await lookupProfile(u.gamertag); } catch (e) { return psnErr(res, e); }
  if (!p.aboutMe.toUpperCase().includes(u.psn_code)) {
    return bad(res, `Não achei ${u.psn_code} no "Sobre mim" da PSN ${p.onlineId}. Salve no console/app da PlayStation e tente de novo (pode levar 1 min).`);
  }
  const owner = one('SELECT id FROM users WHERE psn_account_id=? AND psn_verified=1 AND id<>?', p.accountId, u.id);
  if (owner) run('UPDATE users SET psn_verified=0 WHERE id=?', owner.id); // a PSN é de quem provou por último
  run('UPDATE users SET psn_verified=1, psn_online_id=?, gamertag=?, psn_account_id=?, psn_avatar=?, psn_checked_at=unixepoch(), psn_code=NULL WHERE id=?',
    p.onlineId, p.onlineId, p.accountId, p.avatar, u.id);
  // vínculo pendente com essa mesma gamertag vira verificado
  if (u.club_id && u.club_link_status === 'pending') {
    const m = one('SELECT 1 FROM club_members WHERE club_id=? AND gamertag=? COLLATE NOCASE', u.club_id, p.onlineId);
    if (m) run("UPDATE users SET club_link_status='verified' WHERE id=?", u.id);
  }
  res.json({ ok: true, onlineId: p.onlineId, avatar: p.avatar });
}));
api.get('/clubs/:id/presence', wrap(async (req, res) => {
  if (!psnState.ok) return res.json({ available: false, players: [] });
  const users = all("SELECT gamertag, psn_account_id FROM users WHERE club_id=? AND club_link_status='verified' AND psn_verified=1 AND psn_account_id IS NOT NULL LIMIT 15", req.params.id);
  const players = [];
  for (const u of users) {
    try { players.push({ gamertag: u.gamertag, ...(await presence(u.psn_account_id)) }); } catch { break; }
  }
  res.json({ available: true, players });
}));
api.post('/admin/psn', requireUser, wrap(async (req, res) => {
  if (!req.user.is_admin) return bad(res, 'Sem permissão.', 403);
  const npsso = String(req.body?.npsso || '').trim();
  if (!/^[A-Za-z0-9]{40,100}$/.test(npsso)) return bad(res, 'Cole só o valor do npsso (64 caracteres).');
  try { await configureNpsso(npsso); } catch (e) { return psnErr(res, e); }
  res.json({ ok: true });
}));

// ---------- admin / KPIs ----------
api.get('/admin/kpis', requireUser, (req, res) => {
  if (!req.user.is_admin) return bad(res, 'Sem permissão.', 403);
  const week = 'unixepoch() - 7*86400', month = 'unixepoch() - 30*86400';
  const users = one('SELECT COUNT(*) n FROM users').n;
  const linked = one("SELECT COUNT(*) n FROM users WHERE gamertag IS NOT NULL AND positions <> '[]'").n;
  const wau = one(`SELECT COUNT(*) n FROM users WHERE last_seen_at > ${week}`).n;
  const sharers = one(`SELECT COUNT(DISTINCT user_id) n FROM share_events WHERE created_at > ${week} AND user_id IS NOT NULL`).n;
  const d30 = one(`SELECT COUNT(*) n, SUM(last_seen_at >= created_at + 30*86400) back FROM users WHERE created_at < unixepoch() - 30*86400`);
  res.json({
    clubsSaved: one('SELECT COUNT(*) n FROM clubs').n,
    clubsFavorited: one('SELECT COUNT(DISTINCT club_id) n FROM favorites').n,
    matchesStored: one('SELECT COUNT(*) n FROM matches').n,
    users, activation: users ? linked / users : 0, wau,
    sharesWeek: one(`SELECT COUNT(*) n FROM share_events WHERE created_at > ${week}`).n,
    viralRate: wau ? sharers / wau : 0,
    connectionsMonth: one(`SELECT (SELECT COUNT(*) FROM applications WHERE created_at > ${month}) + (SELECT COUNT(*) FROM invites WHERE created_at > ${month}) n`).n,
    retentionD30: d30.n ? (d30.back || 0) / d30.n : null,
    ea: eaState,
    psn: psnState,
    pushDevices: one('SELECT COUNT(*) n FROM push_subscriptions').n,
    liveClubs: one('SELECT COUNT(*) n FROM clubs WHERE live_until > unixepoch()').n,
    crawler: { ...crawlState, discoveredClubs: one('SELECT COUNT(*) n FROM clubs WHERE discovered=1').n, playersIndexed: one('SELECT COUNT(*) n FROM club_members WHERE active=1').n },
  });
});

api.use((err, _req, res, _next) => {
  console.error(err);
  res.status(500).json({ error: 'Erro interno. Tente de novo.' });
});
