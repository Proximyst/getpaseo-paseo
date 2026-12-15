import {
  resolveBaseRefInput,
  resolveRemoteBranchBaseRef,
  resolveRepositoryDefaultBaseRef,
  resolveRepositoryDefaultBranch,
} from "../utils/worktree-base-ref.js";
import type {
  PluginWorktreeCreateInput,
  PluginWorktreeCreateRequest,
} from "@getpaseo/plugin/server";
import type { PluginLifecycle } from "./plugins/lifecycle/index.js";
import type { PluginWorktreeManagerRuntime } from "./plugins/runtime.js";
import { createNameId } from "mnemonic-id";
import { randomUUID } from "node:crypto";
import {
  setPaseoWorktreeUntrustedSource,
  type WorktreeReview,
} from "../utils/worktree-metadata.js";

import type { ForgeService } from "../services/forge-service.js";
import {
  createWorktree,
  fetchFirstAvailableRef,
  prepareWorktreeBranchOff,
  type PreparedWorktreeBranchOff,
  resolveDefaultWorktreePath,
  resolveGitRefUntrustedSource,
  runPluginWorktreeManagerCheckout,
  setBranchUntrustedSource,
  slugify,
  validateBranchSlug,
  type CreatedWorktree,
} from "../utils/worktree.js";
import {
  resolveWorktreeCreationIntent,
  type ResolveWorktreeCreationIntentInput,
  UnsupportedForgeCheckoutTargetError,
  type WorktreeCreationIntent,
  worktreeUntrustedSource,
} from "./resolve-worktree-creation-intent.js";
import type { ChangeRequestCheckoutSource, FirstAgentContext } from "@getpaseo/protocol/messages";
import type { WorkspaceGitService } from "./workspace-git-service.js";
import { listGitHubFetchRemotes } from "../utils/git-fetch-remotes.js";
import { runWithRepositoryRoot } from "../utils/git-repository-discovery.js";
import { runGitCommand, runWithGitCommandPriority } from "../utils/run-git-command.js";

import type { UntrustedWorkspaceSource } from "./workspace-automation-gate.js";

export interface CreateWorktreeCoreInput {
  cwd: string;
  worktreeSlug?: string;
  branchName?: string;
  refName?: string;
  /**
   * Where a new branch starts when the request names no `refName`. Only a branch-off without a
   * change request reads it: a checkout or a change request names its own target.
   */
  baseBranch?: string;
  action?: "branch-off" | "checkout" | "review";
  checkoutSource?: ChangeRequestCheckoutSource;
  githubPrNumber?: number;
  firstAgentContext?: FirstAgentContext;
  paseoHome?: string;
  worktreesRoot?: string;
}

export interface CreateWorktreeCoreDeps {
  lifecycle?: Pick<PluginLifecycle, "before">;
  worktreeManagers?: Pick<
    PluginWorktreeManagerRuntime,
    "hasWorktreeManager" | "createWorktree" | "removeWorktree"
  >;
  github: ForgeService;
  workspaceGitService?: Pick<WorkspaceGitService, "resolveRepoRoot" | "resolveForge">;
}

export interface CreateWorktreeCoreResult {
  worktree: CreatedWorktree;
  intent: WorktreeCreationIntent;
  untrustedSource?: UntrustedWorkspaceSource;
  repoRoot: string;
  created: boolean;
  review?: WorktreeReview;
}

export async function createWorktreeCore(
  input: CreateWorktreeCoreInput,
  deps: CreateWorktreeCoreDeps,
): Promise<CreateWorktreeCoreResult> {
  return runWithGitCommandPriority("high", async () => {
    const repoRoot = await resolveWorktreeRepoRoot(input, deps.workspaceGitService);
    return runWithRepositoryRoot(repoRoot, () =>
      createWorktreeAtRepositoryRoot(input, deps, repoRoot),
    );
  });
}

