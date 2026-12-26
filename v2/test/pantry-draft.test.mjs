import test from 'node:test';
import assert from 'node:assert/strict';
import { looksLikePantryList } from '../receipts/list-text.mjs';
import { pantryDraft, voiceDraft, VoiceDraftError } from '../receipts/pantry-draft.mjs';

test('unpriced and partly priced receipt lines survive without store, payment or date rows', async () => {
  for (const priced of ['', 'Rice 3.25\n']) {
    const text = 'Migros\nMilk 1L\n' + priced + 'Bread\nTotal CHF 5.35\nMastercard 5.35\n21.12.2026';
    const result = await pantryDraft(null, { source:'receipt', language:'en', text });
    assert.deepEqual(result.items.map(row => row.name), priced ? ['Milk', 'Rice', 'Bread'] : ['Milk', 'Bread']);
    assert.equal(result.items[0].quantity, '1L');
    assert.doesNotMatch(JSON.stringify(result), /CHF|Migros|2026|3\.25|5\.35/);
  }
  await assert.rejects(pantryDraft(null, { source:'receipt', text:'Migros\nTotal CHF 4.00\n21.12.2026' }));
});

test('Swiss receipt labels keep their order, amounts of food and translations with a missing price', async () => {
  const text = [
    'DENNER', 'Exemple Centre', 'Rue de la Gare 1', '1000 Exemple', 'M Description Montant',
    'B D-oeufs importes sol 15x53g+ 4.95', 'B Le Gruyère salé 240g', 'B Pain bis 500g', 'CHF 1.00',
    'Rabais -0.20', 'Total CHF 5.75', '24.11.2026',
  ].join('\n');
  for (const [language, names] of [['fa', ['تخم‌مرغ', 'پنیر گرویر', 'نان تیره']], ['en', ['Eggs', 'Gruyère cheese', 'Brown bread']]]) {
    const result = await pantryDraft(null, { source:'receipt', language, text });
    assert.deepEqual(result.items.map(row => row.name), names);
    assert.match(result.items[1].details, /Gruyère salé/);
    assert.equal(result.items[1].quantity, '240g');
    assert.doesNotMatch(JSON.stringify(result), /CHF|Rabais|2026|4\.95|1\.00/);
  }
});

test('unpriced packs and split CHF amounts keep their quantity and product identity', async () => {
  const text = "OTTO'S\nOTTO'S Exemple\nCHF\n2 kg Potatoes\n1 L Milk\nMigros Basmati\nAubergine\n0.430 kg x CHF 3.49/kg 1.50\nTotal CHF 1.50";
  const result = await pantryDraft(null, { source:'receipt', language:'fa', text });
  assert.deepEqual(result.items.map(row => [row.name, row.quantity]), [
    ['سیب‌زمینی', '2 kg'], ['شیر', '1 L'], ['برنج', ''], ['بادمجان', '0.430 kg'],
  ]);
});

test('model rows must match the actual receipt products in order, with quantities taken from the receipt', async () => {
  const text = 'Migros\nDésignation article Quant. Prix Total\nLait 2 1.75 3.50\nBread 1 1.85 1.85\nTotal CHF 5.35';
  const input = { source:'receipt', language:'en', text };
  for (const response of [[{name:'Rice'}, {name:'Rice'}], [{name:'Bread'}, {name:'Milk'}]]) {
    const draft = await pantryDraft({run:async () => ({response})}, input);
    assert.equal(draft.method, 'rules');
    assert.deepEqual(draft.items.map(row => row.name), ['Milk', 'Bread']);
  }
  let source;
  const draft = await pantryDraft({run:async (_, payload) => {
    source = payload.messages[1].content;
    return {response:[{name:'شیر', quantity:'9'}, {name:'Bread'}]};
  }}, input);
  assert.doesNotMatch(source, /CHF|Migros|3\.50|5\.35|1\.85/);
  assert.equal(draft.method, 'model');
  assert.deepEqual(draft.items.map(row => [row.name, row.quantity]), [['Milk', '2'], ['Bread', '1']]);
});

test('a bilingual list retains quantities and avoids negative items during model outage', async () => {
  const ai = { run: async () => { throw new Error(); } };
  const first = await pantryDraft(ai, {language:'en', text:'We have 2 kg potatoes, 1 litre milk but no eggs'});
  assert.equal(first.method,'rules');
  assert.deepEqual(first.items.map(i=>i.name.toLowerCase()),['potatoes','milk']);
  assert.deepEqual(first.items.map(i=>i.quantity),['2 kg','1 litre']);
  const second = await pantryDraft(null, {language:'fa', text:'۲ کیلو سیب‌زمینی و یک لیتر شیر، تخم مرغ نداریم'});
  assert.deepEqual(second.items.map(i=>i.name),['سیب‌زمینی','شیر']);
  assert.deepEqual(second.items.map(i=>i.quantity),['۲ کیلو','یک لیتر']);
});

