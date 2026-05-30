// Real-time dominant-color extraction from the webcam:
// sampleFrame -> medianCut -> renderColors, on a throttled rAF loop.

// ---- Tunables ---- //

// Downscale so median-cut quantizes ~3k pixels instead of ~900k.
const SAMPLE_W = 64;
const SAMPLE_H = 48;
const FRAME_INTERVAL = 120; // ms between extractions; faster costs CPU for no visible gain

// ---- DOM ---- //

const video = document.getElementById("video");
const canvas = document.getElementById("sample-canvas");
const ctx = canvas.getContext("2d", { willReadFrequently: true });
const colorRow = document.getElementById("color-row");
const startBtn = document.getElementById("start-btn");
const countInput = document.getElementById("color-count");
const statusEl = document.getElementById("status");

canvas.width = SAMPLE_W;
canvas.height = SAMPLE_H;

// ---- State ---- //

const renderTarget = { row: colorRow, root: document.documentElement };

let colorCount = clampCount(parseInt(countInput.value, 10));
let running = false;
let lastFrame = 0;

function clampCount(n) {
  if (Number.isNaN(n)) return 1;
  return Math.min(8, Math.max(1, n));
}

// ---- Capture ---- //

async function startCamera() {
  startBtn.disabled = true;
  setStatus("Requesting camera…");
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: true });
    video.srcObject = stream;
    await video.play();
    setStatus("");
    showFeed();
    running = true;
    requestAnimationFrame(loop);
  } catch (err) {
    startBtn.disabled = false;
    setStatus(cameraErrorMessage(err));
  }
}

function cameraErrorMessage(err) {
  switch (err && err.name) {
    case "NotAllowedError":
    case "SecurityError":
      return "Camera permission denied.";
    case "NotFoundError":
    case "DevicesNotFoundError":
      return "No camera found.";
    case "NotReadableError":
      return "Camera is in use by another app.";
    default:
      return "Could not start camera: " + (err && err.message);
  }
}

function setStatus(msg) {
  statusEl.textContent = msg;
}

// ---- Feed visibility ---- //

function showFeed() {
  video.classList.remove("hidden");
}

function hideFeed() {
  video.classList.add("hidden");
}

function toggleFeed() {
  video.classList.toggle("hidden");
}

function sampleFrame(ctx, source) {
  ctx.drawImage(source, 0, 0, SAMPLE_W, SAMPLE_H);
  return ctx.getImageData(0, 0, SAMPLE_W, SAMPLE_H).data;
}

// ---- sRGB to OKLab ---- //

function srgbToOklab(r, g, b) {
  const lr = srgbToLinear(r / 255);
  const lg = srgbToLinear(g / 255);
  const lb = srgbToLinear(b / 255);

  const l = 0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb;
  const m = 0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb;
  const s = 0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb;

  const l_ = Math.cbrt(l);
  const m_ = Math.cbrt(m);
  const s_ = Math.cbrt(s);

  return [
    0.2104542553 * l_ + 0.793617785 * m_ - 0.0040720468 * s_,
    1.9779984951 * l_ - 2.428592205 * m_ + 0.4505937099 * s_,
    0.0259040371 * l_ + 0.7827717662 * m_ - 0.808675766 * s_,
  ];
}

