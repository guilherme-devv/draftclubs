// Geração dos cards compartilháveis (9:16, 1080×1920) em <canvas>, tudo no aparelho.
const W = 1080, H = 1920;
const ACC = '#b8f53d', BLUE = '#60a5fa', TX = '#e9f2ee', MUT = '#8fa69c';
const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

function loadImg(src) {
  return new Promise((res) => {
    if (!src) return res(null);
    const i = new Image();
    i.onload = () => res(i); i.onerror = () => res(null);
    i.src = src;
  });
}
const crestImg = (asset) => loadImg(asset ? `/api/crest/${asset}` : null);
const hex = (n, d) => (n == null ? d : `#${Number(n).toString(16).padStart(6, '0')}`);

function base(colorA = '#16362c') {
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const x = c.getContext('2d');
  const g = x.createLinearGradient(0, 0, W, H);
  g.addColorStop(0, colorA); g.addColorStop(.55, '#0f1d19'); g.addColorStop(1, '#070c0b');
  x.fillStyle = g; x.fillRect(0, 0, W, H);
  // linhas de campo
  x.strokeStyle = 'rgba(255,255,255,.05)'; x.lineWidth = 4;
  x.beginPath(); x.arc(W / 2, H * .62, 260, 0, Math.PI * 2); x.stroke();
  x.beginPath(); x.moveTo(0, H * .62); x.lineTo(W, H * .62); x.stroke();
  x.textBaseline = 'alphabetic';
  return [c, x];
}
function header(x) {
  x.fillStyle = TX; x.font = `700 44px ${FONT}`; x.textAlign = 'left';
  x.fillText('⚽ ProClubs', 70, 120);
  const w = x.measureText('⚽ ProClubs ').width;
  x.fillStyle = ACC; x.fillText('Hub', 70 + w, 120);
}
function footer(x) {
  x.fillStyle = MUT; x.font = `400 26px ${FONT}`; x.textAlign = 'center';
  x.fillText('Projeto independente · sem afiliação com a Electronic Arts', W / 2, H - 70);
}
function fit(x, text, maxW, size, weight = 800) {
  let s = size;
  do { x.font = `${weight} ${s}px ${FONT}`; s -= 4; } while (x.measureText(text).width > maxW && s > 30);
}
function crestOrInitials(x, img, name, cx, cy, size) {
  if (img) return x.drawImage(img, cx - size / 2, cy - size / 2, size, size);
  x.fillStyle = '#2a4a3f'; roundRect(x, cx - size / 2, cy - size / 2, size, size, size * .2); x.fill();
  x.fillStyle = TX; x.font = `800 ${size * .38}px ${FONT}`; x.textAlign = 'center'; x.textBaseline = 'middle';
  x.fillText(String(name || '?').split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase(), cx, cy);
  x.textBaseline = 'alphabetic';
}
function roundRect(x, X, Y, w, h, r) { x.beginPath(); x.roundRect(X, Y, w, h, r); }
function statBox(x, X, Y, w, h, val, label, color = TX) {
  x.fillStyle = 'rgba(255,255,255,.06)'; roundRect(x, X, Y, w, h, 26); x.fill();
  x.fillStyle = color; x.textAlign = 'center'; x.font = `800 72px ${FONT}`; x.fillText(val, X + w / 2, Y + h / 2 + 10);
  x.fillStyle = MUT; x.font = `500 30px ${FONT}`; x.fillText(label, X + w / 2, Y + h - 30);
}
function radar(x, cx, cy, R, series) {
  const keys = Object.keys(series[0].axes);
  const pt = (i, v) => { const a = -Math.PI / 2 + (i * 2 * Math.PI) / keys.length; return [cx + Math.cos(a) * R * v / 100, cy + Math.sin(a) * R * v / 100]; };
  x.strokeStyle = 'rgba(255,255,255,.12)'; x.lineWidth = 2;
  for (const v of [25, 50, 75, 100]) { x.beginPath(); keys.forEach((_, i) => x.lineTo(...pt(i, v))); x.closePath(); x.stroke(); }
  x.fillStyle = MUT; x.font = `600 30px ${FONT}`; x.textAlign = 'center'; x.textBaseline = 'middle';
  keys.forEach((k, i) => x.fillText(k, ...pt(i, 128)));
  x.textBaseline = 'alphabetic';
  for (const s of series) {
    x.beginPath(); keys.forEach((k, i) => x.lineTo(...pt(i, s.axes[k]))); x.closePath();
    x.fillStyle = s.color + '44'; x.fill(); x.strokeStyle = s.color; x.lineWidth = 6; x.stroke();
  }
}
const f1 = (n) => (n == null ? '–' : Number(n).toFixed(1));

