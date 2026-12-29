import { BAR_COUNT, BEATS_PER_BAR, getStepsUntilNext, project, readIdeas, session } from "./state.js";
import { rowToMidi } from "./scale.js";

// Constantes

const PROJECT_FORMAT = "rhymefinder-lab";
const PROJECT_VERSION = 1;
export const PROJECT_EXTENSION = ".lab";
const TICKS_PER_BEAT = 480;
const TICKS_PER_BAR = TICKS_PER_BEAT * BEATS_PER_BAR;
const WAV_HEADER_SIZE = 44;

/**
 * @param {Blob} blob
 * @param {string} name
 */
export function downloadFile(blob, name) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10000);
}

/**
 * @param {string} extension
 * @returns {string} nom de fichier tiré du nom de la prod
 */
export function buildFileName(extension) {
  const beatName = session.beatFile?.name.replace(/\.[^.]+$/, "").replace(/[^\p{L}\p{N} _-]/gu, "").trim();
  return `${beatName || "lab"}${extension}`;
}

// Audio

const toInteger16 = (samples) => Int16Array.from(samples, (sample) => Math.max(-1, Math.min(1, sample)) * 32767);

/**
 * @param {Float32Array} samples
 * @param {number} sampleRate
 * @returns {Blob} fichier WAV mono 16 bits
 */
export function createWav(samples, sampleRate) {
  const audioBytes = toInteger16(samples);
  const header = new DataView(new ArrayBuffer(WAV_HEADER_SIZE));
  const writeText = (offset, text) => [...text].forEach((letter, index) => header.setUint8(offset + index, letter.charCodeAt(0)));
  writeText(0, "RIFF");
  header.setUint32(4, WAV_HEADER_SIZE - 8 + audioBytes.byteLength, true);
  writeText(8, "WAVEfmt ");
  header.setUint32(16, 16, true);
  header.setUint16(20, 1, true);
  header.setUint16(22, 1, true);
  header.setUint32(24, sampleRate, true);
  header.setUint32(28, sampleRate * 2, true);
  header.setUint16(32, 2, true);
  header.setUint16(34, 16, true);
  writeText(36, "data");
  header.setUint32(40, audioBytes.byteLength, true);
  return new Blob([header, audioBytes], { type: "audio/wav" });
}

// MIDI

/** Nombre à longueur variable du format MIDI : 7 bits par octet, le bit fort annonce une suite. */
function encodeDelay(ticks) {
  const bytes = [ticks & 127];
  for (let rest = ticks >> 7; rest; rest >>= 7) bytes.unshift((rest & 127) | 128);
  return bytes;
}

const toBytes = (number, byteCount) => Array.from({ length: byteCount }, (_, index) => (number >>> (8 * (byteCount - 1 - index))) & 255);

/**
 * @returns {Blob} mélodie guide au format MIDI
 */
export function createMidi() {
  const events = project.bars.flatMap((bar, barIndex) =>
    bar.cells.flatMap(({ stress, row }, step) => {
      if (!stress) return [];
      const ticksPerStep = TICKS_PER_BAR / bar.stepCount;
      const start = barIndex * TICKS_PER_BAR + step * ticksPerStep;
      const length = Math.min(getStepsUntilNext(bar, step) * ticksPerStep, TICKS_PER_BEAT) * 0.95;
      const note = rowToMidi(row);
      return [
        { tick: start, message: [0x90, note, stress === 2 ? 110 : 85] },
        { tick: Math.round(start + length), message: [0x80, note, 0] },
      ];
    }),
  );
  events.sort((first, second) => first.tick - second.tick);
  let currentTick = 0;
  const track = [0, 0xff, 0x51, 3, ...toBytes(Math.round(6e7 / project.tempo), 3)];
  events.forEach(({ tick, message }) => {
    track.push(...encodeDelay(tick - currentTick), ...message);
    currentTick = tick;
  });
  track.push(...encodeDelay(Math.max(0, BAR_COUNT * TICKS_PER_BAR - currentTick)), 0xff, 0x2f, 0);
  const header = [0x4d, 0x54, 0x68, 0x64, ...toBytes(6, 4), ...toBytes(0, 2), ...toBytes(1, 2), ...toBytes(TICKS_PER_BEAT, 2)];
  return new Blob([new Uint8Array([...header, 0x4d, 0x54, 0x72, 0x6b, ...toBytes(track.length, 4), ...track])], { type: "audio/midi" });
}

// Projet complet

function encodeBase64(bytes) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.slice(reader.result.indexOf(",") + 1));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(new Blob([bytes]));
  });
}

const decodeBase64 = (text) => Uint8Array.from(atob(text), (letter) => letter.charCodeAt(0)).buffer;

/**
 * @returns {Promise<Blob>} prod, flow, mélodie, paroles, idées et prises dans un seul fichier
 */
export async function createProjectFile() {
  const { beatFile, takes } = session;
  const content = {
    format: PROJECT_FORMAT,
    version: PROJECT_VERSION,
    project: { ...project, deviceId: "" },
    ideas: readIdeas(),
    beat: beatFile && { name: beatFile.name, data: await encodeBase64(beatFile.bytes) },
    takes: await Promise.all(takes.map(async (take) => ({ ...take, samples: await encodeBase64(toInteger16(take.samples)) }))),
  };
  return new Blob([JSON.stringify(content)], { type: "application/json" });
}

function decodeTake(take) {
  const samples = Float32Array.from(new Int16Array(decodeBase64(take.samples)), (sample) => sample / 32767);
  const { number, sampleRate, tempo, loopStartBar, voiceAdvance } = take;
  if (![number, sampleRate, tempo, loopStartBar, voiceAdvance].every(Number.isFinite)) throw new Error("prise invalide");
  return { id: crypto.randomUUID(), number, samples, sampleRate, tempo, loopStartBar, voiceAdvance, isKept: Boolean(take.isKept) };
}

/**
 * @param {File} file
 * @returns {Promise<{project: object, ideas: object[], beatFile: {name: string, bytes: ArrayBuffer}|null, takes: object[]}>}
 * @throws si le fichier n'est pas un projet du Lab
 */
export async function readProjectFile(file) {
  const content = JSON.parse(await file.text());
  if (content.format !== PROJECT_FORMAT || content.version !== PROJECT_VERSION || !content.project) throw new Error("format inconnu");
  return {
    project: content.project,
    ideas: Array.isArray(content.ideas) ? content.ideas.filter((idea) => idea?.data && idea.id) : [],
    beatFile: content.beat ? { name: String(content.beat.name), bytes: decodeBase64(content.beat.data) } : null,
    takes: (content.takes ?? []).map(decodeTake),
  };
}
