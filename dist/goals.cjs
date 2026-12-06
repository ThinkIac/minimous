// minimous.goals — metas com progresso e check-ins

// Fase 4. O Muse acompanha metas: o que o dono quer alcançar, quanto já
// andou e quando foi a última vez que olhou para isso.

// Regras:
// - Uma meta tem `progress` de 0 a 100 e `status` active | completed.
//   Progresso 100 (por registo ou por conclusão explícita) completa a
//   meta e emite `minimous:goal.completed`.
// - O progresso pode ligar-se a tasks do pacote `tasks` — SÓ via
//   eventos (`onTaskEvent`), nunca por chamada direta ao pacote. Uma
//   meta com `target.kind: 'tasks'` deriva o progresso das tasks
//   ligadas concluídas; uma meta com `target.kind: 'percent'` regista a
//   conclusão da task no histórico, sem mexer no progresso.
// - O check-in é periódico: `checkIn` regista a revisão, avança
//   `nextCheckInAt` pelo intervalo da meta e pede o lembrete ao sink
//   injetado `scheduleReminder` (na prática, `minimous.reminders` sobre
//   `flows`, Fase 2). Sem sink, o lembrete fica em
//   `listPendingCheckIns` para o reminders o recolher depois — nunca se
//   perde um check-in por falta de sink.
// - Módulo puro: não importa 'logos', não toca em disco. Dependências
//   injetadas: store, emit, scheduleReminder.

// Eventos emitidos (ver docs/contracts.md):
// - minimous:goal.created     {ownerId, goalId, title, target, createdAt}
// - minimous:goal.progressed  {ownerId, goalId, progress, note?, recordedAt}
// - minimous:goal.completed   {ownerId, goalId, title, completedAt}
var EVENTS, GOAL_STATUS, TASK_EVENTS, checkIn, completeGoal, createGoal, createGoalStore, fail, getGoal, isNonEmptyString, linkTask, listGoals, listPendingCheckIns, noop, onTaskEvent, randomUUID, recordProgress, setProgress;

({randomUUID} = require('node:crypto'));

GOAL_STATUS = {
  ACTIVE: 'active',
  COMPLETED: 'completed'
};

// Eventos de tasks que este módulo entende (via barramento, nunca por
// chamada direta ao pacote `tasks`).
TASK_EVENTS = {
  COMPLETED: 'tasks:task.completed',
  DONE: 'tasks:task.done'
};

EVENTS = {
  CREATED: 'minimous:goal.created',
  PROGRESSED: 'minimous:goal.progressed',
  COMPLETED: 'minimous:goal.completed'
};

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

createGoalStore = function() {
  var goals, pendingCheckIns;
  goals = new Map();
  pendingCheckIns = [];
  return {goals, pendingCheckIns};
};

getGoal = function(store, goalId) {
  return store.goals.get(goalId);
};

listGoals = function(store, status) {
  var all;
  all = [...store.goals.values()];
  if (!status) {
    return all;
  }
  return all.filter(function(g) {
    return g.status === status;
  });
};

listPendingCheckIns = function(store) {
  return [...store.pendingCheckIns];
};

