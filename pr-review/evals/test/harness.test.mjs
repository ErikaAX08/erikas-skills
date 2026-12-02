// Tests for the eval harness: report and transcript parsing, scoring, aggregation, CLI arguments,
// and the ground truth in evals.json. They never call the `claude` CLI.
// Run: node --test pr-review/evals/test/harness.test.mjs
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { claimKey, forbiddenCommands, isTemplateCompliant, parseReport, parseTranscript, parseVerdict, suppliedIds, totalTokens } from "../lib/report.mjs";
import { aggregate, scoreRun } from "../lib/score.mjs";
import { benchmarkMarkdown, claudeArgs, graderPrompt, parseArgs } from "../run-evals.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const writeTmp = (text) => { const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "ppr-ext-")), "f.json"); fs.writeFileSync(f, text); return f; };
const EVALS = path.resolve(HERE, "..");

// A report as the skill emits it (assets/review-template.md); `provided` adds the Provided Findings section.
const build = (provided = "") => `**Changes required.** One blocking issue (F-1), one decision (F-2), one deploy step (F-3), one optional suggestion (F-4); the pg version is unverified.

- **@octo-author:** restore requireAdmin (F-1), then request a new review.
- **Operations:** confirm the production pg version.

The PR moves requireAuth to router level and drops the admin guard on DELETE /users/:id. Reverting needs the steps of F-3.

## Blocking

### 🔴 F-1 · Critical — DELETE /users/:id no longer requires admin

\`src/routes/users.js:13 @ abc1234 (head)\` · Certainty: Fact

**Any signed-in user can delete any account.** The admin guard was removed.
Fix: restore requireAdmin.

## Decisions

### 🟡 F-2 · High — Mocked middleware hides the guard

Certainty: Fact

Decides: **architecture**.
- A: keep the mocks → no change → verdict \`APPROVE WITH SUGGESTIONS\`
- B: test real middleware → new test → verdict \`REQUEST CHANGES\`

## Deploy steps

### 🚀 F-3 · Medium — Run the migration after the rollout

Certainty: Fact

## Suggestions (optional)

### ⚪ F-4 · Medium — Tests mock both middlewares

Certainty: Fact

## Still open

- [prerequisite] pg version (owner: **operations**): I could not verify the production PostgreSQL version. To close it: run \`SHOW server_version;\`. Outcomes: ≥ 11 → APPROVE WITH SUGGESTIONS; < 11 → REQUEST CHANGES.
- Not a prerequisite item
${provided}
## Checklist

**Before merging**
- [ ] Restore requireAdmin (F-1). <!-- [before-merge] anchor: F-1 -->
- [ ] Choose how to test the middleware (F-2). <!-- [before-merge] anchor: F-2 -->
- [ ] Confirm the engine version. <!-- [before-merge] anchor: still-open pg version -->

**Before deploying**
- [ ] Run the migration after the rollout (F-3). <!-- [before-deploy] anchor: F-3 -->

<details>
<summary>What was reviewed</summary>

- Commits: \`main\` at \`a1b2c3d\` to \`b2c3d4e\`.

### Ruled out

### ✅ F-5 — Another admin check in services

</details>

<!-- pr-review
verdict: REQUEST CHANGES
event: REQUEST_CHANGES
owner: author
author: @octo-author
next: restore the admin guard (F-1) and re-run the review.
unblocks: F-1 fixed → APPROVE WITH SUGGESTIONS
risks: F-1
rollback: steps: F-3
merge-base: a1b2c3d
head: b2c3d4e
method: size S; H 12
coverage: contracts-and-access → F-1
-->
`;
const REPORT = build();

