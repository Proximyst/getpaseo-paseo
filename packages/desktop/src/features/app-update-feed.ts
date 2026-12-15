import type { AppReleaseChannel } from "./app-update-rollout.js";

/** Select the manifest channel without overriding the packaged app-update.yml provider. */
export function configureAppUpdateFeed(
  updater: {
    allowPrerelease: boolean;
    channel: string | null;
    allowDowngrade: boolean;
  },
  releaseChannel: AppReleaseChannel,
): void {
  const beta = releaseChannel === "beta";
  updater.allowPrerelease = beta;
  // Setting the channel enables downgrades inside electron-updater.
  updater.channel = beta ? "beta" : "latest";
  updater.allowDowngrade = false;
}
