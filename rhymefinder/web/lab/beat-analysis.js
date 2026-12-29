import { BEATS_PER_BAR, project, session } from "./state.js";

// Constantes

const ONSET_SAMPLE_RATE = 8000;
const ONSET_STEP_SECONDS = 0.005;
const KEY_SAMPLE_RATE = 11025;
const KEY_WINDOW_SIZE = 8192;
const KEY_WINDOW_COUNT = 220;
const PEAK_COUNT = 1000;
/** Profils de Krumhansl : importance de chaque note dans une tonalité. */
const KEY_PROFILES = {
  major: [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88],
  minor: [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17],
};

const sum = (values) => values.reduce((total, value) => total + value, 0);

/**
 * @param {AudioBuffer} beat
 * @returns {number[]} volume maximal de chaque tranche, pour dessiner la forme du son
 */
export function measurePeaks(beat) {
  const samples = beat.getChannelData(0);
  const sliceSize = Math.floor(samples.length / PEAK_COUNT);
  return Array.from({ length: PEAK_COUNT }, (_, slice) => {
    let peak = 0;
    for (let index = slice * sliceSize; index < (slice + 1) * sliceSize; index += 8) peak = Math.max(peak, Math.abs(samples[index]));
    return peak;
  });
}

/**
 * @param {number} sampleRate
 * @returns {Promise<Float32Array>} prod en mono, rééchantillonnée
 */
async function renderMono(sampleRate) {
  const offline = new OfflineAudioContext(1, Math.ceil(session.beat.duration * sampleRate), sampleRate);
  const source = new AudioBufferSourceNode(offline, { buffer: session.beat });
  source.connect(offline.destination);
  source.start();
  return (await offline.startRendering()).getChannelData(0);
}

// Tempo

async function detectOnsets() {
  const samples = await renderMono(ONSET_SAMPLE_RATE);
  const stepSize = ONSET_SAMPLE_RATE * ONSET_STEP_SECONDS;
  const loudness = Array.from({ length: Math.floor(samples.length / stepSize) }, (_, step) => {
    const slice = samples.subarray(step * stepSize, (step + 1) * stepSize);
    return Math.log(1e-4 + slice.reduce((total, sample) => total + sample * sample, 0) / stepSize);
  });
  return loudness.map((level, step) => (step > 1 ? Math.max(0, level - loudness[step - 2]) : 0));
}

/** Cale la première mesure sur le premier temps audible de la prod. */
export async function alignBeat() {
  const onsets = await detectOnsets();
  const beatDuration = 60 / project.tempo;
  const stepsPerBeat = beatDuration / ONSET_STEP_SECONDS;
  let bestPhase = 0;
  let bestScore = -1;
  for (let phase = 0; phase < stepsPerBeat; phase++) {
    let score = 0;
    for (let step = phase; step < onsets.length; step += stepsPerBeat) score += onsets[Math.round(step)] ?? 0;
    if (score > bestScore) [bestScore, bestPhase] = [score, phase];
  }
  const audibleLevel = Math.max(...session.peaks) * 0.1;
  const firstSound = (session.peaks.findIndex((peak) => peak > audibleLevel) / PEAK_COUNT) * session.beat.duration;
  const phaseSeconds = bestPhase * ONSET_STEP_SECONDS;
  project.beatOffset = phaseSeconds + Math.max(0, Math.round((firstSound - phaseSeconds) / beatDuration)) * beatDuration;
}

/**
 * @param {number} beats décalage de la première mesure, en temps
 * @param {number} seconds
 */
export function shiftBeat(beats, seconds) {
  const barDuration = (60 / project.tempo) * BEATS_PER_BAR;
  const shifted = project.beatOffset + (beats * 60) / project.tempo + seconds;
  project.beatOffset = ((shifted % barDuration) + barDuration) % barDuration;
}

/**
 * Cherche le tempo dont les battements collent le mieux aux attaques du son.
 * @returns {Promise<number>}
 */
export async function guessTempo() {
  const onsets = await detectOnsets();
  const measureFit = (tempo) =>
    sum(
      [[1, 1], [2, 0.6], [4, 0.4]].map(([division, weight]) => {
        const angle = 2 * Math.PI * (tempo / 60) * division * ONSET_STEP_SECONDS;
        let real = 0;
        let imaginary = 0;
        onsets.forEach((onset, step) => {
          real += onset * Math.cos(angle * step);
          imaginary += onset * Math.sin(angle * step);
        });
        return weight * Math.hypot(real, imaginary);
      }),
    );
  const candidates = Array.from({ length: 180 }, (_, index) => 80 + index / 2).map((tempo) => ({ tempo, fit: measureFit(tempo) }));
  return candidates.reduce((best, candidate) => (candidate.fit > best.fit ? candidate : best)).tempo;
}

