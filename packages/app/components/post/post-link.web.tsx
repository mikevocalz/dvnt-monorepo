import { parsePostLink } from "@dvnt/app/lib/posts/post-link";
import { color } from "@dvnt/app/lib/theme/tokens";

export function PostLink({ value }: { value?: string }) {
  const link = parsePostLink(value);
  if (!link.valid || !link.href) return null;
  return (
    <a href={link.href} target="_blank" rel="noopener noreferrer ugc"
       className="inline-flex min-h-11 max-w-full items-center rounded-sm py-2 text-sm font-semibold underline underline-offset-2 focus-visible:outline-2"
       style={{ color: color.cyan, outlineColor: color.cyan }}
       aria-label={`${link.href} (opens in a new tab)`}>
      <span className="min-w-0 [overflow-wrap:anywhere]">{link.href}</span>
    </a>
  );
}
