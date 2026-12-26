export {
  createTitleLinkRegistry,
  createDefaultTitleLinkRegistry,
} from './registry.js';
export {
  BUILTIN_TITLE_LINK_ADAPTERS,
  audiobookshelfTitleLinkAdapter,
  calibreWebTitleLinkAdapter,
  embyTitleLinkAdapter,
  jellyfinTitleLinkAdapter,
  kavitaTitleLinkAdapter,
  komgaTitleLinkAdapter,
  navidromeTitleLinkAdapter,
  ombiTitleLinkAdapter,
  seerrTitleLinkAdapter,
} from './adapters/index.js';
export type {
  ResolveTitleLinksOptions,
  TitleLinkAdapter,
  TitleLinkRegistry,
  TitleLinkResult,
} from './types.js';
