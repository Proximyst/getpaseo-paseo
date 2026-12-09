import { access, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createOmpStatsService } from "./omp-stats.js";

const dispose: Array<() => Promise<void>> = [];
afterEach(async () => {
  vi.unstubAllEnvs();
  for (let cleanup = dispose.pop(); cleanup; cleanup = dispose.pop()) await cleanup();
});

async function startFixture(mode: string, lifetimeMs?: number) {
  const root = await mkdtemp(join(tmpdir(), "paseo-omp-stats-test-"));
  dispose.push(() => rm(root, { recursive: true, force: true }));
  const command = join(root, "omp-fixture");
  const discoveryPath = join(root, "discovery.json");
  const promptPath = join(root, "prompt.json");
  await writeFile(
    command,
    `#!/usr/bin/env node
const { writeFileSync } = require("node:fs");
const { createInterface } = require("node:readline");
const mode = ${JSON.stringify(mode)};
const send = (frame, cb) => process.stdout.write(JSON.stringify(frame) + "\\n", cb);
const lines = createInterface({ input: process.stdin });
if (mode === "unresponsive") lines.on("close", () => setInterval(() => {}, 1000));
lines.on("line", (line) => {
  const { id, type, message } = JSON.parse(line);
  if (type === "get_available_commands") {
    writeFileSync(${JSON.stringify(discoveryPath)}, JSON.stringify({
      cwd: process.cwd(), pid: process.pid, args: process.argv.slice(2)
    }));
    if (mode === "crash") {
      process.stderr.write("Fixture failed to start\\n", () => process.exit(1));
      return;
    }
    if (mode === "starting") return;
    send({ type: "response", id, command: type, success: true, data: {
      commands: [{ name: "stats", source: mode === "unsupported" ? "extension" : "builtin" }]
    } });
  } else if (type === "prompt") {
    writeFileSync(${JSON.stringify(promptPath)}, JSON.stringify(message));
    if (mode === "command-output-error") {
      send({ type: "command_output", text: "Stats dashboard failed: bind failed" });
    }
    if (mode === "prompt-error") {
      send({ type: "response", id, command: type, success: true });
      send({ type: "prompt_result", id, status: "error", agentInvoked: false,
        error: { message: "Dashboard launch rejected" } });
      return;
    }
    send({ type: "response", id, command: type, success: true, data: { agentInvoked: false } }, () => {
      if (mode === "natural") process.exit(0);
    });
  }
});`,
    { mode: 0o700 },
  );
  vi.stubEnv("OMP_COMMAND", command);
  const changes: Array<{ active: boolean; error?: string }> = [];
  const service = createOmpStatsService({ onChange: (event) => changes.push(event), lifetimeMs });
  dispose.push(service.shutdown);
  service.toggle();
  const discovery = await vi.waitFor(async () => {
    return JSON.parse(await readFile(discoveryPath, "utf8")) as {
      cwd: string;
      pid: number;
      args: string[];
    };
  });
  return { service, changes, discovery, promptPath };
}

async function expectClosed({ service, discovery }: Awaited<ReturnType<typeof startFixture>>) {
  await vi.waitFor(() => expect(service.isActive()).toBe(false), { timeout: 2500 });
  await expect(access(discovery.cwd)).rejects.toMatchObject({ code: "ENOENT" });
  expect(() => process.kill(discovery.pid, 0)).toThrow(/ESRCH/);
}

describe("desktop Oh My Pi stats", () => {
  it("keeps RPC open until the second click and kills a child that ignores EOF", async () => {
    const fixture = await startFixture("unresponsive");
    expect(fixture.discovery.args).toEqual(["--mode", "rpc", "--no-session", "--no-ui"]);
    await vi.waitFor(async () => {
      await expect(readFile(fixture.promptPath, "utf8")).resolves.toBe('"/stats --port 0"');
    });
    expect(fixture.service.isActive()).toBe(true);
    fixture.service.toggle();
    expect(fixture.service.isActive()).toBe(true);
    await expectClosed(fixture);
    expect(fixture.changes).toEqual([{ active: true }, { active: false }]);
  });

  it("stops during startup without sending a prompt", async () => {
    const fixture = await startFixture("starting");
    await Promise.all([fixture.service.stop(), fixture.service.stop()]);
    await expectClosed(fixture);
    await expect(access(fixture.promptPath)).rejects.toMatchObject({ code: "ENOENT" });
    expect(fixture.changes).toEqual([{ active: true }, { active: false }]);
  });

  it("ends the session at the scaled lease deadline without a second click", async () => {
    const fixture = await startFixture("running", 1000);
    await vi.waitFor(() => access(fixture.promptPath));
    await expectClosed(fixture);
    expect(fixture.changes).toEqual([{ active: true }, { active: false }]);
  });

  it("cleans up after a natural successful exit", async () => {
    const fixture = await startFixture("natural");
    await expectClosed(fixture);
    expect(fixture.changes).toEqual([{ active: true }, { active: false }]);
  });

  it("awaits cleanup on shutdown and rejects further launches", async () => {
    const fixture = await startFixture("starting");
    await fixture.service.shutdown();
    fixture.service.toggle();
    await expectClosed(fixture);
    expect(fixture.changes).toEqual([{ active: true }, { active: false }]);
  });

  it("never prompts when discovery only advertises a non-builtin stats command", async () => {
    const fixture = await startFixture("unsupported");
    await expectClosed(fixture);
    await expect(access(fixture.promptPath)).rejects.toMatchObject({ code: "ENOENT" });
    expect(fixture.changes.at(-1)).toEqual({
      active: false,
      error: expect.stringContaining("does not support the built-in /stats"),
    });
  });

  it.each([
    ["crash", "Fixture failed to start"],
    ["command-output-error", "Stats dashboard failed: bind failed"],
    ["prompt-error", "Dashboard launch rejected"],
  ])("reports and cleans up after %s", async (mode, error) => {
    const fixture = await startFixture(mode);
    await expectClosed(fixture);
    expect(fixture.changes.at(-1)).toEqual({ active: false, error });
  });
});
