'use strict';
// Fase 3 — minimous.docs: criar/editar via agent.call_llm + file-manager.
const test = require('node:test');
const assert = require('node:assert/strict');
const docs = require('../dist/docs.cjs');

function fresh() {
  const store = docs.createDocStore('owner-joao');
  const events = [];
  const emit = (name, payload) => events.push({ name, payload });
  const saved = [];
  const saveFile = async (input) => { saved.push(input); return `/workspace/${input.path}`; };
  const generated = [];
  const generateContent = async (prompt) => { generated.push(prompt); return `# ${prompt}\n\nConteúdo gerado.`; };
  return { store, events, saved, generated, emit, saveFile, generateContent, deps: { emit, saveFile, generateContent } };
}

test('criar documento com conteúdo guarda via file-manager e emite docs.created', async () => {
  const { store, events, saved, deps } = fresh();
  const doc = await docs.createDoc(store, { kind: 'document', title: 'Plano de vídeos', content: '# Plano\n\nIdeias.' }, deps);
  assert.equal(doc.kind, 'document');
  assert.equal(doc.title, 'Plano de vídeos');
  assert.equal(doc.content, '# Plano\n\nIdeias.');
  assert.equal(doc.path, '/workspace/minimous-docs/' + doc.id + '.md');
  assert.equal(doc.revision, 1);
  assert.equal(saved.length, 1);
  assert.equal(saved[0].title, 'Plano de vídeos');
  assert.equal(events.length, 1);
  assert.equal(events[0].name, 'minimous:docs.created');
  assert.equal(events[0].payload.docId, doc.id);
  assert.equal(events[0].payload.kind, 'document');
  assert.equal(events[0].payload.title, 'Plano de vídeos');
  assert.equal(docs.getDoc(store, doc.id), doc);
  assert.equal(docs.listDocs(store).length, 1);
});

test('criar planilha e apresentação usa a extensão certa', async () => {
  const { store, deps } = fresh();
  const sheet = await docs.createDoc(store, { kind: 'spreadsheet', title: 'Orçamento', content: 'a,b\n1,2' }, deps);
  assert.ok(sheet.path.endsWith('.csv'));
  const deck = await docs.createDoc(store, { kind: 'presentation', title: 'Pitch', content: '# Pitch' }, deps);
  assert.ok(deck.path.endsWith('.md'));
});

test('sem conteúdo, o rascunho vem do agent.call_llm', async () => {
  const { store, generated, deps } = fresh();
  const doc = await docs.createDoc(store, { kind: 'document', title: 'Resumo da semana' }, deps);
  assert.equal(generated.length, 1);
  assert.match(generated[0], /Resumo da semana/);
  assert.match(doc.content, /Conteúdo gerado/);
});

test('kind inválido, título vazio e documento sem conteúdo nem gerador são recusados', async () => {
  const { store, deps } = fresh();
  await assert.rejects(() => docs.createDoc(store, { kind: 'pdf', title: 'X', content: 'y' }, deps), /kind deve ser/);
  await assert.rejects(() => docs.createDoc(store, { kind: 'document', title: ' ', content: 'y' }, deps), /title é obrigatório/);
  await assert.rejects(
    () => docs.createDoc(store, { kind: 'document', title: 'X' }, { emit: deps.emit, saveFile: deps.saveFile }),
    /sem content e sem gerador/,
  );
});

test('sem file-manager o documento fica registado com path null', async () => {
  const { store, events, emit, generateContent } = fresh();
  const doc = await docs.createDoc(store, { kind: 'document', title: 'Rascunho', content: 'texto' }, { emit, generateContent });
  assert.equal(doc.path, null);
  assert.equal(doc.content, 'texto');
  assert.equal(events[0].name, 'minimous:docs.created');
});

test('editar: append acrescenta, content substitui, revisão incrementa e regrava', async () => {
  const { store, saved, deps } = fresh();
  const doc = await docs.createDoc(store, { kind: 'document', title: 'Notas', content: 'linha 1' }, deps);
  const edited = await docs.editDoc(store, doc.id, { append: 'linha 2' }, deps);
  assert.equal(edited.content, 'linha 1\nlinha 2');
  assert.equal(edited.revision, 2);
  assert.equal(saved.length, 2);
  assert.equal(saved[1].path, doc.path);
  const replaced = await docs.editDoc(store, doc.id, { content: 'novo texto' }, deps);
  assert.equal(replaced.content, 'novo texto');
  assert.equal(replaced.revision, 3);
  await assert.rejects(() => docs.editDoc(store, doc.id, {}, deps), /content, append ou prompt/);
  await assert.rejects(() => docs.editDoc(store, 'inexistente', { content: 'x' }, deps), /não encontrado/);
});

test('editar por prompt usa o gerador', async () => {
  const { store, generated, deps } = fresh();
  const doc = await docs.createDoc(store, { kind: 'document', title: 'Notas', content: 'velho' }, deps);
  const edited = await docs.editDoc(store, doc.id, { prompt: 'Reescreve as notas em tópicos.' }, deps);
  assert.match(generated.at(-1), /tópicos/);
  assert.match(edited.content, /Conteúdo gerado/);
});
