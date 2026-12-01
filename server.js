
const express = require('express');
const path = require('path');

const app = express();
app.use(express.json({ limit: '15mb' }));
app.use(express.static(path.join(__dirname, 'public')));

const key = process.env.OPENAI_API_KEY;
const model = process.env.OPENAI_MODEL || 'gpt-4.1-mini';

const hits = new Map();
const imageHits = new Map();
const voiceHits = new Map();

function rateLimit(map, ip, limit) {
  const now = Date.now();
  const recent = (map.get(ip) || []).filter(t => now - t < 60000);

  if (recent.length >= limit) return false;

  recent.push(now);
  map.set(ip, recent);
  return true;
}

// CONTENT GENERATION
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
    topic,
    format,
    language,
    style,
    duration,
    audience,
    extra
  } = req.body;

  if (!topic || typeof topic !== 'string' || topic.trim().length < 3) {
    return res.status(400).json({
      error: 'Enter a valid topic.'
    });
  }

  const prompt = `
You are a professional content strategist, scriptwriter,
storyboard director and AI content production assistant.

Create a professional, production-ready content brief.

PROJECT DETAILS:

Topic: ${topic.trim()}
Format: ${format || 'Short video'}
Language: ${language || 'English'}
Style: ${style || 'Engaging'}
Duration: ${duration || '60 seconds'}
Audience: ${audience || 'General audience'}
Additional instructions: ${extra || 'None'}

IMPORTANT:
Follow the requested language for all spoken dialogue.
Visual prompts must be written in English.
Keep the content suitable for the requested format and duration.
Do not invent facts, statistics, quotations, product specifications,
news events or claims.
If factual information is uncertain, clearly mark it as requiring verification.

OUTPUT FORMAT — FOLLOW EXACTLY:

# 1. CONTENT STRATEGY

Content angle:
Target audience:
Core message:
Emotional approach:
Hook strategy:

# 2. SPOKEN SCRIPT

Write ONLY the actual words that will be spoken.

Divide the script into separate scenes.

Use this exact heading format:

### Scene 1 | 0-5 sec
Dialogue:
[Only the words spoken by the narrator/character]

### Scene 2 | 5-10 sec
Dialogue:
[Only the words spoken]

### Scene 3 | 10-15 sec
Dialogue:
[Only the words spoken]

Continue for all scenes required by the total video duration.

RULES FOR SPOKEN SCRIPT:

- Dialogue must be separated scene by scene.
- Each scene must have its own time range.
- Only spoken words belong under Dialogue.
- Never put camera instructions inside Dialogue.
- Never put visual descriptions inside Dialogue.
- Never put editing notes inside Dialogue.
- Never include sound effects, captions, hashtags or production notes in Dialogue.
- Do not write labels such as "Narrator:", "Voiceover:" or "Visual:" inside the spoken text unless they are genuinely spoken.
- Dialogue must sound natural when read aloud.
- Avoid unnecessary filler and repetitive lines.
- Use appropriate pacing for the selected duration.
- Every scene should contain meaningful spoken content.
- Do not make scenes unnecessarily long.
- Ensure the complete spoken script fits the requested duration.

# 3. SCENE-BY-SCENE STORYBOARD

Create one storyboard entry for every spoken scene.

### Scene 1 | 0-5 sec

Visual:
Describe exactly what should appear on screen.

Camera:
Camera angle, movement and framing.

English AI Image Prompt:
Write a detailed image-generation prompt in English.
Describe subject, environment, lighting, composition, mood,
camera perspective and visual realism.

### Scene 2 | 5-10 sec

Visual:
Camera:
English AI Image Prompt:

Continue for every scene.

IMPORTANT:
Storyboard scenes must match the spoken script scene numbers
and timings exactly.

# 4. EDITING & SOUND DESIGN

Editing style:
Transitions:
Background music:
Sound effects:
Pacing:
Color grading:

Keep these notes separate from spoken dialogue.

# 5. SOCIAL MEDIA CAPTION

Write a platform-appropriate caption.

# 6. HASHTAGS

Provide exactly 5 relevant hashtags.

# 7. TITLE & DESCRIPTION

For long-form content:
Create an engaging title and description.

For short-form content:
Create an optional short title.

FINAL QUALITY CHECK:

- Spoken script is scene-wise.
- Dialogue contains spoken words only.
- Storyboard is separate.
- Every spoken scene has a matching storyboard scene.
- Timings are consistent.
- Visual prompts are in English.
- No fabricated facts.
- Output is easy to copy, edit and use for scene-wise voice generation.
`;

  try {
    const r = await fetch('https://api.openai.com/v1/responses', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + key,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        model,
        input: prompt
      })
    });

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

    if (!result) {
      return res.status(500).json({
        error: 'AI returned an empty response.'
      });
    }

    res.json({
      result,
      model
    });

  } catch (e) {
    console.error('Content generation error:', e.message);

    res.status(500).json({
      error: 'AI service connection failed.'
    });
  }
});

