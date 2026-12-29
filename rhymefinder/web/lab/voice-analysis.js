import { BAR_COUNT, BEATS_PER_BAR, createCells, project, rememberBars, ROW_COUNT } from "./state.js";
import { rowToMidi } from "./scale.js";

// Constantes

const ANALYSIS_SAMPLE_RATE = 12000;
const WINDOW_SIZE = 512;
const FRAME_SECONDS = 0.01;
const LOWEST_PITCH = 70;
const HIGHEST_PITCH = 700;
const PITCH_TOLERANCE = 0.2;
const MIN_FRAMES_BETWEEN_SYLLABLES = 8;
const FADE_SECONDS = 0.005;
const TARGET_PEAK = 0.85;
const MAX_GAIN = 30;
export const SILENCE_PEAK = 0.004;

const preparedTakes = new WeakMap();

const getMedian = (values) => values.toSorted((first, second) => first - second)[values.length >> 1];
const getPeak = (samples) => samples.reduce((peak, sample) => Math.max(peak, Math.abs(sample)), 0);

// Préparation d'une prise

/**
 * Prise recalée, remontée à un volume audible et analysée ; recalculée seulement si l'avance change.
 * @param {object} take
 * @returns {{samples: Float32Array, isSilent: boolean, frames: object[], notes: object[]}}
 */
export function prepareTake(take) {
  const known = preparedTakes.get(take);
  if (known?.voiceAdvance === take.voiceAdvance) return known;
  const start = Math.round(take.voiceAdvance * take.sampleRate);
  const samples = new Float32Array(Math.round((60 / take.tempo) * BEATS_PER_BAR * BAR_COUNT * take.sampleRate));
  samples.set(take.samples.subarray(start, start + samples.length));
  const peak = getPeak(samples);
  const gain = peak ? Math.min(MAX_GAIN, TARGET_PEAK / peak) : 1;
  const fadeLength = FADE_SECONDS * take.sampleRate;
  samples.forEach((sample, index) => {
    const distanceToEdge = Math.min(index, samples.length - 1 - index);
    samples[index] = sample * gain * Math.min(1, distanceToEdge / fadeLength);
  });
  const prepared = { voiceAdvance: take.voiceAdvance, samples, isSilent: peak < SILENCE_PEAK, ...analyzeVoice(samples, take.sampleRate) };
  preparedTakes.set(take, prepared);
  return prepared;
}

// Hauteur et syllabes

function reduceSampleRate(samples, factor) {
  return Float32Array.from({ length: Math.floor(samples.length / factor) }, (_, index) => {
    let total = 0;
    for (let offset = 0; offset < factor; offset++) total += samples[index * factor + offset];
    return total / factor;
  });
}

/**
 * Hauteur d'une fenêtre de son, avec l'algorithme YIN.
 * @param {Float32Array} samples
 * @param {number} start
 * @param {number} sampleRate
 * @param {Float32Array} differences tampon réutilisé d'une fenêtre à l'autre
 * @returns {number|null} note MIDI, ou null si aucune note n'est claire
 */
function detectPitch(samples, start, sampleRate, differences) {
  const longestPeriod = differences.length - 1;
  let runningTotal = 0;
  differences[0] = 1;
  for (let period = 1; period <= longestPeriod; period++) {
    let difference = 0;
    for (let index = start; index < start + WINDOW_SIZE; index++) difference += (samples[index] - samples[index + period]) ** 2;
    runningTotal += difference;
    differences[period] = runningTotal ? (difference * period) / runningTotal : 1;
  }
  let period = Math.floor(sampleRate / HIGHEST_PITCH);
  while (period < longestPeriod && differences[period] >= PITCH_TOLERANCE) period++;
  while (period + 1 < longestPeriod && differences[period + 1] < differences[period]) period++;
  if (period >= longestPeriod) return null;
  const [before, center, after] = differences.subarray(period - 1, period + 2);
  const curvature = before - 2 * center + after;
  const exactPeriod = period + (curvature ? (before - after) / (2 * curvature) : 0);
  return 69 + 12 * Math.log2(sampleRate / exactPeriod / 440);
}

function isSyllableStart(frames, index, gate) {
  const frame = frames[index];
  if (frame.level <= gate) return false;
  const recentLevels = frames.slice(Math.max(0, index - 6), index).map((recent) => recent.level);
  const isRising = !recentLevels.length || frame.level > Math.min(...recentLevels) * 1.7;
  const before = frames[index - 3]?.midi ?? null;
  const after = frames[index + 3]?.midi ?? null;
  const isNewNote = before !== null && after !== null && frame.midi !== null && Math.abs(after - before) > 0.8 && Math.abs(after - frame.midi) < 0.5;
  return isRising || isNewNote;
}

