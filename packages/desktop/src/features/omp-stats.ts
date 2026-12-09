import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";

const STATS_LIFETIME_MS = 5 * 60 * 1000;
const SHUTDOWN_GRACE_MS = 1000;
const DISCOVERY_ID = "stats-commands";
const PROMPT_ID = "stats-prompt";

interface StatsChange {
  active: boolean;
  error?: string;
}

export interface OmpStatsService {
  isActive(): boolean;
  toggle(): void;
  stop(): Promise<void>;
  shutdown(): Promise<void>;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object"
    ? (value as Record<string, unknown>)
    : undefined;
}

function readFrame(line: string): Record<string, unknown> | undefined {
  try {
    return asRecord(JSON.parse(line));
  } catch {
    // The executable can print startup diagnostics as well as RPC frames.
    return undefined;
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function runStats(command: string, cwd: string, signal: AbortSignal): Promise<boolean> {
  const child = spawn(command, ["--mode", "rpc", "--no-session", "--no-ui"], { cwd });
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
  let phase: "discovering" | "prompting" | "running" = "discovering";
  let stderr = "";
  let failure: string | undefined;
  let killTimer: NodeJS.Timeout | undefined;

  function closeOutput(): void {
    lines.close();
    child.stdout.destroy();
    child.stderr.destroy();
  }

  function stopChild(): void {
    if (killTimer !== undefined) return;
    if (child.exitCode !== null || child.signalCode !== null) {
      closeOutput();
      return;
    }
    // EOF gives OMP a chance to dispose its in-process dashboard. Signal only
    // this child if it doesn't exit, never the browser or a shared process group.
    child.stdin.end();
    killTimer = setTimeout(() => child.kill("SIGKILL"), SHUTDOWN_GRACE_MS);
  }

  function fail(message: string): void {
    if (signal.aborted || failure !== undefined) return;
    failure = message;
    stopChild();
  }

  function send(frame: object): void {
    child.stdin.write(`${JSON.stringify(frame)}\n`);
  }

  function handleDiscovery(frame: Record<string, unknown>): void {
    if (
      frame.type !== "response" ||
      frame.id !== DISCOVERY_ID ||
      frame.command !== "get_available_commands"
    ) {
      return;
    }
    const commands = asRecord(frame.data)?.commands;
    if (
      frame.success !== true ||
      !Array.isArray(commands) ||
      !commands.some((entry: unknown) => {
        const candidate = asRecord(entry);
        return candidate?.name === "stats" && candidate.source === "builtin";
      })
    ) {
      fail(
        "This version of Oh My Pi does not support the built-in /stats command over RPC. Update Oh My Pi and try again.",
      );
      return;
    }
    phase = "prompting";
    send({ id: PROMPT_ID, type: "prompt", message: "/stats --port 0" });
  }

  function handlePrompt(frame: Record<string, unknown>): void {
    switch (frame.type) {
      case "command_output":
        // OMP can report this failure even when the prompt response indicates local completion.
        if (typeof frame.text === "string" && frame.text.startsWith("Stats dashboard failed:")) {
          fail(frame.text);
        }
        break;
      case "response": {
        if (frame.command !== "prompt" || frame.id !== PROMPT_ID) break;
        const invoked = asRecord(frame.data)?.agentInvoked;
        if (frame.success === false) {
          fail(typeof frame.error === "string" ? frame.error : "The /stats command failed.");
        } else if (invoked === true) {
          fail("Oh My Pi did not run /stats as a local command.");
        } else if (invoked === false) {
          phase = "running";
        }
        break;
      }
      case "prompt_result":
        if (frame.id !== PROMPT_ID) break;
        if (frame.status === "completed" && frame.agentInvoked === false) {
          phase = "running";
        } else {
          const detail = asRecord(frame.error)?.message;
          fail(
            typeof detail === "string" ? detail : "The /stats command did not complete locally.",
          );
        }
        break;
      case "agent_start":
        fail("Oh My Pi did not run /stats as a local command.");
        break;
    }
  }

  return new Promise((resolve, reject) => {
    child.stdin.on("error", (error) => fail(error.message));
    child.stderr.setEncoding("utf8").on("data", (text: string) => {
      stderr = (stderr + text).slice(-4096);
    });
    child.on("error", (error) => fail(error.message));
    child.once("spawn", () => {
      if (signal.aborted) return;
      // OMP queues RPC requests behind startup even if they arrive before ready.
      send({ id: DISCOVERY_ID, type: "get_available_commands" });
    });
    lines.on("line", (line) => {
      if (signal.aborted || failure !== undefined) return;
      const frame = readFrame(line);
      if (!frame) return;
      if (phase === "discovering") handleDiscovery(frame);
      else handlePrompt(frame);
    });
    signal.addEventListener("abort", stopChild, { once: true });
    child.once("exit", () => {
      clearTimeout(killTimer);
      if (signal.aborted || failure !== undefined) closeOutput();
    });
    child.once("close", (code, exitSignal) => {
      clearTimeout(killTimer);
      signal.removeEventListener("abort", stopChild);
      if (failure !== undefined) {
        reject(new Error(failure));
      } else if (!signal.aborted && (code !== 0 || phase !== "running")) {
        reject(
          new Error(
            stderr.trim() ||
              `Oh My Pi exited before the stats session finished (${exitSignal ?? code}).`,
          ),
        );
      } else {
        resolve(phase === "running");
      }
    });
  });
}

export function createOmpStatsService({
  onChange,
  lifetimeMs = STATS_LIFETIME_MS,
}: {
  onChange: (change: StatsChange) => void;
  lifetimeMs?: number;
}): OmpStatsService {
  let session: { stop: AbortController; done: Promise<void> } | undefined;
  let shuttingDown = false;

  async function run(controller: AbortController): Promise<void> {
    let cwd: string | undefined;
    let error: string | undefined;
    let timedOut = false;
    const deadline = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, lifetimeMs);
    try {
      cwd = await mkdtemp(join(tmpdir(), "paseo-omp-stats-"));
      const started =
        !controller.signal.aborted &&
        (await runStats(process.env.OMP_COMMAND || "omp", cwd, controller.signal));
      if (timedOut && !started) error = "Oh My Pi timed out while opening the stats dashboard.";
    } catch (cause) {
      error = errorMessage(cause);
    } finally {
      clearTimeout(deadline);
      try {
        if (cwd !== undefined) await rm(cwd, { recursive: true, force: true });
      } catch (cause) {
        error ??= errorMessage(cause);
      }
      session = undefined;
      onChange(error === undefined ? { active: false } : { active: false, error });
    }
  }

  function stop(): Promise<void> {
    const current = session;
    current?.stop.abort();
    return current?.done ?? Promise.resolve();
  }

  return {
    isActive: () => session !== undefined,
    toggle(): void {
      if (shuttingDown) return;
      if (session !== undefined) {
        void stop();
        return;
      }
      const controller = new AbortController();
      session = { stop: controller, done: run(controller) };
      onChange({ active: true });
    },
    stop,
    shutdown(): Promise<void> {
      shuttingDown = true;
      return stop();
    },
  };
}
