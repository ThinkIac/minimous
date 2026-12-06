# Minimous

**O mini-Muse nativo do ThinkIac** — um pacote que transforma o agente
genérico do ThinkIac num assistente pessoal: identidade, memória
consolidada, proatividade, briefing, metas e uma sessão contínua. Escrito
em LogosType (`.type`) direto, sobre o kernel Lógos.

> Nome só de sacanagem: "mini-Muse". O plano completo está em
> `docs/contracts.md` e no plano do projeto (Fases 0–5). **A Fase 5
> (reservas e compras) fica num pacote à parte, por decisão do João —
> nada de dinheiro neste repo.**

## O que é

O ThinkIac já tem quase todas as peças de um assistente pessoal,
espalhadas em ~70 pacotes (`agent.call_llm`, `memory`, `tasks`,
`calendar`, `flows`, `notifications`, `email-manager`, `specialists`…).
O que faltava era a camada que junta tudo: **quem** é o dono, **o que**
foi decidido, **o que** há para fazer hoje — num fio contínuo.

O Minimous é essa camada. Ele **orquestra, não reimplementa**: se um
pacote já faz, o Minimous usa — via eventos do Lógos, nunca por chamada
direta entre pacotes.

## A sessão default transicional

O princípio central, desde a Fase 0:

- **`minimous:session.default` é o fio canônico.** Uma única sessão
  default por dono, persistente. Nela vivem identidade, memória
  consolidada e decisões. **Ela nunca é apagada.**
- **Conversas paralelas são branches da default.** Cada chat novo abre
  uma sessão filha: herda identidade e memória, mas tem contexto de
  trabalho próprio e isolado — o que você discute no board de vídeos
  não polui a conversa dos PRs.
- **O merge consolida de volta.** Quando uma branch termina, os fatos
  novos vão para a `memory` e as decisões para a default. Nada se
  perde, nada duplica.
- **Regra de ouro: a default nunca executa ação externa sozinha.** Ela
  só guarda contexto. Ação acontece nas sessões de trabalho, com
  aprovação.

```
default (fio canônico — identidade, memória, decisões)
   ├── branch "Board de vídeos"  (contexto isolado)
   │      └── merge → fatos e decisões consolidados
   └── branch "Rever PRs"        (contexto isolado)
          └── merge → fatos e decisões consolidados
```

Eventos: `minimous:session.branched`, `minimous:session.merged`,
`minimous:session.summary.ready`.

## Governança — "uma vez / sempre"

Qualquer ação com efeito externo (enviar, agendar, publicar, executar)
exige um **recibo v3** do kernel. Sem aprovação, a ação é **bloqueada e
o bloqueio fica registado** — nada passa por omissão.

O dono aprova na Shell, por ação e por âmbito:

- **Uma vez** — vale para a próxima execução daquela ação naquele
  âmbito, e depois acaba.
- **Sempre** — vale até ser revogada explicitamente.

