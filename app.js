import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { SUPABASE_URL, SUPABASE_ANON_KEY, GOOGLE_CLIENT_ID } from "./config.js";
import * as GC from "./classroom.js";
import { SAMPLE_TURN_INS } from "./seed.js";

const db = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
const app = document.getElementById("app");
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const words = (t) => (t.trim().match(/\S+/g) || []).length;
const pct = (x) => (x == null ? "" : Math.round(x * 100) + "%");
const bucket = (s) => s.ai_share == null ? "none" : (s.prediction === "AI" || s.ai_share >= 0.6) ? "ai" : (s.prediction === "Mixed" || s.ai_share >= 0.15) ? "mix" : "hum";
const label = { ai: "Likely AI", mix: "Mixed", hum: "Human", none: "Not checked" };
function toast(m) { const t = document.getElementById("toast"); t.textContent = m; t.style.display = "block"; clearTimeout(toast.t); toast.t = setTimeout(() => (t.style.display = "none"), 2400); }

// Live Supabase usage counters shown in the header.
const usage = { db: 0, fn: 0, rt: 0 };
function bump(k, n = 1) {
  usage[k] += n;
  const el = document.getElementById("u-" + k);
  if (!el) return;
  el.querySelector("b").textContent = usage[k];
  el.classList.remove("tick"); void el.offsetWidth; el.classList.add("tick");
}

// ---------- Supabase Auth: teacher signs in with Google ----------
const GOOGLE_SCOPES = "https://www.googleapis.com/auth/classroom.courses.readonly https://www.googleapis.com/auth/classroom.coursework.students.readonly https://www.googleapis.com/auth/classroom.rosters.readonly https://www.googleapis.com/auth/drive.readonly";
let session = null;
async function signInWithGoogle() {
  const { error } = await db.auth.signInWithOAuth({
    provider: "google",
    options: { redirectTo: location.origin + location.pathname, scopes: GOOGLE_SCOPES, queryParams: { access_type: "offline", prompt: "consent" } },
  });
  if (error) toast(error.message);
}
function renderUser() {
  const box = document.getElementById("user"), badge = document.getElementById("u-auth");
  const u = session?.user, meta = u?.user_metadata || {};
  if (badge) badge.innerHTML = u ? "Auth <b>●</b> signed in" : "Auth <b>○</b> guest";
  if (!box) return;
  box.innerHTML = u
    ? `${meta.avatar_url ? `<img src="${esc(meta.avatar_url)}" alt="" referrerpolicy="no-referrer">` : ""}<span>${esc(meta.full_name || u.email)}</span><button id="signout">Sign out</button>`
    : `<button id="signin">Sign in with Google</button>`;
  const so = document.getElementById("signout"); if (so) so.onclick = async () => { await db.auth.signOut(); GC.setToken(null); location.hash = "#/"; route(); };
  const si = document.getElementById("signin"); if (si) si.onclick = signInWithGoogle;
}

let state = { assignment: null, subs: [], selected: null, selWin: null, channel: null };

// ---------- Routing ----------
async function route() {
  const [, kind, id, sub] = location.hash.split("/");
  if (state.channel) { db.removeChannel(state.channel); state.channel = null; }
  if (kind === "a" && id) return showAssignment(id, sub);
  return showHome();
}
window.addEventListener("hashchange", route);

