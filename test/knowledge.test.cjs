'use strict';
// Fase 3 — minimous.knowledge: uma consulta, três fontes, ranqueada.
const test = require('node:test');
const assert = require('node:assert/strict');
const knowledge = require('../dist/knowledge.cjs');

function threeSources() {
  return {
    searchFiles: async () => [
      { id: 'f1', title: 'Plano de vídeos', snippet: 'ficheiro', score: 0.9 },
      { id: 'shared', title: 'Plano (ficheiro)', snippet: 'ficheiro', score: 0.5 },
    ],
    searchNotes: async () => [
      { id: 'shared', title: 'Plano (nota)', snippet: 'nota', score: 0.95 },
      { id: 'n1', title: 'Ideia de reel', snippet: 'nota' }, // sem score -> peso base 0.7
    ],
    searchSemantic: async () => [
      { id: 'e1', title: 'Vídeo do ThinkIac', snippet: 'semântico', score: 0.7 },
    ],
  };
}

test('uma consulta agrega as 3 fontes, funde duplicados e ordena por score', async () => {
  const result = await knowledge.search('plano de vídeos', threeSources());
  assert.equal(result.query, 'plano de vídeos');
  assert.deepEqual(result.counts, { 'file-manager': 2, notebook: 2, embeddings: 1 });
  assert.equal(result.total, 4);
  // 'shared' aparece em 2 fontes: fica um resultado só, com o maior score.
  const shared = result.results[0];
  assert.equal(shared.id, 'shared');
  assert.equal(shared.score, 0.95);
  assert.deepEqual([...shared.sources].sort(), ['file-manager', 'notebook']);
  assert.equal(shared.title, 'Plano (nota)');
  // Ordem: 0.95, 0.9, 0.7, 0.7 — empate desempatado pelo título
  // ('Ideia de reel' < 'Vídeo do ThinkIac').
  assert.deepEqual(result.results.map((r) => r.id), ['shared', 'f1', 'n1', 'e1']);
  assert.ok(result.searchedAt);
});

test('fonte sem função é ignorada: a busca degrada sem mentir', async () => {
  const result = await knowledge.search('x', { searchFiles: async () => [{ id: 'f1', title: 'Só ficheiros' }] });
  assert.equal(result.total, 1);
  assert.deepEqual(result.counts, { 'file-manager': 1 });
  assert.equal(result.results[0].source, 'file-manager');
  assert.equal(result.results[0].score, 0.6); // peso base de file-manager
});

test('sem nenhuma fonte a busca recusa em vez de devolver zero resultados', async () => {
  await assert.rejects(() => knowledge.search('x', {}), /nenhuma fonte ligada/);
  await assert.rejects(() => knowledge.search('x'), /nenhuma fonte ligada/);
});

test('query vazia é recusada', async () => {
  await assert.rejects(() => knowledge.search('  ', threeSources()), /query é obrigatória/);
});

test('rankResults funde pelo maior score e ordena de forma determinística', () => {
  const ranked = knowledge.rankResults([
    { id: 'b', title: 'B', snippet: null, source: 'notebook', score: 0.5, sources: ['notebook'] },
    { id: 'a', title: 'A', snippet: null, source: 'embeddings', score: 0.5, sources: ['embeddings'] },
    { id: 'a', title: 'A melhor', snippet: 'x', source: 'file-manager', score: 0.8, sources: ['file-manager'] },
  ]);
  assert.deepEqual(ranked.map((r) => r.id), ['a', 'b']);
  assert.equal(ranked[0].score, 0.8);
  assert.equal(ranked[0].title, 'A melhor');
  assert.deepEqual([...ranked[0].sources].sort(), ['embeddings', 'file-manager']);
});
