// The model's work after the layout layer, split into three small tasks:
//   A. work boundaries and titles  (answers with line-id ranges only)
//   B. variant adjudication         (only where the two OCRs disagree)
//   C. note punctuation             (may add punctuation, never change characters)
// plus the escalation policy and the program-computed confidence.

export const CHANGE_METHODS = Object.freeze(["collation", "internal", "external", "reasoning", "human"]);

const HAN_OR_GAP = /[\p{Script=Han}□]/u;
const textChars = value => Array.from(String(value ?? "")).filter(char => HAN_OR_GAP.test(char)).join("");

// ---------- Task A ----------

const TASK_A_SYSTEM = [
  "你是中国古典诗歌古籍整理专家。程序已经按版面分好了大字正文行，每行有 line_id。",
  "你的任务只有一件：判定作品边界与题名。不要改写、补写或输出诗句文字，诗句文字由程序按 line_id 复制。",
  "输出 JSON：{\"entries\":[{\"kind\":\"poem|heading|preface|biography|book_text|other\",\"title\":\"\",\"title_lines\":[\"line_id\"],\"series\":{\"title\":\"\",\"index\":1,\"total\":null},\"form\":\"\",\"line_range\":[\"首行 line_id\",\"末行 line_id\"],\"boundary_state\":\"closed|open\",\"continuation_of\":\"\"}],\"issues\":[]}",
  "line_range 按阅读顺序给出首末行，条目之间不得重叠。题名行放 title_lines，不放进 line_range。组诗各首 title 留空并用 series 关联。",
  "没有独立题名时 title 留空，不得用首句充当题名。目标页末作品未完时 boundary_state=open。证据不足时写入 issues，不要强行判体。"
].join("\n");

export function buildBoundaryMessages({ lines, openEntries = [] }) {
  const payload = { open_entries: openEntries, lines: lines.map(line => ({ line_id: line.line_id, text: line.text })) };
  return [{ role: "system", content: TASK_A_SYSTEM }, { role: "user", content: JSON.stringify(payload) }];
}

export function validateBoundaryOutput(output, lineIds) {
  const position = new Map(lineIds.map((id, index) => [id, index]));
  const issues = [];
  let lastEnd = -1;
  (Array.isArray(output?.entries) ? output.entries : []).forEach((entry, entryIndex) => {
    const ids = [...(entry.line_range || []), ...(entry.title_lines || [])];
    const unknown = ids.filter(id => !position.has(id));
    if (unknown.length) { issues.push({ code: "unknown_line_id", entry_index: entryIndex }); return; }
    if (!entry.line_range?.length) return;
    const [startId, endId = startId] = entry.line_range;
    const start = position.get(startId);
    const end = position.get(endId);
    if (end < start) { issues.push({ code: "range_reversed", entry_index: entryIndex }); return; }
    if (start <= lastEnd) issues.push({ code: "range_overlap", entry_index: entryIndex });
    lastEnd = Math.max(lastEnd, end);
  });
  return issues;
}

export function materializeBoundaryEntries(output, lines) {
  const index = new Map(lines.map((line, position) => [line.line_id, position]));
  return (output?.entries || []).map(({ lines: _ignored, ...entry }) => {
    const [startId, endId = startId] = entry.line_range || [];
    const slice = index.has(startId) && index.has(endId) ? lines.slice(index.get(startId), index.get(endId) + 1) : [];
    return { ...entry, source_line_ids: slice.map(line => line.line_id), source_text: slice.map(line => line.text) };
  });
}

// ---------- Task B ----------

const TASK_B_SYSTEM = [
  "你是古籍校勘专家。两套 OCR 在下列位置不一致，每处给出上下文和候选字。",
  "为每处选一个字：只能从 pp、vl 两个候选中选；两者都不对时 chosen 填你认为的正字，并用 method=reasoning 说明。",
  "method 取 collation（对校，参考本）、internal（本校，书内互见）、external（他校，外部文献）、reasoning（理校）。保留底本异体字，不做繁简转换。",
  "输出 JSON：{\"decisions\":[{\"id\":\"\",\"chosen\":\"\",\"method\":\"\",\"reason\":\"\",\"confidence\":0.0}]}"
].join("\n");

