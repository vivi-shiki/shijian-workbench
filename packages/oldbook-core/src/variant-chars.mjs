// Orthographic variant groups (異體字 / 舊字形 / 新字形) used only for the
// normalized evaluation metric. Simplified forms and visually similar but
// distinct characters (已/巳/己, 日/曰, 辨/辮/辦) are deliberately excluded.
const GROUPS = [
  "回囘廻迴", "曾曽", "纏纒", "攜擕携", "增増", "內内", "彥彦", "歷歴", "斝斚", "橫横", "銳鋭", "廁厠",
  "衛衞", "瑤瑶", "腳脚", "絕絶", "圖圗", "臥卧", "戶户", "教敎", "卻却", "爲為", "說説", "悅悦", "脫脱",
  "稅税", "兌兑", "顏顔", "產産", "黃黄", "靑青", "淸清", "尙尚", "眾衆", "爭争", "淨净", "靜静", "錄録",
  "吳呉", "羣群", "牀床", "峯峰", "線綫", "跡蹟迹", "煙烟", "個箇", "祇秖", "晉晋", "濕溼", "歎嘆",
  "慚慙", "煖暖", "窗窓牎窻", "雞鷄", "鉤鈎", "蹤踪", "簷檐", "怱匆", "歲嵗", "恆恒", "鬥鬭鬪", "祕秘",
  "粧妝", "筯箸", "裏裡", "敘敍叙", "姊姉", "徧遍", "牋箋", "菴庵", "鍼針", "沈沉", "迺乃", "飮飲", "冊册",
  "涼凉", "況况", "減减", "決决", "衝冲", "强強", "顚顛", "眞真", "愼慎", "鎭鎮", "塡填", "揷插", "姸妍",
  "啟啓", "既旣", "概槪", "鄕鄉", "響响", "嚮向", "曆暦", "麪麵", "樑梁", "蔕蒂", "汙污", "灑洒",
];
const CANON = new Map();
for (const group of GROUPS) for (const char of group) if (!CANON.has(char)) CANON.set(char, group[0]);

export function foldVariants(text) {
  return Array.from(String(text ?? "").normalize("NFKC")).map(char => CANON.get(char) || char).join("");
}

export const VARIANT_GROUPS = Object.freeze([...GROUPS]);
