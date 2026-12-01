/**
 * 강의계획서 텍스트 → 일정(이벤트) 목록 → .ics 파일
 * 화면과 분리된 순수 함수 모음 (Node 로 테스트 가능)
 */

// ---------------------------------------------------------------- 일정 종류
const TYPES = {
  exam:    { label: "시험", pattern: /중간고사|기말고사|중간시험|기말시험|시험|퀴즈|quiz/i },
  present: { label: "발표", pattern: /발표/ },
  task:    { label: "과제", pattern: /과제|레포트|리포트|보고서|제출|마감/ },
  off:     { label: "휴강", pattern: /휴강|공휴일|휴일|연휴|개교기념일|추석|설날|개천절|한글날|성탄절|보강/ },
};
const TYPE_ORDER = ["exam", "present", "task", "off"];
const CLASS_LABEL = "수업";

const DAY_NAMES = ["일", "월", "화", "수", "목", "금", "토"];

// ---------------------------------------------------------------- 날짜 도우미
/** "2026-09-01" → 로컬 Date (시간 0시) */
function parseDate(str) {
  const [y, m, d] = str.split("-").map(Number);
  return new Date(y, m - 1, d);
}

/** Date → "2026-09-01" */
function fmtDate(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function addDays(date, n) {
  const r = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  r.setDate(r.getDate() + n);
  return r;
}

/** 그 주의 월요일 */
function mondayOf(date) {
  const day = date.getDay(); // 0=일
  const diff = day === 0 ? -6 : 1 - day;
  return addDays(date, diff);
}

/**
 * N주차 수업 날짜 = 개강 주 월요일 + (N-1)주 + 수업 요일
 * @param {string} semesterStart  개강일 "YYYY-MM-DD" (아무 요일이어도 그 주가 1주차)
 * @param {number} week           주차 (1부터)
 * @param {number} classDay       수업 요일 (1=월 ... 5=금)
 */
function weekToDate(semesterStart, week, classDay) {
  const mon = mondayOf(parseDate(semesterStart));
  const offset = classDay === 0 ? 6 : classDay - 1; // 일요일은 그 주 마지막
  return fmtDate(addDays(mon, (week - 1) * 7 + offset));
}

/**
 * 월·일 → "YYYY-MM-DD". 연도는 개강일 기준으로 정함 (개강이 9월인데 1월이 나오면 다음 해)
 */
function toFullDate(month, day, semesterStart) {
  const start = parseDate(semesterStart);
  let year = start.getFullYear();
  if (month < start.getMonth() + 1 - 6) year += 1;
  return fmtDate(new Date(year, month - 1, day));
}

const MD = String.raw`(1[0-2]|0?[1-9])\s*(?:\/|\.|월)\s*(3[01]|[12]\d|0?[1-9])\s*일?`;

/**
 * 문장 속 날짜 찾기: "10/15", "10.15", "10월 15일"
 */
function findExplicitDate(text, semesterStart) {
  const m = text.match(new RegExp(String.raw`(?<![\d.])` + MD + String.raw`(?![\d.])`));
  if (!m) return null;
  return toFullDate(Number(m[1]), Number(m[2]), semesterStart);
}

// ---------------------------------------------------------------- 파싱
/** PDF 에서 페이지마다 되풀이되는 머리글·바닥글 (학교 강의계획서 형식) */
const NOISE_PATTERNS = [
  /^강\s*의\s*계\s*획\s*서$/,                                // 페이지 제목
  /\d+\s*\/\s*\d+\s+\d{2}\/\d{2}\/\d{2}\s+\d{1,2}:\d{2}$/,  // "이름/IP 1/5 12/02/26 00:34" 출력 정보
  /^"?전문성과 인성의 산실,?"?$/,                            // 학교 표어
  /^"?최고의 직업교육선도대학"?$/,
];

/** 주차별 계획 표가 끝나고 시작되는 안내 칸 (여기부터는 마지막 주차에 붙이지 않음) */
const END_PATTERNS = /^(?:수업\s*지원\s*안내|수강\s*안내|기타\s*안내|유의\s*사항|참고\s*사항)/;

function isNoiseLine(line) {
  return NOISE_PATTERNS.some((re) => re.test(line));
}

/** 줄 맨 앞의 주차 표시 찾기: "1주차", "제3주", "3주", "3 | 내용", "3\t내용" */
function matchWeekHeader(line) {
  const m = line.match(/^\s*(?:제\s*)?(\d{1,2})\s*(?:주차|주)?\s*(?:[|:.)\]\t-]|\s)\s*(.*)$/);
  if (!m) return null;
  const week = Number(m[1]);
  if (week < 1 || week > 20) return null;
  // "10/15 ..." 처럼 날짜로 시작하는 줄은 주차가 아님
  if (/^\s*\d{1,2}\s*[/.월]\s*\d/.test(line)) return null;
  return { week, rest: m[2].trim() };
}