function srgbToLinear(c) {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function oklabToCss([L, a, b]) {
  const C = Math.sqrt(a * a + b * b);
  let h = (Math.atan2(b, a) * 180) / Math.PI;
  if (h < 0) h += 360;
  return `oklch(${(L * 100).toFixed(2)}% ${C.toFixed(4)} ${h.toFixed(2)})`;
}

// ---- Median-cut quantization ---- //

// Quantizes in OKLab (perceptually uniform) so splits and averages track how
// colors look. Returns up to `n` colors as { css, count }, ordered most→least
// populous so swatch positions stay stable between frames.
function medianCut(rgba, n) {
  const pixels = [];
  for (let i = 0; i < rgba.length; i += 4) {
    if (rgba[i + 3] < 128) continue; // skip transparent
    pixels.push(srgbToOklab(rgba[i], rgba[i + 1], rgba[i + 2]));
  }
  if (pixels.length === 0) return [{ css: "oklch(0% 0 0)", count: 0 }];

  let boxes = [pixels];

  while (boxes.length < n) {
    let target = -1;
    let targetRange = -1;
    let targetChannel = 0;
    for (let b = 0; b < boxes.length; b++) {
      if (boxes[b].length < 2) continue;
      const { channel, range } = widestChannel(boxes[b]);
      if (range > targetRange) {
        targetRange = range;
        target = b;
        targetChannel = channel;
      }
    }
    if (target === -1) break;

    const box = boxes[target];
    box.sort((a, b) => a[targetChannel] - b[targetChannel]);
    const mid = box.length >> 1;
    boxes.splice(target, 1, box.slice(0, mid), box.slice(mid));
  }

  const colors = boxes.map((box) => {
    let L = 0,
      a = 0,
      b = 0;
    for (const p of box) {
      L += p[0];
      a += p[1];
      b += p[2];
    }
    const len = box.length;
    return { css: oklabToCss([L / len, a / len, b / len]), count: len };
  });

  colors.sort((a, b) => b.count - a.count);
  return colors;
}

// L spans [0,1] while a/b span ~[-0.4,0.4], so down-weight L before comparing.
const L_WEIGHT = 0.4;

function widestChannel(box) {
  let rMin = Infinity,
    rMax = -Infinity,
    gMin = Infinity,
    gMax = -Infinity,
    bMin = Infinity,
    bMax = -Infinity;
  for (const p of box) {
    if (p[0] < rMin) rMin = p[0];
    if (p[0] > rMax) rMax = p[0];
    if (p[1] < gMin) gMin = p[1];
    if (p[1] > gMax) gMax = p[1];
    if (p[2] < bMin) bMin = p[2];
    if (p[2] > bMax) bMax = p[2];
  }
  const rRange = (rMax - rMin) * L_WEIGHT;
  const gRange = gMax - gMin;
  const bRange = bMax - bMin;
  if (rRange >= gRange && rRange >= bRange)
    return { channel: 0, range: rRange };
  if (gRange >= bRange) return { channel: 1, range: gRange };
  return { channel: 2, range: bRange };
}

// ---- Render ---- //

function renderColors(colors, { row, root }) {
  // Rebuild divs only on count change; otherwise just recolor existing ones.
  if (colors.length !== row.childElementCount) {
    row.replaceChildren();
    for (let i = 0; i < colors.length; i++) {
      const div = document.createElement("div");
      div.className = "swatch";
      row.appendChild(div);
    }
  }

  const children = row.children;
  for (let i = 0; i < colors.length; i++) {
    children[i].style.backgroundColor = colors[i].css;
    root.style.setProperty(`--color-${i + 1}`, colors[i].css);
  }

  // Clear stale vars left by a previous, larger N.
  for (let i = colors.length; i < 8; i++) {
    root.style.removeProperty(`--color-${i + 1}`);
  }
}

// ---- Loop ---- //

function loop(timestamp) {
  if (!running) return;
  requestAnimationFrame(loop);

  if (timestamp - lastFrame < FRAME_INTERVAL) return;
  lastFrame = timestamp;

  if (video.readyState < 2) return; // not enough data yet

  const pixels = sampleFrame(ctx, video);
  const colors = medianCut(pixels, colorCount);
  renderColors(colors, renderTarget);
}

// ---- Wiring ---- //

hideFeed();
startBtn.addEventListener("click", startCamera);

document.addEventListener("keydown", (e) => {
  if (e.key === "v" || e.key === "V") toggleFeed();
});

countInput.addEventListener("change", () => {
  colorCount = clampCount(parseInt(countInput.value, 10));
  countInput.value = String(colorCount);
  // Next frame picks up the new count; no camera restart needed.
});
