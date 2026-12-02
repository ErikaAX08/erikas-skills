<!--
The review response is the BODY OF A GITHUB REVIEW (SKILL.md §8). It is posted with the review event of the verdict
(`event:` in the record at the end), so GitHub already shows "approved", "changes requested", or "commented" above it.
The body never repeats that event and never tells the reviewer what to click. Its readers are the PR author and other
reviewers: they need what to fix or decide, why, where, and the evidence, in that order.

Every fact appears once. Visible: the decision line, who must act (only when someone must), a short summary, the
findings, what is still open, the checklist. Folded in <details>: the evidence of each 🔴/🟡 and "What was reviewed".
Invisible: the pr-review record (the last HTML comment) that machines read (checker, trace, evals, spec-kit). GitHub hides HTML
comments, so checklist tags also go in an inline comment.

Write for a person (SKILL.md §8, Writing for people): the point first, one fact per sentence, the exact file, function,
number, or flag. Translate every visible label and heading (SKILL.md §2). No em or en dashes in prose. Omit any group,
section, or line that would be empty; never write "None". No skill jargon in the visible text or in "What was
reviewed": no lens names, candidate counts, invariant IDs, H, or trace IDs (they go in the record).

Decision line (first line), by verdict, then the counts in words:
  | Verdict                      | Decision line                                                   |
  | APPROVE                      | **No blocking issues.** (+ one sentence on why it is safe)      |
  | APPROVE WITH SUGGESTIONS     | **No blocking issues.** n optional suggestions.                 |
  | REQUEST CHANGES              | **Changes required.** n blocking issues: F-1, F-2.              |
  | BLOCKED – PENDING VALIDATION | **Merge blocked until <fact> is verified.**                     |
  | BLOCKED – PENDING DECISION   | **Merge blocked until <role> decides F-n.**                     |
  Entry point A (before the PR exists): "open the PR" for "merge".

The PR author is named by GitHub login (`@login`, from `gh pr view --json author`), so GitHub notifies them: in
their own bullet when they must act, otherwise once in the summary ("The PR from @login …"). Other roles keep their
role name unless the review knows the person. Entry point A has no PR yet: `author: none`, and the author is "Author".

Role bullets: only for someone who must act before the merge, in the order they act. Never the reviewer. An approval
usually has none: optional suggestions speak for themselves. With 🚀, a bullet for whoever deploys: "deploy following
F-n, F-m in order".

Findings: one group per kind, in this order: Blocking (🔴), Decisions (🟡), Deploy steps (🚀), Suggestions (⚪). Each
finding is its heading plus AT MOST FOUR visible lines (🟡 option lines do not count); the rest goes in its <details>.
✅ findings go folded, under "Ruled out" in "What was reviewed".
-->
**Changes required.** One blocking issue (F-1), one decision (F-2), one deploy step (F-3), one optional suggestion (F-4).

- **@<author login>:** fix F-1 and request a new review.
- **<Product | Operations | Architecture>:** choose an option for F-2.
- **Whoever deploys:** after the merge, follow F-3.

<Two or three plain sentences: what the PR from @<author login> changes, where the risk is (or why there is none), and how to roll it back.>

## Blocking

<!-- Severity: Critical for impact class 1–3, High for 4–6 (SKILL.md Phase 7). Certainty: Fact or Inference. -->
### 🔴 F-1 · <Critical | High> — <what breaks, in a few words>

`path:line[-end] @ <sha> (base|head)` · Certainty: <Fact | Inference>

