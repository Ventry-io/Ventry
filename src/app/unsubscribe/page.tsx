import { Button, Container, Paper, Typography } from "@mui/material";
import { Suspense } from "react";
import PageLoadingState from "@/components/common/PageLoadingState";
import { unsubscribeApiPath } from "@/lib/communications/unsubscribe";

type Params = Promise<{ registrationId?: string; token?: string; scope?: string }>;

/** Confirmation step: a click on a mail link (or a scanner prefetch) changes nothing until this form is sent. */
export default function UnsubscribePage({ searchParams }: { searchParams: Params }) {
  return <Suspense fallback={<PageLoadingState />}><Content searchParams={searchParams} /></Suspense>;
}

async function Content({ searchParams }: { searchParams: Params }) {
  const { registrationId = "", token = "", scope } = await searchParams;
  const community = scope === "community";
  const action = `${unsubscribeApiPath(community ? "community" : "marketing")}?${new URLSearchParams({ registrationId, token })}`;
  return (
    <Container maxWidth="sm" sx={{ py: 6 }}>
      <Paper variant="outlined" sx={{ p: { xs: 3, sm: 5 }, borderRadius: 3 }}>
        <Typography variant="h5" component="h1" gutterBottom>Unsubscribe</Typography>
        <Typography sx={{ mb: 3 }}>
          {community
            ? "Stop community notification emails for this event?"
            : "Stop optional organizer messages for this event? Essential booking emails still arrive."}
        </Typography>
        <form method="post" action={action}>
          <input type="hidden" name="confirm" value="1" />
          <Button type="submit" variant="contained">Unsubscribe</Button>
        </form>
      </Paper>
    </Container>
  );
}
