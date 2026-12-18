import { useState } from 'react';

export interface EntityLogoCardProps {
  readonly name: string;
  readonly logoUrl: string | null;
  readonly onOpen: () => void;
  readonly className?: string;
}

/**
 * Wide landscape tile for a browsable entity (network, studio, label, ...): the logo
 * sits centred on a dark tile; without a logo the name is shown large instead.
 * The open action is a full-cover button labelled with the entity name.
 */
export function EntityLogoCard({
  name,
  logoUrl,
  onOpen,
  className = '',
}: EntityLogoCardProps): JSX.Element {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const showLogo = logoUrl !== null && logoUrl !== '' && failedUrl !== logoUrl;

  return (
    <div
      className={`group relative flex aspect-[16/9] snap-start items-center justify-center overflow-hidden rounded-[4px] border border-line-subtle bg-card p-4 transition-colors hover:border-amber/45 hover:bg-card-hover focus-within:border-amber/45 ${className}`.trim()}
    >
      {showLogo ? (
        <img
          src={logoUrl}
          alt=""
          loading="lazy"
          decoding="async"
          onError={() => setFailedUrl(logoUrl)}
          className="max-h-full max-w-full object-contain"
        />
      ) : (
        <span className="line-clamp-2 text-center text-sm font-black uppercase leading-tight tracking-wide text-white sm:text-base">
          {name}
        </span>
      )}
      <button
        type="button"
        onClick={onOpen}
        aria-label={name}
        className="absolute inset-0 z-10 cursor-pointer focus:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-amber"
      />
    </div>
  );
}
