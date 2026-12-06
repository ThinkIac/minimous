'use strict';
// Fases 0–4 — entrada do pacote: createMinimous e provideMinimous.
// União dos testes de índice das Fases 0, 1 e 2 (as Fases 3 e 4
// testam a ligação na instância em phase3.test.cjs e goals.test.cjs).
// O `logos` aqui é o duplo de teste em node_modules/logos (só local,
// gitignored): simula o host com dispatchEvent/getProxy. O pacote real
// usa o `logos` do kernel.
const test = require('node:test');
const assert = require('node:assert/strict');
const minimous = require('..');

test('createMinimous cria default, abre branch isolada e faz merge', async () => {
  const dispatched = [];
  const instance = minimous.createMinimous({
    ownerId: 'joao',
    owner: { id: 'joao', displayName: 'João' },
    emit: (name, payload) => dispatched.push({ name, payload }),
    memoryRemember: async () => {},
  });
  assert.equal(instance.package, 'minimous');
  assert.equal(instance.getDefault().id, 'default');
  assert.equal(instance.identity.owner.displayName, 'João');
  const branch = instance.branch({ topic: 'prs', title: 'Rever PRs' });
  instance.appendContext(branch.id, { type: 'fact', text: 'o Desktop #2 precisa de teste no .exe' });
  const summary = await instance.merge(branch.id);
  assert.equal(summary.factsConsolidated, 1);
  assert.equal(instance.getDefault().facts.length, 1);
  assert.deepEqual(dispatched.map((e) => e.name), [
    'minimous:session.branched',
    'minimous:session.merged',
    'minimous:session.summary.ready',
  ]);
});
test('a default da instância nunca executa ação externa sozinha', () => {
  const instance = minimous.createMinimous({ ownerId: 'joao' });
  const def = instance.getDefault();
  // A sessão default não expõe nenhuma superfície de ação: só guarda
  // contexto (workingContext, facts, decisions). Se um dia aparecer um
  // método de execução aqui, este teste tem de ser atualizado — de
  // propósito, para a regra de ouro não morrer em silêncio.
  for (const key of ['execute', 'dispatch', 'dispatchEvent', 'send', 'act', 'runTool']) {
    assert.equal(typeof def[key], 'undefined', `default não pode expor ${key}`);
  }
  assert.ok(Array.isArray(def.workingContext));
});
test('provideMinimous regista o módulo e liga emit ao host', async () => {
  const dispatched = [];
  const host = {
    dispatchEvent: (name, payload) => dispatched.push({ name, payload }),
    getProxy: () => null,
    log: () => {},
  };
  const module = minimous.provideMinimous(host);
  assert.equal(module.name, 'minimous');
  const instance = module.api.createMinimous({ ownerId: 'joao' });
  assert.equal(module.api.getMinimous('joao'), instance);
  const branch = instance.branch({ topic: 'teste' });
  assert.equal(dispatched.length, 1);
  assert.equal(dispatched[0].name, 'minimous:session.branched');
  assert.equal(dispatched[0].payload.sessionId, branch.id);
  await module.close();
});
test('Fase 1 — a instância consolida memória e o merge não duplica na consolidação', async () => {
  const dispatched = [];
  const remembered = [];
  const instance = minimous.createMinimous({
    ownerId: 'joao',
    owner: { id: 'joao', displayName: 'João', timezone: 'America/Sao_Paulo' },
    emit: (name, payload) => dispatched.push({ name, payload }),
    memoryRemember: async (fact) => { remembered.push(fact); },
  });
  const branch = instance.branch({ topic: 'videos', title: 'Board de vídeos' });
  instance.appendContext(branch.id, { type: 'fact', text: 'o board chama-se Criação de Vídeos' });
  await instance.merge(branch.id);
  assert.equal(remembered.length, 1);
  // A consolidação do resumo do merge não re-promove o facto do merge.
  const summary = await instance.consolidateSessionSummary({
    ownerId: 'joao',
    sessionId: branch.id,
    facts: ['o board chama-se Criação de Vídeos'],
    decisions: ['publicar o reel na sexta'],
  });
  assert.equal(summary.factsPromoted, 1);
  assert.equal(summary.factsSkipped, 1);
  assert.equal(remembered.length, 2);
  assert.equal(instance.listPromotedFacts().length, 2);
  assert.ok(instance.hasPromotedFact('o board chama-se Criação de Vídeos'));
  assert.ok(dispatched.some((e) => e.name === 'minimous:memory.consolidated'));
  assert.equal(await instance.forgetFact('publicar o reel na sexta'), true);
  assert.equal(instance.listPromotedFacts().length, 1);
});
test('Fase 1 — a instância responde "o que eu tenho hoje?" a partir do calendar', async () => {
  const dispatched = [];
  const instance = minimous.createMinimous({
    ownerId: 'joao',
    owner: { id: 'joao', displayName: 'João', timezone: 'America/Sao_Paulo' },
    emit: (name, payload) => dispatched.push({ name, payload }),
  });
  instance.applyCalendarEvent('calendar:event.created', {
    eventId: 'ev-1', title: 'Daily', startsAt: '2026-12-06T12:00:00.000Z', endsAt: '2026-12-06T12:30:00.000Z', attendeeIds: [],
  });
  instance.applyCalendarEvent('calendar:event.created', {
    eventId: 'ev-2', title: 'Rever PRs', startsAt: '2026-12-06T12:30:00.000Z', endsAt: '2026-12-06T13:30:00.000Z', attendeeIds: [],
  });
  const answer = await instance.whatDoIHaveToday({ date: '2026-12-06' });
  assert.equal(answer.eventCount, 2);
  assert.match(answer.text, /09:00–09:30 Daily/);
  assert.match(answer.text, /09:30–10:30 Rever PRs/);
  assert.ok(dispatched.some((e) => e.name === 'minimous:schedule.day.ready'));
});
test('Fase 1 — provideMinimous subscreve o calendar do host e liga os sinks', async () => {
  const dispatched = [];
  const subscriptions = {};
  const remembered = [];
  const listed = { calls: 0 };
  const host = {
    dispatchEvent: (name, payload) => dispatched.push({ name, payload }),
    on: (name, handler) => { subscriptions[name] = handler; return () => delete subscriptions[name]; },
    getProxy: (pkg) => {
      if (pkg === 'memory') return { remember: async (fact) => { remembered.push(fact); } };
      if (pkg === 'calendar') {
        return {
          listEvents: async () => {
            listed.calls += 1;
            return { events: [
              { id: 'ev-host', title: 'Daily', startAt: '2026-12-06T12:00:00.000Z', endAt: '2026-12-06T12:30:00.000Z' },
            ] };
          },
        };
      }
      return null;
    },
    log: () => {},
  };
  const module = minimous.provideMinimous(host);
  assert.deepEqual(Object.keys(subscriptions).sort(), [
    'calendar:event.created',
    'calendar:event.deleted',
    'calendar:event.updated',
  ]);
  const instance = module.api.createMinimous({ ownerId: 'joao', owner: { id: 'joao', displayName: 'João' } });
  // Um evento do barramento chega ao schedule da instância.
  subscriptions['calendar:event.created']({
    eventId: 'ev-bus', title: 'Foco', startsAt: '2026-12-06T15:00:00.000Z', endsAt: '2026-12-06T16:00:00.000Z', attendeeIds: [],
  });
  assert.equal(instance.getCalendarEvent('ev-bus').title, 'Foco');
  // O pull do calendar alimenta o espelho e o sink de memória é usado.
  const day = await instance.refreshDay({ date: '2026-12-06' });
  assert.equal(listed.calls, 1);
  assert.equal(day.eventCount, 2);
  await instance.consolidateMemory({
    entries: [{ type: 'fact', text: 'o João prefere pt-BR' }],
  });
  assert.equal(remembered.length, 1);
  await module.close();
  assert.deepEqual(Object.keys(subscriptions), []);
});
test('Fase 2 — createMinimous expõe briefing, inbox e reminders ligados', async () => {
  const dispatched = [];
  const sent = [];
  const instance = minimous.createMinimous({
    ownerId: 'joao',
    owner: { id: 'joao', displayName: 'João' },
    emit: (name, payload) => dispatched.push({ name, payload }),
    briefingSources: {
      pullRequests: async () => [{ repo: 'ThinkIac/Desktop', number: 2, title: 'Fix', state: 'open', updatedAt: '2026-12-06T18:00:00.000Z' }],
      ciRuns: async () => [{ repo: 'ThinkIac/Desktop', workflow: 'windows.yml', status: 'success' }],
      tasks: async () => [],
      calendarEvents: async () => [],
      pendingApprovals: async () => [],
    },
    inboxSenders: { email: async (msg) => { sent.push(msg); return { ok: true }; } },
  });
  // Briefing pela instância: agrega e emite.
  const brief = await instance.generateBriefing({ date: '2026-12-07' });
  assert.equal(brief.sections.ci.status, 'green');
  assert.equal(brief.sections.pending.pullRequests.count, 1);
  assert.equal(instance.listBriefings().length, 1);
  // Inbox pela instância: tria e emite; sem aprovação não envia.
  const item = instance.triageInbox({
    source: 'email', itemId: 'm-1', from: 'ana@exemplo.com', fromName: 'Ana',
    subject: 'Olá', text: 'Olá, só para dizer que está tudo bem.',
  });
  assert.equal(item.triage.priority, 'medium');
  await assert.rejects(
    () => instance.sendInboxReply('m-1', 'Obrigado!'),
    (err) => err.code === 'GOVERNANCE_BLOCKED',
  );
  assert.equal(sent.length, 0);
  // Reminders pela instância: cria, dispara no horário, emite.
  const reminder = await instance.createReminder({ text: 'Briefing', dueAt: '2026-12-07T08:30:00.000Z' });
  const due = await instance.checkRemindersDue(new Date('2026-12-07T08:30:00.000Z'));
  assert.equal(due.due.length, 1);
  assert.equal(reminder.id, due.due[0].id);
  assert.deepEqual(dispatched.map((e) => e.name), [
    'minimous:briefing.ready',
    'minimous:inbox.triaged',
    'minimous:reminder.due',
  ]);
});
test('provideMinimous expõe os módulos da Fase 2 na api', () => {
  const host = { dispatchEvent: () => {}, getProxy: () => null, log: () => {} };
  const module = minimous.provideMinimous(host);
  assert.equal(typeof module.api.briefing.generateBriefing, 'function');
  assert.equal(typeof module.api.inbox.triage, 'function');
  assert.equal(typeof module.api.reminders.createReminder, 'function');
});
