import { buildPrompt, extractAbc, mailtoUrl, PROVIDER_URLS, sendToModel } from "./handoff.js";
import { encodeMidiFile, midiFileName, notesFromEvents } from "./midi-file.js";
import { clampTempo, keyById, KEYS, noteName, TIME_SIGNATURES } from "./music.js";
import {
  activeProject,
  createProject,
  hasTake,
  loadState,
  saveState,
  touch,
} from "./projects.js";
import { closeHeldNotes, parseMidiMessage } from "./recorder.js";

const state = loadState();

const els = {
  projectList: document.getElementById("project-list"),
  name: document.getElementById("project-name"),
  key: document.getElementById("project-key"),
  time: document.getElementById("project-time"),
  tempo: document.getElementById("project-tempo"),
  midiStatus: document.getElementById("midi-status"),
  midiInput: document.getElementById("midi-input"),
  record: document.getElementById("btn-record"),
  stop: document.getElementById("btn-stop"),
  clock: document.getElementById("clock"),
  liveNote: document.getElementById("live-note"),
  eventLog: document.getElementById("event-log"),
  download: document.getElementById("btn-download"),
  copy: document.getElementById("btn-copy"),
  mail: document.getElementById("btn-mail"),
  send: document.getElementById("btn-send"),
  handoffStatus: document.getElementById("handoff-status"),
  prompt: document.getElementById("prompt-preview"),
  result: document.getElementById("result"),
  resultText: document.getElementById("result-text"),
  score: document.getElementById("score"),
  provider: document.getElementById("setting-provider"),
  apiUrl: document.getElementById("setting-url"),
  model: document.getElementById("setting-model"),
  apiKey: document.getElementById("setting-key"),
  mailTo: document.getElementById("setting-mail"),
};

const session = {
  recording: false,
  startedAt: 0,
  events: [],
  inputs: [],
  selectedInputId: "",
  access: null,
  clockTimer: 0,
  log: [],
};

function project() {
  return activeProject(state);
}

function persist() {
  saveState(state);
}

function fillSelect(select, options, valueKey, labelKey) {
  select.innerHTML = "";
  for (const option of options) {
    const el = document.createElement("option");
    el.value = option[valueKey];
    el.textContent = option[labelKey];
    select.appendChild(el);
  }
}

function formatClock(ms) {
  const total = Math.max(0, ms) / 1000;
  const minutes = Math.floor(total / 60);
  const seconds = total - minutes * 60;
  return minutes + ":" + seconds.toFixed(1).padStart(4, "0");
}

function setHandoffStatus(text) {
  els.handoffStatus.textContent = text;
}

function renderProjects() {
  els.projectList.innerHTML = "";
  const ordered = state.projects.slice().sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  for (const item of ordered) {
    const li = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.id = item.id;
    if (item.id === state.activeId) button.setAttribute("aria-current", "true");
    const title = document.createElement("span");
    title.textContent = item.name;
    const meta = document.createElement("small");
    const notes = notesFromEvents(item.events).length;
    const takeLabel = notes === 1 ? "1 note" : notes ? notes + " notes" : "empty";
    meta.textContent = keyById(item.keyId).label + " · " + item.timeSignature + " · " + item.tempo + " BPM · " + takeLabel;
    button.append(title, meta);
    button.addEventListener("click", () => selectProject(item.id));
    li.appendChild(button);
    els.projectList.appendChild(li);
  }
}

function renderProjectFields() {
  const current = project();
  els.name.value = current.name;
  els.key.value = current.keyId;
  els.time.value = current.timeSignature;
  els.tempo.value = String(current.tempo);
  els.prompt.value = hasTake(current) ? buildPrompt(current) : "";
  const ready = hasTake(current) && !session.recording;
  els.download.disabled = !ready;
  els.copy.disabled = !ready;
  els.mail.disabled = !ready;
  els.send.disabled = !ready || !state.settings.apiUrl || !state.settings.model;
  els.record.disabled = session.recording || !session.selectedInputId;
  els.stop.disabled = !session.recording;
  els.record.classList.toggle("is-recording", session.recording);
  els.record.textContent = session.recording ? "Recording" : "Record";
  if (!session.recording) els.clock.textContent = formatClock(project().durationMs || 0);
  document.getElementById("btn-new").disabled = session.recording;
  document.getElementById("btn-delete").disabled = session.recording || state.projects.length < 2;
  els.name.disabled = session.recording;
  els.key.disabled = session.recording;
  els.time.disabled = session.recording;
  els.tempo.disabled = session.recording;
}

