#!/usr/bin/env node
// Mechanical check of a review response, run by the skill before it emits it (SKILL.md §11 item 13).
// The response is one report (assets/review-template.md), posted as the body of a GitHub review: decision line, the
// roles that must act, findings, checklist, the evidence folded in <details>, and a `<!-- pr-review -->` record for
// machines; `checkReport` checks it against SKILL.md Phase 7–8 and §8. Only what is
// invariant across report languages is checked: the verdict label
// and owner keys, severity markers and values, finding IDs, certainty labels, the [prerequisite] tag, the GitHub
// review actions, the `Review not performed:` form — plus a second-person scan in English and Spanish.
//
//   node check-report.mjs <response.md | -> [--trace <runs.jsonl> --run <RUN_ID>] [--external <findings.json>] [--json]
//     Exit 0 = no ERROR, 1 = at least one ERROR (each printed with its code), 64 = usage.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { normalizeVerdict, readTrace, VERDICTS } from "./lib/trace.mjs";

export { VERDICTS };
export const OWNERS = ["author", "merger", "product", "operations", "architecture"];
// Verdict vocabularies the skill no longer prints: the lowercase keys and the older conditional labels.
const LEGACY = /\*\*\s*(changes required|verification required|decision required|ready to merge|approve with conditions|do not approve until [^*]+ is verified)\s*\*\*/;
const MARKERS = ["🔴", "🟡", "🚀", "⚪", "✅"];
const CERTAINTY = /:\s*\**\s*(Fact|Inference|Conditional risk|Open question)\b/;
const SEVERITY_FOR = { "🔴": ["Critical", "High"], "🟡": ["High", "Medium"], "🚀": ["High", "Medium"], "⚪": ["Medium"] };
const OWNER_FOR = {
  "REQUEST CHANGES": ["author"],
  "BLOCKED – PENDING VALIDATION": ["author", "operations"],
  "BLOCKED – PENDING DECISION": ["product", "operations", "architecture"],
  "APPROVE WITH SUGGESTIONS": ["merger"],
  APPROVE: ["merger"],
};
const APPROVED = new Set(["APPROVE", "APPROVE WITH SUGGESTIONS"]);
// One finding heading: `### <marker> F-n · <severity> — <title>`; ✅ has no severity.
const HEADING = /^###\s*(🔴|🟡|🚀|⚪|✅)\s*(F-(\d+))\s*(?:·\s*(Critical|High|Medium|Low)\s*)?—\s*\S/u;
// The machine record: one HTML comment `<!-- pr-review … -->` with `key: value` lines, invisible on GitHub. The review is
// posted as the body of a GitHub review whose event carries the verdict, so the visible text never repeats it.
export const META_KEYS = ["verdict", "event", "owner", "author", "next", "unblocks", "risks", "rollback", "merge-base", "head", "method", "coverage"];
const META = /<!--\s*pr-review\b([\s\S]*?)-->/g;
export function parseMeta(text) {
  const blocks = [...text.matchAll(META)];
  const meta = {};
  for (const line of (blocks[0]?.[1] ?? "").split("\n")) {
    const m = line.match(/^\s*([a-z-]+):\s*(.*?)\s*$/);
    if (m && !(m[1] in meta)) meta[m[1]] = m[2];
  }
  return { meta, count: blocks.length, block: blocks[0] ?? null };
}

