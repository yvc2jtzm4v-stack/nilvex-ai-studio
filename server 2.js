import express from 'express';
import dotenv from 'dotenv';
import OpenAI from 'openai';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

dotenv.config();
const app = express();
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);
const MODEL = process.env.OPENAI_MODEL || 'gpt-5.5';
const CACHE_TTL_MS = 5 * 60 * 1000;
const cache = new Map();

// Needed only when deployed behind a trusted reverse proxy (e.g. Render).
if (process.env.TRUST_PROXY === 'true') app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: '20kb' }));
app.use(express.static(__dirname, { extensions: ['html'] }));

const generationLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: Number(process.env.GENERATIONS_PER_MINUTE || 4),
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many generations in a short time. Please wait one minute and try again.' }
});

const allowed = {
  mode: new Set(['reel', 'youtube']),
  language: new Set(['Marathi', 'Hindi', 'English', 'Hinglish']),
  style: new Set(['Cinematic documentary', 'Creator / talking head', 'News explainer', 'Fast viral edit', 'Minimal educational']),
  voice: new Set(['Natural male voice', 'Natural female voice', 'Voice clone (planned)', 'No voice']),
  visuals: new Set(['AI video + B-roll', 'Stock B-roll', 'Image animation', 'Mixed workflow'])
};
const pick = (value, set, fallback) => set.has(value) ? value : fallback;

app.get('/api/health', (_req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({
    ok: true,
    aiConfigured: Boolean(process.env.OPENAI_API_KEY),
    researchEnabled: process.env.ENABLE_WEB_SEARCH === 'true',
    model: MODEL,
    version: '0.3.0'
  });
});

app.post('/api/generate', generationLimiter, async (req, res) => {
  const body = req.body || {};
  const idea = typeof body.idea === 'string' ? body.idea.trim() : '';
  if (!idea) return res.status(400).json({ error: 'Please enter a video idea.' });
  if (idea.length > 3500) return res.status(400).json({ error: 'Idea is too long. Keep it under 3,500 characters.' });
  if (!process.env.OPENAI_API_KEY) {
    return res.status(503).json({ error: 'AI is not connected yet. Add OPENAI_API_KEY in your hosting environment variables. Do not paste the key into GitHub or this chat.' });
  }

  const options = {
    mode: pick(body.mode, allowed.mode, 'reel'),
    language: pick(body.language, allowed.language, 'Marathi'),
    style: pick(body.style, allowed.style, 'Cinematic documentary'),
    voice: pick(body.voice, allowed.voice, 'Natural male voice'),
    visuals: pick(body.visuals, allowed.visuals, 'AI video + B-roll')
  };
  const cacheKey = createHash('sha256').update(JSON.stringify({ idea, ...options, model: MODEL, research: process.env.ENABLE_WEB_SEARCH === 'true' })).digest('hex');
  const cached = cache.get(cacheKey);
  if (cached && Date.now() - cached.time < CACHE_TTL_MS) {
    return res.json({ output: cached.output, cached: true, model: MODEL });
  }

  try {
    const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY, timeout: 90_000, maxRetries: 1 });
    const format = options.mode === 'youtube'
      ? 'YouTube long-form, 5–10 minutes, 16:9, 8–12 scenes'
      : 'Reel/Short, 30–60 seconds, 9:16, 5–7 scenes';
    const instructions = `You are NILVEX AI STUDIO, a professional video producer and scriptwriter. Produce detailed, ready-to-produce content. The requested output language is ${options.language}; keep spoken narration natural and idiomatic. For Marathi, use conversational Marathi in Devanagari unless the user explicitly requests Roman script. Do not invent facts, statistics, quotes, sources, or names. Mark unknown or current claims for verification. Clearly label illustrative AI visuals so they are not mistaken for authentic documentary footage. Avoid filler and generic advice.`;
    const input = `Create a production-ready video plan from this brief.\nFORMAT: ${format}\nSTYLE: ${options.style}\nVOICE: ${options.voice}\nVISUALS: ${options.visuals}\nIDEA: ${idea}\n\nReturn these sections in order:\n1. Three title options\n2. Hook (first 3 seconds for Reel; first 15 seconds for YouTube)\n3. Full narration script with timing beats\n4. Scene-by-scene plan (duration, narration, detailed visual prompt, camera movement, lighting, edit/sound cue)\n5. Fact-check notes (specific claims to verify; identify source-backed facts separately from assumptions)\n6. Voice direction\n7. Editing notes (pacing, captions, transitions, music mood)\n8. Thumbnail/cover concept\n9. Caption/description\n10. Hashtags (exactly 5 for Reel; relevant search tags for YouTube).\n\nBe concrete and usable. For YouTube, structure the story with a clear beginning, evidence-led middle, counterpoint where relevant, and meaningful conclusion.`;

    const request = {
      model: MODEL,
      instructions,
      input,
      max_output_tokens: options.mode === 'youtube' ? 7000 : 4500
    };
    if (process.env.ENABLE_WEB_SEARCH === 'true') request.tools = [{ type: 'web_search' }];
    const response = await client.responses.create(request);
    const output = response.output_text?.trim();
    if (!output) return res.status(502).json({ error: 'The AI returned an empty response. Please try again.' });
    cache.set(cacheKey, { output, time: Date.now() });
    // Keep the small in-memory cache bounded.
    if (cache.size > 100) cache.delete(cache.keys().next().value);
    res.set('Cache-Control', 'no-store');
    return res.json({ output, cached: false, model: MODEL, researchUsed: process.env.ENABLE_WEB_SEARCH === 'true' });
  } catch (err) {
    console.error('AI generation error:', err?.status || '', err?.message || err);
    const status = err?.status === 401 ? 401 : err?.status === 429 ? 429 : 502;
    const message = status === 401
      ? 'The API key was rejected. Check the server environment variable.'
      : status === 429
        ? 'The API account reached a rate or usage limit. Check API billing and limits.'
        : 'AI generation failed. Check the API model setting, account access and billing, then try again.';
    return res.status(status).json({ error: message });
  }
});

app.get('*', (_req, res) => res.sendFile(path.join(__dirname, 'index.html')));
app.listen(PORT, () => console.log(`NILVEX AI STUDIO v0.3.0 listening on port ${PORT}`));
