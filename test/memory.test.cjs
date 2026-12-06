'use strict';
// Fase 1 — minimous.memory: consolidação diária sobre o pacote `memory`.
// Regras: só fact/decision promovem; message/note são esquecidas;
// o mesmo facto não duplica (dedupe por texto normalizado); o merge
// da sessão já promoveu não re-promove (notePromoted).
const test = require('node:test');
const assert = require('node:assert/strict');
const memory = require('../dist/memory.cjs');

function fresh() {
  const store = memory.createMemoryStore();
  const events = [];
  const emit = (name, payload) => events.push({ name, payload });
  const remembered = [];
  const forgotten = [];
  const memoryRemember = async (fact) => { remembered.push(fact); };
  const memoryForget = async (fact) => { forgotten.push(fact); };
  return { store, events, remembered, forgotten, emit, memoryRemember, memoryForget };
}

const DAY_ENTRIES = [
  { type: 'message', text: 'olá, vamos rever os PRs?' },
  { type: 'fact', text: 'o João prefere pt-BR' },
  { type: 'note', text: 'lembrar de ver o vídeo depois' },
  { type: 'decision', text: 'usar o pacote video-board para os reels' },
  { type: 'message', text: 'o board ficou bom' },
];

test('consolidação promove um facto real e esquece o transitório', async () => {
  const { store, events, remembered, emit, memoryRemember } = fresh();
  const summary = await memory.consolidate(store, {
    ownerId: 'joao',
    date: '2026-12-06',
    entries: DAY_ENTRIES,
  }, { emit, memoryRemember });
  assert.equal(summary.factsPromoted, 2);
  assert.equal(summary.factsForgotten, 3);
  assert.equal(summary.factsSkipped, 0);
  assert.deepEqual(summary.promoted, [
    'o João prefere pt-BR',
    'usar o pacote video-board para os reels',
  ]);
  // O sink do pacote `memory` recebeu só os factos duradouros.
  assert.equal(remembered.length, 2);
  assert.equal(remembered[0].text, 'o João prefere pt-BR');
  assert.equal(remembered[1].kind, 'decision');
  assert.equal(remembered[0].date, '2026-12-06');
  // O evento emitido só carrega contagens + factos promovidos — o
  // conteúdo transitório esquecido nunca sai no evento.
  assert.equal(events.length, 1);
  assert.equal(events[0].name, 'minimous:memory.consolidated');
  assert.equal(events[0].payload.ownerId, 'joao');
  assert.equal(events[0].payload.factsPromoted, 2);
  assert.equal(events[0].payload.factsForgotten, 3);
  assert.equal(events[0].payload.consolidatedAt, summary.consolidatedAt);
  assert.ok(!JSON.stringify(events[0].payload).includes('olá, vamos rever'));
  assert.equal(memory.listPromoted(store).length, 2);
  assert.ok(memory.hasFact(store, 'o João prefere pt-BR'));
});

test('consolidação não duplica: o mesmo facto promove uma só vez', async () => {
  const { store, remembered, emit, memoryRemember } = fresh();
  const input = {
    ownerId: 'joao',
    date: '2026-12-06',
    entries: [{ type: 'fact', text: 'o João prefere pt-BR' }],
  };
  await memory.consolidate(store, input, { emit, memoryRemember });
  // Mesmo facto, com caixa e espaços diferentes — é o mesmo facto.
  const second = await memory.consolidate(store, {
    ownerId: 'joao',
    date: '2026-12-07',
    entries: [{ type: 'fact', text: 'O  João   prefere PT-BR' }],
  }, { emit, memoryRemember });
  assert.equal(second.factsPromoted, 0);
  assert.equal(second.factsSkipped, 1);
  assert.equal(remembered.length, 1);
  assert.equal(memory.listPromoted(store).length, 1);
  assert.equal(memory.listConsolidations(store).length, 2);
});

test('facto já promovido pelo merge da sessão não re-promove na consolidação', async () => {
  const { store, remembered, emit, memoryRemember } = fresh();
  // O merge marca o facto (index.type fá-lo via trackedRemember).
  assert.ok(memory.notePromoted(store, {
    text: 'o board chama-se Criação de Vídeos',
    kind: 'fact',
    sourceSessionId: 'branch-1',
  }));
  assert.equal(memory.notePromoted(store, { text: 'o board chama-se Criação de Vídeos' }), false);
  const summary = await memory.consolidateSession(store, {
    ownerId: 'joao',
    sessionId: 'branch-1',
    facts: ['o board chama-se Criação de Vídeos'],
    decisions: ['publicar o reel na sexta'],
  }, { emit, memoryRemember });
  assert.equal(summary.factsPromoted, 1);
  assert.equal(summary.factsSkipped, 1);
  assert.deepEqual(summary.promoted, ['publicar o reel na sexta']);
  assert.equal(remembered.length, 1);
});

test('consolidação sem sink não falha: promove só localmente', async () => {
  const { store, events, emit } = fresh();
  const summary = await memory.consolidate(store, {
    ownerId: 'joao',
    entries: [{ type: 'fact', text: 'o João prefere pt-BR' }],
  }, { emit });
  assert.equal(summary.factsPromoted, 1);
  assert.equal(memory.listPromoted(store).length, 1);
  assert.equal(events[0].name, 'minimous:memory.consolidated');
});

test('forgetFact tira o facto do store e chama o sink do memory', async () => {
  const { store, forgotten, emit, memoryRemember, memoryForget } = fresh();
  await memory.consolidate(store, {
    ownerId: 'joao',
    entries: [{ type: 'fact', text: 'o João prefere pt-BR' }],
  }, { emit, memoryRemember });
  assert.equal(await memory.forgetFact(store, 'o João prefere pt-BR', { memoryForget }), true);
  assert.equal(forgotten.length, 1);
  assert.equal(forgotten[0].text, 'o João prefere pt-BR');
  assert.equal(memory.hasFact(store, 'o João prefere pt-BR'), false);
  assert.equal(await memory.forgetFact(store, 'facto que não existe', { memoryForget }), false);
  assert.equal(forgotten.length, 1);
});

test('entradas inválidas falham em vez de entrar na memória', async () => {
  const { store, emit, memoryRemember } = fresh();
  await assert.rejects(
    () => memory.consolidate(store, { ownerId: 'joao', entries: [{ type: 'fact' }] }, { emit, memoryRemember }),
    /precisa de text/,
  );
  await assert.rejects(
    () => memory.consolidate(store, { ownerId: 'joao', entries: [{ type: 'segredo', text: 'x' }] }, { emit, memoryRemember }),
    /kind desconhecido/,
  );
  await assert.rejects(
    () => memory.consolidate(store, { entries: [] }, { emit, memoryRemember }),
    /ownerId é obrigatório/,
  );
  assert.equal(memory.listPromoted(store).length, 0);
});
