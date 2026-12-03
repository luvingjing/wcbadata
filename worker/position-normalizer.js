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
  const tokens = raw.split(/[\\/／、,，|]+/).map(token =>
    token.trim().toLowerCase().replace(/[\\s_-]/g, "")
  );
  if (tokens.length === 1) return POSITION_ALIASES[tokens[0]] || null;
  if (tokens.length !== 2) return null;
  const mapped = tokens.map(token => POSITION_ALIASES[token]);
  if (mapped.some(position => !position)) return null;

  // In combinations, G means SG and F means SF. Sort by court-position order,
  // so G/F and F/G both persist as G/F; SG/PG and PG/SG both persist as PG/SG.
  const canonical = mapped.map(position => position === "G" ? "SG" : position === "F" ? "SF" : position);
  if (canonical[0] === canonical[1]) return canonical[0];
  canonical.sort((a, b) => COMBO_ORDER[a] - COMBO_ORDER[b]);
  return canonical.join("/");
}
