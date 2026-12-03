// Edit gate: the model may only change an OCR character when another source
// supports the change (the second OCR, or the reference edition). Unsupported
// substitutions are reverted to the line-level OCR (PP-OCR) reading. In notes,
// short runs of characters neither OCR has (titles the model supplied) are
// also taken out. Deletions are left alone; structure is not the gate's job.

import { foldVariants } from "./variant-chars.mjs";
import { isSimplifiedOf, simplifiedOf } from "./script-forms.mjs";

const isHan = char => /\p{Script=Han}/u.test(char);
const sameCharacter = (a, b) => a !== b && foldVariants(a) === foldVariants(b);
// printed: the form an OCR reads; standard: what the model wrote. A variant the
// book prints is either in printForms (general variant table) or a project pair.
const printedVariant = (printed, standard, printForms, printPairs) =>
  printed !== standard && ((printForms.includes(printed) && sameCharacter(printed, standard)) || printPairs?.[standard] === printed);
// Pairs both OCRs confuse in this kind of print (日 tall, 曰 wide): the OCR is
// no evidence against the model here, so the gate leaves them alone.
const OCR_UNRELIABLE = new Set(["日曰", "曰日"]);
const unreliable = (a, b) => OCR_UNRELIABLE.has(a + b);

// OLDBOOK_EDIT_GATE: revert (default, R7.1) puts back what the OCR reads;
// report only warns; off skips the gate.
export function editGateMode(env = process.env) {
  return ["off", "report", "revert"].includes(env?.OLDBOOK_EDIT_GATE) ? env.OLDBOOK_EDIT_GATE : "revert";
}
export const hanOnly = text => [...String(text || "")].filter(isHan).join("");

// Simplified→traditional (or variant) correspondences learned from reviewed
// lines paired with the reference text: { simplifiedChar: [traditionalChar, ...] }.
export function learnScriptMap(pairs) {
  const counts = new Map();
  for (const [reference, reviewed] of pairs) {
    const a = [...hanOnly(reference)];
    const b = [...hanOnly(reviewed)];
    if (!a.length || a.length !== b.length) continue;
    for (let index = 0; index < a.length; index += 1) {
      if (a[index] === b[index]) continue;
      const key = a[index];
      const inner = counts.get(key) || new Map();
      inner.set(b[index], (inner.get(b[index]) || 0) + 1);
      counts.set(key, inner);
    }
  }
  const map = {};
  for (const [key, inner] of counts) map[key] = [...inner].sort((x, y) => y[1] - x[1]).map(([char]) => char);
  return map;
}

// Local alignment (Smith–Waterman). Returns, for each index of `query`, the
// aligned index in `target` or -1, plus how many query characters aligned.
export function alignLocal(query, target, equal = (a, b) => a === b) {
  const q = [...query];
  const t = [...target];
  const rows = q.length + 1;
  const cols = t.length + 1;
  const score = new Int32Array(rows * cols);
  const move = new Uint8Array(rows * cols); // 1 diag, 2 up (gap in target), 3 left (gap in query)
  let best = 0;
  let bestAt = 0;
  for (let i = 1; i < rows; i += 1) {
    for (let j = 1; j < cols; j += 1) {
      const at = i * cols + j;
      const diag = score[at - cols - 1] + (equal(q[i - 1], t[j - 1]) ? 2 : -1);
      const up = score[at - cols] - 2;
      const left = score[at - 1] - 2;
      let value = 0;
      let step = 0;
      if (diag > value) { value = diag; step = 1; }
      if (up > value) { value = up; step = 2; }
      if (left > value) { value = left; step = 3; }
      score[at] = value;
      move[at] = step;
      if (value > best) { best = value; bestAt = at; }
    }
  }
  const mapping = new Array(q.length).fill(-1);
  let i = Math.floor(bestAt / cols);
  let j = bestAt % cols;
  let aligned = 0;
  while (i > 0 && j > 0 && score[i * cols + j] > 0) {
    const step = move[i * cols + j];
    if (step === 1) { mapping[i - 1] = j - 1; aligned += 1; i -= 1; j -= 1; }
    else if (step === 2) i -= 1;
    else if (step === 3) j -= 1;
    else break;
  }
  return { mapping, aligned };
}

