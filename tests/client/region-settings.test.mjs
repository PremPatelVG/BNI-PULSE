// Settings > Region on the page: the Region section, the targets, support year, tenure
// end and the weekly edit lock - all with today's behaviour until a value is saved.
// Made-up chapters and people: Alpha / Beta / Gamma (Ahmedabad), Kappa (North Gujarat).
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import * as fake from "../helpers/fake-firestore.mjs";
import { seedRegion, users, PIN } from "../helpers/region.mjs";
import { loadPage } from "../helpers/page.mjs";
import { invalidateSnapshotCache, publishCacheStamps } from "../../src/services/firestore.js";

const NG = "north-gujarat";
let page;
beforeEach(async () => {
  await seedRegion();
  fake.seed("chapters", "Kappa", { name: "Kappa", day: "Tuesday", order: 10, area: NG });
  fake.seed("members", "ad-ng", { name: "Nisha North", role: "ad", area: NG, pinHash: bcrypt.hashSync(PIN, 4) });
  invalidateSnapshotCache();
  await publishCacheStamps();
  page = loadPage();
});
const as = async user => { await page.signIn(user); await page.loadData(); };
const settingsHtml = () => page.run(`S.tab='settings';renderSettings();return document.getElementById('tab-settings').innerHTML;`);
const card = (area, total) => page.run(`setAreaView('${area}');return renderAreaDirectorTargets(${total},visibleChapters(),[{chapter:'Alpha',membersClose:30},{chapter:'Kappa',membersClose:20}]);`);

test("Region section: for Area Directors, the ED and the BNI Office; it shows today's values until changed", async () => {
  await as(users.ed);
  const html = await settingsHtml();
  assert.match(html, /id="stTab-region"/);
  assert.match(html, /id="rsName" maxlength="40" value="Ahmedabad"/);
  assert.match(html, /id="rsGoal" min="0" step="1" value="4404"/, "the built-in Ahmedabad goal");
  assert.match(html, /id="rsInduct" min="0" step="1" value="696"/);
  assert.match(html, /<option value="0">Not set - the current month<\/option>/);
  assert.match(html, /Left blank: the end of the current BNI term/);
  assert.match(html, /Regions<\/span>.*North Gujarat.*Open/s, "the ED sees every region");
  for (const u of [users.srdc]) {
    const p = loadPage(); await p.signIn(u); await p.loadData();
    assert.doesNotMatch(await p.run(`S.tab='settings';renderSettings();return document.getElementById('tab-settings').innerHTML;`), /stTab-region/, u.id);
  }
});

test("saving the Region section stores the region's values; the Overview and header follow them", async () => {
  await as(users.ed);
  await page.run(`setAreaView('${NG}');`);
  await settingsHtml();
  Object.assign(page.el("rsName"), { value: "BNI North Gujarat" });
  page.el("rsGoal").value = "500";
  page.el("rsInduct").value = "101";
  page.el("rsStart").value = "4";
  page.el("rsTenure").value = "2027-03-31";
  page.el("rsLock").value = "4";
  await page.run(`await saveRegionSettings('${NG}');`);
  assert.deepEqual(fake.read("meta", "config").regionSettings[NG],
    { name: "BNI North Gujarat", memberGoal: 500, inductionTarget: 101, supportStartMonth: 4, tenureEnd: "2027-03-31", editLockWeeks: 4 });
  await page.run(`await refreshSnapshot();`);
  const html = await card(NG, 20);
  assert.match(html, /Area Director Targets - BNI North Gujarat/);
  assert.match(html, /\/ 500/);
  assert.match(html, /\d+ \/ 101<\/div>/, "the support-year target");
  const quarters = [...html.matchAll(/>(\d+) \/ (\d+)<\/div>\s*<div style="font-size:10px;color:var\(--muted\);margin-top:3px;">/g)].map(m => +m[2]);
  assert.deepEqual(quarters, [25, 25, 25, 26], "the remainder goes to the last quarter");
  assert.match(html, /Support year starts Apr 20\d\d/);
  assert.match(await page.run(`renderAreaSwitch();return document.getElementById('areaSwitch').innerHTML;`), />BNI North Gujarat</);
  // Ahmedabad is untouched.
  assert.match(await card("ahmedabad", 30), /\/ 4404/);
});

test("bad values are refused before saving", async () => {
  await as(users.ed);
  await settingsHtml();
  page.el("rsName").value = "A";
  await page.run(`await saveRegionSettings('ahmedabad');`);
  page.el("rsName").value = "Ahmedabad";
  page.el("rsGoal").value = "-5";
  await page.run(`await saveRegionSettings('ahmedabad');`);
  assert.equal(fake.read("meta", "config").regionSettings, undefined);
  assert.ok(page.log.toasts.some(t => /2 to 40 characters/.test(t)));
  assert.ok(page.log.toasts.some(t => /whole numbers/.test(t)));
});

test("tenure end: the end of the current BNI term unless one is set - Planning no longer shows 0 weeks", async () => {
  await as(users.ed);
  assert.deepEqual(await page.run(`return [autoTenureEnd('2026-12-10'),autoTenureEnd('2026-05-01'),autoTenureEnd('2027-02-01'),autoTenureEnd('2026-09-30')];`),
    ["2027-03-31", "2026-09-30", "2027-03-31", "2026-09-30"]);
  const planning = await page.run(`S.tab='planning';renderPlanningTab();return document.getElementById('tab-planning').innerHTML;`);
  const weeks = +(planning.match(/(\d+) weeks remaining/) || [])[1];
  assert.ok(weeks > 0, "weeks left until the end of the term: " + weeks);
  assert.doesNotMatch(planning, /Apr to Sep 2026/);
  // A date set in Settings wins.
  fake.seed("meta", "config", { ...fake.read("meta", "config"), regionSettings: { ahmedabad: { tenureEnd: "2030-01-01" } } });
  invalidateSnapshotCache(); await publishCacheStamps(); await page.run(`await refreshSnapshot();`);
  assert.equal(await page.run(`return tenureEndFor('ahmedabad');`), "2030-01-01");
});

test("weekly edit lock on the page: a Chapter Director is told the week is locked; a Senior Director is not", async () => {
  fake.seed("meta", "config", { ...fake.read("meta", "config"), regionSettings: { ahmedabad: { editLockWeeks: 4 } } });
  invalidateSnapshotCache(); await publishCacheStamps();
  await as(users.dcAlpha);
  const old = await page.run(`var d=new Date();d.setDate(d.getDate()-40);return toLocalISODate(d);`);
  const recent = await page.run(`var d=new Date();d.setDate(d.getDate()-7);return toLocalISODate(d);`);
  assert.equal(await page.run(`return weekLockedFor('Alpha','${old}');`), true);
  assert.equal(await page.run(`return weekLockedFor('Alpha','${recent}');`), false);
  const srdc = loadPage(); await srdc.signIn(users.srdc); await srdc.loadData();
  assert.equal(await srdc.run(`return weekLockedFor('Alpha','${old}');`), false);
});
