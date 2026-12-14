// The Overview's Month-wise Scorecard keeps the months built once from the chapter TLR PDFs
// and adds every later month by itself, from the monthly TLR upload (members, TLR score)
// and the weekly entries (joined / dropped). Made-up chapters and numbers.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import * as fake from "../helpers/fake-firestore.mjs";
import { seedRegion, users } from "../helpers/region.mjs";
import { loadPage } from "../helpers/page.mjs";
import { invalidateSnapshotCache, publishCacheStamps } from "../../src/services/firestore.js";

beforeEach(async () => {
  await seedRegion();
  fake.seed("meta", "monthlyMembers", {
    months: ["2026-07", "2026-08"],
    perChapter: [{ chapter: "Alpha", sizes: { "2026-07": 28, "2026-08": 30 }, moves: { "2026-08": { j: 3, d: 1 } }, scores: { "2026-08": { avg: 55, g: 5, a: 10, r: 15 } } }],
    region: [], scorecard: { month: "2026-08", rows: [] }
  });
  const week = (date, start, ind, drop) => fake.seed("weeklyData", `Alpha_${date}`, { chapter: "Alpha", date, membersStart: start, inductions: ind, drops: drop, membersClose: start + ind - drop });
  week("2026-09-01", 30, 1, 0);
  week("2026-09-08", 31, 1, 0);
  week("2026-10-06", 32, 2, 1);
  // Beta has a TLR for October but no weekly entries (like a region without weekly data).
  fake.seed("meta", "tlrHistory", { rows: [{ name: "Alpha", monthIso: "2026-10", chapterSize: "33", score: "72" }, { name: "Beta", monthIso: "2026-10", chapterSize: "25", score: "45" }] });
  invalidateSnapshotCache(); await publishCacheStamps();
});

const card = (html, name) => (html.split('<div class="ch-card').find(c => c.includes('ch-name">' + name + '<')) || "");

test("months after the stored ones appear by themselves, from the weekly entries and the TLR upload", async () => {
  const page = loadPage(); await page.signIn(users.ed); await page.loadData();
  const months = await page.run(`return monthScorecardData(visibleChapters()).months;`);
  assert.deepEqual(months.slice(0, 4), ["2026-07", "2026-08", "2026-09", "2026-10"]);

  const oct = await page.run(`S.ovMonth='2026-10';return renderMonthScorecard(visibleChapters());`);
  assert.match(oct, /from the monthly TLR upload and the weekly entries - a month appears on the 1st of the next month/);
  const a = card(oct, "Alpha");
  assert.match(a, /<div class="csv">33<\/div><div class="csl">Members/, "members from the October TLR");
  assert.match(a, /\+2<\/div><div class="csl">Joined/);
  assert.match(a, /-1<\/div><div class="csl">Dropped/);
  assert.match(a, />\+1<\/div><div class="csl">Net/, "33 against September's 32");
  assert.match(a, /TLR score<\/span><span>72\.0\/100/);
  assert.doesNotMatch(oct, /ov-sl">Green</, "no member traffic lights for a worked-out month");
  const b = card(oct, "Beta");
  assert.match(b, /<div class="csv">25<\/div><div class="csl">Members/);
  assert.match(b, />-<\/div><div class="csl">Joined/, "no weekly entries: unknown, not +0");
  assert.match(b, /TLR score<\/span><span>45\.0\/100/);
  assert.ok(!(await page.run(`return monthScorecardData(visibleChapters().filter(c=>c.name==='Gamma'));`)), "Gamma alone: no month has data, so no scorecard");

  const sep = card(await page.run(`S.ovMonth='2026-09';return renderMonthScorecard(visibleChapters());`), "Alpha");
  assert.match(sep, /<div class="csv">32<\/div><div class="csl">Members/, "no TLR: the month's last weekly entry");
  assert.match(sep, />\+2<\/div><div class="csl">Net/, "against August's stored 30");

  // The month in progress is not shown: it appears on the 1st of the next month.
  assert.ok(!months.includes(await page.run(`return todayISO().slice(0,7);`)), "not the current month");

  const aug = await page.run(`S.ovMonth='2026-08';return renderMonthScorecard(visibleChapters());`);
  assert.match(aug, /from the chapter TLR reports/);
  assert.match(card(aug, "Alpha"), /<div class="csv">30<\/div><div class="csl">Members/, "the stored month stays as it was");
  assert.match(aug, /ov-sl">Green</);
});

test("a month appears once it has ended: December on 1 January", async () => {
  const page = loadPage();
  const ready = (m, d) => page.run(`return monthScorecardReady('${m}','${d}');`);
  assert.equal(await ready("2026-12", "2026-12-31"), false, "not while December is on");
  assert.equal(await ready("2026-12", "2027-01-01"), true, "on 1 January");
  assert.equal(await ready("2026-11", "2026-12-01"), true);
  assert.equal(await ready("2026-11", "2026-11-30"), false);
});
