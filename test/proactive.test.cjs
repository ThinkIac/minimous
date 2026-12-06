'use strict';
// Fase 3 — minimous.proactive: observar → sugerir → agir com aprovação.
const test = require('node:test');
const assert = require('node:assert/strict');
const proactive = require('../dist/proactive.cjs');
const governance = require('../dist/governance.cjs');

function fresh() {
  const store = proactive.createSuggestionStore('owner-joao');
  const grantStore = governance.createGrantStore();
  const events = [];
  const emit = (name, payload) => events.push({ name, payload });
  const executed = [];
  const execute = async (suggestion, receipt) => { executed.push({ suggestion, receipt }); };
  const requireReceipt = (input) => governance.requireReceipt(grantStore, input, null);
  return { store, grantStore, events, executed, emit, execute, requireReceipt, deps: { emit, execute, requireReceipt } };
}

const TASK_CREATED = { name: 'tasks:task.created', payload: { taskId: 'task-1', title: 'Rever o PR do Desktop' } };

test('observar tasks:task.created cria uma sugestão e emite suggestion.created', () => {
  const { store, events, emit } = fresh();
  const { suggestion, duplicate } = proactive.observe(store, TASK_CREATED, { emit });
  assert.equal(duplicate, false);
  assert.equal(suggestion.status, 'pending');
  assert.equal(suggestion.triggerEvent, 'tasks:task.created');
  assert.equal(suggestion.action, 'notifications:publish');
  assert.equal(suggestion.scope, 'tasks');
  assert.match(suggestion.text, /Rever o PR do Desktop/);
  assert.ok(suggestion.idempotencyKey.includes('task-1'));
  assert.equal(events.length, 1);
  assert.equal(events[0].name, 'minimous:suggestion.created');
  assert.equal(events[0].payload.suggestionId, suggestion.id);
  assert.equal(proactive.listPending(store).length, 1);
});

test('evento sem regra é observado sem sugerir nada', () => {
  const { store, events, emit } = fresh();
  assert.equal(proactive.observe(store, { name: 'flows:flow.finished', payload: {} }, { emit }), null);
  assert.equal(proactive.listSuggestions(store).length, 0);
  assert.equal(events.length, 0);
});

test('a mesma sugestão não se repete: segundo observe devolve a mesma, sem novo evento', () => {
  const { store, events, emit } = fresh();
  const first = proactive.observe(store, TASK_CREATED, { emit });
  const second = proactive.observe(store, TASK_CREATED, { emit });
  assert.equal(second.duplicate, true);
  assert.equal(second.suggestion.id, first.suggestion.id);
  assert.equal(proactive.listSuggestions(store).length, 1);
  assert.equal(events.length, 1);
});

test('aprovada uma vez, a sugestão executa e o recibo fica na resolução', async () => {
  const { store, grantStore, events, executed, deps } = fresh();
  const { suggestion } = proactive.observe(store, TASK_CREATED, { emit: deps.emit });
  governance.grantOnce(grantStore, { action: 'notifications:publish', scope: 'tasks' });
  const outcome = await proactive.resolve(store, suggestion.id, 'approve', deps);
  assert.equal(outcome.outcome, 'executed');
  assert.equal(outcome.receiptId, outcome.suggestion.receiptId);
  assert.ok(outcome.receiptId);
  assert.equal(executed.length, 1);
  assert.equal(executed[0].suggestion.id, suggestion.id);
  assert.equal(executed[0].receipt.version, 3);
  assert.equal(executed[0].receipt.grant, 'once');
  assert.equal(proactive.getSuggestion(store, suggestion.id).status, 'executed');
  const resolved = events.find((e) => e.name === 'minimous:suggestion.resolved');
  assert.equal(resolved.payload.outcome, 'executed');
  assert.equal(resolved.payload.receiptId, outcome.receiptId);
  // Terminal: segunda resolução recusa.
  await assert.rejects(() => proactive.resolve(store, suggestion.id, 'approve', deps), /já está executed/);
  assert.equal(executed.length, 1);
});

test('sem aprovação a ação NÃO acontece: bloqueada, registada e com evento de bloqueio', async () => {
  const { store, grantStore, events, executed, deps } = fresh();
  const { suggestion } = proactive.observe(store, TASK_CREATED, { emit: deps.emit });
  await assert.rejects(
    () => proactive.resolve(store, suggestion.id, 'approve', deps),
    (err) => err.code === 'GOVERNANCE_BLOCKED',
  );
  assert.equal(executed.length, 0);
  assert.equal(proactive.getSuggestion(store, suggestion.id).status, 'blocked');
  const blocks = governance.listBlocks(grantStore);
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].action, 'notifications:publish');
  assert.equal(blocks[0].reason, 'GOVERNANCE_NO_GRANT');
  const resolved = events.find((e) => e.name === 'minimous:suggestion.resolved');
  assert.equal(resolved.payload.outcome, 'blocked');
  // Depois de o dono aprovar na Shell, a mesma sugestão pode retomar.
  governance.grantOnce(grantStore, { action: 'notifications:publish', scope: 'tasks' });
  const outcome = await proactive.resolve(store, suggestion.id, 'approve', deps);
  assert.equal(outcome.outcome, 'executed');
  assert.equal(executed.length, 1);
});

