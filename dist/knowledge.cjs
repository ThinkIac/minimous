  // minimous.knowledge — busca unificada sobre o workspace

  // Fase 3. Uma consulta, três fontes, resultados ranqueados. O Minimous
  // NÃO indexa nada: ele orquestra o que já existe —
  // - `file-manager`: ficheiros do workspace;
  // - `notebook`: notas e pastas do dono;
  // - `embeddings`: busca semântica sobre o workspace.

  // Isto é uma CONSULTA, não uma ação: não emite evento, não escreve
  // nada, não precisa de recibo. Cada fonte é uma função injetada
  // `searchX(query)` que devolve uma lista de
  // `{id, title, snippet?, score?}`. Fonte sem função injetada é
  // ignorada (degradação graciosa); sem nenhuma fonte, a busca recusa —
  // devolver zero resultados por falta de fontes seria mentir.

  // Ranqueamento: usa o `score` da fonte quando existe; senão, um peso
  // base por fonte (a busca semântica pesa mais que a nota, que pesa mais
  // que o ficheiro — a semântica já ordena por relevância). Resultados
  // com o mesmo `id` em várias fontes fundem-se num só, com o maior
  // score e a lista de fontes onde apareceu.
var DEFAULT_SCORES, SOURCES, fail, isNonEmptyString, normalize, rankResults, search,
  indexOf = [].indexOf;

SOURCES = {
  FILES: 'file-manager',
  NOTES: 'notebook',
  SEMANTIC: 'embeddings'
};

DEFAULT_SCORES = {
  'file-manager': 0.6,
  notebook: 0.7,
  embeddings: 0.8
};

fail = function(code, message) {
  var err;
  err = new Error(message);
  err.code = code;
  throw err;
};

isNonEmptyString = function(value) {
  return typeof value === 'string' && value.trim().length > 0;
};

// Normaliza um item de uma fonte para o formato comum da busca.
normalize = function(source, item) {
  var score;
  if (!(item && isNonEmptyString(item.id))) {
    return null;
  }
  score = typeof item.score === 'number' ? item.score : DEFAULT_SCORES[source];
  return {
    id: item.id,
    title: item.title || item.id,
    snippet: item.snippet || null,
    source: source,
    score: score,
    sources: [source]
  };
};

// Funde e ordena: mesmo id em várias fontes vira um resultado só, com
// o maior score e todas as fontes onde apareceu. Ordem final: score
// descendente; empate desempatado pelo título (ordem determinística).
rankResults = function(results) {
  var byId, existing, i, len, ref, result;
  byId = new Map();
  for (i = 0, len = results.length; i < len; i++) {
    result = results[i];
    existing = byId.get(result.id);
    if (existing) {
      if (ref = result.source, indexOf.call(existing.sources, ref) < 0) {
        existing.sources.push(result.source);
      }
      if (result.score > existing.score) {
        existing.score = result.score;
        existing.title = result.title;
        existing.snippet = result.snippet || existing.snippet;
        existing.source = result.source;
      }
    } else {
      byId.set(result.id, {...result});
    }
  }
  return [...byId.values()].sort(function(a, b) {
    if (b.score !== a.score) {
      return b.score - a.score;
    }
    if (a.title < b.title) {
      return -1;
    } else if (a.title > b.title) {
      return 1;
    } else {
      return 0;
    }
  });
};

// Uma consulta sobre todas as fontes ligadas. `deps`:
// {searchFiles, searchNotes, searchSemantic} — cada uma
// `async (query) -> [{id, title, snippet?, score?}]`.
search = async function(query, deps = {}) {
  var collected, counts, fn, fns, i, item, items, j, len, len1, linked, normalized, results, source;
  if (!isNonEmptyString(query)) {
    fail('KNOWLEDGE_QUERY_REQUIRED', 'minimous.knowledge: query é obrigatória.');
  }
  fns = [[SOURCES.FILES, deps.searchFiles], [SOURCES.NOTES, deps.searchNotes], [SOURCES.SEMANTIC, deps.searchSemantic]];
  linked = fns.filter(function([, fn]) {
    return typeof fn === 'function';
  });
  if (linked.length === 0) {
    fail('KNOWLEDGE_NO_SOURCES', 'minimous.knowledge: nenhuma fonte ligada (file-manager, notebook ou embeddings) — ligue pelo menos uma no host.');
  }
  collected = [];
  counts = {};
  for (i = 0, len = linked.length; i < len; i++) {
    [source, fn] = linked[i];
    items = (await fn(query));
    if (!Array.isArray(items)) {
      items = [];
    }
    counts[source] = items.length;
    for (j = 0, len1 = items.length; j < len1; j++) {
      item = items[j];
      normalized = normalize(source, item);
      if (normalized) {
        collected.push(normalized);
      }
    }
  }
  results = rankResults(collected);
  return {
    query,
    results,
    total: results.length,
    counts,
    searchedAt: new Date().toISOString()
  };
};

module.exports = {SOURCES, DEFAULT_SCORES, normalize, rankResults, search};
