"use strict";

// Constantes

const SEARCH_DELAY_MS = 220;
const INITIAL_VISIBLE_RHYMES = 12;
const RESULTS_PER_GROUP = 60;
const RECENT_QUERY_LIMIT = 6;
const TILE_DELAY_STEP_MS = 22;
const TILE_DELAY_MAX_MS = 420;
const TOAST_DURATION_MS = 1800;
const COPY_OVERLAY_MS = 750;
const SYLLABLE_LIMITS = { min: 1, max: 12 };
const TOPIC_SUGGESTIONS = ["mort", "argent", "amour", "quartier", "prison", "trahison", "réussite", "famille", "drogue"];
const EXAMPLE_QUERIES = ["j'suis dans l'bloc", "sans pression", "j'ai la flemme", "c'est la hess", "wesh igo"];
const STORAGE_KEYS = { settings: "rhymefinder.settings", recent: "rhymefinder.recent" };
const DEFAULT_SETTINGS = {
  registers: ["courant", "argot", "verlan", "emprunt"],
  format: "all",
  minSyllables: 1,
  maxSyllables: 8,
  useMeaning: true,
  themeStrength: 40,
  hideRareWords: true,
};
const FORMAT_TO_KINDS = { all: "expression,word", word: "word", expression: "expression" };
const GROUP_COPY = {
  multi4: { tab: "4 syllabes", title: "Rime sur 4 syllabes" },
  multi3: { tab: "3 syllabes", title: "Rime sur 3 syllabes" },
  multi2: { tab: "2 syllabes", title: "Rime sur 2 syllabes" },
  riche: { tab: "Riches", title: "Rime riche" },
  parfaite: { tab: "Parfaites", title: "Rime parfaite" },
  assonance: { tab: "Assonances", title: "Assonance" },
};
const SORTERS = {
  score: (first, second) => second.score - first.score,
  sound: (first, second) => second.sound - first.sound || second.score - first.score,
  usage: (first, second) => second.usage - first.usage || second.score - first.score,
};

// Stockage

/**
 * Lit une valeur mémorisée dans le navigateur.
 * @param {string} key
 * @param {*} fallback valeur rendue si rien n'est mémorisé ou si le stockage est bloqué
 * @returns {*}
 */
function readStored(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? fallback : JSON.parse(raw);
  } catch {
    return fallback;
  }
}

/**
 * @param {string} key
 * @param {*} value
 */
function writeStored(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Stockage bloqué : l'app fonctionne sans mémoire.
  }
}

// État

const state = {
  settings: { ...DEFAULT_SETTINGS, ...readStored(STORAGE_KEYS.settings, {}) },
  recentQueries: readStored(STORAGE_KEYS.recent, []),
  isSemanticAvailable: false,
  response: null,
  activeGroupKey: "all",
  sortKey: "score",
  expandedGroupKeys: new Set(),
  latestRequestNumber: 0,
};

// Éléments

const queryForm = document.getElementById("query-form");
const queryInput = document.getElementById("query");
const composerField = document.getElementById("composer-field");
const clearQueryButton = document.getElementById("clear-query");
const topicInput = document.getElementById("topic");
const clearTopicButton = document.getElementById("clear-topic");
const topicSuggestionsList = document.getElementById("topic-suggestions");
const recentSection = document.getElementById("recent");
const recentList = document.getElementById("recent-list");
const heardSection = document.getElementById("heard");
const heardSyllablesList = document.getElementById("heard-syllables");
const heardNote = document.getElementById("heard-note");
const statusParagraph = document.getElementById("status");
const workspace = document.getElementById("workspace");
const settingsDetails = document.getElementById("settings");
const settingsForm = document.getElementById("settings-form");
const settingsChanged = document.getElementById("settings-changed");
const minSyllablesOutput = document.getElementById("min-syllables");
const maxSyllablesOutput = document.getElementById("max-syllables");
const meaningStrength = document.getElementById("meaning-strength");
const themeStrengthLabel = document.getElementById("theme-strength-label");
const meaningUnavailableNote = document.getElementById("meaning-unavailable");
const resultsToolbar = document.getElementById("results-toolbar");
const typeTabs = document.getElementById("type-tabs");
const resultsBody = document.getElementById("results-body");
const toast = document.getElementById("toast");
const copyOverlay = document.getElementById("copy-overlay");
const copyOverlayWord = document.getElementById("copy-overlay-word");

