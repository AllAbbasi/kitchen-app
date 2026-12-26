// The only pages served before sign-in. They load nothing private: styles are inline and
// the two fonts are the only files served before sign-in.
const inviteScript = `(function () {
  var values = new URLSearchParams(location.hash.slice(1));
  var token = document.getElementById('token');
  if (values.get('t')) token.value = values.get('t');
  if (values.get('n')) document.getElementById('name').value = values.get('n');
  var language = document.querySelector('[data-language]');
  if (language) language.href += location.hash;
  if (location.hash) history.replaceState(null, '', location.pathname + location.search);
})();`;

const style = `
@font-face{font-family:Vazirmatn;src:url('/fonts/Vazirmatn.woff2') format('woff2');font-weight:100 500;font-display:swap}
@font-face{font-family:Vazirmatn;src:url('/fonts/Vazirmatn-Bold.woff2') format('woff2');font-weight:600 900;font-display:swap}
*{box-sizing:border-box}
body{margin:0;min-height:100dvh;display:grid;place-items:center;padding:20px;background:#f8f6f0;color:#192c23;font-family:Vazirmatn,Tahoma,system-ui,sans-serif;color-scheme:light}
main{width:min(100%,370px);padding:28px 24px;background:#fffdfa;border-radius:24px;box-shadow:0 1px 2px #172e220a,0 14px 44px #172e2214}
.mark{display:grid;place-items:center;width:52px;height:52px;margin-bottom:16px;border-radius:16px;background:#284e39;color:#fffdfa}
h1{margin:0 0 18px;font-size:1.35rem;color:#172e22}
form{display:grid;gap:13px}
label{display:grid;gap:5px;font-size:.9rem;font-weight:700}
input{font:inherit;font-weight:400;font-size:1rem;width:100%;min-height:46px;padding:7px 11px;border:1px solid #d9d6c8;border-radius:11px;background:#fff;color:inherit}
input[readonly]{background:#e9eee3}
button{font:inherit;font-weight:700;min-height:46px;border:0;border-radius:11px;background:#284e39;color:#fffdfa;cursor:pointer}
:focus-visible{outline:3px solid #517456;outline-offset:3px}
[role=alert]{margin:0 0 14px;padding:10px 13px;border-radius:10px;background:#f9e7db;color:#843c24;font-size:.9rem;font-weight:700}
.other{margin:16px 0 0;text-align:center;font-size:.92rem}
.other a{color:#284e39;font-weight:700}
.note{margin:0 0 16px;font-size:.88rem;line-height:1.7;color:#626a5e}
.language{display:block;margin-top:14px;text-align:center;font-size:.85rem;color:#626a5e}
`;

const escape = (value) => String(value).replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

let scriptHash;
async function inviteScriptHash() {
  scriptHash ??= btoa(String.fromCharCode(...new Uint8Array(
    await crypto.subtle.digest('SHA-256', new TextEncoder().encode(inviteScript)))));
  return scriptHash;
}

function page(request, english, { title, form, error, other, status, headers = {}, script }) {
  const policy = "default-src 'none'; style-src 'unsafe-inline'; font-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'" +
    (script ? `; script-src 'sha256-${script}'` : '');
  const html = `<!doctype html>
<html lang="${english ? 'en' : 'fa'}" dir="${english ? 'ltr' : 'rtl'}">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title><style>${style}</style></head>
<body><main><span class="mark"><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 20A7 7 0 0 1 9.8 6.1C15.5 5 17 4.48 19 2c1 2 2 4.18 2 8 0 5.5-4.78 10-10 10Z"/><path d="M2 21c0-3 1.85-5.36 5.08-6"/></svg></span><h1>${title}</h1>${error ? `<p role="alert">${escape(error)}</p>` : ''}${form}
<a class="language" href="${other}" lang="${english ? 'fa' : 'en'}"${script ? ' data-language' : ''}>${english ? 'فارسی' : 'English'}</a></main>
${script ? `<script>${inviteScript}</script>` : ''}</body></html>`;
  return new Response(request.method === 'HEAD' ? null : html, {
    status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Content-Security-Policy': policy,
      // Not no-referrer: that makes browsers send "Origin: null" with the form, failing the same-origin check.
      'Referrer-Policy': 'same-origin',
      'X-Content-Type-Options': 'nosniff',
      ...headers,
    },
  });
}

