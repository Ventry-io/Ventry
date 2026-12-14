"use client";

import { useEffect, useId, useState, type ReactNode } from "react";
import { Box, Tab, Tabs, Typography } from "@mui/material";
import type { PageBlock } from "@/types/schemas/event/page";
import PageBlocks, { type BlockSlots, type SiteContext } from "./site/PageBlocks";

/** Home page content: designed blocks in "Overview", with Schedule and Community as fixed tabs. */
export default function EventPageContent({ blocks, ctx, slots, schedule, community }: {
  blocks: PageBlock[]; ctx: SiteContext; slots: BlockSlots; schedule?: ReactNode; community?: ReactNode;
}) {
  const [tab, setTab] = useState(0);
  // Object, not string: the same hash clicked twice must still re-run the scroll effect.
  const [target, setTarget] = useState<{ id: string } | null>(null);
  const uid = useId();

  // Deep links like #post-… (notifications) live in the Community tab, which is display:none until opened.
  useEffect(() => {
    const openTarget = () => {
      const id = decodeURIComponent(window.location.hash.slice(1));
      if (!id.startsWith("post-")) return;
      setTab(2);
      setTarget({ id });
    };
    openTarget();
    window.addEventListener("hashchange", openTarget);
    return () => window.removeEventListener("hashchange", openTarget);
  }, []);

  useEffect(() => {
    if (tab !== 2 || !target) return;
    // Deleted comment: fall back to its post. Not rendered yet: CommentList/CommunityPostCard scroll once loaded.
    const el = document.getElementById(target.id) ?? document.getElementById(target.id.split("-comment-")[0]);
    el?.scrollIntoView({ block: "center" });
  }, [tab, target]);

  return <Box>
    <Tabs value={tab} onChange={(_, value: number) => setTab(value)} aria-label="Event content" variant="scrollable" scrollButtons="auto">
      {["Overview", "Schedule", "Community"].map((label, index) => <Tab key={label} label={label} id={`${uid}-tab-${index}`} aria-controls={`${uid}-panel-${index}`} />)}
    </Tabs>
    <Box role="tabpanel" id={`${uid}-panel-0`} aria-labelledby={`${uid}-tab-0`} hidden={tab !== 0} tabIndex={0} sx={{ pt: 3 }}>
      <PageBlocks blocks={blocks} ctx={ctx} slots={slots} />
    </Box>
    <Box role="tabpanel" id={`${uid}-panel-1`} aria-labelledby={`${uid}-tab-1`} hidden={tab !== 1} tabIndex={0} sx={{ pt: 3 }}>{schedule || <Typography>No schedule published yet.</Typography>}</Box>
    <Box role="tabpanel" id={`${uid}-panel-2`} aria-labelledby={`${uid}-tab-2`} hidden={tab !== 2} tabIndex={0} sx={{ pt: 3 }}>{community || <Typography>The community is not enabled for this event.</Typography>}</Box>
  </Box>;
}
