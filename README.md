# OffBook

A web app for learning lines. Add a script, say who you're playing, and rehearse against realistic voices. It listens to your lines and marks them against the text.

- **Reads any script**: PDF (scans too), Word, text or Fountain. Claude Opus 5.6 does the careful reading; a free on-device reader handles clean, typed scripts.
- **Casts the voices**: each character gets a steady ElevenLabs voice picked from how the script describes them. Swap any of them by hand.
- **Five ways to work**: Listen, Build it up, Rehearse, Cues only, Off book. By section, by speech, or just the lines you keep missing.
- **Marks every word**: left out, swapped or added, with allowance for what speech recognition mishears.

## Keys and privacy

There is no server and no account. Your ElevenLabs and Anthropic keys are typed into Settings and stay in that browser, as do scripts, recordings and progress. Text goes only to ElevenLabs (to be voiced), and to Anthropic (to be read, if you choose that). If a browser can't reach ElevenLabs directly, requests go through a plain pass-through on this site's own address (`/el`, see `vercel.json`), which stores nothing.

No scripts belong in this repository.

## Working on it

```
npm install
npm run dev
npm test
npm run build
```

`src/core` marking, practice schedule · `src/importer` reading scripts · `src/voice` ElevenLabs, casting, playback, listening · `src/stage` running a rehearsal · `src/ui` screens · `src/store` what's kept on the device

The first version of this app is on the `original-2026-04` branch.
