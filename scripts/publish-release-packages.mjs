import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { isMainModule } from "./is-main-module.mjs";
import { compareReleaseVersions, parseReleaseVersion } from "./release-version-utils.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

export const PUBLISH_WORKSPACES = [
  "@getpaseo/highlight",
  "@getpaseo/relay",
  "@getpaseo/protocol",
  "@getpaseo/client",
  "@getpaseo/plugin",
  "@getpaseo/server",
  "@getpaseo/cli",
];

const PUBLISH_ATTEMPTS = 4;
const PUBLISH_BACKOFF_MS = 15_000;
const DIST_TAG_ATTEMPTS = 121;
const VISIBILITY_TIMEOUT_MS = 20 * 60 * 1_000;
const VISIBILITY_POLL_MS = 5_000;
const VIEW_ATTEMPTS = 3;

function usageAndExit(code = 1) {
  process.stderr.write(
    "Usage: node scripts/publish-release-packages.mjs [--beta] [--dry-run] [--otp <code>]\n",
  );
  process.exit(code);
}

function parseArgs(argv) {
  const args = { beta: false, dryRun: false, otp: "" };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--beta") {
      args.beta = true;
    } else if (arg === "--dry-run") {
      args.dryRun = true;
    } else if (arg === "--otp") {
      args.otp = argv[index + 1] ?? "";
      if (!args.otp) {
        usageAndExit(1);
      }
      index += 1;
    } else if (arg === "--help" || arg === "-h") {
      usageAndExit(0);
    } else {
      usageAndExit(1);
    }
  }
  return args;
}

export function getNpmStdio({
  interactive = false,
  stdinIsTTY = Boolean(process.stdin.isTTY),
  stdoutIsTTY = Boolean(process.stdout.isTTY),
} = {}) {
  // npm's OTP helper prompts only when both stdin and stdout are TTYs; keep
  // stderr piped so transient registry errors can still be classified for retry.
  if (interactive && stdinIsTTY && stdoutIsTTY) {
    return ["inherit", "inherit", "pipe"];
  }
  return ["ignore", "pipe", "pipe"];
}

function defaultRunNpm(args, options = {}) {
  const command = process.platform === "win32" ? "npm.cmd" : "npm";
  const result = spawnSync(command, args, {
    cwd: rootDir,
    encoding: "utf8",
    shell: process.platform === "win32",
    stdio: getNpmStdio(options),
    timeout: options.timeout,
  });

  if (result.error) {
    return { status: 1, stdout: "", stderr: result.error.message };
  }

  return {
    status: result.status ?? 1,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
  };
}

function defaultSleep(delayMs) {
  return new Promise((resolve) => setTimeout(resolve, delayMs));
}

function outputOf(result) {
  return `${result.stdout ?? ""}\n${result.stderr ?? ""}`.trim();
}

function isNotFoundOutput(text) {
  return /\bE404\b|404 Not Found|is not in this registry/i.test(text);
}

function isAlreadyPublishedConflict(text) {
  return /\bE409\b|EPUBLISHCONFLICT|cannot publish over the previously published versions/i.test(
    text,
  );
}

function isTransientNpmError(text) {
  return /\b(E429|E500|E502|E503|E504|ETIMEDOUT|ECONNRESET|ECONNREFUSED|EAI_AGAIN|ENOTFOUND|ESOCKETTIMEDOUT|FETCH_ERROR)\b|\b(429|500|502|503|504)\b|socket hang up|network timeout/i.test(
    text,
  );
}

async function defaultVersionCheck(pkg, version) {
  try {
    const response = await fetch(
      `https://registry.npmjs.org/${encodeURIComponent(pkg)}/${encodeURIComponent(version)}`,
      { signal: AbortSignal.timeout(15_000) },
    );
    if (response.status === 404) return { status: 1, stdout: "", stderr: "E404" };
    if (!response.ok) return { status: 1, stdout: "", stderr: `HTTP ${response.status}` };
    const data = await response.json();
    return { status: 0, stdout: JSON.stringify(data.version), stderr: "" };
  } catch (error) {
    return { status: 1, stdout: "", stderr: `FETCH_ERROR ${error.message}` };
  }
}

async function isPackageVersionPublished(pkg, version, { checkVersion, sleep }) {
  const spec = `${pkg}@${version}`;
  for (let attempt = 1; attempt <= VIEW_ATTEMPTS; attempt += 1) {
    const result = await checkVersion(pkg, version);
    if (result.status === 0) {
      try {
        const parsed = JSON.parse(result.stdout.trim());
        if (parsed === version || (Array.isArray(parsed) && parsed.includes(version))) {
          return true;
        }
      } catch {
        if (result.stdout.trim() === version) {
          return true;
        }
      }
      return false;
    }

    const combined = outputOf(result);
    if (isNotFoundOutput(combined)) {
      return false;
    }

    if (attempt < VIEW_ATTEMPTS && isTransientNpmError(combined)) {
      await sleep(attempt * 5_000);
      continue;
    }

    throw new Error(`Failed checking whether ${spec} is published:\n${combined}`);
  }
  return false;
}

