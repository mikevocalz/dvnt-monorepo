import { parsePostLink } from "@dvnt/app/lib/posts/post-link";

export function PostLink({ value }: { value?: string }) {
  const link = parsePostLink(value);
  if (!link.valid || !link.href) return null;
  return (
    <a href={link.href} target="_blank" rel="noopener noreferrer ugc"
       className="inline-flex min-h-11 max-w-full items-center rounded-sm py-2 text-sm font-semibold text-[#3FDCFF] underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-[#3FDCFF]"
       aria-label={`${link.href} (opens in a new tab)`}>
      <span className="min-w-0 [overflow-wrap:anywhere]">{link.href}</span>
    </a>
  );
}
