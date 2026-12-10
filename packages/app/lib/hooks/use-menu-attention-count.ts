import { useMyTickets } from "@dvnt/app/lib/hooks/use-tickets";
import { buildTicketLibrary, libraryCounts } from "@dvnt/app/lib/tickets/ticket-library";

/**
 * How many things behind the Menu button are waiting on the member: a
 * transfer to accept, or issuance that has not landed. One hook, so the
 * header trigger and the rail's Menu button cannot show different answers.
 */
export function useMenuAttentionCount(): number {
  const tickets = useMyTickets();
  return libraryCounts(buildTicketLibrary(tickets.data ?? [])).needsAttention;
}
