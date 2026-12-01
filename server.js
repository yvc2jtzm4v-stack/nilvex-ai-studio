const express = require('express');
const path = require('path');

const app = express();

app.use(express.json({ limit: '15mb' }));
app.use(express.static(path.join(__dirname, 'public')));

const key = process.env.OPENAI_API_KEY;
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
      error: 'API key is not configured.'
    });
  }

  const {
    topic,
    language,
    intent
  } = req.body;

  if (!topic || typeof topic !== 'string' || topic.trim().length < 3) {
    return res.status(400).json({
      error: 'Enter a valid research topic.'
    });
  }

  const researchPrompt = `
You are a professional researcher and fact-checker.

Research the following topic using web search.

TOPIC:
${topic.trim()}

RESEARCH PURPOSE:
${intent || 'Neutral / Balanced Explainer'}

OUTPUT LANGUAGE:
${language || 'English'}

RESEARCH RULES:

1. Search for reliable and relevant sources.
2. Prioritize official websites, primary sources, credible news organizations,
   research papers and direct documentation.
3. Verify important facts by comparing multiple sources when possible.
4. Clearly distinguish confirmed facts from opinions, allegations,
   estimates and unverified claims.
5. If sources disagree, explain the disagreement.
6. Never invent facts, statistics, quotes, dates, specifications or sources.
7. Mention when information is unavailable or cannot be verified.
8. For current information, mention relevant dates.
9. Avoid generic filler.
10. Make the research useful for creating a video.

OUTPUT FORMAT:

# RESEARCH SUMMARY

Explain the topic clearly.

# VERIFIED FACTS

List important verified information.

For every important fact:
- Fact
- Context
- Source / evidence

# IMPORTANT DETAILS

Include specific figures, dates, events, specifications or examples
only when supported by sources.

# DIFFERENT VIEWPOINTS

Explain relevant opposing viewpoints, controversies or disagreements.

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
        tools: [
          {
            type: 'web_search'
          }
        ],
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
storyboard director, fact-checker and AI content production assistant.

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
${research || 'No research has been provided. Use your existing knowledge carefully and do not invent current facts.'}

CONTENT INTENT RULES:

The Creator Intent MUST influence the script.

Neutral / Balanced Explainer:
Present information objectively and fairly.

Positive / Praise:
Highlight strengths and positive aspects.
Do not fabricate praise or claims.

Critical Analysis:
Analyze weaknesses, limitations, concerns and evidence.
Avoid unsupported accusations.

Comparison:
Compare relevant options using clear and fair criteria.

Viral / Hype:
Use a powerful hook, curiosity and high engagement.
Do not exaggerate facts or make false claims.

Sales Promotion:
Use persuasive marketing language and a strong CTA.
Never invent prices, offers, specifications or guarantees.

News Explainer:
Explain the event clearly, accurately and in context.

Documentary / Investigative:
Use evidence, chronology, context and unanswered questions.
Clearly separate allegations from verified facts.

Emotional Storytelling:
Build an emotional narrative without inventing real events.

Personal Opinion:
Use a clear opinion-based perspective while separating facts from opinions.

Educational:
Explain the topic in an easy-to-understand way.

FACTUAL ACCURACY:

- Prioritize the supplied research.
- Do not invent facts, statistics, quotations, specifications,
  product details, news events or claims.
- If a fact is supported by supplied research, use it accurately.
- If a claim is uncertain, clearly mark it as unverified.
- Never invent source names or citations.
- If research contains source links, preserve relevant links
  in the final content where useful.
- Avoid generic filler.
- Make the content specific to the topic.

LANGUAGE QUALITY:

- Spoken dialogue must use the selected language.
- For Marathi, use natural conversational Marathi.
- Marathi should sound like a real Marathi creator speaking.
- Avoid stiff textbook Marathi and unnecessary English.
- Use English technical terms only when they sound natural.
- Use natural sentence length and spoken rhythm.
- Avoid repetitive words and filler.
- Dialogue must be easy for AI voice generation.
- Write numbers in a pronunciation-friendly way where appropriate.

Visual prompts must be written in English.

OUTPUT FORMAT — FOLLOW EXACTLY:

# 1. CONTENT STRATEGY

Content angle:
Target audience:
Core message:
Emotional approach:
Hook strategy:
Creator intent:

# 2. SPOKEN SCRIPT

Write ONLY the actual words that will be spoken.

Divide the script into separate scenes.

Use this exact heading format:

### Scene 1 | 0-5 sec

Dialogue:
Only the words spoken.

### Scene 2 | 5-10 sec

Dialogue:
Only the words spoken.

### Scene 3 | 10-15 sec

Dialogue:
Only the words spoken.

Continue for all scenes required by the total video duration.

SPOKEN SCRIPT RULES:

- Dialogue must be separated scene by scene.
- Each scene must have its own time range.
- Only spoken words belong under Dialogue.
- Never put camera instructions inside Dialogue.
- Never put visual descriptions inside Dialogue.
- Never put editing notes inside Dialogue.
- Never include sound effects, captions, hashtags or production notes.
- Do not write labels such as "Narrator:", "Voiceover:"
  or "Visual:" inside spoken text unless genuinely spoken.
- Dialogue must sound natural when read aloud.
- Avoid unnecessary filler and repetitive lines.
- Use appropriate pacing for the selected duration.
- Every scene should contain meaningful spoken content.
- Do not make scenes unnecessarily long.
- Ensure the complete spoken script fits the requested duration.

# 3. SCENE-BY-SCENE STORYBOARD

Create one storyboard entry for every spoken scene.

Storyboard scenes must match the spoken script scene numbers
and timings exactly.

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

STORYBOARD RULES:

- One storyboard entry per spoken scene.
- Same scene number and timing.
- Image prompts must be usable independently.
- Do not combine multiple scenes into one image prompt.
- Avoid vague visual prompts.
- Maintain visual continuity when relevant.
- For product videos, use the exact product identity provided.
- Never invent or substitute a different product.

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
- Creator intent is followed.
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
      image: 'data:image/png;base64,' + image
    });

  } catch (e) {

    console.error('Image generation error:', e.message);

    res.status(500).json({
      error: 'Image generation connection failed.'
    });

  }

});

/* ================================
   AI VOICEOVER
================================ */

app.post('/api/generate-voice', async (req, res) => {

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
      'Speak with cinematic storytelling, natural pauses, emotional depth and a confident tone. Pronounce words clearly.',

    energetic:
      'Speak energetically, engagingly and clearly, like a social media creator. Maintain natural pronunciation.',

    news:
      'Speak like a professional news presenter: clear, serious, neutral and authoritative.',

    calm:
      'Speak calmly, warmly and naturally with a relaxed pace.',

    conversational:
      'Speak naturally and conversationally, like talking to a friend. Avoid robotic delivery.',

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

/* ================================
   HEALTH CHECK
================================ */

app.get('/api/health', (req, res) => {

  res.json({
    ok: true,
    configured: !!key
  });

});

/* ================================
   SERVER
================================ */

app.listen(
  process.env.PORT || 3000,
  () => console.log('NILVEX running')
);
