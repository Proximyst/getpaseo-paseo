# Experimental GPUI client

This upstream experiment uses a GPUI renderer for Paseo's React Native app.
The fork retains its native source for upstream merges but does not build, run,
or ship this target. For supported builds, see [Development](../../../docs/development.md).

## Rules for working on this target

iOS, Android, web, and macOS all run from the same app code. This target does too.

- **Change the app as little as possible.** Add what GPUI needs in GPUI-specific
  code. Do not edit shared app code to make GPUI work.
- **Select GPUI code with a GPUI-specific Metro rule.** A `.gpui.ts` / `.gpui.tsx`
  file sits next to the `.native` and `.web` files it stands in for.
  `desktop/metro.config.js` prepends `gpui.<ext>` entries to
  `resolver.sourceExts`, so Metro resolves `.gpui.*` ahead of `.desktop.`,
  `.native.`, and base extensions. No other target (iOS, Android, web, or
  Electron) resolves `.gpui.*`. `adapters/` holds package-level redirects only.
- **Fill the branches where it matters.** A piece the app needs and GPUI lacks,
  such as markdown, selection in the chat, or diffs, gets a GPUI implementation
  behind the interface the app already uses.
- **Fix the renderer, not the React code.** When something looks or behaves
  wrong only on GPUI, such as the tab track, the same React code is correct on
  every other platform. The defect is in [getpaseo/react-native-gpui](https://github.com/getpaseo/react-native-gpui); fix it there.

## Approach and renderer choice

```text
Existing Paseo RootApp + Expo Router + state/client/plugin code
                         |
                  React in Hermes
                         |
               React Native Fabric
                         |
              Rust GPUI native renderer
                         |
                  Linux GPU window

Existing Paseo client <-- WebSocket --> separately running Node daemon
```

The separate npm project is deliberate: the selected runtime uses RN 0.87.1,
while Paseo's mobile app uses RN 0.86.3. Metro redirects native dependencies to
that installation and resolves the rest from the app. This avoids changing the
mobile dependency baseline just to try another renderer. It also creates a
version-maintenance cost that needs testing before this becomes a supported target.

The choice was to preserve the existing app's RN component and library contracts:

| Candidate                                                                                                                           | Integration model                                                                                                | Consequence for this experiment                                                                                                                                                                                                  |
| ----------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Streetwriters react-native-gpui](https://github.com/streetwriters/react-native-gpui/tree/de11aa265e6fb36c80e8a30315bce6d34a9be7d6) | React Native Fabric, Hermes, and GPUI, with ports of screens, gestures, Reanimated/worklets, safe areas, and SVG | Chosen because it lets the existing RN app reach a real Linux window with targeted adapters. These ports are still experimental.                                                                                                 |
| [natew/react-native-gpui](https://github.com/natew/react-native-gpui/tree/b2254543357f02fdd983d0d8a584d1d1bd93f5da)                 | Custom React reconciler with an RN-like component surface; its README targets macOS arm64/Metal                  | Useful implementation reference. Running this Linux app would also require platform work and compatibility with the RN libraries it imports.                                                                                     |
| [GPUIX](https://github.com/remorses/gpuix)                                                                                          | Custom React/Solid renderer, its own JSX primitives, and Node-API native bindings; supports Bun/Node execution   | Also native GPUI, with interesting packaging and specialized surfaces. Adopting it would require replacing or adapting Paseo's RN component/library contracts. It remains an alternative worth testing, not a rejected renderer. |
| Existing Electron target                                                                                                            | RN Web inside Chromium, with the desktop host bridge                                                             | Preserves the working desktop feature set, but does not answer the experiment's question of running the app through a native renderer.                                                                                           |

This is an integration choice, not a performance comparison. There are no
controlled CPU, memory, startup, or frame-time results against these alternatives.

## What belongs in the change

| Area                                                     | Why it is here                                                                                                                                                                                                                                                                                                                                      |
| -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/app/gpui/package.json` and `package-lock.json` | Pinned tarballs from a [getpaseo/react-native-gpui](https://github.com/getpaseo/react-native-gpui/releases) release (`paseo-*`) for `@react-native-gpui/{cli,codegen,core,driver,hermes,v8}` and the seven `@react-native-gpui/*` modules (Hermes stays installed for `@react-native-gpui/worklets` headers while V8 14.6 is the active JS engine). |
| `packages/app/gpui/desktop/Cargo.lock`                   | Pins Rust crates for the desktop shell (`../node_modules/@react-native-gpui/core/ReactGpui/...` path dependencies).                                                                                                                                                                                                                                 |
| `desktop/`, `index.js`, `routes.js`, Metro/Babel config  | Register the app, select the native runtime, and resolve its routes. The explicit route context prevents building a bundle with no app routes.                                                                                                                                                                                                      |
| `adapters/`                                              | Desktop implementations of npm packages used by the app, plus explicit unavailable-capability implementations for mobile packages. Limited ports, not complete replacements for Expo/Unistyles. App-module overrides live next to the shared files as `.gpui.ts` / `.gpui.tsx`.                                                                     |
| Shared app edits                                         | One capability gate for alpha-mask shimmer. GPUI shows the logo and labels without that effect. Existing web/iOS/Android paths keep their behavior.                                                                                                                                                                                                 |
| Native tests and this guide                              | Make the working slice reproducible and give contributors bounded follow-up work.                                                                                                                                                                                                                                                                   |

## Working slice and limits

Upstream reported a bundle containing all 24 routes, daemon connection,
workspace navigation, message rendering, and native composer editing. Those
results are from the upstream experiment, not supported fork builds.

The following are not feature-parity claims:

| Area                               | Current state                                                                                                                                                 |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Styling                            | Adapter evaluates existing Unistyles theme/style factories and breakpoints. No Nitro shadow-tree integration. Full theme/resize behavior needs QA.            |
| Storage/crypto/localization        | Native filesystem + SQLite + SHA-256 + OS randomness. Intl ships English locale data and IANA time zones. The Rust service contains Linux-specific OS access. |
| Clipboard/files                    | Text clipboard, native file dialogs, PNG/JPEG picking, and download/export adapters exist. End-to-end dialog/transfer coverage is still missing.              |
| Voice/camera/push/power inhibition | Unavailable. Requests either report the missing capability or use the app's existing unavailable-capability implementation.                                   |
| Image conversion/image clipboard   | Unavailable. The picker accepts PNG/JPEG without conversion.                                                                                                  |
| Mermaid/HTML/document previews     | Mermaid and HTML show source. Document previews report unavailable. No embedded browser backend.                                                              |
| Terminals                          | The mobile view expects an Expo `PaseoTerminal` component. No GPUI implementation yet.                                                                        |
| Diffs                              | `surface.gpui.tsx` lays diff lines out with React Native views and text. No inline review, drag selection, or scroll-to-file yet.                             |
| Plugins                            | The existing loader evaluates JS and injects host React/RN. No end-to-end plugin verification on GPUI yet.                                                    |

The initial stripped development executable was about 68 MiB, with about 10 MiB
of Hermes/JSI libraries and a 21 MiB JS bundle, approximately 100 MiB uncompressed.
That measurement excludes the daemon, is not an optimized release installer, and
does not establish memory usage or a size advantage over another renderer.

## Verification

Run the normal checks from the root. `.gpui.ts` and `.gpui.tsx` files in
`packages/app/src` and `packages/app/modules` are checked by root `typecheck`
and `lint`, while `packages/app/gpui/adapters/` is excluded from the mobile
TypeScript project.

```sh
npm run typecheck
npm run lint
npm run format:check
```

The V8 runtime does not provide several browser globals, and React Native's
`URL` does not expose a hostname. Add any missing globals in `bootstrap.js`,
not in the shared app: `text-encoding.js` must load before `web-globals.js`
because the URL implementation reads `TextEncoder` during initialization.
