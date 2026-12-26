import type { TitleLinkAdapter } from '../types.js';
import { audiobookshelfTitleLinkAdapter } from './audiobookshelf.js';
import { calibreWebTitleLinkAdapter } from './calibreWeb.js';
import { embyTitleLinkAdapter, jellyfinTitleLinkAdapter } from './jellyfin.js';
import { kavitaTitleLinkAdapter } from './kavita.js';
import { komgaTitleLinkAdapter } from './komga.js';
import { navidromeTitleLinkAdapter } from './navidrome.js';
import { ombiTitleLinkAdapter } from './ombi.js';
import { seerrTitleLinkAdapter } from './seerr.js';

export {
  audiobookshelfTitleLinkAdapter,
  calibreWebTitleLinkAdapter,
  embyTitleLinkAdapter,
  jellyfinTitleLinkAdapter,
  kavitaTitleLinkAdapter,
  komgaTitleLinkAdapter,
  navidromeTitleLinkAdapter,
  ombiTitleLinkAdapter,
  seerrTitleLinkAdapter,
};

export const BUILTIN_TITLE_LINK_ADAPTERS: readonly TitleLinkAdapter[] = [
  jellyfinTitleLinkAdapter,
  embyTitleLinkAdapter,
  audiobookshelfTitleLinkAdapter,
  calibreWebTitleLinkAdapter,
  komgaTitleLinkAdapter,
  kavitaTitleLinkAdapter,
  navidromeTitleLinkAdapter,
  seerrTitleLinkAdapter,
  ombiTitleLinkAdapter,
];
