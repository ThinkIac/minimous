# Contratos do Minimous — eventos e governança

Versão 1.2 — Fases 0–4 (2026-12-06). Fonte de verdade do catálogo:
`package.json` → `runtime.provides.events` + `eventSchemas`. O kernel
Lógos monta o catálogo dinâmico no boot a partir dos manifestos dos
pacotes instalados (ThinkIac/ThinkIac#83); um perfil sem Minimous não
tem `minimous:*`.

## 1. Eventos

Todos os eventos são `semantic: signal`, `dataClassification: internal`,
`schemaVersion: 1`, com envelope canônico v3 do kernel
(`lib/kernel-events.cjs` re-exporta `buildCanonicalEvent`,
`validateCanonicalEvent`, `getEventCatalog`).

| Evento | Fase | Estado | Payload (required) |
|---|---|---|---|
| `minimous:session.branched` | 0 | ✅ implementado | `sessionId`, `parentId`, `ownerId` (+ `topic`, `title`, `createdAt`, `parentPinned: true`) |
| `minimous:session.merged` | 0 | ✅ implementado | `sessionId`, `parentId`, `ownerId`, `factsConsolidated`, `decisionsConsolidated`, `mergedAt` (+ `facts`, `decisions`, `parentPinned: true`) |
| `minimous:session.summary.ready` | 0 | ✅ implementado | igual ao `merged` |
| `minimous:identity.updated` | 0 | 🔜 declarar emissor na Fase 1 | `ownerId`, `changedFields`, `updatedAt` |
| `minimous:memory.consolidated` | 1 | ✅ implementado (`src/memory.type`) | `ownerId`, `factsPromoted`, `factsForgotten`, `consolidatedAt` (+ `date`, `factsSkipped`, `promoted`) |
| `minimous:schedule.day.ready` | 1 | ✅ implementado (`src/schedule.type`) | `ownerId`, `date`, `eventCount`, `conflicts` (+ `events`, `readyAt`) |
| `minimous:briefing.ready` | 2 | ✅ implementado (`src/briefing.type`) | `ownerId`, `date`, `sections` (+ `generatedAt`) |
| `minimous:inbox.triaged` | 2 | ✅ implementado (`src/inbox.type`) | `ownerId`, `source`, `itemId`, `triage` (+ `suggestedReply`) |
| `minimous:reminder.due` | 2 | ✅ implementado (`src/reminders.type`) | `ownerId`, `reminderId`, `text`, `dueAt` (+ `recurrence`) |
| `minimous:suggestion.created` | 3 | ✅ implementado (`src/proactive.type`) | `ownerId`, `suggestionId`, `triggerEvent`, `text`, `createdAt` (+ `action`, `scope`) |
| `minimous:suggestion.resolved` | 3 | ✅ implementado (`src/proactive.type`) | `ownerId`, `suggestionId`, `outcome`, `resolvedAt` (+ `receiptId`) |
| `minimous:docs.created` | 3 | ✅ implementado (`src/docs.type`) | `ownerId`, `docId`, `kind`, `createdAt` (+ `title`) |
| `minimous:goal.created` | 4 | ✅ implementado | `ownerId`, `goalId`, `title`, `createdAt` (+ `target` `{kind: 'percent' \| 'tasks', value}`) |
| `minimous:goal.progressed` | 4 | ✅ implementado | `ownerId`, `goalId`, `progress` (0–100), `recordedAt` (+ `note`) |
| `minimous:goal.completed` | 4 | ✅ implementado | `ownerId`, `goalId`, `completedAt` (+ `title`) |
| `minimous:voice.narration.ready` | 4 | ✅ implementado | `ownerId`, `narrationId`, `text`, `audioRef` (+ `voice`) |
| `minimous:feed.item.curated` | 4 | ✅ implementado | `ownerId`, `itemId`, `source`, `curatedAt` (+ `title`, `score` 0–1, `rank`) |

Regras para novos eventos (Fase 5):

1. Declarar primeiro em `package.json` (`provides.events` +
   `eventSchemas`) e nesta tabela.
2. Emitir só através do `emit` injetado, que passa pelo envelope
   canônico do kernel — nunca construir o envelope à mão.
3. Nenhum evento carrega credenciais, tokens ou conteúdo integral de
   mensagens privadas: só referências (`itemId`, `docId`) e resumos.

## 2. Sessão

Ver `src/session.type`.

- Uma default por dono (`id: 'default'`), criada por `ensureDefault`,
  idempotente. Nunca apagada (`deleteSession`/`closeSession`/`merge`
  recusam a default com erro explícito).

### Sessão fixada (pinned) — contrato com o Shell

A default é a sessão **fixada** do dono: o Shell mostra-a no topo do
Widget de Sessões (`ThinkIac/shell`, `views/Sessions.svelte`), sempre
visível com a Sidebar aberta, fora da paginação e dos filtros.

- O registo da default carrega `pinned: true` (branches nascem com
  `pinned: false`); `kind` é `'default'` e `id` é `'default'`
  (`DEFAULT_SESSION_ID`, exportado). Os predicados
  `isDefaultSession(session)` / `isPinnedSession(session)` são a
  referência canónica — o Shell espelha-os em
  `views/lib/pinned_session.js` e aceita qualquer uma das três marcas
  (`id`, `kind`, `pinned`), porque o registo pode chegar ao Shell por
  vias diferentes (lista do runtime, cache, Minimous).
- `listSessions` devolve a default **primeiro**, mesmo que o store
  tenha sido hidratado com branches antes dela.
- Os eventos `branched`/`merged`/`summary.ready` levam
  `parentPinned: true` (a mãe é sempre a default fixada), declarado
  nos `eventSchemas` de `package.json` (campo opcional, não required).
- **Degradação sem Minimous:** o Shell não depende do pacote estar
  instalado — a sessão `id: 'default'` do próprio runtime já é tratada
  como fixada. Sem nenhuma sessão `default` na lista, o Shell mostra
  uma linha placeholder que abre a `default` a pedido.
- **Dependência de repo:** o repo `ThinkIac/minimous` ainda não existe
  no GitHub (a criação dá 403; o João vai criá-lo). Até lá, este
  contrato vive na árvore local (`~/workspace/minimous`) e o lado
  Shell (PR draft em `ThinkIac/shell`) funciona sozinho, só com o
  `id: 'default'`.
- Branch: `{kind: 'branch', parentId: 'default', topic, title,
  workingContext: [], facts: [], decisions: []}`. Herda `ownerId` e
  identidade via `parentId`; `workingContext` nasce vazio e isolado.
- `appendContext` só aceita `type` em `message | fact | decision |
  note` e só em sessão `active`. Só `fact` e `decision` consolidam.
- `merge` é idempotente por conteúdo: fato/decisão com o mesmo texto
  já na default não duplica. A branch fica `merged` (só-leitura) e pode
  depois ser `closeSession` (arquivo lógico). O `summary` emitido é o
  mesmo objeto nos eventos `merged` e `summary.ready`.
- O sink `memoryRemember` é injetado: na Fase 1 liga-se ao pacote
  `memory` (`host.getProxy('memory').remember`). Sem sink, o merge
  consolida só na default — nunca falha por falta de memória.

## 3. Identidade

Ver `src/identity.type`.

- Dono: `{id, displayName, locale, timezone}`. Um dono por perfil.
- Pessoas: `{id, displayName, relation, notes?, channels?}` com
  `relation` em `partner | family | friend | colleague | other`.
- Preferências: chaves fixas — `language`, `timezone`,
  `briefingHour`, `briefingEnabled`, `voice`, `formality`. Chave
  desconhecida é erro: preferência inventada não entra na memória.
- `summarize()` é o que uma branch herda — nunca inclui
  `workingContext`.

## 4. Governança — recibos v3, "uma vez / sempre"

Ver `src/governance.type`.

### Modelo

- **Autoridade:** a governança do kernel (`cognitive-governance`,
  Lógos #84). Quando o host injeta `hostGovernance.requestApproval`,
  a decisão é dele e o recibo vem dele. O registo local de concessões
  só é usado sem host (modo fail-closed local).
- **Fail-closed:** sem concessão válida, `requireReceipt` regista o
  bloqueio em `listBlocks()` e lança `GOVERNANCE_BLOCKED`. A ação não
  acontece.
- **Concessão:** `{action, scope, grant: 'once' | 'always', actor,
  grantedAt, expiresAt, decisionId}`. Conceder é um ato do dono (via
  Shell); o pacote só regista. `grantOnce` é consumida na primeira
  execução aprovada; `grantAlways` vale até `revoke`.
- **Scope não é curinga:** concessão com `scope` só vale para esse
  scope exato; concessão sem `scope` só vale para a ação exata sem
  scope. Não há concessão global implícita.

### Recibo v3

```json
{
  "version": 3,
  "receiptId": "<uuid>",
  "action": "email:send",
  "scope": "to:ana@exemplo.com",
  "actor": "owner",
  "grant": "once",
  "grantedAt": "<iso>",
  "expiresAt": null,
  "decisionId": "<id da decisão na governança | null>"
}
```

### Ações conhecidas (exemplos — o catálogo de ações cresce com as fases)

| Ação | Âmbito (exemplo) | Fase |
|---|---|---|
| `tasks:create` | `board:<id>` | 1 |
| `calendar:create` | `calendar:primary` | 1 |
| `email:send` | `to:<endereço>` | 2 |
| `notifications:publish` | `briefing` | 2 |
| `flows:run` | `flow:<id>` | 2–3 |
| `whatsapp:send` | `to:<número>` | 2 |
| `instagram:send` | `to:<handle>` | 2 |
| `desktop-control:<verb>` | `device:<alvo>` | 3 — só via sugestão aprovada (ver §12) |
| `hermes:<verb>` | `device:<alvo>` | 3 — só via sugestão aprovada (ver §12) |

A Fase 3 prova com teste que uma sugestão aprovada "uma vez" executa
uma vez, e que uma ação sem aprovação é bloqueada e registada.

## 5. Dependências (só via eventos, nunca import direto)

`memory`, `agent`, `tasks`, `calendar` (instalar no perfil), `flows`,
`notifications`, `email-manager`, `specialists`,
`cognitive-governance`, `chromium-playwright`, `file-manager`,
`embeddings`, `notebook`, `desktop-control`, `hermes`,
`elevenlabs` (Fase 4, TTS da narração).

## 6. Notas para a Fase 1 — concluída (2026-12-06)

- **Calendar no perfil (prioridade do João, 2026-12-06):** a trazer
  para `packages/calendar/` por outro trabalhador, em paralelo. O
  `minimous.schedule` foi implementado contra o contrato de eventos
  do repo `ThinkIac/calendar` (verificado no checkout local em
  `~/workspace/calendar-pkg`, não na main do GitHub — ver §8). A
  integração real (calendar instalado no perfil, eventos a chegar
  pelo barramento) fica por validar — ver "Por validar" no §8.
- `minimous.memory`: consolidação diária sobre o pacote `memory`
  implementada (`src/memory.type`); o `memoryRemember` do merge está
  ligado ao `memory.remember` real via host (`provideMinimous`) e
  emite `minimous:memory.consolidated`. Ver §7.
- `minimous:identity.updated`: continua por emitir — a identidade é
  dado puro, sem emissor. Fica para a Fase 2 ou quando a identidade
  ganhar escrita via eventos.

## 7. Memória — consolidação diária (`minimous.memory`)

Ver `src/memory.type`.

- **Entrada:** `consolidate({ownerId, date?, sessionId?, entries})`
  com `entries: [{text, type | kind, source?, sourceSessionId?}]` —
  `type` é o nome da sessão (`fact | decision | message | note`).
  `consolidateSession(summary)` é o atalho para o resumo do merge.
- **Regras:** só `fact`/`decision` promovem; `message`/`note` são
  esquecidas (contam em `factsForgotten`, o texto nunca sai no
  evento). Dedupe por texto normalizado (caixa + espaços): facto já
  promovido conta como `factsSkipped`, não re-promove, não é
  esquecido. O merge da sessão marca os factos que já promoveu
  (`notePromoted`, via o sink rastreado em `index.type`) — a
  consolidação diária não os duplica.
- **Sink:** `memoryRemember` (Fase 0) liga-se a `memory.remember`
  via `host.getProxy('memory')`; `memoryForget` liga-se a
  `memory.forget` para `forgetFact`. Sem sink, a promoção é só local
  (registo no store) e nunca falha — o evento sai na mesma.
- **Evento emitido:** `minimous:memory.consolidated` com `ownerId`,
  `date`, `factsPromoted` (nº), `factsForgotten` (nº), `factsSkipped`
  (nº), `promoted` (textos dos factos promovidos) e `consolidatedAt`.
  Os schemas de `package.json` já estavam declarados na Fase 0 e não
  mudaram: `factsPromoted`/`factsForgotten` são números; `promoted` e
  `factsSkipped` são campos extra permitidos pelo schema.
- **Histórico:** `listConsolidations()` devolve os resumos de cada
  consolidação; `listPromoted()` / `hasFact()` consultam os factos
  promovidos. `forgetFact(text)` remove do store e do pacote `memory`
  (quando há sink); devolve `false` quando o facto não estava
  promovido.

## 8. Calendário — eventos do dia (`minimous.schedule`)

Ver `src/schedule.type`.

### Contrato do calendar (fonte)

Repo `ThinkIac/calendar`, `package.json` → `runtime.provides.events`
(verificado no checkout local `~/workspace/calendar-pkg`, com os
mesmos 3 eventos que o plano regista na main `d7409346`):

| Evento do calendar | Payload (required) |
|---|---|
| `calendar:event.created` | `eventId`, `title`, `startsAt`, `endsAt`, `attendeeIds` (+ `sourceTaskId?`) |
| `calendar:event.updated` | `eventId`, `changedFields`, `previous`, `current` |
| `calendar:event.deleted` | `eventId`, `title` |

Detalhes que o contrato escrito não mostra e o código confirma:

- `previous`/`current` do `updated` trazem **só os campos mudados**,
  em nomes do catálogo (`startsAt`/`endsAt`/`title`/…); o update faz
  **merge** sobre o registo guardado, nunca replace. `updated` sem
  mudança no modelo partilhado nem sequer é emitido pelo calendar.
- Os nomes de campo diferem por superfície: o catálogo usa
  `eventId`/`startsAt`/`endsAt`; o armazenamento e a tool
  `calendar_listEvents` usam `id`/`startAt`/`endAt`. O schedule
  aceita os dois.
- O barramento entrega os eventos do catálogo dentro do **envelope
  canônico** (`{data}` com os campos dentro). O schedule desembrulha
  `data`/`payload` quando presentes e aceita o payload nu — ver
  "Por validar" abaixo.

### Modelo

- **Espelho só de leitura:** `applyCalendarEvent(store, nome,
  payload)` aplica `created` (upsert), `updated` (merge dos campos
  mudados) e `deleted` (remove). Nome fora dos três é erro;
  `endsAt < startsAt` é erro. `updated` de um evento que ainda não
  está no espelho guarda um registo `partial: true` com os campos que
  vieram; o `refreshDay` completa-o no próximo pull.
- **Dia:** `listDayEvents(store, 'YYYY-MM-DD', {timeZone})` devolve
  os eventos que se sobrepõem ao dia no fuso do dono (default
  `America/Sao_Paulo`), incluindo os que atravessam a meia-noite.
  `dayBounds`/`todayIn` fazem a conta só com `Date` + `Intl`.
- **Conflitos:** `detectConflicts` devolve pares `{eventIds, titles,
  overlapStart, overlapEnd}`. Adjacentes (um acaba quando o outro
  começa) não conflituam; um evento de duração zero dentro de outro
  conta como conflito.
- **Resposta:** `dayReady({ownerId, date?, timeZone?})` emite
  `minimous:schedule.day.ready` com `ownerId`, `date`, `eventCount`,
  `conflicts`, `events` e `readyAt`. `whatDoIHaveToday` é o mesmo +
  `text` em pt-BR ("Em 2026-12-06 tens 2 eventos: …" / "Conflito: …"
  / "Em … não tens eventos.").
- **Pull:** `refreshDay` usa o sink `calendarListEvents` (ligado via
  `host.getProxy('calendar')` — tenta `listEvents`,
  `calendar_listEvents`, `getEvents`, `list`, por esta ordem) com o
  filtro `{filters: {from, to}}` no formato da tool; sem sink, é só
  `dayReady` sobre o espelho.
- **Subscrição:** `provideMinimous` subscreve os três eventos do
  calendar via `host.on` (ou `require('logos').on`) e encaminha cada
  um para o schedule de todas as instâncias vivas (o payload do
  calendar não traz `ownerId`). As subscrições são removidas no
  `close()`.

### Por validar (integração real com o calendar)

1. **Calendar no perfil:** o outro trabalhador ainda está a trazer o
   repo para `packages/calendar/` — o calendar não está instalado no
   perfil do workspace, por isso nada disto correu contra o runtime
   real. Validar: instalar, confirmar as tools no `tools/list` e
   criar um evento de teste.
2. **Formato entregue pelo `on`:** o desembrulhar de `data`/`payload`
   é defensivo — confirmar contra o kernel real se o handler recebe o
   envelope canônico ou o payload nu, e se `host.on` existe (ou se a
   subscrição tem de ser feita noutra fase do módulo).
3. **Nome do método no proxy:** `listEvents` é o primeiro nome
   tentado; confirmar qual o método que `host.getProxy('calendar')`
   realmente expõe no runtime.
4. **Contrato na main do GitHub:** o contrato acima foi verificado no
   checkout local (`~/workspace/calendar-pkg`), não por leitura da
   main `d7409346` no GitHub — confirmar que a main não divergiu.

## 9. Briefing — `minimous.briefing` (Fase 2)

Ver `src/briefing.type`.

- `generateBriefing(store, {ownerId, date?}, {emit, sources})` agrega
  as 4 fontes em paralelo (PRs e CI via `github`, tasks via `tasks`,
  eventos via `calendar`, aprovações pendentes via
  `cognitive-governance`) e emite `minimous:briefing.ready` com
  `sections`: `changed` (o que mudou nas últimas 24 h), `ci`
  (`status: green | red | unknown`, com `green`/`red` por repo),
  `pending` (tasks abertas, PRs abertos, aprovações), `calendar`
  (eventos do dia) e `nextStep` (um só, pela ordem de urgência: CI
  vermelho → task aberta mais antiga → primeiro evento do dia).
- Fonte ausente ou com erro não quebra o briefing: a secção fica vazia,
  `ci.status` fica `unknown` (nunca verde inventado) e a fonte é
  assinalada em `sourcesUnavailable` no registo guardado.
- As fontes são funções injetadas; no host, `index.type` constrói-as
  sobre `host.getProxy` (métodos esperados: `github.listPullRequests` /
  `listWorkflowRuns`, `tasks.listTasks`, `calendar.listEvents`,
  `cognitive-governance.listPending` — com candidatos alternativos em
  `index.type`). **Por validar contra o runtime real:** os nomes
  exatos dos métodos dos pacotes `github` / `tasks` / `calendar` /
  `flows` ainda não foram confirmados contra o código dos pacotes; se
  um nome divergir, basta acrescentá-lo à lista de candidatos em
  `index.type` — o módulo não muda.

## 10. Inbox — `minimous.inbox` (Fase 2)

Ver `src/inbox.type`.

- `triage(store, item, {emit})` classifica UM item (`source` em
  `email | whatsapp | instagram`) por regras determinísticas
  (palavras-chave, tipo de item): `priority` em `high | medium | low`,
  `summary` (primeiros 140 carateres), `actionRequired` e
  `suggestedReply` (rascunho — nunca enviado por si só). Emite
  `minimous:inbox.triaged`.
- **REGRA DURA — nunca envia sozinho.** `sendReply` só corre depois de
  `requireReceipt` aprovar a ação `<canal>:send` no scope
  `to:<destinatário>` (recibo v3, §4). Sem aprovação: `GOVERNANCE_BLOCKED`,
  bloqueio registado, remetente nunca chamado (testado). Sem remetente
  configurado para o canal, falha ANTES de pedir recibo — para não
  consumir uma concessão `once` em vão. Item já enviado não reenvia
  (`INBOX_ALREADY_SENT`).
- Os remetentes são funções injetadas; no host, `index.type`
  constrói-as sobre `host.getProxy` (`email-manager.send`,
  `whatsapp-manager.sendMessage`, `instagram-suite.sendDirectMessage`,
  com candidatos alternativos). **Por validar contra o runtime real**,
  tal como o §9.
- A classificação é por regras, não por LLM, para ser auditável e
  repetível. O `agent.call_llm` pode refinar a sugestão numa fase
  posterior, sem mudar este contrato.

## 11. Reminders — `minimous.reminders` (Fase 2)

Ver `src/reminders.type`.

- `createReminder(store, {ownerId, text, dueAt, recurrence?}, {flows?})`:
  `recurrence` em `once | daily | weekly`. Se o host injeta o
  adaptador `flows` (`schedule`/`cancel` sobre `host.getProxy('flows')`),
  a agenda é delegada a ele (`flowsScheduled: true`); se o flows
  falhar, o lembrete é criado na mesma e fica `flowsScheduled: false`.
- `checkDue(store, now, {emit, flows?})` dispara os vencidos e emite
  `minimous:reminder.due` por cada um: `once` passa a `fired` (não
  redispara); `daily`/`weekly` dispara uma vez e avança `dueAt` para o
  próximo slot futuro (sem rajada se ficou vários ciclos por verificar)
  e reagenda no flows. `checkDue` é idempotente por vencimento.
- `cancelReminder` cancela um lembrete ativo (e a agenda no flows);
  lembrete cancelado nunca dispara. `dueAt` inválido ou `recurrence`
  desconhecida são erro na criação, não no disparo.

## 12. Proatividade — observar → sugerir → agir (Fase 3)

Ver `src/proactive.type`.

- **Observar:** `observe(store, event)` recebe um evento do
  barramento. Só há sugestão quando existe uma **regra** para aquele
  evento (hoje: `tasks:task.created`, `tasks:task.moved`,
  `calendar:event.created`, `calendar:event.updated` — todas propõem
  `notifications:publish` no scope `tasks` ou `calendar`). Evento sem
  regra é ignorado: observar é barato, sugerir é seletivo.
- **Sugerir:** `suggest` cria `{id, triggerEvent, text, action,
  scope, payload, idempotencyKey, status: 'pending'}` e emite
  `minimous:suggestion.created`. A `idempotencyKey` é
  `<evento>:<ref do objeto>` — observar o mesmo evento duas vezes
  devolve a mesma sugestão, sem novo evento e sem duplicar.
- **Agir — só com recibo:** `resolve(store, id, 'approve')` pede
  primeiro o recibo à governança (`requireReceipt`, recibo v3). Sem
  concessão válida, a sugestão fica `blocked`, emite
  `minimous:suggestion.resolved` com `outcome: 'blocked'`, o bloqueio
  fica registado em `listBlocks()` e o erro `GOVERNANCE_BLOCKED`
  propaga — o executor **nunca** corre. Com recibo, o executor
  (injetado; por omissão, despacha a ação no barramento com o
  `receiptId`) corre uma vez, a sugestão fica `executed` e o
  `resolved` leva `outcome: 'executed'` + `receiptId`.
- **Rejeitar:** `resolve(..., 'reject')` marca `rejected` e emite
  `resolved` com `outcome: 'rejected'` — sem executor, sem recibo.
- **Retomar:** uma sugestão `blocked` pode ser resolvida de novo
  depois de o dono aprovar na Shell. Só `executed` e `rejected` são
  terminais — resolver uma delas recusa com
  `PROACTIVE_ALREADY_RESOLVED`.
- **Fail cedo:** sem executor injetado, `resolve` com `'approve'`
  recusa com `PROACTIVE_NO_EXECUTOR` **antes** de pedir o recibo —
  uma concessão `'once'` não é consumida por uma execução que não ia
  acontecer. Sem governança injetada, recusa com
  `PROACTIVE_NO_GOVERNANCE`.

### Dispositivos — orquestrar, não controlar

Ações de dispositivo entram pelo **mesmo** caminho governado, via
`suggestDeviceAction(store, {device, verb, target, ...})`:

| Dispositivo | Pacote que executa | Ação proposta | Scope |
|---|---|---|---|
| `desktop` | `desktop-control` | `desktop-control:<verb>` (ex.: `open-app`, `lock-screen`) | `device:<alvo>` |
| `phone` | `hermes` | `hermes:<verb>` (ex.: `send-message`) | `device:<alvo>` |

O Minimous **não reimplementa controlo de dispositivo** nem chama
`desktop-control`/`hermes` direto: a ação proposta é uma sugestão
como as outras — só executa depois de `resolve` com `'approve'` e
recibo válido, e a execução é o despacho da ação no barramento (o
pacote destino é que a executa). Sem aprovação, o dispositivo não é
tocado — provado por teste. `device` fora de `desktop | phone` e
`verb` vazio são recusados no registo.

## 13. Documentos — minimous.docs (Fase 3)

Ver `src/docs.type`.

- **Orquestração, não edição:** `createDoc` redige via
  `agent.call_llm` (função `generateContent` injetada, só quando o
  documento nasce sem `content`) e guarda via `file-manager` (função
  `saveFile` injetada, que devolve o caminho final). Sem `content` e
  sem gerador, recusa — documento vazio não é documento. Sem
  `file-manager`, o documento fica registado com `path: null`.
- `kind` em `document | spreadsheet | presentation`; extensão
  planeada por tipo: `.md`, `.csv`, `.md` (em
  `minimous-docs/<docId>.<ext>`).
- Emite `minimous:docs.created` (`ownerId`, `docId`, `kind`, `title`,
  `createdAt`). `editDoc` (`content` substitui, `append` acrescenta,
  `prompt` regenera via LLM) incrementa `revision` e regrava — sem
  evento novo, a criação já foi emitida.
- Criar um documento é escrita no workspace, não ação externa: não
  exige recibo. **Publicar ou enviar** o documento, sim — e isso
  passa por `minimous.proactive` (sugestão + aprovação).

## 14. Conhecimento — minimous.knowledge (Fase 3)

Ver `src/knowledge.type`.

- **Uma consulta, três fontes** (todas injetadas, nenhuma importada):
  `file-manager` (`searchFiles`), `notebook` (`searchNotes`),
  `embeddings` (`searchSemantic`). Cada fonte devolve
  `[{id, title, snippet?, score?}]`.
- **Ranqueamento:** usa o `score` da fonte quando existe; senão, um
  peso base por fonte (`embeddings` 0.8 > `notebook` 0.7 >
  `file-manager` 0.6). O mesmo `id` em várias fontes funde-se num só
  resultado, com o maior score e a lista de `sources`. Ordem final:
  score descendente, empate desempatado pelo título.
- **Degradação graciosa:** fonte sem função injetada é ignorada e o
  `counts` só conta as fontes ligadas. Sem **nenhuma** fonte, a busca
  recusa com `KNOWLEDGE_NO_SOURCES` — devolver zero resultados por
  falta de fontes seria mentir.
- Isto é uma **consulta**: não emite evento, não escreve nada, não
  precisa de recibo.

## 15. Metas — Fase 4

Ver `src/goals.type`.

- Meta: `{id, ownerId, title, description?, target, status, progress,
  linkedTaskIds, taskStatus, taskEvents, history, checkIns,
  checkInIntervalDays (default 7), nextCheckInAt, createdAt,
  updatedAt, completedAt}`. `status` é `active | completed`;
  `target.kind` é `percent` (0–100) ou `tasks`.
- `recordProgress` exige `progress` entre 0 e 100 e recusa metas
  concluídas. Progresso 100 completa a meta: emite `progressed` e, a
  seguir, `completed`. `completeGoal` faz o mesmo explicitamente.
- **Ligação a tasks só via eventos.** `linkTask` guarda só a
  referência da task. `onTaskEvent` consome `tasks:task.completed` /
  `tasks:task.done` do barramento: numa meta `target: 'tasks'` o
  progresso é derivado (tasks ligadas concluídas / total) e concluir a
  última completa a meta; numa meta `percent` a conclusão fica em
  `taskEvents`, sem mexer no progresso. Eventos de tasks não ligadas e
  tipos desconhecidos são ignorados.
- **Check-in:** `checkIn` regista a revisão, avança `nextCheckInAt`
  (a partir do próximo anterior se ainda estiver no futuro, senão a
  partir de agora — a cadência não encolhe) e pede o lembrete ao sink
  `scheduleReminder` (`minimous.reminders` sobre `flows`, Fase 2).
  Sem sink, o lembrete fica em `listPendingCheckIns` para o reminders
  o recolher — um check-in nunca se perde por falta de sink.

## 16. Voz — Fase 4

Ver `src/voice.type`.

- **Narração:** `narrateBriefing(briefing)` aceita texto direto ou um
  briefing `{date?, sections: [{title, text? | items?}]}` (o formato do
  `minimous.briefing`, Fase 2) e transforma-o em texto corrido
  (`buildNarrationText`). A síntese é do pacote `elevenlabs`, via o
  sink injetado `synthesizeSpeech`. Sem sink, a narração falha com
  `VOICE_NO_TTS` — nunca finge que narrou. O evento
  `minimous:voice.narration.ready` leva `audioRef` (referência do
  áudio), nunca o áudio em si. A voz vem de `deps.voice`, da
  preferência `voice` da identidade ou do briefing.
- **Resolução do método `elevenlabs`:** o nome exato da tool varia
  com a versão do pacote; `provideMinimous` procura, por ordem,
  `synthesizeSpeech`, `textToSpeech`, `speak`, `tts` no proxy
  `elevenlabs` e usa o primeiro que existir. **A confirmar quando o
  pacote estiver instalado no perfil:** o nome real da tool e a forma
  do retorno (`{audioRef, durationSec?, format?}` ou string).
- **Escuta:** `receiveTranscript({text, audioRef?, source?})`
  transforma texto JÁ transcrito num comando `{kind, text}` — `kind`
  em `briefing | reminder | goal | task | message` (a lista é
  propositada e curta; fora disto vira `message` e segue para a sessão
  de trabalho). **Não há STT próprio neste pacote:** a transcrição vem
  do que existir no perfil (transcrição do SO/dispositivo ou um pacote
  de STT futuro). Só `audioRef` sem texto é recusado com
  `VOICE_TRANSCRIPT_REQUIRED` — nunca se inventa uma transcrição.
  `onCommand` (opcional) é o gancho para a sessão executar o comando;
  todos os comandos ficam em `listCommands` para auditoria.

## 17. Feed — Fase 4

Ver `src/feed.type`.

- `curate(signals, {ownerId, interests?, limit?})` agrega sinais do
  workspace — `signals` é `{tasks?, notes?, embeddings?,
  specialists?}`, cada item `{id, title, text?, updatedAt?, score?}`
  — e devolve os `limit` melhores (default 5), com `rank` e `score`.
  Um evento `minimous:feed.item.curated` por item. Sem sinais, não há
  itens nem eventos: o feed não inventa conteúdo.
- **Relevância (determinística, explicável):** peso da fonte (`tasks`
  0.6, `specialists` 0.55, `notes` 0.5, `embeddings` 0.45, outra 0.3)
  + bónus de recência (+0.2 se ≤ 7 dias, +0.1 se ≤ 30 dias) + bónus
  por interesses do dono (+0.1 por palavra de interesse no título ou
  texto, teto 0.3). Um `score` explícito no sinal (ex.: similaridade
  do `embeddings`) é misturado a 40% — nunca ignorado nem tomado como
  verdade absoluta. Resultado entre 0 e 1; desempate pelo mais
  recente.
- Quem recolhe os sinais é o chamador (na prática, o host via
  `getProxy`); este módulo só pontua, ordena e emite. Os interesses
  chegam por `feedInterests` em `createMinimous`.
