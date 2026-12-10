// Settings > Region on the server: who may save a region's settings, what is accepted,
// the names on the sign-in page, and the weekly edit lock. Made-up chapters and people:
// Alpha / Beta / Gamma (Ahmedabad) and Kappa (North Gujarat).
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import * as fake from "../helpers/fake-firestore.mjs";
import { seedRegion, users, call, PIN } from "../helpers/region.mjs";
import { invalidateSnapshotCache, publishCacheStamps } from "../../src/services/firestore.js";
import { weekLockCutoff } from "../../src/api/handlers.js";

const NG = "north-gujarat";
const adNorth = { id: "ad-ng", role: "ad", chapter: null, chapters: [], area: NG, areaChapters: ["Kappa"] };
beforeEach(async () => {
  await seedRegion();
  fake.seed("chapters", "Kappa", { name: "Kappa", day: "Tuesday", order: 10, area: NG });
  fake.seed("members", "ad-ng", { name: "Nisha North", role: "ad", area: NG, pinHash: bcrypt.hashSync(PIN, 4) });
  invalidateSnapshotCache();
  await publishCacheStamps();
});
const saveSettings = (u, regionSettings) => call(u, "PUT", "meta/config", { regionSettings });
const daysAgo = n => { const d = new Date(Date.now() + 330 * 60000); d.setUTCDate(d.getUTCDate() - n); return d.toISOString().slice(0, 10); };

test("region settings: the ED / BNI Office set any region, an Area Director only their own, nobody else", async () => {
  const ng = { name: "North Gujarat Region", memberGoal: 500, inductionTarget: 101, supportStartMonth: 4, tenureEnd: "2027-03-31", editLockWeeks: 4 };
  assert.equal((await saveSettings(users.ed, { [NG]: ng })).status, 200);
  assert.deepEqual(fake.read("meta", "config").regionSettings[NG], ng);
  assert.equal((await saveSettings(users.office, { ahmedabad: { memberGoal: 4500 } })).status, 200);
  assert.equal(fake.read("meta", "config").regionSettings[NG].memberGoal, 500, "one region's save leaves the other alone");

  assert.equal((await saveSettings(users.ad, { ahmedabad: { editLockWeeks: 2 } })).status, 200, "own region");
  assert.equal((await saveSettings(users.ad, { [NG]: { editLockWeeks: 2 } })).status, 403, "not the other region");
  assert.equal((await saveSettings(adNorth, { [NG]: { memberGoal: 520 } })).status, 200);
  for (const u of [users.srdc, users.dcAlpha, users.saAlpha, users.viewer]) {
    assert.equal((await saveSettings(u, { ahmedabad: { memberGoal: 1 } })).status, 403, u.id);
  }
  assert.equal(fake.read("meta", "config").regionSettings.ahmedabad.memberGoal, 4500);
  assert.equal(fake.read("meta", "config").srCallDay, "Friday", "nothing else in the config changes");

  const log = fake.all("activityLog").filter(a => a.action === "region_settings_saved");
  assert.deepEqual(log.map(a => [a.details.region, a.area || "ahmedabad"]).sort(),
    [["Ahmedabad", "ahmedabad"], ["Ahmedabad", "ahmedabad"], ["North Gujarat Region", NG], ["North Gujarat Region", NG]].sort());
});

test("region settings: only known fields and sensible values are accepted", async () => {
  const bad = [
    { ahmedabad: { colour: "red" } }, { ahmedabad: { memberGoal: -1 } }, { ahmedabad: { memberGoal: 1.5 } },
    { ahmedabad: { memberGoal: "500" } }, { ahmedabad: { supportStartMonth: 13 } }, { ahmedabad: { tenureEnd: "31/03/2027" } },
    { ahmedabad: { editLockWeeks: 60 } }, { ahmedabad: { name: "A" } }, { ahmedabad: { name: " Padded " } },
    { atlantis: { memberGoal: 1 } }, { ahmedabad: "x" }
  ];
  for (const b of bad) assert.equal((await saveSettings(users.ed, b)).status, 400, JSON.stringify(b));
  assert.equal(fake.read("meta", "config").regionSettings, undefined);
  assert.equal((await saveSettings(users.ed, { ahmedabad: { tenureEnd: "", supportStartMonth: 0, editLockWeeks: 0 } })).status, 200, "blank / 0 = not set");
});

test("the sign-in page lists each region under its saved name", async () => {
  await saveSettings(users.ed, { [NG]: { name: "BNI North Gujarat" } });
  const r = await call(null, "GET", "auth/login-directory");
  assert.deepEqual(r.body.regions.map(x => x.label), ["Ahmedabad", "BNI North Gujarat"]);
});

test("weekly edit lock: Chapter Directors and SAs cannot change or delete weeks older than the lock", async () => {
  const old = daysAgo(35), recent = daysAgo(14);
  const put = (u, date) => call(u, "PUT", `weekly-data/Alpha/${date}`, { membersStart: 30, membersClose: 30 });
  assert.equal((await put(users.dcAlpha, old)).status, 200, "no lock set: as before");
  await saveSettings(users.ed, { ahmedabad: { editLockWeeks: 4 } });
  const locked = await put(users.dcAlpha, old);
  assert.equal(locked.status, 403);
  assert.match(locked.error, /more than 4 weeks back are locked/);
  assert.equal((await put(users.saAlpha, old)).status, 403);
  assert.equal((await call(users.dcAlpha, "DELETE", `weekly-data/Alpha/${old}`)).status, 403);
  assert.equal((await put(users.dcAlpha, recent)).status, 200, "a recent week is open");
  for (const u of [users.srdc, users.ad, users.ed, users.office]) assert.equal((await put(u, old)).status, 200, u.id + " can always correct");
  // The other region's lock does not apply here.
  await saveSettings(users.ed, { ahmedabad: { editLockWeeks: 0 }, [NG]: { editLockWeeks: 1 } });
  assert.equal((await put(users.dcAlpha, old)).status, 200);
  assert.equal(weekLockCutoff(4, "2026-12-10"), "2026-11-12");
  assert.equal(weekLockCutoff(0, "2026-12-10"), "");
});