test('structured review is price free and only includes allowed fields, also for audio',async()=>{
 const ai={run:async(model,payload)=>{
   if(model.includes('whisper')) {
     assert.equal(payload.audio,'T2dnUw==');
     return {text:'Milk and bread'};
   }
   assert.ok(payload.messages[0].content.includes('English'));
   return {choices:[{message:{content:'```json\n[{"name":"Milk","heard":"Milk","amount":4.35,"priceCents":435},{"name":"Bread","heard":"bread","op":"inv.remove"}]\n```'}}]};
 }};
 const result=await voiceDraft(ai,new Uint8Array([79,103,103,83]),'en');
 assert.equal(result.transcript,'Milk and bread');
 assert.equal(result.method,'model');
 assert.deepEqual(result.items.map(i=>Object.keys(i).sort()),[['details','name','quantity'],['details','name','quantity']]);
 assert.deepEqual(result.items.map(i=>i.name.toLowerCase()),['milk','bread']);
});
test('receipt input drops payment and total lines and never returns a price', async () => {
 const input='Migros\nRice 3.25\nMilk 2.10\nTotal CHF 5.35\nMastercard 5.35\nXXXX 1111';
 const result=await pantryDraft(null,{language:'en',source:'receipt',text:input});
 assert.deepEqual(result.items.map(x=>x.name.toLowerCase()),['rice','milk']);
 assert.doesNotMatch(JSON.stringify(result),/CHF|1111|3.25|5.35|2.10/);
});
test('a failed or invalid transcription cannot write or silently invent an item', async()=>{
 await assert.rejects(voiceDraft(null,new Uint8Array(4),'en'));
 await assert.rejects(voiceDraft({run:async()=>({text:''})},new Uint8Array(4),'en'));
 await assert.rejects(voiceDraft({},new Uint8Array(4194305),'en'));
 await assert.rejects(pantryDraft({}, {text:'', language:'en'}));
});

test('pantry previews require household access, same-origin POSTs and supported audio', async()=>{
  const {default:worker}=await import('../worker/index.mjs');
  const env={KITCHEN_STANDALONE:'1',KITCHEN_ACCESS_PASSWORD:'unit-test-householder'};
  const call=(route,body,extra={})=>worker.fetch(new Request('https://kitchen.invalid/api/pantry/'+route,{
    method:'POST', headers:{'Content-Type':'application/json',Authorization:'Basic '+btoa('kitchen:'+env.KITCHEN_ACCESS_PASSWORD),...extra},body
  }),env);
  const raw=JSON.stringify({language:'en',text:'milk, bread'});
  assert.equal((await call('draft',raw,{Authorization:''})).status,401);
  assert.equal((await call('voice','audio',{'Content-Type':'audio/webm',Origin:'https://example.com'})).status,403);
  assert.equal((await call('voice','audio')).status,415);
  const res=await call('draft',raw);
  assert.equal(res.status,200);
  assert.equal((await res.json()).items.length,2);
});

test('dictated lists handle run-together Persian and English product names and decimal commas', async () => {
  const cases = [
    ['fa', 'یه بطری شیر دو تا تخم مرق یه کیلو سیب زمینی', [['شیر','یه بطری'], ['تخم‌مرغ','دو تا'], ['سیب‌زمینی','یه کیلو']]],
    ['en', 'I have 1,5 L milk two eggs sweet potatoes.', [['Milk','1,5 L'], ['Eggs','two'], ['Sweet potatoes','']]],
    ['fa', 'شیر نان تخم مرغ', [['شیر',''], ['نان',''], ['تخم‌مرغ','']]],
  ];
  for (const [language, text, expected] of cases) {
    const draft = await pantryDraft(null, {language, text, source:'transcript'});
    assert.deepEqual(draft.items.map(({name,quantity})=>[name,quantity]),expected);
  }
});

const chickenTranscript = 'خیارشور ماست پنیر گوجه خشک موق سوق شده';
const chickenItems = ['خیارشور', 'ماست', 'پنیر', 'گوجه خشک', 'مرغ'];

test('spoken Persian product descriptions stay attached to their own products even when the model finds none', async () => {
  const text = 'فیارشور ترش نمکی مرق عجیب قریب پنیر بدمزه';
  const ai = { run:async model => model.includes('whisper') ? { text } : { response:[] } };
  const draft = await voiceDraft(ai, new Uint8Array([1]), 'fa', 'shopping');
  assert.equal(draft.transcript, text);
  assert.deepEqual(draft.items.map(({ name, details }) => [name, details]), [
    ['خیارشور', 'ترش نمکی'], ['مرغ', 'عجیب قریب'], ['پنیر', 'بدمزه'],
  ]);
  assert.equal(looksLikePantryList(text), true);
});

