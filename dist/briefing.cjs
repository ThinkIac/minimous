  // minimous.briefing — briefing matinal como pacote

  // Fase 2. O briefing matinal deixa de ser um cron externo e passa a ser
  // um módulo do pacote: agrega PRs e CI (pacote `github`), tasks (pacote
  // `tasks`), eventos do calendário (`calendar:event.*`) e pendências
  // (aprovações por decidir na governança) e emite
  // `minimous:briefing.ready` com o briefing estruturado:
  //   sections.changed  — o que mudou nas últimas 24 h (PRs, tasks)
  //   sections.ci       — CI verde/vermelho, por repo
  //   sections.pending  — tasks abertas, PRs abertos, aprovações pendentes
  //   sections.nextStep — o próximo passo sugerido (um só, o mais urgente)

  // Orquestra via eventos e proxies do host — nunca por import direto
  // entre pacotes. As fontes são injetadas (deps.sources): cada fonte é
  // uma função async que devolve uma lista bruta; o módulo normaliza.
  // Fonte ausente ou com erro não quebra o briefing: a secção fica vazia
  // e a fonte é assinalada em `sourcesUnavailable` — o briefing nunca
  // inventa dados nem esconde que uma fonte falhou.

  // Dependências injetadas (nunca importadas):
  // - store: createBriefingStore() — o estado. Trocar o store por um
  //   adaptador persistente não muda este módulo.
  // - emit(eventName, payload): função do host que publica o evento no
  //   barramento com envelope canônico e recibo (kernel Lógos).
  // - sources: {pullRequests, ciRuns, tasks, calendarEvents,
  //   pendingApprovals} — cada uma é uma função async (input) -> [raw].
  //   No host, estas funções são adaptadores sobre host.getProxy
  //   (ver index.type); nos testes, são duplos locais.
var CI_GREEN, CI_PENDING, CI_RED, EVENTS, MAX_LIST_ITEMS, TASK_DONE, computeNextStep, createBriefingStore, fail, fetchSource, generateBriefing, getBriefing, isNonEmptyString, listBriefings, noop, normApproval, normCalendarEvent, normCiRun, normPullRequest, normTask, randomUUID, summarizeCi, withinWindow,
  indexOf = [].indexOf;

({randomUUID} = require('node:crypto'));

EVENTS = {
  BRIEFING_READY: 'minimous:briefing.ready'
};

CI_GREEN = ['success', 'succeeded'];

CI_RED = ['failure', 'failed', 'error', 'cancelled', 'timed_out'];

CI_PENDING = ['pending', 'in_progress', 'queued', 'running', 'waiting'];

TASK_DONE = ['done', 'completed', 'closed'];

MAX_LIST_ITEMS = 10;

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

createBriefingStore = function() {
  var briefings;
  briefings = new Map();
  return {briefings};
};

// --- Normalização (as fontes devolvem o formato bruto do pacote) ---
normPullRequest = function(raw) {
  var merged, state;
  merged = raw.merged === true || raw.state === 'merged';
  state = merged ? 'merged' : raw.state || 'open';
  return {
    repo: raw.repo || raw.repository || raw.repositoryName || null,
    number: raw.number !== void 0 ? raw.number : raw.id,
    title: raw.title || '(sem título)',
    state: state,
    author: raw.author || raw.user || null,
    updatedAt: raw.updatedAt || raw.updated_at || raw.createdAt || raw.created_at || null
  };
};

normCiRun = function(raw) {
  return {
    repo: raw.repo || raw.repository || raw.repositoryName || null,
    workflow: raw.workflow || raw.name || null,
    branch: raw.branch || raw.head_branch || null,
    status: (raw.status || raw.conclusion || 'unknown').toString().toLowerCase(),
    updatedAt: raw.updatedAt || raw.updated_at || null
  };
};

normTask = function(raw) {
  return {
    id: raw.id,
    title: raw.title || '(sem título)',
    board: raw.board || raw.boardId || null,
    status: (raw.status || 'todo').toString().toLowerCase(),
    updatedAt: raw.updatedAt || raw.updated_at || null
  };
};

normCalendarEvent = function(raw) {
  return {
    id: raw.id,
    title: raw.title || raw.summary || '(sem título)',
    startAt: raw.startAt || raw.start || null,
    endAt: raw.endAt || raw.end || null
  };
};

normApproval = function(raw) {
  return {
    id: raw.id,
    action: raw.action || null,
    scope: raw.scope || null,
    requestedAt: raw.requestedAt || raw.createdAt || null
  };
};

// --- Agregação ---

