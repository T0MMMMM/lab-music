import { getLoopDuration, project, session } from "./state.js";
import { getAudio, pause, play, playSamples, transport } from "./player.js";
import { showToast } from "./dom.js";
import { SILENCE_PEAK } from "./voice-analysis.js";
import { writeTake } from "./storage.js";

// Constantes

const MAX_PASSES = 8;
/** Marge gardée après chaque tour, pour pouvoir avancer la voix après coup. */
const TAIL_SECONDS = 0.5;
const TEST_SECONDS = 3;
const FAINT_PEAK = 0.012;
const FAINT_CHECK_SECONDS = 3;
const HEADSET_LABEL = /casque|headset|headphone|écouteur|earphone|airpods|hands-free|usb/i;
const CAPTURE_MODES = {
  clean: { noiseSuppression: true, autoGainControl: true, echoCancellation: false },
  natural: { noiseSuppression: false, autoGainControl: false, echoCancellation: false },
};
const MICROPHONE_ERRORS = {
  NotAllowedError: "Le micro est bloqué. Clique sur l'icône à gauche de l'adresse de la page et autorise le micro.",
  NotFoundError: "Aucun micro trouvé. Vérifie que ton casque est bien branché.",
  NotReadableError: "Le micro est déjà utilisé par un autre logiciel. Ferme-le, puis réessaie.",
};

// État

export const microphone = { stream: null, label: "", level: 0, devices: [] };

let captureNode = null;
let sourceNode = null;
let isWorkletLoaded = false;
let blocks = [];
let isCollecting = false;
let pass = null;
let onUpdate = () => {};

/**
 * @param {() => void} listener appelé quand le micro ou les prises changent
 */
export function setRecorderListener(listener) {
  onUpdate = listener;
}

// Micro

const requestStream = (deviceId) =>
  navigator.mediaDevices.getUserMedia({
    audio: { ...CAPTURE_MODES[project.captureMode], channelCount: { ideal: 2 }, deviceId: deviceId ? { exact: deviceId } : undefined },
  });

const stopStream = (stream) => stream.getTracks().forEach((track) => track.stop());

/**
 * Ouvre le micro choisi ; sans choix, un casque est préféré au micro intégré du PC.
 * @returns {Promise<MediaStream>}
 */
async function openStream() {
  const stream = await requestStream(project.deviceId).catch((error) => {
    if (error.name !== "OverconstrainedError") throw error;
    project.deviceId = "";
    return requestStream("");
  });
  const devices = await navigator.mediaDevices.enumerateDevices();
  microphone.devices = devices.filter((device) => device.kind === "audioinput" && !["default", "communications"].includes(device.deviceId));
  const headset = microphone.devices.find((device) => HEADSET_LABEL.test(device.label));
  const isHeadsetIgnored = !project.deviceId && headset && !HEADSET_LABEL.test(stream.getAudioTracks()[0].label);
  if (!isHeadsetIgnored) return stream;
  stopStream(stream);
  return requestStream(headset.deviceId);
}

/**
 * @returns {Promise<boolean>} faux si le micro n'a pas pu s'ouvrir
 */
export async function openMicrophone() {
  if (microphone.stream) return true;
  const { context } = getAudio();
  await context.resume();
  try {
    const stream = await openStream();
    if (!isWorkletLoaded) await context.audioWorklet.addModule(new URL("capture-worklet.js", import.meta.url));
    isWorkletLoaded = true;
    sourceNode = new MediaStreamAudioSourceNode(context, { mediaStream: stream });
    captureNode = new AudioWorkletNode(context, "capture", { numberOfOutputs: 0 });
    captureNode.port.onmessage = ({ data }) => receiveBlock(data);
    sourceNode.connect(captureNode);
    const [track] = stream.getAudioTracks();
    track.onended = () => {
      closeMicrophone();
      showToast("Le micro s'est débranché.");
    };
    Object.assign(microphone, { stream, label: track.label });
  } catch (error) {
    showToast(MICROPHONE_ERRORS[error.name] ?? `Le micro ne démarre pas (${error.name}).`);
    return false;
  }
  onUpdate();
  return true;
}

export function closeMicrophone() {
  if (!microphone.stream) return;
  stopStream(microphone.stream);
  sourceNode.disconnect();
  Object.assign(microphone, { stream: null, level: 0 });
  onUpdate();
}