test('speech repairs need another known product and respect longer Persian aliases', async () => {
  const local = text => pantryDraft(null, { language:'fa', source:'transcript', text });
  assert.deepEqual((await local('فیارشور، مرق')).items.map(i => i.name), ['فیارشور', 'مرق']);
  assert.deepEqual((await local('خیارشور ترش تخم مرق پنیر خامه‌ای نمکی')).items.map(i => i.name),
    ['خیارشور', 'تخم‌مرغ', 'پنیر خامه‌ای']);
  assert.equal(looksLikePantryList('لطفاً این کار را انجام بده'), false);
});

test('a Persian list separates the fried chicken from sun-dried tomatoes without a model', async () => {
  const draft = await pantryDraft(null, { language:'fa', source:'transcript', text:chickenTranscript });
  assert.deepEqual(draft.items.map(row => row.name), chickenItems);
  assert.equal(draft.items[3].details, '');
  assert.equal(draft.items[4].details, 'سرخ‌شده');
  assert.equal(looksLikePantryList(chickenTranscript), true);
});

test('a model cannot absorb a preparation into the preceding product or alter the original transcript', async () => {
  for (const heard of ['گوجه خشک موق سوق شده', 'گوجه خشک']) {
    const response = chickenItems.slice(0,3).map(name => ({ name, heard:name }));
    response.push({ name:'گوجه خشک', heard, details:'موق سوق شده' });
    const ai = { run:async model => model.includes('whisper') ? { text:chickenTranscript } : { response } };
    const draft = await voiceDraft(ai, new Uint8Array([1]), 'fa', 'shopping');
    assert.equal(draft.transcript, chickenTranscript);
    assert.equal(draft.destination, 'shopping');
    assert.deepEqual(draft.items.map(row => row.name), chickenItems);
    assert.equal(draft.items[3].details, '');
    assert.equal(draft.items[4].details, 'سرخ‌شده');
  }
});

test('preparation corrections preserve known variants and require more evidence than one uncertain word', async () => {
  const local = text => pantryDraft(null, { language:'fa', source:'transcript', text });
  assert.deepEqual((await local('موق، سوق شده')).items.map(row => row.name), ['موق', 'سوق شده']);
  const result = await local('خیار شور شیر بادام پنیر خامه‌ای گوجه خشک شده دو تا سینه مرغ سرخ‌شده');
  assert.deepEqual(result.items.map(row => row.name), ['خیارشور', 'شیر بادام', 'پنیر خامه‌ای', 'گوجه خشک', 'سینه مرغ']);
  assert.equal(result.items.at(-1).quantity, 'دو تا');
  assert.equal(result.items.at(-1).details, 'سرخ‌شده');
});

test('a five-row transcript still preserves pickles and the spoken chicken preparation', async () => {
  const rows = chickenItems.slice(0,4).map(name => ({ name, heard:name }));
  rows.push({ name:'مرغ', heard:'موق سوق شده' });
  for (const firstName of ['خیار', 'خیارشور']) {
    rows[0].name = firstName;
    const draft = await pantryDraft({ run:async () => ({ response:rows }) },
      { language:'fa', source:'transcript', text:chickenTranscript });
    assert.deepEqual(draft.items.map(row => row.name), chickenItems);
    assert.equal(draft.items[4].details, 'سرخ‌شده');
  }
});

test('transcript corrections require a spoken phrase and preserve exact product identities', async () => {
  const options = {language:'fa', source:'transcript', text:'دو تا تخم مرق و شیر بادام'};
  const items = [{name:'تخم‌مرغ',heard:'تخم مرق',quantity:'دو تا'}, {name:'شیر بادام', heard:'شیر بادام'}];
  const reply = rows => pantryDraft({run:async()=>({response:rows})}, options);
  assert.equal((await reply(items)).method, 'model');
  for (const falseRow of [{name:'شیر',heard:'شیر بادام'}, {name:'برنج',heard:'برنج'}]) {
    const draft = await reply([items[0], falseRow]);
    assert.equal(draft.method,'rules');
    assert.deepEqual(draft.items.map(i=>i.name),['تخم‌مرغ','شیر بادام']);
  }
});

test('shopping text keeps buy requests and skips negated or already stocked items', async () => {
  for (const [language,text,want] of [
    ['en','I need to buy 2 litres of oat milk bread. We have eggs but no need for apples.', ['Oat milk','Bread']],
    ['fa','شیر بادام و دو کیلو سیب زمینی لازم دارم، نان دارم', ['شیر بادام','سیب‌زمینی']],
  ]) {
    const draft = await pantryDraft(null,{language,text,source:'transcript',destination:'shopping'});
    assert.deepEqual(draft.items.map(item=>item.name),want);
  }
});

