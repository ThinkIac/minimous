'use strict';
// Fase 0 — minimous.governance: fail-closed, uma vez / sempre, recibo v3.
const test = require('node:test');
const assert = require('node:assert/strict');
const governance = require('../dist/governance.cjs');

test('sem aprovação a ação é bloqueada e o bloqueio fica registado', async () => {
  const store = governance.createGrantStore();
  assert.equal(governance.checkApproval(store, 'email:send'), false);
  await assert.rejects(
    () => governance.requireReceipt(store, { action: 'email:send', scope: 'to:ana@exemplo.com' }),
    (err) => err.code === 'GOVERNANCE_BLOCKED' && /sem aprovação/.test(err.message),
  );
  const blocks = governance.listBlocks(store);
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].action, 'email:send');
  assert.equal(blocks[0].reason, 'GOVERNANCE_NO_GRANT');
});

test('concessão "uma vez" vale para uma execução e depois acaba', async () => {
  const store = governance.createGrantStore();
  governance.grantOnce(store, { action: 'tasks:create', scope: 'board:videos' });
  const receipt = await governance.requireReceipt(store, { action: 'tasks:create', scope: 'board:videos' });
  assert.equal(receipt.version, 3);
  assert.equal(receipt.grant, 'once');
  assert.equal(receipt.action, 'tasks:create');
  assert.equal(receipt.scope, 'board:videos');
  assert.ok(receipt.receiptId);
  assert.equal(governance.checkApproval(store, 'tasks:create', 'board:videos'), false);
  await assert.rejects(
    () => governance.requireReceipt(store, { action: 'tasks:create', scope: 'board:videos' }),
    (err) => err.code === 'GOVERNANCE_BLOCKED',
  );
});

test('concessão "sempre" vale até ser revogada e não é curinga de scope', async () => {
  const store = governance.createGrantStore();
  const grant = governance.grantAlways(store, { action: 'notifications:publish', scope: 'briefing' });
  const first = await governance.requireReceipt(store, { action: 'notifications:publish', scope: 'briefing' });
  const second = await governance.requireReceipt(store, { action: 'notifications:publish', scope: 'briefing' });
  assert.equal(first.grant, 'always');
  assert.equal(second.grant, 'always');
  assert.notEqual(first.receiptId, second.receiptId);
  // Outro scope não herda a concessão: scope vazio não é curinga.
  assert.equal(governance.checkApproval(store, 'notifications:publish', 'outro'), false);
  governance.revoke(store, grant.id);
  assert.equal(governance.checkApproval(store, 'notifications:publish', 'briefing'), false);
  assert.throws(() => governance.revoke(store, grant.id), /não encontrada/);
});

test('quando o host injeta a governança do kernel, ela decide', async () => {
  const store = governance.createGrantStore();
  const hostGovernance = {
    requestApproval: async ({ action }) => {
      if (action === 'flows:run') {
        return { approved: true, grant: 'once', receiptId: 'host-receipt-1', decisionId: 'dec-9' };
      }
      return { approved: false, reason: 'POLICY_DENY' };
    },
  };
  const receipt = await governance.requireReceipt(store, { action: 'flows:run' }, hostGovernance);
  assert.equal(receipt.receiptId, 'host-receipt-1');
  assert.equal(receipt.decisionId, 'dec-9');
  await assert.rejects(
    () => governance.requireReceipt(store, { action: 'email:send' }, hostGovernance),
    (err) => err.code === 'GOVERNANCE_BLOCKED' && /POLICY_DENY/.test(err.message),
  );
});

test('concessão inválida é recusada no registo, não na hora de agir', () => {
  const store = governance.createGrantStore();
  assert.throws(() => governance.grant(store, { action: 'x', grant: 'para-sempre' }), /'once' ou 'always'/);
  assert.throws(() => governance.grant(store, { grant: 'once' }), /action é obrigatória/);
});
