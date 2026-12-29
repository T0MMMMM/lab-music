import { BAR_COUNT, BEATS_PER_BAR, getBarDuration, getLoopDuration, getLoopStart, getStepsUntilNext, getTrackDuration, project, ROOT_ROW, session } from "./state.js";
import { midiToFrequency, rowToMidi } from "./scale.js";
import { prepareTake } from "./voice-analysis.js";

// Constantes

/** Plus petit découpage commun aux doubles-croches (16) et aux triolets (12). */
const SLOTS_PER_BAR = 48;
const SCHEDULE_AHEAD_SECONDS = 0.15;
const SCHEDULE_INTERVAL_MS = 25;
const START_DELAY_SECONDS = 0.12;
const SILENT_GAIN = 0.0001;

// État

export const transport = { isPlaying: false, isRecording: false, isLooping: true, position: null, startedAt: 0, startPosition: 0, nextSlot: 0 };

const activeSounds = new Set();
const transportListeners = new Set();
let audio = null;
let scheduleTimer = null;

/**
 * @param {() => void} listener appelé quand la lecture démarre ou s'arrête
 */
export function subscribeToTransport(listener) {
  transportListeners.add(listener);
}

/**
 * Contexte audio, créé au premier geste car le navigateur l'interdit avant.
 * @returns {{context: AudioContext, output: AudioNode, beat: GainNode, guide: GainNode, take: GainNode, noise: AudioBuffer}}
 */
export function getAudio() {
  if (audio) return audio;
  const context = new AudioContext({ latencyHint: "interactive" });
  const output = new DynamicsCompressorNode(context, { threshold: -6 });
  output.connect(context.destination);
  const createChannel = () => {
    const gain = new GainNode(context);
    gain.connect(output);
    return gain;
  };
  const noise = new AudioBuffer({ length: context.sampleRate * 0.2, sampleRate: context.sampleRate });
  const noiseSamples = noise.getChannelData(0);
  noiseSamples.forEach((_, index) => (noiseSamples[index] = Math.random() * 2 - 1));
  audio = { context, output, beat: createChannel(), guide: createChannel(), take: createChannel(), noise };
  applyVolumes();
  return audio;
}

export function applyVolumes() {
  if (!audio) return;
  audio.beat.gain.value = project.beatVolume;
  audio.guide.gain.value = project.guideVolume;
  audio.take.gain.value = project.takeVolume;
}

// Sons

function startSound(source, time, duration) {
  source.start(time);
  source.stop(time + duration + 0.03);
  activeSounds.add(source);
  source.onended = () => activeSounds.delete(source);
}

function createEnvelope(destination, time, volume, attack, duration) {
  const envelope = new GainNode(audio.context, { gain: SILENT_GAIN });
  envelope.gain.setValueAtTime(SILENT_GAIN, time);
  envelope.gain.exponentialRampToValueAtTime(volume, time + attack);
  envelope.gain.setValueAtTime(volume, time + Math.max(attack, duration - 0.05));
  envelope.gain.exponentialRampToValueAtTime(SILENT_GAIN, time + Math.max(attack + 0.02, duration));
  envelope.connect(destination);
  return envelope;
}

function playNoise(time, { duration, volume, filter, frequency, destination }) {
  const source = new AudioBufferSourceNode(audio.context, { buffer: audio.noise });
  source.connect(new BiquadFilterNode(audio.context, { type: filter, frequency })).connect(createEnvelope(destination, time, volume, 0.002, duration));
  startSound(source, time, duration);
}

function playTone(time, { frequency, endFrequency = frequency, duration, volume, type, destination }) {
  const oscillator = new OscillatorNode(audio.context, { type, frequency });
  oscillator.frequency.setValueAtTime(frequency, time);
  oscillator.frequency.exponentialRampToValueAtTime(endFrequency, time + duration);
  oscillator.connect(createEnvelope(destination, time, volume, 0.004, duration));
  startSound(oscillator, time, duration);
}

function playClick(time, isFirstBeat) {
  playTone(time, { frequency: isFirstBeat ? 1500 : 1000, duration: 0.05, volume: 0.35, type: "square", destination: audio.output });
}

function playDrums(time, sixteenth) {
  if ([0, 7, 10].includes(sixteenth)) playTone(time, { frequency: 130, endFrequency: 42, duration: 0.28, volume: 0.9, type: "sine", destination: audio.beat });
  if (sixteenth === 8) playNoise(time, { duration: 0.16, volume: 0.5, filter: "bandpass", frequency: 1900, destination: audio.beat });
  if (sixteenth % 2 === 0) playNoise(time, { duration: 0.035, volume: 0.14, filter: "highpass", frequency: 7500, destination: audio.beat });
}

