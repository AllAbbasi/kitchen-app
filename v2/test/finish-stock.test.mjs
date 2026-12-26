import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { getKitchenState, kitchenApi } from '../worker/kitchen.mjs';

const section = 'لبنیات و تخم‌مرغ';
const milk = { op: 'inv.add', name: 'شیر', section, details: 'تازه', props: { مقدار: '۱ لیتر' } };
const stale = { تاریخ: '2024-01-03', دسته: section, مقدار: '500 ml', جزئیات: 'old milk' };

async function local(t) {
  process.env.KITCHEN_DB = ':memory:';
  const { getDb, closeDb, DB_FILE } = await import('../../lib/db.mjs');
  assert.equal(DB_FILE, ':memory:');
  const { kitchenState, operation } = await import('../server/kitchen.mjs');
  const sql = getDb();
  t.after(closeDb);
  return {
    state: kitchenState,
    send: async body => operation(body),
    restore() {
      sql.prepare("INSERT INTO depleted_items(name, props_json, position) VALUES ('Milk', ?, 0)").run(JSON.stringify(stale));
      sql.exec("UPDATE shopping_items SET note = 'organic', v2_requested_on = '2024-01-05', v2_price_cents = 145");
    },
  };
}

function worker(t) {
  const sql = new DatabaseSync(':memory:');
  t.after(() => sql.close());
  sql.exec(readFileSync(new URL('../drizzle/0001_kitchen_state.sql', import.meta.url), 'utf8'));
  const db = {
    prepare(query) {
      const statement = sql.prepare(query);
      const bind = (...args) => ({
        first: () => statement.get(...args),
        run: () => ({ meta: statement.run(...args) }),
      });
      return { ...bind(), bind };
    },
  };
  return {
    state: () => getKitchenState(db),
    async send(body) {
      const response = await kitchenApi({ method: 'POST' }, { DB: db }, { pathname: '/api/op' }, body);
      if (!response.ok) throw response;
      return (await response.json()).result;
    },
    restore() {
      const state = JSON.parse(sql.prepare('SELECT payload FROM kitchen_state').get().payload);
      state.depleted.push({ name: 'Milk', section, props: stale, status: 'active' });
      Object.assign(state.shopping[0], { note: 'organic', requestedOn: '2024-01-05', priceCents: 145 });
      sql.prepare('UPDATE kitchen_state SET payload = ?').run(JSON.stringify(state));
    },
  };
}

const shopping = state => state.shopping.flatMap(s => [...s.items, ...s.groups.flatMap(g => g.items)]);
const inventory = state => state.inventory.flatMap(s => s.items);

