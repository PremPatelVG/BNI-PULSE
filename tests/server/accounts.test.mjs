// Settings > Accounts on the server: PIN rules, the first-sign-in PIN choice, Reset PIN
// (which unlocks a locked account), switching accounts off and on, and changing your own
// PIN. Made-up chapters and people (Alpha / Beta / Gamma).
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import * as fake from "../helpers/fake-firestore.mjs";
import { seedRegion, users, call, PIN, OFFICE_PIN, tokenFor } from "../helpers/region.mjs";
import { pinProblem, routeApi } from "../../src/api/handlers.js";

beforeEach(seedRegion);
const login = (memberId, pin, ip = "198.51.100.9") => call(null, "POST", "auth/login", { memberId, pin }, { ip });
const asToken = async (token, method, path, body) => {
  try {
    const r = await routeApi({ method, segments: path.split("/"), body, authorization: "Bearer " + token, query: {}, ip: "198.51.100.9" });
    return { status: r.status, body: r.body };
  } catch (e) { return { status: e.status || 500, error: e.message }; }
};

test("new PINs: 6 to 8 digits and not an easy guess", () => {
  for (const p of ["12345", "123456789", "12a456", "111111", "000000", "123456", "654321", "890123", "121212", "123123", "45674567", "112233"]) {
    assert.ok(pinProblem(p), p + " is refused");
  }
  for (const p of ["482915", "5930271", "64029183", "432100", "777123"]) assert.equal(pinProblem(p), "", p + " is fine");
});

test("a new account starts with a PIN it must replace at its first sign-in; until then nothing else works", async () => {
  assert.equal((await call(users.ad, "POST", "members", { name: "Nina New", role: "dc", chapter: "Gamma", chapters: ["Gamma"], pin: "111111" })).status, 400);
  const made = await call(users.ad, "POST", "members", { name: "Nina New", role: "dc", chapter: "Gamma", chapters: ["Gamma"], pin: "482915", mustChangePin: false, pinChangedAt: "2999-01-01T00:00:00Z" });
  assert.equal(made.status, 201);
  const id = made.body.member.id;
  assert.equal(fake.read("members", id).mustChangePin, true, "the browser cannot skip it");
  assert.notEqual(fake.read("members", id).pinChangedAt, "2999-01-01T00:00:00Z", "nor set the PIN date");

  const signed = await login(id, "482915");
  assert.equal(signed.status, 200);
  assert.equal(signed.body.mustChangePin, true);
  const token = signed.body.token;
  assert.equal((await asToken(token, "GET", "snapshot")).status, 403, "nothing but choosing a PIN");
  assert.equal((await asToken(token, "POST", "auth/change-pin", { currentPin: "000000", newPin: "593027" })).status, 401);
  assert.equal((await asToken(token, "POST", "auth/change-pin", { currentPin: "482915", newPin: "123456" })).status, 400);
  assert.equal((await asToken(token, "POST", "auth/change-pin", { currentPin: "482915", newPin: "482915" })).status, 400, "a different PIN");
  const changed = await asToken(token, "POST", "auth/change-pin", { currentPin: "482915", newPin: "593027" });
  assert.equal(changed.status, 200);
  assert.ok(changed.body.token);
  assert.equal(fake.read("members", id).mustChangePin, false);
  assert.equal((await asToken(changed.body.token, "GET", "snapshot")).status, 200);
  assert.equal((await login(id, "593027")).body.mustChangePin, false);
  assert.ok(fake.all("activityLog").some(a => a.action === "pin_changed"));
});

