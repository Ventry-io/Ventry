"use client";

import { clientEnv } from "@/env/client";
import { useEffect, useState } from 'react';
import { useColorScheme } from '@mui/material/styles';
import { 
  ConnectComponentsProvider, 
  ConnectAccountOnboarding,
  ConnectPayouts,
  ConnectAccountManagement,
  ConnectNotificationBanner,
  ConnectPayments,
  ConnectBalances
} from "@stripe/react-connect-js";
import { loadConnectAndInitialize, type StripeConnectInstance } from "@stripe/connect-js";
import { Box, Button, CircularProgress, Alert, Typography, Tabs, Tab } from '@mui/material';

interface StripeEmbeddedConnectProps {
  isConnected: boolean;
  supportEmail?: string;
}

/** Connect embedded components have no dark preset; feed them Ventry's palette from theme.tsx. */
const connectAppearance = (dark: boolean) => ({
  overlays: 'dialog' as const,
  variables: dark
    ? { colorPrimary: '#635bff', colorBackground: '#1b1a20', colorText: '#f2efe9', colorSecondaryText: '#a8a3b1', colorBorder: '#3d3946' }
    : { colorPrimary: '#635bff', colorBackground: '#ffffff', colorText: '#1d1b22', colorSecondaryText: '#625e6a', colorBorder: '#cfc9bc' },
});

export default function StripeEmbeddedConnect({ isConnected, supportEmail }: StripeEmbeddedConnectProps) {
  const [stripeConnectInstance, setStripeConnectInstance] = useState<StripeConnectInstance | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dashboardTab, setDashboardTab] = useState(0);
  const publishableKey = clientEnv.stripePublishableKey;
  const dark = useColorScheme().colorScheme === 'dark';

  useEffect(() => { stripeConnectInstance?.update({ appearance: connectAppearance(dark) }); }, [stripeConnectInstance, dark]);

  const handleStartOnboarding = async () => {
    setLoading(true);
    setError(null);

    try {
      if (!publishableKey) {
        throw new Error("Stripe publishable key is not configured for this deployment.");
      }

      const fetchClientSecret = async () => {
        const response = await fetch('/api/admin/stripe/connect', { method: 'POST' });
        if (!response.ok) {
          const { error } = await response.json();
          throw new Error(error || 'Failed to get client secret');
        }
        const { clientSecret } = await response.json();
        return clientSecret;
      };

      const instance = loadConnectAndInitialize({
        publishableKey,
        fetchClientSecret,
        appearance: connectAppearance(dark),
      });

      setStripeConnectInstance(instance);
    } catch (err) {
      console.error(err);
      setError(err instanceof Error ? err.message : 'Failed to initialize Stripe Connect. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const handleOnExit = () => {
    setStripeConnectInstance(null);
    // Reload to check status
    window.location.reload();
  };

  const payoutNotice = (
    <Alert severity="info" sx={{ mb: 2 }}>
      This is your Stripe payout account, where event revenue is deposited directly by Stripe.
      It is separate from the{" "}
      <Box component="a" href="/admin/billing" sx={{ color: 'inherit', fontWeight: 'bold' }}>
        Ventry billing page
      </Box>
      , which tracks platform fees and invoices. If the two ever disagree, please contact{" "}
      {supportEmail ? (
        <Box component="a" href={`mailto:${supportEmail}`} sx={{ color: 'inherit', fontWeight: 'bold' }}>
          {supportEmail}
        </Box>
      ) : (
        "support"
      )}.
    </Alert>
  );

  if (stripeConnectInstance) {
    return (
      <ConnectComponentsProvider connectInstance={stripeConnectInstance}>
        {isConnected ? (
          <Box>
            {payoutNotice}
            <ConnectNotificationBanner />

            <Tabs
              value={dashboardTab} 
              onChange={(_, v) => setDashboardTab(v)} 
              sx={{ borderBottom: 1, borderColor: 'divider', mb: 3, mt: 2 }}
            >
              <Tab label="Overview" />
              <Tab label="Transactions" />
              <Tab label="Payouts" />
              <Tab label="Account Settings" />
            </Tabs>

            {dashboardTab === 0 && (
              <Box>
                <Typography variant="h6" gutterBottom>Balance Summary</Typography>
                <ConnectBalances />
              </Box>
            )}

            {dashboardTab === 1 && (
              <Box>
                <Typography variant="h6" gutterBottom>Payments & Transactions</Typography>
                <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
                  View all incoming payments, fees, and manage refunds.
                </Typography>
                <ConnectPayments />
              </Box>
            )}

            {dashboardTab === 2 && (
              <Box>
                <Typography variant="h6" gutterBottom>Payout History</Typography>
                <ConnectPayouts />
              </Box>
            )}

            {dashboardTab === 3 && (
              <Box>
                <Typography variant="h6" gutterBottom>Account Management</Typography>
                <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
                  Update your business details and payout methods.
                </Typography>
                <ConnectAccountManagement />
              </Box>
            )}
          </Box>
        ) : (
          <ConnectAccountOnboarding onExit={handleOnExit} />
        )}
      </ConnectComponentsProvider>
    );
  }

  return (
    <Box>
      {payoutNotice}

      {isConnected ? (
        <Alert severity="success" sx={{ mb: 2 }}>
          <Typography variant="body1" fontWeight="bold">
            Stripe Connected
          </Typography>
          Your account is active. Click below to manage payouts and settings.
        </Alert>
      ) : (
        <Typography variant="body1" gutterBottom>
          Accept payments for your events by connecting a Stripe account.
        </Typography>
      )}
      
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
      
      <Button
        variant="contained"
        onClick={() => void handleStartOnboarding()}
        disabled={loading}
        startIcon={loading ? <CircularProgress size={20} color="inherit" /> : null}
        sx={{ bgcolor: '#635bff', '&:hover': { bgcolor: '#4b45c6' } }}
      >
        {loading ? 'Loading...' : (isConnected ? 'Manage Payout Settings' : 'Setup Payouts')}
      </Button>
    </Box>
  );
}
