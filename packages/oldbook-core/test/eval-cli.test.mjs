import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { syntheticPage } from "./fixtures/layout-page.mjs";

const cli = fileURLToPath(new URL("../../oldbook-cli/src/eval.mjs", import.meta.url));

test("eval CLI reads a frozen dataset folder, prints metrics and appends one CSV row", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "oldbook-eval-"));
  fs.mkdirSync(path.join(dir, "results"));
  fs.mkdirSync(path.join(dir, "ebook"));
  fs.writeFileSync(path.join(dir, "manifest.json"), JSON.stringify({ id: "synthetic-v1", content_sha256: "abc" }));
  fs.writeFileSync(path.join(dir, "results", "pp-ocrv6.json"), JSON.stringify({ pages: [syntheticPage()] }));
  const gold = { entries: [{ kind: "poem", title: "", lines: ["一二三四五六七，", "八九十。"], prose: "",
    notes: [{ position: { field: "lines", line: 1, offset: 7 }, text: "甲甲甲甲乙乙乙乙丙丙丙丙丁丁丁丁。" }], source_pages: [30] }] };
  fs.writeFileSync(path.join(dir, "ebook", "structured.json"), JSON.stringify(gold));
  fs.writeFileSync(path.join(dir, "candidate.json"), JSON.stringify(gold));
  const csv = path.join(dir, "experiments.csv");
  const run = () => JSON.parse(execFileSync(process.execPath, [cli, "--dataset", dir, "--candidate", path.join(dir, "candidate.json"),
    "--csv", csv, "--label", "baseline"], { encoding: "utf8" }));
  const report = run();
  assert.equal(report.dataset, "synthetic-v1");
  assert.equal(report.layout.size.accuracy, 1);
  assert.equal(report.candidate.strict_cer.all, 0);
  run();
  const rows = fs.readFileSync(csv, "utf8").trim().split("\n");
  assert.equal(rows.length, 3, "one header and one row per run");
  assert.match(rows[0], /^timestamp,label,dataset,/);
});
