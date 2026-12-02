import type { VercelRequest, VercelResponse } from "@vercel/node";

export default function health(_request: VercelRequest, response: VercelResponse) {
  response.setHeader("Cache-Control", "no-store");
  response.status(200).json({
    ok: true,
    service: "neet-pg-telegram-bot",
    accessMode: (process.env.TELEGRAM_ALLOWED_USER_IDS || "").split(",").map((id) => id.trim()).filter(Boolean).length ? "restricted" : "public",
    configured: {
      telegram: Boolean(process.env.TELEGRAM_BOT_TOKEN),
      sheet: Boolean(process.env.GOOGLE_SPREADSHEET_ID && process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL && process.env.GOOGLE_PRIVATE_KEY),
      gemini: Boolean(process.env.GEMINI_API_KEY),
    },
  });
}
