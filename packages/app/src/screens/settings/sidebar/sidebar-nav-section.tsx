import { SidebarViewPicker } from "@/plugins/sidebar-view";
import { useCallback, useMemo, type ComponentType, type ReactElement } from "react";
import { View } from "react-native";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { useMutation } from "@tanstack/react-query";
import ArrowDown from "lucide-react-native/icons/arrow-down";
import ArrowUp from "lucide-react-native/icons/arrow-up";
import Blocks from "lucide-react-native/icons/blocks";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { SettingsCard, SettingsRow, SettingsSection } from "@/components/settings";
import { Button } from "@/components/ui/button";
import { Shortcut } from "@/components/ui/shortcut";
import { Switch } from "@/components/ui/switch";
import { useShortcutKeys } from "@/keyboard";
import { getIsElectron } from "@/constants/platform";
import { invokeDesktopCommand } from "@/desktop/electron/invoke";
import { useDesktopIpcErrorReporter } from "@/desktop/hooks/desktop-ipc-error";
import { useAppSettings } from "@/hooks/use-settings";
import {
  builtinSidebarNavIcon,
  builtinSidebarNavLabelKey,
  builtinSidebarNavShortcutAction,
  sidebarPlaces,
  useSidebarArrangement,
  useSidebarLayout,
  type SidebarNavItem,
  type SidebarPlace,
  type SidebarPlaceEntry,
} from "@/sidebar-nav";
import { pluginIconComponent } from "@/plugins/icons";
import { ICON_SIZE, type Theme } from "@/styles/theme";

const mutedColorMapping = (theme: Theme) => ({ color: theme.colors.foregroundMuted });

const ThemedArrowUp = withUnistyles(ArrowUp);
const ThemedArrowDown = withUnistyles(ArrowDown);

const moveUpIcon = <ThemedArrowUp size={ICON_SIZE.sm} uniProps={mutedColorMapping} />;
const moveDownIcon = <ThemedArrowDown size={ICON_SIZE.sm} uniProps={mutedColorMapping} />;

/** Plugin items register no icon, so they share this one; a legacy `addSidebarItem` keeps its own. */
const PLUGIN_ICON = Blocks;

type NavIconComponent = ComponentType<{ size: number; color: string }>;

function NavIcon({ Icon, color = "" }: { Icon: NavIconComponent; color?: string }) {
  return <Icon size={ICON_SIZE.md} color={color} />;
}

const ThemedNavIcon = withUnistyles(NavIcon);

function navItemIcon(item: SidebarNavItem): NavIconComponent {
  if (item.kind === "builtin") return builtinSidebarNavIcon(item.id);
  return item.group.kind === "legacy" ? pluginIconComponent(item.group.icon) : PLUGIN_ICON;
}

function navItemLabel(t: TFunction, item: SidebarNavItem): string {
  return item.kind === "builtin" ? t(builtinSidebarNavLabelKey(item.id)) : item.group.title;
}

interface SidebarNavRowProps {
  place: SidebarPlace;
  entry: SidebarPlaceEntry;
  disabled?: boolean;
  onMove: (place: SidebarPlace, item: SidebarNavItem, direction: "up" | "down") => void;
  onSetVisible: (place: SidebarPlace, item: SidebarNavItem, visible: boolean) => void;
}

function SidebarNavRow({
  place,
  entry,
  disabled,
  onMove,
  onSetVisible,
}: SidebarNavRowProps): ReactElement {
  const { t } = useTranslation();
  const { item, move } = entry;
  const label = navItemLabel(t, item);
  const chord = useShortcutKeys(
    item.kind === "builtin" ? builtinSidebarNavShortcutAction(item.id) : null,
  );
  const Icon = navItemIcon(item);

  const handleMoveUp = useCallback(() => onMove(place, item, "up"), [item, onMove, place]);
  const handleMoveDown = useCallback(() => onMove(place, item, "down"), [item, onMove, place]);
  const handleVisibleChange = useCallback(
    (visible: boolean) => onSetVisible(place, item, visible),
    [item, onSetVisible, place],
  );

  const leading = useMemo(() => <ThemedNavIcon Icon={Icon} uniProps={mutedColorMapping} />, [Icon]);
  const shortcutAccessory = useMemo(
    () => (chord ? <Shortcut chord={chord} /> : undefined),
    [chord],
  );

  return (
    <SettingsRow
      leading={leading}
      label={label}
      labelAccessory={shortcutAccessory}
      testID={`sidebar-nav-item-${item.key}`}
    >
      <View style={styles.rowActions}>
        {move ? (
          <>
            <Button
              variant="ghost"
              leftIcon={moveUpIcon}
              onPress={handleMoveUp}
              disabled={!move.up || disabled}
              accessibilityLabel={t("settings.appearance.sidebar.moveUp")}
              testID={`sidebar-nav-move-up-${item.key}`}
            />
            <Button
              variant="ghost"
              leftIcon={moveDownIcon}
              onPress={handleMoveDown}
              disabled={!move.down || disabled}
              accessibilityLabel={t("settings.appearance.sidebar.moveDown")}
              testID={`sidebar-nav-move-down-${item.key}`}
            />
          </>
        ) : null}
        <Switch
          value={!disabled && item.visible}
          disabled={disabled}
          onValueChange={handleVisibleChange}
          accessibilityLabel={label}
          testID={`sidebar-nav-toggle-${item.key}`}
        />
      </View>
    </SettingsRow>
  );
}

function SidebarPlaceCard({
  place,
  onMove,
  onSetVisible,
}: Omit<SidebarNavRowProps, "entry" | "disabled">): ReactElement {
  const { t } = useTranslation();
  const { settings } = useAppSettings();
  const showStatsSwitch = getIsElectron() && (place.id === "footer" || place.id === "more");
  const ompStatsEnabled = showStatsSwitch && settings.sidebarOmpStats;
  return (
    <SettingsSection
      title={t(place.title)}
      info={place.info ? t(place.info) : undefined}
      testID={`sidebar-nav-section-${place.id}`}
    >
      <SettingsCard>
        {showStatsSwitch ? <OmpStatsSwitch /> : null}
        {place.entries.map((entry) => (
          <SidebarNavRow
            key={entry.item.key}
            place={place}
            entry={entry}
            disabled={ompStatsEnabled && entry.item.key === "usage"}
            onMove={onMove}
            onSetVisible={onSetVisible}
          />
        ))}
      </SettingsCard>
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

/**
 * Settings › Sidebar: one card per place of the layout on screen that holds something, listing
 * what the user can switch and order there.
 */
export function SidebarNavSection(): ReactElement {
  const { arrangement, setVisible, move } = useSidebarArrangement(useSidebarLayout());
  return (
    <>
      <SidebarViewPicker />
      {sidebarPlaces(arrangement).map((place) => (
        <SidebarPlaceCard key={place.id} place={place} onMove={move} onSetVisible={setVisible} />
      ))}
    </>
  );
}

const styles = StyleSheet.create((theme) => ({
  rowActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
  },
}));
