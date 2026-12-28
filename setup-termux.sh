#!/data/data/com.termux/files/usr/bin/bash
set -Eeuo pipefail

clear
printf '\n====================================\n'
printf '       MALOY STOCK — QUICK SETUP\n'
printf '====================================\n'
printf 'Данные вводятся только здесь, в Termux. Токены не отправляются в чат.\n\n'

command -v pkg >/dev/null || { echo "Запустите этот файл в Termux."; exit 1; }
pkg update -y
pkg install -y nodejs-lts git curl jq openssl

read -rp "Cloudflare Account ID: " CF_ACCOUNT_ID
read -rsp "Cloudflare API Token: " CLOUDFLARE_API_TOKEN; echo
read -rsp "Telegram Bot Token (от BotFather): " BOT_TOKEN; echo
read -rp "Ваш Telegram numeric ID (администратор): " ADMIN_ID

[[ -n "$CF_ACCOUNT_ID" && -n "$CLOUDFLARE_API_TOKEN" && -n "$BOT_TOKEN" && "$ADMIN_ID" =~ ^[0-9]+$ ]] || { echo "Ошибка: проверьте введённые данные."; exit 1; }

export CLOUDFLARE_API_TOKEN CLOUDFLARE_ACCOUNT_ID="$CF_ACCOUNT_ID"
BASE="$HOME/M5-MALOY-STOCK"
if [[ -d "$BASE/.git" ]]; then
  git -C "$BASE" pull --ff-only
else
  git clone https://github.com/0611timur-byte/-MALOY-STOCK.git "$BASE"
fi
cd "$BASE"

echo "Проверяю Cloudflare API..."
CHECK=$(curl -fsS "https://api.cloudflare.com/client/v4/accounts/$CF_ACCOUNT_ID/d1/database" -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN")
echo "$CHECK" | jq -e '.success == true' >/dev/null || { echo "Cloudflare API token не имеет доступа к D1 или Account ID неверен."; exit 1; }

DB_ID=$(echo "$CHECK" | jq -r '.result[] | select(.name=="maloy-stock-db") | .uuid' | head -n1)
if [[ -z "$DB_ID" ]]; then
  echo "Создаю D1 базу maloy-stock-db..."
  CREATED=$(curl -fsS -X POST "https://api.cloudflare.com/client/v4/accounts/$CF_ACCOUNT_ID/d1/database" -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" -H "Content-Type: application/json" --data '{"name":"maloy-stock-db"}')
  echo "$CREATED" | jq -e '.success == true' >/dev/null || { echo "$CREATED" | jq '.errors'; exit 1; }
  DB_ID=$(echo "$CREATED" | jq -r '.result.uuid')
fi
[[ -n "$DB_ID" && "$DB_ID" != "null" ]] || { echo "Не удалось получить UUID D1."; exit 1; }

cat > wrangler.toml <<EOF
name = "maloy-stock-bot"
main = "src/index.js"
compatibility_date = "2026-12-28"

[[d1_databases]]
binding = "DB"
database_name = "maloy-stock-db"
database_id = "$DB_ID"
migrations_dir = "migrations"
EOF

echo "Устанавливаю зависимости..."
npm install
echo "Применяю структуру базы..."
npx wrangler d1 migrations apply maloy-stock-db --remote

echo "Сохраняю секреты Worker..."
printf '%s' "$BOT_TOKEN" | npx wrangler secret put BOT_TOKEN
printf '%s' "$ADMIN_ID" | npx wrangler secret put ADMIN_IDS
WEBHOOK_SECRET=$(openssl rand -hex 32)
printf '%s' "$WEBHOOK_SECRET" | npx wrangler secret put WEBHOOK_SECRET

echo "Публикую Telegram-бота..."
npx wrangler deploy

WORKER_URL="https://maloy-stock-bot.$(npx wrangler whoami 2>/dev/null >/dev/null; echo "workers.dev")"
# Ask Telegram to register the deployed endpoint.
WEBHOOK_RESULT=$(curl -fsS -X POST "https://api.telegram.org/bot$BOT_TOKEN/setWebhook" \
  --data-urlencode "url=https://maloy-stock-bot.workers.dev" \
  --data-urlencode "secret_token=$WEBHOOK_SECRET")
echo "$WEBHOOK_RESULT" | jq .
echo
echo "Если setWebhook вернул success=true, бот подключён."
echo "Откройте Telegram: https://t.me/$(curl -fsS "https://api.telegram.org/bot$BOT_TOKEN/getMe" | jq -r '.result.username')"
echo
echo "Готово. Напишите боту /start. Администратор: /admin"
echo "Если адрес workers.dev у вашего аккаунта отличается, используйте URL из вывода wrangler deploy и повторите setWebhook."
