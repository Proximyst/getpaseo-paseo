import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { relative as relativePath } from "node:path";
import test from "node:test";
import { runInNewContext } from "node:vm";

import { PUBLISH_WORKSPACES } from "./publish-release-packages.mjs";

const repoRoot = new URL("../", import.meta.url);
const ciWorkflowPath = new URL(".github/workflows/ci.yml", repoRoot);
const desktopPackagesWorkflowPath = new URL(".github/workflows/desktop-packages.yml", repoRoot);
const filtersPath = new URL(".github/ci-paths.yml", repoRoot);
const serverTsconfigPath = new URL("packages/server/tsconfig.server.json", repoRoot);
const desktopPackagePath = new URL("packages/desktop/package.json", repoRoot);

const gatedCiJobs = new Map([
  ["quality", { name: "quality", contracts: ["format", "quality", "relay", "sdk"] }],
  ["typecheck", { name: "typecheck", contract: "quality" }],
  ["website-tests", { name: "website-tests", contract: "website" }],
  ["server-tests-ubuntu", { name: "server-tests (ubuntu-latest)", contracts: ["server", "hub"] }],
  ["desktop-tests-ubuntu", { name: "desktop-tests (ubuntu-latest)", contract: "desktop" }],
  ["app-tests", { name: "app-tests", contract: "app" }],
  ["web-bundle", { name: "web-bundle", contract: "browser" }],
  ["playwright-1", { name: "playwright (shard 1/8)", contract: "browser" }],
  ["playwright-2", { name: "playwright (shard 2/8)", contract: "browser" }],
  ["playwright-3", { name: "playwright (shard 3/8)", contract: "browser" }],
  ["playwright-4", { name: "playwright (shard 4/8)", contract: "browser" }],
  ["playwright-5", { name: "playwright (shard 5/8)", contract: "browser" }],
  ["playwright-6", { name: "playwright (shard 6/8)", contract: "browser" }],
  ["playwright-7", { name: "playwright (shard 7/8)", contract: "browser" }],
  ["playwright-8", { name: "playwright (shard 8/8)", contract: "browser" }],
  ["cli-tests-1", { name: "cli-tests (shard 1/3)", contract: "cli" }],
  ["cli-tests-2", { name: "cli-tests (shard 2/3)", contract: "cli" }],
  ["cli-tests-3", { name: "cli-tests (shard 3/3)", contract: "cli" }],
]);

function jobBlocks(source) {
  const jobs = new Map();
  let currentJob;

  for (const line of (source.split("\njobs:\n")[1] ?? source).split("\n")) {
    const jobMatch = /^  ([a-z0-9_-]+):\s*$/.exec(line);
    if (jobMatch) {
      currentJob = jobMatch[1];
      jobs.set(currentJob, []);
      continue;
    }
    if (currentJob) jobs.get(currentJob).push(line);
  }
  return jobs;
}

function loadFilters(path) {
  const filters = {};
  let currentFilter;

  for (const line of readFileSync(path, "utf8").split("\n")) {
    const filterMatch = /^([a-z_]+):\s*$/.exec(line);
    if (filterMatch) {
      currentFilter = filterMatch[1];
      filters[currentFilter] = [];
      continue;
    }
    const patternMatch = /^  - "([^"]+)"\s*$/.exec(line);
    if (currentFilter && patternMatch) filters[currentFilter].push(patternMatch[1]);
  }
  return filters;
}

function filesUnder(relativeDirectory, predicate) {
  const directory = new URL(`${relativeDirectory}/`, repoRoot);
  return readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) =>
      [relativeDirectory, relativePath(directory.pathname, entry.parentPath), entry.name]
        .filter(Boolean)
        .join("/")
        .replaceAll("\\", "/"),
    )
    .filter(predicate)
    .sort();
}

// Evaluates a workflow's own cancel-in-progress expression for a given trigger.
function cancelsInProgress(workflowPath, { ref, event = "push", inputs = {} }) {
  const source = readFileSync(workflowPath, "utf8");
  const expression = /^concurrency:\n  group: .+\n  cancel-in-progress: \$\{\{ (.+) \}\}$/m.exec(
    source,
  );
  assert.ok(expression, `${workflowPath.pathname} decides cancellation per run`);
  return runInNewContext(expression[1], {
    github: { ref, event_name: event },
    inputs,
    startsWith: (value, prefix) => value.startsWith(prefix),
  });
}