// IMAGE GENERATION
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
    const r = await fetch('https://api.openai.com/v1/images/generations', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + key,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        model: 'gpt-image-2.5-flare',
        prompt,
        size,
        quality: 'medium',
        n: 1
      })
    });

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
    console.error('Image generation error:', e.message);

    res.status(500).json({
      error: 'Image generation connection failed.'
    });
  }
});

// AI VOICEOVER
app.post('/api/generate-voice', async (req, res) => {
  // Increased limit to support scene-by-scene Generate All.
  // Still protected against excessive requests.
  if (!rateLimit(voiceHits, req.ip, 20)) {
    return res.status(429).json({
      error: 'Voice generation limit reached. Wait a minute.'
    });
  }

  if (!key) {
    return res.status(503).json({
      error: 'API key is not configured.'
    });
  }

  const { text, voice, style } = req.body;

  const allowedVoices = [
    'alloy',
    'ash',
    'ballad',
    'coral',
    'echo',
    'fable',
    'onyx',
    'nova',
    'sage',
    'shimmer',
    'verse',
    'marin',
    'cedar'
  ];

  if (!text || typeof text !== 'string' || text.trim().length < 2) {
    return res.status(400).json({
      error: 'Enter voiceover text.'
    });
  }

  const cleanText = text.trim();

  if (cleanText.length > 4096) {
    return res.status(400).json({
      error: 'This scene dialogue is too long. Split it into smaller scenes.'
    });
  }

  const selectedVoice = allowedVoices.includes(voice)
    ? voice
    : 'coral';

  const styles = {
    cinematic:
      'Speak with cinematic storytelling, natural pauses, emotional depth and a confident tone.',

    energetic:
      'Speak energetically, engagingly and clearly, like a social media creator.',

    news:
      'Speak like a professional news presenter: clear, serious, neutral and authoritative.',

    calm:
      'Speak calmly, warmly and naturally with a relaxed pace.',

    conversational:
      'Speak naturally and conversationally, like talking to a friend.',

    dramatic:
      'Use dramatic emphasis, suspense and expressive storytelling without overacting.'
  };

  const instructions = styles[style] || styles.conversational;

  try {
    const r = await fetch('https://api.openai.com/v1/audio/speech', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + key,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        model: 'gpt-4o-mini-tts',
        input: cleanText,
        voice: selectedVoice,
        instructions,
        response_format: 'mp3'
      })
    });

    if (!r.ok) {
      const errorText = await r.text();
      let message = 'Voice generation failed.';

      try {
        const errorData = JSON.parse(errorText);
        message = errorData.error?.message || message;
      } catch {}

      console.error('Voice API error:', message);

      return res.status(r.status).json({
        error: message
      });
    }

    const audioBuffer = await r.arrayBuffer();
    const audioBase64 = Buffer.from(audioBuffer).toString('base64');

    res.json({
      audio: 'data:audio/mpeg;base64,' + audioBase64,
      voice: selectedVoice
    });

  } catch (e) {
    console.error('Voice generation error:', e.message);

    res.status(500).json({
      error: 'Voice service connection failed.'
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

// SERVER
app.listen(
  process.env.PORT || 3000,
  () => console.log('NILVEX running')
);
