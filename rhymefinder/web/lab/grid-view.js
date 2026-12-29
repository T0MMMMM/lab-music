import { BEATS_PER_BAR, commit, countSyllables, project, rememberBars, ROW_COUNT } from "./state.js";
import { FRENCH_NOTE_NAMES, isRootRow, isSafeRow, NOTE_NAMES, rowToMidi } from "./scale.js";
import { previewRow } from "./player.js";
import { createElement, createIconButton, createLockIcon } from "./dom.js";

const STRESS_NAMES = ["vide", "syllabe", "syllabe appuyée"];
const flowGrid = document.getElementById("flow-grid");
const melodyGrid = document.getElementById("melody-grid");

/**
 * @param {{stress: number}} cell
 * @returns {string} classes d'une case remplie, vide sinon
 */
const getStressClasses = ({ stress }) => (stress ? ` is-syllable${stress === 2 ? " is-stressed" : ""}` : "");

/**
 * @param {{cells: object[], stepCount: number}} bar
 * @param {number} step
 * @returns {string}
 */
export function getStepClasses(bar, step) {
  const isBeat = step % (bar.stepCount / BEATS_PER_BAR) === 0;
  return `step${isBeat ? " is-beat" : ""}${getStressClasses(bar.cells[step])}`;
}

function createLockButton(bar, barIndex) {
  const button = createIconButton(createLockIcon(), `Garder la mesure ${barIndex + 1}`, () => {
    bar.isLocked = !bar.isLocked;
    document.querySelectorAll(`[data-lock="${barIndex}"]`).forEach((lock) => lock.setAttribute("aria-pressed", bar.isLocked));
    commit();
  });
  button.setAttribute("aria-pressed", bar.isLocked);
  button.dataset.focusKey = `lock-${barIndex}`;
  button.dataset.lock = barIndex;
  return button;
}

// Flow

export function renderFlow() {
  flowGrid.replaceChildren(
    ...project.bars.map((bar, barIndex) => {
      const steps = createElement("div", { className: "step-list", style: `--step-count: ${bar.stepCount}` });
      steps.append(...bar.cells.map((_, step) => createFlowStep(bar, barIndex, step)));
      const name = createElement("span", { className: "bar-name" }, `Mesure ${barIndex + 1}`, createElement("span", { className: "small-label" }, `${countSyllables(bar)} syllabes`));
      return createElement("div", { className: "flow-bar" }, name, steps, createLockButton(bar, barIndex));
    }),
  );
}

function createFlowStep(bar, barIndex, step) {
  const cell = bar.cells[step];
  const stepsPerBeat = bar.stepCount / BEATS_PER_BAR;
  return createElement(
    "button",
    {
      className: getStepClasses(bar, step),
      style: `--index: ${barIndex * bar.stepCount + step}`,
      "data-step": `${barIndex}-${step}`,
      "data-focus-key": `flow-${barIndex}-${step}`,
      "aria-label": `Mesure ${barIndex + 1}, case ${step + 1} : ${STRESS_NAMES[cell.stress]}`,
      onclick: () => {
        rememberBars();
        cell.stress = (cell.stress + 1) % STRESS_NAMES.length;
        commit();
      },
    },
    step % stepsPerBeat ? "" : String(step / stepsPerBeat + 1),
  );
}

/** Fait apparaître les syllabes en cascade, seulement après une génération. */
export function animateFreshFlow() {
  flowGrid.classList.add("is-fresh");
  setTimeout(() => flowGrid.classList.remove("is-fresh"), 550);
}

// Mélodie

export function renderMelody() {
  const headers = project.bars.map((bar, barIndex) => createElement("div", { className: "melody-bar-header" }, `Mesure ${barIndex + 1}`, createLockButton(bar, barIndex)));
  const rows = Array.from({ length: ROW_COUNT }, (_, index) => ROW_COUNT - 1 - index);
  melodyGrid.replaceChildren(createElement("span"), ...headers, ...rows.flatMap(createNoteRow));
}

function createNoteRow(row) {
  const note = rowToMidi(row) % 12;
  const name = createElement("span", { className: `note-name${isRootRow(row) ? " is-root" : ""}`, title: FRENCH_NOTE_NAMES[note] }, NOTE_NAMES[note]);
  const bars = project.bars.map((bar, barIndex) =>
    createElement("div", { className: "note-row", style: `--step-count: ${bar.stepCount}` }, ...bar.cells.map((cell, step) => createNoteCell(cell, barIndex, step, row))),
  );
  return [name, ...bars];
}

function createNoteCell(cell, barIndex, step, row) {
  const isFilled = cell.stress > 0 && cell.row === row;
  const button = createElement("button", {
    className: `note-cell${isSafeRow(row) ? " is-safe" : ""}${isFilled ? getStressClasses(cell) : ""}`,
    tabIndex: isFilled ? 0 : -1,
    "data-focus-key": `note-${barIndex}-${step}-${row}`,
    "aria-label": `${NOTE_NAMES[rowToMidi(row) % 12]}, mesure ${barIndex + 1}, case ${step + 1}`,
    onclick: () => {
      rememberBars();
      if (isFilled) cell.stress = 0;
      else moveNote(cell, row);
      commit();
    },
    onkeydown: (event) => {
      const nextRow = row + ({ ArrowUp: 1, ArrowDown: -1 }[event.key] ?? 0);
      if (!isFilled || nextRow === row || nextRow < 0 || nextRow >= ROW_COUNT) return;
      event.preventDefault();
      rememberBars();
      moveNote(cell, nextRow);
      commit();
      melodyGrid.querySelector(`[data-focus-key="note-${barIndex}-${step}-${nextRow}"]`).focus();
    },
  });
  if (isFilled) button.dataset.step = `${barIndex}-${step}`;
  return button;
}

function moveNote(cell, row) {
  cell.stress ||= 1;
  cell.row = row;
  previewRow(row);
}
