  // minimous.identity — dono, pessoas, relações, preferências

  // Fase 0. Módulo puro: não importa 'logos', não emite eventos, não toca
  // em disco. A identidade vive na sessão default (ver session.type) e é
  // partilhada por todas as branches — é o "quem" do agente com o dono.

  // Regras:
  // - Um dono por perfil (ownerId). Sem dono, não há identidade.
  // - Pessoas são entidades tipadas com relação explícita; relação fora do
  //   enum é erro, não dado silencioso.
  // - Preferências são um mapa tipado por chave conhecida; chave
  //   desconhecida é erro — preferência inventada não entra na memória.
var PREFERENCE_KEYS, RELATIONS, addPerson, createIdentity, fail, getOwner, getPerson, getPreference, isNonEmptyString, removePerson, setPreference, summarize,
  indexOf = [].indexOf;

RELATIONS = ['partner', 'family', 'friend', 'colleague', 'other'];

PREFERENCE_KEYS = ['language', 'timezone', 'briefingHour', 'briefingEnabled', 'voice', 'formality'];

fail = function(code, message) {
  var err;
  err = new Error(message);
  err.code = code;
  throw err;
};

isNonEmptyString = function(value) {
  return typeof value === 'string' && value.trim().length > 0;
};

createIdentity = function(owner) {
  if (!(owner && isNonEmptyString(owner.id))) {
    fail('IDENTITY_OWNER_REQUIRED', 'minimous.identity: owner.id é obrigatório.');
  }
  if (!isNonEmptyString(owner.displayName)) {
    fail('IDENTITY_OWNER_NAME_REQUIRED', 'minimous.identity: owner.displayName é obrigatório.');
  }
  return {
    version: 1,
    owner: {
      id: owner.id,
      displayName: owner.displayName,
      locale: owner.locale || 'pt-BR',
      timezone: owner.timezone || 'America/Sao_Paulo'
    },
    people: [],
    preferences: {
      language: 'pt-BR',
      timezone: owner.timezone || 'America/Sao_Paulo',
      briefingHour: '08:30',
      briefingEnabled: true,
      voice: null,
      formality: 'informal'
    },
    updatedAt: new Date().toISOString()
  };
};

getOwner = function(identity) {
  return identity.owner;
};

addPerson = function(identity, person) {
  var entry, relation;
  if (!person) {
    fail('IDENTITY_PERSON_REQUIRED', 'minimous.identity: person é obrigatório.');
  }
  if (!isNonEmptyString(person.id)) {
    fail('IDENTITY_PERSON_ID_REQUIRED', 'minimous.identity: person.id é obrigatório.');
  }
  if (!isNonEmptyString(person.displayName)) {
    fail('IDENTITY_PERSON_NAME_REQUIRED', 'minimous.identity: person.displayName é obrigatório.');
  }
  relation = person.relation || 'other';
  if (indexOf.call(RELATIONS, relation) < 0) {
    fail('IDENTITY_RELATION_UNKNOWN', `minimous.identity: relação desconhecida: ${relation}. Relações válidas: ${RELATIONS.join(', ')}.`);
  }
  if (identity.people.some(function(p) {
    return p.id === person.id;
  })) {
    fail('IDENTITY_PERSON_DUPLICATE', `minimous.identity: pessoa já existe: ${person.id}.`);
  }
  entry = {
    id: person.id,
    displayName: person.displayName,
    relation: relation,
    notes: person.notes || null,
    channels: person.channels || {}
  };
  identity.people.push(entry);
  identity.updatedAt = new Date().toISOString();
  return entry;
};

getPerson = function(identity, personId) {
  return identity.people.find(function(p) {
    return p.id === personId;
  });
};

removePerson = function(identity, personId) {
  var index, removed;
  index = identity.people.findIndex(function(p) {
    return p.id === personId;
  });
  if (index === -1) {
    fail('IDENTITY_PERSON_NOT_FOUND', `minimous.identity: pessoa não encontrada: ${personId}.`);
  }
  removed = identity.people.splice(index, 1)[0];
  identity.updatedAt = new Date().toISOString();
  return removed;
};

setPreference = function(identity, key, value) {
  if (indexOf.call(PREFERENCE_KEYS, key) < 0) {
    fail('IDENTITY_PREFERENCE_UNKNOWN', `minimous.identity: preferência desconhecida: ${key}. Chaves válidas: ${PREFERENCE_KEYS.join(', ')}.`);
  }
  if (value === void 0) {
    fail('IDENTITY_PREFERENCE_VALUE_REQUIRED', `minimous.identity: preferência ${key} não aceita valor vazio.`);
  }
  identity.preferences[key] = value;
  identity.updatedAt = new Date().toISOString();
  return value;
};

getPreference = function(identity, key) {
  return identity.preferences[key];
};

// Resumo legível da identidade — o que uma branch herda quando abre.
// Não inclui workingContext: identidade é partilhada, contexto não.
summarize = function(identity) {
  return {
    owner: identity.owner,
    people: identity.people.map(function(p) {
      return {
        id: p.id,
        displayName: p.displayName,
        relation: p.relation
      };
    }),
    preferences: identity.preferences
  };
};

module.exports = {RELATIONS, PREFERENCE_KEYS, createIdentity, getOwner, addPerson, getPerson, removePerson, setPreference, getPreference, summarize};