let searchTimer = null;
let toastTimer = null;
let copyOverlayTimer = null;

// Utilitaires

/**
 * @param {string} tagName
 * @param {string} [className]
 * @param {string|number} [text]
 * @returns {HTMLElement}
 */
function createElement(tagName, className, text) {
  const element = document.createElement(tagName);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

/**
 * @param {string} text
 * @param {() => void} onClick
 * @returns {HTMLButtonElement}
 */
function createGhostButton(text, onClick) {
  const button = createElement("button", "ghost-button", text);
  button.type = "button";
  button.addEventListener("click", onClick);
  return button;
}

/**
 * @param {number} count
 * @param {string} word
 * @returns {string}
 */
function pluralize(count, word) {
  return `${count} ${word}${count > 1 ? "s" : ""}`;
}

/**
 * Copie un texte ; repli sur une zone de texte temporaire quand l'API presse-papiers est refusée.
 * @param {string} text
 * @returns {Promise<void>}
 */
async function writeToClipboard(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const textArea = createElement("textarea");
    textArea.value = text;
    textArea.className = "visually-hidden";
    document.body.append(textArea);
    textArea.select();
    const isCopied = document.execCommand("copy");
    textArea.remove();
    if (!isCopied) throw new Error("copie refusée");
  }
}

/**
 * Grise l'écran et affiche « Copié » en grand, puis s'efface.
 * @param {string} text texte copié, rappelé sous le titre
 */
function showCopyOverlay(text) {
  copyOverlayWord.textContent = text;
  copyOverlay.classList.add("is-visible");
  clearTimeout(copyOverlayTimer);
  copyOverlayTimer = setTimeout(() => copyOverlay.classList.remove("is-visible"), COPY_OVERLAY_MS);
}

/**
 * @param {string} message
 */