**<What breaks, for whom.>** <When it happens in the real flow.>
Fix: <the exact change: file and behavior>. A ```diff block only when the exact code is known.
Closes with: <the test or evidence that settles it>.

<details>
<summary>Evidence for F-1</summary>

What changed: <before and now, with base and head citations>.

Impact: <who is affected and how many>.

Evidence: <the cited code, contract, executed test, log, metric, or sanitized query>.

How it was checked: <what was done to disprove it, and why it still holds>.

</details>

## Decisions

<!-- Severity: High when ignoring the decision leads to impact class 1–3, otherwise Medium. -->
### 🟡 F-2 · <High | Medium> — <the choice, in a few words>

`path:line @ <sha> (head)` · Certainty: <Fact | Inference | Conditional risk>

**<What merging would decide without saying so, and for whom.>** <When the behavior applies.>
Decides: **<product | operations | architecture>**. The evidence favors <option letter> because <cited reason>.
- A: <option> → <consequence> → verdict `<review label it leads to>`
- B: <option> → <consequence> → verdict `<review label it leads to>`

<details>
<summary>Evidence for F-2</summary>

Facts: <cited facts, no judgement; for Conditional risk, the condition and how to verify it>.

Impact: <who is affected and how many>.

How it was checked: <what was done to disprove the facts, and why they stand>.

</details>

## Deploy steps

<!-- Steps run in ID order. Severity: High when skipping the step leads to impact class 1–3, otherwise Medium. -->
### 🚀 F-3 · <High | Medium> — <the step, in a few words>

`path:line @ <sha> (head)` · Certainty: <Fact | Inference | Conditional risk>

**Step:** <the exact action and when it runs relative to the rollout, migration, flag, or job>.
If skipped: <what breaks, for whom, for how long>.
Rollback: <what reverting the code does after this step ran, and the safe way back>.

## Suggestions (optional)

<!-- Never style, formatting, naming, or readability. -->
### ⚪ F-4 · Medium — <the improvement, in a few words>

`path:line @ <sha> (head)` · Certainty: <Fact | Inference | Conditional risk | Open question>

**<The bounded risk: what, for whom, at most what cost.>**
Fix: <the concrete change: file and behavior>.
Closes with: <the test, metric, or follow-up that settles it>.

## Still open

<!-- Only when something is open. [prerequisite] items name their owner and map their outcomes. -->

- [prerequisite] <short name> (owner: **<author | operations>**): I could not verify <fact>. It matters because <cited evidence that makes the bad answer plausible>. To close it: <exact query, test, or evidence>. Outcomes: <result → review label; …>.
- <short name>: I could not verify <fact>. To close it: <exact query, test, or evidence>.

## Provided findings

<!-- Only when the caller supplied findings (assets/supplied-findings.md). One line per item, in input order. -->

- <caller ID> → F-<n>
- <caller ID> → discarded: <reason>
- <caller ID> → out of scope: style

## Checklist

<!-- Only the groups that have items, under a translated bold label. The group tag and anchor go in the inline comment (SKILL.md §8). -->

**Before merging**
- [ ] <action, as an instruction> (F-1) <!-- [before-merge] anchor: F-1 -->

**Recommended**
- [ ] <non-gating action> (F-4) <!-- [recommended] anchor: F-4 -->

**Before deploying**
- [ ] <ordered deploy action> (F-3) <!-- [before-deploy] anchor: F-3 -->

**After deploying**
- [ ] <what to check on the deployed flow> <!-- [after-deploy] anchor: flow <name> -->

<details>
<summary>What was reviewed</summary>

- Commits: `<base ref>` at `<merge-base sha>` to `<head sha>` (<n> commits, <files> files). CI: <checks and status>.
- Flows traced: <entry → … → exit, in plain words>.
- Required approvals: <code owners and required reviews | none | not readable (reason)>.

### Verified

- <a fact the review confirmed, with its citation. An impact the objective accepts: "Accepted by <source>: <impact>." in the report language>

### Tests

- Ran: <command, exit code, duration, result | not run: reason>.
- Read: <tests read, with file::test citations>.
- Missing: <each applicable case without a test, and the risk it leaves open>.

### Operational queries

<!-- One bullet per executed query; omit when none ran. -->

- <who authorized it>: ran <sanitized operation, UTC range, limits> on <environment>. Result: <aggregate fact>. Limits: <retention, delay, sampling>.

### After deploying

<!-- When at least one flow was traced. A plan for whoever deploys: the review never runs these checks. -->

- <flow>: success shows as <log or metric> (`path:line @ <sha> (head)`); a regression shows as <log or metric>. Smoke test: <one step and its expected result>. Revert if <signal> <condition> within <window>.

### Ruled out

### ✅ F-5 — <the suspicion, in a few words>

Suspected: <what was suspected>. Ruled out because <the cited fact that disproves it>.

</details>

<!-- pr-review
verdict: <APPROVE | APPROVE WITH SUGGESTIONS | REQUEST CHANGES | BLOCKED – PENDING VALIDATION | BLOCKED – PENDING DECISION>
event: <APPROVE | REQUEST_CHANGES | COMMENT>
owner: <author | merger | product | operations | architecture>
author: <@login of the PR author (entry point B) | none (entry point A)>
next: <one action, as an instruction>
unblocks: <result → review label; … for every blocking item | merge now | merge now, then deploy following F-n in order>
risks: <none | F-n, …>
rollback: <safe | steps | none-possible>: <evidence or finding IDs>
merge-base: <sha>
head: <sha>
base: <ref> (<confirmed via <method> | unconfirmed: detected via <method>>)
scope: entry point <A | B>; PR <number, state, draft | none>; issue <link | none>; local changes <included | excluded | none>; worktree <path, removed | none>; date <UTC>
method: size <S | M | L | docs-only | noise-only>; H <n>; H_test <t>; noise <m>; mode <single agent | multi-agent>; lenses <list>; candidates <N> (confirmed <K>, refuted <J>, unresolved <L>); trace <RUN_ID | off>
coverage: <lens → F-n | Verified | Still open, one per lens>; invariants not applicable <I-n, …>; base drift <none | outcome>
-->
