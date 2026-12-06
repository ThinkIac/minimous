  // minimous.inbox — triagem unificada de email + mensagens

  // Fase 2. Um só lugar para triar o que chega: email (`email-manager`),
  // WhatsApp (`whatsapp-manager`) e Instagram (`instagram-suite`).
  // Cada item é classificado por prioridade (high | medium | low), recebe
  // um resumo e uma resposta SUGERIDA — e emite `minimous:inbox.triaged`.

  // REGRA DURA: o Minimous NUNCA envia sozinho. Enviar é uma ação com
  // efeito externo e exige recibo v3 (ver governance.type): `sendReply`
  // só corre depois de `requireReceipt` aprovar a ação
  // `<canal>:send` no scope `to:<destinatário>`. Sem recibo, o envio é
  // bloqueado com GOVERNANCE_BLOCKED, o bloqueio fica registado e o
  // remetente NUNCA é chamado — o teste prova-o. A sugestão de resposta é
  // só um rascunho; nada é enviado por sugestão.

  // A classificação é por regras determinísticas (palavras-chave e tipo
  // de item), não por LLM: a triagem tem de ser auditável e repetível.
  // O LLM (`agent.call_llm`) pode refinar a sugestão numa fase posterior,
  // sem mudar este contrato.

  // Dependências injetadas (nunca importadas):
  // - store: createInboxStore() — o estado. Trocar o store por um
  //   adaptador persistente não muda este módulo.
  // - emit(eventName, payload): função do host que publica o evento no
  //   barramento com envelope canônico e recibo (kernel Lógos).
  // - requireReceipt(input): função de governança ligada à instância
  //   (index.type) — sem ela, sendReply falha fechado.
  // - senders: {email, whatsapp, instagram} — cada um é uma função async
  //   ({to, text, receipt}) -> resultado, adaptada sobre host.getProxy
  //   (ver index.type). Sem remetente para o canal, o envio falha ANTES
  //   de pedir recibo — para não consumir uma concessão 'once' em vão.
var EVENTS, HIGH_KEYWORDS, LOW_KEYWORDS, LOW_KINDS, PRIORITIES, QUESTION_KEYWORDS, SEND_ACTIONS, SOURCES, classifyPriority, createInboxStore, fail, getTriaged, isNonEmptyString, listTriaged, noop, randomUUID, sendReply, suggestReply, summarizeText, triage,
  indexOf = [].indexOf;

({randomUUID} = require('node:crypto'));

EVENTS = {
  INBOX_TRIAGED: 'minimous:inbox.triaged'
};

SOURCES = ['email', 'whatsapp', 'instagram'];

SEND_ACTIONS = {
  email: 'email:send',
  whatsapp: 'whatsapp:send',
  instagram: 'instagram:send'
};

PRIORITIES = ['high', 'medium', 'low'];

HIGH_KEYWORDS = /urgente|urgent|asap|deadline|bloquead[oa]|bloqueador|falha|cr[ií]tico|pagamento|expira|vence hoje/i;

LOW_KEYWORDS = /newsletter|promoção|promo|oferta|desconto|unsubscribe|noreply|no-reply|marketing|novidades/i;

QUESTION_KEYWORDS = /preciso|precisas|pode|podes|quando|consegues|ajuda|responde|confirma/i;

LOW_KINDS = ['like', 'follow', 'reaction'];

fail = function(code, message) {
  var err;
  err = new Error(message);
  err.code = code;
  throw err;
};

noop = function() {};

isNonEmptyString = function(value) {
  return typeof value === 'string' && value.trim().length > 0;
};

createInboxStore = function() {
  var items;
  items = new Map();
  return {items};
};

summarizeText = function(text) {
  var flat;
  flat = text.replace(/\s+/g, ' ');
  flat = flat.trim();
  if (flat.length <= 140) {
    return flat;
  }
  return flat.slice(0, 137).trim() + '…';
};

classifyPriority = function(item, text) {
  var ref;
  if (item.kind && (ref = item.kind, indexOf.call(LOW_KINDS, ref) >= 0)) {
    return 'low';
  }
  if (HIGH_KEYWORDS.test(text)) {
    return 'high';
  }
  if (item.subject && HIGH_KEYWORDS.test(item.subject)) {
    return 'high';
  }
  if (item.prioritySender === true) {
    return 'high';
  }
  if (LOW_KEYWORDS.test(text)) {
    return 'low';
  }
  if (item.subject && LOW_KEYWORDS.test(item.subject)) {
    return 'low';
  }
  return 'medium';
};

suggestReply = function(item, priority, text) {
  var formal, name, subject;
  name = item.fromName || item.from;
  subject = item.subject || null;
  formal = item.source === 'email';
  if (priority === 'high') {
    if (formal) {
      return `Olá ${name}, obrigado pelo email. Isto é prioritário — vou tratar hoje e respondo com uma atualização ainda hoje.`;
    } else {
      return "Olá! Vi a tua mensagem — é prioritário, vou tratar disto hoje e já te digo alguma coisa.";
    }
  } else if (priority === 'medium') {
    if (formal) {
      if (subject) {
        return `Olá ${name}, obrigado pelo email sobre \"${subject}\". Vou rever e respondo em breve.`;
      } else {
        return `Olá ${name}, obrigado pelo email. Vou rever e respondo em breve.`;
      }
    } else {
      return 'Olá! Obrigado pela mensagem, vou rever e respondo em breve.';
    }
  } else {
    if (formal) {
      return 'Olá, obrigado. Vou ler com calma e respondo se for preciso.';
    } else {
      return 'Obrigado pela mensagem! Vou ver com calma.';
    }
  }
};

