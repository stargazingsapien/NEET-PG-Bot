import type { VercelRequest, VercelResponse } from "@vercel/node";
import { google } from "googleapis";

type Row = { subject: string; question: string; a: string; b: string; c: string; d: string; answer: string; explanation: string };
type QuizSession = { chatId: string; subject: string; active: boolean; lastRow: number };
type TelegramUpdate = {
  message?: { text?: string; chat: { id: number }; from?: { id: number } };
  callback_query?: { id: string; data?: string; from: { id: number }; message?: { chat: { id: number } } };
};

const SHEET = process.env.GOOGLE_SHEET_NAME || "MCQs";
const SHEET_RANGE = `'${SHEET.replace(/'/g, "''")}'`;
const SESSION_SHEET = process.env.GOOGLE_SESSION_SHEET_NAME || "QuizSessions";
const SESSION_RANGE = `'${SESSION_SHEET.replace(/'/g, "''")}'`;
const TG = `https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}`;
const esc = (value: unknown) => String(value ?? "").replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!);
let sessionSheetReady: Promise<void> | undefined;

function assertConfig(...names: string[]) {
  const missing = names.filter((name) => !process.env[name]);
  if (missing.length) throw new Error(`Server configuration is missing: ${missing.join(", ")}`);
}

function allowed(userId?: number) {
  const ids = (process.env.TELEGRAM_ALLOWED_USER_IDS || "").split(",").map((id) => id.trim()).filter(Boolean);
  if (userId === undefined) return false;
  return ids.length === 0 || ids.includes(String(userId));
}

async function sheets() {
  assertConfig("GOOGLE_SPREADSHEET_ID", "GOOGLE_SERVICE_ACCOUNT_EMAIL", "GOOGLE_PRIVATE_KEY");
  const auth = new google.auth.JWT({
    email: process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL,
    key: process.env.GOOGLE_PRIVATE_KEY!.replace(/\\n/g, "\n"),
    scopes: ["https://www.googleapis.com/auth/spreadsheets"],
  });
  return google.sheets({ version: "v4", auth });
}

async function readRows() {
  const api = await sheets();
  const result = await api.spreadsheets.values.get({ spreadsheetId: process.env.GOOGLE_SPREADSHEET_ID!, range: SHEET_RANGE });
  return result.data.values || [];
}

async function ensureSessionSheet(api: Awaited<ReturnType<typeof sheets>>) {
  if (!sessionSheetReady) {
    sessionSheetReady = (async () => {
      const spreadsheetId = process.env.GOOGLE_SPREADSHEET_ID!;
      const metadata = await api.spreadsheets.get({ spreadsheetId, fields: "sheets.properties.title" });
      const exists = metadata.data.sheets?.some((sheet) => sheet.properties?.title === SESSION_SHEET);
      if (!exists) {
        try {
          await api.spreadsheets.batchUpdate({
            spreadsheetId,
            requestBody: { requests: [{ addSheet: { properties: { title: SESSION_SHEET } } }] },
          });
        } catch (error) {
          // Another webhook instance may have created the tab at the same time.
          const latest = await api.spreadsheets.get({ spreadsheetId, fields: "sheets.properties.title" });
          if (!latest.data.sheets?.some((sheet) => sheet.properties?.title === SESSION_SHEET)) throw error;
        }
      }
      const header = await api.spreadsheets.values.get({ spreadsheetId, range: `${SESSION_RANGE}!A1:D1` });
      if (!header.data.values?.[0]?.length) {
        await api.spreadsheets.values.update({
          spreadsheetId,
          range: `${SESSION_RANGE}!A1:D1`,
          valueInputOption: "RAW",
          requestBody: { values: [["ChatId", "Subject", "Active", "LastRow"]] },
        });
      }
    })().catch((error) => {
      sessionSheetReady = undefined;
      throw error;
    });
  }
  await sessionSheetReady;
}

