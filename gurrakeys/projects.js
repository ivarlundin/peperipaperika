import { KEYS, TIME_SIGNATURES, clampTempo } from "./music.js";

export const STORAGE_KEY = "gurrakeys.v1";

const KEY_IDS = new Set(KEYS.map((key) => key.id));
const TIME_IDS = new Set(TIME_SIGNATURES);

function nowIso() {
  return new Date().toISOString();
}

export function newId() {
  if (globalThis.crypto && crypto.randomUUID) return crypto.randomUUID();
  return "p-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8);
}

export function defaultSettings() {
  return {
    provider: "openai",
    apiUrl: "https://api.openai.com/v1/chat/completions",
    apiKey: "",
    model: "",
    mailTo: "",
  };
}

export function createProject(name) {
  const stamp = nowIso();
  return {
    id: newId(),
    name: String(name || "Untitled").trim() || "Untitled",
    keyId: "C",
    timeSignature: "4/4",
    tempo: 120,
    events: [],
    durationMs: 0,
    createdAt: stamp,
    updatedAt: stamp,
  };
}

function cleanEvent(event) {
  if (!event || typeof event !== "object") return null;
  const t = Number(event.t);
  if (!Number.isFinite(t) || t < 0) return null;
  const channel = Number(event.channel) & 0x0f;
  if (event.type === "noteon" || event.type === "noteoff") {
    const note = Number(event.note);
    const velocity = Number(event.velocity);
    if (!Number.isInteger(note) || note < 0 || note > 127) return null;
    if (!Number.isFinite(velocity)) return null;
    return {
      t,
      type: event.type,
      channel,
      note,
      velocity: Math.min(127, Math.max(0, Math.round(velocity))),
    };
  }
  if (event.type === "cc") {
    const controller = Number(event.controller);
    const value = Number(event.value);
    if (!Number.isInteger(controller) || controller < 0 || controller > 127) return null;
    if (!Number.isFinite(value)) return null;
    return {
      t,
      type: "cc",
      channel,
      controller,
      value: Math.min(127, Math.max(0, Math.round(value))),
    };
  }
  return null;
}

export function normalizeProject(raw) {
  const project = createProject(raw && raw.name);
  if (raw && typeof raw.id === "string" && raw.id) project.id = raw.id;
  if (raw && KEY_IDS.has(raw.keyId)) project.keyId = raw.keyId;
  if (raw && TIME_IDS.has(raw.timeSignature)) project.timeSignature = raw.timeSignature;
  project.tempo = clampTempo(raw && raw.tempo);
  project.events = Array.isArray(raw && raw.events)
    ? raw.events.map(cleanEvent).filter(Boolean)
    : [];
  const duration = Number(raw && raw.durationMs);
  project.durationMs = Number.isFinite(duration) && duration > 0 ? duration : 0;
  if (raw && raw.createdAt) project.createdAt = String(raw.createdAt);
  if (raw && raw.updatedAt) project.updatedAt = String(raw.updatedAt);
  return project;
}

export function normalizeSettings(raw) {
  const settings = defaultSettings();
  if (!raw || typeof raw !== "object") return settings;
  if (raw.provider === "openai" || raw.provider === "anthropic" || raw.provider === "custom") {
    settings.provider = raw.provider;
  }
  if (typeof raw.apiUrl === "string") settings.apiUrl = raw.apiUrl.trim();
  if (typeof raw.apiKey === "string") settings.apiKey = raw.apiKey;
  if (typeof raw.model === "string") settings.model = raw.model.trim();
  if (typeof raw.mailTo === "string") settings.mailTo = raw.mailTo.trim();
  return settings;
}

export function emptyState() {
  const project = createProject("Untitled");
  return {
    activeId: project.id,
    projects: [project],
    settings: defaultSettings(),
  };
}

export function normalizeState(raw) {
  const projects = Array.isArray(raw && raw.projects)
    ? raw.projects.map(normalizeProject)
    : [];
  if (!projects.length) return emptyState();
  const activeId = projects.some((project) => project.id === raw.activeId)
    ? raw.activeId
    : projects[0].id;
  return {
    activeId,
    projects,
    settings: normalizeSettings(raw && raw.settings),
  };
}

export function loadState(storage) {
  const store = storage || globalThis.localStorage;
  try {
    const raw = store.getItem(STORAGE_KEY);
    if (!raw) return emptyState();
    return normalizeState(JSON.parse(raw));
  } catch (error) {
    return emptyState();
  }
}

export function saveState(state, storage) {
  const store = storage || globalThis.localStorage;
  store.setItem(STORAGE_KEY, JSON.stringify(normalizeState(state)));
}

export function activeProject(state) {
  return state.projects.find((project) => project.id === state.activeId) || state.projects[0];
}

export function touch(project) {
  project.updatedAt = nowIso();
  return project;
}

export function hasTake(project) {
  return Boolean(project && project.events && project.events.some((event) => event.type === "noteon" && event.velocity > 0));
}
