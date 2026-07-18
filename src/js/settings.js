// Replay section of the menu: lists recorded sessions from the database,
// lets the user pick one, choose a mode — flow (timed continuous replay) or
// strip (every sample side by side, static) — set the flow step duration,
// and start/stop the player. Sessions are fetched once at startup and cached;
// opening the menu or switching modes never re-fetches. main.js calls
// refresh() after a recording stops so the new session shows up.

const STEP_DEFAULT_S = 3;

export function createSettingsPanel({ player }) {
  const toggleBtn = document.getElementById("settings-toggle");
  const panel = document.getElementById("settings-panel");
  const list = document.getElementById("session-list");
  const flowBtn = document.getElementById("mode-flow");
  const stripBtn = document.getElementById("mode-strip");
  const stepRow = document.getElementById("step-row");
  const slider = document.getElementById("replay-step");
  const sliderLabel = document.getElementById("replay-step-label");
  const playBtn = document.getElementById("replay-play");

  let selectedId = null;
  let mode = "flow";

  function stepMs() {
    return parseFloat(slider.value) * 1000;
  }

  function updateSliderLabel() {
    sliderLabel.textContent = `${slider.value}s`;
  }

  function updatePlayButton() {
    playBtn.textContent = player.playing ? "STOP" : "PLAY";
    playBtn.disabled = !player.playing && selectedId === null;
  }

  // ---- Mode ---- //

  function setMode(m) {
    mode = m;
    flowBtn.classList.toggle("selected", m === "flow");
    stripBtn.classList.toggle("selected", m === "strip");
    stepRow.classList.toggle("hidden", m === "strip");
    player.setMode(m); // live-switch a running replay; no-op if stopped
  }

  // ---- Session list ---- //

  function message(text) {
    list.replaceChildren();
    const li = document.createElement("li");
    li.className = "session-row opacity-40";
    li.textContent = text;
    list.appendChild(li);
  }

  function formatDuration(ms) {
    const totalMin = Math.round(ms / 60000);
    if (totalMin < 1) return "<1 min";
    if (totalMin < 60) return `${totalMin} min`;
    return `${Math.floor(totalMin / 60)}h ${String(totalMin % 60).padStart(2, "0")}m`;
  }

  function sessionWhen(s) {
    const date = new Date(s.startedAt);
    const day = date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
    const time = date.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", hour12: false });
    return `${day} · ${time}`;
  }

  function sessionMeta(s) {
    const parts = [];
    if (s.endedAt) parts.push(formatDuration(s.endedAt - s.startedAt));
    parts.push(`${s.colorCount} ${s.colorCount === 1 ? "color" : "colors"}`);
    parts.push(`${s.sampleCount} ${s.sampleCount === 1 ? "sample" : "samples"}`);
    return parts.join(" · ");
  }

  function renderSessions(sessions) {
    list.replaceChildren();
    for (const session of sessions) {
      const li = document.createElement("li");
      li.className = "flex items-center gap-3";
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "session-row menu-opt min-w-0 flex-1";
      const when = document.createElement("span");
      when.textContent = sessionWhen(session);
      const meta = document.createElement("span");
      meta.className = "text-xs font-bold tracking-widest whitespace-nowrap opacity-60";
      meta.textContent = sessionMeta(session);
      btn.append(when, meta);
      btn.addEventListener("click", () => select(session.sessionId, btn));

      const del = document.createElement("button");
      del.type = "button";
      del.className = "menu-opt shrink-0 text-2xl leading-none";
      del.setAttribute("aria-label", "Delete session");
      del.textContent = "×"; // ×
      del.addEventListener("click", () => removeSession(session.sessionId, li));

      li.append(btn, del);
      list.appendChild(li);
    }
  }

  async function removeSession(sessionId, li) {
    if (!confirm("Delete this recording? This can't be undone.")) return;
    try {
      const res = await fetch(`/api/sessions/${sessionId}`, { method: "DELETE" });
      if (!res.ok) return message("failed to delete");
      if (selectedId === sessionId) {
        selectedId = null;
        updatePlayButton();
      }
      li.remove();
      if (list.children.length === 0) message("no recordings yet");
    } catch {
      message("failed to delete");
    }
  }

  function select(sessionId, btn) {
    selectedId = sessionId;
    for (const row of list.querySelectorAll(".session-row")) {
      row.classList.toggle("selected", row === btn);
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
      player.play(samples, stepMs(), mode);
      // Leave the menu open — the replay shows in the stage above it.
    } catch {
      message("failed to load samples");
    }
  }

  // ---- Open / close ---- //

  // Not an overlay: the drawer's height animates open and the flex stage
  // above it shrinks to match, so the colors compress into the top half.
  const OPEN = ["h-1/2", "border-t", "border-white/25"];

  function isOpen() {
    return !panel.classList.contains("h-0");
  }

  function open() {
    panel.classList.remove("h-0");
    panel.classList.add(...OPEN);
    toggleBtn.textContent = "CLOSE";
    toggleBtn.classList.add("selected");
  }

  function close() {
    panel.classList.remove(...OPEN);
    panel.classList.add("h-0");
    toggleBtn.textContent = "MENU";
    toggleBtn.classList.remove("selected");
  }

  // One trigger, one position: the same button opens and closes.
  toggleBtn.addEventListener("click", () => (isOpen() ? close() : open()));
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && isOpen()) close();
  });
  flowBtn.addEventListener("click", () => setMode("flow"));
  stripBtn.addEventListener("click", () => setMode("strip"));
  playBtn.addEventListener("click", onPlayClick);
  slider.addEventListener("input", () => {
    updateSliderLabel();
    player.setStepMs(stepMs());
  });

  slider.value = String(STEP_DEFAULT_S);
  updateSliderLabel();
  updatePlayButton();
  fetchSessions(); // once, at startup — cached until refresh()

  return { onPlayerChange: updatePlayButton, refresh: fetchSessions };
}
