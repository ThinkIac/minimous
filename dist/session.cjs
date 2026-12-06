// minimous.session — sessão default transicional, branch e merge

// Fase 0. O modelo do §5 do plano:
// - `minimous:session.default` é o fio canônico: UMA sessão default por
//   dono, persistente, nunca apagada. Nela vivem identidade, memória
//   consolidada e decisões.
// - A default nasce fixada (`pinned: true`, ver `isPinnedSession`): o
//   Shell mostra-a no topo do Widget de Sessões, sempre visível com a
//   Sidebar aberta (contrato em docs/contracts.md §2).
// - Conversas paralelas são branches da default: herdam identidade e
//   memória, mas têm contexto de trabalho próprio e isolado.
// - O merge consolida de volta: fatos e decisões da branch vão para a
//   default (e para o pacote `memory`, via o sink injetado) e a branch
//   fica só-leitura.

// Regra de ouro (§5): a default NUNCA executa ação externa sozinha; ela
// só guarda contexto. Este módulo não tem nenhuma capacidade de ação:
// não importa 'logos', não despacha eventos para outros pacotes, não
// chama tools. Ele só escreve no store e emite os três eventos de sessão
// através do `emit` injetado pelo host (index.type). Ação acontece nas
// sessões de trabalho, com aprovação (ver governance.type).

// Dependências injetadas (nunca importadas):
// - store: createSessionStore() — o estado. Trocar o store por um
//   adaptador persistente não muda este módulo.
// - emit(eventName, payload): função do host que publica o evento no
//   barramento com envelope canônico e recibo (kernel Lógos).
// - memoryRemember(fact): sink opcional; quando presente, cada fato
//   consolidado no merge é promovido para o pacote `memory`.
var DEFAULT_SESSION_ID, EVENTS, SESSION_KIND, SESSION_STATUS, appendContext, branch, closeSession, createSessionStore, deleteSession, ensureDefault, fail, getDefault, getSession, isDefaultSession, isPinnedSession, listSessions, merge, noop, randomUUID;

({randomUUID} = require('node:crypto'));

SESSION_KIND = {
  DEFAULT: 'default',
  BRANCH: 'branch'
};

SESSION_STATUS = {
  ACTIVE: 'active',
  MERGED: 'merged',
  CLOSED: 'closed'
};

// A sessão default é a sessão FIXADA do dono: o Shell mostra-a no topo
// do Widget de Sessões (ver docs/contracts.md §2). O id é estável e faz
// parte do contrato — um consumidor pode reconhecer a default por
// `id is 'default'`, por `kind is 'default'` ou por `pinned is true`.
DEFAULT_SESSION_ID = 'default';

// Predicado canônico da sessão fixada — o mesmo que o Shell espelha em
// views/lib/pinned_session.js. Aceita as três marcas porque o registo
// pode chegar ao Shell por vias diferentes (runtime, cache, Minimous).
isDefaultSession = function(session) {
  if (!session) {
    return false;
  }
  return session.id === DEFAULT_SESSION_ID || session.kind === SESSION_KIND.DEFAULT;
};

isPinnedSession = function(session) {
  if (!session) {
    return false;
  }
  return session.pinned === true || isDefaultSession(session);
};

EVENTS = {
  BRANCHED: 'minimous:session.branched',
  MERGED: 'minimous:session.merged',
  SUMMARY_READY: 'minimous:session.summary.ready'
};

fail = function(code, message) {
  var err;
  err = new Error(message);
  err.code = code;
  throw err;
};

noop = function() {};

createSessionStore = function() {
  var sessions;
  sessions = new Map();
  return {sessions};
};

// A default é criada uma vez por dono e devolvida sempre que pedida.
// Chamar duas vezes não cria duas defaults.
ensureDefault = function(store, ownerId) {
  var existing, now, session;
  if (!(typeof ownerId === 'string' && ownerId.length > 0)) {
    fail('SESSION_OWNER_REQUIRED', 'minimous.session: ownerId é obrigatório.');
  }
  existing = store.sessions.get('default');
  if (existing) {
    return existing;
  }
  now = new Date().toISOString();
  session = {
    id: 'default',
    ownerId: ownerId,
    kind: SESSION_KIND.DEFAULT,
    pinned: true,
    parentId: null,
    topic: null,
    title: 'Sessão default',
    createdAt: now,
    updatedAt: now,
    status: SESSION_STATUS.ACTIVE,
    workingContext: [],
    facts: [],
    decisions: []
  };
  store.sessions.set('default', session);
  return session;
};

