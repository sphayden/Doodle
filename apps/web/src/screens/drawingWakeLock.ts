import { useEffect } from "react";

export function useDrawingWakeLock(active: boolean) {
  useEffect(() => {
    if (!active || !navigator.wakeLock) return;
    let disposed = false;
    let requesting = false;
    let sentinel: WakeLockSentinel | undefined;
    async function acquire() {
      if (document.visibilityState !== "visible" || requesting || (sentinel && !sentinel.released)) return;
      requesting = true;
      try {
        const lock = await navigator.wakeLock.request("screen");
        if (disposed) await lock.release();
        else sentinel = lock;
      } catch {
        // Drawing remains available when the browser denies a wake lock.
      } finally {
        requesting = false;
      }
    }
    document.addEventListener("visibilitychange", acquire);
    void acquire();
    return () => {
      disposed = true;
      document.removeEventListener("visibilitychange", acquire);
      void sentinel?.release();
    };
  }, [active]);
}