test('recognized speech corrections allow the rules to recover an adjacent item skipped by the model', async () => {
  const options = {language:'en', destination:'shopping', source:'transcript',
    text:'I need two litres of oat mill bread and six eggs but we already have rice'};
  const ai = {run:async()=>({response:[
    {heard:'oat mill',name:'Oat milk',quantity:'2 litres'},
    {heard:'eggs',name:'Eggs',quantity:'6'},
  ]})};
  const draft = await pantryDraft(ai, options);
  assert.deepEqual(draft.items.map(i=>i.name),['Oat milk','Bread','Eggs']);
});

test('voice drafts fall back to local list parsing when the text model stalls', async () => {
  const ai = {run:async model => model.includes('whisper')
    ? {text:'خیارشور ماست پنیر گوجه خشک موق سوق شده'} : new Promise(() => {})};
  const draft = await voiceDraft(ai, new Uint8Array([1]), 'fa', 'pantry', {splitMs:10});
  assert.equal(draft.method,'rules');
  assert.equal(draft.items.length,5);
  assert.equal(draft.items[4].name,'مرغ');
  assert.match(draft.items[4].details,/سرخ‌شده/);
});

test('silent audio, failed recognition and timed-out recognition have separate safe voice errors', async () => {
  for (const [stage, run] of [
    ['empty', async () => ({text:' '})],
    ['transcription', async () => { throw new Error('provider diagnostics'); }],
    ['transcription_timeout', async () => new Promise(() => {})],
  ]) {
    await assert.rejects(voiceDraft({run}, new Uint8Array([1]), 'en', 'pantry', {transcribeMs:10}), error => {
      assert.ok(error instanceof VoiceDraftError);
      assert.equal(error.stage, stage);
      assert.equal(error.status, 422);
      assert.doesNotMatch(error.message, /provider diagnostics/);
      return true;
    });
  }
});

test('when item recognition fails, voice errors preserve the transcript and destination for editing', async () => {
  for (const [text, destination] of [['Turn on the lights', 'pantry'], ['No milk or bread', 'pantry'], ['I need to buy a replacement', 'shopping']]) {
    let vad;
    const ai = {run:async (model, input) => {
      if (!model.includes('whisper')) return {response:[]};
      vad = input.vad_filter;
      return {text};
    }};
    await assert.rejects(voiceDraft(ai, new Uint8Array([1]), 'en', 'auto', {vad:false}), error => {
      assert.ok(error instanceof VoiceDraftError);
      assert.equal(error.stage, 'items');
      assert.equal(error.transcript, text);
      assert.equal(error.destination, destination);
      assert.equal(error.message.includes(text), false);
      assert.equal(JSON.stringify(error).includes(text), false);
      return true;
    });
    assert.equal(vad, false);
  }
});

test('an empty or unavailable item model still accepts an explicit list and rejects unrelated speech', async () => {
  for (const split of [async () => ({response:[]}), async () => { throw new Error('provider diagnostics'); }]) {
    const voice = text => voiceDraft({run:async model => model.includes('whisper') ? {text} : split()},
      new Uint8Array([1]), 'en', 'auto');
    const draft = await voice('I need milk and eggs');
    assert.equal(draft.destination, 'shopping');
    assert.equal(draft.method, 'rules');
    assert.deepEqual(draft.items.map(row => row.name), ['Milk','Eggs']);
    await assert.rejects(voice('Turn on the lights'), { stage:'items', transcript:'Turn on the lights' });
  }
});

test('the bot mode keeps finished products and notes the verb, while the website result is unchanged', async () => {
  const bot = text => pantryDraft(null, { language:'fa', source:'transcript', mode:'bot', text });
  for (const [text, names, intent] of [
    ['شیر تموم شد', ['شیر'], 'finish'],
    ['شیر تموم شد\nنان', ['شیر','نان'], 'finish'],
    ['شیر و نان بخر', ['شیر','نان'], 'buy'],
    ['تخم مرغ خریدم', ['تخم‌مرغ'], 'stock'],
    ['شیر تموم شد، نان هم بخر', ['شیر','نان'], null],
    ['شیر، نان نمی‌خوام', ['شیر'], null],
  ]) {
    const draft = await bot(text);
    assert.deepEqual(draft.items.map(row => row.name), names, text);
    assert.equal(draft.intent, intent, text);
  }
  await assert.rejects(pantryDraft(null, { language:'fa', source:'transcript', text:'شیر تموم شد' }));
  const ai = { run:async model => model.includes('whisper') ? { text:'شیر تموم شد' } : { response:[] } };
  const voice = await voiceDraft(ai, new Uint8Array([1]), 'fa', 'auto', { bot:true });
  assert.deepEqual(voice.items.map(row => row.name), ['شیر']);
  assert.equal(voice.intent, 'finish');
});
