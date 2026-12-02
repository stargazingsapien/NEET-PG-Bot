const [, , baseUrl, secret] = process.argv;
const token = process.env.TELEGRAM_BOT_TOKEN;
if (!token || !baseUrl || !secret) {
  console.error("Usage: TELEGRAM_BOT_TOKEN=... node scripts/set-webhook.mjs https://your-app.vercel.app YOUR_WEBHOOK_SECRET");
  process.exit(1);
}
const url = new URL("/api/telegram", baseUrl);
if (url.protocol !== "https:") throw new Error("The deployed webhook URL must use HTTPS.");
const result = await fetch(`https://api.telegram.org/bot${token}/setWebhook`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ url: url.href, secret_token: secret, allowed_updates: ["message", "callback_query"] }),
});
const body = await result.json();
if (!result.ok || !body.ok) throw new Error(body.description || `Telegram returned HTTP ${result.status}`);
console.log(`Webhook registered: ${url.href}`);
