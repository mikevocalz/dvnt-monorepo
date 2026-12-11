import { useId } from "react";
import { MAX_POST_LINK_LENGTH, parsePostLink } from "@dvnt/app/lib/posts/post-link";

export function PostLinkField({ value, onChange, disabled }: { value: string; onChange: (value: string) => void; disabled?: boolean }) {
  const id = useId();
  const validation = parsePostLink(value);
  return (
    <div className="mt-4 min-w-0">
      <label className="mb-1.5 block text-sm font-semibold text-white" htmlFor={id}>
        Link <span className="font-normal text-white/55">(optional)</span>
      </label>
      <input
        id={id}
        type="url"
        inputMode="url"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        disabled={disabled}
        autoCorrect="off"
        autoCapitalize="none"
        spellCheck={false}
        placeholder="https://example.com"
        maxLength={MAX_POST_LINK_LENGTH}
        aria-invalid={!validation.valid}
        aria-describedby={!validation.valid ? `${id}-error` : undefined}
        className="min-h-11 w-full rounded-xl border border-white/15 bg-white/6 px-3 text-[16px] text-white outline-none placeholder:text-white/40 focus:border-cyan-500/60"
      />
      {!validation.valid ? <p id={`${id}-error`} className="mt-1 text-xs text-red-400">{validation.error}</p> : null}
    </div>
  );
}
