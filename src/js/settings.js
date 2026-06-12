// Settings panel: lists recorded sessions from the database, lets the user
// pick one, set the per-transition duration, and start/stop the replay.
// Sessions are re-fetched every time the panel opens.

const STEP_DEFAULT_S = 3;

export function createSettingsPanel({ player }) {
  const openBtn = document.getElementById("settings-toggle");
  const panel = document.getElementById("settings-panel");
  const closeBtn = document.getElementById("settings-close");
  const list = document.getElementById("session-list");
  const slider = document.getElementById("replay-step");
  const sliderLabel = document.getElementById("replay-step-label");
  const playBtn = document.getElementById("replay-play");

  let selectedId = null;

  function stepMs() {
    return parseFloat(slider.value) * 1000;
  }

  function updateSliderLabel() {
    sliderLabel.textContent = `${slider.value}s / step`;
  }

  function updatePlayButton() {
    playBtn.textContent = player.playing ? "Stop" : "Play";
    playBtn.disabled = !player.playing && selectedId === null;
  }

  // ---- Session list ---- //

  function message(text) {
    list.replaceChildren();
    const li = document.createElement("li");
    li.className = "px-3 py-2 text-neutral-500";
    li.textContent = text;
    list.appendChild(li);
  }

  function formatDuration(ms) {
    const totalMin = Math.round(ms / 60000);
    if (totalMin < 1) return "<1 min";
    if (totalMin < 60) return `${totalMin} min`;
    return `${Math.floor(totalMin / 60)}h ${String(totalMin % 60).padStart(2, "0")}m`;
  }

  function sessionLabel(s) {
    const date = new Date(s.startedAt);
    const day = date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
    const time = date.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", hour12: false });
    const parts = [`${day} · ${time}`];
    if (s.endedAt) parts.push(formatDuration(s.endedAt - s.startedAt));
    parts.push(`${s.colorCount} ${s.colorCount === 1 ? "color" : "colors"}`);
    parts.push(`${s.sampleCount} ${s.sampleCount === 1 ? "sample" : "samples"}`);
    return parts.join(" · ");
  }

  function renderSessions(sessions) {
    list.replaceChildren();
    for (const session of sessions) {
      const li = document.createElement("li");
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className =
        "session-row w-full cursor-pointer px-3 py-2 text-left hover:bg-white/60";
      btn.textContent = sessionLabel(session);
      btn.addEventListener("click", () => select(session.sessionId, btn));
      li.appendChild(btn);
      list.appendChild(li);
    }
  }

  function select(sessionId, btn) {
    selectedId = sessionId;
    for (const row of list.querySelectorAll(".session-row")) {
      row.classList.toggle("bg-white", row === btn);
    }
    updatePlayButton();
  }

  async function fetchSessions() {
    message("loading…");
    try {
      const res = await fetch("/api/sessions");
      if (!res.ok) {
        message(res.status === 503 ? "database unreachable" : "failed to load sessions");
        return;
      }
      const { sessions } = await res.json();
      selectedId = null;
      updatePlayButton();
      sessions.length === 0 ? message("no recordings yet") : renderSessions(sessions);
    } catch {
      message("failed to load sessions");
    }
  }

  // ---- Play / stop ---- //

  async function onPlayClick() {
    if (player.playing) {
      player.stop();
      return;
    }
    try {
      const res = await fetch(`/api/sessions/${selectedId}/samples`);
      if (!res.ok) {
        message("database unreachable");
        return;
      }
      const { samples } = await res.json();
      if (samples.length === 0) {
        message("session has no samples");
        return;
      }
      player.play(samples, stepMs());
      close();
    } catch {
      message("failed to load samples");
    }
  }

  // ---- Open / close ---- //

  function open() {
    panel.classList.remove("hidden");
    fetchSessions();
  }

  function close() {
    panel.classList.add("hidden");
  }

  openBtn.addEventListener("click", () => {
    panel.classList.contains("hidden") ? open() : close();
  });
  closeBtn.addEventListener("click", close);
  playBtn.addEventListener("click", onPlayClick);
  slider.addEventListener("input", () => {
    updateSliderLabel();
    player.setStepMs(stepMs());
  });

  slider.value = String(STEP_DEFAULT_S);
  updateSliderLabel();
  updatePlayButton();

  return { onPlayerChange: updatePlayButton };
}
