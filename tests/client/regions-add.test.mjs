// Settings > Region > Add region on the page: the BNI Office adds one, it opens, and the
// region list and header switch show it. The app-install help is in the account menu.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import * as fake from "../helpers/fake-firestore.mjs";
import { seedRegion, users } from "../helpers/region.mjs";
import { loadPage } from "../helpers/page.mjs";
import { invalidateSnapshotCache, publishCacheStamps } from "../../src/services/firestore.js";

beforeEach(async () => {
  await seedRegion();
  fake.seed("chapters", "Kappa", { name: "Kappa", day: "Tuesday", order: 10, area: "north-gujarat" });
  invalidateSnapshotCache(); await publishCacheStamps();
});

test("the BNI Office adds a region from Settings > Region; it opens there, empty", async () => {
  const page = loadPage(); await page.signIn(users.office); await page.loadData();
  let html = await page.run(`S.tab='settings';S.setSection='region';renderSettings();return document.getElementById('tab-settings').innerHTML;`);
  assert.match(html, /onclick="openAddRegion\(\)"/);
  await page.run(`openAddRegion();`);
  page.el("arName").value = "BNI Surat";
  await page.run(`await addRegion();`);
  assert.deepEqual(fake.read("meta", "config").regions, [{ id: "surat", label: "BNI Surat" }]);
  assert.equal(await page.run(`return areaView();`), "surat");
  html = await page.run(`return document.getElementById('tab-settings').innerHTML;`);
  assert.match(html, /id="rsName" maxlength="40" value="BNI Surat"/, "its Region settings are open");
  assert.match(html, /BNI Surat<\/span><\/div><div class="st-pmeta">0 chapters/);
  assert.match(await page.run(`renderAreaSwitch();return document.getElementById('areaSwitch').innerHTML;`), />BNI Surat</);
});

test("a region the page has not heard of is never shown as Ahmedabad's", async () => {
  const page = loadPage();
  assert.equal(await page.run(`return areaOf({area:'somewhere'});`), "somewhere");
  assert.equal(await page.run(`return areaOf({});`), "ahmedabad");
  assert.equal(await page.run(`return areaInfo('somewhere').label;`), "somewhere");
});

test("the account menu offers Change PIN, Install app and Sign out; the app can be installed", async () => {
  const fs = await import("node:fs");
  const src = fs.readFileSync(new URL("../../index.html", import.meta.url), "utf8");
  assert.match(src, /<div class="umenu hidden" id="userMenu" role="menu">[\s\S]*Change PIN[\s\S]*Install app[\s\S]*Sign out/);
  assert.match(src, /<link rel="manifest" href="\/vendor\/app\.webmanifest">/);
  const manifest = JSON.parse(fs.readFileSync(new URL("../../vendor/app.webmanifest", import.meta.url), "utf8"));
  assert.equal(manifest.display, "standalone");
  assert.deepEqual(manifest.icons.map(i => i.sizes), ["192x192", "512x512"]);
  assert.ok(manifest.icons.every(i => fs.existsSync(new URL("../.." + i.src, import.meta.url))), "the icons exist");
});
