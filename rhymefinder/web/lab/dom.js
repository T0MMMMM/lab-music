const TOAST_BASE_MS = 2500;
const TOAST_MS_PER_LETTER = 55;
let toastTimer = null;

/** Tracés des icônes, dessinés dans un carré de 24 et colorés par le texte. */
const ICON_PATHS = {
  back: "M6 5v14M19 5.5v13L9 12z",
  loop: "M17 2.5l3.5 3.5L17 9.5M3.5 11V9a3 3 0 0 1 3-3h14M7 21.5l-3.5-3.5L7 14.5M20.5 13v2a3 3 0 0 1-3 3h-14",
  metronome: "M9 3h6l4 18H5zM6.3 15h11.4M12 15l6.5-9",
  mixer: "M5 4v7M5 15v5M12 4v3M12 11v9M19 4v9M19 17v3M3 13h4M10 9h4M17 15h4",
  tuning: "M12 3v18M7.5 7v10M3 10v4M16.5 7v10M21 10v4",
  dice: "M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM8 8h.01M16 8h.01M12 12h.01M8 16h.01M16 16h.01",
  star: "M12 3.5l2.7 5.5 6 .9-4.35 4.2 1.05 6L12 17.25 6.6 20.1l1.05-6L3.3 9.9l6-.9z",
  more: "M5 12h.01M12 12h.01M19 12h.01",
  download: "M12 3v12M7 10.5l5 5 5-5M4 20.5h16",
  upload: "M12 16V4M7 8.5l5-5 5 5M4 20.5h16",
  trash: "M4 6.5h16M9 6V3.5h6V6M6 6.5l1 14h10l1-14M10 10.5v6M14 10.5v6",
  undo: "M8 4L3.5 8.5 8 13M4 8.5h10a6 6 0 0 1 0 12h-4",
  folder: "M3 6.5a2 2 0 0 1 2-2h4l2.5 3H19a2 2 0 0 1 2 2v8.5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z",
  bookmark: "M6 3.5h12v17l-6-4.5-6 4.5z",
  microphone: "M12 3a3 3 0 0 1 3 3v5a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3zM5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21",
  chevron: "M6 9.5l6 6 6-6",
  ear: "M7 10a5.5 5.5 0 1 1 9.5 3.7c-1.3 1.4-2 2.2-2 4a3 3 0 0 1-5.7 1.3M10 10.5a2.5 2.5 0 1 1 4 2",
  copy: "M9 8.5h11v12H9zM15 8.5v-5H4v12h5",
  notes: "M9 18V5.5l11-2.5v12.5M9 18a2.75 2.75 0 1 1-5.5 0A2.75 2.75 0 0 1 9 18zM20 15.5a2.75 2.75 0 1 1-5.5 0 2.75 2.75 0 0 1 5.5 0z",
  text: "M4 6h16M4 12h16M4 18h9",
  close: "M5 5l14 14M19 5L5 19",
  minus: "M6 12h12",
  plus: "M6 12h12M12 6v12",
  any: "M3 17c4 0 4.5-10 9-10M17 4l4 3-4 3M12 7h9M3 7c4 0 4.5 10 9 10h9M17 14l4 3-4 3",
  flat: "M3 12h4l3-1.5 4 3 3-1.5h4",
  down: "M3 5.5c7 0 7 13 18 13",
  up: "M3 18.5c11 0 11-13 18-13",
  arch: "M3 18.5c4.5-17 13.5-17 18 0",
  wave: "M2.5 12c3.2-10 6.3-10 9.5 0s6.3 10 9.5 0",
};

/**
 * @param {string} tagName
 * @param {object} [properties] propriétés de l'élément ; les clés avec un tiret deviennent des attributs
 * @param {...(Node|string)} children
 * @returns {HTMLElement}
 */
export function createElement(tagName, properties = {}, ...children) {
  const element = document.createElement(tagName);
  for (const [name, value] of Object.entries(properties)) {
    if (name.includes("-")) element.setAttribute(name, value);
    else element[name] = value;
  }
  if (tagName === "button") element.type = "button";
  element.append(...children);
  return element;
}

function createSvg(paths) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.classList.add("icon");
  paths.forEach(({ className, shape }) => {
    const path = document.createElementNS(svg.namespaceURI, "path");
    path.setAttribute("d", shape);
    if (className) path.classList.add(className);
    svg.append(path);
  });
  return svg;
}

/**
 * @param {string} name clé de ICON_PATHS
 * @returns {SVGElement}
 */
export function createIcon(name) {
  const icon = createSvg([{ shape: ICON_PATHS[name] }]);
  icon.classList.add(`icon--${name}`);
  return icon;
}

/** Cadenas en deux morceaux, pour que l'anse puisse s'ouvrir et se fermer. */
export function createLockIcon() {
  return createSvg([
    { shape: "M5 11h14v9.5H5z" },
    { shape: "M8 11V7.5a4 4 0 0 1 8 0V11", className: "icon__shackle" },
  ]);
}

/**
 * Bouton rond réduit à une icône ; le libellé sert de bulle et aux lecteurs d'écran.
 * @param {string|SVGElement} icon
 * @param {string} label
 * @param {() => void} onclick
 * @returns {HTMLButtonElement}
 */
export function createIconButton(icon, label, onclick) {
  return createElement("button", { className: "round-button", title: label, "aria-label": label, onclick }, typeof icon === "string" ? createIcon(icon) : icon);
}

/** Dessine les icônes déclarées dans le HTML avec data-icon. */
export function renderStaticIcons() {
  document.querySelectorAll("[data-icon]").forEach((element) => element.prepend(createIcon(element.dataset.icon)));
}

/**
 * Prépare un canvas à la taille réelle de l'écran.
 * @param {HTMLCanvasElement} canvas
 * @returns {{context: CanvasRenderingContext2D, width: number, height: number}}
 */
export function prepareCanvas(canvas) {
  const { clientWidth: width, clientHeight: height } = canvas;
  const scale = window.devicePixelRatio;
  if (canvas.width !== Math.round(width * scale) || canvas.height !== Math.round(height * scale)) {
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
  }
  const context = canvas.getContext("2d");
  context.setTransform(scale, 0, 0, scale, 0, 0);
  context.clearRect(0, 0, width, height);
  return { context, width, height };
}

/**
 * @param {string} name nom d'une variable CSS de couleur, sans le préfixe
 * @returns {string}
 */
export const getColor = (name) => getComputedStyle(document.documentElement).getPropertyValue(`--color-${name}`);

/**
 * @param {string} message reste affiché plus longtemps s'il est long
 */
export function showToast(message) {
  const toast = document.getElementById("toast");
  toast.textContent = message;
  toast.classList.add("is-visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("is-visible"), TOAST_BASE_MS + message.length * TOAST_MS_PER_LETTER);
}
