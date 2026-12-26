import { menuKeyboard } from './telegram-menu.mjs';
import { ApiError } from '../server/validation.mjs';
import { maxBatchBytes } from '../purchases/input.mjs';
import { looksLikeJson, readJsonList } from '../receipts/json-list.mjs';
import { createDraft, openDraft } from './telegram-draft.mjs';
import { pairedOwner, photoResponse, queueEntry, readInCloud } from './telegram-inbox.mjs';
import { maxAudioBytes, pantryDraft, photoDraft, voiceDraft } from '../receipts/pantry-draft.mjs';
import { readSpeech } from '../receipts/list-text.mjs';

export const buttons = rows => ({ inline_keyboard: rows });
export const button = (text, callback_data) => ({text,callback_data});
const seconds = () => Math.floor(Date.now()/1000);

export async function telegramCall(env, action, fields, timeoutMs = 9000) {
  try {
    const response = await fetch('https://api.telegram.org/bot' + env.KITCHEN_TELEGRAM_BOT_TOKEN + '/' + action, {
      method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(fields),
      signal:AbortSignal.timeout(timeoutMs), redirect:'manual',
    });
    if (!response.ok) return null;
    const result = await response.json();
    if (result.ok) return result.result;
  } catch { /* Bot API errors can include credentials or user text. */ }
  return null;
}

export async function sendPrivate(env,owner,fields,timeoutMs) {
  if (!fields || owner !== (Number(env.KITCHEN_TELEGRAM_CHAT_ID) || await pairedOwner(env.DB))) return false;
  const sent = await telegramCall(env,'sendMessage',{chat_id:owner,link_preview_options:{is_disabled:true},...fields},timeoutMs);
  return Boolean(sent);
}

function voiceFailure(stage) {
  return Object.assign(new Error('Voice processing failed'), {stage});
}

async function downloadVoice(env, audio) {
  if (audio.duration > 45) throw voiceFailure('size');
  return download(env, audio, maxAudioBytes);
}

async function download(env, source, limit) {
  if (!source.file_id || source.file_size > limit) throw voiceFailure('size');
  const file = await telegramCall(env, 'getFile', {file_id: source.file_id}, 4500);
  if (!file) throw voiceFailure('file_info');
  // getFile can change the extension and basename. Encode each path segment
  // independently and keep the request on the fixed Telegram origin.
  const path = file.file_path;
  const segments = typeof path === 'string' && path.length <= 600 ? path.split('/') : [];
  if (!segments.length || segments.some(part => !part || part === '.' || part === '..' || /[:\\\p{Cc}]/u.test(part))) {
    throw voiceFailure('file_path');
  }
  if (file.file_size > limit) throw voiceFailure('size');
  const url = 'https://api.telegram.org/file/bot' + env.KITCHEN_TELEGRAM_BOT_TOKEN + '/' +
    segments.map(encodeURIComponent).join('/');
  try {
    const response = await fetch(url, {signal: AbortSignal.timeout(7000), redirect: 'manual'});
    if (!response.ok || !response.body) throw voiceFailure('download');
    if (Number(response.headers.get('Content-Length')) > limit) throw voiceFailure('size');
    const chunks = [];
    let size = 0;
    for await (const chunk of response.body) {
      size += chunk.byteLength;
      if (size > limit) throw voiceFailure('size');
      chunks.push(chunk);
    }
    if (!size) throw voiceFailure('download');
    return new Uint8Array(await new Blob(chunks).arrayBuffer());
  } catch (error) {
    throw voiceFailure(error?.stage === 'size' ? 'size' : 'download');
  }
}

