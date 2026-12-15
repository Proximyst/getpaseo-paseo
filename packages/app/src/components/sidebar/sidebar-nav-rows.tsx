import { router, usePathname } from "expo-router";
import { useCallback, useRef } from "react";
import { View, type StyleProp, type ViewStyle } from "react-native";
import { PluginSidebarItem } from "@/plugins/sidebar-items";
import { canCreateWorktreeForProjectKind } from "@/projects/host-projects";
import { selectHostFeature } from "@/runtime/host-features";
import { useHosts } from "@/runtime/host-runtime";
import type { PluginSidebarNavItem } from "@/sidebar-nav";
import {
  useActiveWorkspaceSelection,
  useLastWorkspaceSelection,
} from "@/stores/navigation-active-workspace-store";
import { useSessionStore } from "@/stores/session-store";
import { selectWorkspace } from "@/stores/session-store-hooks/selectors";
import {
  buildHostPullRequestsRoute,
  buildNewWorkspaceRoute,
  parseServerIdFromPathname,
} from "@/utils/host-routes";

interface SidebarNavRowsProps {
  items: readonly PluginSidebarNavItem[];
  onBeforeNavigate?: () => void;
  /** Style for the group wrapper, which the sidebar owns. */
  style?: StyleProp<ViewStyle>;
}

export function SidebarNavRows({ items, style, onBeforeNavigate }: SidebarNavRowsProps) {
  const groupRef = useRef<View | null>(null);

  return (
    <View ref={groupRef} collapsable={false} style={style}>
      {items.map((item) => (
        <PluginSidebarItem
          key={item.key}
          group={item.group}
          section="header"
          fallbackAnchorRef={groupRef}
          onBeforeNavigate={onBeforeNavigate}
        />
      ))}
    </View>
  );
}

export function resolveOpenNewWorkspaceRoute(
  sessionState: ReturnType<typeof useSessionStore.getState>,
  serverId: string | null,
  workspaceId: string | null,
) {
  if (!serverId) {
    return buildNewWorkspaceRoute();
  }

  const activeWorkspace = selectWorkspace(sessionState, serverId, workspaceId);
  // The next workspace starts where the active one is: with no project when it has none.
  if (activeWorkspace?.projectId === null) {
    const noProject = selectHostFeature(sessionState, serverId, "projectlessWorkspaces");
    return buildNewWorkspaceRoute({ serverId, noProject });
  }
  if (!activeWorkspace?.projectId || !activeWorkspace.projectRootPath) {
    return buildNewWorkspaceRoute({ serverId });
  }
  const supportsWorkspaceMultiplicity = selectHostFeature(
    sessionState,
    serverId,
    "workspaceMultiplicity",
  );
  if (
    !supportsWorkspaceMultiplicity &&
    !canCreateWorktreeForProjectKind(activeWorkspace.projectKind)
  ) {
    return buildNewWorkspaceRoute({ serverId });
  }
  return buildNewWorkspaceRoute({
    serverId,
    sourceDirectory: activeWorkspace.projectRootPath,
    projectId: activeWorkspace.projectId,
  });
}

/**
 * Opens New workspace in the active workspace's project when its host can make another one, or
 * with no project when the active workspace has none.
 */
export function useOpenNewWorkspace(onBeforeNavigate?: () => void): () => void {
  const activeWorkspaceSelection = useActiveWorkspaceSelection();
  const activeWorkspaceServerId = activeWorkspaceSelection?.serverId ?? null;
  const activeWorkspaceId = activeWorkspaceSelection?.workspaceId ?? null;

  return useCallback(() => {
    onBeforeNavigate?.();
    router.navigate(
      resolveOpenNewWorkspaceRoute(
        useSessionStore.getState(),
        activeWorkspaceServerId,
        activeWorkspaceId,
      ),
    );
  }, [activeWorkspaceId, activeWorkspaceServerId, onBeforeNavigate]);
}

export function useSidebarPullRequests(onBeforeNavigate?: () => void) {
  const pathname = usePathname();
  const hosts = useHosts();
  const lastWorkspace = useLastWorkspaceSelection();
  const routeServerId = parseServerIdFromPathname(pathname);
  const preferredHostId = routeServerId ?? lastWorkspace?.serverId;
  const host = hosts.find((entry) => entry.serverId === preferredHostId) ?? hosts[0];
  const href = host ? buildHostPullRequestsRoute(host.serverId) : null;
  const isActive = routeServerId === host?.serverId && pathname.endsWith("/pull-requests");
  const open = useCallback(() => {
    onBeforeNavigate?.();
    if (href && !isActive) router.push(href);
  }, [href, isActive, onBeforeNavigate]);

  return { available: href !== null, isActive, open };
}
