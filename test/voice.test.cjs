'use strict';
// Fase 4 — minimous.voice: narração do briefing sobre `elevenlabs`
// (duplo) e escuta como texto transcrito -> comando.
const test = require('node:test');
const assert = require('node:assert/strict');
const voice = require('../dist/voice.cjs');
const minimous = require('..');

function fresh() {
  const store = voice.createVoiceStore();
  const events = [];
  const emit = (name, payload) => events.push({ name, payload });
  const synthesized = [];
  const synthesizeSpeech = async ({ text, voice: voiceName }) => {
    synthesized.push({ text, voice: voiceName });
    return { audioRef: 'audio://elevenlabs/narracao-1.mp3', durationSec: 28, format: 'mp3' };
  };
  return { store, events, synthesized, emit, synthesizeSpeech };
}

const BRIEFING = {
  date: '2026-12-06',
  sections: [
    { title: 'PRs', items: ['Desktop #2 em draft', 'ThinkIac #86 em draft'] },
    { title: 'Tasks', text: '3 tasks no board Criação de Vídeos.' },
    { title: 'Vazio', items: [] },
  ],
};

test('buildNarrationText junta secções do briefing em texto corrido', () => {
  const text = voice.buildNarrationText(BRIEFING);
  assert.match(text, /Briefing de 2026-12-06\./);
  assert.match(text, /PRs\. Desktop #2 em draft\. ThinkIac #86 em draft\./);
  assert.match(text, /Tasks\. 3 tasks no board Criação de Vídeos\./);
  assert.equal(voice.buildNarrationText('  texto direto  '), 'texto direto');
  assert.throws(() => voice.buildNarrationText({ sections: [] }), /sem conteúdo/);
  assert.throws(() => voice.buildNarrationText(null), /obrigatório/);
});

test('narração do briefing gerada via elevenlabs emite narration.ready', async () => {
  const { store, events, synthesized, emit, synthesizeSpeech } = fresh();
  const narration = await voice.narrateBriefing(store, BRIEFING, {
    emit,
    ownerId: 'joao',
    synthesizeSpeech,
    voice: 'voz-joao',
  });
  assert.equal(synthesized.length, 1);
  assert.equal(synthesized[0].voice, 'voz-joao');
  assert.match(synthesized[0].text, /Briefing de 2026-12-06/);
  assert.equal(narration.audioRef, 'audio://elevenlabs/narracao-1.mp3');
  assert.equal(narration.durationSec, 28);
  assert.equal(voice.listNarrations(store).length, 1);
  assert.equal(events.length, 1);
  assert.equal(events[0].name, 'minimous:voice.narration.ready');
  assert.equal(events[0].payload.narrationId, narration.id);
  assert.equal(events[0].payload.ownerId, 'joao');
  assert.equal(events[0].payload.audioRef, narration.audioRef);
  assert.equal(events[0].payload.voice, 'voz-joao');
  assert.equal(events[0].payload.text, narration.text);
});

test('synthesizeSpeech que devolve só a string do audioRef também vale', async () => {
  const { store, events, emit } = fresh();
  const narration = await voice.narrateBriefing(store, 'Olá, João.', {
    emit,
    ownerId: 'joao',
    synthesizeSpeech: async () => 'audio://elevenlabs/direto.mp3',
  });
  assert.equal(narration.audioRef, 'audio://elevenlabs/direto.mp3');
  assert.equal(events[0].payload.voice, null);
});

test('sem TTS a narração falha com erro explícito, sem fingir que narrou', async () => {
  const { store, events, emit } = fresh();
  await assert.rejects(
    () => voice.narrateBriefing(store, BRIEFING, { emit, ownerId: 'joao' }),
    /sem sintetizador de voz.*elevenlabs/,
  );
  assert.equal(voice.listNarrations(store).length, 0);
  assert.equal(events.length, 0);
});

test('escuta transforma transcrição em comando por intenção', async () => {
  const { store } = fresh();
  const briefing = await voice.receiveTranscript(store, { text: 'me faz um briefing' });
  assert.equal(briefing.kind, 'briefing');
  const reminder = await voice.receiveTranscript(store, { text: 'me lembra de rever o PR amanhã' });
  assert.equal(reminder.kind, 'reminder');
  const goal = await voice.receiveTranscript(store, { text: 'qual o progresso da minha meta?' });
  assert.equal(goal.kind, 'goal');
  const task = await voice.receiveTranscript(store, { text: 'o que tem no board de tarefas?' });
  assert.equal(task.kind, 'task');
  const other = await voice.receiveTranscript(store, { text: 'olá, tudo bem?' });
  assert.equal(other.kind, 'message');
  assert.equal(voice.listCommands(store).length, 5);
  assert.equal(voice.listCommands(store)[0].source, 'voice');
});

test('escuta sem texto recusa — não há STT próprio nem transcrição inventada', async () => {
  const { store } = fresh();
  await assert.rejects(
    () => voice.receiveTranscript(store, { audioRef: 'audio://gravacao-1.mp3' }),
    /texto já transcrito.*Não há STT próprio/,
  );
  assert.equal(voice.listCommands(store).length, 0);
});

test('onCommand é chamado com o comando (gancho para a sessão executar)', async () => {
  const { store } = fresh();
  const received = [];
  const command = await voice.receiveTranscript(
    store,
    { text: 'me faz um briefing', audioRef: 'audio://gravacao-2.mp3' },
    { onCommand: async (c) => { received.push(c); } },
  );
  assert.equal(received.length, 1);
  assert.equal(received[0].id, command.id);
  assert.equal(command.audioRef, 'audio://gravacao-2.mp3');
});

test('createMinimous liga voice: narra e escuta com os sinks injetados', async () => {
  const dispatched = [];
  const synthesized = [];
  const instance = minimous.createMinimous({
    ownerId: 'joao',
    emit: (name, payload) => dispatched.push({ name, payload }),
    synthesizeSpeech: async ({ text }) => {
      synthesized.push(text);
      return { audioRef: 'audio://elevenlabs/instancia.mp3' };
    },
  });
  const narration = await instance.narrateBriefing(BRIEFING);
  assert.equal(narration.audioRef, 'audio://elevenlabs/instancia.mp3');
  assert.equal(dispatched[0].name, 'minimous:voice.narration.ready');
  const command = await instance.receiveTranscript({ text: 'me lembra de beber água' });
  assert.equal(command.kind, 'reminder');
  assert.equal(instance.listNarrations().length, 1);
  assert.equal(instance.listVoiceCommands().length, 1);
});
