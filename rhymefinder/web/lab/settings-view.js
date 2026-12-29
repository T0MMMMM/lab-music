import { commit, project, scheduleSave } from "./state.js";
import { formatKey, FRENCH_NOTE_NAMES, NOTE_NAMES } from "./scale.js";
import { FLOW_STYLES, generateFlow, generateMelody } from "./generator.js";
import { applyVolumes, play, playKeyChord, transport } from "./player.js";
import { closeMicrophone, getVoiceAdvance, microphone, openMicrophone } from "./recorder.js";
import { animateFreshFlow } from "./grid-view.js";
import { createElement, createIcon } from "./dom.js";

const suggestedKeyList = document.getElementById("suggested-keys");
const deviceSelect = document.getElementById("device");
const levelMeter = document.getElementById("level-meter");

/**
 * Lance la lecture si besoin, puis fait rouler le dé du bouton.
 * @param {string} buttonId
 */
function celebrateGeneration(buttonId) {
  const dice = document.querySelector(`#${buttonId} .icon`);
  dice.classList.add("is-rolling");
  dice.onanimationend = () => dice.classList.remove("is-rolling");
  if (!transport.isPlaying) play();
}

export function createNewFlow() {
  generateFlow();
  commit();
  animateFreshFlow();
  celebrateGeneration("generate-flow");
}

export function createNewMelody() {
  generateMelody();
  commit();
  celebrateGeneration("generate-melody");
}

/** Choix uniques, tous construits de la même façon. */
const OPTION_GROUPS = [
  { listId: "flow-styles", key: "flowStyle", className: "choice", options: Object.entries(FLOW_STYLES).map(([value, { label, example }]) => ({ value, label, example })), onSelect: createNewFlow },
  { listId: "melody-shapes", key: "melodyShape", className: "shape-option", options: [["any", "Surprise"], ["flat", "Plate"], ["down", "Descend"], ["up", "Monte"], ["arch", "Pont"], ["wave", "Vagues"]].map(([value, label]) => ({ value, label, icon: value })), onSelect: createNewMelody },
  { listId: "note-counts", key: "noteCount", className: "segmented-option", options: [3, 4, 5].map((value) => ({ value, label: String(value) })), onSelect: createNewMelody },
  { listId: "voice-ranges", key: "voiceRange", className: "segmented-option", options: [{ value: 43, label: "Grave" }, { value: 48, label: "Moyenne" }, { value: 55, label: "Aiguë" }], onSelect: commit },
  { listId: "root-notes", key: "rootNote", className: "note-option", options: NOTE_NAMES.map((label, value) => ({ value, label, title: FRENCH_NOTE_NAMES[value] })), onSelect: commit },
  { listId: "modes", key: "mode", className: "segmented-option", options: [{ value: "minor", label: "Mineur" }, { value: "major", label: "Majeur" }], onSelect: commit },
  { listId: "capture-modes", key: "captureMode", className: "segmented-option", options: [{ value: "clean", label: "Nettoyé" }, { value: "natural", label: "Naturel" }], onSelect: reopenMicrophone },
];

async function reopenMicrophone() {
  commit();
  if (!microphone.stream) return;
  closeMicrophone();
  await openMicrophone();
}

function createOption({ value, label, example, icon, title = "" }, { key, className, onSelect }) {
  const input = createElement("input", {
    className: "visually-hidden",
    type: "radio",
    name: key,
    value: String(value),
    onchange: () => {
      project[key] = value;
      onSelect();
    },
  });
  const option = createElement("label", { className, title }, input);
  if (icon) option.append(createIcon(icon));
  option.append(example ? createElement("span", { className: "choice-name" }, label) : label);
  if (example) option.append(createElement("span", { className: "choice-example" }, example));
  return option;
}

export function renderSettings() {
  OPTION_GROUPS.forEach(({ key }) => {
    document.querySelectorAll(`input[name="${key}"]`).forEach((input) => (input.checked = input.value === String(project[key])));
  });
  document.querySelectorAll("[data-project-number]").forEach((input) => (input.value = project[input.dataset.projectNumber]));
  document.getElementById("guide-while-recording").checked = project.isGuideHeardWhileRecording;
  document.getElementById("key-label").textContent = formatKey(project);
  renderSuggestedKeys();
}

function renderSuggestedKeys() {
  document.getElementById("suggested-keys-field").hidden = !project.suggestedKeys.length;
  suggestedKeyList.replaceChildren(
    ...project.suggestedKeys.map((suggestedKey) => {
      const { rootNote, mode } = suggestedKey;
      const input = createElement("input", {
        className: "visually-hidden",
        type: "radio",
        name: "suggestedKey",
        checked: rootNote === project.rootNote && mode === project.mode,
        onchange: () => {
          Object.assign(project, { rootNote, mode });
          commit();
          playKeyChord();
        },
      });
      return createElement("label", { className: "choice" }, input, createElement("span", { className: "choice-name" }, formatKey(suggestedKey)));
    }),
  );
}

export function renderMicrophone() {
  const options = [new Option("Automatique (casque en priorité)", ""), ...microphone.devices.map((device) => new Option(device.label, device.deviceId))];
  deviceSelect.replaceChildren(...options);
  deviceSelect.value = project.deviceId;
  if (!deviceSelect.value) deviceSelect.value = "";
  if (microphone.stream && !project.deviceId) options[0].textContent = `Automatique : ${microphone.label}`;
  renderVoiceAdvance();
}

export function renderVoiceAdvance(seconds = project.voiceAdvance ?? (microphone.stream ? getVoiceAdvance() : 0.05)) {
  document.getElementById("voice-advance").value = seconds * 1000;
  document.getElementById("voice-advance-label").textContent = `${Math.round(seconds * 1000)} ms`;
}

export function drawMicrophoneLevel() {
  levelMeter.style.setProperty("--level", Math.min(1, Math.sqrt(microphone.level)));
  levelMeter.classList.toggle("is-clipping", microphone.level > 0.95);
}

OPTION_GROUPS.forEach((group) => document.getElementById(group.listId).append(...group.options.map((option) => createOption(option, group))));
document.getElementById("generate-flow").addEventListener("click", createNewFlow);
document.getElementById("generate-melody").addEventListener("click", createNewMelody);
document.getElementById("play-chord").addEventListener("click", playKeyChord);
document.querySelectorAll("[data-project-number]").forEach((input) =>
  input.addEventListener("input", () => {
    project[input.dataset.projectNumber] = Number(input.value);
    applyVolumes();
    scheduleSave();
  }),
);
document.getElementById("guide-while-recording").addEventListener("change", (event) => {
  project.isGuideHeardWhileRecording = event.target.checked;
  scheduleSave();
});
deviceSelect.addEventListener("change", () => {
  project.deviceId = deviceSelect.value;
  reopenMicrophone();
});
