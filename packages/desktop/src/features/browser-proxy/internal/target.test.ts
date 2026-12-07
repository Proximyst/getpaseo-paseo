import { describe, expect, test } from "vitest";
import type { HostTransportSpec } from "@getpaseo/protocol/host-target";
import { parseBrowserProxyTarget, targetsEqual } from "./target.js";

const relay =
  "relay://relay.example.test:443/srv-relay?key=cHVibGljLWtleQ&ssl=true&security=protected";
const routedViaLocal = { via: "unix:///tmp/paseo.sock", serverId: "srv-dev" } as const;

describe("parseBrowserProxyTarget", () => {
  test.each<[string, unknown, HostTransportSpec | null]>([
    ["direct TCP", " tcp://10.0.0.5:6767?ssl=true ", "tcp://10.0.0.5:6767?ssl=true"],
    ["remote SSH", "ssh://me@box:2222?daemonPort=7000", "ssh://me@box:2222?daemonPort=7000"],
    ["an empty connection", "", null],
    ["an invalid connection", "tcp://10.0.0.5", null],
    ["routed via a local socket origin", routedViaLocal, routedViaLocal],
    [
      "routed via a password-protected remote TCP origin",
      { via: "tcp://a.example.test:6767", serverId: "srv-b", originPassword: "pw", extra: 1 },
      { via: "tcp://a.example.test:6767", serverId: "srv-b", originPassword: "pw" },
    ],
    ["routed without an origin", { serverId: "srv-b" }, null],
    ["routed without a destination", { via: "tcp://a.example.test:6767", serverId: " " }, null],
    ["routed via an invalid origin", { via: "not a host", serverId: "srv-b" }, null],
    ["routed through another routed origin", { via: routedViaLocal, serverId: "srv-c" }, null],
    ["a number", 6767, null],
  ])("%s", (_name, raw, expected) => {
    expect(parseBrowserProxyTarget(raw)).toEqual(expected);
  });

  test.each([
    [relay, "Relay"],
    [`https://paseo.sh/pair#connect=${encodeURIComponent(relay)}`, "Relay"],
    [{ via: relay, serverId: "srv-b" }, "Relay"],
    ["pipe://\\\\.\\pipe\\paseo", "Named pipe"],
    [{ via: "\\\\.\\pipe\\paseo", serverId: "srv-b" }, "Named pipe"],
  ] as const)("rejects an unsupported transport %j", (target, label) => {
    expect(() => parseBrowserProxyTarget(target)).toThrow(
      `${label} browser proxy is not supported in this build`,
    );
  });

  test("keeps an origin password's surrounding whitespace verbatim", () => {
    expect(
      parseBrowserProxyTarget({
        via: "tcp://a.example.test:6767",
        serverId: "srv-b",
        originPassword: "  pw with spaces ",
      }),
    ).toMatchObject({ originPassword: "  pw with spaces " });
  });
});

describe("targetsEqual", () => {
  test.each<[string, HostTransportSpec, HostTransportSpec, boolean]>([
    ["identical connections", "tcp://10.0.0.5:6767", "tcp://10.0.0.5:6767", true],
    ["a different TLS mode", "tcp://10.0.0.5:6767", "tcp://10.0.0.5:6767?ssl=true", false],
    ["identical routed", routedViaLocal, structuredClone(routedViaLocal), true],
    [
      "routed to a different destination",
      routedViaLocal,
      { ...routedViaLocal, serverId: "srv-other" },
      false,
    ],
    [
      "routed through a different origin connection",
      routedViaLocal,
      { ...routedViaLocal, via: "tcp://127.0.0.1:6767" },
      false,
    ],
    [
      "routed with a changed origin password",
      { ...routedViaLocal, originPassword: "a" },
      { ...routedViaLocal, originPassword: "b" },
      false,
    ],
    ["routed versus direct to the origin", routedViaLocal, routedViaLocal.via, false],
  ])("%s", (_name, left, right, expected) => {
    expect(targetsEqual(left, right)).toBe(expected);
    expect(targetsEqual(right, left)).toBe(expected);
  });
});
