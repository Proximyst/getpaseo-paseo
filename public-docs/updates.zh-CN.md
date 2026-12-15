---
title: 更新
description: Paseo 在 Linux 上的稳定版和测试版如何更新，以及如何切换渠道。
nav: 更新
---

# 更新 {#updates}

Linux 桌面端和 CLI 有两个发布渠道：**Stable**（稳定版）和 **Beta**（测试版）。稳定版是默认选项，适合日常使用。需要测试时才会发布候选版本。

## 版本号 {#version-numbers}

Paseo 遵循[语义化版本](https://semver.org)。例如，`v0.21.4-beta.1` 和 `v0.21.4-beta.2` 都是同一个稳定版 `v0.21.4` 的候选版本。

## 稳定版渠道 {#stable-channel}

桌面端稳定版会在 **18 小时**内逐步推送。安装更新后，桌面应用会等待 **24 小时**再接收下一个常规版本。紧急修复不受这段等待限制。要跳过分批推送和等待，请在 **设置 → 关于** 中选择 **检查**，发现新版本后再选择更新。应用会在需要时下载更新，并重启以完成安装。

如果桌面端是通过软件包管理器安装的（例如 Arch Linux 软件包），请用该软件包管理器更新。

## 测试版渠道 {#beta-channel}

桌面端测试版更新不经过分批推送，也不受 24 小时等待限制；测试版升级为稳定版时也是如此。桌面应用的 **自动更新** 设置仍然生效。

| 平台         | 获取测试版的方式                                        |
| ------------ | ------------------------------------------------------- |
| Linux 桌面端 | 打开 **设置 → 关于**，在 **发布通道** 下选择 **Beta**。 |
| CLI          | 运行 `npm install -g @getpaseo/cli@beta`。              |

### 切换回稳定版 {#going-back-to-stable}

在桌面端，在 **发布通道** 下选择 **Stable**。应用不会自动降级，当前测试版会保留到更新的稳定版可用为止。要立即切换，请从[本 fork 的 GitHub 发布页面](https://github.com/Proximyst/getpaseo-paseo/releases)安装稳定版软件包。

对于 CLI，请运行 `npm install -g @getpaseo/cli@latest`；即使稳定版比当前测试版旧，也会安装稳定版。

## 出现问题怎么办 {#what-to-do-if-something-breaks}

如遇到本 fork 构建的问题，请到[本 fork 的 GitHub 问题跟踪页面](https://github.com/Proximyst/getpaseo-paseo/issues)反馈，并附上 **设置 → 关于** 或 `paseo --version` 显示的版本号。
