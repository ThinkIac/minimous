'use strict';
// Fase 1 — minimous.schedule: eventos do dia, conflitos, "o que eu tenho hoje?".
// Contrato do calendar (ThinkIac/calendar, checkout local em
// ~/workspace/calendar-pkg): created exige eventId/title/startsAt/
// endsAt/attendeeIds; updated traz changedFields/previous/current com
// SÓ os campos mudados; deleted traz eventId/title. Dias no fuso do
// dono (America/Sao_Paulo por omissão).
const test = require('node:test');
const assert = require('node:assert/strict');
const schedule = require('../dist/schedule.cjs');

const TZ = 'America/Sao_Paulo';

function fresh() {
  const store = schedule.createScheduleStore();
  const events = [];
  const emit = (name, payload) => events.push({ name, payload });
  return { store, events, emit };
}

// 2026-12-06 em São Paulo (UTC-3): 09:00 local = 12:00Z.
function withStore(store) {
  return {
    created: (id, title, startsAt, endsAt, extra = {}) => schedule.applyCalendarEvent(store, 'calendar:event.created', {
      eventId: id, title, startsAt, endsAt, attendeeIds: [], ...extra,
    }),
  };
}

test('created/updated/deleted do calendar atualizam o espelho', () => {
  const { store } = fresh();
  const { created } = withStore(store);
  created('ev-1', 'Rever PRs', '2026-12-06T12:00:00.000Z', '2026-12-06T13:00:00.000Z');
  assert.equal(schedule.getEvent(store, 'ev-1').title, 'Rever PRs');
  // updated: só os campos mudados, em nomes do catálogo.
  const updated = schedule.applyCalendarEvent(store, 'calendar:event.updated', {
    eventId: 'ev-1',
    changedFields: ['title', 'endsAt'],
    previous: { title: 'Rever PRs', endsAt: '2026-12-06T13:00:00.000Z' },
    current: { title: 'Rever PRs do Desktop', endsAt: '2026-12-06T13:30:00.000Z' },
  });
  assert.equal(updated.title, 'Rever PRs do Desktop');
  assert.equal(updated.endsAt, '2026-12-06T13:30:00.000Z');
  assert.equal(updated.startsAt, '2026-12-06T12:00:00.000Z');
  // deleted tira do espelho; segundo delete não encontra nada.
  assert.ok(schedule.applyCalendarEvent(store, 'calendar:event.deleted', { eventId: 'ev-1', title: 'Rever PRs do Desktop' }));
  assert.equal(schedule.getEvent(store, 'ev-1'), undefined);
  assert.equal(schedule.applyCalendarEvent(store, 'calendar:event.deleted', { eventId: 'ev-1', title: 'x' }), null);
});

test('evento envelopado (envelope canônico) é desembrulhado', () => {
  const { store } = fresh();
  const record = schedule.applyCalendarEvent(store, 'calendar:event.created', {
    version: 3,
    name: 'calendar:event.created',
    data: {
      eventId: 'ev-env', title: 'Daily', startsAt: '2026-12-06T12:00:00.000Z', endsAt: '2026-12-06T12:30:00.000Z', attendeeIds: [],
    },
  });
  assert.equal(record.id, 'ev-env');
  assert.equal(record.title, 'Daily');
});

test('dayReady lista só os eventos do dia, no fuso do dono', async () => {
  const { store, events, emit } = fresh();
  const { created } = withStore(store);
  created('ev-manha', 'Daily', '2026-12-06T12:00:00.000Z', '2026-12-06T12:30:00.000Z'); // 09:00 SP
  created('ev-tarde', 'Rever PRs', '2026-12-06T17:00:00.000Z', '2026-12-06T18:00:00.000Z'); // 14:00 SP
  // 02:00Z de 06/12 = 23:00 de 05/12 em São Paulo: é do dia 5, não do 6.
  created('ev-ontem', 'Noite anterior', '2026-12-06T02:00:00.000Z', '2026-12-06T02:30:00.000Z');
  // Evento que atravessa a meia-noite: começa dia 6 às 23:00 SP e acaba dia 7.
  created('ev-virada', 'Deploy', '2026-12-07T02:00:00.000Z', '2026-12-07T03:00:00.000Z');
  const summary = await schedule.dayReady(store, { ownerId: 'joao', date: '2026-12-06', timeZone: TZ }, { emit });
  assert.equal(summary.eventCount, 3);
  assert.deepEqual(summary.events.map((e) => e.id), ['ev-manha', 'ev-tarde', 'ev-virada']);
  assert.deepEqual(summary.conflicts, []);
  assert.equal(events.length, 1);
  assert.equal(events[0].name, 'minimous:schedule.day.ready');
  assert.equal(events[0].payload.ownerId, 'joao');
  assert.equal(events[0].payload.date, '2026-12-06');
  assert.equal(events[0].payload.eventCount, 3);
  // O dia 5 tem só o evento da noite anterior.
  const day5 = await schedule.dayReady(store, { ownerId: 'joao', date: '2026-12-05', timeZone: TZ }, { emit });
  assert.deepEqual(day5.events.map((e) => e.id), ['ev-ontem']);
});