// Leave time to send an actionable error even when the voice provider stalls.
async function extractList(env, message, language, voiceOptions) {
  if (message.voice) {
    const bytes = await downloadVoice(env, message.voice);
    return voiceDraft(env.AI, bytes, language, 'auto', {...voiceOptions, bot:true});
  }

  let timer;
  const input = {text: message.text, language, source:'transcript', mode:'bot'};
  // A single typed product needs no model.
  const ai = readSpeech(message.text).items.length > 1 ? env.AI : null;
  try {
    return await Promise.race([
      pantryDraft(ai, input),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('List timed out')), 8000); }),
    ]);
  } catch {
    return pantryDraft(null, input);
  } finally {
    clearTimeout(timer);
  }
}

const voiceStages = ['queued', 'file_info', 'file_path', 'download', 'size', 'empty', 'transcription', 'transcription_timeout', 'items', 'draft', 'ready'];
function voiceStage(stage) {
  return voiceStages.includes(stage) ? stage : 'draft';
}

async function recordVoiceStatus(db, owner, messageId, stage, attempt, replySent = false) {
  await db.prepare(`INSERT INTO telegram_voice_status(owner_id,message_id,stage,attempt,reply_sent)
    VALUES(?,?,?,?,?)
    ON CONFLICT(owner_id) DO UPDATE SET message_id=excluded.message_id,stage=excluded.stage,
      attempt=excluded.attempt,reply_sent=excluded.reply_sent,updated_at=unixepoch()
    WHERE excluded.message_id>=telegram_voice_status.message_id`)
    .bind(owner,messageId,stage,attempt,Number(replySent)).run();
}

function listError(fa, voice, stage) {
  const tr = (persian, english) => fa ? persian : english;
  let text = tr('کالایی پیدا نشد. هر کالا را در یک سطر بنویسید.', 'I couldn’t find the items. Try one item per line.');
  if (voice) {
    if (stage === 'size') text = tr('حجم صدا بیشتر از ۴ مگابایت است. پیام صوتی کوتاه‌تری بفرستید.',
      'The audio is over 4 MB. Send a shorter voice note.');
    else if (['file_info','file_path','download'].includes(stage)) text = tr('تلگرام فایل صوتی را برای دانلود آماده نکرد. پیام صوتی یا متن را دوباره بفرستید.',
      'I couldn’t download the audio from Telegram. Send the clip again or paste the text.');
    else if (stage === 'empty') text = tr('صدا رسید ولی گفتار قابل تشخیص نبود. واضح‌تر صحبت کنید یا متن تلگرام را وارد کنید.',
      'I received the audio but couldn’t detect clear speech. Try a clearer recording or paste the Telegram transcript.');
    else if (stage === 'transcription_timeout') text = tr('تبدیل صدا به متن بیش از حد طول کشید. پیام صوتی کوتاه‌تر یا متن بفرستید.',
      'Transcription took too long. Try a shorter voice note or paste the text.');
    else text = tr('تبدیل صدا به متن کامل نشد. پیام صوتی را دوباره بفرستید یا متن تلگرام را وارد کنید.',
      'Transcription couldn’t finish. Send the clip again or paste the Telegram transcript.');
  }
  return {
    text,
    reply_markup:menuKeyboard(fa),
  };
}

// `purpose` is what was asked for first: 'finish' or 'add' from the two buttons, 'buy' for
// a shopping request, otherwise 'auto'. The first two leave only their own buttons on the card.
async function listPreview(env, owner, id, result, fa, purpose, text = '') {
  return createDraft(env.DB, owner, id, '', fa, {
    pantryOnly:true, card:true, items:result.items, heard:Boolean(result.transcript), photo:result.photo,
    only:purpose === 'finish' || purpose === 'add' ? purpose : undefined,
    intent:result.intent ?? readSpeech(result.transcript || text).intent ?? (purpose === 'buy' ? 'buy' : null),
    sourceText:result.transcript || text,
  });
}

const alreadySaved = fa => ({text:fa ? 'این مورد قبلاً ثبت شده است.' : 'This was already saved.'});
const queueFull = fa => ({
  text:fa ? 'ابتدا چند پیش‌نویس قبلی را بررسی کنید.' : 'Review some pending drafts first.',
  reply_markup:buttons([[button(fa ? 'پیش‌نویس‌ها' : 'Drafts', 'nav:receipt')]]),
});

