# Amrita Sakhi Telegram Bot

A Telegram bot for Amrita Sakhi using Gemini as the backend and logging group messages to a local CSV file.

## Features

- Gemini-powered trauma-informed responses
- Works in private chats and groups
- CSV logging of incoming group/user messages and bot replies
- Simple knowledge base in JSON
- Local memory per chat for short conversational continuity
- Safer prompt handling with basic redaction before sending text to Gemini

## 1) Prerequisites

- Node.js 18 or newer
- A Telegram bot token from BotFather
- A Gemini API key

## 2) Setup

```bash
cd amrita_sakhi_bot
cp .env.example .env
npm install
```

Open `.env` and fill in:

- `TELEGRAM_BOT_TOKEN`
- `GEMINI_API_KEY`

## 3) Run

```bash
npm start
```

When the bot starts, it will create:

- `./data/group_messages.csv`

## 4) Add bot to Telegram

### Private chat
- Search your bot username in Telegram
- Click Start

### Group chat
- Add the bot to the group
- Make it an admin if you want it to reliably read group messages depending on group privacy settings
- In BotFather, disable privacy mode if you want the bot to read all group messages:
  - `/mybots`
  - choose your bot
  - `Bot Settings`
  - `Group Privacy`
  - `Turn off`

By default in this code, the bot replies in groups only when:
- the bot is mentioned, or
- someone replies to one of the bot's messages

This helps reduce noise in active groups.

## 5) CSV logging

The CSV includes fields like:

- timestamp
- chat_id
- chat_type
- chat_title
- user_id
- username
- first_name
- text
- normalized_text
- bot_response
- safety_level
- matched_kb

If you want to avoid storing raw text locally, set:

```env
LOG_RAW_TEXT=false
```

## 6) Knowledge base

Edit:

- `./data/knowledge_base.json`

Each item looks like:

```json
{
  "keywords": ["osc", "one stop centre"],
  "answer": "..."
}
```

## 7) Notes

- This bot gives general information and support, not legal or medical advice.
- For production deployment, use a database, encrypted logs, access control, and a formal privacy policy.
- For highly sensitive cases, storing raw group text in CSV may create risk. Use `LOG_RAW_TEXT=false` where appropriate.