/**
 * Chante « ta » : une consonne bruitée, puis une dent de scie passée dans les résonances d'un « a ».
 * @param {number} time
 * @param {number} midi
 * @param {number} duration
 * @param {boolean} isStressed
 */
function singSyllable(time, midi, duration, isStressed) {
  const { context, guide } = audio;
  const envelope = createEnvelope(guide, time, isStressed ? 1 : 0.6, 0.012, duration);
  const oscillator = new OscillatorNode(context, { type: "sawtooth" });
  oscillator.frequency.setValueAtTime(midiToFrequency(midi) * 0.97, time);
  oscillator.frequency.exponentialRampToValueAtTime(midiToFrequency(midi), time + 0.03);
  const resonances = [
    { type: "bandpass", frequency: 750, Q: 4, gain: 1.3 },
    { type: "bandpass", frequency: 1200, Q: 4, gain: 0.8 },
    { type: "lowpass", frequency: 500, Q: 1, gain: 0.35 },
  ];
  resonances.forEach(({ gain, ...filter }) => {
    oscillator.connect(new BiquadFilterNode(context, filter)).connect(new GainNode(context, { gain })).connect(envelope);
  });
  startSound(oscillator, time, duration);
  playNoise(time, { duration: 0.025, volume: isStressed ? 0.35 : 0.18, filter: "highpass", frequency: 2500, destination: guide });
}

/**
 * Fait entendre une note quand on la pose dans la grille, sauf pendant la lecture.
 * @param {number} row
 */
export function previewRow(row) {
  const { context } = getAudio();
  context.resume();
  if (!transport.isPlaying) singSyllable(context.currentTime + 0.02, rowToMidi(row), 0.3, false);
}

/** Joue l'accord de la tonalité par-dessus la prod, pour vérifier à l'oreille. */
export async function playKeyChord() {
  if (!transport.isPlaying) await play();
  const time = audio.context.currentTime + 0.05;
  [0, 2, 4].forEach((degree, index) => {
    playTone(time + index * 0.12, { frequency: midiToFrequency(rowToMidi(ROOT_ROW + degree) + 12), duration: 3, volume: 0.16, type: "triangle", destination: audio.output });
  });
}

/**
 * Joue un enregistrement seul, sans la prod.
 * @param {Float32Array} samples
 */
export function playSamples(samples) {
  const { context, output } = getAudio();
  const buffer = new AudioBuffer({ length: samples.length, sampleRate: context.sampleRate });
  buffer.copyToChannel(samples, 0);
  const source = new AudioBufferSourceNode(context, { buffer });
  source.connect(output);
  startSound(source, context.currentTime, buffer.duration);
}

// Lecture

function startLoopedSource(buffer, destination, offset, loopStart, loopDuration) {
  const source = new AudioBufferSourceNode(audio.context, { buffer, loop: transport.isLooping, loopStart, loopEnd: Math.min(buffer.duration, loopStart + loopDuration) });
  source.connect(destination);
  source.start(transport.startedAt, offset);
  activeSounds.add(source);
}

/**
 * Lance la lecture depuis la position en pause. La boucle s'impose dès qu'une prise ou un enregistrement doit rester calé.
 * @param {{isRecording?: boolean, position?: number}} [options]
 * @returns {Promise<void>}
 */
export async function play({ isRecording = false, position = transport.position } = {}) {
  if (transport.isPlaying) pause();
  const { context } = getAudio();
  await context.resume();
  const loopStart = getLoopStart();
  const loopDuration = getLoopDuration();
  const isLooping = project.isLoopOn || isRecording || Boolean(session.activeTake) || !session.beat;
  const [firstPosition, lastPosition] = isLooping ? [loopStart, loopStart + loopDuration] : [0, getTrackDuration()];
  const isInRange = position !== null && position >= firstPosition && position < lastPosition - 0.05;
  const startPosition = isInRange && !isRecording ? position : isLooping ? loopStart : 0;
  const countIn = isRecording ? getBarDuration() : 0;
  const slotDuration = getBarDuration() / SLOTS_PER_BAR;

  Object.assign(transport, { isPlaying: true, isRecording, isLooping, startPosition, startedAt: context.currentTime + START_DELAY_SECONDS + countIn, nextSlot: Math.ceil((startPosition - loopStart) / slotDuration - 1e-6) });
  if (isRecording) {
    for (let beat = 0; beat < BEATS_PER_BAR; beat++) playClick(transport.startedAt - countIn + (beat * countIn) / BEATS_PER_BAR, beat === 0);
  }
  if (session.beat) startLoopedSource(session.beat, audio.beat, startPosition, loopStart, loopDuration);
  if (session.activeTake) {
    const { samples } = prepareTake(session.activeTake);
    const buffer = new AudioBuffer({ length: samples.length, sampleRate: session.activeTake.sampleRate });
    buffer.copyToChannel(samples, 0);
    startLoopedSource(buffer, audio.take, startPosition - loopStart, 0, loopDuration);
  }
  scheduleSounds();
  scheduleTimer = setInterval(scheduleSounds, SCHEDULE_INTERVAL_MS);
  transportListeners.forEach((listener) => listener());
}