/** Enregistre quelques secondes puis les fait réécouter, pour savoir tout de suite si le bon micro entend la voix. */
export async function testMicrophone() {
  pause();
  if (!(await openMicrophone())) return;
  blocks = [];
  isCollecting = true;
  showToast(`Parle pendant ${TEST_SECONDS} secondes.`);
  await new Promise((resolve) => setTimeout(resolve, TEST_SECONDS * 1000));
  isCollecting = false;
  if (!blocks.length) return;
  const { sampleRate } = getAudio().context;
  const samples = copyBlocks(blocks[0].firstFrame, TEST_SECONDS * sampleRate);
  const peak = samples.reduce((highest, sample) => Math.max(highest, Math.abs(sample)), 0);
  if (peak < FAINT_PEAK) {
    showToast(`Je ne t'entends presque pas avec « ${microphone.label} ». Choisis un autre micro dans la liste.`);
    return;
  }
  playSamples(samples.map((sample) => (sample * 0.85) / peak));
  showToast("Voilà ce que ton micro entend. Si ta voix n'y est pas, choisis un autre micro.");
}

// Prises

function receiveBlock(block) {
  const peak = block.samples.reduce((highest, sample) => Math.max(highest, Math.abs(sample)), 0);
  microphone.level = Math.max(peak, microphone.level * 0.85);
  if (isCollecting) blocks.push(block);
  if (!transport.isRecording || !pass) return;

  const { sampleRate } = getAudio().context;
  const elapsed = (block.firstFrame + block.samples.length) / sampleRate - transport.startedAt;
  if (elapsed > 0) pass.loudestPeak = Math.max(pass.loudestPeak, peak);
  if (!pass.isChecked && elapsed > FAINT_CHECK_SECONDS) {
    pass.isChecked = true;
    if (pass.loudestPeak < FAINT_PEAK) showToast(`Je ne t'entends presque pas avec « ${microphone.label} ». Arrête et teste ton micro.`);
  }
  if (elapsed < (pass.index + 1) * getLoopDuration() + TAIL_SECONDS) return;
  saveTake();
  pass.index++;
  const nextPassFrame = (transport.startedAt + pass.index * getLoopDuration()) * sampleRate;
  blocks = blocks.filter((kept) => kept.firstFrame + kept.samples.length > nextPassFrame);
  if (pass.index >= MAX_PASSES) stopRecording();
}

/**
 * Rassemble les blocs reçus en un seul son.
 * @param {number} firstFrame
 * @param {number} length
 * @returns {Float32Array}
 */
function copyBlocks(firstFrame, length) {
  const samples = new Float32Array(length);
  blocks.forEach((block) => {
    const start = block.firstFrame - firstFrame;
    const visible = block.samples.subarray(Math.max(0, -start), Math.max(0, length - start));
    if (start < length && visible.length) samples.set(visible, Math.max(0, start));
  });
  return samples;
}

/** Retard estimé entre ce qui est joué et ce qui est capté. */
export function getVoiceAdvance() {
  if (project.voiceAdvance !== null) return project.voiceAdvance;
  const { context } = getAudio();
  return Math.min(0.4, (context.outputLatency || 0) + context.baseLatency + 0.01);
}

function saveTake() {
  const { sampleRate } = getAudio().context;
  const firstFrame = Math.round((transport.startedAt + pass.index * getLoopDuration()) * sampleRate);
  const take = {
    id: crypto.randomUUID(),
    number: Math.max(0, ...session.takes.map((other) => other.number)) + 1,
    samples: copyBlocks(firstFrame, Math.round((getLoopDuration() + TAIL_SECONDS) * sampleRate)),
    sampleRate,
    tempo: project.tempo,
    loopStartBar: project.loopStartBar,
    voiceAdvance: getVoiceAdvance(),
    isKept: false,
  };
  session.takes.unshift(take);
  writeTake(take).catch(() => showToast("La prise est là, mais le navigateur n'a pas pu la sauvegarder. Exporte-la."));
  onUpdate();
}

export async function startRecording() {
  pause();
  if (!(await openMicrophone())) return;
  session.activeTake = null;
  blocks = [];
  isCollecting = true;
  pass = { index: 0, loudestPeak: 0, isChecked: false };
  await play({ isRecording: true });
}

/** Arrête la prise ; le dernier tour est gardé s'il dure au moins une mesure. */
export function stopRecording() {
  if (!pass) return;
  const lastBlock = blocks.at(-1);
  const recordedUntil = lastBlock ? (lastBlock.firstFrame + lastBlock.samples.length) / getAudio().context.sampleRate : 0;
  const passDuration = recordedUntil - transport.startedAt - pass.index * getLoopDuration();
  if (pass.index < MAX_PASSES && passDuration > getLoopDuration() / 4) saveTake();
  const isSilent = pass.loudestPeak < SILENCE_PEAK;
  const hasTake = session.takes.length > 0;
  pass = null;
  isCollecting = false;
  blocks = [];
  pause();
  if (isSilent) showToast(`Rien entendu avec « ${microphone.label} ». Teste ton micro ou choisis-en un autre.`);
  else showToast(hasTake ? "Réécoute tes prises et garde les meilleures." : "Trop court : enregistre au moins une mesure.");
}
