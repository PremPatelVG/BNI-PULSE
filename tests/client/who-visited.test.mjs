// "Who Visited the Chapter" in Data Entry for a chapter whose Chapter Director also runs
// another chapter: the Director is listed in both chapters, whoever fills the entry.
// Made-up chapters and people.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import * as fake from "../helpers/fake-firestore.mjs";
import { seedRegion, users, PIN } from "../helpers/region.mjs";
import { loadPage } from "../helpers/page.mjs";
import { invalidateSnapshotCache, publishCacheStamps } from "../../src/services/firestore.js";

beforeEach(async () => {
  await seedRegion();
  // Mira directs Gamma and Beta; her account is filed under Gamma (her first chapter).
  fake.seed("members", "dc-multi", { name: "Mira Multi", role: "dc", chapter: "Gamma", chapters: ["Gamma", "Beta"], pinHash: bcrypt.hashSync(PIN, 4) });
  invalidateSnapshotCache(); await publishCacheStamps();
});
const visitors = async (user, chapter) => {
  const page = loadPage(); await page.signIn(user); await page.loadData();
  return page.run(`return visitorOptions('${chapter}').map(o=>o.name);`);
};

test("the Director of two chapters is in Who Visited for their second chapter too", async () => {
  // Beta's SA fills Beta's entry: the Director's account used to be missing there.
  assert.ok((await visitors(users.saBeta, "Beta")).includes("Mira Multi (Chapter Director (CD/DC))"));
  assert.ok((await visitors(users.dcBeta, "Beta")).includes("Mira Multi (Chapter Director (CD/DC))"));
  // Beta's Senior Director (who does not oversee Gamma) sees her too.
  assert.ok((await visitors(users.srdcBeta, "Beta")).includes("Mira Multi (Chapter Director (CD/DC))"));
  // And in her first chapter, as before.
  assert.ok((await visitors(users.srdc, "Gamma")).includes("Mira Multi (Chapter Director (CD/DC))"));
});

test("an SA still receives only the accounts of its own chapters", async () => {
  const page = loadPage(); await page.signIn(users.saAlpha); await page.loadData();
  const ids = await page.run(`return S.members.map(m=>m.id);`);
  assert.ok(!ids.includes("dc-multi"), "Mira runs Gamma and Beta, not Alpha");
  assert.ok(!ids.includes("dc-beta") && !ids.includes("sa-beta"));
  assert.ok(ids.includes("dc-alpha"));
});