for (const backend of [local, worker]) {
  test(backend.name + ' preserves a request and prior depletion when finishing the last pack', async t => {
    const { state, send, restore } = await backend(t);
    await send(milk);
    const [{ id }] = inventory(await state());
    await send({ op: 'inv.low', id, low: true });
    await send({ op: 'shop.star', id: shopping(await state())[0].id, starred: true });
    restore();
    const [request] = shopping(await state());
    await send({ op: 'inv.remove', id, addToShopping: true });
    const result = await state();
    assert.deepEqual(inventory(result), []);
    assert.deepEqual(shopping(result), [{ ...request, inventoryItemId: null, low: false, origin: 'manual' }]);
    assert.deepEqual(result.depleted.bought.map(item => item.props), [stale]);
    assert.deepEqual(result.depleted.active.map(item => item.props), [
      { تاریخ: result.today, دلیل: 'تمام شد', دسته: section, مقدار: '۱ لیتر', جزئیات: 'تازه' },
    ]);
    await assert.rejects(send({ op: 'inv.remove', id, addToShopping: true }), { status: 404 });
    assert.deepEqual(await state(), result);
  });

  test(backend.name + ' keeps one unstarred low request across two packs, then clears it on restock', async t => {
    const { state, send } = await backend(t);
    await send(milk);
    await send({ ...milk, name: 'Milk' });
    const [first, second] = inventory(await state());
    for (const { id } of [first, second]) await send({ op: 'inv.low', id, low: true });
    assert.equal(shopping(await state()).length, 1);
    await send({ op: 'inv.remove', id: second.id });
    const partial = await state();
    assert.equal(partial.depleted.active.length, 0);
    assert.equal(shopping(partial)[0].inventoryItemId, first.id);
    await send({ op: 'inv.remove', id: first.id });
    const result = await state();
    assert.equal(result.depleted.active.length, 1);
    assert.equal(shopping(result).length, 1);
    const [pending] = shopping(result);
    assert.equal(pending.origin, 'manual');
    assert.equal(pending.note, '');
    assert.equal(pending.requestedOn, result.today);
    await send(milk);
    assert.deepEqual(shopping(await state()), []);
    assert.deepEqual((await state()).depleted.active, []);
  });

  test(backend.name + ' queues a request only on the last pack and only when requested', async t => {
    const { state, send } = await backend(t);
    await send(milk);
    await send(milk);
    const [first, second] = inventory(await state());
    await send({ op: 'inv.remove', id: first.id, addToShopping: true });
    const partial = await state();
    assert.equal(partial.depleted.active.length, 0);
    assert.equal(shopping(partial).length, 0);
    await assert.rejects(send({ op: 'inv.remove', id: second.id, addToShopping: 'yes' }), { status: 400 });
    assert.deepEqual(await state(), partial);
    await send({ op: 'inv.remove', id: second.id, addToShopping: true });
    const result = await state();
    assert.equal(result.depleted.active.length, 1);
    assert.equal(shopping(result).length, 1);
    const [pending] = shopping(result);
    assert.equal(pending.details, '');
    assert.equal(pending.requestedOn, result.today);
    assert.equal(pending.low, false);
    await send(milk);
    await send({ op: 'inv.remove', name: 'شیر' });
    assert.deepEqual(shopping(await state()), []);
  });

  test(backend.name + ' removes all linked low indicators after dismissing or fulfilling the shared request', async t => {
    const { state, send } = await backend(t);
    await send(milk);
    await send(milk);
    for (const op of ['shop.remove', 'shop.purchase']) {
      for (const { id } of inventory(await state())) await send({ op: 'inv.low', id, low: true });
      const [pending] = shopping(await state());
      await send({ op, id: pending.id });
      assert.deepEqual(shopping(await state()), []);
      assert.ok(inventory(await state()).every(item => !item.low));
    }
  });
}

