import { createFileRoute, Link } from "@tanstack/react-router";
import { Trans, useTranslation } from "react-i18next";
import { changelogLink } from "~/changelog";
import { CodeBlock } from "~/components/code-block";
import { DownloadPill, MonitorIcon, PillGroup, PlatformRow } from "~/components/download-sections";
import { SiteShell } from "~/components/site-shell";
import { downloadUrls, GlobeIcon, LinuxIcon, TerminalIcon, thanksPageHref } from "~/downloads";
import { getTranslator, routeLocale, useLocale, useLocalizePath } from "~/i18n";
import { DESKTOP_RELEASE_REPOSITORY, DESKTOP_RELEASES_URL } from "~/latest-release";
import { pageMeta } from "~/meta";
import { useBetaRelease, useRelease } from "~/routes/__root";
import "~/styles.css";

interface DownloadSearch {
  channel?: "beta";
}

const STABLE_SEARCH: DownloadSearch = {};
const BETA_SEARCH: DownloadSearch = { channel: "beta" };

export const Route = createFileRoute("/{-$locale}/download")({
  validateSearch: (search: Record<string, unknown>): DownloadSearch =>
    search.channel === "beta" ? BETA_SEARCH : STABLE_SEARCH,
  head: ({ params }) => {
    const locale = routeLocale(params);
    const t = getTranslator(locale);
    return pageMeta({
      title: t("download.metaTitle"),
      description: t("download.metaDescription"),
      path: "/download",
      locale,
    });
  },
  component: Download,
});

const RELEASE_LINK_CLASS = "underline hover:text-foreground transition-colors";
const ALL_RELEASES_COMPONENTS = {
  github: <a href={DESKTOP_RELEASES_URL} className={RELEASE_LINK_CLASS} />,
};
const UNAVAILABLE_COMPONENTS = {
  build: (
    <a
      href={`https://github.com/${DESKTOP_RELEASE_REPOSITORY}/blob/main/docs/development.md`}
      className={RELEASE_LINK_CLASS}
    />
  ),
};

