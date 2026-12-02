// R12: a series title that states how many poems it holds (「催粧詩六首」)
// fixes how the poems are split. An entry the model wrote with all of them is
// cut into that many poems of equal length; notes go with their lines, notes
// on the title go to the first poem's series title.

const NUMERALS = { 一: 1, 二: 2, 兩: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };

export function seriesCount(title) {
  const match = String(title || "").match(/([一二兩三四五六七八九十]{1,3})首/u);
  if (!match) return null;
  const digits = [...match[1]];
  if (digits.length === 1) return NUMERALS[digits[0]] ?? null;
  if (digits[0] === "十") return 10 + (NUMERALS[digits[1]] ?? 0);
  if (digits[1] === "十") return (NUMERALS[digits[0]] ?? 0) * 10 + (NUMERALS[digits[2]] ?? 0);
  return null;
}

const shift = (position, by) => (position?.field === "lines" ? { ...position, line: position.line - by } : position);

export function splitCountedSeries(payload) {
  const output = { ...(payload || {}) };
  output.entries = (Array.isArray(payload?.entries) ? payload.entries : []).flatMap(entry => {
    const seriesTitle = entry?.series?.title || entry?.title || "";
    const total = seriesCount(seriesTitle);
    const lines = Array.isArray(entry?.lines) ? entry.lines : [];
    if (!total || total < 2 || lines.length < total * 2 || lines.length % total) return [entry];
    if (entry.series?.total && entry.series.total !== total) return [entry];
    if (entry.series?.index && entry.series.index !== 1) return [entry];
    const size = lines.length / total;
    return Array.from({ length: total }, (_, index) => {
      const from = index * size;
      const notes = (entry.notes || []).filter(note => {
        const place = note?.layout_position ?? note?.position;
        if (place?.field === "lines") return place.line > from && place.line <= from + size;
        return index === 0;
      }).map(note => {
        const titleNote = (note?.layout_position ?? note?.position)?.field !== "lines";
        if (titleNote) return { ...note, position: { field: "series", offset: [...seriesTitle].length },
          ...(note.layout_position ? { layout_position: { field: "series", offset: [...seriesTitle].length } } : {}) };
        return { ...note, position: shift(note.position, from), ...(note.layout_position ? { layout_position: shift(note.layout_position, from) } : {}),
          ...(note.candidate_position ? { candidate_position: shift(note.candidate_position, from) } : {}) };
      }).sort((a, b) => {
        const key = note => { const place = note.layout_position ?? note.position; return place?.field === "lines" ? place.line * 1000 + (place.offset || 0) : -1; };
        return key(a) - key(b);
      });
      return { ...entry, title: "", series: { title: seriesTitle, index: index + 1, total },
        lines: lines.slice(from, from + size), notes, ...(index ? { action: "create", continuation_of: undefined } : {}) };
    });
  });
  return output;
}

// R13: a title the layout layer found (role=title) that falls inside an
// entry's lines starts a new poem: the main column right after the title
// begins one of the entry's lines (not the first two, not the last). The part
// before keeps no title (it was borrowed from the later poem); the part after
// takes the layout title. Notes go with their lines.
const hanOf = value => [...String(value ?? "")].filter(char => /\p{Script=Han}/u.test(char)).join("");

function layoutTitles(pageBundles) {
  const titles = [];
  for (const bundle of pageBundles || []) {
    for (const result of bundle.results || []) {
      const regions = result.regions || [];
      regions.forEach((region, index) => {
        if (region.role !== "title") return;
        const next = regions.slice(index + 1).find(other => other.role === "main" && hanOf(other.text).length >= 4);
        if (next) titles.push({ title: hanOf(region.text), start: hanOf(next.text).slice(0, 4), page: bundle.page_number });
      });
    }
  }
  return titles;
}

function cutEntry(entry, at, title) {
  const part = (from, to) => (entry.notes || []).filter(note => {
    const place = note?.layout_position ?? note?.position;
    return place?.field === "lines" ? place.line > from && place.line <= to : from === 0;
  }).map(note => (from === 0 ? note : { ...note, position: shift(note.position, from),
    ...(note.layout_position ? { layout_position: shift(note.layout_position, from) } : {}),
    ...(note.candidate_position ? { candidate_position: shift(note.candidate_position, from) } : {}) }));
  const lines = entry.lines;
  return [
    { ...entry, title: entry.title === title ? "" : entry.title, lines: lines.slice(0, at), notes: part(0, at) },
    { ...entry, action: "create", continuation_of: undefined, title, series: null, lines: lines.slice(at), notes: part(at, lines.length) }
  ];
}

export function splitAtLayoutTitles(payload, pageBundles) {
  const titles = layoutTitles(pageBundles);
  if (!titles.length) return payload;
  const output = { ...(payload || {}) };
  let entries = Array.isArray(payload?.entries) ? payload.entries : [];
  for (const { title, start } of titles) {
    entries = entries.flatMap(entry => {
      const lines = Array.isArray(entry?.lines) ? entry.lines : [];
      const at = lines.findIndex((line, index) => index >= 2 && index <= lines.length - 2 && hanOf(line).slice(0, 4) === start);
      return at > 0 ? cutEntry(entry, at, title) : [entry];
    });
  }
  output.entries = entries;
  return output;
}
