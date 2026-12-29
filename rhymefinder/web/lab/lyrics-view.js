import { BAR_COUNT, countSyllables, project, scheduleSave } from "./state.js";
import { createElement, createIconButton } from "./dom.js";
import { getStepClasses } from "./grid-view.js";
import { splitSyllables } from "./syllables.js";

const RHYME_DELAY_MS = 250;
const RHYMES_PER_GROUP = 8;
const MAX_RHYMES = 20;
/** En dessous, la rime s'entend trop peu pour finir une mesure. */
const MIN_SOUND = 0.35;
const lyricList = document.getElementById("lyrics");
const rhymesTitle = document.getElementById("rhymes-title");
const rhymeList = document.getElementById("rhymes");

let rhymingBarIndex = 0;
let rhymeTimer = null;
let latestRequestNumber = 0;

export function renderLyrics() {
  lyricList.replaceChildren(...project.bars.map(createLyric));
  loadRhymes();
}

function createLyric(bar, barIndex) {
  const input = createElement("input", {
    className: "lyric-input",
    type: "text",
    value: bar.lyrics,
    placeholder: `Mesure ${barIndex + 1}`,
    autocomplete: "off",
    "data-focus-key": `lyric-${barIndex}`,
    "aria-label": `Paroles de la mesure ${barIndex + 1}`,
  });
  const steps = createElement("div", { className: "step-list", style: `--step-count: ${bar.stepCount}` });
  const count = createElement("div", { className: "lyric-count" });

  const adjustCount = (change) => {
    bar.syllableAdjustment += change;
    renderCount();
    scheduleSave();
  };
  const verdict = createElement("span");
  count.append(
    createIconButton("minus", "Compter une syllabe de moins", () => adjustCount(-1)),
    createIconButton("plus", "Compter une syllabe de plus", () => adjustCount(1)),
    verdict,
  );

  function renderCount() {
    const syllables = splitSyllables(bar.lyrics);
    const writtenCount = Math.max(0, syllables.length + bar.syllableAdjustment);
    const missingCount = countSyllables(bar) - writtenCount;
    const remaining = [...syllables];
    steps.replaceChildren(
      ...bar.cells.map((cell, step) => createElement("span", { className: getStepClasses(bar, step), "data-step": `${barIndex}-${step}` }, (cell.stress && remaining.shift()) || "")),
    );
    count.classList.toggle("is-off", writtenCount > 0 && missingCount !== 0);
    count.classList.toggle("is-right", writtenCount > 0 && missingCount === 0);
    verdict.textContent = describeCount(writtenCount, missingCount);
  }

  input.addEventListener("input", () => {
    bar.lyrics = input.value;
    bar.syllableAdjustment = 0;
    renderCount();
    scheduleSave();
    scheduleRhymes(barIndex);
  });
  input.addEventListener("focus", () => {
    if (bar.lyrics.trim()) scheduleRhymes(barIndex);
  });
  renderCount();
  return createElement("div", { className: "lyric" }, input, steps, count);
}

function describeCount(writtenCount, missingCount) {
  const gap = `${Math.abs(missingCount)} syllabe${Math.abs(missingCount) > 1 ? "s" : ""}`;
  if (!writtenCount) return `${gap} à remplir`;
  if (missingCount > 0) return `Ajoute ${gap}`;
  if (missingCount < 0) return `Enlève ${gap}`;
  return "Ça rentre";
}

// Rimes

function scheduleRhymes(barIndex) {
  rhymingBarIndex = barIndex;
  clearTimeout(rhymeTimer);
  rhymeTimer = setTimeout(loadRhymes, RHYME_DELAY_MS);
}

/** Cherche les rimes de la dernière ligne écrite, assez courtes pour tenir dans la mesure suivante. */
async function loadRhymes() {
  const requestNumber = ++latestRequestNumber;
  const line = project.bars[rhymingBarIndex].lyrics.trim();
  if (!line) {
    rhymesTitle.textContent = "Écris une ligne : ses rimes s'affichent ici";
    rhymeList.replaceChildren();
    return;
  }
  const targetBar = project.bars[(rhymingBarIndex + 1) % BAR_COUNT];
  const parameters = new URLSearchParams({ q: line.slice(-200), max_syll: Math.min(12, Math.max(1, countSyllables(targetBar))), per_group: RHYMES_PER_GROUP });
  let groups;
  try {
    const response = await fetch(`/api/rhymes?${parameters}`);
    if (!response.ok) throw new Error(response.statusText);
    ({ groups } = await response.json());
  } catch {
    if (requestNumber === latestRequestNumber) rhymesTitle.textContent = "Rimes indisponibles : relance python -m rhymefinder";
    return;
  }
  if (requestNumber !== latestRequestNumber) return;
  const rhymes = groups
    .flatMap((group) => group.results)
    .filter((rhyme) => rhyme.sound >= MIN_SOUND)
    .sort((first, second) => second.score - first.score)
    .slice(0, MAX_RHYMES);
  const targetName = `la mesure ${((rhymingBarIndex + 1) % BAR_COUNT) + 1}`;
  rhymesTitle.textContent = rhymes.length ? `Clique une rime pour finir ${targetName}` : "Aucune rime trouvée pour cette ligne";
  rhymeList.replaceChildren(
    ...rhymes.map((rhyme, index) => createElement("button", { className: "ghost-button", style: `--index: ${index}`, title: rhyme.definition ?? "", onclick: () => insertRhyme(targetBar, rhyme.text) }, rhyme.text)),
  );
}

function insertRhyme(bar, rhyme) {
  const barIndex = project.bars.indexOf(bar);
  bar.lyrics = `${bar.lyrics.trim()} ${rhyme}`.trim();
  bar.syllableAdjustment = 0;
  lyricList.children[barIndex].replaceWith(createLyric(bar, barIndex));
  scheduleSave();
}
