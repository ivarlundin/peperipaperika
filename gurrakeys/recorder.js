/** Turn raw MIDI bytes into the events Gurrakeys stores. */

export function parseMidiMessage(data, timeMs) {
  if (!data || data.length < 1) return null;
  const status = data[0];
  if (status >= 0xf0) return null;
  const command = status & 0xf0;
  const channel = status & 0x0f;
  const t = Math.max(0, Number(timeMs) || 0);

  if (command === 0x90 && data.length >= 3) {
    const velocity = data[2] & 0x7f;
    return {
      t,
      type: velocity === 0 ? "noteoff" : "noteon",
      channel,
      note: data[1] & 0x7f,
      velocity,
    };
  }
  if (command === 0x80 && data.length >= 3) {
    return {
      t,
      type: "noteoff",
      channel,
      note: data[1] & 0x7f,
      velocity: data[2] & 0x7f,
    };
  }
  if (command === 0xb0 && data.length >= 3) {
    return {
      t,
      type: "cc",
      channel,
      controller: data[1] & 0x7f,
      value: data[2] & 0x7f,
    };
  }
  return null;
}

export function closeHeldNotes(events, endMs) {
  const held = new Map();
  for (const event of events) {
    const id = event.channel + ":" + event.note;
    if (event.type === "noteon" && event.velocity > 0) held.set(id, event);
    if (event.type === "noteoff" || (event.type === "noteon" && event.velocity === 0)) held.delete(id);
  }
  const closed = events.slice();
  for (const event of held.values()) {
    closed.push({
      t: endMs,
      type: "noteoff",
      channel: event.channel,
      note: event.note,
      velocity: 0,
    });
  }
  return closed;
}