// ---------- Home: start from Google Classroom ----------
async function showHome() {
  if (!session && sessionStorage.getItem("guest") !== "1") {
    app.innerHTML = `<div class="card hero" style="text-align:center;padding:56px 32px">
      <h1>Grade the stack. Know who to talk to.</h1>
      <p class="muted" style="font-size:16px;max-width:560px;margin:10px auto 0">Sign in with your school Google account. ClassCheck pulls in your Classroom assignments, checks every essay with Pangram, and shows you who to talk to first.</p>
      <div style="margin-top:22px"><button class="primary big" id="landing-signin">Sign in with Google</button></div>
      <p style="margin-top:14px"><a href="#" id="guest">Continue without signing in</a></p></div>`;
    document.getElementById("landing-signin").onclick = signInWithGoogle;
    document.getElementById("guest").onclick = (e) => { e.preventDefault(); sessionStorage.setItem("guest", "1"); showHome(); };
    return;
  }
  const { data: list, error } = await db.from("assignments").select("id,title,due_date,created_at").order("created_at", { ascending: false });
  if (error) return fatal(error);
  app.innerHTML = `
    <div class="card hero">
      <h1>Which assignment are you grading?</h1>
      <p class="muted" style="font-size:16px;max-width:560px">Pick one from Google Classroom. ClassCheck pulls in the turned-in Docs, checks the whole class with Pangram, and shows you who to talk to first.</p>
      <div style="margin-top:18px;display:flex;gap:14px;align-items:center;flex-wrap:wrap">
        <button class="primary big" id="pickgc">Pick an assignment from Google Classroom</button>
        <a href="#" id="sample">or try it with a sample class</a>
      </div>
    </div>
    ${list.length ? `<div class="card list"><h2>Recently graded</h2>${list.map((a) => `<a class="item" href="#/a/${a.id}"><span>${esc(a.title)}</span><span class="muted">${a.due_date ? "Due " + esc(a.due_date) : ""}</span></a>`).join("")}</div>` : ""}`;
  document.getElementById("pickgc").onclick = () => openPicker(async (c, w, found) => {
    const due = w.dueDate ? `${w.dueDate.year}-${String(w.dueDate.month).padStart(2, "0")}-${String(w.dueDate.day).padStart(2, "0")}` : null;
    const { data: a, error } = await db.from("assignments").insert({ title: w.title, instructions: w.description || `${c.name}${c.section ? " · " + c.section : ""}`, points: w.maxPoints || 100, due_date: due }).select().single();
    if (error) throw error;
    bump("db");
    if (found.length) {
      const { data, error: e2 } = await db.from("submissions").insert(found.map((f) => ({ assignment_id: a.id, student_name: f.student_name, body: f.body, word_count: words(f.body) }))).select();
      if (e2) throw e2;
      bump("db", data.length);
    }
    location.hash = `#/a/${a.id}`;
    toast(found.length ? `Imported ${found.length} essays from ${c.name}` : "No turned-in Docs yet. Use Simulate turn-ins to try it.");
  });
  document.getElementById("sample").onclick = async (e) => {
    e.preventDefault();
    const { data: a, error } = await db.from("assignments").insert({ title: "Describe a place that shaped you", instructions: "Sample class · 300 to 500 words. Use specific details. AI tools are not allowed for drafting.", points: 100 }).select().single();
    if (error) return toast(error.message);
    bump("db");
    state.assignment = a; state.subs = []; state.selected = null;
    await seed();
    location.hash = `#/a/${a.id}`;
  };
}
const val = (id) => document.getElementById(id).value.trim();

// ---------- Slices 2 + 3: submissions and Pangram check ----------
async function showAssignment(id, subId) {
  const [{ data: a, error: e1 }, { data: subs, error: e2 }] = await Promise.all([
    db.from("assignments").select("*").eq("id", id).single(),
    db.from("submissions").select("*").eq("assignment_id", id),
  ]);
  if (e1 || e2) return fatal(e1 || e2);
  state.assignment = a; state.subs = subs; state.selected = subId || null; state.selWin = null;
  state.channel = db.channel("subs-" + id)
    .on("postgres_changes", { event: "*", schema: "public", table: "submissions", filter: `assignment_id=eq.${id}` }, (p) => {
      if (p.eventType === "DELETE") state.subs = state.subs.filter((s) => s.id !== p.old.id);
      else { const i = state.subs.findIndex((s) => s.id === p.new.id); i >= 0 ? (state.subs[i] = p.new) : state.subs.push(p.new); }
      bump("rt");
      render();
    })
    .subscribe();
  render();
}

