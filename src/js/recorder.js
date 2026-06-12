// Session recorder: while active, captures the palette every intervalMs on
// its own setInterval — rAF stops in background tabs, timers don't — and
// POSTs it to the dev-server API, which owns durability (NDJSON + MongoDB).
// If the server itself is unreachable, payloads wait in localStorage and are
// retried on later ticks.

import { sampleFrame, medianCut } from "./palette.js";

const UNSENT_KEY = "time-color:unsent";

function loadUnsent() {
  try {
    return JSON.parse(localStorage.getItem(UNSENT_KEY)) ?? [];
  } catch {
    return [];
  }
}

function saveUnsent(queue) {
  localStorage.setItem(UNSENT_KEY, JSON.stringify(queue));
}

async function send(url, body) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${url} → ${res.status}`);
}

async function post(url, body) {
  await flushUnsent();
  try {
    await send(url, body);
  } catch {
    saveUnsent([...loadUnsent(), { url, body }]);
  }
}

async function flushUnsent() {
  let queue = loadUnsent();
  while (queue.length > 0) {
    try {
      await send(queue[0].url, queue[0].body);
    } catch {
      break;
    }
    queue = queue.slice(1);
    saveUnsent(queue);
  }
}

export function createRecorder({
  video,
  ctx,
  sampleW,
  sampleH,
  intervalMs,
  getColorCount,
  onChange,
}) {
  let sessionId = null;
  let colorCount = 0;
  let startedAt = 0;
  let sampleCount = 0;
  let timer = null;

  function state() {
    return { recording: sessionId !== null, startedAt, sampleCount };
  }

  function capture() {
    if (video.readyState < 2) return;
    const pixels = sampleFrame(ctx, video, sampleW, sampleH);
    const raw = medianCut(pixels, colorCount);
    const total = raw.reduce((sum, c) => sum + c.count, 0) || 1;
    const colors = raw.map((c) => ({
      css: c.css,
      weight: Number((c.count / total).toFixed(4)),
    }));
    sampleCount++;
    onChange(state());
    post("/api/samples", { sessionId, ts: Date.now(), colors });
  }

  function start() {
    sessionId = crypto.randomUUID();
    colorCount = getColorCount();
    startedAt = Date.now();
    sampleCount = 0;
    post("/api/session/start", { sessionId, startedAt, intervalMs, colorCount });
    capture(); // a session is never empty
    timer = setInterval(capture, intervalMs);
    onChange(state());
  }

  function stop() {
    clearInterval(timer);
    timer = null;
    post("/api/session/stop", { sessionId, endedAt: Date.now() });
    sessionId = null;
    onChange(state());
  }

  return {
    toggle() {
      sessionId === null ? start() : stop();
    },
    get recording() {
      return sessionId !== null;
    },
  };
}