async function getQuizSession(chatId: number | string): Promise<{ session: QuizSession; rowNumber: number } | null> {
  const api = await sheets();
  await ensureSessionSheet(api);
  const result = await api.spreadsheets.values.get({ spreadsheetId: process.env.GOOGLE_SPREADSHEET_ID!, range: `${SESSION_RANGE}!A:D` });
  const rows = result.data.values || [];
  const index = rows.findIndex((row, i) => i > 0 && String(row[0]) === String(chatId));
  if (index < 0) return null;
  const row = rows[index];
  return {
    rowNumber: index + 1,
    session: { chatId: String(row[0]), subject: String(row[1] || ""), active: String(row[2]).toLowerCase() === "true", lastRow: Number(row[3] || 0) },
  };
}

async function saveQuizSession(session: QuizSession) {
  const api = await sheets();
  await ensureSessionSheet(api);
  const existing = await getQuizSession(session.chatId);
  const values = [[session.chatId, session.subject, session.active, session.lastRow]];
  if (existing) {
    await api.spreadsheets.values.update({
      spreadsheetId: process.env.GOOGLE_SPREADSHEET_ID!,
      range: `${SESSION_RANGE}!A${existing.rowNumber}:D${existing.rowNumber}`,
      valueInputOption: "RAW",
      requestBody: { values },
    });
  } else {
    await api.spreadsheets.values.append({
      spreadsheetId: process.env.GOOGLE_SPREADSHEET_ID!,
      range: `${SESSION_RANGE}!A:D`,
      valueInputOption: "RAW",
      insertDataOption: "INSERT_ROWS",
      requestBody: { values },
    });
  }
}

async function stopQuiz(chatId: number) {
  const existing = await getQuizSession(chatId);
  if (existing) await saveQuizSession({ ...existing.session, active: false });
}

async function getRow(rowNumber: number): Promise<Row | null> {
  if (!Number.isInteger(rowNumber) || rowNumber < 2) return null;
  const api = await sheets();
  const result = await api.spreadsheets.values.get({ spreadsheetId: process.env.GOOGLE_SPREADSHEET_ID!, range: `${SHEET_RANGE}!A${rowNumber}:H${rowNumber}` });
  const v = result.data.values?.[0];
  if (!v?.[1]) return null;
  return { subject: String(v[0] || "General"), question: String(v[1]), a: String(v[2] || ""), b: String(v[3] || ""), c: String(v[4] || ""), d: String(v[5] || ""), answer: String(v[6] || "").trim().toUpperCase(), explanation: String(v[7] || "No explanation saved.") };
}

