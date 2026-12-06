import { pinyin } from "pinyin-pro";
import dictionary from "./data/chinese-name-review-dictionary.json";

const compact = value => String(value || "").normalize("NFKC").toLowerCase().replace(/[^a-z]/g, "");
const title = value => value ? value[0].toUpperCase() + value.slice(1).toLowerCase() : "";
const charsOf = value => Array.from(String(value || "").replace(/[·・\s]/g, ""));
const syllable = char => compact(pinyin(char, { toneType: "none" }).split(/\s+/)[0]);
const aliasesForChar = char => (dictionary.characterRomanizationAliases?.[char] || [syllable(char)]).map(compact).filter(Boolean);
const formatGiven = syllables => syllables.map((s,i)=>i===0?title(s):s.toLowerCase()).join("");

function matchCharacterSequence(compactGiven, chars) {
  const forward = chars.map(aliasesForChar);
  const walk = (index, offset, picked) => {
    if (index === forward.length) return offset === compactGiven.length ? picked : null;
    for (const alias of forward[index]) {
      if (compactGiven.startsWith(alias, offset)) {
        const result = walk(index + 1, offset + alias.length, [...picked, alias]);
        if (result) return result;
      }
    }
    return null;
  };
  return walk(0,0,[]);
}

function reviewReason(chars) {
  const compound = dictionary.compoundSurnames.find(name => chars.join("").startsWith(name));
  if (compound) return "命中复姓词典："+compound+"，需要人工核验";
  const special = chars.find(char => dictionary.reviewCharacters.includes(char));
  if (special) return "命中特殊读音/多音字词典："+special+"，需要人工核验";
  return "";
}

function mandarinSyllables(chars) {
  return chars.map(syllable);
}

export function evaluateChinesePlayerName({ nameZh, originalLatin, nationality }) {
  const chars = charsOf(nameZh);
  const raw = String(originalLatin || "").normalize("NFKC").trim();
  const hkTw = /香港|澳门|澳門|台湾|臺灣|hong\s*kong|macao|macau|taiwan|chinese\s*taipei/i.test(String(nationality || ""));
  const reason = reviewReason(chars);
  const surnameChar = chars[0] || "";
  const surnamePinyin = syllable(surnameChar);
  if (!chars.length) return { suggested:raw, surnamePinyin:"", alignment:"pending", spacing:"unchecked", review:"pending", note:"缺少中文姓名，无法自动处理" };
  if (reason) return { suggested:raw, surnamePinyin, alignment:"pending", spacing:/\s/.test(raw)?"ok":"missing", review:"pending", note:reason };
  const generated = mandarinSyllables(chars);
  const canonical = generated.length > 1 ? title(generated[0])+" "+formatGiven(generated.slice(1)) : title(generated[0]);
  if (hkTw && raw) {
    const tokens = raw.split(/[\s-]+/).filter(Boolean);
    const aliases = (dictionary.surnameRomanizationAliases?.[surnameChar] || [surnamePinyin]).map(compact);
    let firstMatch=false,lastMatch=false,surnameRaw="",givenRaw="";
    if(tokens.length>=2){
      firstMatch=aliases.includes(compact(tokens[0]));
      lastMatch=aliases.includes(compact(tokens[tokens.length-1]));
      if(firstMatch!==lastMatch){
        surnameRaw=firstMatch?tokens[0]:tokens[tokens.length-1];
        givenRaw=compact((firstMatch?tokens.slice(1):tokens.slice(0,-1)).join(""));
      }
    }else{
      const whole=compact(raw);
      const prefix=aliases.find(alias=>whole.startsWith(alias)&&whole.length>alias.length);
      const suffix=aliases.find(alias=>whole.endsWith(alias)&&whole.length>alias.length);
      firstMatch=!!prefix;lastMatch=!!suffix;
      if(firstMatch!==lastMatch){
        const alias=firstMatch?prefix:suffix;
        surnameRaw=firstMatch?raw.slice(0,alias.length):raw.slice(-alias.length);
        givenRaw=firstMatch?whole.slice(alias.length):whole.slice(0,-alias.length);
      }
    }
    if(firstMatch===lastMatch && tokens.length>=2 && !firstMatch && !lastMatch){
      // 已有采集分词但姓氏罗马化未收录：继承来源顺序，不猜测或替换拼写。
      surnameRaw=tokens[0];
      givenRaw=compact(tokens.slice(1).join(""));
      firstMatch=true;
      lastMatch=false;
    }
    if(firstMatch===lastMatch) return { suggested:raw, surnamePinyin, alignment:"pending", spacing:/\s/.test(raw)?"ok":"missing", review:"pending", note:"无法可靠识别港澳台采集拼音中的姓氏位置，需人工核验" };
    let givenCanonical = "";
    const forward = matchCharacterSequence(givenRaw, chars.slice(1));
    if (forward) givenCanonical = formatGiven(forward);
    else {
      const reverse = matchCharacterSequence(givenRaw, [...chars.slice(1)].reverse());
      if (reverse) givenCanonical = formatGiven([...reverse].reverse());
      else givenCanonical = title(givenRaw);
    }
    const suggested = title(surnameRaw)+" "+givenCanonical;
    const changed = suggested !== raw;
    return { suggested, surnamePinyin:compact(surnameRaw), alignment:changed?"corrected":"ok", spacing:"ok", review:changed?"auto_corrected":"normal", note:changed?"保留港澳台采集拼写体系，已规范姓在前、名在后及大小写/空格":"港澳台采集拼音顺序与格式符合规范" };
  }
  if (hkTw && !raw) return { suggested:canonical, surnamePinyin, alignment:"corrected", spacing:"corrected", review:"auto_corrected", note:"港澳台未采集拼音，按汉字生成汉语拼音" };
  if (chars.length >= 4) {
    const rawCompact = compact(raw);
    const expected = generated.join("");
    if (raw && rawCompact === expected) return { suggested:raw, surnamePinyin, alignment:"ok", spacing:/\s/.test(raw)?"ok":"missing", review:"normal", note:"四字及以上姓名与汉字转写能够对应，保留采集格式" };
    return { suggested:raw || canonical, surnamePinyin, alignment:"pending", spacing:/\s/.test(raw)?"ok":"missing", review:"pending", note:raw?"四字及以上姓名与汉字转写无法对应，需人工核验":"四字及以上姓名缺少采集拼音，需人工核验" };
  }
  const changed = raw !== canonical;
  return { suggested:canonical, surnamePinyin, alignment:changed?"corrected":"ok", spacing:"ok", review:changed?"auto_corrected":"normal", note:!raw?"缺少采集拼音，已按汉字生成汉语拼音":changed?"大陆中国籍短姓名以汉字转写为准，已自动规范拼音":"拼音与汉字转写一致" };
}
