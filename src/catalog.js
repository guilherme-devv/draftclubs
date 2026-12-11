// Catálogos do jogo usados no perfil e nos filtros.

// archetypeid (vem da EA em cada linha de jogador de /clubs/matches). A EA não documenta.
// Fonte: mapeamento comunitário FC 27 (github.com/Interactive-63/eafc-pro-clubs-api-research/issues/5).
// conf: 'alta' = confirmado por jogadores; 'media' = inferido por estatística/posição.
export const ARCHETYPES = {
  1: { pt: 'Goleiro Paredão', en: 'Shot Stopper', group: 'GK', conf: 'media' },
  2: { pt: 'Goleiro Líbero', en: 'Sweeper Keeper', group: 'GK', conf: 'alta' },
  3: { pt: 'Progressor', en: 'Progressor', group: 'DEF', conf: 'alta' },
  4: { pt: 'Chefão', en: 'Boss', group: 'DEF', conf: 'media' },
  5: { pt: 'Destruidor', en: 'Disruptor', group: 'MID', conf: 'alta' },
  6: { pt: 'Saqueador', en: 'Marauder', group: 'DEF', conf: 'alta' },
  7: { pt: 'Reciclador', en: 'Recycler', group: 'MID', conf: 'media' },
  8: { pt: 'Maestro', en: 'Maestro', group: 'MID', conf: 'alta' },
  9: { pt: 'Criador', en: 'Creator', group: 'MID', conf: 'media' },
  10: { pt: 'Faísca', en: 'Spark', group: 'ATT', conf: 'alta' },
  11: { pt: 'Mágico', en: 'Magician', group: 'ATT', conf: 'alta' },
  12: { pt: 'Finalizador', en: 'Finisher', group: 'ATT', conf: 'alta' },
  13: { pt: 'Pivô', en: 'Target Man', group: 'ATT', conf: 'alta' },
};

export const BUILD_PRESETS = ['Finalizador', 'Armador', 'Driblador', 'Pivô', 'Velocista', 'Muralha', 'Líbero', 'Ala ofensivo', 'Mata-Ataques', 'Goleiro reflexo', 'Goleiro líbero'];

export const ATTRS = [['RIT', 'Ritmo'], ['FIN', 'Finalização'], ['PAS', 'Passe'], ['DRI', 'Drible'], ['DEF', 'Defesa'], ['FIS', 'Físico']];

export const CONSOLES = { PS5: 'common-gen5', XBOX: 'common-gen5', PC: 'common-gen5', SWITCH: 'nx' };
export const CONSOLE_LABEL = { PS5: 'PS5', XBOX: 'Xbox Series', PC: 'PC', SWITCH: 'Switch' };

// PlayStyles (o jogador marca; "+" no fim = PlayStyle+)
export const PLAYSTYLES = {
  'Finalização': ['Chute Colocado', 'Chute Potente', 'Cavadinha', 'Bola Parada', 'Trivela', 'Acrobático', 'Cabeceio Potente', 'Chute Rasteiro'],
  'Passe': ['Passe Incisivo', 'Passe Preciso', 'Lançamento', 'Tiki-Taka', 'Cruzamento Curvo', 'Criativo'],
  'Condução': ['Técnico', 'Rápido', 'Primeiro Toque', 'Malabarista', 'Arranque', 'Firula', 'À Prova de Pressão', 'Incansável'],
  'Defesa': ['Antecipação', 'Bloqueio', 'Interceptação', 'Marcação', 'Carrinho', 'Brigador', 'Jogo Aéreo', 'Lateral Longo'],
  'Goleiro': ['Reflexos Rápidos', 'Saída do Gol', 'Alcance', 'Reposição Longa', 'Jogo com os Pés', 'Corta Cruzamento', 'Desvio'],
};
export const PLAYSTYLE_SET = new Set(Object.values(PLAYSTYLES).flat());
