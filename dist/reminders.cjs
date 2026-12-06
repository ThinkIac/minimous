  // minimous.reminders — lembretes recorrentes sobre o pacote flows

  // Fase 2. Criar, listar, cancelar e disparar lembretes. Um lembrete é
  // {text, dueAt, recurrence: 'once' | 'daily' | 'weekly'}; quando vence,
  // `checkDue` emite `minimous:reminder.due` com o texto e a hora.

  // A recorrência é delegada ao pacote `flows` quando o host o injeta
  // (deps.flows: {schedule, cancel}): o flows agenda o próximo disparo e
  // o Minimous só guarda o estado. Sem flows, a recorrência é calculada
  // localmente no `checkDue` (avança dueAt até ao próximo slot futuro) —
  // o lembrete nunca se perde por falta do flows, nem dispara duas vezes
  // no mesmo instante: `checkDue` é idempotente por vencimento (um lembrete
  // 'once' passa a 'fired' e não volta a disparar; um recorrente avança
  // sempre para depois de `now`).

  // Dependências injetadas (nunca importadas):
  // - store: createReminderStore() — o estado. Trocar o store por um
  //   adaptador persistente não muda este módulo.
  // - emit(eventName, payload): função do host que publica o evento no
  //   barramento com envelope canônico e recibo (kernel Lógos).
  // - flows: {schedule, cancel} — adaptador opcional sobre
  //   host.getProxy('flows') (ver index.type). Falhar a agenda no flows
  //   não impede a criação: fica registado em `flowsScheduled: false`.
var EVENTS, RECURRENCES, RECURRENCE_MS, advanceDue, cancelReminder, checkDue, createReminder, createReminderStore, fail, getReminder, isNonEmptyString, listReminders, noop, randomUUID,
  indexOf = [].indexOf;

({randomUUID} = require('node:crypto'));

EVENTS = {
  REMINDER_DUE: 'minimous:reminder.due'
};

RECURRENCES = ['once', 'daily', 'weekly'];

