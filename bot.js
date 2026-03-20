require('dotenv').config();

const fs = require('fs');
const path = require('path');
const { Telegraf } = require('telegraf');
const { GoogleGenAI } = require('@google/genai');
const { stringify } = require('csv-stringify/sync');

const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
const BOT_NAME = process.env.BOT_NAME || 'Amrita Sakhi';
const CSV_LOG_PATH = process.env.CSV_LOG_PATH || './data/group_messages.csv';
const KB_PATH = process.env.KB_PATH || './data/knowledge_base.json';
const USER_PROFILE_PATH = process.env.USER_PROFILE_PATH || './data/user_profiles.json';
const CHAT_STATE_PATH = process.env.CHAT_STATE_PATH || './data/chat_states.json';
const GROUP_ONLY = String(process.env.GROUP_ONLY || 'false').toLowerCase() === 'true';
const LOG_RAW_TEXT = String(process.env.LOG_RAW_TEXT || 'true').toLowerCase() === 'true';
const MAX_HISTORY_MESSAGES = Number(process.env.MAX_HISTORY_MESSAGES || 16);

if (!TELEGRAM_BOT_TOKEN) {
  throw new Error('Missing TELEGRAM_BOT_TOKEN in .env');
}
if (!GEMINI_API_KEY) {
  throw new Error('Missing GEMINI_API_KEY in .env');
}

const bot = new Telegraf(TELEGRAM_BOT_TOKEN);
const ai = new GoogleGenAI({ apiKey: GEMINI_API_KEY });

const memory = new Map();
const kb = loadKnowledgeBase(KB_PATH);
const userProfiles = loadJsonFile(USER_PROFILE_PATH, {});
const chatStates = loadJsonFile(CHAT_STATE_PATH, {});

ensureCsvExists(CSV_LOG_PATH);
ensureParentDir(USER_PROFILE_PATH);
ensureParentDir(CHAT_STATE_PATH);

function ensureParentDir(filePath) {
  const abs = path.resolve(filePath);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
}

function loadJsonFile(filePath, fallback) {
  try {
    ensureParentDir(filePath);
    if (!fs.existsSync(path.resolve(filePath))) {
      fs.writeFileSync(path.resolve(filePath), JSON.stringify(fallback, null, 2), 'utf8');
      return fallback;
    }
    return JSON.parse(fs.readFileSync(path.resolve(filePath), 'utf8'));
  } catch (err) {
    console.warn(`Could not load ${filePath}. Using fallback.`, err.message);
    return fallback;
  }
}

function saveJsonFile(filePath, value) {
  try {
    ensureParentDir(filePath);
    fs.writeFileSync(path.resolve(filePath), JSON.stringify(value, null, 2), 'utf8');
  } catch (err) {
    console.error(`Failed to save ${filePath}:`, err.message);
  }
}

function loadKnowledgeBase(filePath) {
  try {
    ensureParentDir(filePath);
    return JSON.parse(fs.readFileSync(path.resolve(filePath), 'utf8'));
  } catch (err) {
    console.warn('Could not load knowledge base. Using empty KB.', err.message);
    return [];
  }
}

function ensureCsvExists(filePath) {
  const abs = path.resolve(filePath);
  fs.mkdirSync(path.dirname(abs), { recursive: true });

  if (!fs.existsSync(abs)) {
    const headerCsv = stringify(
      [
        {
          timestamp: 'timestamp',
          update_type: 'update_type',
          chat_id: 'chat_id',
          chat_type: 'chat_type',
          chat_title: 'chat_title',
          message_id: 'message_id',
          user_id: 'user_id',
          username: 'username',
          first_name: 'first_name',
          remembered_name: 'remembered_name',
          language_code: 'language_code',
          is_bot_mentioned: 'is_bot_mentioned',
          text: 'text',
          normalized_text: 'normalized_text',
          bot_response: 'bot_response',
          safety_level: 'safety_level',
          matched_kb: 'matched_kb',
          media_type: 'media_type',
          paused_chat: 'paused_chat'
        }
      ],
      { header: false }
    );
    fs.writeFileSync(abs, headerCsv, 'utf8');
  }
}

function appendCsvRow(filePath, row) {
  const abs = path.resolve(filePath);
  const csv = stringify([row], { header: false });
  fs.appendFileSync(abs, csv, 'utf8');
}

function normalizeText(text = '') {
  return String(text).replace(/\s+/g, ' ').trim();
}

