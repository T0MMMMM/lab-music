import { project, ROOT_ROW } from "./state.js";

export const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
export const FRENCH_NOTE_NAMES = ["do", "do#", "ré", "ré#", "mi", "fa", "fa#", "sol", "sol#", "la", "la#", "si"];
export const MODE_NAMES = { minor: "mineur", major: "majeur" };
const SCALE_STEPS = { minor: [0, 2, 3, 5, 7, 8, 10], major: [0, 2, 4, 5, 7, 9, 11] };
const SAFE_DEGREES = { minor: [0, 2, 3, 4, 6], major: [0, 1, 2, 4, 5] };

export const getDegree = (row) => (row - ROOT_ROW + 7) % 7;
export const isSafeRow = (row) => SAFE_DEGREES[project.mode].includes(getDegree(row));
export const isRootRow = (row) => getDegree(row) === 0;

/**
 * Hauteur d'une ligne de la grille ; la grille stocke des degrés, donc changer de tonalité garde la mélodie.
 * @param {number} row
 * @returns {number} note MIDI
 */
export function rowToMidi(row) {
  const lowestRoot = project.voiceRange + ((project.rootNote - (project.voiceRange % 12) + 12) % 12);
  return lowestRoot + 12 * Math.floor((row - ROOT_ROW) / 7) + SCALE_STEPS[project.mode][getDegree(row)];
}

export const midiToFrequency = (midi) => 440 * 2 ** ((midi - 69) / 12);
export const formatKey = ({ rootNote, mode }) => `${NOTE_NAMES[rootNote]} ${MODE_NAMES[mode]}`;