function checkMeta(meta, err) {
  for (const k of META_KEYS) if (!meta[k]) err("M01", `the \`<!-- pr-review -->\` record has no \`${k}:\` line`);
  const verdict = meta.verdict && VERDICTS.includes(normalizeVerdict(meta.verdict)) ? normalizeVerdict(meta.verdict) : null;
  if (meta.verdict && !verdict && /^(changes required|verification required|decision required|ready to merge|approve with conditions)$/i.test(meta.verdict)) err("V00", `legacy verdict \`${meta.verdict}\`; print one review label: ${VERDICTS.join(", ")}`);
  else if (meta.verdict && !verdict) err("V01", `\`verdict: ${meta.verdict}\` is not a review label: ${VERDICTS.join(", ")}`);
  let owner = null;
  if (meta.owner) {
    if (!OWNERS.includes(meta.owner)) err("V02", `\`owner: ${meta.owner}\` is not one of: ${OWNERS.join(", ")}`);
    else {
      owner = meta.owner;
      if (verdict && !OWNER_FOR[verdict].includes(owner)) err("V03", `owner \`${owner}\` does not act on \`${verdict}\` (expected ${OWNER_FOR[verdict].join(" or ")})`);
    }
  }
  if (verdict && meta.event && meta.event !== GITHUB_EVENT[verdict]) err("V06", `\`event: ${meta.event}\` does not match \`${verdict}\` (expected \`${GITHUB_EVENT[verdict]}\`)`);
  if (verdict && meta.unblocks && !APPROVED.has(verdict) && !meta.unblocks.includes("→")) err("V04", "a blocked verdict needs an outcome map in `unblocks:`: `<result> → <verdict>; …` for every blocking item");
  if (meta.risks && !/^(none|F-\d+(\s*,\s*F-\d+)*)$/.test(meta.risks)) err("H02", "`risks:` is `none` or the highest-ranked finding IDs, `F-n, …`");
  if (meta.rollback && !/^(safe|steps|none-possible)\b/.test(meta.rollback)) err("H03", "`rollback:` starts with `safe`, `steps`, or `none-possible`, then its evidence");
  for (const k of ["merge-base", "head"]) if (meta[k] && !/^[0-9a-f]{7,40}\b/.test(meta[k])) err("H01", `\`${k}:\` must be a commit SHA`);
  if (meta.author && !/^(@[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})|none)$/.test(meta.author)) err("H04", "`author:` is the PR author's GitHub login as `@login` (entry point B), or `none` (entry point A)");
  return { verdict, owner };
}

// Prose without code, quotes, or citations, for the second-person scan.
function prose(text) {
  return text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`[^`\n]*`/g, " ")
    .replace(/"[^"\n]*"|“[^”\n]*”|«[^»\n]*»/g, " ")
    .split("\n")
    .filter((l) => !/^\s*>/.test(l))
    .join("\n");
}

// Indices of lines inside a matched code fence, markers included: an opener of three or more backticks or
// tildes (a backtick opener's info string has no backtick) and a later closer of the same character, at least
// as long, with nothing after it. An opener without a closer fences nothing, so it cannot hide what follows.
export function fenceRanges(lines, unclosed = []) {
  const ranges = [];
  for (let i = 0; i < lines.length; i++) {
    const o = lines[i].match(/^\s*(`{3,}|~{3,})(.*)$/);
    if (!o || (o[1][0] === "`" && o[2].includes("`"))) continue;
    const close = new RegExp(`^\\s*\\${o[1][0]}{${o[1].length},}\\s*$`);
    let j = i + 1;
    while (j < lines.length && !close.test(lines[j])) j++;
    if (j === lines.length) {
      unclosed.push(i);
      continue;
    }
    ranges.push([i, j]);
    i = j;
  }
  return ranges;
}

export function fencedLines(lines) {
  const inside = new Set();
  for (const [i, j] of fenceRanges(lines)) for (let k = i; k <= j; k++) inside.add(k);
  return inside;
}

// The supplied findings' IDs (assets/supplied-findings.md) as text, for E01; shared with the eval harness.
export function suppliedFindingIds(json) {
  const found = json?.findings;
  return (Array.isArray(found) ? found : []).map((f) => String(f?.id ?? "").trim()).filter(Boolean);
}

export function expectedVerdict({ red, prerequisites, yellow, white = 0 }) {
  if (red) return "REQUEST CHANGES";
  if (prerequisites) return "BLOCKED – PENDING VALIDATION";
  if (yellow) return "BLOCKED – PENDING DECISION";
  return white ? "APPROVE WITH SUGGESTIONS" : "APPROVE";
}

