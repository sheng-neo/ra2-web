/** The medication buttons of setup: the app's US list, in its order, with "Other / custom" last. */
import { brandOptionLabel, brandOptions } from '../../app/src/core/catalog';

export const BRAND_LABELS = brandOptions('US').map((o) => brandOptionLabel(o, 'US', 'en'));
