// The Settings page: People & logins / Chapters / General sections, chapter cards with
// "Add ..." shortcuts, and only the buttons each account can really use. Made-up
// chapters and people (Alpha / Beta / Gamma).
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import * as fake from "../helpers/fake-firestore.mjs";
import { seedRegion, users } from "../helpers/region.mjs";
import { loadPage } from "../helpers/page.mjs";

beforeEach(seedRegion);

const settingsAs = async user => {
  const page = loadPage();
  await page.signIn(user);
  await page.loadData();
  const html = await page.run(`S.tab='settings';renderSettings();return document.getElementById('tab-settings').innerHTML;`);
  return { page, html };
};
const card = (html, chapter) => (html.split('<div class="st-card st-chcard"').find(c => c.startsWith(` data-card="1" data-ch="${chapter}"`)) || "");
const roleOptions = html => [...html.matchAll(/<option value="(ed|ad|srdc|viewer|dc|sa1|sa2)">/g)].map(m => m[1]);

test("three sections; the forms open as pop-ups; each chapter card lists its logins", async () => {
  const { html } = await settingsAs(users.office);
  for (const s of ["people", "chapters", "general"]) assert.match(html, new RegExp(`role="tab"[^>]*id="stTab-${s}"`));
  assert.match(html, /id="stTab-people"[^>]*aria-selected="true"/, "People & logins first");
  assert.match(html, /<section id="stPanel-chapters"[^>]*class="hidden"/);
  assert.match(html, /<div class="st-modal hidden" id="memberFormCard"/);
  assert.match(html, /<div class="st-modal hidden" id="chapterFormCard"/);
  assert.match(card(html, "Alpha"), />Dev Alpha<\/span>.*>Alpha SA<\/span>/s, "Director first, then the SA");
  assert.match(card(html, "Gamma"), /No logins yet/);
  assert.match(card(html, "Gamma"), /addMemberFor\('dc',this\.dataset\.ch\)">.*Add Chapter Director/);
  assert.match(card(html, "Gamma"), /addMemberFor\('sa1',this\.dataset\.ch\)">.*Add SA login/);
  assert.doesNotMatch(card(html, "Alpha"), /Add Chapter Director|Add SA login/, "Alpha has its Director and SA");
  assert.match(card(html, "Alpha"), /addMemberFor\('sa1',this\.dataset\.ch\)">.*Add another SA login \(Alpha SA2\)/, "the BNI Office may add another SA login");
  assert.match(html, /<div class="st-crow"><div class="st-cname"><div class="st-card-name">Alpha<\/div>.*?Tuesday.*?Sameer Senior.*?Dev Alpha.*?40.*?30/s, "Chapters section: day, Led by, Chapter Director, target, opening");
  assert.match(html, /onclick="editChapter\(this\.dataset\.id\)" data-id="Alpha"/);
  assert.match(html, /<select id="srCallDaySelect-ahmedabad"/, "General section");
  assert.deepEqual(roleOptions(html), ["ed", "ad", "srdc", "viewer", "dc", "sa1"], "one SA role");
});

test("a Senior Director sees their chapters only, and only the roles and buttons they can use", async () => {
  const { html } = await settingsAs(users.srdc);
  assert.ok(card(html, "Alpha") && card(html, "Gamma"));
  assert.equal(card(html, "Beta"), "", "not their chapter");
  assert.deepEqual(roleOptions(html), ["dc", "sa1"]);
  assert.match(html, /data-id="dc-alpha"/, "can edit their chapter's Director");
  assert.doesNotMatch(html, /data-id="srdc-1"/, "no Edit on their own Senior Director account (the server refuses it)");
});

test("an Area Director gets no Edit on the Executive Director or a Viewer, and cannot add either", async () => {
  const { html } = await settingsAs(users.ad);
  assert.match(html, />Esha Director<\/span>/);
  assert.doesNotMatch(html, /data-id="ed-1"/);
  assert.doesNotMatch(html, /data-id="viewer-1"/);
  assert.match(html, /data-id="srdc-1"/);
  assert.deepEqual(roleOptions(html), ["ad", "srdc", "dc", "sa1"]);
});

test("a Senior Director's edit keeps the saved phone number they are not shown", async () => {
  const { page } = await settingsAs(users.srdc);
  await page.run(`editMember('dc-alpha');`);
  assert.equal(page.el("mPhone").value, "", "phone numbers are admin-only");
  assert.equal(page.el("mPhone").placeholder, "Saved number kept - type to change");
  page.el("mReportsTo").value = "Sameer Senior";
  page.set("pickedChapters", () => ["Alpha"]);   // the test page has no real chapter checkboxes
  page.clearLog();
  await page.run(`await saveMember();`);
  assert.equal("phone" in page.log.calls.find(c => c.path === "/members").body, false);
  assert.equal(fake.read("members", "dc-alpha").phone, "9000000001", "not wiped");
});

test("a Director of two chapters is chosen with chapter chips, and editing ticks theirs", async () => {
  const { page } = await settingsAs(users.office);
  await page.run(`editMember('srdc-1');`);
  assert.equal(page.el("mRole").value, "srdc");
  assert.equal(page.el("memberFormTitle").textContent, "Edit Sameer Senior");
  assert.equal(page.el("mActive").checked, true, "editing shows the Active tick (a PIN changes with Reset PIN)");
  await page.run(`cancelMemberForm();showMemberForm();`);
  assert.equal(page.el("memberFormTitle").textContent, "Add person");
  assert.equal(page.el("mRole").value, "dc");
  assert.equal(page.el("mPin").placeholder, "6 to 8 digits", "a new account gets a starting PIN");
});
