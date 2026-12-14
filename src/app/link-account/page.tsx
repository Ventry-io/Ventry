import { getCallbackPath } from "@/lib/auth/callback";
import { getSession } from "@/lib/auth/session";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/prisma/prisma";
import LinkAccountClient from "@/components/auth/LinkAccountClient";
import { Suspense } from "react";
import PageLoadingState from "@/components/common/PageLoadingState";

export default function LinkAccountPage({
  searchParams
}: {
  searchParams: Promise<{ callbackUrl?: string }>;
}) {
  return (
    <Suspense fallback={<PageLoadingState />}>
      <LinkAccountPageContent searchParams={searchParams} />
    </Suspense>
  );
}

async function LinkAccountPageContent({
  searchParams,
}: {
  searchParams: Promise<{ callbackUrl?: string }>;
}) {
  const raw = (await searchParams).callbackUrl;
  // Same-origin path only: the client redirects to it with window.location.href.
  const callbackUrl = raw ? getCallbackPath(raw) : undefined;
  // Require authentication
  const session = await getSession();
  
  if (!session?.user) {
    const loginUrl = callbackUrl 
      ? `/login?callbackUrl=${encodeURIComponent(callbackUrl)}`
      : "/login?callbackUrl=/link-account";
    redirect(loginUrl);
  }

  // Get pending link requests
  const pendingLinks = await prisma.pendingAccountLink.findMany({
    where: {
      userId: session.user.id,
      expiresAt: {
        gt: new Date() // Only non-expired
      }
    },
    select: {
      id: true,
      provider: true,
      providerEmail: true,
      emailVerified: true,
      createdAt: true,
      expiresAt: true
    },
    orderBy: {
      createdAt: 'desc'
    }
  });

  // Get user's current accounts
  const userAccounts = await prisma.account.findMany({
    where: {
      userId: session.user.id
    },
    select: {
      providerId: true,  // Changed from 'provider' for better-auth
      password: true     // Check if credential account has password
    }
  });

  // Check if user has a password (in their credential account)
  const credentialAccount = userAccounts.find(a => a.providerId === 'credential');
  const hasPassword = !!credentialAccount?.password;
  const hasOAuthProviders = userAccounts.some(a => a.providerId === 'github' || a.providerId === 'google');

  return (
    <LinkAccountClient
      pendingLinks={pendingLinks}
      currentProviders={userAccounts.map(a => a.providerId)}
      hasPassword={hasPassword}
      hasOAuthProviders={hasOAuthProviders}
      callbackUrl={callbackUrl}
    />
  );
}
