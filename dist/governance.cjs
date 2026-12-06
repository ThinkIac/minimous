// minimous.governance — aprovações "uma vez / sempre" e recibos v3

// Fase 0. O Minimous nunca executa ação com efeito externo sem recibo.
// Este módulo é o lado do pacote no contrato de governança do Lógos:

// - A autoridade é a governança do kernel (`cognitive-governance` /
//   Lógos #84): quando o host injeta `hostGovernance` (com
//   `requestApproval`), a decisão é dele e o recibo vem dele.
// - Sem host, o módulo é FAIL-CLOSED: ação sem aprovação registada é
//   negada e fica registada como bloqueio. Nada "passa por omissão".
// - "Uma vez" e "sempre" são concessões do dono, registadas aqui:
//   `grantOnce` vale para a próxima execução daquela ação; `grantAlways`
//   vale até ser revogada. Conceder é um ato do dono (via Shell), nunca
//   do pacote — estas funções só registam o que o dono decidiu.

// Recibo v3 (o mesmo envelope do kernel, ThinkIac/ThinkIac#83/#84):
// {version: 3, receiptId, action, scope, actor, grant: 'once'|'always',
//  grantedAt, expiresAt|null, decisionId|null}

// Ação é identificada por `action` (ex.: 'tasks:create', 'email:send')
// com `scope` (ex.: 'board:criacao-de-videos', 'to:joao@exemplo.com').
// Uma concessão 'always' sem scope só vale para a ação exata; scope
// vazio não é curinga — curinga seria permissão implícita.
var RECEIPT_VERSION, checkApproval, createGrantStore, fail, findGrant, grant, grantAlways, grantOnce, isNonEmptyString, listBlocks, listGrants, matches, randomUUID, requireReceipt, revoke, usable;

({randomUUID} = require('node:crypto'));

RECEIPT_VERSION = 3;

fail = function(code, message) {
  var err;
  err = new Error(message);
  err.code = code;
  throw err;
};

isNonEmptyString = function(value) {
  return typeof value === 'string' && value.trim().length > 0;
};

createGrantStore = function() {
  var blocks, grants;
  grants = [];
  blocks = [];
  return {grants, blocks};
};

// Regista uma concessão feita pelo dono. `grant` é 'once' ou 'always'.
// `expiresAt` só faz sentido para 'once' com prazo; 'always' não expira
// sozinho — só por revogação explícita.
grant = function(store, input) {
  var record, ref;
  if (!isNonEmptyString(input != null ? input.action : void 0)) {
    fail('GOVERNANCE_ACTION_REQUIRED', 'minimous.governance: action é obrigatória.');
  }
  if ((ref = input.grant) !== 'once' && ref !== 'always') {
    fail('GOVERNANCE_GRANT_INVALID', "minimous.governance: grant deve ser 'once' ou 'always'.");
  }
  record = {
    id: randomUUID(),
    action: input.action,
    scope: input.scope || null,
    grant: input.grant,
    actor: input.actor || 'owner',
    grantedAt: new Date().toISOString(),
    expiresAt: input.expiresAt || null,
    decisionId: input.decisionId || null,
    used: false
  };
  store.grants.push(record);
  return record;
};

grantOnce = function(store, input) {
  return grant(store, {
    ...input,
    grant: 'once'
  });
};

grantAlways = function(store, input) {
  return grant(store, {
    ...input,
    grant: 'always'
  });
};

revoke = function(store, grantId) {
  var index;
  index = store.grants.findIndex(function(g) {
    return g.id === grantId;
  });
  if (index === -1) {
    fail('GOVERNANCE_GRANT_NOT_FOUND', `minimous.governance: concessão não encontrada: ${grantId}.`);
  }
  return store.grants.splice(index, 1)[0];
};

listGrants = function(store) {
  return [...store.grants];
};

listBlocks = function(store) {
  return [...store.blocks];
};

matches = function(record, action, scope) {
  if (record.action !== action) {
    return false;
  }
  if (!record.scope) {
    return true;
  }
  return record.scope === scope;
};

usable = function(record) {
  if (record.used) {
    return false;
  }
  if (record.expiresAt && Date.parse(record.expiresAt) <= Date.now()) {
    return false;
  }
  return true;
};

// Verifica se há concessão válida. Concessão 'once' é consumida na
// verificação que aprova (não na simples leitura — ver checkApproval).
findGrant = function(store, action, scope) {
  return store.grants.find(function(g) {
    return matches(g, action, scope) && usable(g);
  });
};

checkApproval = function(store, action, scope) {
  return Boolean(findGrant(store, action, scope));
};

// Exige recibo antes de agir. Sem concessão válida:
// - regista o bloqueio (auditoria: quem tentou o quê, quando);
// - lança GOVERNANCE_BLOCKED — a ação NÃO acontece.
// Com concessão válida, devolve o recibo v3 e consome a 'once'.
requireReceipt = async function(store, input, hostGovernance) {
  var action, actor, block, decision, record, scope;
  if (!isNonEmptyString(input != null ? input.action : void 0)) {
    fail('GOVERNANCE_ACTION_REQUIRED', 'minimous.governance: action é obrigatória.');
  }
  action = input.action;
  scope = input.scope || null;
  actor = input.actor || 'owner';
  // Se o host injeta a governança do kernel, ela decide. O recibo local
  // só existe quando o host não está presente (modo fail-closed local).
  if (hostGovernance && typeof hostGovernance.requestApproval === 'function') {
    decision = (await hostGovernance.requestApproval({action, scope, actor}));
    if (!(decision && decision.approved)) {
      block = {
        action,
        scope,
        actor,
        reason: (decision != null ? decision.reason : void 0) || 'GOVERNANCE_DENIED',
        at: new Date().toISOString()
      };
      store.blocks.push(block);
      fail('GOVERNANCE_BLOCKED', `minimous.governance: ação bloqueada pela governança: ${action} (${block.reason}).`);
    }
    return decision.receipt || {
      version: RECEIPT_VERSION,
      receiptId: decision.receiptId || randomUUID(),
      action,
      scope,
      actor,
      grant: decision.grant || 'once',
      grantedAt: new Date().toISOString(),
      expiresAt: null,
      decisionId: decision.decisionId || null
    };
  }
  record = findGrant(store, action, scope);
  if (!record) {
    block = {
      action,
      scope,
      actor,
      reason: 'GOVERNANCE_NO_GRANT',
      at: new Date().toISOString()
    };
    store.blocks.push(block);
    fail('GOVERNANCE_BLOCKED', `minimous.governance: ação bloqueada — sem aprovação do dono para ${action}${scope ? ` (scope ${scope})` : ''}. Peça aprovação 'uma vez' ou 'sempre' na Shell.`);
  }
  if (record.grant === 'once') {
    record.used = true;
  }
  return {
    version: RECEIPT_VERSION,
    receiptId: randomUUID(),
    action,
    scope,
    actor,
    grant: record.grant,
    grantedAt: record.grantedAt,
    expiresAt: record.expiresAt,
    decisionId: record.decisionId
  };
};

module.exports = {RECEIPT_VERSION, createGrantStore, grant, grantOnce, grantAlways, revoke, listGrants, listBlocks, checkApproval, requireReceipt};
