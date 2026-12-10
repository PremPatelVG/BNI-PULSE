// Settings > Chapters on the page: Led by / Chapter Director with "Not set", retired
// chapters hidden everywhere but "Show inactive", and the chapter form sending Led by /
// Chapter Director only when changed. Made-up chapters and people.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import * as fake from "../helpers/fake-firestore.mjs";
import { seedRegion, users } from "../helpers/region.mjs";
import { loadPage } from "../helpers/page.mjs";
import { invalidateSnapshotCache, publishCacheStamps } from "../../src/services/firestore.js";

beforeEach(async () => {
  await seedRegion();
  fake.seed("chapters", "Delta", { name: "Delta", day: "Sunday", order: 4, target: 20, team: "Team East", launchDate: "2024-01-14" });
  fake.seed("chapters", "Omega", { name: "Omega", day: "Monday", order: 5, active: false });
  invalidateSnapshotCache(); await publishCacheStamps();
});
const settingsAs = async user => {
  const page = loadPage();
  await page.signIn(user);
  await page.loadData();
  const html = await page.run(`S.tab='settings';renderSettings();return document.getElementById('tab-settings').innerHTML;`);
  return { page, html };
};
// One chapter's row in the Chapters section's table.
const chapterRow = (html, name) => ((html.split('id="stPanel-chapters"')[1] || "").split('id="stPanel-general"')[0].split('<div class="st-crow').find(c => c.includes('st-card-name">' + name)) || "");

test("the Chapters list shows who leads each chapter and its Chapter Director, or 'Not set'", async () => {
  const { html } = await settingsAs(users.ad);
  assert.match(chapterRow(html, "Alpha"), /Sameer Senior.*Dev Alpha/s);
  const delta = chapterRow(html, "Delta");
  assert.equal((delta.match(/st-notset">Not set/g) || []).length, 2, "nobody leads Delta, no Director");
  assert.match(delta, /Team East.*Launched/s);
  assert.match(delta, />Sunday</);
});

test("a retired chapter leaves the dashboards; Show inactive lists it", async () => {
  const { page, html } = await settingsAs(users.ad);
  assert.equal(await page.run(`return visibleChapterNames().includes('Omega');`), false);
  assert.equal(chapterRow(html, "Omega"), "");
  const shown = await page.run(`S.setShowInactive=true;renderSettings();return document.getElementById('tab-settings').innerHTML;`);
  assert.match(chapterRow(shown, "Omega"), /Inactive/);
  assert.match(chapterRow(shown, "Omega"), /^ st-off"/);
});

test("the chapter form sends Led by / Chapter Director only when changed", async () => {
  const { page } = await settingsAs(users.ad);
  await page.run(`editChapter('Alpha');`);
  assert.equal(page.el("fLeader").value, "srdc-1");
  assert.equal(page.el("fDirector").value, "dc-alpha");
  assert.match(page.el("fLeader").innerHTML, /<option value="">Not set<\/option>.*Bina Senior.*Sameer Senior/s);
  page.clearLog();
  await page.run(`await saveChapter();`);
  let sent = page.log.calls.find(c => c.path === "/chapters").body;
  assert.ok(!("leaderId" in sent) && !("directorId" in sent), "unchanged: nobody moves");
  assert.equal(sent.active, true);
  page.el("fLeader").value = "srdc-2";
  page.clearLog();
  await page.run(`await saveChapter();`);
  sent = page.log.calls.find(c => c.path === "/chapters").body;
  assert.equal(sent.leaderId, "srdc-2");
  assert.deepEqual(fake.read("members", "srdc-2").chapters, ["Beta", "Alpha"]);
});

test("a Senior Director's chapter form: Led by is read-only, no team or active switch", async () => {
  const { page } = await settingsAs(users.srdc);
  await page.run(`editChapter('Alpha');`);
  assert.equal(page.el("fLeader").disabled, true);
  page.el("fLeader").value = "srdc-2";
  page.clearLog();
  await page.run(`await saveChapter();`);
  const sent = page.log.calls.find(c => c.path === "/chapters").body;
  assert.ok(!("leaderId" in sent) && !("team" in sent) && !("active" in sent));
});
