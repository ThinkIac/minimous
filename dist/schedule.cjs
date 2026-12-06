// minimous.schedule — eventos do dia, conflitos, "o que eu tenho hoje?"

// Fase 1. O pacote `calendar` é a fonte da verdade dos compromissos;
// o Minimous não reimplementa calendário — ele lê os eventos do
// `calendar` e responde por cima:
// - consome `calendar:event.created/updated/deleted` (contrato em
//   docs/contracts.md §8, verificado no checkout local do repo
//   ThinkIac/calendar) e mantém um espelho só de leitura no store;
// - `dayReady` lista os eventos de um dia e deteta conflitos de
//   horários sobrepostos, emitindo `minimous:schedule.day.ready`;
// - `whatDoIHaveToday` responde "o que eu tenho hoje?" em pt-BR.

// Formatos aceites (o calendar usa nomes diferentes em cada superfície):
// - evento do catálogo: {eventId, title, startsAt, endsAt, attendeeIds, sourceTaskId?}
// - linha de calendar_listEvents: {id, title, startAt, endAt, allDay?, status?}
// - `updated`: {eventId, changedFields, previous, current} — previous e
//   current trazem SÓ os campos mudados (nomes do catálogo), por isso o
//   update faz merge sobre o registo guardado, nunca replace.
// - envelope canônico: quando o barramento entrega o envelope
//   ({data} ou {payload} com os campos dentro), o conteúdo é
//   desembrulhado aqui. Aceitar os dois formatos é intencional: o
//   formato exato que o `on` do kernel entrega ainda está por validar
//   contra o runtime real (ver docs/contracts.md §8).

// Dependências injetadas (nunca importadas):
// - store: createScheduleStore() — o estado (espelho dos eventos).
// - emit(eventName, payload): função do host que publica o evento no
//   barramento com envelope canônico (kernel Lógos).
// - calendarListEvents(input): sink opcional; quando presente (host
//   com o `calendar` no perfil), `refreshDay` puxa os eventos do dia
//   do calendar antes de responder. Sem ele, o schedule responde só
//   com o espelho alimentado pelos eventos do barramento.

// Fuso horário: os dias são calculados no fuso do dono (default
// America/Sao_Paulo, o do João). Um evento às 02:00 UTC é dia anterior
// em São Paulo — o teste prova-o.
var CALENDAR_EVENTS, DEFAULT_TIMEZONE, EVENTS, applyCalendarEvent, applyChangedFields, createScheduleStore, dayBounds, dayReady, detectConflicts, fail, formatTime, getEvent, isNonEmptyString, listAllEvents, listDayEvents, noop, normalizeCalendarEvent, normalizePartialUpdate, parseInstant, refreshDay, summarizeDay, todayIn, tzOffsetMs, unwrap, whatDoIHaveToday;

EVENTS = {
  DAY_READY: 'minimous:schedule.day.ready'
};

CALENDAR_EVENTS = {
  CREATED: 'calendar:event.created',
  UPDATED: 'calendar:event.updated',
  DELETED: 'calendar:event.deleted'
};

DEFAULT_TIMEZONE = 'America/Sao_Paulo';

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

// Desembrulha o envelope canônico do kernel quando presente. O `on`
// pode entregar o envelope ({data} ou {payload}) ou o payload nu —
// aceitam-se os dois; sem desembrulhar, um evento envelopado seria
// rejeitado por falta de eventId.
unwrap = function(payload) {
  if (!(payload && typeof payload === 'object')) {
    return {};
  }
  if (payload.data && typeof payload.data === 'object' && (payload.data.eventId || payload.data.id)) {
    return payload.data;
  }
  if (payload.payload && typeof payload.payload === 'object' && (payload.payload.eventId || payload.payload.id)) {
    return payload.payload;
  }
  return payload;
};

parseInstant = function(value, field) {
  var instant;
  if (!(typeof value === 'string' && value.length > 0)) {
    fail('SCHEDULE_EVENT_INVALID', `minimous.schedule: ${field} inválido: ${value}.`);
  }
  instant = new Date(value);
  if (Number.isNaN(instant.getTime())) {
    fail('SCHEDULE_EVENT_INVALID', `minimous.schedule: ${field} não é uma data ISO válida: ${value}.`);
  }
  return instant;
};

