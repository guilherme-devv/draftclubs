// DraftClubs — SPA sem build. Rotas: / /buscar /clube/:id /jogador/:clubId/:tag /usuario/:id /comparar /perfil
import { playerCard, compareCard, matchCard, shareCanvas } from './cards.js';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const view = $('#view');
const S = { me: null, club: null, favorites: [], status: null, chips: ['GOL', 'ZAG', 'LAT', 'VOL', 'MC', 'MEI', 'PON', 'ATA'] };
const DAYS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const TYPE = { leagueMatch: 'Liga', playoffMatch: 'Playoff', friendlyMatch: 'Amistoso' };
const STATUS = { looking: 'Procurando clube', open: 'Aberto a propostas', unavailable: 'Indisponível' };
const CAT = () => S.status?.catalog || { archetypes: {}, buildPresets: [], attrs: [], consoles: { PS5: 'PS5' }, playstyles: {} };
const posOpts = (cur, optional) => (optional ? '<option value="">—</option>' : '') + S.chips.map((c) => `<option ${cur === c ? 'selected' : ''}>${c}</option>`).join('');
const archName = (id) => CAT().archetypes[id]?.pt || null;
const archTag = (id, src) => (archName(id) ? `<span class="arch" title="${esc(CAT().archetypes[id].en)}${src ? ` · ${src}` : ''}">◆ ${esc(archName(id))}</span>` : '');
const ATTR_COLOR = (v) => (v >= 85 ? '#34d399' : v >= 75 ? '#b8f53d' : v >= 65 ? '#fbbf24' : '#f87171');
function buildHtml(u, member) {
  const arch = member?.archetypeId ?? u?.archetypeId;
  const archSrc = member?.archetypeId ? 'via EA (partidas)' : u?.archetypeId ? 'informado pelo jogador' : '';
  const ovr = member?.overall ?? u?.ovr, height = member?.height ?? u?.heightCm;
  const attrs = u?.attrs || {}, ps = u?.playstyles || [];
  if (!arch && !ovr && !u?.buildName && !Object.keys(attrs).length && !ps.length) return '';
  return `<h2>Build</h2><div class="card">
    <div class="row wrap">${archTag(arch, archSrc)}${u?.buildName ? `<span class="badge acc">${esc(u.buildName)}</span>` : ''}
      ${ovr ? `<span class="badge">OVR ${ovr}</span>` : ''}${height ? `<span class="badge">${height} cm</span>` : ''}${u?.weightKg ? `<span class="badge">${u.weightKg} kg</span>` : ''}</div>
    ${archSrc ? `<div class="small mut" style="margin-top:6px">Arquétipo ${archSrc}${member?.overall ? ' · OVR e altura via EA' : ''}</div>` : ''}
    ${Object.keys(attrs).length ? `<div class="attrs" style="margin-top:12px">${CAT().attrs.filter(([k]) => attrs[k]).map(([k, l]) => `<div class="attr" title="${l}"><span class="mut">${k}</span><div class="bar"><i style="width:${attrs[k]}%;background:${ATTR_COLOR(attrs[k])}"></i></div><b>${attrs[k]}</b></div>`).join('')}</div>
      <div class="small mut" style="margin-top:6px">Atributos informados pelo jogador (a EA não divulga).</div>` : ''}
    ${ps.length ? `<div class="chips wrap" style="margin-top:10px">${ps.map((p) => `<span class="chip ${p.endsWith('+') ? 'plus' : 'on'}" style="cursor:default">${esc(p)}</span>`).join('')}</div>` : ''}
  </div>`;
}
// ---------- push ----------
const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent);
const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone;
function b64ToU8(b64) {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
}
async function currentSub() {
  if (!pushSupported()) return null;
  const reg = await navigator.serviceWorker.ready;
  return reg.pushManager.getSubscription();
}
async function enablePush() {
  if (!pushSupported()) throw new Error(isIOS() && !isStandalone() ? 'No iPhone: toque em Compartilhar → "Adicionar à Tela de Início" e abra o app por lá.' : 'Este navegador não suporta notificações.');
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error('Permissão de notificação negada. Libere nas configurações do navegador.');
  const reg = await navigator.serviceWorker.ready;
  const sub = (await reg.pushManager.getSubscription()) || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToU8(S.status.push.key) });
  await api('/push/subscribe', { method: 'POST', body: sub.toJSON() });
}
async function disablePush() {
  const sub = await currentSub();
  if (sub) { await api('/push/subscribe', { method: 'DELETE', body: { endpoint: sub.endpoint } }).catch(() => {}); await sub.unsubscribe(); }
}
const psnBadge = (u) => (u?.psnVerified ? '<span class="badge psn" title="PSN ID verificada">PS ✓</span>' : '');
const timeHM = (ts) => new Date(ts * 1000).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
const PLAT = { 'common-gen5': 'PS5 · Xbox Series · PC', nx: 'Switch' };