// lines: the model's lines for one entry. primary: PP-OCR main text of the
// entry's pages. secondary: the other OCR's text. reference: reference-edition
// text (may be another script), scriptMap: learnScriptMap output.
export function gateLines(lines, { primary = "", secondary = "", reference = "", scriptMap = {}, printForms = "", printPairs = {}, minAligned = 0.6 } = {}) {
  const model = [...hanOnly(lines.join(""))];
  if (!model.length || !primary) return { lines, reverts: [] };
  const p = [...hanOnly(primary)];
  const v = [...hanOnly(secondary)];
  const r = [...hanOnly(reference)];
  const refEqual = (mine, ref) => mine === ref || (scriptMap[ref] || []).includes(mine);
  const toP = alignLocal(model.join(""), p.join(""));
  if (toP.aligned < model.length * minAligned) return { lines, reverts: [] };
  const toV = v.length ? alignLocal(model.join(""), v.join("")) : { mapping: [] };
  const toR = r.length ? alignLocal(model.join(""), r.join(""), refEqual) : { mapping: [] };
  const fixed = [...model];
  const reverts = [];
  model.forEach((char, index) => {
    const pj = toP.mapping[index];
    const vj = toV.mapping[index] ?? -1;
    // R7.2: the two OCRs give two forms of one character; the block-level OCR
    // keeps the book's form, the model wrote the standard one.
    if (pj >= 0 && p[pj] === char && vj >= 0 && printedVariant(v[vj], char, printForms, printPairs)) {
      fixed[index] = v[vj];
      reverts.push({ index, kind: "variant", from: char, to: v[vj], secondary: v[vj], reference: null });
      return;
    }
    if (pj < 0 || p[pj] === char) return;
    // Only an isolated change inside agreeing text is evidence of an edit; a run
    // of differences means the alignment landed on other text (a seal, a note).
    const agrees = at => { const j = toP.mapping[at]; return j >= 0 && p[j] === model[at]; };
    if (!agrees(index - 1) || !agrees(index + 1) || unreliable(char, p[pj])) return;
    const rj = toR.mapping[index] ?? -1;
    if (vj >= 0 && v[vj] === char) return;
    if (rj >= 0 && refEqual(char, r[rj])) return;
    // With a second OCR, both must read the other character (R7.1).
    if (v.length && !(vj >= 0 && v[vj] === p[pj])) return;
    fixed[index] = p[pj];
    reverts.push({ index, kind: "substitution", from: char, to: p[pj], secondary: vj >= 0 ? v[vj] : null, reference: rj >= 0 ? r[rj] : null });
  });
  if (!reverts.length) return { lines, reverts };
  let cursor = 0;
  const out = lines.map(line => [...String(line)].map(char => (isHan(char) ? fixed[cursor++] : char)).join(""));
  // Attach line numbers to each revert for the run record.
  let start = 0;
  const lineOf = lines.map(line => { const from = start; start += hanOnly(line).length; return from; });
  for (const item of reverts) item.line = lineOf.findLastIndex(from => from <= item.index) + 1;
  return { lines: out, reverts };
}