// Tonalité

/**
 * Transformée de Fourier rapide, calculée sur place.
 * @param {Float64Array} real
 * @param {Float64Array} imaginary
 */
function transformFourier(real, imaginary) {
  const size = real.length;
  for (let index = 1, mirror = 0; index < size; index++) {
    let bit = size >> 1;
    for (; mirror & bit; bit >>= 1) mirror ^= bit;
    mirror ^= bit;
    if (index < mirror) [real[index], real[mirror]] = [real[mirror], real[index]];
  }
  for (let length = 2; length <= size; length *= 2) {
    for (let offset = 0; offset < length / 2; offset++) {
      const angle = (-2 * Math.PI * offset) / length;
      const cosine = Math.cos(angle);
      const sine = Math.sin(angle);
      for (let low = offset; low < size; low += length) {
        const high = low + length / 2;
        const rotatedReal = real[high] * cosine - imaginary[high] * sine;
        const rotatedImaginary = real[high] * sine + imaginary[high] * cosine;
        real[high] = real[low] - rotatedReal;
        imaginary[high] = imaginary[low] - rotatedImaginary;
        real[low] += rotatedReal;
        imaginary[low] += rotatedImaginary;
      }
    }
  }
}

/**
 * @returns {Promise<number[]>} présence de chacune des 12 notes dans la prod
 */
async function measureNotes() {
  const samples = await renderMono(KEY_SAMPLE_RATE);
  const presence = new Array(12).fill(0);
  const hopSize = Math.max(KEY_WINDOW_SIZE / 2, Math.floor(samples.length / KEY_WINDOW_COUNT));
  const firstBin = Math.ceil((60 * KEY_WINDOW_SIZE) / KEY_SAMPLE_RATE);
  const lastBin = Math.floor((1800 * KEY_WINDOW_SIZE) / KEY_SAMPLE_RATE);
  for (let start = 0; start + KEY_WINDOW_SIZE <= samples.length; start += hopSize) {
    const real = Float64Array.from({ length: KEY_WINDOW_SIZE }, (_, index) => samples[start + index] * (0.5 - 0.5 * Math.cos((2 * Math.PI * index) / KEY_WINDOW_SIZE)));
    const imaginary = new Float64Array(KEY_WINDOW_SIZE);
    transformFourier(real, imaginary);
    const strengths = Array.from({ length: lastBin + 2 }, (_, bin) => Math.hypot(real[bin], imaginary[bin]));
    const windowNotes = new Array(12).fill(0);
    for (let bin = firstBin; bin <= lastBin; bin++) {
      const isPeak = strengths[bin] >= strengths[bin - 1] && strengths[bin] >= strengths[bin + 1];
      if (!isPeak) continue;
      const midi = Math.round(69 + 12 * Math.log2((bin * KEY_SAMPLE_RATE) / KEY_WINDOW_SIZE / 440));
      windowNotes[midi % 12] += Math.sqrt(strengths[bin]);
    }
    const total = sum(windowNotes) || 1;
    windowNotes.forEach((strength, note) => (presence[note] += strength / total));
  }
  return presence;
}

function correlate(first, second) {
  const firstMean = sum(first) / first.length;
  const secondMean = sum(second) / second.length;
  const firstGaps = first.map((value) => value - firstMean);
  const secondGaps = second.map((value) => value - secondMean);
  return sum(firstGaps.map((gap, index) => gap * secondGaps[index])) / (Math.hypot(...firstGaps) * Math.hypot(...secondGaps) || 1);
}

/**
 * @returns {Promise<{rootNote: number, mode: string}[]>} les trois tonalités les plus probables, la meilleure en premier
 */
export async function guessKeys() {
  const presence = await measureNotes();
  return Object.entries(KEY_PROFILES)
    .flatMap(([mode, profile]) =>
      presence.map((_, rootNote) => ({ rootNote, mode, fit: correlate(profile.map((_, note) => presence[(note + rootNote) % 12]), profile) })),
    )
    .sort((first, second) => second.fit - first.fit)
    .slice(0, 3)
    .map(({ rootNote, mode }) => ({ rootNote, mode }));
}