Âmbito vazio não é curinga: uma concessão `sempre` para
`notifications:publish` no âmbito `briefing` não autoriza publicar
noutro âmbito. A autoridade é a governança do kernel
(`cognitive-governance`, Lógos #84); quando o host a injeta, ela decide
e o recibo vem dela. Ver `docs/contracts.md` e `src/governance.type`.

## Estado — Fases 0–4 (esta branch)

| Módulo | Estado |
|---|---|
| `minimous.session` | ✅ default, branch, merge, isolamento (testado) |
| `minimous.identity` | ✅ dono, pessoas, relações, preferências (testado) |
| `minimous.governance` | ✅ recibos v3, uma vez / sempre, fail-closed (testado) |
| `minimous.memory` | ✅ consolidação diária, dedupe, esquecimento (testado) |
| `minimous.schedule` | ✅ eventos do dia, conflitos, "o que eu tenho hoje?" (testado) |
| `minimous.briefing` | ✅ briefing matinal como pacote (testado) |
| `minimous.inbox` | ✅ email + mensagens triados, sem envio sem aprovação (testado) |
| `minimous.reminders` | ✅ lembretes sobre `flows` (testado) |
| `minimous.proactive` | ✅ observar → sugerir → agir com aprovação, dedupe, bloqueio registado (testado) |
| `minimous.docs` / `minimous.knowledge` | ✅ docs via `agent.call_llm` + `file-manager`; busca unificada nas 3 fontes (testado) |
| Dispositivos | ✅ orquestrados como sugestões governadas sobre `desktop-control` / `hermes` (testado) |
| `minimous.goals` | ✅ metas, progresso, check-ins, ligação a tasks via eventos (testado) |
| `minimous.voice` | ✅ narração do briefing sobre `elevenlabs`, escuta texto → comando (testado) |
| `minimous.feed` | ✅ curadoria do workspace, itens ranqueados (testado) |

Os 17 eventos das Fases 0–4 estão **declarados** em
`package.json` → `runtime.provides.events` (com schemas) e todos têm
emissor implementado e testado — exceto `minimous:identity.updated`,
que continua sem emissor (a identidade é dado puro; ver
`docs/contracts.md` §6).

## Estrutura

```
ThinkIac/minimous
├── src/
│   ├── index.type        # entrada: provideMinimous(host) + createMinimous()
│   ├── session.type      # minimous.session — default, branch, merge
│   ├── identity.type     # minimous.identity — dono, pessoas, preferências
│   ├── governance.type   # minimous.governance — recibos v3, uma vez/sempre
│   ├── memory.type       # minimous.memory — consolidação diária (Fase 1)
│   ├── schedule.type     # minimous.schedule — eventos do dia (Fase 1)
│   ├── briefing.type     # minimous.briefing — resumo matinal (Fase 2)
│   ├── inbox.type        # minimous.inbox — triagem unificada (Fase 2)
│   ├── reminders.type    # minimous.reminders — lembretes sobre flows (Fase 2)
│   ├── proactive.type    # minimous.proactive — observar → sugerir → agir
│   ├── docs.type         # minimous.docs — documentos via agent + file-manager
│   ├── knowledge.type    # minimous.knowledge — busca unificada (3 fontes)
│   ├── goals.type        # minimous.goals — metas, progresso, check-ins
│   ├── voice.type        # minimous.voice — narração (elevenlabs) + escuta
│   └── feed.type         # minimous.feed — curadoria do workspace
├── lib/
│   └── kernel-events.cjs # re-export do contrato canônico do kernel (Lógos #83)
├── dist/                 # gerado por `npm run build` (commitado, padrão mcp)
├── scripts/build.cjs     # compila src/*.type -> dist/*.cjs (LogosType)
├── test/                 # node --test, contra o dist compilado
├── docs/contracts.md     # contratos de eventos e governança
├── package.json          # runtime.provides.events com os 17 eventos (Fases 0–4)
└── index.cjs             # entry: re-exporta dist/index.cjs
```

## Convenções (para os próximos trabalhadores)

- **LogosType direto.** Fonte em `src/*.type`, sintaxe CoffeeScript 2
  com `->`, `require 'x'`, `#{}`. Compilar com `npm run build`
  (usa a `devDependency` `logostype`, pin `acdcc60…`, igual ao `mcp`).
  O `dist/` é commitado — regenerar sempre antes de commitar.
- **CJS, não ESM.** O `.type` compila para CommonJS (padrão `mcp`):
  `require`/`module.exports`. Por isso `lib/kernel-events.cjs` é `.cjs`
  (a versão do `calendar` é ESM; aqui a lógica é a mesma, a sintaxe
  adapta-se ao pacote).
- **Módulos puros, dependências injetadas.** `session`, `identity` e
  `governance` não importam `logos` nem tocam em disco: recebem `store`,
  `emit`, `memoryRemember` e `hostGovernance` por injeção. É isto que
  permite testar sem runtime — manter o padrão nos módulos das Fases
  1–4.
- **Nunca import direto entre pacotes.** Comunicação só via eventos do
  Lógos (envelope canônico, `lib/kernel-events.cjs`) e `host.getProxy`.
- **Eventos novos:** declarar primeiro em `package.json`
  (`runtime.provides.events` + `eventSchemas`), documentar em
  `docs/contracts.md`, e só depois implementar o módulo.
- **Ficheiros reservados para as próximas fases** (não criar fora
  destes nomes): `src/memory.type`, `src/schedule.type`,
  `src/briefing.type`, `src/inbox.type`, `src/reminders.type`,
  `src/proactive.type`, `src/docs.type`, `src/knowledge.type`,
  `src/goals.type`, `src/voice.type`, `src/feed.type`.
- **Sem CI em ficheiro de workflow.** O `.github/workflows/*` dá 403
  no push via app — o João sobe o CI. Não incluir workflow nesta
  branch.

## Usar

```js
const { createMinimous } = require('minimous');

const mini = createMinimous({
  ownerId: 'joao',
  owner: { id: 'joao', displayName: 'João', timezone: 'America/Sao_Paulo' },
  emit: (event, payload) => host.dispatchEvent(event, payload),
  memoryRemember: (fact) => memory.remember(fact), // Fase 1 liga o pacote `memory`
  synthesizeSpeech: (input) => elevenlabs.synthesizeSpeech(input), // Fase 4: TTS
  scheduleReminder: (reminder) => flows.schedule(reminder), // Fase 4/2: check-ins (por omissão, o Minimous cria o lembrete no minimous.reminders)
  feedInterests: ['vídeo', 'thinkiac'], // Fase 4: interesses do dono
});

const branch = mini.branch({ topic: 'videos', title: 'Board de vídeos' });
mini.appendContext(branch.id, { type: 'fact', text: 'o board chama-se Criação de Vídeos' });
const summary = await mini.merge(branch.id); // consolida na default + memória

// Ação externa só com recibo:
const receipt = await mini.requireReceipt({ action: 'email:send', scope: 'to:ana@exemplo.com' });

// Fase 1 — consolidação diária (factos duradouros promovem, o resto esquece):
const consolidation = await mini.consolidateMemory({
  date: '2026-12-06',
  entries: [
    { type: 'fact', text: 'o João prefere pt-BR' },
    { type: 'message', text: 'olá, vamos rever os PRs?' }, // esquecido
  ],
}); // { factsPromoted: 1, factsForgotten: 1, factsSkipped: 0, ... }

// Fase 1 — "o que eu tenho hoje?" (o calendar alimenta o espelho via barramento):
mini.applyCalendarEvent('calendar:event.created', {
  eventId: 'ev-1', title: 'Daily',
  startsAt: '2026-12-06T12:00:00.000Z', endsAt: '2026-12-06T12:30:00.000Z',
  attendeeIds: [],
});
const today = await mini.whatDoIHaveToday({ date: '2026-12-06' });
console.log(today.text); // "Em 2026-12-06 tens 1 evento:\n- 09:00–09:30 Daily"

// Fase 2 — briefing matinal como pacote (fontes via host.getProxy):
const brief = await mini.generateBriefing({ date: '2026-12-07' });
// brief.sections: changed, ci (status green/red), pending, calendar, nextStep

// Fase 2 — triagem unificada (só classifica e sugere; nunca envia sozinho):
const item = mini.triageInbox({
  source: 'email', itemId: 'm-1', from: 'ana@exemplo.com',
  subject: 'Revisão urgente', text: 'Podes rever o PR #2 hoje? É urgente.',
});
// item.triage: { priority: 'high', summary, actionRequired, suggestedReply }
mini.grantOnce({ action: 'email:send', scope: 'to:ana@exemplo.com' });
await mini.sendInboxReply('m-1', item.triage.suggestedReply);

// Fase 2 — lembretes recorrentes sobre o flows:
const reminder = await mini.createReminder({
  text: 'Fazer o briefing matinal', dueAt: '2026-12-08T08:30:00.000Z', recurrence: 'daily',
});
await mini.checkRemindersDue(new Date()); // emite minimous:reminder.due aos vencidos

// Fase 4 — metas, voz e feed:
const goal = mini.createGoal({ title: 'Publicar o Minimous', checkInIntervalDays: 7 });
mini.recordGoalProgress(goal.id, { progress: 40, note: 'Fase 4 feita' });
await mini.checkInGoal(goal.id); // pede o lembrete do próximo check-in
mini.onTaskEvent({ type: 'tasks:task.completed', taskId: 'task-x' }); // via barramento
const narration = await mini.narrateBriefing({ date: '2026-12-06', sections: [{ title: 'PRs', items: ['Desktop #2 em draft'] }] });
const command = await mini.receiveTranscript({ text: 'me faz um briefing' }); // {kind: 'briefing', ...}
const curated = mini.curateFeed({ tasks: [{ id: 't1', title: 'Exportar o vídeo Ada' }] }, 5);
```

## Usar — Fase 3 (proatividade, docs, conhecimento)

```js
// Observar o barramento: uma tarefa criada vira sugestão.
const { suggestion } = mini.observe({ name: 'tasks:task.created', payload: { taskId: 't-1', title: 'Testar o .exe' } });
// O dono aprova na Shell ('uma vez' ou 'sempre') e a sugestão executa:
mini.grantOnce({ action: 'notifications:publish', scope: 'tasks' });
await mini.resolveSuggestion(suggestion.id, 'approve'); // sem aprovação -> GOVERNANCE_BLOCKED, nada executa

// Dispositivo como sugestão governada (nunca controlo direto):
const dev = mini.suggestDeviceAction({ device: 'desktop', verb: 'lock-screen' });

// Documento (rascunho via agent.call_llm, ficheiro via file-manager):
const doc = await mini.createDoc({ kind: 'document', title: 'Plano de vídeos', content: '# Plano' });

// Uma consulta, três fontes ranqueadas:
const found = await mini.searchKnowledge('plano de vídeos'); // file-manager + notebook + embeddings
```

## Testes

```sh
npm test    # build + node --test (104 testes, Fases 0–4)
npm run check  # node --check em todos os .cjs
```

Os testes usam um duplo local do kernel em `node_modules/logos`
(gitignored, só para validação local) — o pacote real usa o `logos` do
kernel. Sem runtime, sem rede, sem credenciais.

## Dependências (só via eventos)

`memory`, `agent`, `tasks`, `calendar` (instalar no perfil),
`flows`, `notifications`, `email-manager`, `specialists`,
`cognitive-governance`, `chromium-playwright`, `file-manager`,
`embeddings`, `notebook`, `desktop-control`, `hermes`,
`elevenlabs` (Fase 4, TTS da narração).
