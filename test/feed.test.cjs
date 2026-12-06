'use strict';
// Fase 4 — minimous.feed: curadoria a partir de sinais reais do
// workspace (duplos com dados reais: tasks, notas, embeddings,
// especialistas). Sem sinais, não há itens nem eventos.
const test = require('node:test');
const assert = require('node:assert/strict');
const feed = require('../dist/feed.cjs');
const minimous = require('..');

// Sinais modelados em dados reais do workspace do João (2026-12-06):
// o board "Criação de Vídeos", o projeto do vídeo Ada, notas do plano.
function realSignals() {
  return {
    tasks: [
      {
        id: 'task-video-ada',
        title: 'Exportar o vídeo Ada do ThinkIac',
        text: 'Vídeo "O que é o ThinkIac?" com os personagens do Ada Studio, 40 s',
        updatedAt: '2026-12-06T12:00:00-03:00',
      },
      {
        id: 'task-pr-desktop2',
        title: 'Testar o .exe do Desktop #2 numa máquina Windows limpa',
        text: 'modo Local, timeout adaptativo 600 s',
        updatedAt: '2026-12-05T09:00:00-03:00',
      },
    ],
    notes: [
      {
        id: 'note-minimous-plano',
        title: 'Plano Minimous — Fase 4: metas, voz e feed',
        text: 'goals, voice sobre elevenlabs, feed de curadoria',
        updatedAt: '2026-12-06T10:00:00-03:00',
      },
      {
        id: 'note-antiga',
        title: 'Ideia antiga de novembro',
        text: 'rascunho sem relação com o trabalho atual',
        updatedAt: '2026-11-10T08:00:00-03:00',
      },
    ],
    embeddings: [
      {
        id: 'emb-thinkiac-video',
        title: 'Vídeo HTML Black & White — texto nativo',
        text: 'projeto Creative Canvas com cenas HTML e texto nativo',
        updatedAt: '2026-12-06T15:30:00-03:00',
        score: 0.9,
      },
    ],
    specialists: [
      {
        id: 'spec-roteirista',
        title: 'Especialista ROTEIRISTA do board de vídeos',
        text: 'roteiros para os reels do ThinkIac',
        updatedAt: '2026-12-06T11:00:00-03:00',
      },
    ],
  };
}

function fresh() {
  const store = feed.createFeedStore();
  const events = [];
  const emit = (name, payload) => events.push({ name, payload });
  return { store, events, emit };
}

test('feed cura itens reais do workspace, ranqueados por relevância', () => {
  const { store, events, emit } = fresh();
  const curated = feed.curate(store, realSignals(), {
    emit,
    ownerId: 'joao',
    interests: ['vídeo', 'thinkiac'],
    limit: 3,
  });
  assert.equal(curated.length, 3);
  assert.ok(curated.length >= 1);
  // O item mais relevante vem primeiro; scores descem.
  assert.ok(curated[0].score >= curated[1].score);
  assert.ok(curated[1].score >= curated[2].score);
  assert.deepEqual(curated.map((c) => c.rank), [1, 2, 3]);
  // Todos os itens curados são itens reais dos sinais (nada inventado).
  const realIds = Object.values(realSignals()).flat().map((s) => s.id);
  assert.ok(curated.every((c) => realIds.includes(c.itemId)));
  // Um evento por item, com a origem.
  assert.equal(events.length, 3);
  assert.ok(events.every((e) => e.name === 'minimous:feed.item.curated'));
  assert.equal(events[0].payload.itemId, curated[0].itemId);
  assert.equal(events[0].payload.ownerId, 'joao');
  assert.equal(events[0].payload.source, curated[0].source);
  assert.equal(feed.listCurated(store).length, 3);
});

test('interesses do dono empurram o item certo para cima', () => {
  const { store, emit } = fresh();
  const signals = {
    tasks: [
      { id: 't1', title: 'Comprar café', updatedAt: '2026-12-06T12:00:00-03:00' },
      { id: 't2', title: 'Rever o vídeo do ThinkIac', updatedAt: '2026-12-06T12:00:00-03:00' },
    ],
  };
  const noInterest = feed.curate(feed.createFeedStore(), signals, { emit, ownerId: 'joao', limit: 2 });
  assert.equal(noInterest[0].itemId, 't1'); // empate: ordem estável, o primeiro sinal
  const withInterest = feed.curate(store, signals, {
    emit,
    ownerId: 'joao',
    interests: ['vídeo'],
    limit: 2,
  });
  assert.equal(withInterest[0].itemId, 't2');
  assert.ok(withInterest[0].score > withInterest[1].score);
});

test('score mistura similaridade do embeddings sem a tomar como verdade absoluta', () => {
  const now = Date.parse('2026-12-06T16:00:00-03:00');
  const high = feed.scoreSignal(
    { source: 'embeddings', title: 'x', updatedAt: '2026-12-06T15:00:00-03:00', score: 1 },
    [],
    now,
  );
  const low = feed.scoreSignal(
    { source: 'embeddings', title: 'x', updatedAt: '2026-12-06T15:00:00-03:00', score: 0 },
    [],
    now,
  );
  assert.ok(high > low);
  assert.ok(high <= 1 && low >= 0);
  // Recência conta: item de há 40 dias perde para o de hoje.
  const freshScore = feed.scoreSignal({ source: 'notes', title: 'x', updatedAt: '2026-12-06T15:00:00-03:00' }, [], now);
  const staleScore = feed.scoreSignal({ source: 'notes', title: 'x', updatedAt: '2026-10-27T15:00:00-03:00' }, [], now);
  assert.ok(freshScore > staleScore);
});

test('sem sinais não há itens nem eventos — o feed não inventa conteúdo', () => {
  const { store, events, emit } = fresh();
  assert.deepEqual(feed.curate(store, {}, { emit, ownerId: 'joao' }), []);
  assert.deepEqual(feed.curate(store, { tasks: [] }, { emit, ownerId: 'joao' }), []);
  assert.equal(events.length, 0);
  assert.throws(() => feed.curate(store, {}, { emit }), /ownerId é obrigatório/);
  assert.throws(
    () => feed.curate(store, {}, { emit, ownerId: 'joao', limit: 0 }),
    /limit deve ser/,
  );
});

test('createMinimous liga feed: cura com os interesses do dono', () => {
  const dispatched = [];
  const instance = minimous.createMinimous({
    ownerId: 'joao',
    emit: (name, payload) => dispatched.push({ name, payload }),
    feedInterests: ['vídeo'],
  });
  const curated = instance.curateFeed(realSignals(), 2);
  assert.equal(curated.length, 2);
  assert.equal(curated[0].itemId, 'task-video-ada');
  assert.equal(dispatched.length, 2);
  assert.ok(dispatched.every((e) => e.name === 'minimous:feed.item.curated'));
  assert.equal(instance.listCuratedFeed().length, 2);
});
