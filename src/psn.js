// Integração PSN (não oficial) via psn-api, usando o token de sessão (NPSSO) de uma conta "robô".
// - Verificação de PSN ID: o jogador coloca um código no "Sobre mim" da PSN e o servidor confere.
// - Avatar oficial e status online (só aparece para quem é amigo da conta robô ou tem presença pública).
// Sem token configurado, tudo aqui responde "não configurado" e o resto do app segue normal.
import fs from 'node:fs';
import path from 'node:path';
import {
  exchangeNpssoForAccessCode, exchangeAccessCodeForAuthTokens, exchangeRefreshTokenForAuthTokens,
  getProfileFromUserName, getBasicPresence,
} from 'psn-api';
import { DATA_DIR } from './db.js';

const FILE = path.resolve(DATA_DIR, 'psn.json');
export const psnState = { configured: false, ok: false, lastError: null, lastErrorAt: null, refreshExpiresAt: null, robot: null };
let auth = null; // { accessToken, refreshToken, expiresAt, refreshExpiresAt }

export class PsnError extends Error { constructor(msg, code) { super(msg); this.code = code; } }

function save() {
  fs.writeFileSync(FILE, JSON.stringify({ refreshToken: auth.refreshToken, refreshExpiresAt: auth.refreshExpiresAt }), { mode: 0o600 });
}
function setAuth(t) {
  auth = {
    accessToken: t.accessToken, refreshToken: t.refreshToken,
    expiresAt: Date.now() + (t.expiresIn - 120) * 1000,
    refreshExpiresAt: Date.now() + t.refreshTokenExpiresIn * 1000,
  };
  Object.assign(psnState, { configured: true, ok: true, lastError: null, refreshExpiresAt: auth.refreshExpiresAt });
  save();
}
function fail(e) {
  Object.assign(psnState, { ok: false, lastError: String(e?.message || e).slice(0, 200), lastErrorAt: Date.now() });
}

// Configura a partir de um NPSSO novo (painel admin ou env PSN_NPSSO).
export async function configureNpsso(npsso) {
  try {
    const code = await exchangeNpssoForAccessCode(String(npsso).trim());
    setAuth(await exchangeAccessCodeForAuthTokens(code));
    return true;
  } catch (e) { fail(e); throw new PsnError('Token NPSSO inválido ou expirado.', 'auth'); }
}

export async function initPsn() {
  try {
    if (fs.existsSync(FILE)) {
      const saved = JSON.parse(fs.readFileSync(FILE, 'utf8'));
      if (saved.refreshToken && saved.refreshExpiresAt > Date.now()) {
        psnState.configured = true;
        setAuth(await exchangeRefreshTokenForAuthTokens(saved.refreshToken));
        console.log('[psn] sessão restaurada');
        return;
      }
    }
    if (process.env.PSN_NPSSO) { await configureNpsso(process.env.PSN_NPSSO); console.log('[psn] configurado via PSN_NPSSO'); }
  } catch (e) { fail(e); console.warn('[psn] não configurado:', psnState.lastError); }
}

async function authz() {
  if (!auth) throw new PsnError('Integração PSN ainda não configurada pelo administrador.', 'off');
  if (Date.now() > auth.expiresAt) {
    if (Date.now() > auth.refreshExpiresAt) { psnState.ok = false; throw new PsnError('Sessão PSN expirada: o administrador precisa colar um token novo.', 'expired'); }
    try { setAuth(await exchangeRefreshTokenForAuthTokens(auth.refreshToken)); } catch (e) { fail(e); throw new PsnError('Falha ao renovar a sessão PSN.', 'auth'); }
  }
  return { accessToken: auth.accessToken };
}

// fila simples: uma chamada à Sony por vez, 700 ms entre elas
let chain = Promise.resolve();
const queued = (fn) => { const p = chain.then(fn).finally(() => new Promise((r) => setTimeout(r, 700))); chain = p.catch(() => {}); return p; };

const profileCache = new Map();
export async function lookupProfile(onlineId) {
  const key = onlineId.toLowerCase();
  const hit = profileCache.get(key);
  if (hit && hit.exp > Date.now()) return hit.data;
  const a = await authz();
  try {
    const r = await queued(() => getProfileFromUserName(a, onlineId));
    const p = r.profile;
    const avatar = [...(p.avatarUrls || [])].sort((x, y) => parseInt(y.size) - parseInt(x.size))[0]?.avatarUrl || null;
    const data = { onlineId: p.onlineId, accountId: p.accountId, aboutMe: p.aboutMe || '', avatar, plus: !!p.plus };
    profileCache.set(key, { data, exp: Date.now() + 30e3 });
    if (profileCache.size > 500) profileCache.clear();
    return data;
  } catch (e) {
    if (/not found|404|2105356/i.test(String(e?.message))) throw new PsnError('PSN ID não encontrada.', 'notfound');
    fail(e); throw new PsnError('A PSN não respondeu. Tente de novo em instantes.', 'psn');
  }
}

const presenceCache = new Map();
export async function presence(accountId) {
  const hit = presenceCache.get(accountId);
  if (hit && hit.exp > Date.now()) return hit.data;
  const a = await authz();
  let data;
  try {
    const r = await queued(() => getBasicPresence(a, accountId));
    const b = r.basicPresence || {};
    const online = (b.primaryPlatformInfo?.onlineStatus || b.onlineStatus) === 'online';
    const game = b.gameTitleInfoList?.[0]?.titleName || null;
    data = { visible: true, online, platform: b.primaryPlatformInfo?.platform || b.platform || null, game,
      lastOnline: b.primaryPlatformInfo?.lastOnlineDate || b.lastOnlineDate || null };
  } catch {
    data = { visible: false }; // privacidade: não é amigo da conta robô / presença fechada
  }
  presenceCache.set(accountId, { data, exp: Date.now() + 90e3 });
  if (presenceCache.size > 2000) presenceCache.clear();
  return data;
}