test('conflito: horários sobrepostos são detetados, adjacentes não', async () => {
  const { store, emit } = fresh();
  const { created } = withStore(store);
  created('ev-a', 'Daily', '2026-12-06T12:00:00.000Z', '2026-12-06T13:00:00.000Z'); // 09:00–10:00 SP
  created('ev-b', 'Rever PRs', '2026-12-06T12:30:00.000Z', '2026-12-06T13:30:00.000Z'); // 09:30–10:30 SP
  created('ev-c', 'Almoço', '2026-12-06T15:00:00.000Z', '2026-12-06T16:00:00.000Z'); // 12:00–13:00 SP
  created('ev-d', 'Foco', '2026-12-06T16:00:00.000Z', '2026-12-06T17:00:00.000Z'); // 13:00–14:00 SP, adjacente ao almoço
  const summary = await schedule.dayReady(store, { ownerId: 'joao', date: '2026-12-06', timeZone: TZ }, { emit });
  assert.equal(summary.conflicts.length, 1);
  assert.deepEqual(summary.conflicts[0].eventIds, ['ev-a', 'ev-b']);
  assert.deepEqual(summary.conflicts[0].titles, ['Daily', 'Rever PRs']);
  assert.equal(summary.conflicts[0].overlapStart, '2026-12-06T12:30:00.000Z');
  assert.equal(summary.conflicts[0].overlapEnd, '2026-12-06T13:00:00.000Z');
});

test('"o que eu tenho hoje?" responde em pt-BR, com conflito avisado', async () => {
  const { store, emit } = fresh();
  const { created } = withStore(store);
  created('ev-a', 'Daily', '2026-12-06T12:00:00.000Z', '2026-12-06T13:00:00.000Z');
  created('ev-b', 'Rever PRs', '2026-12-06T12:30:00.000Z', '2026-12-06T13:30:00.000Z');
  const answer = await schedule.whatDoIHaveToday(store, { ownerId: 'joao', date: '2026-12-06', timeZone: TZ }, { emit });
  assert.equal(answer.eventCount, 2);
  assert.equal(answer.conflicts.length, 1);
  assert.match(answer.text, /Em 2026-12-06 tens 2 eventos:/);
  assert.match(answer.text, /09:00–10:00 Daily/);
  assert.match(answer.text, /09:30–10:30 Rever PRs/);
  assert.match(answer.text, /Conflito: "Daily" sobrepõe-se a "Rever PRs" \(09:30–10:00\)\./);
});

test('"o que eu tenho hoje?" sem eventos diz que não há nada', async () => {
  const { store, emit } = fresh();
  const answer = await schedule.whatDoIHaveToday(store, { ownerId: 'joao', date: '2026-12-06', timeZone: TZ }, { emit });
  assert.equal(answer.eventCount, 0);
  assert.equal(answer.text, 'Em 2026-12-06 não tens eventos.');
});

test('refreshDay puxa os eventos do dia do calendar quando há sink', async () => {
  const { store, emit } = fresh();
  const pulled = [];
  const calendarListEvents = async (input) => {
    pulled.push(input);
    // Formato da tool calendar_listEvents: linhas com startAt/endAt.
    return { events: [
      { id: 'ev-pull', title: 'Daily', startAt: '2026-12-06T12:00:00.000Z', endAt: '2026-12-06T12:30:00.000Z', allDay: false, status: 'confirmed' },
    ] };
  };
  const summary = await schedule.refreshDay(store, { ownerId: 'joao', date: '2026-12-06', timeZone: TZ }, { emit, calendarListEvents });
  assert.equal(pulled.length, 1);
  assert.equal(pulled[0].filters.from, '2026-12-06T03:00:00.000Z'); // 00:00 SP
  assert.equal(pulled[0].filters.to, '2026-12-07T03:00:00.000Z');
  assert.equal(summary.eventCount, 1);
  assert.equal(summary.events[0].id, 'ev-pull');
  // Sem sink, refreshDay é só dayReady.
  const again = await schedule.refreshDay(store, { ownerId: 'joao', date: '2026-12-06', timeZone: TZ }, { emit });
  assert.equal(again.eventCount, 1);
  assert.equal(pulled.length, 1);
});

test('eventos inválidos e nomes desconhecidos falham', () => {
  const { store } = fresh();
  assert.throws(
    () => schedule.applyCalendarEvent(store, 'calendar:event.renamed', { eventId: 'x' }),
    /evento do calendar desconhecido/,
  );
  assert.throws(
    () => schedule.applyCalendarEvent(store, 'calendar:event.created', {
      eventId: 'ev-bad', title: 'Fim antes do início', startsAt: '2026-12-06T13:00:00.000Z', endsAt: '2026-12-06T12:00:00.000Z', attendeeIds: [],
    }),
    /termina antes de começar/,
  );
  assert.throws(
    () => schedule.applyCalendarEvent(store, 'calendar:event.created', {
      eventId: 'ev-notitle', startsAt: '2026-12-06T12:00:00.000Z', endsAt: '2026-12-06T13:00:00.000Z', attendeeIds: [],
    }),
    /sem title/,
  );
  assert.throws(() => schedule.dayBounds('06/12/2026', TZ), /tem de ser YYYY-MM-DD/);
});
