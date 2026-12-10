// Settings > Chapters on the server: "Led by" and "Chapter Director" chosen on a chapter
// move the chapter between accounts (which is what gives access), plus the team, launch
// date, Sunday meetings and retiring a chapter. Made-up chapters and people.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import * as fake from "../helpers/fake-firestore.mjs";
import { seedRegion, users, call } from "../helpers/region.mjs";

beforeEach(seedRegion);
const saveChapter = (u, body) => call(u, "POST", "chapters", body);
const alpha = extra => ({ id: "Alpha", name: "Alpha", day: "Tuesday", ...extra });

test("Led by: the chosen Senior Director gets the chapter, the previous one loses it, and its people report to the new one", async () => {
  const r = await saveChapter(users.ad, alpha({ leaderId: "srdc-2" }));
  assert.equal(r.status, 201);
  assert.deepEqual(fake.read("members", "srdc-2").chapters, ["Beta", "Alpha"]);
  assert.deepEqual(fake.read("members", "srdc-1").chapters, ["Gamma"]);
  assert.equal(fake.read("members", "srdc-1").chapter, "Gamma");
  assert.deepEqual([fake.read("chapters", "Alpha").seniorDirector, fake.read("chapters", "Alpha").seniorDirectorId], ["Bina Senior", "srdc-2"]);
  assert.equal(fake.read("members", "dc-alpha").reportsTo, "Bina Senior");
  assert.equal(fake.read("members", "sa-alpha").chapterReportsTo.Alpha, "Bina Senior");
  // Access follows at once.
  assert.equal((await call(users.srdcBeta, "PUT", "weekly-data/Alpha/2026-12-01", { membersClose: 30 })).status, 200);
  assert.equal((await call({ ...users.srdc, chapters: ["Gamma"] }, "PUT", "weekly-data/Alpha/2026-12-01", { membersClose: 30 })).status, 403);
  // Nobody: the chapter is left without a leader.
  await saveChapter(users.ad, alpha({ leaderId: "" }));
  assert.deepEqual(fake.read("members", "srdc-2").chapters, ["Beta"]);
  assert.equal(fake.read("chapters", "Alpha").seniorDirector, "");
});

test("Chapter Director: one per chapter; a Senior Director may set it for their own chapters, never Led by", async () => {
  assert.equal((await saveChapter(users.srdc, alpha({ leaderId: "srdc-2" }))).status, 403, "Led by is the Area Director's");
  assert.equal((await saveChapter(users.srdc, { id: "Gamma", name: "Gamma", directorId: "dc-alpha" })).status, 201);
  assert.deepEqual(fake.read("members", "dc-alpha").chapters, ["Alpha", "Gamma"]);
  assert.equal((await saveChapter(users.srdc, { id: "Gamma", name: "Gamma", directorId: "dc-beta" })).status, 403, "not someone from another Senior Director's chapter");
  // Choosing a new Director takes the chapter from the old one.
  fake.seed("members", "dc-new", { name: "Neel New", role: "dc", chapters: [], chapter: "" });
  assert.equal((await saveChapter(users.ad, alpha({ directorId: "dc-new" }))).status, 201);
  assert.deepEqual(fake.read("members", "dc-new").chapters, ["Alpha"]);
  assert.deepEqual(fake.read("members", "dc-alpha").chapters, ["Gamma"]);
  // Only an active account in that post can be chosen.
  assert.equal((await saveChapter(users.ad, alpha({ directorId: "sa-alpha" }))).status, 400);
  fake.seed("members", "dc-gone", { name: "Gina Gone", role: "dc", chapters: [], active: false });
  assert.equal((await saveChapter(users.ad, alpha({ directorId: "dc-gone" }))).status, 400);
  assert.equal((await saveChapter(users.ad, alpha({ leaderId: "dc-alpha" }))).status, 400, "Led by is a Senior Director");
});

test("chapter fields: team, launch date, Sunday meetings and retiring a chapter", async () => {
  assert.equal((await saveChapter(users.ad, alpha({ team: "Team East", launchDate: "2019-04-02", day: "Sunday", active: false }))).status, 201);
  const a = fake.read("chapters", "Alpha");
  assert.deepEqual([a.team, a.launchDate, a.day, a.active], ["Team East", "2019-04-02", "Sunday", false]);
  for (const bad of [{ day: "Funday" }, { launchDate: "02/04/2019" }, { active: "no" }, { team: "x".repeat(41) }]) {
    assert.equal((await saveChapter(users.ad, alpha(bad))).status, 400, JSON.stringify(bad));
  }
  assert.equal((await saveChapter(users.srdc, alpha({ launchDate: "2019-05-01" }))).status, 201, "a Senior Director sets the launch date");
  assert.equal((await saveChapter(users.srdc, alpha({ team: "Mine" }))).status, 403);
  assert.equal((await saveChapter(users.srdc, alpha({ active: true }))).status, 403);
});