RECURRENCE_MS = {
  daily: 24 * 60 * 60 * 1000,
  weekly: 7 * 24 * 60 * 60 * 1000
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

createReminderStore = function() {
  var reminders;
  reminders = new Map();
  return {reminders};
};

// Avança dueAt até ao próximo slot depois de `now` (para um lembrete
// recorrente que ficou por verificar vários ciclos, não dispara em
// rajada: dispara uma vez e salta para o futuro).
advanceDue = function(dueAt, recurrence, nowMs) {
  var next, step;
  step = RECURRENCE_MS[recurrence];
  if (!step) {
    return dueAt;
  }
  next = Date.parse(dueAt);
  while (next <= nowMs) {
    next += step;
  }
  return new Date(next).toISOString();
};

// Cria um lembrete. input: {ownerId, text, dueAt, recurrence?, flowId?}
// deps: {flows?}.
createReminder = async function(store, input = {}, deps = {}) {
  var dueMs, flows, now, recurrence, reminder;
  if (!isNonEmptyString(input != null ? input.ownerId : void 0)) {
    fail('REMINDER_OWNER_REQUIRED', 'minimous.reminders: ownerId é obrigatório.');
  }
  if (!isNonEmptyString(input.text)) {
    fail('REMINDER_TEXT_REQUIRED', 'minimous.reminders: text é obrigatório.');
  }
  dueMs = Date.parse(input.dueAt);
  if (Number.isNaN(dueMs)) {
    fail('REMINDER_DUE_INVALID', `minimous.reminders: dueAt inválido: ${input.dueAt}.`);
  }
  recurrence = input.recurrence || 'once';
  if (indexOf.call(RECURRENCES, recurrence) < 0) {
    fail('REMINDER_RECURRENCE_UNKNOWN', `minimous.reminders: recurrence desconhecida: ${recurrence}. Valores válidos: ${RECURRENCES.join(', ')}.`);
  }
  now = new Date().toISOString();
  reminder = {
    id: randomUUID(),
    ownerId: input.ownerId,
    text: input.text,
    dueAt: new Date(dueMs).toISOString(),
    recurrence: recurrence,
    flowId: input.flowId || null,
    status: 'active',
    createdAt: now,
    lastFiredAt: null,
    flowsScheduled: false
  };
  flows = deps.flows || {};
  if (typeof flows.schedule === 'function') {
    try {
      await flows.schedule({
        reminderId: reminder.id,
        text: reminder.text,
        dueAt: reminder.dueAt,
        recurrence,
        flowId: reminder.flowId
      });
      reminder.flowsScheduled = true;
    } catch (error) {
      reminder.flowsScheduled = false;
    }
  }
  store.reminders.set(reminder.id, reminder);
  return reminder;
};

getReminder = function(store, reminderId) {
  return store.reminders.get(reminderId);
};

listReminders = function(store) {
  return [...store.reminders.values()];
};

// Dispara os lembretes vencidos até `now` e emite minimous:reminder.due
// por cada um. deps: {emit, ownerId, flows?}.
// - 'once' vencido passa a 'fired' (não volta a disparar);
// - 'daily'/'weekly' vencido dispara uma vez e avança dueAt para o
//   próximo slot futuro (e reagenda no flows, se houver);
// - 'cancelled' nunca dispara.
// Devolve {checkedAt, due: [reminders disparados]}.
checkDue = async function(store, now = new Date(), deps = {}) {
  var due, emit, flows, i, len, nowDate, nowMs, ref, reminder;
  emit = deps.emit || noop;
  nowDate = now instanceof Date ? now : new Date(now);
  nowMs = nowDate.getTime();
  if (Number.isNaN(nowMs)) {
    fail('REMINDER_NOW_INVALID', 'minimous.reminders: now inválido.');
  }
  due = [];
  flows = deps.flows || {};
  ref = [...store.reminders.values()];
  for (i = 0, len = ref.length; i < len; i++) {
    reminder = ref[i];
    if (reminder.status !== 'active') {
      continue;
    }
    if (!(Date.parse(reminder.dueAt) <= nowMs)) {
      continue;
    }
    emit(EVENTS.REMINDER_DUE, {
      ownerId: reminder.ownerId,
      reminderId: reminder.id,
      text: reminder.text,
      dueAt: reminder.dueAt
    });
    reminder.lastFiredAt = nowDate.toISOString();
    if (reminder.recurrence === 'once') {
      reminder.status = 'fired';
    } else {
      reminder.dueAt = advanceDue(reminder.dueAt, reminder.recurrence, nowMs);
      if (typeof flows.schedule === 'function') {
        try {
          await flows.schedule({
            reminderId: reminder.id,
            text: reminder.text,
            dueAt: reminder.dueAt,
            recurrence: reminder.recurrence,
            flowId: reminder.flowId
          });
          reminder.flowsScheduled = true;
        } catch (error) {
          reminder.flowsScheduled = false;
        }
      }
    }
    due.push(reminder);
  }
  return {
    checkedAt: nowDate.toISOString(),
    due
  };
};

// Cancela um lembrete ativo (e cancela a agenda no flows, se houver).
// Lembrete 'fired' não precisa de cancelar; cancelar um já cancelado é
// erro — cancelar é uma decisão explícita, não um no-op silencioso.
cancelReminder = async function(store, reminderId, deps = {}) {
  var flows, reminder;
  reminder = store.reminders.get(reminderId);
  if (!reminder) {
    fail('REMINDER_NOT_FOUND', `minimous.reminders: lembrete não encontrado: ${reminderId}.`);
  }
  if (reminder.status !== 'active') {
    fail('REMINDER_NOT_ACTIVE', `minimous.reminders: lembrete ${reminderId} está ${reminder.status} — só lembretes ativos podem ser cancelados.`);
  }
  reminder.status = 'cancelled';
  flows = deps.flows || {};
  if (typeof flows.cancel === 'function') {
    try {
      await flows.cancel(reminder.id);
    } catch (error) {
      null;
    }
  }
  return reminder;
};

module.exports = {EVENTS, RECURRENCES, createReminderStore, createReminder, getReminder, listReminders, checkDue, cancelReminder};
