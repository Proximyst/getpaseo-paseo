---
title: Updates
description: How Stable and Beta updates work for Paseo on Linux and how to switch channels.
nav: Updates
order: 5
category: Getting started
---

# Updates

Linux desktop and the CLI have two release channels: **Stable** and **Beta**. Stable is the default and is recommended for everyday use. Betas are release candidates, published when a release needs testing.

## Version numbers

Paseo follows [Semantic Versioning](https://semver.org). For example, `v0.21.4-beta.1` and `v0.21.4-beta.2` are candidates for the same stable version, `v0.21.4`.

## Stable channel

Stable desktop updates roll out gradually over **18 hours**. After installing an update, the desktop app waits **24 hours** before taking another regular release. Urgent fixes skip the wait. To bypass both delays, use **Check** in **Settings → About**, then choose to update when a release is available. The app downloads it if needed and restarts to install it.

Use your package manager instead for desktop packages installed through it, such as the Arch Linux package.

## Beta channel

Beta desktop updates skip the staged rollout and the 24-hour wait, including when a beta is promoted to stable. The desktop app's **Automatic updates** setting still applies.

| Platform      | How to get betas                                                         |
| ------------- | ------------------------------------------------------------------------ |
| Linux desktop | Open **Settings → About** and select **Beta** under **Release channel**. |
| CLI           | Run `npm install -g @getpaseo/cli@beta`.                                 |

### Going back to Stable

On desktop, select **Stable** under **Release channel**. The app won't downgrade, so the beta stays installed until a newer stable version is available. To switch immediately, install a stable package from the [fork's GitHub releases](https://github.com/Proximyst/getpaseo-paseo/releases).

For the CLI, run `npm install -g @getpaseo/cli@latest` to install Stable even if it is older than your beta.

## What to do if something breaks

Report problems with fork builds on the [fork's GitHub issue tracker](https://github.com/Proximyst/getpaseo-paseo/issues). Include the version shown in **Settings → About** or by `paseo --version`.
