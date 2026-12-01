// 실행: node test/schedule.test.js
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const S = require("../src/schedule.js");

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log("  ✓", name);
}

// 2026-09-01(화) 개강 → 1주차 월요일은 2026-08-31
test("주차 → 날짜 변환", () => {
  assert.strictEqual(S.weekToDate("2026-09-01", 1, 1), "2026-08-31"); // 1주차 월
  assert.strictEqual(S.weekToDate("2026-09-01", 1, 3), "2026-09-02"); // 1주차 수
  assert.strictEqual(S.weekToDate("2026-09-01", 8, 3), "2026-10-21"); // 8주차 수
  assert.strictEqual(S.weekToDate("2026-09-06", 1, 1), "2026-08-31"); // 일요일 개강도 같은 주
});

test("문장 속 날짜 찾기", () => {
  assert.strictEqual(S.findExplicitDate("10.9 한글날 휴강", "2026-09-01"), "2026-10-09");
  assert.strictEqual(S.findExplicitDate("11/20 보고서 제출", "2026-09-01"), "2026-11-20");
  assert.strictEqual(S.findExplicitDate("12월 3일 발표", "2026-09-01"), "2026-12-03");
  assert.strictEqual(S.findExplicitDate("1월 5일 성적 확인", "2026-09-01"), "2027-01-05"); // 다음 해
  assert.strictEqual(S.findExplicitDate("JDK 21 설치", "2026-09-01"), null);
});

test("주차 머리말 인식", () => {
  assert.deepStrictEqual(S.matchWeekHeader("1주차\t오리엔테이션"), { week: 1, rest: "오리엔테이션" });
  assert.deepStrictEqual(S.matchWeekHeader("제3주: 연산자"), { week: 3, rest: "연산자" });
  assert.deepStrictEqual(S.matchWeekHeader("12 | 라이브러리"), { week: 12, rest: "라이브러리" });
  assert.strictEqual(S.matchWeekHeader("10/15 중간고사"), null);
  assert.strictEqual(S.matchWeekHeader("교재: 이것이 자바다"), null);
});

test("일정 종류 판별", () => {
  assert.strictEqual(S.detectType("중간고사"), "exam");
  assert.strictEqual(S.detectType("퀴즈"), "exam");
  assert.strictEqual(S.detectType("기말 프로젝트 발표"), "present");
  assert.strictEqual(S.detectType("실습과제 1 제출"), "task");
  assert.strictEqual(S.detectType("한글날 휴강"), "off");
  assert.strictEqual(S.detectType("상속"), null);
});

const sample = fs.readFileSync(path.join(__dirname, "../samples/java_syllabus.txt"), "utf8");
const opt = { course: "자바프로그래밍", semesterStart: "2026-09-01", classDay: 3 };

test("샘플 강의계획서 전체 파싱", () => {
  const ev = S.parseSyllabus(sample, opt);
  const key = ev.filter((e) => e.type !== "class");
  const find = (t) => key.find((e) => e.title.includes(t));

  assert.strictEqual(find("중간고사").date, "2026-10-21");          // 8주차 수
  assert.strictEqual(find("기말고사").date, "2026-12-16");          // 16주차 수
  assert.strictEqual(find("실습과제 1").type, "task");
  assert.strictEqual(find("실습과제 1").date, "2026-09-18");        // 문장 속 날짜 우선
  assert.strictEqual(find("휴강").date, "2026-11-04");              // 10주차 수
  assert.strictEqual(find("보고서").date, "2026-12-09");            // "15주차까지" → 15주차 수
  assert.strictEqual(find("퀴즈").type, "exam");
  assert.strictEqual(key.filter((e) => e.type === "present").length, 2);

  const classes = ev.filter((e) => e.type === "class");
  // 16주 중 휴강(10) · 시험만 있는 주(8, 16) · 발표만 있는 주(15) 제외 → 12개
  assert.strictEqual(classes.length, 12);
  assert.ok(!classes.some((e) => [8, 10, 15, 16].includes(e.week)));
});

test("수업 일정 빼기 옵션", () => {
  const ev = S.parseSyllabus(sample, { ...opt, includeClasses: false });
  assert.ok(ev.every((e) => e.type !== "class"));
});

