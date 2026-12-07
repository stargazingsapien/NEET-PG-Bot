import "dotenv/config";
import { writeFile } from "node:fs/promises";
import { google } from "googleapis";

const required = ["GOOGLE_SERVICE_ACCOUNT_EMAIL", "GOOGLE_PRIVATE_KEY", "GOOGLE_SPREADSHEET_ID", "GEMINI_API_KEY"];
const missing = required.filter((name) => !process.env[name]);
if (missing.length) throw new Error(`Missing environment variables: ${missing.join(", ")}`);

const apply = process.argv.includes("--apply");
const model = process.env.GEMINI_MODEL || "gemini-2.5-flash";
const sheetName = process.env.GOOGLE_SHEET_NAME || "MCQs";
const quotedSheet = `'${sheetName.replace(/'/g, "''")}'`;
const batchSize = 15;
const auth = new google.auth.JWT({
  email: process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL,
  key: process.env.GOOGLE_PRIVATE_KEY.replace(/\\n/g, "\n"),
  scopes: ["https://www.googleapis.com/auth/spreadsheets"],
});
const sheets = google.sheets({ version: "v4", auth });

function parseJson(text) {
  return JSON.parse(text.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim());
}

async function auditBatch(rows) {
  const prompt = `You are checking existing NEET-PG single-best-answer MCQs for option relevance. Inspect each stem and all four options. Mark "aligned" only if all four options are plausible answers/distractors for the exact question and belong to the same clinical concept. Mark "mismatch" if any option is clearly unrelated, copied from another question, or otherwise incompatible. Mark "uncertain" if you cannot confidently decide. Never use outside assumptions to rewrite a medical fact. For a mismatch only, propose a corrected set of four concise options that directly fit the stem, preserve the original correct answer's meaning and answer letter, and make all distractors medically plausible. If that cannot be done confidently, return an empty correctedOptions object and uncertain status. Do not alter the stem or correct answer. Return only JSON array items with rowNumber, status (aligned|mismatch|uncertain), confidence (0 to 1), reason (short), correctedOptions (keys A-D, strings; empty object if not confidently repairable). Include exactly one item per row.

Rows:\n${JSON.stringify(rows)}`;
  const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(process.env.GEMINI_API_KEY)}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0.1, responseMimeType: "application/json" },
    }),
  });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error?.message || `Gemini returned HTTP ${response.status}`);
  const text = body.candidates?.[0]?.content?.parts?.map((part) => part.text || "").join("").trim();
  if (!text) throw new Error("Gemini returned an empty response.");
  const result = parseJson(text);
  if (!Array.isArray(result)) throw new Error("Gemini response was not a JSON array.");
  const expected = new Set(rows.map((row) => row.rowNumber));
  const seen = new Set();
  for (const item of result) {
    item.rowNumber = Number(item.rowNumber);
    if (!expected.has(item.rowNumber) || seen.has(item.rowNumber)) throw new Error("Gemini returned duplicate or unexpected row numbers; batch not applied.");
    seen.add(item.rowNumber);
  }
  if (seen.size !== expected.size) throw new Error("Gemini omitted rows; batch not applied.");
  return result;
}

const result = await sheets.spreadsheets.values.get({ spreadsheetId: process.env.GOOGLE_SPREADSHEET_ID, range: `${quotedSheet}!A:H` });
const rows = (result.data.values || []).slice(1).map((row, index) => ({
  rowNumber: index + 2,
  subject: String(row[0] || ""),
  question: String(row[1] || ""),
  options: { A: String(row[2] || ""), B: String(row[3] || ""), C: String(row[4] || ""), D: String(row[5] || "") },
  answer: String(row[6] || "").trim().toUpperCase(),
})).filter((row) => row.question && Object.values(row.options).every(Boolean));

const findings = [];
for (let offset = 0; offset < rows.length; offset += batchSize) {
  const batch = rows.slice(offset, offset + batchSize);
  const audited = await auditBatch(batch);
  const source = new Map(batch.map((row) => [row.rowNumber, row]));
  for (const finding of audited) {
    const original = source.get(finding.rowNumber);
    finding.confidence = Math.max(0, Math.min(1, Number(finding.confidence) || 0));
    finding.reason = String(finding.reason || "").slice(0, 300);
    finding.correctedOptions = finding.correctedOptions && typeof finding.correctedOptions === "object" ? finding.correctedOptions : {};
    const replacement = ["A", "B", "C", "D"].map((key) => String(finding.correctedOptions[key] || "").trim());
    const distinct = new Set(replacement.map((option) => option.toLocaleLowerCase().replace(/[^\p{L}\p{N}]/gu, "")));
    finding.repairReady = finding.status === "mismatch" && finding.confidence >= 0.9 && replacement.every(Boolean) && distinct.size === 4 && ["A", "B", "C", "D"].includes(original.answer);
    finding.originalOptions = original.options;
    if (finding.repairReady) finding.correctedOptions = Object.fromEntries(["A", "B", "C", "D"].map((key, i) => [key, replacement[i]]));
    else finding.correctedOptions = {};
    findings.push(finding);
  }
  console.log(`Reviewed ${Math.min(offset + batch.length, rows.length)} of ${rows.length} questions.`);
}

const reportFile = `mcq-option-audit-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
await writeFile(reportFile, `${JSON.stringify(findings, null, 2)}\n`, "utf8");
const repairs = findings.filter((item) => item.repairReady);

if (apply && repairs.length) {
  // Verify the options still match the values audited; avoid overwriting concurrent edits.
  const current = await sheets.spreadsheets.values.batchGet({
    spreadsheetId: process.env.GOOGLE_SPREADSHEET_ID,
    ranges: repairs.map((item) => `${quotedSheet}!C${item.rowNumber}:F${item.rowNumber}`),
  });
  const writes = repairs.filter((item, index) => {
    const currentOptions = current.data.valueRanges?.[index]?.values?.[0] || [];
    return ["A", "B", "C", "D"].every((key, optionIndex) => String(currentOptions[optionIndex] || "") === item.originalOptions[key]);
  }).map((item) => ({
    range: `${quotedSheet}!C${item.rowNumber}:F${item.rowNumber}`,
    values: [[item.correctedOptions.A, item.correctedOptions.B, item.correctedOptions.C, item.correctedOptions.D]],
  }));
  if (writes.length) await sheets.spreadsheets.values.batchUpdate({
    spreadsheetId: process.env.GOOGLE_SPREADSHEET_ID,
    valueInputOption: "RAW",
    requestBody: { data: writes },
  });
  console.log(`Applied ${writes.length} high-confidence repairs. ${repairs.length - writes.length} rows changed during review and were skipped.`);
} else {
  console.log(`Found ${findings.filter((item) => item.status === "mismatch").length} likely mismatches; ${repairs.length} have a high-confidence proposed repair.`);
  console.log(`No sheet rows were changed. Review ${reportFile}; rerun with --apply to apply only high-confidence repairs.`);
}