/** "주차" 글자가 꼭 있는 머리말만: "1 주차 [1주, 개강일(8/25)]", "제3주차 연산자" */
function matchStrictWeekHeader(line) {
  const m = line.match(/^\s*(?:제\s*)?(\d{1,2})\s*주차\s*[:.)\]-]?\s*(.*)$/);
  if (!m) return null;
  const week = Number(m[1]);
  if (week < 1 || week > 20) return null;
  if (/^(?:까지|마감|제출)/.test(m[2])) return null; // "12주차까지 제출" 은 머리말이 아님
  return { week, rest: m[2].trim() };
}

/** 문구 하나의 종류 */
function detectType(phrase) {
  for (const key of TYPE_ORDER) {
    if (TYPES[key].pattern.test(phrase)) return key;
  }
  return null;
}

/** 학교 강의계획서 표의 칸 이름 */
const FIELD_LABELS = [
  ["topic", /^학습\s*주제\s*[:：]?\s*/],
  ["goal", /^(?:학습\s*)?목표\s*및\s*내용\s*[:：]?\s*/],
  ["reading", /^미리\s*읽어\s*오기\s*[:：]?\s*/],
  ["tasks", /^과제\s*[,·/]\s*시험\s*[,·/]\s*기타\s*[:：]?\s*/],
];

/** 주차 안의 줄들을 칸(학습주제, 과제·시험·기타 …)별로 나눔. 칸 이름이 없으면 null */
function splitFields(lines) {
  const fields = {};
  let current = null;
  for (const line of lines) {
    const hit = FIELD_LABELS.find(([, re]) => re.test(line));
    if (hit) {
      current = hit[0];
      fields[current] = fields[current] || [];
      const rest = line.replace(hit[1], "").trim();
      if (rest) fields[current].push(rest);
    } else if (current) {
      fields[current].push(line);
    }
  }
  return fields.topic ? fields : null;
}

/**
 * 강의계획서 텍스트를 주차별 내용으로 묶는다.
 * - PDF 머리글·바닥글은 버림
 * - "N주차" 머리말이 2개 이상이면 그것만 주차로 봄 (본문의 "1. 담당 교수 소개" 같은 번호 목록을 주차로 착각하지 않게)
 * - 머리말 뒤 [ ... ] 는 학사일정 메모(note)로 따로 보관
 * @returns {Array<{week:number, text:string, note:string, fields:object|null}>}
 */
function splitWeeks(text) {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !isNoiseLine(l));
  const strict = lines.filter((l) => matchStrictWeekHeader(l)).length >= 2;

  const weeks = [];
  let current = null;
  for (const line of lines) {
    const head = strict ? matchStrictWeekHeader(line) : matchWeekHeader(line);
    if (END_PATTERNS.test(line)) {
      current = null; // 표 끝: 뒤의 안내문은 버림
    } else if (head) {
      let rest = head.rest;
      let note = "";
      const bracket = rest.match(/^\[([^\]]*)\]\s*(.*)$/);
      if (bracket) {
        note = bracket[1].trim();
        rest = bracket[2].trim();
      }
      current = { week: head.week, text: rest, note, lines: [] };
      weeks.push(current);
    } else if (current) {
      current.text += (current.text ? " / " : "") + line;
      current.lines.push(line);
    }
  }
  return weeks.map(({ week, text: body, note, lines: ls }) => ({ week, text: body, note, fields: splitFields(ls) }));
}