function banner(subs) {
  if (!subs.length || subs.some((s) => s.ai_share == null)) return "";
  const flagged = subs.filter((s) => bucket(s) === "ai" || bucket(s) === "mix").sort((a, b) => b.ai_share - a.ai_share);
  if (!flagged.length) return `<div class="banner ok"><div class="big-n">0</div><div><b>No essays look AI-written.</b><div class="muted">All ${subs.length} read as human. Grade as usual.</div></div></div>`;
  return `<div class="banner alert"><div class="big-n">${flagged.length}<span style="font-size:20px;color:var(--muted)">/${subs.length}</span></div>
    <div><b>${flagged.length === 1 ? "1 essay shows" : flagged.length + " essays show"} signs of AI. Talk to these students first:</b>
    <div class="who">${flagged.map((s) => `<a href="#/a/${state.assignment.id}/${s.id}">${esc(s.student_name)} · ${pct(s.ai_share)}</a>`).join("")}</div></div></div>`;
}

function render() { state.selected ? renderGrade() : renderList(); }

function renderList() {
  const a = state.assignment;
  const subs = state.subs.slice().sort((x, y) => (y.ai_share ?? -1) - (x.ai_share ?? -1) || x.student_name.localeCompare(y.student_name));
  const n = (b) => subs.filter((s) => bucket(s) === b).length;
  const total = subs.length || 1;
  const unchecked = subs.filter((s) => ["turned_in", "check_failed"].includes(s.status)).length;
  const checking = subs.some((s) => s.status === "checking");
  app.innerHTML = `
    <p><a href="#/">← Assignments</a></p>
    <h1>${esc(a.title)}</h1>
    <p class="muted">${a.points} points${a.due_date ? " · Due " + esc(a.due_date) : ""}</p>
    ${a.instructions ? `<div class="card">${esc(a.instructions)}</div>` : ""}
    ${banner(subs)}
    <div class="card">
      <div class="row" style="justify-content:space-between">
        <h2 style="margin:0">Student work · ${subs.length} turned in</h2>
        <div style="flex:0 0 auto; display:flex; gap:8px">
          ${GOOGLE_CLIENT_ID ? '<button id="gc">Import from Google Classroom</button>' : ""}
          <button id="seed">Simulate turn-ins</button>
          <button class="primary ${unchecked && !checking ? "big" : ""}" id="check" ${!unchecked || checking ? "disabled" : ""}>${checking ? '<span class="spin"></span> Checking…' : (unchecked ? `Check ${unchecked} with Pangram` : "All checked")}</button>
        </div>
      </div>
      ${subs.length ? `<div class="bar"><i class="" style="width:${n("ai") / total * 100}%;background:#e2574c"></i><i style="width:${n("mix") / total * 100}%;background:#f0a43a"></i><i style="width:${n("hum") / total * 100}%;background:#3bab7c"></i></div>
      <p class="muted">${n("ai")} likely AI · ${n("mix")} mixed · ${n("hum")} human · ${n("none")} not checked</p>` : ""}
      <table><thead><tr><th>Student</th><th>Words</th><th>AI check</th><th class="num">AI share</th><th>Grade</th><th></th></tr></thead><tbody>
      ${subs.map((s) => `<tr class="click ${state.justDone?.has(s.id) ? "pop" : ""}" data-id="${s.id}">
          <td><b>${esc(s.student_name)}</b>${s.flagged_for_talk ? ' <span class="tag t-ai">Talk to student</span>' : ""}</td>
          <td>${s.word_count}</td>
          <td>${s.status === "checking" ? '<span class="spin"></span> Checking' : s.status === "check_failed" ? `<span class="err">${esc(s.check_error || "Failed")}</span>` : `<span class="tag t-${bucket(s)}">${label[bucket(s)]}</span>`}</td>
          <td class="num"><b>${pct(s.ai_share)}</b></td>
          <td>${s.grade != null ? `${s.grade}/${a.points}` : '<span class="muted">—</span>'}</td>
          <td class="muted">${s.status === "returned" ? "Returned" : ""}</td></tr>`).join("") || `<tr><td colspan="6" class="muted">No work turned in yet. Click "Simulate turn-ins" to add sample essays.</td></tr>`}
      </tbody></table>
      <div class="note">Pangram's result is a signal to start a conversation, not proof. Sample essays: human ones are public-domain excerpts, AI ones were written by Claude.</div>
    </div>`;
  document.getElementById("seed").onclick = seed;
  const gc = document.getElementById("gc"); if (gc) gc.onclick = importClassroom;
  document.getElementById("check").onclick = checkAll;
  app.querySelectorAll("tr.click").forEach((tr) => (tr.onclick = () => (location.hash = `#/a/${a.id}/${tr.dataset.id}`)));
}

