import { BookOpen, BookOpenText } from 'lucide-react';
import { AudiobookIcon } from '../AudiobookIcon';
import { AudiobookFormatSection } from './AudiobookFormatSection';
import { ComicFormatSection } from './ComicFormatSection';
import { EbookFormatSection } from './EbookFormatSection';
import { registerLibraryFormatSection } from './registry';

registerLibraryFormatSection({
  format: 'ebook',
  label: 'Ebook',
  icon: BookOpen,
  render: (entry, ctx) =>
    entry.format === 'ebook' ? <EbookFormatSection book={entry.item} ctx={ctx} /> : null,
});

registerLibraryFormatSection({
  format: 'audiobook',
  label: 'Audiobook',
  icon: AudiobookIcon,
  render: (entry, ctx) =>
    entry.format === 'audiobook' ? <AudiobookFormatSection item={entry.item} ctx={ctx} /> : null,
});

registerLibraryFormatSection({
  format: 'comic',
  label: 'Comic',
  icon: BookOpenText,
  render: (entry, ctx) =>
    entry.format === 'comic' ? <ComicFormatSection item={entry.item} ctx={ctx} /> : null,
});
