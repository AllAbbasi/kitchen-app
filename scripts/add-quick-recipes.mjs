// Insert or refresh the curated quick-pasta recipes in SQLite.
import { quickRecipes, quickCollection } from '../catalogue/quick-recipes.mjs';
import { getDb, tx, closeDb } from '../lib/db.mjs';

const normalizeSearch = (s) => String(s || '')
  .toLowerCase()
  .replace(/ي/g, 'ی').replace(/ك/g, 'ک')
  .replace(/[\u064B-\u065F\u0670]/g, '')
  .replace(/[\u200c\u200e\u200f]/g, ' ')
  .replace(/[#*_`>|]/g, ' ')
  .replace(/\s+/g, ' ')
  .trim();

const db = getDb();
const now = Date.now();

const upsert = (r) => {
  const exists = db.prepare('SELECT favorite FROM recipes WHERE id = ?').get(r.id);
  const favorite = exists ? exists.favorite : 0;
  db.prepare(`
    INSERT INTO recipes
      (id, kind, title, summary, category, time_min, servings, source_url, image_local, image_source,
       favorite, time_source, featured, body_md, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      kind = excluded.kind,
      title = excluded.title,
      summary = excluded.summary,
      category = excluded.category,
      time_min = excluded.time_min,
      servings = excluded.servings,
      source_url = excluded.source_url,
      image_local = excluded.image_local,
      image_source = excluded.image_source,
      favorite = recipes.favorite,
      time_source = excluded.time_source,
      featured = excluded.featured,
      body_md = excluded.body_md,
      updated_at = excluded.updated_at
  `).run(
    r.id, r.kind || 'recipe', r.title, r.summary || '', r.category || 'سایر',
    r.time_min ?? null, r.servings ?? null, r.source_url || null,
    r.image_local || null, r.image_source || null, favorite,
    'curated', r.featured ? 1 : 0, r.body, now,
  );

  db.prepare('DELETE FROM recipe_tags WHERE recipe_id = ?').run(r.id);
  (r.tags || []).forEach((tag, i) => db.prepare('INSERT OR IGNORE INTO recipe_tags(recipe_id, tag, position) VALUES (?, ?, ?)').run(r.id, tag, i));

  db.prepare('DELETE FROM recipe_ingredients WHERE recipe_id = ?').run(r.id);
  (r.ingredients || []).forEach((text, i) => db.prepare('INSERT INTO recipe_ingredients(recipe_id, position, text) VALUES (?, ?, ?)').run(r.id, i, text));

  db.prepare('DELETE FROM recipe_steps WHERE recipe_id = ?').run(r.id);
  (r.steps || []).forEach((text, i) => db.prepare('INSERT INTO recipe_steps(recipe_id, position, name, text) VALUES (?, ?, ?, ?)').run(r.id, i, '', text));

  db.prepare('DELETE FROM recipe_fts WHERE recipe_id = ?').run(r.id);
  db.prepare('INSERT INTO recipe_fts(recipe_id, title, summary, category, tags, body) VALUES (?, ?, ?, ?, ?, ?)')
    .run(r.id, normalizeSearch(r.title), normalizeSearch(r.summary || ''), normalizeSearch(r.category || ''), normalizeSearch((r.tags || []).join(' ')), normalizeSearch(r.body));
};

tx(() => {
  for (const r of quickRecipes) upsert(r);
  upsert({
    ...quickCollection,
    kind: 'collection',
    category: 'مجموعه‌ها',
    time_min: null,
    servings: null,
    source_url: null,
    image_source: null,
    featured: true,
    ingredients: [],
    steps: [],
  });
});

const rows = db.prepare("SELECT id, kind, title, time_min, favorite, featured FROM recipes WHERE id LIKE 'quick/%' ORDER BY kind DESC, time_min, title").all();
console.log(JSON.stringify(rows, null, 2));
console.log('recipes total:', db.prepare('SELECT count(*) n FROM recipes').get().n);
closeDb();