async function seed() {
  const rows = SAMPLE_TURN_INS.map((s) => ({ assignment_id: state.assignment.id, student_name: s.student_name, body: s.body, word_count: words(s.body) }));
  const { data, error } = await db.from("submissions").insert(rows).select();
  if (error) return toast(error.message);
  bump("db", data.length);
  for (const r of data) if (!state.subs.find((s) => s.id === r.id)) state.subs.push(r);
  render(); toast(`${data.length} essays turned in`);
}

async function openPicker(onPick) {
  if (session?.provider_token) GC.setToken(session.provider_token);
  if (!GC.hasToken()) { try { await GC.signIn(GOOGLE_CLIENT_ID); } catch (e) { return toast(e.message); } }
  const box = document.createElement("div");
  box.className = "modal";
  box.innerHTML = `<div class="sheet"><div class="row" style="justify-content:space-between"><h2 style="margin:0">Import from Google Classroom</h2><button data-x style="flex:0 0 auto">Close</button></div><div class="pick"><p><span class="spin"></span> Loading your classes…</p></div></div>`;
  document.body.appendChild(box);
  const pick = box.querySelector(".pick");
  const close = () => box.remove();
  box.querySelector("[data-x]").onclick = close;
  box.onclick = (e) => { if (e.target === box) close(); };
  const fail = (e) => (pick.innerHTML = `<p class="err">${esc(e.message)}</p>`);
  try {
    const courses = await GC.listCourses();
    if (!courses.length) return (pick.innerHTML = `<p class="muted">No classes where this account is the teacher.</p>`);
    pick.innerHTML = `<p class="muted">Pick a class</p><div class="cards">${courses.map((c, i) => `<button class="pcard" data-c="${i}"><b>${esc(c.name)}</b><span class="muted">${esc(c.section || "")}</span></button>`).join("")}</div>`;
    pick.querySelectorAll("[data-c]").forEach((b) => (b.onclick = async () => {
      const c = courses[b.dataset.c];
      pick.innerHTML = `<p><span class="spin"></span> Loading assignments and turned-in counts in ${esc(c.name)}…</p>`;
      try {
        const all = await GC.listCourseWork(c.id);
        const counts = await Promise.all(all.map((w) => GC.turnedInCount(c.id, w.id)));
        const work = all.map((w, i) => ({ ...w, n: counts[i] })).sort((a, b) => b.n - a.n);
        if (!work.length) return (pick.innerHTML = `<p class="muted">${esc(c.name)} has no assignments.</p>`);
        pick.innerHTML = `<p class="muted">${esc(c.name)} · pick an assignment</p><div class="cards">${work.map((w, i) => `<button class="pcard" data-w="${i}"><b>${esc(w.title)}</b><span class="tag ${w.n ? "t-hum" : "t-none"}" style="align-self:flex-start">${w.n} turned in</span><span class="muted">${w.dueDate ? `Due ${w.dueDate.month}/${w.dueDate.day}` : ""}</span></button>`).join("")}</div>`;
        pick.querySelectorAll("[data-w]").forEach((wb) => (wb.onclick = async () => {
          const w = work[wb.dataset.w];
          pick.innerHTML = `<p><span class="spin"></span> Reading turned-in Docs for ${esc(w.title)}…</p>`;
          try {
            const found = await GC.importSubmissions(c.id, w.id);
            await onPick(c, w, found);
            close();
          } catch (e) { fail(e); }
        }));
      } catch (e) { fail(e); }
    }));
  } catch (e) { fail(e); }
}

