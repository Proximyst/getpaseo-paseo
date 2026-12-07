import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createNodeEntrypointInvocation } from "./runtime-paths";

const mocks = vi.hoisted(() => ({
  existsSync: vi.fn(),
  app: {
    isPackaged: true,
  },
}));

vi.mock("node:fs", () => ({
  existsSync: mocks.existsSync,
  readFileSync: vi.fn(),
}));

vi.mock("electron", () => ({
  app: mocks.app,
}));

vi.mock("electron-log/main", () => ({
  default: { warn: vi.fn() },
}));

const originalExecPath = process.execPath;
const originalResourcesPath = process.resourcesPath;

function setProcessRuntime(input: { execPath: string; resourcesPath?: string }): void {
  Object.defineProperty(process, "execPath", {
    configurable: true,
    value: input.execPath,
  });
  Object.defineProperty(process, "resourcesPath", {
    configurable: true,
    value: input.resourcesPath,
  });
}

describe("runtime-paths", () => {
  beforeEach(() => {
    mocks.app.isPackaged = true;
    mocks.existsSync.mockReturnValue(true);
    setProcessRuntime({
      execPath: "/opt/Paseo/Paseo.bin",
      resourcesPath: "/opt/Paseo/resources",
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    setProcessRuntime({
      execPath: originalExecPath,
      resourcesPath: originalResourcesPath,
    });
  });

  it("uses the current Electron executable and the unpacked runner for packaged daemon node launches", () => {
    const invocation = createNodeEntrypointInvocation({
      entrypoint: { entryPath: "/opt/Paseo/resources/app.asar/daemon.js", execArgv: [] },
      argvMode: "bare",
      args: ["--example"],
      baseEnv: {},
    });
    expect(invocation.command).toBe("/opt/Paseo/Paseo.bin");
    expect(invocation.args).toEqual([
      "--disable-warning=DEP0040",
      "/opt/Paseo/resources/app.asar.unpacked/dist/daemon/node-entrypoint-runner.js",
      "bare",
      "/opt/Paseo/resources/app.asar/daemon.js",
      "--example",
    ]);
    expect(invocation.env).toEqual({ ELECTRON_RUN_AS_NODE: "1", PASEO_NODE_ENV: "production" });
  });
});
