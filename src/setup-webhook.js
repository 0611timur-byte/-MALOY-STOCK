// Run once locally with BOT_TOKEN, WEBHOOK_URL and WEBHOOK_SECRET set.
const url = new URL(`https://api.telegram.org/bot${process.env.BOT_TOKEN}/setWebhook`);
url.searchParams.set("url", process.env.WEBHOOK_URL);
url.searchParams.set("secret_token", process.env.WEBHOOK_SECRET);
const response = await fetch(url);
console.log(await response.json());
