import { productPicture } from '../catalogue/pictures.mjs';
import { settings } from './language';
import { useChosenPicture } from './pictures';
import './picture.css';

/** Decorative: the product name is always next to it. Can be switched off in settings. */
export function Picture({ name, section }: { name: string; section?: string | null }) {
  const chosen = useChosenPicture(settings.pictures ? name : '');
  if (!settings.pictures) return null;
  return <span className="product-picture" aria-hidden="true">{chosen || productPicture(name, section)}</span>;
}