export function buildVariantMessages(disagreements) {
  const items = disagreements.map(item => ({ id: item.id, pp: item.pp, vl: item.vl, context: item.context,
    ...(item.reference ? { reference: item.reference } : {}) }));
  return [{ role: "system", content: TASK_B_SYSTEM }, { role: "user", content: JSON.stringify({ items }) }];
}

export function validateVariantDecisions(output, disagreements) {
  const decisions = new Map((output?.decisions || []).map(decision => [decision.id, decision]));
  const issues = [];
  for (const item of disagreements) {
    const decision = decisions.get(item.id);
    if (!decision) { issues.push({ code: "missing_decision", id: item.id }); continue; }
    if (!CHANGE_METHODS.includes(decision.method) || decision.method === "human") {
      issues.push({ code: "unknown_method", id: item.id });
    }
    const candidates = [item.pp, item.vl, item.reference].filter(Boolean);
    if (!candidates.includes(decision.chosen) && decision.method !== "reasoning") {
      issues.push({ code: "reading_not_in_candidates", id: item.id });
    }
  }
  return issues;
}

// ---------- Task C ----------

const TASK_C_SYSTEM = "给下面这条古籍注文加现代中文标点：书名、篇名用《》，引文前用冒号。只能增加标点，不得增删或改动任何字。只输出 JSON：{\"text\":\"加标点后的注文\"}";

export function buildNotePunctuationMessages(noteText) {
  return [{ role: "system", content: TASK_C_SYSTEM }, { role: "user", content: String(noteText) }];
}

export function punctuationOnly(source, output) {
  return textChars(source) === textChars(output) && textChars(source).length > 0;
}

// ---------- R3.3 confidence ----------

// Evidence first: two agreeing OCRs and a confident line recogniser carry the
// score; the model's own confidence can only lower it, and every warning costs.
export function changeConfidence({ agree, ppConf = 0.5, modelConf = 0.5, warnings = 0 }) {
  const evidence = agree ? 0.9 : 0.35;
  const recogniser = 0.6 + 0.4 * Math.max(0, Math.min(1, Number(ppConf) || 0));
  const model = 0.8 + 0.2 * Math.max(0, Math.min(1, Number(modelConf) || 0));
  const score = evidence * recogniser * model - 0.15 * Math.max(0, warnings);
  return Math.round(Math.max(0, Math.min(1, score)) * 1000) / 1000;
}

export function needsHumanApproval(change) {
  return change?.method === "reasoning" || !(Number(change?.confidence) >= 0.6);
}

// ---------- R3.2 escalation ----------

export async function runWithEscalation({ primary, escalation = null, request, validate }) {
  const attempts = [];
  const attempt = async (client, messages, stage) => {
    const response = await client.generateJson({ ...request, messages });
    const issues = validate(response.json) || [];
    attempts.push({ stage, model: response.model, usage: response.usage || null, issues });
    return { response, issues };
  };
  let current = await attempt(primary, request.messages, "primary");
  if (!current.issues.length) return { status: "accepted", escalated: false, result: current.response.json, attempts };
  const retryMessages = [
    ...request.messages,
    { role: "assistant", content: JSON.stringify(current.response.json) },
    { role: "user", content: `上一结果未通过程序检查，请修正后输出完整 JSON。诊断：${JSON.stringify(current.issues)}` }
  ];
  current = await attempt(primary, retryMessages, "retry");
  if (!current.issues.length) return { status: "accepted", escalated: false, result: current.response.json, attempts };
  if (escalation) {
    current = await attempt(escalation, request.messages, "escalation");
    if (!current.issues.length) return { status: "accepted", escalated: true, result: current.response.json, attempts };
  }
  return { status: "needs_review", escalated: Boolean(escalation), result: current.response.json, attempts };
}
