'use strict';
// Fase 2 — minimous.briefing: agrega as 4 fontes, marca CI vermelho,
// próximo passo pela ordem de urgência, fontes em falta assinaladas.
const test = require('node:test');
const assert = require('node:assert/strict');
const briefing = require('../dist/briefing.cjs');

const DATE = '2026-12-07';
// updatedAt dentro das 24 h anteriores a 2026-12-07T00:00Z.
const RECENT = '2026-12-06T18:00:00.000Z';
const OLD = '2026-12-01T09:00:00.000Z';

function fullSources() {
  return {
    pullRequests: async () => [
      { repo: 'ThinkIac/Desktop', number: 2, title: 'Fix local boot', state: 'open', author: 'Biel-Garcia', updatedAt: RECENT },
      { repo: 'ThinkIac/ThinkIac', number: 85, title: 'LogosType default', state: 'merged', author: 'Biel-Garcia', updatedAt: RECENT },
      { repo: 'ThinkIac/mcp', number: 1, title: 'Streamable HTTP', state: 'open', author: 'Biel-Garcia', updatedAt: OLD },
    ],
    ciRuns: async () => [
      { repo: 'ThinkIac/Desktop', workflow: 'windows.yml', branch: 'main', status: 'failure', updatedAt: RECENT },
      { repo: 'ThinkIac/ThinkIac', workflow: 'ci.yml', branch: 'main', status: 'success', updatedAt: RECENT },
    ],
    tasks: async () => [
      { id: 't1', title: 'Testar o .exe no Windows limpo', board: 'ThinkIac', status: 'todo', updatedAt: OLD },
      { id: 't2', title: 'Rever o PR do MCP', board: 'ThinkIac', status: 'doing', updatedAt: RECENT },
      { id: 't3', title: 'Fechar a issue #81', board: 'ThinkIac', status: 'done', updatedAt: RECENT },
    ],
    calendarEvents: async () => [
      { id: 'e1', title: 'Daily ThinkIac', startAt: '2026-12-07T09:00:00.000Z', endAt: '2026-12-07T09:30:00.000Z' },
      { id: 'e2', title: 'Revisão do Desktop', startAt: '2026-12-07T14:00:00.000Z', endAt: '2026-12-07T15:00:00.000Z' },
    ],
    pendingApprovals: async () => [
      { id: 'a1', action: 'email:send', scope: 'to:ana@exemplo.com', requestedAt: RECENT },
    ],
  };
}

test('briefing agrega as 4 fontes e marca o CI vermelho corretamente', async () => {
  const store = briefing.createBriefingStore();
  const emitted = [];
  const result = await briefing.generateBriefing(store, { ownerId: 'joao', date: DATE }, {
    emit: (name, payload) => emitted.push({ name, payload }),
    sources: fullSources(),
  });
  const s = result.sections;
  // O que mudou: 2 PRs recentes (1 aberto, 1 merged) + 2 tasks recentes.
  assert.equal(s.changed.pullRequests.opened, 1);
  assert.equal(s.changed.pullRequests.merged, 1);
  assert.equal(s.changed.tasks.updated, 2);
  // CI: Desktop vermelho, ThinkIac verde, estado global vermelho.
  assert.equal(s.ci.status, 'red');
  assert.deepEqual(s.ci.red.map((r) => r.repo), ['ThinkIac/Desktop']);
  assert.deepEqual(s.ci.green, ['ThinkIac/ThinkIac']);
  // Pendências: 2 tasks abertas, 2 PRs abertos, 1 aprovação.
  assert.equal(s.pending.tasks.count, 2);
  assert.equal(s.pending.pullRequests.count, 2);
  assert.equal(s.pending.approvals.count, 1);
  // Calendário: 2 eventos do dia.
  assert.equal(s.calendar.eventCount, 2);
  // Próximo passo: o CI vermelho manda primeiro.
  assert.equal(s.nextStep.kind, 'ci');
  assert.match(s.nextStep.text, /ThinkIac\/Desktop/);
  assert.match(s.nextStep.text, /vermelho/);
  // Evento emitido com os campos obrigatórios do contrato.
  assert.equal(emitted.length, 1);
  assert.equal(emitted[0].name, 'minimous:briefing.ready');
  assert.equal(emitted[0].payload.ownerId, 'joao');
  assert.equal(emitted[0].payload.date, DATE);
  assert.ok(emitted[0].payload.sections);
  assert.deepEqual(result.sourcesUnavailable, []);
  assert.equal(briefing.listBriefings(store).length, 1);
});

test('com o CI verde, o próximo passo é a task aberta mais antiga', async () => {
  const store = briefing.createBriefingStore();
  const sources = fullSources();
  sources.ciRuns = async () => [
    { repo: 'ThinkIac/Desktop', workflow: 'windows.yml', status: 'success' },
    { repo: 'ThinkIac/ThinkIac', workflow: 'ci.yml', status: 'success' },
  ];
  const result = await briefing.generateBriefing(store, { ownerId: 'joao', date: DATE }, { sources });
  assert.equal(result.sections.ci.status, 'green');
  assert.equal(result.sections.nextStep.kind, 'task');
  // A task mais antiga (t1, 2026-12-01) vem primeiro.
  assert.match(result.sections.nextStep.text, /Testar o \.exe no Windows limpo/);
});

test('fonte em falta ou com erro não quebra o briefing — fica assinalada', async () => {
  const store = briefing.createBriefingStore();
  const sources = fullSources();
  delete sources.calendarEvents;
  sources.ciRuns = async () => { throw new Error('github fora do ar'); };
  const result = await briefing.generateBriefing(store, { ownerId: 'joao', date: DATE }, { sources });
  // CI sem dados: desconhecido, não verde nem vermelho inventado.
  assert.equal(result.sections.ci.status, 'unknown');
  assert.equal(result.sections.calendar.eventCount, 0);
  assert.deepEqual(result.sourcesUnavailable.sort(), ['calendar', 'github:ciRuns']);
  // O briefing continua a existir e as outras secções estão lá.
  assert.equal(result.sections.pending.tasks.count, 2);
});

test('sem nenhuma fonte, o briefing é vazio mas honesto', async () => {
  const store = briefing.createBriefingStore();
  const result = await briefing.generateBriefing(store, { ownerId: 'joao', date: DATE }, { sources: {} });
  assert.equal(result.sections.ci.status, 'unknown');
  assert.equal(result.sections.nextStep.kind, 'none');
  assert.equal(result.sourcesUnavailable.length, 5);
});
