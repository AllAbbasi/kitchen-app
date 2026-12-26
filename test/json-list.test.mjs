import assert from 'node:assert/strict';
import test from 'node:test';
import { looksLikeJson, readJsonList } from '../receipts/json-list.mjs';

const names = text => readJsonList(text).items.map(item => [item.name, item.quantity]);

test('reads the shapes people actually paste', () => {
  assert.deepEqual(names('["شیر", "نان"]'), [['شیر', undefined], ['نان', undefined]]);
  assert.deepEqual(names('{"شیر": 2, "نان": "۱ بسته"}'), [['شیر', '2'], ['نان', '۱ بسته']]);
  assert.deepEqual(names('```json\n[{"product": "Milk", "qty": "1 L"}]\n```'), [['Milk', '1 L']]);
  assert.deepEqual(names('{"name": "شیر"}'), [['شیر', undefined]]);
  assert.deepEqual(names('{"کالاها": [{"نام_کلی": "شیر", "مقدار": "۱ لیتر"}]}'), [['شیر', '۱ لیتر']]);
});

test('prices make it a receipt and the total is never invented over a printed one', () => {
  const receipt = readJsonList('[{"store":"Coop","date":"20.12.2026","total":5,"items":[{"name":"Milk","price":2.5},{"name":"Bread","amountCents":200}]}]');
  assert.deepEqual([receipt.purchase, receipt.date, receipt.totalCents], [true, '2026-12-20', 500]);
  assert.equal(readJsonList('[{"name":"Milk","price":2.5}]').totalCents, 250);
  assert.equal(readJsonList('[{"name":"Milk","price":2.5},{"name":"Bread"}]').totalCents, null);
  assert.equal(readJsonList('["Milk"]').purchase, false);
});

test('rejects broken, empty, oversized and nested input with a message', () => {
  for (const text of ['[', '{}', '[]', '[[]]', '[{"price":2}]', '[null]', JSON.stringify(Array(26).fill('x')),
    '[{"items":["a"]},{"items":["b"]}]', '["' + 'x'.repeat(300_000) + '"]', '[{"name":"Milk","price":"abc"}]']) {
    assert.throws(() => readJsonList(text), error => error.status >= 400 && error.status < 500, text.slice(0, 30));
  }
  assert.equal(looksLikeJson('شیر [۲]'), false);
});
