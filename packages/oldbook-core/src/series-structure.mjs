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
