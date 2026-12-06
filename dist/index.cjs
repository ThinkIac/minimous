// minimous — ponto de entrada do pacote

// Fases 0–4 (unificado 2026-12-06). Regista o módulo no host Lógos e
// liga todos os módulos: fundação (Fase 0: session, identity,
// governance), memória e calendário (Fase 1: memory, schedule),
// briefing/inbox/reminders (Fase 2), proatividade/docs/conhecimento
// (Fase 3: proactive, docs, knowledge) e metas/voz/feed (Fase 4:
// goals, voice, feed). Nada da Fase 5 (reservas/compras) entra aqui.

// O pacote NÃO importa 'logos' no topo: o host é injetado em
// provideMinimous(host). Sem host, os módulos puros continuam usáveis
// diretamente (require './session', './identity', './governance',
// './memory', './schedule', './briefing', './inbox', './reminders',
// './proactive', './docs', './knowledge', './goals', './voice',
// './feed') — é assim que os testes correm, sem runtime.

// No host, os eventos saem pelo barramento com envelope canônico: o
// `emit` aqui delega para host.dispatchEvent quando existe e, se não
// existir, para host.emit. Sem nenhum dos dois, os eventos ficam
// registados no log do host e nada é despachado em silêncio.

// Eventos do calendar: quando o host (ou o `logos` do kernel) expõe
// `on`, o módulo subscreve `calendar:event.created/updated/deleted` e
// encaminha cada evento para o schedule de TODAS as instâncias vivas
// (o payload do calendar não traz ownerId — um perfil tem um dono).
// Sem `on`, o schedule continua a funcionar via applyCalendarEvent e
// refreshDay; a subscrição automática é que fica por ligar (ver
// docs/contracts.md §8).

// Decisões do merge (ver relatório de integração):
// - Um só conjunto de ajudantes de proxy (`getProxySafe` + `firstFn`
//   + `wrapFn`, da Fase 2 — o mais geral): resolve o primeiro método
//   existente de uma lista de candidatos, ligado ao proxy, sem
//   rebentar quando o pacote não está instalado. Substitui o
//   `resolveProxyMethod` da Fase 1 e o `bindFirstMethod` da Fase 3,
//   que faziam o mesmo com nomes diferentes.
// - As listas de candidatos são a UNIÃO das 4 fases (a variante mais
//   defensiva): p. ex. o calendar aceita `listEvents`,
//   `calendar_listEvents`, `getEvents` e `list` em todo o lado.
// - Em `api.createMinimous`, os adaptadores do host entram primeiro e
//   as opções explícitas do chamador sobrepõem-se (padrão da Fase 3);
//   só o barramento e os sinks do host (`emit`, `memoryRemember`,
//   `memoryForget`, `calendarListEvents`, `hostGovernance`) vencem
//   sempre, porque a instância criada pelo host tem de despachar no
//   barramento do host.
// - O `scheduleReminder` da Fase 4 (check-in das metas) já não fica a
//   null: por omissão cria um lembrete no `minimous.reminders` (Fase 2)
//   — era o buraco que a Fase 4 deixou aberto por o reminders ainda
//   não existir nesse staging. Um `scheduleReminder` injetado continua
//   a vencer o omisso.
var PACKAGE_NAME, PACKAGE_VERSION, briefing, buildBriefingSources, buildFlowsAdapter, buildInboxSenders, createMinimous, docs, feed, firstFn, getProxySafe, goals, governance, identity, inbox, knowledge, memory, proactive, provideMinimous, reminders, schedule, session, voice, wrapFn;

session = require('./session.cjs');

identity = require('./identity.cjs');

governance = require('./governance.cjs');

memory = require('./memory.cjs');

schedule = require('./schedule.cjs');

briefing = require('./briefing.cjs');

inbox = require('./inbox.cjs');

reminders = require('./reminders.cjs');

proactive = require('./proactive.cjs');

docs = require('./docs.cjs');

knowledge = require('./knowledge.cjs');

goals = require('./goals.cjs');