async function importClassroom() {
  return openPicker(async (c, w, found) => {
    if (!found.length) throw new Error(`No turned-in Google Docs on "${w.title}" yet.`);
    const { data, error } = await db.from("submissions").insert(found.map((f) => ({ assignment_id: state.assignment.id, student_name: f.student_name, body: f.body, word_count: words(f.body) }))).select();
    if (error) throw error;
    bump("db", data.length);
    for (const r of data) if (!state.subs.find((s) => s.id === r.id)) state.subs.push(r);
    render(); toast(`Imported ${data.length} essays from ${c.name}`);
  });
}

async function checkOne(s) {
  s.status = "checking"; render();
  bump("fn");
  const { data, error } = await db.functions.invoke("check-ai", { body: { submission_id: s.id } });
  if (!error && !data?.error) bump("db");
  if (error || data?.error) {
    let msg = data?.error || error.message;
    try { msg = (await error.context.json()).error || msg; } catch {}
    s.status = "check_failed"; s.check_error = msg;
  } else Object.assign(s, data.submission);
  (state.justDone ||= new Set()).add(s.id);
  setTimeout(() => state.justDone.delete(s.id), 1300);
  render();
}

async function checkAll() {
  const todo = state.subs.filter((s) => ["turned_in", "check_failed"].includes(s.status));
  let i = 0;
  await Promise.all([0, 1, 2].map(async () => { while (i < todo.length) await checkOne(todo[i++]); }));
  toast("Pangram check finished");
}

// ---------- Slice 4: grade one student ----------
function segments(text, windows) {
  const ws = (windows || []).filter((w) => w.end_index > w.start_index).sort((a, b) => a.start_index - b.start_index);
  const out = []; let pos = 0;
  for (const w of ws) {
    const st = Math.max(w.start_index, pos), en = Math.min(w.end_index, text.length);
    if (en <= st) continue;
    if (st > pos) out.push({ t: text.slice(pos, st) });
    out.push({ t: text.slice(st, en), w }); pos = en;
  }
  if (pos < text.length) out.push({ t: text.slice(pos) });
  return out;
}
const winKind = (w) => { const l = String(w?.label || "").toLowerCase(); return l.includes("assist") ? "mix" : l.includes("ai") ? "ai" : "hum"; };

