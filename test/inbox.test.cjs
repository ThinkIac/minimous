'use strict';
// Fase 2 — minimous.inbox: triagem unificada e REGRA DURA — nunca
// envia sem recibo v3 da governança. O teste do bloqueio prova que o
// remetente nunca é chamado sem aprovação.
const test = require('node:test');
const assert = require('node:assert/strict');
const inbox = require('../dist/inbox.cjs');
const governance = require('../dist/governance.cjs');

function emailItem(overrides = {}) {
  return {
    ownerId: 'joao',
    source: 'email',
    itemId: 'mail-1',
    from: 'ana@exemplo.com',
    fromName: 'Ana',
    subject: 'PR do Desktop precisa de revisão urgente',
    text: 'Olá João, o PR #2 está bloqueado há dois dias. Preciso da tua revisão hoje, é urgente — o CI está vermelho. Podes rever?',
    receivedAt: '2026-12-07T07:00:00.000Z',
    ...overrides,
  };
}

function whatsappItem(overrides = {}) {
  return {
    ownerId: 'joao',
    source: 'whatsapp',
    itemId: 'wa-1',
    from: '+351900000000',
    fromName: 'Biel',
    text: 'Boas! Quando puderes vê o board de vídeos, deixei lá um card novo.',
    receivedAt: '2026-12-07T07:30:00.000Z',
    ...overrides,
  };
}

test('tria um email urgente: prioridade alta, sugestão de resposta, evento emitido', () => {
  const store = inbox.createInboxStore();
  const emitted = [];
  const record = inbox.triage(store, emailItem(), {
    emit: (name, payload) => emitted.push({ name, payload }),
  });
  assert.equal(record.triage.priority, 'high');
  assert.equal(record.triage.actionRequired, true);
  assert.match(record.triage.summary, /PR #2/);
  assert.match(record.triage.suggestedReply, /prioritário/);
  assert.equal(record.status, 'triaged');
  assert.equal(emitted.length, 1);
  assert.equal(emitted[0].name, 'minimous:inbox.triaged');
  assert.equal(emitted[0].payload.source, 'email');
  assert.equal(emitted[0].payload.itemId, 'mail-1');
  assert.equal(emitted[0].payload.suggestedReply, record.triage.suggestedReply);
});

test('tria uma mensagem de WhatsApp: prioridade média, sugestão informal', () => {
  const store = inbox.createInboxStore();
  const record = inbox.triage(store, whatsappItem(), { emit: () => {} });
  assert.equal(record.triage.priority, 'medium');
  assert.equal(record.triage.actionRequired, true);
  assert.match(record.triage.suggestedReply, /Olá!/);
  assert.equal(inbox.listTriaged(store).length, 1);
});

test('newsletter vai para prioridade baixa e não exige ação', () => {
  const store = inbox.createInboxStore();
  const record = inbox.triage(store, emailItem({
    itemId: 'mail-2',
    subject: 'Newsletter semanal — ofertas de dezembro',
    text: 'A nossa newsletter desta semana traz ofertas e novidades. Cancele a subscrição aqui.',
  }), { emit: () => {} });
  assert.equal(record.triage.priority, 'low');
  assert.equal(record.triage.actionRequired, false);
});

test('REGRA DURA: sem aprovação, o envio é bloqueado e o remetente NUNCA é chamado', async () => {
  const store = inbox.createInboxStore();
  const grantStore = governance.createGrantStore();
  const sent = [];
  const deps = {
    requireReceipt: (input) => governance.requireReceipt(grantStore, input, null),
    senders: { email: async (msg) => { sent.push(msg); return { ok: true }; } },
  };
  inbox.triage(store, emailItem(), { emit: () => {} });
  await assert.rejects(
    () => inbox.sendReply(store, 'mail-1', 'Olá Ana, vou rever hoje.', deps),
    (err) => err.code === 'GOVERNANCE_BLOCKED',
  );
  // O bloqueio ficou registado na governança e nada foi enviado.
  assert.equal(sent.length, 0);
  assert.equal(governance.listBlocks(grantStore).length, 1);
  assert.equal(governance.listBlocks(grantStore)[0].action, 'email:send');
  assert.equal(inbox.getTriaged(store, 'mail-1').status, 'triaged');
});

test('com concessão "uma vez", o envio acontece uma vez e o recibo fica no registo', async () => {
  const store = inbox.createInboxStore();
  const grantStore = governance.createGrantStore();
  const sent = [];
  const deps = {
    requireReceipt: (input) => governance.requireReceipt(grantStore, input, null),
    senders: { email: async (msg) => { sent.push(msg); return { ok: true, id: 'sent-1' }; } },
  };
  inbox.triage(store, emailItem(), { emit: () => {} });
  governance.grantOnce(grantStore, { action: 'email:send', scope: 'to:ana@exemplo.com' });
  const result = await inbox.sendReply(store, 'mail-1', 'Olá Ana, vou rever hoje.', deps);
  assert.equal(result.sent, true);
  assert.equal(result.source, 'email');
  assert.ok(result.receiptId);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, 'ana@exemplo.com');
  assert.equal(sent[0].text, 'Olá Ana, vou rever hoje.');
  assert.equal(sent[0].receipt.version, 3);
  assert.equal(inbox.getTriaged(store, 'mail-1').status, 'sent');
  // Segundo envio do mesmo item é recusado — não há duplo envio.
  await assert.rejects(
    () => inbox.sendReply(store, 'mail-1', 'Outra vez.'),
    (err) => err.code === 'INBOX_ALREADY_SENT',
  );
  assert.equal(sent.length, 1);
});

test('sem remetente configurado, falha antes de pedir recibo (não gasta a concessão)', async () => {
  const store = inbox.createInboxStore();
  const grantStore = governance.createGrantStore();
  governance.grantOnce(grantStore, { action: 'whatsapp:send', scope: 'to:+351900000000' });
  inbox.triage(store, whatsappItem(), { emit: () => {} });
  await assert.rejects(
    () => inbox.sendReply(store, 'wa-1', 'Vou ver.', {
      requireReceipt: (input) => governance.requireReceipt(grantStore, input, null),
      senders: {},
    }),
    (err) => err.code === 'INBOX_SENDER_NOT_CONFIGURED',
  );
  // A concessão 'once' continua válida: não foi consumida.
  assert.equal(governance.checkApproval(grantStore, 'whatsapp:send', 'to:+351900000000'), true);
});
