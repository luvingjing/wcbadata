const POSITION_ALIASES = {
  pg: "PG", pointguard: "PG", "组织后卫": "PG", "控球后卫": "PG", "控卫": "PG",
  sg: "SG", shootingguard: "SG", "得分后卫": "SG", "分卫": "SG",
  sf: "SF", smallforward: "SF", "小前锋": "SF",
  pf: "PF", powerforward: "PF", "大前锋": "PF",
  g: "G", guard: "G", "后卫": "G",
  f: "F", forward: "F", "前锋": "F",
  c: "CENTER", center: "CENTER", "中锋": "CENTER"
};

const POSITION_ORDER = { PG: 1, G: 2, SG: 2, SF: 3, F: 4, PF: 4, CENTER: 5 };
const SINGLE_LABELS = {
  PG: "控球后卫",
  SG: "得分后卫",
  G: "控卫/分卫",
  SF: "小前锋",
  PF: "大前锋",
  F: "大/小前锋",
  CENTER: "中锋"
};
const COMBO_LABELS = {
  PG: "控卫",
  G: "分卫",
  SG: "分卫",
  SF: "小前锋",
  F: "小前锋",
  PF: "大前锋",
  CENTER: "中锋"
};

export function normalizePosition(value) {
  const raw = String(value ?? "").normalize("NFKC").trim();
  if (!raw) return null;
  const tokens = raw.split(new RegExp("[/／、,，|]+")).map(token =>
    token.trim().toLowerCase().replace(/[\s_-]/g, "")
  );
  const mapped = tokens.map(token => POSITION_ALIASES[token]);
  if (mapped.some(position => !position) || mapped.length < 1 || mapped.length > 2) return null;
  if (mapped.length === 1) return SINGLE_LABELS[mapped[0]] || null;

  // Canonicalize combination order before rendering. G means SG and F means SF
  // only inside a combination; standalone G/F retain their broader labels.
  const order = position => POSITION_ORDER[position === "G" ? "SG" : position === "F" ? "SF" : position];
  mapped.sort((a, b) => order(a) - order(b));
  if (mapped[0] === mapped[1]) return SINGLE_LABELS[mapped[0]] || null;
  return mapped.map(position => COMBO_LABELS[position]).join("/");
}