voice = require('./voice.cjs');

feed = require('./feed.cjs');

PACKAGE_NAME = 'minimous';

PACKAGE_VERSION = '0.2.0';

// Devolve o proxy de um pacote sem rebentar quando o host não tem
// getProxy ou o pacote não está instalado.
getProxySafe = function(host, name) {
  if (!(host && typeof host.getProxy === 'function')) {
    return null;
  }
  try {
    return host.getProxy(name);
  } catch (error) {
    return null;
  }
};

// Devolve o primeiro método existente do proxy, ligado a ele (para o
// `this` não se perder). Sem proxy ou sem método, devolve null.
firstFn = function(proxy, names) {
  var fn, i, len, name;
  if (!proxy) {
    return null;
  }
  for (i = 0, len = names.length; i < len; i++) {
    name = names[i];
    fn = proxy[name];
    if (typeof fn === 'function') {
      return fn.bind(proxy);
    }
  }
  return null;
};

// Envolve uma função de proxy para receber sempre um só objeto de
// entrada (a forma que os módulos do Minimous usam).
wrapFn = function(fn) {
  if (fn) {
    return function(input) {
      return fn(input);
    };
  } else {
    return null;
  }
};

// Cria uma instância do Minimous para um dono. É a fábrica usada pelo
// host e pelos testes: sem efeitos externos, só estado em memória.
createMinimous = function(options = {}) {
  var briefingSources, briefingStore, calendarListEvents, docStore, docsDeps, emit, executeAction, feedInterests, feedStore, flowsAdapter, generateContent, goalStore, grantStore, hostGovernance, ident, inboxSenders, inboxStore, knowledgeDeps, memoryDeps, memoryForget, memoryRemember, memoryStore, ownerId, proactiveDeps, reminderStore, requireReceiptFn, saveFile, scheduleDeps, scheduleReminder, scheduleStore, searchFiles, searchNotes, searchSemantic, sessionStore, suggestionStore, synthesizeSpeech, timeZone, trackedRemember, voiceStore;
  ownerId = options.ownerId;
  if (!(typeof ownerId === 'string' && ownerId.length > 0)) {
    throw new Error('minimous: ownerId é obrigatório.');
  }
  emit = options.emit || (function() {});
  memoryRemember = options.memoryRemember || null;
  memoryForget = options.memoryForget || null;
  calendarListEvents = options.calendarListEvents || null;
  hostGovernance = options.hostGovernance || null;
  sessionStore = session.createSessionStore();
  grantStore = governance.createGrantStore();
  memoryStore = memory.createMemoryStore();
  scheduleStore = schedule.createScheduleStore();
  briefingStore = briefing.createBriefingStore();
  inboxStore = inbox.createInboxStore();
  reminderStore = reminders.createReminderStore();
  suggestionStore = proactive.createSuggestionStore(ownerId);
  docStore = docs.createDocStore(ownerId);
  goalStore = goals.createGoalStore();
  voiceStore = voice.createVoiceStore();
  feedStore = feed.createFeedStore();
  ident = identity.createIdentity(options.owner || {
    id: ownerId,
    displayName: ownerId
  });
  timeZone = ident.preferences.timezone || schedule.DEFAULT_TIMEZONE;
  session.ensureDefault(sessionStore, ownerId);
  // O merge da sessão promove factos via sink; marcar esses factos no
  // memoryStore evita que a consolidação diária os re-promova. Só se
  // marca quando o sink correu — sem sink, nada é marcado.
  trackedRemember = null;
  if (memoryRemember) {
    trackedRemember = async function(fact) {
      await memoryRemember(fact);
      return memory.notePromoted(memoryStore, fact);
    };
  }
  memoryDeps = {
    emit,
    memoryRemember: trackedRemember,
    memoryForget,
    ownerId
  };
  scheduleDeps = {emit, calendarListEvents, ownerId, timeZone};
  briefingSources = options.briefingSources || null;
  inboxSenders = options.inboxSenders || null;
  flowsAdapter = options.flows || null;
  generateContent = options.generateContent || null;
  saveFile = options.saveFile || null;
  searchFiles = options.searchFiles || null;
  searchNotes = options.searchNotes || null;
  searchSemantic = options.searchSemantic || null;
  synthesizeSpeech = options.synthesizeSpeech || null;
  feedInterests = options.feedInterests || [];
  // O requireReceipt da instância é o que o inbox e o proactive usam
  // para enviar/executar: a governança decide (host) ou o registo
  // local fail-closed (sem host).
  requireReceiptFn = function(input) {
    return governance.requireReceipt(grantStore, input, hostGovernance);
  };
  // Execução de uma sugestão aprovada: sem executor injetado, a ação
  // é despachada no barramento com o receiptId — o pacote destino é
  // que a executa. O recibo já foi exigido antes de chegar aqui.
  executeAction = options.executeAction || (function(suggestion, receipt) {
    return emit(suggestion.action, {
      suggestionId: suggestion.id,
      scope: suggestion.scope,
      payload: suggestion.payload,
      receiptId: receipt.receiptId
    });
  });
  proactiveDeps = {
    emit,
    requireReceipt: requireReceiptFn,
    execute: executeAction
  };
  docsDeps = {emit, generateContent, saveFile};
  knowledgeDeps = {searchFiles, searchNotes, searchSemantic};
  // Check-in das metas (Fase 4) → lembrete no reminders (Fase 2):
  // por omissão, o lembrete é criado no store local (e agendado no
  // flows quando houver adaptador). Um sink injetado vence o omisso.
  scheduleReminder = options.scheduleReminder || (function(reminder) {
    return reminders.createReminder(reminderStore, {
      ownerId: reminder.ownerId || ownerId,
      text: reminder.text,
      dueAt: reminder.dueAt
    }, {
      flows: flowsAdapter
    });
  });
  return {
    package: PACKAGE_NAME,
    version: PACKAGE_VERSION,
    ownerId,
    identity: ident,
    sessionStore,
    grantStore,
    memoryStore,
    scheduleStore,
    briefingStore,
    inboxStore,
    reminderStore,
    suggestionStore,
    docStore,
    goalStore,
    voiceStore,
    feedStore,
    emit,
    memoryRemember,
    memoryForget,
    calendarListEvents,
    hostGovernance,
    timeZone,
    synthesizeSpeech,
    scheduleReminder,
    // Atalhos ligados à instância (o store já vai dentro).
    ensureDefault: function() {
      return session.ensureDefault(sessionStore, ownerId);
    },
    getDefault: function() {
      return session.getDefault(sessionStore);
    },
    getSession: function(sessionId) {
      return session.getSession(sessionStore, sessionId);
    },
    listSessions: function() {
      return session.listSessions(sessionStore);
    },
    branch: function(input) {
      return session.branch(sessionStore, input, {emit});
    },
    appendContext: function(sessionId, entry) {
      return session.appendContext(sessionStore, sessionId, entry);
    },
    merge: function(sessionId) {
      return session.merge(sessionStore, sessionId, {
        emit,
        memoryRemember: trackedRemember
      });
    },
    closeSession: function(sessionId) {
      return session.closeSession(sessionStore, sessionId);
    },
    deleteSession: function(sessionId) {
      return session.deleteSession(sessionStore, sessionId);
    },
    requireReceipt: function(input) {
      return governance.requireReceipt(grantStore, input, hostGovernance);
    },
    grantOnce: function(input) {
      return governance.grantOnce(grantStore, input);
    },
    grantAlways: function(input) {
      return governance.grantAlways(grantStore, input);
    },
    revokeGrant: function(grantId) {
      return governance.revoke(grantStore, grantId);
    },
    listGrants: function() {
      return governance.listGrants(grantStore);
    },
    listBlocks: function() {
      return governance.listBlocks(grantStore);
    },
    // Fase 1 — memória.
    consolidateMemory: function(input) {
      return memory.consolidate(memoryStore, {...input, ownerId}, memoryDeps);
    },
    consolidateSessionSummary: function(summary) {
      return memory.consolidateSession(memoryStore, summary, memoryDeps);
    },
    listPromotedFacts: function() {
      return memory.listPromoted(memoryStore);
    },
    hasPromotedFact: function(text) {
      return memory.hasFact(memoryStore, text);
    },
    forgetFact: function(text) {
      return memory.forgetFact(memoryStore, text, {memoryForget});
    },
    listConsolidations: function() {
      return memory.listConsolidations(memoryStore);
    },
    // Fase 1 — calendário.
    applyCalendarEvent: function(eventName, payload) {
      return schedule.applyCalendarEvent(scheduleStore, eventName, payload);
    },
    getCalendarEvent: function(eventId) {
      return schedule.getEvent(scheduleStore, eventId);
    },
    listDayEvents: function(date, opts) {
      return schedule.listDayEvents(scheduleStore, date, {timeZone, ...opts});
    },
    dayReady: function(input) {
      return schedule.dayReady(scheduleStore, {...input, ownerId}, scheduleDeps);
    },
    whatDoIHaveToday: function(input) {
      return schedule.whatDoIHaveToday(scheduleStore, {...input, ownerId}, scheduleDeps);
    },
    refreshDay: function(input) {
      return schedule.refreshDay(scheduleStore, {...input, ownerId}, scheduleDeps);
    },
    // Fase 2 — briefing, inbox, reminders.
    generateBriefing: function(input = {}) {
      return briefing.generateBriefing(briefingStore, {...input, ownerId}, {
        emit,
        sources: briefingSources
      });
    },
    listBriefings: function() {
      return briefing.listBriefings(briefingStore);
    },
    triageInbox: function(item) {
      return inbox.triage(inboxStore, {...item, ownerId}, {emit});
    },
    listInbox: function() {
      return inbox.listTriaged(inboxStore);
    },
    sendInboxReply: function(itemId, text) {
      return inbox.sendReply(inboxStore, itemId, text, {
        requireReceipt: requireReceiptFn,
        senders: inboxSenders
      });
    },
    createReminder: function(input) {
      return reminders.createReminder(reminderStore, {...input, ownerId}, {
        flows: flowsAdapter
      });
    },
    listReminders: function() {
      return reminders.listReminders(reminderStore);
    },
    checkRemindersDue: function(now) {
      return reminders.checkDue(reminderStore, now || new Date(), {
        emit,
        ownerId,
        flows: flowsAdapter
      });
    },
    cancelReminder: function(reminderId) {
      return reminders.cancelReminder(reminderStore, reminderId, {
        flows: flowsAdapter
      });
    },
    // Fase 3 — proatividade (observar → sugerir → agir com aprovação).
    observe: function(event) {
      return proactive.observe(suggestionStore, event, {emit});
    },
    suggest: function(input) {
      return proactive.suggest(suggestionStore, input, {emit});
    },
    resolveSuggestion: function(suggestionId, decision) {
      return proactive.resolve(suggestionStore, suggestionId, decision, proactiveDeps);
    },
    getSuggestion: function(suggestionId) {
      return proactive.getSuggestion(suggestionStore, suggestionId);
    },
    listSuggestions: function() {
      return proactive.listSuggestions(suggestionStore);
    },
    listPendingSuggestions: function() {
      return proactive.listPending(suggestionStore);
    },
    suggestDeviceAction: function(input) {
      return proactive.suggestDeviceAction(suggestionStore, input, {emit});
    },
    // Fase 3 — documentos (orquestra agent.call_llm + file-manager).
    createDoc: function(input) {
      return docs.createDoc(docStore, input, docsDeps);
    },
    editDoc: function(docId, input) {
      return docs.editDoc(docStore, docId, input, docsDeps);
    },
    getDoc: function(docId) {
      return docs.getDoc(docStore, docId);
    },
    listDocs: function() {
      return docs.listDocs(docStore);
    },
    // Fase 3 — busca unificada (file-manager + notebook + embeddings).
    searchKnowledge: function(query) {
      return knowledge.search(query, knowledgeDeps);
    },
    // Fase 4 — goals: metas, progresso, check-ins, ligação a tasks.
    createGoal: function(input) {
      return goals.createGoal(goalStore, {...input, ownerId}, {emit});
    },
    getGoal: function(goalId) {
      return goals.getGoal(goalStore, goalId);
    },
    listGoals: function(status) {
      return goals.listGoals(goalStore, status);
    },
    recordGoalProgress: function(goalId, input) {
      return goals.recordProgress(goalStore, goalId, input, {emit});
    },
    completeGoal: function(goalId) {
      return goals.completeGoal(goalStore, goalId, {emit});
    },
    linkGoalTask: function(goalId, taskId) {
      return goals.linkTask(goalStore, goalId, taskId);
    },
    onTaskEvent: function(event) {
      return goals.onTaskEvent(goalStore, event, {emit});
    },
    checkInGoal: function(goalId) {
      return goals.checkIn(goalStore, goalId, {scheduleReminder});
    },
    listPendingCheckIns: function() {
      return goals.listPendingCheckIns(goalStore);
    },
    // Fase 4 — voice: narração do briefing e escuta.
    narrateBriefing: function(briefing, voiceName) {
      return voice.narrateBriefing(voiceStore, briefing, {
        emit,
        ownerId,
        synthesizeSpeech,
        voice: voiceName || ident.preferences.voice
      });
    },
    receiveTranscript: function(input) {
      return voice.receiveTranscript(voiceStore, input, {});
    },
    listNarrations: function() {
      return voice.listNarrations(voiceStore);
    },
    listVoiceCommands: function() {
      return voice.listCommands(voiceStore);
    },
    // Fase 4 — feed: curadoria do workspace.
    curateFeed: function(signals, limit) {
      return feed.curate(feedStore, signals, {
        emit,
        ownerId,
        interests: feedInterests,
        limit
      });
    },
    listCuratedFeed: function() {
      return feed.listCurated(feedStore);
    }
  };
};