function showToast(message) {
  toast.textContent = message;
  toast.classList.add("is-visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("is-visible"), TOAST_DURATION_MS);
}

// Réglages

/**
 * Reporte les réglages de l'état dans le formulaire.
 */
function renderSettings() {
  const { settings, isSemanticAvailable } = state;
  settingsForm.querySelectorAll('input[name="register"]').forEach((input) => {
    input.checked = settings.registers.includes(input.value);
  });
  settingsForm.elements.format.value = settings.format;
  minSyllablesOutput.value = settings.minSyllables;
  maxSyllablesOutput.value = settings.maxSyllables;

  const meaningSwitch = settingsForm.elements.useMeaning;
  meaningSwitch.disabled = !isSemanticAvailable;
  meaningSwitch.checked = isSemanticAvailable && settings.useMeaning;
  meaningStrength.classList.toggle("is-open", meaningSwitch.checked);
  meaningUnavailableNote.hidden = isSemanticAvailable;
  settingsForm.elements.themeStrength.value = settings.themeStrength;
  themeStrengthLabel.value = describeThemeStrength(settings.themeStrength);
  settingsForm.elements.hideRareWords.checked = settings.hideRareWords;

  const changedCount = Object.keys(DEFAULT_SETTINGS).filter(
    (key) => JSON.stringify(settings[key]) !== JSON.stringify(DEFAULT_SETTINGS[key]),
  ).length;
  settingsChanged.textContent = changedCount ? pluralize(changedCount, "modifié") : "";
}

/**
 * @param {number} strength entre 5 et 100
 * @returns {string}
 */
function describeThemeStrength(strength) {
  if (strength <= 30) return "Léger";
  if (strength <= 65) return "Moyen";
  return "Fort";
}

/**
 * @param {object} settings
 */
function applySettings(settings) {
  state.settings = settings;
  writeStored(STORAGE_KEYS.settings, settings);
  renderSettings();
  searchRhymes();
}

/**
 * @param {Event} event
 */
function handleSettingsChange(event) {
  const checkedRegisters = [...settingsForm.querySelectorAll('input[name="register"]:checked')].map((input) => input.value);
  if (!checkedRegisters.length) {
    event.target.checked = true;
    showToast("Garde au moins un registre");
    return;
  }
  applySettings({
    ...state.settings,
    registers: checkedRegisters,
    format: settingsForm.elements.format.value,
    useMeaning: state.isSemanticAvailable ? settingsForm.elements.useMeaning.checked : state.settings.useMeaning,
    themeStrength: Number(settingsForm.elements.themeStrength.value),
    hideRareWords: settingsForm.elements.hideRareWords.checked,
  });
}

/**
 * Boutons − / + des syllabes ; le minimum ne dépasse jamais le maximum.
 * @param {HTMLButtonElement} button
 */
function handleSyllableStep(button) {
  const settings = { ...state.settings };
  const key = button.dataset.setting;
  settings[key] = Math.min(SYLLABLE_LIMITS.max, Math.max(SYLLABLE_LIMITS.min, settings[key] + Number(button.dataset.step)));
  if (settings.minSyllables > settings.maxSyllables) {
    if (key === "minSyllables") settings.maxSyllables = settings.minSyllables;
    else settings.minSyllables = settings.maxSyllables;
  }
  applySettings(settings);
}

// Recherche

/**
 * @param {string} text
 * @returns {URLSearchParams}
 */
function buildSearchParameters(text) {
  const { settings } = state;
  const isMeaningOn = settings.useMeaning && state.isSemanticAvailable;
  return new URLSearchParams({
    q: text,
    registers: settings.registers.join(","),
    kinds: FORMAT_TO_KINDS[settings.format],
    min_syll: settings.minSyllables,
    max_syll: settings.maxSyllables,
    theme: isMeaningOn ? settings.themeStrength : 0,
    simple: settings.hideRareWords,
    per_group: RESULTS_PER_GROUP,
    topic: topicInput.value.trim(),
  });
}

/**
 * Interroge l'API ; seule la réponse de la dernière recherche lancée est affichée.
 * @returns {Promise<void>}
 */
async function searchRhymes() {
  const text = queryInput.value.trim();
  clearQueryButton.hidden = !text;
  const requestNumber = ++state.latestRequestNumber;
  if (!text) {
    state.response = null;
    heardSection.hidden = true;
    renderIntro();
    return;
  }
  composerField.classList.add("is-loading");
  let data;
  try {
    const response = await fetch(`/api/rhymes?${buildSearchParameters(text)}`);
    if (!response.ok) throw new Error(response.statusText);
    data = await response.json();
  } catch {
    if (requestNumber === state.latestRequestNumber) renderServerError();
    return;
  } finally {
    if (requestNumber === state.latestRequestNumber) composerField.classList.remove("is-loading");
  }
  if (requestNumber !== state.latestRequestNumber) return;

  state.response = data;
  state.expandedGroupKeys.clear();
  if (!data.groups.some((group) => group.key === state.activeGroupKey)) state.activeGroupKey = "all";
  renderHeard(data.query);
  renderResults();
}

function scheduleSearch() {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(searchRhymes, SEARCH_DELAY_MS);
}

/**
 * @param {string} text
 */
function rememberQuery(text) {
  if (!text) return;
  state.recentQueries = [text, ...state.recentQueries.filter((query) => query !== text)].slice(0, RECENT_QUERY_LIMIT);
  writeStored(STORAGE_KEYS.recent, state.recentQueries);
  renderRecent();
}

/**
 * @param {string} text
 */
function searchFor(text) {
  queryInput.value = text;
  queryInput.focus();
  searchRhymes();
  rememberQuery(text);
}

/**
 * @param {string} topic chaîne vide pour retirer le thème
 */
function setTopic(topic) {
  topicInput.value = topic;
  renderTopicSuggestions();
  searchRhymes();
}

// Rendu : saisie

/**
 * Suggestions de thème ; celle qui correspond au thème saisi est marquée active.
 */
function renderTopicSuggestions() {
  const topic = topicInput.value.trim().toLowerCase();
  clearTopicButton.hidden = !topic;
  topicSuggestionsList.replaceChildren(
    ...TOPIC_SUGGESTIONS.map((suggestion) => {
      const item = document.createElement("li");
      const isActive = suggestion === topic;
      const button = createGhostButton(suggestion, () => setTopic(isActive ? "" : suggestion));
      button.setAttribute("aria-pressed", isActive);
      item.append(button);
      return item;
    }),
  );
}

function renderRecent() {
  recentSection.hidden = !state.recentQueries.length;
  recentList.replaceChildren(
    ...state.recentQueries.map((query) => {
      const item = document.createElement("li");
      item.append(createGhostButton(query, () => searchFor(query)));
      return item;
    }),
  );
}

/**
 * @param {{readable_syllables: string[], unknown_words: string[]}} query
 */
function renderHeard(query) {
  heardSyllablesList.replaceChildren(
    ...query.readable_syllables.map((syllable, index) => {
      const item = createElement("li", "heard-syllable", syllable);
      item.style.setProperty("--index", index);
      return item;
    }),
  );
  highlightHeardSyllables(1);
  const notes = [];
  if (!query.readable_syllables.length) notes.push("Aucune voyelle entendue : ajoute un mot.");
  if (query.unknown_words.length) notes.push(`Mots absents de la base, lus à l'oreille : ${query.unknown_words.join(", ")}.`);
  heardNote.textContent = notes.join(" ");
  heardSection.hidden = false;
}

/**
 * Allume les dernières syllabes entendues qui riment avec la carte survolée.
 * @param {number} depth
 */
function highlightHeardSyllables(depth) {
  const syllables = [...heardSyllablesList.children];
  syllables.forEach((syllable, index) => {
    syllable.classList.toggle("is-rhyming", index >= syllables.length - depth);
  });
}

// Rendu : résultats

function renderIntro() {
  resultsToolbar.hidden = true;
  const intro = createElement("div", "intro");
  const text = createElement(
    "p",
    "intro-text",
    "Tape la fin de ta phrase. Les rimes sortent classées : d'abord celles qui sonnent pareil sur le plus de syllabes, puis les plus utilisées dans le rap.",
  );
  const examples = createElement("ul", "pill-list");
  examples.append(
    ...EXAMPLE_QUERIES.map((example) => {
      const item = document.createElement("li");
      item.append(createGhostButton(example, () => searchFor(example)));
      return item;
    }),
  );
  intro.append(text, examples);
  resultsBody.replaceChildren(intro);
}

/**
 * @param {string} title
 * @param {string} text
 * @param {HTMLButtonElement} action
 */
function renderMessage(title, text, action) {
  resultsToolbar.hidden = true;
  const message = createElement("div", "message");
  message.append(createElement("h2", "message-title", title), createElement("p", "message-text", text), action);
  resultsBody.replaceChildren(message);
}

function renderServerError() {
  renderMessage(
    "Le serveur ne répond pas",
    "Relance-le dans ton terminal avec python -m rhymefinder, puis réessaie.",
    createGhostButton("Réessayer", searchRhymes),
  );
}

function renderResults() {
  const { groups, topic } = state.response;
  if (!groups.length && topic) {
    renderMessage(
      `Aucune rime sur le thème « ${topic} »`,
      "Essaie un thème plus large, élargis les réglages ou retire le thème.",
      createGhostButton("Retirer le thème", () => setTopic("")),
    );
    return;
  }
  if (!groups.length) {
    renderMessage(
      "Aucune rime avec ces réglages",
      "Ajoute des registres, élargis la longueur ou affiche les mots rares.",
      createGhostButton("Réinitialiser les réglages", () => applySettings({ ...DEFAULT_SETTINGS })),
    );
    return;
  }
  renderTypeTabs(groups);
  resultsToolbar.hidden = false;
  const visibleGroups = state.activeGroupKey === "all" ? groups : groups.filter((group) => group.key === state.activeGroupKey);
  resultsBody.replaceChildren(...visibleGroups.map(createRhymeGroup));
}

/**
 * @param {{key: string, results: object[]}[]} groups
 */
function renderTypeTabs(groups) {
  const total = groups.reduce((sum, group) => sum + group.results.length, 0);
  const tabs = [{ key: "all", label: "Tout", count: total }].concat(
    groups.map((group) => ({ key: group.key, label: GROUP_COPY[group.key].tab, count: group.results.length })),
  );
  typeTabs.replaceChildren(
    ...tabs.map((tab) => {
      const button = createGhostButton(tab.label, () => {
        state.activeGroupKey = tab.key;
        renderResults();
      });
      button.setAttribute("aria-pressed", tab.key === state.activeGroupKey);
      button.append(createElement("span", "tab-count", tab.count));
      return button;
    }),
  );
}

/**
 * @param {{key: string, results: object[]}} group
 * @returns {HTMLElement}
 */
function createRhymeGroup(group) {
  const copy = GROUP_COPY[group.key];
  const section = createElement("section", "rhyme-group");
  const header = createElement("div", "rhyme-group-header");
  header.append(
    createElement("h2", "rhyme-group-title", copy.title),
    createElement("span", "rhyme-group-count", pluralize(group.results.length, "rime")),
  );

  const sortedRhymes = [...group.results].sort(SORTERS[state.sortKey]);
  const isExpanded = state.activeGroupKey === group.key || state.expandedGroupKeys.has(group.key);
  const visibleCount = isExpanded ? sortedRhymes.length : INITIAL_VISIBLE_RHYMES;
  const list = createElement("ul", "rhyme-list");
  list.append(...sortedRhymes.slice(0, visibleCount).map(createRhymeTile));
  section.append(header, list);

  const hiddenRhymes = sortedRhymes.slice(visibleCount);
  if (hiddenRhymes.length) {
    const showMoreButton = createGhostButton(`Voir les ${hiddenRhymes.length} autres`, () => {
      state.expandedGroupKeys.add(group.key);
      list.append(...hiddenRhymes.map(createRhymeTile));
      showMoreButton.remove();
    });
    section.append(showMoreButton);
  }
  return section;
}

/**
 * Carte d'une rime sur deux lignes, le mot et ses syllabes ; le clic copie, le survol montre où elle rime.
 * @param {object} rhyme
 * @param {number} index position dans la liste, pour décaler l'apparition
 * @returns {HTMLLIElement}
 */
function createRhymeTile(rhyme, index) {
  const item = createElement("li", "rhyme");
  item.style.setProperty("--delay", `${Math.min(index * TILE_DELAY_STEP_MS, TILE_DELAY_MAX_MS)}ms`);

  const copyButton = createElement("button", "rhyme-copy");
  copyButton.type = "button";
  copyButton.title = describeRhyme(rhyme);

  const sound = createElement("span", "rhyme-sound");
  const firstRhymingIndex = rhyme.readable_syllables.length - rhyme.depth;
  sound.append(
    ...rhyme.readable_syllables.map((syllable, syllableIndex) =>
      createElement("span", syllableIndex >= firstRhymingIndex ? "rhyme-syllable is-rhyming" : "rhyme-syllable", syllable),
    ),
  );

  const strength = createElement("span", "rhyme-strength");
  strength.style.setProperty("--strength", rhyme.sound);

  copyButton.append(createElement("span", "rhyme-word", rhyme.text), sound, strength);
  copyButton.addEventListener("click", () => copyRhyme(rhyme.text));
  copyButton.addEventListener("pointerenter", () => highlightHeardSyllables(rhyme.depth));
  copyButton.addEventListener("focus", () => highlightHeardSyllables(rhyme.depth));
  copyButton.addEventListener("pointerleave", () => highlightHeardSyllables(1));
  copyButton.addEventListener("blur", () => highlightHeardSyllables(1));

  item.append(copyButton);
  return item;
}

/**
 * Bulle de survol : registre, définition, variantes et détail du score.
 * @param {object} rhyme
 * @returns {string}
 */
function describeRhyme(rhyme) {
  const percent = (value) => `${Math.round(value * 100)} %`;
  const lines = [rhyme.register === "courant" ? rhyme.text : `${rhyme.text} (${rhyme.origin ?? rhyme.register})`];
  if (rhyme.definition) lines.push(rhyme.definition);
  if (rhyme.variants.length) lines.push(`Aussi : ${rhyme.variants.join(", ")}`);
  lines.push(`Son ${percent(rhyme.sound)}, usage rap ${percent(rhyme.usage)}, sens ${percent(rhyme.sense)}`);
  return lines.join("\n");
}

/**
 * @param {string} text
 * @returns {Promise<void>}
 */
async function copyRhyme(text) {
  try {
    await writeToClipboard(text);
  } catch {
    showToast("Copie impossible, sélectionne le mot à la main");
    return;
  }
  showCopyOverlay(text);
  rememberQuery(queryInput.value.trim());
}

// Démarrage

/**
 * @returns {Promise<void>}
 */
async function loadStatus() {
  try {
    const status = await (await fetch("/api/status")).json();
    state.isSemanticAvailable = status.semantic;
    topicInput.disabled = !status.semantic;
    topicSuggestionsList.hidden = !status.semantic;
    if (!status.semantic) topicInput.placeholder = "modèle de sens non installé";
    const meaning = status.semantic ? "sens actif" : "sens non installé";
    statusParagraph.textContent = `${status.entries.toLocaleString("fr-FR")} mots et expressions, ${meaning}`;
  } catch {
    statusParagraph.textContent = "Serveur injoignable";
  }
  renderSettings();
}

queryForm.addEventListener("submit", (event) => {
  event.preventDefault();
  clearTimeout(searchTimer);
  searchRhymes();
  rememberQuery(queryInput.value.trim());
});
queryInput.addEventListener("input", scheduleSearch);
topicInput.addEventListener("input", () => {
  renderTopicSuggestions();
  scheduleSearch();
});
topicInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    event.preventDefault();
    clearTimeout(searchTimer);
    searchRhymes();
  }
});
clearTopicButton.addEventListener("click", () => setTopic(""));
clearQueryButton.addEventListener("click", () => searchFor(""));

