import { createCells, project, rememberBars, ROOT_ROW, ROW_COUNT } from "./state.js";
import { isRootRow, isSafeRow } from "./scale.js";

// Constantes

/** weights : chance de placer une syllabe sur chaque case ; endings : cases possibles pour la rime. */
export const FLOW_STYLES = {
  calm: { label: "Calme", example: "peu de mots, beaucoup d'air", syllables: [4, 7], weights: [5, 0.3, 1.5, 0.8, 5, 0.3, 2.5, 0.6, 5, 0.3, 2.5, 0.6, 4, 0.3, 2, 0.3], endings: [12, 12, 8] },
  bounce: { label: "Rebondi", example: "ça saute entre les temps", syllables: [6, 10], weights: [4, 0.4, 1.5, 5, 1, 0.8, 5, 1, 2, 1.2, 4, 3, 2, 1, 4, 1], endings: [12, 12, 14, 11] },
  triplet: { label: "Triplet", example: "trois syllabes par temps", syllables: [6, 10], weights: [5, 3, 3, 5, 3, 3, 5, 3, 3, 4, 2, 2], endings: [9, 9, 9, 11] },
  fast: { label: "Rapide", example: "ça mitraille presque sans pause", syllables: [9, 13], weights: [4, 3, 4, 3, 4, 3, 4, 3, 4, 3, 4, 3, 4, 2, 2, 1], endings: [12, 14] },
};
/** Hauteur visée entre 0 et 1 selon la position dans la mesure. */
const MELODY_SHAPES = {
  flat: () => 0.35,
  down: (progress) => 1 - progress,
  up: (progress) => progress,
  arch: (progress) => Math.sin(Math.PI * progress),
  wave: (progress) => 0.5 + 0.5 * Math.sin(4 * Math.PI * progress),
};
const BAR_FORMS = ["AABA", "ABAB", "AAAB"];
const JITTER_SLOTS = 8;

let barForm = BAR_FORMS[0];

const pickRandom = (list) => list[Math.floor(Math.random() * list.length)];

// Flow

function generateBar() {
  const { weights, syllables, endings } = FLOW_STYLES[project.flowStyle];
  const ending = pickRandom(endings);
  const [fewest, most] = syllables;
  const syllableCount = Math.round(fewest + project.density * (most - fewest) + Math.random() - 0.5);
  const cells = createCells(weights.length);
  weights
    .slice(0, ending)
    .map((weight, step) => ({ step, rank: Math.random() ** (1 / weight) }))
    .sort((first, second) => second.rank - first.rank)
    .slice(0, Math.max(2, syllableCount - 1))
    .forEach(({ step }) => (cells[step].stress = 1));
  cells[ending].stress = 2;
  return cells;
}

/**
 * Déplace une seule syllabe, pour qu'une répétition ne soit pas un copier-coller.
 * @param {object[]} cells
 * @returns {object[]}
 */
function varyCells(cells) {
  const varied = structuredClone(cells);
  const beforeEnding = varied.slice(0, varied.findLastIndex((cell) => cell.stress));
  const filledCells = beforeEnding.filter((cell) => cell.stress);
  const emptyCells = beforeEnding.filter((cell) => !cell.stress);
  if (filledCells.length > 2 && emptyCells.length) {
    pickRandom(filledCells).stress = 0;
    pickRandom(emptyCells).stress = 1;
  }
  return varied;
}

/** Nouveau rythme sur les mesures libres ; les mesures gardées servent de modèle à celles qui les répètent. */
export function generateFlow() {
  rememberBars();
  barForm = pickRandom(BAR_FORMS);
  const stepCount = FLOW_STYLES[project.flowStyle].weights.length;
  const patterns = {};
  project.bars.forEach((bar, index) => {
    if (bar.isLocked && bar.stepCount === stepCount) patterns[barForm[index]] ??= bar.cells;
  });
  project.bars.forEach((bar, index) => {
    if (bar.isLocked) return;
    const known = patterns[barForm[index]];
    if (!known) bar.cells = generateBar();
    else bar.cells = Math.random() < 0.5 ? varyCells(known) : structuredClone(known);
    bar.stepCount = stepCount;
    patterns[barForm[index]] ??= bar.cells;
  });
  placeMelody();
}

// Mélodie

export function generateMelody() {
  rememberBars();
  placeMelody();
}

function pickNotes() {
  const safeRows = Array.from({ length: ROW_COUNT }, (_, row) => row).filter(isSafeRow);
  const candidates = safeRows
    .map((_, start) => safeRows.slice(start, start + project.noteCount))
    .filter((rows) => rows.length === project.noteCount && rows.some(isRootRow));
  return pickRandom(candidates);
}

function placeMelody() {
  const rows = pickNotes();
  const motifs = {};
  project.bars.forEach((bar, index) => {
    if (bar.isLocked) return;
    motifs[barForm[index]] ??= createMotif();
    const { shape, jitter } = motifs[barForm[index]];
    bar.cells.forEach((cell, step) => {
      const progress = step / bar.stepCount;
      const height = Math.round(shape(progress) * (rows.length - 1) + jitter[Math.floor(progress * JITTER_SLOTS)]);
      cell.row = rows[Math.max(0, Math.min(rows.length - 1, height))];
    });
  });
  endBarOn(1, rows.filter((row) => !isRootRow(row)));
  endBarOn(3, rows.filter(isRootRow));
}

function createMotif() {
  const shapeName = project.melodyShape === "any" ? pickRandom(Object.keys(MELODY_SHAPES)) : project.melodyShape;
  return { shape: MELODY_SHAPES[shapeName], jitter: Array.from({ length: JITTER_SLOTS }, () => (Math.random() - 0.5) * 1.5) };
}

/**
 * Finit une mesure sur la note autorisée la plus proche : la 2 reste en suspens, la 4 se pose.
 * @param {number} barIndex
 * @param {number[]} allowedRows
 */
function endBarOn(barIndex, allowedRows) {
  const bar = project.bars[barIndex];
  const lastCell = bar.cells.findLast((cell) => cell.stress);
  if (bar.isLocked || !lastCell) return;
  lastCell.row = allowedRows.reduce((closest, row) => (Math.abs(row - lastCell.row) < Math.abs(closest - lastCell.row) ? row : closest), allowedRows[0] ?? ROOT_ROW);
}
