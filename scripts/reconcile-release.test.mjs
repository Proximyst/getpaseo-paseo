import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { mergeChangelogEntry, reconcileRelease } from "./reconcile-release.mjs";

const MAIN_CHANGELOG_WITH_BETA = `# Changelog

## 0.17.0-beta.1 - 2026-11-19

- **Beta 1 highlight:** Initial beta. ([#101](https://github.com/getpaseo/paseo/pull/101))

### Fixed

- Fixed beta 1 bug ([#101](https://github.com/getpaseo/paseo/pull/101))

## 0.16.2 - 2026-11-18

### Fixed

- Fixed 0.16.2 bug ([#99](https://github.com/getpaseo/paseo/pull/99))
`;

test("replaces an earlier beta entry in place for follow-up betas and promotions", () => {
  const tagBeta2 = `# Changelog

## 0.17.0-beta.2 - 2026-11-21

- **Beta 2 highlight:** Updated beta. ([#105](https://github.com/getpaseo/paseo/pull/105))

## 0.16.2 - 2026-11-18

### Fixed

- Fixed 0.16.2 bug ([#99](https://github.com/getpaseo/paseo/pull/99))
`;

  const mergedBeta2 = mergeChangelogEntry(MAIN_CHANGELOG_WITH_BETA, tagBeta2, "0.17.0-beta.2");
  assert.doesNotMatch(mergedBeta2, /## 0\.17\.0-beta\.1/);
  assert.match(mergedBeta2, /^# Changelog\n\n## 0\.17\.0-beta\.2 - 2026-11-21\n/);
  assert.match(mergedBeta2, /## 0\.16\.2 - 2026-11-18/);

  const tagStable = `# Changelog

## 0.17.0 - 2026-11-22

- **Stable highlight:** Shipped stable. ([#105](https://github.com/getpaseo/paseo/pull/105))

## 0.16.2 - 2026-11-18
`;

  const mergedStable = mergeChangelogEntry(mergedBeta2, tagStable, "0.17.0");
  assert.doesNotMatch(mergedStable, /## 0\.17\.0-beta\.2/);
  assert.match(mergedStable, /^# Changelog\n\n## 0\.17\.0 - 2026-11-22\n/);
  assert.match(mergedStable, /## 0\.16\.2 - 2026-11-18/);
});

test("inserts a stable hotfix below a newer active beta entry", () => {
  const tagHotfix = `# Changelog

## 0.16.3 - 2026-11-20

### Fixed

- Fixed urgent 0.16.3 regression ([#103](https://github.com/getpaseo/paseo/pull/103))

## 0.16.2 - 2026-11-18

### Fixed

- Fixed 0.16.2 bug ([#99](https://github.com/getpaseo/paseo/pull/99))
`;

  const merged = mergeChangelogEntry(MAIN_CHANGELOG_WITH_BETA, tagHotfix, "0.16.3");
  const betaIndex = merged.indexOf("## 0.17.0-beta.1 - 2026-11-19");
  const hotfixIndex = merged.indexOf("## 0.16.3 - 2026-11-20");
  const prevStableIndex = merged.indexOf("## 0.16.2 - 2026-11-18");

  assert.ok(betaIndex >= 0 && hotfixIndex > betaIndex && prevStableIndex > hotfixIndex);
});

test("keeps newer beta or promoted stable changelog entries when reconciling an older beta", () => {
  const mainWithBeta2 = `# Changelog

## 0.17.0-beta.2 - 2026-11-21

- **Beta 2 highlight:** Newer beta. ([#105](https://github.com/getpaseo/paseo/pull/105))

## 0.16.2 - 2026-11-18
`;

  const mainWithStable = `# Changelog

## 0.17.0 - 2026-11-22

- **Stable highlight:** Shipped stable. ([#105](https://github.com/getpaseo/paseo/pull/105))

## 0.16.2 - 2026-11-18
`;

  assert.equal(
    mergeChangelogEntry(mainWithBeta2, MAIN_CHANGELOG_WITH_BETA, "0.17.0-beta.1"),
    mainWithBeta2,
  );
  assert.equal(
    mergeChangelogEntry(mainWithStable, MAIN_CHANGELOG_WITH_BETA, "0.17.0-beta.1"),
    mainWithStable,
  );
});

test("reconcileRelease copies tagged changelogs and updates versions only when the tag is newer", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "reconcile-release-"));
  try {
    writeFileSync(path.join(dir, "CHANGELOG.md"), MAIN_CHANGELOG_WITH_BETA);
    writeFileSync(
      path.join(dir, "CHANGELOG.zh-CN.md"),
      "# Changelog\n\n## 0.17.0-beta.1 - 2026-11-19\n\n- 旧内容\n\n## 0.16.2 - 2026-11-18\n\n- 0.16.2\n",
    );
    writeFileSync(
      path.join(dir, "package.json"),
      `${JSON.stringify({ name: "paseo", version: "0.17.0-beta.1" }, null, 2)}\n`,
    );

    const tagFiles = new Map([
      [
        "CHANGELOG.md",
        "# Changelog\n\n## 0.16.3 - 2026-11-20\n\n### Fixed\n\n- Hotfix ([#103](https://github.com/getpaseo/paseo/pull/103))\n\n## 0.16.2 - 2026-11-18\n",
      ],
      [
        "CHANGELOG.zh-CN.md",
        "# Changelog\n\n## 0.16.3 - 2026-11-20\n\n### 修复\n\n- 热修复 ([#103](https://github.com/getpaseo/paseo/pull/103))\n\n## 0.16.2 - 2026-11-18\n",
      ],
    ]);

    const ranCommands = [];
    const hotfixResult = reconcileRelease(
      { tag: "v0.16.3", cwd: dir },
      {
        readRefFile(ref, filePath) {
          assert.equal(ref, "refs/tags/v0.16.3");
          if (!tagFiles.has(filePath)) {
            throw new Error(`Missing ${filePath}`);
          }
          return tagFiles.get(filePath);
        },
        verifyRef(ref) {
          assert.equal(ref, "refs/tags/v0.16.3");
        },
        runNpm(args) {
          ranCommands.push(args);
        },
      },
    );

    // Hotfix 0.16.3 is older than main's 0.17.0-beta.1: keep main's version untouched.
    assert.equal(hotfixResult.ref, "refs/tags/v0.16.3");
    assert.equal(hotfixResult.versionUpdated, false);
    assert.deepEqual(ranCommands, []);
    assert.equal(
      JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8")).version,
      "0.17.0-beta.1",
    );
    assert.match(
      readFileSync(path.join(dir, "CHANGELOG.md"), "utf8"),
      /## 0\.17\.0-beta\.1[\s\S]*## 0\.16\.3[\s\S]*## 0\.16\.2/,
    );
    assert.match(
      readFileSync(path.join(dir, "CHANGELOG.zh-CN.md"), "utf8"),
      /## 0\.17\.0-beta\.1[\s\S]*热修复[\s\S]*## 0\.16\.2/,
    );

    // Now reconcile 0.17.0 promotion (newer than 0.17.0-beta.1): updates root version and runs sync + prepare.
    tagFiles.set(
      "CHANGELOG.md",
      "# Changelog\n\n## 0.17.0 - 2026-11-22\n\n- **Shipped:** Ready. ([#105](https://github.com/getpaseo/paseo/pull/105))\n",
    );
    tagFiles.set(
      "CHANGELOG.zh-CN.md",
      "# Changelog\n\n## 0.17.0 - 2026-11-22\n\n- **已发布**：就绪。([#105](https://github.com/getpaseo/paseo/pull/105))\n",
    );

    const promoResult = reconcileRelease(
      { tag: "v0.17.0", cwd: dir },
      {
        readRefFile(_ref, filePath) {
          return tagFiles.get(filePath);
        },
        verifyRef: () => {},
        runNpm(args) {
          ranCommands.push(args);
        },
      },
    );

    assert.equal(promoResult.versionUpdated, true);
    assert.equal(
      JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8")).version,
      "0.17.0",
    );
    assert.deepEqual(ranCommands, [
      ["run", "version:sync-internal"],
      ["run", "release:prepare"],
    ]);
    assert.doesNotMatch(
      readFileSync(path.join(dir, "CHANGELOG.md"), "utf8"),
      /## 0\.17\.0-beta\.1/,
    );
    assert.match(
      readFileSync(path.join(dir, "CHANGELOG.md"), "utf8"),
      /## 0\.17\.0 - 2026-11-22[\s\S]*## 0\.16\.3 - 2026-11-20/,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("reconcileRelease retries version sync and lockfile install when a prior run failed before updating package-lock.json", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "reconcile-retry-"));
  try {
    writeFileSync(path.join(dir, "CHANGELOG.md"), MAIN_CHANGELOG_WITH_BETA);
    writeFileSync(
      path.join(dir, "CHANGELOG.zh-CN.md"),
      "# Changelog\n\n## 0.17.0-beta.1 - 2026-11-19\n\n- 旧内容\n",
    );
    // Simulate a previous reconcile attempt where package.json was bumped to 0.17.0-beta.2
    // before `npm run release:prepare` failed, leaving package-lock.json at 0.17.0-beta.1.
    writeFileSync(
      path.join(dir, "package.json"),
      JSON.stringify({
        name: "paseo",
        version: "0.17.0-beta.2",
        workspaces: ["packages/workflows"],
      }),
    );
    mkdirSync(path.join(dir, "packages/workflows"), { recursive: true });
    writeFileSync(
      path.join(dir, "packages/workflows/package.json"),
      JSON.stringify({ name: "@getpaseo/workflows", version: "0.1.0" }),
    );
    writeFileSync(
      path.join(dir, "package-lock.json"),
      `${JSON.stringify({ name: "paseo", version: "0.17.0-beta.1", packages: { "": { version: "0.17.0-beta.1" } } }, null, 2)}\n`,
    );

    const tagFiles = new Map([
      ["CHANGELOG.md", "# Changelog\n\n## 0.17.0-beta.2 - 2026-11-21\n\n- Beta 2\n"],
      ["CHANGELOG.zh-CN.md", "# Changelog\n\n## 0.17.0-beta.2 - 2026-11-21\n\n- Beta 2\n"],
    ]);

    const ranCommands = [];
    const result = reconcileRelease(
      { tag: "v0.17.0-beta.2", cwd: dir },
      {
        readRefFile: (_ref, filePath) => tagFiles.get(filePath),
        verifyRef: () => {},
        runNpm(args) {
          ranCommands.push(args);
          if (args[1] === "release:prepare") {
            writeFileSync(
              path.join(dir, "package-lock.json"),
              JSON.stringify({
                name: "paseo",
                version: "0.17.0-beta.2",
                packages: {
                  "": { version: "0.17.0-beta.2" },
                  "packages/workflows": { version: "0.1.0" },
                },
              }),
            );
          }
        },
      },
    );

    assert.equal(result.versionUpdated, true);
    assert.deepEqual(ranCommands, [
      ["run", "version:sync-internal"],
      ["run", "release:prepare"],
    ]);

    // A third run is a no-op: the independently versioned workflows workspace matches its manifest.
    ranCommands.length = 0;
    const idempotent = reconcileRelease(
      { tag: "v0.17.0-beta.2", cwd: dir },
      {
        readRefFile: (_ref, filePath) => tagFiles.get(filePath),
        verifyRef: () => {},
        runNpm(args) {
          ranCommands.push(args);
        },
      },
    );
    assert.equal(idempotent.versionUpdated, false);
    assert.deepEqual(ranCommands, []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

function makeRefDeps(refFiles, calls) {
  return {
    verifyRef(ref) {
      calls.verified = ref;
    },
    readRefFile(ref, filePath) {
      calls.reads = [...(calls.reads ?? []), `${ref}:${filePath}`];
      if (!refFiles.has(filePath)) {
        throw new Error(`Missing ${filePath}`);
      }
      return refFiles.get(filePath);
    },
    runNpm(args) {
      calls.npm = [...(calls.npm ?? []), args];
    },
  };
}

function writeMainCheckout(dir) {
  writeFileSync(path.join(dir, "CHANGELOG.md"), MAIN_CHANGELOG_WITH_BETA);
  writeFileSync(
    path.join(dir, "CHANGELOG.zh-CN.md"),
    "# Changelog\n\n## 0.17.0-beta.1 - 2026-11-19\n\n- 旧内容\n",
  );
  writeFileSync(
    path.join(dir, "package.json"),
    `${JSON.stringify({ name: "paseo", version: "0.17.0-beta.1" }, null, 2)}\n`,
  );
}

test("reconcileRelease reads a beta release branch ref without any tag", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "reconcile-ref-beta-"));
  try {
    writeMainCheckout(dir);
    const refFiles = new Map([
      ["package.json", `${JSON.stringify({ name: "paseo", version: "0.17.0-beta.2" })}\n`],
      ["CHANGELOG.md", "# Changelog\n\n## 0.17.0-beta.2 - 2026-11-21\n\n- Beta 2\n"],
      ["CHANGELOG.zh-CN.md", "# Changelog\n\n## 0.17.0-beta.2 - 2026-11-21\n\n- 测试版 2\n"],
    ]);
    const calls = {};

    const result = reconcileRelease(
      { ref: "fork/release/v0.17.0-beta.2", cwd: dir },
      makeRefDeps(refFiles, calls),
    );

    assert.equal(calls.verified, "fork/release/v0.17.0-beta.2");
    assert.equal(result.ref, calls.verified);
    assert.equal(result.version, "0.17.0-beta.2");
    assert.equal(result.versionUpdated, true);
    assert.deepEqual(calls.npm, [
      ["run", "version:sync-internal"],
      ["run", "release:prepare"],
    ]);
    assert.match(
      readFileSync(path.join(dir, "CHANGELOG.md"), "utf8"),
      /^# Changelog\n\n## 0\.17\.0-beta\.2 - 2026-11-21\n/,
    );
    assert.doesNotMatch(readFileSync(path.join(dir, "CHANGELOG.md"), "utf8"), /beta\.1/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("reconcileRelease reads a stable release branch ref without a tag", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "reconcile-ref-stable-"));
  try {
    writeMainCheckout(dir);
    const refFiles = new Map([
      ["package.json", `${JSON.stringify({ name: "paseo", version: "0.17.0" })}\n`],
      ["CHANGELOG.md", "# Changelog\n\n## 0.17.0 - 2026-11-22\n\n- Stable\n"],
      ["CHANGELOG.zh-CN.md", "# Changelog\n\n## 0.17.0 - 2026-11-22\n\n- 稳定版\n"],
    ]);
    const calls = {};

    const result = reconcileRelease(
      { ref: "release/v0.17.0", cwd: dir },
      makeRefDeps(refFiles, calls),
    );

    assert.equal(calls.verified, "release/v0.17.0");
    assert.equal(result.version, "0.17.0");
    assert.equal(result.versionUpdated, true);
    assert.equal(result.ref, calls.verified);
    assert.match(readFileSync(path.join(dir, "CHANGELOG.zh-CN.md"), "utf8"), /稳定版/);
    assert.ok(calls.reads.every((read) => read.startsWith("release/v0.17.0:")));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("reconcileRelease requires exactly one of ref or tag", () => {
  assert.throws(() => reconcileRelease({}), /exactly one of --ref or --tag/);
  assert.throws(
    () => reconcileRelease({ ref: "release/v0.17.0", tag: "v0.17.0" }),
    /exactly one of --ref or --tag/,
  );
});
