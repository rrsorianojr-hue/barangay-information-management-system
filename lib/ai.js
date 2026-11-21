// AI writing, grammar assistant, filter-aware print headings, per-field suggestions, periodic reports, and FAQ responder.
const db = require('../db');
const u = require('./util');
const content = require('./content');

const DEFAULT_GROQ_API_KEY = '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';

const { AsyncLocalStorage } = require('async_hooks');
const AnthropicSdk = require('@anthropic-ai/sdk');
const Anthropic = AnthropicSdk.default || AnthropicSdk;

const CLAUDE_MODEL = 'claude-opus-5-5';

// Keys are kept in private settings (names starting with "_"), never sent to pages.
const privateSetting = async (key) => ((await db.one('SELECT value FROM settings WHERE key=$1', [key])) || {}).value || '';

async function getAnthropicKey() {
  return String(process.env.ANTHROPIC_API_KEY || '').trim() || String(await privateSetting('_anthropic_api_key')).trim();
}

async function getApiKey() {
  const envKey = String(process.env.GROQ_API_KEY || process.env.GEMINI_API_KEY || '').trim();
  if (envKey) return envKey;
  const dbKey = String(await privateSetting('_ai_api_key')).trim();
  return dbKey || DEFAULT_GROQ_API_KEY;
}

async function hasApiKey() {
  return Boolean((await getAnthropicKey()) || (await getApiKey()));
}

async function provider() {
  return (await getAnthropicKey()) ? 'claude' : 'groq';
}

// Language for AI-written text, chosen by the user (English, Tagalog or Bisaya).
// Set once per request by languageMiddleware, so every AI feature follows it.
const LANGUAGES = { en: 'English', tl: 'Tagalog (Filipino)', ceb: 'Bisaya (Cebuano)' };
const langStore = new AsyncLocalStorage();
function languageMiddleware(req, res, next) {
  const cookie = String(req.headers.cookie || '');
  const m = cookie.match(/(?:^|;\s*)ai_lang=(en|tl|ceb)/);
  const fromHeader = String(req.get('x-ai-language') || '');
  const lang = LANGUAGES[fromHeader] ? fromHeader : (m ? m[1] : 'en');
  res.locals.aiLanguage = lang;
  langStore.run({ lang }, next);
}
function languageRule() {
  const store = langStore.getStore();
  const lang = store && LANGUAGES[store.lang] ? store.lang : 'en';
  if (lang === 'en') return '';
  return `\n\nLanguage: write every human-readable sentence (titles, descriptions, messages, paragraphs) in ${LANGUAGES[lang]}. Keep names, dates, amounts, legal citations, {{placeholders}}, HTML tags and JSON keys exactly as they are.`;
}

// JSON replies: the AI service sometimes rejects its own JSON ("failed_generation").
// Then ask again without strict JSON mode and pull the JSON object out of the text.
function extractJson(text) {
  const t = String(text || '').replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
  try { JSON.parse(t); return t; } catch (e) { /* look for an object inside */ }
  const start = t.indexOf('{');
  const end = t.lastIndexOf('}');
  if (start >= 0 && end > start) {
    const inner = t.slice(start, end + 1);
    try { JSON.parse(inner); return inner; } catch (e) { /* fall through */ }
  }
  throw new u.UserError('The AI reply could not be read. Please try again, or add a little more detail.');
}

async function callGemini(opts) {
  if (!opts.jsonMode) return callModel(opts);
  try {
    return extractJson(await callModel(opts));
  } catch (err) {
    const retryable = /failed_generation|json|could not be read/i.test(String(err.message || ''));
    if (!retryable) throw err;
    const text = await callModel({
      ...opts,
      jsonMode: false,
      temperature: Math.min(opts.temperature == null ? 0.45 : opts.temperature, 0.3),
      prompt: opts.prompt + '\n\nReply with exactly one valid JSON object and nothing else: no explanations, no code fences.',
    });
    return extractJson(text);
  }
}

