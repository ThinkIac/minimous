  // minimous.memory — consolidação diária sobre o pacote `memory`

  // Fase 1. O pacote `memory` já guarda factos brutos
  // (`memory_remember` / `recall` / `extract` / `forget`); o Minimous não
  // reimplementa memória — ele decide O QUE merece ficar. A consolidação
  // corre sobre o material do dia (ou de uma sessão mergeada):
  // - entradas `fact` / `decision` são candidatas a facto duradouro;
  // - entradas `message` / `note` são transitórias e esquecidas;
  // - um facto com o mesmo texto normalizado de um facto já promovido
  //   NÃO é promovido outra vez (idempotente por conteúdo, como o merge
  //   da sessão) — conta como `factsSkipped`, não como esquecido;
  // - cada facto novo é promovido para o pacote `memory` através do sink
  //   `memoryRemember` injetado (Fase 0 já o previa; a Fase 1 liga-o ao
  //   `memory.remember` real) e emite `minimous:memory.consolidated`.

  // Regras de privacidade (docs/contracts.md §1.3): o evento emitido só
  // carrega contagens e os textos dos factos PROMOVIDOS (resumos por
  // natureza). O conteúdo transitório esquecido nunca sai no evento —
  // só a contagem `factsForgotten`.

  // Dependências injetadas (nunca importadas):
  // - store: createMemoryStore() — o estado. Trocar o store por um
  //   adaptador persistente não muda este módulo.
  // - emit(eventName, payload): função do host que publica o evento no
  //   barramento com envelope canônico (kernel Lógos).
  // - memoryRemember(fact): sink opcional; sem ele, a promoção é só
  //   local (o facto fica registado no store) e nunca falha.
  // - memoryForget(fact): sink opcional para `forgetFact`.

  // Sem sink, nada falha: a consolidação regista localmente. O sink é
  // ligado pelo host em index.type (host.getProxy('memory')).
var DURABLE_KINDS, ENTRY_KINDS, EVENTS, consolidate, consolidateSession, createMemoryStore, fail, forgetFact, hasFact, isNonEmptyString, listConsolidations, listPromoted, noop, normalizeFact, notePromoted,
  indexOf = [].indexOf;

DURABLE_KINDS = ['fact', 'decision'];

ENTRY_KINDS = ['fact', 'decision', 'message', 'note'];

