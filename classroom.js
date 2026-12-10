// Optional Google Classroom import: teacher signs in with Google in the browser,
// picks a course and assignment, and turned-in Google Docs become submissions.
const SCOPES = [
  "https://www.googleapis.com/auth/classroom.courses.readonly",
  "https://www.googleapis.com/auth/classroom.coursework.students.readonly",
  "https://www.googleapis.com/auth/classroom.rosters.readonly",
  "https://www.googleapis.com/auth/drive.readonly",
].join(" ");
let token = null;
export const setToken = (t) => (token = t);
export const hasToken = () => !!token;

function loadGis() {
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  return new Promise((res, rej) => {
    const s = document.createElement("script");
    s.src = "https://accounts.google.com/gsi/client"; s.onload = res; s.onerror = () => rej(new Error("Couldn't load Google sign-in"));
    document.head.appendChild(s);
  });
}

export async function signIn(clientId) {
  await loadGis();
  return new Promise((res, rej) => {
    const client = google.accounts.oauth2.initTokenClient({
      client_id: clientId, scope: SCOPES,
      callback: (r) => (r.error ? rej(new Error(r.error)) : ((token = r.access_token), res())),
    });
    client.requestAccessToken({ prompt: "select_account" });
  });
}

async function api(url) {
  const r = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (!r.ok) throw new Error(`Google API ${r.status}: ${(await r.text()).slice(0, 160)}`);
  return r;
}
const C = "https://classroom.googleapis.com/v1";

export async function listCourses() {
  const j = await (await api(`${C}/courses?teacherId=me&courseStates=ACTIVE&pageSize=50`)).json();
  return j.courses || [];
}
export async function listCourseWork(courseId) {
  const j = await (await api(`${C}/courses/${courseId}/courseWork?pageSize=50`)).json();
  return j.courseWork || [];
}

// Number of turned-in (or returned) submissions for one assignment.
export async function turnedInCount(courseId, workId) {
  try {
    const j = await (await api(`${C}/courses/${courseId}/courseWork/${workId}/studentSubmissions?states=TURNED_IN&states=RETURNED&pageSize=100`)).json();
    return (j.studentSubmissions || []).length;
  } catch { return 0; }
}

// Returns [{student_name, body}] for every turned-in submission with a Google Doc attached.
export async function importSubmissions(courseId, workId) {
  const [subs, roster] = await Promise.all([
    api(`${C}/courses/${courseId}/courseWork/${workId}/studentSubmissions?states=TURNED_IN&states=RETURNED&pageSize=100`).then((r) => r.json()),
    api(`${C}/courses/${courseId}/students?pageSize=100`).then((r) => r.json()),
  ]);
  const names = Object.fromEntries((roster.students || []).map((s) => [s.userId, s.profile?.name?.fullName || "Student"]));
  const out = [];
  for (const s of subs.studentSubmissions || []) {
    const files = (s.assignmentSubmission?.attachments || []).map((a) => a.driveFile).filter(Boolean);
    for (const f of files) {
      try {
        const text = await (await api(`https://www.googleapis.com/drive/v3/files/${f.id}/export?mimeType=text/plain`)).text();
        if (text.trim()) out.push({ student_name: names[s.userId] || "Student", body: text.replace(/^﻿/, "").trim() });
      } catch { /* not a Google Doc; skip */ }
    }
  }
  return out;
}
