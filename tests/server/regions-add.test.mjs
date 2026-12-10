// Settings > Region > Add region on the server: only the ED / BNI Office add one, names
// are unique, and the new region's chapters are its own - never another region's.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import * as fake from "../helpers/fake-firestore.mjs";
import { seedRegion, users, call } from "../helpers/region.mjs";

beforeEach(seedRegion);

test("the ED / BNI Office add a region; names must be new; nobody else can", async () => {
  for (const u of [users.ad, users.srdc, users.dcAlpha]) assert.equal((await call(u, "POST", "regions", { name: "BNI Surat" })).status, 403, u.id);
  assert.equal((await call(users.ed, "POST", "regions", { name: "S" })).status, 400);
  const r = await call(users.ed, "POST", "regions", { name: "BNI Surat" });
  assert.equal(r.status, 201);
  assert.deepEqual(r.body.region, { id: "surat", label: "BNI Surat" });
  assert.deepEqual(fake.read("meta", "config").regions, [{ id: "surat", label: "BNI Surat" }]);
  assert.equal((await call(users.office, "POST", "regions", { name: "surat" })).status, 409, "the same name");
  assert.equal((await call(users.office, "POST", "regions", { name: "Ahmedabad" })).status, 409);
  assert.ok(fake.all("activityLog").some(a => a.action === "region_added" && a.details.region === "BNI Surat"));
});

test("a new region's chapters are its own: Ahmedabad's Area Director does not get them", async () => {
  await call(users.office, "POST", "regions", { name: "BNI Surat" });
  assert.equal((await call(users.ed, "POST", "chapters", { name: "Sigma", day: "Monday", area: "surat" })).status, 201);
  const snap = await call(users.ad, "GET", "snapshot");
  assert.ok(!snap.body.collections.chapters.some(c => c.name === "Sigma"), "not in Ahmedabad");
  assert.ok((await call(users.ed, "GET", "snapshot")).body.collections.chapters.some(c => c.name === "Sigma"));
  const dir = await call(null, "GET", "auth/login-directory");
  assert.ok(dir.body.regions.some(x => x.id === "surat" && x.label === "BNI Surat" && x.chapters === 1), "on the sign-in page once it has a chapter");
  // Its own Area Director and region settings.
  assert.equal((await call(users.ed, "POST", "members", { name: "Sunil Surat", role: "ad", area: "surat", pin: "482915" })).status, 201);
  assert.equal((await call(users.ed, "PUT", "meta/config", { regionSettings: { surat: { memberGoal: 300 } } })).status, 200);
});