// Claude (Anthropic API). Effort stays low for short form-filling help, so replies are quick.
async function callClaude({ systemInstruction, prompt, jsonMode }) {
  const client = new Anthropic({ apiKey: await getAnthropicKey(), timeout: 90 * 1000, maxRetries: 2 });
  const system = systemInstruction + languageRule()
    + (jsonMode ? '\n\nReply with exactly one valid JSON object and nothing else: no explanations, no code fences.' : '');
  let response;
  try {
    response = await client.beta.messages.create({
      model: CLAUDE_MODEL,
      max_tokens: 16000,
      output_config: { effort: 'low' },
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      system,
      messages: [{ role: 'user', content: prompt }],
    });
  } catch (err) {
    if (err instanceof Anthropic.AuthenticationError) throw new u.UserError('The Claude API key was not accepted. Check it under Website > AI key.');
    if (err instanceof Anthropic.RateLimitError) throw new u.UserError('The AI service is busy right now. Please try again in a minute.');
    if (err instanceof Anthropic.APIConnectionError) throw new u.UserError('Could not connect to the AI service. Check your internet connection and try again.');
    if (err instanceof Anthropic.APIError) throw new u.UserError(`AI service error (${err.status || 'unknown'}). Please try again.`);
    throw err;
  }
  if (response.stop_reason === 'refusal') {
    throw new u.UserError('The AI declined this request. Try rewording it.');
  }
  const text = response.content
    .filter((b) => b.type === 'text')
    .map((b) => b.text)
    .join('')
    .trim();
  if (!text) throw new u.UserError('The AI returned an empty response. Try adding a bit more detail.');
  return text;
}

async function callModel({ systemInstruction, prompt, jsonMode = false, temperature = 0.45 }) {
  if ((await provider()) === 'claude') return callClaude({ systemInstruction, prompt, jsonMode });
  systemInstruction += languageRule();
  const apiKey = await getApiKey();
  if (!apiKey) {
    throw new u.UserError('AI API key is not configured.');
  }

  const url = 'https://api.groq.com/openai/v1/chat/completions';
  const body = {
    model: 'openai/gpt-oss-120b',
    messages: [
      { role: 'system', content: systemInstruction },
      { role: 'user', content: prompt },
    ],
    temperature,
    ...(jsonMode ? { response_format: { type: 'json_object' } } : {}),
  };

  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(body),
    });
  } catch (err) {
    throw new u.UserError('Could not connect to the AI service. Check your internet connection and try again.');
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = (data.error && data.error.message) || `AI service error (${res.status})`;
    throw new u.UserError(msg);
  }

  const text =
    data.choices &&
    data.choices[0] &&
    data.choices[0].message &&
    String(data.choices[0].message.content || '').trim();

  if (!text) {
    throw new u.UserError('The AI returned an empty response. Try adding a bit more detail.');
  }
  return text;
}

