import { expect, test } from "../../app/e2e/support/fixtures";
import { gotoAppShell } from "../../app/e2e/support/helpers/app";
import { getServerId } from "../../app/e2e/support/helpers/server-id";
import {
  leaveSettings,
  openSidebarNavSettings,
  seedSidebarFooterPreferences,
} from "../../app/e2e/support/helpers/sidebar-nav-settings";
import { installUsageReportsFixture } from "../../app/e2e/support/helpers/usage-reports";
import { claudeAndCodexReports, usageItem } from "../../app/e2e/support/helpers/usage-sidebar-item";

test("desktop can replace both Usage entries with an Oh My Pi stats toggle", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await installUsageReportsFixture(page, { lists: [() => claudeAndCodexReports()] });
  await seedSidebarFooterPreferences(page, [{ key: "usage", visible: true }]);
  await page.addInitScript((serverId) => {
    let active = false;
    const listeners = new Set<(payload: unknown) => void>();
    window.paseoDesktop = {
      platform: "linux",
      invoke: async (command) => {
        switch (command) {
          case "desktop_daemon_status":
          case "start_desktop_daemon":
            return { serverId, status: "running", desktopManaged: true };
          case "desktop_omp_stats_get":
            return active;
          case "desktop_omp_stats_toggle":
          case "desktop_omp_stats_stop":
            active = command === "desktop_omp_stats_toggle" && !active;
            for (const listener of listeners) listener({ active });
            return;
          default:
            return null;
        }
      },
      events: {
        on: async (event, listener) => {
          if (event === "omp-stats-changed") listeners.add(listener);
          return () => {
            listeners.delete(listener);
          };
        },
      },
    };
  }, getServerId());

  await gotoAppShell(page);
  const stats = page.locator('[data-testid="sidebar-omp-stats"]:visible');
  const usageIcon = page.locator('[data-testid="sidebar-usage-icon"]:visible');
  const hosts = page.locator('[data-testid="sidebar-hosts-trigger"]:visible');
  const replacement = page.getByTestId("sidebar-omp-stats-toggle");
  await expect(usageItem(page)).toBeVisible();
  await expect(stats).toHaveCount(0);

  await openSidebarNavSettings(page);
  await expect(replacement).toHaveAttribute("aria-checked", "false");
  await replacement.click();
  await expect(replacement).toHaveAttribute("aria-checked", "true");
  await leaveSettings(page);
  await expect(stats).toHaveAccessibleName("Oh My Pi stats");
  await expect(hosts).toBeVisible();
  await expect(usageItem(page)).toHaveCount(0);
  await expect(usageIcon).toHaveCount(0);

  await page.reload();
  await expect(stats).toHaveAccessibleName("Oh My Pi stats");
  await stats.click();
  await expect(stats).toHaveAccessibleName("Stop Oh My Pi stats");
  await stats.click();
  await expect(stats).toHaveAccessibleName("Oh My Pi stats");

  await openSidebarNavSettings(page);
  await expect(replacement).toHaveAttribute("aria-checked", "true");
  await replacement.click();
  await leaveSettings(page);
  await expect(usageItem(page)).toBeVisible();
  await expect(stats).toHaveCount(0);
});