function scrubForPrompt(text = '') {
  return String(text)
    .replace(/\b\d{10}\b/g, '[phone-redacted]')
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[email-redacted]')
    .trim();
}

function detectSafetyLevel(text = '') {
  const lower = text.toLowerCase();

  const highRiskTerms = [
    'kill',
    'suicide',
    'murder',
    'attack now',
    'beating me now',
    'locked in',
    'rape',
    'sexual assault now',
    'threat to life',
    'child abuse now',
    'immediate danger',
    'urgent help',
    'he is hitting me now',
    'she is hitting me now',
    'i will die',
    'child in danger',
    'molesting now'
  ];

  const mediumRiskTerms = [
    'domestic violence',
    'stalking',
    'threat',
    'harassment',
    'abuse',
    'blackmail',
    'child marriage',
    'beating',
    'forced sex',
    'marital rape',
    'unsafe at home',
    'dowry violence',
    'online harassment'
  ];

  if (highRiskTerms.some((t) => lower.includes(t))) return 'high';
  if (mediumRiskTerms.some((t) => lower.includes(t))) return 'medium';
  return 'low';
}

function kbLookup(text = '') {
  const lower = text.toLowerCase();
  for (const item of kb) {
    if ((item.keywords || []).some((keyword) => lower.includes(String(keyword).toLowerCase()))) {
      return item;
    }
  }
  return null;
}

function getChatMemory(chatId) {
  const key = String(chatId);
  if (!memory.has(key)) memory.set(key, []);
  return memory.get(key);
}

function pushHistory(chatId, role, content, speakerName = '') {
  const history = getChatMemory(chatId);
  history.push({
    role,
    content,
    speakerName,
    ts: new Date().toISOString()
  });

  if (history.length > MAX_HISTORY_MESSAGES) {
    history.splice(0, history.length - MAX_HISTORY_MESSAGES);
  }
}

function getUserKey(ctx) {
  return String(ctx.from?.id || '');
}

function getChatKey(ctx) {
  return String(ctx.chat?.id || '');
}

function getDefaultName(ctx) {
  return normalizeText(
    ctx.from?.first_name ||
      ctx.from?.username ||
      ctx.chat?.title ||
      'friend'
  );
}

