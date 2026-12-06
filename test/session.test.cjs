'use strict';
// Fase 0 — minimous.session: default, branch, isolamento, merge.
const test = require('node:test');
const assert = require('node:assert/strict');
const session = require('../dist/session.cjs');

function fresh(ownerId = 'owner-joao') {
  const store = session.createSessionStore();
  const events = [];
  const emit = (name, payload) => events.push({ name, payload });
  const remembered = [];
  const memoryRemember = async (fact) => { remembered.push(fact); };
  session.ensureDefault(store, ownerId);
  return { store, events, remembered, emit, memoryRemember };
}

test('a default é criada uma vez por dono e devolvida sempre que pedida', () => {
  const { store } = fresh();
  const first = session.ensureDefault(store, 'owner-joao');
  const second = session.ensureDefault(store, 'owner-joao');
  assert.equal(first, second);
  assert.equal(first.id, 'default');
  assert.equal(first.kind, 'default');
  assert.equal(first.parentId, null);
  assert.equal(session.listSessions(store).length, 1);
});

test('a default nasce fixada (pinned) e a branch não', () => {
  const { store, emit } = fresh();
  const def = session.getDefault(store);
  assert.equal(def.pinned, true);
  assert.equal(session.isDefaultSession(def), true);
  assert.equal(session.isPinnedSession(def), true);
  const child = session.branch(store, { topic: 'videos' }, { emit });
  assert.equal(child.pinned, false);
  assert.equal(session.isDefaultSession(child), false);
  assert.equal(session.isPinnedSession(child), false);
  // O predicado aceita qualquer uma das três marcas do contrato.
  assert.equal(session.isPinnedSession({ id: 'default' }), true);
  assert.equal(session.isPinnedSession({ id: 'x', kind: 'default' }), true);
  assert.equal(session.isPinnedSession({ id: 'x', pinned: true }), true);
  assert.equal(session.isPinnedSession({ id: 'x', kind: 'branch' }), false);
  assert.equal(session.isPinnedSession(null), false);
  assert.equal(session.DEFAULT_SESSION_ID, 'default');
});

test('listSessions devolve a default primeiro mesmo com o store hidratado antes dela', () => {
  const store = session.createSessionStore();
  store.sessions.set('branch-antiga', {
    id: 'branch-antiga', kind: 'branch', pinned: false, parentId: 'default',
  });
  session.ensureDefault(store, 'owner-joao');
  const listed = session.listSessions(store);
  assert.equal(listed[0].id, 'default');
  assert.equal(listed[0].pinned, true);
  assert.equal(listed.length, 2);
});

test('o evento branched marca a mãe como fixada', () => {
  const { store, events, emit } = fresh();
  const child = session.branch(store, { topic: 'videos' }, { emit });
  assert.equal(events.length, 1);
  assert.equal(events[0].payload.parentId, 'default');
  assert.equal(events[0].payload.parentPinned, true);
  assert.equal(events[0].payload.sessionId, child.id);
});

test('a default nunca é apagada', async () => {
  const { store } = fresh();
  assert.throws(() => session.deleteSession(store, 'default'), /nunca é apagada/);
  assert.throws(() => session.closeSession(store, 'default'), /nunca é apagada/);
  // merge é async (promove fatos para a memória): rejeita, não lança.
  await assert.rejects(() => session.merge(store, 'default'), /não é mergeada/);
  assert.ok(session.getDefault(store));
});

test('branch herda dono e mãe, mas nasce com contexto de trabalho vazio', () => {
  const { store, events, emit } = fresh();
  session.appendContext(store, 'default', { type: 'message', text: 'assunto da default' });
  const child = session.branch(store, { topic: 'videos', title: 'Board de vídeos' }, { emit });
  assert.equal(child.kind, 'branch');
  assert.equal(child.parentId, 'default');
  assert.equal(child.ownerId, 'owner-joao');
  assert.equal(child.topic, 'videos');
  assert.deepEqual(child.workingContext, []);
  assert.equal(events.length, 1);
  assert.equal(events[0].name, 'minimous:session.branched');
  assert.equal(events[0].payload.sessionId, child.id);
});