/**
 * @param {Float32Array} samples
 * @param {number} originalSampleRate
 * @returns {{frames: {time: number, level: number, midi: number|null}[], notes: {time: number, duration: number, midi: number, level: number}[]}}
 */
export function analyzeVoice(samples, originalSampleRate) {
  const factor = Math.max(1, Math.round(originalSampleRate / ANALYSIS_SAMPLE_RATE));
  const sampleRate = originalSampleRate / factor;
  const reduced = reduceSampleRate(samples, factor);
  const hopSize = Math.round(sampleRate * FRAME_SECONDS);
  const differences = new Float32Array(Math.floor(sampleRate / LOWEST_PITCH) + 1);
  const frameCount = Math.floor((reduced.length - WINDOW_SIZE - differences.length) / hopSize);
  const levels = Array.from({ length: frameCount }, (_, index) => {
    const slice = reduced.subarray(index * hopSize, (index + 2) * hopSize);
    return Math.sqrt(slice.reduce((total, sample) => total + sample * sample, 0) / slice.length);
  });
  const sortedLevels = levels.toSorted((first, second) => first - second);
  const noiseLevel = sortedLevels[Math.floor(frameCount * 0.1)];
  const gate = Math.max(0.004, sortedLevels[Math.floor(frameCount * 0.95)] * 0.12, noiseLevel * 2);
  const frames = levels.map((level, index) => ({
    time: (index * hopSize) / sampleRate,
    level,
    midi: level > gate ? detectPitch(reduced, index * hopSize, sampleRate, differences) : null,
  }));

  const starts = [];
  frames.forEach((_, index) => {
    const isFarEnough = !starts.length || index - starts.at(-1) >= MIN_FRAMES_BETWEEN_SYLLABLES;
    if (isFarEnough && isSyllableStart(frames, index, gate)) starts.push(index);
  });
  const notes = starts.flatMap((start, index) => {
    const limit = starts[index + 1] ?? frames.length;
    let end = start;
    while (end < limit && frames[end].level > gate) end++;
    const syllable = frames.slice(start, end);
    const pitches = syllable.map((frame) => frame.midi).filter((midi) => midi !== null);
    if (syllable.length < 4 || pitches.length < 3) return [];
    return [{ time: frames[start].time, duration: syllable.length * FRAME_SECONDS, midi: getMedian(pitches), level: Math.max(...syllable.map((frame) => frame.level)) }];
  });
  return { frames, notes };
}

// Conversion en mélodie

/**
 * @param {{midi: number}[]} notes
 * @returns {number} demi-tons à ajouter pour ramener la voix dans les octaves de la grille
 */
export function getOctaveShift(notes) {
  if (!notes.length) return 0;
  const gridCenter = (rowToMidi(0) + rowToMidi(ROW_COUNT - 1)) / 2;
  return 12 * Math.round((gridCenter - getMedian(notes.map((note) => note.midi))) / 12);
}

function findClosestRow(midi) {
  const rows = Array.from({ length: ROW_COUNT }, (_, row) => row);
  return rows.reduce((closest, row) => (Math.abs(rowToMidi(row) - midi) < Math.abs(rowToMidi(closest) - midi) ? row : closest));
}

/**
 * Remplace le flow et la mélodie par ceux chantés dans une prise.
 * @param {object} take
 * @returns {boolean} faux si aucune note claire n'a été entendue
 */
export function applyTakeToBars(take) {
  const { notes } = prepareTake(take);
  if (!notes.length) return false;
  rememberBars();
  const barDuration = (60 / take.tempo) * BEATS_PER_BAR;
  const octaveShift = getOctaveShift(notes);
  const stressedLevel = getMedian(notes.map((note) => note.level)) * 1.3;
  project.bars.forEach((bar, barIndex) => {
    const barNotes = notes
      .map((note) => ({ ...note, progress: note.time / barDuration - barIndex }))
      .filter((note) => note.progress >= -1 / 32 && note.progress < 1 - 1 / 32);
    const measureGap = (stepCount) => barNotes.reduce((total, { progress }) => total + Math.abs(progress - Math.round(progress * stepCount) / stepCount), 0);
    bar.stepCount = barNotes.length > 2 && measureGap(12) < measureGap(16) * 0.6 ? 12 : 16;
    bar.cells = createCells(bar.stepCount);
    barNotes.forEach((note) => {
      bar.cells[Math.max(0, Math.round(note.progress * bar.stepCount)) % bar.stepCount] = {
        stress: note.level > stressedLevel ? 2 : 1,
        row: findClosestRow(note.midi + octaveShift),
      };
    });
  });
  return true;
}
