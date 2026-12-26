# Technical notes

A React and TypeScript web app. On Cloudflare, a Worker serves it and stores data in D1; each separate account gets its own Durable Object. A local Node.js server with SQLite offers the same API for development.

| Folder | Contents |
| --- | --- |
| `src/` | The web app |
| `worker/` | Cloudflare Worker: API, sign-in, Telegram bot |
| `server/`, `lib/` | Local server |
| `catalogue/`, `expenses/`, `purchases/`, `receipts/` | Rules shared by both: names, recipe matching, prices, imports, receipt reading |
| `drizzle/` | D1 migrations |
| `scripts/` | Build, release and Telegram registration |
| `test/` | Tests (`npm test`) |

## Run locally

With Node.js 24:

```sh
npm ci
npm test
npm run build
npm start
```

Open http://127.0.0.1:4781. For live editing, run `npm run api` and `npm run dev` in two terminals and open the address Vite prints.

The first run copies `data/cookbook.db` into `data/local.db`. Without your own cookbook, it starts an empty kitchen with the recipes in `catalogue/quick-recipes.mjs`. `KITCHEN_SEED` chooses another starting database, `KITCHEN_DB` another database file and `KITCHEN_PORT` another port. The default database is backed up daily to `backups/`.

The local server has no accounts, Telegram bot or AI features.

Amounts are in Swiss francs (CHF) and dates follow the Europe/Zurich time zone. These are not settings yet.

## Language and pictures

**Settings** switches the app between Persian and English, and item names can follow it or stay in one language. On Cloudflare, Workers AI picks the emoji beside each item and remembers it (`worker/pictures.mjs`); elsewhere a built-in table is used. Pictures can be turned off.

## What to cook

A dish needs its main ingredients: the protein, the rice, pasta or legumes, and whatever its name mentions. Dishes with all of them come first, then food that should be used soon, then the fewest missing extras. Salt, oil, spices and optional ingredients never count. The rules are in `catalogue/recipe-match.mjs`, and Telegram uses the same ranking. The deployed cookbook index stores ingredient roles, so rebuild it after changing the rules.

## Products and purchases

The pantry, shopping list and purchase history use a general product name such as `گوجه خشک`. Brand, pack size, shop and the receipt wording go in the details. Known aliases and Persian spelling variants are matched by code. Adding a product to the shopping list moves its packs out of the pantry, unless it is only marked running low. Recording a purchase clears the matching shopping entries.

### JSON import

**Record purchases** on the shopping list accepts JSON and offers instructions to give an AI model along with a receipt photo.

```json
{
  "date": "2026-11-29",
  "store": "Corner Market",
  "receiptId": "corner-2026-11-29-0142",
  "items": [
    { "name": "سیب‌زمینی", "details": "مناسب سرخ‌کردن", "quantity": "۲ کیلوگرم", "amount": "3.50" },
    { "name": "ماست", "quantity": "۱ بسته", "amountCents": 240, "useBy": "2026-12-06" },
    { "name": "دستمال کاغذی", "amount": 2.10, "pantry": false }
  ]
}
```

One receipt or up to 25 receipts, each with up to 25 items; 256 KiB per file. English and Persian keys can be mixed.

| English key | Persian key | What to enter |
| --- | --- | --- |
| `store` | `فروشگاه` | Shop name |
| `date` | `تاریخ` | `YYYY-MM-DD` or `DD.MM.YYYY` |
| `items` | `کالاها` | Purchased items |
| `total` | `مجموع` | Optional. When present, every line needs a price and they must add up. |
| `receiptId` | `شناسه_رسید` | Optional. Use different IDs for two identical purchases. |
| `items[].name` | `نام_کلی` | Required general name |
| `items[].details` | `نام_جزئی` | Exact description |
| `items[].brand` | `برند` | Brand |
| `items[].quantity` | `مقدار` | Text with units |
| `items[].amount` | `قیمت` | Line total after discounts; leave out to skip the expense |
| `items[].pantry` | `موجودی` | `false` keeps it out of the pantry |
| `items[].useBy` | `تاریخ_انقضا` | Use-by date |
| `items[].section` | `دسته_موجودی` | Pantry shelf |
| `items[].category` | `دسته_هزینه` | Expense category |

