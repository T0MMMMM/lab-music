import { canUndo, commit, getLoopDuration, loadProject, openIdea, project, readIdeas, rememberBars, restoreProject, saveIdea, session, setLoopStartBar, subscribe, undo, writeIdeas } from "./state.js";
import { alignBeat, guessKeys, guessTempo, measurePeaks, shiftBeat } from "./beat-analysis.js";
import { getAudio, pause, restartIfPlaying, subscribeToTransport, transport } from "./player.js";
import { closeMicrophone, setRecorderListener, startRecording, stopRecording, testMicrophone } from "./recorder.js";
import { clearBeatFile, readBeatFile, readTakes, writeBeatFile, writeTake } from "./storage.js";
import { buildFileName, createMidi, createProjectFile, downloadFile, PROJECT_EXTENSION, readProjectFile } from "./files.js";
import { createElement, createIconButton, renderStaticIcons, showToast } from "./dom.js";
import { formatKey } from "./scale.js";
import { generateFlow } from "./generator.js";
import { renderFlow, renderMelody } from "./grid-view.js";
import { renderLyrics } from "./lyrics-view.js";
import { drawPlayback, renderPlayer, togglePlayback } from "./player-view.js";
import { drawMicrophoneLevel, renderMicrophone, renderSettings, renderVoiceAdvance } from "./settings-view.js";
import { drawOpenTake, renderTakes, replaceTakes, setTabOpener } from "./takes-view.js";

const DEFAULT_LOOP_BAR = 8;
const PANELS = { flow: renderFlow, melody: renderMelody, voice: renderTakes, lyrics: renderLyrics };
const tabNames = Object.keys(PANELS);
const ideasDialog = document.getElementById("ideas-dialog");
const projectMenu = document.getElementById("project-menu");
const projectFileInput = document.getElementById("project-file");
const recordButton = document.getElementById("record");

// Rendu

function render() {
  const focusKey = document.activeElement?.dataset.focusKey;
  renderPlayer();
  renderSettings();
  PANELS[project.activeTab]();
  document.getElementById("undo").disabled = !canUndo();
  if (focusKey) document.querySelector(`[role="tabpanel"]:not([hidden]) [data-focus-key="${focusKey}"]`)?.focus();
}

function renderTransport() {
  renderPlayer();
  recordButton.classList.toggle("is-active", transport.isRecording);
  document.getElementById("record-label").textContent = transport.isRecording ? "Arrêter" : "Enregistrer";
  if (project.activeTab === "voice") renderTakes();
}

function animate() {
  if (transport.isPlaying) {
    drawPlayback();
    if (session.openTake && session.openTake === session.activeTake) drawOpenTake();
  }
  drawMicrophoneLevel();
  requestAnimationFrame(animate);
}

/**
 * @param {string} name
 */
function openTab(name) {
  project.activeTab = name;
  tabNames.forEach((tabName) => {
    const tab = document.getElementById(`tab-${tabName}`);
    tab.setAttribute("aria-selected", tabName === name);
    tab.tabIndex = tabName === name ? 0 : -1;
    document.getElementById(`panel-${tabName}`).hidden = tabName !== name;
  });
  if (name !== "voice" && !transport.isRecording) closeMicrophone();
  commit();
}

// Prod

/**
 * @param {{name: string, bytes: ArrayBuffer}} file
 * @returns {Promise<boolean>} faux si le fichier n'est pas un son lisible
 */
async function decodeBeat(file) {
  pause();
  try {
    session.beat = await getAudio().context.decodeAudioData(file.bytes.slice(0));
  } catch {
    showToast("Ce fichier n'est pas lisible. Essaie avec un MP3 ou un WAV.");
    return false;
  }
  session.beatFile = file;
  session.activeTake = null;
  session.peaks = measurePeaks(session.beat);
  transport.position = null;
  return true;
}

/**
 * Charge une nouvelle prod, puis cherche son premier temps et sa tonalité.
 * @param {File} file
 */
