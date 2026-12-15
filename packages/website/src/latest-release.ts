import { getBlockingColdCache, type WebsiteCacheContext } from "./github-cache";

interface GitHubAsset {
  name: string;
}

export interface GitHubRelease {
  tag_name: string;
  assets: GitHubAsset[];
  prerelease: boolean;
  draft: boolean;
}

export interface ReleaseInfo {
  version: string;
  linuxAppImageAsset: string;
}

export interface ReleaseChannels {
  stable: ReleaseInfo | null;
  beta: ReleaseInfo | null;
}

export const DESKTOP_RELEASE_REPOSITORY = "Proximyst/getpaseo-paseo";
export const DESKTOP_RELEASES_URL = `https://github.com/${DESKTOP_RELEASE_REPOSITORY}/releases`;

const GITHUB_RELEASES_URL = `https://api.github.com/repos/${DESKTOP_RELEASE_REPOSITORY}/releases?per_page=10`;
const RELEASE_CACHE_KEY = "github-fork-linux-release:v1";
const STABLE_VERSION = /^\d+\.\d+\.\d+$/;
const BETA_VERSION = /^\d+\.\d+\.\d+-beta\.\d+$/;
const APPIMAGE_ASSET = "Paseo-x86_64.AppImage";

function isAppImageAsset(name: string, version: string): boolean {
  return name === APPIMAGE_ASSET || name === `Paseo-${version}-x86_64.AppImage`;
}

async function fetchGitHubReleases(): Promise<GitHubRelease[]> {
  const response = await fetch(GITHUB_RELEASES_URL, {
    headers: {
      Accept: "application/vnd.github+json",
      "User-Agent": "paseo-website",
    },
    cf: {
      cacheEverything: true,
      cacheTtl: 60,
      cacheKey: RELEASE_CACHE_KEY,
    },
  } as RequestInit);
  if (!response.ok) throw new Error(`github releases ${response.status}`);

  return (await response.json()) as GitHubRelease[];
}

export function selectReleaseChannels(releases: GitHubRelease[]): ReleaseChannels {
  let stable: ReleaseInfo | null = null;
  let beta: ReleaseInfo | null = null;

  // GitHub returns the newest published releases first.
  for (const release of releases) {
    if (release.draft || (release.prerelease ? beta : stable)) continue;
    const version = release.tag_name.replace(/^v/, "");
    const versionPattern = release.prerelease ? BETA_VERSION : STABLE_VERSION;
    if (!versionPattern.test(version)) continue;
    const appImage = release.assets.find((asset) => isAppImageAsset(asset.name, version));
    if (!appImage) continue;

    const info = { version, linuxAppImageAsset: appImage.name };
    if (release.prerelease) beta = info;
    else stable = info;
    if (stable && beta) break;
  }

  if (stable && beta) {
    // Promotion retires the beta line with the same core version.
    const stableParts = stable.version.split(".").map(Number);
    const betaParts = beta.version.split("-", 1)[0].split(".").map(Number);
    const difference =
      betaParts[0] - stableParts[0] ||
      betaParts[1] - stableParts[1] ||
      betaParts[2] - stableParts[2];
    if (difference <= 0) beta = null;
  }

  return { stable, beta };
}

function isReleaseInfo(value: unknown, versionPattern: RegExp): value is ReleaseInfo {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.version === "string" &&
    versionPattern.test(record.version) &&
    typeof record.linuxAppImageAsset === "string" &&
    isAppImageAsset(record.linuxAppImageAsset, record.version)
  );
}

function isReleaseChannels(value: unknown): value is ReleaseChannels {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    (record.stable === null || isReleaseInfo(record.stable, STABLE_VERSION)) &&
    (record.beta === null || isReleaseInfo(record.beta, BETA_VERSION))
  );
}

export async function getReleaseChannels(context: WebsiteCacheContext): Promise<ReleaseChannels> {
  return getBlockingColdCache({
    context,
    key: RELEASE_CACHE_KEY,
    isValue: isReleaseChannels,
    fetchFresh: async () => selectReleaseChannels(await fetchGitHubReleases()),
  });
}