// Busca uma fonte sem deixar que a falha dela quebre o briefing.
fetchSource = async function(name, fn, input) {
  var err, items, result;
  if (typeof fn !== 'function') {
    return {
      name,
      ok: false,
      items: [],
      reason: 'SOURCE_NOT_CONFIGURED'
    };
  }
  try {
    result = (await fn(input));
    items = Array.isArray(result) ? result : [];
    return {
      name,
      ok: true,
      items,
      reason: null
    };
  } catch (error) {
    err = error;
    return {
      name,
      ok: false,
      items: [],
      reason: 'SOURCE_ERROR',
      error: err.message
    };
  }
};

withinWindow = function(iso, since) {
  if (!iso) {
    return false;
  }
  return Date.parse(iso) >= since;
};

summarizeCi = function(runs) {
  var green, i, label, len, pending, red, ref, ref1, ref2, run, status;
  green = [];
  red = [];
  pending = [];
  for (i = 0, len = runs.length; i < len; i++) {
    run = runs[i];
    label = run.repo || run.workflow || '(sem repo)';
    if (ref = run.status, indexOf.call(CI_RED, ref) >= 0) {
      if (!red.some(function(r) {
        return r.repo === run.repo && r.workflow === run.workflow;
      })) {
        red.push(run);
      }
    } else if (ref1 = run.status, indexOf.call(CI_GREEN, ref1) >= 0) {
      if (indexOf.call(green, label) < 0) {
        green.push(label);
      }
    } else if (ref2 = run.status, indexOf.call(CI_PENDING, ref2) >= 0) {
      if (indexOf.call(pending, label) < 0) {
        pending.push(label);
      }
    }
  }
  status = red.length > 0 ? 'red' : green.length > 0 ? 'green' : 'unknown';
  return {status, green, red, pending};
};

// O próximo passo é UM só, pela ordem de urgência: CI vermelho, depois
// a task aberta mais antiga, depois o primeiro evento do dia.
computeNextStep = function(ci, openTasks, todaysEvents) {
  var first, oldest, time;
  if (ci.red.length > 0) {
    first = ci.red[0];
    return {
      kind: 'ci',
      text: `Corrigir o CI de ${first.repo || 'repo desconhecido'}${first.workflow ? ` (${first.workflow})` : ''} — está vermelho.`
    };
  }
  if (openTasks.length > 0) {
    oldest = openTasks[0];
    return {
      kind: 'task',
      text: `Avançar a task \"${oldest.title}\"${oldest.board ? ` no board ${oldest.board}` : ''}.`
    };
  }
  if (todaysEvents.length > 0) {
    first = todaysEvents[0];
    time = first.startAt ? ` às ${first.startAt.slice(11, 16)}` : '';
    return {
      kind: 'calendar',
      text: `Preparar \"${first.title}\"${time}.`
    };
  }
  return {
    kind: 'none',
    text: 'Nada pendente — dia livre.'
  };
};