async function loadBeat(file) {
  showToast("J'écoute ta prod…");
  if (!(await decodeBeat({ name: file.name, bytes: await file.arrayBuffer() }))) return;
  writeBeatFile(session.beatFile).catch(() => showToast("Prod chargée, mais trop lourde pour être gardée après fermeture."));
  await alignBeat();
  project.suggestedKeys = await guessKeys();
  Object.assign(project, project.suggestedKeys[0]);
  setLoopStartBar(DEFAULT_LOOP_BAR);
  commit();
  if (session.beat.duration < getLoopDuration()) showToast("Cette prod dure moins de 4 mesures : la boucle ne sera pas calée.");
  else showToast(`Prod prête, sûrement en ${formatKey(project)}. Active le métronome pour vérifier le calage.`);
}

/**
 * @param {number} tempo
 */
async function changeTempo(tempo) {
  if (!(tempo >= 60 && tempo <= 200)) return renderPlayer();
  pause();
  transport.position = null;
  session.activeTake = null;
  project.tempo = tempo;
  if (session.beat) await alignBeat();
  setLoopStartBar(project.loopStartBar);
  commit();
}

// Projet

/**
 * @param {File} file
 */
async function importProject(file) {
  let content;
  try {
    content = await readProjectFile(file);
  } catch {
    showToast("Ce fichier n'est pas un projet du Lab.");
    return;
  }
  const hasWork = session.beat || session.takes.length;
  if (hasWork && !confirm("Importer ce projet remplace ta prod et tes prises actuelles. Tes idées gardées restent. Continuer ?")) return;
  pause();
  if (content.beatFile && !(await decodeBeat(content.beatFile))) return;
  if (!content.beatFile) Object.assign(session, { beat: null, beatFile: null, peaks: [] });
  rememberBars();
  loadProject({ ...content.project, deviceId: project.deviceId });
  setLoopStartBar(project.loopStartBar);
  const ideas = readIdeas();
  writeIdeas([...ideas, ...content.ideas.filter((idea) => !ideas.some((known) => known.id === idea.id))]);
  await replaceTakes(content.takes);
  await (content.beatFile ? writeBeatFile(content.beatFile) : clearBeatFile());
  openTab(tabNames.includes(project.activeTab) ? project.activeTab : "flow");
  showToast("Projet importé.");
}

/**
 * @param {File} file fichier choisi ou déposé : projet du Lab ou prod
 */
function openFile(file) {
  if (transport.isRecording) return;
  if (file.name.endsWith(PROJECT_EXTENSION)) importProject(file);
  else loadBeat(file);
}

function renderIdeas() {
  const ideas = readIdeas();
  const items = ideas.map((idea) => {
    const open = createElement("button", { className: "idea-open", onclick: () => {
      pause();
      session.activeTake = null;
      openIdea(idea);
      ideasDialog.close();
    } }, idea.name, createElement("span", { className: "small-label" }, idea.date));
    const remove = createIconButton("trash", `Supprimer ${idea.name}`, () => {
      if (!confirm(`Supprimer « ${idea.name} » ?`)) return;
      writeIdeas(ideas.filter((other) => other !== idea));
      renderIdeas();
    });
    return createElement("li", { className: "idea" }, open, remove);
  });
  document.getElementById("ideas").replaceChildren(...(items.length ? items : [createElement("li", { className: "empty-note" }, "Rien pour l'instant. Garde un flow qui te plaît avec le marque-page en haut.")]));
}

// Actions

const projectActions = {
  "open-ideas": () => {
    renderIdeas();
    ideasDialog.showModal();
  },
  "import-project": () => projectFileInput.click(),
  "export-project": async () => downloadFile(await createProjectFile(), buildFileName(PROJECT_EXTENSION)),
  "export-midi": () => downloadFile(createMidi(), buildFileName(" - mélodie.mid")),
  "export-lyrics": () => downloadFile(new Blob([project.bars.map((bar) => bar.lyrics).join("\n")], { type: "text/plain" }), buildFileName(" - paroles.txt")),
};
Object.entries(projectActions).forEach(([id, action]) =>
  document.getElementById(id).addEventListener("click", () => {
    projectMenu.hidePopover();
    action();
  }),
);

