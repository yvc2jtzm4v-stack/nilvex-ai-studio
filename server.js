
const express = require('express');
const path = require('path');

const app = express();

app.use(express.json({ limit: '30mb' }));
app.use(express.static(path.join(__dirname, 'public')));

const key = process.env.OPENAI_API_KEY;
const sarvamKey = process.env.SARVAM_API_KEY;
const model = process.env.OPENAI_MODEL || 'gpt-4.1-mini';

const hits = new Map();
const researchHits = new Map();
const imageHits = new Map();
const voiceHits = new Map();

/* RATE LIMIT */

function rateLimit(map, ip, limit) {
  const now = Date.now();
  const recent = (map.get(ip) || []).filter(t => now - t < 60000);

  if (recent.length >= limit) return false;

  recent.push(now);
  map.set(ip, recent);

  return true;
}

/* RESPONSE TEXT EXTRACTION */

function extractResponseText(data) {
  if (data.output_text) return data.output_text;

  return (data.output || [])
    .flatMap(item => item.content || [])
    .filter(item => item.type === 'output_text')
    .map(item => item.text || '')
    .join('\n');
}

/* EXTRACT WEB CITATIONS */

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

  const unique = [];
  const seen = new Set();

  for (const citation of citations) {
    if (!seen.has(citation.url)) {
      seen.add(citation.url);
      unique.push(citation);
    }
  }

  return unique;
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

  const researchPrompt = `
You are a professional researcher, fact-checker and content researcher.

Research this topic using web search.

TOPIC:
${topic.trim()}

RESEARCH PURPOSE:
${intent || 'Neutral / Balanced Explainer'}

OUTPUT LANGUAGE:
${language || 'English'}

RESEARCH RULES:

1. Search for reliable and relevant sources.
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

Explain the topic clearly.

# VERIFIED FACTS

List important verified information.

For every important fact:
- Fact
- Context
- Evidence/source

# IMPORTANT DETAILS

Include figures, dates, specifications and examples only
when supported by sources.

# DIFFERENT VIEWPOINTS

Explain relevant opposing viewpoints, controversies
or disagreements.

# WHAT IS NOT VERIFIED

Mention claims that could not be reliably verified.

# VIDEO CONTENT ANGLES

Suggest useful angles for:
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
        input: researchPrompt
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

    res.json({
      result,
      citations,
      model
    });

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

CREATOR INTENT RULES:

Neutral / Balanced Explainer:
Present information objectively and fairly.

Positive / Praise:
Highlight genuine strengths. Do not fabricate praise.

Critical Analysis:
Analyze weaknesses, limitations, concerns and evidence.
Avoid unsupported accusations.

Comparison:
Compare using clear and fair criteria.

Viral / Hype:
Use a powerful hook and curiosity.
Do not exaggerate facts or make false claims.

Sales Promotion:
Use persuasive marketing language and CTA.
Never invent prices, offers, specifications or guarantees.

News Explainer:
Explain the event clearly, accurately and in context.

Documentary / Investigative:
Use evidence, chronology, context and unanswered questions.
Separate allegations from verified facts.

Emotional Storytelling:
Build an emotional narrative without inventing real events.

Personal Opinion:
Use a clear opinion-based perspective while separating
facts from opinions.

Educational:
Explain the topic in an easy-to-understand way.

FACTUAL ACCURACY:

- Prioritize supplied research.
- Do not invent facts, statistics, quotations,
  specifications, product details, events or claims.
- Use researched facts accurately.
- Clearly mark uncertain claims.
- Never invent source names or citations.
- Preserve relevant research links where useful.
- Avoid generic filler.
- Be specific to the topic.

LANGUAGE QUALITY:

- Spoken dialogue must use the selected language.
- For Marathi, use natural conversational Marathi.
- Marathi must sound like a real Marathi creator speaking.
- Avoid stiff textbook Marathi.
- Avoid unnecessary English.
- Use English technical terms only when natural.
- Use natural spoken rhythm and sentence length.
- Avoid repetitive words and filler.
- Dialogue must be easy for AI voice generation.
- Write numbers in pronunciation-friendly words where useful.
- Avoid unnatural transliteration.
- For Hindi, use natural conversational Indian Hindi.
- For Hinglish, use natural Indian conversational Hinglish.

Visual prompts MUST be written in English.

OUTPUT FORMAT:

# 1. CONTENT STRATEGY

Content angle:
Target audience:
Core message:
Emotional approach:
Hook strategy:
Creator intent:

# 2. SPOKEN SCRIPT

Write ONLY actual spoken words.

Divide into separate scenes.

Use this format:

### Scene 1 | 0-5 sec

Dialogue:
Only spoken words.

### Scene 2 | 5-10 sec

Dialogue:
Only spoken words.

Continue for all scenes.

SPOKEN SCRIPT RULES:

- Every scene has a number and time range.
- Only spoken words belong under Dialogue.
- No camera instructions in Dialogue.
- No visual descriptions in Dialogue.
- No editing notes in Dialogue.
- No sound effects, captions or production notes.
- Do not include narrator labels unless spoken.
- Natural delivery.
- Avoid filler and repetition.
- Appropriate pacing for duration.
- Meaningful dialogue in every scene.
- Entire script must fit the requested duration.

# 3. SCENE-BY-SCENE STORYBOARD

Create one storyboard for EVERY spoken scene.

Scene numbers and timings must match exactly.

### Scene 1 | 0-5 sec

Visual:
Describe exactly what appears on screen.

Camera:
Angle, movement and framing.

English AI Image Prompt:
Write a detailed standalone image-generation prompt in English.
Include subject, environment, lighting, composition,
mood, camera perspective and realism.

Continue for every scene.

STORYBOARD RULES:

- One storyboard per spoken scene.
- Same scene number and timing.
- Prompts must be usable independently.
- Never combine multiple scenes into one prompt.
- Avoid vague prompts.
- Maintain visual continuity.
- For product videos, use exact product identity.
- Never invent or substitute another product.
- Do not put readable text into images unless specifically needed.
- For graphics containing text, describe text separately
  as an editing overlay rather than relying on image AI.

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
- Every spoken scene has a matching storyboard.
- Timings are consistent.
- Visual prompts are in English.
- No fabricated facts.
- Creator intent is followed.
- Output is easy to copy and use for scene-wise voice generation.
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

  const size = isLandscape
    ? '1536x1024'
    : '1024x1536';

  const formatInstructions = isLandscape
    ? 'Create a landscape composition suitable for a 16:9 video frame. Keep the main subject centered with safe margins.'
    : 'Create a vertical portrait composition suitable for a 9:16 short video. Keep the main subject centered and avoid important elements near the edges.';

  const finalPrompt = `${prompt}\n\n${formatInstructions}`;

  try {

    const r = await fetch('https://api.openai.com/v1/images/generations', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + key,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        model: 'gpt-image-2.5-flare',
        prompt: finalPrompt,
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
   SARVAM MARATHI VOICE ENGINE
================================ */

/*
Sarvam Bulbul v3

Official Marathi recommendations:
Male: ratan
Female: priya, ritu

Text is sent in native script.
REST limit: 2500 characters per request.
*/

const sarvamSpeakers = [
  'shubh',
  'aditya',
  'rahul',
  'rohan',
  'amit',
  'dev',
  'ratan',
  'varun',
  'manan',
  'sumit',
  'kabir',
  'aayan',
  'ashutosh',
  'advait',
  'anand',
  'tarun',
  'sunny',
  'mani',
  'gokul',
  'vijay',
  'mohit',
  'rehan',
  'soham',
  'ritu',
  'priya',
  'neha',
  'pooja',
  'simran',
  'kavya',
  'ishita',
  'shreya',
  'roopa',
  'tanya',
  'shruti',
  'suhani',
  'kavitha',
  'rupali'
];

const languageCodes = {
  Marathi: 'mr-IN',
  Hindi: 'hi-IN',
  Hinglish: 'hi-IN',
  English: 'en-IN'
};

const languageDefaultVoices = {
  Marathi: 'ratan',
  Hindi: 'shubh',
  Hinglish: 'shubh',
  English: 'ratan'
};

const styleSettings = {
  cinematic: {
    pace: 0.92,
    pitch: -0.05,
    temperature: 0.75
  },

  energetic: {
    pace: 1.12,
    pitch: 0.08,
    temperature: 0.80
  },

  news: {
    pace: 0.98,
    pitch: 0,
    temperature: 0.45
  },

  calm: {
    pace: 0.88,
    pitch: -0.03,
    temperature: 0.55
  },

  conversational: {
    pace: 1.02,
    pitch: 0,
    temperature: 0.65
  },

  dramatic: {
    pace: 0.86,
    pitch: -0.08,
    temperature: 0.85
  }
};

app.post('/api/generate-voice', async (req, res) => {

  if (!rateLimit(voiceHits, req.ip, 20)) {
    return res.status(429).json({
      error: 'Voice generation limit reached. Wait a minute.'
    });
  }

  if (!sarvamKey) {
    return res.status(503).json({
      error: 'SARVAM_API_KEY is not configured in Render.'
    });
  }

  const {
    text,
    voice,
    speaker,
    style,
    language
  } = req.body;

  if (!text || typeof text !== 'string' || text.trim().length < 2) {
    return res.status(400).json({
      error: 'Enter voiceover text.'
    });
  }

  const cleanText = text.trim();

  if (cleanText.length > 2500) {
    return res.status(400).json({
      error: 'Sarvam supports up to 2500 characters per scene. Split this scene into smaller scenes.'
    });
  }

  const selectedLanguage = language || 'Marathi';
  const languageCode = languageCodes[selectedLanguage];

  if (!languageCode) {
    return res.status(400).json({
      error: 'Unsupported voice language.'
    });
  }

  /*
  Accept both the new speaker field and the old frontend voice field.
  This keeps the existing frontend compatible during the transition.
  */

  let selectedSpeaker = speaker || voice;

  if (!sarvamSpeakers.includes(selectedSpeaker)) {
    selectedSpeaker = languageDefaultVoices[selectedLanguage];
  }

  /*
  Use language-specific defaults when an old OpenAI voice name
  is received from the current frontend.
  */

  if (
    selectedLanguage === 'Marathi' &&
    !['ratan', 'priya', 'ritu'].includes(selectedSpeaker)
  ) {
    selectedSpeaker = 'ratan';
  }

  const selectedStyle = styleSettings[style]
    ? style
    : 'conversational';

  const delivery = styleSettings[selectedStyle];

  try {

    const r = await fetch('https://api.sarvam.ai/text-to-speech', {
      method: 'POST',
      headers: {
        'api-subscription-key': sarvamKey,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        text: cleanText,
        model: 'bulbul:v3',
        speaker: selectedSpeaker,
        language_code: languageCode,
        pace: delivery.pace,
        pitch: delivery.pitch,
        temperature: delivery.temperature,
        loudness: 1.0,
        speech_sample_rate: 24000,
        output_audio_codec: 'mp3'
      })
    });

    const data = await r.json();

    if (!r.ok) {

      const message =
        data.error?.message ||
        data.message ||
        'Sarvam voice generation failed.';

      console.error('Sarvam TTS error:', message);

      return res.status(r.status).json({
        error: message
      });

    }

    const audioBase64 = data.audios?.[0];

    if (!audioBase64) {
      return res.status(500).json({
        error: 'Sarvam returned no audio data.'
      });
    }

    res.json({
      audio: 'data:audio/mpeg;base64,' + audioBase64,
      voice: selectedSpeaker,
      language: selectedLanguage,
      model: 'bulbul:v3',
      requestId: data.request_id || null
    });

  } catch (e) {

    console.error('Sarvam voice connection error:', e.message);

    res.status(500).json({
      error: 'Sarvam voice service connection failed.'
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
    sarvamConfigured: !!sarvamKey,
    voiceEngine: 'Sarvam Bulbul v3'
  });
});

/* ================================
   SERVER
================================ */

app.listen(
  process.env.PORT || 3000,
  () => console.log('NILVEX running')
);
