'use strict';
// Fase 2 — minimous.reminders: criar/listar/cancelar e disparar no
// horário, com recorrência diária/semanal sobre o flows.
const test = require('node:test');
const assert = require('node:assert/strict');
const reminders = require('../dist/reminders.cjs');

const DUE = '2026-12-07T08:30:00.000Z';
const BEFORE = new Date('2026-12-07T08:00:00.000Z');
const AT_DUE = new Date('2026-12-07T08:30:00.000Z');
const AFTER = new Date('2026-12-07T09:00:00.000Z');

test('cria e lista um lembrete único', async () => {
  const store = reminders.createReminderStore();
  const reminder = await reminders.createReminder(store, {
    ownerId: 'joao',
    text: 'Rever os PRs do ThinkIac',
    dueAt: DUE,
  }, {});
  assert.equal(reminder.status, 'active');
  assert.equal(reminder.recurrence, 'once');
  assert.equal(reminder.flowsScheduled, false);
  assert.equal(reminders.listReminders(store).length, 1);
});

test('dispara no horário e emite minimous:reminder.due — e só uma vez', async () => {
  const store = reminders.createReminderStore();
  const emitted = [];
  const reminder = await reminders.createReminder(store, {
    ownerId: 'joao',
    text: 'Fazer o briefing matinal',
    dueAt: DUE,
  }, {});
  const early = await reminders.checkDue(store, BEFORE, { emit: (n, p) => emitted.push({ n, p }) });
  assert.equal(early.due.length, 0);
  assert.equal(emitted.length, 0);
  const onTime = await reminders.checkDue(store, AT_DUE, { emit: (n, p) => emitted.push({ n, p }) });
  assert.equal(onTime.due.length, 1);
  assert.equal(emitted.length, 1);
  assert.equal(emitted[0].n, 'minimous:reminder.due');
  assert.equal(emitted[0].p.ownerId, 'joao');
  assert.equal(emitted[0].p.reminderId, reminder.id);
  assert.equal(emitted[0].p.text, 'Fazer o briefing matinal');
  assert.equal(emitted[0].p.dueAt, DUE);
  assert.equal(reminders.getReminder(store, reminder.id).status, 'fired');
  // Verificação posterior não redispara um lembrete 'once'.
  const late = await reminders.checkDue(store, AFTER, { emit: (n, p) => emitted.push({ n, p }) });
  assert.equal(late.due.length, 0);
  assert.equal(emitted.length, 1);
});

test('lembrete diário dispara e avança para o dia seguinte (sem rajada)', async () => {
  const store = reminders.createReminderStore();
  const emitted = [];
  const emit = (n, p) => emitted.push({ n, p });
  const reminder = await reminders.createReminder(store, {
    ownerId: 'joao',
    text: 'Briefing matinal',
    dueAt: DUE,
    recurrence: 'daily',
  }, {});
  await reminders.checkDue(store, AT_DUE, { emit });
  assert.equal(emitted.length, 1);
  const after = reminders.getReminder(store, reminder.id);
  assert.equal(after.status, 'active');
  assert.equal(after.dueAt, '2026-12-08T08:30:00.000Z');
  // No mesmo instante já não dispara outra vez.
  const again = await reminders.checkDue(store, AT_DUE, { emit });
  assert.equal(again.due.length, 0);
  // No dia seguinte, dispara de novo.
  const nextDay = await reminders.checkDue(store, new Date('2026-12-08T08:30:00.000Z'), { emit });
  assert.equal(nextDay.due.length, 1);
  assert.equal(emitted.length, 2);
});

test('lembrete semanal avança 7 dias', async () => {
  const store = reminders.createReminderStore();
  const reminder = await reminders.createReminder(store, {
    ownerId: 'joao',
    text: 'Revisão semanal dos projetos',
    dueAt: DUE,
    recurrence: 'weekly',
  }, {});
  await reminders.checkDue(store, AFTER, { emit: () => {} });
  assert.equal(reminders.getReminder(store, reminder.id).dueAt, '2026-12-14T08:30:00.000Z');
});

test('lembrete cancelado nunca dispara', async () => {
  const store = reminders.createReminderStore();
  const emitted = [];
  const reminder = await reminders.createReminder(store, {
    ownerId: 'joao',
    text: 'Isto já não é preciso',
    dueAt: DUE,
  }, {});
  await reminders.cancelReminder(store, reminder.id, {});
  assert.equal(reminders.getReminder(store, reminder.id).status, 'cancelled');
  const result = await reminders.checkDue(store, AFTER, { emit: (n, p) => emitted.push(p) });
  assert.equal(result.due.length, 0);
  assert.equal(emitted.length, 0);
  await assert.rejects(
    () => reminders.cancelReminder(store, reminder.id, {}),
    (err) => err.code === 'REMINDER_NOT_ACTIVE',
  );
});

test('agenda no flows quando o adaptador existe; falha do flows não impede a criação', async () => {
  const store = reminders.createReminderStore();
  const scheduled = [];
  const cancelled = [];
  const flows = {
    schedule: async (job) => { scheduled.push(job); },
    cancel: async (id) => { cancelled.push(id); },
  };
  const reminder = await reminders.createReminder(store, {
    ownerId: 'joao',
    text: 'Lembrete com flows',
    dueAt: DUE,
    recurrence: 'daily',
  }, { flows });
  assert.equal(reminder.flowsScheduled, true);
  assert.equal(scheduled.length, 1);
  assert.equal(scheduled[0].reminderId, reminder.id);
  await reminders.checkDue(store, AT_DUE, { emit: () => {}, flows });
  assert.equal(scheduled.length, 2); // reagendou o próximo dia
  await reminders.cancelReminder(store, reminder.id, { flows });
  assert.deepEqual(cancelled, [reminder.id]);

  // Flows a falhar: o lembrete continua a ser criado e a disparar localmente.
  const brokenStore = reminders.createReminderStore();
  const brokenFlows = { schedule: async () => { throw new Error('flows em baixo'); } };
  const local = await reminders.createReminder(brokenStore, {
    ownerId: 'joao',
    text: 'Lembrete sem flows',
    dueAt: DUE,
  }, { flows: brokenFlows });
  assert.equal(local.flowsScheduled, false);
  const result = await reminders.checkDue(brokenStore, AT_DUE, { emit: () => {}, flows: brokenFlows });
  assert.equal(result.due.length, 1);
});
