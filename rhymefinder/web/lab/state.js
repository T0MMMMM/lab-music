// Constantes

export const BAR_COUNT = 4;
export const ROW_COUNT = 10;
export const ROOT_ROW = 2;
export const BEATS_PER_BAR = 4;
const UNDO_LIMIT = 60;
const SAVE_DELAY_MS = 200;
const STORAGE_KEYS = { project: "lab.project", ideas: "lab.ideas" };

// État

/** Travail en cours, sauvegardé dans le navigateur et dans les fichiers exportés. */
export const project = createDefaultProject();

/** Données lourdes ou passagères, gardées à part du projet. */
export const session = { beat: null, beatFile: null, peaks: [], takes: [], activeTake: null, openTake: null };

const undoStack = [];
const listeners = new Set();
let saveTimer = null;

function createDefaultProject() {
  return {
    tempo: 128,
    beatOffset: 0,
    loopStartBar: 0,
    isLoopOn: true,
    isMetronomeOn: false,
    beatVolume: 0.8,
    guideVolume: 0.6,
    takeVolume: 1,
    rootNote: 9,
    mode: "minor",
    suggestedKeys: [],
    voiceRange: 48,
    flowStyle: "bounce",
    density: 0.4,
    melodyShape: "any",
    noteCount: 4,
    captureMode: "clean",
    deviceId: "",
    voiceAdvance: null,
    isGuideHeardWhileRecording: false,
    activeTab: "flow",
    bars: Array.from({ length: BAR_COUNT }, createEmptyBar),
  };
}

function createEmptyBar() {
  return { stepCount: 16, cells: createCells(16), isLocked: false, lyrics: "", syllableAdjustment: 0 };
}

/**
 * @param {number} stepCount
 * @returns {{stress: number, row: number}[]} stress vaut 0 (vide), 1 (syllabe) ou 2 (appuyée)
 */
export function createCells(stepCount) {
  return Array.from({ length: stepCount }, () => ({ stress: 0, row: ROOT_ROW }));
}

// Durées

export const getBarDuration = () => (60 / project.tempo) * BEATS_PER_BAR;
export const getLoopDuration = () => getBarDuration() * BAR_COUNT;
export const getLoopStart = () => (session.beat ? project.beatOffset + project.loopStartBar * getBarDuration() : 0);
export const getTrackDuration = () => session.beat?.duration ?? getLoopDuration();

/**
 * @returns {number} dernière mesure où une boucle entière tient dans la prod
 */
export function getLastLoopBar() {
  if (!session.beat) return 0;
  const wholeBars = Math.floor((session.beat.duration - project.beatOffset) / getBarDuration() + 0.02);
  return Math.max(0, wholeBars - BAR_COUNT);
}

/**
 * @param {number} bar
 */
export function setLoopStartBar(bar) {
  project.loopStartBar = Math.max(0, Math.min(getLastLoopBar(), bar));
}

// Lecture des mesures

export const countSyllables = (bar) => bar.cells.filter((cell) => cell.stress).length;

/**
 * @param {{cells: object[], stepCount: number}} bar
 * @param {number} step
 * @returns {number} nombre de cases jusqu'à la syllabe suivante ou la fin de la mesure
 */
export function getStepsUntilNext(bar, step) {
  let length = 1;
  while (step + length < bar.stepCount && !bar.cells[step + length].stress) length++;
  return length;
}

// Changements

/**
 * @param {() => void} listener appelé après chaque changement du projet
 */
export function subscribe(listener) {
  listeners.add(listener);
}

/** Sauvegarde le projet et rafraîchit l'affichage. */
export function commit() {
  scheduleSave();
  listeners.forEach((listener) => listener());
}

export function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => localStorage.setItem(STORAGE_KEYS.project, JSON.stringify(project)), SAVE_DELAY_MS);
}

/** Mémorise les mesures avant une modification, pour pouvoir l'annuler. */
export function rememberBars() {
  undoStack.push(structuredClone(project.bars));
  if (undoStack.length > UNDO_LIMIT) undoStack.shift();
}

export const canUndo = () => undoStack.length > 0;

export function undo() {
  if (!canUndo()) return;
  project.bars = undoStack.pop();
  commit();
}

// Chargement

/**
 * Remplace le projet par des données venues du stockage ou d'un fichier ; ce qui est absent ou invalide garde sa valeur par défaut.
 * @param {object} data
 */
export function loadProject(data) {
  const defaults = createDefaultProject();
  for (const [key, fallback] of Object.entries(defaults)) {
    const isSameType = typeof data[key] === typeof fallback && Array.isArray(data[key]) === Array.isArray(fallback);
    project[key] = isSameType || key === "voiceAdvance" ? (data[key] ?? fallback) : fallback;
  }
  if (!(project.tempo >= 60 && project.tempo <= 200)) project.tempo = defaults.tempo;
  project.bars = defaults.bars.map((emptyBar, index) => normalizeBar(project.bars[index]) ?? emptyBar);
}

function normalizeBar(bar) {
  const isValid = [12, 16].includes(bar?.stepCount) && bar.cells?.length === bar.stepCount;
  if (!isValid) return null;
  return {
    stepCount: bar.stepCount,
    cells: bar.cells.map((cell) => ({
      stress: [0, 1, 2].includes(cell?.stress) ? cell.stress : 0,
      row: Number.isInteger(cell?.row) && cell.row >= 0 && cell.row < ROW_COUNT ? cell.row : ROOT_ROW,
    })),
    isLocked: Boolean(bar.isLocked),
    lyrics: String(bar.lyrics ?? ""),
    syllableAdjustment: Number(bar.syllableAdjustment) || 0,
  };
}

/**
 * @returns {boolean} vrai si un projet précédent a été retrouvé
 */
export function restoreProject() {
  const saved = localStorage.getItem(STORAGE_KEYS.project);
  if (saved) loadProject(JSON.parse(saved));
  return Boolean(saved);
}

// Idées

export const readIdeas = () => JSON.parse(localStorage.getItem(STORAGE_KEYS.ideas) ?? "[]");
export const writeIdeas = (ideas) => localStorage.setItem(STORAGE_KEYS.ideas, JSON.stringify(ideas));

export function saveIdea() {
  const { bars, tempo, rootNote, mode, voiceRange, loopStartBar } = project;
  const ideas = readIdeas();
  const firstLine = bars.find((bar) => bar.lyrics)?.lyrics;
  ideas.unshift({
    id: Date.now(),
    name: firstLine?.slice(0, 40) ?? `Idée ${ideas.length + 1}`,
    date: new Date().toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" }),
    data: { bars, tempo, rootNote, mode, voiceRange, loopStartBar },
  });
  writeIdeas(ideas);
}

/**
 * @param {{data: object}} idea
 */
export function openIdea(idea) {
  rememberBars();
  loadProject({ ...project, ...structuredClone(idea.data) });
  setLoopStartBar(project.loopStartBar);
  commit();
}
