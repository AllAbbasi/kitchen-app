import { useLayoutEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Languages, Leaf } from 'lucide-react';
import { PairPlanner } from '../src/PairPlanner';
import type { Language } from '../src/language';

function initial(): Language {
  try {
    const choice = localStorage.getItem('kitchen.planner.language') || JSON.parse(localStorage.getItem('kitchen.language.v1') || '{}').ui;
    return choice === 'fa' ? 'fa' : 'en';
  } catch { return 'en'; }
}

function PublicPlanner() {
  const [language, setLanguage] = useState(initial);
  const en = language === 'en';
  useLayoutEffect(() => {
    document.documentElement.dir = en ? 'ltr' : 'rtl';
    document.documentElement.lang = language;
    document.title = en ? 'Pantry Pair · Two dinners from your pantry' : 'دو شام با مواد موجود | Pantry Pair';
  }, [language, en]);
  return <div className="pair-page">
    <header>
      <span dir="ltr"><Leaf size={20}/> Pantry Pair</span>
      <button lang={en?'fa':'en'} onClick={() => {
        const next = en ? 'fa' : 'en';
        setLanguage(next);
        try { localStorage.setItem('kitchen.planner.language', next); } catch { /* still works for this session */ }
      }}><Languages size={16}/>{en ? 'فارسی' : 'English'}</button>
    </header>
    <main><PairPlanner language={language}/></main>
    <footer>{en ? '32 dinner ideas · No account needed · Your list stays on this page' :
      '۳۲ پیشنهاد شام · بدون نیاز به حساب · فهرست شما در همین صفحه می‌ماند'}</footer>
  </div>;
}

createRoot(document.getElementById('root')!).render(<PublicPlanner/>);
