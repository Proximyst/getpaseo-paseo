import { describe, expect, expectTypeOf, it } from "vitest";
import type { PluginSidebarGroup } from "@/plugins/sidebar-groups";
import {
  arrangeSidebarItems,
  moveSidebarItem,
  setSidebarItemVisible,
  shownSidebarItems,
  sidebarPlaces,
  type SidebarItemSources,
  type SidebarLayout,
  type SidebarPlace,
} from "./arrangement";
import {
  pluginSidebarNavKey,
  type BuiltinSidebarNavItem,
  type PluginSidebarNavItem,
  type SidebarNavItem,
  type SidebarNavPreference,
} from "./model";

function group(pluginId: string, contributionId: string): PluginSidebarGroup {
  return {
    kind: "item",
    key: `${pluginId}/sidebar/${contributionId}`,
    pluginId,
    contributionId,
    title: contributionId,
    targets: [],
  };
}

const inbox = group("inbox", "inbox");
const deploys = group("deploys", "deploys");
const linear = group("linear", "linear");
const inboxKey = pluginSidebarNavKey(inbox);
const deploysKey = pluginSidebarNavKey(deploys);
const linearKey = pluginSidebarNavKey(linear);

type PullRequestsItem = BuiltinSidebarNavItem<"header"> & { id: "pull-requests" };

function sources(input: {
  header?: SidebarNavPreference[];
  footer?: SidebarNavPreference[];
  headerPlugins?: PluginSidebarGroup[];
  footerPlugins?: PluginSidebarGroup[];
}): SidebarItemSources {
  return {
    preferences: { header: input.header ?? [], footer: input.footer ?? [] },
    pluginGroups: { header: input.headerPlugins ?? [], footer: input.footerPlugins ?? [] },
  };
}

/** What Settings › Sidebar lists: each place with its rows and their arrows. */
function listed(layout: SidebarLayout, from: SidebarItemSources) {
  return sidebarPlaces(arrangeSidebarItems(layout, from)).map((place) => ({
    place: place.id,
    rows: place.entries.map((entry) => ({
      key: entry.item.key,
      move: entry.move && [entry.move.up, entry.move.down],
    })),
  }));
}

function shownKeys(place: SidebarPlace): string[] {
  return shownSidebarItems(place).map((item) => item.key);
}

/** Applies a command's change to the sources, the way the settings store does. */
function apply(
  from: SidebarItemSources,
  change: Partial<SidebarItemSources["preferences"]>,
): SidebarItemSources {
  return { ...from, preferences: { ...from.preferences, ...change } };
}

describe("arrangeSidebarItems on compact", () => {
  it("keeps the configurable pull-request inbox in the fixed buttons on a stock phone", () => {
    const stock = sources({});
    const arrangement = arrangeSidebarItems("compact", stock);

    expect(listed("compact", stock)).toEqual([
      { place: "actions", rows: [{ key: "pull-requests", move: null }] },
    ]);
    expect(shownKeys(arrangement.plugins)).toEqual([]);
    expect(shownKeys(arrangement.actions)).toEqual(["pull-requests"]);
    expect(shownKeys(arrangement.more)).toEqual([]);
  });

  it("lists header plugins under Plugins and footer plugins under More, ordered among themselves", () => {
    const from = sources({
      headerPlugins: [inbox, deploys],
      footerPlugins: [linear],
      header: [
        { key: inboxKey, visible: true },
        { key: "new-workspace", visible: true },
        { key: deploysKey, visible: false },
      ],
    });
    const arrangement = arrangeSidebarItems("compact", from);

    expect(listed("compact", from)).toEqual([
      {
        place: "plugins",
        rows: [
          { key: inboxKey, move: [false, true] },
          { key: deploysKey, move: [true, false] },
        ],
      },
      { place: "actions", rows: [{ key: "pull-requests", move: null }] },
      { place: "more", rows: [{ key: linearKey, move: null }] },
    ]);
    expect(shownKeys(arrangement.plugins)).toEqual([inboxKey]);
    expect(shownKeys(arrangement.more)).toEqual([linearKey]);
  });

  it("gives no arrows to a place with nothing to reorder", () => {
    const from = sources({ headerPlugins: [inbox], footerPlugins: [linear] });

    expect(listed("compact", from)).toEqual([
      { place: "plugins", rows: [{ key: inboxKey, move: null }] },
      { place: "actions", rows: [{ key: "pull-requests", move: null }] },
      { place: "more", rows: [{ key: linearKey, move: null }] },
    ]);
    expect(listed("wide", sources({}))).toEqual([
      { place: "actions", rows: [{ key: "pull-requests", move: null }] },
      { place: "footer", rows: [{ key: "usage", move: null }] },
    ]);
  });

  it("types each place by what it holds", () => {
    const arrangement = arrangeSidebarItems("compact", sources({}));

    expectTypeOf(shownSidebarItems(arrangement.plugins)).toEqualTypeOf<PluginSidebarNavItem[]>();
    expectTypeOf(shownSidebarItems(arrangement.actions)).toEqualTypeOf<PullRequestsItem[]>();
    expectTypeOf(shownSidebarItems(arrangement.more)).toEqualTypeOf<PluginSidebarNavItem[]>();
  });
});