// Fitting alignment: every character of `query` against the best-matching
// stretch of `target` (unit costs). Returns for each query index the target
// index or -1 (an inserted character), and how many characters matched.
export function alignFit(query, target) {
  const q = [...query];
  const t = [...target];
  const cols = t.length + 1;
  const cost = new Uint32Array((q.length + 1) * cols);
  const move = new Uint8Array((q.length + 1) * cols); // 1 diag, 2 up (query char inserted), 3 left (target char skipped)
  for (let i = 1; i <= q.length; i += 1) { cost[i * cols] = i; move[i * cols] = 2; }
  for (let i = 1; i <= q.length; i += 1) {
    for (let j = 1; j <= t.length; j += 1) {
      const at = i * cols + j;
      const diag = cost[at - cols - 1] + (q[i - 1] === t[j - 1] ? 0 : 1);
      const up = cost[at - cols] + 1;
      const left = cost[at - 1] + 1;
      if (diag <= up && diag <= left) { cost[at] = diag; move[at] = 1; }
      else if (up <= left) { cost[at] = up; move[at] = 2; }
      else { cost[at] = left; move[at] = 3; }
    }
  }
  let j = 0;
  // Ties go to the later end, so a changed last character pairs with the OCR
  // character rather than counting as added.
  for (let k = 1; k <= t.length; k += 1) if (cost[q.length * cols + k] <= cost[q.length * cols + j]) j = k;
  const mapping = new Array(q.length).fill(-1);
  let i = q.length;
  let matched = 0;
  while (i > 0) {
    const step = j > 0 ? move[i * cols + j] : 2;
    if (step === 1) { mapping[i - 1] = j - 1; if (q[i - 1] === t[j - 1]) matched += 1; i -= 1; j -= 1; }
    else if (step === 2) i -= 1;
    else j -= 1;
  }
  return { mapping, matched };
}

// Punctuation left over after characters are taken out of a note.
function tidyNote(text) {
  let out = text;
  for (let pass = 0; pass < 3; pass += 1) {
    out = out.replace(/《[·・]+/gu, "《").replace(/[·・]+》/gu, "》").replace(/《》/gu, "")
      .replace(/《([詩詞賦文])》/gu, "$1").replace(/“”/gu, "").replace(/([，。：；、])+/gu, "$1").replace(/^[，。：；、]+/u, "");
  }
  return out;
}

// R7.1: one note against the OCR text of its pages (primary: line-level,
// secondary: block-level; either may miss the note). Unsupported changed
// characters go back to the OCR reading; runs of two to MAX_REMOVED_RUN added
// characters (book and chapter titles the model supplied) are taken out; a
// single added character, or a longer run, is only reported. R7.2: a standard form goes back to the variant
// the block-level OCR reads.
// Added runs longer than this are more likely text the OCR missed than a title
// the model supplied: they are reported, not taken out.
export const MAX_REMOVED_RUN = 8;