test('duas branches não misturam contexto de trabalho', () => {
  const { store, emit } = fresh();
  const a = session.branch(store, { topic: 'videos' }, { emit });
  const b = session.branch(store, { topic: 'prs' }, { emit });
  session.appendContext(store, a.id, { type: 'message', text: 'falar do board de vídeos' });
  session.appendContext(store, a.id, { type: 'fact', text: 'o board chama-se Criação de Vídeos' });
  session.appendContext(store, b.id, { type: 'message', text: 'rever o PR do Desktop' });
  session.appendContext(store, b.id, { type: 'fact', text: 'o Desktop #2 precisa de teste no .exe' });
  const readA = session.getSession(store, a.id);
  const readB = session.getSession(store, b.id);
  assert.equal(readA.workingContext.length, 2);
  assert.equal(readB.workingContext.length, 2);
  assert.ok(readA.workingContext.every((e) => !e.text.includes('Desktop')));
  assert.ok(readB.workingContext.every((e) => !e.text.includes('vídeos')));
  // A default também não foi poluída pelo trabalho das branches.
  assert.equal(session.getDefault(store).workingContext.length, 0);
});

test('branch sem default falha em vez de criar órfã', () => {
  const store = session.createSessionStore();
  assert.throws(() => session.branch(store, { topic: 'x' }), /default ainda não existe/);
});

test('merge consolida fatos e decisões na default, sem duplicar', async () => {
  const { store, events, remembered, emit, memoryRemember } = fresh();
  const child = session.branch(store, { topic: 'videos' }, { emit });
  session.appendContext(store, child.id, { type: 'message', text: 'conversa de trabalho' });
  session.appendContext(store, child.id, { type: 'fact', text: 'o board chama-se Criação de Vídeos' });
  session.appendContext(store, child.id, { type: 'decision', text: 'usar o pacote video-board para os reels' });
  session.appendContext(store, child.id, { type: 'note', text: 'nota que não consolida' });
  const summary = await session.merge(store, child.id, { emit, memoryRemember });
  assert.equal(summary.factsConsolidated, 1);
  assert.equal(summary.decisionsConsolidated, 1);
  assert.equal(summary.parentPinned, true);
  assert.deepEqual(summary.facts, ['o board chama-se Criação de Vídeos']);
  assert.deepEqual(summary.decisions, ['usar o pacote video-board para os reels']);
  const def = session.getDefault(store);
  assert.equal(def.facts.length, 1);
  assert.equal(def.decisions.length, 1);
  // O fato foi promovido para o pacote `memory` (sink injetado).
  assert.equal(remembered.length, 1);
  assert.equal(remembered[0].text, 'o board chama-se Criação de Vídeos');
  assert.equal(remembered[0].sourceSessionId, child.id);
  // Eventos: branched, merged, summary.ready — nesta ordem.
  assert.deepEqual(events.map((e) => e.name), [
    'minimous:session.branched',
    'minimous:session.merged',
    'minimous:session.summary.ready',
  ]);
  // A branch fica só-leitura e pode ser fechada.
  assert.equal(session.getSession(store, child.id).status, 'merged');
  assert.throws(() => session.appendContext(store, child.id, { type: 'message', text: 'tarde demais' }), /não aceita mais contexto/);
  await assert.rejects(() => session.merge(store, child.id, { emit }), /já está merged/);
  const closed = session.closeSession(store, child.id);
  assert.equal(closed.status, 'closed');
});

test('merge de duas branches com o mesmo fato não duplica na default', async () => {
  const { store, emit, memoryRemember } = fresh();
  const a = session.branch(store, { topic: 'a' }, { emit });
  const b = session.branch(store, { topic: 'b' }, { emit });
  session.appendContext(store, a.id, { type: 'fact', text: 'o João prefere pt-BR' });
  session.appendContext(store, b.id, { type: 'fact', text: 'o João prefere pt-BR' });
  await session.merge(store, a.id, { emit, memoryRemember });
  const summary = await session.merge(store, b.id, { emit, memoryRemember });
  assert.equal(summary.factsConsolidated, 0);
  assert.equal(session.getDefault(store).facts.length, 1);
});
