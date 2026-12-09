import { SidebarViewPicker } from "@/plugins/sidebar-view";
import { useCallback, useMemo, type ComponentType, type ReactElement } from "react";
import { Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import type { LucideIcon } from "lucide-react-native";
import { useMutation } from "@tanstack/react-query";
import ArrowDown from "lucide-react-native/icons/arrow-down";
import ArrowUp from "lucide-react-native/icons/arrow-up";
import Blocks from "lucide-react-native/icons/blocks";
import CalendarClock from "lucide-react-native/icons/calendar-clock";
import Gauge from "lucide-react-native/icons/gauge";
import GitPullRequest from "lucide-react-native/icons/git-pull-request";
import Plus from "lucide-react-native/icons/plus";
import Search from "lucide-react-native/icons/search";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { SettingsRow } from "@/components/settings";
import { Button } from "@/components/ui/button";
import { Shortcut } from "@/components/ui/shortcut";
import { Switch } from "@/components/ui/switch";
import { useShortcutKeys } from "@/keyboard";
import { SettingsSection } from "@/components/settings/headings/settings-section";
import { getIsElectron } from "@/constants/platform";
import { invokeDesktopCommand } from "@/desktop/electron/invoke";
import { useDesktopIpcErrorReporter } from "@/desktop/hooks/desktop-ipc-error";
import { useAppSettings } from "@/hooks/use-settings";
import {
  builtinSidebarNavLabelKey,
  builtinSidebarNavShortcutAction,
  type BuiltinSidebarItemId,
  type SidebarNavItem,
  type SidebarSection,
} from "@/sidebar-nav/model";
import { pluginIconComponent } from "@/plugins/icons";
import { useSidebarNavItems } from "@/sidebar-nav/use-sidebar-nav-items";
import { settingsStyles } from "@/styles/settings";
import { ICON_SIZE, type Theme } from "@/styles/theme";

const mutedColorMapping = (theme: Theme) => ({ color: theme.colors.foregroundMuted });

const ThemedArrowUp = withUnistyles(ArrowUp);
const ThemedArrowDown = withUnistyles(ArrowDown);

const moveUpIcon = <ThemedArrowUp size={ICON_SIZE.sm} uniProps={mutedColorMapping} />;
const moveDownIcon = <ThemedArrowDown size={ICON_SIZE.sm} uniProps={mutedColorMapping} />;

const BUILTIN_ICONS: Record<BuiltinSidebarItemId, LucideIcon> = {
  "new-workspace": Plus,
  search: Search,
  schedules: CalendarClock,
  "pull-requests": GitPullRequest,
  usage: Gauge,
};

/** Plugin items register no icon, so they share this one; a legacy `addSidebarItem` keeps its own. */
const PLUGIN_ICON = Blocks;

type NavIconComponent = ComponentType<{ size: number; color: string }>;

function NavIcon({ Icon, color = "" }: { Icon: NavIconComponent; color?: string }) {
  return <Icon size={ICON_SIZE.md} color={color} />;
}

const ThemedNavIcon = withUnistyles(NavIcon);

function navItemIcon(item: SidebarNavItem): NavIconComponent {
  if (item.kind === "builtin") return BUILTIN_ICONS[item.id];
  return item.group.kind === "legacy" ? pluginIconComponent(item.group.icon) : PLUGIN_ICON;
}

function navItemLabel(t: TFunction, item: SidebarNavItem): string {
  return item.kind === "builtin" ? t(builtinSidebarNavLabelKey(item.id)) : item.group.title;
}

/** Own component so the row can stay hook-free about which items have a shortcut. */
function NavItemShortcut({ item }: { item: SidebarNavItem }): ReactElement | null {
  const chord = useShortcutKeys(
    item.kind === "builtin" ? builtinSidebarNavShortcutAction(item.id) : null,
  );
  return chord ? <Shortcut chord={chord} /> : null;
}

interface SidebarNavRowProps {
  item: SidebarNavItem;
  isFirst: boolean;
  hasDivider: boolean;
  isLast: boolean;
  disabled: boolean;
  onMove: (key: string, direction: "up" | "down") => void;
  onSetVisible: (key: string, visible: boolean) => void;
}

function SidebarNavRow({
  item,
  isFirst,
  hasDivider,
  isLast,
  disabled,
  onMove,
  onSetVisible,
}: SidebarNavRowProps): ReactElement {
  const { t } = useTranslation();
  const label = navItemLabel(t, item);

  const handleMoveUp = useCallback(() => onMove(item.key, "up"), [item.key, onMove]);
  const handleMoveDown = useCallback(() => onMove(item.key, "down"), [item.key, onMove]);
  const handleVisibleChange = useCallback(
    (visible: boolean) => onSetVisible(item.key, visible),
    [item.key, onSetVisible],
  );

  const rowStyle = useMemo(
    () => [settingsStyles.row, hasDivider ? settingsStyles.rowBorder : null, styles.row],
    [hasDivider],
  );

  return (
    <View style={rowStyle} testID={`sidebar-nav-item-${item.key}`}>
      <View style={styles.rowMain}>
        <ThemedNavIcon Icon={navItemIcon(item)} uniProps={mutedColorMapping} />
        <Text style={settingsStyles.rowTitle} numberOfLines={1}>
          {label}
        </Text>
        <NavItemShortcut item={item} />
      </View>
      <View style={styles.rowActions}>
        <Button
          variant="ghost"
          leftIcon={moveUpIcon}
          onPress={handleMoveUp}
          disabled={isFirst || disabled}
          accessibilityLabel={t("settings.appearance.sidebar.moveUp")}
          testID={`sidebar-nav-move-up-${item.key}`}
        />
        <Button
          variant="ghost"
          leftIcon={moveDownIcon}
          onPress={handleMoveDown}
          disabled={isLast || disabled}
          accessibilityLabel={t("settings.appearance.sidebar.moveDown")}
          testID={`sidebar-nav-move-down-${item.key}`}
        />
        <Switch
          value={!disabled && item.visible}
          disabled={disabled}
          onValueChange={handleVisibleChange}
          accessibilityLabel={label}
          testID={`sidebar-nav-toggle-${item.key}`}
        />
      </View>
    </View>
  );
}

const SECTION_COPY = {
  header: {
    title: "settings.appearance.sidebar.header.title",
    info: "settings.appearance.sidebar.header.description",
  },
  footer: {
    title: "settings.appearance.sidebar.footer.title",
    info: "settings.appearance.sidebar.footer.description",
  },
} as const satisfies Record<SidebarSection, { title: string; info: string }>;

function SidebarItemsCard({ section }: { section: SidebarSection }): ReactElement {
  const { t } = useTranslation();
  const { items, setVisible, move } = useSidebarNavItems(section);
  const { settings } = useAppSettings();
  const showStatsSwitch = section === "footer" && getIsElectron();
  const ompStatsEnabled = showStatsSwitch && settings.sidebarOmpStats;

  return (
    <SettingsSection
      title={t(SECTION_COPY[section].title)}
      info={t(SECTION_COPY[section].info)}
      testID={`sidebar-nav-section-${section}`}
    >
      <View style={settingsStyles.card}>
        {showStatsSwitch ? <OmpStatsSwitch /> : null}
        {items.map((item, index) => (
          <SidebarNavRow
            key={item.key}
            item={item}
            isFirst={index === 0}
            isLast={index === items.length - 1}
            hasDivider={showStatsSwitch || index > 0}
            disabled={ompStatsEnabled && item.key === "usage"}
            onMove={move}
            onSetVisible={setVisible}
          />
        ))}
      </View>
    </SettingsSection>
  );
}

function OmpStatsSwitch(): ReactElement {
  const { t } = useTranslation();
  const { settings, updateSettings, isLoading } = useAppSettings();
  const reportError = useDesktopIpcErrorReporter();
  const label = t("settings.appearance.sidebar.ompStats");

  const { mutate: setEnabled, isPending } = useMutation({
    mutationFn: async (enabled: boolean) => {
      await updateSettings({ sidebarOmpStats: enabled }).catch((error: unknown) => {
        reportError({
          logLabel: "[OMP stats] Saving preference failed:",
          message: t("desktop.settings.saveFailed"),
          error,
        });
      });
      if (!enabled) {
        await invokeDesktopCommand<void>("desktop_omp_stats_stop").catch((error: unknown) => {
          reportError({
            logLabel: "[OMP stats] Stop failed:",
            message: t("sidebar.actions.ompStatsFailed"),
            error,
          });
        });
      }
    },
  });

  return (
    <SettingsRow label={label}>
      <Switch
        value={isLoading ? null : settings.sidebarOmpStats}
        disabled={isPending}
        onValueChange={setEnabled}
        accessibilityLabel={label}
        testID="sidebar-omp-stats-toggle"
      />
    </SettingsRow>
  );
}

/** Settings > Sidebar: one card per section. The footer's bottom line is fixed and not listed. */
export function SidebarNavSection(): ReactElement {
  return (
    <>
      <SidebarViewPicker />
      <SidebarItemsCard section="header" />
      <SidebarItemsCard section="footer" />
    </>
  );
}

const styles = StyleSheet.create((theme) => ({
  row: {
    gap: theme.spacing[2],
  },
  rowMain: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
  },
  rowActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
  },
}));
