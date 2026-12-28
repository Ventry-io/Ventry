# Convention companion

`/companion` is an installable page for attendees with their ticket, saved sessions, program, venue map, community and
notifications. It uses the normal sign-in of the deployment. Accounts of different deployments are never connected.

## How it is built

| Part | Place |
|---|---|
| Page and screens | `src/app/companion`, `src/components/companion` |
| API, version 1 | `src/app/api/companion/v1`, types in `src/lib/companion/contract.ts` |
| Data on the device | `src/lib/companion/store.ts` (IndexedDB `ventry-companion`) |
| Service worker | `public/sw.js` |
| Change alerts and reminders | `src/lib/companion/watch.ts`, lane `companion` of the communications scheduler |
| Push messages | `src/lib/push` |

The page is the same for everybody, and the screen is in the hash (`/companion#/<eventId>/<screen>`).
Without an event id (`/companion#/<screen>`), it shows the current event, or an empty screen with the same navigation. The service worker
stores this page, its files under `/_next/static/` and `offline.html`. It never stores API answers.
If a change breaks an old client, add `/api/companion/v2`, because installed pages can be older than the server.

The installed app shows the navigation of the companion on every page of the site after the sign-in
(`src/components/companion/SiteNavigation.tsx`). In a browser tab, only `/companion` has it.

## What stays on the device

- The events, ticket, saved sessions and map of one account. The ticket QR code is part of it, because the check-in needs it offline.
- No session token, no email address and no names of other attendees.
- An event is deleted two days after it ends, or 30 days after its last refresh (`src/lib/companion/retention.ts`).
- Everything is deleted on sign-out, when the session has ended and when another account signs in.

The deletion runs in the browser the next time a page of the site opens online. After a remote sign-out, a closed or
offline companion keeps its copy until then. The check-in on the server still decides whether a ticket is valid.

Only saving and removing sessions works offline. The device sends these changes later. Payments, registration changes and
community posts need a connection.

## Install hint

Phones show a small bar to signed-in visitors on the home page, the event pages, the profile, the tickets page and the
companion home. An upcoming event is not needed (`src/components/companion/SiteInstallHint.tsx`). It leads to
`/companion/install`, which presents the companion. The page has an "Install" button as soon as the browser offers the
installation. In browsers that never offer it, the page names the menu entry.

"Not now" on the bar hides it for 14 days. "Don't show again" on the page hides it for good. A finished
installation hides it until the browser offers the installation again, which happens after the app was removed.
This choice is only in the `localStorage` of the browser (`ventry-companion-install-hint`), never on the server.

## Push messages

Set `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` and optionally `VAPID_SUBJECT`. Create the keys once:

```bash
npx web-push generate-vapid-keys
```

To send test messages on a developer machine, see `docs/debug-api.md`.

Without keys, everything else works, and attendees get updates by email and in the app.

- The companion home asks for push messages in a dialog (`src/components/companion/Onboarding.tsx`) until the visitor
  decides. The ticket never shows it. "Not now" and turning push off are remembered in the `localStorage` of the browser
  (`ventry-companion-push-declined`). After a sign-out and a new sign-in, it asks again if push was on.
- "Notifications and settings" has the same choice, also without an event (`/companion#/notifications`). It covers all
  events of the account. Single events can be muted.
- The browser asks for permission only after a click on "Turn on" or "Turn on push messages".
- A subscription belongs to the session in which it was created. Sign-out, a revoked session or an expired one ends it.
- The server deletes a subscription when the push service answers 404 or 410.
- `src/lib/push/endpoint.ts` lists the allowed push services. The server never sends to another host.
- Browsers and systems can delay or drop push messages. On an iPhone or iPad, push works only in the installed companion.

The scheduler tells attendees about a new time, a new place or the removal of a saved session. It reminds them 15 minutes
before a saved session and 24 hours before a payment deadline. Session times have no time zone, so session reminders use
the time zone of the device with push messages. Without such a device there is no session reminder.

Only sessions with an `id` can be saved. The schedule editor sets it for new sessions and when an organizer edits
a session in its dialog.

## Check on real devices before a release

1. Android Chrome: install, open once online, turn on airplane mode, open again, show the ticket.
2. iOS Safari: "Add to Home Screen", sign in inside the installed companion, then the same offline check.
3. Turn on push messages, change the room of a saved session, wait for the scheduler.
4. Sign out and check that the companion shows no ticket, also offline.