// Normaliza um evento do calendar (qualquer das superfícies acima)
// para o registo interno. Campos em falta fora de id/title/startsAt/
// endsAt são opcionais; fim antes do início é erro.
normalizeCalendarEvent = function(raw) {
  var data, endsAt, id, record, startsAt;
  data = unwrap(raw);
  id = data.eventId || data.id;
  if (!isNonEmptyString(id)) {
    fail('SCHEDULE_EVENT_INVALID', 'minimous.schedule: evento sem eventId/id.');
  }
  if (!isNonEmptyString(data.title)) {
    fail('SCHEDULE_EVENT_INVALID', `minimous.schedule: evento ${id} sem title.`);
  }
  startsAt = parseInstant(data.startsAt || data.startAt, 'startsAt');
  endsAt = parseInstant(data.endsAt || data.endAt, 'endsAt');
  if (endsAt.getTime() < startsAt.getTime()) {
    fail('SCHEDULE_EVENT_INVALID', `minimous.schedule: evento ${id} termina antes de começar (${data.startsAt || data.startAt} > ${data.endsAt || data.endAt}).`);
  }
  record = {
    id: id,
    title: data.title,
    startsAt: startsAt.toISOString(),
    endsAt: endsAt.toISOString(),
    attendeeIds: data.attendeeIds || [],
    sourceTaskId: data.sourceTaskId || null,
    allDay: Boolean(data.allDay),
    status: data.status || 'confirmed',
    partial: false
  };
  return record;
};

createScheduleStore = function() {
  return {
    events: new Map(),
    daysReady: []
  };
};

getEvent = function(store, eventId) {
  return store.events.get(eventId);
};

listAllEvents = function(store) {
  return [...store.events.values()].sort(function(a, b) {
    if (a.startsAt < b.startsAt) {
      return -1;
    } else if (a.startsAt > b.startsAt) {
      return 1;
    } else {
      return 0;
    }
  });
};

// Aplica um evento do calendar ao espelho. Devolve o registo guardado
// (ou null quando um deleted não encontrou nada). `updated` faz merge
// dos campos mudados; quando o evento ainda não está no espelho, guarda
// um registo parcial com os campos que vieram — o `refreshDay` completa-o
// no próximo pull do calendar.
applyCalendarEvent = function(store, eventName, payload) {
  var current, data, existed, existing, id, merged, partial, record;
  if (eventName !== CALENDAR_EVENTS.CREATED && eventName !== CALENDAR_EVENTS.UPDATED && eventName !== CALENDAR_EVENTS.DELETED) {
    fail('SCHEDULE_EVENT_UNKNOWN', `minimous.schedule: evento do calendar desconhecido: ${eventName}. Esperado calendar:event.created/updated/deleted.`);
  }
  data = unwrap(payload);
  if (eventName === CALENDAR_EVENTS.CREATED) {
    record = normalizeCalendarEvent(data);
    store.events.set(record.id, record);
    return record;
  }
  if (eventName === CALENDAR_EVENTS.DELETED) {
    id = data.eventId || data.id;
    if (!isNonEmptyString(id)) {
      fail('SCHEDULE_EVENT_INVALID', 'minimous.schedule: deleted sem eventId/id.');
    }
    existed = store.events.delete(id);
    if (!existed) {
      return null;
    }
    return {
      id,
      deleted: true
    };
  }
  // updated — merge dos campos mudados sobre o registo guardado.
  id = data.eventId || data.id;
  if (!isNonEmptyString(id)) {
    fail('SCHEDULE_EVENT_INVALID', 'minimous.schedule: updated sem eventId/id.');
  }
  current = data.current || {};
  existing = store.events.get(id);
  if (!existing) {
    partial = normalizePartialUpdate(id, current);
    if (partial) {
      store.events.set(id, partial);
      return partial;
    }
    return null;
  }
  merged = applyChangedFields(existing, data.changedFields || [], current);
  store.events.set(id, merged);
  return merged;
};