test("gated checks are statically named jobs with real job-level gating", () => {
  const workflowSource = readFileSync(ciWorkflowPath, "utf8");
  const jobs = jobBlocks(workflowSource);
  const trigger = workflowSource.split("jobs:", 1)[0];

  assert.match(trigger, /^\s+merge_group:\s*$/m);
  assert.doesNotMatch(workflowSource, /strategy:\s*\n\s+matrix:/);
  assert.doesNotMatch(workflowSource, /RUN_TESTS|Skip unaffected|No .* changes detected/);
  assert.deepEqual([...jobs.keys()].sort(), ["changes", ...gatedCiJobs.keys()].sort());

  for (const [jobId, expected] of gatedCiJobs) {
    const job = jobs.get(jobId)?.join("\n");
    assert.ok(job, `missing static job ${jobId}`);
    assert.match(job, new RegExp(`^    name: ${expected.name.replace(/[()]/g, "\\$&")}$`, "m"));
    assert.match(job, /needs\.changes\.outputs\.full != 'false'/);
    for (const contract of expected.contracts ?? [expected.contract]) {
      assert.match(job, new RegExp(`needs\\.changes\\.outputs\\.${contract} != 'false'`));
    }
  }
});

test("pull-request checks run for every base branch, including stacked PRs", () => {
  for (const workflowPath of [ciWorkflowPath, desktopPackagesWorkflowPath]) {
    const trigger = readFileSync(workflowPath, "utf8").split("jobs:", 1)[0];
    const pullRequest = trigger.match(/^  pull_request:\n((?:    .*\n)*)/m);
    assert.ok(pullRequest, `${workflowPath.pathname} runs on pull requests`);
    assert.doesNotMatch(pullRequest[1], /branches/);
  }
});

