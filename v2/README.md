# Kitchen v2

Kitchen v2 is a separate Persian and English household app for recording purchases, managing pantry stock, tracking expenses, and browsing recipes. The Cloudflare Worker serves the frontend and its assets, and D1 stores kitchen records. Receipt drafting, product matching, budgets, and price reports run in application code without an AI service, API key, or computer running at home. Optional voice transcription and natural-language list entry use Cloudflare Workers AI. You can still add stock manually, scan receipts and use the household tools without it.

## Run locally

Run these commands from the kitchen repository with Node.js 24 LTS on your path.

```sh
npm --prefix v2 ci
npm --prefix v2 test
npm --prefix v2 run build
npm --prefix v2 start
```

Open [Kitchen v2 on port 4781](http://127.0.0.1:4781). For live frontend editing, run `npm --prefix v2 run api` and `npm --prefix v2 run dev` in separate terminals, then open the URL Vite prints.

On first local run, v2 makes a consistent copy of `data/kitchen-repo.db` into `data/kitchen-v2.db`. That cookbook snapshot and `public/recipe-images` are not in git; without the snapshot, v2 starts an empty kitchen with the quick recipes in `data/quick-recipes.mjs`. A different starting snapshot can be selected via `KITCHEN_V2_SEED`, a separate target via `KITCHEN_V2_DB`, and a local port via `KITCHEN_V2_PORT`. Daily database backups for the default location use `backups/v2`. The original app continues to use port 4780 and its existing database.

## Language settings

Open **Settings** in the header. The private kitchen starts in Persian. Item names and receipt drafts follow the interface or can use a separate English or Persian preference. Known product names use a shared dictionary so shopping and pantry entries continue matching after a switch. Original receipt text, brand names, free-form notes and older cookbook entries retain their wording. Preferences are saved in this browser.

On the standalone Worker, Workers AI picks the emoji beside each item name and remembers it (`worker/pictures.mjs`). Elsewhere the built-in table in `catalogue/pictures.mjs` is used. **Settings → نمایش ایموجی کنار نام کالا** hides them.

In Pantry, **کپی فهرست** lets you choose which categories to copy. The **+** beside a category, in Pantry or Shopping, adds items straight to it.

## What to cook

**پیشنهاد غذا** (Cook) lists the household's own recipes by what is at home. A dish needs its main ingredients: the protein, the rice, pasta or legumes, and whatever its name mentions. Dishes with all of them come first, then food that should be used soon, then the fewest missing extras. Salt, oil, spices and optional ingredients never count. Open a dish to put what is missing on the shopping list. The second tab searches every recipe. The rules are in `catalogue/recipe-match.mjs`, and Telegram uses the same ranking. The cookbook index carries the ingredient roles, so rebuild it with `build:cloudflare` after changing the rules.

## Public dinner planner

The local and standalone Cloudflare builds include a separate public page at [the planner](http://127.0.0.1:4781/plan/). The public version starts in English on a fresh browser and lets visitors choose ingredients or try a sample pantry. The page works without sign-in, uses local calculations, and makes no household API calls. Only the six planner files are available anonymously. Keep the private kitchen URL and credentials out of advertising.

To make an offline demo, run `node v2/scripts/offline-planner.mjs` from the repository root. Open or copy `v2/dist/pantry-pair.html`. The file includes the recipes, photo and fonts. It contains no household data and works without a server. Copy it outside the output directory to keep it across app builds.

## Swiss household bills

**Household bills** tracks user-entered CHF bills and shows the next 30 days of payments, overdue amounts and an average monthly reserve for less frequent bills. Enter the actual premium, rent or fee from your paperwork. Marking a bill paid advances the schedule and can be undone. This does not pay money or add a grocery expense. The schedule is stored only in this browser. Clearing its site data removes the schedule.

## Product names and purchase details

The pantry, shopping list, and purchase history use a general product name. For example, `گوجه خشک` identifies the product and `گوجه‌فرنگی خشک‌شده در روغن، ام‌باجت، ۱۶۰ گرم، میگروس` describes the purchase. Store, brand, pack size, and the original receipt wording can go in the details. Purchase dates and exact CHF line prices belong to individual pantry lots. Unknown values remain blank.

Adding a product to the shopping list means it has run out: its packs move from the pantry to **تمام‌شده**, unless one is only marked running low. Edit a pack to change its general name when two different products share one.

Known aliases and common Persian spelling variants are resolved by code. Recording a purchase clears pending shopping entries for the same product. The first upgrade also reconciles old entries against available stock and recent itemized receipts. Items marked low or depleted after a purchase stay on the list.

## Record purchases

Choose **ثبت خرید** on the shopping list to enter purchased items or import a JSON receipt. The JSON tab has instructions to copy and give to another AI model, so that its answer imports as it is. A purchase can update the pantry, clear matching shopping entries, and add expenses together. Purchased items appear in shopping history even if they were entered directly. Priced items contribute their line totals to the ledger. A stock item keeps its prior quantity when you omit that field. Compatible quantities are added exactly. Different use-by dates or quantities with incompatible units stay in separate pantry entries.

```json
{
  "date": "2026-11-29",
  "store": "Migros",
  "receiptId": "migros-2026-11-29-0142",
  "items": [
    { "name": "سیب‌زمینی", "details": "راکلت", "quantity": "۲ کیلوگرم", "amount": "3.50" },
    { "name": "ماست", "quantity": "۱ بسته", "amountCents": 240, "useBy": "2026-12-06" },
    { "name": "دستمال کاغذی", "amount": 2.10, "pantry": false }
  ]
}
```

The JSON tab accepts one receipt or an array of up to 25 receipts, each containing up to 25 items. The whole file is limited to 256 KiB and each normalized request to 16 KiB. English and Persian keys can be mixed. Use only one name for each field.

| English key | Persian key | What to enter |
| --- | --- | --- |
| `store` | `فروشگاه` | Store name |
| `date` | `تاریخ` | Gregorian date in `YYYY-MM-DD` or `DD.MM.YYYY`. A missing date must be filled in before saving. |
| `items` | `کالاها` | Array of purchased items |
| `total` | `مجموع` | Optional CHF total. When present, all line prices must be entered and add up to it. |
| `receiptId` | `شناسه_رسید` | Optional unique identifier. Use different IDs for two separate purchases with identical contents. |
| `items[].name` | `نام_کلی` | Required general product for matching, e.g. `گوجه خشک` |
| `items[].details` | `نام_جزئی` | Exact description, e.g. `گوجه‌فرنگی خشک‌شده در روغن` |
| `items[].brand` | `برند` | Brand, e.g. `M-Budget` |
| `items[].quantity` | `مقدار` | Amount purchased, as text with units, e.g. `۱۶۰ گرم` |
| `items[].amount` | `قیمت` | CHF line total after discounts. Omit to skip the expense. |
| `items[].pantry` | `موجودی` | Set to `false` to skip adding this item to the pantry. |
| `items[].useBy` | `تاریخ_انقضا` | Optional use-by date |
| `items[].section` | `دسته_موجودی` | Optional pantry section |
| `items[].category` | `دسته_هزینه` | Optional expense category |

For example, the following is a single Persian receipt.

```json
{
  "تاریخ": "12.12.2026",
  "فروشگاه": "میگروس",
  "مجموع": 1.65,
  "کالاها": [
    { "نام_کلی": "گوجه خشک", "نام_جزئی": "گوجه‌فرنگی خشک‌شده در روغن", "برند": "M-Budget", "مقدار": "۱۶۰ گرم", "قیمت": 1.65 }
  ]
}
```

You can also provide integer cents using `amountCents` and `totalCents`. The app validates all receipts before saving, then saves each receipt in its own transaction. If saving stops partway through, resume from the next receipt. Retrying an unchanged receipt with the same ID or the same contents when no ID was supplied does not duplicate purchases. Negative amounts record refunds or discounts in expenses only. A purchase dated before a newer shopping request or depletion remains in history without changing today's stock or request.

Expenses use the purchase date to determine the calendar month. Monthly totals and category breakdowns are recalculated from the ledger as transactions change. The local v2 database imports the snapshot’s dated expense transactions on first ledger access and stores them in integer CHF cents. Historical debt tracking stays in the original app.

Set a spending limit under **هزینه‌ها → تعیین بودجهٔ ماه** to see the remaining amount or how far spending has gone over. **مقایسهٔ قیمت فروشگاه‌ها** shows purchases logged over the past year, with store-level medians, sample counts, and the latest observation date. Price comparisons use explicit weights and volumes where available. Entries with unspecified package sizes show the recorded line price. Shopping reminders use up to 2,500 positive ledger lines from the preceding year. A matching measured product needs purchases on at least three distinct days per store. Each day counts once. At least two thirds of the daily medians at each of the two lowest qualifying stores must support a gap of both 10% and CHF 0.20 per kilogram or litre. These are historical observations. No retailer feed or live promotion is used. The pantry has filters for low, finished, and recently stocked items. Use **تمام شد** when you use up a pack. Finishing the last one keeps existing reminders and offers to add a new one.

### Shopping estimate

**بر اساس فروشگاه** splits the list between as few shops as possible (`expenses/shopping-trip.mjs`). Each item goes to the usual shop chosen in its price window, otherwise to the shop that has been cheaper, otherwise to a shop it was bought from before. Items with no history are listed under **بدون ترجیح**, and shops you are not visiting can be switched off.

Shopping shows a CHF subtotal and counts items with no estimate separately. An entered price takes precedence. Otherwise the app looks for matching products, variants and pack sizes in the past 365 days. It needs three distinct purchase days and uses the median of daily prices. At least two thirds of those days must be within 25% of the median. The estimate skips ambiguous packs, unreliable histories and free-form requests that might change the amount. The same subtotal is available from **Shopping** in Telegram.

## Scan a receipt

Open **ثبت خرید → عکس فیش** and choose a JPG, PNG, or WebP photo. The browser reads Latin-script receipts with PaddleOCR PP-OCRv5 and keeps the image on the device. Tesseract remains available when the browser cannot run PaddleOCR. The app serves both engines and the model weights from its own origin. [PaddleOCR languages and models](https://www.paddleocr.ai/v3.3.0/en/version3.x/algorithm/PP-OCRv5/PP-OCRv5_multi_languages.html)

The browser removes payment fields and applies receipt rules to the text on your device. You can edit the OCR text before building a draft. **زبان نام‌های شناخته‌شده** controls the language of known product names. Persian is the default. The selector also offers English, French, German, and Italian. Descriptions retain the printed wording for review.

Review the draft against the photo before recording it. The app leaves unreadable dates and prices blank and asks you to check the draft if the item prices and printed total disagree. Confirming the purchase uses the same application code as manual and JSON entry.

The bundled PaddleOCR assets contain the upstream ONNX weights and inference configurations in browser-compatible tar archives. They are licensed under Apache 2.0. [Text detection model card](https://huggingface.co/PaddlePaddle/PP-OCRv5_mobile_det) · [Latin recognition model card](https://huggingface.co/PaddlePaddle/latin_PP-OCRv5_mobile_rec)

## Hosted copy

Sites runs the React and TypeScript frontend with a JavaScript Worker and a D1 database. It is owner-only. The hosted database starts with empty pantry, shopping, and expense records. It has a separate recipe catalogue derived from the local cookbook snapshot. Local and hosted records are independent.

The local server exposes the same frontend API using Node.js and SQLite. The `drizzle` directory contains hosted schema migrations. The Sites release workflow uses `v2/scripts/stage-hosted.mjs` to copy the required source, artwork, and cookbook records into a separate Sites checkout. Build it with `npm run build` in that checkout before packaging. The original database, backups, credentials, and purchase history stay in the kitchen repository environment.

## Deploy a standalone Cloudflare copy

Sign in with Wrangler and choose the account. Device authorization works on hosts reached by SSH. Create a D1 database with the same name as the Worker. [Wrangler login and account commands](https://developers.cloudflare.com/workers/wrangler/commands/general/)

```sh
wrangler login --device --browser=false --scopes account:read user:read workers_scripts:write d1:write
wrangler whoami
CLOUDFLARE_ACCOUNT_ID="<selected account ID>" wrangler d1 create kitchen-receipt-trial
npm --prefix v2 run build:cloudflare -- --name kitchen-receipt-trial \
  --account-id "<selected account ID>" --database-id "<new D1 database ID>"
wrangler d1 migrations apply DB --remote --config v2/dist-cloudflare/wrangler.json
wrangler deploy --config v2/dist-cloudflare/wrangler.json --secrets-file "<private secrets file>"
```

Use a private JSON secrets file with a unique random `KITCHEN_ACCESS_PASSWORD` of at least 16 characters. See [Accounts and sign-in](#accounts-and-sign-in). The build packages the app, OCR assets and cookbook. The full cookbook (`data/kitchen-repo.db` and `public/recipe-images`) is not in git, so a deployment build without it stops; add `--allow-starter-cookbook` to the build command to deploy with only the quick recipes. The new D1 database starts with empty purchase, expense, pantry and shopping records.

For an existing deployment, use the same Worker name, account ID, and database ID in the build command. The release script supplies `--origin` from the release profile. If deploying manually, include `--origin https://<worker>.<subdomain>.workers.dev` in the build command to enable the two-minute check for delayed scans and draft deliveries. The Worker uses the configured origin for its isolated receipt reader. A temporary grant permits reading one pending image and the scanner assets. It cannot change kitchen data.

### Accounts and sign-in

The standalone Worker has its own sign-in page and never triggers the browser's password popup. The original kitchen lives in D1. Each new person gets a separate, empty kitchen in a SQLite-backed Durable Object (`worker/household.mjs`) that cannot reach the original data.

**First sign-in.** Use the name `kitchen` and `KITCHEN_ACCESS_PASSWORD`. This built-in admin cannot be removed. To change its password, change the secret, which also ends its sessions. Scripts and the release check keep using HTTP Basic with the same name and password.

**Adding people.** In **Settings**, an admin enters a name, creates an invitation link and sends it personally. The link works once, for seven days. The person gets their own kitchen unless the admin ticks **دسترسی به همین آشپزخانه**, which gives them the original one. The person chooses a password of 10 to 200 characters. A forgotten password has no reset: the admin removes the person and invites them again.

**Open sign-up.** Off by default. **Settings → ثبت‌نام آزاد است** opens `/signup` and links it from the sign-in page. One address can create 5 accounts in 15 minutes, and the site holds 50 people. Switching it off keeps existing accounts.

Sessions last 30 days. Passwords are stored as salted PBKDF2-SHA-256 hashes (100,000 iterations). In 15 minutes, one address gets 5 failed tries per name and 30 in total, and a name gets 20 from addresses that have not signed in with it in the last 30 days.

Limits to know about:

- Removing a person does not stop anyone who knows the `kitchen` password. Change the secret for that.
- HTTP Basic requests are not rate limited, so keep the secret long and random.
- Removing a person with their own kitchen ends their access. Their data stays in its Durable Object, but the app has no way to open or delete it.
- Every kitchen uses the same Cloudflare quota, including AI for voice notes.
- Each account with its own kitchen links its own Telegram chat in **Settings**. A chat serves one kitchen at a time, and removing the account unlinks it. Accounts that share the original kitchen use its chat.

The hosted copy and the local server have no accounts.

### Repeat a release to an existing private kitchen

The local release profile is in the ignored file `v2/.env.release.json`. Supply `worker`, `account`, `database` (the D1 UUID), and `origin` (the full workers.dev origin), plus an optional private archive path in `archive`. Put the existing password in `v2/.env.<worker>.json`. All local secret files must be owner-only. Use the following commands from the repository root.

```sh
bash v2/release.sh --dry-run
bash v2/release.sh --login
```

The first command checks the local build. The second runs Cloudflare device sign-in, verifies the existing protected app and D1 target, runs the test suite, builds and applies migrations, publishes, checks access, and performs configured archive and Telegram setup. Omit `--login` when already authenticated. This script assumes the existing Worker and database have the same name.

### Restore the archived GPT Site depletion records

The private household backup includes the original depletion dates, statuses, and item details. The restore command checks the import marker first. It skips a previously imported archive, so an item removed later stays removed. On the first run, it merges the records into the existing D1 household, preserves current stock and transactions, and verifies the marker with a separate query. A different marker stops the import.

```sh
node v2/scripts/restore-depleted.mjs --backup '<private household backup.json>' \
  --config v2/dist-cloudflare/wrangler.json --remote
```

### Optional Telegram bot

Add an owner-only `v2/.env.telegram.json` with `KITCHEN_TELEGRAM_BOT_TOKEN`, `KITCHEN_TELEGRAM_BOT_USERNAME` (without @), and `KITCHEN_TELEGRAM_WEBHOOK_SECRET` (a random 32–128 character value using letters, digits, underscores and hyphens). The Worker uses the token to download photos and voice notes and to send the resulting drafts to the linked chat. Never include credentials in client code, logs or Git.

The release checks the bot identity before migrating D1. After deployment, it sends two empty requests to the Worker to confirm that only the one with the configured secret succeeds. These checks do not send a chat message or modify the pantry. The script then registers the [Telegram webhook](https://core.telegram.org/bots/api#setwebhook) and reads back the [delivery settings](https://core.telegram.org/bots/api#getwebhookinfo) for messages and confirmation buttons.

In the site, signed in to the kitchen the chat should serve, open **Settings → Telegram receipts → Link Telegram**. Open the single-use link within ten minutes and press **Start**. The bot accepts household requests only from the linked private chat. Unlinking in Settings revokes access and clears the pending queue and drafts. A deployment with a fixed `KITCHEN_TELEGRAM_CHAT_ID` uses that owner.

The keyboard has six buttons: **Used up** and **Add**, then **Shopping**, **Pantry**, **Dinner ideas** and **More**. For the first two, tap and then send text, a voice note, a photo or JSON; the keyboard stays in place. **More** holds spending, prices, running low, finished, recent, drafts, undo and language. Send `menu` or `منو` to refresh both. Buttons from older keyboards still work. The bot starts in Persian and remembers your language, independently of the website.

- **Used up** — Names you type, or send as JSON, are saved at once with an **Undo** button when the bot knows them all. Voice notes, photos and unfamiliar names show a card with one confirming button. Several matching packs open a chooser. Finishing the last pack puts the general product name on the shopping list.
- **Add** — Shows what was understood, then asks where it goes: **At home** or **To buy**. A receipt photo or priced JSON becomes a receipt draft instead.
- **JSON** — Paste it or send a `.json` file up to 256 KB with up to 25 items: `["milk"]`, `{"milk": 2}`, `[{"name": "milk", "quantity": "1 L"}]`, or the website's purchase format. One receipt per message.
- **Photos** — A receipt is read by Cloudflare Browser Run. If it is not a readable receipt, or was sent to **Used up**, the Workers AI model names the products it sees. A caption such as `تموم شد` works like the button.
- **Without a button** — A product name or list gets a card with every choice. `+ milk` adds to shopping and `milk finished` or `شیر تموم شد` marks one pack as finished, both at once. **Fix** asks for the corrected list, one item per line, and a button writes the current list into the message box to edit. Use `name | details | quantity` to keep details.
- **Undo** — Offered after immediate changes, pack choices and the card’s **To buy** and **Used up**. It reverses only the latest of these, within five minutes, if the kitchen has not changed since. Pantry additions have no undo.
- **Receipts** — Send one photo or JPEG per receipt, up to 15 MB. With the `BROWSER` binding enabled, Cloudflare Browser Run reads the photo automatically. Check the draft in Telegram. The draft asks only for what is missing. **Fix** opens the store, date, total and item lines, each corrected by sending the new value when asked. If the scan fails, paste the receipt text or add items manually. **Save purchase** records the reviewed purchase when the amounts balance. **Pantry only** records stock only and needs no prices. Either choice closes that receipt. The same photo cannot later be submitted for a second import.
- **Voice** — Up to 45 seconds and 4 MB. The optional Cloudflare Workers AI binding (`AI`) transcribes voice and helps parse lists. Without it, typed lists still work using built-in rules. The kitchen stores the editable items, without storing the audio.
- **Checks** — Use the menu for stock, shopping, low supplies, recent additions, finished items, spending, prices and dinner ideas. Try `stock milk`, `قیمت شیر` or `spending 2026-01`.

**Optional website review.** Under **Settings → Telegram receipts**, select a pending photo to scan it again on this device. This creates a fresh preview from the photo. Edits in chat stay in the Telegram draft. Both paths use the same Telegram photo ID so retries cannot record it twice. D1 holds up to 50 pending photo references and list drafts combined. Entries expire after 30 days. Clearing the kitchen queue leaves the original Telegram messages in place.

**Quick entry on the site.** Tap **Pantry → افزودن** and choose one item, several, voice, a receipt photo or JSON. Voice records a short clip and a receipt photo is read on your device. Cloudflare processes voice and text sent for review on the hosted app. For manual entry without AI, paste one item per line under **چند قلم** and choose **هر خط یک قلم**. Edit the rows and tap **Save to pantry** to update stock without expenses.

## Optional features

The switches in `src/features.ts` control visibility of household bills in the private app. For code removal, disconnect menu routes before removing their handlers. Telegram uses the shared recipe ranking, price report and list parser. Keep those modules if the bot still uses them. Keep existing database migrations and household data when disabling a deployed integration.

## Dashboard artwork

`public/media/pantry-hero.webp` was generated with built-in ImageGen and encoded as WebP for delivery. The generation prompt follows.

> Editorial food photography for a professional Persian kitchen inventory web dashboard. Wide 3:2 landscape composition, viewed from above and at a slight angle, on a dark matte olive green kitchen table. A thick well-used wooden chopping board, vibrant heirloom and cherry tomatoes on the vine, a halved purple onion or shallot, garlic cloves, and scattered fresh parsley, basil and sage. Objects mostly on the left and middle, darker olive tones near the right edge to blend into a dark green interface background with a soft fade. Natural moody late-afternoon light from the left, true photography, slightly understated storybook editorial grain. No text, no lettering, no watermark, no people. The image will be cropped as a wide hero.

## Planner artwork

The built-in ImageGen tool generated the static photograph in `plan/two-dinners.webp`. The prompt follows.

> Create one landscape 3:2 food photograph for the website of a Swiss weeknight dinner planner. A single authentic overhead editorial photograph of two simple dinners on the same softly textured warm apricot coloured table. A wide pale cream speckled ceramic bowl near the left centre with glossy golden garlic tagliatelle tangled with plenty of seared sliced brown mushrooms and a sprinkle of fresh parsley. On the right, in a contrasting simple deep green ceramic dinner plate, two golden grilled country sourdough toasts with sautéed sliced mushrooms and crumbled white feta. The two contrasting dishes are the only subjects. Let the rims go just beyond the edges of the frame, keep both foods clear through the horizontal middle. A slim stainless steel fork, botanical green parsley leaves, a few crumbs, a glimpse of a rust-red striped cloth tucked under a plate. Real textures, warm slanting afternoon light, subtle film grain, appetizing, graphic yet naturally styled like a premium Swiss food magazine. No text, labels, hands, packaging, graphics or watermarks.
