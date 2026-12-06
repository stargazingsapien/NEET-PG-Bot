# NEET-PG Telegram Quiz Bot

A private Telegram study bot with a React/Vite landing page, Vercel serverless webhook, Google Sheets question bank, and Gemini generated questions and explanations. Firebase is not needed.

## What it does

- `/quiz` starts a continuous random quiz from the `MCQs` sheet; `/quiz Medicine` keeps the quiz in that subject.
- After each answer, the bot shows the saved explanation and sends the next question. Use `/stop` or the **Stop quiz** button to end the session.
- Quiz session state is stored in a `QuizSessions` tab, which the bot creates automatically in the same spreadsheet.
- AI-generated MCQs are checked for four non-empty, distinct options and a valid answer letter before being saved.
- `/ai Cardiology` creates an MCQ and appends it to the same sheet.
- `/ask <question>` sends a concise study question to Gemini.
- Access can be public, or restricted to a comma-separated list of Telegram IDs.

## 1. Prepare Google Sheets access

Create a Google spreadsheet with a worksheet named `MCQs`. Put these exact headers in row 1:

`Subject | Question | OptionA | OptionB | OptionC | OptionD | Answer | Explanation`

The repository does **not** include MedMCQA data. Download/prepare it from the Kaggle dataset in Colab as `ready_for_sheets.csv` (the hand-off's Colab script is the preparation step), then run the importer below. The importer validates the schema and answers, preserves the header, and refuses to run if the tab already has question rows.

In Google Cloud Console, enable the Google Sheets API and create a service account. Share the spreadsheet with the service account email as an **Editor**. Keep the service account private key for the Vercel environment variable. The spreadsheet ID is the text between `/d/` and `/edit` in its URL.

## 2. Import the prepared question bank

Install dependencies and make a local `.env` from `.env.example`. Fill in the Google service account email, private key, spreadsheet ID, and sheet name. Then run:

```sh
npm install
npm run import:mcqs -- path/to/ready_for_sheets.csv
```

PowerShell example:

```powershell
npm install
npm run import:mcqs -- .\ready_for_sheets.csv
```

The spreadsheet must already exist, the `MCQs` tab must have only the expected header row, and the service account must have Editor access. The import writes the header and all CSV rows to the tab. `.env` is git-ignored.

## Fill missing explanations

After adding the spreadsheet service-account settings and a fresh Gemini API key to your ignored local `.env` file, run:

```sh
npm run fill:explanations
```

The script processes blank explanations in batches, writes only to empty Explanation cells, and leaves rows flagged by Gemini as possible answer/option mismatches blank for review. It can be rerun safely to continue filling remaining rows. Do not commit `.env` or share API keys in chat.

## 3. Create credentials

- Use [@BotFather](https://t.me/BotFather) to create a Telegram bot and copy its token.
- Create a Gemini API key in [Google AI Studio](https://aistudio.google.com/app/apikey). The default model is `gemini-2.5-flash`; check current model access and quotas for your account.
- For a private bot, find the allowed users' numeric Telegram IDs with a trusted ID lookup bot and put them in `TELEGRAM_ALLOWED_USER_IDS`, comma-separated. Leave it empty to allow any Telegram user.
- Generate a random webhook secret (1–256 characters; Telegram accepts letters, digits, `_`, and `-`). Use the same value in Vercel and when registering the webhook.

## 4. Run locally

Install Node.js 20 or newer, then:

```sh
npm install
npm run dev
```

Vite serves the React landing page. Telegram's public webhook cannot reach a local Vite server directly; deploy the API to Vercel to use the bot.

## 5. Deploy to Vercel

Import this repository as a Vercel project. Add the following **server-side** environment variables to the project (Development/Preview/Production as appropriate), then redeploy:

| Variable | Value |
| --- | --- |
| `TELEGRAM_BOT_TOKEN` | Token from BotFather |
| `TELEGRAM_WEBHOOK_SECRET` | Random webhook secret |
| `TELEGRAM_ALLOWED_USER_IDS` | Optional: comma-separated numeric IDs to restrict access; leave empty for a public bot |
| `GOOGLE_SERVICE_ACCOUNT_EMAIL` | Service account email shared on the sheet |
| `GOOGLE_PRIVATE_KEY` | Service account private key; preserve newlines or use `\n` between lines |
| `GOOGLE_SPREADSHEET_ID` | ID copied from the spreadsheet URL |
| `GOOGLE_SHEET_NAME` | `MCQs` (optional; this is the default) |
| `GOOGLE_SESSION_SHEET_NAME` | `QuizSessions` (optional; the bot creates this tab to store active quiz mode and subject) |
| `GEMINI_API_KEY` | Google AI Studio API key |
| `GEMINI_MODEL` | `gemini-2.5-flash` (optional; default can be changed) |

Never prefix secrets with `VITE_`: that would expose them in the browser bundle. The React page is a setup landing page; the study interaction happens in Telegram.

To make the bot public, remove or clear `TELEGRAM_ALLOWED_USER_IDS` in Vercel and redeploy. With IDs configured, only those accounts can use it. Public users can also call `/ai` and `/ask`, which consume your Gemini API quota.

## 6. Register the Telegram webhook

After deploying, run from a terminal with the BotFather token set in that terminal's environment:

```sh
TELEGRAM_BOT_TOKEN="your-token" node scripts/set-webhook.mjs https://your-project.vercel.app YOUR_WEBHOOK_SECRET
```

PowerShell equivalent:

```powershell
$env:TELEGRAM_BOT_TOKEN = "your-token"
node scripts/set-webhook.mjs https://your-project.vercel.app YOUR_WEBHOOK_SECRET
Remove-Item Env:TELEGRAM_BOT_TOKEN
```

Use the exact same secret as `TELEGRAM_WEBHOOK_SECRET`. Telegram should report `Webhook registered`. Then open the bot and send `/start`.

## Routes and implementation

- `GET /api/health` reports whether each required integration is configured (it never returns secret values).
- `POST /api/telegram` validates Telegram's webhook secret header, optionally checks the user allowlist, and handles commands and callbacks.
- The sheet must have the eight columns above. Answers must be `A`, `B`, `C`, or `D`.
- Continuous quiz sessions are stored by chat, so `/quiz Medicine` continues to use Medicine until `/stop` is received.
- Static checks can catch missing or duplicated options and invalid answer labels. Semantic mismatches in existing medical questions need a content review; the bot does not silently rewrite clinical material.
- No database beyond Google Sheets is required. Vercel Hobby and AI API availability/quotas are subject to provider limits and can change.
