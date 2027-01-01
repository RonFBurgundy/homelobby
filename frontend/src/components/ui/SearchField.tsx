import { useId } from 'react';
import { Search, X } from 'lucide-react';

export interface SearchFieldProps {
  readonly name: string;
  /** Accessible name of the input. */
  readonly label: string;
  readonly placeholder: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
}

/** The tool row's full-width search bar, looking like Discover's. */
export function SearchField({ name, label, placeholder, value, onChange }: SearchFieldProps): JSX.Element {
  const inputId = useId();
  return (
    <div className="relative min-w-0 flex-1">
      <label htmlFor={inputId} className="sr-only">
        {label}
      </label>
      <Search
        className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted"
        aria-hidden="true"
      />
      <input
        id={inputId}
        name={name}
        type="search"
        aria-label={label}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        className="h-8 w-full rounded-ctl border border-line bg-obsidian pl-8 pr-8 text-xs text-ink placeholder:text-ink-muted focus:border-amber focus:outline-none"
      />
      {value.length > 0 && (
        <button
          type="button"
          onClick={() => onChange('')}
          aria-label="Clear search"
          className="absolute right-2 top-1/2 -translate-y-1/2 text-ink-muted hover:text-ink"
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}
