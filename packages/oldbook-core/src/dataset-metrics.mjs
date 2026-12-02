// Offline metrics against a frozen dataset. No model calls: these numbers are
// what every requirement is compared on before it is merged.

import { buildBookLayout } from "./layout-lines.mjs";
import { alignChars, alignPageOcr, bestSubstringMatch } from "./ocr-alignment.mjs";
import { foldVariants } from "./variant-chars.mjs";

const strictChars = value => String(value ?? "").replace(/[\p{P}\p{Z}\p{S}\s]/gu, "");
const han = value => Array.from(String(value ?? "")).filter(char => /\p{Script=Han}/u.test(char)).join("");

export function editDistance(a, b) {
  const left = Array.from(a);
  const right = Array.from(b);
  if (!left.length) return right.length;
  if (!right.length) return left.length;
  let previous = new Uint32Array(right.length + 1).map((_, index) => index);
  let current = new Uint32Array(right.length + 1);
  for (let i = 1; i <= left.length; i += 1) {
    current[0] = i;
    for (let j = 1; j <= right.length; j += 1) {
      current[j] = Math.min(previous[j - 1] + (left[i - 1] === right[j - 1] ? 0 : 1), previous[j] + 1, current[j - 1] + 1);
    }
    [previous, current] = [current, previous];
  }
  return previous[right.length];
}

// Strict CER: no simplified/traditional or variant normalisation.
export function characterErrorRate(candidate, reference) {
  const cand = strictChars(candidate);
  const ref = strictChars(reference);
  if (!ref.length) return cand.length ? 1 : 0;
  return Math.round(editDistance(cand, ref) / Array.from(ref).length * 10000) / 10000;
}

function streams(document) {
  let main = "";
  let notes = "";
  let previousSeries = "";
  for (const entry of document?.entries || []) {
    // A series title repeated on each poem of the series is counted once (R6).
    const series = strictChars(entry.series?.title);
    const seriesOnce = series && series !== previousSeries ? series : "";
    if (series) previousSeries = series;
    main += [entry.title, entry.subtitle, seriesOnce, ...(entry.lines || []), entry.prose].map(strictChars).join("");
    notes += (entry.notes || []).map(note => strictChars(note.text)).join("");
  }
  return { main, notes };
}

function ngrams(text, size = 4) {
  const chars = Array.from(text);
  const set = new Set();
  for (let index = 0; index + size <= chars.length; index += 1) set.add(chars.slice(index, index + size).join(""));
  return set;
}

// Characters of `text` covered by 4-grams that belong to `wrong` but not to `right`.
function misplacedChars(text, wrong, right, size = 4) {
  const chars = Array.from(text);
  const covered = new Uint8Array(chars.length);
  for (let index = 0; index + size <= chars.length; index += 1) {
    const gram = chars.slice(index, index + size).join("");
    if (wrong.has(gram) && !right.has(gram)) covered.fill(1, index, index + size);
  }
  return covered.reduce((sum, value) => sum + value, 0);
}

function lcsLength(a, b) {
  const left = Array.from(a);
  const right = Array.from(b);
  let previous = new Uint16Array(right.length + 1);
  for (const char of left) {
    const current = new Uint16Array(right.length + 1);
    for (let j = 1; j <= right.length; j += 1) current[j] = char === right[j - 1] ? previous[j - 1] + 1 : Math.max(previous[j], current[j - 1]);
    previous = current;
  }
  return previous[right.length];
}

// Han characters of the entry's lines before (line, offset); offset counts
// every character of the punctuated line, the result only Han ones.
function hanIndex(lines, line, offset) {
  let index = 0;
  for (let i = 0; i < line - 1 && i < lines.length; i += 1) index += han(lines[i]).length;
  return index + han(Array.from(String(lines[line - 1] ?? "")).slice(0, offset).join("")).length;
}

function lineOfHanIndex(hanLines, index) {
  let accumulated = 0;
  for (let i = 0; i < hanLines.length; i += 1) {
    if (index <= accumulated + hanLines[i].length) return i + 1;
    accumulated += hanLines[i].length;
  }
  return hanLines.length || null;
}

// Maps a boundary after `index` characters of `a` to the matching boundary in `b`.
function mapBoundary(a, b, index) {
  if (index <= 0) return 0;
  let ia = 0;
  let ib = 0;
  for (const step of alignChars(a, b)) {
    if (step.op !== "ins") ia += 1;
    if (step.op !== "del") ib += 1;
    if (ia === index && step.op !== "ins") return ib;
  }
  return ib;
}