// ---------- utils ----------
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const enc = encodeURIComponent;
const fmt1 = (n) => (n == null ? '–' : Number(n).toFixed(1));
const pct = (n) => (n == null ? '–' : `${Math.round(n)}%`);
const per = (a, g) => (g ? (a / g).toFixed(2) : '0');
function ago(ts) {
  if (!ts) return 'nunca';
  const s = Math.max(0, Date.now() / 1000 - ts);
  if (s < 60) return 'agora há pouco';
  if (s < 3600) return `há ${Math.floor(s / 60)} min`;
  if (s < 86400) return `há ${Math.floor(s / 3600)} h`;
  return `há ${Math.floor(s / 86400)} d`;
}
const dateStr = (ts) => new Date(ts * 1000).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const hue = (s) => [...String(s)].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 360, 7);
export function crest(asset, name, cls = '') {
  const initials = esc(String(name || '?').replace(/[^\p{L}\p{N} ]/gu, '').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?');
  const ph = `<div class="crest ph ${cls}" style="background:hsl(${hue(name)} 55% 58%)">${initials}</div>`;
  if (!asset) return ph;
  return `<img class="crest ${cls}" loading="lazy" alt="" src="/api/crest/${esc(asset)}" onerror="this.outerHTML=this.nextElementSibling.innerHTML"><template>${ph}</template>`;
}
const form = (arr) => `<div class="form">${(arr || []).map((r) => `<i class="${r}">${{ W: 'V', D: 'E', L: 'D' }[r]}</i>`).join('')}</div>`;
const posTag = (p) => (p ? `<span class="pos">${esc(p)}</span>` : '');
const skel = (n = 4) => Array.from({ length: n }, () => '<div class="skel"></div>').join('');

export function toast(msg, err) {
  const t = $('#toast');
  t.textContent = msg; t.className = `toast${err ? ' err' : ''}`; t.hidden = false;
  clearTimeout(toast._t); toast._t = setTimeout(() => (t.hidden = true), 3200);
}
async function api(path, opts = {}) {
  const res = await fetch(`/api${path}`, {
    method: opts.method || 'GET', credentials: 'same-origin',
    headers: opts.body ? { 'Content-Type': 'application/json' } : {},
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(data.error || `Erro ${res.status}`); e.status = res.status; e.data = data; throw e; }
  return data;
}
const tryApi = async (path, opts) => { try { return await api(path, opts); } catch (e) { toast(e.message, true); throw e; } };

function sheet(html, onMount) {
  const el = $('#sheet');
  el.innerHTML = `<div class="panel"><div class="grab"></div>${html}</div>`;
  el.hidden = false;
  el.onclick = (e) => { if (e.target === el || e.target.closest('[data-close]')) closeSheet(); };
  onMount?.($('.panel', el));
}
const closeSheet = () => { $('#sheet').hidden = true; $('#sheet').innerHTML = ''; };

// ---------- comparador (slots persistidos no aparelho) ----------
const cmp = {
  get: () => JSON.parse(localStorage.getItem('cmp') || '{"mode":"players","a":null,"b":null}'),
  set: (v) => localStorage.setItem('cmp', JSON.stringify(v)),
  add(kind, ref) {
    const c = cmp.get();
    if (c.mode !== kind) { c.mode = kind; c.a = null; c.b = null; }
    if (!c.a) c.a = ref; else if (!c.b) c.b = ref; else { c.a = c.b; c.b = ref; }
    cmp.set(c);
  },
};

// ---------- sessão / status ----------
async function loadMe() {
  const r = await api('/me').catch(() => ({ user: null }));
  S.me = r.user; S.club = r.club || null; S.favorites = r.favorites || [];
}
async function loadStatus() {
  S.status = await api('/status').catch(() => null);
  const el = $('#ea-status');
  if (S.status && !S.status.ea.available) {
    el.hidden = false;
    el.textContent = 'EA fora do ar · mostrando dados salvos';
  } else el.hidden = true;
  if (S.status?.chips) S.chips = S.status.chips;
}
async function refreshInboxDot() {
  if (!S.me) return ($('#inbox-dot').hidden = true);
  const r = await api('/me/inbox').catch(() => null);
  const n = r ? r.invites.filter((i) => i.status === 'pending').length + r.received.filter((a) => a.status === 'pending').length + r.links.length : 0;
  $('#inbox-dot').hidden = !n;
}

// ---------- roteador ----------
const routes = [
  [/^\/$/, viewHome, 'home'],
  [/^\/buscar$/, viewSearch, 'buscar'],
  [/^\/clube\/([\w-]+)$/, viewClub, 'buscar'],
  [/^\/jogador\/([\w-]+)\/(.+)$/, viewPlayer, 'buscar'],
  [/^\/usuario\/(\d+)$/, viewUser, 'buscar'],
  [/^\/comparar$/, viewCompare, 'comparar'],
  [/^\/perfil$/, viewProfile, 'perfil'],
];
export function go(path, replace) {
  if (replace) history.replaceState({}, '', path); else history.pushState({}, '', path);
  render();
}
async function render() {
  closeSheet();
  const { pathname } = location;
  const q = new URLSearchParams(location.search);
  for (const [re, fn, tab] of routes) {
    const m = pathname.match(re);
    if (!m) continue;
    $$('.bottomnav a').forEach((a) => a.classList.toggle('on', a.dataset.tab === tab));
    window.scrollTo(0, 0);
    view.innerHTML = skel(5);
    try { await fn(...m.slice(1).map(decodeURIComponent), q); } catch (e) {
      console.error(e);
      view.innerHTML = `<div class="empty">${esc(e.message || 'Algo deu errado.')}<br><br><a class="btn sec" href="/" data-link>Voltar ao início</a></div>`;
    }
    return;
  }
  go('/', true);
}
document.addEventListener('click', (e) => {
  const a = e.target.closest('a[data-link], a[href^="/"]');
  if (!a || a.target === '_blank' || e.metaKey || e.ctrlKey) return;
  const href = a.getAttribute('href');
  if (!href || !href.startsWith('/') || href.startsWith('/api/')) return;
  e.preventDefault();
  go(href);
});
window.addEventListener('popstate', render);

const legal = '<p class="legal">Projeto independente da comunidade, sem afiliação ou endosso da Electronic Arts. Dados públicos do modo Clubs; nomes e escudos pertencem aos respectivos clubes.</p>';

// ======================= INÍCIO =======================
async function viewHome() {
  if (!S.me) {
    const rk = await api('/rankings').catch(() => ({ results: [] }));
    view.innerHTML = `
      <section class="hero">
        <h1>Seu clube, seus números. <span style="color:var(--acc)">No bolso.</span></h1>
        <p class="mut">Estatísticas reais, histórico que não some depois de 10 jogos, comparador e mercado da bola para o modo Clubs.</p>
        <div class="row wrap" style="margin-top:14px">
          <a class="btn" href="/buscar" data-link>Buscar meu clube</a>
          <a class="btn sec" href="/perfil" data-link>Entrar / Criar conta</a>
        </div>
      </section>
      <h2>Top clubes agora</h2>
      <div class="list">${(rk.results || []).slice(0, 10).map(clubItem).join('') || '<div class="empty">Ranking indisponível no momento.</div>'}</div>
      ${legal}`;
    bindClubItems();
    return;
  }
  const club = S.club;
  let clubData = null;
  if (club) clubData = await api(`/clubs/${club.id}`).catch(() => null);
  const favs = S.favorites.filter((f) => f.id !== club?.id);
  const last = clubData?.matches?.[0];
  const fresh = clubData ? clubData.matches.filter((m) => Date.now() / 1000 - m.playedAt < 86400).length : 0;
  view.innerHTML = `
    <h1>Olá, ${esc(S.me.name || S.me.gamertag || 'craque')}</h1>
    ${club && clubData ? `
      <a class="card tap" href="/clube/${club.id}" data-link style="display:block">
        <div class="club-head">${crest(club.crest, club.name, 'lg')}
          <div class="grow"><h1 class="ellipsis">${esc(club.name)}</h1>
            <div class="row wrap small mut">${club.division ? `<span class="badge acc">Divisão ${club.division}</span>` : ''}
              ${club.skillRating ? `<span class="badge">SR ${club.skillRating}</span>` : ''}
              ${S.me.linkStatus === 'pending' ? '<span class="badge warn">vínculo pendente</span>' : ''}</div></div></div>
        <div class="stats four" style="margin-top:12px">
          <div class="stat"><b>${club.wins ?? 0}</b><span>Vitórias</span></div><div class="stat"><b>${club.ties ?? 0}</b><span>Empates</span></div>
          <div class="stat"><b>${club.losses ?? 0}</b><span>Derrotas</span></div><div class="stat"><b>${(club.goals ?? 0) - (club.goalsAgainst ?? 0)}</b><span>Saldo</span></div></div>
        <div class="row" style="margin-top:12px">${form(clubData.form)}<span class="right small mut">Atualizado ${ago(club.lastSyncedAt)}</span></div>
      </a>
      ${fresh ? `<div class="card small" style="border-color:rgba(184,245,61,.4)">🔔 ${fresh} partida(s) nas últimas 24 h já sincronizada(s).</div>` : ''}
      ${last ? `<h2>Última partida</h2>${matchRow(last, club.id)}
        <button class="btn sec block" id="share-last" style="margin-top:8px">📤 Compartilhar card da partida</button>` : ''}
    ` : `
      <section class="hero"><h1>Vincule seu clube</h1>
        <p class="mut">Ache seu clube, escolha sua gamertag no elenco e seus números passam a ser salvos jogo a jogo.</p>
        <a class="btn" href="/buscar" data-link style="margin-top:10px">Buscar meu clube</a></section>`}
    <h2>Clubes favoritos</h2>
    <div class="list">${favs.map((c) => clubItem({ ...c, eaClubId: c.eaClubId })).join('') || '<div class="empty small">Toque na ☆ de um clube para acompanhar. O histórico dele passa a ser salvo automaticamente.</div>'}</div>
    ${legal}`;
  bindClubItems();
  bindMatchRows(club?.id);
  $('#share-last')?.addEventListener('click', async () => {
    const d = await api(`/matches/${last.id}?club=${club.id}`);
    await shareCanvas(await matchCard(d), 'partida.png', 'match_card');
  });
}

function clubItem(c) {
  return `<div class="item" data-club='${esc(JSON.stringify({ id: c.id, eaClubId: c.eaClubId, platform: c.platform, division: c.division }))}'>
    ${crest(c.crest, c.name)}
    <div class="grow"><div class="t ellipsis">${c.rank ? `<span class="mut">${c.rank}.</span> ` : ''}${esc(c.name)}</div>
      ${c.viaPlayer ? `<div class="small" style="color:var(--acc2)">jogador ${esc(c.viaPlayer)}</div>` : ''}
      <div class="small mut">${c.division ? `Div. ${c.division} · ` : ''}${c.wins ?? 0}V ${c.ties ?? 0}E ${c.losses ?? 0}D${c.skillRating ? ` · SR ${c.skillRating}` : ''}</div></div>
    <span class="mut arrow">›</span></div>`;
}
function bindClubItems(root = view) {
  $$('[data-club]', root).forEach((el) => el.addEventListener('click', async () => {
    const c = JSON.parse(el.dataset.club);
    if (c.id) return go(`/clube/${c.id}`);
    el.style.opacity = .6;
    el.querySelector('.arrow').innerHTML = '<span class="spin"></span>';
    try {
      const r = await tryApi('/clubs/open', { method: 'POST', body: c });
      go(`/clube/${r.id}`);
    } catch { el.style.opacity = 1; el.querySelector('.arrow').textContent = '›'; }
  }));
}

function matchRow(m, clubId) {
  const us = m.us || m.home, them = m.them || m.away;
  return `<div class="match" data-match="${m.id}">
    <div class="top">
      <div class="side">${crest(us.crest, us.name, 'sm')}<span class="ellipsis small">${esc(us.name)}</span></div>
      <div class="score">${us.goals} <span class="mut">–</span> ${them.goals}</div>
      <div class="side r">${crest(them.crest, them.name, 'sm')}<span class="ellipsis small">${esc(them.name)}</span></div>
    </div>
    <div class="meta"><span>${m.result ? `<b class="res ${m.result}">${{ W: 'Vitória', D: 'Empate', L: 'Derrota' }[m.result]}</b> · ` : ''}${TYPE[m.type] || ''}${m.isDnf ? ' · <span style="color:var(--draw)">DNF</span>' : ''}</span>
      <span>${dateStr(m.playedAt)}</span></div>
    <div class="detail" hidden></div></div>`;
}
function bindMatchRows(clubId, root = view) {
  $$('[data-match] .top', root).forEach((el) => el.addEventListener('click', async () => {
    const box = el.parentElement.querySelector('.detail');
    if (!box.hidden) return (box.hidden = true);
    box.hidden = false; box.innerHTML = '<span class="spin"></span>';
    const d = await api(`/matches/${el.parentElement.dataset.match}${clubId ? `?club=${clubId}` : ''}`);
    const us = d.match.us || d.match.home, them = d.match.them || d.match.away;
    const usP = us.eaId === d.match.home.eaId ? d.homePlayers : d.awayPlayers;
    const themP = us.eaId === d.match.home.eaId ? d.awayPlayers : d.homePlayers;
    const tbl = (name, ps, cid) => `<h3 style="margin-top:6px">${esc(name)}</h3><div class="scroll-x"><table>
      <tr><th>Jogador</th><th class="n">Nota</th><th class="n">G</th><th class="n">A</th><th class="n">Passes</th><th class="n">Des.</th><th class="n">Def.</th></tr>
      ${ps.map((p) => `<tr><td>${cid ? `<a href="/jogador/${cid}/${enc(p.gamertag)}" data-link>` : ''}${p.mom ? '⭐ ' : ''}${esc(p.gamertag)}${cid ? '</a>' : ''} <span class="mut small">${esc(p.pos || '')}</span>${p.redCards ? ' 🟥' : ''}</td>
        <td class="n"><b>${fmt1(p.rating)}</b></td><td class="n">${p.goals}</td><td class="n">${p.assists}</td>
        <td class="n">${p.passesMade}/${p.passAttempts}</td><td class="n">${p.tacklesMade}/${p.tackleAttempts}</td><td class="n">${p.saves || ''}</td></tr>`).join('')}
      </table></div>`;
    box.innerHTML = tbl(us.name, usP, us.clubId) + tbl(them.name, themP, them.clubId) +
      `<button class="btn sec sm" data-share-match style="margin-top:10px">📤 Compartilhar</button>`;
    $('[data-share-match]', box).onclick = async () => shareCanvas(await matchCard(d), 'partida.png', 'match_card');
  }));
}

// ======================= BUSCAR =======================
async function viewSearch(q) {
  const tab = q.get('tab') || 'clubes';
  view.innerHTML = `
    <div class="seg">${['clubes', 'jogadores', 'vagas'].map((t) => `<button data-tab="${t}" class="${t === tab ? 'on' : ''}">${{ clubes: 'Clubes', jogadores: 'Jogadores', vagas: 'Vagas abertas' }[t]}</button>`).join('')}</div>
    <div id="tabbody"></div>`;
  $$('.seg button').forEach((b) => b.onclick = () => go(`/buscar?tab=${b.dataset.tab}`, true));
  const body = $('#tabbody');
  if (tab === 'clubes') return searchClubs(body, q);
  if (tab === 'jogadores') return searchPlayers(body, q);
  return searchPosts(body, q);
}
const searchIcon = '<svg viewBox="0 0 24 24"><path d="M10.5 3a7.5 7.5 0 0 1 5.9 12.1l4.8 4.8-1.4 1.4-4.8-4.8A7.5 7.5 0 1 1 10.5 3zm0 2a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11z"/></svg>';

async function searchClubs(body, q) {
  const plat = q.get('plat') || 'common-gen5';
  body.innerHTML = `
    <form class="search" id="f">${searchIcon}<input name="q" placeholder="Nome do clube, ID ou gamertag de um jogador" value="${esc(q.get('q') || '')}" autocomplete="off" enterkeyhint="search"></form>
    <div class="chips" style="margin-top:8px">${Object.entries(PLAT).map(([k, v]) => `<button class="chip ${k === plat ? 'on' : ''}" data-plat="${k}">${v}</button>`).join('')}
      <button class="chip ${q.get('season') === '1' ? 'on' : ''}" data-season>Ranking da temporada</button></div>
    <div id="res" class="list" style="margin-top:8px">${skel(4)}</div>`;
  const upd = (patch) => {
    const p = new URLSearchParams(location.search); p.set('tab', 'clubes');
    for (const [k, v] of Object.entries(patch)) v == null ? p.delete(k) : p.set(k, v);
    go(`/buscar?${p}`, true);
  };
  $('#f').onsubmit = (e) => { e.preventDefault(); upd({ q: e.target.q.value.trim() || null }); };
  $$('[data-plat]').forEach((b) => b.onclick = () => upd({ plat: b.dataset.plat }));
  $('[data-season]').onclick = () => upd({ season: q.get('season') === '1' ? null : '1', q: null });
  const res = $('#res');
  const term = q.get('q');
  try {
    const r = term
      ? await api(`/clubs/search?q=${enc(term)}&platform=${plat}`)
      : await api(`/rankings?platform=${plat}${q.get('season') === '1' ? '&season=1' : ''}`);
    res.innerHTML = (r.warning ? `<div class="card small" style="color:var(--draw)">${esc(r.warning)} — mostrando clubes já salvos.</div>` : '') +
      (term ? '' : `<h3 class="mut small">${q.get('season') === '1' ? 'Top 100 da temporada' : 'Top 100 geral'}</h3>`) +
      (r.otherPlatform ? `<div class="card small">Nada em ${PLAT[plat]}; achei em <b>${PLAT[r.otherPlatform]}</b>:</div>` : '') +
      (r.results.map(clubItem).join('') || '<div class="empty">Nenhum clube encontrado.</div>') +
      (term ? `<div class="card small mut" style="margin-top:8px"><b style="color:var(--tx)">Não achou o seu?</b>
        <ul style="margin:6px 0 0;padding-left:18px"><li>Digite o <b>nome completo</b>, igual ao jogo: a EA só devolve até 10 clubes por busca, então nomes comuns pela metade nem sempre trazem o seu.</li>
        <li><b>Espaços contam</b>: “Tropa do goti” e “Tropa&nbsp;&nbsp;do goti” (dois espaços) são clubes diferentes.</li>
        <li>Busque pela <b>gamertag de um jogador</b> do clube ou pelo <b>ID do clube</b>.</li>
        <li>Confira a plataforma (Switch é separado) e se o clube já jogou pelo menos uma partida nesta edição.</li></ul></div>` : '');
    bindClubItems(res);
  } catch (e) { res.innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
  if (!term) $('#f input').focus({ preventScroll: true });
}

function filterChips(name, options, current, label) {
  return `<div class="chips">${label ? `<span class="small mut" style="align-self:center;flex:none">${label}</span>` : ''}${options.map(([v, t]) =>
    `<button class="chip ${String(current ?? '') === String(v) ? 'on' : ''}" data-f="${name}" data-v="${esc(v)}">${t}</button>`).join('')}</div>`;
}
async function searchPlayers(body, q) {
  const f = Object.fromEntries(q);
  body.innerHTML = `
    <form class="search" id="f">${searchIcon}<input name="q" placeholder="Gamertag ou nome do Pro" value="${esc(f.q || '')}" autocomplete="off" enterkeyhint="search"></form>
    <div style="margin-top:8px">
      ${filterChips('pos', [['', 'Todas'], ...S.chips.map((c) => [c, c])], f.pos || '')}
      ${filterChips('minRating', [['', 'Qualquer nota'], ['6.5', 'Nota 6.5+'], ['7', '7.0+'], ['7.5', '7.5+'], ['8', '8.0+']], f.minRating || '')}
      ${filterChips('minGames', [['', 'Qualquer nº de jogos'], ['10', '10+ jogos'], ['30', '30+'], ['60', '60+']], f.minGames || '')}
      ${filterChips('arch', [['', 'Qualquer arquétipo'], ...Object.entries(CAT().archetypes).map(([k, a]) => [k, a.pt])], f.arch || '')}
      ${filterChips('status', [['', 'Todos'], ['looking', 'Procurando clube'], ['open', 'Aberto a propostas']], f.status || '')}
      ${filterChips('at', [['', 'Qualquer horário'], ['14', '14h'], ['18', '18h'], ['20', '20h'], ['21', '21h'], ['22', '22h'], ['23', '23h'], ['0', '0h']], f.at ?? '', 'Joga às')}
    </div>
    <p class="small mut">Busca entre jogadores de todos os clubes já salvos no app e agentes livres cadastrados. Filtros de status e horário mostram só quem tem conta.</p>
    <div id="res" class="list">${skel(5)}</div>`;
  const upd = (k, v) => { const p = new URLSearchParams(location.search); p.set('tab', 'jogadores'); v === '' || v == null ? p.delete(k) : p.set(k, v); go(`/buscar?${p}`, true); };
  $('#f').onsubmit = (e) => { e.preventDefault(); upd('q', e.target.q.value.trim()); };
  $$('[data-f]').forEach((b) => b.onclick = () => upd(b.dataset.f, b.dataset.v));
  const p = new URLSearchParams(q); p.delete('tab');
  const r = await api(`/players/search?${p}`);
  $('#res').innerHTML = r.results.map(playerItem).join('') || '<div class="empty">Ninguém com esses filtros ainda.<br>Abra mais clubes na aba Clubes para ampliar a base.</div>';
}
function playerItem(p) {
  const href = p.kind === 'free' ? `/usuario/${p.userId}` : `/jogador/${p.clubId}/${enc(p.gamertag)}`;
  return `<a class="item" href="${href}" data-link>
    ${p.kind === 'free' ? `<div class="crest ph" style="background:hsl(${hue(p.gamertag)} 40% 40%)">🆓</div>` : crest(p.crest, p.clubName)}
    <div class="grow"><div class="t ellipsis">${esc(p.gamertag)} ${p.userId ? '<span class="badge ok">conta</span>' : ''}</div>
      <div class="small mut ellipsis">${p.kind === 'free' ? 'Agente livre' : esc(p.clubName)}${p.marketStatus ? ` · <span class="pill-status ${p.marketStatus}">${STATUS[p.marketStatus]}</span>` : ''}
        ${p.availFrom ? ` · ${p.availFrom}–${p.availTo}` : ''}</div>
      ${p.archetypeId || p.buildName ? `<div class="row wrap" style="gap:5px;margin-top:4px">${archTag(p.archetypeId)}${p.buildName ? `<span class="badge">${esc(p.buildName)}</span>` : ''}${p.overall ? `<span class="badge">OVR ${p.overall}</span>` : ''}</div>` : ''}</div>
    <div class="center">${posTag(p.pos)}${p.rating != null ? `<div class="small" style="margin-top:3px"><b>${fmt1(p.rating)}</b> <span class="mut">${p.games}j</span></div>` : ''}</div></a>`;
}

async function searchPosts(body, q) {
  const pos = q.get('pos') || '';
  const isCap = S.me?.isCaptain;
  body.innerHTML = `
    ${isCap ? '<button class="btn block" id="newpost" style="margin-bottom:10px">＋ Publicar vaga do meu clube</button>' : ''}
    ${filterChips('pos', [['', 'Todas'], ...S.chips.map((c) => [c, c])], pos)}
    <div id="res" class="list" style="margin-top:6px">${skel(3)}</div>`;
  $$('[data-f]').forEach((b) => b.onclick = () => go(`/buscar?tab=vagas${b.dataset.v ? `&pos=${b.dataset.v}` : ''}`, true));
  $('#newpost')?.addEventListener('click', () => postForm());
  const r = await api(`/posts${pos ? `?pos=${pos}` : ''}`);
  $('#res').innerHTML = r.results.map(postItem).join('') ||
    `<div class="empty">Nenhuma vaga aberta${pos ? ` para ${pos}` : ''}.${S.me ? '' : '<br>Capitães publicam vagas depois de vincular o clube no Perfil.'}</div>`;
  bindPostItems($('#res'));
}
function postItem(p) {
  return `<div class="card">
    <div class="row"><a href="/clube/${p.clubId}" data-link>${crest(p.crest, p.clubName)}</a>
      <div class="grow"><div class="t ellipsis"><b>${esc(p.title)}</b></div>
      <div class="small mut ellipsis">${esc(p.clubName || '')}${p.division ? ` · Div. ${p.division}` : ''}</div></div></div>
    <div class="row wrap" style="margin-top:8px">${p.positions.map(posTag).join('')}
      ${p.timeFrom ? `<span class="badge">🕘 ${p.timeFrom}–${p.timeTo || '?'}</span>` : ''}
      ${p.days?.length ? `<span class="badge">${p.days.map((d) => DAYS[d]).join(' ')}</span>` : ''}
      ${p.micRequired ? '<span class="badge warn">🎙️ Mic obrigatório</span>' : ''}
      ${p.minRating ? `<span class="badge">Nota ${p.minRating}+</span>` : ''}${p.minGames ? `<span class="badge">${p.minGames}+ jogos</span>` : ''}</div>
    ${p.description ? `<p class="small" style="margin:8px 0 0;white-space:pre-line">${esc(p.description)}</p>` : ''}
    <div class="row" style="margin-top:10px"><span class="small mut">${ago(p.createdAt)}${p.applications != null ? ` · ${p.applications} candidato(s)` : ''}</span>
      ${p.applied ? '<span class="badge ok right">Candidatura enviada</span>' : `<button class="btn sm right" data-apply="${p.id}">Candidatar-me</button>`}</div></div>`;
}
function bindPostItems(root) {
  $$('[data-apply]', root).forEach((b) => b.onclick = () => {
    if (!S.me) { toast('Entre na sua conta para se candidatar.'); return go('/perfil'); }
    sheet(`<h3>Candidatar-me</h3><p class="small mut">O capitão verá sua gamertag, posições, números e seu Discord/WhatsApp do perfil.</p>
      <div class="field"><label>Mensagem (opcional)</label><textarea id="msg" maxlength="400" placeholder="Ex.: jogo de VOL há 3 temporadas, tenho mic, livre 21h–23h"></textarea></div>
      <button class="btn block" id="send">Enviar candidatura</button>`, (panel) => {
      $('#send', panel).onclick = async () => {
        await tryApi(`/posts/${b.dataset.apply}/apply`, { method: 'POST', body: { message: $('#msg', panel).value } });
        closeSheet(); toast('Candidatura enviada!');
        b.outerHTML = '<span class="badge ok right">Candidatura enviada</span>';
      };
    });
  });
}
function postForm() {
  const sel = new Set(); const days = new Set();
  sheet(`<h3>Nova vaga — ${esc(S.club?.name || '')}</h3>
    <div class="field"><label>Posições</label><div class="chips wrap" id="pp">${S.chips.map((c) => `<button class="chip" data-p="${c}">${c}</button>`).join('')}</div></div>
    <div class="field"><label>Título</label><input id="t" maxlength="90" placeholder="Procuramos VOL e ZAG"></div>
    <div class="field"><label>Dias</label><div class="days" id="dd">${DAYS.map((d, i) => `<button class="chip" data-d="${i}">${d}</button>`).join('')}</div></div>
    <div class="row"><div class="field grow"><label>Das</label><input type="time" id="tf" value="21:00"></div><div class="field grow"><label>Até</label><input type="time" id="tt" value="23:00"></div></div>
    <div class="row"><div class="field grow"><label>Nota mínima</label><input type="number" step="0.1" min="0" max="10" id="mr" placeholder="7.0"></div>
      <div class="field grow"><label>Jogos mínimos</label><input type="number" min="0" id="mg" placeholder="20"></div></div>
    <label class="row small" style="margin-bottom:12px"><input type="checkbox" id="mic" style="width:auto;min-height:0" checked> Microfone obrigatório</label>
    <div class="field"><label>Detalhes</label><textarea id="ds" maxlength="600" placeholder="Estilo de jogo, treinos, Discord do clube…"></textarea></div>
    <button class="btn block" id="pub">Publicar vaga</button>`, (panel) => {
    $$('[data-p]', panel).forEach((b) => b.onclick = () => { sel.has(b.dataset.p) ? sel.delete(b.dataset.p) : sel.add(b.dataset.p); b.classList.toggle('on'); });
    $$('[data-d]', panel).forEach((b) => b.onclick = () => { const d = +b.dataset.d; days.has(d) ? days.delete(d) : days.add(d); b.classList.toggle('on'); });
    $('#pub', panel).onclick = async () => {
      await tryApi('/posts', { method: 'POST', body: { clubId: S.club.id, positions: [...sel], title: $('#t', panel).value, days: [...days],
        timeFrom: $('#tf', panel).value, timeTo: $('#tt', panel).value, minRating: $('#mr', panel).value, minGames: $('#mg', panel).value,
        micRequired: $('#mic', panel).checked, description: $('#ds', panel).value } });
      closeSheet(); toast('Vaga publicada!'); render();
    };
  });
}

// ======================= CLUBE =======================
async function viewClub(id, q) {
  const tab = q.get('tab') || 'geral';
  const d = await api(`/clubs/${id}`);
  const c = d.club;
  const linkedMe = S.me && S.me.clubId === c.id;
  view.innerHTML = `
    <div class="club-head">${crest(c.crest, c.name, 'lg')}
      <div class="grow"><h1>${esc(c.name)}</h1>
        <div class="row wrap">${c.division ? `<span class="badge acc">Divisão ${c.division}</span>` : ''}${c.skillRating ? `<span class="badge">SR ${c.skillRating}</span>` : ''}
          <span class="badge">${c.platform === 'nx' ? 'Switch' : 'Gen 5'}</span></div>
        ${d.captain ? `<div class="small mut" style="margin-top:4px">Capitão: ${esc(d.captain.gamertag || d.captain.name || '')}</div>` : ''}</div>
      <button class="btn ghost" id="fav" aria-label="Favoritar" style="font-size:24px">${d.favorite ? '★' : '☆'}</button></div>
    <div class="sync" id="sync">${syncLine(d)}</div>
    ${d.live ? `<div class="card live"><div class="row"><span class="rec"></span><div class="grow"><b>Modo jogo ativo</b>
        <div class="small mut">${d.live.by ? `ligado por ${esc(d.live.by)} · ` : ''}checando a EA a cada 90 s até ${timeHM(d.live.until)}. Quando o jogo acabar, chega o placar e as notas no celular.</div></div>
        ${d.canLive ? '<button class="btn sec sm" id="live-off">Parar</button>' : ''}</div></div>`
      : d.canLive ? '<button class="btn block" id="live-on" style="margin:4px 0 10px">🎮 Estamos jogando agora</button>' : ''}
    <div id="presence"></div>
    ${!linkedMe ? `<button class="btn sec sm" id="mine" style="margin:4px 0 10px">Este é meu clube</button>` : ''}
    <div class="seg">${[['geral', 'Visão geral'], ['elenco', 'Elenco'], ['partidas', 'Partidas'], ['vagas', `Vagas${d.posts.length ? ` (${d.posts.length})` : ''}`]]
      .map(([k, t]) => `<button data-t="${k}" class="${k === tab ? 'on' : ''}">${t}</button>`).join('')}</div>
    <div id="tb"></div>`;
  $$('.seg button').forEach((b) => b.onclick = () => go(`/clube/${id}?tab=${b.dataset.t}`, true));
  $('#fav').onclick = async () => {
    if (!S.me) { toast('Entre para favoritar clubes.'); return go('/perfil'); }
    await tryApi(`/clubs/${id}/favorite`, { method: d.favorite ? 'DELETE' : 'POST' });
    d.favorite = !d.favorite; $('#fav').textContent = d.favorite ? '★' : '☆';
    toast(d.favorite ? 'Clube favoritado: o histórico será salvo automaticamente.' : 'Removido dos favoritos.');
    loadMe();
  };
  $('#mine')?.addEventListener('click', () => linkSheet(d));
  $('#live-on')?.addEventListener('click', async () => {
    const r = await tryApi(`/clubs/${id}/live`, { method: 'POST', body: { on: true } });
    toast(r.called ? `Modo jogo ligado · ${r.called} aparelho(s) do time avisado(s)` : 'Modo jogo ligado por 3 h');
    if (pushSupported() && Notification.permission !== 'granted') enablePush().catch((e) => toast(e.message, true));
    render();
  });
  $('#live-off')?.addEventListener('click', async () => { await tryApi(`/clubs/${id}/live`, { method: 'POST', body: { on: false } }); render(); });
  loadPresence(id);
  bindSync(id, d);
  const tb = $('#tb');
  if (tab === 'geral') {
    const g = c.games || 0;
    tb.innerHTML = `
      <div class="stats">
        <div class="stat"><b>${c.wins ?? 0}</b><span>Vitórias</span></div><div class="stat"><b>${c.ties ?? 0}</b><span>Empates</span></div>
        <div class="stat"><b>${c.losses ?? 0}</b><span>Derrotas</span></div>
        <div class="stat"><b>${c.goals ?? 0}</b><span>Gols pró</span></div><div class="stat"><b>${c.goalsAgainst ?? 0}</b><span>Gols contra</span></div>
        <div class="stat"><b>${(c.goals ?? 0) - (c.goalsAgainst ?? 0)}</b><span>Saldo</span></div>
        <div class="stat"><b>${g ? pct((c.wins / g) * 100) : '–'}</b><span>Aproveit. vitórias</span></div>
        <div class="stat"><b>${per(c.goals || 0, g)}</b><span>Gols/jogo</span></div>
        <div class="stat"><b>${c.winStreak ?? 0}</b><span>Seq. vitórias</span></div></div>
      <h2>Sequência recente</h2>${form(d.form) || '<span class="mut">–</span>'}
      <p class="small mut">${d.persisted.n} partida(s) no histórico do app${d.persisted.first ? ` desde ${new Date(d.persisted.first * 1000).toLocaleDateString('pt-BR')}` : ''}. A EA só mostra as 10 últimas de cada tipo; aqui elas ficam guardadas.</p>
      ${c.playoffs?.length ? `<h2>Conquistas de playoff</h2><p class="small">${c.playoffs.length} conquista(s) registrada(s).</p>` : ''}
      <h2>Destaques do elenco</h2>
      <div class="list">${[...d.members].filter((m) => m.games > 0).sort((a, b) => b.rating - a.rating).slice(0, 3).map((m) => memberItem(m, id)).join('') || '<div class="empty small">Sem jogos nesta temporada.</div>'}</div>
      <button class="btn sec block" id="cmpclub" style="margin-top:14px">⚖️ Comparar este clube</button>`;
    $('#cmpclub').onclick = () => { cmp.add('clubs', { id, name: c.name, crest: c.crest }); go('/comparar'); };
  } else if (tab === 'elenco') {
    const sortBy = q.get('s') || 'games';
    const ms = [...d.members].sort((a, b) => (b[sortBy] ?? 0) - (a[sortBy] ?? 0));
    tb.innerHTML = `${filterChips('s', [['games', 'Jogos'], ['rating', 'Nota'], ['goals', 'Gols'], ['assists', 'Assist.'], ['passRate', 'Passe %'], ['motm', 'MOTM']], sortBy, 'Ordenar')}
      <div class="list">${ms.map((m) => memberItem(m, id, sortBy)).join('') || '<div class="empty">Elenco ainda não sincronizado.</div>'}</div>`;
    $$('[data-f]', tb).forEach((b) => b.onclick = () => go(`/clube/${id}?tab=elenco&s=${b.dataset.v}`, true));
  } else if (tab === 'partidas') {
    const type = q.get('type') || '';
    tb.innerHTML = `${filterChips('type', [['', 'Todas'], ['leagueMatch', 'Liga'], ['playoffMatch', 'Playoffs'], ['friendlyMatch', 'Amistosos']], type)}
      <div class="list" id="ml"></div><button class="btn sec block" id="more" style="margin-top:10px" hidden>Carregar mais antigas</button>`;
    $$('[data-f]', tb).forEach((b) => b.onclick = () => go(`/clube/${id}?tab=partidas${b.dataset.v ? `&type=${b.dataset.v}` : ''}`, true));
    let before = '';
    const load = async () => {
      const r = await api(`/clubs/${id}/matches?type=${type}&before=${before}`);
      const ml = $('#ml');
      const wrap = document.createElement('div'); wrap.className = 'list';
      wrap.innerHTML = r.matches.map((m) => matchRow(m, id)).join('');
      ml.append(wrap); bindMatchRows(id, wrap);
      if (!ml.children[0].children.length) ml.innerHTML = '<div class="empty">Nenhuma partida salva ainda.</div>';
      before = r.matches.at(-1)?.playedAt || before;
      $('#more').hidden = r.matches.length < 20;
    };
    $('#more').onclick = load;
    await load();
  } else {
    tb.innerHTML = `${d.isCaptain ? '<button class="btn block" id="np" style="margin-bottom:10px">＋ Publicar vaga</button>' : ''}
      <div class="list">${d.posts.map((p) => postItem({ ...p, clubName: c.name, crest: c.crest, division: c.division, applications: null })).join('') || '<div class="empty">Sem vagas abertas.</div>'}</div>`;
    $('#np')?.addEventListener('click', () => postForm());
    bindPostItems(tb);
  }
}
async function loadPresence(clubId) {
  if (!S.status?.psn?.ok) return;
  const r = await api(`/clubs/${clubId}/presence`).catch(() => null);
  const box = $('#presence');
  if (!r?.available || !r.players.length || !box) return;
  const on = r.players.filter((p) => p.online);
  box.innerHTML = `<div class="card small"><b>Na PSN agora</b> <span class="mut">(${on.length} de ${r.players.length} verificados)</span>
    <div class="list" style="margin-top:8px">${r.players.map((p) => `<div class="row"><span class="odot ${p.online ? 'on' : ''}"></span>
      <b>${esc(p.gamertag)}</b><span class="mut ellipsis">${!p.visible ? 'presença privada' : p.online ? `Online${p.platform ? ` no ${esc(p.platform)}` : ''}${p.game ? ` · ${esc(p.game)}` : ''}` : `Offline${p.lastOnline ? ` · visto ${ago(Date.parse(p.lastOnline) / 1000)}` : ''}`}</span></div>`).join('')}</div></div>`;
}
function syncLine(d) {
  const c = d.club;
  if (d.syncing) return '<span class="spin"></span> Sincronizando com a EA…';
  const err = c.syncStatus && c.syncStatus !== 'ok' ? ` · <span style="color:var(--draw)" title="${esc(c.syncError || '')}">sincronização ${c.syncStatus === 'partial' ? 'parcial' : 'falhou'}</span>` : '';
  return `<span>Atualizado ${ago(c.lastSyncedAt)}${err}</span>
    <button class="btn ghost sm" id="resync" ${d.cooldownMs > 0 ? 'disabled' : ''}>${d.cooldownMs > 0 ? `↻ em ${Math.ceil(d.cooldownMs / 60000)} min` : '↻ Atualizar'}</button>`;
}
function bindSync(id, d) {
  if (d.syncing) {
    setTimeout(async () => { if (location.pathname === `/clube/${id}`) render(); }, 4000);
    return;
  }
  $('#resync')?.addEventListener('click', async () => {
    $('#sync').innerHTML = '<span class="spin"></span> Sincronizando com a EA…';
    try {
      const r = await api(`/clubs/${id}/sync`, { method: 'POST' });
      toast(r.newMatches ? `${r.newMatches} partida(s) nova(s) salva(s)!` : r.status === 'ok' ? 'Tudo em dia.' : 'A EA respondeu só em parte; dados salvos mantidos.');
    } catch (e) { toast(e.message, true); }
    render();
  });
}
function memberItem(m, clubId, key) {
  const extra = key && !['games', 'rating'].includes(key) ? ` · <b>${key === 'passRate' ? pct(m[key]) : m[key]}</b> ${{ goals: 'gols', assists: 'assist.', motm: 'MOTM', passRate: 'passe' }[key] || ''}` : '';
  return `<a class="item" href="/jogador/${clubId}/${enc(m.gamertag)}" data-link style="${m.active ? '' : 'opacity:.55'}">
    ${posTag(m.pos)}
    <div class="grow"><div class="t ellipsis">${esc(m.gamertag)} ${m.userId ? '<span class="badge ok">✓</span>' : ''}</div>
      <div class="small mut ellipsis">${archName(m.archetypeId) ? `<span style="color:var(--acc2)">◆ ${esc(archName(m.archetypeId))}</span> · ` : ''}${[m.proName && esc(m.proName), m.overall && `OVR ${m.overall}`, `${m.games} jogos`, `${m.goals}G ${m.assists}A`].filter(Boolean).join(' · ')}${extra}${m.active ? '' : ' · ex-membro'}</div></div>
    <div class="center"><b style="font-size:18px">${fmt1(m.rating)}</b><div class="small mut">nota</div></div></a>`;
}
function linkSheet(d) {
  if (!S.me) { toast('Crie sua conta para vincular seu perfil.'); return go('/perfil'); }
  const ms = d.members.filter((m) => m.active);
  sheet(`<h3>Qual é você no elenco de ${esc(d.club.name)}?</h3>
    <p class="small mut">${d.captain ? 'O capitão do clube precisa aprovar o vínculo para ele ficar verificado.' : 'Ninguém reivindicou este clube ainda: você vira o capitão no app (pode passar a faixa depois).'}</p>
    <div class="list">${ms.map((m) => `<button class="item" data-tag="${esc(m.gamertag)}" style="text-align:left;width:100%">${posTag(m.pos)}<div class="grow"><div class="t">${esc(m.gamertag)}</div><div class="small mut">${esc(m.proName || '')} · ${m.games} jogos</div></div></button>`).join('')}</div>
    <p class="small mut">Não está na lista? Jogue uma partida pelo clube e toque em ↻ Atualizar.</p>`, (panel) => {
    $$('[data-tag]', panel).forEach((b) => b.onclick = async () => {
      const r = await tryApi('/me/link', { method: 'POST', body: { clubId: d.club.id, gamertag: b.dataset.tag } });
      closeSheet();
      toast(r.captain ? 'Pronto! Você é o capitão do clube no app.' : 'Pedido enviado ao capitão.');
      await loadMe(); render();
    });
  });
}

// ======================= JOGADOR =======================
async function viewPlayer(clubId, tag) {
  const d = await api(`/players/${clubId}/${enc(tag)}`);
  const p = d.player, u = d.user;
  view.innerHTML = `
    <div class="row" style="margin-bottom:10px"><a href="/clube/${clubId}" data-link class="row small mut">${crest(d.club.crest, d.club.name, 'sm')} ${esc(d.club.name)} ›</a></div>
    <div class="card" style="background:linear-gradient(160deg,#1b3a30,#131f1c)">
      <div class="row">${posTag(p.pos)}<div class="grow"><h1 style="margin:0">${esc(p.gamertag)}</h1>
        <div class="small mut">${esc(p.proName || '')}${p.overall ? ` · OVR ${p.overall}` : ''}${u ? ' · <span class="badge ok">vinculado</span>' : ''} ${psnBadge(u)}</div></div>
        ${u?.psnAvatar ? `<img src="${esc(u.psnAvatar)}" alt="" class="avatar">` : ''}
        <div class="center"><b style="font-size:30px;color:var(--acc)">${fmt1(p.rating)}</b><div class="small mut">nota média</div></div></div>
      ${u ? `<div class="small" style="margin-top:8px"><span class="pill-status ${u.marketStatus}">● ${STATUS[u.marketStatus]}</span>
        ${u.positions.length ? ` · ${u.positions.join(' / ')}` : ''}${u.availFrom ? ` · ${u.availDays.map((x) => DAYS[x]).join(' ')} ${u.availFrom}–${u.availTo}` : ''}${u.hasMic ? ' · 🎙️' : ''}</div>` : ''}
    </div>
    <div class="stats">
      <div class="stat"><b>${p.games}</b><span>Jogos</span></div><div class="stat"><b>${p.goals}</b><span>Gols</span></div><div class="stat"><b>${p.assists}</b><span>Assist.</span></div>
      <div class="stat"><b>${pct(p.passRate)}</b><span>Acerto passe</span></div><div class="stat"><b>${pct(p.tackleRate)}</b><span>Acerto desarme</span></div>
      <div class="stat"><b>${p.motm}</b><span>Craque (MOTM)</span></div>
      <div class="stat"><b>${per(p.goals + p.assists, p.games)}</b><span>Part. gol/jogo</span></div><div class="stat"><b>${pct(p.winRate)}</b><span>Vitórias</span></div>
      <div class="stat"><b>${p.redCards}</b><span>Vermelhos</span></div></div>
    ${buildHtml(u, p)}
    <h2>Perfil de jogo <span class="small mut">(normalizado p/ ${{ ATT: 'atacantes', MID: 'meio-campistas', DEF: 'defensores', GK: 'goleiros' }[p.group]})</span></h2>
    ${radarSvg([{ axes: p.radar, color: '#b8f53d' }])}
    <div class="row" style="margin-top:12px">
      <button class="btn grow" id="card">🪪 Gerar card</button>
      <button class="btn sec grow" id="cmpb">⚖️ Comparar</button></div>
    ${d.canInvite ? '<button class="btn sec block" id="inv" style="margin-top:8px">✉️ Convidar para meu clube</button>' : ''}
    ${d.persisted ? `<h2>No histórico do app</h2><p class="small mut">${d.persisted.matches} partida(s) salvas · nota ${fmt1(d.persisted.rating)} · passe ${pct(d.persisted.passAcc)} · desarme ${pct(d.persisted.tackleAcc)}${d.persisted.saves ? ` · ${d.persisted.saves} defesas` : ''}</p>` : ''}
    ${d.recent.length ? `<div class="card scroll-x"><table><tr><th>Data</th><th>Adversário</th><th></th><th class="n">Nota</th><th class="n">G</th><th class="n">A</th></tr>
      ${d.recent.map((r) => `<tr><td class="small mut">${dateStr(r.playedAt).slice(0, 5)}</td><td class="ellipsis" style="max-width:130px">${esc(r.opponent)} <span class="mut small">${{ playoffMatch: 'PO', friendlyMatch: 'AM' }[r.type] || ''}</span></td>
        <td><b class="res ${r.result}">${r.gf}–${r.ga}</b></td><td class="n"><b>${fmt1(r.rating)}</b>${r.mom ? '⭐' : ''}</td><td class="n">${r.goals}</td><td class="n">${r.assists}</td></tr>`).join('')}</table></div>` : ''}
    ${p.career ? `<h2>Carreira no clube</h2><p class="small mut">${p.career.games} jogos · ${p.career.goals} gols · ${p.career.assists} assist. · ${p.career.motm} MOTM · nota ${fmt1(p.career.rating)}</p>` : ''}
    ${d.otherClubs.length ? `<h2>Outros clubes</h2><div class="list">${d.otherClubs.map((o) => `<a class="item" href="/jogador/${o.id}/${enc(p.gamertag)}" data-link>${crest(o.crest, o.name, 'sm')}<div class="grow ellipsis">${esc(o.name)}</div><span class="small mut">${o.games}j · ${fmt1(o.rating)}</span></a>`).join('')}</div>` : ''}`;
  $('#card').onclick = async () => shareCanvas(await playerCard({ ...p, club: d.club, user: u, archName: archName(p.archetypeId ?? u?.archetypeId), attrKeys: CAT().attrs }), `${p.gamertag}.png`, 'player_card');
  $('#cmpb').onclick = () => { cmp.add('players', { clubId, gamertag: p.gamertag, clubName: d.club.name, crest: d.club.crest, pos: p.pos }); toast('Adicionado ao comparador'); go('/comparar'); };
  $('#inv')?.addEventListener('click', () => inviteSheet({ toUserId: u?.id, toGamertag: p.gamertag }));
}
function inviteSheet(target) {
  sheet(`<h3>Convidar ${esc(target.toGamertag)}</h3>
    <p class="small mut">${target.toUserId ? 'O jogador recebe o convite no Perfil, com seu Discord/WhatsApp.' : 'Esse jogador ainda não tem conta: o convite fica guardado e aparece quando ele vincular a gamertag.'}</p>
    <div class="field"><label>Mensagem</label><textarea id="m" maxlength="400" placeholder="Bora fazer um teste hoje às 21h?"></textarea></div>
    <button class="btn block" id="s">Enviar convite</button>`, (panel) => {
    $('#s', panel).onclick = async () => {
      await tryApi('/invites', { method: 'POST', body: { ...target, message: $('#m', panel).value } });
      closeSheet(); toast('Convite enviado!');
    };
  });
}

async function viewUser(id) {
  const d = await api(`/users/${id}`);
  const u = d.user;
  view.innerHTML = `<div class="card"><div class="row">${u.psnAvatar ? `<img src="${esc(u.psnAvatar)}" alt="" class="avatar">` : posTag(u.positions[0])}<div class="grow"><h1 style="margin:0">${esc(u.gamertag || u.name)} ${psnBadge(u)}</h1>
      <div class="small mut">${esc(CAT().consoles[u.console] || PLAT[u.platform] || '')}${u.name && u.name !== u.gamertag ? ` · ${esc(u.name)}` : ''}${u.region ? ` · ${esc(u.region)}` : ''}</div></div></div>
    <p class="small"><span class="pill-status ${u.marketStatus}">● ${STATUS[u.marketStatus]}</span>${u.positions.length ? ` · ${u.positions.join(' / ')}` : ''}${u.hasMic ? ' · 🎙️ tem mic' : ''}</p>
    ${u.availFrom ? `<p class="small">🕘 ${u.availDays.map((x) => DAYS[x]).join(' ')} ${u.availFrom}–${u.availTo}</p>` : ''}
    ${u.bio ? `<p class="small" style="white-space:pre-line">${esc(u.bio)}</p>` : ''}</div>
    ${buildHtml(u, null)}
    ${d.club ? `<a class="item" href="/clube/${d.club.id}" data-link>${crest(d.club.crest, d.club.name)}<div class="grow">${esc(d.club.name)}<div class="small mut">${u.linkStatus === 'verified' ? 'vinculado' : 'vínculo pendente'}</div></div></a>` :
      '<p class="small mut">Agente livre, sem clube vinculado: os números aparecem depois que ele vincular uma gamertag do elenco.</p>'}
    ${d.canInvite ? '<button class="btn block" id="inv" style="margin-top:12px">✉️ Convidar para meu clube</button>' : ''}`;
  $('#inv')?.addEventListener('click', () => inviteSheet({ toUserId: u.id, toGamertag: u.gamertag }));
}

// ======================= RADAR =======================
function radarSvg(series, size = 260) {
  const keys = Object.keys(series[0].axes);
  const c = size / 2, R = size / 2 - 50;
  const pt = (i, v) => { const a = -Math.PI / 2 + (i * 2 * Math.PI) / keys.length; return [c + Math.cos(a) * R * v / 100, c + Math.sin(a) * R * v / 100]; };
  const ring = (v) => keys.map((_, i) => pt(i, v).join(',')).join(' ');
  return `<svg class="radar" viewBox="0 0 ${size} ${size}" role="img" aria-label="Radar de atributos">
    ${[25, 50, 75, 100].map((v) => `<polygon points="${ring(v)}" fill="none" stroke="#24362f"/>`).join('')}
    ${keys.map((k, i) => { const [x, y] = pt(i, 100); const [lx, ly] = pt(i, 122); return `<line x1="${c}" y1="${c}" x2="${x}" y2="${y}" stroke="#24362f"/>
      <text x="${lx}" y="${ly}" fill="#8fa69c" font-size="12" text-anchor="middle" dominant-baseline="middle">${k}</text>`; }).join('')}
    ${series.map((s) => `<polygon points="${keys.map((k, i) => pt(i, s.axes[k]).join(',')).join(' ')}" fill="${s.color}33" stroke="${s.color}" stroke-width="2"/>
      ${keys.map((k, i) => { const [x, y] = pt(i, s.axes[k]); return `<circle cx="${x}" cy="${y}" r="3" fill="${s.color}"/>`; }).join('')}`).join('')}
    ${series.length === 1 ? keys.map((k, i) => { const [x, y] = pt(i, Math.max(s0(series, k), 18) - 10); return `<text x="${x}" y="${y}" fill="#e9f2ee" font-size="11" font-weight="700" text-anchor="middle">${series[0].axes[k]}</text>`; }).join('') : ''}
  </svg>`;
}
const s0 = (series, k) => series[0].axes[k];

// ======================= COMPARAR =======================
async function viewCompare() {
  const c = cmp.get();
  view.innerHTML = `
    <h1>Comparar</h1>
    <div class="seg"><button data-m="players" class="${c.mode === 'players' ? 'on' : ''}">Jogadores</button><button data-m="clubs" class="${c.mode === 'clubs' ? 'on' : ''}">Clubes</button></div>
    <div class="cmp-slots">${['a', 'b'].map((k) => slotHtml(c, k)).join('')}</div>
    <div id="cmpres"></div>`;
  $$('[data-m]').forEach((b) => b.onclick = () => { cmp.set({ mode: b.dataset.m, a: null, b: null }); render(); });
  $$('[data-slot]').forEach((el) => el.onclick = (e) => {
    if (e.target.closest('[data-clear]')) { const v = cmp.get(); v[el.dataset.slot] = null; cmp.set(v); return render(); }
    pickSheet(c.mode, el.dataset.slot);
  });
  if (!c.a || !c.b) {
    $('#cmpres').innerHTML = `<p class="empty small">Escolha ${c.a || c.b ? 'mais um' : 'dois'} ${c.mode === 'players' ? 'jogadores' : 'clubes'} para colocar frente a frente.<br>Dica: o botão ⚖️ nos perfis já preenche o comparador.</p>`;
    return;
  }
  if (c.mode === 'players') {
    const [A, B] = await Promise.all([c.a, c.b].map((s) => api(`/players/${s.clubId}/${enc(s.gamertag)}`)));
    const a = A.player, b = B.player;
    const rows = [['Nota média', a.rating, b.rating, fmt1], ['Jogos', a.games, b.games], ['Gols', a.goals, b.goals], ['Assistências', a.assists, b.assists],
      ['Part. gol/jogo', +per(a.goals + a.assists, a.games), +per(b.goals + b.assists, b.games), (v) => v.toFixed(2)],
      ['Acerto de passe', a.passRate, b.passRate, pct], ['Passes/jogo', +per(a.passesMade, a.games), +per(b.passesMade, b.games), (v) => v.toFixed(1)],
      ['Desarmes/jogo', +per(a.tacklesMade, a.games), +per(b.tacklesMade, b.games), (v) => v.toFixed(2)], ['Acerto desarme', a.tackleRate, b.tackleRate, pct],
      ['MOTM', a.motm, b.motm], ['% vitórias', a.winRate, b.winRate, pct], ['Vermelhos', a.redCards, b.redCards, String, true]];
    $('#cmpres').innerHTML = `${radarSvg([{ axes: a.radar, color: '#b8f53d' }, { axes: b.radar, color: '#60a5fa' }])}
      <div class="card" style="margin-top:12px">${cmpRows(rows)}</div>
      <button class="btn block" id="share">📤 Gerar imagem da comparação</button>
      <p class="small mut center">Radar normalizado pela posição de cada jogador (${a.pos || '?'} × ${b.pos || '?'}).</p>`;
    $('#share').onclick = async () => shareCanvas(await compareCard({ kind: 'players', a: { ...a, club: A.club }, b: { ...b, club: B.club }, rows }), 'comparacao.png', 'compare_card');
  } else {
    const [A, B] = await Promise.all([c.a, c.b].map((s) => api(`/clubs/${s.id}`)));
    const a = A.club, b = B.club;
    const wr = (x) => (x.games ? (x.wins / x.games) * 100 : 0);
    const rows = [['Divisão', a.division ?? 99, b.division ?? 99, (v) => (v === 99 ? '–' : v), true], ['Skill Rating', a.skillRating ?? 0, b.skillRating ?? 0],
      ['Jogos', a.games ?? 0, b.games ?? 0], ['% vitórias', wr(a), wr(b), pct], ['Gols/jogo', +per(a.goals, a.games), +per(b.goals, b.games), (v) => v.toFixed(2)],
      ['Sofridos/jogo', +per(a.goalsAgainst, a.games), +per(b.goalsAgainst, b.games), (v) => v.toFixed(2), true],
      ['Saldo', (a.goals ?? 0) - (a.goalsAgainst ?? 0), (b.goals ?? 0) - (b.goalsAgainst ?? 0)], ['Promoções', a.promotions ?? 0, b.promotions ?? 0]];
    $('#cmpres').innerHTML = `<div class="row" style="justify-content:space-between;margin-bottom:6px">${form(A.form.slice(0, 5))}${form(B.form.slice(0, 5))}</div>
      <div class="card">${cmpRows(rows)}</div>
      <button class="btn block" id="share">📤 Gerar imagem da comparação</button>`;
    $('#share').onclick = async () => shareCanvas(await compareCard({ kind: 'clubs', a, b, rows }), 'comparacao.png', 'compare_card');
  }
}
function cmpRows(rows) {
  return rows.map(([k, x, y, f = String, lowerBetter]) => {
    const bx = lowerBetter ? x < y : x > y, by = lowerBetter ? y < x : y > x;
    return `<div class="cmp-row"><span class="l ${bx ? 'best' : ''}">${f(x)}</span><span class="k">${k}</span><span class="r ${by ? 'bestb' : ''}">${f(y)}</span></div>`;
  }).join('');
}
function slotHtml(c, k) {
  const s = c[k];
  if (!s) return `<div class="slot" data-slot="${k}"><span style="font-size:28px">＋</span><span class="small mut">${c.mode === 'players' ? 'Escolher jogador' : 'Escolher clube'}</span></div>`;
  return `<div class="slot ${k}" data-slot="${k}">${crest(s.crest, s.clubName || s.name)}<b class="ellipsis" style="max-width:100%">${esc(s.gamertag || s.name)}</b>
    <span class="small mut ellipsis" style="max-width:100%">${esc(s.clubName || '')} ${s.pos ? posTag(s.pos) : ''}</span><button class="btn ghost sm" data-clear>trocar</button></div>`;
}
function pickSheet(mode, slot) {
  sheet(`<h3>${mode === 'players' ? 'Escolher jogador' : 'Escolher clube'}</h3>
    <form class="search" id="pf">${searchIcon}<input name="q" placeholder="${mode === 'players' ? 'Gamertag' : 'Nome do clube'}" autocomplete="off" enterkeyhint="search"></form>
    <p class="small mut">${mode === 'players' ? 'Procura em jogadores de clubes já abertos no app.' : ''}</p><div class="list" id="pr"></div>`, (panel) => {
    const inp = $('input', panel); inp.focus();
    const pick = (ref) => { const v = cmp.get(); v[slot] = ref; cmp.set(v); closeSheet(); render(); };
    const search = async () => {
      const q = inp.value.trim();
      if (q.length < 2) return;
      $('#pr', panel).innerHTML = '<span class="spin"></span>';
      if (mode === 'players') {
        const r = await api(`/players/search?q=${enc(q)}`);
        const list = r.results.filter((p) => p.kind === 'member');
        $('#pr', panel).innerHTML = list.map((p, i) => `<button class="item" data-i="${i}" style="width:100%;text-align:left">${crest(p.crest, p.clubName, 'sm')}
          <div class="grow"><div class="t">${esc(p.gamertag)}</div><div class="small mut">${esc(p.clubName)} · ${p.games}j · ${fmt1(p.rating)}</div></div>${posTag(p.pos)}</button>`).join('') || '<div class="empty small">Nada encontrado. Abra o clube do jogador primeiro na aba Buscar.</div>';
        $$('[data-i]', panel).forEach((b) => b.onclick = () => { const p = list[b.dataset.i]; pick({ clubId: p.clubId, gamertag: p.gamertag, clubName: p.clubName, crest: p.crest, pos: p.pos }); });
      } else {
        const r = await api(`/clubs/search?q=${enc(q)}`).catch((e) => ({ results: [], warning: e.message }));
        $('#pr', panel).innerHTML = r.results.map((c, i) => `<button class="item" data-i="${i}" style="width:100%;text-align:left">${crest(c.crest, c.name, 'sm')}
          <div class="grow"><div class="t">${esc(c.name)}</div><div class="small mut">${c.division ? `Div. ${c.division} · ` : ''}${c.games ?? 0} jogos</div></div></button>`).join('') || `<div class="empty small">${esc(r.warning || 'Nada encontrado.')}</div>`;
        $$('[data-i]', panel).forEach((b) => b.onclick = async () => {
          const c = r.results[b.dataset.i];
          b.innerHTML = '<span class="spin"></span> abrindo…';
          const id = c.id || (await tryApi('/clubs/open', { method: 'POST', body: { eaClubId: c.eaClubId, platform: c.platform, division: c.division } })).id;
          pick({ id, name: c.name, crest: c.crest });
        });
      }
    };
    $('#pf', panel).onsubmit = (e) => { e.preventDefault(); search(); };
    if (mode === 'players') { let t; inp.oninput = () => { clearTimeout(t); t = setTimeout(search, 300); }; }
  });
}

// ======================= PERFIL =======================
async function viewProfile() {
  if (!S.me) return authView();
  const u = S.me;
  const inbox = await api('/me/inbox').catch(() => null);
  const days = new Set(u.availDays);
  view.innerHTML = `
    <h1>Perfil</h1>
    ${S.club ? `<div class="card"><div class="row">${crest(S.club.crest, S.club.name)}<div class="grow"><b>${esc(u.gamertag)}</b>
        <div class="small mut">${esc(S.club.name)} · ${u.linkStatus === 'verified' ? (u.isCaptain ? '<span class="badge acc">capitão</span>' : '<span class="badge ok">verificado</span>') : '<span class="badge warn">aguardando capitão</span>'}</div></div>
        <a class="btn sec sm" href="/jogador/${S.club.id}/${enc(u.gamertag)}" data-link>Meu card</a></div>
        <button class="btn ghost sm" id="unlink" style="margin-top:6px">Desvincular clube</button></div>`
      : `<div class="card"><b>Vincule sua gamertag</b><p class="small mut">Busque seu clube e toque em “Este é meu clube” para puxar seus números.</p><a class="btn sm" href="/buscar" data-link>Buscar meu clube</a></div>`}
    ${inbox ? inboxHtml(inbox) : ''}
    <h2>Notificações</h2>
    <div class="card" id="notif"><span class="spin"></span></div>
    ${S.status?.psn?.configured || u.psnVerified ? `<h2>PSN</h2><div class="card" id="psn">${u.psnVerified
      ? `<div class="row">${u.psnAvatar ? `<img src="${esc(u.psnAvatar)}" class="avatar" alt="">` : ''}<div class="grow"><b>${esc(u.gamertag)}</b> ${psnBadge(u)}<div class="small mut">PSN ID verificada: seu vínculo com o clube é aprovado na hora e o elenco vê quando você está online.</div></div></div>`
      : `<b>Verifique sua PSN ID</b><p class="small mut">Prova que a PSN <b>${esc(u.gamertag || '(preencha abaixo)')}</b> é sua: selo PS ✓, avatar oficial, vínculo com o clube aprovado na hora e status online para o elenco.</p>
         <div id="psn-step">${u.psnCode ? psnStep(u.psnCode) : '<button class="btn sm" id="psn-start">Gerar código</button>'}</div>`}</div>` : ''}
    <h2 class="row">Meu jogador ${u.profileComplete ? '<span class="done">Perfil completo ✓</span>' : '<span class="small mut">complete para aparecer melhor nas buscas</span>'}</h2>
    <form id="pf" class="card">
      <div class="g g2">
        <div class="field"><label>PSN ID / Gamertag *</label><input name="gamertag" value="${esc(u.gamertag || '')}" maxlength="40" required></div>
        <div class="field"><label>Nome / apelido do jogador</label><input name="name" value="${esc(u.name || '')}" maxlength="60"></div></div>
      <div class="g g3" style="margin-top:10px">
        <div class="field"><label>Posição principal</label><select name="pos1">${posOpts(u.positions[0], false)}</select></div>
        <div class="field"><label>Posição secundária</label><select name="pos2">${posOpts(u.positions[1], true)}</select></div>
        <div class="field"><label>Plataforma</label><select name="console">${Object.entries(CAT().consoles).map(([k, v]) => `<option value="${k}" ${(u.console || (u.platform === 'nx' ? 'SWITCH' : 'PS5')) === k ? 'selected' : ''}>${v}</option>`).join('')}</select></div></div>
      <div class="g g4" style="margin-top:10px">
        <div class="field"><label>Build (ex.: Finalizador, Armador)</label><input name="buildName" id="buildName" value="${esc(u.buildName || '')}" maxlength="40"></div>
        <div class="field"><label>OVR</label><input name="ovr" type="number" inputmode="numeric" min="40" max="99" value="${u.ovr ?? ''}"></div>
        <div class="field"><label>Altura (cm)</label><input name="heightCm" type="number" inputmode="numeric" min="150" max="210" value="${u.heightCm ?? ''}"></div>
        <div class="field"><label>Peso (kg)</label><input name="weightKg" type="number" inputmode="numeric" min="45" max="120" value="${u.weightKg ?? ''}"></div></div>
      <div class="chips wrap" style="margin-top:8px">${CAT().buildPresets.map((b) => `<button type="button" class="chip ${u.buildName === b ? 'on' : ''}" data-build="${esc(b)}">${esc(b)}</button>`).join('')}</div>
      <div class="field" style="margin-top:6px"><label>Arquétipo</label><select name="archetypeId"><option value="">—</option>${Object.entries(CAT().archetypes).map(([k, a]) => `<option value="${k}" ${String(u.archetypeId) === k ? 'selected' : ''}>${esc(a.pt)} (${esc(a.en)})</option>`).join('')}</select>
        <span class="small mut">Se você estiver vinculado a um clube, o arquétipo usado nas partidas vem direto da EA e tem prioridade.</span></div>
      <div class="sec-title">Atributos principais</div>
      <div class="g g6">${CAT().attrs.map(([k]) => `<label class="attr-in"><input type="number" inputmode="numeric" min="1" max="99" name="attr_${k}" value="${u.attrs?.[k] ?? ''}"><span>${k}</span></label>`).join('')}</div>
      <div class="sec-title">PlayStyles <span class="small">(toque 1× = tem · 2× = PlayStyle+ · 3× = remove; até 12)</span></div>
      <div id="ps">${Object.entries(CAT().playstyles).map(([g, list]) => `<div class="small mut" style="margin:6px 0 4px">${g}</div><div class="chips wrap">${list.map((n) => {
        const st = u.playstyles.includes(n + '+') ? 'plus' : u.playstyles.includes(n) ? 'on' : '';
        return `<button type="button" class="chip ${st}" data-ps="${esc(n)}">${esc(n)}${st === 'plus' ? '+' : ''}</button>`; }).join('')}</div>`).join('')}</div>
      <div class="g g2" style="margin-top:14px">
        <div class="field"><label>Horários</label><div class="row"><input type="time" name="availFrom" value="${esc(u.availFrom || '')}" aria-label="Das"><span class="mut">às</span><input type="time" name="availTo" value="${esc(u.availTo || '')}" aria-label="Até"></div></div>
        <div class="field"><label>Fuso / região (ex.: Brasil)</label><input name="region" value="${esc(u.region || '')}" maxlength="60"></div></div>
      <div class="field" style="margin-top:10px"><label>Dias em que joga</label><div class="days" id="dd">${DAYS.map((d, i) => `<button type="button" class="chip ${days.has(i) ? 'on' : ''}" data-d="${i}">${d}</button>`).join('')}</div></div>
      <div class="g g2">
        <div class="field"><label>Discord (usuário)</label><input name="discord" value="${esc(u.discord || '')}" maxlength="60"></div>
        <div class="field"><label>WhatsApp (com DDD)</label><input name="whatsapp" value="${esc(u.whatsapp || '')}" inputmode="tel" maxlength="30"></div></div>
      <p class="small mut">Seus contatos só aparecem para quem recebe sua candidatura ou te convida.</p>
      <div class="field"><label>Status no mercado</label><select name="marketStatus">${Object.entries(STATUS).map(([k, v]) => `<option value="${k}" ${u.marketStatus === k ? 'selected' : ''}>${v}</option>`).join('')}</select></div>
      <div class="field"><label>Sobre mim</label><textarea name="bio" maxlength="400">${esc(u.bio || '')}</textarea></div>
      <label class="row small" style="margin-bottom:14px"><input type="checkbox" name="hasMic" style="width:auto;min-height:0" ${u.hasMic ? 'checked' : ''}> Tenho microfone</label>
      <button class="btn block">Salvar perfil</button>
    </form>
    ${u.isAdmin ? `<h2>Métricas (admin)</h2><div id="kpis" class="kpis">${skel(2)}</div>
      <h2>Integração PSN (admin)</h2><div class="card small" id="psnadm"><span class="spin"></span></div>` : ''}
    <button class="btn sec block" id="logout" style="margin-top:18px">Sair</button>
    ${legal}`;
  $$('[data-build]').forEach((b) => b.onclick = () => {
    $('#buildName').value = b.dataset.build;
    $$('[data-build]').forEach((x) => x.classList.toggle('on', x === b));
  });
  $$('[data-ps]').forEach((b) => b.onclick = () => {
    const n = b.dataset.ps;
    if (!b.classList.contains('on') && !b.classList.contains('plus')) {
      if ($$('#ps .chip.on, #ps .chip.plus').length >= 12) return toast('Máximo de 12 PlayStyles.');
      b.classList.add('on');
    } else if (b.classList.contains('on')) { b.classList.replace('on', 'plus'); b.textContent = n + '+'; }
    else { b.classList.remove('plus'); b.textContent = n; }
  });
  $$('#dd [data-d]').forEach((b) => b.onclick = () => { const d = +b.dataset.d; days.has(d) ? days.delete(d) : days.add(d); b.classList.toggle('on'); });
  $('#pf').onsubmit = async (e) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.target));
    const attrs = {};
    for (const [k] of CAT().attrs) if (f[`attr_${k}`]) attrs[k] = +f[`attr_${k}`];
    const playstyles = $$('#ps .chip.on, #ps .chip.plus').map((b) => b.dataset.ps + (b.classList.contains('plus') ? '+' : ''));
    const positions = [f.pos1, f.pos2].filter((p, i, a) => p && a.indexOf(p) === i);
    await tryApi('/me/profile', { method: 'PUT', body: { ...f, hasMic: !!f.hasMic, positions, attrs, playstyles, availDays: [...days].sort() } });
    toast('Perfil salvo!'); await loadMe(); render();
  };
  $('#logout').onclick = async () => { await api('/auth/logout', { method: 'POST' }); await loadMe(); go('/'); };
  $('#unlink')?.addEventListener('click', async () => {
    if (!confirm('Desvincular sua gamertag do clube?' + (u.isCaptain ? ' Você deixará de ser o capitão.' : ''))) return;
    await tryApi('/me/link', { method: 'DELETE' }); await loadMe(); render();
  });
  bindInbox(inbox);
  bindNotif(u);
  bindPsn();
  if (u.isAdmin) {
    const k = await api('/admin/kpis').catch(() => null);
    if (k) $('#kpis').innerHTML = [
      ['Clubes salvos', k.clubsSaved], ['Clubes favoritados', k.clubsFavorited], ['Partidas no histórico', k.matchesStored], ['Usuários', k.users],
      ['Ativação (perfil completo)', pct(k.activation * 100)], ['WAU', k.wau], ['Cards na semana', k.sharesWeek], ['Viralidade (WAU que compartilhou)', pct(k.viralRate * 100)],
      ['Conexões em 30 dias', k.connectionsMonth], ['Retenção D30', k.retentionD30 == null ? '–' : pct(k.retentionD30 * 100)],
      ['Chamadas à EA (desde o boot)', k.ea.requests], ['Último erro EA', k.ea.lastError || '—'], ['Aparelhos com push', k.pushDevices], ['Clubes em modo jogo', k.liveClubs],
      ['Elencos descobertos', k.crawler.discoveredClubs], ['Jogadores indexados', k.crawler.playersIndexed]].map(([t, v]) => `<div class="stat"><b style="font-size:16px">${esc(v)}</b><span>${t}</span></div>`).join('');
    const ps = k.psn;
    $('#psnadm').innerHTML = `<p>Status: ${ps.ok ? '<b style="color:var(--win)">conectado</b>' : ps.configured ? '<b style="color:var(--draw)">com erro</b>' : '<b>não configurado</b>'}
      ${ps.refreshExpiresAt ? ` · token vale até ${new Date(ps.refreshExpiresAt).toLocaleDateString('pt-BR')}` : ''}${ps.lastError ? `<br><span class="mut">Último erro: ${esc(ps.lastError)}</span>` : ''}</p>
      <ol class="mut" style="padding-left:18px;margin:6px 0"><li>Entre na conta PSN robô em <b>playstation.com</b> (no navegador).</li>
      <li>Na mesma aba, abra <b>ca.account.sony.com/api/v1/ssocookie</b> e copie o valor de <b>npsso</b>.</li><li>Cole aqui. Vale ~2 meses; o app renova sozinho até lá.</li></ol>
      <div class="row"><input id="npsso" placeholder="npsso (64 caracteres)" autocomplete="off"><button class="btn sm" id="npsso-save">Salvar</button></div>
      <p class="mut">Use uma conta secundária: a integração não é oficial da Sony. Para o status online aparecer, os jogadores precisam ser amigos dessa conta ou ter presença pública.</p>`;
    $('#npsso-save').onclick = async () => { await tryApi('/admin/psn', { method: 'POST', body: { npsso: $('#npsso').value } }); toast('PSN conectada!'); await loadStatus(); render(); };
  }
  refreshInboxDot();
}
function psnStep(code) {
  return `<ol class="small" style="padding-left:18px;margin:6px 0">
    <li>No PS5 ou no app PlayStation: Perfil → Editar perfil → <b>Sobre mim</b>.</li>
    <li>Cole o código <b class="code">${esc(code)}</b> em qualquer parte do texto e salve.</li>
    <li>Volte aqui e toque em Conferir. Depois pode apagar o código da PSN.</li></ol>
    <div class="row"><button class="btn sec sm" id="psn-copy">Copiar código</button><button class="btn sm" id="psn-check">Conferir</button></div>`;
}
function bindPsn() {
  const wire = () => {
    $('#psn-copy')?.addEventListener('click', () => { navigator.clipboard?.writeText($('.code').textContent); toast('Código copiado'); });
    $('#psn-check')?.addEventListener('click', async (e) => {
      e.target.disabled = true;
      try { const r = await tryApi('/me/psn/check', { method: 'POST' }); toast(`PSN ${r.onlineId} verificada!`); await loadMe(); render(); }
      finally { e.target.disabled = false; }
    });
  };
  $('#psn-start')?.addEventListener('click', async () => {
    const r = await tryApi('/me/psn/start', { method: 'POST' });
    $('#psn-step').innerHTML = psnStep(r.code); wire();
  });
  wire();
}
async function bindNotif(u) {
  const box = $('#notif');
  const sub = await currentSub().catch(() => null);
  const on = !!sub && Notification.permission === 'granted';
  box.innerHTML = `
    <div class="row"><div class="grow"><b>Neste aparelho</b><div class="small mut">${on ? 'Ativadas ✓' : !pushSupported() && isIOS() && !isStandalone() ? 'No iPhone: Compartilhar → “Adicionar à Tela de Início” e abra o app por lá.' : 'Desativadas'}</div></div>
      ${pushSupported() ? `<button class="btn ${on ? 'sec' : ''} sm" id="push-tg">${on ? 'Desativar' : 'Ativar'}</button>` : ''}</div>
    <label class="row small" style="margin-top:10px"><input type="checkbox" id="nm" style="width:auto;min-height:0" ${u.notifyMatches ? 'checked' : ''}>
      Placar e notas quando terminar um jogo do meu clube ou de um clube favorito</label>
    ${on ? '<button class="btn ghost sm" id="push-test" style="margin-top:6px">Enviar teste</button>' : ''}`;
  $('#push-tg')?.addEventListener('click', async () => {
    try { on ? await disablePush() : await enablePush(); toast(on ? 'Notificações desativadas' : 'Notificações ativadas!'); } catch (e) { toast(e.message, true); }
    bindNotif(u);
  });
  $('#nm').onchange = (e) => api('/me/notify', { method: 'POST', body: { on: e.target.checked } }).then(() => toast('Preferência salva'));
  $('#push-test')?.addEventListener('click', () => tryApi('/push/test', { method: 'POST' }).then(() => toast('Teste enviado')));
}
const contactLinks = (c) => !c ? '' : `<div class="contact">${c.gamertag ? `<a>🎮 ${esc(c.gamertag)}</a>` : ''}
  ${c.discord ? `<a href="#" data-copy="${esc(c.discord)}">💬 Discord: ${esc(c.discord)}</a>` : ''}
  ${c.whatsapp ? `<a href="https://wa.me/${esc(c.whatsapp.replace(/\D/g, ''))}" target="_blank" rel="noopener">📱 WhatsApp</a>` : ''}</div>`;