function renderSettings() {
  els.provider.value = state.settings.provider;
  els.apiUrl.value = state.settings.apiUrl;
  els.model.value = state.settings.model;
  els.apiKey.value = state.settings.apiKey;
  els.mailTo.value = state.settings.mailTo;
}

function renderAll() {
  renderProjects();
  renderProjectFields();
  renderSettings();
}

function selectProject(id) {
  if (session.recording || id === state.activeId) return;
  state.activeId = id;
  persist();
  session.log = [];
  renderLog();
  els.liveNote.textContent = "Play the keyboard to confirm it is connected.";
  els.result.hidden = true;
  els.resultText.textContent = "";
  els.score.hidden = true;
  els.score.innerHTML = "";
  setHandoffStatus("");
  renderAll();
}

function updateActive(mutator) {
  const current = project();
  mutator(current);
  touch(current);
  persist();
  renderProjects();
  renderProjectFields();
}

function renderLog() {
  els.eventLog.innerHTML = "";
  for (const line of session.log) {
    const item = document.createElement("li");
    item.textContent = line;
    els.eventLog.appendChild(item);
  }
}

function rememberLog(text) {
  session.log.unshift(text);
  session.log = session.log.slice(0, 8);
  renderLog();
}

function onMidiMessage(event) {
  const parsed = parseMidiMessage(event.data, 0);
  if (!parsed) return;
  const label = parsed.type === "cc"
    ? "CC " + parsed.controller + " = " + parsed.value
    : noteName(parsed.note, project().keyId) + (parsed.type === "noteon" ? " on" : " off");
  els.liveNote.textContent = label;
  if (parsed.type === "noteon") rememberLog(label + " · vel " + parsed.velocity);

  if (!session.recording) return;
  const stamp = (event.timeStamp || performance.now()) - session.startedAt;
  parsed.t = Math.max(0, stamp);
  session.events.push(parsed);
}

function bindInput(input) {
  for (const item of session.inputs) item.onmidimessage = null;
  if (input) input.onmidimessage = onMidiMessage;
}

function refreshInputs() {
  const access = session.access;
  const inputs = access ? Array.from(access.inputs.values()) : [];
  session.inputs = inputs;
  els.midiInput.innerHTML = "";

  if (!inputs.length) {
    const option = document.createElement("option");
    option.value = "";
    option.textContent = "No MIDI keyboard found";
    els.midiInput.appendChild(option);
    els.midiInput.disabled = true;
    session.selectedInputId = "";
    bindInput(null);
    els.midiStatus.textContent = "Connect a MIDI keyboard, then reload or wait for it to appear.";
    renderProjectFields();
    return;
  }

  for (const input of inputs) {
    const option = document.createElement("option");
    option.value = input.id;
    option.textContent = input.name || "MIDI input";
    els.midiInput.appendChild(option);
  }
  els.midiInput.disabled = session.recording;
  const stillThere = inputs.some((input) => input.id === session.selectedInputId);
  session.selectedInputId = stillThere ? session.selectedInputId : inputs[0].id;
  els.midiInput.value = session.selectedInputId;
  const selected = inputs.find((input) => input.id === session.selectedInputId);
  bindInput(selected);
  els.midiStatus.textContent = inputs.length + (inputs.length === 1 ? " keyboard ready" : " inputs ready");
  renderProjectFields();
}

