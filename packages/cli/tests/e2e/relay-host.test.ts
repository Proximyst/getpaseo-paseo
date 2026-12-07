import { expect, test } from "vitest";
import { createE2ETestContext } from "../helpers/test-daemon.ts";

test("the CLI rejects relay endpoints from --host and PASEO_HOST without affecting direct access", async () => {
  const context = await createE2ETestContext();
  const host =
    "relay://127.0.0.1:6767/srv_saved?key=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA%3D";
  try {
    const direct = await context.paseo(["ls", "--json"]);
    expect(direct.exitCode, direct.stderr).toBe(0);
    expect(JSON.parse(direct.stdout)).toEqual([]);

    const explicit = await context.paseo(["--host", host, "daemon", "status", "--json"]);
    const fromEnv = await context.paseo(["ls", "--json"], {
      env: { PASEO_HOME: undefined, PASEO_HOST: host },
    });
    for (const result of [explicit, fromEnv]) {
      expect(result.exitCode).toBe(1);
      expect(result.stderr).toContain("Relay connections are not supported");
    }
  } finally {
    await context.stop();
  }
}, 60_000);