const stripHtml = (html) => String(html || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

function brgyContext(settings) {
  const parts = [
    settings.barangay ? `Barangay ${settings.barangay}` : '',
    settings.municipality || '',
    settings.province || '',
  ].filter(Boolean);
  const place = parts.join(', ') || 'the Barangay';
  const captain = settings.captain ? `Punong Barangay: ${settings.captain}.` : '';
  return `You are an official local government communications and records assistant for ${place}, Philippines. ${captain} Write clear, accurate, formal, and community-appropriate Philippine LGU content. Never invent fake dates, phone numbers, or fees that were not provided.`;
}

async function generateDraft({ contextType, itemType, targetField, targetLabel, notes, existingTitle, existingCategory, topic, formFields }) {
  const cleanNotes = String(notes || topic || '').trim();
  if (!cleanNotes && !existingTitle) {
    throw new u.UserError('Please enter a short topic, rough notes, or a title first.');
  }

  const settings = await u.getSettings();
  const sys = brgyContext(settings);

  if (contextType === 'site_page') {
    const isPlain = targetField === 'land_area';
    const prompt = [
      `Write website page content for the section: "${targetLabel || targetField}".`,
      `Notes / facts provided by barangay staff: ${cleanNotes || existingTitle}`,
      isPlain
        ? 'Return plain text only (no HTML tags).'
        : 'Format the output as clean semantic HTML using only <p>, <h3>, <ul>, <ol>, <li>, and <strong> tags. Do not include <html>, <body>, or markdown code fences.',
    ].join('\n');

    const raw = await callGemini({ systemInstruction: sys, prompt, jsonMode: false });
    const cleaned = raw.replace(/^```html\s*/i, '').replace(/^```\s*/i, '').replace(/```$/i, '').trim();
    return { html: isPlain ? cleaned : u.sanitizeHtml(cleaned) };
  }

  if (itemType === 'faq') {
    const prompt = [
      'Create a helpful Frequently Asked Question (FAQ) entry for a Philippine barangay website based on these notes.',
      `Allowed categories (pick the single best exact match): ${JSON.stringify(content.FAQ_CATEGORIES)}`,
      existingTitle ? `Current question draft: ${existingTitle}` : '',
      existingCategory ? `Current category: ${existingCategory}` : '',
      `Staff notes: ${cleanNotes}`,
      'Return a JSON object with exact keys:',
      '- "question": clear, natural question from a resident perspective (ending with a question mark)',
      '- "category": exact string from allowed categories',
      '- "answer": clear, step-by-step HTML answer using <p>, <ul>, <ol>, <li>, and <strong> tags',
    ].filter(Boolean).join('\n');

    const raw = await callGemini({ systemInstruction: sys, prompt, jsonMode: true });
    const parsed = JSON.parse(raw);
    if (parsed.answer) parsed.answer = u.sanitizeHtml(parsed.answer);
    return { fields: parsed };
  }

  // Fill the fields that are really on the form (works for every kind of website item).
  if (contextType === 'collection' && Array.isArray(formFields) && formFields.length) {
    const list = formFields
      .filter((f) => f && /^[a-z0-9_]+$/i.test(String(f.name || '')))
      .map((f) => `- "${f.name}" (${String(f.label || f.name).slice(0, 80)}; ${f.kind}${Array.isArray(f.choices) && f.choices.length ? `; pick exactly one of ${JSON.stringify(f.choices.slice(0, 30))}` : ''})`);
    const prompt = [
      `Fill in a barangay website ${itemType || 'item'} form from these staff notes.`,
      existingTitle ? `Current title draft: ${existingTitle}` : '',
      `Staff notes: ${cleanNotes}`,
      'Form fields:',
      ...list,
      'Return a JSON object whose keys are exactly these field names. Use "" for a field the notes give no facts for (never invent dates, phone numbers, fees or names). For "html" fields use simple HTML (<p>, <ul>, <li>, <strong>, <h3>).',
    ].filter(Boolean).join('\n');
    const raw = await callGemini({ systemInstruction: sys, prompt, jsonMode: true });
    const parsed = JSON.parse(raw);
    const allowed = new Set(formFields.map((f) => f.name));
    const fields = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (!allowed.has(k) || v === null || v === undefined) continue;
      const f = formFields.find((x) => x.name === k);
      fields[k] = f && f.kind === 'html' ? u.sanitizeHtml(String(v)) : String(v);
    }
    return { fields };
  }

  if (itemType === 'post') {
    const prompt = [
      'Create a suggested barangay website post based on these notes.',
      `Allowed categories (pick the single best exact match): ${JSON.stringify(content.POST_CATEGORIES)}`,
      existingTitle ? `Current title draft: ${existingTitle}` : '',
      existingCategory ? `Current category: ${existingCategory}` : '',
      `Staff notes: ${cleanNotes}`,
      'Return a JSON object with exact keys:',
      '- "title": clear, engaging headline',
      '- "category": exact string from allowed categories',
      '- "event_time": time and venue string if mentioned (or empty string "")',
      '- "summary": concise 1-2 sentence plain-text summary for the news list',
      '- "body": well-structured HTML post body using <p>, <h3>, <ul>, <li>, <strong> tags',
    ].filter(Boolean).join('\n');

    const raw = await callGemini({ systemInstruction: sys, prompt, jsonMode: true });
    const parsed = JSON.parse(raw);
    if (parsed.body) parsed.body = u.sanitizeHtml(parsed.body);
    return { fields: parsed };
  }

  if (itemType === 'service') {
    const prompt = [
      'Create a barangay service guide entry based on these notes.',
      `Allowed categories (pick the single best exact match): ${JSON.stringify(content.SERVICE_CATEGORIES)}`,
      existingTitle ? `Service name draft: ${existingTitle}` : '',
      `Staff notes: ${cleanNotes}`,
      'Return a JSON object with exact keys:',
      '- "name": official service name',
      '- "category": exact string from allowed categories',
      '- "summary": 1-2 sentence plain-text description of the service',
      '- "requirements": newline-separated plain-text list of requirements (one per line, no bullets)',
      '- "processing_time": estimated duration if known (or "")',
      '- "who": who is eligible to apply',
      '- "steps": newline-separated plain-text steps to apply (one per line, no numbers)',
    ].filter(Boolean).join('\n');

    const raw = await callGemini({ systemInstruction: sys, prompt, jsonMode: true });
    return { fields: JSON.parse(raw) };
  }

  if (itemType === 'project') {
    const prompt = [
      'Create a barangay program/project description based on these notes.',
      `Allowed categories (pick the single best exact match): ${JSON.stringify(content.PROJECT_CATEGORIES)}`,
      existingTitle ? `Project name draft: ${existingTitle}` : '',
      `Staff notes: ${cleanNotes}`,
      'Return a JSON object with exact keys:',
      '- "title": clear project or program title',
      '- "category": exact string from allowed categories',
      '- "location": location if mentioned (or "")',
      '- "description": detailed HTML description (objectives, beneficiaries, expected impact) using <p>, <ul>, <li>, <strong> tags',
    ].filter(Boolean).join('\n');

    const raw = await callGemini({ systemInstruction: sys, prompt, jsonMode: true });
    const parsed = JSON.parse(raw);
    if (parsed.description) parsed.description = u.sanitizeHtml(parsed.description);
    return { fields: parsed };
  }

  if (itemType === 'official') {
    const prompt = [
      'Write a concise, professional list of duties and committee responsibilities for a barangay official/staff member.',
      existingTitle ? `Name: ${existingTitle}` : '',
      `Details / position notes: ${cleanNotes}`,
      'Return a JSON object with exact key: "responsibilities" (plain text, 2-4 clear sentences or short lines).',
    ].filter(Boolean).join('\n');

    const raw = await callGemini({ systemInstruction: sys, prompt, jsonMode: true });
    return { fields: JSON.parse(raw) };
  }

  const prompt = [
    `Write a clear, helpful description/notes/caption for a barangay ${itemType || 'record'} entry.`,
    existingTitle ? `Title/Name: ${existingTitle}` : '',
    `Notes: ${cleanNotes}`,
    'Return a JSON object with exact keys: "notes" and "caption" (both plain text, 1-2 clear sentences).',
  ].filter(Boolean).join('\n');

  const raw = await callGemini({ systemInstruction: sys, prompt, jsonMode: true });
  return { fields: JSON.parse(raw) };
}

async function generateImagePrompt({ topic, style = 'documentary photojournalism', aspect = '16:9 wide banner' }) {
  const cleanTopic = String(topic || '').trim();
  if (!cleanTopic) throw new u.UserError('Please describe the image subject first.');
  const settings = await u.getSettings();
  const sys = brgyContext(settings);

  const prompt = [
    'Create a highly detailed, production-ready AI image generation prompt for an official Philippine Barangay visual.',
    `Subject: ${cleanTopic}`,
    `Visual Style: ${style}`,
    `Aspect Ratio: ${aspect}`,
    'Rules:',
    '- Describe authentic Philippine community setting, warm tropical natural lighting, composition, camera framing, depth of field, and realistic textures.',
    '- Explicitly avoid any embedded text, words, watermarks, or garbled lettering inside the image.',
    'Return a JSON object with exact keys:',
    '- "prompt": detailed 60–110 word positive prompt ready for Midjourney / Flux / Imagen',
    '- "negative_prompt": concise comma-separated list of artifacts to exclude',
  ].join('\n');

  const raw = await callGemini({ systemInstruction: sys, prompt, jsonMode: true, temperature: 0.5 });
  return JSON.parse(raw);
}

// Guided prompt for outside image tools (ChatGPT, Gemini, Canva, Midjourney...). The barangay
// pastes the result into the tool of their choice; this app does not make the image itself.
const IMAGE_KINDS = {
  tarpaulin: 'a printed event tarpaulin (large-format vinyl banner) with clear, readable text',
  poster: 'a printed A4 / letter poster or flyer with clear, readable text',
  social: 'a social media post graphic with short, readable text',
  photo: 'a realistic photograph with no text at all',
  background: 'a plain background artwork for a certificate, ID or slide, with no text and empty space in the middle',
};

async function buildImagePrompt(d = {}) {
  const kind = IMAGE_KINDS[d.kind] ? d.kind : 'tarpaulin';
  const settings = await u.getSettings();
  const lines = [];
  const add = (label, v) => { const t = String(v || '').trim(); if (t) lines.push(`- ${label}: ${t.slice(0, 400)}`); };
  add('Size / shape', d.size);
  add('Orientation', d.orientation);
  add('Main title (exact wording)', d.headline);
  add('Second line (exact wording)', d.subheadline);
  add('Date', d.date);
  add('Time', d.time);
  add('Venue', d.venue);
  add('Organizer / sponsors', d.organizer);
  add('Other text to include (exact wording)', d.other_text);
  add('What should be shown (people, scene, objects)', d.scene);
  add('Colors / theme', d.colors);
  add('Style', d.style);
  add('Logos', d.logos);
  add('Extra notes', d.notes);
  if (!lines.length) throw new u.UserError('Fill in at least the title or what the picture should show.');

  const textRules = kind === 'photo' || kind === 'background'
    ? 'The image must contain no words, letters, numbers or watermarks.'
    : 'Quote every piece of text exactly, in double quotes, and say where each goes (top, centre, bottom) and how big. Ask for crisp, correctly spelled, high-contrast lettering. Keep the text short. Leave clear empty spaces for the official logos rather than drawing fake seals.';
  const prompt = [
    `Write ONE ready-to-paste prompt for an AI image generator to create ${IMAGE_KINDS[kind]} for Barangay ${settings.barangay || ''}, ${settings.municipality || ''}, ${settings.province || ''}, Philippines.`,
    'Details from the barangay staff:',
    ...lines,
    'Requirements for the prompt:',
    '- Start with what the image is and its exact size/aspect ratio (convert feet to a ratio, e.g. 3x6 ft = 1:2).',
    '- Describe layout, background, colors, lighting, style and mood in concrete words; authentic Filipino barangay setting and people where people appear.',
    `- ${textRules}`,
    '- Print-ready, high resolution, professional government look. No made-up phone numbers, dates or fees.',
    'Return a JSON object with exact keys:',
    '- "prompt": the full prompt (80-200 words)',
    '- "negative_prompt": short comma-separated list of things to avoid',
    '- "tips": one or two short sentences on finishing it (e.g. add the real barangay seal in Canva)',
  ].join('\n');
  const raw = await callGemini({ systemInstruction: brgyContext(settings), prompt, jsonMode: true, temperature: 0.5 });
  return JSON.parse(raw);
}

async function improveText({ text, mode, isHtml = false, fieldLabel = '' }) {
  const input = String(text || '').trim();
  if (!input) {
    throw new u.UserError('There is no text in this field yet. Type a few words first or use Auto-Draft.');
  }

  const settings = await u.getSettings();
  const sys = brgyContext(settings);

  const instructions = {
    grammar: 'Fix all grammar, spelling, capitalization, and punctuation errors while keeping the original meaning, tone, and language (English, Tagalog/Filipino, or Cebuano/Bisaya) intact.',
    formal: 'Rewrite this into a formal, respectful Philippine Barangay / LGU official announcement or document tone, fixing any grammar issues.',
    friendly: 'Rewrite this into a warm, clear, and easy-to-understand community-friendly tone for barangay residents, fixing any grammar issues.',
    expand: 'Expand these brief notes into well-written, complete, informative paragraphs (and bullet points where helpful) suitable for a barangay website.',
    shorten: 'Condense and summarize this into a crisp, clear 1 to 2 sentence summary without losing the key facts.',
  };

  const task = instructions[mode] || instructions.grammar;
  const formatRule = isHtml
    ? 'Preserve or use clean semantic HTML (<p>, <h3>, <ul>, <ol>, <li>, <strong>). Return ONLY the updated HTML without markdown code fences.'
    : 'Return ONLY the updated plain text (no HTML tags, no markdown asterisks, no quotes around the result).';

  const prompt = [
    fieldLabel ? `Field: ${fieldLabel}` : '',
    `Task: ${task}`,
    formatRule,
    '',
    'Text to improve:',
    input,
  ].filter(Boolean).join('\n');

  const raw = await callGemini({ systemInstruction: sys, prompt, jsonMode: false });
  const cleaned = raw.replace(/^```html\s*/i, '').replace(/^```\s*/i, '').replace(/```$/i, '').trim();
  return { result: isHtml ? u.sanitizeHtml(cleaned) : cleaned };
}

// Per-field AI suggestion for forms (residents, blotter/KP, health cases, inventory, documents)
async function suggestFieldValue({ moduleName = '', fieldName = '', fieldLabel = '', context = {}, currentValue = '', long = false }) {
  const settings = await u.getSettings();
  const sys = brgyContext(settings);

  const safeCtx = Object.entries(context || {})
    .filter(([, v]) => v != null && String(v).trim() !== '')
    .map(([k, v]) => `- ${k}: ${String(v).slice(0, 300)}`)
    .join('\n');

  const prompt = [
    `Provide a concise, practical, official Philippine Barangay entry for a single form field.`,
    moduleName ? `Module: ${moduleName}` : '',
    `Target Field: ${fieldLabel || fieldName}`,
    currentValue ? `Existing draft text: ${currentValue}` : '',
    safeCtx ? `Record Context:\n${safeCtx}` : '',
    'Return a JSON object with exact keys:',
    long
      ? '- "suggestion": ready-to-insert plain text for this field: a complete, well-organized text of 2 to 5 short paragraphs separated by blank lines (no markdown or HTML). Use the notes or draft as the facts; do not invent dates, amounts or names.'
      : '- "suggestion": ready-to-insert plain text appropriate for this exact field (1 to 3 concise sentences, no markdown or HTML)',
    '- "alternatives": array of 2 shorter alternative phrasings (plain text)',
  ].filter(Boolean).join('\n');

  const raw = await callGemini({ systemInstruction: sys, prompt, jsonMode: true, temperature: 0.35 });
  return JSON.parse(raw);
}

// Filter-aware official Document Title, Subtitle & Header Metadata for Print Reports
async function suggestPrintTitle({ filtersSummary, columnsSummary, moduleName = 'Resident Registry', activeFilters = {} }) {
  const settings = await u.getSettings();
  const sys = brgyContext(settings);
  const brgy = settings.barangay ? `BARANGAY ${String(settings.barangay).toUpperCase()}` : 'BARANGAY';

  const filterDetails = Object.entries(activeFilters || {})
    .filter(([, v]) => v != null && String(v).trim() !== '')
    .map(([k, v]) => `${k}: ${v}`)
    .join('; ');

  const prompt = [
    'Generate a formal, filter-aware Philippine Barangay printable report heading.',
    `Barangay: ${brgy}`,
    `Module: ${moduleName}`,
    `Active Filters Summary: ${filtersSummary || filterDetails || 'All active records'}`,
    columnsSummary ? `Selected Columns: ${columnsSummary}` : '',
    'Rules:',
    '- Reflect EVERY active filter accurately in the title/subtitle (e.g. specific Sitio/Purok, Sector like Senior Citizens / PWD / 4Ps / OSY / Voters, Organization, Sex, Age bracket, Disease type, Status, or Date Range).',
    '- If no filters are active, produce a clean official masterlist/logbook heading.',
    'Return a JSON object with exact keys:',
    '- "title": formal uppercase document title (e.g. "BARANGAY MANDAUG SITIO CENTRO SENIOR CITIZENS MASTERLIST")',
    '- "subtitle": concise 1-line descriptive subtitle reflecting active filters and scope',
    '- "suggested_filename": clean underscore filename without extension',
  ].filter(Boolean).join('\n');

  const raw = await callGemini({ systemInstruction: sys, prompt, jsonMode: true, temperature: 0.3 });
  return JSON.parse(raw);
}

// Daily, Weekly, Monthly, Quarterly, and Yearly Executive & DILG Compliance Report Generator
async function generatePeriodicReport({ period = 'monthly', periodLabel = '', dateFrom = '', dateTo = '', metrics = {}, focusArea = '' }) {
  const settings = await u.getSettings();
  const sys = brgyContext(settings);
  const brgy = settings.barangay ? `Barangay ${settings.barangay}` : 'the Barangay';

  const prompt = [
    `Prepare an official ${String(period).toUpperCase()} BARANGAY ACCOMPLISHMENT & OPERATIONS REPORT for ${brgy}.`,
    periodLabel ? `Reporting Period: ${periodLabel}` : '',
    dateFrom && dateTo ? `Coverage Dates: ${dateFrom} to ${dateTo}` : '',
    focusArea ? `Specific Committee / Focus Area: ${focusArea}` : '',
    `Verified System Statistics (JSON): ${JSON.stringify(metrics)}`,
    'Rules:',
    '- Ground all numbers strictly in the Verified System Statistics provided above. Do not invent figures.',
    '- Write in formal Philippine LGU / DILG reporting style.',
    'Return a JSON object with exact keys:',
    '- "report_title": formal uppercase heading for the period',
    '- "executive_summary": 1 concise paragraph summarizing overall barangay operations and service delivery',
    '- "key_highlights": array of 3 to 6 crisp bullet strings highlighting metrics across population, clearances/permits, KP peace & order, health surveillance, and community concerns',
    '- "recommendations": array of 2 to 4 actionable next-step recommendations for the Punong Barangay and Sangguniang Barangay',
    '- "narrative_html": clean semantic HTML (<p>, <h4>, <ul>, <li>, <strong>) ready to print on official barangay letterhead',
  ].filter(Boolean).join('\n');

  const raw = await callGemini({ systemInstruction: sys, prompt, jsonMode: true, temperature: 0.35 });
  const parsed = JSON.parse(raw);
  if (parsed.narrative_html) parsed.narrative_html = u.sanitizeHtml(parsed.narrative_html);
  return parsed;
}

// Suggest Certificate / Permit Template Format & Placeholders for Templates module
async function suggestTemplateFormat({ name, category, notes, availablePlaceholders }) {
  const settings = await u.getSettings();
  const sys = brgyContext(settings);

  const prompt = [
    'Design a formal, ready-to-print Philippine Barangay certificate or permit template.',
    `Template Name: ${name || 'Barangay Certification'}`,
    `Category: ${category === 'permit' ? 'Business / Barangay Permit' : 'Certificate / Clearance / Indigency / Residency'}`,
    notes ? `Specific Requirements / Notes: ${notes}` : '',
    `Allowed Placeholders (use ONLY these exact double-brace tags where dynamic data belongs): ${JSON.stringify(availablePlaceholders || [])}`,
    'Return a JSON object with exact keys:',
    '- "name": polished official template title (if input name was blank or rough)',
    '- "title": formal document heading printed at the top of the certificate (e.g., "BARANGAY CLEARANCE", "CERTIFICATE OF INDIGENCY")',
    '- "body": clean, well-formatted semantic HTML using <p>, <b>, <i>, <u>, <br> with proper legal phrasing ("TO WHOM IT MAY CONCERN:", "THIS IS TO CERTIFY that...", "Issued this {{date_issued}} at...", and placeholders like {{full_name}}, {{age}}, {{civil_status}}, {{address}}, {{purpose}}). Do NOT include markdown fences or outer <html>/<body> tags.',
    '- "layout": object with recommended boolean layout flags: { "show_control": true, "show_date": true, "show_or": boolean, "show_ctc": boolean, "show_amount": boolean, "show_photo": boolean, "show_thumbmark": boolean, "show_applicant_signature": boolean }',
  ].filter(Boolean).join('\n');

  const raw = await callGemini({ systemInstruction: sys, prompt, jsonMode: true, temperature: 0.4 });
  const parsed = JSON.parse(raw);
  if (parsed.body) parsed.body = u.sanitizeHtml(parsed.body);
  return parsed;
}

// Public resident FAQ assistant grounded strictly in published Barangay records.
async function answerFaqQuestion({ question }) {
  const q = String(question || '').trim().slice(0, 400);
  if (!q) {
    throw new u.UserError('Please type your question first.');
  }

  const apiKey = await getApiKey();
  if (!apiKey) {
    throw new u.UserError('The AI FAQ assistant is not configured yet. Please browse the FAQs below or contact the Barangay Hall.');
  }

  const [settings, faqs, services, templates, hotlines, evac] = await Promise.all([
    u.getSettings(),
    content.list('faq'),
    content.list('service'),
    db.q('SELECT id, name, fee FROM templates'),
    content.list('hotline'),
    content.list('evacuation'),
  ]);

  const feeMap = Object.fromEntries(templates.map((t) => [String(t.id), t.fee]));
  const place = [settings.barangay ? `Barangay ${settings.barangay}` : '', settings.municipality, settings.province].filter(Boolean).join(', ') || 'the Barangay';

  const kb = [];
  kb.push(`BARANGAY INFO: ${place}`);
  if (settings.captain) kb.push(`Punong Barangay: ${settings.captain}`);
  if (settings.address) kb.push(`Hall Address: ${settings.address}`);
  if (settings.office_hours) kb.push(`Office Hours: ${settings.office_hours}`);
  if (settings.phone) kb.push(`Phone: ${settings.phone}`);
  if (settings.email) kb.push(`Email: ${settings.email}`);

  if (faqs.length) {
    kb.push('\nPUBLISHED FAQS:');
    faqs.forEach((f, i) => {
      kb.push(`${i + 1}. [${f.category}] Q: ${f.question}\n   A: ${stripHtml(f.answer)}`);
    });
  }

  if (services.length) {
    kb.push('\nBARANGAY SERVICES & REQUIREMENTS:');
    services.forEach((s) => {
      const fee = s.fee || (s.template && feeMap[String(s.template)] != null ? `PHP ${feeMap[String(s.template)]}` : 'Check at Barangay Hall');
      kb.push(`- ${s.name} (${s.category}) | Fee: ${fee} | Time: ${s.processing_time || 'N/A'} | Who: ${s.who || 'Residents'} | Summary: ${s.summary || ''} | Requirements: ${(s.requirements || '').replace(/\n/g, '; ')} | Steps: ${(s.steps || '').replace(/\n/g, ' -> ')}`);
    });
  }

  if (hotlines.length) {
    kb.push('\nEMERGENCY HOTLINES:');
    hotlines.forEach((h) => kb.push(`- ${h.name} (${h.category}): ${h.number}${h.notes ? ' — ' + h.notes : ''}`));
  }

  if (evac.length) {
    kb.push('\nEVACUATION CENTERS:');
    evac.forEach((e) => kb.push(`- ${e.name}${e.location ? ' (' + e.location + ')' : ''}${e.capacity ? ', Capacity: ' + e.capacity : ''}`));
  }

  const sys = [
    `You are the helpful Resident Helpdesk Assistant for ${place}, Philippines.`,
    'Answer the resident’s question using ONLY the verified Barangay Knowledge Base provided below.',
    'Rules:',
    '1. Reply in the same language the resident used (English, Tagalog/Filipino, or Cebuano/Bisaya).',
    '2. Be concise, polite, and practical. Use bullet points or numbered steps when listing requirements or procedures.',
    '3. NEVER guess or invent fees, ordinances, schedules, or requirements not present in the knowledge base. If the exact detail is not in the knowledge base, politely state that it is not listed on the website yet and advise visiting the Barangay Hall or calling the listed contact number.',
    '4. Format your reply using clean HTML (<p>, <ul>, <ol>, <li>, <strong>) without markdown code blocks.',
  ].join('\n');

  const prompt = `KNOWLEDGE BASE:\n${kb.join('\n')}\n\nRESIDENT QUESTION:\n${q}`;
  const raw = await callGemini({ systemInstruction: sys, prompt, jsonMode: false, temperature: 0.25 });
  const cleaned = raw.replace(/^```html\s*/i, '').replace(/^```\s*/i, '').replace(/```$/i, '').trim();
  return { answer: u.sanitizeHtml(cleaned) };
}

module.exports = {
  hasApiKey,
  provider,
  languageMiddleware,
  LANGUAGES,
  generateDraft,
  generateImagePrompt,
  buildImagePrompt,
  improveText,
  suggestFieldValue,
  suggestPrintTitle,
  generatePeriodicReport,
  suggestTemplateFormat,
  answerFaqQuestion,
};