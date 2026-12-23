import { unsubscribeHandlers } from "@/lib/communications/unsubscribe";

export const { GET, POST } = unsubscribeHandlers("marketing", { marketingOptOut: true });
