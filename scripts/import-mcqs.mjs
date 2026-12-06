import "dotenv/config";
import { readFile } from "node:fs/promises";
import { parse } from "csv-parse/sync";
import { google } from "googleapis";

const file = process.argv[2];
if (!file) {
  console.error("Usage: npm run import:mcqs -- path/to/ready_for_sheets.csv");
  process.exit(1);
}

const required = ["GOOGLE_SERVICE_ACCOUNT_EMAIL", "GOOGLE_PRIVATE_KEY", "GOOGLE_SPREADSHEET_ID"];
const missing = required.filter((name) => !process.env[name]);
if (missing.length) {
  console.error(`Missing environment variables: ${missing.join(", ")}`);
  process.exit(1);
}

const expected = ["Subject", "Question", "OptionA", "OptionB", "OptionC", "OptionD", "Answer", "Explanation"];
const input = await readFile(file, "utf8");
const records = parse(input, { bom: true, skip_empty_lines: true, relax_column_count: false });
if (records.length < 2) throw new Error("CSV must contain a header row and at least one MCQ.");

const headers = records[0].map((value) => String(value).trim());
if (expected.some((name, index) => headers[index] !== name) || headers.length !== expected.length) {
  throw new Error(`CSV columns must be exactly: ${expected.join(", ")}`);
}

const rows = records.slice(1).map((record, index) => {
  if (record.length !== 8) throw new Error(`CSV row ${index + 2} has ${record.length} fields; expected 8.`);
  const row = record.map((value) => String(value).trim());
  if (row.slice(1, 6).some((value) => !value)) throw new Error(`CSV row ${index + 2} is missing a question or option.`);
  const normalizedOptions = row.slice(2, 6).map((option) => option.toLocaleLowerCase().replace(/[^\p{L}\p{N}]/gu, ""));
  if (new Set(normalizedOptions).size !== 4) throw new Error(`CSV row ${index + 2} has duplicate answer choices.`);
  const answer = row[6].toUpperCase();
  if (!["A", "B", "C", "D"].includes(answer)) throw new Error(`CSV row ${index + 2} has invalid answer "${row[6]}".`);
  row[6] = answer;
  return row;
});

const auth = new google.auth.JWT({
  email: process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL,
  key: process.env.GOOGLE_PRIVATE_KEY.replace(/\\n/g, "\n"),
  scopes: ["https://www.googleapis.com/auth/spreadsheets"],
});
const api = google.sheets({ version: "v4", auth });
const spreadsheetId = process.env.GOOGLE_SPREADSHEET_ID;
const sheetName = process.env.GOOGLE_SHEET_NAME || "MCQs";
const sheetRange = `'${sheetName.replace(/'/g, "''")}'`;

const existing = await api.spreadsheets.values.get({ spreadsheetId, range: sheetRange });
const existingRows = existing.data.values || [];
if (existingRows.length > 1 && existingRows.slice(1).some((row) => row.some((cell) => String(cell).trim()))) {
  throw new Error(`The ${sheetName} tab already has question rows. Import into an empty tab to avoid overwriting or duplicating data.`);
}
const result = await api.spreadsheets.values.update({
  spreadsheetId,
  range: `${sheetName}!A1:H${rows.length + 1}`,
  valueInputOption: "RAW",
  requestBody: { values: [expected, ...rows] },
});
console.log(`Imported ${rows.length} MedMCQA questions into ${sheetName} (${result.data.updatedRange}).`);