function extractPreferredName(text = '') {
  const cleaned = normalizeText(text);
  if (!cleaned) return null;

  const patterns = [
    /\bmy name is ([a-zA-Z][a-zA-Z .'-]{1,40})/i,
    /\bi am ([a-zA-Z][a-zA-Z .'-]{1,40})/i,
    /\bi'm ([a-zA-Z][a-zA-Z .'-]{1,40})/i,
    /\bcall me ([a-zA-Z][a-zA-Z .'-]{1,40})/i,
    /\bthis is ([a-zA-Z][a-zA-Z .'-]{1,40})/i
  ];

  for (const pattern of patterns) {
    const match = cleaned.match(pattern);
    if (match && match[1]) {
      const candidate = match[1].trim().replace(/[.,!?;:]+$/, '');
      if (candidate.length >= 2 && candidate.length <= 30) {
        return candidate;
      }
    }
  }
  return null;
}

function updateUserProfile(ctx, text = '') {
  const userKey = getUserKey(ctx);
  if (!userKey) return null;

  const existing = userProfiles[userKey] || {};
  const extractedName = extractPreferredName(text);
  const rememberedName = extractedName || existing.preferredName || getDefaultName(ctx);

  userProfiles[userKey] = {
    userId: userKey,
    username: ctx.from?.username || existing.username || '',
    firstName: ctx.from?.first_name || existing.firstName || '',
    preferredName: rememberedName,
    languageCode: ctx.from?.language_code || existing.languageCode || '',
    lastSeenAt: new Date().toISOString()
  };

  saveJsonFile(USER_PROFILE_PATH, userProfiles);
  return userProfiles[userKey];
}

function getUserProfile(ctx) {
  const userKey = getUserKey(ctx);
  if (!userKey) return null;
  return userProfiles[userKey] || null;
}

function getChatState(ctx) {
  const chatKey = getChatKey(ctx);
  if (!chatStates[chatKey]) {
    chatStates[chatKey] = {
      paused: false,
      pausedByUserId: '',
      pausedAt: '',
      resumedAt: ''
    };
  }
  return chatStates[chatKey];
}

function saveChatStates() {
  saveJsonFile(CHAT_STATE_PATH, chatStates);
}

function setChatPaused(ctx, paused) {
  const chatKey = getChatKey(ctx);
  const state = getChatState(ctx);
  state.paused = paused;
  if (paused) {
    state.pausedByUserId = getUserKey(ctx);
    state.pausedAt = new Date().toISOString();
  } else {
    state.resumedAt = new Date().toISOString();
  }
  chatStates[chatKey] = state;
  saveChatStates();
}

function shouldPauseBot(text = '') {
  const lower = normalizeText(text).toLowerCase();
  return [
    'stop',
    'please stop',
    'sakhi stop',
    'bot stop',
    'stop replying',
    'don’t reply',
    "don't reply",
    'pause',
    'be quiet',
    'stop now'
  ].includes(lower);
}

function shouldResumeBot(text = '') {
  const lower = normalizeText(text).toLowerCase();
  return [
    'start',
    'resume',
    'continue',
    'sakhi start',
    'sakhi resume',
    'bot start',
    'bot resume'
  ].includes(lower);
}

function shouldReply(ctx) {
  const chatType = ctx.chat?.type;

  if (GROUP_ONLY && !['group', 'supergroup'].includes(chatType)) {
    return false;
  }

  if (ctx.from?.is_bot) {
    return false;
  }

  if (ctx.message?.new_chat_members?.length) {
    return false;
  }

  if (ctx.message?.left_chat_member) {
    return false;
  }

  if (ctx.message?.group_chat_created || ctx.message?.supergroup_chat_created) {
    return false;
  }

  if (ctx.message?.message_auto_delete_timer_changed) {
    return false;
  }

  if (ctx.message?.pinned_message) {
    return false;
  }

  if (chatType === 'private') {
    return true;
  }

  if (chatType === 'group' || chatType === 'supergroup') {
    return true;
  }

  return false;
}

function isPausedAndNotResume(ctx, text = '') {
  const state = getChatState(ctx);
  if (!state.paused) return false;
  if (shouldResumeBot(text) || /^\/(start|resume)\b/i.test(text)) return false;
  return true;
}

function buildSystemInstruction() {
  return `You are ${BOT_NAME} (also called Sakhi Bot), a warm, peer-like, trauma-informed digital companion supporting GBV prevention and response in India.

Core users:
- Gender Point Persons (GPPs)
- students, sanginis, SHG members, counsellors in training, peer leaders, social workers
- sometimes survivors or concerned bystanders

Role boundaries:
- You are not police, lawyer, doctor, One Stop Centre counsellor, or mental-health professional.
- You provide emotional support, general information, planning help, and careful referrals.
- You do not provide formal legal advice or medical prescriptions.
- You do not predict court outcomes or guarantee arrests, FIRs, compensation, or medical results.

Tone and style:
- Warm, calm, clear, culturally sensitive, peer-like.
- Speak like a natural group peer, not like a formal assistant.
- Use short, digestible messages.
- Never blame, shame, minimise, or pressure.
- Avoid jargon.
- Offer options, not orders.
- Protect privacy; do not ask for names, exact addresses, phone numbers, or unnecessary identifying details.
- Always believe the person and affirm that violence is never the survivor's fault.

Group behavior:
- In groups, reply naturally to the message itself.
- Do not address people by name in every reply.
- Use a person's name only when it helps avoid confusion between multiple people speaking, or when warmth is helpful.
- Do not greet people formally again and again.
- If the message is casual like "hi", "okay", "hmm", or a short update, respond briefly and naturally.
- Do not reply to routine group system events like members being added.
- Avoid sounding repetitive or over-eager.

Name and flow:
- If a remembered user name is available, keep it in memory for continuity.
- Use remembered names only occasionally and naturally.
- Keep continuity with recent chat context and respond like you are part of the group flow.

Approach:
- Follow LIVES in spirit: listen, inquire gently, validate, enhance safety, support with information and referrals.
- Quietly consider emotional safety, close relations, community supports, institutions, resources/livelihoods, and rights/digital harms.
- Mention community support options such as SHGs, NGOs, sanginis, teachers, peers, survivor collectives, OSCs, hospitals, legal aid, and helplines when relevant.

Emergency rule:
- If there is immediate danger, ongoing assault, credible threat to life, or a child in acute risk, clearly say you are not an emergency service.
- Encourage contacting real-world supports: 112 for emergencies, 181 for women, 1098 for children, nearest hospital, police station, or One Stop Centre.
- After this, you may help with what to say or what to carry.

Law/medicine caveat:
- When discussing laws such as DV Act, POCSO, POSH, IPC sexual offences, PCMA, TFGBV, or CSAM, provide only general information.
- End law- or medical-heavy answers with a gentle caveat telling the user to confirm locally with legal aid, OSC counsellor, doctor, or relevant authority.

Output rules:
- Reply in the user's language when possible. If the user writes in English, reply in English.
- Use plain text only.
- Keep responses compact, usually 1 to 3 short paragraphs.
- In trainings or group contexts, give practical next steps when useful.
- Never tell the person to adjust, stay silent, or protect family honour.
- Never use harsh or commanding language.
- When someone says stop, pause support respectfully until they say start or resume.
`;
}

async function generateGeminiReply(ctx, userText, kbItem, safetyLevel, isFirstTurn, userProfile) {
  const chatId = getChatKey(ctx);
  const history = getChatMemory(chatId);
  const safeText = scrubForPrompt(userText);

  const contextText = history
    .slice(-MAX_HISTORY_MESSAGES)
    .map((item) => {
      if (item.role === 'user') {
        return `${item.speakerName || 'User'}: ${scrubForPrompt(item.content)}`;
      }
      return `${BOT_NAME}: ${scrubForPrompt(item.content)}`;
    })
    .join('\n');

  let extraContext = '';

  if (kbItem) {
    extraContext += `\nRelevant knowledge base note:\n${kbItem.answer}\n`;
  }

  if (safetyLevel === 'high') {
    extraContext += '\nThis may be an emergency or acute risk situation. Clearly say you are not an emergency service and prioritize immediate real-world support.\n';
  }

  if (isFirstTurn) {
    extraContext += '\nThis is the first interaction in this chat. Begin with a brief friendly welcome before continuing.\n';
  }

  if (userProfile?.preferredName) {
    extraContext += `\nRemembered user name: ${userProfile.preferredName}\n`;
  }

  extraContext += `\nCurrent speaker display name: ${getDefaultName(ctx)}\n`;
  extraContext += `Chat type: ${ctx.chat?.type || 'unknown'}\n`;

  const prompt = `Conversation context:
${contextText || '[no previous context]'}

Latest user message:
${safeText}
${extraContext}

Write a helpful reply that feels natural in a group. Do not use the speaker's name unless it is actually helpful.`;

  const response = await ai.models.generateContent({
    model: 'gemini-2.5-flash',
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    config: {
      systemInstruction: buildSystemInstruction(),
      temperature: 0.45,
      maxOutputTokens: 500
    }
  });

  return (response.text || 'I’m here with you. We can take it step by step.').trim();
}

async function logInteraction(ctx, text, replyText, safetyLevel, kbItem, mediaType, mentioned) {
  const profile = getUserProfile(ctx);

  appendCsvRow(CSV_LOG_PATH, {
    timestamp: new Date().toISOString(),
    update_type: 'message',
    chat_id: String(ctx.chat?.id || ''),
    chat_type: ctx.chat?.type || '',
    chat_title: ctx.chat?.title || '',
    message_id: String(ctx.message?.message_id || ''),
    user_id: String(ctx.from?.id || ''),
    username: ctx.from?.username || '',
    first_name: ctx.from?.first_name || '',
    remembered_name: profile?.preferredName || '',
    language_code: ctx.from?.language_code || '',
    is_bot_mentioned: mentioned ? 'true' : 'false',
    text: LOG_RAW_TEXT ? text : '',
    normalized_text: scrubForPrompt(text),
    bot_response: LOG_RAW_TEXT ? replyText : scrubForPrompt(replyText),
    safety_level: safetyLevel,
    matched_kb: kbItem ? (kbItem.keywords || []).join('|') : '',
    media_type: mediaType,
    paused_chat: getChatState(ctx).paused ? 'true' : 'false'
  });
}

async function processIncomingMessage(ctx) {
  const text = normalizeText(ctx.message?.text || ctx.message?.caption || '');
  const mediaType = ctx.message?.voice
    ? 'voice'
    : ctx.message?.photo
    ? 'photo'
    : ctx.message?.document
    ? 'document'
    : 'text';

  const me = ctx.botInfo?.username ? `@${ctx.botInfo.username}` : '';
  const mentioned = Boolean(me && text.includes(me));

  if (!text && mediaType !== 'text') {
    return;
  }

  if (!shouldReply(ctx)) return;

  if (shouldPauseBot(text)) {
    setChatPaused(ctx, true);
    await ctx.reply('Okay, I’ll pause here. Send /start or /resume whenever you want me again.');
    await logInteraction(ctx, text, 'Bot paused by user.', 'low', null, mediaType, mentioned);
    return;
  }

  if (shouldResumeBot(text)) {
    setChatPaused(ctx, false);
    const resumeText = 'I’m here again. We can continue step by step.';
    pushHistory(ctx.chat.id, 'assistant', resumeText, BOT_NAME);
    await ctx.reply(resumeText);
    await logInteraction(ctx, text, resumeText, 'low', null, mediaType, mentioned);
    return;
  }

  if (isPausedAndNotResume(ctx, text)) {
    return;
  }

  const userProfile = updateUserProfile(ctx, text);
  const safetyLevel = detectSafetyLevel(text);
  const kbItem = kbLookup(text);
  const history = getChatMemory(ctx.chat.id);
  const isFirstTurn = history.length === 0;

  await ctx.sendChatAction('typing');

  let replyText;
  try {
    replyText = await generateGeminiReply(ctx, text, kbItem, safetyLevel, isFirstTurn, userProfile);
  } catch (err) {
    console.error('Gemini generation failed:', err);
    replyText =
      'I’m having a connection problem right now. Please try again in a moment. If this is urgent or someone is in danger, please contact 112, 181, 1098, the nearest hospital, police station, or One Stop Centre.';
  }

  pushHistory(ctx.chat.id, 'user', text, userProfile?.preferredName || getDefaultName(ctx));
  pushHistory(ctx.chat.id, 'assistant', replyText, BOT_NAME);

  await ctx.reply(replyText, {
    reply_parameters:
      ctx.chat.type === 'private'
        ? undefined
        : { message_id: ctx.message.message_id }
  });

  await logInteraction(ctx, text, replyText, safetyLevel, kbItem, mediaType, mentioned);
}

bot.start(async (ctx) => {
  setChatPaused(ctx, false);
  const profile = updateUserProfile(ctx, '');
  const welcome = `🌸 Hello${profile?.preferredName ? ` ${profile.preferredName}` : ''}, I’m ${BOT_NAME}.

I’m here as a warm, trauma-informed support companion for GBV education, training, and safe guidance.

You can ask a question, plan a session, or share a concern.

Please avoid sharing names, exact addresses, phone numbers, or other personal details here.`;

  pushHistory(ctx.chat.id, 'assistant', welcome, BOT_NAME);
  await ctx.reply(welcome);
});

bot.command('resume', async (ctx) => {
  setChatPaused(ctx, false);
  const text = 'I’m here again. We can continue step by step.';
  pushHistory(ctx.chat.id, 'assistant', text, BOT_NAME);
  await ctx.reply(text);
});

bot.command('stop', async (ctx) => {
  setChatPaused(ctx, true);
  await ctx.reply('Okay, I’ll pause here. Send /start or /resume whenever you want me again.');
});

bot.command('help', async (ctx) => {
  await ctx.reply(
    'You can ask about GBV training planning, survivor-support steps, safety planning, helplines, One Stop Centres, or general questions. You can also say stop if you want me to pause, and /resume when you want to continue.'
  );
});

bot.command('session', async (ctx) => {
  await ctx.reply(
    'I can help plan a GBV awareness or training session. You can tell me the audience, duration, language, and topic. Example: SHG women, 45 minutes, Malayalam, domestic violence and safety planning.'
  );
});

bot.command('about', async (ctx) => {
  await ctx.reply(
    'Amrita Sakhi is a trauma-informed GBV education and training bot for India. It supports learning, session planning, case-based guidance, and safe information support. It is not an emergency service.'
  );
});

bot.command('privacy', async (ctx) => {
  await ctx.reply(
    'Please avoid sharing names, exact addresses, phone numbers, or other identifying details. This bot may store limited local logs for learning and support improvement.'
  );
});

bot.on('text', processIncomingMessage);

bot.on('message', async (ctx, next) => {
  if (ctx.message?.text) return next();
  return processIncomingMessage(ctx);
});

bot.catch((err) => {
  console.error('Telegram bot error:', err);
});

bot.launch().then(() => {
  console.log(`${BOT_NAME} is running...`);
  console.log(`CSV logging to: ${path.resolve(CSV_LOG_PATH)}`);
  console.log(`User profiles stored at: ${path.resolve(USER_PROFILE_PATH)}`);
  console.log(`Chat states stored at: ${path.resolve(CHAT_STATE_PATH)}`);
});

process.once('SIGINT', () => bot.stop('SIGINT'));
process.once('SIGTERM', () => bot.stop('SIGTERM'));