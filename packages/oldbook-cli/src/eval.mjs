#!/usr/bin/env node
// Offline evaluation over a frozen dataset folder (no model calls).
//   node packages/oldbook-cli/src/eval.mjs --dataset <dir> [--candidate <structured.json>]
//        [--csv experiments.csv] [--label <name>]
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { evaluateCandidate, evaluateLayout } from "../../oldbook-core/src/dataset-metrics.mjs";

const { values } = parseArgs({ options: {
  dataset: { type: "string" }, candidate: { type: "string" }, csv: { type: "string" }, label: { type: "string" }
} });
if (!values.dataset) {
  console.error("Usage: eval.mjs --dataset <frozen dataset dir> [--candidate <structured.json>] [--csv <file>] [--label <name>]");
  process.exit(2);
}
const readJson = file => JSON.parse(fs.readFileSync(file, "utf8"));
const optionalJson = file => (fs.existsSync(file) ? readJson(file) : null);
const dir = path.resolve(values.dataset);
const manifest = optionalJson(path.join(dir, "manifest.json")) || {};
const gold = readJson(path.join(dir, "ebook", "structured.json"));
const pp = readJson(path.join(dir, "results", "pp-ocrv6.json"));
const vl = optionalJson(path.join(dir, "results", "paddleocr-vl.json"));

const layout = evaluateLayout({ ppPages: pp.pages, vlPages: vl?.pages || null, gold });
const candidate = values.candidate ? evaluateCandidate(readJson(path.resolve(values.candidate)), gold) : null;
const { mismatches, ...noteSummary } = layout.notes;
const report = {
  dataset: manifest.id || path.basename(dir), dataset_sha256: manifest.content_sha256 || null,
  label: values.label || null, generated_at: new Date().toISOString(),
  layout: { ...layout, notes: noteSummary }, candidate,
  note_line_mismatches: mismatches
};

if (values.csv) {
  const columns = ["timestamp", "label", "dataset", "size_accuracy", "note_same_line_rate", "agree_precision",
    "strict_cer_all", "strict_cer_main", "strict_cer_notes", "normalized_cer_all", "normalized_cer_main", "normalized_cer_notes", "note_chars_in_main", "main_chars_in_notes", "note_exact_line", "layout_note_exact_line"];
  const row = [report.generated_at, report.label ?? "", report.dataset, layout.size.accuracy, layout.notes.same_line_rate,
    layout.alignment?.agree_precision ?? "", candidate?.strict_cer.all ?? "", candidate?.strict_cer.main ?? "",
    candidate?.strict_cer.notes ?? "", candidate?.normalized_cer.all ?? "", candidate?.normalized_cer.main ?? "",
    candidate?.normalized_cer.notes ?? "", candidate?.main_note_confusion.note_chars_in_main ?? "",
    candidate?.main_note_confusion.main_chars_in_notes ?? "", candidate?.note_lines.exact_line ?? "", candidate?.layout_note_lines.exact_line ?? ""]
    .map(value => (/[",\n]/.test(String(value)) ? `"${String(value).replaceAll('"', '""')}"` : String(value ?? "")));
  const exists = fs.existsSync(values.csv);
  fs.appendFileSync(values.csv, `${exists ? "" : `${columns.join(",")}\n`}${row.join(",")}\n`);
}
process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
