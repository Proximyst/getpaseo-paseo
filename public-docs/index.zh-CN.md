---
title: 快速上手
description: 安装 Paseo，随时随地运行编程 Agent。
nav: 快速上手
---

# 快速上手 {#getting-started}

本 fork 是用于运行编程 Agent、编辑文件、审查改动和测试的开发环境。Agent 在 Linux 上运行。你可以通过 Linux 桌面应用、浏览器或 CLI 使用它；具体客户端支持的[连接方式](/docs/connectivity)包括直接连接、SSH 和本地 Unix 套接字。不支持 Docker、原生移动应用、中继、Windows 或 macOS。

## Linux 桌面应用（推荐） {#desktop-app-recommended}

从[本 fork 的 GitHub 发布页面](https://github.com/Proximyst/getpaseo-paseo/releases)下载 Linux 桌面安装包，或[从源码构建](https://github.com/Proximyst/getpaseo-paseo/blob/main/docs/development.md)。`getpaseo/paseo` 的上游发布不是本 fork 的构建。

桌面应用自带 daemon 并会自动启动，无需单独安装。

## 服务器 / CLI {#server--cli}

适用于无界面的机器、开发机，或任何你想在没有桌面界面的情况下运行 daemon 的场景：

```bash
npm install -g @getpaseo/cli
paseo
```

Paseo 会在本地启动 daemon。你可以在同一台机器上使用桌面应用或 CLI，通过可信的局域网或 VPN 直接连接，或从桌面应用或 CLI 通过 SSH 连接。不支持中继配对。

daemon 还可以自己提供浏览器网页应用，这样你无需托管版应用也能使用完整界面。参见[自托管网页界面](/docs/web-ui)。

配置和本地状态位于 `PASEO_HOME` 下（默认为 `~/.paseo`）。

## 接下来 {#where-next}

- [运行并行任务](/docs/parallel-development)：在桌面应用中使用独立的 worktree、审查 diff 并测试改动。
- [连接](/docs/connectivity)：直接连接、SSH 或 Tailscale。
- [工作区](/docs/workspaces)：Paseo 所围绕的项目、工作区和会话模型。
- [Provider](/docs/providers)：什么是 Provider，以及 Paseo 如何封装现有 CLI。
- [编排](/docs/orchestration)：让一个 Agent 把工作委派给其他 Provider 和模型。
- [插件](/docs/plugins)：添加受信任的本地界面、侧边栏操作、daemon 行为和 Composer 附件。
- [CLI 参考](/docs/cli)：所有命令。
- [自托管网页界面](/docs/web-ui)：从你自己的 daemon 提供浏览器应用。
- [GitHub 仓库](https://github.com/getpaseo/paseo)
- [报告问题](https://github.com/getpaseo/paseo/issues)

## 前置条件 {#prerequisites}

Paseo 管理其他 Agent，本身并不附带 Agent。要让它发挥作用，请先自行安装至少一个 Provider CLI，并确认它能使用你的凭据正常工作。完整列表见[支持的 Provider](/docs/supported-providers)。

你还需要安装并认证 [GitHub CLI](https://cli.github.com/)（`gh`）。Paseo 用它实现感知 PR 的 worktree 和一些编排功能。
