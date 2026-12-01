// More SA logins for a chapter in Settings. There is one "SA" role: when the chapter
// already has its SA login, the form says this will be its 2nd (3rd...) SA login and,
// left blank, names it "<Chapter> SA<n>". Only the BNI Office adds, renames or removes
// one. Made-up chapters and people.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import * as fake from "../helpers/fake-firestore.mjs";
import { seedRegion, users, PIN } from "../helpers/region.mjs";
import { loadPage } from "../helpers/page.mjs";
import { invalidateSnapshotCache, publishCacheStamps } from "../../src/services/firestore.js";

beforeEach(async () => {
  await seedRegion();
  fake.seed("members", "sa2-alpha", { name: "Alpha SA2", role: "sa2", chapter: "Alpha", chapters: ["Alpha"], pinHash: bcrypt.hashSync(PIN, 4) });
  invalidateSnapshotCache();
  await publishCacheStamps();
});

const settingsAs = async user => {
  const page = loadPage();
  await page.signIn(user);
  await page.loadData();
  const html = await page.run(`S.tab='settings';renderSettings();return document.getElementById('tab-settings').innerHTML;`);
  return { page, html };
};
// One person's row on a chapter card.
const row = (html, name) => (html.split('<div class="st-person"').find(c => c.includes(">" + name + "</span>")) || "").split('<div class="st-card')[0];
// Opens Add person as SA for a chapter, the way the form is filled in.
const chooseSa = async (page, chapter) => {
  await page.run(`showMemberForm();`);
  page.el("mRole").value = "sa1";
  await page.run(`toggleChaptersField();`);
  page.el("mChapter").value = chapter;
  await page.run(`syncSaName();`);
};

test("one SA role: the form sees the chapter already has an SA login and plans its 2nd / 3rd", async () => {
  const { page, html } = await settingsAs(users.office);
  assert.doesNotMatch(html, /value="sa2"/, "no separate SA2 role to pick");
  await chooseSa(page, "Beta");
  assert.equal(page.el("mName").value, "", "the name is left for the BNI Office - blank means automatic");
  assert.equal(page.el("mName").readOnly, false);
  assert.equal(page.el("mName").placeholder, "Beta SA2 (leave blank for this name)");
  assert.match(page.el("mRoleNote").textContent, /Beta already has an SA login \(Beta SA\), so this will be its 2nd SA login/);

  await chooseSa(page, "Alpha");
  assert.match(page.el("mRoleNote").textContent, /this will be its 3rd SA login. Leave the name blank to call it "Alpha SA3"/);

  await chooseSa(page, "Gamma");
  assert.equal(page.el("mName").value, "Gamma SA", "no SA login yet: this is the first, named for the chapter");
  assert.equal(page.el("mName").readOnly, true);
});

test("the BNI Office leaves the name blank -> '<Chapter> SA2'; or types one; and can rename it later", async () => {
  const { page } = await settingsAs(users.office);
  await chooseSa(page, "Beta");
  page.el("mPin").value = "482915";
  page.clearLog();
  await page.run(`await saveMember();`);
  const sent = page.log.calls.find(c => c.path === "/members").body;
  assert.deepEqual([sent.name, sent.role], ["", "sa2"]);
  const saved = fake.all("members").find(m => m.role === "sa2" && m.chapter === "Beta");
  assert.equal(saved.name, "Beta SA2");
  assert.ok(page.log.toasts.some(t => /Name: Beta SA2 \(SA\)/.test(t)), "the confirmation shows the name the system gave");
  const login = loadPage();
  await login.run(`await buildLoginDD();populateLoginNames('sa');`);
  assert.ok(login.el("loginName").children.some(o => o.textContent === "Beta SA2"), "on the login list");

  await chooseSa(page, "Beta");
  page.el("mName").value = "Beta Front Desk";
  page.el("mPin").value = "593826";
  await page.run(`await saveMember();`);
  assert.ok(fake.all("members").some(m => m.role === "sa2" && m.name === "Beta Front Desk"), "a typed name is kept");

  await page.run(`editMember('sa2-alpha');`);
  assert.equal(page.el("mName").value, "Alpha SA2");
  assert.equal(page.el("mName").readOnly, false, "the BNI Office can rename it");
  page.el("mName").value = "Alpha Helpdesk";
  await page.run(`await saveMember();`);
  assert.equal(fake.read("members", "sa2-alpha").name, "Alpha Helpdesk");
  assert.equal(fake.read("members", "sa2-alpha").role, "sa2");
});

test("others cannot add another SA login to a chapter that has one, nor change one", async () => {
  const office = await settingsAs(users.office);
  assert.match(row(office.html, "Alpha SA2"), /onclick="editMember\(this\.dataset\.id\)" data-id="sa2-alpha"/);
  assert.match(office.html, /addMemberFor\('sa1',this\.dataset\.ch\)">.*Add another SA login \(Beta SA2\)/);

  for (const user of [users.ed, users.ad, users.srdc]) {
    const { page, html } = await settingsAs(user);
    assert.doesNotMatch(html, /Add another SA login/, user.id);
    assert.match(row(html, "Alpha SA2"), /Managed by (<\/span>)?BNI Office/, user.id);
    assert.doesNotMatch(row(html, "Alpha SA2"), /data-id="sa2-alpha"/, user.id + ": no Edit / remove");
    assert.match(row(html, "Alpha SA"), /data-id="sa-alpha"/, user.id + ": the first SA login is still theirs to manage");
    await chooseSa(page, "Alpha");
    assert.match(page.el("mRoleNote").textContent, /Alpha already has its SA login \(Alpha SA\)\. Only the BNI Office can add another SA login\./, user.id);
    assert.equal(page.el("mSaveBtn").disabled, true, user.id + ": Save is off");
  }
});
