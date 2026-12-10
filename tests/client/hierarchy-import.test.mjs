// Settings > Import hierarchy on the page: reading a sheet by its headers, splitting rows
// by region, the preview, and the import. Made-up chapters and people.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import * as fake from "../helpers/fake-firestore.mjs";
import { seedRegion, users } from "../helpers/region.mjs";
import { loadPage } from "../helpers/page.mjs";
import { invalidateSnapshotCache, publishCacheStamps } from "../../src/services/firestore.js";

const NG = "north-gujarat";
beforeEach(async () => {
  await seedRegion();
  fake.seed("chapters", "Kappa", { name: "Kappa", day: "Tuesday", order: 10, area: NG });
  invalidateSnapshotCache(); await publishCacheStamps();
});
const as = async user => { const page = loadPage(); await page.signIn(user); await page.loadData(); await page.run(`S.tab='settings';renderSettings();`); return page; };
const sheet = [
  ["Support Team Details"],
  ["Region", "Team", "Chapter Name", "SRDC", "DC", "Meeting Day", "Target", "DC Phone"],
  ["Ahmedabad", "Team East", "Alpha", "Bina Senior", "Dev Alpha", "Tuesday", "40", ""],
  ["Ahmedabad", "", "Delta", "Sameer Senior", "Neel New", "Friday", "25", "9000000099"],
  ["North Gujarat", "", "Kappa", "", "", "Tuesday", "", ""],
  ["Bharuch Ankleshwar", "", "Zeta", "Someone", "", "Monday", "", ""],
  ["", "", "", "", "", "", "", ""]
];

test("the sheet is read by its headers; each row goes to its region and unknown regions are left out", async () => {
  const page = await as(users.ed);
  const r = await page.run(`return hierarchyRowsFromTable(${JSON.stringify(sheet)},'ahmedabad');`);
  assert.deepEqual(Object.keys(r.byArea), ["ahmedabad", NG]);
  assert.deepEqual(r.byArea.ahmedabad.map(x => [x.chapter, x.srdc, x.dc, x.day, x.target, x.dcPhone]),
    [["Alpha", "Bina Senior", "Dev Alpha", "Tuesday", "40", ""], ["Delta", "Sameer Senior", "Neel New", "Friday", "25", "9000000099"]]);
  assert.deepEqual(r.leftOut, { "Bharuch Ankleshwar": 1 });
  const ad = await as(users.ad);
  const mine = await ad.run(`return hierarchyRowsFromTable(${JSON.stringify(sheet)},'ahmedabad');`);
  assert.deepEqual(Object.keys(mine.byArea), ["ahmedabad"], "an Area Director imports only their region");
  assert.deepEqual(mine.leftOut, { "North Gujarat": 1, "Bharuch Ankleshwar": 1 });
  assert.match(await ad.run(`return JSON.stringify(hierarchyRowsFromTable([["Name","Day"],["x","Monday"]],'ahmedabad'));`), /No header row/);
});

test("preview, then Import with a starting PIN for the new accounts", async () => {
  const page = await as(users.ad);
  await page.run(`await hierarchyPreview(${JSON.stringify(sheet)},'team.xlsx');`);
  const html = page.el("hiPreview").innerHTML;
  assert.match(html, /1 new chapter<\/span><span>1 to update<\/span><span>1 new account<\/span>/);
  assert.match(html, /Left out - not your region: North Gujarat \(1 row\), Bharuch Ankleshwar \(1 row\)/);
  assert.match(html, /Neel New \(Chapter Director \(CD\/DC\)\)/);
  assert.match(html, /id="hiPin"/);
  assert.equal(fake.read("chapters", "Delta"), undefined, "nothing saved yet");
  page.el("hiPin").value = "111111";
  await page.run(`await runHierarchyImport();`);
  assert.equal(fake.read("chapters", "Delta"), undefined, "an easy PIN is refused first");
  page.el("hiPin").value = "482915";
  await page.run(`await runHierarchyImport();`);
  assert.match(page.log.confirms.at(-1), /This creates 1 chapter and 1 account, and updates 1 chapter\./);
  assert.ok(fake.read("chapters", "Delta"));
  assert.ok(page.log.toasts.some(t => /Imported: 1 new chapters, 1 updated, 1 new accounts/.test(t)));
});
