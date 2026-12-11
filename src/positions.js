// Posições do jogo (proPos numérico da EA) → chips do app.
export const CHIPS = ['GOL', 'ZAG', 'LAT', 'VOL', 'MC', 'MEI', 'PON', 'ATA'];
const BY_CODE = {
  0: 'GOL', 1: 'ZAG', 2: 'LAT', 3: 'LAT', 4: 'ZAG', 5: 'ZAG', 6: 'ZAG', 7: 'LAT', 8: 'LAT',
  9: 'VOL', 10: 'VOL', 11: 'VOL', 12: 'PON', 13: 'MC', 14: 'MC', 15: 'MC', 16: 'PON',
  17: 'MEI', 18: 'MEI', 19: 'MEI', 20: 'ATA', 21: 'ATA', 22: 'ATA', 23: 'PON', 24: 'ATA', 25: 'ATA', 26: 'ATA', 27: 'PON',
};
const BY_FAV = { goalkeeper: 'GOL', defender: 'ZAG', midfielder: 'MC', forward: 'ATA' };
const GROUP = { GOL: 'GK', ZAG: 'DEF', LAT: 'DEF', VOL: 'MID', MC: 'MID', MEI: 'MID', PON: 'ATT', ATA: 'ATT' };

export function chipOf(proPos, favorite) {
  if (proPos != null && BY_CODE[proPos]) return BY_CODE[proPos];
  return BY_FAV[favorite] || null;
}
export const groupOf = (chip) => GROUP[chip] || 'MID';
export const codesOf = (chip) => Object.entries(BY_CODE).filter(([, c]) => c === chip).map(([k]) => Number(k));

// Radar 0–100 normalizado por grupo de posição: o "teto" de cada eixo muda conforme a função em campo.
const CAPS = {
  ATT: { ga: 1.8, passes: 22, tackles: 2 },
  MID: { ga: 1.1, passes: 35, tackles: 4 },
  DEF: { ga: 0.4, passes: 30, tackles: 6 },
  GK: { ga: 0.1, passes: 18, tackles: 1 },
};
const clamp = (v) => Math.max(0, Math.min(100, Math.round(v)));
export function radar(m) {
  const chip = chipOf(m.pro_pos, m.favorite_position);
  const g = groupOf(chip);
  const cap = CAPS[g];
  const games = Math.max(1, m.games || 0);
  const ga = ((m.goals || 0) + (m.assists || 0)) / games;
  const ataque = clamp((ga / cap.ga) * 75 + (m.shot_rate || 0) * 0.25);
  const passe = clamp((m.pass_rate || 0) * 0.65 + Math.min(1, (m.passes_made || 0) / games / cap.passes) * 35);
  const defesa = g === 'GK'
    ? clamp(((m.clean_sheets_gk || 0) / games) * 160 + 20)
    : clamp(Math.min(1, (m.tackles_made || 0) / games / cap.tackles) * 60 + (m.tackle_rate || 0) * 0.4);
  const nota = clamp((((m.rating || 0) - 5.5) / 3.5) * 85 + ((m.motm || 0) / games) * 60);
  return { chip, group: g, axes: { Ataque: ataque, Passe: passe, Defesa: defesa, Nota: nota } };
}
