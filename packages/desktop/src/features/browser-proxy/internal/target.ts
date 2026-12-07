import {
  parseHostTarget,
  type HostTarget,
  type HostTransportSpec,
} from "@getpaseo/protocol/host-target";

/** Two targets are equal when they dial the same daemon with the same credentials. */
export function targetsEqual(left: HostTransportSpec, right: HostTransportSpec): boolean {
  return targetIdentity(left) === targetIdentity(right);
}

function targetIdentity(target: HostTransportSpec): string {
  if (typeof target === "string") return JSON.stringify([target]);
  return JSON.stringify([target.via, target.serverId, target.originPassword ?? null]);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function assertSupportedConnection(target: HostTarget): void {
  if (target.kind !== "socket") return;
  if (target.offer) {
    throw new Error("Relay browser proxy is not supported in this build");
  }
  if (target.socketPath && !target.url.startsWith("ws+unix:")) {
    throw new Error("Named pipe browser proxy is not supported in this build");
  }
}

export function assertBrowserProxyTargetSupported(target: HostTransportSpec): void {
  assertSupportedConnection(parseHostTarget(typeof target === "string" ? target : target.via));
}

function readConnection(value: unknown): string | null {
  if (typeof value !== "string") return null;
  let target: HostTarget;
  try {
    target = parseHostTarget(value);
  } catch {
    return null;
  }
  assertSupportedConnection(target);
  return value.trim();
}

/** Validates a target received over IPC from the renderer. */
export function parseBrowserProxyTarget(raw: unknown): HostTransportSpec | null {
  if (!isRecord(raw)) return readConnection(raw);
  const via = readConnection(raw.via);
  const serverId = typeof raw.serverId === "string" ? raw.serverId.trim() : "";
  if (!via || !serverId) return null;
  // Daemon passwords are compared verbatim, so surrounding whitespace is significant.
  const originPassword =
    typeof raw.originPassword === "string" && raw.originPassword.length > 0
      ? raw.originPassword
      : null;
  return { via, serverId, ...(originPassword ? { originPassword } : {}) };
}