async function createWorktreeAtRepositoryRoot(
  input: CreateWorktreeCoreInput,
  deps: CreateWorktreeCoreDeps,
  repoRoot: string,
): Promise<CreateWorktreeCoreResult> {
  if (input.action === "review") return createReviewWorktree(input, repoRoot, deps.github);
  if (input.checkoutSource?.expectedHeadSha || input.checkoutSource?.expectedBaseSha) {
    throw new Error("Expected revisions require the review worktree action");
  }
  const requestedWorktreeSlug = input.worktreeSlug
    ? normalizeWorktreeSlug(input.worktreeSlug)
    : undefined;
  const intentInput = buildWorktreeCreationIntentInput(input, requestedWorktreeSlug);

  const forge = await resolveForge(repoRoot, deps, intentInput);
  let intent = await resolveWorktreeCreationIntent(intentInput, repoRoot, {
    forge: forge.forge,
    forgeService: forge.service,
    resolveDefaultBaseRef: resolveRepositoryDefaultBaseRef,
    resolveDefaultBranch: resolveRepositoryDefaultBranch,
    fetchRef: ({ repoRoot: cwd, sources, destination }) =>
      fetchFirstAvailableRef({ cwd, sources, destination }),
    resolveRemoteBranchBaseRef,
  });
  intent = await normalizeIntentBase(repoRoot, intent);
  const initialSlug = requestedWorktreeSlug ?? worktreeSlugForIntent(intent);

  const defaultPath = await resolveDefaultWorktreePath({
    cwd: repoRoot,
    paseoHome: input.paseoHome,
    worktreesRoot: input.worktreesRoot,
    worktreeSlug: initialSlug,
  });
  const { stdout: sourceRoot } = await runGitCommand(["rev-parse", "--show-toplevel"], {
    cwd: input.cwd,
  });
  const sourceCheckout = sourceRoot.trim();
  const request = describeCreationRequest(intent, {
    repoRoot,
    sourceCheckout,
    slug: initialSlug,
    path: defaultPath,
  });
  const transformed = deps.lifecycle
    ? await deps.lifecycle.before("worktree.create.before", request)
    : request;
  const originalUntrustedSource = worktreeUntrustedSource(intent);
  const normalizedSlug = validateWorktreeSlug(transformed.slug);
  intent = creationIntentFromRequest(transformed, intent);
  const untrustedSource =
    originalUntrustedSource ??
    worktreeUntrustedSource(intent) ??
    (await resolveIntentRefUntrustedSource(repoRoot, intent));

  const { worktree: managedWorktree, preparedBranchOff } = await tryCreateWithWorktreeManager({
    repoRoot,
    transformed,
    intent,
    untrusted: Boolean(untrustedSource),
    input,
    deps,
  });
  const createdWorktree =
    managedWorktree ??
    (await createWorktree({
      cwd: repoRoot,
      worktreeSlug: normalizedSlug,
      worktreePath: transformed.path,
      source: intent,
      preparedBranchOff,
      paseoHome: input.paseoHome,
      worktreesRoot: input.worktreesRoot,
    }));
  if (untrustedSource) {
    await setPaseoWorktreeUntrustedSource(createdWorktree.worktreePath, untrustedSource);
    if (createdWorktree.branchName) {
      await setBranchUntrustedSource({
        cwd: repoRoot,
        branchName: createdWorktree.branchName,
        untrustedSource,
      });
    }
  }
  return {
    worktree: createdWorktree,
    intent,
    untrustedSource,
    repoRoot,
    created: true,
  };
}

function worktreeSlugForIntent(intent: WorktreeCreationIntent): string {
  switch (intent.kind) {
    case "branch-off":
    case "checkout-branch":
      return normalizeWorktreeSlug(intent.branchName);
    case "checkout-change-request":
    case "checkout-github-pr":
      return normalizeWorktreeSlug(intent.localBranchName ?? intent.headRef);
  }
}