// Adaptadores do host (Fase 2) — mapeiam os proxies dos pacotes para
// as funções que os módulos recebem por injeção. O Minimous nunca
// importa outro pacote: pede o proxy ao host e, se o método não
// existir, a fonte fica a null e o módulo assinala-a como indisponível
// (nunca inventa dados). Os nomes de método aqui são os esperados nos
// pacotes do workspace — por validar contra o runtime real (ver
// docs/contracts.md §9–§11): se um pacote expuser outro nome, basta
// acrescentá-lo à lista de candidatos.
buildBriefingSources = function(host) {
  var calendar, github, gov, tasks;
  github = getProxySafe(host, 'github');
  tasks = getProxySafe(host, 'tasks');
  calendar = getProxySafe(host, 'calendar');
  gov = getProxySafe(host, 'cognitive-governance');
  return {
    pullRequests: wrapFn(firstFn(github, ['listPullRequests', 'searchPullRequests', 'list'])),
    ciRuns: wrapFn(firstFn(github, ['listWorkflowRuns', 'listCheckRuns', 'listRuns'])),
    tasks: wrapFn(firstFn(tasks, ['listTasks', 'list'])),
    calendarEvents: wrapFn(firstFn(calendar, ['listEvents', 'calendar_listEvents', 'getEvents', 'list'])),
    pendingApprovals: wrapFn(firstFn(gov, ['listPending', 'listPendingApprovals', 'pending']))
  };
};

