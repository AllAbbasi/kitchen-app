// Per person, in grams except for eggs (pieces). Canned beans are weighed drained.
const ingredients = {
  basil: ['Fresh basil', 'ریحان تازه'],
  basmati: ['Basmati rice', 'برنج باسماتی'],
  bread: ['Crusty bread', 'نان سبوس‌دار'],
  carrots: ['Carrots', 'هویج'],
  cauliflower: ['Cauliflower', 'گل کلم'],
  chickpeas: ['Cooked chickpeas, drained', 'نخود پخته و آبکش‌شده'],
  chickpeaFlour: ['Chickpea flour', 'آرد نخود خام'],
  cinnamon: ['Ground cinnamon', 'پودر دارچین'],
  coconutMilk: ['Coconut milk', 'شیر نارگیل'],
  couscous: ['Instant couscous', 'کوسکوس فوری'],
  cucumber: ['Cucumber', 'خیار'],
  cumin: ['Ground cumin', 'پودر زیره سبز'],
  curry: ['Mild curry powder', 'پودر کاری ملایم'],
  dill: ['Fresh dill', 'شوید تازه'],
  driedMint: ['Dried mint', 'نعنا خشک'],
  eggs: ['Eggs', 'تخم‌مرغ'],
  feta: ['Vegetarian feta', 'پنیر فتا با مایهٔ گیاهی'],
  garlic: ['Garlic', 'سیر'],
  ginger: ['Fresh ginger', 'زنجبیل تازه'],
  greenBeans: ['Green beans', 'لوبیا سبز'],
  kidneyBeans: ['Cooked kidney beans, drained', 'لوبیا قرمز پخته و آبکش‌شده'],
  lavash: ['Lavash', 'نان لواش'],
  leek: ['Leek', 'تره‌فرنگی'],
  lemon: ['Lemon juice', 'آب لیموترش'],
  lentils: ['Split red lentils', 'دال عدس'],
  milk: ['Milk', 'شیر'],
  mint: ['Fresh mint', 'نعنای تازه'],
  mushrooms: ['Mushrooms', 'قارچ'],
  onion: ['Onion', 'پیاز'],
  orzo: ['Orzo', 'پاستای برنجی‌شکل'],
  pasta: ['Pasta', 'پاستا'],
  pesto: ['Pesto', 'سس پستو'],
  paprika: ['Smoked paprika', 'پاپریکای دودی'],
  parsley: ['Fresh parsley', 'جعفری تازه'],
  peanutButter: ['Unsweetened peanut butter', 'کره بادام‌زمینی بدون شکر'],
  peppers: ['Roasted peppers, drained', 'فلفل دلمه‌ای کبابی'],
  pita: ['Pita bread', 'نان پیتا'],
  polenta: ['Instant polenta', 'پولنتای فوری'],
  potatoes: ['Potatoes', 'سیب‌زمینی'],
  quark: ['Plain quark', 'پنیر کوارک ساده'],
  raisins: ['Raisins', 'کشمش'],
  riceNoodles: ['Rice noodles', 'نودل برنجی'],
  rosemary: ['Dried rosemary', 'رزماری خشک'],
  sesame: ['Toasted sesame seeds', 'کنجد بوداده'],
  soy: ['Soy sauce', 'سس سویا'],
  spaghetti: ['Spaghetti', 'اسپاگتی'],
  spinach: ['Spinach', 'اسفناج'],
  springOnion: ['Spring onions', 'پیازچه'],
  tagliatelle: ['Tagliatelle', 'تالیاتله'],
  tahini: ['Tahini', 'ارده'],
  thyme: ['Dried thyme', 'آویشن خشک'],
  tomatoPaste: ['Tomato paste', 'رب گوجه‌فرنگی'],
  tomatoes: ['Tomatoes', 'گوجه‌فرنگی'],
  tortillas: ['Flour tortillas', 'نان ترتیلا'],
  turmeric: ['Turmeric', 'زردچوبه'],
  vermicelli: ['Soup vermicelli', 'رشته سوپ'],
  walnuts: ['Walnuts', 'مغز گردو'],
  whiteBeans: ['Cooked white beans, drained', 'لوبیا سفید پخته و آبکش‌شده'],
  yogurt: ['Plain strained yogurt', 'ماست چکیده ساده'],
};

function extras(amounts) {
  return Object.entries(amounts).map(([id, grams]) => [id, ...ingredients[id], grams]);
}