test("superseded CI and packaging runs cancel everywhere except main", () => {
  assert.match(
    readFileSync(ciWorkflowPath, "utf8"),
    /^concurrency:\n  group: ci-\$\{\{ github\.workflow \}\}-\$\{\{ github\.ref \}\}$/m,
    "CI groups runs by ref",
  );
  for (const workflowPath of [ciWorkflowPath, desktopPackagesWorkflowPath]) {
    const cancels = (ref) => cancelsInProgress(workflowPath, { ref });
    assert.equal(cancels("refs/heads/main"), false, workflowPath.pathname);
    assert.equal(cancels("refs/pull/1/merge"), true, workflowPath.pathname);
    assert.equal(cancels("refs/heads/release/1.0"), true, workflowPath.pathname);
    assert.doesNotMatch(
      readFileSync(workflowPath, "utf8"),
      /\$\{\{\s*always\(\)/,
      "always() keeps jobs alive after concurrency cancellation; use !cancelled() for fail-open gating",
    );
  }
});

test("main npm releases publish before pushing the tag", () => {
  const rootManifest = JSON.parse(readFileSync(new URL("package.json", repoRoot), "utf8"));
  assert.match(rootManifest.scripts["release:publish"], /scripts\/publish-release-packages\.mjs/);
  assert.match(
    rootManifest.scripts["release:publish:beta"],
    /scripts\/publish-release-packages\.mjs --beta/,
  );
  assert.match(
    rootManifest.scripts["release:ship"],
    /^node scripts\/push-current-release-tag\.mjs --check && npm run release:publish && npm run release:push$/,
  );
  assert.match(
    rootManifest.scripts["release:ship:beta"],
    /^node scripts\/push-current-release-tag\.mjs --check && npm run release:publish:beta && npm run release:push$/,
  );
  assert.ok(!PUBLISH_WORKSPACES.includes("@getpaseo/workflows"));
});

test("published npm packages declare and ship the repository license", () => {
  const rootManifest = JSON.parse(readFileSync(new URL("package.json", repoRoot), "utf8"));
  const workspaceArgs = PUBLISH_WORKSPACES.map((workspace) => `--workspace=${workspace}`);
  const packOutput = JSON.parse(
    execFileSync("npm", ["pack", "--dry-run", "--ignore-scripts", "--json", ...workspaceArgs], {
      cwd: repoRoot,
      encoding: "utf8",
    }),
  );
  // npm 12 keys pack results by package name; earlier versions return an array.
  const packed = Array.isArray(packOutput) ? packOutput : Object.values(packOutput);
  const manifests = new Map(
    rootManifest.workspaces.map((workspace) => {
      const directory = new URL(`${workspace}/`, repoRoot);
      const manifest = JSON.parse(readFileSync(new URL("package.json", directory), "utf8"));
      return [manifest.name, { directory, manifest }];
    }),
  );
  assert.deepEqual(packed.map(({ name }) => name).sort(), [...PUBLISH_WORKSPACES].sort());
  const repositoryLicense = readFileSync(new URL("LICENSE", repoRoot), "utf8");
  for (const { name, files } of packed) {
    const { directory, manifest } = manifests.get(name);
    assert.equal(manifest.license, "Apache-2.0", name);
    const licensePaths = files.filter(({ path }) => path === "LICENSE").map(({ path }) => path);
    assert.deepEqual(licensePaths, ["LICENSE"], name);
    assert.equal(readFileSync(new URL("LICENSE", directory), "utf8"), repositoryLicense, name);
  }
});

test("focused contracts stay inside existing required checks", () => {
  const jobs = jobBlocks(readFileSync(ciWorkflowPath, "utf8"));
  const changes = jobs.get("changes")?.join("\n") ?? "";
  const server = jobs.get("server-tests-ubuntu")?.join("\n") ?? "";
  const desktop = jobs.get("desktop-tests-ubuntu")?.join("\n") ?? "";

  assert.match(changes, /scripts\/ci-workflow\.test\.mjs/);
  assert.doesNotMatch(changes, /Install dependencies|npm run build/);

  assert.match(server, /test:hub-cli-contract/);
  assert.match(server, /npm run test --workspace=@getpaseo\/server/);
  assert.ok(!jobs.has("hub-cli-contract"));

  assert.match(desktop, /PASEO_WEB_PLATFORM=electron npm run build:web:export/);
  assert.match(desktop, /E2E_WEB_DIST_DIR: packages\/app\/dist/);
  assert.match(desktop, /test:e2e:renderer/);
  assert.match(desktop, /test:e2e:browser-tabs/);
  assert.match(desktop, /npm run test --workspace=@getpaseo\/desktop/);
  assert.ok(!jobs.has("desktop-browser-bridge"));
  assert.ok(!jobs.has("playwright-desktop"));
});

test("app CI tests the web export without enabling a native build", () => {
  const source = readFileSync(ciWorkflowPath, "utf8");
  const app = jobBlocks(source).get("app-tests").join("\n");
  assert.match(app, /npm run build:app-deps/);
  assert.match(app, /npm run test --workspace=@getpaseo\/app/);
  assert.match(app, /npm run build:web:export && npm run check:web-size/);
  assert.doesNotMatch(source, /test:android|expo prebuild|gradlew|actions\/setup-java/);
});

test("server builds exclude test utilities at every domain depth", () => {
  const tsconfig = JSON.parse(readFileSync(serverTsconfigPath, "utf8"));
  assert.ok(tsconfig.exclude.includes("src/server/**/test-utils/**"));
  assert.ok(!tsconfig.exclude.includes("src/server/test-utils/**"));
});

test("PR routing declares stable behavior ownership", () => {
  const filters = loadFilters(filtersPath);
  assert.deepEqual(filters, {
    routing: [".github/ci-paths.yml"],
    workspace: [
      ".mise.toml",
      ".tool-versions",
      "package.json",
      "package-lock.json",
      "patches/**",
      "scripts/**",
      "tsconfig.json",
      "tsconfig.base.json",
      "vitest.config.ts",
    ],
    ci: [".github/actions/**", ".github/workflows/ci.yml"],
    format: [
      ".agents/**/*.{cjs,css,html,js,json,jsonc,jsx,md,mjs,ts,tsx,yaml,yml}",
      ".github/**/*.{cjs,css,html,js,json,jsonc,jsx,md,mjs,ts,tsx,yaml,yml}",
      "**/*.{cjs,css,html,js,json,jsonc,jsx,md,mjs,ts,tsx,yaml,yml}",
      "packages/expo-two-way-audio/**",
    ],
    quality: ["**/*.{cjs,js,json,jsx,mjs,ts,tsx}", "packages/expo-two-way-audio/**"],
    hub: ["packages/cli/src/commands/hub/**", "packages/server/src/server/hub/**"],
    server: ["plugins/**", "packages/server/**", "packages/app/e2e/support/fixtures/recording.*"],
    desktop: [
      "packages/desktop/**",
      "packages/app/src/desktop/**",
      "packages/app/src/**/*.electron.{ts,tsx}",
      "packages/server/src/server/browser-tools/**",
      "packages/app/e2e/support/**",
      "packages/app/*config.{cjs,js,ts}",
      "packages/app/package.json",
      "packages/react-native-enriched-markdown/**",
    ],
    app: [
      "packages/app/**",
      "packages/expo-two-way-audio/**",
      "packages/react-native-enriched-markdown/**",
    ],
    sdk: [
      "packages/plugin/**",
      "plugin-examples/**",
      "public-docs/plugins/**",
      "skills/paseo-plugin/**",
      "packages/client/**",
      "packages/highlight/**",
      "packages/protocol/**",
      "packages/workflows/**",
    ],
    browser: [
      "packages/server/src/server/agent/provider-snapshot-manager.ts",
      "packages/server/src/server/session/provider/provider-catalog-session.ts",
      "packages/client/src/compat/normalize-provider-models.ts",
      "packages/protocol/src/client-capabilities.ts",
      "packages/server/src/server/agent/provider-registry.ts",
      "packages/server/src/server/agent/agent-sdk-types.ts",
      "packages/server/src/server/agent/providers/codex-app-server-agent.ts",
      "packages/server/src/server/agent/providers/claude/agent.ts",
      "packages/server/src/server/agent/plugin-provider.ts",
      "packages/server/src/server/plugins/{index,managed-source,plugin-process,plugin-process-protocol,runtime}.ts",
      "packages/server/src/executable-resolution/**",
      "packages/plugin/src/server/provider.ts",
      "packages/app/src/!(desktop)/**",
      "packages/app/e2e/browser/**",
      "packages/app/e2e/support/**",
      "packages/app/assets/**",
      "packages/app/public/**",
      "packages/app/index.ts",
      "packages/app/*config.{cjs,js,ts}",
      "packages/app/package.json",
      "packages/react-native-enriched-markdown/**",
    ],
    relay: ["packages/relay/**"],
    website: [
      "packages/website/**",
      "packages/protocol/**",
      "public-docs/**",
      "CHANGELOG.md",
      "CHANGELOG.zh-CN.md",
      "README*.md",
      "assets/brand/**",
      "packages/app/assets/images/editor-apps/finder.png",
    ],
    cli: ["packages/cli/**", "packages/server/**", "packages/plugin/**", "plugins/**"],
  });
});

test("cross-package invariants live in the suite that owns them", () => {
  const cliTests = filesUnder("packages/cli", (path) => path.endsWith(".test.ts"));
  assert.ok(cliTests.length > 0);
  for (const path of cliTests) {
    assert.doesNotMatch(
      readFileSync(new URL(path, repoRoot), "utf8"),
      /server\/src\/server\/test-utils/,
      path,
    );
  }

  const protocolWireCompatibility = new URL(
    "packages/protocol/src/messages.wire-compat.test.ts",
    repoRoot,
  );
  assert.match(readFileSync(protocolWireCompatibility, "utf8"), /wire schema compatibility/);
});

test("browser and desktop tests have exclusive, directory-owned suites", () => {
  const filters = loadFilters(filtersPath);
  const browserSpecs = filesUnder("packages/app/e2e", (path) => path.endsWith(".spec.ts"));
  const desktopSpecs = filesUnder("packages/desktop/e2e", (path) => path.endsWith(".spec.ts"));

  assert.ok(browserSpecs.length > 0);
  assert.ok(desktopSpecs.length > 0);
  assert.ok(browserSpecs.every((path) => path.startsWith("packages/app/e2e/browser/")));
  assert.ok(desktopSpecs.every((path) => path.startsWith("packages/desktop/e2e/")));

  const desktopPackage = JSON.parse(readFileSync(desktopPackagePath, "utf8"));
  assert.match(desktopPackage.scripts.test, /--exclude ["']e2e\/\*\*["']/);

  for (const path of browserSpecs) {
    assert.doesNotMatch(
      readFileSync(new URL(path, repoRoot), "utf8"),
      /paseoDesktop|injectDesktopBridge/,
    );
  }
  for (const path of desktopSpecs) {
    assert.ok(path.startsWith("packages/desktop/e2e/"));
  }

  const routingSource = readFileSync(filtersPath, "utf8");
  assert.doesNotMatch(routingSource, /desktop_bridge|playwright_desktop|browser-\*|browser-\*\//);
  assert.deepEqual(filters.desktop, [
    "packages/desktop/**",
    "packages/app/src/desktop/**",
    "packages/app/src/**/*.electron.{ts,tsx}",
    "packages/server/src/server/browser-tools/**",
    "packages/app/e2e/support/**",
    "packages/app/*config.{cjs,js,ts}",
    "packages/app/package.json",
    "packages/react-native-enriched-markdown/**",
  ]);
  assert.deepEqual(filters.browser, [
    "packages/server/src/server/agent/provider-snapshot-manager.ts",
    "packages/server/src/server/session/provider/provider-catalog-session.ts",
    "packages/client/src/compat/normalize-provider-models.ts",
    "packages/protocol/src/client-capabilities.ts",
    "packages/server/src/server/agent/provider-registry.ts",
    "packages/server/src/server/agent/agent-sdk-types.ts",
    "packages/server/src/server/agent/providers/codex-app-server-agent.ts",
    "packages/server/src/server/agent/providers/claude/agent.ts",
    "packages/server/src/server/agent/plugin-provider.ts",
    "packages/server/src/server/plugins/{index,managed-source,plugin-process,plugin-process-protocol,runtime}.ts",
    "packages/server/src/executable-resolution/**",
    "packages/plugin/src/server/provider.ts",
    "packages/app/src/!(desktop)/**",
    "packages/app/e2e/browser/**",
    "packages/app/e2e/support/**",
    "packages/app/assets/**",
    "packages/app/public/**",
    "packages/app/index.ts",
    "packages/app/*config.{cjs,js,ts}",
    "packages/app/package.json",
    "packages/react-native-enriched-markdown/**",
  ]);
});

test("CI and desktop packaging verify release branches isolated from main traffic", () => {
  const ciTrigger = readFileSync(ciWorkflowPath, "utf8").split("jobs:", 1)[0];
  assert.match(ciTrigger, /push:\s*\n\s+branches: \[main, "release\/\*\*"\]/);

  const source = readFileSync(desktopPackagesWorkflowPath, "utf8");
  const trigger = source.split("jobs:", 1)[0];
  assert.match(trigger, /push:\s*\n\s+branches: \[main, "release\/\*\*"\]/);
  assert.match(trigger, /^\s+workflow_dispatch:/m);
  assert.match(trigger, /pull_request:\s*\n\s+paths:/);
  assert.match(trigger, /- "packages\/desktop\/\*\*"/);
  assert.doesNotMatch(source, /dorny\/paths-filter/);
  for (const action of ["actions/checkout", "actions/setup-node", "actions/upload-artifact"]) {
    assert.match(source, new RegExp(`${action}@[0-9a-f]{40} # v\\d+\\.\\d+\\.\\d+`));
  }
});

test("website tests run in their own website-gated job without blocking typecheck", () => {
  const jobs = jobBlocks(readFileSync(ciWorkflowPath, "utf8"));
  const typecheck = jobs.get("typecheck").join("\n");
  const website = jobs.get("website-tests").join("\n");

  assert.match(typecheck, /^    runs-on: ubuntu-latest$/m);
  assert.doesNotMatch(typecheck, /playwright|website-browser-debs|packages\/website/);

  assert.match(website, /^    runs-on: ubuntu-24\.04$/m);
  assert.match(website, /run: npm run build:protocol$/m);
  assert.match(website, /run: npx vitest run packages\/website\/src --bail=1$/m);
  assert.match(website, /npx playwright install --with-deps chromium webkit/);
  assert.match(website, /run: npm run test:e2e --workspace=@getpaseo\/website$/m);
  assert.match(website, /name: website-playwright-results/);
});

test("eight Playwright shards share three-worker coverage", () => {
  const source = readFileSync(ciWorkflowPath, "utf8");
  const jobs = jobBlocks(source);
  const webBundle = jobs.get("web-bundle")?.join("\n") ?? "";
  assert.match(webBundle, /^    needs: changes$/m);
  assert.match(webBundle, /cd packages\/app && PASEO_WEB_PROFILING=1 npm run build:web:export/);
  assert.match(webBundle, /name: e2e-build-outputs/);
  for (let shard = 1; shard <= 8; shard++) {
    const job = jobs.get(`playwright-${shard}`).join("\n");
    assert.match(job, /^    needs: \[changes, web-bundle\]$/m);
    assert.doesNotMatch(
      job,
      /needs\.web-bundle\.result == 'success'/,
      "required Playwright checks must fail rather than skip when web-bundle fails",
    );
    assert.match(job, new RegExp(`PLAYWRIGHT_SHARD: "${shard}/8"`));
    assert.match(job, new RegExp(`PLAYWRIGHT_ARTIFACT: "${shard}"`));
    assert.match(
      job,
      shard === 1 ? /steps: &playwright_test_steps/ : /steps: \*playwright_test_steps/,
    );
  }
  const shared = jobs.get("playwright-1").join("\n");
  assert.match(shared, /if: \$\{\{ needs\.web-bundle\.result != 'success' \}\}/);
  assert.match(shared, /E2E_WORKERS: "3"/);
  assert.match(shared, /E2E_WEB_DIST_DIR: packages\/app\/dist/);
  const weights = /PWTEST_SHARD_WEIGHTS: "([\d:]+)"/.exec(shared)[1].split(":").map(Number);
  assert.equal(weights.length, 8);
  assert.ok(weights.every((weight) => weight > 0));
  assert.match(shared, /npm run test:e2e --workspace=@getpaseo\/app -- --shard=/);

  // No fan-in result job: a gate needs its own runner and under contention it
  // queued 8m08s behind the last shard. Required checks name the shards directly.
  assert.equal(jobs.has("playwright"), false);
});

test("quality preserves commands and routes each domain independently after failures", () => {
  const jobs = jobBlocks(readFileSync(ciWorkflowPath, "utf8"));
  const quality = jobs.get("quality").join("\n");
  assert.doesNotMatch(quality, /^\s+continue-on-error:/m);
  const commands = {
    format: ["npm run format:check"],
    quality: [
      "npm exec --no -- lockfile-lint --path package-lock.json --type npm --allowed-hosts npm --validate-https --validate-integrity",
      "npm run lint",
      "node --test scripts/oxlint/paseo-plugin.test.mjs",
    ],
    relay: ["npm run build:relay", "npm run test --workspace=@getpaseo/relay"],
    sdk: [
      "npm run build:relay",
      "npm run build:protocol && npm run build:dist --workspace=@getpaseo/client",
      "npm run build:plugin",
      "npm run test --workspace=@getpaseo/plugin",
      "npm run test --workspace=@getpaseo/protocol",
      "npm run test --workspace=@getpaseo/client",
      "npm run test --workspace=@getpaseo/highlight",
      "npm run build:workflows",
      "npm run test --workspace=@getpaseo/workflows",
      "npm run typecheck:examples --workspace=@getpaseo/client",
    ],
  };
  const checks = [...quality.matchAll(/        if: \$\{\{ (.+) \}\}\n        run: (.+)/g)];
  const domains = Object.keys(commands);
  function accepts(expression, outputs, { cancelled = false, installed = true } = {}) {
    // Prior checks have failed: success() is false. Explicit !cancelled() must
    // override Actions' default success condition so later domains still run.
    assert.match(expression, /!cancelled\(\)/);
    return runInNewContext(expression, {
      needs: { changes: { outputs } },
      steps: { install: { outcome: installed ? "success" : "failure" } },
      cancelled: () => cancelled,
      success: () => false,
    });
  }
  const disabled = { full: "false", ...Object.fromEntries(domains.map((key) => [key, "false"])) };
  const jobCondition = /    if: \$\{\{ (.+) \}\}/.exec(quality)[1];
  assert.equal(accepts(jobCondition, disabled), false);
  for (const selected of domains) {
    const outputs = { ...disabled, [selected]: "true" };
    assert.equal(accepts(jobCondition, outputs), true);
    for (const [, expression, command] of checks) {
      assert.equal(accepts(expression, outputs), commands[selected].includes(command), command);
    }
  }
  const allCommands = [...new Set(Object.values(commands).flat())].sort();
  for (const [outputs, expected] of [
    [
      { ...disabled, relay: "true", sdk: "true" },
      [...new Set([...commands.relay, ...commands.sdk])].sort(),
    ],
    [{ ...disabled, full: "true" }, allCommands],
    [{}, allCommands],
  ]) {
    const selected = checks
      .filter(([, expression]) => accepts(expression, outputs))
      .map(([, , command]) => command);
    assert.ok(selected.indexOf(commands.relay[0]) < selected.indexOf(commands.relay[1]));
    assert.ok(selected.indexOf(commands.relay[0]) < selected.indexOf(commands.sdk[1]));
    assert.deepEqual(selected.sort(), expected);
  }
  for (const [, expression] of checks) {
    assert.equal(accepts(expression, {}, { cancelled: true }), false);
    assert.equal(accepts(expression, {}, { installed: false }), false);
  }
  assert.equal(accepts(jobCondition, {}, { cancelled: true }), false);
});

test("Linux server checks route the full suite and the Hub-only contract independently", () => {
  const jobs = jobBlocks(readFileSync(ciWorkflowPath, "utf8"));
  const server = jobs.get("server-tests-ubuntu").join("\n");
  const condition = /    if: \$\{\{ (.+) \}\}/.exec(server)[1];
  function stepCondition(command) {
    const steps = [...server.matchAll(/        if: \$\{\{ (.+) \}\}\n        run: (.+)/g)];
    const step = steps.find(([, , run]) => run === command);
    assert.ok(step, `missing routed Linux check: ${command}`);
    return step[1];
  }
  function selected(expression, outputs, cancelled = false) {
    return runInNewContext(expression, {
      needs: { changes: { outputs } },
      cancelled: () => cancelled,
    });
  }
  const suite = stepCondition("npm run test --workspace=@getpaseo/server");
  const plugins = stepCondition("npm run test --workspace=@getpaseo/builtin-plugins");
  const hub = stepCondition("npm run test:hub-cli-contract --workspace=@getpaseo/server");
  for (const [outputs, fullSuite, hubOnly] of [
    [{ full: "true", server: "false", hub: "false" }, true, false],
    [{ full: "false", server: "true", hub: "false" }, true, false],
    [{ full: "false", server: "false", hub: "true" }, false, true],
    [{ full: "false", server: "false", hub: "false" }, false, false],
    [{}, true, false],
  ]) {
    assert.equal(selected(condition, outputs), fullSuite || hubOnly);
    assert.equal(selected(suite, outputs), fullSuite);
    assert.equal(selected(plugins, outputs), fullSuite);
    assert.equal(selected(hub, outputs), hubOnly);
    assert.equal(selected(condition, outputs, true), false);
  }
});

test("desktop release creates and publishes only the Linux manifest", () => {
  const workflow = readFileSync(new URL(".github/workflows/desktop-release.yml", repoRoot), "utf8");
  assert.match(workflow, /mkdir -p release-manifests\s*\n\s+cd release-manifests/);
  assert.match(workflow, /expected_manifests=\(\s+"\$\{RELEASE_CHANNEL\}-linux\.yml"\s+\)/);
  assert.ok(jobBlocks(workflow).has("publish-linux"));
});

test("desktop release stamps an 18-hour rollout on a tag push and by default on a manual run", () => {
  const workflow = readFileSync(new URL(".github/workflows/desktop-release.yml", repoRoot), "utf8");
  const manualRunDefault = /\n {6}rollout_hours:\n(?: {8}.*\n)*? {8}default: "(\d+)"/.exec(
    workflow,
  );
  const tagPushDefault =
    /\n {2}ROLLOUT_HOURS: \$\{\{.*inputs\.rollout_hours \|\| '(\d+)' \}\}/.exec(workflow);

  assert.equal(manualRunDefault?.[1], "18");
  assert.equal(tagPushDefault?.[1], "18");
});

test("workflows use only Linux runners and exclude unsupported deployment targets", () => {
  for (const path of filesUnder(".github/workflows", (candidate) => /\.ya?ml$/.test(candidate))) {
    assert.doesNotMatch(
      path,
      /\/(?:docker|nix(?:-update-hash)?|deploy-relay|android-apk-release|.*fdroid.*|nightly(?:-ios)?|gpui-nightly|release-ios-beta|npm-release)\.ya?ml$/,
    );
    const lines = readFileSync(new URL(path, repoRoot), "utf8").match(/^\s+runs-on:.*$/gm) ?? [];
    for (const line of lines) {
      assert.match(line, /^\s+runs-on: ubuntu-(?:latest|\d{2}\.\d{2})$/, path);
    }
  }
});

test("GitHub Actions are pinned to full commit SHAs", () => {
  for (const path of filesUnder(".github/workflows", (candidate) => candidate.endsWith(".yml"))) {
    const source = readFileSync(new URL(path, repoRoot), "utf8");
    for (const match of source.matchAll(/^\s*(?:-\s*)?uses:\s*(\S+)/gm)) {
      if (match[1].startsWith("./")) continue;
      assert.match(match[1], /@[0-9a-f]{40}$/, `${path}: ${match[1]}`);
    }
  }
});

test("desktop release verifies the built commit, publishes Linux checksums, and attests binaries", () => {
  const workflow = readFileSync(new URL(".github/workflows/desktop-release.yml", repoRoot), "utf8");
  const jobs = jobBlocks(workflow);
  assert.deepEqual([...jobs.keys()], ["create-release", "publish-linux", "finalize-rollout"]);
  const publish = jobs.get("publish-linux").join("\n");
  assert.match(publish, /git rev-parse HEAD.*GITHUB_SHA/);
  assert.match(publish, /id-token: write/);
  assert.match(publish, /attestations: write/);
  assert.match(publish, /actions\/attest-build-provenance@[a-f0-9]{40}/);
  assert.match(publish, /release-checksums\.mjs.*SHA256SUMS-desktop-linux\.txt/);
  assert.doesNotMatch(publish, /release\/\*\.(?:dmg|zip|exe)\b/);
  for (const extension of ["AppImage", "deb", "rpm", "tar.gz"]) {
    assert.ok(publish.includes(`release/*.${extension}`));
  }
  const steps = [
    "git rev-parse HEAD",
    "release-checksums.mjs",
    "upload-release-assets.mjs",
    "attest-build-provenance",
  ];
  const positions = steps.map((step) => publish.indexOf(step));
  assert.ok(positions.every((position) => position >= 0));
  assert.deepEqual(
    positions,
    positions.toSorted((a, b) => a - b),
  );

  const ci = readFileSync(ciWorkflowPath, "utf8");
  assert.match(ci, /Validate CI contracts[\s\S]*scripts\/release-checksums\.test\.mjs/);
});

test("desktop rollout validates the release tag before changing manifests", () => {
  const jobs = jobBlocks(
    readFileSync(new URL(".github/workflows/desktop-release.yml", repoRoot), "utf8"),
  );
  for (const [name, nextStep] of [
    ["publish-linux", "attest-build-provenance"],
    ["finalize-rollout", "gh release delete-asset"],
  ]) {
    const source = jobs.get(name).join("\n");
    assert.match(source, /git rev-parse --verify.*SOURCE_TAG/);
    assert.ok(source.indexOf("git rev-parse --verify") < source.indexOf(nextStep));
  }
});