for (const backend of [local, worker]) {
  test(backend.name + ' finishes every pack of a product in one step and asks for it by name only', async t => {
    const { state, send } = await backend(t);
    await send(milk);
    await send({ ...milk, details: 'Lidl 3.5%' });
    await send({ op: 'inv.add', name: 'ماست', section });
    const [{ id }] = inventory(await state());
    await assert.rejects(send({ op: 'inv.remove', id, all: 'yes' }), { status: 400 });
    await send({ op: 'inv.remove', id, all: true, addToShopping: true });
    const result = await state();
    assert.deepEqual(inventory(result).map(item => item.name), ['ماست']);
    assert.deepEqual(shopping(result).map(({ label, details, group }) => ({ label, details, group })),
      [{ label: 'شیر', details: '', group: section }]);
    assert.equal(result.depleted.active.length, 1);
  });

  test(backend.name + ' marks a product low once and clears every pack', async t => {
    const { state, send } = await backend(t);
    await send(milk);
    await send(milk);
    const [first, second] = inventory(await state());
    await send({ op: 'inv.low', id: second.id, low: true });
    await send({ op: 'inv.low', id: first.id, low: true, all: true });
    const low = shopping(await state());
    assert.equal(low.length, 1);
    assert.equal(low[0].details, '');
    await send({ op: 'inv.low', id: first.id, low: false, all: true });
    const result = await state();
    assert.ok(inventory(result).every(item => !item.low));
    assert.deepEqual(shopping(result), []);
  });

  test(backend.name + ' moves a product to another shelf with all its packs and remembers it', async t => {
    const { state, send } = await backend(t);
    const shelf = 'خوراکی';
    await send({ op: 'inv.add', name: 'پاستا' });
    await send({ op: 'inv.add', name: 'پاستا' });
    const [{ id }] = inventory(await state());
    await send({ op: 'inv.low', id, low: true });
    await assert.rejects(send({ op: 'inv.set', id, section: 'ناشناخته' }), { status: 400 });
    await send({ op: 'inv.set', id, all: true, section: shelf });
    const moved = await state();
    assert.deepEqual(moved.inventory.filter(s => s.items.length).map(s => [s.title, s.items.length]), [[shelf, 2]]);
    assert.equal(shopping(moved)[0].group, shelf);
    await send({ op: 'inv.remove', id, all: true });
    await send({ op: 'inv.add', name: 'پاستا' });
    assert.deepEqual((await state()).inventory.filter(s => s.items.length).map(s => s.title), [shelf]);
  });

  test(backend.name + ' lists shelves by importance and accepts titles from old receipts', async t => {
    const { state, send } = await backend(t);
    await send({ op: 'inv.add', name: 'صابون' });
    await send({ op: 'inv.add', name: 'چیپس' });
    await send({ op: 'inv.add', name: 'مرگز', section: 'مواد فریزری' });
    await send({ op: 'inv.add', name: 'اسفناج', section: 'مواد فریزری' });
    assert.deepEqual((await state()).inventory.filter(s => s.items.length).map(s => s.title),
      ['گوشت، مرغ و ماهی', 'میوه و سبزیجات', 'خوراکی', 'بهداشت و شخصی']);
  });
}

for (const backend of [local, worker]) {
  test(backend.name + ' remembers preferred shops per product after the request is gone', async t => {
    const { state, send } = await backend(t);
    assert.deepEqual((await state()).stores, {});
    await send(milk);
    await send({ op: 'inv.low', name: 'شیر', low: true });
    await send({ op: 'shop.stores', text: 'Milk', stores: ['Lidl', 'Lidl', 'Coop'] });
    await send({ op: 'shop.remove', id: shopping(await state())[0].id });
    assert.deepEqual((await state()).stores, { شیر: ['Lidl', 'Coop'] });
    await assert.rejects(send({ op: 'shop.stores', text: 'شیر', stores: 'Lidl' }));
    await assert.rejects(send({ op: 'shop.stores', text: 'شیر', stores: Array(9).fill('x') }));
    await send({ op: 'shop.stores', text: 'شیر', stores: [] });
    assert.deepEqual((await state()).stores, {});
  });
}

for (const backend of [local, worker]) {
  test(backend.name + ' takes a product out of the pantry when it goes on the list, unless it is only running low', async t => {
    const { state, send } = await backend(t);
    await send(milk);
    const [{ id }] = inventory(await state());

    // Running low is still there, and undoing its removal from the list keeps it so.
    await send({ op: 'inv.low', id, low: true });
    await send({ op: 'shop.add', text: 'شیر' });
    assert.equal(inventory(await state()).length, 1);
    await send({ op: 'shop.remove', id: shopping(await state())[0].id });
    await send({ op: 'inv.low', id, all: true, low: true });
    assert.equal(inventory(await state()).length, 1);
    assert.equal(shopping(await state()).length, 1);
    await send({ op: 'inv.low', id, low: false });
    assert.deepEqual(shopping(await state()), []);

    // Anything else added to the list has run out.
    const added = await send({ op: 'shop.add', text: 'شیر' });
    const result = await state();
    assert.deepEqual(inventory(result), []);
    assert.equal(shopping(result).length, 1);
    assert.deepEqual(result.depleted.active.map(item => item.name), ['شیر']);
    if (backend === worker) assert.equal(added.finished, true);

    // Undoing a removal puts the row back; it is not a new request.
    await send(milk);
    await send({ op: 'shop.add', text: 'شیر', keepStock: true });
    assert.equal(inventory(await state()).length, 1);
    assert.equal(shopping(await state()).length, 1);
  });

}
