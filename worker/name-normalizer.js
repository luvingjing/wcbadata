import { pinyin } from "pinyin-pro";
const COMPOUND_SURNAMES = ["ouyang","situ","simeng","shangguan","zhuge","xiahou","huangfu","linghu","murong","yuwen","sima","zhongli","dongfang","duanmu","gongyang","gongye","zongzheng","puyang","chunyu","shanyu","taishu","zhongsun","wenren","zhangsun","weichi","tuoba"];
const SINGLE_SURNAMES = ["zhao","qian","sun","li","zhou","wu","zheng","wang","feng","chen","chu","wei","jiang","shen","han","yang","zhu","qin","xu","he","lv","shi","zhang","kong","cao","yan","hua","jin","tao","xie","zou","yu","bai","dou","su","pan","ge","fan","peng","lang","lu","ma","miao","fang","ren","yuan","liu","bao","tang","fei","lian","xue","lei","ni","teng","yin","luo","bi","hao","an","fu","gu","meng","ping","huang","yao","shao","zhan","mao","pang","xiong","shu","qu","xiang","du","ruan","lan","min","xi","ji","jia","lu","lou","jiang","tong","guo","mei","sheng","lin","diao","zhong","qiu","luo","gao","xia","cai","tian","hu","ling","huo","wan","ke","guan","mo","fang","miao","ding","deng","yu","hong","bao","zhu","zuo","shi","cui","cheng","xing","pei","rong","xun","yang","hui","zhen","feng","duan","fu","jiao","ba","hou","ning","zong","jing","zhan","long","ye","xing","liang","nie","chao","ao","xin","rao","liao","geng","wen","kang","song","jiang","fan","tan","zeng","zhai"];
const titleToken = value => value ? value[0].toUpperCase() + value.slice(1).toLowerCase() : "";
const titleSegment = value => value.replace(/[A-Za-zÀ-ÖØ-öø-ÿ]+/gu, titleToken);
// Prepare a foreign player's source name for a conservative Chinese transliteration.
// Keep the original Latin full name untouched in the database; only return the
// first and last tokens for the Chinese-name transliteration workflow.
export function prepareForeignNameForTransliteration(value) {
  const original = String(value ?? "").normalize("NFKC").trim();
  if (!original) return { status: "review", reason: "姓名为空", original, givenName: "", familyName: "" };
  if (/[\\d@#$%*_+=<>]/u.test(original)) return { status: "review", reason: "姓名含数字或异常字符", original, givenName: "", familyName: "" };
  const tokens = original.split(/[\\s-]+/u).filter(Boolean);
  if (tokens.length < 2 || tokens.some(token => !/^[A-Za-zÀ-ÖØ-öø-ÿ'.]+$/u.test(token))) {
    return { status: "review", reason: "无法可靠识别英文姓名结构", original, givenName: "", familyName: "" };
  }
  const givenName = tokens[0].replace(/^[.'"]+|[.'"]+$/gu, "");
  const familyName = tokens[tokens.length - 1].replace(/^[.'"]+|[.'"]+$/gu, "");
  if (!givenName || !familyName || givenName.toLowerCase() === familyName.toLowerCase()) {
    return { status: "review", reason: "首末姓名部分无法可靠区分", original, givenName: "", familyName: "" };
  }
  return {
    status: "ready",
    original,
    givenName,
    familyName,
    omittedMiddleNames: tokens.slice(1, -1)
  };
}

// Foreign players' Chinese transliterations use one consistent separator: U+00B7 MIDDLE DOT.
export function normalizeForeignChineseName(value) {
  const raw = String(value ?? "").normalize("NFKC").trim();
  if (!raw || !/[\\u3400-\\u9fff]/.test(raw)) return raw;
  return raw
    .replace(/[\\s\\u00b7\\u0387\\u2022\\u2027\\u30fb\\u3001\\/／\\\\|｜_＿—–-]+/gu, "·")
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
  if (!isChineseName) return raw.split(/(\s+)/).map(part => /^\s+$/.test(part) ? part : titleSegment(part)).join("");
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
