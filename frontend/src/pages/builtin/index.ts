import type { PageDef } from '../types';
import { accountPage } from './account';
import { audiobooksPage } from './audiobooks';
import { booksPage } from './books';
import { comicsPage } from './comics';
import { discoverPage } from './discover';
import { guidesPage } from './guides';
import { issuesPage } from './issues';
import { musicPage } from './music';
import { musicLibraryPage } from './musicLibrary';
import { podcastsPage } from './podcasts';
import { requestsPage } from './requests';
import { servicesPage } from './services';
import { settingsPage } from './settings';
import { statsPage } from './stats';
import { statusPage } from './status';
import { upgradesPage } from './upgrades';
import './saved';
import './watchlist';

export { parseGuideFromSearch } from './guides';

/** The pages every install ships with, in menu order. */
export const BUILTIN_PAGES: ReadonlyArray<PageDef> = [
  discoverPage,
  musicPage,
  musicLibraryPage,
  booksPage,
  audiobooksPage,
  podcastsPage,
  comicsPage,
  requestsPage,
  issuesPage,
  servicesPage,
  statusPage,
  statsPage,
  upgradesPage,
  guidesPage,
  settingsPage,
  accountPage,
];
