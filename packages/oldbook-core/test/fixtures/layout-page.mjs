// Synthetic page modelled on the geometry of a real 疑雨集注 PP-OCRv6 page
// (main lines ~110 px wide, double-line notes ~60–80 px, 版心 at the page edge).
// Text is placeholder only; no book content is committed.
const region = (id, x, y, w, h, text, confidence = 0.99) => ({
  id, order: 0, kind: "main", direction: "vertical", bbox: [x, y, w, h],
  raw_text: text, edited_text: text, confidence
});

export function syntheticPage() {
  return {
    page_number: 30, width: 1364, height: 2060,
    regions: [
      region("r-banxin", 1301, 283, 58, 408, "版心卷一", 0.75),
      region("r-noise", 1318, 1519, 43, 66, "S", 0.21),
      region("r-E", 720, 817, 112, 1007, "寅卯辰巳午未"),
      region("r-A", 1075, 270, 108, 495, "一二三四五六七"),
      region("r-nA-L", 1066, 760, 65, 1189, "乙乙乙乙"),
      region("r-nA-R", 1121, 754, 74, 1196, "甲甲甲甲"),
      region("r-nB-L", 940, 272, 82, 1045, "丁丁丁丁"),
      region("r-nB-R", 1006, 276, 70, 1033, "丙丙丙丙"),
      region("r-B", 959, 1303, 107, 653, "八九十"),
      region("r-C", 839, 263, 107, 1692, "天地玄黃宇宙洪荒"),
      region("r-D", 720, 263, 110, 151, "子丑"),
      region("r-nD-R", 762, 407, 73, 419, "戊戊"),
      region("r-nD-L", 708, 413, 65, 339, "己己")
    ]
  };
}