[projectFileInput, document.getElementById("beat-file")].forEach((input) =>
  input.addEventListener("change", () => {
    const [file] = input.files;
    if (file) openFile(file);
    input.value = "";
  }),
);

document.getElementById("undo").addEventListener("click", undo);
document.getElementById("save-idea").addEventListener("click", () => {
  saveIdea();
  showToast("Idée gardée. Elle t'attend dans Projet, Mes idées.");
});
document.getElementById("close-ideas").addEventListener("click", () => ideasDialog.close());
document.getElementById("tempo").addEventListener("change", (event) => changeTempo(Number(event.target.value)));
document.getElementById("guess-tempo").addEventListener("click", async () => {
  if (!session.beat) return showToast("Charge d'abord ta prod.");
  await changeTempo(await guessTempo());
  showToast(`Tempo estimé : ${project.tempo}. Si la description de la prod en donne un autre, crois-la.`);
});
document.querySelectorAll("[data-shift-seconds], [data-shift-beats]").forEach((button) =>
  button.addEventListener("click", () => {
    if (!session.beat) return showToast("Charge d'abord ta prod.");
    shiftBeat(Number(button.dataset.shiftBeats ?? 0), Number(button.dataset.shiftSeconds ?? 0));
    setLoopStartBar(project.loopStartBar);
    restartIfPlaying();
    commit();
  }),
);

recordButton.addEventListener("click", () => (transport.isRecording ? stopRecording() : startRecording()));
document.getElementById("test-microphone").addEventListener("click", testMicrophone);
document.getElementById("voice-advance").addEventListener("input", (event) => {
  project.voiceAdvance = Number(event.target.value) / 1000;
  renderVoiceAdvance();
});
document.getElementById("voice-advance").addEventListener("change", () => {
  if (session.activeTake) {
    session.activeTake.voiceAdvance = project.voiceAdvance;
    writeTake(session.activeTake);
    restartIfPlaying();
  }
  commit();
});

tabNames.forEach((name, index) => {
  const tab = document.getElementById(`tab-${name}`);
  tab.addEventListener("click", () => openTab(name));
  tab.addEventListener("keydown", (event) => {
    const direction = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (!direction) return;
    const nextName = tabNames.at((index + direction) % tabNames.length);
    openTab(nextName);
    document.getElementById(`tab-${nextName}`).focus();
  });
});

document.addEventListener("keydown", (event) => {
  const isTyping = event.target.closest("input[type=text], input[type=number], select, dialog, [popover]");
  const isKeyboardFocus = event.target !== document.body && event.target.matches(":focus-visible");
  if (event.code !== "Space" || isTyping || isKeyboardFocus) return;
  event.preventDefault();
  togglePlayback();
});

document.addEventListener("dragover", (event) => {
  event.preventDefault();
  document.body.classList.add("is-dropping");
});
document.addEventListener("dragleave", (event) => {
  if (!event.relatedTarget) document.body.classList.remove("is-dropping");
});
document.addEventListener("drop", (event) => {
  event.preventDefault();
  document.body.classList.remove("is-dropping");
  const [file] = event.dataTransfer.files;
  if (file) openFile(file);
});
window.addEventListener("resize", () => {
  renderPlayer();
  drawOpenTake();
});

// Démarrage

async function restoreFiles() {
  try {
    session.takes = (await readTakes()).sort((first, second) => second.number - first.number);
    const beatFile = await readBeatFile();
    if (beatFile) await decodeBeat(beatFile);
    setLoopStartBar(project.loopStartBar);
    commit();
  } catch {
    showToast("Le navigateur bloque la sauvegarde : exporte ton projet avant de fermer.");
  }
}

renderStaticIcons();
if (!restoreProject()) generateFlow();
setTabOpener(openTab);
setRecorderListener(() => {
  renderMicrophone();
  if (project.activeTab === "voice") renderTakes();
});
subscribe(render);
subscribeToTransport(renderTransport);
openTab(tabNames.includes(project.activeTab) ? project.activeTab : "flow");
renderMicrophone();
restoreFiles();
animate();