export function checkReport(text, { traceEvents = null, external = null } = {}) {
  const errors = [];
  const err = (code, msg) => errors.push({ code, msg });
  const t = text.replace(/\r\n/g, "\n").trim();

  if (/^Review not performed:/.test(t)) {
    if (!/^Review not performed: .+\. Needed: .+\.$/.test(t) || t.includes("\n")) {
      err("R01", "`Review not performed` must be the whole output, one line: `Review not performed: <reason>. Needed: <input or action>.`");
    }
    return finish({ errors, verdict: "not-performed", owner: null, findings: [], traceEvents });
  }
  if (/Review not performed/i.test(t)) {
    err("R01", "`Review not performed:` must open the output and be its only line");
    return finish({ errors, verdict: "not-performed", owner: null, findings: [], traceEvents });
  }

  // The machine record, then the visible body: HTML comments render as nothing, so they are blanked (keeping line
  // numbers); `raw` keeps the inline comments that carry checklist tags.
  const { meta, count: records, block } = parseMeta(t);
  if (records !== 1) err("M01", `the report needs exactly one \`<!-- pr-review -->\` record, found ${records}`);
  const { verdict, owner } = checkMeta(meta, err);
  const raw = (block ? t.replace(block[0], block[0].replace(/[^\n]/g, "")) : t).split("\n");
  const lines = raw.join("\n").replace(/<!--[\s\S]*?-->/g, (c) => c.replace(/[^\n]/g, "")).split("\n");
  const fenced = fencedLines(lines);
  const live = (i) => !fenced.has(i);
  const legacy = t.match(LEGACY);
  if (legacy) err("V00", `legacy verdict \`${legacy[1]}\`; print one review label: ${VERDICTS.join(", ")}`);
  if (block && t.slice(t.indexOf(block[0]) + block[0].length).trim()) err("A07", "the `<!-- pr-review -->` record is the last thing in the report");

  // The report opens with the bold decision line. Role bullets name who must act; an approval may have none.
  const first = lines.findIndex((l) => l.trim());
  if (first < 0 || !/^\*\*[^*\n]+\*\*/.test(lines[first].trim())) err("A01", "the report must open with the bold decision line (e.g. `**Cambios requeridos.** Un bloqueante: F-1.`), no preamble");
  const top = lines.findIndex((l, i) => i > first && live(i) && (/^#{1,6}\s/.test(l) || /^<details>/.test(l.trim()) || /^\s*(?:---+|\*\*\*+)\s*$/.test(l)));
  const roles = lines.slice(first + 1, top < 0 ? lines.length : top).filter((l) => /^\s*[-*]\s+\*\*[^*\n:]+:\*\*\s+\S/.test(l));
  // A08: the body names the PR author by login, in the author's bullet when they act, otherwise in the summary.
  if (/^@/.test(meta.author ?? "")) {
    const visible = prose(lines.filter((l, i) => live(i)).join("\n"));
    const login = meta.author.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (!new RegExp(`(^|[^\\w@])${login}(?![\\w-])`).test(visible)) err("A08", `the body never names the PR author \`${meta.author}\`: use it in the author's bullet (\`- **${meta.author}:** …\`), or in the summary when the author has nothing to do`);
    else if (owner === "author" && !roles.some((l) => l.includes(`**${meta.author}:**`))) err("A08", `the author acts on this verdict, so the author's bullet is \`- **${meta.author}:** <action>\``);
  }
  if (verdict && !APPROVED.has(verdict) && !roles.length) err("A01", "a blocked verdict names who acts: one `- **<Role>:** <action>` bullet per role, after the decision line");

  // <details> nesting: every block closed; ✅ live inside one, actionable findings and [prerequisite] items outside.
  let depth = 0;
  let unbalanced = false;
  const depthAt = lines.map((l, i) => {
    if (!live(i)) return depth;
    if (/^<details>/.test(l.trim())) return depth++;
    if (/^<\/details>/.test(l.trim())) {
      depth--;
      if (depth < 0) unbalanced = true;
    }
    return depth;
  });
  if (depth !== 0 || unbalanced) err("A07", "every `<details>` block is closed with `</details>`");
  const folded = (i) => depthAt[i] > 0;

  // Findings: `### <marker> F-n · <severity> — <title>` (✅ without severity); the body runs to the next heading.
  const findings = [];
  lines.forEach((l, i) => {
    if (!/^#{2,5}\s/.test(l) || !MARKERS.some((mk) => l.includes(mk))) return;
    const m = l.match(HEADING);
    if (!m) {
      err("F01", `finding heading not in the form \`### <marker> F-n · <severity> — <title>\`: ${l.trim().slice(0, 80)}`);
      return;
    }
    // The body runs to the next heading.
    const body = [];
    let j = i + 1;
    for (; j < lines.length && !/^#{1,5}\s/.test(lines[j]); j++) body.push(lines[j]);
    findings.push({ marker: m[1], id: m[2], n: Number(m[3]), line: i + 1, at: i, end: j, body: body.join("\n"), severity: m[4] ?? null });
  });
  findings.forEach((f, k) => {
    if (f.n !== k + 1) err("F02", `finding IDs must run F-1, F-2, … in report order; found ${f.id} at position ${k + 1}`);
    if (k && MARKERS.indexOf(f.marker) < MARKERS.indexOf(findings[k - 1].marker)) err("F03", `${f.id} (${f.marker}) is out of category order 🔴, 🟡, 🚀, ⚪, ✅`);
    if (f.marker !== "✅") {
      const c = f.body.match(CERTAINTY);
      if (!c) err("F04", `${f.id} has no certainty label (Fact | Inference | Conditional risk | Open question)`);
      else if (f.marker === "🔴" && !["Fact", "Inference"].includes(c[1])) err("F05", `${f.id} is 🔴 with certainty \`${c[1]}\`; a 🔴 requires Fact or Inference`);
      if (!f.severity) err("F07", `${f.id} has no severity in its heading (\`### ${f.marker} ${f.id} · <${SEVERITY_FOR[f.marker].join(" | ")}> — <title>\`)`);
      else if (!SEVERITY_FOR[f.marker].includes(f.severity)) err("F07", `${f.id} is ${f.marker} with severity \`${f.severity}\`; expected ${SEVERITY_FOR[f.marker].join(" or ")} (Low is never emitted)`);
    } else if (f.severity) err("F07", `${f.id} is ✅ and carries no severity: \`### ✅ ${f.id} — <title>\``);
    // F08: actionable findings are visible, ✅ folded inside a <details> block.
    if (f.marker === "✅" ? !folded(f.at) : folded(f.at)) err("F08", f.marker === "✅" ? `${f.id} (✅) belongs under Ruled out, inside a \`<details>\` block` : `${f.id} (${f.marker}) is folded inside a \`<details>\` block; actionable findings stay visible`);
    // A03: an actionable finding shows at most four lines; the rest goes in its own <details>. Blank lines, fenced code,
    // <details> content, and 🟡 option lines do not count.
    if (f.marker !== "✅") {
      let n = 0;
      let inside = 0;
      for (let k = f.at + 1; k < f.end; k++) {
        const l = lines[k].trim();
        if (!live(k) || !l) continue;
        if (/^<details>/.test(l)) inside++;
        else if (/^<\/details>/.test(l)) inside--;
        else if (!inside && !/^[-*]\s*[A-Z]:/.test(l)) n++;
      }
      if (n > MAX_FINDING_LINES) err("A03", `${f.id} shows ${n} lines; keep it to ${MAX_FINDING_LINES} (location and certainty, consequence, fix, close-out) and move the rest into its \`<details>\``);
    }
    if (f.marker === "🟡") {
      const options = f.body.split("\n").filter((l) => /^\s*[-*]\s*[A-Z]:/.test(l));
      if (options.length < 2) err("F06", `${f.id} (🟡) needs ≥2 options as \`- A: <option> → <consequence> → verdict \`<key>\`\``);
      else if (options.some((o) => !o.includes("→"))) err("F06", `${f.id} (🟡): every option must state its consequence and resulting verdict with →`);
    }
  });

  const prereqs = lines.filter((l) => l.includes("[prerequisite]") && /^\s*(?:[-*]|\d+[.)])\s+/.test(l));
  lines.forEach((l, i) => {
    if (folded(i) && prereqs.includes(l)) err("P03", `[prerequisite] folded inside a \`<details>\` block; it gates the merge and stays visible under Still open: ${l.trim().slice(0, 80)}`);
  });
  prereqs.forEach((l) => {
    if (!/\*\*(author|operations)\*\*/.test(l)) err("P01", `[prerequisite] without an owner (**author** or **operations**): ${l.trim().slice(0, 80)}`);
    if (!l.includes("→")) err("P02", `[prerequisite] without its outcome map (\`<result> → <verdict>\`): ${l.trim().slice(0, 80)}`);
  });

  const count = (mk) => findings.filter((f) => f.marker === mk).length;
  const expected = expectedVerdict({ red: count("🔴"), prerequisites: prereqs.length, yellow: count("🟡"), white: count("⚪") });
  if (verdict && verdict !== expected) err("V05", `verdict \`${verdict}\` contradicts the findings (${count("🔴")} 🔴, ${prereqs.length} [prerequisite], ${count("🟡")} 🟡, ${count("⚪")} ⚪ → \`${expected}\`)`);

  // Every supplied finding (assets/supplied-findings.md) needs a disposition line: `- <id> → …`.
  for (const id of external ?? []) {
    const esc = id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (!lines.some((l) => new RegExp(`^\\s*[-*]\\s+(?:\\*\\*)?\`?${esc}\`?(?:\\*\\*)?\\s*→\\s*\\S`).test(l))) err("E01", `supplied finding \`${id}\` has no disposition line (\`- ${id} → F-n | discarded: <reason> | out of scope: style\`)`);
  }

  // A04: the body never tells anyone to approve or request changes: the review is posted with that event (`event:`).
  const body = lines.filter((l, i) => live(i)).join("\n");
  const named = body.match(/`(Approve|Request changes|Comment)`/);
  if (named) err("A04", `the body names the GitHub action \`${named[1]}\`; the review is posted with \`event: ${meta.event ?? "…"}\`, so drop the line`);

  // Checklist: `- [ ] [before-merge|before-deploy|after-deploy] <action> — anchor: <F-n | still-open <name> | file <path> | flow <name>>`.
  // Task-list lines inside fenced code (quoted evidence) are not checklist items.
  // A task item's group and anchor sit in an inline comment, invisible on GitHub: `- [ ] <action> <!-- [group] anchor: … -->`.
  const items = raw.filter((l, i) => !fenced.has(i) && /^\s*[-*]\s+\[[ xX]\]\s/.test(lines[i]));
  // A fence that is never closed renders every later section as code (CommonMark), including the Checklist.
  // A closed fence never raises C03, so quoting Markdown with headings stays valid; two fences that pair by
  // accident cannot be told apart from an intentional quote and are a known limit.
  const unclosed = [];
  fenceRanges(lines, unclosed);
  for (const i of unclosed) {
    const h = lines.findIndex((l, k) => k > i && /^##\s/.test(l));
    if (h >= 0) err("C03", `the code fence opened on report line ${i + 1} is never closed, so everything from the section heading on line ${h + 1} renders as code; close it`);
  }
  for (const l of items) {
    if (!/\[(before-merge|recommended|before-deploy|after-deploy)\]/.test(l) || !/anchor:\s*(F-\d+\b|still-open\s+\S|file\s+\S|flow\s+\S)/.test(l)) {
      err("C02", `checklist item without a group tag ([before-merge], [recommended], [before-deploy], [after-deploy]) or an \`anchor:\` (F-n, still-open <name>, file <path>, flow <name>): ${l.trim().slice(0, 80)}`);
    }
  }
  const anchored = (group) => items.filter((l) => l.includes(`[${group}]`)).map((l) => (l.match(/anchor:\s*(.+?)\s*(?:-->|\)?\s*$)/) ?? [])[1] ?? "");
  const merge = anchored("before-merge");
  const hasF = (list, id) => list.some((a) => new RegExp(`^${id}\\b`).test(a.trim()));
  for (const f of findings.filter((f) => f.marker === "🔴" || f.marker === "🟡")) {
    if (!hasF(merge, f.id)) err("C01", `${f.id} (${f.marker}) has no \`[before-merge]\` checklist item anchored to it`);
  }
  for (const l of prereqs) {
    const plain = (x) => x.replace(/[*`]/g, "").trim().toLowerCase();
    const name = (l.match(/\[prerequisite\]\s*([^(:]+?)\s*(?:\(|:)/) ?? [])[1];
    if (name && !merge.some((a) => /^still-open\s/.test(plain(a)) && plain(a).includes(plain(name)))) err("C01", `[prerequisite] \`${name}\` has no \`[before-merge]\` checklist item anchored as \`still-open ${name}\``);
  }
  // An approval has nothing that gates the merge except a required approval (anchored to the owned file).
  if (verdict && /^APPROVE/.test(verdict)) {
    for (const a of merge) if (!/^file\s/.test(a.trim())) err("C04", `\`${verdict}\` with a \`[before-merge]\` item anchored to \`${a.trim()}\`; work that does not gate the merge goes in \`[recommended]\``);
  }
  const deploy = anchored("before-deploy").map((a) => (a.trim().match(/^F-(\d+)\b/) ?? [])[1]).filter(Boolean).map(Number);
  const steps = findings.filter((f) => f.marker === "🚀").map((f) => f.n);
  for (const n of steps) if (!deploy.includes(n)) err("C01", `F-${n} (🚀) has no \`[before-deploy]\` checklist item anchored to it`);
  // Order is checked on the first item anchored to each 🚀; later items for the same step (environment checks) may follow anywhere.
  const order = [...new Set(deploy.filter((n) => steps.includes(n)))];
  if (order.some((n, k) => k && n < order[k - 1])) err("C01", "`[before-deploy]` items for 🚀 steps must follow their ID order");

  const p = prose(lines.join("\n"));
  const second = p.match(/\b(you|your|yours|you're|yourself)\b/i) ?? p.match(/(?<![\p{L}])(tú|tu|tus|usted|ustedes|contigo)(?![\p{L}])/iu);
  if (second) err("S01", `second-person address (\`${second[1]}\`): write about the PR and refer to people by role`);
  if (/\bLGTM\b/i.test(p)) err("S02", "`LGTM` and equivalents are forbidden");
  // S03: no em or en dash in prose (SKILL.md §8, Writing for people). Exempt: finding headings, the review labels,
  // `→` outcome maps, code, quotes, and HTML comments.
  const dashed = p
    .split("\n")
    .filter((l) => !HEADING.test(l))
    .map((l) => l.replace(/BLOCKED\s*[–—-]\s*PENDING/g, "").replace(/\d\s*[–—]\s*\d/g, ""))
    .find((l) => /[—–]/.test(l));
  if (dashed) err("S03", `em or en dash in prose; use a period, comma, colon, or parentheses: ${dashed.trim().slice(0, 80)}`);

  return { ...finish({ errors, verdict, owner, findings, traceEvents }), prerequisites: prereqs };
}

// Checklist items outside fenced code, trimmed.
export function checklistItems(lines) {
  const fenced = fencedLines(lines);
  return lines.filter((l, i) => !fenced.has(i) && /^\s*[-*]\s+\[[ xX]\]\s/.test(l)).map((l) => l.trim());
}

// The GitHub review event each verdict is posted with (REST API `event`).
export const GITHUB_EVENT = {
  APPROVE: "APPROVE",
  "APPROVE WITH SUGGESTIONS": "APPROVE",
  "REQUEST CHANGES": "REQUEST_CHANGES",
  "BLOCKED – PENDING VALIDATION": "COMMENT",
  "BLOCKED – PENDING DECISION": "COMMENT",
};
export const MAX_FINDING_LINES = 4;

function finish({ errors, verdict, owner, findings, traceEvents }) {
  if (traceEvents) {
    const end = traceEvents.filter((e) => e.event === "run.end").at(-1);
    if (!end) errors.push({ code: "T01", msg: "the trace has no run.end for this run" });
    else {
      const traced = end.data.status === "not-performed" ? "not-performed" : normalizeVerdict(end.data.verdict);
      if (traced !== verdict) errors.push({ code: "T02", msg: `trace verdict \`${traced}\` ≠ report verdict \`${verdict}\`` });
      if (verdict !== "not-performed" && end.data.owner && end.data.owner !== owner) errors.push({ code: "T03", msg: `trace owner \`${end.data.owner}\` ≠ report owner \`${owner}\`` });
    }
  }
  return { ok: errors.length === 0, errors, verdict, owner, findings: findings.map(({ marker, id, severity }) => ({ marker, id, severity })) };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const file = args.find((a, i) => !a.startsWith("--") && !["--trace", "--run", "--external"].includes(args[i - 1]));
  const opt = (k) => (args.includes(k) ? args[args.indexOf(k) + 1] : null);
  if (!file) {
    console.error("usage: check-report.mjs <report.md | -> [--trace <runs.jsonl> --run <RUN_ID>] [--external <findings.json>] [--json]");
    process.exit(64);
  }
  const text = fs.readFileSync(file === "-" ? 0 : file, "utf8");
  let traceEvents = null;
  if (opt("--trace")) {
    const run = opt("--run");
    traceEvents = readTrace(opt("--trace")).events.filter((e) => !run || e.run === run);
  }
  let external = null;
  if (opt("--external")) {
    // The lead normalizes supplied findings to this shape (assets/supplied-findings.md); anything else is a usage error,
    // so a malformed file can never turn E01 into a silent pass.
    const json = JSON.parse(fs.readFileSync(opt("--external"), "utf8"));
    if (!Array.isArray(json?.findings) || json.findings.some((f) => !String(f?.id ?? "").trim())) {
      console.error('usage: --external needs {"findings": [{"id": "<id>", …}, …]} with an id on every item (assets/supplied-findings.md)');
      process.exit(64);
    }
    external = suppliedFindingIds(json);
  }
  const r = checkReport(text, { traceEvents, external });
  if (args.includes("--json")) console.log(JSON.stringify(r, null, 2));
  else {
    for (const e of r.errors) console.log(`ERROR ${e.code}: ${e.msg}`);
    console.log(r.ok ? `OK: verdict \`${r.verdict}\`, owner \`${r.owner ?? "-"}\`, ${r.findings.length} finding(s)` : `${r.errors.length} error(s) — fix them and re-run before emitting the response`);
  }
  process.exit(r.ok ? 0 : 1);
}
