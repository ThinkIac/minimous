// minimous.voice — narração e escuta

// Fase 4. O Muse fala e escuta. No Minimous isto é duas coisas:

// 1. NARRAÇÃO (fala): o briefing vira voz. O texto do briefing é
//    sintetizado pelo pacote `elevenlabs` (texto-para-fala) através do
//    sink injetado `synthesizeSpeech` — o Minimous não sintetiza áudio,
//    não guarda credenciais e não escolhe vozes sozinho: a voz vem da
//    preferência `voice` da identidade (ou de `deps.voice`). Quando a
//    narração está pronta, emite `minimous:voice.narration.ready` com a
//    referência do áudio (`audioRef`), nunca o áudio em si.
// 2. ESCUTA: recebe texto já transcrito (ou a referência do áudio) e
//    transforma-o num comando para o Minimous. NÃO há provider de STT
//    próprio neste pacote: a transcrição vem do que existir no perfil
//    (transcrição do SO/dispositivo, ou um pacote de STT futuro). Se
//    chegar só um `audioRef` sem texto, o módulo recusa com erro
//    explícito em vez de inventar uma transcrição.

// Módulo puro: não importa 'logos', não toca em disco. Dependências
// injetadas: store, emit, synthesizeSpeech, onCommand, voice.

// Eventos emitidos (ver docs/contracts.md):
// - minimous:voice.narration.ready  {ownerId, narrationId, text, audioRef, voice}
var COMMAND_PATTERNS, EVENTS, buildNarrationText, createVoiceStore, fail, getNarration, isNonEmptyString, listCommands, listNarrations, narrateBriefing, noop, randomUUID, receiveTranscript;

({randomUUID} = require('node:crypto'));

EVENTS = {
  NARRATION_READY: 'minimous:voice.narration.ready'
};

// Intenções que a escuta reconhece no texto transcrito. A lista é
// propositada e curta: comando fora disto vira `message` e segue para a
// sessão de trabalho, onde o agente (agent.call_llm) decide.
COMMAND_PATTERNS = [
  {
    kind: 'briefing',
    pattern: /briefing|resumo do dia|o que (eu )?tenho hoje|o que há (para )?hoje/i
  },
  {
    kind: 'reminder',
    pattern: /lembr(a|e|ar)|lembrete|me avisa/i
  },
  {
    kind: 'goal',
    pattern: /meta|objetivo|progresso/i
  },
  {
    kind: 'task',
    pattern: /tarefa|task|board/i
  }
];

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

createVoiceStore = function() {
  var commands, narrations;
  narrations = [];
  commands = [];
  return {narrations, commands};
};

listNarrations = function(store) {
  return [...store.narrations];
};

listCommands = function(store) {
  return [...store.commands];
};

getNarration = function(store, narrationId) {
  return store.narrations.find(function(n) {
    return n.id === narrationId;
  });
};

// Transforma um briefing em texto de narração. Aceita texto direto ou
// um briefing {date?, sections: [{title, text? | items?}]} — o formato
// do `minimous.briefing` (Fase 2). Secções sem conteúdo são saltadas.
buildNarrationText = function(briefing) {
  var i, item, j, len, len1, line, parts, ref, ref1, section, text;
  if (!briefing) {
    fail('VOICE_BRIEFING_REQUIRED', 'minimous.voice: briefing (texto ou objeto) é obrigatório.');
  }
  if (typeof briefing === 'string' && briefing.trim().length > 0) {
    return briefing.trim();
  }
  if (!Array.isArray(briefing.sections)) {
    fail('VOICE_BRIEFING_INVALID', 'minimous.voice: briefing deve ser texto ou um objeto com sections.');
  }
  parts = [];
  if (briefing.date) {
    parts.push(`Briefing de ${briefing.date}.`);
  }
  ref = briefing.sections;
  for (i = 0, len = ref.length; i < len; i++) {
    section = ref[i];
    if (!(section && isNonEmptyString(section.title))) {
      continue;
    }
    parts.push(`${section.title}.`);
    if (isNonEmptyString(section.text)) {
      parts.push(section.text);
    } else if (Array.isArray(section.items)) {
      ref1 = section.items;
      for (j = 0, len1 = ref1.length; j < len1; j++) {
        item = ref1[j];
        if (!item) {
          continue;
        }
        line = String(item);
        parts.push(/[.!?]$/.test(line) ? line : `${line}.`);
      }
    }
  }
  text = parts.join(' ');
  if (!(text.length > 0)) {
    fail('VOICE_BRIEFING_EMPTY', 'minimous.voice: briefing sem conteúdo para narrar.');
  }
  return text;
};