function renderGrade() {
  const a = state.assignment, s = state.subs.find((x) => x.id === state.selected);
  if (!s) { state.selected = null; return renderList(); }
  const r = s.pangram;
  const text = r?.text || s.body;
  const segs = r ? segments(text, r.windows) : [{ t: text }];
  const flagged = r ? (r.windows || []).filter((w) => winKind(w) !== "hum").length : 0;
  const sel = state.selWin != null ? segs[state.selWin]?.w : null;
  app.innerHTML = `
    <p><a href="#/a/${a.id}">← ${esc(a.title)}</a></p>
    <h1>${esc(s.student_name)}</h1>
    <p class="muted">${s.word_count} words${r ? ` · Pangram ${esc(r.version || "")}: <span class="tag t-${bucket(s)}">${label[bucket(s)]} · ${pct(s.ai_share)}</span> · ${flagged} flagged passages` : " · not checked yet"}</p>
    <div class="grid">
      <div class="card">
        ${r ? (sel ? `<div class="why"><b>${esc(sel.label)}</b> · ${esc(sel.confidence || "")} confidence${sel.ai_assistance_score != null ? ` · score ${Math.round(sel.ai_assistance_score * 100)}%` : ""}</div>` : `<p class="muted">Highlighted passages are where Pangram sees AI. Click one for details.</p>`) : `<button class="primary" id="one">Check with Pangram</button>`}
        <div class="essay">${segs.map((g, i) => g.w && winKind(g.w) !== "hum" ? `<mark class="${winKind(g.w)} ${state.selWin === i ? "sel" : ""}" data-w="${i}">${esc(g.t)}</mark>` : esc(g.t)).join("")}</div>
      </div>
      <div class="card">
        <h2>Grade</h2>
        <label for="g">Score (out of ${a.points})</label><input id="g" type="number" min="0" max="${a.points}" value="${s.grade ?? ""}">
        <label for="f">Feedback to student</label><textarea id="f" style="min-height:140px">${esc(s.feedback || "")}</textarea>
        <label style="display:flex;gap:8px;align-items:center;font-weight:600"><input id="talk" type="checkbox" style="width:auto" ${s.flagged_for_talk ? "checked" : ""}> Talk to this student about AI use</label>
        ${r && flagged ? `<button id="draft" style="margin-top:10px">Draft a conversation note</button>` : ""}
        <div style="margin-top:14px; display:flex; gap:8px"><button class="primary" id="ret">Save and return</button><button id="save">Save draft</button></div>
        ${s.status === "returned" ? `<p class="muted">Returned ${esc(new Date(s.returned_at).toLocaleString())}</p>` : ""}
        <div class="note">A Pangram result is evidence, not proof. Talk with the student before deciding anything.</div>
      </div>
    </div>`;
  app.querySelectorAll("mark").forEach((m) => (m.onclick = () => { state.selWin = Number(m.dataset.w); renderGrade(); }));
  const one = document.getElementById("one"); if (one) one.onclick = () => checkOne(s);
  const draft = document.getElementById("draft");
  if (draft) draft.onclick = () => {
    document.getElementById("f").value = (document.getElementById("f").value + `\n\nI'd like to talk with you about this essay. A few passages read differently from the rest of your writing, and I want to hear how you wrote them. Can we meet before class this week?`).trim();
    document.getElementById("talk").checked = true;
  };
  const save = async (ret) => {
    const g = document.getElementById("g").value;
    const patch = { grade: g === "" ? null : Number(g), feedback: document.getElementById("f").value, flagged_for_talk: document.getElementById("talk").checked };
    if (ret) Object.assign(patch, { status: "returned", returned_at: new Date().toISOString() });
    const { data, error } = await db.from("submissions").update(patch).eq("id", s.id).select().single();
    if (error) return toast(error.message);
    bump("db"); Object.assign(s, data); toast(ret ? "Returned to student" : "Saved");
    if (ret) location.hash = `#/a/${a.id}`; else renderGrade();
  };
  document.getElementById("save").onclick = () => save(false);
  document.getElementById("ret").onclick = () => save(true);
}

function fatal(err) {
  const notSetUp = SUPABASE_URL.includes("YOUR-PROJECT");
  app.innerHTML = `<div class="card"><h2>${notSetUp ? "Connect Supabase first" : "Something went wrong"}</h2>
    <p>${notSetUp ? "Put your project URL and anon key in <code>config.js</code>, and run the SQL in <code>supabase/migrations</code>." : esc(err.message)}</p></div>`;
}

(async () => {
  const { data } = await db.auth.getSession();
  session = data.session;
  renderUser();
  db.auth.onAuthStateChange((event, s) => {
    const was = !!session; session = s; renderUser();
    if (event === "SIGNED_IN" && !was) { if (s?.provider_token) GC.setToken(s.provider_token); route(); }
  });
  route();
})();