// Tria UM item e emite minimous:inbox.triaged.
// item: {ownerId, source, itemId, from, fromName?, subject?, text, kind?, receivedAt?, prioritySender?}
// Nada aqui envia: triar é só classificar e sugerir.
triage = function(store, item = {}, deps = {}) {
  var actionRequired, emit, now, priority, record, ref, text, triageResult;
  emit = deps.emit || noop;
  if (!isNonEmptyString(item != null ? item.ownerId : void 0)) {
    fail('INBOX_OWNER_REQUIRED', 'minimous.inbox: ownerId é obrigatório.');
  }
  if (ref = item.source, indexOf.call(SOURCES, ref) < 0) {
    fail('INBOX_SOURCE_UNKNOWN', `minimous.inbox: source desconhecida: ${item != null ? item.source : void 0}. Fontes válidas: ${SOURCES.join(', ')}.`);
  }
  if (!isNonEmptyString(item.itemId)) {
    fail('INBOX_ITEM_REQUIRED', 'minimous.inbox: itemId é obrigatório.');
  }
  if (!isNonEmptyString(item.from)) {
    fail('INBOX_FROM_REQUIRED', 'minimous.inbox: from é obrigatório.');
  }
  if (!isNonEmptyString(item.text)) {
    fail('INBOX_TEXT_REQUIRED', 'minimous.inbox: text é obrigatório.');
  }
  if (store.items.has(item.itemId)) {
    fail('INBOX_DUPLICATE', `minimous.inbox: item já triado: ${item.itemId}.`);
  }
  text = item.text;
  priority = classifyPriority(item, text);
  actionRequired = priority !== 'low' && (/\?/.test(text) || QUESTION_KEYWORDS.test(text));
  triageResult = {
    priority: priority,
    summary: summarizeText(text),
    actionRequired: actionRequired,
    suggestedReply: suggestReply(item, priority, text)
  };
  now = new Date().toISOString();
  record = {
    itemId: item.itemId,
    ownerId: item.ownerId,
    source: item.source,
    from: item.from,
    fromName: item.fromName || null,
    subject: item.subject || null,
    kind: item.kind || null,
    text: text,
    receivedAt: item.receivedAt || now,
    triage: triageResult,
    status: 'triaged',
    createdAt: now,
    sentAt: null,
    receiptId: null
  };
  store.items.set(record.itemId, record);
  emit(EVENTS.INBOX_TRIAGED, {
    ownerId: item.ownerId,
    source: item.source,
    itemId: item.itemId,
    triage: triageResult,
    suggestedReply: triageResult.suggestedReply
  });
  return record;
};

getTriaged = function(store, itemId) {
  return store.items.get(itemId);
};

listTriaged = function(store) {
  return [...store.items.values()];
};

// Envia a resposta a um item triado — SÓ com recibo v3 da governança.
// Ordem fail-closed, de propósito:
//   1. o item tem de existir e não ter sido já enviado;
//   2. o remetente do canal tem de estar configurado (senão falha ANTES
//      de pedir recibo, para não consumir uma concessão 'once' em vão);
//   3. requireReceipt tem de aprovar '<canal>:send' no scope
//      'to:<destinatário>' — sem aprovação, GOVERNANCE_BLOCKED e o
//      remetente nunca é chamado;
//   4. só então o remetente é chamado, com o recibo.
// deps: {requireReceipt, senders}.
sendReply = async function(store, itemId, replyText, deps = {}) {
  var action, receipt, record, ref, requireReceipt, result, sender;
  record = store.items.get(itemId);
  if (!record) {
    fail('INBOX_NOT_FOUND', `minimous.inbox: item não encontrado: ${itemId}.`);
  }
  if (record.status === 'sent') {
    fail('INBOX_ALREADY_SENT', `minimous.inbox: item ${itemId} já foi respondido em ${record.sentAt}.`);
  }
  if (!isNonEmptyString(replyText)) {
    fail('INBOX_REPLY_REQUIRED', 'minimous.inbox: replyText é obrigatório.');
  }
  sender = (ref = deps.senders) != null ? ref[record.source] : void 0;
  if (typeof sender !== 'function') {
    fail('INBOX_SENDER_NOT_CONFIGURED', `minimous.inbox: sem remetente configurado para ${record.source} — o envio não foi tentado nem foi pedida aprovação.`);
  }
  requireReceipt = deps.requireReceipt;
  if (typeof requireReceipt !== 'function') {
    fail('INBOX_GOVERNANCE_REQUIRED', 'minimous.inbox: sem requireReceipt injetado — sem governança não há envio.');
  }
  action = SEND_ACTIONS[record.source];
  receipt = (await requireReceipt({
    action,
    scope: `to:${record.from}`
  }));
  result = (await sender({
    to: record.from,
    text: replyText,
    receipt
  }));
  record.status = 'sent';
  record.sentAt = new Date().toISOString();
  record.receiptId = receipt.receiptId;
  return {
    itemId,
    source: record.source,
    sent: true,
    receiptId: receipt.receiptId,
    result: result != null ? result : null
  };
};

module.exports = {EVENTS, SOURCES, SEND_ACTIONS, PRIORITIES, createInboxStore, triage, getTriaged, listTriaged, sendReply};