export const menu = [
  {
    id: 'mushrooms', en: 'Mushrooms', fa: 'قارچ', unit: 'g', pack: 250,
    dishes: [
      {
        id: 'garlic-tagliatelle', en: 'Garlic mushroom tagliatelle with parsley', fa: 'تالیاتله با قارچ، سیر و جعفری',
        minutes: 20, min: 30, ideal: 75, max: 150,
        extras: extras({ tagliatelle: 90, garlic: 4, parsley: 8, lemon: 10 }),
        steps: [
          ['Boil the pasta in salted water as directed. Save some cooking water before draining.', 'پاستا را طبق دستور بسته در آب نمک بپزید و پیش از آبکش کردن کمی از آبش را نگه دارید.'],
          ['Meanwhile, brown sliced mushrooms in hot oil over high heat for 6–8 minutes.', 'هم‌زمان قارچ ورقه‌شده را با روغن روی حرارت زیاد ۶ تا ۸ دقیقه طلایی کنید.'],
          ['Add minced garlic for 30 seconds. Toss with pasta, chopped parsley, lemon juice and a splash of cooking water.', 'سیر خردشده را ۳۰ ثانیه تفت دهید. پاستا، جعفری خردشده، آب‌لیمو و کمی آب پاستا را اضافه و مخلوط کنید.'],
        ],
      },
      {
        id: 'feta-toast', en: 'Mushroom toast with feta', fa: 'تست قارچ و پنیر فتا',
        minutes: 15, min: 25, ideal: 50, max: 105,
        extras: extras({ bread: 110, feta: 50, thyme: 1, lemon: 5 }),
        steps: [
          ['Toast the bread in a dry pan over medium heat for 2 minutes per side. Set aside.', 'نان را در تابهٔ خشک روی حرارت متوسط از هر طرف ۲ دقیقه برشته کنید و کنار بگذارید.'],
          ['Turn the heat up. Fry sliced mushrooms in oil for 6–8 minutes until golden.', 'حرارت را زیاد کنید و قارچ ورقه‌شده را ۶ تا ۸ دقیقه در روغن تفت دهید تا طلایی شود.'],
          ['Stir in thyme and lemon juice. Spoon over the toast and crumble feta on top.', 'آویشن و آب‌لیمو را با قارچ مخلوط کنید. روی نان بریزید و پنیر فتا را روی آن خرد کنید.'],
        ],
      },
      {
        id: 'smoky-wraps', en: 'Smoky mushroom and bean wraps', fa: 'لقمهٔ قارچ و لوبیا با پاپریکای دودی',
        minutes: 18, min: 30, ideal: 60, max: 130,
        extras: extras({ tortillas: 90, kidneyBeans: 110, paprika: 2, yogurt: 45 }),
        steps: [
          ['Warm the tortillas in a dry pan for 30 seconds per side. Cover to keep soft.', 'نان‌ها را در تابهٔ خشک از هر طرف ۳۰ ثانیه گرم کنید و بپوشانید تا نرم بمانند.'],
          ['Sear chopped mushrooms in oil over high heat for 6 minutes. Stir in the paprika.', 'قارچ خردشده را ۶ دقیقه با روغن روی حرارت زیاد تفت دهید و پاپریکا را اضافه کنید.'],
          ['Mash in the beans with a splash of water. Heat for 4 minutes, then roll up with yogurt.', 'لوبیا را با کمی آب در تابه له کنید. ۴ دقیقه حرارت دهید و مواد را با ماست در نان بپیچید.'],
        ],
      },
      {
        id: 'ginger-noodles', en: 'Ginger mushroom noodles', fa: 'نودل قارچ و زنجبیل',
        minutes: 18, min: 25, ideal: 65, max: 140,
        extras: extras({ riceNoodles: 80, ginger: 5, springOnion: 25, soy: 12, sesame: 6 }),
        steps: [
          ['Prepare the noodles as directed and drain. Slice the mushrooms and spring onions.', 'نودل را طبق دستور بسته آماده و آبکش کنید. قارچ و پیازچه را برش بزنید.'],
          ['Fry the mushrooms in oil over high heat for 6 minutes. Add grated ginger and spring onions for 1 minute.', 'قارچ را ۶ دقیقه با روغن روی حرارت زیاد تفت دهید. زنجبیل رنده‌شده و پیازچه را اضافه کنید و یک دقیقه دیگر تفت دهید.'],
          ['Toss in the noodles and soy sauce for 2 minutes. Finish with sesame.', 'نودل و سس سویا را اضافه کنید و ۲ دقیقه هم بزنید. در پایان کنجد بپاشید.'],
        ],
      },
    ],
  },
  {
    id: 'spinach', en: 'Spinach', fa: 'اسفناج', unit: 'g', pack: 200,
    dishes: [
      {
        id: 'lemon-orzo', en: 'Lemon spinach orzo with white beans', fa: 'پاستای ریز با اسفناج، لیمو و لوبیا سفید',
        minutes: 20, min: 25, ideal: 60, max: 125,
        extras: extras({ orzo: 80, whiteBeans: 90, garlic: 4, lemon: 12 }),
        steps: [
          ['Boil orzo in salted water as directed. Drain, saving some cooking water.', 'پاستا را طبق دستور بسته در آب نمک بپزید و آبکش کنید. کمی از آبش را نگه دارید.'],
          ['Soften minced garlic in oil over medium heat for 30 seconds. Add beans and cook for 3 minutes.', 'سیر خردشده را ۳۰ ثانیه با روغن روی حرارت متوسط تفت دهید. لوبیا را اضافه کنید و ۳ دقیقه بپزید.'],
          ['Stir in spinach, orzo and a splash of cooking water for 2 minutes. Finish with lemon juice.', 'اسفناج، پاستا و کمی آب پاستا را اضافه کنید و ۲ دقیقه هم بزنید. آخر کار آب‌لیمو بریزید.'],
        ],
      },
      {
        id: 'spinach-lavash', en: 'Crispy spinach and feta lavash', fa: 'لواش برشته با اسفناج، پنیر و گردو',
        minutes: 16, min: 20, ideal: 40, max: 85,
        extras: extras({ lavash: 90, feta: 55, walnuts: 15 }),
        steps: [
          ['Wilt the spinach in a hot pan for 2 minutes. Cool slightly and squeeze dry.', 'اسفناج را ۲ دقیقه در تابهٔ داغ حرارت دهید. وقتی کمی خنک شد آبش را بگیرید.'],
          ['Chop the spinach, mix with crumbled feta and chopped walnuts, then fold into lavash parcels.', 'اسفناج را خرد کنید و با فتای خردشده و گردوی نگینی مخلوط کنید. مواد را در لواش بپیچید.'],
          ['Lay seam-side down in a lightly oiled pan. Toast over medium heat for 3 minutes per side.', 'سمت تاخورده را در تابهٔ کمی چرب بگذارید. روی حرارت متوسط هر طرف را ۳ دقیقه برشته کنید.'],
        ],
      },
      {
        id: 'borani', en: 'Spinach borani with crispy chickpeas', fa: 'بورانی اسفناج با نخود برشته',
        minutes: 20, min: 25, ideal: 55, max: 120,
        extras: extras({ yogurt: 140, garlic: 3, chickpeas: 110, bread: 75 }),
        steps: [
          ['Wilt spinach over medium heat for 3 minutes. Cool on a plate, squeeze dry and chop.', 'اسفناج را ۳ دقیقه روی حرارت متوسط بپزید. روی بشقاب خنک کنید، آبش را بگیرید و خرد کنید.'],
          ['Pat chickpeas dry. Fry in oil over medium-high heat for 8 minutes, shaking the pan often.', 'نخود را خشک کنید و با روغن روی حرارت متوسط رو به زیاد ۸ دقیقه تفت دهید. تابه را مرتب تکان دهید.'],
          ['Mix spinach with yogurt, grated garlic and salt. Top with chickpeas and serve with bread.', 'اسفناج را با ماست، سیر رنده‌شده و نمک مخلوط کنید. نخود را روی بورانی بریزید و با نان سرو کنید.'],
        ],
      },
      {
        id: 'spinach-dal', en: 'Coconut and spinach dal', fa: 'دال عدس با شیر نارگیل و اسفناج',
        minutes: 25, min: 20, ideal: 45, max: 100,
        extras: extras({ lentils: 80, coconutMilk: 120, ginger: 5, curry: 3, tomatoPaste: 15 }),
        steps: [
          ['Fry grated ginger, curry powder and tomato paste in oil over medium heat for 1 minute.', 'زنجبیل رنده‌شده، کاری و رب را یک دقیقه با روغن روی حرارت متوسط تفت دهید.'],
          ['Add rinsed lentils and coconut milk. Cover with water and simmer for 15–18 minutes, topping up until soft.', 'دال شسته و شیر نارگیل را اضافه کنید. تا روی مواد آب بریزید و ۱۵ تا ۱۸ دقیقه آرام بپزید تا نرم شود. در صورت نیاز آب اضافه کنید.'],
          ['Stir in chopped spinach and simmer for 2 minutes. Season with salt and pepper.', 'اسفناج خردشده را اضافه کنید و ۲ دقیقه آرام بجوشانید. نمک و فلفل بزنید.'],
        ],
      },
    ],
  },
  {
    id: 'chickpeas', en: 'Cooked chickpeas, drained', fa: 'نخود پخته و آبکش‌شده', unit: 'g', pack: 240,
    dishes: [
      {
        id: 'roast-couscous', en: 'Roasted chickpea and cauliflower couscous', fa: 'کوسکوس با نخود و گل کلم تنوری',
        minutes: 35, min: 30, ideal: 70, max: 145,
        extras: extras({ cauliflower: 170, couscous: 75, cumin: 2, lemon: 12, parsley: 8 }),
        steps: [
          ['Heat the oven to 220°C. Toss small cauliflower florets and dried-off chickpeas with oil, cumin and salt.', 'فر را روی ۲۲۰ درجه گرم کنید. گل کلم را ریز کنید و با نخود خشک‌شده با دستمال، روغن، زیره و نمک مخلوط کنید.'],
          ['Roast for 20–25 minutes, turning halfway. Meanwhile, cover couscous with boiling water as directed.', 'مواد را ۲۰ تا ۲۵ دقیقه در فر بپزید و وسط پخت زیرورو کنید. هم‌زمان طبق دستور بسته روی کوسکوس آب جوش بریزید و بپوشانید.'],
          ['Fluff the couscous with a fork. Fold in the roast vegetables, chickpeas, chopped parsley and lemon juice.', 'کوسکوس را با چنگال باز کنید. گل کلم و نخود تنوری، جعفری خردشده و آب‌لیمو را با آن مخلوط کنید.'],
        ],
      },
      {
        id: 'mint-pita', en: 'Warm chickpea pita with mint and feta', fa: 'پیتای نخود گرم با نعنا و فتا',
        minutes: 15, min: 25, ideal: 50, max: 105,
        extras: extras({ pita: 100, cucumber: 90, feta: 40, yogurt: 50, mint: 8 }),
        steps: [
          ['Dice the cucumber and chop the mint. Fold into yogurt with crumbled feta.', 'خیار را نگینی کنید و نعنا را خرد کنید. هر دو را با ماست و فتای خردشده مخلوط کنید.'],
          ['Pan-fry chickpeas in oil over medium-high heat for 6 minutes. Crush lightly with a fork.', 'نخود را با روغن روی حرارت متوسط رو به زیاد ۶ دقیقه تفت دهید و با چنگال کمی له کنید.'],
          ['Warm the pita in the pan for 30 seconds per side. Fill with chickpeas and the cucumber mixture.', 'نان پیتا را در تابه از هر طرف ۳۰ ثانیه گرم کنید. با نخود و مخلوط خیار و ماست پر کنید.'],
        ],
      },
      {
        id: 'chickpea-stew', en: 'Turmeric chickpea stew with rice', fa: 'خوراک نخود و گوجه با برنج',
        minutes: 30, min: 30, ideal: 65, max: 135,
        extras: extras({ basmati: 75, tomatoes: 180, onion: 50, turmeric: 1, lemon: 8 }),
        steps: [
          ['Cook rice according to the packet. Dice the onion and grate the tomatoes.', 'برنج را طبق دستور بسته بپزید. پیاز را نگینی کنید و گوجه‌ها را رنده کنید.'],
          ['Soften onion in oil over medium heat for 6 minutes. Stir in turmeric for 30 seconds.', 'پیاز را ۶ دقیقه با روغن روی حرارت متوسط تفت دهید. زردچوبه را اضافه کنید و ۳۰ ثانیه هم بزنید.'],
          ['Add tomatoes and chickpeas. Simmer for 12 minutes until thick, then add lemon juice and serve over rice.', 'گوجه و نخود را اضافه کنید. ۱۲ دقیقه آرام بجوشانید تا غلیظ شود، آب‌لیمو بزنید و با برنج سرو کنید.'],
        ],
      },
      {
        id: 'tahini-soup', en: 'Lemon tahini soup with chickpeas', fa: 'سوپ نخود با ارده و لیمو',
        minutes: 20, min: 25, ideal: 55, max: 120,
        extras: extras({ vermicelli: 60, spinach: 65, garlic: 4, tahini: 20, lemon: 12 }),
        steps: [
          ['Soften chopped garlic in oil for 30 seconds over medium heat. Add chickpeas, cover generously with salted water and boil.', 'سیر خردشده را با روغن روی حرارت متوسط ۳۰ ثانیه تفت دهید. نخود، آب فراوان و نمک اضافه کنید و به جوش بیاور.'],
          ['Simmer the vermicelli as directed. Stir in chopped spinach for the last 2 minutes.', 'رشته را طبق دستور بسته در سوپ بپزید. در ۲ دقیقهٔ آخر اسفناج خردشده را اضافه کنید.'],
          ['Whisk tahini and lemon juice with warm broth until smooth. Stir back into the soup off the heat.', 'ارده و آب‌لیمو را با کمی آب گرم سوپ هم بزنید تا یکدست شود. حرارت را خاموش کنید و مخلوط را در سوپ بریزید.'],
        ],
      },
    ],
  },
  {
    id: 'potatoes', en: 'Potatoes', fa: 'سیب‌زمینی', unit: 'g', pack: 1000,
    dishes: [
      {
        id: 'rosemary-potatoes', en: 'Crispy rosemary potatoes with garlic quark', fa: 'سیب‌زمینی برشته با رزماری و کوارک سیردار',
        minutes: 50, min: 125, ideal: 270, max: 520,
        extras: extras({ rosemary: 1, quark: 150, garlic: 3, lemon: 10 }),
        steps: [
          ['Heat the oven to 220°C. Cut washed potatoes into chunks and boil in salted water for 15–18 minutes until tender.', 'فر را روی ۲۲۰ درجه گرم کنید. سیب‌زمینی شسته را درشت خرد کنید و ۱۵ تا ۱۸ دقیقه در آب نمک بجوشانید تا نرم شود.'],
          ['Drain, press each piece flat on a tray, then coat with oil and rosemary. Roast for 20–25 minutes until crisp.', 'آبکش کنید و هر تکه را روی سینی کمی تخت کنید. روغن و رزماری بزنید و ۲۰ تا ۲۵ دقیقه در فر برشته کنید.'],
          ['Mix quark with grated garlic, lemon juice, salt and pepper. Serve alongside the hot potatoes.', 'کوارک را با سیر رنده‌شده، آب‌لیمو، نمک و فلفل مخلوط کنید و کنار سیب‌زمینی داغ بگذارید.'],
        ],
      },
      {
        id: 'leek-soup', en: 'Potato and leek soup with dill', fa: 'سوپ سیب‌زمینی و تره‌فرنگی با شوید',
        minutes: 35, min: 110, ideal: 230, max: 480,
        extras: extras({ leek: 100, dill: 7, milk: 120, bread: 75 }),
        steps: [
          ['Slice and rinse the leek thoroughly. Soften in oil over medium heat for 6 minutes.', 'تره‌فرنگی را حلقه کنید و خوب بشویید. ۶ دقیقه با روغن روی حرارت متوسط تفت دهید تا نرم شود.'],
          ['Add diced potatoes, salt and enough water to cover. Simmer for 15–20 minutes until very soft.', 'سیب‌زمینی نگینی، نمک و آب تا روی مواد بریزید. ۱۵ تا ۲۰ دقیقه آرام بجوشانید تا کاملاً نرم شود.'],
          ['Mash in the pot. Stir in milk and chopped dill, warm gently for 3 minutes and serve with bread.', 'مواد را در قابلمه بکوبید. شیر و شوید خردشده را اضافه کنید، ۳ دقیقه با حرارت ملایم گرم کنید و با نان سرو کنید.'],
        ],
      },
      {
        id: 'rosti', en: 'Swiss rösti with roasted peppers', fa: 'روستی سوئیسی با فلفل دلمه‌ای کبابی',
        minutes: 32, min: 120, ideal: 250, max: 500,
        extras: extras({ peppers: 90, yogurt: 110, parsley: 8, garlic: 3 }),
        steps: [
          ['Coarsely grate raw potatoes. Squeeze dry in a clean towel, then season with salt and pepper.', 'سیب‌زمینی خام را درشت رنده کنید. آبش را با دستمال تمیز بگیرید و نمک و فلفل بزنید.'],
          ['Press thin rounds into a hot oiled pan. Cook over medium heat for 8–10 minutes per side until tender and golden.', 'مواد را به شکل دایره‌های نازک در تابهٔ داغ و چرب فشار دهید. روی حرارت متوسط هر طرف را ۸ تا ۱۰ دقیقه بپزید تا مغزپخت و طلایی شود.'],
          ['Mix yogurt with grated garlic and chopped parsley. Spoon over the rösti and top with sliced roasted peppers.', 'ماست را با سیر رنده‌شده و جعفری خردشده مخلوط کنید. روی روستی بریزید و با نوارهای فلفل دلمه‌ای کبابی سرو کنید.'],
        ],
      },
      {
        id: 'potato-curry', en: 'Potato and green bean curry', fa: 'کاری سیب‌زمینی و لوبیا سبز',
        minutes: 35, min: 110, ideal: 250, max: 500,
        extras: extras({ greenBeans: 100, onion: 60, curry: 3, tomatoPaste: 15, coconutMilk: 100 }),
        steps: [
          ['Soften chopped onion in oil over medium heat for 5 minutes. Fry curry powder and tomato paste for 1 minute.', 'پیاز خردشده را ۵ دقیقه با روغن روی حرارت متوسط نرم کنید. کاری و رب را اضافه کنید و یک دقیقه تفت دهید.'],
          ['Add small potato cubes and chopped beans. Cover with water and simmer for 18–20 minutes until tender.', 'سیب‌زمینی ریز نگینی و لوبیا سبز خردشده را اضافه کنید. تا روی مواد آب بریزید و ۱۸ تا ۲۰ دقیقه آرام بجوشانید تا نرم شود.'],
          ['Stir in coconut milk. Mash some potatoes to thicken the sauce and simmer uncovered for 4 minutes.', 'شیر نارگیل را اضافه کنید. برای غلیظ شدن سس کمی از سیب‌زمینی را له کنید و ۴ دقیقه بدون درپوش بجوشانید.'],
        ],
      },
    ],
  },
  {
    id: 'tomatoes', en: 'Tomatoes', fa: 'گوجه‌فرنگی', unit: 'g', pack: 500,
    dishes: [
      {
        id: 'tomato-spaghetti', en: 'Fresh tomato and basil spaghetti', fa: 'اسپاگتی با گوجهٔ تازه و ریحان',
        minutes: 22, min: 65, ideal: 145, max: 280,
        extras: extras({ spaghetti: 90, garlic: 4, basil: 10, walnuts: 15 }),
        steps: [
          ['Boil spaghetti in salted water as directed. Toast chopped walnuts in a dry pan for 2 minutes and set aside.', 'اسپاگتی را طبق دستور بسته در آب نمک بپزید. گردوی خردشده را ۲ دقیقه در تابهٔ خشک برشته کنید و کنار بگذارید.'],
          ['Fry sliced garlic in oil for 30 seconds over medium heat. Add diced tomatoes and simmer for 8–10 minutes.', 'سیر ورقه‌شده را ۳۰ ثانیه با روغن روی حرارت متوسط تفت دهید. گوجهٔ نگینی را اضافه کنید و ۸ تا ۱۰ دقیقه آرام بجوشانید.'],
          ['Toss drained spaghetti in the sauce for 1 minute. Tear basil over the top and scatter with walnuts.', 'اسپاگتی آبکش‌شده را یک دقیقه با سس مخلوط کنید. ریحان را با دست خرد کنید و همراه گردو روی غذا بریزید.'],
        ],
      },
      {
        id: 'shirazi-beans', en: 'Shirazi salad with white beans and pita', fa: 'سالاد شیرازی با لوبیا سفید و پیتای برشته',
        minutes: 15, min: 50, ideal: 105, max: 220,
        extras: extras({ cucumber: 95, onion: 25, driedMint: 1, lemon: 15, whiteBeans: 120, pita: 65 }),
        steps: [
          ['Finely dice tomatoes, cucumber and onion. Mix the onion with lemon juice and salt for 5 minutes.', 'گوجه، خیار و پیاز را ریز نگینی کنید. پیاز را ۵ دقیقه با آب‌لیمو و نمک کنار بگذارید.'],
          ['Cut pita into triangles. Toast over medium heat in a dry pan for 2 minutes per side.', 'پیتا را مثلثی برش بزنید و در تابهٔ خشک روی حرارت متوسط هر طرف را ۲ دقیقه برشته کنید.'],
          ['Toss the vegetables and beans with the lemony onion, dried mint and oil. Serve with the crisp pita.', 'خیار، گوجه و لوبیا را با پیاز و آب‌لیمو، نعنا خشک و روغن مخلوط کنید و با پیتای برشته سرو کنید.'],
        ],
      },
      {
        id: 'tomato-rice', en: 'Persian tomato rice with green beans', fa: 'دمی گوجه با لوبیا سبز',
        minutes: 40, min: 55, ideal: 120, max: 245,
        extras: extras({ basmati: 75, greenBeans: 90, onion: 45, turmeric: 1, tomatoPaste: 12 }),
        steps: [
          ['Fry chopped onion and short pieces of green bean in oil over medium heat for 6 minutes.', 'پیاز خردشده و لوبیا سبز ریزشده را ۶ دقیقه با روغن روی حرارت متوسط تفت دهید.'],
          ['Add turmeric, tomato paste and grated tomatoes. Cook for 6 minutes, then stir in rinsed rice and salt.', 'زردچوبه، رب و گوجهٔ رنده‌شده را اضافه کنید. ۶ دقیقه بپزید و بعد برنج شسته و نمک را مخلوط کنید.'],
          ['Add water to just cover the rice. Boil until holes appear, then cover and steam on low for 20 minutes.', 'تا روی برنج آب بریزید. بجوشانید تا روی برنج حفره بیفتد، سپس در قابلمه را بگذارید و ۲۰ دقیقه با حرارت کم دم کنید.'],
        ],
      },
      {
        id: 'tomato-polenta', en: 'Blistered tomatoes over creamy polenta', fa: 'پولنتای خامه‌ای با گوجهٔ برشته',
        minutes: 18, min: 60, ideal: 130, max: 260,
        extras: extras({ polenta: 70, garlic: 4, thyme: 1, feta: 45 }),
        steps: [
          ['Sear tomato wedges in oil over high heat for 5 minutes until browned along the edges.', 'گوجه را قاچ کنید و با روغن روی حرارت زیاد ۵ دقیقه تفت دهید تا لبه‌ها برشته شوند.'],
          ['Lower the heat. Add thyme and sliced garlic and cook for 2 minutes, then set aside.', 'حرارت را کم کنید، آویشن و سیر ورقه‌شده را اضافه کنید و ۲ دقیقه بپزید. سپس کنار بگذارید.'],
          ['Whisk polenta into boiling salted water as directed. Stir until creamy and top with tomatoes and crumbled feta.', 'پولنتا را طبق دستور بسته در آب نمک جوشان بریزید و هم بزنید تا لطیف شود. گوجه و فتای خردشده را روی آن بریزید.'],
        ],
      },
    ],
  },
  {
    id: 'carrots', en: 'Carrots', fa: 'هویج', unit: 'g', pack: 500,
    dishes: [
      {
        id: 'carrot-soup', en: 'Carrot, ginger and red lentil soup', fa: 'سوپ هویج، زنجبیل و دال عدس',
        minutes: 30, min: 65, ideal: 140, max: 280,
        extras: extras({ ginger: 5, lentils: 70, cumin: 1, yogurt: 55 }),
        steps: [
          ['Thinly slice carrots. Heat oil over medium heat and fry grated ginger and cumin for 30 seconds.', 'هویج را نازک حلقه کنید. روغن را روی حرارت متوسط گرم کنید و زنجبیل رنده‌شده و زیره را ۳۰ ثانیه تفت دهید.'],
          ['Add carrots, rinsed lentils and salt. Cover generously with water and simmer for 20 minutes until soft.', 'هویج، دال شسته و نمک را اضافه کنید. آب بریزید تا بالاتر از مواد بیاید و ۲۰ دقیقه آرام بجوشانید تا نرم شود.'],
          ['Mash or blend until smooth. Loosen with hot water if needed and swirl yogurt into each bowl.', 'سوپ را بکوبید یا میکس کنید تا یکدست شود. در صورت نیاز با آب داغ رقیق کنید و در هر کاسه کمی ماست بچرخان.'],
        ],
      },
      {
        id: 'havij-polo', en: 'Persian carrot rice with chickpeas and raisins', fa: 'هویج‌پلو با نخود و کشمش',
        minutes: 30, min: 50, ideal: 110, max: 220,
        extras: extras({ basmati: 75, cinnamon: 1, raisins: 18, chickpeas: 85 }),
        steps: [
          ['Cook rice as directed. Meanwhile, coarsely grate the carrots and rinse the raisins.', 'برنج را طبق دستور بسته بپزید. هم‌زمان هویج را درشت رنده کنید و کشمش را بشویید.'],
          ['Sauté carrots in oil over medium heat for 6 minutes. Stir in cinnamon, chickpeas and raisins for 3 minutes.', 'هویج را با روغن روی حرارت متوسط ۶ دقیقه تفت دهید. دارچین، نخود و کشمش را اضافه کنید و ۳ دقیقه هم بزنید.'],
          ['Fold into the cooked rice, cover and steam on very low heat for 5 minutes.', 'مواد را به‌آرامی با برنج پخته مخلوط کنید. در قابلمه را بگذارید و ۵ دقیقه روی حرارت خیلی کم دم کنید.'],
        ],
      },
      {
        id: 'carrot-fritters', en: 'Carrot fritters with dill yogurt', fa: 'کوکوی هویج با ماست و شوید',
        minutes: 25, min: 55, ideal: 120, max: 240,
        extras: extras({ chickpeaFlour: 65, cumin: 1, yogurt: 85, lemon: 10, dill: 6 }),
        steps: [
          ['Grate carrots. Mix with chickpea flour, cumin and salt, adding water gradually to make a thick batter.', 'هویج را رنده کنید و با آرد نخود، زیره و نمک مخلوط کنید. کم‌کم آب اضافه کنید تا مایه‌ای غلیظ به دست بیاید.'],
          ['Flatten spoonfuls in a hot oiled pan. Cook over medium heat for 4–5 minutes per side until cooked through.', 'مایه را با قاشق در تابهٔ داغ و چرب پهن کنید. روی حرارت متوسط هر طرف را ۴ تا ۵ دقیقه بپزید تا مغزپخت شود.'],
          ['Stir chopped dill and lemon juice into the yogurt and serve with the hot fritters.', 'شوید خردشده و آب‌لیمو را با ماست مخلوط کنید و کنار کوکوی داغ بگذارید.'],
        ],
      },
      {
        id: 'peanut-noodles', en: 'Carrot ribbons and peanut noodles', fa: 'نودل با هویج نواری و سس بادام‌زمینی',
        minutes: 18, min: 60, ideal: 130, max: 260,
        extras: extras({ riceNoodles: 80, peanutButter: 28, soy: 10, lemon: 10, springOnion: 20 }),
        steps: [
          ['Prepare noodles as directed and drain. Shave carrots into ribbons with a peeler.', 'نودل را طبق دستور بسته آماده و آبکش کنید. با پوست‌کن هویج را به نوارهای نازک برش بزنید.'],
          ['Whisk peanut butter, soy sauce and lemon juice with enough warm water to make a pourable sauce.', 'کره بادام‌زمینی، سس سویا و آب‌لیمو را با کمی آب گرم هم بزنید تا سس روان شود.'],
          ['Stir-fry carrots and chopped spring onions in oil over high heat for 3 minutes. Toss with noodles and sauce.', 'هویج و پیازچهٔ خردشده را با روغن روی حرارت زیاد ۳ دقیقه تفت دهید. نودل و سس را اضافه و مخلوط کنید.'],
        ],
      },
    ],
  },
];

