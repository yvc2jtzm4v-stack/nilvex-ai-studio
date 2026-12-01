# NILVEX AI STUDIO — MVP v0.3

Mobile-friendly Reel + YouTube production studio with server-side OpenAI Responses API integration.

## Features
- Reel/Short and YouTube long-form formats
- Marathi, Hindi, English and Hinglish options
- Style, voice and visual preferences
- AI-generated titles, hook, narration script, timed scene prompts, fact-check checklist, edit notes, thumbnail concept, caption and hashtags/tags
- Optional web research through the Responses API web_search tool (`ENABLE_WEB_SEARCH=true`)
- API key remains server-side; never put it in frontend code or GitHub
- Basic per-IP rate limit, request size/input validation, security headers and five-minute duplicate-request cache

## Run locally
1. Install Node.js 20+.
2. In this folder run `npm install`.
3. Copy `.env.example` to `.env` and set `OPENAI_API_KEY`.
4. Run `npm start` and open `http://localhost:3000`.
5. The default model is `gpt-5.5`; change `OPENAI_MODEL` if your API project does not have access.

## Deploy
Deploy as a Node.js web service (not static hosting). Build/install command: `npm install`; start command: `npm start`; runtime: Node 20+.
Add `OPENAI_API_KEY`, `OPENAI_MODEL`, `ENABLE_WEB_SEARCH`, and `GENERATIONS_PER_MINUTE` in the host's secret/environment settings. Do not upload `.env`.

## Cost and product limitations
- ChatGPT subscription and OpenAI API billing are separate. API use is billed to the API project.
- This version generates text production plans only. It does not generate video/audio files, edit/render videos, create user accounts, store projects, collect payments, or publish to social platforms.
- Public launch needs user authentication, per-user quotas, payment/subscription handling, persistent job storage, abuse controls, privacy policy and terms. The included per-IP rate limit is only a starter safeguard, not a complete commercial abuse-prevention system.
- Web research is off by default. Enabling it may incur additional tool usage costs. Verify factual claims before publishing.
