import { useEffect } from "react";

export const speak = (text: string) => {
  if (!("speechSynthesis" in window)) return;
  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = "en";
  window.speechSynthesis.speak(utterance);
};

/** iOS sends sensor events only after this call, which must come directly from a tap. */
export const requestSensor = (name: "DeviceOrientationEvent" | "DeviceMotionEvent") => {
  const api = globalThis[name] as unknown as { requestPermission?: () => Promise<string> } | undefined;
  api?.requestPermission?.().catch(() => { /* Navigation also works without the sensor. */ });
};

/** Waits a few seconds for an exact position, then reports the best one. Returns a function that cancels. */
export function findPosition(onFound: (fix: { lat: number; lng: number; accuracy: number }) => void, onFail: (message: string) => void) {
  if (!navigator.geolocation) {
    const timer = setTimeout(() => onFail("This browser cannot share your position."));
    return () => clearTimeout(timer);
  }
  let best: GeolocationCoordinates | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let ended = false;
  const stop = () => {
    ended = true;
    clearTimeout(timer);
    navigator.geolocation.clearWatch(watch);
  };
  const finish = () => {
    stop();
    if (best) onFound({ lat: best.latitude, lng: best.longitude, accuracy: best.accuracy });
    else onFail("Your position is not available right now.");
  };
  const watch = navigator.geolocation.watchPosition(({ coords }) => {
    if (ended) return;
    if (!best || coords.accuracy < best.accuracy) best = coords;
    if (best.accuracy <= 10) finish();
    // Starts with the first position, because the visitor may take a while to allow it.
    else timer ??= setTimeout(finish, 5_000);
  }, failure => {
    if (ended || (best && failure.code !== failure.PERMISSION_DENIED)) return;
    stop();
    onFail(failure.code === failure.PERMISSION_DENIED ? "Location access is blocked." : "Your position is not available right now.");
  }, { enableHighAccuracy: true, maximumAge: 5_000, timeout: 15_000 });
  return stop;
}

/** Keeps the screen on while walking. The browser drops the lock whenever the tab is hidden. */
export function useWakeLock(active: boolean) {
  useEffect(() => {
    if (!active || !("wakeLock" in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let ended = false;
    const acquire = async () => {
      if (document.visibilityState !== "visible") return;
      const acquired = await navigator.wakeLock.request("screen").catch(() => null);
      if (ended) void acquired?.release();
      else lock = acquired;
    };
    void acquire();
    document.addEventListener("visibilitychange", acquire);
    return () => {
      ended = true;
      document.removeEventListener("visibilitychange", acquire);
      void lock?.release();
    };
  }, [active]);
}