// Simpler options can use just two or three everyday staples.
export const quickMeals = [
  {
    id: 'tomato-eggs', en: 'Persian tomato omelette', fa: 'املت گوجه‌فرنگی',
    minutes: 15, ingredients: extras({ tomatoes: 180, eggs: 2 }),
    steps: [
      ['Grate the tomatoes into a bowl, discarding the skins.', 'گوجه‌ها را رنده کنید و پوستشان را کنار بگذارید.'],
      ['Cook the tomatoes in a little oil over medium heat until thick, about 8 minutes.', 'گوجه را با کمی روغن روی حرارت متوسط حدود ۸ دقیقه بپزید تا آبش کشیده شود.'],
      ['Stir in beaten eggs, salt and pepper. Cook until the eggs are set.', 'تخم‌مرغ‌ها را با نمک و فلفل هم بزنید و به گوجه اضافه کنید. بپزید تا تخم‌مرغ ببندد.'],
    ],
  },
  {
    id: 'spinach-eggs', en: 'Spinach and eggs', fa: 'نرگسی اسفناج',
    minutes: 12, ingredients: extras({ spinach: 150, eggs: 2 }),
    steps: [
      ['Rinse and chop the spinach. Warm a little oil in a wide pan.', 'اسفناج را بشویید و خرد کنید. کمی روغن در تابه‌ای پهن گرم کنید.'],
      ['Cook the spinach until wilted and let the excess water evaporate. Season with salt.', 'اسفناج را تفت دهید تا نرم شود و آبش بخار شود. کمی نمک بزنید.'],
      ['Make hollows in the spinach and crack in the eggs. Cover and cook until set. Finish with pepper.', 'بین اسفناج‌ها جا باز کنید و تخم‌مرغ‌ها را در آن بشکنید. در تابه را بگذارید تا تخم‌مرغ‌ها ببندند و در آخر فلفل بپاشید.'],
    ],
  },
  {
    id: 'potato-hash', en: 'Crispy potatoes and onions', fa: 'سیب‌زمینی و پیاز طلایی',
    minutes: 25, ingredients: extras({ potatoes: 300, onion: 80 }),
    steps: [
      ['Cut potatoes into small cubes. Thinly slice the onion.', 'سیب‌زمینی را نگینی ریز و پیاز را خلالی خرد کنید.'],
      ['Cook the potatoes in oil with a splash of water, covered, until nearly tender.', 'سیب‌زمینی را با کمی روغن و آب در تابهٔ دربسته بپزید تا تقریباً نرم شود.'],
      ['Uncover, add onion and fry until the potatoes are tender with crisp edges. Season to taste.', 'در تابه را بردارید و پیاز را اضافه کنید. تفت دهید تا سیب‌زمینی مغزپخت و برشته شود. نمک و فلفل بزنید.'],
    ],
  },
  {
    id: 'pesto-pasta', en: 'Pasta with pesto', fa: 'پاستا با سس پستو',
    minutes: 15, ingredients: extras({ pasta: 100, pesto: 35 }),
    steps: [
      ['Cook pasta in salted boiling water as directed.', 'پاستا را طبق دستور بسته در آب جوش و نمک بپزید.'],
      ['Keep a little cooking water. Drain and return the pasta to the warm pot off the heat.', 'کمی از آب پاستا را نگه دارید. پاستا را آبکش کنید و در قابلمهٔ گرم و دور از حرارت بریزید.'],
      ['Toss with pesto and a spoonful of cooking water until the sauce coats the pasta.', 'پستو و یک قاشق آب پاستا را اضافه کنید و هم بزنید تا سس به خورد پاستا برود.'],
    ],
  },
  {
    id: 'tomato-pasta', en: 'Garlic and tomato pasta', fa: 'پاستا با گوجه و سیر',
    minutes: 20, ingredients: extras({ pasta: 100, tomatoes: 180, garlic: 4 }),
    steps: [
      ['Cook pasta as directed. Chop the tomatoes and thinly slice the garlic.', 'پاستا را طبق دستور بسته بپزید. گوجه را خرد و سیر را ورقه کنید.'],
      ['Soften garlic briefly in oil, then add the tomatoes and simmer until saucy.', 'سیر را کمی در روغن تفت دهید. گوجه را اضافه کنید و بگذارید آرام بپزد تا غلیظ شود.'],
      ['Drain pasta, toss it through the sauce for a minute and season.', 'پاستا را آبکش کنید. یک دقیقه با سس تفت دهید و نمک و فلفل بزنید.'],
    ],
  },
  {
    id: 'chickpea-toast', en: 'Garlic chickpea toast', fa: 'نان برشته با نخود و سیر',
    minutes: 12, ingredients: extras({ chickpeas: 160, garlic: 4, bread: 90 }),
    steps: [
      ['Toast the bread in a dry pan. Set aside.', 'نان را در تابهٔ خشک برشته کنید و کنار بگذارید.'],
      ['Soften minced garlic in oil. Stir in cooked chickpeas with a splash of water and heat through.', 'سیر خردشده را در روغن تفت دهید. نخود پخته و کمی آب بریزید و بگذارید داغ شود.'],
      ['Mash with salt and pepper and spread over the hot toast.', 'نخود را با نمک و فلفل بکوبید و روی نان برشته بمال.'],
    ],
  },
  {
    id: 'mushroom-rice', en: 'Mushroom pilaf', fa: 'قارچ‌پلو',
    minutes: 25, ingredients: extras({ basmati: 90, mushrooms: 145, onion: 55 }),
    steps: [
      ['Cook the rice as directed. Slice the mushrooms and dice the onion.', 'برنج را طبق دستور بسته بپزید. قارچ را ورقه و پیاز را نگینی خرد کنید.'],
      ['Fry onion in oil until golden. Add mushrooms and cook over high heat until browned.', 'پیاز را با روغن طلایی کنید. قارچ را اضافه کنید و روی حرارت زیاد تفت دهید تا برشته شود.'],
      ['Season with salt and pepper. Fold in the hot rice and serve.', 'نمک و فلفل بزنید. برنج داغ را با قارچ مخلوط و سرو کنید.'],
    ],
  },
  {
    id: 'carrot-rice', en: 'Carrot and garlic rice', fa: 'کته با هویج و سیر',
    minutes: 25, ingredients: extras({ basmati: 90, carrots: 130, garlic: 4 }),
    steps: [
      ['Rinse rice and cook as directed. Coarsely grate the carrots.', 'برنج را بشویید و طبق دستور بسته بپزید. هویج را درشت رنده کنید.'],
      ['Sauté carrots in oil until soft and golden. Add chopped garlic for the final minute.', 'هویج را با روغن تفت دهید تا نرم و طلایی شود. یک دقیقهٔ آخر سیر خردشده را اضافه کنید.'],
      ['Mix with the hot rice, season and fluff gently with a fork.', 'با برنج داغ مخلوط کنید، نمک و فلفل بزنید و با چنگال به‌آرامی زیر و رو کنید.'],
    ],
  },
];