// Registo parcial a partir de um `current` incompleto (só os campos
// mudados). Sem título nem horários não dá para colocar o evento num
// dia — nesse caso devolve null e o refreshDay resolve-o depois.
normalizePartialUpdate = function(id, current) {
  var endRaw, endsAt, record, startRaw, startsAt, title;
  if (!(current && typeof current === 'object')) {
    return null;
  }
  title = current.title;
  startRaw = current.startsAt || current.startAt;
  endRaw = current.endsAt || current.endAt;
  if (!(isNonEmptyString(title) && typeof startRaw === 'string' && typeof endRaw === 'string')) {
    return null;
  }
  startsAt = parseInstant(startRaw, 'startsAt');
  endsAt = parseInstant(endRaw, 'endsAt');
  if (endsAt.getTime() < startsAt.getTime()) {
    return null;
  }
  record = {
    id: id,
    title: title,
    startsAt: startsAt.toISOString(),
    endsAt: endsAt.toISOString(),
    attendeeIds: current.attendeeIds || [],
    sourceTaskId: current.sourceTaskId || null,
    allDay: Boolean(current.allDay),
    status: current.status || 'confirmed',
    partial: true
  };
  return record;
};

// Aplica os campos de `current` listados em `changedFields` sobre o
// registo guardado. Campo sem valor em `current` não apaga o antigo.
applyChangedFields = function(existing, changedFields, current) {
  var catalogField, field, k, len, updated, value;
  updated = {...existing};
  for (k = 0, len = changedFields.length; k < len; k++) {
    field = changedFields[k];
    catalogField = field;
    value = current[catalogField];
    if (!(value !== void 0 && value !== null)) {
      continue;
    }
    if (catalogField === 'startsAt' || catalogField === 'startAt') {
      updated.startsAt = parseInstant(value, 'startsAt').toISOString();
    } else if (catalogField === 'endsAt' || catalogField === 'endAt') {
      updated.endsAt = parseInstant(value, 'endsAt').toISOString();
    } else if (catalogField === 'title') {
      updated.title = value;
    } else if (catalogField === 'attendeeIds') {
      updated.attendeeIds = value;
    } else if (catalogField === 'status') {
      updated.status = value;
    } else if (catalogField === 'sourceTaskId') {
      updated.sourceTaskId = value;
    }
  }
  if (new Date(updated.endsAt).getTime() < new Date(updated.startsAt).getTime()) {
    fail('SCHEDULE_EVENT_INVALID', `minimous.schedule: evento ${existing.id} ficou a terminar antes de começar após o update.`);
  }
  return updated;
};

// --- dias e fusos (só Date + Intl, sem dependências) ---

// Offset do fuso num instante, em ms: a diferença entre "a hora local
// escrita como UTC" e o instante real. Itera-se duas vezes para o
// cálculo convergir através de uma mudança de DST.
tzOffsetMs = function(timeZone, utcMs) {
  var asUTC, dtf, hour, k, len, part, parts, ref;
  dtf = new Intl.DateTimeFormat('en-US', {
    timeZone: timeZone,
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  });
  parts = {};
  ref = dtf.formatToParts(new Date(utcMs));
  for (k = 0, len = ref.length; k < len; k++) {
    part = ref[k];
    if (part.type !== 'literal') {
      parts[part.type] = part.value;
    }
  }
  hour = parseInt(parts.hour, 10);
  if (hour === 24) {
    hour = 0;
  }
  asUTC = Date.UTC(parseInt(parts.year, 10), parseInt(parts.month, 10) - 1, parseInt(parts.day, 10), hour, parseInt(parts.minute, 10), parseInt(parts.second, 10));
  return asUTC - utcMs;
};