async function waitForPackageVisibility(
  pkg,
  version,
  {
    checkVersion,
    sleep,
    now = Date.now,
    visibilityPollMs = VISIBILITY_POLL_MS,
    visibilityTimeoutMs = VISIBILITY_TIMEOUT_MS,
    visibilityAttempts = Math.floor(visibilityTimeoutMs / visibilityPollMs) + 1,
  },
) {
  const spec = `${pkg}@${version}`;
  const deadline = now() + visibilityTimeoutMs;
  for (let attempt = 1; attempt <= visibilityAttempts; attempt += 1) {
    const result = await checkVersion(pkg, version);
    if (result.status === 0 && JSON.parse(result.stdout) === version) return;
    const combined = outputOf(result);
    if (result.status !== 0 && !isNotFoundOutput(combined) && !isTransientNpmError(combined)) {
      throw new Error(`Failed checking whether ${spec} is published:\n${combined}`);
    }
    const remaining = deadline - now();
    if (attempt === visibilityAttempts || remaining <= 0) break;
    console.log(`Waiting for ${spec} to appear on npm (${attempt}/${visibilityAttempts})...`);
    await sleep(Math.min(visibilityPollMs, remaining));
    if (now() >= deadline) break;
  }
  throw new Error(
    `${spec} did not become visible on npm after ${visibilityAttempts} checks or the visibility timeout.`,
  );
}

async function publishOnePackage(
  pkg,
  version,
  { beta, dryRun, otp },
  { runNpm, sleep, checkVersion, writeStdout, writeStderr },
) {
  const spec = `${pkg}@${version}`;
  if (!dryRun && (await isPackageVersionPublished(pkg, version, { checkVersion, sleep }))) {
    console.log(`Already published ${spec}; skipping.`);
    return;
  }

  const args = ["publish", `--workspace=${pkg}`, "--access", "public"];
  if (beta) {
    args.push("--tag", "beta");
  }
  if (dryRun) {
    // npm 11 rejects already published versions even in dry runs unless forced.
    args.push("--dry-run", "--force");
  }
  if (otp) {
    args.push(`--otp=${otp}`);
  }

  for (let attempt = 1; attempt <= PUBLISH_ATTEMPTS; attempt += 1) {
    const result = runNpm(args, { interactive: !dryRun });
    if (result.status === 0) {
      if (result.stdout) {
        writeStdout(result.stdout);
      }
      if (result.stderr) writeStderr(result.stderr);
      return;
    }

    const combined = outputOf(result);
    if (!dryRun && isAlreadyPublishedConflict(combined)) {
      console.log(`Publish conflict for ${spec}; verifying after the publish wave.`);
      return;
    }

    if (attempt < PUBLISH_ATTEMPTS && isTransientNpmError(combined)) {
      const delayMs = attempt * PUBLISH_BACKOFF_MS;
      console.warn(
        `Publishing ${spec} failed transiently; retrying in ${delayMs / 1000}s (${attempt + 1}/${PUBLISH_ATTEMPTS})`,
      );
      await sleep(delayMs);
      continue;
    }

    throw new Error(`Failed to publish ${spec}:\n${combined}`);
  }
}

async function moveBetaDistTag(
  pkg,
  version,
  otp,
  {
    runNpm,
    sleep,
    writeStdout,
    writeStderr,
    now = Date.now,
    distTagTimeoutMs = 600_000,
    distTagAttempts = DIST_TAG_ATTEMPTS,
    distTagPollMs = VISIBILITY_POLL_MS,
  },
) {
  const spec = `${pkg}@${version}`;
  const distTagArgs = ["dist-tag", "add", spec, "beta"];
  if (otp) {
    distTagArgs.push(`--otp=${otp}`);
  }
  const deadline = now() + distTagTimeoutMs;
  for (let attempt = 1; attempt <= distTagAttempts; attempt += 1) {
    const result = runNpm(distTagArgs, {
      interactive: true,
      timeout: Math.max(1, deadline - now()),
    });
    if (result.status === 0) {
      if (result.stdout) writeStdout(result.stdout);
      if (result.stderr) writeStderr(result.stderr);
      break;
    }
    const combined = outputOf(result);
    const remaining = deadline - now();
    if (
      attempt < distTagAttempts &&
      remaining > 0 &&
      (isTransientNpmError(combined) || isNotFoundOutput(combined) || /\bE409\b/.test(combined))
    ) {
      await sleep(Math.min(distTagPollMs, remaining));
      if (now() < deadline) continue;
    }
    throw new Error(`Failed to move beta dist-tag for ${spec}:\n${combined}`);
  }
}