test(".ics 형식", () => {
  const ev = S.parseSyllabus(sample, { ...opt, includeClasses: false });
  const ics = S.toICS(ev, { now: new Date(Date.UTC(2026, 10, 26)) });
  assert.ok(ics.startsWith("BEGIN:VCALENDAR\r\n"));
  assert.ok(ics.trimEnd().endsWith("END:VCALENDAR"));
  assert.strictEqual((ics.match(/BEGIN:VEVENT/g) || []).length, ev.length);
  assert.ok(ics.includes("DTSTART;VALUE=DATE:20261021"));
  for (const line of ics.split("\r\n")) {
    assert.ok(Buffer.byteLength(line, "utf8") <= 75, "75바이트 초과: " + line);
  }
});

test(".ics 알림 시각 계산", () => {
  assert.strictEqual(S.alarmTrigger(0), "PT9H");    // 당일 9시
  assert.strictEqual(S.alarmTrigger(1), "-PT15H");  // 전날 9시
  assert.strictEqual(S.alarmTrigger(3), "-PT63H");  // 3일 전 9시
  assert.strictEqual(S.alarmTrigger(7), "-PT159H"); // 일주일 전 9시
});

test(".ics 알림은 시험·과제·발표에만", () => {
  const ev = S.parseSyllabus(sample, opt); // 수업 일정 포함
  const ics = S.toICS(ev, { alarmDays: 1, now: new Date(Date.UTC(2026, 10, 26)) });
  const important = ev.filter((e) => ["exam", "task", "present"].includes(e.type)).length;
  assert.strictEqual((ics.match(/BEGIN:VALARM/g) || []).length, important);
  assert.strictEqual((ics.match(/END:VALARM/g) || []).length, important);
  assert.ok(ics.includes("TRIGGER:-PT15H"));
  // 알림 설명(DESCRIPTION)이 길어도 한 줄 75바이트 규칙을 지켜야 함
  for (const line of ics.split("\r\n")) {
    assert.ok(Buffer.byteLength(line, "utf8") <= 75, "75바이트 초과: " + line);
  }
  // 알림 블록은 항상 일정(VEVENT) 안에 있어야 함
  for (const block of ics.split("BEGIN:VEVENT").slice(1)) {
    const body = block.split("END:VEVENT")[0];
    assert.strictEqual(body.includes("BEGIN:VALARM"), body.includes("END:VALARM"));
  }
});

test(".ics 알림 옵션 없으면 알림 없음", () => {
  const ev = S.parseSyllabus(sample, opt);
  assert.ok(!S.toICS(ev).includes("VALARM"));
  assert.ok(!S.toICS(ev, { alarmDays: null }).includes("VALARM"));
  assert.ok(!S.toICS(ev, { alarmDays: -1 }).includes("VALARM"));
});

test("날짜 표현 더 보기", () => {
  assert.strictEqual(S.findExplicitDate("실습과제 1 제출(9/18까지)", "2026-09-01"), "2026-09-18");
  assert.strictEqual(S.findExplicitDate("11월 20일까지 제출", "2026-09-01"), "2026-11-20");
  assert.strictEqual(S.findExplicitDate("09.07 개강", "2026-09-01"), "2026-09-07");
  assert.strictEqual(S.findExplicitDate("3.14 원주율 실습", "2027-03-02"), "2027-03-14");
  assert.strictEqual(S.findExplicitDate("버전 1.2.3 설치", "2026-09-01"), null); // 버전 번호는 날짜 아님
});

// ---------------------------------------------------------------- 학교 강의계획서 PDF 형식
const dmu = fs.readFileSync(path.join(__dirname, "../samples/dmu_recreation_syllabus.txt"), "utf8");

test("PDF 머리글·바닥글 걸러내기", () => {
  assert.ok(S.isNoiseLine("강 의 계 획 서"));
  assert.ok(S.isNoiseLine("홍길동/000.000.000.000 2/5 12/02/26 00:34"));
  assert.ok(S.isNoiseLine('"전문성과 인성의 산실,'));
  assert.ok(S.isNoiseLine('최고의 직업교육선도대학"'));
  assert.ok(!S.isNoiseLine("과제,시험,기타 자기소개"));
});

test("'N 주차' 머리말이 있으면 번호 목록은 주차가 아님", () => {
  const weeks = S.splitWeeks("1 주차 [1주]\n학습주제 오리엔테이션\n목표및 내용\n1. 담당 교수 소개\n2. 평가 방법 안내\n2 주차 [2주]\n학습주제 여가의 이해");
  assert.deepStrictEqual(weeks.map((w) => w.week), [1, 2]);
  assert.strictEqual(weeks[0].note, "1주");
  assert.deepStrictEqual(weeks[0].fields.topic, ["오리엔테이션"]);
  assert.strictEqual(S.matchStrictWeekHeader("12주차까지 보고서 제출"), null);
});

