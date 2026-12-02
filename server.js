const express = require('express');
const path = require('path');
const app = express();

app.use(express.json({ limit: '30mb' }));
app.use(express.static(path.join(__dirname, 'public')));

const key = process.env.OPENAI_API_KEY;
const elevenLabsKey = process.env.ELEVENLABS_API_KEY;
const model = process.env.OPENAI_MODEL || 'gpt-4.1-mini';

const hits = new Map();
const researchHits = new Map();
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

function extractResponseText(data) {
  if (data.output_text) return data.output_text;
  return (data.output || [])
    .flatMap(item => item.content || [])
    .filter(item => item.type === 'output_text')
    .map(item => item.text || '')
    .join('\n');
}

function extractCitations(data) {
  const citations = [];

  for (const item of data.output || []) {
    for (const content of item.content || []) {
      for (const annotation of content.annotations || []) {
        if (annotation.type === 'url_citation' && annotation.url) {
          citations.push({
            title: annotation.title || annotation.url,
            url: annotation.url
          });
        }
      }
    }
  }

  return [...new Map(citations.map(x => [x.url, x])).values()];
}

/* ================================
   DEEP RESEARCH / WEB SEARCH
================================ */

app.post('/api/research', async (req, res) => {
  if (!rateLimit(researchHits, req.ip, 5)) {
    return res.status(429).json({
      error: 'Research limit reached. Please wait a minute.'
    });
  }

  if (!key) {
    return res.status(503).json({
      error: 'OpenAI API key is not configured.'
    });
  }

  const { topic, language, intent } = req.body;

  if (!topic || typeof topic !== 'string' || topic.trim().length < 3) {
    return res.status(400).json({
      error: 'Enter a valid research topic.'
    });
  }

  const prompt = `
You are a professional researcher, fact-checker and content researcher.

Research this topic using web search.

TOPIC:
${topic.trim()}

RESEARCH PURPOSE:
${intent || 'Neutral / Balanced Explainer'}

OUTPUT LANGUAGE:
${language || 'English'}

RESEARCH RULES:
1. Search reliable and relevant sources.
2. Prioritize official websites, primary sources, credible news,
   research papers and direct documentation.
3. Verify important claims using multiple sources where possible.
4. Clearly distinguish facts, opinions, allegations, estimates
   and unverified claims.
5. Explain disagreements between sources.
6. Never invent facts, statistics, quotations, dates,
   specifications or sources.
7. Mention when information cannot be verified.
8. For current information, mention relevant dates.
9. Avoid generic filler.
10. Make the research useful for creating a video.
11. Preserve exact technical specifications and important details.
12. Do not blindly accept claims from the topic itself.

OUTPUT FORMAT:

# RESEARCH SUMMARY

# VERIFIED FACTS

For every important fact:
- Fact
- Context
- Evidence/source

# IMPORTANT DETAILS

# DIFFERENT VIEWPOINTS

# WHAT IS NOT VERIFIED

# VIDEO CONTENT ANGLES

- Neutral explainer
- Positive angle
- Critical angle
- Viral storytelling angle

# SOURCES

Include clickable source links wherever possible.

Do not present speculation as fact.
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
        tools: [{ type: 'web_search' }],
        input: prompt
      })
    });

    const d = await r.json();

    if (!r.ok) {
      console.error('Research API error:', d);
      return res.status(r.status).json({
        error: d.error?.message || 'Research API error.'
      });
    }

    let result = extractResponseText(d);
    const citations = extractCitations(d);

    if (citations.length) {
      result += '\n\n# SOURCE LINKS\n\n';
      citations.forEach((source, index) => {
        result += `${index + 1}. ${source.title}\n${source.url}\n\n`;
      });
    }

    if (!result.trim()) {
      return res.status(500).json({
        error: 'Research returned an empty response.'
      });
    }

    res.json({ result, citations, model });

  } catch (e) {
    console.error('Research error:', e.message);
    res.status(500).json({
      error: 'Research service connection failed.'
    });
  }
});

/* ================================
   CONTENT GENERATION
================================ */

app.post('/api/generate', async (req, res) => {
  if (!rateLimit(hits, req.ip, 8)) {
    return res.status(429).json({
      error: 'Too many requests. Wait a minute.'
    });
  }

  if (!key) {
    return res.status(503).json({
      error: 'OpenAI API key is not configured.'
    });
  }

  const {
    topic,
    format,
    language,
    style,
    duration,
    audience,
    extra,
    intent,
    research
  } = req.body;

  if (!topic || typeof topic !== 'string' || topic.trim().length < 3) {
    return res.status(400).json({
      error: 'Enter a valid topic.'
    });
  }

  const prompt = `
You are a professional content strategist, scriptwriter,
storyboard director, fact-checker and AI content producer.

Create a professional, production-ready content brief.

PROJECT DETAILS:
Topic: ${topic.trim()}
Format: ${format || 'Short video'}
Language: ${language || 'English'}
Style: ${style || 'Engaging'}
Duration: ${duration || '60 seconds'}
Audience: ${audience || 'General audience'}

CREATOR INTENT:
${intent || 'Neutral / Balanced Explainer'}

ADDITIONAL INSTRUCTIONS:
${extra || 'None'}

RESEARCH PROVIDED:
${research || 'No research provided. Do not invent current facts.'}

INTENT RULES:
Neutral: Present information objectively and fairly.
Positive: Highlight genuine strengths. Do not fabricate praise.
Critical: Analyze weaknesses and concerns using evidence.
Comparison: Compare using clear and fair criteria.
Viral: Use a powerful hook without exaggerating facts.
Sales: Use persuasive marketing language and CTA.
News: Explain events accurately and in context.
Documentary: Use evidence, chronology and context.
Emotional: Build a narrative without inventing real events.
Opinion: Separate facts from opinions.
Educational: Explain the topic clearly.

FACTUAL ACCURACY:
- Prioritize supplied research.
- Do not invent facts, statistics, quotations,
  specifications, product details, events or claims.
- Clearly mark uncertain claims.
- Never invent source names or citations.
- Preserve relevant research links.
- Avoid generic filler.

LANGUAGE:
- Spoken dialogue must use the selected language.
- Marathi must be natural conversational Marathi.
- Hindi must be natural Indian Hindi.
- Hinglish must sound natural.
- Avoid stiff textbook language and unnecessary English.
- Use short, voice-friendly sentences.
- Avoid filler and repetition.

VOICE PERFORMANCE:
For every scene provide separate fields:
Character: male, female or neutral preference only.
The actual voice will be selected from the creator's ElevenLabs account.
Emotion: neutral, serious, curious, excited, emotional, sad,
angry, suspenseful, reassuring or confident.
Delivery: natural conversational, documentary narration,
news presenter, energetic creator, emotional storytelling,
dramatic narration, calm explanation or persuasive promotion.
Pause: none, short pause after first sentence,
pause after important statement, pause before question,
longer pause between thoughts.

These are production instructions, not guaranteed voice controls.
Do not put instructions inside spoken dialogue.

OUTPUT FORMAT:

# 1. CONTENT STRATEGY
Content angle:
Target audience:
Core message:
Emotional approach:
Hook strategy:
Creator intent:

# 2. SPOKEN SCRIPT

### Scene 1 | 0-5 sec

Character: male
Emotion: serious
Delivery: documentary narration
Pause: short pause after first sentence
Dialogue: Only the actual spoken words.

Create every scene in the same format.
Every scene must include all five fields.
Character is a preference hint, not a voice ID.

# 3. SCENE-BY-SCENE STORYBOARD

Create one storyboard for every spoken scene.
Scene numbers and timings must match.

### Scene 1 | 0-5 sec

Visual:
Camera:
English AI Image Prompt:
Write a detailed standalone prompt in English.
Include subject, environment, lighting, composition,
mood, camera perspective and realism.

# 4. EDITING & SOUND DESIGN
Editing style:
Transitions:
Background music:
Sound effects:
Pacing:
Color grading:

# 5. SOCIAL MEDIA CAPTION

# 6. HASHTAGS
Provide exactly 5 relevant hashtags.

# 7. TITLE & DESCRIPTION
For long-form content create title and description.
For short-form content create an optional short title.

FINAL QUALITY:
- Scene-wise spoken script.
- All five voice fields per scene.
- Dialogue contains spoken words only.
- One storyboard per spoken scene.
- English visual prompts.
- Consistent timings.
- No fabricated facts.
- Easy to use for scene-wise voice generation.
`;

  try {
    const r = await fetch('https://api.openai.com/v1/responses', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + key,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ model, input: prompt })
    });

    const d = await r.json();

    if (!r.ok) {
      console.error('Content API error:', d);
      return res.status(r.status).json({
        error: d.error?.message || 'AI API error.'
      });
    }

    const result = extractResponseText(d);

    if (!result) {
      return res.status(500).json({
        error: 'AI returned an empty response.'
      });
    }

    res.json({ result, model });

  } catch (e) {
    console.error('Content generation error:', e.message);
    res.status(500).json({
      error: 'AI service connection failed.'
    });
  }
});

/* ================================
   IMAGE GENERATION
================================ */

app.post('/api/generate-image', async (req, res) => {
  if (!rateLimit(imageHits, req.ip, 3)) {
    return res.status(429).json({
      error: 'Image limit reached. Wait a minute.'
    });
  }

  if (!key) {
    return res.status(503).json({
      error: 'OpenAI API key is not configured.'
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

  const isLandscape = format === 'YouTube Video (16:9)';
  const size = isLandscape ? '1536x1024' : '1024x1536';

  const formatInstructions = isLandscape
    ? 'Create a landscape composition suitable for a 16:9 video frame. Keep the main subject centered with safe margins.'
    : 'Create a vertical portrait composition suitable for a 9:16 short video. Keep the main subject centered and avoid important elements near the edges.';

  try {
    const r = await fetch('https://api.openai.com/v1/images/generations', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + key,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        model: 'gpt-image-2.5-flare',
        prompt: `${prompt}\n\n${formatInstructions}`,
        size,
        quality: 'medium',
        n: 1
      })
    });

    const d = await r.json();

    if (!r.ok) {
      console.error('Image API error:', d);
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
      image: 'data:image/png;base64,' + image,
      format: 'png',
      size
    });

  } catch (e) {
    console.error('Image generation error:', e.message);
    res.status(500).json({
      error: 'Image generation connection failed.'
    });
  }
});

/* ================================
   ELEVENLABS VOICE ENGINE
================================ */

const languageCodes = {
  Marathi: 'mr',
  Hindi: 'hi',
  Hinglish: 'hi',
  English: 'en'
};

const emotionTags = {
  excited: '[happily] ',
  emotional: '[sad] ',
  sad: '[sad] ',
  angry: '[angry] ',
  suspenseful: '[whispers] '
};

function normalizeKey(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ');
}

function applyPauseGuidance(text, pause) {
  let result = String(text || '').trim();
  const instruction = normalizeKey(pause);

  if (!result || !instruction || instruction === 'none') {
    return result;
  }

  const sentences = result.match(/[^.!?।]+[.!?।]?/g) || [result];

  if (instruction.includes('before question')) {
    const index = sentences.findIndex(s => s.includes('?'));

    if (index > 0) {
      sentences[index - 1] =
        sentences[index - 1].replace(/[.!?।]*$/, '...');

      return sentences.join(' ').trim();
    }
  }

  if (
    instruction.includes('first sentence') ||
    instruction.includes('important statement') ||
    instruction.includes('between thoughts')
  ) {
    if (sentences.length > 1) {
      sentences[0] =
        sentences[0].replace(/[.!?।]*$/, '...');

      return sentences.join(' ').trim();
    }
  }

  return result;
}

/* LOAD VOICES FROM THE USER'S ELEVENLABS ACCOUNT */

app.get('/api/elevenlabs/voices', async (req, res) => {
  if (!elevenLabsKey) {
    return res.status(503).json({
      error: 'ELEVENLABS_API_KEY is not configured in Render.'
    });
  }

  try {
    const r = await fetch('https://api.elevenlabs.io/v1/voices', {
      headers: {
        'xi-api-key': elevenLabsKey,
        Accept: 'application/json'
      }
    });

    const d = await r.json();

    if (!r.ok) {
      return res.status(r.status).json({
        error: d.detail?.message || d.detail ||
          d.message || 'Unable to load ElevenLabs voices.'
      });
    }

    const voices = (d.voices || []).map(v => ({
      voice_id: v.voice_id,
      name: v.name,
      category: v.category || '',
      description: v.description || '',
      labels: v.labels || {},
      preview_url: v.preview_url || '',
      is_owner: v.category === 'cloned' ||
        v.category === 'generated'
    }));

    res.json({ voices });

  } catch (e) {
    console.error('ElevenLabs voices error:', e.message);
    res.status(500).json({
      error: 'ElevenLabs voice list connection failed.'
    });
  }
});

/* GENERATE SCENE VOICE */

app.post('/api/generate-voice', async (req, res) => {
  if (!rateLimit(voiceHits, req.ip, 20)) {
    return res.status(429).json({
      error: 'Voice generation limit reached. Wait a minute.'
    });
  }

  if (!elevenLabsKey) {
    return res.status(503).json({
      error: 'ELEVENLABS_API_KEY is not configured in Render.'
    });
  }

  const {
    text,
    voice_id,
    voice,
    language,
    emotion,
    delivery,
    pause
  } = req.body;

  const selectedVoice = voice_id || voice;

  if (
    !selectedVoice ||
    typeof selectedVoice !== 'string' ||
    selectedVoice.length > 200
  ) {
    return res.status(400).json({
      error: 'Select an ElevenLabs voice.'
    });
  }

  if (!text || typeof text !== 'string' || text.trim().length < 2) {
    return res.status(400).json({
      error: 'Enter voiceover text.'
    });
  }

  if (text.trim().length > 3000) {
    return res.status(400).json({
      error: 'ElevenLabs scene limit is 3000 characters. Split this scene into smaller scenes.'
    });
  }

  const selectedLanguage = language || 'Marathi';
  const languageCode = languageCodes[selectedLanguage];

  if (!languageCode) {
    return res.status(400).json({
      error: 'Unsupported voice language.'
    });
  }

  const selectedEmotion = normalizeKey(emotion);
  let spoken = applyPauseGuidance(text, pause);

  const tag = emotionTags[selectedEmotion] || '';

  if (
    tag &&
    !/^\[(?:sad|angry|happily|whispers|shouts|laughs|sighs|clears throat)\]/i.test(spoken)
  ) {
    spoken = tag + spoken;
  }

  try {
    const r = await fetch(
      `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(selectedVoice)}?output_format=mp3_44100_128`,
      {
        method: 'POST',
        headers: {
          'xi-api-key': elevenLabsKey,
          'Content-Type': 'application/json',
          Accept: 'audio/mpeg'
        },
        body: JSON.stringify({
          text: spoken,
          model_id: 'eleven_v3',
          language_code: languageCode,
          voice_settings: {
            stability: 0.5,
            similarity_boost: 0.75
          }
        })
      }
    );

    if (!r.ok) {
      const message = await r.text();
      console.error('ElevenLabs TTS error:', r.status, message);

      let detail = message;
      try {
        const j = JSON.parse(message);
        detail = j.detail?.message || j.detail || j.message || message;
      } catch (_) {}

      return res.status(r.status).json({
        error: typeof detail === 'string'
          ? detail.slice(0, 500)
          : 'ElevenLabs voice generation failed.'
      });
    }

    const audio = Buffer.from(await r.arrayBuffer()).toString('base64');

    if (!audio) {
      return res.status(500).json({
        error: 'ElevenLabs returned no audio data.'
      });
    }

    res.json({
      audio: 'data:audio/mpeg;base64,' + audio,
      voice: selectedVoice,
      language: selectedLanguage,
      model: 'eleven_v3',
      performance: {
        emotion: selectedEmotion || 'neutral',
        delivery: delivery || 'natural conversational',
        pause: pause || 'none',
        note: 'Delivery and pause are guidance; exact pace, pitch and timed silence are not guaranteed.'
      }
    });

  } catch (e) {
    console.error('ElevenLabs TTS connection error:', e.message);
    res.status(500).json({
      error: 'ElevenLabs voice service connection failed.'
    });
  }
});

/* ================================
   HEALTH CHECK
================================ */

app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    openaiConfigured: !!key,
    elevenLabsConfigured: !!elevenLabsKey,
    voiceEngine: 'ElevenLabs eleven_v3'
  });
});

/* ================================
   SERVER
================================ */

app.listen(
  process.env.PORT || 3000,
  () => console.log('NILVEX running')
);