test("Reset PIN: a temporary PIN, the next sign-in must replace it, and a locked account is unlocked", async () => {
  // dc-alpha is locked after wrong PINs, from two networks.
  const until = new Date(Date.now() + 3600e3).toISOString();
  fake.seed("loginThrottle", "acct_dc-alpha", { failures: 30, lockedUntil: until });
  fake.seed("loginThrottle", "acctip_abc_dc-alpha", { accountId: "dc-alpha", failures: 6, lockedUntil: until });
  fake.seed("loginThrottle", "acctip_abc_dc-beta", { accountId: "dc-beta", failures: 6, lockedUntil: until });
  assert.equal((await login("dc-alpha", PIN)).status, 429, "locked");

  assert.equal((await call(users.ad, "POST", "members/dc-alpha/reset-pin", { pin: "123456" })).status, 400, "not an easy PIN");
  assert.equal((await call(users.ad, "POST", "members/dc-alpha/reset-pin", { pin: "640291" })).status, 200);
  assert.equal(fake.read("loginThrottle", "acct_dc-alpha"), undefined);
  assert.equal(fake.read("loginThrottle", "acctip_abc_dc-alpha"), undefined);
  assert.ok(fake.read("loginThrottle", "acctip_abc_dc-beta"), "other accounts' records stay");
  const r = await login("dc-alpha", "640291");
  assert.deepEqual([r.status, r.body.mustChangePin], [200, true]);
  assert.equal((await login("dc-alpha", PIN)).status, 401, "the old PIN no longer works");
  assert.ok(fake.all("activityLog").some(a => a.action === "pin_reset" && a.details.memberName === "Dev Alpha"));
});

test("Reset PIN: who may reset whose PIN", async () => {
  const reset = (u, id) => call(u, "POST", `members/${id}/reset-pin`, { pin: "593027" });
  assert.equal((await reset(users.srdc, "sa-alpha")).status, 200, "a Senior Director, their chapters' accounts");
  assert.equal((await reset(users.srdc, "dc-beta")).status, 403, "not another chapter's");
  assert.equal((await reset(users.dcAlpha, "sa-alpha")).status, 403, "not a Chapter Director");
  assert.equal((await reset(users.ad, "ed-1")).status, 403, "the ED's PIN only by the BNI Office");
  assert.equal((await reset(users.ed, "ed-1")).status, 400, "your own: use Change PIN");
  assert.equal((await reset(users.office, "ed-1")).status, 200);
  assert.equal((await reset(users.ad, "no-such")).status, 404);
});

test("switching an account off: no sign-in, its sessions end, it leaves the sign-in list; on again restores it", async () => {
  const session = tokenFor(users.dcAlpha);
  assert.equal((await call(users.ad, "POST", "members", { id: "dc-alpha", name: "Dev Alpha", role: "dc", chapter: "Alpha", chapters: ["Alpha"], active: false })).status, 201);
  assert.equal(fake.read("members", "dc-alpha").active, false);
  assert.equal(fake.read("members", "dc-alpha").pinHash.length > 20, true, "nothing else about it changes");
  const r = await login("dc-alpha", PIN);
  assert.equal(r.status, 403);
  assert.match(r.error, /switched off/);
  assert.equal((await asToken(session.replace(/^Bearer /, ""), "GET", "snapshot")).status, 401);
  const dir = await call(null, "GET", "auth/login-directory");
  assert.ok(!dir.body.members.some(m => m.id === "dc-alpha"));
  await call(users.ad, "POST", "members", { id: "dc-alpha", name: "Dev Alpha", role: "dc", chapter: "Alpha", chapters: ["Alpha"], active: true });
  assert.equal((await login("dc-alpha", PIN)).status, 200);
  assert.equal((await call(users.ad, "POST", "members", { id: "dc-alpha", name: "Dev Alpha", role: "dc", active: "no" })).status, 400);
});

test("nobody switches off or removes their own account", async () => {
  assert.equal((await call(users.ad, "POST", "members", { id: "ad-1", name: "Arun Area", role: "ad", active: false })).status, 400);
  assert.equal((await call(users.ad, "DELETE", "members/ad-1")).status, 400);
  assert.equal((await call(users.ed, "DELETE", "members/ed-1")).status, 400);
  assert.ok(fake.read("members", "ad-1") && fake.read("members", "ed-1"));
});

test("the BNI Office changes its own PIN with its current one", async () => {
  assert.equal((await call(users.office, "POST", "auth/change-pin", { currentPin: "000000", newPin: "593027" })).status, 401);
  const r = await call(users.office, "POST", "auth/change-pin", { currentPin: OFFICE_PIN, newPin: "593027" });
  assert.equal(r.status, 200);
  assert.equal((await login("__srdc__", "593027")).status, 200);
  assert.equal((await login("__srdc__", OFFICE_PIN, "198.51.100.10")).status, 401);
});