// A card for products already known by name, such as what a recipe is missing.
export async function namesDraft(env, owner, identity, names, fa) {
  const receipt = await queueEntry(env.DB, owner, 'names/' + owner + '/' + identity);
  if (!receipt.id) return receipt.result === 'saved' ? alreadySaved(fa) : queueFull(fa);
  return listPreview(env, owner, receipt.id, {items:names.map(name => ({name})), intent:'buy'}, fa, 'buy', names.join('\n'));
}

export async function listDraft(env, owner, message, fa, purpose = 'auto') {
  const identity = 'list/' + owner + '/' + message.message_id;
  try {
    const result = await extractList(env, message, fa ? 'fa' : 'en');
    const receipt = await queueEntry(env.DB, owner, identity);
    if (!receipt.id) return receipt.result === 'saved' ? alreadySaved(fa) : queueFull(fa);
    return await listPreview(env, owner, receipt.id, result, fa, purpose, message.text);
  } catch (error) {
    if (error?.stage === 'items' && error.transcript) {
      const receipt = await queueEntry(env.DB, owner, identity);
      if (receipt.id) return listPreview(env, owner, receipt.id, {transcript:error.transcript, items:[]}, fa, purpose);
    }
    return listError(fa, Boolean(message.voice), error?.stage);
  }
}

export const isJsonFile = file => file?.mime_type === 'application/json' || /\.json$/iu.test(file?.file_name ?? '');

// JSON pasted into a message or sent as a file. Priced lists become a receipt, the rest a card.
export async function jsonDraft(env, owner, message, fa, purpose) {
  const tr = (persian, english) => fa ? persian : english;
  let list;
  try {
    const text = message.document ? new TextDecoder().decode(await download(env, message.document, maxBatchBytes)) : message.text;
    if (!looksLikeJson(text.trim())) throw new ApiError(422, '');
    list = readJsonList(text.trim());
  } catch (error) {
    if (error instanceof ApiError && error.status === 422) {
      return {text:tr('این JSON کامل نیست. اگر طولانی است، آن را به‌صورت فایل ‎.json بفرستید.', 'That JSON is incomplete. Send long ones as a .json file.')};
    }
    if (error instanceof ApiError) return {text:tr(error.message, 'I couldn’t use that JSON. Send up to 25 items like ["milk"] or [{"name":"milk","quantity":"1 L"}].')};
    return {text:tr('دریافت فایل ممکن نشد. دوباره بفرستید (تا ۲۵۶ کیلوبایت).', 'I couldn’t get the file. Send it again (up to 256 KB).')};
  }
  const receipt = await queueEntry(env.DB, owner, 'list/' + owner + '/' + message.message_id);
  if (!receipt.id) return receipt.result === 'saved' ? alreadySaved(fa) : queueFull(fa);
  if (list.purchase && purpose !== 'finish') {
    const {store, date, totalCents, items} = list;
    return createDraft(env.DB, owner, receipt.id, '', fa, {record:{store, date, totalCents, items}});
  }
  return listPreview(env, owner, receipt.id, {items:list.items}, fa, purpose);
}