export function gateNote(text, { primary = "", secondary = "", printForms = "", printPairs = {}, minAligned = 0.5 } = {}) {
  const model = [...hanOnly(text)];
  if (!model.length) return { text, edits: [] };
  const p = [...hanOnly(primary)];
  const v = [...hanOnly(secondary)];
  const fit = source => {
    if (!source.length) return null;
    const result = alignFit(model.join(""), source.join(""));
    return result.matched >= Math.max(4, model.length * minAligned) ? result.mapping : null;
  };
  const toP = fit(p);
  const toV = fit(v);
  if (!toP && !toV) return { text, edits: [] };
  const fixed = [...model];
  const removed = new Set();
  const edits = [];
  const ocrAt = (mapping, source, index) => (mapping && mapping[index] >= 0 ? source[mapping[index]] : null);
  const pcs = model.map((_, index) => ocrAt(toP, p, index));
  const vcs = model.map((_, index) => ocrAt(toV, v, index));
  // A character "agrees" when either OCR reads it the same at that place.
  const agrees = index => index >= 0 && index < model.length && (model[index] === pcs[index] || model[index] === vcs[index]);
  model.forEach((char, index) => {
    const pc = pcs[index];
    const vc = vcs[index];
    if (pc == null && vc == null) return;
    // Only an isolated change inside agreeing text is evidence of an edit.
    // Both OCRs must read the other character: one OCR alone misreads too often.
    if (pc != null && pc === vc && char !== pc && agrees(index - 1) && agrees(index + 1) && !unreliable(char, pc)) {
      fixed[index] = pc;
      edits.push({ kind: "substitution", index, model: char, ocr: pc });
    }
    const printed = [vc, pc].find(read => read && printedVariant(read, fixed[index], printForms, printPairs));
    if (printed) {
      edits.push({ kind: "variant", index, model: fixed[index], ocr: printed });
      fixed[index] = printed;
    }
  });
  // Which Han characters the model put inside 《…》: a title the model supplied
  // sits there; other added text may be what the OCR missed and is kept.
  const inTitleMarks = new Set();
  { let depth = 0; let at = 0;
    for (const char of String(text)) {
      if (char === "《") depth += 1; else if (char === "》") depth = Math.max(0, depth - 1);
      else if (isHan(char)) { if (depth) inTitleMarks.add(at); at += 1; } } }
  // Runs of characters neither OCR has, inside agreeing text on both sides.
  for (let start = 0; start < model.length;) {
    if (pcs[start] != null || vcs[start] != null) { start += 1; continue; }
    let end = start;
    while (end + 1 < model.length && pcs[end + 1] == null && vcs[end + 1] == null) end += 1;
    if (agrees(start - 1) && agrees(end + 1)) {
      const length = end - start + 1;
      const kept = length < 2 || length > MAX_REMOVED_RUN || !inTitleMarks.has(start) || !inTitleMarks.has(end);
      if (!kept) for (let index = start; index <= end; index += 1) removed.add(index);
      edits.push({ kind: "insertion", index: start, model: model.slice(start, end + 1).join(""), ocr: "", kept });
    }
    start = end + 1;
  }
  edits.sort((a, b) => a.index - b.index);
  if (!edits.some(edit => !edit.kept)) return { text, edits };
  let cursor = 0;
  const out = [...String(text)].map(char => {
    if (!isHan(char)) return char;
    const index = cursor++;
    return removed.has(index) ? "" : fixed[index];
  }).join("");
  return { text: tidyNote(out), edits };
}

// R17: characters the model wrote as the simplified form of what an OCR reads
// at that place go back to the OCR's character, whatever their neighbours (a
// whole note rewritten in simplified characters would not align otherwise).
// A pair that is also a print variant (户/戶) is left to the variant rules.
export function restoreScript(text, { primary = "", secondary = "", minAligned = 0.5 } = {}) {
  const model = [...hanOnly(text)];
  if (!model.length) return { text, restored: [] };
  const fold = chars => chars.map(simplifiedOf).join("");
  const folded = fold(model);
  const sources = [primary, secondary].map(source => [...hanOnly(source)]).filter(source => source.length).map(source => {
    const { mapping } = alignFit(folded, fold(source));
    const matched = mapping.filter((j, index) => j >= 0 && simplifiedOf(source[j]) === simplifiedOf(model[index])).length;
    return matched >= Math.max(4, model.length * minAligned) ? { source, mapping } : null;
  }).filter(Boolean);
  if (!sources.length) return { text, restored: [] };
  const fixed = [...model];
  const restored = [];
  model.forEach((char, index) => {
    for (const { source, mapping } of sources) {
      const ocr = mapping[index] >= 0 ? source[mapping[index]] : null;
      if (ocr && isSimplifiedOf(char, ocr) && foldVariants(char) !== foldVariants(ocr)) {
        fixed[index] = ocr;
        restored.push({ index, model: char, ocr });
        return;
      }
    }
  });
  if (!restored.length) return { text, restored };
  let cursor = 0;
  return { text: [...String(text)].map(char => (isHan(char) ? fixed[cursor++] : char)).join(""), restored };
}

function restoreLines(lines, options) {
  // Lines are restored as one text so a short line still aligns; the line
  // breaks are kept with a separator no line contains.
  const SEPARATOR = "\u0001";
  const result = restoreScript(lines.join(SEPARATOR), options);
  return { lines: result.restored.length ? result.text.split(SEPARATOR) : lines, restored: result.restored };
}

