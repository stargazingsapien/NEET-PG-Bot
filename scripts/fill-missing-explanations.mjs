import "dotenv/config";
import { google } from "googleapis";

const required = ["GOOGLE_SERVICE_ACCOUNT_EMAIL", "GOOGLE_PRIVATE_KEY", "GOOGLE_SPREADSHEET_ID", "GEMINI_API_KEY"];
const missing = required.filter((name) => !process.env[name]);
if (missing.length) throw new Error(`Missing environment variables: ${missing.join(", ")}`);

const spreadsheetId = process.env.GOOGLE_SPREADSHEET_ID;
const sheetName = process.env.GOOGLE_SHEET_NAME || "MCQs";
const sheetRange = `'${sheetName.replace(/'/g, "''")}'`;
const model = process.env.GEMINI_MODEL || "gemini-2.5-flash";
const batchSize = 10;

const auth = new google.auth.JWT({
  email: process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL,
  key: process.env.GOOGLE_PRIVATE_KEY.replace(/\\n/g, "\n"),
  scopes: ["https://www.googleapis.com/auth/spreadsheets"],
});
const api = google.sheets({ version: "v4", auth });

function parseJson(text) {
  const clean = text.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
  const parsed = JSON.parse(clean);
  return Array.isArray(parsed) ? parsed : parsed.items;
}

async function generateExplanations(rows) {
  const prompt = `You are preparing concise explanations for NEET-PG study MCQs. Review each question, its four options, and the supplied answer letter. For every row, first check whether the supplied answer is consistent with the question and options. If the answer or options appear mismatched, set needsReview to true and explanation to an empty string. Otherwise write a plain-language explanation in 1–2 short sentences (maximum 60 words) explaining why the supplied answer is correct. Do not change the answer, invent facts, or discuss distractors. Return only a JSON array of objects with rowNumber, needsReview (boolean), and explanation (string). Include exactly one object for every rowNumber supplied.\n\nRows:\n${JSON.stringify(rows)}`;
  const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(process.env.GEMINI_API_KEY)}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0.2, responseMimeType: "application/json" },
    }),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error?.message || `Gemini returned HTTP ${response.status}`);
  const text = result.candidates?.[0]?.content?.parts?.map((part) => part.text || "").join("").trim();
  if (!text) throw new Error("Gemini returned an empty response.");
  const items = parseJson(text);
  if (!Array.isArray(items)) throw new Error("Gemini did not return a JSON array.");

  const expected = new Set(rows.map((row) => row.rowNumber));
  const returned = new Set();
  for (const item of items) {
    if (!expected.has(Number(item.rowNumber)) || returned.has(Number(item.rowNumber))) {
      throw new Error("Gemini returned missing, duplicate, or unexpected row numbers; this batch was not written.");
    }
    returned.add(Number(item.rowNumber));
    item.rowNumber = Number(item.rowNumber);
    item.explanation = String(item.explanation || "").trim();
  }
  if (returned.size !== expected.size) throw new Error("Gemini omitted rows; this batch was not written.");
  return items;
}

const result = await api.spreadsheets.values.get({ spreadsheetId, range: `${sheetRange}!A:H` });
const values = result.data.values || [];
const missingRows = values
  .map((row, index) => ({ rowNumber: index + 1, row }))
  .filter(({ rowNumber, row }) => rowNumber > 1 && String(row[1] || "").trim() && !String(row[7] || "").trim())
  .map(({ rowNumber, row }) => ({
    rowNumber,
    subject: String(row[0] || ""),
    question: String(row[1] || ""),
    options: { A: String(row[2] || ""), B: String(row[3] || ""), C: String(row[4] || ""), D: String(row[5] || "") },
    answer: String(row[6] || "").trim().toUpperCase(),
  }));

if (!missingRows.length) {
  console.log("No missing explanations found.");
  process.exit(0);
}

let filled = 0;
let flagged = 0;
for (let offset = 0; offset < missingRows.length; offset += batchSize) {
  const batch = missingRows.slice(offset, offset + batchSize);
  const generated = await generateExplanations(batch);
  const byRow = new Map(generated.map((item) => [item.rowNumber, item]));
  const writeData = [];
  for (const row of batch) {
    const item = byRow.get(row.rowNumber);
    if (item.needsReview || !item.explanation) {
      flagged++;
      continue;
    }
    if (item.explanation.length > 800) throw new Error(`Generated explanation for row ${row.rowNumber} is too long; batch was not written.`);
    writeData.push({ range: `${sheetRange}!H${row.rowNumber}`, values: [[item.explanation]] });
  }

  if (writeData.length) {
    // Re-read the cells so a human edit made after the initial scan is preserved.
    const current = await api.spreadsheets.values.batchGet({
      spreadsheetId,
      ranges: writeData.map((entry) => entry.range),
    });
    const safeWrites = writeData.filter((entry, index) => !String(current.data.valueRanges?.[index]?.values?.[0]?.[0] || "").trim());
    if (safeWrites.length) {
      await api.spreadsheets.values.batchUpdate({
        spreadsheetId,
        valueInputOption: "RAW",
        requestBody: { data: safeWrites },
      });
      filled += safeWrites.length;
    }
  }

  console.log(`Processed ${Math.min(offset + batch.length, missingRows.length)} of ${missingRows.length} blank rows.`);
}

console.log(`Added ${filled} explanations. ${flagged} rows were left blank for answer/options review.`);
