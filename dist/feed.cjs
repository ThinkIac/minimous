// minimous.feed — curadoria e ideias a partir do workspace

// Fase 4. O Muse descobre coisas: lê os sinais do workspace — tasks,
// notas, embeddings, especialistas — e devolve itens ranqueados por
// relevância, para o dono ver o que importa sem ter de procurar.

// Regras:
// - O feed AGREGA sinais, não os cria: cada sinal é {id, title, text?,
//   updatedAt?, score?} vindo de um pacote que já existe. A origem fica
//   sempre no item (`source`) e no evento.
// - Relevância é determinística e explicável: peso da fonte + bónus de
//   recência + bónus por palavras de interesse do dono. Um `score`
//   explícito no sinal (ex.: similaridade do `embeddings`) é misturado,
//   nunca ignorado nem tomado como verdade absoluta.
// - Só os N melhores são curados (limit, default 5) e cada um emite
//   `minimous:feed.item.curated`. Sem sinais, não há itens nem eventos
//   — um feed vazio não inventa conteúdo.
// - Módulo puro: não importa 'logos', não toca em disco, não lê
//   pacotes. Quem recolhe os sinais é o chamador (na prática, o host
//   via getProxy); este módulo só pontua, ordena e emite.

// Eventos emitidos (ver docs/contracts.md):
// - minimous:feed.item.curated  {ownerId, itemId, source, title, score, rank, curatedAt}
var DEFAULT_LIMIT, DEFAULT_WEIGHT, EVENTS, INTEREST_BONUS_CAP, INTEREST_BONUS_PER_MATCH, RECENCY_30D_BONUS, RECENCY_7D_BONUS, SOURCE_WEIGHTS, createFeedStore, curate, fail, isNonEmptyString, listCurated, noop, scoreSignal;

SOURCE_WEIGHTS = {
  tasks: 0.6,
  specialists: 0.55,
  notes: 0.5,
  embeddings: 0.45
};

DEFAULT_WEIGHT = 0.3;

RECENCY_7D_BONUS = 0.2;

RECENCY_30D_BONUS = 0.1;

INTEREST_BONUS_PER_MATCH = 0.1;

INTEREST_BONUS_CAP = 0.3;

DEFAULT_LIMIT = 5;

EVENTS = {
  ITEM_CURATED: 'minimous:feed.item.curated'
};

fail = function(code, message) {
  var err;
  err = new Error(message);
  err.code = code;
  throw err;
};

noop = function() {};

isNonEmptyString = function(value) {
  return typeof value === 'string' && value.trim().length > 0;
};

createFeedStore = function() {
  var curated;
  curated = [];
  return {curated};
};

listCurated = function(store) {
  return [...store.curated];
};

// Pontua um sinal: peso da fonte + recência + interesses do dono.
// Devolve um nº entre 0 e 1, com 3 casas decimais.
scoreSignal = function(signal, interests = [], now = Date.now()) {
  var ageMs, base, haystack, i, interest, keyword, len, matches, score;
  base = SOURCE_WEIGHTS[signal.source] || DEFAULT_WEIGHT;
  score = base;
  if (signal.updatedAt) {
    ageMs = now - Date.parse(signal.updatedAt);
    if (!isNaN(ageMs && ageMs >= 0)) {
      if (ageMs <= 7 * 24 * 60 * 60 * 1000) {
        score += RECENCY_7D_BONUS;
      } else if (ageMs <= 30 * 24 * 60 * 60 * 1000) {
        score += RECENCY_30D_BONUS;
      }
    }
  }
  if (interests.length > 0) {
    haystack = `${signal.title || ''} ${signal.text || ''}`.toLowerCase();
    matches = 0;
    for (i = 0, len = interests.length; i < len; i++) {
      interest = interests[i];
      keyword = String(interest).toLowerCase().trim();
      if (keyword.length > 0 && haystack.includes(keyword)) {
        matches += 1;
      }
    }
    score += Math.min(INTEREST_BONUS_CAP, matches * INTEREST_BONUS_PER_MATCH);
  }
  if (typeof signal.score === 'number' && signal.score >= 0 && signal.score <= 1) {
    score = 0.6 * score + 0.4 * signal.score;
  }
  return Math.round(Math.min(1, Math.max(0, score)) * 1000) / 1000;
};

// Cura o feed a partir dos sinais do workspace.
// signals: {tasks?: [...], notes?: [...], embeddings?: [...],
// specialists?: [...]} — cada item {id, title, text?, updatedAt?,
// score?}. deps: {ownerId, interests?, limit?, emit}.
// Devolve os itens curados ordenados por relevância (score desc, mais
// recente primeiro em empate) e emite um evento por item.
curate = function(store, signals = {}, deps = {}) {
  var curated, emit, i, interests, items, len, limit, now, nowIso, ownerId, ref, scored, signal, source, top;
  emit = deps.emit || noop;
  ownerId = deps.ownerId;
  if (!isNonEmptyString(ownerId)) {
    fail('FEED_OWNER_REQUIRED', 'minimous.feed: ownerId é obrigatório.');
  }
  interests = deps.interests || [];
  limit = (ref = deps.limit) != null ? ref : DEFAULT_LIMIT;
  if (!(typeof limit === 'number' && limit > 0)) {
    fail('FEED_LIMIT_INVALID', 'minimous.feed: limit deve ser um número positivo.');
  }
  now = Date.now();
  scored = [];
  for (source in signals) {
    items = signals[source];
    if (!Array.isArray(items)) {
      continue;
    }
    for (i = 0, len = items.length; i < len; i++) {
      signal = items[i];
      if (!(signal && isNonEmptyString(signal.id))) {
        continue;
      }
      scored.push({
        itemId: signal.id,
        source: source,
        title: signal.title || signal.id,
        text: signal.text || null,
        updatedAt: signal.updatedAt || null,
        score: scoreSignal({...signal, source}, interests, now)
      });
    }
  }
  scored.sort(function(a, b) {
    var timeA, timeB;
    if (b.score !== a.score) {
      return b.score - a.score;
    }
    timeA = a.updatedAt ? Date.parse(a.updatedAt) : 0;
    timeB = b.updatedAt ? Date.parse(b.updatedAt) : 0;
    return timeB - timeA;
  });
  top = scored.slice(0, limit);
  nowIso = new Date().toISOString();
  curated = top.map(function(item, index) {
    var record;
    record = {
      itemId: item.itemId,
      source: item.source,
      title: item.title,
      score: item.score,
      rank: index + 1,
      curatedAt: nowIso
    };
    store.curated.push(record);
    emit(EVENTS.ITEM_CURATED, {
      ownerId: ownerId,
      itemId: record.itemId,
      source: record.source,
      title: record.title,
      score: record.score,
      rank: record.rank,
      curatedAt: nowIso
    });
    return record;
  });
  return curated;
};

module.exports = {SOURCE_WEIGHTS, DEFAULT_LIMIT, EVENTS, createFeedStore, listCurated, scoreSignal, curate};
