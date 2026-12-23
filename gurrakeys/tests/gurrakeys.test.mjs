import assert from "node:assert/strict";
import test from "node:test";
import { buildPrompt, extractAbc, mailtoUrl, sendToModel } from "../handoff.js";
import { encodeMidiFile, midiFileName, notesFromEvents } from "../midi-file.js";
import { formatPosition, noteName } from "../music.js";
import { createProject, hasTake, loadState, normalizeState, saveState } from "../projects.js";
import { closeHeldNotes, parseMidiMessage } from "../recorder.js";

function memoryStorage() {
  const data = new Map();
  return {
    getItem(key) { return data.has(key) ? data.get(key) : null; },
    setItem(key, value) { data.set(key, String(value)); },
  };
}

const take = [
  { t: 0, type: "noteon", channel: 0, note: 60, velocity: 96 },
  { t: 120, type: "cc", channel: 0, controller: 64, value: 127 },
  { t: 500, type: "noteoff", channel: 0, note: 60, velocity: 0 },
  { t: 500, type: "noteon", channel: 0, note: 64, velocity: 80 },
  { t: 1000, type: "noteoff", channel: 0, note: 64, velocity: 0 },
  { t: 1000, type: "cc", channel: 0, controller: 64, value: 0 },
];

test("note names follow the key signature", () => {
  assert.equal(noteName(61, "C"), "C#4");
  assert.equal(noteName(61, "F"), "Db4");
  assert.equal(noteName(60, "Dm"), "C4");
});

test("bar positions use the time signature", () => {
  assert.equal(formatPosition(0, 120, "4/4"), "1:1.00");
  assert.equal(formatPosition(500, 120, "4/4"), "1:2.00");
  assert.equal(formatPosition(2000, 120, "4/4"), "2:1.00");
  assert.equal(formatPosition(500, 120, "6/8"), "1:3.00");
});

test("MIDI messages become stored events", () => {
  assert.deepEqual(parseMidiMessage([0x90, 60, 100], 12), {
    t: 12, type: "noteon", channel: 0, note: 60, velocity: 100,
  });
  assert.equal(parseMidiMessage([0x90, 60, 0], 12).type, "noteoff");
  assert.deepEqual(parseMidiMessage([0xb0, 64, 127], 4), {
    t: 4, type: "cc", channel: 0, controller: 64, value: 127,
  });
  assert.equal(parseMidiMessage([0xf8], 0), null);
});

test("held notes close when recording stops", () => {
  const closed = closeHeldNotes([
    { t: 0, type: "noteon", channel: 0, note: 67, velocity: 90 },
  ], 400);
  assert.equal(closed.length, 2);
  assert.equal(closed[1].type, "noteoff");
  assert.equal(closed[1].t, 400);
});

test("note pairs keep start, end, and velocity", () => {
  const notes = notesFromEvents(take);
  assert.equal(notes.length, 2);
  assert.equal(notes[0].note, 60);
  assert.equal(notes[0].end, 500);
  assert.equal(notes[1].note, 64);
});

test("MIDI file contains tempo, meter, key, and notes", () => {
  const bytes = encodeMidiFile({
    title: "Sketch",
    events: take,
    tempo: 120,
    timeSignature: "6/8",
    keyId: "Dm",
  });
  const text = Buffer.from(bytes).toString("latin1");
  assert.equal(text.slice(0, 4), "MThd");
  assert.equal(bytes[9], 1);
  assert.equal(bytes[11], 2);
  assert.equal((bytes[12] << 8) | bytes[13], 480);
  assert.match(text, /MTrk/);
  assert.ok(text.includes("Sketch"));
  const keyIndex = indexOfBytes(bytes, [0xff, 0x59, 0x02, 0xff, 0x01]);
  assert.ok(keyIndex > 0, "D minor key signature");
  const meterIndex = indexOfBytes(bytes, [0xff, 0x58, 0x04, 0x06, 0x03, 36, 0x08]);
  assert.ok(meterIndex > 0, "6/8 time signature");
  assert.ok(indexOfBytes(bytes, [0x90, 60, 96]) > 0);
  assert.equal(midiFileName("Last Christmas D"), "last-christmas-d.mid");
});

test("projects persist and reject bad events", () => {
  const storage = memoryStorage();
  const state = loadState(storage);
  assert.equal(state.projects.length, 1);
  const second = createProject("Ballad");
  second.keyId = "Eb";
  second.timeSignature = "3/4";
  second.events = take;
  state.projects.push(second);
  state.activeId = second.id;
  saveState(state, storage);

  const loaded = loadState(storage);
  assert.equal(loaded.projects.length, 2);
  assert.equal(loaded.activeId, second.id);
  const saved = loaded.projects.find((project) => project.id === second.id);
  assert.equal(saved.keyId, "Eb");
  assert.equal(saved.events.length, take.length);
  assert.equal(hasTake(saved), true);

  const cleaned = normalizeState({
    activeId: "missing",
    projects: [{ id: "a", name: "A", keyId: "nope", events: [{ t: -1, type: "noteon", note: 60, velocity: 1 }] }],
  });
  assert.equal(cleaned.activeId, "a");
  assert.equal(cleaned.projects[0].keyId, "C");
  assert.equal(cleaned.projects[0].events.length, 0);
});

test("handoff prompt and mail draft include the project settings", () => {
  const project = createProject("Verse");
  project.keyId = "F";
  project.timeSignature = "3/4";
  project.tempo = 90;
  project.events = take;
  project.durationMs = 1000;
  const prompt = buildPrompt(project);
  assert.match(prompt, /Key: F major/);
  assert.match(prompt, /Time signature: 3\/4/);
  assert.match(prompt, /Tempo: 90 BPM/);
  assert.match(prompt, /C4/);
  assert.match(prompt, /Sustain pedal/);
  assert.match(prompt, /```|abc/);

  const url = mailtoUrl(project, "notes@example.com", true);
  assert.match(url, /^mailto:notes@example.com\?/);
  const body = new URLSearchParams(url.split("?")[1]).get("body");
  assert.match(body, /attach the \.mid file/);
  assert.equal(extractAbc("Here\n```abc\nX:1\nK:F\nCDEF|\n```\n"), "X:1\nK:F\nCDEF|");
});

test("model request uses the chosen provider shape", async () => {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url, options });
    return {
      ok: true,
      status: 200,
      async text() {
        return JSON.stringify({ choices: [{ message: { content: "```abc\nX:1\nK:C\nC|\n```" } }] });
      },
    };
  };
  const reply = await sendToModel({
    provider: "openai",
    apiUrl: "https://example.test/v1/chat/completions",
    apiKey: "secret",
    model: "demo",
  }, "prompt", fetchImpl);
  assert.match(reply, /X:1/);
  assert.equal(calls[0].options.headers.Authorization, "Bearer secret");
  const body = JSON.parse(calls[0].options.body);
  assert.equal(body.model, "demo");
  assert.equal(body.messages[1].content, "prompt");
});

function indexOfBytes(haystack, needle) {
  outer: for (let i = 0; i <= haystack.length - needle.length; i++) {
    for (let j = 0; j < needle.length; j++) {
      if (haystack[i + j] !== needle[j]) continue outer;
    }
    return i;
  }
  return -1;
}