// Gate every generated entry of a chunk. mode "report" leaves the text as the
// model wrote it and returns warnings; mode "revert" also restores the OCR
// character. Lines are checked against main-text OCR (primaryFor/secondaryFor),
// notes against the whole page OCR (notePrimaryFor/noteSecondaryFor).
export function gateEntries(entries, { primaryFor, secondaryFor, notePrimaryFor = null, noteSecondaryFor = null,
  findReference = () => "", scriptMap = {}, printForms = "", printPairs = {}, mode = "report" } = {}) {
  const warnings = [];
  (Array.isArray(entries) ? entries : []).forEach((entry, entryIndex) => {
    const pages = (entry?.source_pages || []).map(Number);
    // R17 first, so the other rules compare like with like.
    let restoredCount = 0;
    if (Array.isArray(entry?.lines) && entry.lines.length && primaryFor) {
      const result = restoreLines(entry.lines, { primary: pages.map(primaryFor).join(""), secondary: secondaryFor ? pages.map(secondaryFor).join("") : "" });
      restoredCount += result.restored.length;
      if (mode === "revert") entry.lines = result.lines;
    }
    if (notePrimaryFor && Array.isArray(entry?.notes)) {
      const primary = pages.map(notePrimaryFor).join("");
      const secondary = noteSecondaryFor ? pages.map(noteSecondaryFor).join("") : "";
      for (const note of entry.notes) {
        if (!note || typeof note !== "object" || !note.text) continue;
        const result = restoreScript(note.text, { primary, secondary });
        restoredCount += result.restored.length;
        if (mode === "revert") note.text = result.text;
      }
    }
    if (restoredCount) {
      warnings.push({ code: "simplified_script", entry_index: entryIndex, source_pages: pages, restored: restoredCount,
        message: mode === "revert" ? `模型把 ${restoredCount} 个字写成了简体，已按 OCR 改回原书字形` : `模型把 ${restoredCount} 个字写成了简体，请复核` });
    }
    if (Array.isArray(entry?.lines) && entry.lines.length) {
      const result = gateLines(entry.lines, {
        primary: pages.map(primaryFor).join(""), secondary: pages.map(secondaryFor).join(""),
        reference: findReference(entry) || "", scriptMap, printForms, printPairs
      });
      if (result.reverts.length) {
        if (mode === "revert") entry.lines = result.lines;
        warnings.push({ code: "unsupported_edit", entry_index: entryIndex, source_pages: pages,
          edits: result.reverts.map(({ line, from, to, kind }) => ({ line, kind, model: from, ocr: to })),
          message: mode === "revert" ? "模型改字缺乏第二套 OCR 或参考本支持，已还原为 OCR 读法" : "模型改字缺乏第二套 OCR 或参考本支持，请复核" });
      }
    }
    if (!notePrimaryFor || !Array.isArray(entry?.notes) || !entry.notes.length) return;
    const primary = pages.map(notePrimaryFor).join("");
    const secondary = noteSecondaryFor ? pages.map(noteSecondaryFor).join("") : "";
    const changed = [];
    entry.notes.forEach((note, noteIndex) => {
      if (!note || typeof note !== "object" || !note.text) return;
      const result = gateNote(note.text, { primary, secondary, printForms, printPairs });
      if (!result.edits.length) return;
      if (mode === "revert") note.text = result.text;
      changed.push({ note: noteIndex + 1, edits: result.edits.map(({ kind, model, ocr, kept }) => ({ kind, model, ocr, ...(kept ? { kept } : {}) })) });
    });
    if (changed.length) {
      warnings.push({ code: "unsupported_note_edit", entry_index: entryIndex, source_pages: pages, notes: changed,
        message: mode === "revert" ? "注文里模型改字或补字缺乏 OCR 支持，已还原为原书读法" : "注文里模型改字或补字缺乏 OCR 支持，请复核" });
    }
  });
  return warnings;
}

export function inverseScriptMap(scriptMap) {
  const inverse = {};
  for (const [simplified, others] of Object.entries(scriptMap || {})) for (const char of others) inverse[char] ??= simplified;
  return inverse;
}