test('rejeitar marca rejected, emite resolved e não executa', async () => {
  const { store, events, executed, deps } = fresh();
  const { suggestion } = proactive.observe(store, TASK_CREATED, { emit: deps.emit });
  const outcome = await proactive.resolve(store, suggestion.id, 'reject', deps);
  assert.equal(outcome.outcome, 'rejected');
  assert.equal(executed.length, 0);
  assert.equal(proactive.getSuggestion(store, suggestion.id).status, 'rejected');
  assert.equal(events.find((e) => e.name === 'minimous:suggestion.resolved').payload.outcome, 'rejected');
  await assert.rejects(() => proactive.resolve(store, suggestion.id, 'reject', deps), /já está rejected/);
});

test('concessão "sempre" vale para várias sugestões da mesma ação e scope', async () => {
  const { store, grantStore, executed, deps } = fresh();
  governance.grantAlways(grantStore, { action: 'notifications:publish', scope: 'tasks' });
  const a = proactive.observe(store, TASK_CREATED, { emit: deps.emit }).suggestion;
  const b = proactive.observe(store, { name: 'tasks:task.moved', payload: { taskId: 'task-2', title: 'Outra' } }, { emit: deps.emit }).suggestion;
  await proactive.resolve(store, a.id, 'approve', deps);
  await proactive.resolve(store, b.id, 'approve', deps);
  assert.equal(executed.length, 2);
  assert.equal(governance.checkApproval(grantStore, 'notifications:publish', 'tasks'), true);
});

test('sem executor nem se pede o recibo: a concessão "uma vez" não é consumida', async () => {
  const { store, grantStore, deps } = fresh();
  const { suggestion } = proactive.observe(store, TASK_CREATED, { emit: deps.emit });
  governance.grantOnce(grantStore, { action: 'notifications:publish', scope: 'tasks' });
  await assert.rejects(
    () => proactive.resolve(store, suggestion.id, 'approve', { emit: deps.emit, requireReceipt: deps.requireReceipt }),
    /sem executor/,
  );
  assert.equal(governance.checkApproval(grantStore, 'notifications:publish', 'tasks'), true);
  assert.equal(proactive.getSuggestion(store, suggestion.id).status, 'pending');
});

test('ação de dispositivo é uma sugestão governada sobre desktop-control / hermes', async () => {
  const { store, grantStore, events, executed, deps } = fresh();
  const { suggestion } = proactive.suggestDeviceAction(store, { device: 'desktop', verb: 'open-app', target: 'code' }, { emit: deps.emit });
  assert.equal(suggestion.action, 'desktop-control:open-app');
  assert.equal(suggestion.scope, 'device:code');
  const phone = proactive.suggestDeviceAction(store, { device: 'phone', verb: 'send-message', target: 'ana' }, { emit: deps.emit }).suggestion;
  assert.equal(phone.action, 'hermes:send-message');
  assert.throws(
    () => proactive.suggestDeviceAction(store, { device: 'tablet', verb: 'open-app' }, { emit: deps.emit }),
    /'desktop' ou 'phone'/,
  );
  assert.throws(
    () => proactive.suggestDeviceAction(store, { device: 'desktop' }, { emit: deps.emit }),
    /verb é obrigatório/,
  );
  // Sem aprovação, o dispositivo não é tocado.
  await assert.rejects(
    () => proactive.resolve(store, suggestion.id, 'approve', deps),
    (err) => err.code === 'GOVERNANCE_BLOCKED',
  );
  assert.equal(executed.length, 0);
  governance.grantOnce(grantStore, { action: 'desktop-control:open-app', scope: 'device:code' });
  await proactive.resolve(store, suggestion.id, 'approve', deps);
  assert.equal(executed.length, 1);
  assert.equal(events.filter((e) => e.name === 'minimous:suggestion.created').length, 2);
});

test('sugestão de calendar:event.created propõe lembrete', () => {
  const { store, events, emit } = fresh();
  const { suggestion } = proactive.observe(store, { name: 'calendar:event.created', payload: { eventId: 'ev-1', title: 'Reunião com a Ana' } }, { emit });
  assert.equal(suggestion.scope, 'calendar');
  assert.match(suggestion.text, /Reunião com a Ana/);
  assert.equal(events.length, 1);
});
