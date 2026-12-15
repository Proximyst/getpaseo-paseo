import type { Page } from "@playwright/test";
import { expect, test } from "../../app/e2e/support/fixtures";
import { gotoAppShell } from "../../app/e2e/support/helpers/app";
import { getServerId } from "../../app/e2e/support/helpers/server-id";
import { installDesktopRuntime, openDesktopAboutSettings } from "./support/runtime";

async function openReleaseChannelSettings(page: Page, releaseChannel?: string) {
  await installDesktopRuntime(page, {
    serverId: getServerId(),
    updateMode: "notify",
    releaseChannel,
  });
  await gotoAppShell(page);
  await openDesktopAboutSettings(page);
  return page.getByTestId("settings-release-channel");
}

function storedReleaseChannel(page: Page) {
  return page.evaluate(async () => {
    const settings = (await window.paseoDesktop?.invoke?.("get_desktop_settings")) as
      | { releaseChannel: string }
      | undefined;
    return settings?.releaseChannel;
  });
}

test("the Linux desktop offers Stable and Beta, but not Nightly", async ({ page }) => {
  const row = await openReleaseChannelSettings(page);
  await expect(row.getByRole("button", { name: "Nightly", exact: true })).toHaveCount(0);

  await row.getByRole("button", { name: "Beta", exact: true }).click();
  await expect.poll(() => storedReleaseChannel(page)).toBe("beta");
  await expect(row.getByRole("button", { name: "Beta", exact: true })).toHaveAttribute(
    "aria-selected",
    "true",
  );

  await row.getByRole("button", { name: "Stable", exact: true }).click();
  await expect.poll(() => storedReleaseChannel(page)).toBe("stable");
});

test("an unsupported saved Nightly preference reads as Stable on Linux", async ({ page }) => {
  const row = await openReleaseChannelSettings(page, "nightly");
  await expect(row.getByRole("button", { name: "Stable", exact: true })).toHaveAttribute(
    "aria-selected",
    "true",
  );
});
