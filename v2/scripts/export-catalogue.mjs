import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { indexIngredients } from '../catalogue/recipe-match.mjs';

const [source, target] = process.argv.slice(2);
if (!source || !target) throw new Error('Usage: node export-catalogue.mjs SNAPSHOT_DB DESTINATION');
const db = new DatabaseSync(source, { readOnly: true });
try {
  const recipes = db.prepare(`
    SELECT id, title, summary, kind, featured, category, time_min, servings,
      image_local, image_source, source_url, time_source, body_md
    FROM recipes
  `).all().sort((a, b) => a.title.localeCompare(b.title, 'fa'));
  const tags = db.prepare('SELECT tag FROM recipe_tags WHERE recipe_id = ? ORDER BY position, tag');
  const ingredients = db.prepare('SELECT text FROM recipe_ingredients WHERE recipe_id = ? ORDER BY position, id');
  const steps = db.prepare('SELECT name, text FROM recipe_steps WHERE recipe_id = ? ORDER BY position, id');
  const details = path.join(target, 'details');
  mkdirSync(details, { recursive: true });
  const index = recipes.map(row => {
    const key = createHash('sha256').update(row.id).digest('hex');
    const lines = ingredients.all(row.id).map(entry => entry.text);
    writeFileSync(path.join(details, `${key}.json`), JSON.stringify({
      markdown: row.body_md,
      ingredients: lines,
      steps: steps.all(row.id),
    }));
    return {
      id: row.id,
      name: row.title,
      summary: row.summary,
      kind: row.kind === 'collection' ? 'collection' : 'recipe',
      featured: Boolean(row.featured),
      category: row.category,
      time: row.time_min,
      servings: row.servings,
      tags: tags.all(row.id).map(entry => entry.tag),
      ingredients: indexIngredients(row.title, lines),
      image: row.image_local || row.image_source || null,
      imageSource: row.image_source,
      source: row.source_url,
      favorite: false,
      timeSource: row.time_source,
      itemCount: row.kind === 'collection' ? row.body_md.split('\n').filter(line => /^\s*-\s+/.test(line)).length : null,
    };
  });
  writeFileSync(path.join(target, 'index.json'), JSON.stringify(index));
  console.log(`Exported ${index.length} catalogue entries without household or activity records.`);
} finally {
  db.close();
}