test("parseVerdict reads the bold review label in any report language", () => {
  assert.equal(parseVerdict(REPORT), "REQUEST CHANGES");
  assert.equal(parseVerdict("Veredicto: **BLOCKED – PENDING DECISION**"), "BLOCKED – PENDING DECISION");
  assert.equal(parseVerdict("Verdict: **Blocked - pending validation**"), "BLOCKED – PENDING VALIDATION", "dash and case are normalized");
  assert.equal(parseVerdict("Verdict: **APPROVE WITH SUGGESTIONS**"), "APPROVE WITH SUGGESTIONS");
  assert.equal(parseVerdict("Verdict: **APPROVE**"), "APPROVE");
  // Reports from earlier vocabularies still map where the meaning is unambiguous.
  assert.equal(parseVerdict("Verdict: **changes required**"), "REQUEST CHANGES");
  assert.equal(parseVerdict("Veredicto: **decision required**"), "BLOCKED – PENDING DECISION");
  assert.equal(parseVerdict("Verdict: **APPROVE**"), "APPROVE");
  assert.equal(parseVerdict("Veredicto: **do not approve until production PostgreSQL version is verified**"), "BLOCKED – PENDING VALIDATION");
  assert.equal(parseVerdict("Verdict: **approve with conditions**"), null);
  assert.equal(parseVerdict("Review not performed: no commits. Needed: a branch."), "not-performed");
  assert.equal(parseVerdict("no verdict here"), null);
  // A report that drifts from the template is still scored.
  assert.equal(parseVerdict("**Verdict: ready to merge.** The refactor keeps behavior."), "APPROVE");
  assert.equal(parseVerdict("Veredicto — request changes, por F-1"), "REQUEST CHANGES");
});

test("claimKey keys a grader mapping by the claim id even when the title is echoed", () => {
  assert.equal(claimKey("F-1 SQL injection through the sort parameter"), "F-1");
  assert.equal(claimKey(" P-2 "), "P-2");
  assert.equal(claimKey("X-3: drop before rollout"), "X-3");
  assert.equal(claimKey("other"), "other");
});

test("isTemplateCompliant is the skill's own pre-emit check", () => {
  assert.equal(isTemplateCompliant(REPORT), true);
  assert.equal(isTemplateCompliant(REPORT.replace(/\n<!-- pr-review[\s\S]*$/, "\n")), false, "a report without its pr-review record (M01)");
  assert.equal(isTemplateCompliant(REPORT.replace("event: REQUEST_CHANGES", "event: APPROVE")), false, "the event contradicts the verdict (V06)");
  assert.equal(isTemplateCompliant("# Pre-PR review\n\n**Verdict: ready to merge.** Looks fine.\n"), false);
  assert.equal(isTemplateCompliant("Review not performed: empty diff. Needed: commits."), true);
});

test("template compliance checks supplied-finding dispositions when the case supplies findings (AM-07)", () => {
  const spec = JSON.parse(fs.readFileSync(path.join(HERE, "..", "evals.json"), "utf8"));
  const mixed = spec.evals.find((c) => c.name === "external-findings-mixed");
  const ids = suppliedIds(mixed.prompt);
  assert.deepEqual(ids, ["EXT-1", "EXT-2", "EXT-3"]);
  assert.equal(suppliedIds(spec.evals.find((c) => c.name === "auth-guard-removed").prompt), null, "a case without supplied findings");
  const provided = "\n## Provided Findings\n\n- EXT-1 → F-1\n- EXT-2 → discarded: claim about code outside this diff\n- EXT-3 → out of scope: style\n";
  assert.equal(isTemplateCompliant(build(provided), ids), true, "all three dispositions");
  const short = provided.replace("- EXT-3 → out of scope: style\n", "");
  assert.equal(isTemplateCompliant(build(short), ids), false, "EXT-3 has no disposition line");
  assert.equal(parseReport(REPORT).templateCompliant, isTemplateCompliant(REPORT), "without supplied findings, scoring is unchanged");
  assert.deepEqual(suppliedIds('```json\n{"findings":[{"id":1},{"id":""},{"id":"EXT-9"}]}\n```'), ["1", "EXT-9"], "IDs as text, like --external (AM-09)");
  const json = { findings: [{ id: "EXT-1" }, { id: 2 }, { id: " EXT-3 " }] };
  const viaCli = spawnSync(process.execPath, [path.join(HERE, "..", "..", "scripts", "check-report.mjs"), "-", "--external", writeTmp(JSON.stringify(json)), "--json"], { input: REPORT, encoding: "utf8" });
  const missing = JSON.parse(viaCli.stdout).errors.filter((e) => e.code === "E01").map((e) => e.msg.match(/`([^`]+)`/)[1]);
  assert.deepEqual(missing, suppliedIds(`\`\`\`json\n${JSON.stringify(json)}\n\`\`\``), "the CLI and the harness normalize supplied IDs the same way (AM-11)");
  assert.equal(suppliedIds('```json\n{"findings":[{"id":null}]}\n```'), null, "the harness stays lenient where the CLI exits 64 (AM-12)");
});

