import crypto from 'node:crypto';
import { db, one, all, run, tx, refreshMemberArchetypes } from './db.js';
import { sendToUsers } from './push.js';
import { ea, EDITION, EaError, eaAvailable, eaBusy, int, num, cleanName } from './ea.js';

export const COOLDOWN_MS = 3 * 60e3;          // atualização manual: 1 a cada 3 min por clube
const STALE_MS = 15 * 60e3;                   // ao abrir, sincroniza em 2º plano se mais velho que isso
const WORKER_EVERY_MS = 20 * 60e3;            // rodada do coletor
const WORKER_MAX_AGE_MS = 30 * 60e3;          // clubes acompanhados mais velhos que isso entram na rodada
const WORKER_BATCH = Number(process.env.WORKER_BATCH || 25);
const MATCH_TYPES = ['leagueMatch', 'playoffMatch', 'friendlyMatch'];

const running = new Map(); // club.id -> Promise

// ---------- upsert a partir de payloads da EA ----------
export function upsertClubFromInfo(platform, info, extra = {}) {
  const eaId = String(info.clubId ?? extra.clubId);
  const kit = info.customKit || {};
  const existing = one('SELECT id FROM clubs WHERE edition=? AND platform=? AND ea_club_id=?', EDITION, platform, eaId);
  const id = existing?.id || crypto.randomUUID();
  const name = cleanName(info.name || extra.clubName || eaId);
  if (existing) {
    run(`UPDATE clubs SET name=?, crest_asset_id=COALESCE(?,crest_asset_id), team_id=?, region_id=?, stadium=?,
         kit_color1=?, kit_color2=?, info_json=?, division=COALESCE(?,division) WHERE id=?`,
      name, kit.crestAssetId || null, int(info.teamId, null), int(info.regionId, null), kit.stadName || null,
      int(kit.kitColor1, null), int(kit.kitColor2, null), JSON.stringify(info), extra.division ?? null, id);
  } else {
    run(`INSERT INTO clubs (id, lineage_id, edition, platform, ea_club_id, name, crest_asset_id, team_id, region_id, stadium,
         kit_color1, kit_color2, info_json, division) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      id, id, EDITION, platform, eaId, name, kit.crestAssetId || null, int(info.teamId, null), int(info.regionId, null),
      kit.stadName || null, int(kit.kitColor1, null), int(kit.kitColor2, null), JSON.stringify(info), extra.division ?? null);
  }
  return one('SELECT * FROM clubs WHERE id=?', id);
}

function saveOverall(club, o) {
  run(`UPDATE clubs SET skill_rating=?, games=?, wins=?, ties=?, losses=?, goals=?, goals_against=?, win_streak=?,
       unbeaten_streak=?, promotions=?, relegations=?, best_division=COALESCE(?,best_division), overall_json=? WHERE id=?`,
    int(o.skillRating, null), int(o.gamesPlayed), int(o.wins), int(o.ties), int(o.losses), int(o.goals), int(o.goalsAgainst),
    int(o.wstreak), int(o.unbeatenstreak), int(o.promotions), int(o.relegations),
    o.bestDivision == null ? null : int(o.bestDivision), JSON.stringify(o), club.id);
}

function saveMembers(club, members, career) {
  const now = Math.floor(Date.now() / 1000);
  const car = new Map((career?.members || []).map((m) => [m.name, m]));
  tx(() => {
    run('UPDATE club_members SET active=0 WHERE club_id=?', club.id);
    const st = db.prepare(`INSERT INTO club_members (club_id, gamertag, pro_name, pro_pos, pro_overall, pro_height, pro_nationality,
      favorite_position, games, win_rate, goals, assists, rating, shot_rate, passes_made, pass_rate, tackles_made, tackle_rate,
      clean_sheets_gk, clean_sheets_def, motm, red_cards, career_games, career_goals, career_assists, career_motm, career_rating,
      active, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,?)
      ON CONFLICT(club_id, gamertag) DO UPDATE SET pro_name=excluded.pro_name, pro_pos=excluded.pro_pos,
      pro_overall=excluded.pro_overall, pro_height=excluded.pro_height, pro_nationality=excluded.pro_nationality,
      favorite_position=excluded.favorite_position, games=excluded.games, win_rate=excluded.win_rate, goals=excluded.goals,
      assists=excluded.assists, rating=excluded.rating, shot_rate=excluded.shot_rate, passes_made=excluded.passes_made,
      pass_rate=excluded.pass_rate, tackles_made=excluded.tackles_made, tackle_rate=excluded.tackle_rate,
      clean_sheets_gk=excluded.clean_sheets_gk, clean_sheets_def=excluded.clean_sheets_def, motm=excluded.motm,
      red_cards=excluded.red_cards, career_games=COALESCE(excluded.career_games, career_games),
      career_goals=COALESCE(excluded.career_goals, career_goals), career_assists=COALESCE(excluded.career_assists, career_assists),
      career_motm=COALESCE(excluded.career_motm, career_motm), career_rating=COALESCE(excluded.career_rating, career_rating),
      active=1, updated_at=excluded.updated_at`);
    for (const m of members?.members || []) {
      const c = car.get(m.name) || {};
      st.run(club.id, m.name, m.proName || null, m.proPos === '' ? null : int(m.proPos, null), int(m.proOverall, null),
        int(m.proHeight, null), int(m.proNationality, null), m.favoritePosition || null, int(m.gamesPlayed), int(m.winRate),
        int(m.goals), int(m.assists), num(m.ratingAve), int(m.shotSuccessRate), int(m.passesMade), int(m.passSuccessRate),
        int(m.tacklesMade), int(m.tackleSuccessRate), int(m.cleanSheetsGK), int(m.cleanSheetsDef), int(m.manOfTheMatch),
        int(m.redCards), c.gamesPlayed == null ? null : int(c.gamesPlayed), c.goals == null ? null : int(c.goals),
        c.assists == null ? null : int(c.assists), c.manOfTheMatch == null ? null : int(c.manOfTheMatch),
        c.ratingAve == null ? null : num(c.ratingAve), now);
    }
  });
}

// Resultado de uma partida do ponto de vista de um clube.
// Amistosos vêm com wins/ties/losses/result zerados: o vencedor sai da comparação de gols.
// Liga: 1=vitória, 2=derrota, 4=empate, 16385=vitória por DNF do adversário, 10=derrota por DNF.
export function outcome(goalsFor, goalsAgainst, dnfWinnerEaId, myEaId) {
  if (dnfWinnerEaId) return dnfWinnerEaId === String(myEaId) ? 'W' : 'L';
  if (goalsFor > goalsAgainst) return 'W';
  if (goalsFor < goalsAgainst) return 'L';
  return 'D';
}

function saveMatches(club, list, matchType) {
  const inserted = [];
  const insM = db.prepare(`INSERT OR IGNORE INTO matches (edition, platform, ea_match_id, match_type, played_at, home_ea_id, away_ea_id,
    home_club_id, away_club_id, home_name, away_name, home_crest, away_crest, home_goals, away_goals, is_dnf, dnf_winner_ea_id, raw_json)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  const insP = db.prepare(`INSERT OR IGNORE INTO match_player_stats (match_id, ea_club_id, gamertag, pos, rating, goals, assists, shots,
    passes_made, pass_attempts, tackles_made, tackle_attempts, saves, goals_conceded, clean_sheet, mom, red_cards, seconds_played, archetype_id)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  const clubIdByEa = db.prepare('SELECT id FROM clubs WHERE edition=? AND platform=? AND ea_club_id=?');
  tx(() => {
    for (const m of Array.isArray(list) ? list : []) {
      const ids = Object.keys(m.clubs || {});
      if (ids.length !== 2 || !m.matchId) continue;
      const [h, a] = ids;
      const H = m.clubs[h], A = m.clubs[a];
      let dnfWinner = null;
      for (const [id, c] of [[h, H], [a, A]]) {
        const r = int(c.result);
        if (int(c.winnerByDnf) === 1 || r === 16385) dnfWinner = id;
        if (r === 10) dnfWinner = id === h ? a : h;
      }
      const res = insM.run(EDITION, club.platform, String(m.matchId), matchType, int(m.timestamp),
        h, a, clubIdByEa.get(EDITION, club.platform, h)?.id || null, clubIdByEa.get(EDITION, club.platform, a)?.id || null,
        cleanName(H.details?.name), cleanName(A.details?.name), H.details?.customKit?.crestAssetId || null,
        A.details?.customKit?.crestAssetId || null, int(H.goals), int(A.goals), dnfWinner ? 1 : 0, dnfWinner, JSON.stringify(m));
      if (!res.changes) continue;
      const matchId = res.lastInsertRowid;
      inserted.push(Number(matchId));
      for (const cid of ids) {
        for (const p of Object.values(m.players?.[cid] || {})) {
          insP.run(matchId, cid, p.playername, p.pos || null, num(p.rating), int(p.goals), int(p.assists), int(p.shots),
            int(p.passesmade), int(p.passattempts), int(p.tacklesmade), int(p.tackleattempts), int(p.saves),
            int(p.goalsconceded), int(p.cleansheetsany), int(p.mom), int(p.redcards), int(p.secondsPlayed),
            p.archetypeid == null || p.archetypeid === '' ? null : int(p.archetypeid));
        }
      }
    }
    // partidas antigas que ainda não tinham o id interno deste clube
    run('UPDATE matches SET home_club_id=? WHERE home_ea_id=? AND platform=? AND edition=? AND home_club_id IS NULL', club.id, club.ea_club_id, club.platform, EDITION);
    run('UPDATE matches SET away_club_id=? WHERE away_ea_id=? AND platform=? AND edition=? AND away_club_id IS NULL', club.id, club.ea_club_id, club.platform, EDITION);
  });
  return inserted;
}

// ---------- sincronização completa de um clube ----------
export function syncClub(club, { force = false } = {}) {
  if (running.has(club.id)) return running.get(club.id);
  const age = club.last_synced_at ? Date.now() - club.last_synced_at * 1000 : Infinity;
  if (!force && age < COOLDOWN_MS) {
    return Promise.resolve({ skipped: true, retryInMs: COOLDOWN_MS - age });
  }
  const p = doSync(club).finally(() => running.delete(club.id));
  running.set(club.id, p);
  return p;
}
export const isSyncing = (clubId) => running.has(clubId);

async function doSync(club) {
  const { platform, ea_club_id: id } = club;
  const errors = [];
  let newMatches = 0;
  const newIds = [];
  const firstSync = !club.last_synced_at;
  const step = async (label, fn) => {
    try { return await fn(); } catch (e) {
      errors.push(`${label}: ${e.message}`);
      if (e instanceof EaError && e.code === 'blocked') throw e; // não insiste se a EA bloqueou
      return null;
    }
  };
  try {
    const info = await step('info', () => ea.info(platform, id));
    if (info?.[id]) club = upsertClubFromInfo(platform, info[id]);
    const overall = await step('overall', () => ea.overall(platform, id));
    if (Array.isArray(overall) && overall[0]) saveOverall(club, overall[0]);
    if (club.division == null) {
      const found = await step('divisão', () => ea.searchClubs(platform, club.name));
      const me = Array.isArray(found) && found.find((c) => String(c.clubId) === String(id));
      if (me) run('UPDATE clubs SET division=? WHERE id=?', int(me.currentDivision, null), club.id);
    }
    const members = await step('elenco', () => ea.members(platform, id));
    const career = await step('carreira', () => ea.career(platform, id));
    if (members) saveMembers(club, members, career);
    for (const t of MATCH_TYPES) {
      const list = await step(t, () => ea.matches(platform, id, t));
      if (list) { const ids = saveMatches(club, list, t); newIds.push(...ids); newMatches += ids.length; }
    }
    const po = await step('playoffs', () => ea.playoffs(platform, id));
    if (po) run('UPDATE clubs SET playoff_json=? WHERE id=?', JSON.stringify(po), club.id);
  } catch { /* bloqueio: registra abaixo */ }
  refreshMemberArchetypes(club.id);
  if (!firstSync && newIds.length) notifyMatches(newIds).catch((e) => console.error('[push]', e.message));

  const status = errors.length === 0 ? 'ok' : errors.length >= 6 ? 'error' : 'partial';
  // em erro total não avança last_synced_at: o painel continua mostrando "atualizado há X" real
  if (status === 'error') {
    run('UPDATE clubs SET last_sync_status=?, last_sync_error=? WHERE id=?', status, errors.join(' | ').slice(0, 500), club.id);
  } else {
    run('UPDATE clubs SET last_synced_at=unixepoch(), roster_synced_at=unixepoch(), discovered=0, last_sync_status=?, last_sync_error=? WHERE id=?',
      status, errors.length ? errors.join(' | ').slice(0, 500) : null, club.id);
  }
  return { status, errors, newMatches };
}

// Abre (e cria, se preciso) um clube a partir do ID da EA.
export async function openClub(platform, eaId, extra = {}) {
  let club = one('SELECT * FROM clubs WHERE edition=? AND platform=? AND ea_club_id=?', EDITION, platform, String(eaId));
  if (!club) {
    const info = await ea.info(platform, eaId);
    const ci = info?.[eaId];
    if (!ci) throw new EaError('Clube não encontrado na EA', 'notfound', 404);
    club = upsertClubFromInfo(platform, ci, extra);
    await syncClub(club, { force: true });
    club = one('SELECT * FROM clubs WHERE id=?', club.id);
  } else if (extra.division != null && club.division == null) {
    run('UPDATE clubs SET division=? WHERE id=?', extra.division, club.id);
  }
  return club;
}

export function maybeBackgroundSync(club) {
  const age = club.last_synced_at ? Date.now() - club.last_synced_at * 1000 : Infinity;
  if (age > STALE_MS && eaAvailable() && !running.has(club.id)) syncClub(club).catch(() => {});
}

// ---------- coletor contínuo (histórico além das 10 partidas da EA) ----------
// Acompanha: clubes favoritados, clubes com membros vinculados e clubes vistos nos últimos 3 dias.
export function startWorker() {
  let busy = false;
  const round = async () => {
    if (busy || !eaAvailable()) return;
    busy = true;
    try {
      const cutoff = Math.floor((Date.now() - WORKER_MAX_AGE_MS) / 1000);
      const list = all(`SELECT c.* FROM clubs c WHERE c.edition=? AND (c.last_synced_at IS NULL OR c.last_synced_at < ?) AND (
          EXISTS (SELECT 1 FROM favorites f WHERE f.club_id=c.id) OR EXISTS (SELECT 1 FROM users u WHERE u.club_id=c.id)
          OR c.last_viewed_at > unixepoch() - 3*86400)
        ORDER BY c.last_synced_at NULLS FIRST LIMIT ?`, EDITION, cutoff, WORKER_BATCH);
      let n = 0, novas = 0;
      for (const c of list) {
        if (!eaAvailable()) break;
        const r = await syncClub(c, { force: true });
        n++; novas += r.newMatches || 0;
      }
      if (n) console.log(`[coletor] ${n} clube(s) sincronizado(s), ${novas} partida(s) nova(s)`);
    } catch (e) { console.error('[coletor]', e.message); }
    finally { busy = false; }
  };
  setTimeout(round, 30e3);
  setInterval(round, WORKER_EVERY_MS).unref();
}

// ---------- crawler de elencos adversários ----------
// Cada partida salva traz o ID do adversário. Baixamos o elenco desses clubes (resumo + elenco = 2 chamadas)
// para a busca de jogadores achar quem ainda não foi aberto no app. A base cresce pela rede de quem joga contra quem.
// Prioridade baixa: espera qualquer chamada de usuário/coletor principal terminar e pausa entre clubes.
const CRAWL_EVERY_MS = 10 * 60e3;
const CRAWL_BUDGET = Number(process.env.CRAWL_BUDGET || 15);   // clubes por rodada (0 = desligado)
const ROSTER_MAX_AGE_S = 7 * 86400;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const crawlState = { lastRunAt: null, lastAdded: 0, lastRefreshed: 0, totalAdded: 0, running: false };

function linkClubMatches(club) {
  run('UPDATE matches SET home_club_id=? WHERE home_ea_id=? AND platform=? AND edition=? AND home_club_id IS NULL', club.id, club.ea_club_id, club.platform, club.edition);
  run('UPDATE matches SET away_club_id=? WHERE away_ea_id=? AND platform=? AND edition=? AND away_club_id IS NULL', club.id, club.ea_club_id, club.platform, club.edition);
}
async function waitTurn() {
  for (let i = 0; i < 60 && (eaBusy() || running.size > 0); i++) await sleep(2000);
  await sleep(2500);
}
async function crawlRoster(club) {
  await waitTurn();
  if (!eaAvailable()) throw new EaError('pausado', 'blocked');
  const overall = await ea.overall(club.platform, club.ea_club_id, { low: true }).catch((e) => { if (e.code === 'blocked') throw e; return null; });
  if (Array.isArray(overall) && overall[0]) saveOverall(club, overall[0]);
  await waitTurn();
  if (!eaAvailable()) throw new EaError('pausado', 'blocked');
  const members = await ea.members(club.platform, club.ea_club_id, { low: true });
  // sem career: mantém o que já existir (não zera colunas de carreira)
  const prev = new Map(all('SELECT gamertag, career_games g, career_goals go, career_assists a, career_motm m, career_rating r FROM club_members WHERE club_id=?', club.id)
    .map((r) => [r.gamertag, { gamesPlayed: r.g, goals: r.go, assists: r.a, manOfTheMatch: r.m, ratingAve: r.r, name: r.gamertag }]));
  saveMembers(club, members, { members: [...prev.values()].filter((c) => c.gamesPlayed != null) });
  refreshMemberArchetypes(club.id);
  run('UPDATE clubs SET roster_synced_at=unixepoch() WHERE id=?', club.id);
}

export async function crawlOpponents(budget = CRAWL_BUDGET) {
  if (!budget || crawlState.running || !eaAvailable()) return;
  crawlState.running = true;
  let added = 0, refreshed = 0;
  try {
    // 1) adversários ainda sem cadastro: os que mais aparecem e mais recentes primeiro
    const fresh = all(`WITH opp AS (
        SELECT platform, home_ea_id ea, played_at, id FROM matches WHERE edition=? AND home_club_id IS NULL
        UNION ALL SELECT platform, away_ea_id, played_at, id FROM matches WHERE edition=? AND away_club_id IS NULL)
      SELECT platform, ea, COUNT(*) n, MAX(played_at) last, MAX(id) mid FROM opp GROUP BY platform, ea ORDER BY n DESC, last DESC LIMIT ?`,
      EDITION, EDITION, budget);
    for (const o of fresh) {
      if (!eaAvailable()) break;
      const raw = JSON.parse(one('SELECT raw_json FROM matches WHERE id=?', o.mid)?.raw_json || '{}');
      const details = raw.clubs?.[o.ea]?.details;
      if (!details?.name) continue;
      const club = upsertClubFromInfo(o.platform, { ...details, clubId: o.ea });
      run('UPDATE clubs SET discovered=1 WHERE id=? AND last_synced_at IS NULL', club.id);
      linkClubMatches(club);
      try { await crawlRoster(club); added++; } catch (e) { if (e.code === 'blocked') break; }
    }
    // 2) com a sobra do orçamento, renova elencos descobertos com mais de 7 dias
    const left = budget - fresh.length;
    if (left > 0 && eaAvailable()) {
      const stale = all(`SELECT * FROM clubs WHERE edition=? AND discovered=1 AND (roster_synced_at IS NULL OR roster_synced_at < unixepoch() - ?)
        ORDER BY roster_synced_at NULLS FIRST LIMIT ?`, EDITION, ROSTER_MAX_AGE_S, left);
      for (const c of stale) {
        if (!eaAvailable()) break;
        try { await crawlRoster(c); refreshed++; } catch (e) { if (e.code === 'blocked') break; }
      }
    }
  } catch (e) { console.error('[crawler]', e.message); }
  finally {
    crawlState.running = false;
    Object.assign(crawlState, { lastRunAt: Date.now(), lastAdded: added, lastRefreshed: refreshed, totalAdded: crawlState.totalAdded + added });
    if (added || refreshed) console.log(`[crawler] ${added} elenco(s) novo(s), ${refreshed} renovado(s)`);
  }
}
export function startCrawler() {
  if (!CRAWL_BUDGET) return;
  setTimeout(() => crawlOpponents(), 90e3);
  setInterval(() => crawlOpponents(), CRAWL_EVERY_MS).unref();
}

// ---------- notificação de partida nova ----------
// Para cada lado com clube cadastrado: membros verificados + quem favoritou (com notify_matches=1).
// Só partidas recentes (até 3 h): importação de histórico antigo não gera push.
export async function notifyMatches(matchIds) {
  for (const id of matchIds) {
    const m = one('SELECT * FROM matches WHERE id=?', id);
    if (!m || Date.now() / 1000 - m.played_at > 3 * 3600) continue;
    for (const side of ['home', 'away']) {
      const clubId = m[`${side}_club_id`];
      if (!clubId) continue;
      const myEa = m[`${side}_ea_id`], other = side === 'home' ? 'away' : 'home';
      const gf = m[`${side}_goals`], ga = m[`${other}_goals`];
      const res = outcome(gf, ga, m.dnf_winner_ea_id, myEa);
      const players = all('SELECT gamertag, rating, mom, goals FROM match_player_stats WHERE match_id=? AND ea_club_id=? ORDER BY rating DESC', id, myEa);
      const users = all(`SELECT id FROM users WHERE notify_matches=1 AND (
          (club_id=? AND club_link_status='verified') OR id IN (SELECT user_id FROM favorites WHERE club_id=?))`, clubId, clubId).map((u) => u.id);
      if (!users.length) continue;
      const word = { W: 'Vitória', D: 'Empate', L: 'Derrota' }[res];
      await sendToUsers(users, {
        title: `${{ W: '✅', D: '🟨', L: '❌' }[res]} ${m[`${side}_name`]} ${gf}–${ga} ${m[`${other}_name`]}`,
        body: `${word}${m.is_dnf ? ' (DNF)' : ''} · ` + (players.slice(0, 5).map((p) => `${p.mom ? '⭐' : ''}${p.gamertag} ${Number(p.rating).toFixed(1)}${p.goals ? ` (${p.goals}⚽)` : ''}`).join(' · ') || 'toque para ver a súmula'),
        url: `/clube/${clubId}?tab=partidas`, tag: `match-${id}-${side}`,
      });
    }
  }
}

// ---------- modo jogo ("Estamos jogando agora") ----------
// Clube em modo jogo é consultado a cada LIVE_EVERY_S (só partidas, cache curto) até live_until.
export const LIVE_MAX = Number(process.env.LIVE_MAX || 8);
export const LIVE_HOURS = 3;
const LIVE_EVERY_S = 90;
export function startLive() {
  let busy = false;
  setInterval(async () => {
    if (busy || !eaAvailable()) return;
    busy = true;
    try {
      const due = all(`SELECT * FROM clubs WHERE live_until > unixepoch() AND (live_polled_at IS NULL OR live_polled_at < unixepoch() - ?)
        ORDER BY live_polled_at NULLS FIRST LIMIT ?`, LIVE_EVERY_S, LIVE_MAX);
      for (const club of due) {
        if (!eaAvailable() || running.has(club.id)) continue;
        run('UPDATE clubs SET live_polled_at=unixepoch() WHERE id=?', club.id);
        const ids = [];
        for (const t of MATCH_TYPES) {
          try { ids.push(...saveMatches(club, await ea.matchesLive(club.platform, club.ea_club_id, t), t)); }
          catch (e) { if (e.code === 'blocked') break; }
        }
        if (ids.length) {
          // nota e números da temporada mudaram: atualiza o elenco (1 chamada) e avisa
          try { const mem = await ea.members(club.platform, club.ea_club_id); if (mem) saveMembers(club, mem, null); } catch {}
          refreshMemberArchetypes(club.id);
          await notifyMatches(ids);
          console.log(`[modo jogo] ${club.name}: ${ids.length} partida(s) nova(s)`);
        }
      }
    } catch (e) { console.error('[modo jogo]', e.message); }
    finally { busy = false; }
  }, 30e3).unref();
}
