import { centsToEuros } from "@/lib/money";

type TicketProduct = { type?: string; priceCents?: number | null };

export function ticketPriceLabel(products: TicketProduct[], locale = "de"): string | null {
  const tickets = products.filter(product => product.type === "TICKET");
  if (!tickets.length || tickets.some(ticket => typeof ticket.priceCents !== "number" || !Number.isFinite(ticket.priceCents) || ticket.priceCents < 0)) return null;
  const prices = tickets.map(ticket => centsToEuros(ticket.priceCents as number));
  if (prices.every(price => price === 0)) return locale.startsWith("de") ? "Das Event ist free" : "This event is free";
  const format = new Intl.NumberFormat(locale, { style: "currency", currency: "EUR" });
  const min = Math.min(...prices);
  const max = Math.max(...prices);
  return min === max ? format.format(min) : `${format.format(min)} – ${format.format(max)}`;
}
