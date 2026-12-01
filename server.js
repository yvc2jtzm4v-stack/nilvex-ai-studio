const express = require('express');
const path = require('path');

const app = express();
app.use(express.json({ limit: '15mb' }));
app.use(express.static(path.join(__dirname, 'public')));

const key = process.env.OPENAI_API_KEY;
const model = process.env.OPENAI_MODEL || 'gpt-4.1-mini';

const hits = new Map();
const imageHits = new Map();

function rateLimit(map, ip, limit) {
  const now = Date.now();
  const recent = (map.get(ip) || []).filter(t => now - t < 60000);

  if (recent.length >= limit) return false;

  recent.push(now);
  map.set(ip, recent);
  return true;
}

// EXISTING CONTENT GENERATOR
app.post('/api/generate', async (req, res) => {
  if (!rateLimit(hits, req.ip, 8)) {
    return res.status(429).json({
      error: 'Too many requests. Wait a minute.'
    });
  }

  if (!key) {
    return res.status(503).json({
      error: 'API key is not configured.'
    });
  }

  const {
    topic, format, language, style,
    duration, audience, extra
  } = req.body;

  if (!topic || topic.trim().length < 3) {
    return res.status(400).json({ error: 'Enter a topic.' });
  }

  const prompt = `
Create a professional AI content production brief.

Topic: ${topic}
Format: ${format}
Language: ${language}
Style: ${style}
Duration: ${duration}
Audience: ${audience || 'General audience'}
Extra instructions: ${extra || 'None'}

Include:
1. Powerful hook
2. Spoken script
3. Scene-by-scene storyboard with timings
4. English visual prompts for every scene
5. Editing and sound notes
6. Caption
7. Exactly 5 hashtags
8. Title and description if long-form

Do not invent facts. Flag facts needing verification.
`;

  try {
    const r = await fetch(
      'https://api.openai.com/v1/responses',
      {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + key,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          model,
          input: prompt
        })
      }
    );

    const d = await r.json();

    if (!r.ok) {
      return res.status(r.status).json({
        error: d.error?.message || 'AI API error'
      });
    }

    const result = (d.output || [])
      .flatMap(x => x.content || [])
      .filter(x => x.type === 'output_text')
      .map(x => x.text)
      .join('\n');

    res.json({ result, model });

  } catch (e) {
    res.status(500).json({
      error: 'AI service connection failed.'
    });
  }
});

// NEW: SCENE IMAGE GENERATION
app.post('/api/generate-image', async (req, res) => {
  if (!rateLimit(imageHits, req.ip, 3)) {
    return res.status(429).json({
      error: 'Image limit reached. Wait a minute.'
    });
  }

  if (!key) {
    return res.status(503).json({
      error: 'API key is not configured.'
    });
  }

  const { prompt, format } = req.body;

  if (!prompt || typeof prompt !== 'string') {
    return res.status(400).json({
      error: 'Image prompt is required.'
    });
  }

  if (prompt.length > 5000) {
    return res.status(400).json({
      error: 'Prompt is too long.'
    });
  }

  const size = format === 'YouTube Video (16:9)'
    ? '1536x1024'
    : '1024x1536';

  try {
    const r = await fetch(
      'https://api.openai.com/v1/images/generations',
      {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + key,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          model: 'gpt-image-2.5-flare',
          prompt: prompt,
          size: size,
          quality: 'medium',
          n: 1
        })
      }
    );

    const d = await r.json();

    if (!r.ok) {
      return res.status(r.status).json({
        error: d.error?.message || 'Image generation failed.'
      });
    }

    const image = d.data?.[0]?.b64_json;

    if (!image) {
      return res.status(500).json({
        error: 'No image received from AI.'
      });
    }

    res.json({
      image: 'data:image/png;base64,' + image
    });

  } catch (e) {
    res.status(500).json({
      error: 'Image generation connection failed.'
    });
  }
});

// HEALTH CHECK
app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    configured: !!key
  });
});

app.listen(
  process.env.PORT || 3000,
  () => console.log('NILVEX running')
);