// Gera o briefing do dia e emite minimous:briefing.ready.
// input: {ownerId, date?} — date 'YYYY-MM-DD', por omissão hoje (UTC).
// deps: {emit, sources}.
generateBriefing = async function(store, input = {}, deps = {}) {
  var approvals, briefing, byName, changedPRs, changedTasks, ci, ciRuns, date, dayStart, e, emit, events, f, fetched, i, len, now, openPRs, openTasks, ownerId, pr, prs, sections, since, sourceInput, sources, sourcesUnavailable, t, tasks, todaysEvents;
  emit = deps.emit || noop;
  sources = deps.sources || {};
  if (!isNonEmptyString(input != null ? input.ownerId : void 0)) {
    fail('BRIEFING_OWNER_REQUIRED', 'minimous.briefing: ownerId é obrigatório.');
  }
  ownerId = input.ownerId;
  date = input.date || new Date().toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    fail('BRIEFING_DATE_INVALID', `minimous.briefing: date inválida: ${date}.`);
  }
  dayStart = Date.parse(`${date}T00:00:00.000Z`);
  since = dayStart - 24 * 60 * 60 * 1000;
  sourceInput = {
    date,
    since: new Date(since).toISOString()
  };
  fetched = (await Promise.all([fetchSource('github:pullRequests', sources.pullRequests, sourceInput), fetchSource('github:ciRuns', sources.ciRuns, sourceInput), fetchSource('tasks', sources.tasks, sourceInput), fetchSource('calendar', sources.calendarEvents, sourceInput), fetchSource('governance:pendingApprovals', sources.pendingApprovals, sourceInput)]));
  byName = {};
  for (i = 0, len = fetched.length; i < len; i++) {
    f = fetched[i];
    byName[f.name] = f;
  }
  sourcesUnavailable = (function() {
    var j, len1, results;
    results = [];
    for (j = 0, len1 = fetched.length; j < len1; j++) {
      f = fetched[j];
      if (!f.ok) {
        results.push(f.name);
      }
    }
    return results;
  })();
  prs = byName['github:pullRequests'].items.map(normPullRequest);
  ciRuns = byName['github:ciRuns'].items.map(normCiRun);
  tasks = byName['tasks'].items.map(normTask);
  events = byName['calendar'].items.map(normCalendarEvent);
  approvals = byName['governance:pendingApprovals'].items.map(normApproval);
  changedPRs = (function() {
    var j, len1, results;
    results = [];
    for (j = 0, len1 = prs.length; j < len1; j++) {
      pr = prs[j];
      if (withinWindow(pr.updatedAt, since)) {
        results.push(pr);
      }
    }
    return results;
  })();
  changedTasks = (function() {
    var j, len1, results;
    results = [];
    for (j = 0, len1 = tasks.length; j < len1; j++) {
      t = tasks[j];
      if (withinWindow(t.updatedAt, since)) {
        results.push(t);
      }
    }
    return results;
  })();
  ci = summarizeCi(ciRuns);
  openTasks = ((function() {
    var j, len1, ref, results;
    results = [];
    for (j = 0, len1 = tasks.length; j < len1; j++) {
      t = tasks[j];
      if (ref = t.status, indexOf.call(TASK_DONE, ref) < 0) {
        results.push(t);
      }
    }
    return results;
  })()).sort(function(a, b) {
    return Date.parse(a.updatedAt || 0) - Date.parse(b.updatedAt || 0);
  });
  openPRs = (function() {
    var j, len1, results;
    results = [];
    for (j = 0, len1 = prs.length; j < len1; j++) {
      pr = prs[j];
      if (pr.state === 'open') {
        results.push(pr);
      }
    }
    return results;
  })();
  todaysEvents = ((function() {
    var j, len1, results;
    results = [];
    for (j = 0, len1 = events.length; j < len1; j++) {
      e = events[j];
      if (!e.startAt || e.startAt.slice(0, 10) === date) {
        results.push(e);
      }
    }
    return results;
  })()).sort(function(a, b) {
    return (a.startAt || '').localeCompare(b.startAt || '');
  });
  sections = {
    changed: {
      since: new Date(since).toISOString(),
      pullRequests: {
        opened: ((function() {
          var j, len1, results;
          results = [];
          for (j = 0, len1 = changedPRs.length; j < len1; j++) {
            pr = changedPRs[j];
            if (pr.state === 'open') {
              results.push(pr);
            }
          }
          return results;
        })()).length,
        merged: ((function() {
          var j, len1, results;
          results = [];
          for (j = 0, len1 = changedPRs.length; j < len1; j++) {
            pr = changedPRs[j];
            if (pr.state === 'merged') {
              results.push(pr);
            }
          }
          return results;
        })()).length,
        items: changedPRs.slice(0, MAX_LIST_ITEMS)
      },
      tasks: {
        updated: changedTasks.length,
        items: changedTasks.slice(0, MAX_LIST_ITEMS)
      }
    },
    ci: ci,
    pending: {
      tasks: {
        count: openTasks.length,
        items: openTasks.slice(0, MAX_LIST_ITEMS)
      },
      pullRequests: {
        count: openPRs.length,
        items: openPRs.slice(0, MAX_LIST_ITEMS)
      },
      approvals: {
        count: approvals.length,
        items: approvals.slice(0, MAX_LIST_ITEMS)
      }
    },
    calendar: {
      date: date,
      eventCount: todaysEvents.length,
      events: todaysEvents.slice(0, MAX_LIST_ITEMS)
    },
    nextStep: computeNextStep(ci, openTasks, todaysEvents)
  };
  now = new Date().toISOString();
  briefing = {
    id: randomUUID(),
    ownerId: ownerId,
    date: date,
    generatedAt: now,
    sections: sections,
    sourcesUnavailable: sourcesUnavailable
  };
  store.briefings.set(briefing.id, briefing);
  emit(EVENTS.BRIEFING_READY, {
    ownerId: ownerId,
    date: date,
    generatedAt: now,
    sections: sections
  });
  return briefing;
};

getBriefing = function(store, briefingId) {
  return store.briefings.get(briefingId);
};

listBriefings = function(store) {
  return [...store.briefings.values()];
};

module.exports = {EVENTS, CI_GREEN, CI_RED, CI_PENDING, createBriefingStore, generateBriefing, getBriefing, listBriefings};