test("학사일정 메모 읽기", () => {
  assert.deepStrictEqual(S.splitNote("5주, 추석연휴 보강(9/24->10/1), 추석 보강(9/25->10/7)"), [
    "추석연휴 보강(9/24->10/1)",
    "추석 보강(9/25->10/7)",
  ]);
  const st = "2026-08-25";
  assert.deepStrictEqual(S.analyzeNote("중간고사(10/19~10/23)", st), { label: "중간고사", from: "2026-10-19", to: "2026-10-23" });
  assert.deepStrictEqual(S.analyzeNote("한글날 보강(10/9->10/16)", st), { label: "한글날 보강", moveFrom: "2026-10-09", moveTo: "2026-10-16" });
  assert.deepStrictEqual(S.analyzeNote("개강일(8/25)", st), { label: "개강일", date: "2026-08-25" });
});

test("과목명·요일·개강일 자동 찾기", () => {
  assert.deepStrictEqual(S.extractCourseInfo(dmu), {
    course: "레크리에이션과여가생활",
    classDay: 2, // 화요일
    semesterStart: "2026-08-25",
  });
  assert.deepStrictEqual(S.extractCourseInfo("1주차 오리엔테이션"), {});
});

test("학교 강의계획서 PDF 전체 파싱", () => {
  const info = S.extractCourseInfo(dmu);
  const ev = S.parseSyllabus(dmu, { ...info, course: info.course });
  const of = (type) => ev.filter((e) => e.type === type);

  // 시험은 메모의 시험 기간 안 수업일(화)로
  assert.deepStrictEqual(of("exam").map((e) => [e.date, e.title]), [
    ["2026-10-20", "중간고사"],
    ["2026-12-08", "기말고사"],
  ]);
  // 9~14주차 '조별 프로그램 발표 및 운영'
  assert.strictEqual(of("present").length, 6);
  assert.strictEqual(of("present")[0].date, "2026-10-27");
  // 수업: 시험 주(8, 15) 빼고 13번, 과제 칸 메모는 제목에 붙음
  const classes = of("class");
  assert.strictEqual(classes.length, 13);
  assert.ok(classes.find((e) => e.week === 2).title.includes("자기소개"));
  assert.ok(classes.find((e) => e.week === 6).title.includes("강당(체육관 실습)"));
  // 페이지가 바뀌어도 이어짐, 마지막 안내문·목표 칸 설명은 일정이 아님
  assert.ok(classes.find((e) => e.week === 10).title.includes("강당"));
  assert.ok(!ev.some((e) => /장애학생|시험지|이론시험|여가계획작성/.test(e.title)));
  // 모든 일정이 화요일
  assert.ok(ev.every((e) => S.parseDate(e.date).getDay() === 2));
});

test("휴일 수업은 보강일로, 메모의 휴일은 휴강으로", () => {
  // 월요일 수업이면 6주차(10/5 개천절 대체휴일) 수업이 10/6 으로 옮겨짐
  const info = S.extractCourseInfo(dmu);
  const mon = S.parseSyllabus(dmu, { ...info, classDay: 1 });
  const w6 = mon.find((e) => e.week === 6 && e.type === "class");
  assert.strictEqual(w6.date, "2026-10-06");
  assert.ok(w6.title.endsWith("(보강)"));

  const text = "1주차 [1주, 개강일(9/1)]\n학습주제 오리엔테이션\n10주차 [10주, 개교기념일(11/4)]\n학습주제 인터페이스";
  const ev = S.parseSyllabus(text, { course: "자바", semesterStart: "2026-09-01", classDay: 3 });
  assert.ok(ev.some((e) => e.type === "off" && e.date === "2026-11-04"));
  assert.ok(!ev.some((e) => e.type === "class" && e.week === 10));
});

test("CSV 형식", () => {
  const csv = S.toCSV([{ date: "2026-10-21", title: "중간고사", type: "exam", course: "자바", week: 8 }]);
  assert.ok(csv.includes('"2026-10-21","수","자바","시험","8","중간고사"'));
});

console.log(`\n모든 테스트 통과 ✅ (${passed}개)`);
