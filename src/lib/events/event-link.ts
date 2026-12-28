/** Event id of an app link such as /events/12/room or /companion#/12/schedule. */
export const eventIdFromLink = (link?: string | null) => {
  const match = /^\/(?:events|companion#)\/(\d+)/.exec(link ?? "");
  return match ? Number(match[1]) : null;
};
