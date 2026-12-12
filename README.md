# Clinic Scribe

A personal AI scribe for sports massage sessions. It records the consultation on your Android phone, transcribes it, and writes a treatment note in your own template, ready to paste into Cliniko. It can also write an aftercare email, a home exercise sheet and a GP / referral letter.

## How your data flows
- Audio is recorded on the phone in 4-minute parts and sent **directly** to OpenAI for transcription. Each part is deleted from the phone as soon as it is transcribed.
- The transcript is sent **directly** to Anthropic (Claude) to write the note.
- Sessions, transcripts and notes are stored **only on your phone**. There is no server.
- Your API keys are stored only on your phone.

## Running costs (approximate)
| Per 30-minute session | Cost |
|---|---|
| Transcription (gpt-4o-mini-transcribe, $0.003/min) | about 7p |
| Note with Claude Opus 5.5 (default) | about 7p |
| Note with Claude Haiku 5.5 (cheaper option in Settings) | under 1p |

Hosting on GitHub Pages is free.

## One-time setup
1. **OpenAI key:** platform.openai.com → API keys. Add £5 of credit and set a monthly limit.
2. **Anthropic key:** platform.claude.com → API keys. Add £5 of credit and set a monthly limit.
3. **Host the app** (it needs an https address for the microphone): put the contents of `docs/` (GitHub Pages serves this folder) on GitHub Pages, Netlify or Cloudflare Pages.
4. On your phone, open the address in Chrome → menu ⋮ → **Add to Home screen**.
5. Open the app → ⚙ Settings → paste both keys and your name → Save.

## Before using it with clients
- Sign each provider's Data Processing Addendum (OpenAI and Anthropic both offer one for API customers), and check their data-retention options.
- Add AI transcription to your privacy notice and consent form, and keep a short DPIA.
- Always check the note before pasting it into Cliniko: you remain responsible for the record.
- Keep a screen lock on your phone.

## Developing
```
npm install
npm run build    # outputs to docs/
npm run serve    # http://localhost:8080
```
