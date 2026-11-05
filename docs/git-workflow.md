# Git Workflow

## Scope and Approval

Use this document when preparing or executing Git delivery, choosing a
synchronization strategy, or assessing branch divergence and conflicts.

The declaration, approval, and task-closure rules in `AGENTS.md` remain
authoritative. This document supplies the synchronization procedure for an
approved Git scope.

## Push Synchronization

Before execution, confirm the repository, current branch, working-tree state,
intended commits, expected remote, and target branch. Include fetching and any
required synchronization in the declared push scope.

After approval:

1. Fetch the expected remote and inspect branch divergence again.
2. If the local branch is only ahead, push normally.
3. If the remote branch has commits absent locally, rebase the unpublished
   local commits onto that remote branch, then push normally. If there are no
   local commits to replay, fast-forward to the remote branch.
4. Do not create a merge commit by default.
5. If the rebase conflicts, stop and report the conflicting files and the
   decision required. Do not guess a resolution.

A routine rebase of unpublished commits within the declared, approved push
scope does not require another approval. Re-observe changed repository state
and apply the scope-refresh rules in `AGENTS.md`.

Preserve unrelated user and teammate changes. Force pushes, destructive resets,
discarding work, and rewriting already-published remote history require a
separate declaration and explicit approval for the exact action and target.

## Commit Messages and Verification

Write commit messages in English and follow recent relevant history for
prefixes, module names, wording, and punctuation.

After synchronization, verify that intended changes and remote commits are
preserved. After push, verify the remote branch tip and working-tree state.
Report resulting commit hashes, the remote and branch, and verification status.
