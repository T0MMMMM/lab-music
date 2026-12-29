import { BAR_COUNT, BEATS_PER_BAR, commit, project, ROW_COUNT, session, setLoopStartBar } from "./state.js";
import { isSafeRow, NOTE_NAMES, rowToMidi } from "./scale.js";
import { getPosition, pause, play, transport } from "./player.js";
import { applyTakeToBars, getOctaveShift, prepareTake } from "./voice-analysis.js";
import { createElement, createIcon, createIconButton, getColor, prepareCanvas, showToast } from "./dom.js";
import { buildFileName, createWav, downloadFile } from "./files.js";
import { clearTakes, deleteTake, writeTake } from "./storage.js";

const LABEL_WIDTH = 36;
const takeList = document.getElementById("takes");
const takeMenu = document.getElementById("take-menu");
const deleteUnkeptButton = document.getElementById("delete-unkept-takes");

let menuTake = null;
let knownTakeIds = new Set();
let openTab = () => {};

/**
 * @param {(name: string) => void} callback ouvre un onglet du Lab
 */
export function setTabOpener(callback) {
  openTab = callback;
}

export function renderTakes() {
  const { takes } = session;
  takeList.replaceChildren(...takes.map(createTakeItem));
  if (!takes.length) takeList.append(createElement("li", { className: "empty-note" }, "Pas encore de prise. Teste ta voix, puis lance l'enregistrement."));
  deleteUnkeptButton.hidden = takes.every((take) => take.isKept);
  knownTakeIds = new Set(takes.map((take) => take.id));
  drawOpenTake();
}

function createTakeItem(take) {
  const isActive = session.activeTake === take;
  const isPlaying = isActive && transport.isPlaying;
  const isOpen = session.openTake === take;
  const { isSilent, notes } = prepareTake(take);

  const playButton = createElement("button", { className: "play-button", disabled: transport.isRecording, "aria-label": isPlaying ? "Mettre en pause" : `Écouter la prise ${take.number}`, onclick: () => (isPlaying ? pause() : playTake(take)) });
  playButton.append(createElement("span", { className: "play-glyph" }));

  const hint = isSilent ? "Rien entendu : vérifie ton micro" : `${notes.length} syllabes entendues, ${isOpen ? "cacher" : "voir"} les notes`;
  const name = createElement("button", { className: "take-name", "aria-expanded": isOpen, onclick: () => toggleNotes(take) }, `Prise ${take.number}`, createElement("span", { className: "take-hint" }, hint));

  const melodyButton = createElement("button", { className: "ghost-button", disabled: transport.isRecording || !notes.length, onclick: () => turnIntoMelody(take) }, createIcon("notes"), "En faire ma mélodie");
  const keepButton = createIconButton("star", take.isKept ? "Ne plus garder" : "Garder cette prise", () => toggleKept(take, keepButton));
  keepButton.setAttribute("aria-pressed", take.isKept);
  const moreButton = createIconButton("more", "Plus d'actions", () => (menuTake = take));
  moreButton.popoverTargetElement = takeMenu;
  moreButton.disabled = transport.isRecording;

  const item = createElement("li", { className: "take" }, createElement("div", { className: "take-row" }, playButton, name, melodyButton, keepButton, moreButton));
  item.classList.toggle("is-active", isActive);
  item.classList.toggle("is-playing", isPlaying);
  item.classList.toggle("is-new", !knownTakeIds.has(take.id));
  if (isOpen) item.append(createElement("canvas", { className: "take-notes", id: "take-notes", role: "img", "aria-label": "Notes chantées dans le temps" }));
  return item;
}

function playTake(take) {
  pause();
  if (session.activeTake !== take) transport.position = null;
  session.activeTake = take;
  project.tempo = take.tempo;
  setLoopStartBar(take.loopStartBar);
  commit();
  play();
}

function toggleNotes(take) {
  session.openTake = session.openTake === take ? null : take;
  renderTakes();
}

function toggleKept(take, button) {
  take.isKept = !take.isKept;
  button.setAttribute("aria-pressed", take.isKept);
  deleteUnkeptButton.hidden = session.takes.every((other) => other.isKept);
  writeTake(take);
}

