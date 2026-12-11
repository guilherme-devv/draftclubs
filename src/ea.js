// Cliente da API pública (não oficial) do modo Clubs.
// - Headers completos de Chrome: sem eles a borda Akamai devolve "Access Denied" (403).
// - Fila global com intervalo mínimo entre chamadas (uma por vez).
// - Circuit breaker com backoff exponencial: em bloqueio/falhas seguidas, para de chamar a EA
//   por 1→2→4…→30 min; o app segue servindo o que já está no banco.
// - Cache em memória com TTL (substitui o Redis do PRD; a VM não tem RAM sobrando).

const BASE = 'https://proclubs.ea.com/api/fc/';
const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36',
  Accept: 'application/json, text/plain, */*',
  'Accept-Language': 'en-US,en;q=0.9',
  Referer: 'https://www.ea.com/',
  Origin: 'https://www.ea.com',
  'Sec-Fetch-Site': 'same-site',
  'Sec-Fetch-Mode': 'cors',
  'Sec-Fetch-Dest': 'empty',
  'sec-ch-ua': '"Chromium";v="142", "Google Chrome";v="142", "Not_A Brand";v="99"',
  'sec-ch-ua-mobile': '?0',
  'sec-ch-ua-platform': '"Windows"',
};
const GAP_MS = Number(process.env.EA_GAP_MS || 1500);
const MAX_BLOCK_MS = 30 * 60e3;

export const EDITION = process.env.EA_EDITION || 'fc27';
export const PLATFORMS = ['common-gen5', 'nx'];

export class EaError extends Error {
  constructor(message, code, status) { super(message); this.code = code; this.status = status; }
}

export const eaState = { blockedUntil: 0, fails: 0, lastOkAt: null, lastError: null, lastErrorAt: null, requests: 0 };

const cache = new Map();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let chain = Promise.resolve();
let lastCallAt = 0;
function slot() {
  const p = chain.then(async () => {
    const wait = lastCallAt + GAP_MS - Date.now();
    if (wait > 0) await sleep(wait);
    lastCallAt = Date.now();
  });
  chain = p.catch(() => {});
  return p;
}

function fail(msg, block) {
  eaState.fails++;
  eaState.lastError = msg;
  eaState.lastErrorAt = Date.now();
  if (block || eaState.fails >= 3) {
    const ms = Math.min(MAX_BLOCK_MS, 60e3 * 2 ** Math.min(eaState.fails - 1, 5));
    eaState.blockedUntil = Date.now() + ms;
    console.warn(`[ea] pausa de ${Math.round(ms / 1000)}s após: ${msg}`);
  }
}

export function eaAvailable() { return Date.now() >= eaState.blockedUntil; }
// chamadas de usuário/coletor principal em andamento; o crawler de elencos (low) cede a vez a elas
let pendingHigh = 0;
export const eaBusy = () => pendingHigh > 0;

export async function eaGet(path, params, ttlMs = 5 * 60e3, { low = false } = {}) {
  if (low) return doGet(path, params, ttlMs);
  pendingHigh++;
  try { return await doGet(path, params, ttlMs); } finally { pendingHigh--; }
}
async function doGet(path, params, ttlMs) {
  const key = path + '?' + new URLSearchParams(params).toString();
  const hit = cache.get(key);
  if (hit && hit.exp > Date.now()) return hit.data;
  if (!eaAvailable()) throw new EaError('Sincronização com a EA pausada temporariamente', 'blocked');
  await slot();
  if (!eaAvailable()) throw new EaError('Sincronização com a EA pausada temporariamente', 'blocked');

  eaState.requests++;
  let res, text;
  try {
    res = await fetch(BASE + key, { headers: HEADERS, signal: AbortSignal.timeout(15000) });
    text = await res.text();
  } catch (e) {
    fail(`rede: ${e.cause?.code || e.name || e.message}`);
    throw new EaError('Falha de rede ao falar com a EA', 'network');
  }
  if (res.status === 403 || /Access Denied/i.test(text.slice(0, 400))) {
    fail('HTTP 403 (bloqueio de borda)', true);
    throw new EaError('A EA bloqueou temporariamente as consultas', 'blocked', 403);
  }
  if (res.status >= 500) {
    fail(`HTTP ${res.status}`);
    throw new EaError(`A EA respondeu HTTP ${res.status}`, 'http', res.status);
  }
  if (!res.ok) throw new EaError(`A EA respondeu HTTP ${res.status}`, 'http', res.status);
  let data;
  try { data = JSON.parse(text); } catch {
    fail('resposta não-JSON');
    throw new EaError('Resposta inesperada da EA', 'parse');
  }
  eaState.fails = 0;
  eaState.lastOkAt = Date.now();
  cache.set(key, { data, exp: Date.now() + ttlMs });
  if (cache.size > 600) for (const k of [...cache.keys()].slice(0, 150)) cache.delete(k);
  return data;
}

// ---------- endpoints ----------
const P = (platform) => (PLATFORMS.includes(platform) ? platform : 'common-gen5');
export const ea = {
  searchClubs: (platform, clubName) => eaGet('allTimeLeaderboard/search', { platform: P(platform), clubName }, 10 * 60e3),
  searchClubsSeason: (platform, clubName) => eaGet('currentSeasonLeaderboard/search', { platform: P(platform), clubName }, 10 * 60e3),
  leaderboard: (platform, season) => eaGet(season ? 'currentSeasonLeaderboard' : 'allTimeLeaderboard', { platform: P(platform) }, 15 * 60e3),
  // clubs/* aceitam só UM id por chamada, apesar do nome plural "clubIds"
  info: (platform, id) => eaGet('clubs/info', { platform: P(platform), clubIds: id }, 2 * 60e3),
  overall: (platform, id, o) => eaGet('clubs/overallStats', { platform: P(platform), clubIds: id }, 2 * 60e3, o),
  members: (platform, id, o) => eaGet('members/stats', { platform: P(platform), clubId: id }, 2 * 60e3, o),
  career: (platform, id) => eaGet('members/career/stats', { platform: P(platform), clubId: id }, 2 * 60e3),
  matches: (platform, id, matchType) => eaGet('clubs/matches', { platform: P(platform), clubIds: id, matchType, maxResultCount: 10 }, 2 * 60e3),
  // modo jogo: cache curto e outra assinatura de cache (maxResultCount=5)
  matchesLive: (platform, id, matchType) => eaGet('clubs/matches', { platform: P(platform), clubIds: id, matchType, maxResultCount: 5 }, 40e3),
  playoffs: (platform, id) => eaGet('club/playoffAchievements', { platform: P(platform), clubId: id }, 30 * 60e3),
};

// ---------- normalização (a EA manda quase tudo como string) ----------
export const num = (v, d = 0) => { const n = Number(v); return Number.isFinite(n) ? n : d; };
export const int = (v, d = 0) => Math.trunc(num(v, d));
export const cleanName = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
