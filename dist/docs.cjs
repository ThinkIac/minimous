// minimous.docs — documentos, planilhas e apresentações

// Fase 3. O Minimous NÃO é um editor: ele orquestra dois pacotes que
// já existem — `agent.call_llm` para redigir/estruturar o conteúdo e
// `file-manager` para guardar o ficheiro. Este módulo só guarda o
// registo do documento, valida o tipo e emite `minimous:docs.created`.

// Dependências injetadas (nunca importadas):
// - generateContent(prompt): rascunho via `agent.call_llm`. Só é
//   chamado quando o documento nasce sem `content`.
// - saveFile({path, content, kind, title}): guarda via `file-manager`.
//   Devolve o caminho final (string) ou {path}. Sem ele, o documento
//   fica registado com `path: null` — o conteúdo vive no store até o
//   host ligar o `file-manager`.
// - emit(eventName, payload): publica no barramento.

// Criar um documento é uma ação de escrita no workspace, mas não é uma
// ação externa (não envia, não publica, não compra): por isso a criação
// não exige recibo da governança. Publicar ou enviar o documento, sim
// — e isso passa por `minimous.proactive` (sugestão + aprovação).
var DOC_EXTENSIONS, DOC_KINDS, EVENTS, createDoc, createDocStore, editDoc, fail, getDoc, isNonEmptyString, listDocs, noop, randomUUID;

({randomUUID} = require('node:crypto'));

EVENTS = {
  CREATED: 'minimous:docs.created'
};

DOC_KINDS = {
  DOCUMENT: 'document',
  SPREADSHEET: 'spreadsheet',
  PRESENTATION: 'presentation'
};

DOC_EXTENSIONS = {
  document: 'md',
  spreadsheet: 'csv',
  presentation: 'md'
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

createDocStore = function(ownerId) {
  var docs;
  if (!isNonEmptyString(ownerId)) {
    fail('DOCS_OWNER_REQUIRED', 'minimous.docs: ownerId é obrigatório.');
  }
  docs = new Map();
  return {ownerId, docs};
};

getDoc = function(store, docId) {
  return store.docs.get(docId);
};

listDocs = function(store) {
  return [...store.docs.values()];
};

// Cria um documento. `input`: {kind, title, content?, prompt?}.
// - com `content`, usa-o tal como está;
// - sem `content` e com `generateContent`, redige via `agent.call_llm`
//   (prompt explícito ou gerado a partir do título e do tipo);
// - sem `content` e sem gerador, recusa: documento vazio não é
//   documento — é um registo sem conteúdo.
createDoc = async function(store, input = {}, deps = {}) {
  var content, doc, docId, emit, generateContent, now, path, plannedPath, prompt, ref, saveFile, saved;
  emit = deps.emit || noop;
  if ((ref = input.kind) !== 'document' && ref !== 'spreadsheet' && ref !== 'presentation') {
    fail('DOCS_KIND_UNKNOWN', "minimous.docs: kind deve ser 'document', 'spreadsheet' ou 'presentation'.");
  }
  if (!isNonEmptyString(input.title)) {
    fail('DOCS_TITLE_REQUIRED', 'minimous.docs: title é obrigatório.');
  }
  content = input.content || null;
  if (!content) {
    generateContent = deps.generateContent || null;
    if (typeof generateContent !== 'function') {
      fail('DOCS_CONTENT_REQUIRED', 'minimous.docs: sem content e sem gerador (agent.call_llm) — nada para escrever.');
    }
    prompt = input.prompt || `Escreve um ${input.kind} intitulado \"${input.title}\" para o dono do Minimous, em pt-BR, direto e sem floreios.`;
    content = (await generateContent(prompt));
    if (!isNonEmptyString(content)) {
      fail('DOCS_EMPTY_DRAFT', 'minimous.docs: o gerador devolveu conteúdo vazio.');
    }
  }
  docId = randomUUID();
  now = new Date().toISOString();
  plannedPath = `minimous-docs/${docId}.${DOC_EXTENSIONS[input.kind]}`;
  path = null;
  saveFile = deps.saveFile || null;
  if (typeof saveFile === 'function') {
    saved = (await saveFile({
      path: plannedPath,
      content,
      kind: input.kind,
      title: input.title
    }));
    path = typeof saved === 'string' ? saved : (saved != null ? saved.path : void 0) || plannedPath;
  }
  doc = {
    id: docId,
    ownerId: store.ownerId,
    kind: input.kind,
    title: input.title,
    content: content,
    path: path,
    revision: 1,
    createdAt: now,
    updatedAt: now
  };
  store.docs.set(docId, doc);
  emit(EVENTS.CREATED, {
    ownerId: store.ownerId,
    docId: docId,
    kind: input.kind,
    title: input.title,
    createdAt: now
  });
  return doc;
};

// Edita um documento existente. `input`: {content?, append?, prompt?}.
// - `content` substitui o conteúdo; `append` acrescenta no fim;
// - `prompt` (com gerador) gera um novo conteúdo;
// - sem nenhum dos três, recusa. A revisão incrementa e o registo fica
//   no store; não há evento novo — a criação já foi emitida.
editDoc = async function(store, docId, input = {}, deps = {}) {
  var content, doc, generateContent, saveFile;
  doc = getDoc(store, docId);
  if (!doc) {
    fail('DOCS_NOT_FOUND', `minimous.docs: documento não encontrado: ${docId}.`);
  }
  content = null;
  if (isNonEmptyString(input.content)) {
    content = input.content;
  } else if (isNonEmptyString(input.append)) {
    content = `${doc.content}\n${input.append}`;
  } else if (isNonEmptyString(input.prompt)) {
    generateContent = deps.generateContent || null;
    if (typeof generateContent !== 'function') {
      fail('DOCS_NO_GENERATOR', 'minimous.docs: edição por prompt precisa do gerador (agent.call_llm).');
    }
    content = (await generateContent(input.prompt));
    if (!isNonEmptyString(content)) {
      fail('DOCS_EMPTY_DRAFT', 'minimous.docs: o gerador devolveu conteúdo vazio.');
    }
  } else {
    fail('DOCS_EDIT_EMPTY', 'minimous.docs: edição precisa de content, append ou prompt.');
  }
  doc.content = content;
  doc.revision += 1;
  doc.updatedAt = new Date().toISOString();
  saveFile = deps.saveFile || null;
  if (typeof saveFile === 'function' && doc.path) {
    await saveFile({
      path: doc.path,
      content,
      kind: doc.kind,
      title: doc.title
    });
  }
  return doc;
};

module.exports = {EVENTS, DOC_KINDS, DOC_EXTENSIONS, createDocStore, getDoc, listDocs, createDoc, editDoc};
