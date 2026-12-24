import {
  PPQ,
  clampTempo,
  keyById,
  parseTimeSignature,
} from "./music.js";

function pushVlq(bytes, value) {
  let buffer = value & 0x7f;
  const out = [];
  while ((value >>= 7)) {
    buffer <<= 8;
    buffer |= (value & 0x7f) | 0x80;
  }
  while (true) {
    out.push(buffer & 0xff);
    if (buffer & 0x80) buffer >>= 8;
    else break;
  }
  bytes.push(...out);
}

function pushString(bytes, text) {
  const encoded = new TextEncoder().encode(String(text || ""));
  bytes.push(...encoded);
  return encoded.length;
}

function msToTicks(ms, tempo) {
  return Math.max(0, Math.round((Number(ms) || 0) * PPQ * tempo / 60000));
}

function metaEvent(type, data) {
  return [0xff, type, data.length, ...data];
}

function tempoMeta(tempo) {
  const micros = Math.round(60000000 / tempo);
  return metaEvent(0x51, [
    (micros >> 16) & 0xff,
    (micros >> 8) & 0xff,
    micros & 0xff,
  ]);
}

function timeSignatureMeta(timeSignature) {
  const { numerator, denominator } = parseTimeSignature(timeSignature);
  const denomPower = Math.round(Math.log2(denominator));
  const clocks = denominator === 8 && numerator % 3 === 0 ? 36 : 24;
  return metaEvent(0x58, [numerator, denomPower, clocks, 8]);
}

function keySignatureMeta(keyId) {
  const key = keyById(keyId);
  return metaEvent(0x59, [key.fifths & 0xff, key.minor ? 1 : 0]);
}

function trackNameMeta(title) {
  const data = [];
  pushString(data, title || "Gurrakeys");
  return metaEvent(0x03, data);
}

/**
 * Pair note-ons with note-offs. A note-on with velocity 0 counts as a note-off.
 * Notes still held at the end close on the last event time, or 250 ms later.
 */
export function notesFromEvents(events) {
  const open = new Map();
  const notes = [];
  let lastT = 0;

  for (const event of events || []) {
    const t = Math.max(0, Number(event.t) || 0);
    lastT = Math.max(lastT, t);
    const channel = event.channel & 0x0f;
    if (event.type === "noteon" && event.velocity > 0) {
      const id = channel + ":" + event.note;
      const previous = open.get(id);
      if (previous) {
        notes.push({ ...previous, end: t });
      }
      open.set(id, {
        start: t,
        note: event.note,
        velocity: event.velocity,
        channel,
      });
    } else if (event.type === "noteoff" || (event.type === "noteon" && event.velocity === 0)) {
      const id = channel + ":" + event.note;
      const previous = open.get(id);
      if (previous) {
        notes.push({ ...previous, end: Math.max(t, previous.start) });
        open.delete(id);
      }
    }
  }

  const closeAt = lastT > 0 ? lastT : 250;
  for (const previous of open.values()) {
    notes.push({ ...previous, end: Math.max(closeAt, previous.start + 1) });
  }

  notes.sort((a, b) => a.start - b.start || a.note - b.note);
  return notes;
}

function channelMessage(event) {
  const channel = event.channel & 0x0f;
  if (event.type === "noteon") {
    return [0x90 | channel, event.note & 0x7f, event.velocity & 0x7f];
  }
  if (event.type === "noteoff") {
    return [0x80 | channel, event.note & 0x7f, (event.velocity || 0) & 0x7f];
  }
  if (event.type === "cc") {
    return [0xb0 | channel, event.controller & 0x7f, event.value & 0x7f];
  }
  return null;
}

function buildTrack(events, tempo) {
  const timed = [];
  for (const event of events || []) {
    const message = channelMessage(event);
    if (!message) continue;
    timed.push({ tick: msToTicks(event.t, tempo), bytes: message });
  }
  timed.sort((a, b) => a.tick - b.tick);

  const bytes = [];
  let lastTick = 0;
  for (const item of timed) {
    pushVlq(bytes, item.tick - lastTick);
    bytes.push(...item.bytes);
    lastTick = item.tick;
  }
  pushVlq(bytes, 0);
  bytes.push(0xff, 0x2f, 0x00);
  return bytes;
}

function chunk(tag, data) {
  const bytes = [];
  pushString(bytes, tag);
  const length = data.length;
  bytes.push((length >> 24) & 0xff, (length >> 16) & 0xff, (length >> 8) & 0xff, length & 0xff);
  bytes.push(...data);
  return bytes;
}

/**
 * Write a format-1 Standard MIDI File.
 * Track 0 holds tempo, time signature, and key signature.
 * Track 1 holds the performance.
 */
export function encodeMidiFile(options) {
  const tempo = clampTempo(options.tempo);
  const header = [
    0x00, 0x01,
    0x00, 0x02,
    (PPQ >> 8) & 0xff, PPQ & 0xff,
  ];

  const meta = [];
  const writeMeta = (payload) => {
    pushVlq(meta, 0);
    meta.push(...payload);
  };
  writeMeta(trackNameMeta(options.title));
  writeMeta(tempoMeta(tempo));
  writeMeta(timeSignatureMeta(options.timeSignature));
  writeMeta(keySignatureMeta(options.keyId));
  pushVlq(meta, 0);
  meta.push(0xff, 0x2f, 0x00);

  const performance = buildTrack(options.events, tempo);
  const file = [
    ...chunk("MThd", header),
    ...chunk("MTrk", meta),
    ...chunk("MTrk", performance),
  ];
  return Uint8Array.from(file);
}

export function midiFileName(title) {
  const base = String(title || "gurrakeys")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return (base || "gurrakeys") + ".mid";
}