function buildWorktreeCreationIntentInput(
  input: CreateWorktreeCoreInput,
  requestedWorktreeSlug: string | undefined,
): ResolveWorktreeCreationIntentInput {
  const changeRequest = input.checkoutSource !== undefined || input.githubPrNumber !== undefined;
  // Leaving the action unset preserves legacy change-request checkout behavior.
  let action: ResolveWorktreeCreationIntentInput["action"];
  if (input.action === "checkout") {
    action = "checkout";
  } else if (input.action === "branch-off" || !changeRequest) {
    action = "branch-off";
  }

  // Leaving the action unset preserves legacy change-request checkout behavior.
  const branchOff = action === "branch-off";
  return {
    action,
    refName: input.refName ?? (branchOff && !changeRequest ? input.baseBranch : undefined),
    checkoutSource: input.checkoutSource,
    githubPrNumber: input.githubPrNumber,
    branchName: branchOff ? input.branchName?.trim() : undefined,
    worktreeSlug: branchOff
      ? (requestedWorktreeSlug ?? normalizeWorktreeSlug(createNameId()))
      : requestedWorktreeSlug,
  };
}

async function normalizeIntentBase(
  repoRoot: string,
  intent: WorktreeCreationIntent,
): Promise<WorktreeCreationIntent> {
  return intent.kind === "branch-off"
    ? { ...intent, baseBranch: await resolveBaseRefInput(repoRoot, intent.baseBranch) }
    : intent;
}

async function resolveIntentRefUntrustedSource(
  repoRoot: string,
  intent: WorktreeCreationIntent,
): Promise<UntrustedWorkspaceSource | undefined> {
  if (intent.kind === "checkout-branch") {
    return resolveGitRefUntrustedSource({ cwd: repoRoot, ref: intent.branchName });
  }
  if (intent.kind === "branch-off") {
    const existingBranchSource = await resolveGitRefUntrustedSource({
      cwd: repoRoot,
      ref: `refs/heads/${intent.branchName}`,
    });
    return (
      existingBranchSource ??
      resolveGitRefUntrustedSource({ cwd: repoRoot, ref: intent.baseBranch })
    );
  }
  return undefined;
}

async function tryCreateWithWorktreeManager(options: {
  repoRoot: string;
  transformed: PluginWorktreeCreateRequest;
  intent: WorktreeCreationIntent;
  untrusted: boolean;
  input: Pick<CreateWorktreeCoreInput, "paseoHome" | "worktreesRoot">;
  deps: Pick<CreateWorktreeCoreDeps, "worktreeManagers">;
}): Promise<{ worktree: CreatedWorktree | null; preparedBranchOff?: PreparedWorktreeBranchOff }> {
  const { repoRoot, transformed, intent, untrusted, input, deps } = options;
  let preparedBranchOff: PreparedWorktreeBranchOff | undefined;
  const worktree = await runPluginWorktreeManagerCheckout({
    cwd: repoRoot,
    source: intent,
    operation: "create",
    untrusted,
    paseoHome: input.paseoHome,
    worktreesBaseRoot: input.worktreesRoot,
    worktreeManagers: deps.worktreeManagers,
    run: async ({ changeRequestHeadSha }) => {
      let request: PluginWorktreeCreateInput = {
        ...transformed,
        untrusted,
        ...(changeRequestHeadSha ? { headSha: changeRequestHeadSha } : {}),
      };
      if (request.kind === "branch-off" && intent.kind === "branch-off") {
        preparedBranchOff = await prepareWorktreeBranchOff(repoRoot, intent);
        request = { ...request, baseRef: preparedBranchOff.baseRef };
      }
      return deps.worktreeManagers!.createWorktree(request);
    },
  });
  return { worktree, preparedBranchOff };
}

