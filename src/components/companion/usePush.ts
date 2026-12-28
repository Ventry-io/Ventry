import { useEffect, useState } from "react";
import { disablePush, enablePush, type PushState, readPush } from "@/lib/companion/device";

/** Push messages of this browser. `state` is undefined until the server has answered. */
export function usePush() {
  const [push, setPush] = useState<{ state: PushState; publicKey: string | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    readPush().then(result => { if (active) setPush(result); }, () => { if (active) setError("Could not load the push settings. Check your connection."); });
    return () => { active = false; };
  }, []);

  const change = async (work: () => Promise<PushState>) => {
    setBusy(true);
    setError(null);
    try {
      const state = await work();
      setPush(current => current && { ...current, state });
    } catch {
      setError("Could not change push messages. Try again.");
    } finally {
      setBusy(false);
    }
  };
  const publicKey = push?.publicKey;
  return {
    state: push?.state, busy, error,
    /** Undefined while this browser or the site cannot turn it on. */
    enable: publicKey ? () => change(() => enablePush(publicKey)) : undefined,
    disable: () => change(disablePush),
  };
}