export async function enqueueVoice(env, ctx, owner, message, fa, purpose) {
  const { voice, message_id } = message;
  if (typeof voice.file_id !== 'string' || !voice.file_id || voice.file_id.length > 512 ||
      voice.file_size > maxAudioBytes || !Number.isSafeInteger(message_id)) return 'invalid';
  const db = env.DB;
  const receipt = await queueEntry(db, owner, 'list/' + owner + '/' + message_id);
  if (!receipt.id) return receipt.result;
  // Retain only a Telegram file reference while the job is pending.
  const job = await db.prepare(`INSERT INTO telegram_scans(id,language,audio_file_id,audio_message_id,purpose)
    SELECT id, ?, ?, ?, ? FROM telegram_receipts WHERE id=? AND chat_id=?
      AND NOT EXISTS (SELECT 1 FROM telegram_drafts WHERE id=telegram_receipts.id)
    ON CONFLICT(id) DO NOTHING`).bind(fa ? 'fa' : 'en', voice.file_id, message_id, purpose, receipt.id, owner).run();
  if (job.meta.changes) {
    await recordVoiceStatus(db, owner, message_id, 'queued', 0);
    ctx.waitUntil(processScan(env, env.KITCHEN_ORIGIN, receipt.id));
  }
  return receipt.result;
}

export async function findPending(db,owner,prefix) {
  if (!/^[a-f0-9]{32}$/.test(prefix)) return null;
  return db.prepare(`SELECT id,file_id FROM telegram_receipts WHERE chat_id=? AND substr(id,1,32)=? AND expires_at>?
    AND NOT EXISTS (SELECT 1 FROM purchase_imports WHERE import_key='receipt:telegram:'||telegram_receipts.id)`)
    .bind(owner,prefix,seconds()).first();
}

export const canReadPhotos = (env, ctx) => Boolean((env.BROWSER || env.AI) && ctx?.waitUntil);

export async function scheduleScan(env,ctx,origin,owner,id,fa,purpose='auto') {
  if (!canReadPhotos(env, ctx)) return;
  await env.DB.prepare('INSERT OR IGNORE INTO telegram_scans(id,language,purpose) VALUES(?,?,?)').bind(id,fa?'fa':'en',purpose).run();
  ctx.waitUntil(processScan(env,origin,id));
}

const unread = draft => !draft || draft.reply_markup?.inline_keyboard?.flat().some(b=>b.callback_data?.startsWith('rescan:'));

// A photo of the products themselves. The card needs the names only, so the photo reference goes.
async function photoCard(env, owner, id, fileId, fa, purpose, text) {
  let items = [];
  try {
    if (text) ({items} = await pantryDraft(null, {text, language:fa ? 'fa' : 'en', source:'receipt'}));
    else if (env.AI) {
      const image = await photoResponse(env.KITCHEN_TELEGRAM_BOT_TOKEN, fileId);
      items = await photoDraft(env.AI, await image.arrayBuffer(), fa ? 'fa' : 'en');
    }
  } catch { /* Unreadable photos get a short reply below. */ }
  if (!items.length) return null;
  const draft = await listPreview(env, owner, id, {items, photo:true}, fa, purpose);
  if (draft) await env.DB.prepare("UPDATE telegram_receipts SET file_id='pantry:list' WHERE id=?").bind(id).run();
  return draft;
}