function parseReviewCheckoutSource(input: CreateWorktreeCoreInput): WorktreeReview {
  const source = input.checkoutSource;
  const repository = source?.projectPath?.trim().toLowerCase();
  const headSha = source?.expectedHeadSha?.toLowerCase();
  const baseSha = source?.expectedBaseSha?.toLowerCase();
  if (
    !source ||
    (source.forge !== undefined && source.forge !== "github") ||
    !Number.isSafeInteger(source.number) ||
    source.number <= 0 ||
    !repository ||
    !/^[a-z0-9_.-]+\/[a-z0-9_.-]+$/.test(repository) ||
    !headSha ||
    !/^[0-9a-f]{40}$/.test(headSha) ||
    !baseSha ||
    !/^[0-9a-f]{40}$/.test(baseSha)
  ) {
    throw new Error(
      "Review checkout requires a GitHub repository, PR number, and full head and base SHAs",
    );
  }
  return { repository, number: source.number, headSha, baseSha };
}

async function createReviewWorktree(
  input: CreateWorktreeCoreInput,
  repoRoot: string,
  github: ForgeService,
): Promise<CreateWorktreeCoreResult> {
  const review = parseReviewCheckoutSource(input);
  const { repository, headSha, baseSha } = review;
  const remoteName = await findReviewRemoteName(repoRoot, repository);
  const target = await github.getPullRequestCheckoutTarget({
    cwd: repoRoot,
    number: review.number,
    repository,
    force: true,
    reason: "verify pinned review revisions",
  });
  if (target.number !== review.number || !target.baseRefName.trim()) {
    throw new Error(`Unable to resolve GitHub PR ${repository}#${review.number}`);
  }
  const revisionChanged = `GitHub PR ${repository}#${review.number} changed; refresh the PR before reviewing`;
  if (target.headSha?.toLowerCase() !== headSha || target.baseSha?.toLowerCase() !== baseSha) {
    throw new Error(revisionChanged);
  }
  const temporary = `refs/paseo/review-fetch/${randomUUID()}`;
  const fetchedHead = `${temporary}/head`;
  const fetchedBase = `${temporary}/base`;
  try {
    await runGitCommand(
      [
        "fetch",
        "--atomic",
        "--no-tags",
        "--no-recurse-submodules",
        "--no-write-fetch-head",
        "--refmap=",
        "--",
        remoteName,
        `refs/pull/${review.number}/head:${fetchedHead}`,
        `${baseSha}:${fetchedBase}`,
      ],
      { cwd: repoRoot, timeout: 120_000 },
    );
    const [{ stdout: actualHead }, { stdout: actualBase }] = await Promise.all([
      runGitCommand(["rev-parse", "--verify", `${fetchedHead}^{commit}`], { cwd: repoRoot }),
      runGitCommand(["rev-parse", "--verify", `${fetchedBase}^{commit}`], { cwd: repoRoot }),
    ]);
    if (actualHead.trim() !== headSha || actualBase.trim() !== baseSha) {
      throw new Error(revisionChanged);
    }
    const worktreeSlug = normalizeWorktreeSlug(input.worktreeSlug ?? `review-pr-${review.number}`);
    const worktree = await createWorktree({
      cwd: repoRoot,
      worktreeSlug,
      source: { kind: "restore-commit", commit: headSha, baseRef: target.baseRefName, review },
      paseoHome: input.paseoHome,
      worktreesRoot: input.worktreesRoot,
    });
    return {
      worktree: { ...worktree, branchName: worktree.branchName ?? "" },
      intent: {
        kind: "checkout-change-request",
        forge: "github",
        changeRequestNumber: review.number,
        headRef: target.headRefName,
        baseRefName: target.baseRefName,
      },
      repoRoot,
      created: true,
      review,
    };
  } finally {
    await Promise.all(
      [fetchedHead, fetchedBase].map((ref) =>
        runGitCommand(["update-ref", "-d", ref], { cwd: repoRoot }).catch(() => {}),
      ),
    );
  }
}

async function findReviewRemoteName(repoRoot: string, repository: string): Promise<string> {
  const remote = (await listGitHubFetchRemotes(repoRoot)).find(
    (candidate) => candidate.repository === repository,
  );
  // Fetch by name to avoid applying insteadOf again to the already-rewritten URL.
  if (remote) return remote.name;
  throw new Error(`Selected checkout has no GitHub remote for ${repository}`);
}

