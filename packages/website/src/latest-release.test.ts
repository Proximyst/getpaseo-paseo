import { describe, expect, it } from "vitest";
import { selectReleaseChannels, type GitHubRelease } from "./latest-release";

function desktopRelease({
  version,
  prerelease = false,
  draft = false,
  asset = "Paseo-x86_64.AppImage",
}: {
  version: string;
  prerelease?: boolean;
  draft?: boolean;
  asset?: string;
}): GitHubRelease {
  return {
    tag_name: `v${version}`,
    assets: [{ name: asset }],
    prerelease,
    draft,
  };
}

describe("selectReleaseChannels", () => {
  it("offers the newest beta while it leads stable and ignores Nightly", () => {
    const channels = selectReleaseChannels([
      desktopRelease({ version: "0.3.1-nightly.20261215.1", prerelease: true }),
      desktopRelease({
        version: "0.3.0-beta.2",
        prerelease: true,
        asset: "Paseo-0.3.0-beta.2-x86_64.AppImage",
      }),
      desktopRelease({ version: "0.3.0-beta.1", prerelease: true }),
      desktopRelease({ version: "0.2.5" }),
    ]);

    expect(channels.beta).toEqual({
      version: "0.3.0-beta.2",
      linuxAppImageAsset: "Paseo-0.3.0-beta.2-x86_64.AppImage",
    });
  });

  it("retires the beta channel once stable ships the same version", () => {
    const channels = selectReleaseChannels([
      desktopRelease({ version: "0.3.0" }),
      desktopRelease({ version: "0.3.0-beta.2", prerelease: true }),
    ]);

    expect(channels.stable?.version).toBe("0.3.0");
    expect(channels.beta).toBeNull();
  });

  it("skips drafts and releases whose Linux assets are still uploading", () => {
    const channels = selectReleaseChannels([
      desktopRelease({ version: "0.3.0-beta.3", prerelease: true, draft: true }),
      desktopRelease({ version: "0.3.0-beta.2", prerelease: true, asset: "paseo-android.apk" }),
      desktopRelease({ version: "0.3.0-beta.1", prerelease: true }),
      desktopRelease({ version: "0.2.6", draft: true }),
      desktopRelease({ version: "0.2.5", asset: "Paseo-0.2.4-x86_64.AppImage" }),
      desktopRelease({ version: "0.2.4" }),
    ]);

    expect(channels.stable?.version).toBe("0.2.4");
    expect(channels.beta?.version).toBe("0.3.0-beta.1");
  });

  it("leaves downloads unavailable before the first release", () => {
    expect(selectReleaseChannels([])).toEqual({ stable: null, beta: null });
  });
});