getDefault = function(store) {
  return store.sessions.get('default');
};

getSession = function(store, sessionId) {
  return store.sessions.get(sessionId);
};

listSessions = function(store) {
  var all;
  all = [...store.sessions.values()];
  // A default fixada vem sempre primeiro, mesmo que o store tenha sido
  // hidratado com branches antes dela (ex.: cache restaurada).
  all.sort(function(a, b) {
    if (isPinnedSession(a) && !isPinnedSession(b)) {
      return -1;
    }
    if (isPinnedSession(b) && !isPinnedSession(a)) {
      return 1;
    }
    return 0;
  });
  return all;
};

// Abre uma branch da default. A branch herda identidade e memória por
// referência (via parentId + ownerId), mas o workingContext nasce vazio
// e isolado: o que acontece numa branch não aparece na outra.
branch = function(store, input = {}, deps = {}) {
  var child, emit, now, parent, title, topic;
  emit = deps.emit || noop;
  parent = getDefault(store);
  if (!parent) {
    fail('SESSION_NO_DEFAULT', 'minimous.session: a default ainda não existe — chame ensureDefault primeiro.');
  }
  topic = input.topic || null;
  title = input.title || topic || 'Conversa paralela';
  now = new Date().toISOString();
  child = {
    id: randomUUID(),
    ownerId: parent.ownerId,
    kind: SESSION_KIND.BRANCH,
    pinned: false,
    parentId: parent.id,
    topic: topic,
    title: title,
    createdAt: now,
    updatedAt: now,
    status: SESSION_STATUS.ACTIVE,
    workingContext: [],
    facts: [],
    decisions: []
  };
  store.sessions.set(child.id, child);
  emit(EVENTS.BRANCHED, {
    sessionId: child.id,
    parentId: parent.id,
    parentPinned: true,
    ownerId: parent.ownerId,
    topic: topic,
    title: title,
    createdAt: now
  });
  return child;
};

// Acrescenta uma entrada ao contexto de trabalho de UMA sessão.
// entry: {type: 'message'|'fact'|'decision'|'note', text, source?}
// Só entradas type 'fact' ou 'decision' são consolidadas no merge.
appendContext = function(store, sessionId, entry) {
  var record, ref, session;
  session = getSession(store, sessionId);
  if (!session) {
    fail('SESSION_NOT_FOUND', `minimous.session: sessão não encontrada: ${sessionId}.`);
  }
  if (session.status !== SESSION_STATUS.ACTIVE) {
    fail('SESSION_READ_ONLY', `minimous.session: sessão ${sessionId} está ${session.status} e não aceita mais contexto.`);
  }
  if (!(entry && typeof entry.type === 'string' && typeof entry.text === 'string' && entry.text.length > 0)) {
    fail('SESSION_ENTRY_REQUIRED', 'minimous.session: entry com type e text é obrigatória.');
  }
  if ((ref = entry.type) !== 'message' && ref !== 'fact' && ref !== 'decision' && ref !== 'note') {
    fail('SESSION_ENTRY_TYPE_UNKNOWN', `minimous.session: type desconhecido: ${entry.type}. Use message, fact, decision ou note.`);
  }
  record = {
    type: entry.type,
    text: entry.text,
    source: entry.source || null,
    createdAt: new Date().toISOString()
  };
  session.workingContext.push(record);
  if (entry.type === 'fact') {
    session.facts.push(record);
  } else if (entry.type === 'decision') {
    session.decisions.push(record);
  }
  session.updatedAt = new Date().toISOString();
  return record;
};

