'use strict';
// Fase 0 — minimous.identity: dono, pessoas, preferências.
const test = require('node:test');
const assert = require('node:assert/strict');
const identity = require('../dist/identity.cjs');

test('cria identidade com dono e preferências padrão', () => {
  const ident = identity.createIdentity({ id: 'joao', displayName: 'João', timezone: 'America/Sao_Paulo' });
  assert.equal(ident.version, 1);
  assert.equal(ident.owner.id, 'joao');
  assert.equal(ident.owner.displayName, 'João');
  assert.equal(ident.owner.locale, 'pt-BR');
  assert.deepEqual(ident.people, []);
  assert.equal(identity.getPreference(ident, 'language'), 'pt-BR');
  assert.equal(identity.getPreference(ident, 'briefingHour'), '08:30');
});

test('sem dono não há identidade', () => {
  assert.throws(() => identity.createIdentity(), /owner.id/);
  assert.throws(() => identity.createIdentity({ id: 'x' }), /displayName/);
});

test('adiciona pessoas com relação tipada e recusa relação desconhecida', () => {
  const ident = identity.createIdentity({ id: 'joao', displayName: 'João' });
  const person = identity.addPerson(ident, { id: 'ana', displayName: 'Ana', relation: 'partner' });
  assert.equal(person.relation, 'partner');
  assert.equal(identity.getPerson(ident, 'ana').displayName, 'Ana');
  assert.throws(() => identity.addPerson(ident, { id: 'bob', displayName: 'Bob', relation: 'vizinho' }), /relação desconhecida/);
  assert.throws(() => identity.addPerson(ident, { id: 'ana', displayName: 'Ana 2' }), /já existe/);
  const removed = identity.removePerson(ident, 'ana');
  assert.equal(removed.id, 'ana');
  assert.throws(() => identity.removePerson(ident, 'ana'), /não encontrada/);
});

test('preferências só aceitam chaves conhecidas', () => {
  const ident = identity.createIdentity({ id: 'joao', displayName: 'João' });
  assert.equal(identity.setPreference(ident, 'timezone', 'Europe/Lisbon'), 'Europe/Lisbon');
  assert.throws(() => identity.setPreference(ident, 'corFavorita', 'roxo'), /preferência desconhecida/);
  assert.throws(() => identity.setPreference(ident, 'language', undefined), /não aceita valor vazio/);
});

test('o resumo é o que uma branch herda — sem contexto de trabalho', () => {
  const ident = identity.createIdentity({ id: 'joao', displayName: 'João' });
  identity.addPerson(ident, { id: 'ana', displayName: 'Ana', relation: 'partner', notes: 'aniversário em março' });
  const summary = identity.summarize(ident);
  assert.equal(summary.owner.id, 'joao');
  assert.equal(summary.people.length, 1);
  assert.equal(summary.people[0].relation, 'partner');
  assert.equal('workingContext' in summary, false);
});
