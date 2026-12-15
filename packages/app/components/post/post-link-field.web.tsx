import { useId } from "react";
import { MAX_POST_LINK_LENGTH, parsePostLink } from "@dvnt/app/lib/posts/post-link";

/** The id of the error message a field with this input id renders. */
export const postLinkErrorId = (inputId: string) => `${inputId}-error`;

export function PostLinkField({
  value,
  onChange,
  checked,
  onCheck,
  disabled,
  id: inputId,
}: {
  value: string;
  onChange: (value: string) => void;
  /** True once the person has left the field; a half-typed link is not an error yet. */
  checked: boolean;
  onCheck: () => void;
  disabled?: boolean;
  /** Lets the composer focus the field and point Share at its error. */
  id?: string;
}) {
  const generatedId = useId();
  const id = inputId ?? generatedId;
  const errorId = postLinkErrorId(id);
  const validation = parsePostLink(value);
  const error = checked && !validation.valid ? validation.error : null;
  return (
    <div className="mt-4 min-w-0">
      <label className="mb-1.5 block text-sm font-semibold text-white" htmlFor={id}>
        Link <span className="font-normal text-white/60">(optional)</span>
      </label>
      <input
        id={id}
        type="url"
        inputMode="url"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onBlur={onCheck}
        disabled={disabled}
        autoComplete="url"
        autoCorrect="off"
        autoCapitalize="none"
        spellCheck={false}
        placeholder="https://example.com"
        maxLength={MAX_POST_LINK_LENGTH}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
        className="min-h-11 w-full rounded-xl border border-white/40 bg-white/6 px-3 text-[16px] text-white outline-none placeholder:text-white/40 focus:border-cyan-400 aria-invalid:border-red-400/70 disabled:opacity-45"
      />
      {error ? <p id={errorId} role="alert" className="mt-1 text-xs text-red-400">{error}</p> : null}
    </div>
  );
}
