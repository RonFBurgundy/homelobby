import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { GenreRows, type GenreRowItem } from '../views/GenreRows';

interface TestBookItem extends GenreRowItem {
  readonly id: string;
  readonly title: string;
}

const SAMPLE_ITEMS: readonly TestBookItem[] = [
  { id: '1', title: 'Dune', genreTags: ['Sci-Fi', 'Classic'] },
  { id: '2', title: 'Neuromancer', genreTags: ['Sci-Fi', 'Cyberpunk'] },
  { id: '3', title: 'Foundation', genreTags: ['Sci-Fi', 'Classic'] },
  { id: '4', title: 'Snow Crash', genreTags: ['Cyberpunk'] },
  { id: '5', title: 'The Hobbit', genreTags: ['Fantasy'] },
  { id: '6', title: 'Mistborn', genreTags: ['Fantasy'] },
  { id: '7', title: 'Standalone Mystery', genreTags: ['Mystery'] },
  { id: '8', title: 'Empty Tags', genreTags: ['   ', ''] },
];

describe('GenreRows', () => {
  it('groups items into rails by genre and renders each genre as a rail title', () => {
    const html = renderToStaticMarkup(
      <GenreRows
        items={SAMPLE_ITEMS}
        seed="test-seed"
        renderItem={(item) => (
          <div key={item.id} data-item-id={item.id}>
            {item.title}
          </div>
        )}
      />,
    );

    expect(html).toContain('aria-label="Sci-Fi"');
    expect(html).toContain('aria-label="Classic"');
    expect(html).toContain('aria-label="Cyberpunk"');
    expect(html).toContain('aria-label="Fantasy"');
  });

  it('skips genres under minItemsPerGenre', () => {
    const html = renderToStaticMarkup(
      <GenreRows
        items={SAMPLE_ITEMS}
        minItemsPerGenre={2}
        seed="test-seed"
        renderItem={(item) => (
          <div key={item.id} data-item-id={item.id}>
            {item.title}
          </div>
        )}
      />,
    );

    expect(html).not.toContain('aria-label="Mystery"');
    expect(html).not.toContain('Standalone Mystery');
  });

  it('caps the number of rails at maxGenres', () => {
    const html = renderToStaticMarkup(
      <GenreRows
        items={SAMPLE_ITEMS}
        maxGenres={2}
        minItemsPerGenre={2}
        seed="cap-seed"
        renderItem={(item) => (
          <div key={item.id} data-item-id={item.id}>
            {item.title}
          </div>
        )}
      />,
    );

    const sectionMatches = html.match(/<section\b/g) ?? [];
    expect(sectionMatches).toHaveLength(2);
  });

  it('renders the empty state when nothing qualifies', () => {
    const html = renderToStaticMarkup(
      <GenreRows
        items={[{ id: '1', title: 'Solo', genreTags: ['Unique'] }]}
        minItemsPerGenre={2}
        emptyText="No qualifying genres found."
        renderItem={(item) => <div key={item.id}>{item.title}</div>}
      />,
    );

    expect(html).toContain('No qualifying genres found.');
    expect(html).not.toContain('<section');
  });

  it('calls renderItem for every item in every shown rail', () => {
    const renderedIds: string[] = [];
    const html = renderToStaticMarkup(
      <GenreRows
        items={[
          { id: 'a1', title: 'Alpha', genreTags: ['History'] },
          { id: 'a2', title: 'Beta', genreTags: ['History'] },
          { id: 'b1', title: 'Gamma', genreTags: ['Biography'] },
          { id: 'b2', title: 'Delta', genreTags: ['Biography'] },
          { id: 'b3', title: 'Epsilon', genreTags: ['Biography'] },
        ]}
        minItemsPerGenre={2}
        maxGenres={6}
        seed="count-seed"
        renderItem={(item) => {
          renderedIds.push(item.id);
          return (
            <div key={item.id} data-card="genre-item">
              {item.title}
            </div>
          );
        }}
      />,
    );

    const cardMatches = html.match(/data-card="genre-item"/g) ?? [];
    expect(cardMatches).toHaveLength(5);
    expect(renderedIds).toHaveLength(5);
  });
});
