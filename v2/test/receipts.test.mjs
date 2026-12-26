import assert from 'node:assert/strict';
import test from 'node:test';
import { extractReceipt } from '../receipts/scan.mjs';

test('Swiss price columns retain the net amount without counting savings twice', () => {
  const text = [
    'Migros', 'Désignation article\tQuant.\tPrix\tRabais\tTotal',
    'Migros Thon huile.ol.\t1\t12.60\t4.50\t8.10\t+', 'Tomates séchées\t1\t1.65\t1.65',
    'Vous économisez au total 4.50', 'Total CHF 9.75', 'Mastercard 9.75', '24.11.2026',
  ].join('\n');
  const draft = extractReceipt({ text });
  assert.equal(draft.store, 'Migros');
  assert.equal(draft.date, '2026-11-24');
  assert.equal(draft.totalCents, 975);
  assert.deepEqual(draft.items.map(row => [row.name, row.amountCents, row.quantity]), [
    ['تن ماهی', 810, '1'], ['گوجه خشک', 165, '1'],
  ]);
  assert.equal(extractReceipt({ text, language: 'fr' }).items[0].name, 'Thon en conserve');
});

test('receipt labels can contain the word total and decimal pack sizes', () => {
  const draft = extractReceipt({
    text: 'Denner\nTotal céréales 1.50 kg 4.00 B\nRemise -0.50 B\nTotal CHF\n3.50\nTVA 0.10',
  });
  assert.equal(draft.totalCents, 350);
  assert.equal(draft.date, null);
  assert.equal(draft.items[0].details || draft.items[0].name, 'Total céréales 1.50 kg');
  assert.deepEqual(draft.items.map(row => [row.amountCents, row.kind]), [[400, 'item'], [-50, 'adjustment']]);
});

test('a signless discount is surfaced for review', () => {
  const draft = extractReceipt({ text: 'Product 4.50\nRabais 0.50\nTotal CHF 4.00' });
  assert.equal(draft.totalCents, 400);
  assert.deepEqual(draft.items.map(row => row.amountCents), [450, null]);
});

test('a split first line and standalone currency prices are billed exactly once', () => {
  const draft = extractReceipt({
    text: "OTTO'S\nBio Salade 900g\nCHF 2.20\nPasta\nCHF 1.95 B\nTOTAL [2] CHF 4.15",
    language: 'en',
  });
  assert.equal(draft.totalCents, 415);
  assert.deepEqual(draft.items.map(item => [item.name, item.amountCents]), [
    ['Bio Salade 900g', 220], ['Pasta', 195],
  ]);
});

test('a minimum weight ending in a plus sign stays with the product', () => {
  const draft = extractReceipt({ text: 'B D-oeufs importes sol 15x53g+\t4.95\nTotal CHF 4.95' });
  assert.equal(draft.items[0].amountCents, 495);
  assert.match(draft.items[0].details, /15x53g\+$/);
});

test('German and Italian bills stop at the payable amount and ignore payment and savings summaries', () => {
  const german = extractReceipt({
    text: 'Artikel Menge Preis Betrag\nPfand 0.15\nEier 3 2.50 7.50\nSie sparen CHF 1.60\nGesamtsumme CHF 7.65\nBar CHF 10.00\nRückgeld CHF 2.35',
    language: 'fr',
  });
  assert.equal(german.totalCents, 765);
  assert.deepEqual(german.items.map(item => [item.name, item.quantity, item.amountCents, item.kind]), [
    ['Pfand', '', 15, 'adjustment'], ['Œufs', '3', 750, 'item'],
  ]);
  const italian = extractReceipt({
    text: 'Descrizione Quantità Prezzo Importo\nPasta 2 1,40 2,80\nSconto - 0,20\nTotale da pagare CHF 2,60\nContanti 10,00\nResto 7,40',
  });
  assert.equal(italian.totalCents, 260);
  assert.deepEqual(italian.items.map(item => [item.name, item.amountCents]), [['پاستا', 280], ['Sconto', -20]]);
});

test('measured and counted purchases use only the explicit line total', () => {
  const draft = extractReceipt({
    text: 'Pommes Golden\n0.430 kg x CHF 3.49/kg 1.50\nKiwi 3 x 0.50 1.50\nBananes 0.75 kg × 3.00\nTomates 0.500 kg x CHF 4.50/kg\n2.25\nTotal 7.50',
  });
  assert.deepEqual(draft.items.map(item => [item.name, item.quantity, item.amountCents]), [
    ['Pommes Golden', '0.430 kg', 150], ['Kiwi', '3', 150], ['Bananes', '0.75 kg', null], ['گوجه‌فرنگی', '0.500 kg', 225],
  ]);
});

test('ambiguous OCR totals and prices stay blank for review, decimal weights remain weights', () => {
  const draft = extractReceipt({ language: 'en', text: 'Tea 2.1O\nDill 5.00 g\nCereal 4.–\nTotal CHF 6.10 6.70' });
  assert.equal(draft.totalCents, null);
  assert.deepEqual(draft.items.map(item => [item.name, item.amountCents]), [['Tea', null], ['Cereal', 400]]);
  assert.equal(extractReceipt({ text: 'Tea 2.10\nTotal CHF 2.1O\n3.00' }).totalCents, null);
  assert.equal(extractReceipt({ text: 'Tea 1O0.50\nTotal CHF 1O0.50' }).items[0].amountCents, null);
});

test('Persian currency suffixes retain the printed date and discount', () => {
  const draft = extractReceipt({ text: 'میگروس\nتخم مرغ ۳٫۲۰\nتخفیف ۰٫۵۰-\nجمع کل ۲٫۷۰ فرانک\n۲۴.۱۱.۲۰۲۶' });
  assert.equal(draft.date, '2026-11-24');
  assert.equal(draft.totalCents, 270);
  assert.deepEqual(draft.items.map(item => item.amountCents), [320, -50]);
});

test('the same receipt can use English or Persian general names without changing its prices', () => {
  const text = 'Tea 2.10\nCereal 4.00\nTotal CHF 6.10';
  for (const [language, expected] of [['en', ['Tea', 'Cereal']], ['fa', ['چای', 'سرال صبحانه']]]) {
    const draft = extractReceipt({ text, language });
    assert.deepEqual(draft.items.map(item => item.name), expected);
    assert.deepEqual(draft.items.map(item => item.amountCents), [210, 400]);
  }
});