function turnIntoMelody(take) {
  pause();
  session.activeTake = null;
  applyTakeToBars(take);
  commit();
  openTab("melody");
  showToast("Ton yaourt est dans la grille. Écoute et corrige les notes qui sonnent faux.");
}

/**
 * @param {object[]} removedTakes
 */
function removeTakes(removedTakes) {
  if (removedTakes.includes(session.activeTake)) {
    pause();
    session.activeTake = null;
  }
  if (removedTakes.includes(session.openTake)) session.openTake = null;
  session.takes = session.takes.filter((take) => !removedTakes.includes(take));
  removedTakes.forEach((take) => deleteTake(take.id));
  commit();
}

/**
 * Remplace toutes les prises par celles d'un projet importé.
 * @param {object[]} takes
 * @returns {Promise<void>}
 */
export async function replaceTakes(takes) {
  Object.assign(session, { takes, activeTake: null, openTake: null });
  await clearTakes();
  await Promise.all(takes.map(writeTake));
}

// Notes d'une prise

/** Dessine la voix sur la grille des notes, avec la tête de lecture si la prise joue. */
export function drawOpenTake() {
  const canvas = document.getElementById("take-notes");
  if (!canvas?.clientWidth) return;
  const { frames, notes } = prepareTake(session.openTake);
  const { context, width, height } = prepareCanvas(canvas);
  const octaveShift = getOctaveShift(notes);
  const takeDuration = (60 / session.openTake.tempo) * BEATS_PER_BAR * BAR_COUNT;
  const lowest = rowToMidi(0) - 1.5;
  const highest = rowToMidi(ROW_COUNT - 1) + 1.5;
  const getX = (time) => LABEL_WIDTH + (time / takeDuration) * (width - LABEL_WIDTH);
  const getY = (midi) => height - ((midi - lowest) / (highest - lowest)) * height;

  context.font = "12px Inter, system-ui, sans-serif";
  context.textBaseline = "middle";
  for (let row = 0; row < ROW_COUNT; row++) {
    const y = getY(rowToMidi(row));
    context.fillStyle = getColor(isSafeRow(row) ? "driftwood" : "grid-safe");
    context.fillRect(LABEL_WIDTH, y, width, 1);
    context.fillStyle = getColor("cream-muted");
    if (isSafeRow(row)) context.fillText(NOTE_NAMES[rowToMidi(row) % 12], 0, y);
  }
  context.fillStyle = getColor("driftwood");
  for (let bar = 0; bar < BAR_COUNT; bar++) context.fillRect(getX((bar * takeDuration) / BAR_COUNT), 0, 1, height);
  context.globalAlpha = 0.3;
  context.fillStyle = getColor("cream");
  notes.forEach((note) => context.fillRect(getX(note.time), getY(note.midi + octaveShift) - 6, getX(note.duration) - LABEL_WIDTH, 12));
  context.globalAlpha = 1;
  context.fillStyle = getColor("ember");
  frames.filter((frame) => frame.midi !== null).forEach((frame) => context.fillRect(getX(frame.time), getY(frame.midi + octaveShift) - 1, 2, 2.5));
  if (session.activeTake !== session.openTake) return;
  const loopStart = project.beatOffset + session.openTake.loopStartBar * (takeDuration / BAR_COUNT);
  context.fillStyle = getColor("cream");
  context.fillRect(getX(getPosition() - (session.beat ? loopStart : 0)), 0, 2, height);
}

// Actions

document.getElementById("export-take").addEventListener("click", () => {
  takeMenu.hidePopover();
  const { samples } = prepareTake(menuTake);
  downloadFile(createWav(samples, menuTake.sampleRate), buildFileName(` - prise ${menuTake.number} - mesure ${menuTake.loopStartBar + 1}.wav`));
});

document.getElementById("delete-take").addEventListener("click", () => {
  takeMenu.hidePopover();
  if (confirm(`Supprimer la prise ${menuTake.number} ? Elle sera perdue.`)) removeTakes([menuTake]);
});

deleteUnkeptButton.addEventListener("click", () => {
  const unkeptTakes = session.takes.filter((take) => !take.isKept);
  if (confirm(`Supprimer les prises sans étoile (${unkeptTakes.length}) ? Elles seront perdues.`)) removeTakes(unkeptTakes);
});
