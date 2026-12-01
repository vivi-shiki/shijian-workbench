import assert from "node:assert/strict";
import test from "node:test";
import { applyTitleMarks, buildTitleLexicon, checkBanxinSequence, flagConfusables, parseBanxinVolume,
  parseVariantNote } from "../src/philology-rules.mjs";

// Cases are taken from approved pages 1-42 of 疑雨集注 (public-domain text).
test("R2.5 an implicit 一作 reading replaces the characters just before the note mark", () => {
  const cases = [
    ["夜淺香濃掩畫樓。", 4, "一作春深。", "香濃", "春深"],
    ["微風一道染衣香。", 4, "一作路。", "道", "路"],
    ["刻向琅玕記我曾。", 4, "一作闌干。", "琅玕", "闌干"],
    ["斷紅蛾綠越分明。", 2, "一作口脂。", "斷紅", "口脂"],
    ["衣香暗接水光浮。", 6, "一作煙。", "光", "煙"]
  ];
  for (const [line, offset, note, lemma, reading] of cases) {
    const [variant] = parseVariantNote(note, { line, offset }).variants;
    assert.deepEqual([variant.type, variant.lemma, variant.reading, variant.explicit], ["variant", lemma, reading, false], note);
    assert.equal(variant.lemma_end, offset);
  }
});

test("R2.5 an explicit lemma is located in the line and the remaining gloss is kept", () => {
  const quoted = parseVariantNote("“歡娛”一作“佳期”。", { line: "只隔歡娛不隔愁。", offset: 6 });
  assert.deepEqual(quoted.variants.map(item => [item.lemma, item.reading, item.lemma_start, item.lemma_end, item.explicit]),
    [["歡娛", "佳期", 2, 4, true]]);
  assert.equal(quoted.rest, "");
  const comma = parseVariantNote("照，一作似。齊東野語：紗之輕者曰銀條紗。", { line: "春空淡白照銀紗，", offset: 7 });
  assert.deepEqual(comma.variants.map(item => [item.lemma, item.reading, item.lemma_start]), [["照", "似", 4]]);
  assert.equal(comma.rest, "齊東野語：紗之輕者曰銀條紗。");
  const implicitWithGloss = parseVariantNote("一作薄。鮑照詩：窮途悔短計。", { line: "窮途自合親情斷，", offset: 7 });
  assert.equal(implicitWithGloss.variants[0].reading, "薄");
  assert.equal(implicitWithGloss.rest, "鮑照詩：窮途悔短計。");
});

test("R2.5 notes without 一作 are left alone", () => {
  assert.deepEqual(parseVariantNote("歐陽修詩：野闊風吹麥浪寒。", { line: "山色遙連麥浪吹。", offset: 7 }),
    { variants: [], rest: "歐陽修詩：野闊風吹麥浪寒。" });
});

test("R2.5 the 版心 volume is read and its sequence checked", () => {
  assert.equal(parseBanxinVolume("疑雨集注卷一"), 1);
  assert.equal(parseBanxinVolume("定雨集主卷一"), 1);
  assert.equal(parseBanxinVolume("疑雨集注卷十二"), 12);
  assert.equal(parseBanxinVolume("是自集主"), null);
  const warnings = checkBanxinSequence([
    { page_number: 31, banxin: ["是向集主卷一"] }, { page_number: 33, banxin: ["是自主八"] },
    { page_number: 37, banxin: ["是自集主卷一"] }, { page_number: 90, banxin: ["疑雨集注卷二"] },
    { page_number: 91, banxin: ["疑雨集注卷一"] }
  ], [{ kind: "heading", title: "疑雨集註卷一", source_pages: [17] }, { kind: "heading", title: "疑雨集註卷二", source_pages: [95] }]);
  assert.deepEqual(warnings.map(item => [item.code, item.page_number]), [["banxin_mismatch", 90], ["banxin_mismatch", 91]]);
});

test("R2.5 book titles already marked in approved notes are marked by rule elsewhere", () => {
  const lexicon = buildTitleLexicon([
    { notes: [{ text: "《飛燕外傳》：合德施小朱。" }, { text: "《漢書·班倢伃傳》：注。" }, { text: "《漢書》：嘗為婦畫眉。" }] }
  ]);
  assert.deepEqual(lexicon, ["漢書·班倢伃傳", "飛燕外傳", "漢書"]);
  assert.equal(applyTitleMarks("飛燕外傳：合德施小朱號慵來粧。", lexicon), "《飛燕外傳》：合德施小朱號慵來粧。");
  assert.equal(applyTitleMarks("《漢書》：漢書所載。", lexicon), "《漢書》：《漢書》所載。");
  assert.equal(applyTitleMarks("後漢書云", ["漢書"]), "後漢書云", "a title inside a longer word is not marked");
});

test("R2.5 agreeing characters from a confusable set still need a check", () => {
  const flagged = flagConfusables([{ pp: "曰", vl: "曰", agree: true }, { pp: "天", vl: "天", agree: true },
    { pp: "巳", vl: "巳", agree: true }, { pp: "濶", vl: "濶", agree: true }]);
  assert.deepEqual(flagged.map(char => Boolean(char.needs_check)), [true, false, true, true]);
});