async function send(chatId: number, text: string, keyboard?: object[][]) {
  assertConfig("TELEGRAM_BOT_TOKEN");
  const body: Record<string, unknown> = { chat_id: chatId, text, parse_mode: "HTML", disable_web_page_preview: true };
  if (keyboard) body.reply_markup = { inline_keyboard: keyboard };
  const result = await fetch(`${TG}/sendMessage`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const json = await result.json() as { ok?: boolean; description?: string };
  if (!result.ok || !json.ok) throw new Error(json.description || "Telegram sendMessage failed");
}

function choices(row: Row) {
  return `A) ${esc(row.a)}\nB) ${esc(row.b)}\nC) ${esc(row.c)}\nD) ${esc(row.d)}`;
}

async function sendQuestion(chatId: number, rowNumber: number, row: Row, heading = "") {
  await send(chatId, `${heading}<b>${esc(row.subject || "General")}</b> · Q${rowNumber - 1}\n\n${esc(row.question)}\n\n${choices(row)}\n\n<i>Send /stop to end the quiz.</i>`, [
    [
      ...["A", "B", "C", "D"].map((answer) => ({ text: answer, callback_data: `ans|${rowNumber}|${answer}` })),
    ],
    [{ text: "⏹ Stop quiz", callback_data: "stop" }],
  ]);
}

async function quiz(chatId: number, subject: string, continuing = false) {
  const current = continuing ? await getQuizSession(chatId) : null;
  if (continuing && !current?.session.active) return;
  const requestedSubject = continuing ? current!.session.subject : subject;
  const values = await readRows();
  const matches = values.map((cells, index) => ({ cells, rowNumber: index + 1 })).filter(({ cells, rowNumber }) => rowNumber > 1 && cells[1] && (!requestedSubject || String(cells[0] || "").toLowerCase().includes(requestedSubject.toLowerCase())));
  if (!matches.length) {
    if (continuing) await stopQuiz(chatId);
    return send(chatId, requestedSubject ? `No questions found for subject: <b>${esc(requestedSubject)}</b>` : "The MCQs sheet is empty. Add questions below the header row and try again.");
  }
  const previousRow = continuing ? current!.session.lastRow : 0;
  const choices = matches.length > 1 ? matches.filter((item) => item.rowNumber !== previousRow) : matches;
  const chosen = choices[Math.floor(Math.random() * choices.length)];
  const row = await getRow(chosen.rowNumber);
  if (!row) return send(chatId, "That question could not be loaded. Send /quiz to try again.");
  await saveQuizSession({ chatId: String(chatId), subject: requestedSubject, active: true, lastRow: chosen.rowNumber });
  await sendQuestion(chatId, chosen.rowNumber, row);
}

async function gemini(prompt: string) {
  assertConfig("GEMINI_API_KEY");
  const model = process.env.GEMINI_MODEL || "gemini-2.5-flash";
  const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(process.env.GEMINI_API_KEY!)}`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { temperature: 0.7 } }),
  });
  const result = await response.json() as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>; error?: { message?: string } };
  if (!response.ok) throw new Error(result.error?.message || `Gemini returned HTTP ${response.status}`);
  const text = result.candidates?.[0]?.content?.parts?.map((part) => part.text || "").join("").trim();
  if (!text) throw new Error("Gemini returned an empty response.");
  return text;
}

function parseQuestion(raw: string, topic: string) {
  const json = raw.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
  const q = JSON.parse(json) as Record<string, unknown>;
  const answer = String(q.answer || "").trim().toUpperCase();
  const question = String(q.question || "").trim();
  const opts = ["optA", "optB", "optC", "optD"].map((key) => String(q[key] || "").trim());
  if (!question || opts.some((option) => !option) || !["A", "B", "C", "D"].includes(answer)) throw new Error("Generated MCQ did not match the required question format.");
  const normalizedOptions = opts.map((option) => option.toLocaleLowerCase().replace(/[^\p{L}\p{N}]/gu, ""));
  if (new Set(normalizedOptions).size !== 4) throw new Error("Generated MCQ contains duplicate answer choices.");
  return [String(q.subject || topic), question, ...opts, answer, String(q.explanation || "")];
}

async function generate(chatId: number, topic: string) {
  await send(chatId, `🧬 Creating a fresh clinical vignette on <b>${esc(topic)}</b>…`);
  const prompt = `Create one medically accurate high-yield NEET-PG clinical vignette MCQ about "${topic}". Ensure the question clearly asks for exactly one thing, all four choices directly answer that question, exactly one choice is correct, and the answer letter points to that choice. Make the three distractors plausible but clearly wrong. Do not mix unrelated choices. Return only JSON with these string fields: subject, question, optA, optB, optC, optD, answer (one letter A-D), explanation. Include a concise explanation.`;
  const values = parseQuestion(await gemini(prompt), topic);
  const api = await sheets();
  const result = await api.spreadsheets.values.append({ spreadsheetId: process.env.GOOGLE_SPREADSHEET_ID!, range: SHEET_RANGE, valueInputOption: "USER_ENTERED", insertDataOption: "INSERT_ROWS", requestBody: { values: [values] } });
  const rowNumber = Number(result.data.updates?.updatedRange?.match(/![A-Z]+(\d+)/)?.[1]);
  if (!rowNumber) throw new Error("Question saved, but its row number could not be read.");
  const row: Row = { subject: String(values[0]), question: String(values[1]), a: String(values[2]), b: String(values[3]), c: String(values[4]), d: String(values[5]), answer: String(values[6]), explanation: String(values[7]) };
  await sendQuestion(chatId, rowNumber, row, "✨ <b>AI generated</b> · ");
}

async function callback(update: NonNullable<TelegramUpdate["callback_query"]>) {
  const chatId = update.message?.chat.id;
  if (!chatId) return;
  const data = update.data || "";
  await fetch(`${TG}/answerCallbackQuery`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ callback_query_id: update.id }) });
  if (data === "stop") {
    await stopQuiz(chatId);
    return send(chatId, "⏹ Quiz stopped. Send /quiz or /quiz <subject> to start again.");
  }
  if (data.startsWith("ans|")) {
    const [, row, choice] = data.split("|");
    const question = await getRow(Number(row));
    if (!question) return send(chatId, "That question is no longer available. Send /quiz for another.");
    const correct = choice === question.answer;
    await send(chatId, `${correct ? "✅ <b>Correct!" : `❌ <b>Incorrect. You chose ${esc(choice)}, correct answer: ${esc(question.answer)}`} </b>\n\n📖 <b>Explanation:</b>\n${esc(question.explanation)}`, [[
      { text: "🧠 AI rule-outs & mnemonic", callback_data: `explain|${row}` }, { text: "⏹ Stop quiz", callback_data: "stop" },
    ]]);
    await quiz(chatId, "", true);
  } else if (data.startsWith("explain|")) {
    const row = await getRow(Number(data.split("|")[1]));
    if (!row) return send(chatId, "That question is no longer available.");
    const prompt = `As a concise NEET-PG tutor, explain why the right choice is right, briefly rule out each distractor, and give one memory hook.\nQuestion: ${row.question}\nA) ${row.a}\nB) ${row.b}\nC) ${row.c}\nD) ${row.d}\nCorrect answer: ${row.answer}`;
    await send(chatId, `🧠 <b>Rule-outs & memory hook</b>\n\n${esc(await gemini(prompt))}`);
  } else if (data === "next") await quiz(chatId, "", true);
}

async function message(update: NonNullable<TelegramUpdate["message"]>) {
  const chatId = update.chat.id;
  const text = (update.text || "").trim();
  if (/^\/(start|help)(?:@\w+)?\b/i.test(text)) return send(chatId, "🩺 <b>NEET-PG Tutor</b>\n\n/quiz — Start a continuous random quiz\n/quiz Medicine — Start a continuous subject quiz\n/stop — Stop the current quiz\n/ai Cardiology — Generate and save a fresh MCQ\n/ask Your clinical question — Ask Gemini");
  if (/^\/stop(?:@\w+)?(?:\s|$)/i.test(text)) {
    await stopQuiz(chatId);
    return send(chatId, "⏹ Quiz stopped. Send /quiz or /quiz <subject> to start again.");
  }
  if (/^\/quiz(?:@\w+)?(?:\s|$)/i.test(text)) return quiz(chatId, text.replace(/^\/quiz(?:@\w+)?/i, "").trim());
  if (/^\/ai(?:@\w+)?(?:\s|$)/i.test(text)) return generate(chatId, text.replace(/^\/ai(?:@\w+)?/i, "").trim() || "High-Yield Clinical Medicine");
  if (/^\/ask(?:@\w+)?(?:\s|$)/i.test(text)) {
    const question = text.replace(/^\/ask(?:@\w+)?/i, "").trim();
    if (!question) return send(chatId, "Usage: /ask Mechanism of action of Sacubitril");
    return send(chatId, esc(await gemini(`You are a concise NEET-PG medical tutor. Answer with accurate, high-yield bullet points.\n\n${question}`)));
  }
}

export default async function telegram(request: VercelRequest, response: VercelResponse) {
  if (request.method !== "POST") return response.status(405).send("Method not allowed");
  if (!process.env.TELEGRAM_WEBHOOK_SECRET || request.headers["x-telegram-bot-api-secret-token"] !== process.env.TELEGRAM_WEBHOOK_SECRET) return response.status(401).send("Unauthorized");
  try {
    const update = request.body as TelegramUpdate;
    const userId = update.message?.from?.id ?? update.callback_query?.from.id;
    const chatId = update.message?.chat.id ?? update.callback_query?.message?.chat.id;
    assertConfig("TELEGRAM_BOT_TOKEN");
    if (!allowed(userId)) {
      if (chatId) await send(chatId, "This is a private study bot, and your Telegram account is not on its access list.");
      return response.status(200).json({ ok: true });
    }
    if (update.callback_query) await callback(update.callback_query);
    else if (update.message) await message(update.message);
    return response.status(200).json({ ok: true });
  } catch (error) {
    console.error("Telegram webhook error:", error);
    return response.status(200).json({ ok: true });
  }
}