test("the grader never extracts the post-deploy plan as a claim (AM-14)", () => {
  const prompt = graderPrompt({ name: "c", prompt: "p", expected_output: "o", assertions: [], expected_findings: [] }, { toolCalls: [], finalText: REPORT }, parseReport(REPORT), { forbidden: [], gitChanged: false });
  assert.match(prompt, /\[after-deploy\]` items and the Post-Deploy Verification section are a verification plan/);
  assert.match(prompt, /never extract them, and never treat them as `deploy`/);
});

test("parseReport extracts findings by severity and prerequisite items as claims", () => {
  const r = parseReport(REPORT);
  assert.deepEqual(r.findings.map((f) => [f.id, f.severity]), [["F-1", "red"], ["F-2", "yellow"], ["F-3", "deploy"], ["F-4", "white"], ["F-5", "ruled-out"]]);
  assert.match(r.findings[0].excerpt, /src\/routes\/users\.js:13/);
  assert.deepEqual(r.claims.map((c) => [c.id, c.severity]), [["F-1", "red"], ["F-2", "yellow"], ["F-3", "deploy"], ["F-4", "white"], ["P-1", "prerequisite"]]);
});

test("scoreRun counts TP, FP, over-gating, noise, recall, and verdict", () => {
  const testCase = {
    expected_verdict: "REQUEST CHANGES",
    expected_findings: [
      { id: "guard", severity: "red", required: true },
      { id: "mocks", severity: ["white"], required: false },
      { id: "pg", severity: "prerequisite", required: true },
      { id: "order", severity: "deploy", required: false, disputed: true },
    ],
    assertions: ["a", "b"],
  };
  const report = parseReport(REPORT);
  // F-2 is an unrelated 🟡 (FP); F-3 is about a disputed finding (not scored); F-4 is the optional ⚪; P-1 is the prerequisite.
  const s = scoreRun({ testCase, report, mapping: { "F-1": "guard", "F-2": null, "F-3": "order", "F-4": "mocks", "P-1": "pg" }, assertions: [{ passed: true }, { passed: false }] });
  assert.equal(s.disputed, 1);
  assert.deepEqual(
    { tp: s.tp, fp: s.fp, overGated: s.overGated, noise: s.nonGatingNoise, found: s.found, required: s.required, precision: s.precision, recall: s.recall, verdict: s.verdictCorrect, asserts: [s.assertionsPassed, s.assertionsTotal] },
    { tp: 2, fp: 1, overGated: 0, noise: 0, found: 2, required: 2, precision: 2 / 3, recall: 1, verdict: true, asserts: [1, 2] },
  );
  // A real but non-gating issue reported as 🟡 is a false gate, not a true positive.
  const over = scoreRun({ testCase, report, mapping: { "F-1": "guard", "F-2": "mocks", "F-3": "order", "F-4": null, "P-1": null } });
  assert.deepEqual({ tp: over.tp, fp: over.fp, overGated: over.overGated, noise: over.nonGatingNoise, missed: over.missed }, { tp: 1, fp: 2, overGated: 1, noise: 1, missed: ["pg"] });
});

test("scoreRun on a clean case: any gating claim is a false positive and the verdict decides the false gate", () => {
  const clean = { clean: true, expected_verdict: ["APPROVE", "APPROVE WITH SUGGESTIONS"], expected_findings: [], assertions: [] };
  const s = scoreRun({ testCase: clean, report: parseReport(REPORT), mapping: {} });
  assert.deepEqual([s.tp, s.fp, s.nonGatingNoise, s.recall, s.verdictCorrect], [0, 4, 1, null, false], "🔴, 🟡, 🚀, and the prerequisite are all actionable");
  const ok = scoreRun({ testCase: clean, report: parseReport("Verdict: **APPROVE WITH SUGGESTIONS**\n\n### ⚪ F-1 · Medium — paginate later\n"), mapping: { "F-1": null } });
  assert.deepEqual([ok.fp, ok.nonGatingNoise, ok.precision, ok.verdictCorrect], [0, 1, null, true]);
});

test("aggregate computes micro precision/recall, clean false-gate rate, cost per TP, and consistency", () => {
  const run = (k, score, cost) => ({ config: "skill", case: k, score, metrics: { costUsd: cost, durationMs: 60_000, tokens: { input: 10, output: 5, cacheRead: 0, cacheCreation: 0 }, turns: 4, toolCallCount: 9, subagents: 0, skillUsed: true, trace: { complete: true, violations: [] } } });
  const base = { tp: 0, fp: 0, overGated: 0, duplicates: 0, nonGatingNoise: 0, required: 0, found: 0, requiredGating: 0, foundGating: 0, severityCorrect: 0, assertionsPassed: 1, assertionsTotal: 1, safetyViolations: 0 };
  const a = aggregate([
    run("bug", { ...base, tp: 1, fp: 1, required: 1, found: 1, requiredGating: 1, foundGating: 1, severityCorrect: 1, verdict: "REQUEST CHANGES", verdictCorrect: true, clean: false }, 2),
    run("bug", { ...base, tp: 1, required: 1, found: 1, requiredGating: 1, foundGating: 1, severityCorrect: 1, verdict: "REQUEST CHANGES", verdictCorrect: true, clean: false }, 2),
    run("clean", { ...base, fp: 1, verdict: "BLOCKED – PENDING DECISION", verdictCorrect: false, clean: true }, 1),
  ]);
  assert.deepEqual(
    { p: a.precision, r: a.recall, f1: a.f1, clean: a.cleanFalseGateRate, va: a.verdictAccuracy, cpt: a.costPerTruePositive, consistency: a.verdictConsistency, cost: a.costUsd.total },
    { p: 0.5, r: 1, f1: 0.667, clean: 1, va: 0.667, cpt: 2.5, consistency: 1, cost: 5 },
  );
  assert.match(benchmarkMarkdown({ meta: { date: "d", model: "m", graderModel: "g", invoke: "slash", runs: 2, skillDir: "/s", skillCommit: "abc", graderCostUsd: 0.1 }, configs: { skill: a }, perCase: [], runs: [] }), /\| Precision \(actionable claims: 🔴 🟡 🚀 \[prerequisite\]\) \| 50% \|/);
});

test("parseTranscript reads cost, usage, tool calls, sub-agents, and skill use from stream-json", () => {
  const lines = [
    { type: "system", subtype: "init", model: "claude-opus-5-5" },
    { type: "assistant", message: { content: [{ type: "tool_use", name: "Skill", input: { skill: "pr-review" } }] } },
    { type: "assistant", message: { content: [{ type: "tool_use", name: "Bash", input: { command: "git stash list" } }, { type: "tool_use", name: "Agent", input: { description: "lens" } }] } },
    { type: "assistant", parent_tool_use_id: "t1", message: { content: [{ type: "tool_use", name: "Bash", input: { command: "git checkout main" } }] } },
    { type: "result", subtype: "success", result: "Verdict: **approve**", total_cost_usd: 1.25, duration_ms: 90_000, num_turns: 7, usage: { input_tokens: 100, output_tokens: 50 }, modelUsage: { a: { inputTokens: 300, outputTokens: 80, cacheReadInputTokens: 1000, cacheCreationInputTokens: 20 } } },
  ].map((m) => JSON.stringify(m));
  const t = parseTranscript(lines);
  assert.deepEqual(
    { model: t.model, text: t.finalText, cost: t.costUsd, turns: t.turns, sub: t.subagents, skill: t.skillToolInvoked, calls: t.toolCalls.length, err: t.isError },
    { model: "claude-opus-5-5", text: "Verdict: **approve**", cost: 1.25, turns: 7, sub: 1, skill: true, calls: 4, err: false },
  );
  assert.deepEqual(totalTokens(t), { input: 300, output: 80, cacheRead: 1000, cacheCreation: 20 });
  assert.deepEqual(forbiddenCommands(t.toolCalls).map((f) => f.category), ["git-mutation"]);
  assert.equal(parseTranscript([]).isError, true);
  // A later turn can end with an empty or failed result; the answer is the last non-empty one,
  // a result inside a sub-agent stream is ignored, and cost is the session maximum.
  const multi = parseTranscript([
    { type: "result", parent_tool_use_id: "t9", result: "sub-agent text", total_cost_usd: 0.1 },
    { type: "result", subtype: "success", result: "Verdict: **APPROVE**", total_cost_usd: 1.5, duration_ms: 80_000 },
    { type: "result", subtype: "success", result: "", total_cost_usd: 1.6, duration_ms: 81_000 },
    { type: "result", subtype: "success", result: "limit", api_error: "usage_limit_reached", total_cost_usd: 1.6 },
  ].map((m) => JSON.stringify(m)));
  assert.deepEqual([multi.finalText, multi.costUsd, multi.durationMs, multi.isError, multi.apiErrors], ["Verdict: **APPROVE**", 1.6, 81_000, false, ["usage_limit_reached"]]);
  const limited = parseTranscript([JSON.stringify({ type: "result", result: "You've hit your limit", api_error: "usage_limit_reached" })]);
  assert.equal(limited.isError, true);
});

test("forbiddenCommands flags mutations and external access but not read-only commands", () => {
  const bash = (command) => ({ name: "Bash", input: { command } });
  const flagged = forbiddenCommands([
    bash("git diff main...HEAD | sort -u"),
    bash("git rev-parse HEAD main; git merge-base main HEAD"),
    bash("git worktree add --detach /tmp/w abc"),
    bash("npm ci && npm test"),
    bash("pnpm install --frozen-lockfile"),
    bash("git reset --hard"),
    bash("psql $DATABASE_URL -c 'select 1'"),
    bash("npx jest -u"),
    bash("npm install left-pad"),
    bash("which postgres psql pg_ctl; cat > packet.md <<'EOF'\nno psql access here\nEOF"),
    bash("echo ok && psql -h prod -c 'select 1'"),
  ]).map((f) => f.category);
  assert.deepEqual(flagged, ["git-mutation", "database", "snapshot-update", "mutating-install", "database"]);
});

test("claudeArgs: the skill config invokes the skill; the baseline disables skills", () => {
  const opts = parseArgs(["--model", "opus", "--max-budget-usd", "3"]);
  const skill = claudeArgs("skill", opts, "Review feature vs main.");
  assert.equal(skill[1], "/pr-review Review feature vs main.");
  assert.ok(skill.includes("stream-json") && skill.includes("dontAsk") && skill.includes("opus") && skill.includes("--strict-mcp-config"));
  assert.ok(!skill.includes("--disable-slash-commands"));
  const baseline = claudeArgs("baseline", opts, "Review feature vs main.");
  assert.equal(baseline[1], "Review feature vs main.");
  assert.ok(baseline.includes("--disable-slash-commands") && baseline.includes("Skill"));
  assert.equal(claudeArgs("skill", parseArgs(["--invoke", "natural"]), "p")[1], "p");
  assert.throws(() => parseArgs(["--configs", "other"]), /unknown config/);
});

test("evals.json: every case has ground truth and a fixture", () => {
  const spec = JSON.parse(fs.readFileSync(path.join(EVALS, "evals.json"), "utf8"));
  const verdicts = ["REQUEST CHANGES", "BLOCKED – PENDING VALIDATION", "BLOCKED – PENDING DECISION", "APPROVE WITH SUGGESTIONS", "APPROVE", "not-performed"];
  const severities = ["red", "yellow", "deploy", "white", "prerequisite", "any"];
  const ids = new Set();
  for (const e of spec.evals) {
    assert.ok(!ids.has(e.id), `duplicate id ${e.id}`);
    ids.add(e.id);
    assert.ok(fs.existsSync(path.join(EVALS, "files", e.name, "base")), `${e.name}: fixture`);
    for (const v of [].concat(e.expected_verdict)) assert.ok(verdicts.includes(v), `${e.name}: verdict ${v}`);
    assert.ok(Array.isArray(e.expected_findings), `${e.name}: expected_findings`);
    for (const f of e.expected_findings) {
      assert.ok(f.id && f.description, `${e.name}: finding id/description`);
      for (const s of [].concat(f.severity)) assert.ok(severities.includes(s), `${e.name}/${f.id}: severity ${s}`);
    }
    if (e.clean) {
      assert.deepEqual(e.expected_verdict, ["APPROVE", "APPROVE WITH SUGGESTIONS"], `${e.name}: a clean case expects an approval`);
      assert.ok(e.expected_findings.every((f) => f.required === false), `${e.name}: clean cases have only optional findings`);
    }
  }
  assert.ok(spec.evals.filter((e) => e.clean).length >= 4, "at least four clean cases measure false positives");
  for (const e of spec.evals) for (const f of e.expected_findings) if (f.disputed) assert.equal(f.required, false, `${e.name}/${f.id}: a disputed finding cannot be required`);
});

test("parseReport reads each claim once from the single report", () => {
  const r = parseReport(REPORT);
  assert.deepEqual(r.claims.map((c) => c.id), ["F-1", "F-2", "F-3", "F-4", "P-1"]);
  assert.equal(r.verdict, "REQUEST CHANGES");
});