async function startMidi() {
  if (!navigator.requestMIDIAccess) {
    els.midiStatus.textContent = "This browser cannot use Web MIDI. Open Gurrakeys in Chrome or Edge.";
    showNoInput("MIDI unavailable");
    return;
  }
  try {
    session.access = await navigator.requestMIDIAccess({ sysex: false });
    session.access.onstatechange = () => {
      if (session.recording && session.selectedInputId) {
        const current = Array.from(session.access.inputs.values()).find((input) => input.id === session.selectedInputId);
        if (!current || current.state === "disconnected") stopRecording("Keyboard disconnected. Take saved.");
      }
      refreshInputs();
    };
    refreshInputs();
  } catch (error) {
    els.midiStatus.textContent = "MIDI access was blocked. Allow MIDI for this page and reload.";
    showNoInput("MIDI permission needed");
  }
}

function showNoInput(label) {
  els.midiInput.innerHTML = "";
  const option = document.createElement("option");
  option.value = "";
  option.textContent = label;
  els.midiInput.appendChild(option);
  els.midiInput.disabled = true;
  session.selectedInputId = "";
  renderProjectFields();
}

function tickClock() {
  if (!session.recording) return;
  els.clock.textContent = formatClock(performance.now() - session.startedAt);
  session.clockTimer = requestAnimationFrame(tickClock);
}

function startRecording() {
  if (session.recording || !session.selectedInputId) return;
  const current = project();
  if (hasTake(current) && !confirm("Replace the current take in this project?")) return;
  session.recording = true;
  session.events = [];
  session.startedAt = performance.now();
  els.clock.textContent = "0:00.0";
  els.midiInput.disabled = true;
  setHandoffStatus("");
  renderProjectFields();
  tickClock();
}

function stopRecording(message) {
  if (!session.recording) return;
  const duration = Math.max(0, performance.now() - session.startedAt);
  session.recording = false;
  cancelAnimationFrame(session.clockTimer);
  els.clock.textContent = formatClock(duration);
  const events = closeHeldNotes(session.events, duration);
  updateActive((current) => {
    current.events = events;
    current.durationMs = duration;
  });
  els.midiInput.disabled = session.inputs.length === 0;
  setHandoffStatus(message || (hasTake(project()) ? "Take saved in this browser." : "No notes were recorded."));
  renderAll();
}