function readBetaDistTag(pkg, stdout) {
  const parsed = JSON.parse(stdout);
  // npm 12 wraps the single requested field in an array.
  const tags = Array.isArray(parsed) && parsed.length === 1 ? parsed[0] : parsed;
  if (
    !tags ||
    typeof tags !== "object" ||
    Array.isArray(tags) ||
    (tags.beta !== undefined && typeof tags.beta !== "string")
  ) {
    throw new Error(`Unexpected npm dist-tags output for ${pkg}.`);
  }
  return tags.beta?.trim() ?? "";
}

async function syncBetaDistTags(version, { otp }, deps) {
  const { runNpm, sleep } = deps;
  let currentBeta = "";
  for (let attempt = 1; attempt <= VIEW_ATTEMPTS; attempt += 1) {
    const result = runNpm(["view", "@getpaseo/cli", "dist-tags", "--json"]);
    if (result.status === 0) {
      currentBeta = readBetaDistTag("@getpaseo/cli", result.stdout);
      break;
    }
    const combined = outputOf(result);
    if (attempt < VIEW_ATTEMPTS && isTransientNpmError(combined)) {
      await sleep(attempt * 5_000);
      continue;
    }
    throw new Error(`Failed to read @getpaseo/cli dist-tags:\n${combined}`);
  }

  if (currentBeta && compareReleaseVersions(version, currentBeta) <= 0) {
    console.log(`Leaving npm beta dist-tag at ${currentBeta} (newer than or equal to ${version}).`);
    return;
  }

  for (const pkg of PUBLISH_WORKSPACES) {
    await moveBetaDistTag(pkg, version, otp, deps);
  }
  console.log(`Moved npm beta dist-tag to ${version} across all published packages.`);
}

async function assertBetaNotSuperseded(version, { runNpm, sleep }) {
  for (const pkg of PUBLISH_WORKSPACES) {
    let result;
    for (let attempt = 1; attempt <= VIEW_ATTEMPTS; attempt += 1) {
      result = runNpm(["view", pkg, "dist-tags", "--json"]);
      if (result.status === 0 || isNotFoundOutput(outputOf(result))) break;
      if (attempt === VIEW_ATTEMPTS || !isTransientNpmError(outputOf(result))) {
        throw new Error(`Failed to read ${pkg} dist-tags:\n${outputOf(result)}`);
      }
      await sleep(attempt * 5_000);
    }
    if (result.status !== 0) continue;
    const current = readBetaDistTag(pkg, result.stdout);
    if (current && compareReleaseVersions(current, version) > 0) {
      throw new Error(`Refusing to publish ${version}: ${pkg} already has newer beta ${current}.`);
    }
  }
}

function releaseIsBeta(version, options) {
  const beta = Boolean(options.beta);
  const parsed = parseReleaseVersion(version);
  if (parsed.isPrerelease && !beta) {
    throw new Error(
      `Refusing to publish prerelease version ${version} to latest. Pass --beta instead.`,
    );
  }
  if (!parsed.isPrerelease && beta) {
    throw new Error(
      `Refusing to publish stable version ${version} with --beta. Omit --beta for stable releases.`,
    );
  }

  return beta;
}

export async function publishReleasePackages(options = {}, deps = {}) {
  const runNpm = deps.runNpm ?? defaultRunNpm;
  const sleep = deps.sleep ?? defaultSleep;
  const runtime = {
    ...deps,
    runNpm,
    sleep,
    checkVersion: deps.checkVersion ?? defaultVersionCheck,
    writeStdout: deps.writeStdout ?? ((text) => process.stdout.write(text)),
    writeStderr: deps.writeStderr ?? ((text) => process.stderr.write(text)),
  };
  const dryRun = Boolean(options.dryRun);
  const otp = typeof options.otp === "string" ? options.otp.trim() : "";
  const version =
    options.version ?? JSON.parse(readFileSync(path.join(rootDir, "package.json"), "utf8")).version;

  const beta = releaseIsBeta(version, options);

  if (beta && !dryRun) await assertBetaNotSuperseded(version, { runNpm, sleep });

  for (const pkg of PUBLISH_WORKSPACES) {
    await publishOnePackage(pkg, version, { beta, dryRun, otp }, runtime);
  }

  if (!dryRun) {
    if (!beta) await syncBetaDistTags(version, { otp }, runtime);
    await Promise.all(
      PUBLISH_WORKSPACES.map((pkg) => waitForPackageVisibility(pkg, version, runtime)),
    );
  }
}

if (isMainModule(import.meta.url)) {
  await publishReleasePackages(parseArgs(process.argv.slice(2)));
}
