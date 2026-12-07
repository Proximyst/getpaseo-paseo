import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { parseChangelogEntries } from "./changelog-utils.mjs";
import { isMainModule } from "./is-main-module.mjs";
import {
  INDEPENDENT_VERSION_WORKSPACES,
  compareReleaseVersions,
  normalizeReleaseTag,
  parseReleaseVersion,
} from "./release-version-utils.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

function usageAndExit(code = 1) {
  process.stderr.write(
    "Usage: node scripts/reconcile-release.mjs (--ref <git-ref> | --tag <vX.Y.Z[-beta.N]>)\n",
  );
  process.exit(code);
}

function parseArgs(argv) {
  let tag = "";
  let ref = "";
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--tag") {
      tag = argv[index + 1] ?? "";
      index += 1;
      continue;
    }
    if (arg === "--ref") {
      ref = argv[index + 1] ?? "";
      index += 1;
      continue;
    }
    if (arg === "--help" || arg === "-h") {
      usageAndExit(0);
    }
    usageAndExit(1);
  }
  if (Boolean(tag) === Boolean(ref)) {
    usageAndExit(1);
  }
  return ref ? { ref } : { tag };
}

function splitRawEntries(content) {
  const lines = content.split(/\r?\n/);
  const entries = parseChangelogEntries(content);
  const preamble = lines.slice(0, entries[0].headingLineIndex).join("\n").trimEnd();
  const blocks = entries.map((entry, index) => {
    const nextStart = entries[index + 1]?.headingLineIndex ?? lines.length;
    const raw = lines.slice(entry.headingLineIndex, nextStart).join("\n").trim();
    return { version: entry.version, raw };
  });
  return { preamble, blocks };
}

function safeParseVersion(version) {
  try {
    return parseReleaseVersion(version);
  } catch {
    return null;
  }
}

export function mergeChangelogEntry(mainContent, releaseContent, targetVersion) {
  const target = parseReleaseVersion(targetVersion);
  const releaseParsed = splitRawEntries(releaseContent);
  const releaseBlock = releaseParsed.blocks.find((block) => block.version === target.version);
  if (!releaseBlock) {
    throw new Error(`No changelog entry found for ${target.version} in release changelog.`);
  }

  const mainParsed = splitRawEntries(mainContent);

  // Never downgrade an already-reconciled newer entry in the same beta series
  // (e.g. a retried beta.1 reconciliation after beta.2 or stable promotion landed).
  if (
    target.isBeta &&
    mainParsed.blocks.some((block) => {
      const existing = safeParseVersion(block.version);
      return (
        existing &&
        existing.baseVersion === target.baseVersion &&
        compareReleaseVersions(existing.version, target.version) > 0
      );
    })
  ) {
    return mainContent;
  }

  const kept = mainParsed.blocks.filter((block) => {
    if (block.version === target.version) {
      return false;
    }
    const existing = safeParseVersion(block.version);
    if (
      existing &&
      existing.isBeta &&
      existing.baseVersion === target.baseVersion &&
      compareReleaseVersions(existing.version, target.version) < 0
    ) {
      return false;
    }
    return true;
  });

  let insertIndex = kept.findIndex((block) => {
    const existing = safeParseVersion(block.version);
    if (!existing) {
      return true;
    }
    return compareReleaseVersions(target.version, existing.version) > 0;
  });

  if (insertIndex === -1) {
    insertIndex = kept.length;
  }

  kept.splice(insertIndex, 0, releaseBlock);

  const parts = [];
  if (mainParsed.preamble.length > 0) {
    parts.push(mainParsed.preamble);
  }
  for (const block of kept) {
    parts.push(block.raw);
  }
  return `${parts.join("\n\n")}\n`;
}

function defaultVerifyRef(ref, cwd) {
  execFileSync("git", ["rev-parse", "--verify", `${ref}^{commit}`], {
    cwd,
    stdio: "ignore",
  });
}

function defaultReadRefFile(ref, filePath, cwd) {
  return execFileSync("git", ["show", `${ref}:${filePath}`], {
    cwd,
    encoding: "utf8",
  });
}

function defaultRunNpm(args, cwd) {
  const command = process.platform === "win32" ? "npm.cmd" : "npm";
  execFileSync(command, args, {
    cwd,
    stdio: "inherit",
    shell: process.platform === "win32",
  });
}

function lockfileMatchesVersion(cwd, rootPackage, version) {
  const lockfilePath = path.join(cwd, "package-lock.json");
  if (!existsSync(lockfilePath)) {
    return true;
  }
  const lockfile = JSON.parse(readFileSync(lockfilePath, "utf8"));
  if (lockfile.version !== version || lockfile.packages?.[""]?.version !== version) {
    return false;
  }
  const workspaces = Array.isArray(rootPackage.workspaces) ? rootPackage.workspaces : [];
  for (const workspace of workspaces) {
    const lockedWorkspace = lockfile.packages?.[workspace];
    if (!lockedWorkspace) continue;
    const expectedVersion = INDEPENDENT_VERSION_WORKSPACES.has(workspace)
      ? JSON.parse(readFileSync(path.join(cwd, workspace, "package.json"), "utf8")).version
      : version;
    if (lockedWorkspace.version !== expectedVersion) {
      return false;
    }
  }
  return true;
}

export function reconcileRelease(options, deps = {}) {
  const cwd = options.cwd ?? rootDir;
  if (Boolean(options.ref) === Boolean(options.tag)) {
    throw new Error("Pass exactly one of --ref or --tag.");
  }
  const tag = options.tag ? normalizeReleaseTag(options.tag) : null;
  const ref = tag ? `refs/tags/${tag}` : options.ref;

  const verifyRef = deps.verifyRef ?? ((target) => defaultVerifyRef(target, cwd));
  const readRefFile =
    deps.readRefFile ?? ((target, filePath) => defaultReadRefFile(target, filePath, cwd));
  const runNpm = deps.runNpm ?? ((args) => defaultRunNpm(args, cwd));

  verifyRef(ref);

  const version = tag ? tag.slice(1) : JSON.parse(readRefFile(ref, "package.json")).version;

  for (const changelogFile of ["CHANGELOG.md", "CHANGELOG.zh-CN.md"]) {
    const targetPath = path.join(cwd, changelogFile);
    const mainContent = readFileSync(targetPath, "utf8");
    const refContent = readRefFile(ref, changelogFile);
    const merged = mergeChangelogEntry(mainContent, refContent, version);
    writeFileSync(targetPath, merged);
  }

  const rootPackagePath = path.join(cwd, "package.json");
  const rootPackage = JSON.parse(readFileSync(rootPackagePath, "utf8"));
  const currentMainVersion = rootPackage.version;
  const versionComparison = compareReleaseVersions(version, currentMainVersion);

  let versionUpdated = false;
  if (
    versionComparison > 0 ||
    (versionComparison === 0 && !lockfileMatchesVersion(cwd, rootPackage, version))
  ) {
    if (rootPackage.version !== version) {
      rootPackage.version = version;
      writeFileSync(rootPackagePath, `${JSON.stringify(rootPackage, null, 2)}\n`);
    }
    runNpm(["run", "version:sync-internal"]);
    runNpm(["run", "release:prepare"]);
    versionUpdated = true;
    console.log(
      `Updated workspace versions and lockfile from ${currentMainVersion} to ${version}.`,
    );
  } else {
    console.log(`Kept main version at ${currentMainVersion} (newer than or equal to ${version}).`);
  }

  return { ref, version, versionUpdated };
}

if (isMainModule(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2));
  reconcileRelease(args);
}