export function loginPage(request, url, { error, name = '', status = 401, headers, signup } = {}) {
  const english = url.searchParams.get('lang') === 'en';
  const t = (fa, en) => english ? en : fa;
  return page(request, english, {
    title: t('ورود به آشپزخانه', 'Sign in to Kitchen'),
    error, status, headers,
    other: english ? '/login' : '/login?lang=en',
    form: `<form method="post" action="/login${english ? '?lang=en' : ''}">
<label>${t('نام', 'Name')}<input name="name" dir="auto" autocomplete="username" autocapitalize="none" required maxlength="100" value="${escape(name)}"></label>
<label>${t('رمز', 'Password')}<input name="password" type="password" dir="ltr" autocomplete="current-password" required maxlength="1000"></label>
<button type="submit">${t('ورود', 'Sign in')}</button></form>${signup
  ? `<p class="other">${t('حساب ندارید؟', 'New here?')} <a href="/signup${english ? '?lang=en' : ''}">${t('ساخت حساب', 'Create an account')}</a></p>` : ''}`,
  });
}

export function signupPage(request, url, { error, name = '', status = 200, headers, open = true } = {}) {
  const english = url.searchParams.get('lang') === 'en';
  const t = (fa, en) => english ? en : fa;
  const language = english ? '?lang=en' : '';
  const back = `<p class="other">${t('حساب دارید؟', 'Have an account?')} <a href="/login${language}">${t('ورود', 'Sign in')}</a></p>`;
  return page(request, english, {
    title: t('ساخت حساب', 'Create an account'),
    error, status, headers,
    other: english ? '/signup' : '/signup?lang=en',
    form: !open ? `<p class="note">${t('ساخت حساب در حال حاضر غیرفعال است. از مدیر دعوت‌نامه بگیرید.', 'New accounts are closed right now. Ask the admin for an invitation.')}</p>${back}`
      : `<p class="note">${t('آشپزخانه‌ای جداگانه خواهید داشت که فقط خودتان آن را می‌بینید.', 'You get your own empty kitchen that only you can see.')}</p>
<form method="post" action="/signup${language}">
<label>${t('نام', 'Name')}<input name="name" dir="auto" autocomplete="username" autocapitalize="none" required minlength="2" maxlength="40" value="${escape(name)}"></label>
<label>${t('رمز (دست‌کم ۱۰ نویسه)', 'Password (10 characters or more)')}<input name="password" type="password" dir="ltr" autocomplete="new-password" required minlength="10" maxlength="200"></label>
<label>${t('تکرار رمز', 'Repeat password')}<input name="repeat" type="password" dir="ltr" autocomplete="new-password" required minlength="10" maxlength="200"></label>
<button type="submit">${t('ساخت حساب', 'Create account')}</button></form>${back}`,
  });
}

// The token and name arrive in the URL fragment, which browsers never send to a server or in Referer.
export async function invitePage(request, url, { error, name = '', token = '', status = 200 } = {}) {
  const english = url.searchParams.get('lang') === 'en';
  const t = (fa, en) => english ? en : fa;
  return page(request, english, {
    title: t('انتخاب رمز', 'Choose a password'),
    error, status, script: await inviteScriptHash(),
    other: english ? '/invite' : '/invite?lang=en',
    form: `<noscript><p role="alert">${t('برای باز کردن دعوت‌نامه جاوااسکریپت را روشن کنید.', 'Turn on JavaScript to open this invitation.')}</p></noscript>
<form method="post" action="/invite${english ? '?lang=en' : ''}">
<input type="hidden" name="token" id="token" value="${escape(token)}">
<label>${t('نام شما برای ورود', 'Your sign-in name')}<input name="name" id="name" dir="auto" autocomplete="username" readonly value="${escape(name)}"></label>
<label>${t('رمز جدید (دست‌کم ۱۰ نویسه)', 'New password (10 characters or more)')}<input name="password" type="password" dir="ltr" autocomplete="new-password" required minlength="10" maxlength="200"></label>
<label>${t('تکرار رمز', 'Repeat password')}<input name="repeat" type="password" dir="ltr" autocomplete="new-password" required minlength="10" maxlength="200"></label>
<button type="submit">${t('ساخت حساب', 'Create account')}</button></form>`,
  });
}