export async function playerCard(p) {
  const img = await crestImg(p.club?.crest);
  const [c, x] = base('#1c4536');
  header(x);
  crestOrInitials(x, img, p.club?.name, W / 2, 330, 260);
  x.textAlign = 'center'; x.fillStyle = MUT; x.font = `600 38px ${FONT}`;
  x.fillText(p.club?.name || '', W / 2, 530);
  x.fillStyle = TX; fit(x, p.gamertag, W - 140, 108); x.fillText(p.gamertag, W / 2, 660);
  // posição + nota
  x.fillStyle = '#213a31'; roundRect(x, W / 2 - 250, 710, 200, 90, 20); x.fill();
  x.fillStyle = '#2dd4a7'; x.font = `800 52px ${FONT}`; x.fillText(p.pos || '—', W / 2 - 150, 774);
  x.fillStyle = 'rgba(184,245,61,.14)'; roundRect(x, W / 2 - 20, 710, 270, 90, 20); x.fill();
  x.fillStyle = ACC; x.fillText(`★ ${f1(p.rating)}`, W / 2 + 115, 774);
  const sub = [p.archName && `◆ ${p.archName}`, p.user?.buildName, p.overall && `OVR ${p.overall}`].filter(Boolean).join('   ·   ');
  if (sub) { x.fillStyle = '#2dd4a7'; x.font = `700 36px ${FONT}`; x.textAlign = 'center'; x.fillText(sub, W / 2, 850); }
  const bw = 290, gap = 30, X0 = (W - (bw * 3 + gap * 2)) / 2;
  const boxes = [[p.games, 'Jogos'], [p.goals, 'Gols'], [p.assists, 'Assist.'], [`${p.passRate ?? 0}%`, 'Passe'], [p.motm, 'MOTM'], [`${p.winRate ?? 0}%`, 'Vitórias']];
  boxes.forEach(([v, l], i) => statBox(x, X0 + (i % 3) * (bw + gap), 900 + Math.floor(i / 3) * 210, bw, 180, String(v ?? 0), l));
  const at = p.user?.attrs || {};
  const keys = (p.attrKeys || []).map(([k]) => k);
  if (keys.length && keys.every((k) => at[k])) {
    // atributos declarados: hexágono estilo carta
    radar(x, W / 2, 1560, 210, [{ axes: Object.fromEntries(keys.map((k) => [`${k} ${at[k]}`, at[k]])), color: ACC }]);
  } else radar(x, W / 2, 1560, 210, [{ axes: p.radar, color: ACC }]);
  footer(x);
  return c;
}

export async function compareCard({ kind, a, b, rows }) {
  const [ia, ib] = await Promise.all([crestImg(a.club?.crest ?? a.crest), crestImg(b.club?.crest ?? b.crest)]);
  const [c, x] = base('#18323f');
  header(x);
  const name = (o) => (kind === 'players' ? o.gamertag : o.name);
  const sub = (o) => (kind === 'players' ? `${o.club?.name || ''}` : `Div. ${o.division ?? '–'}`);
  crestOrInitials(x, ia, a.club?.name || a.name, W * .27, 300, 190);
  crestOrInitials(x, ib, b.club?.name || b.name, W * .73, 300, 190);
  x.fillStyle = TX; x.font = `900 64px ${FONT}`; x.textAlign = 'center'; x.fillText('×', W / 2, 320);
  x.fillStyle = ACC; fit(x, name(a), 440, 58); x.fillText(name(a), W * .27, 470);
  x.fillStyle = BLUE; fit(x, name(b), 440, 58); x.fillText(name(b), W * .73, 470);
  x.fillStyle = MUT; x.font = `500 30px ${FONT}`; x.fillText(sub(a), W * .27, 515); x.fillText(sub(b), W * .73, 515);
  let y = 600;
  if (kind === 'players') { radar(x, W / 2, 820, 200, [{ axes: a.radar, color: ACC }, { axes: b.radar, color: BLUE }]); y = 1100; }
  const list = rows.slice(0, kind === 'players' ? 9 : 8);
  const rh = Math.min(86, (H - 180 - y) / list.length);
  for (const [k, va, vb, f = String, low] of list) {
    const ba = low ? va < vb : va > vb, bb = low ? vb < va : vb > va;
    x.fillStyle = 'rgba(255,255,255,.05)'; roundRect(x, 70, y, W - 140, rh - 12, 18); x.fill();
    x.font = `${ba ? 800 : 500} 42px ${FONT}`; x.fillStyle = ba ? ACC : TX; x.textAlign = 'left'; x.fillText(f(va), 110, y + rh / 2 + 8);
    x.font = `${bb ? 800 : 500} 42px ${FONT}`; x.fillStyle = bb ? BLUE : TX; x.textAlign = 'right'; x.fillText(f(vb), W - 110, y + rh / 2 + 8);
    x.font = `500 30px ${FONT}`; x.fillStyle = MUT; x.textAlign = 'center'; x.fillText(k, W / 2, y + rh / 2 + 6);
    y += rh;
  }
  footer(x);
  return c;
}