function describeCreationRequest(
  intent: WorktreeCreationIntent,
  placement: Pick<PluginWorktreeCreateRequest, "repoRoot" | "sourceCheckout" | "slug" | "path">,
): PluginWorktreeCreateRequest {
  if (intent.kind === "branch-off")
    return {
      ...placement,
      kind: intent.kind,
      branch: intent.branchName,
      baseRef: intent.baseBranch,
      ...(intent.startPoint ? { startPoint: intent.startPoint } : {}),
    };
  if (intent.kind === "checkout-branch")
    return { ...placement, kind: intent.kind, branch: intent.branchName };
  const { localBranchName, baseRefName, ...facts } = intent;
  return {
    ...placement,
    ...facts,
    branch: localBranchName ?? intent.headRef,
    baseRef: baseRefName,
  };
}

function creationIntentFromRequest(
  request: PluginWorktreeCreateRequest,
  original: WorktreeCreationIntent,
): WorktreeCreationIntent {
  if (request.kind === "branch-off") {
    // Plugins see the base; where a branch off a fork's change request starts stays Paseo's.
    const startPoint = original.kind === "branch-off" ? original.startPoint : undefined;
    return {
      kind: request.kind,
      branchName: request.branch,
      baseBranch: request.baseRef,
      ...(startPoint ? { startPoint } : {}),
    };
  }
  if (request.kind === "checkout-branch") {
    return {
      kind: request.kind,
      branchName: request.branch,
    };
  }
  const {
    repoRoot: _repoRoot,
    sourceCheckout: _checkout,
    slug: _slug,
    path: _path,
    branch,
    baseRef,
    ...facts
  } = request;
  const keepLocalBranchName =
    branch !== request.headRef ||
    ((original.kind === "checkout-change-request" || original.kind === "checkout-github-pr") &&
      original.localBranchName !== undefined);
  return {
    ...facts,
    ...(keepLocalBranchName ? { localBranchName: branch } : {}),
    baseRefName: baseRef,
  };
}

async function resolveForge(
  repoRoot: string,
  deps: CreateWorktreeCoreDeps,
  intentInput: ResolveWorktreeCreationIntentInput,
): Promise<{ forge: string; service: ForgeService }> {
  if (
    intentInput.checkoutSource?.forge === "github" &&
    intentInput.checkoutSource.projectPath !== undefined
  ) {
    // Inbox checkout selects a specific github.com remote, not the project's default forge.
    return { forge: "github", service: deps.github };
  }
  const resolution = await deps.workspaceGitService?.resolveForge(repoRoot);
  if (!resolution) {
    if (intentInput.checkoutSource?.forge && intentInput.checkoutSource.forge !== "github") {
      throw new UnsupportedForgeCheckoutTargetError(intentInput.checkoutSource.forge);
    }
    // No recognized remote: fall back to GitHub, the wire-default forge.
    return { forge: "github", service: deps.github };
  }
  return { forge: resolution.forge, service: resolution.service };
}

export async function resolveWorktreeRepoRoot(
  input: Pick<CreateWorktreeCoreInput, "cwd" | "paseoHome">,
  workspaceGitService?: Pick<WorkspaceGitService, "resolveRepoRoot">,
): Promise<string> {
  if (!workspaceGitService) {
    throw new Error("Create worktree requires WorkspaceGitService");
  }

  return workspaceGitService.resolveRepoRoot(input.cwd);
}

function validateWorktreeSlug(slug: string): string {
  const validation = validateBranchSlug(slug);
  if (!validation.valid) {
    throw new Error(`Invalid worktree name: ${validation.error}`);
  }
  return slug;
}

function normalizeWorktreeSlug(value: string): string {
  return validateWorktreeSlug(slugify(value));
}
