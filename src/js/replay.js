// Replay player: shows a recorded session in the bottom layer. Two modes —
// "flow" loops the samples forever, lerping via plain CSS (each swatch's
// transition-duration is the step time, so swapping backgroundColor animates
// in OKLab); "strip" is static: one vertical column per sample, side by
// side, each column stacking that sample's colors. Owns the layer and the
// height toggle (#replay-height-toggle).

import { renderSwatches } from "./swatches.js";

// strip / half / full, relative to the stage (not the viewport) so the layer
// compresses with everything else when the menu is open. Clicks ping-pong
// through this list starting at half, so every state is one click from half.
const HEIGHTS = ["h-16", "h-1/2", "h-full"];
const HALF = 1;

export function createReplayPlayer({ onChange = () => {} } = {}) {
  const layer = document.getElementById("replay-layer");
  const heightToggle = document.getElementById("replay-height-toggle");

  let samples = null;
  let mode = "flow";
  let index = 0;
  let stepMs = 0;
  let timer = null;
  let heightIndex = HALF;
  let heightDir = 1;

  function state() {
    return { playing: samples !== null };
  }

  function applyHeight() {
    layer.classList.remove(...HEIGHTS);
    layer.classList.add(HEIGHTS[heightIndex]);
  }

  function applyTransition() {
    for (const swatch of layer.children) {
      swatch.style.transitionDuration = `${stepMs}ms`;
    }
  }

  function step() {
    index = (index + 1) % samples.length;
    renderSwatches(layer, samples[index].colors);
  }

  function startTimer() {
    clearInterval(timer);
    timer = samples.length > 1 ? setInterval(step, stepMs) : null;
  }

  function renderStrip() {
    for (const sample of samples) {
      const col = document.createElement("div");
      col.className = "flex flex-1 flex-col";
      renderSwatches(col, sample.colors);
      layer.appendChild(col);
    }
  }

  function play(newSamples, newStepMs, newMode = "flow") {
    samples = newSamples;
    mode = newMode;
    index = 0;
    stepMs = newStepMs;
    heightIndex = HALF;
    heightDir = 1;
    applyHeight();
    layer.replaceChildren(); // flow and strip leave different DOM shapes behind
    if (mode === "strip") {
      renderStrip();
    } else {
      renderSwatches(layer, samples[0].colors);
      applyTransition();
      startTimer();
    }
    layer.classList.replace("hidden", "flex");
    heightToggle.classList.remove("hidden");
    onChange(state());
  }

  function stop() {
    clearInterval(timer);
    timer = null;
    samples = null;
    layer.classList.replace("flex", "hidden");
    heightToggle.classList.add("hidden");
    onChange(state());
  }

  function setStepMs(ms) {
    stepMs = ms;
    if (samples === null || mode === "strip") return;
    applyTransition();
    startTimer();
  }

  // Switch flow <-> strip on the already-loaded samples, no re-fetch. Safe to
  // call while stopped; it just records the mode for the next play().
  function setMode(newMode) {
    if (newMode === mode) return;
    mode = newMode;
    if (samples === null) return;
    clearInterval(timer);
    timer = null;
    layer.replaceChildren();
    if (mode === "strip") {
      renderStrip();
    } else {
      index = 0;
      renderSwatches(layer, samples[0].colors);
      applyTransition();
      startTimer();
    }
  }

  function cycleHeight() {
    heightIndex += heightDir;
    if (heightIndex === 0 || heightIndex === HEIGHTS.length - 1) {
      heightDir = -heightDir;
    }
    applyHeight();
  }

  heightToggle.addEventListener("click", cycleHeight);

  return {
    play,
    stop,
    setStepMs,
    setMode,
    get playing() {
      return samples !== null;
    },
  };
}