// Notes printed at one place form one block (R6): the book prints them as one
// run of small characters, so how an edition splits them is not scored.
function lineNotes(document, key = "position") {
  return (document?.entries || []).flatMap(entry => {
    const blocks = new Map();
    for (const note of entry.notes || []) {
      if (note[key]?.field !== "lines") continue;
      const place = `${note[key].line}:${note[key].offset}`;
      const block = blocks.get(place);
      if (block) { block.text += han(note.text); continue; }
      blocks.set(place, { text: han(note.text), line: han(entry.lines?.[note[key].line - 1]), offset: note[key].offset,
        entry, pages: new Set((entry.source_pages || []).map(Number)), hanLines: (entry.lines || []).map(han),
        index: hanIndex(entry.lines || [], note[key].line, note[key].offset), lineNumber: note[key].line });
    }
    return [...blocks.values()];
  });
}

const sharesPage = (left, right) => !left.pages.size || !right.pages.size || [...left.pages].some(page => right.pages.has(page));

// Agreement of note positions for one position kind: "position" is the
// semantic place (after the glossed word), "layout_position" the page place.
function notePositionAgreement(candidate, gold, key, candidateKey = key) {
  const goldNotes = lineNotes(gold, key);
  const candidateNotes = lineNotes(candidate, candidateKey);
  let matched = 0;
  let sameLine = 0;
  let samePosition = 0;
  let alignedLine = 0;
  let alignedPosition = 0;
  const used = new Set();
  for (const note of goldNotes) {
    // Pairs stay on the same page and are one to one; equal texts (注見前)
    // go to the nearest line.
    let best = null;
    let bestScore = 0;
    for (const other of candidateNotes) {
      if (used.has(other) || !sharesPage(note, other)) continue;
      const score = lcsLength(note.text, other.text) / Math.max(1, note.text.length, other.text.length);
      const closer = best && score === bestScore && Math.abs(other.lineNumber - note.lineNumber) < Math.abs(best.lineNumber - note.lineNumber);
      if (score > bestScore || closer) { bestScore = score; best = other; }
    }
    if (!best || bestScore < 0.6) continue;
    used.add(best);
    matched += 1;
    if (best.line === note.line) { sameLine += 1; if (best.offset === note.offset) samePosition += 1; }
    const mapped = mapBoundary(best.hanLines.join(""), note.hanLines.join(""), best.index);
    if (lineOfHanIndex(note.hanLines, mapped) === note.lineNumber) alignedLine += 1;
    if (mapped === note.index) alignedPosition += 1;
  }
  const total = goldNotes.length;
  const ratio = value => (total ? Math.round(value / total * 10000) / 10000 : null);
  return { gold: total, matched, exact_line: ratio(sameLine), exact_position: ratio(samePosition),
    aligned_line: ratio(alignedLine), aligned_position: ratio(alignedPosition) };
}

export function evaluateCandidate(candidate, gold) {
  const cand = streams(candidate);
  const ref = streams(gold);
  const goldMain = ngrams(ref.main);
  const goldNotes = ngrams(ref.notes);
  return {
    strict_cer: {
      main: characterErrorRate(cand.main, ref.main),
      notes: characterErrorRate(cand.notes, ref.notes),
      all: characterErrorRate(cand.main + cand.notes, ref.main + ref.notes)
    },
    // Same as strict, after folding orthographic variants (see variant-chars.mjs).
    normalized_cer: {
      main: characterErrorRate(foldVariants(cand.main), foldVariants(ref.main)),
      notes: characterErrorRate(foldVariants(cand.notes), foldVariants(ref.notes)),
      all: characterErrorRate(foldVariants(cand.main + cand.notes), foldVariants(ref.main + ref.notes))
    },
    main_note_confusion: {
      note_chars_in_main: misplacedChars(cand.main, goldNotes, goldMain),
      main_chars_in_notes: misplacedChars(cand.notes, goldMain, goldNotes),
      reference_chars: Array.from(ref.main + ref.notes).length
    },
    note_lines: notePositionAgreement(candidate, gold, "position"),
    layout_note_lines: notePositionAgreement(candidate, gold, "layout_position"),
    // Program-only baseline: candidate positions scored against the semantic gold.
    program_note_lines: notePositionAgreement(candidate, gold, "position", "program_position"),
    entries: { gold: gold?.entries?.length || 0, candidate: candidate?.entries?.length || 0 }
  };
}

function goldTextByPage(gold) {
  const pages = new Map();
  for (const entry of gold?.entries || []) {
    for (const page of entry.source_pages || []) {
      const item = pages.get(page) || { main: "", notes: "", all: "" };
      const main = [entry.title, entry.subtitle, entry.series?.title, ...(entry.lines || []), entry.prose].map(han).join("|");
      const notes = (entry.notes || []).map(note => han(note.text)).join("|");
      item.main += `|${main}`;
      item.notes += `|${notes}`;
      item.all += [entry.title, entry.subtitle, entry.series?.title, ...(entry.lines || []), ...(entry.notes || []).map(note => note.text), entry.prose].map(han).join("");
      pages.set(page, item);
    }
  }
  return pages;
}

