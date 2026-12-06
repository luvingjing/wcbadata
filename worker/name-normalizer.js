import { pinyin } from "pinyin-pro";
const COMPOUND_SURNAMES = ["ouyang","situ","simeng","shangguan","zhuge","xiahou","huangfu","linghu","murong","yuwen","sima","zhongli","dongfang","duanmu","gongyang","gongye","zongzheng","puyang","chunyu","shanyu","taishu","zhongsun","wenren","zhangsun","weichi","tuoba"];
const SINGLE_SURNAMES = ["zhao","qian","sun","li","zhou","wu","zheng","wang","feng","chen","chu","wei","jiang","shen","han","yang","zhu","qin","xu","he","lv","shi","zhang","kong","cao","yan","hua","jin","tao","xie","zou","yu","bai","dou","su","pan","ge","fan","peng","lang","lu","ma","miao","fang","ren","yuan","liu","bao","tang","fei","lian","xue","lei","ni","teng","yin","luo","bi","hao","an","fu","gu","meng","ping","huang","yao","shao","zhan","mao","pang","xiong","shu","qu","xiang","du","ruan","lan","min","xi","ji","jia","lu","lou","jiang","tong","guo","mei","sheng","lin","diao","zhong","qiu","luo","gao","xia","cai","tian","hu","ling","huo","wan","ke","guan","mo","fang","miao","ding","deng","yu","hong","bao","zhu","zuo","shi","cui","cheng","xing","pei","rong","xun","yang","hui","zhen","feng","duan","fu","jiao","ba","hou","ning","zong","jing","zhan","long","ye","xing","liang","nie","chao","ao","xin","rao","liao","geng","wen","kang","song","jiang","fan","tan","zeng","zhai"];
const titleToken = value => value ? value[0].toUpperCase() + value.slice(1).toLowerCase() : "";
const LOWERCASE_PARTICLES = new Set(["de","la","le","van","von","da","di","del","della","der","den","du","des","ter","ten"]);
const titleLatinPart = value => {
  const lower = value.toLowerCase();
  if (/^mc[a-z]/u.test(lower)) return "Mc" + lower[2].toUpperCase() + lower.slice(3);
  return lower.split(/([-'])/u).map((part,index) => part === "-" || part === "'" ? part : (index > 0 && lower[index-1] === "'" ? titleToken(part) : titleToken(part))).join("");
};
const normalizeForeignLatinName = value => value.split(/(\\s+)/u).map(part => {
  if (/^\\s+$/u.test(part)) return part;
  if (LOWERCASE_PARTICLES.has(part.toLowerCase())) return part.toLowerCase();
  return part.split(/(-)/u).map(piece => piece === "-" ? piece : titleLatinPart(piece)).join("");
}).join("");
const titleSegment = value => value.replace(/[A-Za-zÀ-ÖØ-öø-ÿ]+/gu, titleToken);
// Parse a foreign player's source name without changing the stored Latin full name.
export function prepareForeignNameForTransliteration(value) {
  const original = String(value ?? "").normalize("NFKC").trim();
  if (!original) return { status: "review", reason: "姓名为空", original, givenName: "", familyName: "" };
  if (/[\d@#$%*_+=<>]/u.test(original)) return { status: "review", reason: "姓名含数字或异常字符", original, givenName: "", familyName: "" };
  const tokens = original.split(/\\s+/u).filter(Boolean);
  if (tokens.length < 2 || tokens.some(token => !/^[A-Za-zÀ-ÖØ-öø-ÿ'.-]+$/u.test(token))) {
    return { status: "review", reason: "无法可靠识别英文姓名结构", original, givenName: "", familyName: "" };
  }
  const givenName = tokens[0].replace(/^[.'"]+|[.'"]+$/gu, "");
  const familyName = tokens[tokens.length - 1].replace(/^[.'"]+|[.'"]+$/gu, "");
  if (!givenName || !familyName || givenName.toLowerCase() === familyName.toLowerCase()) {
    return { status: "review", reason: "首末姓名部分无法可靠区分", original, givenName: "", familyName: "" };
  }
  return { status: "ready", original, givenName, familyName, omittedMiddleNames: tokens.slice(1, -1) };
}

// Foreign players' Chinese transliterations use one consistent separator: U+00B7 MIDDLE DOT.
export function normalizeForeignChineseName(value, latinName = "") {
  const raw = String(value ?? "").normalize("NFKC").trim();
  if (!raw || !/[\u3400-\u9fff]/.test(raw)) return raw;
  const cleanup = latinName ? prepareForeignChineseNameCleanup(latinName, raw) : null;
  if (cleanup?.status === "ready") return cleanup.suggested;
  return raw
    .replace(/[\s\u00b7\u0387\u2022\u2027\u30fb\u3001\/／\\|｜_＿—–-]+/gu, "·")
    .replace(/·+/gu, "·")
    .replace(/^·|·$/gu, "");
}

export function normalizeRomanizedName(value, isChineseName = false) {
  let raw = String(value ?? "").normalize("NFKC").trim();
  if (!raw) return "";
  const containsHan = /[\u3400-\u9fff]/.test(raw);
  if (containsHan) {
    raw = pinyin(raw, { toneType: "none" });
    isChineseName = true;
  }
  if (!isChineseName) return normalizeForeignLatinName(raw);
  const words = raw.toLowerCase().match(/[a-z]+/g) || [];
  if (!words.length) return raw;
  if (words.length > 1) {
    const compound = COMPOUND_SURNAMES.includes(words[0] + words[1]);
    const surname = compound ? words[0] + words[1] : words[0];
    return titleToken(surname) + " " + titleToken(words.slice(compound ? 2 : 1).join(""));
  }
  const joined = words[0];
  const surname = [...COMPOUND_SURNAMES, ...SINGLE_SURNAMES].sort((x,y)=>y.length-x.length).find(s => joined.startsWith(s) && joined.length > s.length + 1);
  return surname ? titleToken(surname) + " " + titleToken(joined.slice(surname.length)) : titleToken(joined);
}

// Prepare a conservative cleanup suggestion for an existing foreign Chinese name.
// Only split on separators already present in the Chinese name; never guess boundaries
// inside an unseparated Chinese string.
export function prepareForeignChineseNameCleanup(latinName, chineseName) {
  const parsed = prepareForeignNameForTransliteration(latinName);
  const original = String(chineseName ?? "").normalize("NFKC").trim();
  if (parsed.status !== "ready" || !/[\u3400-\u9fff]/u.test(original)) {
    return { status: "review", original, suggested: "", reason: parsed.reason || "中文译名为空或不含汉字" };
  }
  const parts = original.split(/[\s\u00b7\u0387\u2022\u2027\u30fb\u3001.。/／\\\\|｜_＿—–-]+/u).filter(Boolean);
  if (parts.length < 2) {
    return { status: "review", original, suggested: "", reason: "中文译名没有明确分段，不能安全推断中间名位置" };
  }
  const suggested = parts[0] + "·" + parts[parts.length - 1];
  return { status: "ready", original, suggested, removedParts: parts.slice(1, -1), reason: parts.length > 2 ? "已按现有分隔符保留首段和末段" : "仅统一为居中点分隔符" };
}
