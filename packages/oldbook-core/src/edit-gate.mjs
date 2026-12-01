// Edit gate: the model may only change an OCR character when another source
// supports the change (the second OCR, or the reference edition). Unsupported
// substitutions are reverted to the line-level OCR (PP-OCR) reading.
// Insertions and deletions are left alone; structure is not the gate's job.

const isHan = char => /\p{Script=Han}/u.test(char);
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
export function gateLines(lines, { primary = "", secondary = "", reference = "", scriptMap = {}, minAligned = 0.6 } = {}) {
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
    if (pj < 0 || p[pj] === char) return;
    const vj = toV.mapping[index] ?? -1;
    const rj = toR.mapping[index] ?? -1;
    if (vj >= 0 && v[vj] === char) return;
    if (rj >= 0 && refEqual(char, r[rj])) return;
    fixed[index] = p[pj];
    reverts.push({ index, from: char, to: p[pj], secondary: vj >= 0 ? v[vj] : null, reference: rj >= 0 ? r[rj] : null });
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

// Gate every generated entry of a chunk. mode "report" leaves the text as the
// model wrote it and returns warnings; mode "revert" also restores the OCR
// character. Returns the warnings (code unsupported_edit).
export function gateEntries(entries, { primaryFor, secondaryFor, findReference = () => "", scriptMap = {}, mode = "report" } = {}) {
  const warnings = [];
  (Array.isArray(entries) ? entries : []).forEach((entry, entryIndex) => {
    if (!Array.isArray(entry?.lines) || !entry.lines.length) return;
    const pages = (entry.source_pages || []).map(Number);
    const result = gateLines(entry.lines, {
      primary: pages.map(primaryFor).join(""), secondary: pages.map(secondaryFor).join(""),
      reference: findReference(entry) || "", scriptMap
    });
    if (!result.reverts.length) return;
    if (mode === "revert") entry.lines = result.lines;
    warnings.push({ code: "unsupported_edit", entry_index: entryIndex, source_pages: pages,
      edits: result.reverts.map(({ line, from, to }) => ({ line, model: from, ocr: to })),
      message: mode === "revert" ? "模型改字缺乏第二套 OCR 或参考本支持，已还原为 OCR 读法" : "模型改字缺乏第二套 OCR 或参考本支持，请复核" });
  });
  return warnings;
}

export function inverseScriptMap(scriptMap) {
  const inverse = {};
  for (const [simplified, others] of Object.entries(scriptMap || {})) for (const char of others) inverse[char] ??= simplified;
  return inverse;
}