// [início, fim) de um dia 'YYYY-MM-DD' no fuso dado, como instantes UTC.
dayBounds = function(date, timeZone = DEFAULT_TIMEZONE) {
  var day, end, midnightUTC, month, nextMidnightUTC, start, year;
  if (!(typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date))) {
    fail('SCHEDULE_DATE_INVALID', `minimous.schedule: date tem de ser YYYY-MM-DD, recebido: ${date}.`);
  }
  [year, month, day] = date.split('-').map(function(n) {
    return parseInt(n, 10);
  });
  midnightUTC = Date.UTC(year, month - 1, day, 0, 0, 0);
  start = midnightUTC - tzOffsetMs(timeZone, midnightUTC);
  start = midnightUTC - tzOffsetMs(timeZone, start);
  nextMidnightUTC = Date.UTC(year, month - 1, day + 1, 0, 0, 0);
  end = nextMidnightUTC - tzOffsetMs(timeZone, nextMidnightUTC);
  end = nextMidnightUTC - tzOffsetMs(timeZone, end);
  return {
    start: new Date(start),
    end: new Date(end)
  };
};

// Data corrente 'YYYY-MM-DD' no fuso dado.
todayIn = function(timeZone = DEFAULT_TIMEZONE) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(new Date());
};

// Eventos do dia: os que se sobrepõem a [início, fim) do dia, mesmo que
// comecem no dia anterior ou acabem no seguinte. Registos parciais sem
// horários válidos não entram. Ordenados por início e título.
listDayEvents = function(store, date, opts = {}) {
  var end, endMs, start, startMs, timeZone;
  timeZone = opts.timeZone || DEFAULT_TIMEZONE;
  ({start, end} = dayBounds(date, timeZone));
  startMs = start.getTime();
  endMs = end.getTime();
  return listAllEvents(store).filter(function(ev) {
    var evEnd, evStart;
    if (ev.partial && (!ev.startsAt || !ev.endsAt)) {
      return false;
    }
    evStart = new Date(ev.startsAt).getTime();
    evEnd = new Date(ev.endsAt).getTime();
    return evStart < endMs && evEnd > startMs;
  });
};

// Conflitos: pares de eventos cujos intervalos se sobrepõem. Eventos
// adjacentes (um acaba quando o outro começa) NÃO conflituam. Um evento
// de duração zero dentro de outro conta como conflito.
detectConflicts = function(dayEvents) {
  var a, aEnd, aStart, b, bEnd, bStart, conflicts, i, j, k, l, ref, ref1, ref2, sorted;
  sorted = [...dayEvents].sort(function(a, b) {
    if (a.startsAt < b.startsAt) {
      return -1;
    } else if (a.startsAt > b.startsAt) {
      return 1;
    } else if (a.title < b.title) {
      return -1;
    } else {
      return 1;
    }
  });
  conflicts = [];
  for (i = k = 0, ref = sorted.length; (0 <= ref ? k < ref : k > ref); i = 0 <= ref ? ++k : --k) {
    a = sorted[i];
    aStart = new Date(a.startsAt).getTime();
    aEnd = new Date(a.endsAt).getTime();
    for (j = l = ref1 = i + 1, ref2 = sorted.length; (ref1 <= ref2 ? l < ref2 : l > ref2); j = ref1 <= ref2 ? ++l : --l) {
      b = sorted[j];
      bStart = new Date(b.startsAt).getTime();
      if (bStart >= aEnd) {
        break;
      }
      bEnd = new Date(b.endsAt).getTime();
      if (!(aStart < bEnd)) {
        continue;
      }
      conflicts.push({
        eventIds: [a.id, b.id],
        titles: [a.title, b.title],
        overlapStart: new Date(Math.max(aStart, bStart)).toISOString(),
        overlapEnd: new Date(Math.min(aEnd, bEnd)).toISOString()
      });
    }
  }
  return conflicts;
};

formatTime = function(iso, timeZone) {
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  }).format(new Date(iso));
};

