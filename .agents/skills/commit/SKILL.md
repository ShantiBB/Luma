---
name: commit
description: Split requested changes into focused local Git commits with short English subjects.
---

# Commit

Inspect Git status, staged and unstaged diffs, and relevant untracked files. Respect the user's scope. For a preview or plan, show the proposed subjects and file groups without modifying Git.

- Give each commit one purpose that can be reviewed and reverted independently. Split unrelated features, fixes, and cleanup, even within a single file.
- Keep the matching tests, documentation, and required dependencies with their change. Order prerequisites first so each step remains usable.
- Stage specific paths or hunks. Preserve unrelated staged work. Exclude secrets, local settings, and disposable build output.
- Review the staged diff before each commit. Run checks relevant to the change.
- Use one short English subject in the imperative mood. Aim for 50 characters or fewer. Name the behavior directly, e.g. `Hide subtitle controls until hover` or `Cache word translations locally`.
- After committing, report the short hashes, subjects, and any remaining changes. Push or rewrite history only on explicit request.
