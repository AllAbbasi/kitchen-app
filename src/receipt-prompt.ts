// Given to another AI model together with a receipt, so that its answer imports as it is.
export const receiptPrompt = {
  fa: `عکس یا متن فیش خریدی را که می‌فرستم به JSON تبدیل کنید. فقط JSON را برگردانید، بدون هیچ توضیحی.

قالب:
{
  "date": "2026-12-26",
  "store": "Migros",
  "total": 7.45,
  "items": [
    { "name": "پنیر پکورینو", "details": "Pecorino Romano", "brand": "Migros", "quantity": "200 گرم", "amount": 4.95 },
    { "name": "پاستا", "details": "Penne Rigate", "quantity": "500 گرم", "amount": 2.50 }
  ]
}

قواعد:
- name نام کالا به فارسی است. برای هر کالایی از خود بپرسید: کسی که این را لازم دارد، با نوع دیگرش هم کارش راه می‌افتد؟ اگر نه، نوع کالا جزو نام است؛ اگر بله، name نام کلی است و نوع آن در details می‌آید. مثلاً پنیر پارمسان و پنیر پکورینو دو نام جدا هستند، ولی پنه و اسپاگتی هر دو «پاستا» هستند. این‌ها فقط مثال‌اند و دربارهٔ همهٔ کالاها همین‌طور قضاوت کنید. برند، وزن و بسته‌بندی جزو نام نیستند.
- details نام دقیق کالا همان‌طور که روی فیش آمده است.
- amount قیمت کل آن ردیف پس از تخفیف، به فرانک و با نقطهٔ اعشار است.
- مجموع amountها باید با total برابر باشد.
- برای ردیف‌هایی که کالا نیستند (تخفیف کلی، کیسه، ودیعه) "pantry": false بگذارید.
- چیزی را حدس نزنید؛ فیلدی را که معلوم نیست ننویسید.
- هر فیش حداکثر ۲۵ قلم دارد. اگر بیشتر بود، آن را به آرایه‌ای از چند فیش تقسیم کنید، هر کدام با total خودش و یک "receiptId" متفاوت.`,
  en: `Turn the receipt photo or text I send into JSON. Return only the JSON, with no explanation.

Format:
{
  "date": "2026-12-26",
  "store": "Migros",
  "total": 7.45,
  "items": [
    { "name": "Pecorino", "details": "Pecorino Romano", "brand": "Migros", "quantity": "200 g", "amount": 4.95 },
    { "name": "Pasta", "details": "Penne Rigate", "quantity": "500 g", "amount": 2.50 }
  ]
}

Rules:
- name is the product name. For every product, ask: would someone who needs this be satisfied with another variety? If not, the variety is part of the name; if so, name is the general product and the variety goes in details. For example, Parmesan and Pecorino are separate names, while penne and spaghetti are both Pasta. These are only examples: judge every product the same way. Brand, size and packaging are never part of the name.
- details is the exact product name as printed.
- amount is the line total in CHF after discounts, with a decimal point.
- The amounts must add up to total.
- For lines that are not products (a discount on the whole receipt, a bag, a deposit) set "pantry": false.
- Never guess; leave out a field you cannot read.
- A receipt holds at most 25 items. Split a longer one into an array of receipts, each with its own total and a different "receiptId".`,
};