// Texto em pt-BR para um resumo do dia (o que `whatDoIHaveToday`
// devolve junto com o resumo estruturado).
summarizeDay = function(summary, timeZone = DEFAULT_TIMEZONE) {
  var conflict, dateLabel, ev, k, l, len, len1, lines, ref, ref1;
  dateLabel = summary.date;
  if (summary.events.length === 0) {
    return `Em ${dateLabel} não tens eventos.`;
  }
  lines = [`Em ${dateLabel} tens ${summary.events.length} ${summary.events.length === 1 ? 'evento' : 'eventos'}:`];
  ref = summary.events;
  for (k = 0, len = ref.length; k < len; k++) {
    ev = ref[k];
    if (ev.allDay) {
      lines.push(`- ${ev.title} (dia todo)`);
    } else {
      lines.push(`- ${formatTime(ev.startsAt, timeZone)}–${formatTime(ev.endsAt, timeZone)} ${ev.title}`);
    }
  }
  ref1 = summary.conflicts;
  for (l = 0, len1 = ref1.length; l < len1; l++) {
    conflict = ref1[l];
    lines.push(`Conflito: \"${conflict.titles[0]}\" sobrepõe-se a \"${conflict.titles[1]}\" (${formatTime(conflict.overlapStart, timeZone)}–${formatTime(conflict.overlapEnd, timeZone)}).`);
  }
  return lines.join('\n');
};

// Prepara o dia: lista, deteta conflitos e emite
// minimous:schedule.day.ready. Não puxa do calendar — usa o espelho
// alimentado pelos eventos do barramento; para puxar, usar refreshDay.
dayReady = function(store, input = {}, deps = {}) {
  var conflicts, date, emit, events, ownerId, summary, timeZone;
  emit = deps.emit || noop;
  ownerId = input.ownerId || deps.ownerId;
  if (!isNonEmptyString(ownerId)) {
    fail('SCHEDULE_OWNER_REQUIRED', 'minimous.schedule: ownerId é obrigatório.');
  }
  timeZone = input.timeZone || deps.timeZone || DEFAULT_TIMEZONE;
  date = input.date || todayIn(timeZone);
  events = listDayEvents(store, date, {timeZone});
  conflicts = detectConflicts(events);
  summary = {
    ownerId: ownerId,
    date: date,
    eventCount: events.length,
    events: events,
    conflicts: conflicts,
    readyAt: new Date().toISOString()
  };
  store.daysReady.push(summary);
  emit(EVENTS.DAY_READY, {
    ownerId: ownerId,
    date: date,
    eventCount: events.length,
    events: events,
    conflicts: conflicts,
    readyAt: summary.readyAt
  });
  return summary;
};

// "O que eu tenho hoje?": dayReady + texto em pt-BR.
whatDoIHaveToday = function(store, input = {}, deps = {}) {
  var summary, timeZone;
  timeZone = input.timeZone || deps.timeZone || DEFAULT_TIMEZONE;
  input = {
    ...input,
    date: input.date || todayIn(timeZone)
  };
  summary = dayReady(store, input, deps);
  return {
    ...summary,
    text: summarizeDay(summary, timeZone)
  };
};

// Puxa os eventos do dia do calendar (sink injetado) para o espelho e
// responde com dayReady. Sem sink, é só dayReady. O sink recebe o
// filtro {filters: {from, to}} no formato da tool calendar_listEvents e
// devolve {events: [...]} ou a lista direta.
refreshDay = async function(store, input = {}, deps = {}) {
  var calendarListEvents, date, end, k, len, record, result, row, rows, start, timeZone;
  calendarListEvents = deps.calendarListEvents || null;
  timeZone = input.timeZone || deps.timeZone || DEFAULT_TIMEZONE;
  date = input.date || todayIn(timeZone);
  if (calendarListEvents) {
    ({start, end} = dayBounds(date, timeZone));
    result = (await calendarListEvents({
      filters: {
        from: start.toISOString(),
        to: end.toISOString()
      }
    }));
    rows = Array.isArray(result) ? result : (result != null ? result.events : void 0) || [];
    for (k = 0, len = rows.length; k < len; k++) {
      row = rows[k];
      try {
        record = normalizeCalendarEvent(row);
        store.events.set(record.id, record);
      } catch (error) {
        continue;
      }
    }
  }
  return dayReady(store, {...input, date}, deps);
};

module.exports = {EVENTS, CALENDAR_EVENTS, DEFAULT_TIMEZONE, createScheduleStore, getEvent, listAllEvents, applyCalendarEvent, normalizeCalendarEvent, dayBounds, todayIn, listDayEvents, detectConflicts, summarizeDay, dayReady, whatDoIHaveToday, refreshDay};