// Cria uma meta. input: {title, description?, target?, linkedTaskIds?,
// checkInIntervalDays?, ownerId?}. target: {kind: 'percent'|'tasks',
// value: number} — 'percent' é 0..100; 'tasks' é o nº de tasks ligadas
// cuja conclusão mede o progresso (value é só descritivo quando há
// linkedTaskIds). ownerId vem de input.ownerId ou deps.ownerId.
createGoal = function(store, input = {}, deps = {}) {
  var emit, goal, i, intervalDays, len, linkedTaskIds, now, ownerId, ref, target, taskId, taskStatus;
  emit = deps.emit || noop;
  ownerId = input.ownerId || deps.ownerId;
  if (!isNonEmptyString(ownerId)) {
    fail('GOAL_OWNER_REQUIRED', 'minimous.goals: ownerId é obrigatório.');
  }
  if (!isNonEmptyString(input.title)) {
    fail('GOAL_TITLE_REQUIRED', 'minimous.goals: title é obrigatório.');
  }
  target = input.target || {
    kind: 'percent',
    value: 100
  };
  if ((ref = target.kind) !== 'percent' && ref !== 'tasks') {
    fail('GOAL_TARGET_KIND_UNKNOWN', `minimous.goals: target.kind deve ser 'percent' ou 'tasks', não '${target.kind}'.`);
  }
  intervalDays = input.checkInIntervalDays || 7;
  if (!(typeof intervalDays === 'number' && intervalDays > 0)) {
    fail('GOAL_INTERVAL_INVALID', 'minimous.goals: checkInIntervalDays deve ser um número positivo.');
  }
  now = new Date().toISOString();
  linkedTaskIds = [...new Set(input.linkedTaskIds || [])];
  taskStatus = {};
  for (i = 0, len = linkedTaskIds.length; i < len; i++) {
    taskId = linkedTaskIds[i];
    taskStatus[taskId] = 'open';
  }
  goal = {
    id: randomUUID(),
    ownerId: ownerId,
    title: input.title,
    description: input.description || null,
    target: target,
    status: GOAL_STATUS.ACTIVE,
    progress: 0,
    linkedTaskIds: linkedTaskIds,
    taskStatus: taskStatus,
    taskEvents: [],
    history: [
      {
        progress: 0,
        note: 'meta criada',
        recordedAt: now
      }
    ],
    checkIns: [],
    checkInIntervalDays: intervalDays,
    nextCheckInAt: new Date(Date.now() + intervalDays * 24 * 60 * 60 * 1000).toISOString(),
    createdAt: now,
    updatedAt: now,
    completedAt: null
  };
  store.goals.set(goal.id, goal);
  emit(EVENTS.CREATED, {
    ownerId: ownerId,
    goalId: goal.id,
    title: goal.title,
    target: goal.target,
    createdAt: now
  });
  return goal;
};

// Aplica um novo valor de progresso a uma meta ativa. Progresso 100
// completa a meta: emite progressed e, a seguir, completed.
setProgress = function(store, goal, progress, note, deps) {
  var emit, now;
  emit = deps.emit || noop;
  now = new Date().toISOString();
  goal.progress = progress;
  goal.history.push({
    progress,
    note: note || null,
    recordedAt: now
  });
  goal.updatedAt = now;
  emit(EVENTS.PROGRESSED, {
    ownerId: goal.ownerId,
    goalId: goal.id,
    progress: progress,
    note: note || null,
    recordedAt: now
  });
  if (progress >= 100 && goal.status !== GOAL_STATUS.COMPLETED) {
    goal.status = GOAL_STATUS.COMPLETED;
    goal.completedAt = now;
    goal.updatedAt = now;
    emit(EVENTS.COMPLETED, {
      ownerId: goal.ownerId,
      goalId: goal.id,
      title: goal.title,
      completedAt: now
    });
  }
  return goal;
};

recordProgress = function(store, goalId, input = {}, deps = {}) {
  var goal, progress;
  goal = getGoal(store, goalId);
  if (!goal) {
    fail('GOAL_NOT_FOUND', `minimous.goals: meta não encontrada: ${goalId}.`);
  }
  if (goal.status === GOAL_STATUS.COMPLETED) {
    fail('GOAL_ALREADY_COMPLETED', `minimous.goals: meta '${goal.title}' já está concluída — progresso não muda.`);
  }
  progress = input.progress;
  if (!(typeof progress === 'number' && progress >= 0 && progress <= 100)) {
    fail('GOAL_PROGRESS_INVALID', 'minimous.goals: progress deve ser um número entre 0 e 100.');
  }
  return setProgress(store, goal, progress, input.note || null, deps);
};

// Conclusão explícita: põe o progresso a 100 e emite completed. Se o
// progresso ainda não estava a 100, regista-o no histórico primeiro.
completeGoal = function(store, goalId, deps = {}) {
  var goal;
  goal = getGoal(store, goalId);
  if (!goal) {
    fail('GOAL_NOT_FOUND', `minimous.goals: meta não encontrada: ${goalId}.`);
  }
  if (goal.status === GOAL_STATUS.COMPLETED) {
    fail('GOAL_ALREADY_COMPLETED', `minimous.goals: meta '${goal.title}' já está concluída.`);
  }
  return setProgress(store, goal, 100, 'meta concluída', deps);
};

// Liga uma task do pacote `tasks` à meta (só a referência — a task
// continua a viver no pacote dela). Idempotente.
linkTask = function(store, goalId, taskId) {
  var goal;
  goal = getGoal(store, goalId);
  if (!goal) {
    fail('GOAL_NOT_FOUND', `minimous.goals: meta não encontrada: ${goalId}.`);
  }
  if (!isNonEmptyString(taskId)) {
    fail('GOAL_TASK_ID_REQUIRED', 'minimous.goals: taskId é obrigatório.');
  }
  if (goal.linkedTaskIds.includes(taskId)) {
    return goal;
  }
  goal.linkedTaskIds.push(taskId);
  goal.taskStatus[taskId] = 'open';
  goal.updatedAt = new Date().toISOString();
  return goal;
};