export function evaluateLayout({ ppPages, vlPages = null, gold }) {
  const layouts = buildBookLayout(ppPages);
  const goldPages = goldTextByPage(gold);
  const size = { checked: 0, correct: 0, uncertain_pages: layouts.filter(layout => layout.size_uncertain).length };
  for (const layout of layouts) {
    const page = goldPages.get(layout.page_number);
    if (!page) continue;
    for (const line of layout.lines) {
      const text = han(line.text);
      if (text.length < 4 || !["large", "small"].includes(line.size)) continue;
      const inNote = page.notes.includes(text);
      const inMain = page.main.includes(text);
      if (inNote === inMain) continue;
      size.checked += 1;
      if ((inNote ? "small" : "large") === line.size) size.correct += 1;
    }
  }
  size.accuracy = size.checked ? Math.round(size.correct / size.checked * 10000) / 10000 : null;

  const layoutNotes = layouts.flatMap(layout => layout.notes.map(note => ({ note, layout })));
  const notes = { gold: 0, matched: 0, same_line: 0, mismatches: [] };
  for (const entry of gold?.entries || []) {
    const lines = (entry.lines || []).map(han);
    const joined = lines.join("");
    for (const goldNote of entry.notes || []) {
      if (goldNote.position?.field !== "lines") continue;
      notes.gold += 1;
      const text = han(goldNote.text);
      let best = null;
      let bestScore = 0;
      for (const candidate of layoutNotes) {
        if (!(entry.source_pages || []).includes(candidate.layout.page_number)) continue;
        const score = lcsLength(han(candidate.note.text), text) / Math.max(1, text.length);
        if (score > bestScore) { bestScore = score; best = candidate; }
      }
      if (!best || bestScore < 0.5) continue;
      notes.matched += 1;
      const anchor = best.layout.lines.find(line => line.line_id === best.note.anchor_line_id);
      const start = anchor ? joined.indexOf(han(anchor.text)) : -1;
      if (start < 0) continue;
      const position = start + best.note.anchor_offset;
      let accumulated = 0;
      let lineNumber = null;
      for (let index = 0; index < lines.length; index += 1) {
        if (position <= accumulated + lines[index].length) { lineNumber = index + 1; break; }
        accumulated += lines[index].length;
      }
      if (lineNumber === goldNote.position.line) notes.same_line += 1;
      else notes.mismatches.push({ page: best.layout.page_number, gold_line: goldNote.position.line, layout_line: lineNumber,
        line_text: lines[goldNote.position.line - 1] || "", note_start: text.slice(0, 8) });
    }
  }
  notes.same_line_rate = notes.matched ? Math.round(notes.same_line / notes.matched * 10000) / 10000 : null;

  let alignment = null;
  if (vlPages) {
    alignment = { agree: 0, agree_correct: 0, disagree: 0, pp_right: 0, vl_right: 0, neither: 0 };
    const vlByPage = new Map(vlPages.map(page => [page.page_number, page]));
    for (const layout of layouts) {
      const reference = vlByPage.get(layout.page_number);
      const page = goldPages.get(layout.page_number);
      if (!reference || !page) continue;
      for (const line of alignPageOcr(layout, reference).lines.filter(item => item.status === "aligned")) {
        const ppText = line.chars.map(char => char.pp).filter(char => char !== null).join("");
        if (han(ppText).length < 2) continue;
        const match = bestSubstringMatch(ppText, page.all);
        if (match.distance > Array.from(ppText).length * 0.2) continue;
        const goldChars = alignChars(ppText, Array.from(page.all).slice(match.start, match.end).join(""))
          .filter(op => op.a !== null).map(op => op.b);
        let index = 0;
        for (const char of line.chars) {
          if (char.pp === null) continue;
          const want = goldChars[index++];
          if (!/\p{Script=Han}/u.test(char.pp)) continue;
          if (char.agree) { alignment.agree += 1; if (want === char.pp) alignment.agree_correct += 1; }
          else {
            alignment.disagree += 1;
            if (want === char.pp) alignment.pp_right += 1;
            else if (want === char.vl) alignment.vl_right += 1;
            else alignment.neither += 1;
          }
        }
      }
    }
    alignment.agree_precision = alignment.agree ? Math.round(alignment.agree_correct / alignment.agree * 10000) / 10000 : null;
  }
  return { pages: layouts.length, size, notes, alignment };
}