// Fecha uma branch e consolida de volta na default:
// - fatos novos vão para default.facts (sem duplicar texto igual) e para
//   o sink de memória, quando injetado (Fase 1 liga o pacote `memory`);
// - decisões vão para default.decisions (idem);
// - emite minimous:session.merged e minimous:session.summary.ready;
// - a branch fica MERGED e só-leitura.
// A default não pode ser mergeada nem apagada.
merge = async function(store, sessionId, deps = {}) {
  var consolidatedDecisions, consolidatedFacts, decision, emit, fact, i, j, k, knownDecisions, knownFacts, len, len1, len2, memoryRemember, now, parent, ref, ref1, session, summary;
  emit = deps.emit || noop;
  memoryRemember = deps.memoryRemember || null;
  session = getSession(store, sessionId);
  if (!session) {
    fail('SESSION_NOT_FOUND', `minimous.session: sessão não encontrada: ${sessionId}.`);
  }
  if (session.kind === SESSION_KIND.DEFAULT) {
    fail('SESSION_DEFAULT_NO_MERGE', 'minimous.session: a default não é mergeada — ela é o destino do merge.');
  }
  if (session.status !== SESSION_STATUS.ACTIVE) {
    fail('SESSION_ALREADY_MERGED', `minimous.session: sessão ${sessionId} já está ${session.status}.`);
  }
  parent = getDefault(store);
  if (!parent) {
    fail('SESSION_NO_DEFAULT', 'minimous.session: a default não existe.');
  }
  now = new Date().toISOString();
  knownFacts = new Set(parent.facts.map(function(f) {
    return f.text;
  }));
  knownDecisions = new Set(parent.decisions.map(function(d) {
    return d.text;
  }));
  consolidatedFacts = [];
  consolidatedDecisions = [];
  ref = session.facts;
  for (i = 0, len = ref.length; i < len; i++) {
    fact = ref[i];
    if (knownFacts.has(fact.text)) {
      continue;
    }
    consolidatedFacts.push(fact);
    parent.facts.push(fact);
    knownFacts.add(fact.text);
  }
  ref1 = session.decisions;
  for (j = 0, len1 = ref1.length; j < len1; j++) {
    decision = ref1[j];
    if (knownDecisions.has(decision.text)) {
      continue;
    }
    consolidatedDecisions.push(decision);
    parent.decisions.push(decision);
    knownDecisions.add(decision.text);
  }
  if (memoryRemember) {
    for (k = 0, len2 = consolidatedFacts.length; k < len2; k++) {
      fact = consolidatedFacts[k];
      await memoryRemember({
        text: fact.text,
        sourceSessionId: session.id,
        source: fact.source
      });
    }
  }
  session.status = SESSION_STATUS.MERGED;
  session.updatedAt = now;
  parent.updatedAt = now;
  summary = {
    sessionId: session.id,
    parentId: parent.id,
    parentPinned: true,
    ownerId: parent.ownerId,
    topic: session.topic,
    title: session.title,
    factsConsolidated: consolidatedFacts.length,
    decisionsConsolidated: consolidatedDecisions.length,
    facts: consolidatedFacts.map(function(f) {
      return f.text;
    }),
    decisions: consolidatedDecisions.map(function(d) {
      return d.text;
    }),
    mergedAt: now
  };
  emit(EVENTS.MERGED, summary);
  emit(EVENTS.SUMMARY_READY, summary);
  return summary;
};

// A default nunca é apagada; branch mergeada pode ser fechada (arquivo
// lógico — o registo fica no store para auditoria).
closeSession = function(store, sessionId) {
  var session;
  session = getSession(store, sessionId);
  if (!session) {
    fail('SESSION_NOT_FOUND', `minimous.session: sessão não encontrada: ${sessionId}.`);
  }
  if (session.kind === SESSION_KIND.DEFAULT) {
    fail('SESSION_DEFAULT_NO_DELETE', 'minimous.session: a default nunca é apagada.');
  }
  if (session.status !== SESSION_STATUS.MERGED) {
    fail('SESSION_NOT_MERGED', `minimous.session: só branches mergeadas podem ser fechadas; ${sessionId} está ${session.status} — faça o merge primeiro.`);
  }
  session.status = SESSION_STATUS.CLOSED;
  session.updatedAt = new Date().toISOString();
  return session;
};

deleteSession = function(store, sessionId) {
  var session;
  session = getSession(store, sessionId);
  if (!session) {
    fail('SESSION_NOT_FOUND', `minimous.session: sessão não encontrada: ${sessionId}.`);
  }
  if (session.kind === SESSION_KIND.DEFAULT) {
    fail('SESSION_DEFAULT_NO_DELETE', 'minimous.session: a default nunca é apagada.');
  }
  store.sessions.delete(sessionId);
  return true;
};

module.exports = {SESSION_KIND, SESSION_STATUS, DEFAULT_SESSION_ID, isDefaultSession, isPinnedSession, EVENTS, createSessionStore, ensureDefault, getDefault, getSession, listSessions, branch, appendContext, merge, closeSession, deleteSession};