describe("moveSidebarItem", () => {
  it("swaps two plugin pills even when a built-in item sits between them in storage", () => {
    const from = sources({
      headerPlugins: [inbox, deploys],
      header: [
        { key: inboxKey, visible: true },
        { key: "search", visible: true },
        { key: deploysKey, visible: true },
      ],
    });

    const change = moveSidebarItem({
      layout: "compact",
      sources: from,
      placeId: "plugins",
      key: deploysKey,
      direction: "up",
    });
    const moved = arrangeSidebarItems("compact", apply(from, change));

    expect(shownKeys(moved.plugins)).toEqual([deploysKey, inboxKey]);
    expect(change.header?.slice(0, 3).map((preference) => preference.key)).toEqual([
      deploysKey,
      "search",
      inboxKey,
    ]);
  });

  it.each(["wide", "compact"] as const)("keeps the inbox button fixed on %s", (layout) => {
    const from = sources({ headerPlugins: [inbox, deploys] });

    expect(
      moveSidebarItem({
        layout,
        sources: from,
        placeId: "actions",
        key: "pull-requests",
        direction: "down",
      }),
    ).toEqual({});
  });

  it("leaves an item alone when its place has nothing to reorder", () => {
    expect(
      moveSidebarItem({
        layout: "compact",
        sources: sources({ footerPlugins: [linear] }),
        placeId: "more",
        key: linearKey,
        direction: "up",
      }),
    ).toEqual({});
  });

  it("moves wide header plugins without moving a stored inbox preference", () => {
    const from = sources({
      headerPlugins: [inbox, deploys],
      header: [
        { key: inboxKey, visible: true },
        { key: "pull-requests", visible: true },
        { key: deploysKey, visible: true },
      ],
    });

    const change = moveSidebarItem({
      layout: "wide",
      sources: from,
      placeId: "header",
      key: deploysKey,
      direction: "up",
    });

    const moved = arrangeSidebarItems("wide", apply(from, change));
    expect(shownKeys(moved.header)).toEqual([deploysKey, inboxKey]);
    expect(shownKeys(moved.actions)).toEqual(["pull-requests"]);
    expect(change.header?.slice(0, 3).map((preference) => preference.key)).toEqual([
      deploysKey,
      "pull-requests",
      inboxKey,
    ]);
  });
});

describe("setSidebarItemVisible", () => {
  it("writes the stored list the place reads", () => {
    const from = sources({ footerPlugins: [linear] });

    const change = setSidebarItemVisible({
      layout: "wide",
      sources: from,
      placeId: "footer",
      key: "usage",
      visible: false,
    });

    expect(change.header).toBeUndefined();
    expect(shownKeys(arrangeSidebarItems("wide", apply(from, change)).footer)).toEqual([linearKey]);
  });

  it("shares the inbox visibility preference across layouts", () => {
    const from = sources({});
    const change = setSidebarItemVisible({
      layout: "compact",
      sources: from,
      placeId: "actions",
      key: "pull-requests",
      visible: false,
    });
    const updated = apply(from, change);

    expect(shownKeys(arrangeSidebarItems("compact", updated).actions)).toEqual([]);
    expect(shownKeys(arrangeSidebarItems("wide", updated).actions)).toEqual([]);
  });
});

describe("arrangeSidebarItems on wide", () => {
  it("lists the inbox under Sidebar buttons, with separate Header and Footer rows", () => {
    expect(
      listed("wide", sources({ headerPlugins: [inbox, deploys], footerPlugins: [linear] })),
    ).toEqual([
      { place: "actions", rows: [{ key: "pull-requests", move: null }] },
      {
        place: "header",
        rows: [
          { key: inboxKey, move: [false, true] },
          { key: deploysKey, move: [true, false] },
        ],
      },
      {
        place: "footer",
        rows: [
          { key: "usage", move: [false, true] },
          { key: linearKey, move: [true, false] },
        ],
      },
    ]);
  });

  it("hides what the user switches off", () => {
    const arrangement = arrangeSidebarItems(
      "wide",
      sources({
        headerPlugins: [inbox, deploys],
        header: [{ key: deploysKey, visible: false }],
      }),
    );

    expect(shownKeys(arrangement.header)).toEqual([inboxKey]);
  });

  it("types each place by its section", () => {
    const arrangement = arrangeSidebarItems("wide", sources({}));

    expectTypeOf(shownSidebarItems(arrangement.actions)).toEqualTypeOf<PullRequestsItem[]>();
    expectTypeOf(shownSidebarItems(arrangement.header)).toEqualTypeOf<PluginSidebarNavItem[]>();
    expectTypeOf(shownSidebarItems(arrangement.footer)).toEqualTypeOf<SidebarNavItem<"footer">[]>();
  });
});