function downloadMidi() {
  const current = project();
  if (!hasTake(current)) return;
  const bytes = encodeMidiFile({
    title: current.name,
    events: current.events,
    tempo: current.tempo,
    timeSignature: current.timeSignature,
    keyId: current.keyId,
  });
  const blob = new Blob([bytes], { type: "audio/midi" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = midiFileName(current.name);
  link.click();
  URL.revokeObjectURL(url);
  setHandoffStatus("Downloaded " + midiFileName(current.name));
}

async function copyPrompt() {
  const current = project();
  if (!hasTake(current)) return false;
  const prompt = buildPrompt(current);
  els.prompt.value = prompt;
  try {
    await navigator.clipboard.writeText(prompt);
    setHandoffStatus("Prompt copied.");
    return true;
  } catch (error) {
    els.prompt.focus();
    els.prompt.select();
    setHandoffStatus("Copy the prompt from the box below.");
    return false;
  }
}

async function openMail() {
  const copied = await copyPrompt();
  const url = mailtoUrl(project(), state.settings.mailTo, copied);
  window.location.href = url;
  setHandoffStatus("Mail draft opened. Attach the downloaded MIDI file.");
}

function renderScore(abc) {
  els.score.hidden = true;
  els.score.innerHTML = "";
  if (!abc || !window.ABCJS || typeof window.ABCJS.renderAbc !== "function") return;
  els.score.hidden = false;
  window.ABCJS.renderAbc(els.score, abc, { responsive: "resize" });
}

async function sendTake() {
  const current = project();
  if (!hasTake(current)) return;
  if (!state.settings.apiUrl || !state.settings.model) {
    setHandoffStatus("Add an API URL and model in settings.");
    return;
  }
  els.send.disabled = true;
  setHandoffStatus("Sending the take…");
  try {
    const reply = await sendToModel(state.settings, buildPrompt(current));
    els.result.hidden = false;
    els.resultText.textContent = reply || "(empty reply)";
    renderScore(extractAbc(reply));
    setHandoffStatus("Model reply received.");
  } catch (error) {
    const blocked = error && error.name === "TypeError";
    setHandoffStatus(blocked
      ? "The browser blocked the model request. Use Download, Copy prompt, or Email draft."
      : (error && error.message) || "The model request failed.");
  } finally {
    renderProjectFields();
  }
}

function bind() {
  fillSelect(els.key, KEYS, "id", "label");
  els.time.innerHTML = "";
  for (const signature of TIME_SIGNATURES) {
    const option = document.createElement("option");
    option.value = signature;
    option.textContent = signature;
    els.time.appendChild(option);
  }

  document.getElementById("btn-new").addEventListener("click", () => {
    if (session.recording) return;
    const created = createProject("Untitled");
    state.projects.unshift(created);
    state.activeId = created.id;
    persist();
    els.result.hidden = true;
    setHandoffStatus("");
    renderAll();
    els.name.focus();
    els.name.select();
  });

  document.getElementById("btn-delete").addEventListener("click", () => {
    if (session.recording || state.projects.length < 2) return;
    const current = project();
    if (!confirm("Delete “" + current.name + "”?")) return;
    state.projects = state.projects.filter((item) => item.id !== current.id);
    state.activeId = state.projects[0].id;
    persist();
    setHandoffStatus("");
    els.result.hidden = true;
    renderAll();
  });

  const saveName = () => {
    const name = els.name.value.trim() || "Untitled";
    if (project().name === name) return;
    updateActive((current) => {
      current.name = name;
    });
  };
  els.name.addEventListener("change", saveName);
  els.name.addEventListener("blur", saveName);
  els.key.addEventListener("change", () => updateActive((current) => { current.keyId = els.key.value; }));
  els.time.addEventListener("change", () => updateActive((current) => { current.timeSignature = els.time.value; }));
  els.tempo.addEventListener("change", () => {
    updateActive((current) => { current.tempo = clampTempo(els.tempo.value); });
    els.tempo.value = String(project().tempo);
  });

  els.midiInput.addEventListener("change", () => {
    session.selectedInputId = els.midiInput.value;
    const selected = session.inputs.find((input) => input.id === session.selectedInputId);
    bindInput(selected);
    renderProjectFields();
  });

  els.record.addEventListener("click", startRecording);
  els.stop.addEventListener("click", () => stopRecording());
  els.download.addEventListener("click", downloadMidi);
  els.copy.addEventListener("click", () => { copyPrompt(); });
  els.mail.addEventListener("click", () => { openMail(); });
  els.send.addEventListener("click", () => { sendTake(); });

  els.provider.addEventListener("change", () => {
    state.settings.provider = els.provider.value;
    const preset = PROVIDER_URLS[state.settings.provider];
    if (preset) state.settings.apiUrl = preset;
    if (state.settings.provider === "custom" && PROVIDER_URLS.openai === state.settings.apiUrl) {
      state.settings.apiUrl = "";
    }
    persist();
    renderSettings();
    renderProjectFields();
  });

  const saveSetting = (field, input) => {
    input.addEventListener("change", () => {
      state.settings[field] = input.value.trim();
      persist();
      renderProjectFields();
    });
  };
  saveSetting("apiUrl", els.apiUrl);
  saveSetting("model", els.model);
  saveSetting("mailTo", els.mailTo);
  els.apiKey.addEventListener("change", () => {
    state.settings.apiKey = els.apiKey.value;
    persist();
  });

  document.addEventListener("keydown", (event) => {
    if (event.code !== "Space" || event.repeat) return;
    const tag = event.target && event.target.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || tag === "BUTTON") return;
    event.preventDefault();
    if (session.recording) stopRecording();
    else startRecording();
  });
}

bind();
renderAll();
startMidi();

if (location.hostname === "localhost" || location.hostname === "127.0.0.1") {
  window.__gurrakeys = {
    injectTake(events, durationMs) {
      updateActive((current) => {
        current.events = events;
        current.durationMs = durationMs || 0;
      });
      renderAll();
    },
  };
}
