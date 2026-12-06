'use strict';
// Fase 4 — minimous.goals: meta, progresso, check-in, conclusão e
// ligação a tasks do pacote `tasks` (só via eventos).
const test = require('node:test');
const assert = require('node:assert/strict');
const goals = require('../dist/goals.cjs');
const minimous = require('..');

function fresh() {
  const store = goals.createGoalStore();
  const events = [];
  const emit = (name, payload) => events.push({ name, payload });
  const reminders = [];
  const scheduleReminder = async (reminder) => { reminders.push(reminder); };
  return { store, events, reminders, emit, scheduleReminder };
}

test('meta criada emite minimous:goal.created com progresso 0', () => {
  const { store, events, emit } = fresh();
  const goal = goals.createGoal(store, { title: 'Publicar o Minimous', ownerId: 'joao' }, { emit });
  assert.equal(goal.status, 'active');
  assert.equal(goal.progress, 0);
  assert.equal(goal.nextCheckInAt > goal.createdAt, true);
  assert.equal(events.length, 1);
  assert.equal(events[0].name, 'minimous:goal.created');
  assert.equal(events[0].payload.goalId, goal.id);
  assert.equal(events[0].payload.title, 'Publicar o Minimous');
  assert.equal(events[0].payload.ownerId, 'joao');
});

test('meta sem título ou sem dono falha em vez de criar lixo', () => {
  const { store, emit } = fresh();
  assert.throws(() => goals.createGoal(store, { ownerId: 'joao' }, { emit }), /title é obrigatório/);
  assert.throws(() => goals.createGoal(store, { title: 'X' }, { emit }), /ownerId é obrigatório/);
  assert.throws(
    () => goals.createGoal(store, { title: 'X', ownerId: 'joao', target: { kind: 'coisas' } }, { emit }),
    /target\.kind/,
  );
});

test('progresso registado emite minimous:goal.progressed e fica no histórico', () => {
  const { store, events, emit } = fresh();
  const goal = goals.createGoal(store, { title: 'Ler 12 livros', ownerId: 'joao' }, { emit });
  goals.recordProgress(store, goal.id, { progress: 25, note: '3 livros lidos' }, { emit });
  assert.equal(goal.progress, 25);
  assert.equal(goal.history.length, 2);
  assert.equal(goal.history[1].note, '3 livros lidos');
  assert.equal(events[1].name, 'minimous:goal.progressed');
  assert.equal(events[1].payload.progress, 25);
  assert.throws(() => goals.recordProgress(store, goal.id, { progress: 101 }, { emit }), /entre 0 e 100/);
  assert.throws(() => goals.recordProgress(store, goal.id, { progress: -1 }, { emit }), /entre 0 e 100/);
});

test('progresso 100 completa a meta e emite progressed + completed', () => {
  const { store, events, emit } = fresh();
  const goal = goals.createGoal(store, { title: 'Ler 12 livros', ownerId: 'joao' }, { emit });
  goals.recordProgress(store, goal.id, { progress: 100 }, { emit });
  assert.equal(goal.status, 'completed');
  assert.ok(goal.completedAt);
  assert.deepEqual(events.map((e) => e.name), [
    'minimous:goal.created',
    'minimous:goal.progressed',
    'minimous:goal.completed',
  ]);
  assert.equal(events[2].payload.goalId, goal.id);
  // Meta concluída não aceita mais progresso.
  assert.throws(() => goals.recordProgress(store, goal.id, { progress: 50 }, { emit }), /já está concluída/);
});

test('completeGoal conclui explicitamente e regista 100 no histórico', () => {
  const { store, events, emit } = fresh();
  const goal = goals.createGoal(store, { title: 'Fechar o Lógos', ownerId: 'joao' }, { emit });
  goals.recordProgress(store, goal.id, { progress: 80 }, { emit });
  goals.completeGoal(store, goal.id, { emit });
  assert.equal(goal.status, 'completed');
  assert.equal(goal.progress, 100);
  assert.equal(events[events.length - 1].name, 'minimous:goal.completed');
  assert.throws(() => goals.completeGoal(store, goal.id, { emit }), /já está concluída/);
});

