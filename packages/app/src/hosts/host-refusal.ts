import type { DaemonHelloRejection } from "@getpaseo/client/internal/daemon-client";
import type { TFunction } from "i18next";

export type HostRefusalAction =
  | { kind: "enter_password" }
  | { kind: "update_app" }
  | { kind: "retry" };

export interface HostRefusalPresentation {
  readonly title: string;
  readonly description: string | null;
  readonly hostMessage: string | null;
  readonly shortStatus: string;
  readonly primaryAction: HostRefusalAction;
}

export interface ResolveHostRefusalOptions {
  readonly rejection: DaemonHelloRejection;
  readonly hostName: string;
  readonly t: TFunction;
  readonly canUpdateApp?: boolean;
}

export function isPasswordRefusal(rejection: DaemonHelloRejection): boolean {
  if (rejection.reason === "password_required" || rejection.reason === "incorrect_password") {
    return true;
  }
  if (rejection.reason === "incompatible_protocol") {
    return false;
  }
  return rejection.accepts.includes("password");
}

function resolveKnownHostRefusal(
  reason: string,
  t: TFunction,
  canUpdateApp: boolean,
): HostRefusalPresentation | null {
  // Known reasons ignore rejection.message completely and render only trusted client copy.
  if (reason === "password_required") {
    return {
      title: t("hostRefusal.passwordRequired.title"),
      description: t("hostRefusal.passwordRequired.description"),
      hostMessage: null,
      shortStatus: t("hostRefusal.shortStatus.passwordRequired"),
      primaryAction: { kind: "enter_password" },
    };
  }
  if (reason === "incorrect_password") {
    return {
      title: t("hostRefusal.incorrectPassword.title"),
      description: t("hostRefusal.incorrectPassword.description"),
      hostMessage: null,
      shortStatus: t("hostRefusal.shortStatus.passwordRequired"),
      primaryAction: { kind: "enter_password" },
    };
  }
  if (reason === "incompatible_protocol") {
    return {
      title: t("hostRefusal.updateRequired.title"),
      description: t("hostRefusal.updateRequired.incompatibleDescription"),
      hostMessage: null,
      shortStatus: t("hostRefusal.shortStatus.updateRequired"),
      primaryAction: canUpdateApp ? { kind: "update_app" } : { kind: "retry" },
    };
  }
  return null;
}

export function resolveHostRefusal(options: ResolveHostRefusalOptions): HostRefusalPresentation {
  const { rejection, hostName, t, canUpdateApp = false } = options;

  const known = resolveKnownHostRefusal(rejection.reason, t, canUpdateApp);
  if (known) return known;

  const hostMessage = rejection.message
    ? t("hostRefusal.messageFromHost", { hostName, message: rejection.message })
    : null;

  if (rejection.accepts.includes("password")) {
    return {
      title: t("hostRefusal.passwordRequired.title"),
      description: hostMessage ? null : t("hostRefusal.passwordRequired.description"),
      hostMessage,
      shortStatus: t("hostRefusal.shortStatus.passwordRequired"),
      primaryAction: { kind: "enter_password" },
    };
  }

  if (rejection.accepts.length > 0) {
    return {
      title: t("hostRefusal.updateRequired.title"),
      description: t("hostRefusal.updateRequired.unsupportedAuthDescription"),
      hostMessage,
      shortStatus: t("hostRefusal.shortStatus.updateRequired"),
      primaryAction: canUpdateApp ? { kind: "update_app" } : { kind: "retry" },
    };
  }

  return {
    title: t("hostRefusal.refusedByHost.title", { hostName }),
    description: hostMessage ? null : t("hostRefusal.refusedByHost.description"),
    hostMessage,
    shortStatus: t("hostRefusal.shortStatus.refused"),
    primaryAction: { kind: "retry" },
  };
}

export function getHostRefusalActionLabel(action: HostRefusalAction, t: TFunction): string {
  switch (action.kind) {
    case "enter_password":
      return t("hostRefusal.actions.enterPassword");
    case "update_app":
      return t("hostRefusal.actions.checkForUpdates");
    case "retry":
      return t("common.actions.retry");
  }
}
