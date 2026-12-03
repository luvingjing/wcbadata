const POSITION_ALIASES = {
  pg: "PG", pointguard: "PG", "组织后卫": "PG", "控球后卫": "PG", "控卫": "PG",
  sg: "SG", shootingguard: "SG", "得分后卫": "SG", "分卫": "SG",
  sf: "SF", smallforward: "SF", "小前锋": "SF",
  pf: "PF", powerforward: "PF", "大前锋": "PF",
  g: "G", guard: "G", "后卫": "G",
  f: "F", forward: "F", "前锋": "F",
  c: "CENTER", center: "CENTER", "中锋": "CENTER"
};

const COMBO_ORDER = { PG: 1, G: 2, SG: 2, SF: 3, F: 4, PF: 4, CENTER: 5 };

export function normalizePosition(value) {
  const raw = String(value ?? "").normalize("NFKC").trim();
  if (!raw) return null;
  const tokens = raw.split(new RegExp("[/／、,，|]+")).map(token =>
    token.trim().toLowerCase().replace(/[\s_-]/g, "")
  );
  if (tokens.length === 1) return POSITION_ALIASES[tokens[0]] || null;
  if (tokens.length !== 2) return null;
  const mapped = tokens.map(token => POSITION_ALIASES[token]);
  if (mapped.some(position => !position)) return null;

  // Keep official combination codes, but order them by court-position meaning.
  // G sorts as SG and F sorts as SF, while the official G/F codes are preserved.
  if (mapped[0] === mapped[1]) return mapped[0];
  const order = position => COMBO_ORDER[position === "G" ? "SG" : position === "F" ? "SF" : position];
  mapped.sort((a, b) => order(a) - order(b));
  return mapped.join("/");
}
