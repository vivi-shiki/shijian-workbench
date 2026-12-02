import { hanOnly } from "./edit-gate.mjs";
import { repeatedLineRun } from "./ebook-generation-validation.mjs";

const KEY_LENGTH = 8;

function occurrences(text, fragment) {
  if (!fragment) return 0;
  let count = 0;
  for (let offset = text.indexOf(fragment); offset >= 0; offset = text.indexOf(fragment, offset + fragment.length)) count += 1;
  return count;
}

function shiftNote(note, from, size) {
  const shifted = { ...note };
  for (const key of ["position", "layout_position", "program_position"]) {
    const position = note[key];
    if (position?.field === "lines" && Number.isInteger(position.line) && position.line > from) {
      shifted[key] = { ...position, line: position.line - size };
    }
  }
  return shifted;
}

// R11: when one entry repeats a run of lines that the source pages print only
// once, the second copy is model output, not book text: remove it.
// A run printed twice on the page, or not found there at all, is kept.
export function dropUnprintedRepeats(payload, mainLinesByPage) {
  const warnings = [];
  const entries = (Array.isArray(payload?.entries) ? payload.entries : []).map(entry => {
    if (!Array.isArray(entry?.lines)) return entry;
    const kept = entry.lines.map((line, index) => ({ line, index, han: hanOnly(line) })).filter(item => item.han);
    const run = repeatedLineRun(kept.map(item => item.han));
    if (!run) return entry;
    const runText = kept.slice(run.left, run.left + run.size).map(item => item.han).join("");
    const source = (entry.source_pages || []).flatMap(page => mainLinesByPage.get(page) || [])
      .map(line => hanOnly(line.text)).join("");
    const printed = Math.max(occurrences(source, runText.slice(0, KEY_LENGTH)), occurrences(source, runText.slice(-KEY_LENGTH)));
    if (printed < 1 || printed >= 2) return entry;
    const first = kept[run.right].index;
    const last = kept[run.right + run.size - 1].index;
    const size = last - first + 1;
    const notes = (entry.notes || [])
      .filter(note => !(note?.position?.field === "lines" && note.position.line >= first + 1 && note.position.line <= last + 1))
      .map(note => shiftNote(note, last + 1, size));
    warnings.push({ code: "duplicate_line_run_removed", severity: "warning", entry_id: entry.id, source_pages: entry.source_pages,
      removed_lines: Array.from({ length: size }, (_, offset) => first + 1 + offset),
      message: "条目内重复抄写的整段在原书页上只印一次，已删去重复的那一段" });
    return { ...entry, lines: entry.lines.filter((_, index) => index < first || index > last), ...(entry.notes ? { notes } : {}) };
  });
  return { payload: { ...payload, entries }, warnings };
}
