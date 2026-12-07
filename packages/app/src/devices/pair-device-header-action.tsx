import { useCallback, useMemo, useState } from "react";
import Plus from "lucide-react-native/icons/plus";
import { useTranslation } from "react-i18next";
import { withUnistyles } from "react-native-unistyles";
import { AdaptiveModalSheet, type SheetHeader } from "@/components/adaptive-modal-sheet";
import { Button } from "@/components/ui/button";
import type { Theme } from "@/styles/theme";
import { WaysToConnect } from "./ways-to-connect";

const SNAP_POINTS: string[] = ["80%", "92%"];
const ThemedPlus = withUnistyles(Plus);
const iconProps = (theme: Theme) => ({
  size: theme.iconSize.sm,
  color: theme.colors.foreground,
});
const plusIcon = <ThemedPlus uniProps={iconProps} />;

export function PairDeviceHeaderAction({ serverId }: { serverId: string }) {
  const { t } = useTranslation();
  const [visible, setVisible] = useState(false);

  const handleOpen = useCallback(() => {
    setVisible(true);
  }, []);
  const handleClose = useCallback(() => {
    setVisible(false);
  }, []);
  const header = useMemo<SheetHeader>(
    () => ({ title: t("settings.host.pairDevices.rowTitle") }),
    [t],
  );

  return (
    <>
      <Button
        variant="secondary"
        leftIcon={plusIcon}
        onPress={handleOpen}
        testID="devices-pair-button"
      >
        {t("settings.host.pairDevices.rowTitle")}
      </Button>
      <AdaptiveModalSheet
        header={header}
        visible={visible}
        onClose={handleClose}
        snapPoints={SNAP_POINTS}
        desktopMaxWidth={480}
        testID="devices-pair-sheet"
      >
        <WaysToConnect serverId={serverId} />
      </AdaptiveModalSheet>
    </>
  );
}
