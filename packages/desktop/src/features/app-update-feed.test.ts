// Exercise the real electron-updater GitHub reader without network access.
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { HttpError } from "builder-util-runtime";
import { AppUpdater } from "electron-updater";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { configureAppUpdateFeed } from "./app-update-feed";
import type { AppReleaseChannel } from "./app-update-rollout";

const owner = "Proximyst";
const repo = "getpaseo-paseo";
const releasesPath = `/${owner}/${repo}/releases`;
const stableVersion = "0.21.4";
const betaVersion = "0.21.5-beta.1";
const appImage = "Paseo-x64.AppImage";

function manifest(version: string): string {
  return JSON.stringify({
    version,
    files: [{ url: appImage, sha512: "c2hh", size: 1 }],
    path: appImage,
    sha512: "c2hh",
    releaseDate: "2026-12-14T05:00:00.000Z",
  });
}

function respond(url: URL): string {
  if (url.hostname === "github.com") {
    switch (url.pathname) {
      case `${releasesPath}.atom`: {
        const entries = [betaVersion, stableVersion]
          .map(
            (version) =>
              `<entry><title>v${version}</title>` +
              `<link rel="alternate" type="text/html" href="https://github.com${releasesPath}/tag/v${version}"/>` +
              "<content>No content.</content></entry>",
          )
          .join("");
        return `<?xml version="1.0" encoding="UTF-8"?><feed xmlns="http://www.w3.org/2005/Atom">${entries}</feed>`;
      }
      case `${releasesPath}/latest`:
        return JSON.stringify({ tag_name: `v${stableVersion}` });
      case `${releasesPath}/download/v${stableVersion}/latest-linux.yml`:
        return manifest(stableVersion);
      case `${releasesPath}/download/v${betaVersion}/beta-linux.yml`:
        return manifest(betaVersion);
    }
  }
  throw new HttpError(404, `Unexpected request: ${url}`);
}

class HarnessUpdater extends AppUpdater {
  constructor(version: string, userDataPath: string) {
    super(null, {
      version,
      name: "Paseo",
      isPackaged: true,
      appUpdateConfigPath: path.join(userDataPath, "app-update.yml"),
      userDataPath,
      baseCachePath: userDataPath,
      whenReady: () => Promise.resolve(),
      relaunch: () => undefined,
      quit: () => undefined,
      onQuit: () => undefined,
    });
    this.logger = null;
    this.autoDownload = false;
    Reflect.set(this, "_testOnlyOptions", { platform: "linux" });
    Reflect.set(this, "httpExecutor", {
      request: async (options: { protocol: string; hostname: string; path: string }) =>
        respond(new URL(`${options.protocol}//${options.hostname}${options.path}`)),
    });
  }

  protected doDownloadUpdate(): Promise<string[]> {
    throw new Error("The harness never downloads.");
  }

  quitAndInstall(): void {}
}

let userDataPath = "";

beforeAll(async () => {
  vi.stubEnv("TEST_UPDATER_ARCH", "x64");
  userDataPath = await mkdtemp(path.join(os.tmpdir(), "paseo-update-feed-"));
  await writeFile(
    path.join(userDataPath, "app-update.yml"),
    JSON.stringify({ provider: "github", owner, repo }),
  );
});

afterAll(async () => {
  vi.unstubAllEnvs();
  await rm(userDataPath, { recursive: true, force: true });
});

function check(updater: HarnessUpdater, channel: AppReleaseChannel) {
  configureAppUpdateFeed(updater, channel);
  return updater.checkForUpdates();
}

describe("Linux desktop release feed", () => {
  it("uses the packaged GitHub provider and switches from Stable to the Beta manifest", async () => {
    const updater = new HarnessUpdater("0.21.3", userDataPath);

    expect(await check(updater, "stable")).toMatchObject({
      isUpdateAvailable: true,
      updateInfo: { version: stableVersion },
    });
    expect(await check(updater, "beta")).toMatchObject({
      isUpdateAvailable: true,
      updateInfo: { version: betaVersion },
    });
  });

  it("does not downgrade an installed Beta when switching to Stable", async () => {
    const updater = new HarnessUpdater(betaVersion, userDataPath);

    expect(await check(updater, "stable")).toMatchObject({ isUpdateAvailable: false });
  });
});
