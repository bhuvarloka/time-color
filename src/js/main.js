// Real-time dominant-color extraction from the webcam:
// sampleFrame -> medianCut -> renderColors, on a throttled rAF loop.
// A toggleable recorder persists the palette every RECORD_INTERVAL_MS.

import { sampleFrame, medianCut } from "./palette.js";
import { createRecorder } from "./recorder.js";

// ---- Tunables ---- //

// Downscale so median-cut quantizes ~3k pixels instead of ~900k.
const SAMPLE_W = 64;
const SAMPLE_H = 48;
const FRAME_INTERVAL = 120; // ms between extractions; faster costs CPU for no visible gain
const RECORD_INTERVAL_MS = 1 * 60 * 1000; // time between persisted samples while recording

// ---- DOM ---- //

const video = document.getElementById("video");
const canvas = document.getElementById("sample-canvas");
const ctx = canvas.getContext("2d", { willReadFrequently: true });
const colorRow = document.getElementById("color-row");
const countInput = document.getElementById("color-count");
const minusBtn = document.getElementById("count-minus");
const plusBtn = document.getElementById("count-plus");
const recordBtn = document.getElementById("record-toggle");
const recordStatus = document.getElementById("record-status");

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
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: true });
    video.srcObject = stream;
    await video.play();
    showFeed();
    running = true;
    requestAnimationFrame(loop);
  } catch (err) {
    console.error("Could not start camera:", err);
  }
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

  const pixels = sampleFrame(ctx, video, SAMPLE_W, SAMPLE_H);
  const colors = medianCut(pixels, colorCount);
  renderColors(colors, renderTarget);
}

// ---- Recording ---- //

const recorder = createRecorder({
  video,
  ctx,
  sampleW: SAMPLE_W,
  sampleH: SAMPLE_H,
  intervalMs: RECORD_INTERVAL_MS,
  getColorCount: () => colorCount,
  onChange: onRecorderChange,
});

let statusTimer = null;
let recordingState = { recording: false, startedAt: 0, sampleCount: 0 };

function onRecorderChange(state) {
  recordingState = state;
  recordBtn.classList.toggle("recording", state.recording);
  recordStatus.classList.toggle("hidden", !state.recording);

  // The palette is frozen for the whole session so replay can reproduce it.
  minusBtn.disabled = state.recording;
  plusBtn.disabled = state.recording;
  countInput.disabled = state.recording;

  clearInterval(statusTimer);
  statusTimer = null;
  if (state.recording) {
    updateStatus();
    statusTimer = setInterval(updateStatus, 1000);
  }
}

function updateStatus() {
  const elapsed = Math.floor((Date.now() - recordingState.startedAt) / 1000);
  const h = Math.floor(elapsed / 3600);
  const m = String(Math.floor((elapsed % 3600) / 60)).padStart(2, "0");
  const s = String(elapsed % 60).padStart(2, "0");
  recordStatus.textContent = `${h}:${m}:${s} · ${recordingState.sampleCount}`;
}

// ---- Wiring ---- //

hideFeed();
startCamera();

document.addEventListener("keydown", (e) => {
  if (e.key === "v" || e.key === "V") toggleFeed();
});

function setCount(n) {
  colorCount = clampCount(n);
  countInput.value = String(colorCount);
  // Next frame picks up the new count; no camera restart needed.
}

countInput.addEventListener("change", () => {
  setCount(parseInt(countInput.value, 10));
});

minusBtn.addEventListener("click", () => setCount(colorCount - 1));
plusBtn.addEventListener("click", () => setCount(colorCount + 1));

recordBtn.addEventListener("click", () => recorder.toggle());
