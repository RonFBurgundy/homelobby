import { FeedRowFrame } from '../ui';
import { EntityLogoCard } from '../media';
import type { BrowseEntity } from './types';

export interface BrowseEntityRowProps {
  readonly rowKey: string;
  readonly title: string;
  readonly entities: ReadonlyArray<BrowseEntity>;
  readonly isFocused: boolean;
  readonly registerRowRef: (key: string, el: HTMLElement | null) => void;
  readonly onOpenEntity: (entity: BrowseEntity) => void;
}

/** Discover rail of wide logo cards for one browse source. */
export function BrowseEntityRow({
  rowKey,
  title,
  entities,
  isFocused,
  registerRowRef,
  onOpenEntity,
}: BrowseEntityRowProps): JSX.Element {
  return (
    <FeedRowFrame
      key={rowKey}
      rowKey={rowKey}
      title={title}
      isFocused={isFocused}
      registerRowRef={registerRowRef}
      cardDensity="wide"
      fullWidth
    >
      {entities.map((entity) => (
        <EntityLogoCard
          key={entity.id}
          name={entity.name}
          logoUrl={entity.logoUrl}
          onOpen={() => onOpenEntity(entity)}
        />
      ))}
    </FeedRowFrame>
  );
}