// Narra o briefing: sintetiza o texto via `elevenlabs` (sink injetado)
// e emite minimous:voice.narration.ready. Sem o sink, falha com erro
// explícito — narração sem TTS não existe.
narrateBriefing = async function(store, briefing, deps = {}) {
  var audioRef, emit, narration, now, ownerId, result, synthesizeSpeech, text, voice;
  emit = deps.emit || noop;
  ownerId = deps.ownerId;
  if (!isNonEmptyString(ownerId)) {
    fail('VOICE_OWNER_REQUIRED', 'minimous.voice: ownerId é obrigatório.');
  }
  synthesizeSpeech = deps.synthesizeSpeech || null;
  if (typeof synthesizeSpeech !== 'function') {
    fail('VOICE_NO_TTS', 'minimous.voice: sem sintetizador de voz — o pacote `elevenlabs` precisa de estar no perfil e ligado ao Minimous (synthesizeSpeech).');
  }
  text = buildNarrationText(briefing);
  voice = deps.voice || briefing.voice || null;
  result = (await synthesizeSpeech({text, voice}));
  audioRef = typeof result === 'string' ? result : result != null ? result.audioRef : void 0;
  if (!isNonEmptyString(audioRef)) {
    fail('VOICE_NO_AUDIO', 'minimous.voice: o sintetizador não devolveu audioRef.');
  }
  now = new Date().toISOString();
  narration = {
    id: randomUUID(),
    ownerId: ownerId,
    text: text,
    voice: voice,
    audioRef: audioRef,
    briefingDate: briefing.date || null,
    durationSec: (result != null ? result.durationSec : void 0) || null,
    format: (result != null ? result.format : void 0) || null,
    createdAt: now
  };
  store.narrations.push(narration);
  emit(EVENTS.NARRATION_READY, {
    ownerId: ownerId,
    narrationId: narration.id,
    text: text,
    audioRef: audioRef,
    voice: voice
  });
  return narration;
};

// Escuta: recebe texto já transcrito e devolve o comando correspondente
// para o Minimous. `onCommand` (opcional) é chamado com o comando — é
// o gancho para a sessão de trabalho o executar. O comando fica sempre
// registado em listCommands, para auditoria.
receiveTranscript = async function(store, input = {}, deps = {}) {
  var command, entry, i, kind, len, text;
  if (!isNonEmptyString(input.text)) {
    fail('VOICE_TRANSCRIPT_REQUIRED', 'minimous.voice: a escuta recebe texto já transcrito — sem texto não há comando. Não há STT próprio neste pacote: a transcrição vem do que existir no perfil (SO/dispositivo ou pacote de STT).');
  }
  text = input.text.trim();
  kind = 'message';
  for (i = 0, len = COMMAND_PATTERNS.length; i < len; i++) {
    entry = COMMAND_PATTERNS[i];
    if (entry.pattern.test(text)) {
      kind = entry.kind;
      break;
    }
  }
  command = {
    id: randomUUID(),
    kind: kind,
    text: text,
    source: input.source || 'voice',
    audioRef: input.audioRef || null,
    receivedAt: new Date().toISOString()
  };
  store.commands.push(command);
  if (deps.onCommand && typeof deps.onCommand === 'function') {
    await deps.onCommand(command);
  }
  return command;
};

module.exports = {EVENTS, COMMAND_PATTERNS, createVoiceStore, listNarrations, listCommands, getNarration, buildNarrationText, narrateBriefing, receiveTranscript};
