// Deterministic philological rules. They run before the model and settle the
// cases a rule can settle; the model only sees what is left.

const HAN = "\\p{Script=Han}";
const OPEN_QUOTE = "[“\"「]?";
const CLOSE_QUOTE = "[”\"」]?";
const EXPLICIT_VARIANT = new RegExp(`^${OPEN_QUOTE}(${HAN}{1,4})${CLOSE_QUOTE}[，,]?一作${OPEN_QUOTE}(${HAN}{1,6})${CLOSE_QUOTE}[。；;，,]?`, "u");
const IMPLICIT_VARIANT = new RegExp(`^一作${OPEN_QUOTE}(${HAN}{1,6})${CLOSE_QUOTE}[。；;，,]?`, "u");

function locateLemma(lineChars, lemma, offset) {
  const text = lineChars.join("");
  const starts = [];
  for (let index = text.indexOf(lemma); index >= 0; index = text.indexOf(lemma, index + 1)) {
    starts.push(Array.from(text.slice(0, index)).length);
  }
  if (!starts.length) return null;
  const length = Array.from(lemma).length;
  const before = starts.filter(start => Number.isInteger(offset) && start + length <= offset);
  return before.length ? before.at(-1) : starts[0];
}

// Parses a leading “一作” variant note. The lemma is explicit (“歡娛”一作“佳期”,
// 照，一作似) or implicit (一作春深: the characters just before the note mark).
export function parseVariantNote(text, { line = "", offset = null } = {}) {
  const source = String(text ?? "").trim();
  const lineChars = Array.from(String(line ?? ""));
  const explicit = source.match(EXPLICIT_VARIANT);
  const implicit = explicit ? null : source.match(IMPLICIT_VARIANT);
  if (!explicit && !implicit) return { variants: [], rest: source };
  const rest = source.slice((explicit || implicit)[0].length).trim();
  if (explicit) {
    const [, lemma, reading] = explicit;
    const start = locateLemma(lineChars, lemma, offset);
    return { variants: [{ type: "variant", lemma, reading, explicit: true,
      lemma_start: start, lemma_end: start === null ? null : start + Array.from(lemma).length }], rest };
  }
  const reading = implicit[1];
  const length = Array.from(reading).length;
  const end = Number.isInteger(offset) ? Math.min(offset, lineChars.length) : null;
  const start = end === null ? null : Math.max(0, end - length);
  const lemma = end === null ? null : lineChars.slice(start, end).join("");
  return { variants: [{ type: "variant", lemma, reading, explicit: false, lemma_start: start, lemma_end: end }], rest };
}

const DIGITS = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };

function chineseNumber(value) {
  if (!value) return null;
  if (value === "十") return 10;
  const [tens, ones] = value.includes("十") ? value.split("十") : [null, value];
  if (tens === null) return value.length === 1 ? DIGITS[value] ?? null : null;
  const high = tens ? DIGITS[tens] : 1;
  const low = ones ? DIGITS[ones] : 0;
  return high === undefined || low === undefined ? null : high * 10 + low;
}

export function parseBanxinVolume(text) {
  const match = String(text ?? "").match(/卷([一二三四五六七八九十]{1,3})/u);
  return match ? chineseNumber(match[1]) : null;
}

// Checks 版心 volume numbers against the volume headings and against the page
// sequence. pages: [{ page_number, banxin: [text] }].
export function checkBanxinSequence(pages, entries = []) {
  const volumeStarts = entries.filter(entry => entry?.kind === "heading")
    .map(entry => ({ volume: parseBanxinVolume(entry.title), page: Math.min(...(entry.source_pages || [Infinity])) }))
    .filter(item => item.volume !== null && Number.isFinite(item.page))
    .sort((a, b) => a.page - b.page);
  const warnings = [];
  let previous = null;
  for (const page of [...pages].sort((a, b) => a.page_number - b.page_number)) {
    const volume = (page.banxin || []).map(parseBanxinVolume).find(value => value !== null) ?? null;
    if (volume === null) continue;
    const expected = volumeStarts.filter(item => item.page <= page.page_number).at(-1)?.volume ?? null;
    const reasons = [];
    if (expected !== null && volume !== expected) reasons.push("heading");
    if (previous !== null && volume < previous) reasons.push("sequence");
    if (reasons.length) {
      warnings.push({ code: "banxin_mismatch", page_number: page.page_number, volume, expected, previous, reasons,
        message: "版心卷次与卷目或前页不一致" });
    }
    previous = volume;
  }
  return warnings;
}

export function buildTitleLexicon(entries) {
  const seen = new Map();
  for (const entry of entries || []) {
    for (const note of entry?.notes || []) {
      for (const match of String(note?.text ?? "").matchAll(/《([^《》]{1,20})》/gu)) {
        if (!seen.has(match[1])) seen.set(match[1], seen.size);
      }
    }
  }
  return [...seen.keys()].sort((a, b) => Array.from(b).length - Array.from(a).length || seen.get(a) - seen.get(b));
}

const HAN_CHAR = /\p{Script=Han}/u;

// Wraps known titles in 《》 where they stand on their own: not already inside
// 《》 and not the tail of a longer word (後漢書 is not 漢書).
export function applyTitleMarks(text, lexicon) {
  const source = String(text ?? "");
  let output = "";
  let depth = 0;
  let index = 0;
  while (index < source.length) {
    const char = source[index];
    if (char === "《") depth += 1;
    if (char === "》") depth = Math.max(0, depth - 1);
    if (depth === 0) {
      const before = output.at(-1) ?? "";
      const title = HAN_CHAR.test(before) ? null : (lexicon || []).find(item => source.startsWith(item, index));
      if (title) {
        output += `《${title}》`;
        index += title.length;
        continue;
      }
    }
    output += char;
    index += 1;
  }
  return output;
}

// Pairs both OCR engines tend to get wrong together, and variant forms the
// editors normalise. Agreement on these is not enough to accept a character.
export const CONFUSABLE_CHARS = new Set(Array.from("曰日巳已己土士戊戍戌未末濶闊擕攜圗圖胆膽"));

export function flagConfusables(chars) {
  return (chars || []).map(char => char?.agree && CONFUSABLE_CHARS.has(char.pp) ? { ...char, needs_check: true } : char);
}
