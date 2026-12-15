import { useCallback, useEffect, useEffectEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { listenToDesktopEvent, type DesktopEventUnlisten } from "@/desktop/electron/events";
import { invokeDesktopCommand } from "@/desktop/electron/invoke";
import { useDesktopIpcErrorReporter } from "@/desktop/hooks/desktop-ipc-error";
import { getIsElectron } from "@/constants/platform";
import { useAppSettings } from "@/hooks/use-settings";

export function useSidebarOmpStatsEnabled(): boolean {
  const { settings } = useAppSettings();
  return getIsElectron() && settings.sidebarOmpStats;
}

interface OmpStatsChange {
  active: boolean;
  error?: string;
}

export function useOmpStats(enabled: boolean) {
  const { t } = useTranslation();
  const [active, setActive] = useState(false);
  const reportError = useDesktopIpcErrorReporter();
  const message = t("sidebar.actions.ompStatsFailed");
  const reportStatusError = useEffectEvent((error: unknown) => {
    reportError({ logLabel: "[OMP stats] Status error:", message, error });
  });

  useEffect(() => {
    if (!enabled) return;

    let disposed = false;
    let receivedChange = false;
    let unlisten: DesktopEventUnlisten | undefined;

    async function subscribe() {
      const unsubscribe = await listenToDesktopEvent<OmpStatsChange>(
        "omp-stats-changed",
        ({ active: nextActive, error }) => {
          if (disposed) return;
          receivedChange = true;
          setActive(nextActive);
          if (error !== undefined) reportStatusError(error);
        },
      );
      if (disposed) {
        unsubscribe();
        return;
      }
      unlisten = unsubscribe;

      // A broadcast received during the initial read supersedes its snapshot.
      const initialActive = await invokeDesktopCommand<boolean>("desktop_omp_stats_get");
      if (!disposed && !receivedChange) setActive(initialActive);
    }

    void subscribe().catch((error: unknown) => {
      if (!disposed) reportStatusError(error);
    });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [enabled]);

  const toggle = useCallback(() => {
    void invokeDesktopCommand<void>("desktop_omp_stats_toggle").catch((error: unknown) => {
      reportError({ logLabel: "[OMP stats] Toggle failed:", message, error });
    });
  }, [message, reportError]);

  const label = active ? t("sidebar.actions.stopOmpStats") : t("sidebar.actions.ompStats");
  return { active, label, toggle };
}
