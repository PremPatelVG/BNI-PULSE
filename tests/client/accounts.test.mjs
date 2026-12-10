// Settings > Accounts on the page: switched-off accounts, Reset PIN, the starting PIN
// for new accounts, and choosing your own PIN at the first sign-in. Made-up people.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import * as fake from "../helpers/fake-firestore.mjs";
import { seedRegion, users, PIN } from "../helpers/region.mjs";
import { loadPage } from "../helpers/page.mjs";
import { pinProblem } from "../../src/api/handlers.js";
import { invalidateSnapshotCache, publishCacheStamps } from "../../src/services/firestore.js";

beforeEach(seedRegion);
const settingsAs = async user => {
  const page = loadPage();
  await page.signIn(user);
  await page.loadData();
  const html = await page.run(`S.tab='settings';renderSettings();return document.getElementById('tab-settings').innerHTML;`);
  return { page, html };
};
const row = (html, name) => (html.split('<div class="st-person').find(c => c.includes(">" + name + "</span>")) || "").split('<div class="st-card')[0];

test("the page's PIN rules are the server's", async () => {
  const page = loadPage();
  for (const p of ["12345", "111111", "123456", "654321", "121212", "123123", "112233", "482915", "5930271", "64029183", "1234567890"]) {
    assert.equal(await page.run(`return pinProblem('${p}');`), pinProblem(p), p);
  }
});

test("Reset PIN is on other people's rows, not your own; a switched-off account is listed as such", async () => {
  fake.seed("members", "dc-beta", { ...fake.read("members", "dc-beta"), active: false });
  fake.seed("members", "sa-alpha", { ...fake.read("members", "sa-alpha"), mustChangePin: true });
  invalidateSnapshotCache(); await publishCacheStamps();
  const { page, html } = await settingsAs(users.ad);
  assert.match(row(html, "Dev Alpha"), /onclick="openResetPin\(this\.dataset\.id\)" data-id="dc-alpha"/);
  assert.doesNotMatch(row(html, "Arun Area"), /openResetPin|delMember/, "your own row: Change PIN is in the account menu");
  assert.match(row(html, "Arun Area"), /editMember/);
  assert.match(row(html, "Dina Beta"), /^ st-off"/, "dimmed");
  assert.match(row(html, "Dina Beta"), /Switched off/);
  assert.doesNotMatch(row(html, "Dina Beta"), /openResetPin/);
  assert.match(row(html, "Alpha SA"), /Has not chosen own PIN yet/);
  assert.equal(await page.run(`return S.members.some(m=>m.id==='dc-beta');`), false, "everywhere else uses the active accounts");
  assert.match(html, /Add Chapter Director/, "Beta has no active Chapter Director now");
});

test("Reset PIN from the page: an easy PIN is refused; a good one is saved and must be replaced", async () => {
  const { page } = await settingsAs(users.ad);
  await page.run(`openResetPin('dc-alpha');`);
  assert.equal(page.el("rpWho").textContent, "Dev Alpha - Chapter Director (CD/DC)");
  page.el("rpPin").value = "111111";
  page.clearLog();
  await page.run(`await doResetPin();`);
  assert.equal(page.log.calls.filter(c => /reset-pin/.test(c.path)).length, 0);
  page.el("rpPin").value = "640291";
  await page.run(`await doResetPin();`);
  assert.ok(page.log.calls.some(c => c.path === "/members/dc-alpha/reset-pin" && c.body.pin === "640291"));
  assert.equal(fake.read("members", "dc-alpha").mustChangePin, true);
  assert.ok(page.log.toasts.some(t => /PIN reset for Dev Alpha/.test(t)));
});

test("switching off from the Edit form; your own account has no Active tick to untick", async () => {
  const { page } = await settingsAs(users.ad);
  await page.run(`editMember('dc-alpha');`);
  page.el("mActive").checked = false;
  page.set("pickedChapters", () => ["Alpha"]);
  await page.run(`await saveMember();`);
  assert.equal(fake.read("members", "dc-alpha").active, false);
  page.clearLog();
  await page.run(`editMember('ad-1');`);
  page.el("mActive").checked = false;
  await page.run(`await saveMember();`);
  const sent = page.log.calls.find(c => c.path === "/members");
  assert.ok(sent && !("active" in sent.body), "never sends your own account switched off");
});

test("a new account's first sign-in asks for its own PIN before the dashboard opens", async () => {
  const office = loadPage(); await office.signIn(users.office); await office.loadData();
  await office.run(`S.tab='settings';renderSettings();showMemberForm();`);
  office.el("mRole").value = "dc"; await office.run(`toggleChaptersField();`);
  office.el("mName").value = "Nina New";
  office.el("mPin").value = "482915";
  office.set("pickedChapters", () => ["Gamma"]);
  await office.run(`await saveMember();`);
  const nina = fake.all("members").find(m => m.name === "Nina New");
  assert.equal(nina.mustChangePin, true);
  assert.ok(office.log.toasts.some(t => /Starting PIN: 482915/.test(t)));

  const page = loadPage();
  page.set("startApp", () => { page.ctx.__started = (page.ctx.__started || 0) + 1; });
  await page.run(`await signInAs('${nina.id}','482915',{fail:function(){}});`);
  assert.equal(page.ctx.__started, undefined, "the dashboard waits");
  assert.equal(await page.run(`return PIN_CHANGE_FORCED;`), true);
  page.el("pcCurrent").value = "482915"; page.el("pcNew").value = "593027"; page.el("pcNew2").value = "593028";
  await page.run(`await saveOwnPin();`);
  assert.match(page.el("pcErr").textContent, /not the same/);
  page.el("pcNew2").value = "593027";
  await page.run(`await saveOwnPin();`);
  assert.equal(page.ctx.__started, 1);
  assert.equal(fake.read("members", nina.id).mustChangePin, false);
});

test("anyone changes their own PIN from the account menu", async () => {
  const page = loadPage(); await page.signIn(users.dcAlpha); await page.loadData();
  await page.run(`openChangePin(false);`);
  page.el("pcCurrent").value = PIN; page.el("pcNew").value = "730591"; page.el("pcNew2").value = "730591";
  await page.run(`await saveOwnPin();`);
  assert.ok(page.log.toasts.some(t => /Your PIN is changed/.test(t)));
  assert.equal(await page.run(`return AUTH_TOKEN!==null;`), true, "still signed in here");
});