/** 주차 내용을 의미 단위 문구로 쪼갠다 */
function splitPhrases(text) {
  return text
    .split(/\s*(?:(?<!\d)\/|\/(?!\d)|,|·|;|\||\t|※|▶|-\s)\s*/) // "9/18" 같은 날짜의 / 는 자르지 않음
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

function shorten(s, n = 40) {
  return s.length > n ? s.slice(0, n - 1) + "…" : s;
}

// ---------------------------------------------------------------- 학사일정 메모 [ ... ]
/** "1주, 개강일(8/25), 수강신청 정정기간(8/28~8/31)" → 괄호 밖 쉼표로 나눔 */
function splitNote(note) {
  const out = [];
  let depth = 0;
  let cur = "";
  for (const ch of note) {
    if (ch === "(") depth++;
    if (ch === ")") depth = Math.max(0, depth - 1);
    if (ch === "," && depth === 0) {
      out.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out.filter((s) => s && !/^\d{1,2}\s*주$/.test(s)); // "1주" 같은 주차 번호는 버림
}

/**
 * 메모 한 조각 분석
 *   "중간고사(10/19~10/23)"     → { label:"중간고사", from, to }
 *   "한글날 보강(10/9->10/16)"  → { label:"한글날 보강", moveFrom, moveTo }
 *   "개강일(8/25)"              → { label:"개강일", date }
 */
function analyzeNote(segment, semesterStart) {
  const label = segment.replace(/\(.*\)/, "").trim();
  const full = (m, i) => toFullDate(Number(m[i]), Number(m[i + 1]), semesterStart);
  const D = String.raw`(1[0-2]|0?[1-9])\s*[/.]\s*(3[01]|[12]\d|0?[1-9])`;
  const move = segment.match(new RegExp(D + String.raw`\s*(?:-+>|→|⇒)\s*` + D));
  if (move) return { label, moveFrom: full(move, 1), moveTo: full(move, 3) };
  const range = segment.match(new RegExp(D + String.raw`\s*[~∼-]\s*` + D));
  if (range) return { label, from: full(range, 1), to: full(range, 3) };
  const one = segment.match(new RegExp(D));
  if (one) return { label, date: full(one, 1) };
  return { label };
}

/**
 * 주차 → 수업 날짜 계산기
 * 메모에 실제 날짜가 있으면(시험 기간, 개강일, 보강일) 그 주를 기준점으로 삼고,
 * 기준점이 없는 주는 가장 가까운 기준점에서 주 단위로 셈 (추석 연휴 등으로 주차가 밀려도 맞도록)
 */
function makeWeekDater(weeks, semesterStart, classDay) {
  const anchors = new Map();
  for (const { week, notes } of weeks) {
    const exam = notes.find((n) => n.from && /시험|고사/.test(n.label));
    const open = notes.find((n) => n.date && /개강/.test(n.label));
    const move = notes.find((n) => n.moveTo);
    const base = exam ? exam.from : open ? open.date : move ? move.moveTo : null;
    if (base && !anchors.has(week)) anchors.set(week, mondayOf(parseDate(base)));
  }
  if (!anchors.has(1)) anchors.set(1, mondayOf(parseDate(semesterStart)));

  const offset = classDay === 0 ? 6 : classDay - 1; // 일요일은 그 주 마지막
  return (week) => {
    let best = null;
    for (const [w, monday] of anchors) {
      const dist = Math.abs(w - week);
      if (!best || dist < best.dist || (dist === best.dist && w > best.w)) best = { w, monday, dist };
    }
    return fmtDate(addDays(best.monday, (week - best.w) * 7 + offset));
  };
}

/**
 * 강의계획서 → 일정 목록
 * 두 가지 형식을 읽음
 *  ① 한 줄 형식: "8주차 중간고사", "3주차 연산자 / 과제 1 제출(9/18까지)"
 *  ② 학교 강의계획서 PDF 형식: "8 주차 [8주, 중간고사(10/19~10/23)]" 아래에 학습주제·과제,시험,기타 칸
 * @param {string} text
 * @param {{course:string, semesterStart:string, classDay:number, includeClasses?:boolean}} opt
 * @returns {Array<{date:string, title:string, type:string, course:string, week:number}>}
 */
function parseSyllabus(text, opt) {
  const { course, semesterStart, classDay } = opt;
  const includeClasses = opt.includeClasses !== false;
  const events = [];

  const weeks = splitWeeks(text).map((w) => ({
    ...w,
    notes: splitNote(w.note).map((seg) => analyzeNote(seg, semesterStart)),
  }));
  const dateOfWeek = makeWeekDater(weeks, semesterStart, classDay);
  const moves = new Map(); // 휴일 → 보강일

  for (const { week, text: body, fields, notes } of weeks) {
    const classDate = dateOfWeek(week);
    const add = (type, title, date) => events.push({ date: date || classDate, title: shorten(title, 50), type, course, week });
    let weekIsOff = false;
    let topic = null;
    const memos = [];

    // 문구 하나 처리: 종류가 있으면 일정으로, 날짜는 ① 문구 속 날짜 → ② "N주차까지/마감" → ③ 이번 주 수업일
    const handle = (p, types) => {
      const type = detectType(p);
      if (!type || (types && !types.includes(type))) return false;
      let date = findExplicitDate(p, semesterStart);
      if (!date) {
        const due = p.match(/(\d{1,2})\s*주차?\s*(?:까지|마감|제출)/);
        if (due) date = dateOfWeek(Number(due[1]));
      }
      if (!date) date = classDate;
      if (type === "off" && date === classDate) weekIsOff = true; // 그 주 수업일이 휴강일 때만
      add(type, p, date);
      return true;
    };

    if (fields) {
      // ② 학교 형식: 학습주제 + 과제,시험,기타 칸만 봄 (목표및 내용의 "이론시험" 같은 설명은 일정 아님)
      const t = fields.topic.join(" ");
      if (!handle(t, ["exam", "present", "off"])) topic = t; // "보고서 작성법" 같은 주제는 수업으로
      for (const p of (fields.tasks || []).flatMap((line) => splitPhrases(line))) {
        if (!handle(p)) memos.push(p); // "강당(체육관 실습)" 같은 메모는 수업 일정 제목에 붙임
      }
    } else {
      // ① 한 줄 형식
      for (const p of splitPhrases(body)) {
        if (!handle(p) && !topic) topic = p;
      }
    }

    // 학사일정 메모: 시험 기간·휴일·보강
    const hasExam = events.some((e) => e.week === week && e.type === "exam");
    for (const n of notes) {
      if (n.moveFrom) {
        moves.set(n.moveFrom, n.moveTo);
      } else if (/시험|고사/.test(n.label) && !hasExam) {
        const inRange = n.from && classDate >= n.from && classDate <= n.to;
        add("exam", n.label, n.date || (n.from && !inRange ? n.from : classDate));
      } else if (TYPES.off.pattern.test(n.label) && !/보강/.test(n.label)) {
        const hit = n.date ? n.date === classDate : n.from ? classDate >= n.from && classDate <= n.to : false;
        if (hit) {
          weekIsOff = true;
          add("off", n.label);
        }
      }
    }

    // 수업 주제가 따로 있을 때만 '수업' 일정 추가 (시험만 있는 주, 휴강 주는 제외)
    if (includeClasses && !weekIsOff && topic) {
      add("class", `${week}주차 ${topic}` + (memos.length ? ` · ${memos.join(" · ")}` : ""));
    }
  }

  // 휴일에 걸린 수업은 보강일로 옮김
  for (const e of events) {
    if (e.type !== "off" && moves.has(e.date)) {
      e.date = moves.get(e.date);
      e.title = shorten(`${e.title} (보강)`, 50);
    }
  }

  return dedupe(events).sort(compareEvents);
}

// ---------------------------------------------------------------- 과목 정보 자동 찾기
/**
 * 학교 강의계획서에서 과목명·수업 요일·개강일 찾기 (없는 값은 빠짐)
 * @returns {{course?:string, classDay?:number, semesterStart?:string}}
 */
function extractCourseInfo(text) {
  const info = {};
  const name = text.match(/과\s*목\s*명\s*[:：]?\s*([^\n]+)/);
  if (name) {
    const course = name[1].replace(/\(\s*[\w-]+\s*\)\s*$/, "").trim(); // 끝의 과목코드 "(2016222-01)" 빼기
    if (course) info.course = course;
  }
  const day = text.match(/강의\s*시간\s*[:：]?\s*([월화수목금토일])\s*[:：(]/);
  if (day) info.classDay = DAY_NAMES.indexOf(day[1]);
  const year = text.match(/(20\d{2})\s*학년도/);
  const open = text.match(/개강일?\s*[(:：]?\s*(1[0-2]|0?[1-9])\s*[/.월]\s*(3[01]|[12]\d|0?[1-9])/);
  if (year && open) info.semesterStart = fmtDate(new Date(Number(year[1]), Number(open[1]) - 1, Number(open[2])));
  return info;
}

function dedupe(events) {
  const seen = new Set();
  return events.filter((e) => {
    const key = `${e.date}|${e.course}|${e.title}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function compareEvents(a, b) {
  if (a.date !== b.date) return a.date < b.date ? -1 : 1;
  return a.course.localeCompare(b.course);
}

function typeLabel(type) {
  return type === "class" ? CLASS_LABEL : TYPES[type].label;
}

// ---------------------------------------------------------------- .ics 내보내기
function icsEscape(s) {
  return String(s).replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
}

/** 한 줄이 75바이트를 넘으면 접기 (iCalendar 규칙) */
function foldLine(line) {
  const out = [];
  let cur = "";
  let bytes = 0;
  for (const ch of line) {
    const b = new TextEncoder().encode(ch).length;
    if (bytes + b > (out.length ? 74 : 75)) {
      out.push(cur);
      cur = "";
      bytes = 0;
    }
    cur += ch;
    bytes += b;
  }
  out.push(cur);
  return out.join("\r\n ");
}

/** 알림을 넣을 일정 종류 (수업·휴강은 알림 없음) */
const ALARM_TYPES = ["exam", "present", "task"];

/**
 * 알림 시각 → iCalendar TRIGGER 값
 * 하루 종일 일정은 그날 0시가 기준이라, "N일 전 오전 9시"로 맞춘다.
 *   0일 전 → PT9H (당일 9시), 1일 전 → -PT15H (전날 9시), 3일 전 → -PT63H
 * @param {number} daysBefore 0 이상 정수
 */
function alarmTrigger(daysBefore) {
  const hours = daysBefore * 24 - 9;
  return hours <= 0 ? `PT${-hours}H` : `-PT${hours}H`;
}

/**
 * 일정 목록 → .ics 문자열 (하루 종일 일정)
 * @param {Array} events
 * @param {{calName?:string, now?:Date, alarmDays?:number|null}} opt
 *   alarmDays: 시험·과제·발표에 며칠 전 오전 9시 알림을 넣을지 (없으면 알림 없음)
 */
function toICS(events, opt = {}) {
  const calName = opt.calName || "DMU 학기 일정";
  const now = opt.now || new Date();
  const stamp = now.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//DMU-OSS//Syllabus Calendar//KO",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${icsEscape(calName)}`,
    "X-WR-TIMEZONE:Asia/Seoul",
  ];
  const alarmDays = Number.isInteger(opt.alarmDays) && opt.alarmDays >= 0 ? opt.alarmDays : null;
  events.forEach((e, i) => {
    const start = e.date.replace(/-/g, "");
    const end = fmtDate(addDays(parseDate(e.date), 1)).replace(/-/g, "");
    lines.push(
      "BEGIN:VEVENT",
      `UID:${start}-${i}-${hash(e.course + e.title)}@dmu-oss`,
      `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${start}`,
      `DTEND;VALUE=DATE:${end}`,
      `SUMMARY:${icsEscape(`[${e.course}] ${typeLabel(e.type)}: ${e.title}`)}`,
      `CATEGORIES:${icsEscape(typeLabel(e.type))}`,
      `DESCRIPTION:${icsEscape(`${e.week}주차 · ${e.course}`)}`
    );
    if (alarmDays !== null && ALARM_TYPES.includes(e.type)) {
      lines.push(
        "BEGIN:VALARM",
        "ACTION:DISPLAY",
        `DESCRIPTION:${icsEscape(`[${e.course}] ${typeLabel(e.type)}: ${e.title}`)}`,
        `TRIGGER:${alarmTrigger(alarmDays)}`,
        "END:VALARM"
      );
    }
    lines.push("END:VEVENT");
  });
  lines.push("END:VCALENDAR");
  return lines.map(foldLine).join("\r\n") + "\r\n";
}

/** 일정 목록 → CSV 문자열 (엑셀용 BOM 포함) */
function toCSV(events) {
  const q = (s) => `"${String(s).replace(/"/g, '""')}"`;
  const rows = [["날짜", "요일", "과목", "종류", "주차", "내용"].map(q).join(",")];
  for (const e of events) {
    const day = DAY_NAMES[parseDate(e.date).getDay()];
    rows.push([e.date, day, e.course, typeLabel(e.type), e.week, e.title].map(q).join(","));
  }
  return "\uFEFF" + rows.join("\r\n");
}

function hash(s) {
  let h = 0;
  for (const ch of s) h = (h * 31 + ch.codePointAt(0)) >>> 0;
  return h.toString(36);
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    TYPES, DAY_NAMES, parseDate, fmtDate, addDays, mondayOf, weekToDate, findExplicitDate,
    matchWeekHeader, matchStrictWeekHeader, detectType, splitWeeks, splitPhrases, parseSyllabus, typeLabel,
    isNoiseLine, splitNote, analyzeNote, extractCourseInfo,
    toICS, toCSV, foldLine, alarmTrigger,
  };
}