EVENTS = {
  CONSOLIDATED: 'minimous:memory.consolidated'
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

// Normalização para dedupe: caixa, espaços nas pontas e espaços
// repetidos. 'O João prefere pt-BR' e 'o joão  prefere pt-br' são o
// mesmo facto — promover os dois seria duplicar a memória.
normalizeFact = function(text) {
  return text.trim().toLowerCase().replace(/\s+/g, ' ');
};

createMemoryStore = function() {
  return {
    promoted: new Map(),
    consolidations: []
  };
};

// Regista um facto como já promovido SEM chamar o sink e SEM emitir.
// É assim que o merge da sessão (index.type) marca os factos que já
// promoveu via `memoryRemember`: a consolidação diária não os
// re-promove. Nunca chama o sink — só regista.
notePromoted = function(store, fact) {
  var key;
  if (!(fact && isNonEmptyString(fact.text))) {
    return false;
  }
  key = normalizeFact(fact.text);
  if (store.promoted.has(key)) {
    return false;
  }
  store.promoted.set(key, {
    text: fact.text,
    kind: fact.kind || 'fact',
    sourceSessionId: fact.sourceSessionId || null,
    source: fact.source || null,
    promotedAt: new Date().toISOString()
  });
  return true;
};

hasFact = function(store, text) {
  if (!isNonEmptyString(text)) {
    return false;
  }
  return store.promoted.has(normalizeFact(text));
};

listPromoted = function(store) {
  return [...store.promoted.values()];
};

listConsolidations = function(store) {
  return [...store.consolidations];
};

// Consolida o material do dia (ou de uma sessão).
// input: {ownerId, date?, sessionId?, entries: [{text, kind, source?, sourceSessionId?}]}
// - date é 'YYYY-MM-DD'; sem ele, usa o dia corrente (UTC).
// - kind em falta é 'note' (transitório — esquecido, não promovido).
// - kind fora do enum é erro: entrada inventada não entra na memória.
// Devolve o resumo e emite minimous:memory.consolidated.
consolidate = async function(store, input = {}, deps = {}) {
  var date, emit, entry, fact, forgotten, i, key, kind, len, memoryRemember, now, ownerId, promoted, ref, skipped, summary;
  emit = deps.emit || noop;
  memoryRemember = deps.memoryRemember || null;
  ownerId = input.ownerId || deps.ownerId;
  if (!isNonEmptyString(ownerId)) {
    fail('MEMORY_OWNER_REQUIRED', 'minimous.memory: ownerId é obrigatório.');
  }
  if (!Array.isArray(input.entries)) {
    fail('MEMORY_ENTRIES_REQUIRED', 'minimous.memory: entries é obrigatório (lista, pode ser vazia).');
  }
  date = input.date || new Date().toISOString().slice(0, 10);
  now = new Date().toISOString();
  promoted = [];
  skipped = 0;
  forgotten = 0;
  ref = input.entries;
  for (i = 0, len = ref.length; i < len; i++) {
    entry = ref[i];
    if (!(entry && isNonEmptyString(entry.text))) {
      fail('MEMORY_ENTRY_TEXT_REQUIRED', 'minimous.memory: cada entry precisa de text não vazio.');
    }
    // `type` é o nome da sessão (session.appendContext); `kind` é aceite
    // como alias. Em falta, é 'note' (transitório — esquecido).
    kind = entry.type || entry.kind || 'note';
    if (indexOf.call(ENTRY_KINDS, kind) < 0) {
      fail('MEMORY_ENTRY_KIND_UNKNOWN', `minimous.memory: kind desconhecido: ${kind}. Use fact, decision, message ou note.`);
    }
    if (indexOf.call(DURABLE_KINDS, kind) >= 0) {
      key = normalizeFact(entry.text);
      if (store.promoted.has(key)) {
        skipped += 1;
        continue;
      }
      fact = {
        text: entry.text,
        kind: kind,
        sourceSessionId: entry.sourceSessionId || input.sessionId || null,
        source: entry.source || null
      };
      if (memoryRemember) {
        await memoryRemember({...fact, date});
      }
      store.promoted.set(key, {
        ...fact,
        promotedAt: now
      });
      promoted.push(fact.text);
    } else {
      forgotten += 1;
    }
  }
  summary = {
    ownerId: ownerId,
    date: date,
    sessionId: input.sessionId || null,
    factsPromoted: promoted.length,
    factsForgotten: forgotten,
    factsSkipped: skipped,
    promoted: promoted,
    consolidatedAt: now
  };
  store.consolidations.push(summary);
  emit(EVENTS.CONSOLIDATED, {
    ownerId: ownerId,
    date: date,
    factsPromoted: promoted.length,
    factsForgotten: forgotten,
    factsSkipped: skipped,
    promoted: promoted,
    consolidatedAt: now
  });
  return summary;
};

// Atalho para o resumo do merge da sessão (session.merge): os factos e
// as decisões consolidados viram entradas duradouras. Os factos que o
// merge já promoveu via sink estão marcados por notePromoted e contam
// como skipped — nunca duplicam.
consolidateSession = function(store, summary, deps = {}) {
  var entries, i, j, len, len1, ref, ref1, text;
  if (!(summary && typeof summary === 'object')) {
    fail('MEMORY_SUMMARY_REQUIRED', 'minimous.memory: resumo do merge é obrigatório.');
  }
  entries = [];
  ref = summary.facts || [];
  for (i = 0, len = ref.length; i < len; i++) {
    text = ref[i];
    entries.push({
      text,
      kind: 'fact',
      sourceSessionId: summary.sessionId
    });
  }
  ref1 = summary.decisions || [];
  for (j = 0, len1 = ref1.length; j < len1; j++) {
    text = ref1[j];
    entries.push({
      text,
      kind: 'decision',
      sourceSessionId: summary.sessionId
    });
  }
  return consolidate(store, {
    ownerId: summary.ownerId,
    sessionId: summary.sessionId,
    entries: entries
  }, deps);
};

// Esquece um facto promovido: tira-o do store e, quando há sink, do
// pacote `memory`. Sem sink, só o registo local é removido. Devolve
// false quando o facto não estava promovido.
forgetFact = async function(store, text, deps = {}) {
  var key, memoryForget, record;
  memoryForget = deps.memoryForget || null;
  if (!isNonEmptyString(text)) {
    return false;
  }
  key = normalizeFact(text);
  if (!store.promoted.has(key)) {
    return false;
  }
  record = store.promoted.get(key);
  if (memoryForget) {
    await memoryForget({
      text: record.text
    });
  }
  store.promoted.delete(key);
  return true;
};

module.exports = {DURABLE_KINDS, ENTRY_KINDS, EVENTS, normalizeFact, createMemoryStore, notePromoted, hasFact, listPromoted, listConsolidations, consolidate, consolidateSession, forgetFact};