settingsForm.addEventListener("change", handleSettingsChange);
settingsForm.elements.themeStrength.addEventListener("input", (event) => {
  themeStrengthLabel.value = describeThemeStrength(Number(event.target.value));
});
settingsForm.addEventListener("click", (event) => {
  const stepButton = event.target.closest("[data-step]");
  if (stepButton) handleSyllableStep(stepButton);
});
document.getElementById("settings-reset").addEventListener("click", () => applySettings({ ...DEFAULT_SETTINGS }));

document.querySelectorAll(".sort-option").forEach((button) => {
  button.addEventListener("click", () => {
    state.sortKey = button.dataset.sort;
    document.querySelectorAll(".sort-option").forEach((option) => {
      option.setAttribute("aria-pressed", option === button);
    });
    if (state.response?.groups.length) renderResults();
  });
});

document.addEventListener("keydown", (event) => {
  const isTyping = event.target.matches("input, textarea");
  if (event.key === "/" && !isTyping) {
    event.preventDefault();
    queryInput.focus();
  } else if (event.key === "Escape" && event.target === queryInput) {
    searchFor("");
  }
});

settingsDetails.addEventListener("toggle", () => {
  workspace.classList.toggle("is-settings-closed", !settingsDetails.open);
});

settingsDetails.open = window.matchMedia("(min-width: 901px)").matches;
renderSettings();
renderRecent();
renderTopicSuggestions();
renderIntro();
loadStatus();
