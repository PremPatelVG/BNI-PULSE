// Settings > Import hierarchy on the server: the preview saves nothing; the import creates
// and updates chapters, moves chapters between leaders, creates missing logins with a
// starting PIN, and can run again without duplicating. Made-up chapters and people.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import * as fake from "../helpers/fake-firestore.mjs";
import { seedRegion, users, call } from "../helpers/region.mjs";

const NG = "north-gujarat";
beforeEach(async () => {
  await seedRegion();
  fake.seed("chapters", "Kappa", { name: "Kappa", day: "Tuesday", order: 10, area: NG });
});
const rows = [
  { chapter: "Alpha", team: "Team East", srdc: "bina  senior", dc: "Dev Alpha", day: "Tuesday" },
  { chapter: "BNI Delta", srdc: "Sameer Senior", dc: "Neel New", day: "Fri", target: "25", openingMembers: "18", dcPhone: "9000000099" }
];
const run = (u, body) => call(u, "POST", "hierarchy-import", { area: "ahmedabad", rows, ...body });

test("the preview lists what would change and saves nothing", async () => {
  const before = JSON.stringify([fake.all("chapters"), fake.all("members")]);
  const r = await run(users.ad, {});
  assert.equal(r.status, 200);
  const p = r.body.preview;
  assert.deepEqual(p.newChapters, ["Delta"]);
  assert.deepEqual(p.updatedChapters, [{ name: "Alpha", fields: ["team"], leader: true, director: false }]);
  assert.deepEqual(p.newAccounts, [{ name: "Neel New", role: "dc" }]);
  assert.deepEqual(p.rows.map(x => x.status), ["update", "new"]);
  assert.equal(JSON.stringify([fake.all("chapters"), fake.all("members")]), before);
});

test("the import: chapters created and updated, leaders moved, missing logins created with a starting PIN", async () => {
  assert.equal((await run(users.ad, { apply: true })).status, 400, "new accounts need a starting PIN");
  assert.equal((await run(users.ad, { apply: true, startingPin: "123456" })).status, 400, "not an easy one");
  const r = await run(users.ad, { apply: true, startingPin: "482915" });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.done, { chaptersCreated: 1, chaptersUpdated: 1, accountsCreated: 1 });

  const delta = fake.read("chapters", "Delta");
  assert.deepEqual([delta.day, delta.target, delta.openingMembers, delta.area, delta.seniorDirector], ["Friday", 25, 18, "ahmedabad", "Sameer Senior"]);
  const alpha = fake.read("chapters", "Alpha");
  assert.deepEqual([alpha.team, alpha.openingMembers, alpha.target, alpha.seniorDirector], ["Team East", 30, 40, "Bina Senior"], "only what the file names changes");
  assert.deepEqual(fake.read("members", "srdc-2").chapters, ["Beta", "Alpha"]);
  assert.deepEqual(fake.read("members", "srdc-1").chapters, ["Gamma", "Delta"]);
  const neel = fake.all("members").find(m => m.name === "Neel New");
  assert.deepEqual([neel.role, neel.chapters, neel.phone, neel.mustChangePin], ["dc", ["Delta"], "9000000099", true]);
  assert.ok(bcrypt.compareSync("482915", neel.pinHash));
  assert.equal(neel.reportsTo, "Sameer Senior");
  assert.equal(fake.read("members", "dc-alpha").reportsTo, "Bina Senior");
  assert.ok(fake.all("activityLog").some(a => a.action === "hierarchy_imported"));

  // Run again: nothing new, nothing duplicated.
  const again = await run(users.ad, {});
  assert.deepEqual([again.body.preview.newChapters, again.body.preview.newAccounts, again.body.preview.updatedChapters], [[], [], []]);
  assert.equal(fake.all("members").filter(m => m.name === "Neel New").length, 1);
});

test("who may import, and into which region", async () => {
  for (const u of [users.srdc, users.dcAlpha, users.viewer]) assert.equal((await run(u, {})).status, 403, u.id);
  assert.equal((await call(users.ad, "POST", "hierarchy-import", { area: NG, rows: [{ chapter: "Kappa", day: "Tuesday" }] })).status, 403, "not another region");
  assert.equal((await call(users.ed, "POST", "hierarchy-import", { area: NG, rows: [{ chapter: "Kappa", day: "Tuesday" }] })).status, 200);
});

test("bad rows are refused with the row named", async () => {
  const bad = async (r, re) => { const x = await call(users.ad, "POST", "hierarchy-import", { area: "ahmedabad", rows: [r] }); assert.equal(x.status, 400); assert.match(x.error, re); };
  await bad({ chapter: "Alpha", day: "Funday" }, /Alpha.*not a day/);
  await bad({ chapter: "Omega" }, /Omega is a new chapter: the file needs its meeting day/);
  await bad({ chapter: "Kappa", day: "Tuesday" }, /Kappa already exists in another region/);
  await bad({ chapter: "Alpha", target: "lots" }, /whole numbers/);
});