const stBadge = (s) => ({ pending: '<span class="badge warn">pendente</span>', accepted: '<span class="badge ok">aceito</span>', rejected: '<span class="badge">recusado</span>', declined: '<span class="badge">recusado</span>' }[s] || '');
function inboxHtml(b) {
  let h = '';
  if (b.captain) {
    if (b.links.length) h += `<h2>Pedidos de vínculo</h2>${b.links.map((l) => `<div class="card row"><div class="grow"><b>${esc(l.gamertag)}</b><div class="small mut">${esc(l.name || '')} · ${ago(l.created_at)}</div></div>
      <button class="btn sm" data-link-ok="${l.id}">Aprovar</button><button class="btn sec sm" data-link-no="${l.id}">Recusar</button></div>`).join('')}`;
    h += `<h2>Candidaturas recebidas</h2>${b.received.map((a) => `<div class="card"><div class="row"><div class="grow"><b>${esc(a.contact.gamertag)}</b> ${a.positions.map(posTag).join(' ')}
        <div class="small mut">${esc(a.postTitle)} · ${ago(a.createdAt)}</div></div>${stBadge(a.status)}</div>
        ${a.message ? `<p class="small" style="margin:8px 0 0">“${esc(a.message)}”</p>` : ''}${contactLinks(a.contact)}
        <div class="row" style="margin-top:8px">${a.playerClubId ? `<a class="btn sec sm" href="/jogador/${a.playerClubId}/${enc(a.contact.gamertag)}" data-link>Ver números</a>` : `<a class="btn sec sm" href="/usuario/${a.userId}" data-link>Ver perfil</a>`}
        ${a.status === 'pending' ? `<button class="btn sm right" data-app="${a.id}" data-st="accepted">Aceitar</button><button class="btn sec sm" data-app="${a.id}" data-st="rejected">Recusar</button>` : ''}</div></div>`).join('') || '<p class="small mut">Nenhuma ainda.</p>'}`;
    h += `<h2>Vagas do clube</h2>${b.myPosts.map((p) => `<div class="card row"><div class="grow"><b>${esc(p.title)}</b><div class="small mut">${p.positions.join(', ')} · ${p.status === 'open' ? 'aberta' : 'encerrada'}</div></div>
      <button class="btn sec sm" data-post="${p.id}" data-st="${p.status === 'open' ? 'closed' : 'open'}">${p.status === 'open' ? 'Encerrar' : 'Reabrir'}</button></div>`).join('') || '<p class="small mut">Nenhuma vaga publicada.</p>'}
      <button class="btn sec block" id="np">＋ Publicar vaga</button>`;
    if (b.sentInvites.length) h += `<h2>Convites enviados</h2>${b.sentInvites.map((i) => `<div class="card"><div class="row"><b class="grow">${esc(i.toGamertag)}</b>${stBadge(i.status)}</div>
      <div class="small mut">${i.delivered ? 'entregue' : 'aguardando o jogador criar conta'} · ${ago(i.createdAt)}</div>${i.contact ? contactLinks(i.contact) : ''}</div>`).join('')}`;
  }
  if (b.invites.length) h += `<h2>Convites recebidos</h2>${b.invites.map((i) => `<div class="card"><div class="row">${crest(i.crest, i.clubName)}<div class="grow"><b>${esc(i.clubName)}</b><div class="small mut">${ago(i.createdAt)}</div></div>${stBadge(i.status)}</div>
    ${i.message ? `<p class="small" style="margin:8px 0 0">“${esc(i.message)}”</p>` : ''}${contactLinks(i.contact)}
    <div class="row" style="margin-top:8px"><a class="btn sec sm" href="/clube/${i.clubId}" data-link>Ver clube</a>
    ${i.status === 'pending' ? `<button class="btn sm right" data-inv="${i.id}" data-st="accepted">Aceitar</button><button class="btn sec sm" data-inv="${i.id}" data-st="declined">Recusar</button>` : ''}</div></div>`).join('')}`;
  if (b.sent.length) h += `<h2>Minhas candidaturas</h2>${b.sent.map((a) => `<div class="card"><div class="row">${crest(a.crest, a.clubName, 'sm')}<div class="grow"><b>${esc(a.postTitle)}</b><div class="small mut">${esc(a.clubName)} · ${ago(a.createdAt)}</div></div>${stBadge(a.status)}</div>
    ${a.status === 'accepted' ? contactLinks(a.contact) : ''}</div>`).join('')}`;
  return h;
}
function bindInbox(b) {
  if (!b) return;
  $$('[data-copy]').forEach((a) => a.onclick = (e) => { e.preventDefault(); navigator.clipboard?.writeText(a.dataset.copy); toast('Discord copiado'); });
  $$('[data-link-ok],[data-link-no]').forEach((x) => x.onclick = async () => {
    await tryApi(`/clubs/${b.clubId}/links/${x.dataset.linkOk || x.dataset.linkNo}`, { method: 'POST', body: { approve: !!x.dataset.linkOk } }); render();
  });
  $$('[data-app]').forEach((x) => x.onclick = async () => { await tryApi(`/applications/${x.dataset.app}`, { method: 'POST', body: { status: x.dataset.st } }); render(); });
  $$('[data-inv]').forEach((x) => x.onclick = async () => { await tryApi(`/invites/${x.dataset.inv}`, { method: 'POST', body: { status: x.dataset.st } }); render(); });
  $$('[data-post]').forEach((x) => x.onclick = async () => { await tryApi(`/posts/${x.dataset.post}`, { method: 'PATCH', body: { status: x.dataset.st } }); render(); });
  $('#np')?.addEventListener('click', () => postForm());
}
function authView(mode = 'login') {
  view.innerHTML = `
    <section class="hero"><h1>${mode === 'login' ? 'Entrar' : 'Criar conta'}</h1><p class="mut">Vincule sua gamertag, acompanhe seu clube e entre no mercado da bola.</p></section>
    <form id="af" class="card">
      ${mode === 'register' ? '<div class="field"><label>Nome ou apelido</label><input name="name" maxlength="60" autocomplete="nickname"></div>' : ''}
      <div class="field"><label>E-mail</label><input name="email" type="email" required autocomplete="email" inputmode="email"></div>
      <div class="field"><label>Senha</label><input name="password" type="password" required minlength="${mode === 'register' ? 8 : 1}" autocomplete="${mode === 'login' ? 'current-password' : 'new-password'}"></div>
      <button class="btn block">${mode === 'login' ? 'Entrar' : 'Criar conta'}</button>
    </form>
    <button class="btn ghost block" id="sw">${mode === 'login' ? 'Não tem conta? Criar agora' : 'Já tenho conta'}</button>
    ${legal}`;
  $('#sw').onclick = () => authView(mode === 'login' ? 'register' : 'login');
  $('#af').onsubmit = async (e) => {
    e.preventDefault();
    await tryApi(`/auth/${mode}`, { method: 'POST', body: Object.fromEntries(new FormData(e.target)) });
    await loadMe();
    toast(mode === 'login' ? 'Bem-vindo de volta!' : 'Conta criada! Agora vincule seu clube.');
    go(mode === 'register' ? '/buscar' : '/');
  };
}

// ---------- boot ----------
(async () => {
  await Promise.all([loadMe(), loadStatus()]);
  render();
  refreshInboxDot();
  setInterval(loadStatus, 120e3);
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
})();
