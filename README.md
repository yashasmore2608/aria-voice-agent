# Aria, a voice agent for Aura Skincare

Aria answers customer calls in the browser, in English, Hindi and Hinglish. She looks up orders, cancels them, explains the policies and hands over to a person. A support manager controls how she sounds and reads a scored record of every call.

**Live:** [aria-voice-agent-khaki.vercel.app](https://aria-voice-agent-khaki.vercel.app) (Chrome, allow the microphone)

## Run it

You need Node 24 or newer, Chrome, and a Sarvam API key ([dashboard.sarvam.ai](https://dashboard.sarvam.ai), free credits on sign-up).

```bash
npm install
cp .env.example .env      # paste your key after SARVAM_API_KEY=
npm run check             # tests the key, the model, the voices and all three languages
npm run dev               # open http://localhost:5173
```

| Command | What it does |
| --- | --- |
| `npm test` | Rule tests and whole calls against a fake provider. No key or credits needed. |
| `npm run eval` | 16 typed conversations with the real model, checking behaviour against the brief. |
| `npm run eval:score` | Checks the scorer itself: clean calls must keep 100, calls with a planted mistake must lose marks on the right line. |
| `npm run build && npm start` | Production build on port 8787. |

## How a call works

```mermaid
flowchart LR
  subgraph Browser
    Mic[Microphone] --> WS1((WebSocket))
    WS1 --> Player[Audio player]
    WS1 --> UI[Live transcript]
    Panel[Voice control panel]
  end
  subgraph Server[Node server]
    Session[session.ts<br/>turns, interruptions, silence]
    Brain[brain.ts<br/>what to say]
    Guard[guard.ts<br/>checks each sentence]
    Tools[tools.ts<br/>three tools, rules in code]
    Review[record.ts and score.ts]
    DB[(SQLite / Turso<br/>orders, settings, calls)]
  end
  subgraph Sarvam
    STT[Speech to text<br/>saaras:v4]
    LLM[Language model<br/>sarvam-105b]
    TTS[Voice<br/>bulbul:v4-flash]
    REV[Reviewer model<br/>glm5.3-flash]
  end
  WS1 <--> Session
  Session <--> STT
  Session --> Brain
  Brain <--> LLM
  Brain --> Tools --> DB
  Brain --> Guard --> Session
  Session <--> TTS
  Session -- after the call --> Review --> DB
  Review <--> REV
  Panel --> DB
```

1. The browser streams 16 kHz audio to the server, which passes it to speech to text.
2. When the customer stops, the model starts writing. Each finished sentence is checked by the guard and sent to the voice at once, without waiting for the rest.
3. Audio streams back as it is made. The response time on screen runs from the customer's last word to Aria's first sound.

## Where to find things

| To see how… | Open |
| --- | --- |
| cancelling is refused in code | `server/agent/tools.ts`, `cancelOrder` |
| Aria is interrupted, or ignores "hmm" | `server/call/session.ts` and `isInterruption` in `server/call/language.ts` |
| the language is chosen | `detectLanguage` in `server/call/language.ts` |
| tone, length and custom instructions reach the model | `server/agent/prompt.ts` |
| custom instructions cannot beat policy | `server/agent/guard.ts` |
| the record and score are written | `server/review/` |
| policies and orders are stored | `server/brand.ts` |

## Section 4: call quality score (option C)

A support manager cannot listen to every call, and an average score does not tell them what to fix. Aria's calls are each scored out of 100, half for accuracy and half for policy, and every lost mark quotes the exact line, says which policy or fact it broke and suggests a better one. I chose this because a wrong answer said confidently is the biggest risk with a voice agent, and nobody notices it in a list of "resolved" calls. The score combines fixed code rules with an AI reviewer, and a reviewer finding is dropped if its quote is not really in the transcript.

## Deploy

The app runs on Vercel. The page is served as static files, and `api/server.ts` runs the same Node server as one function in Mumbai, WebSockets included.

1. Import this repository on Vercel. `vercel.json` has the build settings.
2. In the project, open **Storage** and add a free Turso database. Vercel's own disk is temporary, so settings and call history need it.
3. Under **Settings → Environment Variables**, add `SARVAM_API_KEY` and `MAX_CALL_MINUTES=4`, and check that `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN` are there. Then redeploy.

Vercel's free plan closes every connection after 5 minutes. Calls end at 4, which leaves time to write the record and score.

## Limits

- There is no login on the manager side. Anyone with the link can change settings, and everyone shares the same orders.
- "Delivered 3 days ago" is stored as a fixed number of days, so the mock orders never age.
- The handoff is simulated, as the brief asks.
- To protect the credits, each copy of the server takes 5 calls at once. A call lasts up to 8 minutes locally and 4 on Vercel.
- Interruptions depend on the browser's echo cancellation. Very loud speakers next to the microphone can still confuse it.
