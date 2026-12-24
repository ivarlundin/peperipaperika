# Gurrakeys

Static MIDI recorder for GitHub Pages. It listens to a connected keyboard, keeps several projects in the browser, and prepares a handoff so a model can write sheet music.

**URL after publishing:** `https://labs.ivarlundin.se/gurrakeys/`

## Use

1. Open the page in Chrome or Edge and allow MIDI.
2. Choose or create a project. Set key, time signature, and tempo.
3. Press Record, play the keyboard, then Stop.
4. Download the `.mid` file, copy the prompt, or open an email draft. Attach the MIDI file yourself; a mail link cannot attach it.
5. Optional: save a provider URL, model, and API key in this browser, then Send to model. The reply is shown on the page. ABC in the reply is rendered when the notation library loads.

Projects and the API key stay in `localStorage`. Nothing is uploaded unless you send the take or mail it.

## Local test

Serve the repo root so the page can load its modules:

```bash
python3 -m http.server 8765
```

Open `http://localhost:8765/gurrakeys/`.

```bash
cd gurrakeys && npm test
```

Web MIDI needs a secure context. `localhost` is enough. A connected keyboard is required to record.