export async function processScan(env,origin,id) {
  const db=env.DB;
  const token=crypto.randomUUID().replaceAll('-','');
  // One lease per image. Scheduled runs pick up bursts, interrupted workers and rate limits.
  const row=await db.prepare(`UPDATE telegram_scans SET token=?,lease_until=unixepoch()+65,attempts=attempts+1
    WHERE id=? AND lease_until<=unixepoch()
    RETURNING attempts,language,audio_file_id,audio_message_id,purpose,
    (SELECT chat_id FROM telegram_receipts WHERE id=?) AS owner`)
    .bind(token,id,id).first();
  if (!row) return;
  const {owner}=row;
  const fa=row.language==='fa';
  const drop=()=>db.prepare('DELETE FROM telegram_scans WHERE token=?').bind(token).run();
  const release=()=>db.prepare('UPDATE telegram_scans SET token=NULL,lease_until=unixepoch()+15 WHERE token=?').bind(token).run();
  const pending = owner && await findPending(db, owner, id.slice(0, 32));
  if (!pending) return drop();
  let draft = await openDraft(db, owner, id, fa);
  if (row.audio_message_id) {
    const messageId = row.audio_message_id;
    const previous = await db.prepare('SELECT stage FROM telegram_voice_status WHERE owner_id=? AND message_id=?')
      .bind(owner, messageId).first();
    let stage = draft ? (previous?.stage === 'items' ? 'items' : 'ready') : previous?.stage ?? 'transcription';
    if (!draft && row.audio_file_id && row.attempts <= 2) {
      try {
        const result = await extractList(env, {voice:{file_id:row.audio_file_id}}, row.language,
          {vad:row.attempts === 1, transcribeMs:row.attempts === 1 ? 16000 : 34000, splitMs:4000});
        draft = await listPreview(env, owner, id, result, fa, row.purpose);
        stage = draft ? 'ready' : 'draft';
      } catch (error) {
        stage = voiceStage(error?.stage);
        if (stage === 'items' && error.transcript) {
          draft = await listPreview(env, owner, id, {transcript:error.transcript, items:[]}, fa, row.purpose);
        }
      }
      await recordVoiceStatus(db, owner, messageId, stage, row.attempts);
      if (draft) await db.prepare('UPDATE telegram_scans SET audio_file_id=NULL WHERE token=?').bind(token).run();
      else if (row.attempts < 2 && !['size','file_path'].includes(stage)) return release();
    }
    const fields = draft ?? listError(fa, true, stage);
    const sent = await sendPrivate(env, owner, {
      ...fields, reply_parameters:{message_id:messageId, allow_sending_without_reply:true},
    }, 4500);
    await recordVoiceStatus(db, owner, messageId, stage, row.attempts, sent);
    if (!sent && row.attempts < 4) return release();
    if (!draft) {
      await db.prepare(`DELETE FROM telegram_receipts WHERE id=? AND EXISTS (
        SELECT 1 FROM telegram_scans WHERE id=? AND token=?
      ) AND NOT EXISTS (SELECT 1 FROM telegram_drafts WHERE id=?)`).bind(id,id,token,id).run();
    }
    return drop();
  }
  if (!draft && pending.file_id === 'pantry:list') return drop();
  const finishing = row.purpose === 'finish';
  if (finishing && !draft && row.attempts === 1) draft = await photoCard(env, owner, id, pending.file_id, fa, 'finish');
  if (unread(draft)) {
    let text='';
    if(env.BROWSER && row.attempts <= 3) {
      try { text=await readInCloud(env.BROWSER,origin,token,env.KITCHEN_HOUSEHOLD); }
      catch { if(row.attempts<3) return release(); }
    }
    if (finishing) {
      draft = text ? await photoCard(env, owner, id, pending.file_id, fa, 'finish', text) : null;
      if (!draft) {
        await db.prepare('DELETE FROM telegram_receipts WHERE id=? AND chat_id=?').bind(id, owner).run();
        await sendPrivate(env, owner, {text:fa ? 'در عکس کالایی پیدا نشد. نام آن را بنویسید، مثلاً «شیر تمام شد».'
          : 'I couldn’t find a product in that photo. Type it, e.g. “milk finished”.', reply_markup:menuKeyboard(fa)});
        return;
      }
    } else {
      draft=await createDraft(db,owner,id,text,fa);
      // Not a readable receipt, so look at the products themselves.
      if (unread(draft)) draft = await photoCard(env, owner, id, pending.file_id, fa, row.purpose) ?? draft;
    }
  }
  if (!draft || await sendPrivate(env,owner,draft) || row.attempts>=4) return drop();
  await release();
}

export async function resumeScans(env) {
  if (!env.KITCHEN_ORIGIN) return;
  const row=await env.DB.prepare('SELECT id FROM telegram_scans WHERE lease_until<=unixepoch() ORDER BY attempts, rowid LIMIT 1').first();
  if(row) await processScan(env,env.KITCHEN_ORIGIN,row.id);
}