export async function matchCard(d) {
  const m = d.match;
  const us = m.us || m.home, them = m.them || m.away;
  const usP = us.eaId === m.home.eaId ? d.homePlayers : d.awayPlayers;
  const [iu, it] = await Promise.all([crestImg(us.crest), crestImg(them.crest)]);
  const [c, x] = base('#1c4536');
  header(x);
  x.textAlign = 'center'; x.fillStyle = MUT; x.font = `600 36px ${FONT}`;
  x.fillText(`${{ leagueMatch: 'Liga', playoffMatch: 'Playoff', friendlyMatch: 'Amistoso' }[m.type] || ''} · ${new Date(m.playedAt * 1000).toLocaleDateString('pt-BR')}`, W / 2, 230);
  crestOrInitials(x, iu, us.name, W * .25, 420, 230);
  crestOrInitials(x, it, them.name, W * .75, 420, 230);
  x.fillStyle = TX; x.font = `900 170px ${FONT}`; x.fillText(`${us.goals}`, W * .25, 740); x.fillText(`${them.goals}`, W * .75, 740);
  x.fillStyle = MUT; x.font = `800 90px ${FONT}`; x.fillText('–', W / 2, 715);
  x.fillStyle = TX; fit(x, us.name, 440, 46, 700); x.fillText(us.name, W * .25, 830);
  fit(x, them.name, 440, 46, 700); x.fillText(them.name, W * .75, 830);
  if (m.result) {
    const t = { W: 'VITÓRIA', D: 'EMPATE', L: 'DERROTA' }[m.result];
    x.fillStyle = { W: '#34d399', D: '#fbbf24', L: '#f87171' }[m.result]; x.font = `900 64px ${FONT}`; x.fillText(t + (m.isDnf ? ' (DNF)' : ''), W / 2, 960);
  }
  x.fillStyle = MUT; x.font = `600 34px ${FONT}`; x.fillText('Notas do time', W / 2, 1080);
  let y = 1120;
  for (const p of usP.slice(0, 6)) {
    x.fillStyle = 'rgba(255,255,255,.06)'; roundRect(x, 90, y, W - 180, 92, 20); x.fill();
    x.textAlign = 'left'; x.fillStyle = TX; x.font = `700 40px ${FONT}`; x.fillText(`${p.mom ? '⭐ ' : ''}${p.gamertag}`.slice(0, 26), 130, y + 60);
    x.textAlign = 'right'; x.fillStyle = ACC; x.font = `800 44px ${FONT}`; x.fillText(f1(p.rating), W - 130, y + 62);
    x.fillStyle = MUT; x.font = `500 32px ${FONT}`; x.fillText(`${p.goals}G ${p.assists}A`, W - 240, y + 60);
    y += 108;
  }
  footer(x);
  return c;
}

// Compartilha via Web Share (Stories/WhatsApp no celular) ou baixa o PNG.
export async function shareCanvas(canvas, filename, kind) {
  const blob = await new Promise((r) => canvas.toBlob(r, 'image/png'));
  fetch('/api/share', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind }) }).catch(() => {});
  const file = new File([blob], filename, { type: 'image/png' });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: 'ProClubs Hub' }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = filename; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