`amountCents` and `totalCents` take whole cents. Each receipt is saved in one transaction, and sending the same receipt again does not record it twice. Negative amounts record refunds in the expenses only.

### Prices

**By shop** splits the list between as few shops as possible (`expenses/shopping-trip.mjs`): the usual shop chosen for an item, else the one that has been cheaper, else one it was bought from before. The estimate uses an entered price, or the median of at least three days of purchases of a matching pack in the past year. Price history is your own record; no shop feed is used.

## Reading receipts

Photos are read in the browser with PaddleOCR PP-OCRv5 (Tesseract as a fallback), so the image stays on the device. Payment details are removed before a draft is built, and you check the draft before it is saved. The model files in `public/ocr` are Apache 2.0: [text detection](https://huggingface.co/PaddlePaddle/PP-OCRv5_mobile_det), [Latin recognition](https://huggingface.co/PaddlePaddle/latin_PP-OCRv5_mobile_rec).

## Deploy to Cloudflare

Create a D1 database with the same name as the Worker, then build and deploy:

```sh
wrangler login
wrangler d1 create <worker>
npm run build:cloudflare -- --name <worker> --account-id <account> --database-id <database> \
  --origin https://<worker>.<subdomain>.workers.dev
wrangler d1 migrations apply DB --remote --config dist-cloudflare/wrangler.json
wrangler deploy --config dist-cloudflare/wrangler.json --secrets-file <private secrets file>
```

The secrets file is a private JSON file with a long random `KITCHEN_ACCESS_PASSWORD` (at least 16 characters). The build stops if `data/cookbook.db` or `public/recipe-images` is missing; add `--allow-starter-cookbook` to deploy with only the sample recipes. `--origin` also enables the two-minute retry of delayed receipt scans.

### Releasing an update

`release.sh` runs the tests, builds, applies migrations, deploys and checks the result. It reads three private files, each readable only by you:

- `.env.release.json`: `worker`, `account`, `database` (the D1 UUID) and `origin`
- `.env.<worker>.json`: `KITCHEN_ACCESS_PASSWORD`
- `.env.telegram.json`, only for the bot: see below

```sh
bash release.sh --dry-run
bash release.sh --login
```

`--dry-run` only checks the build. Leave out `--login` when Wrangler is already signed in.

## Accounts and sign-in

Sign in the first time with the name `kitchen` and `KITCHEN_ACCESS_PASSWORD`. This built-in admin cannot be removed; changing the secret changes its password and ends its sessions. Before sign-in the Worker serves only the sign-in page and its two fonts.

In **Settings**, an admin creates a one-time invitation link (valid for seven days) or opens sign-up at `/signup` (5 accounts per address in 15 minutes, 50 people in all). A new person gets an empty kitchen of their own in a Durable Object, unless the admin shares the main one. Passwords are stored as salted PBKDF2-SHA-256 hashes; sessions last 30 days; failed sign-ins are rate limited.

Limits:

- Removing a person does not stop anyone who knows the `kitchen` password; change the secret for that.
- HTTP Basic requests are not rate limited, so keep the secret long.
- A removed person's own data stays in its Durable Object, with no way in the app to open or delete it.
- All kitchens share one Cloudflare quota, including Workers AI.

## Telegram bot

Put `KITCHEN_TELEGRAM_BOT_TOKEN`, `KITCHEN_TELEGRAM_BOT_USERNAME` (without @) and `KITCHEN_TELEGRAM_WEBHOOK_SECRET` (32–128 letters, digits, `_` or `-`) in `.env.telegram.json`. The release checks the bot, then registers the webhook. Each kitchen links its own chat in **Settings → Telegram receipts**; the link works once, for ten minutes.

The bot's keyboard has **Used up**, **Add**, **Shopping**, **Pantry**, **Dinner ideas** and **More**:

- **Used up** and **Add** take text, a voice note, a photo or JSON. Names the bot knows are saved at once with **Undo**; voice notes, photos and new names are shown for confirmation first.
- A receipt photo or priced JSON becomes a receipt draft, which you check and correct in the chat before saving. Photos are read with Cloudflare Browser Run.
- Voice notes (up to 45 seconds) use Workers AI.
- **More** holds spending, prices, running low, finished, recent, drafts, undo and language.
