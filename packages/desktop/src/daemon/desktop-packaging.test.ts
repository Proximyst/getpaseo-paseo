import { spawnSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const packageRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

function writeExecutable(filePath: string, contents: string): void {
  writeFileSync(filePath, contents, "utf8");
  chmodSync(filePath, 0o755);
}

function createFakeLinuxBundle(name: "Paseo" | "Paseo.bin"): {
  root: string;
  shimPath: string;
  launcherPath: string;
} {
  const root = mkdtempSync(join(tmpdir(), "paseo-cli-shim-test-"));
  const shimPath = join(root, "resources", "bin", "paseo");
  const launcherPath = join(root, "paseo");
  mkdirSync(dirname(shimPath), { recursive: true });
  copyFileSync(join(packageRoot, "bin", "paseo"), shimPath);
  chmodSync(shimPath, 0o755);
  symlinkSync("resources/bin/paseo", launcherPath);
  writeExecutable(
    join(root, name),
    [
      "#!/bin/sh",
      'printf "runtime=%s env=%s/%s cli=%s\\n" "${0##*/}" "$ELECTRON_RUN_AS_NODE" "$PASEO_NODE_ENV" "$PASEO_CLI"',
      'printf "args=%s\\n" "$*"',
      "",
    ].join("\n"),
  );
  if (name === "Paseo.bin") {
    writeExecutable(join(root, "Paseo"), "#!/bin/sh\necho desktop-launcher\n");
  }
  return { root, shimPath, launcherPath };
}

describe("desktop packaging", () => {
  it("packages only Linux targets and publishes the updater through the fork", () => {
    const config = readFileSync(join(packageRoot, "electron-builder.yml"), "utf8");

    expect(config).toContain("beforePack: ./scripts/check-platform.js");
    expect(config).toContain("  owner: Proximyst\n  repo: getpaseo-paseo");
    expect(config).toContain("  target:\n    - AppImage\n    - deb\n    - rpm\n    - tar.gz");
    expect(config).toContain('artifactName: "Paseo-${arch}.${ext}"');
    expect(config).toContain("from: bin/paseo\n      to: bin/paseo");
    expect(config).not.toMatch(/^(mac|dmg|win|nsis):/m);
    expect(config).not.toMatch(/entitlements|notarize|afterSign/);
  });

  it("unpacks server zsh shell integration files for external shells", () => {
    const config = readFileSync(join(packageRoot, "electron-builder.yml"), "utf8");

    expect(config).toContain(
      "node_modules/@getpaseo/server/dist/server/terminal/shell-integration/**/*",
    );
    expect(config).not.toContain(
      "node_modules/@getpaseo/server/dist/src/terminal/shell-integration/**/*",
    );
  });

  it("excludes package debug/source files from the packaged app", () => {
    const config = readFileSync(join(packageRoot, "electron-builder.yml"), "utf8");

    expect(config).toContain("!**/*.map");
    expect(config).toContain("!node_modules/@getpaseo/*/src/**");
    expect(config).toContain("!node_modules/@getpaseo/**/*.test.*");
    expect(config).toContain("!node_modules/@getpaseo/**/*.spec.*");
  });

  it("excludes the bundled daemon web UI from the packaged app", () => {
    const config = readFileSync(join(packageRoot, "electron-builder.yml"), "utf8");

    expect(config).toContain("!node_modules/@getpaseo/server/dist/server/web-ui/**");
  });

  it("uses the server skill catalog without a duplicate desktop resource", () => {
    const config = readFileSync(join(packageRoot, "electron-builder.yml"), "utf8");
    const serverPackage = readFileSync(join(packageRoot, "..", "server", "package.json"), "utf8");

    expect(config).not.toContain("from: ../../skills");
    expect(serverPackage).toContain("fs.rmSync('dist/server/skills',{recursive:true,force:true})");
    expect(serverPackage).toContain("fs.cpSync('../../skills','dist/server/skills'");
  });

  it("registers Paseo agent links with the operating system", () => {
    const config = readFileSync(join(packageRoot, "electron-builder.yml"), "utf8");

    expect(config).toContain("name: Paseo agent link");
    expect(config).toContain("- paseo");
  });

  // electron-builder packs production dependencies declared in package.json into
  // app.asar. Runtime code in runtime-paths.ts and bin/paseo dynamically resolves
  // these workspace packages by string, so static analysis (TypeScript, Knip) cannot
  // see the link. If a runtime-required workspace dep is dropped from
  // dependencies, the build still succeeds but ships a broken bundle. This
  // assertion is the safety net.
  it("declares all workspace packages required at runtime", () => {
    const pkg = JSON.parse(readFileSync(join(packageRoot, "package.json"), "utf8")) as {
      dependencies?: Record<string, string>;
    };
    const deps = pkg.dependencies ?? {};

    for (const required of ["@getpaseo/cli", "@getpaseo/server"]) {
      expect(deps[required], `${required} must be declared in dependencies`).toBe("*");
    }
  });

  it.each(["Paseo", "Paseo.bin"] as const)(
    "launches the bundled CLI from a symlink through %s",
    (name) => {
      const bundle = createFakeLinuxBundle(name);
      try {
        const result = spawnSync(bundle.launcherPath, ["--version"], { encoding: "utf8" });
        expect(result.status).toBe(0);
        expect(result.stdout).toContain(`runtime=${name} env=1/production cli=${bundle.shimPath}`);
        expect(result.stdout).toContain("app.asar.unpacked/dist/daemon/node-entrypoint-runner.js");
        expect(result.stdout).toContain("node-script");
        expect(result.stdout).toContain("app.asar/node_modules/@getpaseo/cli/dist/index.js");
        expect(result.stdout).toContain("--version");
        expect(result.stdout).not.toContain("desktop-launcher");
      } finally {
        rmSync(bundle.root, { recursive: true, force: true });
      }
    },
  );
});

it("installs the Linux helper as root-owned 4755 regardless of root's namespace access", () => {
  const config = readFileSync(join(packageRoot, "electron-builder.yml"), "utf8");
  expect(config).toContain("afterInstall: scripts/linux-sandbox/after-install.tpl");
  const installer = readFileSync(
    join(packageRoot, "scripts/linux-sandbox/after-install.tpl"),
    "utf8",
  );
  expect(installer).not.toContain("unshare");
  expect(installer).toContain("chown root:root '/opt/${sanitizedProductName}/chrome-sandbox'");
  expect(installer).toContain("chmod 4755 '/opt/${sanitizedProductName}/chrome-sandbox'");
  expect(installer).not.toContain("chmod 0755");
});
