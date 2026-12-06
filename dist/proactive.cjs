// minimous.proactive — loop observar → sugerir → agir (com aprovação)

// Fase 3. O Minimous observa eventos do barramento, decide se vale
// sugerir alguma coisa e cria uma sugestão. A sugestão SÓ executa com
// aprovação do dono, via governança (recibo v3, "uma vez / sempre",
// ver governance.type). Sem aprovação, a ação NÃO acontece — e o
// bloqueio fica registado no grantStore da governança.

// Regras duras deste módulo:
// - Sem recibo, nada executa: `resolve` com 'approve' chama primeiro
//   `requireReceipt` (injetado); se ele lançar GOVERNANCE_BLOCKED, a
//   sugestão fica 'blocked', emite `minimous:suggestion.resolved` com
//   outcome 'blocked' e o erro propaga — o `execute` nunca é chamado.
// - Dedupe: cada sugestão tem uma `idempotencyKey` (evento + id do
//   objeto que a disparou). Observar o mesmo evento duas vezes devolve
//   a mesma sugestão, sem emitir `suggestion.created` de novo.
// - Nada de efeito externo sem recibo: o único caminho para `execute`
//   passa por `requireReceipt`. `execute` é injetado (no host, despacha
//   a ação no barramento); este módulo nunca chama um pacote direto.
// - Sugestão bloqueada pode ser retomada: depois de o dono conceder a
//   aprovação na Shell, `resolve` com 'approve' volta a ser tentado.
//   Só 'executed' e 'rejected' são terminais.

// Orquestração de dispositivos: ações de dispositivo
// (`desktop-control`, `hermes`) entram pelo MESMO caminho — são
// sugestões governadas, não controlo direto. Ver
// `suggestDeviceAction` e `docs/contracts.md` §12. O Minimous nunca
// reimplementa controlo de dispositivo.
var DEVICE_PACKAGES, EVENTS, RULES, SUGGESTION_STATUS, createSuggestionStore, fail, getSuggestion, isNonEmptyString, listPending, listSuggestions, noop, observe, randomUUID, resolve, suggest, suggestDeviceAction;

({randomUUID} = require('node:crypto'));

EVENTS = {
  CREATED: 'minimous:suggestion.created',
  RESOLVED: 'minimous:suggestion.resolved'
};

SUGGESTION_STATUS = {
  PENDING: 'pending',
  EXECUTED: 'executed',
  REJECTED: 'rejected',
  BLOCKED: 'blocked'
};

