import { BAR_COUNT, commit, getBarDuration, getLoopDuration, getLoopStart, getTrackDuration, project, scheduleSave, session, setLoopStartBar } from "./state.js";
import { getCountIn, getCurrentStep, getPosition, pause, play, restartIfPlaying, seek, transport } from "./player.js";
import { stopRecording } from "./recorder.js";
import { getColor, prepareCanvas } from "./dom.js";

const beatPanel = document.getElementById("beat-panel");
const waveform = document.getElementById("waveform");
const playButton = document.getElementById("play");
const loopButton = document.getElementById("toggle-loop");
const metronomeButton = document.getElementById("toggle-metronome");
const currentTimeOutput = document.getElementById("current-time");
const releaseTakeButton = document.getElementById("release-take");
const countInOverlay = document.getElementById("count-in");

let shownCountIn = 0;

/**
 * @param {number} seconds
 * @returns {string} minutes et secondes, « 1:05 »
 */
const formatTime = (seconds) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;

export function renderPlayer() {
  const { beat, beatFile, activeTake } = session;
  beatPanel.classList.toggle("has-beat", Boolean(beat));
  beatPanel.classList.toggle("is-playing", transport.isPlaying);
  beatPanel.classList.toggle("is-recording", transport.isRecording);
  document.getElementById("beat-name").textContent = beat ? beatFile.name.replace(/\.[^.]+$/, "") : "Charge ta prod";
  document.getElementById("beat-action").textContent = beat ? "Changer" : "Choisir un fichier";
  document.getElementById("total-time").textContent = `/ ${formatTime(getTrackDuration())}`;
  document.getElementById("tempo-label").textContent = `${project.tempo} BPM`;
  document.getElementById("tempo").value = project.tempo;
  document.getElementById("player-context").textContent = describePlayback();
  playButton.setAttribute("aria-label", transport.isPlaying ? "Mettre en pause" : "Lire");
  loopButton.setAttribute("aria-pressed", project.isLoopOn);
  loopButton.disabled = !beat;
  metronomeButton.setAttribute("aria-pressed", project.isMetronomeOn);
  releaseTakeButton.hidden = !activeTake || transport.isRecording;
  waveform.setAttribute("aria-valuemax", Math.round(getTrackDuration()));
  drawPlayback();
}

function describePlayback() {
  const firstBar = project.loopStartBar + 1;
  const bars = `mesures ${firstBar} à ${firstBar + BAR_COUNT - 1}`;
  if (transport.isRecording) return `Enregistrement, ${bars}`;
  if (session.activeTake) return `Prise ${session.activeTake.number}, ${bars}`;
  if (!session.beat) return "Batterie de secours, 4 mesures";
  return project.isLoopOn ? `Boucle, ${bars}` : "Prod entière";
}

/** Met à jour ce qui bouge pendant la lecture. */
export function drawPlayback() {
  drawWaveform();
  currentTimeOutput.textContent = formatTime(getPosition());
  waveform.setAttribute("aria-valuenow", Math.round(getPosition()));
  showCurrentStep();
  showCountIn();
}

function drawWaveform() {
  const { context, width, height } = prepareCanvas(waveform);
  const duration = getTrackDuration();
  const position = getPosition();
  const getX = (seconds) => (seconds / duration) * width;
  const loopStart = getX(getLoopStart());
  const loopWidth = getX(getLoopDuration());
  const hasLoop = !session.beat || project.isLoopOn || session.activeTake || transport.isRecording;
  if (hasLoop) {
    context.fillStyle = getColor("bark");
    context.beginPath();
    context.roundRect(loopStart, 0, loopWidth, height, 8);
    context.fill();
  }
  const [playedColor, loopColor, restColor] = ["ember", "cream", "driftwood"].map(getColor);
  const barWidth = 3;
  const barCount = Math.floor(width / (barWidth + 2));
  for (let bar = 0; bar < barCount; bar++) {
    const x = (bar / barCount) * width;
    const isInLoop = !hasLoop || (x >= loopStart && x <= loopStart + loopWidth);
    const isPlayed = isInLoop && x <= getX(position) && (transport.isPlaying || transport.position !== null);
    const peak = session.beat ? Math.max(...session.peaks.slice(Math.floor((bar / barCount) * session.peaks.length), Math.floor(((bar + 1) / barCount) * session.peaks.length) + 1)) : 0.06;
    const barHeight = Math.max(3, peak * height * 0.86);
    context.fillStyle = isPlayed ? playedColor : isInLoop ? loopColor : restColor;
    context.beginPath();
    context.roundRect(x, (height - barHeight) / 2, barWidth, barHeight, 1.5);
    context.fill();
  }
  context.fillStyle = loopColor;
  context.fillRect(getX(position), 0, 2, height);
}

function showCurrentStep() {
  const current = getCurrentStep();
  const key = current && `${current.barIndex}-${current.step}`;
  document.querySelectorAll(".is-current").forEach((element) => element.dataset.step !== key && element.classList.remove("is-current"));
  if (key) document.querySelectorAll(`[role="tabpanel"]:not([hidden]) [data-step="${key}"]`).forEach((element) => element.classList.add("is-current"));
}

function showCountIn() {
  const countIn = getCountIn();
  if (countIn === shownCountIn) return;
  shownCountIn = countIn;
  countInOverlay.replaceChildren();
  if (!countIn) return;
  const number = document.createElement("span");
  number.textContent = countIn;
  countInOverlay.append(number);
}

export function togglePlayback() {
  if (transport.isRecording) stopRecording();
  else if (transport.isPlaying) pause();
  else play();
}

/**
 * Déplace la boucle quand elle est active, sinon la tête de lecture.
 * @param {number} seconds
 */
function moveTo(seconds) {
  if (!session.beat || transport.isRecording) return;
  if (project.isLoopOn || session.activeTake) {
    session.activeTake = null;
    setLoopStartBar(Math.floor((seconds - project.beatOffset) / getBarDuration()));
    seek(null);
    commit();
  } else {
    seek(Math.max(0, Math.min(getTrackDuration() - 0.1, seconds)));
    drawPlayback();
  }
}

playButton.addEventListener("click", togglePlayback);
document.getElementById("rewind").addEventListener("click", () => {
  if (transport.isRecording) return;
  seek(null);
  drawPlayback();
});
loopButton.addEventListener("click", () => {
  if (transport.isRecording) return;
  const position = getPosition();
  project.isLoopOn = !project.isLoopOn;
  if (project.isLoopOn) setLoopStartBar(Math.floor((position - project.beatOffset) / getBarDuration()));
  transport.position = position;
  restartIfPlaying();
  commit();
});
metronomeButton.addEventListener("click", () => {
  project.isMetronomeOn = !project.isMetronomeOn;
  metronomeButton.setAttribute("aria-pressed", project.isMetronomeOn);
  scheduleSave();
});
releaseTakeButton.addEventListener("click", () => {
  session.activeTake = null;
  restartIfPlaying();
  commit();
});
waveform.addEventListener("click", (event) => moveTo((event.offsetX / waveform.clientWidth) * getTrackDuration()));
waveform.addEventListener("keydown", (event) => {
  const direction = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
  if (!direction) return;
  event.preventDefault();
  moveTo((project.isLoopOn ? getLoopStart() + 0.01 : getPosition()) + direction * getBarDuration());
});