test('check-in regista a revisão, avança o próximo e emite o lembrete', async () => {
  const { store, reminders, emit, scheduleReminder } = fresh();
  const goal = goals.createGoal(
    store,
    { title: 'Publicar o Minimous', ownerId: 'joao', checkInIntervalDays: 7 },
    { emit },
  );
  const firstNext = goal.nextCheckInAt;
  const record = await goals.checkIn(store, goal.id, { scheduleReminder });
  assert.equal(record.goalId, goal.id);
  assert.equal(record.progress, 0);
  assert.equal(goal.checkIns.length, 1);
  assert.ok(goal.nextCheckInAt > firstNext);
  assert.equal(reminders.length, 1);
  assert.equal(reminders[0].goalId, goal.id);
  assert.match(reminders[0].text, /Check-in da meta 'Publicar o Minimous'/);
  assert.equal(reminders[0].dueAt, goal.nextCheckInAt);
  // Sem sink, o lembrete fica pendente no store (não se perde).
  const store2 = goals.createGoalStore();
  const goal2 = goals.createGoal(store2, { title: 'Sem sink', ownerId: 'joao' }, { emit });
  await goals.checkIn(store2, goal2.id, {});
  assert.equal(goals.listPendingCheckIns(store2).length, 1);
  assert.equal(goals.listPendingCheckIns(store2)[0].goalId, goal2.id);
});

test('check-in de meta concluída falha', async () => {
  const { store, emit, scheduleReminder } = fresh();
  const goal = goals.createGoal(store, { title: 'X', ownerId: 'joao' }, { emit });
  goals.completeGoal(store, goal.id, { emit });
  await assert.rejects(() => goals.checkIn(store, goal.id, { scheduleReminder }), /já está concluída/);
});

test('evento de task ligada avança o progresso de meta target tasks', () => {
  const { store, events, emit } = fresh();
  const goal = goals.createGoal(
    store,
    { title: 'Entregar o board', ownerId: 'joao', target: { kind: 'tasks', value: 2 }, linkedTaskIds: ['task-a', 'task-b'] },
    { emit },
  );
  const changed = goals.onTaskEvent(store, { type: 'tasks:task.completed', taskId: 'task-a' }, { emit });
  assert.equal(changed.length, 1);
  assert.equal(goal.progress, 50);
  assert.equal(goal.taskStatus['task-a'], 'done');
  assert.equal(events[events.length - 1].name, 'minimous:goal.progressed');
  goals.onTaskEvent(store, { type: 'tasks:task.completed', taskId: 'task-b' }, { emit });
  assert.equal(goal.progress, 100);
  assert.equal(goal.status, 'completed');
  assert.equal(events[events.length - 1].name, 'minimous:goal.completed');
});

test('evento de task não ligada é ignorado; meta percent não muda com tasks', () => {
  const { store, events, emit } = fresh();
  const goal = goals.createGoal(store, { title: 'Meta percent', ownerId: 'joao' }, { emit });
  goals.linkTask(store, goal.id, 'task-x');
  assert.equal(goals.onTaskEvent(store, { type: 'tasks:task.completed', taskId: 'task-outra' }, { emit }).length, 0);
  assert.equal(goals.onTaskEvent(store, { type: 'tasks:task.created', taskId: 'task-x' }, { emit }), null);
  goals.onTaskEvent(store, { type: 'tasks:task.completed', taskId: 'task-x' }, { emit });
  assert.equal(goal.progress, 0);
  assert.equal(goal.taskEvents.length, 1);
  assert.equal(events.filter((e) => e.name === 'minimous:goal.progressed').length, 0);
  // linkTask é idempotente.
  goals.linkTask(store, goal.id, 'task-x');
  assert.deepEqual(goal.linkedTaskIds, ['task-x']);
});

test('createMinimous liga goals: criar, progredir, check-in e concluir', async () => {
  const dispatched = [];
  const reminders = [];
  const instance = minimous.createMinimous({
    ownerId: 'joao',
    emit: (name, payload) => dispatched.push({ name, payload }),
    scheduleReminder: async (r) => { reminders.push(r); },
  });
  const goal = instance.createGoal({ title: 'Meta via instância' });
  instance.recordGoalProgress(goal.id, { progress: 40, note: 'quase lá' });
  const check = await instance.checkInGoal(goal.id);
  assert.equal(check.progress, 40);
  assert.equal(reminders.length, 1);
  instance.completeGoal(goal.id);
  assert.equal(instance.getGoal(goal.id).status, 'completed');
  assert.deepEqual(dispatched.map((e) => e.name), [
    'minimous:goal.created',
    'minimous:goal.progressed',
    'minimous:goal.progressed', // completeGoal põe o progresso a 100…
    'minimous:goal.completed', // …e completa a meta
  ]);
  assert.equal(instance.listGoals('completed').length, 1);
  assert.equal(instance.listGoals('active').length, 0);
});