buildInboxSenders = function(host) {
  var email, instagram, whatsapp;
  email = getProxySafe(host, 'email-manager');
  whatsapp = getProxySafe(host, 'whatsapp-manager');
  instagram = getProxySafe(host, 'instagram-suite');
  return {
    email: wrapFn(firstFn(email, ['send', 'sendEmail'])),
    whatsapp: wrapFn(firstFn(whatsapp, ['sendMessage', 'send'])),
    instagram: wrapFn(firstFn(instagram, ['sendDirectMessage', 'sendMessage', 'send']))
  };
};

buildFlowsAdapter = function(host) {
  var cancelFn, flows, scheduleFn;
  flows = getProxySafe(host, 'flows');
  // Nomes locais com sufixo Fn: `schedule` é o módulo do calendário
  // (require no topo) e o compilador reutilizaria essa variável.
  scheduleFn = firstFn(flows, ['schedule', 'createFlow', 'run']);
  cancelFn = firstFn(flows, ['cancel', 'cancelFlow']);
  return {
    schedule: scheduleFn ? (function(job) {
      return scheduleFn(job);
    }) : null,
    cancel: cancelFn ? (function(reminderId) {
      return cancelFn(reminderId);
    }) : null
  };
};

provideMinimous = function(host) {
  /*
  @register module minimous
  @context capability
  */
  var briefingSources, calendarListEvents, calendarListFn, calendarOffs, callLlm, emit, flowsAdapter, generateContent, gov, hostGovernance, inboxSenders, instances, memoryForget, memoryForgetFn, memoryRemember, memoryRememberFn, saveFile, searchFiles, searchNotes, searchSemantic, subscribeCalendar, synthesizeSpeech;
  instances = new Map();
  emit = function(eventName, payload) {
    if (host && typeof host.dispatchEvent === 'function') {
      host.dispatchEvent(eventName, payload);
    } else if (host && typeof host.emit === 'function') {
      host.emit(eventName, payload);
    } else if (host && typeof host.log === 'function') {
      host.log(`[minimous] sem barramento para ${eventName}`);
    }
  };
  memoryRemember = null;
  memoryRememberFn = firstFn(getProxySafe(host, 'memory'), ['remember']);
  if (memoryRememberFn) {
    memoryRemember = function(fact) {
      return memoryRememberFn(fact);
    };
  }
  memoryForget = null;
  memoryForgetFn = firstFn(getProxySafe(host, 'memory'), ['forget']);
  if (memoryForgetFn) {
    memoryForget = function(fact) {
      return memoryForgetFn(fact);
    };
  }
  calendarListEvents = null;
  calendarListFn = firstFn(getProxySafe(host, 'calendar'), ['listEvents', 'calendar_listEvents', 'getEvents', 'list']);
  if (calendarListFn) {
    calendarListEvents = function(input) {
      return calendarListFn(input);
    };
  }
  hostGovernance = null;
  gov = getProxySafe(host, 'cognitive-governance');
  if (gov && typeof gov.requestApproval === 'function') {
    hostGovernance = gov;
  }
  briefingSources = buildBriefingSources(host);
  inboxSenders = buildInboxSenders(host);
  flowsAdapter = buildFlowsAdapter(host);
  // Fase 3 — adaptadores do host (só via proxies, nunca import direto).
  // Cada adaptador é opcional: sem o pacote no perfil, a função fica
  // null e o módulo degrada (docs sem file-manager regista sem path;
  // knowledge sem uma fonte ignora-a; sem nenhuma, a busca recusa).
  generateContent = null;
  saveFile = null;
  searchFiles = null;
  searchNotes = null;
  searchSemantic = null;
  callLlm = firstFn(getProxySafe(host, 'agent'), ['call_llm']);
  if (callLlm) {
    generateContent = async function(prompt) {
      var result;
      result = (await callLlm({prompt}));
      if (typeof result === 'string') {
        return result;
      } else {
        return (result != null ? result.text : void 0) || (result != null ? result.content : void 0) || null;
      }
    };
  }
  saveFile = firstFn(getProxySafe(host, 'file-manager'), ['writeFile', 'save', 'createFile', 'write']);
  searchFiles = firstFn(getProxySafe(host, 'file-manager'), ['search', 'searchFiles', 'find']);
  searchNotes = firstFn(getProxySafe(host, 'notebook'), ['search', 'searchNotes', 'find']);
  searchSemantic = firstFn(getProxySafe(host, 'embeddings'), ['search', 'semanticSearch', 'query']);
  // Fase 4 — TTS do pacote `elevenlabs`. O nome exato da tool varia
  // com a versão do pacote, por isso resolve-se por ordem de nomes
  // conhecidos e devolve-se null se nenhum existir: sem TTS, a
  // narração falha com erro explícito (ver voice.type) em vez de
  // fingir que narrou. Confirmar o nome real quando o pacote estiver
  // instalado no perfil (ver docs/contracts.md §16).
  synthesizeSpeech = firstFn(getProxySafe(host, 'elevenlabs'), ['synthesizeSpeech', 'textToSpeech', 'speak', 'tts']);
  // Subscrição dos eventos do calendar (Fase 1): `on` pode vir do host
  // ou do `logos` do kernel. Sem nenhum dos dois, regista-se o facto no
  // log e o schedule fica a depender de applyCalendarEvent/refreshDay.
  calendarOffs = [];
  subscribeCalendar = function() {
    var eventName, i, len, onFn, ref, subscribeOne;
    onFn = null;
    if (host && typeof host.on === 'function') {
      onFn = host.on.bind(host);
    } else {
      try {
        onFn = require('logos').on;
      } catch (error) {
        onFn = null;
      }
    }
    if (typeof onFn !== 'function') {
      return;
    }
    subscribeOne = function(eventName) {
      var err, unsubscribe;
      try {
        unsubscribe = onFn(eventName, function(payload) {
          instances.forEach(function(instance) {
            var err;
            try {
              return instance.applyCalendarEvent(eventName, payload);
            } catch (error) {
              err = error;
              if (host && typeof host.log === 'function') {
                return host.log(`[minimous] falha a aplicar ${eventName}: ${err.message}`);
              }
            }
          });
        });
        if (typeof unsubscribe === 'function') {
          calendarOffs.push(unsubscribe);
        }
      } catch (error) {
        err = error;
        if (host && typeof host.log === 'function') {
          host.log(`[minimous] sem subscrição de ${eventName}: ${err.message}`);
        }
      }
    };
    ref = [schedule.CALENDAR_EVENTS.CREATED, schedule.CALENDAR_EVENTS.UPDATED, schedule.CALENDAR_EVENTS.DELETED];
    for (i = 0, len = ref.length; i < len; i++) {
      eventName = ref[i];
      subscribeOne(eventName);
    }
  };
  subscribeCalendar();
  return {
    name: PACKAGE_NAME,
    phase: 'wire',
    requires: [],
    start: function() {},
    close: function() {
      var i, len, unsubscribe;
      for (i = 0, len = calendarOffs.length; i < len; i++) {
        unsubscribe = calendarOffs[i];
        try {
          unsubscribe();
        } catch (error) {
          continue;
        }
      }
      calendarOffs = [];
      instances.clear();
    },
    api: {
      createMinimous: function(options = {}) {
        var instance;
        instance = createMinimous({
          briefingSources,
          inboxSenders,
          flows: flowsAdapter,
          generateContent,
          saveFile,
          searchFiles,
          searchNotes,
          searchSemantic,
          synthesizeSpeech,
          ...options,
          emit,
          memoryRemember,
          memoryForget,
          calendarListEvents,
          hostGovernance
        });
        instances.set(instance.ownerId, instance);
        return instance;
      },
      getMinimous: function(ownerId) {
        return instances.get(ownerId);
      },
      session,
      identity,
      governance,
      memory,
      schedule,
      briefing,
      inbox,
      reminders,
      proactive,
      docs,
      knowledge,
      goals,
      voice,
      feed
    },
    install: function() {}
  };
};

module.exports = {
  createMinimous,
  provideMinimous,
  createRuntimeModule: provideMinimous,
  session,
  identity,
  governance,
  memory,
  schedule,
  briefing,
  inbox,
  reminders,
  proactive,
  docs,
  knowledge,
  goals,
  voice,
  feed,
  PACKAGE_NAME,
  PACKAGE_VERSION
};
