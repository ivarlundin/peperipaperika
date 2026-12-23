import { notesFromEvents } from "./midi-file.js";
import { formatPosition, keyById, noteName } from "./music.js";
import { hasTake } from "./projects.js";

export const PROVIDER_URLS = {
  openai: "https://api.openai.com/v1/chat/completions",
  anthropic: "https://api.anthropic.com/v1/messages",
  custom: "",
};

export function buildPrompt(project) {
  const key = keyById(project.keyId);
  const notes = notesFromEvents(project.events);
  const lines = notes.map((note, index) => {
    const start = formatPosition(note.start, project.tempo, project.timeSignature);
    const end = formatPosition(note.end, project.tempo, project.timeSignature);
    const duration = Math.max(0, Math.round(note.end - note.start));
    return [
      String(index + 1).padStart(3, " "),
      noteName(note.note, project.keyId).padEnd(4, " "),
      "midi " + String(note.note).padStart(3, " "),
      "vel " + String(note.velocity).padStart(3, " "),
      "ch " + (note.channel + 1),
      "bar " + start + "–" + end,
      duration + " ms",
    ].join("  ");
  });

  const sustain = (project.events || [])
    .filter((event) => event.type === "cc" && event.controller === 64)
    .map((event) => formatPosition(event.t, project.tempo, project.timeSignature) + " " + (event.value >= 64 ? "down" : "up"));

  return [
    "Turn this keyboard performance into sheet music.",
    "",
    "Project: " + project.name,
    "Key: " + key.label,
    "Time signature: " + project.timeSignature,
    "Tempo: " + project.tempo + " BPM (quarter note)",
    "Length: " + Math.round(project.durationMs || 0) + " ms",
    "",
    "Instructions:",
    "- Use the key and time signature above.",
    "- Quantize to readable note values. Keep the rhythm musical.",
    "- Write piano notation on a grand staff when both hands are present. Otherwise use one staff.",
    "- Return ABC notation in one fenced code block marked abc.",
    "- After the ABC, add a short note about any quantization or hand split you chose.",
    "",
    "Notes, in order. Bar positions use the time signature. Beat 1 is the downbeat.",
    lines.length ? lines.join("\n") : "(no notes)",
    "",
    "Sustain pedal (CC 64):",
    sustain.length ? sustain.join("\n") : "(none)",
  ].join("\n");
}

export function mailSubject(project) {
  return "Gurrakeys sheet music: " + project.name;
}

export function mailBody(project, promptCopied) {
  const key = keyById(project.keyId);
  return [
    "Gurrakeys handoff",
    "",
    "Project: " + project.name,
    "Key: " + key.label,
    "Time signature: " + project.timeSignature,
    "Tempo: " + project.tempo + " BPM",
    "",
    "The MIDI file was downloaded separately. Please attach the .mid file to this email.",
    promptCopied
      ? "The transcription prompt was copied to the clipboard. Paste it below if it is missing."
      : "Paste the transcription prompt from Gurrakeys below.",
    "",
    "Please return ABC notation for the sheet music.",
  ].join("\n");
}

export function mailtoUrl(project, mailTo, promptCopied) {
  const address = String(mailTo || "").trim();
  const query = new URLSearchParams({
    subject: mailSubject(project),
    body: mailBody(project, promptCopied),
  });
  return "mailto:" + address + "?" + query.toString();
}

export function extractAbc(text) {
  const source = String(text || "");
  const fenced = source.match(/```(?:abc)?\s*([\s\S]*?)```/i);
  if (fenced && /X:\s*\d+/i.test(fenced[1])) return fenced[1].trim();
  if (/^\s*X:\s*\d+/im.test(source)) return source.trim();
  return "";
}

export function canSend(project, settings) {
  return hasTake(project) && Boolean(settings && settings.apiUrl && settings.model);
}

function readError(payload, status) {
  if (payload && payload.error && payload.error.message) return payload.error.message;
  if (payload && payload.message) return payload.message;
  return "Request failed (" + status + ")";
}

export async function sendToModel(settings, prompt, fetchImpl) {
  const fetchFn = fetchImpl || globalThis.fetch;
  const provider = settings.provider;
  const headers = { "Content-Type": "application/json" };
  let body;

  if (provider === "anthropic") {
    headers["x-api-key"] = settings.apiKey;
    headers["anthropic-version"] = "2023-06-01";
    headers["anthropic-dangerous-direct-browser-access"] = "true";
    body = {
      model: settings.model,
      max_tokens: 4096,
      messages: [{ role: "user", content: prompt }],
    };
  } else {
    if (settings.apiKey) headers.Authorization = "Bearer " + settings.apiKey;
    body = {
      model: settings.model,
      messages: [
        {
          role: "system",
          content: "You transcribe MIDI performances into sheet music and reply with ABC notation.",
        },
        { role: "user", content: prompt },
      ],
    };
  }

  const response = await fetchFn(settings.apiUrl, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });

  let payload = null;
  const raw = await response.text();
  try {
    payload = raw ? JSON.parse(raw) : null;
  } catch (error) {
    payload = null;
  }

  if (!response.ok) {
    throw new Error(readError(payload, response.status));
  }

  if (provider === "anthropic") {
    const parts = payload && Array.isArray(payload.content) ? payload.content : [];
    return parts.map((part) => part.text || "").join("\n").trim();
  }

  const choice = payload && payload.choices && payload.choices[0];
  const content = choice && choice.message && choice.message.content;
  if (typeof content === "string") return content.trim();
  if (Array.isArray(content)) {
    return content.map((part) => part.text || "").join("\n").trim();
  }
  throw new Error("The model reply did not contain text.");
}