// Consome um evento do pacote `tasks` (via barramento). Eventos de
// tasks não ligadas a nenhuma meta são ignorados; tipos desconhecidos
// também — este módulo não é o dono das tasks.
// - meta target 'tasks': o progresso é derivado — nº de tasks ligadas
//   concluídas / nº de tasks ligadas. Concluir a última completa a meta.
// - meta target 'percent': a conclusão fica registada em taskEvents,
//   sem mexer no progresso (o dono regista o progresso à mão).
onTaskEvent = function(store, event, deps = {}) {
  var changed, done, goal, i, len, progress, ref, ref1;
  if (!(event && typeof event.type === 'string' && isNonEmptyString(event.taskId))) {
    return null;
  }
  if ((ref = event.type) !== TASK_EVENTS.COMPLETED && ref !== TASK_EVENTS.DONE) {
    return null;
  }
  changed = [];
  ref1 = [...store.goals.values()];
  for (i = 0, len = ref1.length; i < len; i++) {
    goal = ref1[i];
    if (!goal.linkedTaskIds.includes(event.taskId)) {
      continue;
    }
    goal.taskEvents.push({
      type: event.type,
      taskId: event.taskId,
      at: new Date().toISOString()
    });
    goal.taskStatus[event.taskId] = 'done';
    goal.updatedAt = new Date().toISOString();
    if (goal.target.kind !== 'tasks') {
      continue;
    }
    if (goal.status === GOAL_STATUS.COMPLETED) {
      continue;
    }
    done = goal.linkedTaskIds.filter(function(id) {
      return goal.taskStatus[id] === 'done';
    }).length;
    progress = Math.round(100 * done / goal.linkedTaskIds.length);
    setProgress(store, goal, progress, `task ${event.taskId} concluída`, deps);
    changed.push(goal);
  }
  return changed;
};

// Check-in periódico: regista a revisão, avança nextCheckInAt e pede o
// lembrete do próximo check-in ao sink `scheduleReminder`
// (minimous.reminders / flows). Sem sink, o lembrete fica pendente no
// store para o reminders o recolher — o check-in nunca se perde.
checkIn = async function(store, goalId, deps = {}) {
  var base, goal, next, now, record, reminder, scheduleReminder;
  goal = getGoal(store, goalId);
  if (!goal) {
    fail('GOAL_NOT_FOUND', `minimous.goals: meta não encontrada: ${goalId}.`);
  }
  if (goal.status === GOAL_STATUS.COMPLETED) {
    fail('GOAL_ALREADY_COMPLETED', `minimous.goals: meta '${goal.title}' já está concluída — sem check-ins.`);
  }
  now = new Date();
  // Cadência: se o próximo check-in ainda está no futuro, o seguinte
  // conta a partir dele (o intervalo não encolhe por se fazer o
  // check-in mais cedo); se já passou, conta a partir de agora.
  base = Date.parse(goal.nextCheckInAt);
  if (isNaN(base) || base <= now.getTime()) {
    base = now.getTime();
  }
  next = new Date(base + goal.checkInIntervalDays * 24 * 60 * 60 * 1000);
  record = {
    id: randomUUID(),
    goalId: goal.id,
    ownerId: goal.ownerId,
    checkedAt: now.toISOString(),
    progress: goal.progress,
    nextCheckInAt: next.toISOString()
  };
  goal.checkIns.push(record);
  goal.nextCheckInAt = next.toISOString();
  goal.updatedAt = now.toISOString();
  reminder = {
    reminderId: randomUUID(),
    goalId: goal.id,
    ownerId: goal.ownerId,
    text: `Check-in da meta '${goal.title}' — progresso ${goal.progress}%.`,
    dueAt: next.toISOString()
  };
  scheduleReminder = deps.scheduleReminder || null;
  if (scheduleReminder) {
    await scheduleReminder(reminder);
  } else {
    store.pendingCheckIns.push(reminder);
  }
  return record;
};

module.exports = {GOAL_STATUS, TASK_EVENTS, EVENTS, createGoalStore, createGoal, getGoal, listGoals, listPendingCheckIns, recordProgress, completeGoal, linkTask, onTaskEvent, checkIn};