DEVICE_PACKAGES = {
  DESKTOP: 'desktop-control',
  PHONE: 'hermes'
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

// Regras de observação: evento do barramento -> sugestão. Cada regra
// diz qual ação propor (sempre uma ação que outro pacote já sabe fazer)
// e como descrevê-la. Evento sem regra é ignorado: observar não é
// sugerir tudo — só o que tem uma ação útil e aprovável.
// `ref` é a referência do objeto que disparou o evento (id da tarefa,
// do compromisso, ...); é ela que alimenta a idempotencyKey.
RULES = [
  {
    trigger: 'tasks:task.created',
    action: 'notifications:publish',
    scope: 'tasks',
    text: function(payload) {
      return `Nova tarefa criada: ${(payload != null ? payload.title : void 0) || (payload != null ? payload.taskId : void 0) || (payload != null ? payload.id : void 0) || 'sem título'}. Queres que eu avise o responsável?`;
    },
    ref: function(payload) {
      return (payload != null ? payload.taskId : void 0) || (payload != null ? payload.id : void 0) || (payload != null ? payload.title : void 0) || null;
    }
  },
  {
    trigger: 'tasks:task.moved',
    action: 'notifications:publish',
    scope: 'tasks',
    text: function(payload) {
      return `A tarefa ${(payload != null ? payload.title : void 0) || (payload != null ? payload.taskId : void 0) || (payload != null ? payload.id : void 0) || 'sem título'} mudou de coluna. Queres que eu avise quem acompanha?`;
    },
    ref: function(payload) {
      return (payload != null ? payload.taskId : void 0) || (payload != null ? payload.id : void 0) || (payload != null ? payload.title : void 0) || null;
    }
  },
  {
    trigger: 'calendar:event.created',
    action: 'notifications:publish',
    scope: 'calendar',
    text: function(payload) {
      return `Novo compromisso: ${(payload != null ? payload.title : void 0) || (payload != null ? payload.eventId : void 0) || (payload != null ? payload.id : void 0) || 'sem título'}. Queres um lembrete 30 minutos antes?`;
    },
    ref: function(payload) {
      return (payload != null ? payload.eventId : void 0) || (payload != null ? payload.id : void 0) || (payload != null ? payload.title : void 0) || null;
    }
  },
  {
    trigger: 'calendar:event.updated',
    action: 'notifications:publish',
    scope: 'calendar',
    text: function(payload) {
      return `O compromisso ${(payload != null ? payload.title : void 0) || (payload != null ? payload.eventId : void 0) || (payload != null ? payload.id : void 0) || 'sem título'} foi alterado. Queres que eu avise os participantes?`;
    },
    ref: function(payload) {
      return (payload != null ? payload.eventId : void 0) || (payload != null ? payload.id : void 0) || (payload != null ? payload.title : void 0) || null;
    }
  }
];

createSuggestionStore = function(ownerId) {
  var byKey, suggestions;
  if (!isNonEmptyString(ownerId)) {
    fail('PROACTIVE_OWNER_REQUIRED', 'minimous.proactive: ownerId é obrigatório.');
  }
  suggestions = new Map();
  byKey = new Map();
  return {ownerId, suggestions, byKey};
};

getSuggestion = function(store, suggestionId) {
  return store.suggestions.get(suggestionId);
};

listSuggestions = function(store) {
  return [...store.suggestions.values()];
};

listPending = function(store) {
  return listSuggestions(store).filter(function(s) {
    return s.status === SUGGESTION_STATUS.PENDING;
  });
};

// Cria (ou devolve, se duplicada) uma sugestão. `input`:
// {triggerEvent, text, action, scope?, payload?, idempotencyKey?}
// Sem `idempotencyKey`, deriva-se de triggerEvent + referência do
// payload. A chave é o que impede a mesma sugestão de se repetir.
suggest = function(store, input = {}, deps = {}) {
  var emit, existing, key, now, ref, ref1, ref2, ref3, ref4, suggestion;
  emit = deps.emit || noop;
  if (!isNonEmptyString(input.triggerEvent)) {
    fail('PROACTIVE_TRIGGER_REQUIRED', 'minimous.proactive: triggerEvent é obrigatório.');
  }
  if (!isNonEmptyString(input.text)) {
    fail('PROACTIVE_TEXT_REQUIRED', 'minimous.proactive: text é obrigatório.');
  }
  if (!isNonEmptyString(input.action)) {
    fail('PROACTIVE_ACTION_REQUIRED', 'minimous.proactive: action é obrigatória.');
  }
  ref = ((ref1 = input.payload) != null ? ref1.id : void 0) || ((ref2 = input.payload) != null ? ref2.taskId : void 0) || ((ref3 = input.payload) != null ? ref3.eventId : void 0) || ((ref4 = input.payload) != null ? ref4.title : void 0) || null;
  key = input.idempotencyKey || `${input.triggerEvent}:${ref || 'unknown'}`;
  existing = store.byKey.get(key);
  if (existing) {
    return {
      suggestion: existing,
      duplicate: true
    };
  }
  now = new Date().toISOString();
  suggestion = {
    id: randomUUID(),
    ownerId: store.ownerId,
    triggerEvent: input.triggerEvent,
    text: input.text,
    action: input.action,
    scope: input.scope || null,
    payload: input.payload || null,
    idempotencyKey: key,
    status: SUGGESTION_STATUS.PENDING,
    receiptId: null,
    createdAt: now,
    updatedAt: now
  };
  store.suggestions.set(suggestion.id, suggestion);
  store.byKey.set(key, suggestion);
  emit(EVENTS.CREATED, {
    ownerId: store.ownerId,
    suggestionId: suggestion.id,
    triggerEvent: input.triggerEvent,
    text: input.text,
    action: input.action,
    scope: input.scope || null,
    createdAt: now
  });
  return {
    suggestion,
    duplicate: false
  };
};

// Observa um evento do barramento. Sem regra para o evento, não há
// sugestão (devolve null) — observar é barato, sugerir é seletivo.
// Com regra, delega em `suggest` (com dedupe por idempotencyKey).
observe = function(store, event, deps = {}) {
  var payload, rule;
  if (!(event && isNonEmptyString(event.name))) {
    return null;
  }
  rule = RULES.find(function(r) {
    return r.trigger === event.name;
  });
  if (!rule) {
    return null;
  }
  payload = event.payload || {};
  return suggest(store, {
    triggerEvent: event.name,
    text: rule.text(payload),
    action: rule.action,
    scope: rule.scope,
    payload: payload,
    idempotencyKey: `${event.name}:${rule.ref(payload) || 'unknown'}`
  }, deps);
};

// Resolve uma sugestão pendente (ou bloqueada, para retomar depois da
// aprovação). `decision` é 'approve' ou 'reject'.
// - 'reject': marca 'rejected', emite resolved com outcome 'rejected'.
// - 'approve': exige recibo ANTES de executar. Sem recibo, marca
//   'blocked', emite resolved com outcome 'blocked' e relança o erro
//   GOVERNANCE_BLOCKED — o `execute` nunca corre. Com recibo, executa
//   (uma vez), marca 'executed' e emite resolved com outcome
//   'executed' e o receiptId.
// `deps` recebe `requireReceipt` (governance.requireReceipt ligado ao
// grantStore) e `execute` (a ação em si, injetada). Sem `execute`, nem
// se pede o recibo: falhar cedo evita consumir uma concessão 'once'
// para uma execução que não ia acontecer.
resolve = async function(store, suggestionId, decision, deps = {}) {
  var emit, err, execute, now, receipt, ref1, requireReceipt, suggestion;
  if (decision !== 'approve' && decision !== 'reject') {
    fail('PROACTIVE_DECISION_REQUIRED', "minimous.proactive: decision deve ser 'approve' ou 'reject'.");
  }
  suggestion = getSuggestion(store, suggestionId);
  if (!suggestion) {
    fail('PROACTIVE_SUGGESTION_NOT_FOUND', `minimous.proactive: sugestão não encontrada: ${suggestionId}.`);
  }
  if ((ref1 = suggestion.status) === SUGGESTION_STATUS.EXECUTED || ref1 === SUGGESTION_STATUS.REJECTED) {
    fail('PROACTIVE_ALREADY_RESOLVED', `minimous.proactive: sugestão ${suggestionId} já está ${suggestion.status}.`);
  }
  emit = deps.emit || noop;
  now = new Date().toISOString();
  if (decision === 'reject') {
    suggestion.status = SUGGESTION_STATUS.REJECTED;
    suggestion.updatedAt = now;
    emit(EVENTS.RESOLVED, {
      ownerId: store.ownerId,
      suggestionId: suggestion.id,
      outcome: 'rejected',
      receiptId: null,
      resolvedAt: now
    });
    return {
      suggestion,
      outcome: 'rejected',
      receiptId: null
    };
  }
  execute = deps.execute || null;
  if (typeof execute !== 'function') {
    fail('PROACTIVE_NO_EXECUTOR', 'minimous.proactive: sem executor para a ação — nada executa sem um caminho de execução injetado.');
  }
  requireReceipt = deps.requireReceipt || null;
  if (typeof requireReceipt !== 'function') {
    fail('PROACTIVE_NO_GOVERNANCE', 'minimous.proactive: sem governança injetada — nada executa sem recibo.');
  }
  try {
    receipt = (await requireReceipt({
      action: suggestion.action,
      scope: suggestion.scope
    }));
  } catch (error) {
    err = error;
    // Bloqueio registado pela governança (ver listBlocks): a ação não
    // aconteceu. A sugestão fica 'blocked' e pode ser retomada depois
    // de o dono aprovar — o erro propaga para quem chamou saber.
    suggestion.status = SUGGESTION_STATUS.BLOCKED;
    suggestion.updatedAt = now;
    emit(EVENTS.RESOLVED, {
      ownerId: store.ownerId,
      suggestionId: suggestion.id,
      outcome: 'blocked',
      receiptId: null,
      resolvedAt: now
    });
    throw err;
  }
  await execute(suggestion, receipt);
  suggestion.status = SUGGESTION_STATUS.EXECUTED;
  suggestion.receiptId = receipt.receiptId || null;
  suggestion.updatedAt = now;
  emit(EVENTS.RESOLVED, {
    ownerId: store.ownerId,
    suggestionId: suggestion.id,
    outcome: 'executed',
    receiptId: suggestion.receiptId,
    resolvedAt: now
  });
  return {
    suggestion,
    outcome: 'executed',
    receiptId: suggestion.receiptId
  };
};

// Sugere uma ação de dispositivo como sugestão governada — o Minimous
// orquestra, não controla. `input`: {device: 'desktop'|'phone', verb,
// target?, text?, scope?, payload?}. A ação é
// `desktop-control:<verb>` ou `hermes:<verb>`; a execução passa pelo
// mesmo `resolve` (recibo + executor injetado). Sem `verb`, recusa.
suggestDeviceAction = function(store, input = {}, deps = {}) {
  var device, pkg, target;
  device = input.device || 'desktop';
  if (device !== 'desktop' && device !== 'phone') {
    fail('PROACTIVE_DEVICE_UNKNOWN', "minimous.proactive: device deve ser 'desktop' ou 'phone'.");
  }
  if (!isNonEmptyString(input.verb)) {
    fail('PROACTIVE_VERB_REQUIRED', 'minimous.proactive: verb é obrigatório (ex.: open-app, lock-screen, send-message).');
  }
  pkg = device === 'phone' ? DEVICE_PACKAGES.PHONE : DEVICE_PACKAGES.DESKTOP;
  target = input.target || device;
  return suggest(store, {
    triggerEvent: 'minimous:device.requested',
    text: input.text || `Executar ${input.verb} em ${target}?`,
    action: `${pkg}:${input.verb}`,
    scope: input.scope || `device:${target}`,
    payload: input.payload || {
      device,
      verb: input.verb,
      target
    },
    idempotencyKey: input.idempotencyKey || `device:${device}:${input.verb}:${target}`
  }, deps);
};

module.exports = {EVENTS, SUGGESTION_STATUS, DEVICE_PACKAGES, RULES, createSuggestionStore, getSuggestion, listSuggestions, listPending, suggest, observe, resolve, suggestDeviceAction};