export function pause() {
  if (!transport.isPlaying) return;
  transport.position = getPosition();
  transport.isPlaying = false;
  transport.isRecording = false;
  clearInterval(scheduleTimer);
  activeSounds.forEach((source) => source.stop());
  activeSounds.clear();
  transportListeners.forEach((listener) => listener());
}

/**
 * Déplace la tête de lecture sans interrompre la lecture en cours.
 * @param {number|null} position en secondes dans la prod, ou null pour le début de la boucle
 */
export function seek(position) {
  if (transport.isPlaying) play({ position });
  else transport.position = position;
}

/** Relance la lecture en cours pour prendre en compte un nouveau réglage. */
export function restartIfPlaying() {
  if (transport.isPlaying && !transport.isRecording) play({ position: getPosition() });
}

function getElapsed() {
  return audio.context.currentTime - (audio.context.outputLatency || 0) - transport.startedAt;
}

/**
 * @returns {number} position entendue, en secondes dans la prod
 */
export function getPosition() {
  if (!transport.isPlaying) return transport.position ?? getLoopStart();
  const position = transport.startPosition + Math.max(0, getElapsed());
  if (!transport.isLooping) return position;
  const loopStart = getLoopStart();
  return loopStart + ((position - loopStart) % getLoopDuration());
}

/**
 * @returns {number} temps restants avant l'enregistrement, 0 une fois lancé
 */
export function getCountIn() {
  if (!transport.isRecording) return 0;
  return Math.max(0, Math.ceil((-getElapsed() / getBarDuration()) * BEATS_PER_BAR));
}

/**
 * @returns {{barIndex: number, step: number}|null} case en train de jouer
 */
export function getCurrentStep() {
  if (!transport.isPlaying || getElapsed() < 0) return null;
  const progress = (getPosition() - getLoopStart()) / getBarDuration();
  if (progress < 0) return null;
  const barIndex = Math.floor(progress) % BAR_COUNT;
  return { barIndex, step: Math.floor((progress % 1) * project.bars[barIndex].stepCount) };
}

/** Planifie les sons à venir sur l'horloge audio, seule assez précise pour le rythme. */
function scheduleSounds() {
  const slotDuration = getBarDuration() / SLOTS_PER_BAR;
  const patternStart = transport.startedAt - (transport.startPosition - getLoopStart());
  if (!transport.isLooping && getPosition() >= getTrackDuration()) {
    pause();
    transport.position = null;
    return;
  }
  for (; patternStart + transport.nextSlot * slotDuration < audio.context.currentTime + SCHEDULE_AHEAD_SECONDS; transport.nextSlot++) {
    const time = patternStart + transport.nextSlot * slotDuration;
    const barNumber = Math.floor(transport.nextSlot / SLOTS_PER_BAR);
    const slotInBar = transport.nextSlot - barNumber * SLOTS_PER_BAR;
    if (time < audio.context.currentTime - 0.03) continue;
    if (!session.beat && slotInBar % 3 === 0) playDrums(time, slotInBar / 3);
    if (project.isMetronomeOn && slotInBar % (SLOTS_PER_BAR / BEATS_PER_BAR) === 0) playClick(time, slotInBar === 0);
    if (barNumber >= 0) scheduleGuide(time, project.bars[barNumber % BAR_COUNT], slotInBar);
  }
}

function scheduleGuide(time, bar, slotInBar) {
  const step = slotInBar / (SLOTS_PER_BAR / bar.stepCount);
  const isMuted = session.activeTake || (transport.isRecording && !project.isGuideHeardWhileRecording);
  if (isMuted || !bar.cells[step]?.stress) return;
  const { stress, row } = bar.cells[step];
  const duration = Math.min(0.42, ((getStepsUntilNext(bar, step) * getBarDuration()) / bar.stepCount) * 0.9);
  singSyllable(time, rowToMidi(project.activeTab === "flow" ? ROOT_ROW : row), duration, stress === 2);
}
