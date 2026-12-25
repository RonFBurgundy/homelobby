import {
  Children,
  cloneElement,
  forwardRef,
  isValidElement,
  useId,
  type InputHTMLAttributes,
  type ReactElement,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react';

export type FieldSize = 'md' | 'lg';

const CONTROL_BASE =
  'w-full rounded-ctl border bg-surface px-3 text-xs text-ink placeholder:text-ink-muted focus:outline-none focus-visible:ring-1 focus-visible:ring-amber disabled:cursor-not-allowed disabled:opacity-50';
const BORDER_OK = 'border-line focus:border-amber';
const BORDER_INVALID = 'border-status-error focus:border-status-error';
const SIZE_CLASS: Readonly<Record<FieldSize, string>> = { md: 'h-10', lg: 'h-11' };

/** Canonical class for a text-like control. Height comes from `size`; multi-line controls omit it. */
export function fieldInputClass(
  options: { readonly size?: FieldSize; readonly invalid?: boolean; readonly multiline?: boolean } = {},
): string {
  const { size = 'md', invalid = false, multiline = false } = options;
  return [
    CONTROL_BASE,
    invalid ? BORDER_INVALID : BORDER_OK,
    multiline ? 'py-2' : SIZE_CLASS[size],
  ].join(' ');
}

/** Canonical label class (also used for legends and caption spans). */
export const fieldLabelClass =
  'mb-1 block text-micro font-semibold uppercase tracking-wider text-ink-secondary';

function join(base: string, extra: string | undefined): string {
  return extra ? `${base} ${extra}` : base;
}

export interface TextInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'size'> {
  readonly size?: FieldSize;
  readonly invalid?: boolean;
}

export const TextInput = forwardRef<HTMLInputElement, TextInputProps>(function TextInput(
  { size = 'md', invalid = false, className, ...rest },
  ref,
) {
  return (
    <input
      ref={ref}
      aria-invalid={invalid || undefined}
      {...rest}
      className={join(fieldInputClass({ size, invalid }), className)}
    />
  );
});

export interface SelectProps extends Omit<SelectHTMLAttributes<HTMLSelectElement>, 'size'> {
  readonly size?: FieldSize;
  readonly invalid?: boolean;
}

export const Select = forwardRef<HTMLSelectElement, SelectProps>(function Select(
  { size = 'md', invalid = false, className, ...rest },
  ref,
) {
  return (
    <select
      ref={ref}
      aria-invalid={invalid || undefined}
      {...rest}
      className={join(fieldInputClass({ size, invalid }), className)}
    />
  );
});

export interface TextAreaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  readonly invalid?: boolean;
}

export const TextArea = forwardRef<HTMLTextAreaElement, TextAreaProps>(function TextArea(
  { invalid = false, className, ...rest },
  ref,
) {
  return (
    <textarea
      ref={ref}
      aria-invalid={invalid || undefined}
      {...rest}
      className={join(fieldInputClass({ invalid, multiline: true }), className)}
    />
  );
});

export interface FieldProps {
  readonly label: ReactNode;
  readonly hint?: ReactNode;
  readonly error?: ReactNode;
  /** Id of the control. Generated when omitted; the single child control receives it. */
  readonly htmlFor?: string;
  readonly children: ReactNode;
}

interface ControlProps {
  readonly id?: string;
  readonly invalid?: boolean;
  readonly 'aria-describedby'?: string;
}

/** Label, control and hint/error with the id and aria-describedby wiring done once. */
export function Field({ label, hint, error, htmlFor, children }: FieldProps): JSX.Element {
  const generatedId = useId();
  const controlId = htmlFor ?? generatedId;
  const hintId = `${controlId}-hint`;
  const errorId = `${controlId}-error`;
  const describedBy = [hint ? hintId : null, error ? errorId : null].filter(Boolean).join(' ');

  const control = Children.map(children, (child) => {
    if (!isValidElement(child)) {
      return child;
    }
    const element = child as ReactElement<ControlProps>;
    return cloneElement(element, {
      id: element.props.id ?? controlId,
      ...(error ? { invalid: true } : {}),
      ...(describedBy ? { 'aria-describedby': describedBy } : {}),
    });
  });

  return (
    <div>
      <label htmlFor={controlId} className={fieldLabelClass}>
        {label}
      </label>
      {control}
      {hint ? (
        <p id={hintId} className="mt-1 text-micro text-ink-muted">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={errorId} role="alert" className="mt-1 text-micro text-status-error">
          {error}
        </p>
      ) : null}
    </div>
  );
}
