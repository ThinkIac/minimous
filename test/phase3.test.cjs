'use strict';
// Fase 3 — ligação na instância: proactive + docs + knowledge via createMinimous.
const test = require('node:test');
const assert = require('node:assert/strict');
const minimous = require('..');

test('a instância observa, aprova uma vez e executa via barramento com recibo', async () => {
  const dispatched = [];
  const instance = minimous.createMinimous({
    ownerId: 'joao',
    emit: (name, payload) => dispatched.push({ name, payload }),
  });
  const { suggestion } = instance.observe({ name: 'tasks:task.created', payload: { taskId: 't-1', title: 'Testar o .exe' } });
  assert.equal(suggestion.status, 'pending');
  instance.grantOnce({ action: 'notifications:publish', scope: 'tasks' });
  const outcome = await instance.resolveSuggestion(suggestion.id, 'approve');
  assert.equal(outcome.outcome, 'executed');
  // A execução por omissão despacha a ação no barramento com o receiptId.
  const actionEvent = dispatched.find((e) => e.name === 'notifications:publish');
  assert.ok(actionEvent);
  assert.equal(actionEvent.payload.receiptId, outcome.receiptId);
  assert.equal(actionEvent.payload.suggestionId, suggestion.id);
  assert.deepEqual(dispatched.map((e) => e.name), [
    'minimous:suggestion.created',
    'notifications:publish',
    'minimous:suggestion.resolved',
  ]);
});

test('sem aprovação, a instância bloqueia, regista e não despacha a ação', async () => {
  const dispatched = [];
  const instance = minimous.createMinimous({
    ownerId: 'joao',
    emit: (name, payload) => dispatched.push({ name, payload }),
  });
  const { suggestion } = instance.observe({ name: 'calendar:event.created', payload: { eventId: 'e-1', title: 'Demo' } });
  await assert.rejects(
    () => instance.resolveSuggestion(suggestion.id, 'approve'),
    (err) => err.code === 'GOVERNANCE_BLOCKED',
  );
  assert.equal(dispatched.filter((e) => e.name === 'notifications:publish').length, 0);
  assert.equal(instance.listBlocks().length, 1);
  assert.equal(instance.getSuggestion(suggestion.id).status, 'blocked');
});

test('docs e knowledge funcionam pela instância com dependências injetadas', async () => {
  const dispatched = [];
  const instance = minimous.createMinimous({
    ownerId: 'joao',
    emit: (name, payload) => dispatched.push({ name, payload }),
    generateContent: async (prompt) => `Gerado: ${prompt}`,
    saveFile: async (input) => `/tmp/${input.path}`,
    searchFiles: async () => [{ id: 'f1', title: 'Doc', score: 0.9 }],
    searchNotes: async () => [{ id: 'n1', title: 'Nota', score: 0.5 }],
    searchSemantic: async () => [],
  });
  const doc = await instance.createDoc({ kind: 'document', title: 'Briefing' });
  assert.match(doc.content, /Gerado:/);
  assert.equal(doc.path, '/tmp/minimous-docs/' + doc.id + '.md');
  assert.equal(dispatched[0].name, 'minimous:docs.created');
  const edited = await instance.editDoc(doc.id, { append: 'mais uma linha' });
  assert.equal(edited.revision, 2);
  assert.equal(instance.listDocs().length, 1);
  const found = await instance.searchKnowledge('briefing');
  assert.deepEqual(found.results.map((r) => r.id), ['f1', 'n1']);
  assert.equal(found.total, 2);
  const device = instance.suggestDeviceAction({ device: 'desktop', verb: 'lock-screen' });
  assert.equal(device.suggestion.action, 'desktop-control:lock-screen');
  assert.equal(instance.listPendingSuggestions().length, 1);
});

test('provideMinimous liga os adaptadores do host quando os proxies existem', () => {
  const dispatched = [];
  const host = {
    dispatchEvent: (name, payload) => dispatched.push({ name, payload }),
    getProxy: (name) => {
      if (name === 'agent') return { call_llm: async ({ prompt }) => `LLM: ${prompt}` };
      if (name === 'file-manager') return { writeFile: async (input) => `/host/${input.path}`, search: async () => [{ id: 'hf', title: 'Host', score: 1 }] };
      if (name === 'notebook') return { search: async () => [] };
      if (name === 'embeddings') return { search: async () => [] };
      return null;
    },
    log: () => {},
  };
  const module = minimous.provideMinimous(host);
  assert.equal(module.api.proactive, minimous.proactive);
  assert.equal(module.api.docs, minimous.docs);
  assert.equal(module.api.knowledge, minimous.knowledge);
  const instance = module.api.createMinimous({ ownerId: 'joao' });
  return instance.createDoc({ kind: 'document', title: 'Via host' }).then(async (doc) => {
    assert.match(doc.content, /LLM:/);
    assert.equal(doc.path, '/host/minimous-docs/' + doc.id + '.md');
    const found = await instance.searchKnowledge('host');
    assert.equal(found.results[0].id, 'hf');
    await module.close();
  });
});