function Download() {
  const { t } = useTranslation();
  const locale = useLocale();
  const localize = useLocalizePath();
  const stable = useRelease();
  const beta = useBetaRelease();
  const { channel } = Route.useSearch();

  // A shared Beta link can outlive the release it originally pointed to.
  const activeBeta = channel === "beta" ? beta : null;
  const onBeta = activeBeta !== null;
  const release = activeBeta ?? stable;
  const urls = release ? downloadUrls(release) : null;

  return (
    <SiteShell width="default">
      <div className="mb-10 flex flex-wrap items-start justify-between gap-x-6 gap-y-4">
        <div>
          <h1 className="text-3xl md:text-4xl font-semibold tracking-tight mb-2">
            {t("download.title")}
          </h1>
          {release && (
            <p className="text-muted-foreground">
              v{release.version}
              <span className="mx-2 text-muted-foreground/40">·</span>
              <Link
                {...changelogLink(release.version, locale)}
                className="underline underline-offset-4 decoration-border hover:text-foreground hover:decoration-current transition-colors"
              >
                {t("download.whatsNew")}
              </Link>
            </p>
          )}
        </div>
        {beta && <ChannelSwitch onBeta={onBeta} />}
      </div>

      {onBeta && <BetaNotice />}

      <section className="rounded-xl border border-border bg-card/40 p-6 md:p-8 mb-6">
        <div className="flex items-start justify-between mb-8">
          <div>
            <h2 className="text-2xl font-semibold">{t("download.desktop")}</h2>
            <p className="text-sm text-muted-foreground mt-1">{t("download.desktopDescription")}</p>
          </div>
          <MonitorIcon className="h-5 w-5 text-muted-foreground mt-1.5" />
        </div>

        <div className="divide-y divide-border">
          <PlatformRow icon={LinuxIcon} label="Linux">
            {urls ? (
              <PillGroup>
                <DownloadPill href={thanksPageHref(urls.linuxAppImage, locale)} label="AppImage" />
                <DownloadPill href={thanksPageHref(urls.linuxDeb, locale)} label="DEB" />
                <DownloadPill href={thanksPageHref(urls.linuxRpm, locale)} label="RPM" />
              </PillGroup>
            ) : (
              <p className="text-sm text-muted-foreground">
                <Trans i18nKey="download.desktopUnavailable" components={UNAVAILABLE_COMPONENTS} />
              </p>
            )}
          </PlatformRow>
        </div>
      </section>

      <section className="rounded-xl border border-border bg-card/40 p-6 md:p-8 mb-6">
        <div className="flex items-start justify-between mb-8">
          <div>
            <h2 className="text-2xl font-semibold">{t("download.web")}</h2>
            <p className="text-sm text-muted-foreground mt-1">{t("download.webDescription")}</p>
          </div>
          <GlobeIcon className="h-5 w-5 text-muted-foreground mt-1.5" />
        </div>

        <div className="divide-y divide-border">
          <PlatformRow icon={GlobeIcon} label={t("download.webApp")}>
            <DownloadPill href={localize("/docs/web-ui")} label={t("download.webSetup")} />
          </PlatformRow>
        </div>
      </section>

      <section className="rounded-xl border border-border bg-card/40 p-6 md:p-8">
        <div className="flex items-start justify-between mb-8">
          <div>
            <h2 className="text-2xl font-semibold">{t("download.server")}</h2>
            <p className="text-sm text-muted-foreground mt-1">{t("download.serverDescription")}</p>
          </div>
          <TerminalIcon className="h-5 w-5 text-muted-foreground mt-1.5" />
        </div>

        <div className="divide-y divide-border">
          <PlatformRow icon={TerminalIcon} label="npm">
            <CodeBlock size="sm">
              {onBeta
                ? "npm install -g @getpaseo/cli@beta && paseo"
                : "npm install -g @getpaseo/cli && paseo"}
            </CodeBlock>
          </PlatformRow>
        </div>
      </section>

      <p className="text-center text-xs text-muted-foreground mt-8">
        <Trans i18nKey="download.allReleases" components={ALL_RELEASES_COMPONENTS} />
      </p>
    </SiteShell>
  );
}

function ChannelSwitch({ onBeta }: { onBeta: boolean }) {
  const { t } = useTranslation();
  const localize = useLocalizePath();
  const path = localize("/download");
  return (
    <div
      aria-label={t("download.releaseChannel")}
      className="inline-flex items-center gap-1 rounded-full border border-border bg-card/60 p-1"
    >
      {([false, true] as const).map((isBeta) => {
        const active = onBeta === isBeta;
        return (
          <Link
            key={isBeta ? "beta" : "stable"}
            to={path}
            search={isBeta ? BETA_SEARCH : STABLE_SEARCH}
            replace
            resetScroll={false}
            aria-current={active ? "true" : undefined}
            className={`rounded-full px-4 py-1.5 text-sm font-medium transition-colors ${
              active
                ? "bg-foreground text-background"
                : "text-muted-foreground hover:bg-foreground/5 hover:text-foreground"
            }`}
          >
            {isBeta ? t("download.beta") : t("download.stable")}
          </Link>
        );
      })}
    </div>
  );
}

const BETA_SETTINGS_COMPONENTS = { setting: <span className="text-foreground" /> };

function BetaNotice() {
  const { t } = useTranslation();
  return (
    <div className="mb-6 rounded-xl border border-primary/25 bg-primary/5 p-5 md:px-8 md:py-6">
      <p className="text-sm">{t("download.betaWarning")}</p>
      <p className="mt-1.5 text-sm text-muted-foreground">
        <Trans i18nKey="download.betaSettings" components={BETA_SETTINGS_COMPONENTS} />
      </p>
    </div>
  );
}
