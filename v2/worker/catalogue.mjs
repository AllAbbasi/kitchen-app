import { ApiError } from '../server/validation.mjs';
import { sha256 } from './private-access.mjs';

// The recipe files published with the site.
export async function catalogueAsset(env, url, relativePath, missingStatus = 500) {
  const response = await env.ASSETS.fetch(new URL(relativePath, url));
  if (!response.ok) throw new ApiError(missingStatus, missingStatus === 404 ? 'دستور پیدا نشد.' : 'دستورها بارگیری نشدند.');
  return response.json();
}

export const recipeIndex = (env, url) => catalogueAsset(env, url, '/_catalogue/index.json');
export const recipeDetail = async (env, url, id) =>
  catalogueAsset(env, url, `/_catalogue/details/${await sha256(id)}.json`, 404);
