// Replay player: plays a recorded session's samples in the bottom layer,
// looping forever. The lerp is plain CSS — each swatch's transition-duration
// is set to the step time, so swapping backgroundColor animates in OKLab.
// Owns the layer and the white height-toggle circle (#replay-height-toggle).

import { renderSwatches } from "./swatches.js";

// strip / half / full; clicks ping-pong through this list starting at half,
// so every state is one click away from half.
const HEIGHTS = ["h-16", "h-[50vh]", "h-screen"];
const HALF = 1;

export function createReplayPlayer({ onChange = () => {} } = {}) {
  const layer = document.getElementById("replay-layer");
  const heightToggle = document.getElementById("replay-height-toggle");

  let samples = null;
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

  function play(newSamples, newStepMs) {
    samples = newSamples;
    index = 0;
    stepMs = newStepMs;
    heightIndex = HALF;
    heightDir = 1;
    applyHeight();
    renderSwatches(layer, samples[0].colors);
    applyTransition();
    layer.classList.replace("hidden", "flex");
    heightToggle.classList.remove("hidden");
    startTimer();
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
    if (samples === null) return;
    applyTransition();
    startTimer();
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
    get playing() {
      return samples !== null;
    },
  };
}
