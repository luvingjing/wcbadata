const SHANGHAI_TZ = "Asia/Shanghai";
const dateKeys = ["matchDate","gameDate","startDate","scheduleDate","match_date","game_date","match_start_date","game_start_date","date","dateStr","matchDateStr","gameDateStr","matchDateTime","gameDateTime","startDateTime","matchStartDateTime","matchStartTime","gameStartTime","startAt","beginAt","dateTime","datetime","match_datetime","game_datetime"];
const timeKeys = ["matchTime","gameTime","startTime","beginTime","scheduleTime","time","timeStr","matchTimeStr","gameTimeStr","startTimeStr","start_time","begin_time","match_start_time","game_start_time"];

function shanghaiYmd(timestamp) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: SHANGHAI_TZ, year:"numeric", month:"2-digit", day:"2-digit"
  }).formatToParts(new Date(timestamp));
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return { year:Number(values.year), month:Number(values.month), day:Number(values.day) };
}
function dayNumber(parts) {
  return Math.floor(Date.UTC(parts.year, parts.month - 1, parts.day) / 86400000);
}
export function beijingDayDelta(value, now = Date.now()) {
  if (value === undefined || value === null || value === "") return null;
  const text = String(value).trim();
  let target;
  const dateMatch = text.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?(.*))?$/);
  if (!dateMatch) return null;
  const [, y, m, d, hh, mm, ss, suffix] = dateMatch;
  if (hh !== undefined && /(?:Z|[+-]\d{2}:?\d{2})$/i.test(suffix || "")) {
    const timestamp = Date.parse(text.replace(/\//g, "-"));
    if (!Number.isFinite(timestamp)) return null;
    target = shanghaiYmd(timestamp);
  } else {
    // Date-only and timezone-less official schedule strings are Beijing wall time.
    target = { year:Number(y), month:Number(m), day:Number(d) };
  }
  const today = shanghaiYmd(now);
  return dayNumber(target) - dayNumber(today);
}
export function wcbaGameDate(game) {
  if (!game || typeof game !== "object") return null;
  for (const key of dateKeys) {
    const value = game[key];
    if (value !== undefined && value !== null && String(value).trim()) {
      const date = String(value).trim();
      if (/^\d{4}[-/]\d{1,2}[-/]\d{1,2}$/.test(date) ||
          /^\d{4}[-/]\d{1,2}[-/]\d{1,2}[ T]\d{1,2}:\d{2}/.test(date)) return date;
    }
  }
  const fallback = game._scheduleDate;
  if (fallback !== undefined && fallback !== null && String(fallback).trim()) {
    const date = String(fallback).trim();
    const time = timeKeys.map(key => game[key]).find(value => value !== undefined && value !== null && String(value).trim());
    if (/^\d{4}[-/]\d{1,2}[-/]\d{1,2}$/.test(date) && time && /^\d{1,2}:\d{2}(?::\d{2})?$/.test(String(time).trim())) return date + " " + String(time).trim();
    return date;
  }
  return null;
}
export function wcbaGameDayDelta(game, now = Date.now()) {
  return beijingDayDelta(wcbaGameDate(game), now);
}
export function wcbaHasRecentOrUndatedGame(games, now = Date.now()) {
  let hasUndated = false;
  for (const game of games || []) {
    const delta = wcbaGameDayDelta(game, now);
    if (delta === null) hasUndated = true;
    else if (delta >= 0 && delta <= 3) return true;
  }
  return hasUndated;
}
