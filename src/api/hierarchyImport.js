// Settings > Import hierarchy: loads chapters and who runs them from a hierarchy sheet in
// one go. The browser reads the Excel file and sends its rows; this works out what would
// change (a preview, saving nothing) or applies it.
//
// Matching is by name within the region, ignoring case, spaces and dots. An existing
// chapter keeps its history, targets and opening count - only what the file names is
// updated. A Senior Director or Chapter Director named in the file is matched to an
// account of that post; someone not found gets a new login of that post with the starting
// PIN, which they must change at their first sign-in. A chapter's named leader / Chapter
// Director gets the chapter and anyone else in that post loses it. Running it again
// updates rather than duplicates.
import bcrypt from "bcryptjs";
import { getDb } from "../firebaseAdmin.js";
import { invalidateSnapshotCache, writeActivity } from "../services/firestore.js";
import { badRequest, forbidden, isAreaDirector, isKnownArea, isRegionWide, areaOf } from "../services/scope.js";
import { pinProblem } from "../services/pins.js";

const MAX_ROWS = 400;
const DAYS = new Set(["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]);
const key = name => String(name || "").toLowerCase().replace(/^bni\s+/, "").replace(/\./g, "").replace(/\s+/g, " ").trim();
const clean = v => String(v ?? "").replace(/\s+/g, " ").trim();
const slug = v => key(v).replace(/&/g, " and ").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "x";
const chaptersOf = m => [...new Set([...(m.chapters || []), m.chapter].filter(Boolean))];

function dayOf(value) {
  const v = clean(value).toLowerCase();
  if (!v) return "";
  const d = [...DAYS].find(x => x.toLowerCase() === v || x.toLowerCase().slice(0, 3) === v.slice(0, 3));
  return d || null;
}
function dateOf(value) {
  const v = clean(value);
  if (!v) return "";
  return /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null;
}
function wholeOf(value) {
  const v = clean(value);
  if (v === "") return null;
  return /^\d+$/.test(v) ? Number(v) : NaN;
}

// Checks and tidies the rows the browser read from the file.
function cleanRows(rows, area) {
  if (!Array.isArray(rows) || !rows.length) throw badRequest("The file has no chapter rows");
  if (rows.length > MAX_ROWS) throw badRequest(`At most ${MAX_ROWS} chapters in one import`);
  const out = new Map();
  rows.forEach((r, i) => {
    const chapter = clean(r?.chapter).replace(/^bni\s+/i, "");
    if (!chapter) return;
    const line = `Row ${i + 1} (${chapter})`;
    const day = dayOf(r.day);
    if (day === null) throw badRequest(`${line}: "${clean(r.day)}" is not a day of the week`);
    const launchDate = dateOf(r.launchDate);
    if (launchDate === null) throw badRequest(`${line}: the launch date must be a date`);
    const target = wholeOf(r.target), openingMembers = wholeOf(r.openingMembers);
    if (Number.isNaN(target) || Number.isNaN(openingMembers)) throw badRequest(`${line}: target and opening members must be whole numbers`);
    const row = {
      chapter, area, team: clean(r.team).slice(0, 40), day, launchDate, target, openingMembers,
      srdc: clean(r.srdc), dc: clean(r.dc), srdcPhone: clean(r.srdcPhone).slice(0, 20), dcPhone: clean(r.dcPhone).slice(0, 20)
    };
    if (out.has(key(chapter)) && JSON.stringify(out.get(key(chapter))) !== JSON.stringify(row)) throw badRequest(`${chapter} is in the file twice with different details`);
    out.set(key(chapter), row);
  });
  if (!out.size) throw badRequest("The file has no chapter rows");
  return [...out.values()];
}

export async function hierarchyImport(user, body) {
  if (!isAreaDirector(user)) throw forbidden("Only an Area Director, the Executive Director or the BNI Office account can import a hierarchy");
  const area = body?.area;
  if (!isKnownArea(area)) throw badRequest("Choose the region to import into");
  if (!isRegionWide(user) && area !== user.area) throw forbidden("You can only import into your own region");
  const rows = cleanRows(body?.rows, area);
  const apply = body?.apply === true;

  const db = getDb();
  const [chapterDocs, memberDocs] = await Promise.all([db.collection("chapters").get(), db.collection("members").get()]);
  const chapters = chapterDocs.docs.map(d => ({ id: d.id, ref: d.ref, ...d.data() }));
  const members = memberDocs.docs.map(d => ({ id: d.id, ref: d.ref, ...d.data() }));
  const regionChapters = chapters.filter(c => areaOf(c) === area);
  const chapterByKey = new Map(regionChapters.map(c => [key(c.name), c]));
  const takenChapter = new Set(chapters.map(c => key(c.name)));
  const areaOfChapter = name => { const c = chapters.find(x => x.name === name); return c ? areaOf(c) : null; };
  // A person is matched to an active account of the same post in this region (or one with
  // no chapter yet).
  const inRegion = m => { const chs = chaptersOf(m); return !chs.length || chs.some(n => areaOfChapter(n) === area); };
  const findAccount = (name, roles) => members.find(m => m.active !== false && roles.includes(m.role) && key(m.name) === key(name) && inRegion(m));

  const plan = { area, newChapters: [], updatedChapters: [], newAccounts: [], rows: [] };
  const newPeople = new Map();   // role|key -> { name, role, phone }
  for (const r of rows) {
    const existing = chapterByKey.get(key(r.chapter));
    if (!existing && takenChapter.has(key(r.chapter))) throw badRequest(`${r.chapter} already exists in another region`);
    if (!existing && !r.day) throw badRequest(`${r.chapter} is a new chapter: the file needs its meeting day`);
    const fields = {};
    if (r.team && r.team !== (existing?.team || "")) fields.team = r.team;
    if (r.day && r.day !== existing?.day) fields.day = r.day;
    if (r.target != null && r.target !== existing?.target) fields.target = r.target;
    // An existing chapter keeps its opening count (its weekly history is counted from it).
    if (r.openingMembers != null && (!existing || existing.openingMembers == null)) fields.openingMembers = r.openingMembers;
    if (r.launchDate && r.launchDate !== (existing?.launchDate || "")) fields.launchDate = r.launchDate;
    const leader = r.srdc ? findAccount(r.srdc, ["srdc"]) : null;
    const director = r.dc ? findAccount(r.dc, ["dc", "cd"]) : null;
    if (r.srdc && !leader) newPeople.set("srdc|" + key(r.srdc), { name: r.srdc, role: "srdc", phone: r.srdcPhone });
    if (r.dc && !director) newPeople.set("dc|" + key(r.dc), { name: r.dc, role: "dc", phone: r.dcPhone });
    const name = existing ? existing.name : r.chapter;
    const leaderNow = members.filter(m => m.active !== false && m.role === "srdc" && chaptersOf(m).includes(name)).map(m => key(m.name));
    const directorNow = members.filter(m => m.active !== false && (m.role === "dc" || m.role === "cd") && chaptersOf(m).includes(name)).map(m => key(m.name));
    const leaderChange = Boolean(r.srdc) && !(leaderNow.length === 1 && leaderNow[0] === key(r.srdc));
    const directorChange = Boolean(r.dc) && !(directorNow.length === 1 && directorNow[0] === key(r.dc));
    if (!existing) plan.newChapters.push(name);
    else if (Object.keys(fields).length || leaderChange || directorChange) plan.updatedChapters.push({ name, fields: Object.keys(fields), leader: leaderChange, director: directorChange });
    plan.rows.push({ chapter: name, team: r.team, day: r.day || existing?.day || "", srdc: r.srdc, dc: r.dc, status: !existing ? "new" : (Object.keys(fields).length || leaderChange || directorChange) ? "update" : "same", _fields: fields, _existing: existing, _leaderChange: leaderChange, _directorChange: directorChange });
  }
  plan.newAccounts = [...newPeople.values()].map(p => ({ name: p.name, role: p.role }));
  const preview = { ...plan, rows: plan.rows.map(({ _fields, _existing, _leaderChange, _directorChange, ...r }) => r) };
  if (!apply) return { preview };

  // Apply. New accounts need a starting PIN (checked by the caller with the PIN rules).
  const pin = String(body?.startingPin ?? "");
  if (plan.newAccounts.length) {
    const problem = pinProblem(pin);
    if (problem) throw badRequest("Starting PIN for the new accounts: " + problem);
  }
  const pinHash = plan.newAccounts.length ? await bcrypt.hash(pin, 12) : "";
  const now = new Date().toISOString();
  const writes = [];   // [ref, data, merge] - committed in batches below the 500-write limit
  const byId = new Map(members.map(m => [m.id, m]));
  const usedIds = new Set(members.map(m => m.id));
  const created = new Map();   // role|key -> member
  for (const [k, p] of newPeople) {
    let id = `${p.role}-${slug(p.name)}`, n = 2;
    while (usedIds.has(id)) id = `${p.role}-${slug(p.name)}-${n++}`;
    usedIds.add(id);
    const m = { id, ref: db.collection("members").doc(id), name: p.name, role: p.role, chapter: "", chapters: [], reportsTo: "", pinHash, pinChangedAt: now, mustChangePin: true, ...(p.phone ? { phone: p.phone } : {}) };
    created.set(k, m); byId.set(id, m); members.push(m);
  }
  const touched = new Set();
  const give = (m, name) => { const chs = chaptersOf(m); if (!chs.includes(name)) { m.chapters = [...chs, name]; m.chapter = m.chapter || name; touched.add(m.id); } };
  const take = (m, name) => { const chs = chaptersOf(m); if (chs.includes(name)) { m.chapters = chs.filter(c => c !== name); m.chapter = m.chapters[0] || ""; touched.add(m.id); } };
  let order = Math.max(0, ...chapters.map(c => +c.order || 0));
  for (const row of plan.rows) {
    const r = rows.find(x => key(x.chapter) === key(row.chapter)) || {};
    const name = row.chapter;
    const ref = row._existing ? row._existing.ref : db.collection("chapters").doc(name);
    const data = row._existing ? { ...row._fields } : { name, area, day: r.day || "Tuesday", tenure: "apr", target: r.target || 0, order: ++order, ...(r.team ? { team: r.team } : {}), ...(r.openingMembers != null ? { openingMembers: r.openingMembers } : {}), ...(r.launchDate ? { launchDate: r.launchDate } : {}) };
    const leader = r.srdc ? (findAccount(r.srdc, ["srdc"]) || created.get("srdc|" + key(r.srdc))) : null;
    const director = r.dc ? (findAccount(r.dc, ["dc", "cd"]) || created.get("dc|" + key(r.dc))) : null;
    if (leader && (row._leaderChange || !row._existing)) {
      members.filter(m => m.role === "srdc" && m.id !== leader.id).forEach(m => take(m, name));
      give(leader, name);
      data.seniorDirector = leader.name; data.seniorDirectorId = leader.id;
    }
    if (director && (row._directorChange || !row._existing)) {
      members.filter(m => (m.role === "dc" || m.role === "cd") && m.id !== director.id).forEach(m => take(m, name));
      give(director, name);
    }
    if (leader) {
      // The chapter's Chapter Director and SA accounts report to its leader.
      members.filter(m => ["dc", "cd", "sa1", "sa2"].includes(m.role) && chaptersOf(m).includes(name)).forEach(m => {
        const map = { ...(m.chapterReportsTo || {}), [name]: leader.name };
        if (JSON.stringify(map) !== JSON.stringify(m.chapterReportsTo || {})) { m.chapterReportsTo = map; m.reportsTo = [...new Set(Object.values(map).filter(Boolean))].join("; "); touched.add(m.id); }
      });
    }
    if (Object.keys(data).length) writes.push([ref, data, Boolean(row._existing)]);
  }
  for (const m of created.values()) touched.add(m.id);
  for (const id of touched) {
    const { id: _id, ref, ...data } = byId.get(id);
    writes.push([ref, data, false]);
  }
  for (let i = 0; i < writes.length; i += 400) {
    const batch = db.batch();
    writes.slice(i, i + 400).forEach(([ref, data, merge]) => batch.set(ref, data, merge ? { merge: true } : undefined));
    await batch.commit();
  }
  invalidateSnapshotCache(["chapters", "members"]);
  await writeActivity(user, "hierarchy_imported", { region: area, chaptersCreated: plan.newChapters.length, chaptersUpdated: plan.updatedChapters.length, accountsCreated: plan.newAccounts.length }, { area });
  return { preview, done: { chaptersCreated: plan.newChapters.length, chaptersUpdated: plan.updatedChapters.length, accountsCreated: plan.newAccounts.length } };
}
