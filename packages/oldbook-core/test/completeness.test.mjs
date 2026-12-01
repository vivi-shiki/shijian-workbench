import assert from "node:assert/strict";
import test from "node:test";
import { findMissingMainText } from "../src/completeness.mjs";
import { pickBetterAttempt, buildClassicRetryPrompt } from "../src/ebook-store.mjs";

const lines = new Map([[7, [
  { line_id: "a", text: "花叢王昌望裏千回首", conf: 0.99 },
  { line_id: "b", text: "滿院簾櫳颺曉風", conf: 0.99 },
  { line_id: "stamp", text: "市民市生吉", conf: 0.36 },
  { line_id: "blank", text: "口口口口相逢", conf: 0.9 },
  { line_id: "short", text: "卷一", conf: 1 }
]]]);

test("a main column absent from the output is reported with its text", () => {
  const [diagnostic] = findMissingMainText({ pages: [7], mainLinesByPage: lines, outputText: "隨風想得過花叢，滿院簾櫳颺曉風。" });
  assert.equal(diagnostic.code, "main_text_missing");
  assert.deepEqual(diagnostic.missing.map(item => item.line_id), ["a"]);
});

test("OCR misreads within the threshold still count as present", () => {
  const out = findMissingMainText({ pages: [7], mainLinesByPage: lines, outputText: "花叢王昌望裡千迴首，滿院簾櫳颺曉風。" });
  assert.equal(out.length, 0);
});

test("stamps, unreadable placeholders and very short columns are ignored", () => {
  const out = findMissingMainText({ pages: [7], mainLinesByPage: lines, outputText: "花叢王昌望裏千回首滿院簾櫳颺曉風" });
  assert.equal(out.length, 0);
});

test("the retry prompt lists the missing text and better attempts miss fewer columns", () => {
  const diagnostic = { code: "main_text_missing", source_pages: [7], missing: [{ text: "花叢王昌" }, { text: "滿院簾櫳" }] };
  assert.match(buildClassicRetryPrompt([diagnostic]), /花叢王昌/u);
  const worse = { validation: { warnings: [diagnostic] } };
  const better = { validation: { warnings: [{ ...diagnostic, missing: [{ text: "花叢王昌" }] }] } };
  assert.equal(pickBetterAttempt(worse, better), better);
});
