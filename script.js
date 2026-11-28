// ==========================================
// 1. INITIALIZE SUPABASE (REPLACE THESE TWO)
// ==========================================
const SUPABASE_URL = 'https://zrxoyoaqimxwpfthbffc.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_vyk7pNcFnv3JkuMDrR41Gg_pQXMDzsw';
const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

// Subject Definitions per Batch
const BATCH_SUBJECTS = {
  HSC: ['Biology', 'Chemistry'],
  Medical: ['Biology', 'Chemistry', 'Physics', 'General Knowledge', 'English']
};

let currentUser = null;
let userProfile = null;
let allExams = [];
let allVideos = [];
let activeExam = null;
let timerInterval = null;
let authMode = 'login';

// ==========================================
// 2. AUTHENTICATION LOGIC
// ==========================================
function toggleAuthMode(mode) {
  authMode = mode;
  document.getElementById('signup-fields').classList.toggle('hidden', mode === 'login');
  document.getElementById('auth-submit-btn').innerText = mode === 'login' ? 'Login' : 'Create Account';
  document.getElementById('tab-login').className = mode === 'login'
    ? 'w-1/2 py-2 font-semibold border-b-2 border-indigo-600 text-indigo-600'
    : 'w-1/2 py-2 font-semibold text-slate-400';
  document.getElementById('tab-signup').className = mode === 'signup'
    ? 'w-1/2 py-2 font-semibold border-b-2 border-indigo-600 text-indigo-600'
    : 'w-1/2 py-2 font-semibold text-slate-400';
}

document.getElementById('auth-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const email = document.getElementById('email').value.trim();
  const password = document.getElementById('password').value;
  const msgEl = document.getElementById('auth-msg');
  msgEl.innerText = 'Please wait...';

  if (authMode === 'signup') {
    const fullName = document.getElementById('full-name').value.trim();
    const batch = document.getElementById('batch-select').value;
    if (!fullName) { msgEl.innerText = 'Please enter your name.'; return; }

    const { error } = await sb.auth.signUp({
      email,
      password,
      options: { data: { full_name: fullName, batch } }
    });
    if (error) msgEl.innerText = error.message;
    else { msgEl.innerText = ''; initSession(); }
  } else {
    const { error } = await sb.auth.signInWithPassword({ email, password });
    if (error) msgEl.innerText = error.message;
    else { msgEl.innerText = ''; initSession(); }
  }
});

async function logout() {
  await sb.auth.signOut();
  location.reload();
}

async function initSession() {
  const { data: { session } } = await sb.auth.getSession();
  if (!session) return;

  currentUser = session.user;
  const { data: profile, error } = await sb
    .from('profiles')
    .select('*')
    .eq('id', currentUser.id)
    .single();

  if (error || !profile) {
    console.error('Profile fetch error:', error);
    return;
  }

  userProfile = profile;

  document.getElementById('auth-section').classList.add('hidden');
  document.getElementById('navbar').classList.remove('hidden');
  document.getElementById('portal-section').classList.remove('hidden');

  const isAdmin = String(profile.role || '').toLowerCase() === 'admin';
  document.getElementById('user-badge').innerText =
    `${profile.full_name} • ${isAdmin ? 'Admin' : profile.batch + ' Batch'}`;

  document.getElementById('admin-nav-btn').classList.toggle('hidden', !isAdmin);
  if (isAdmin) {
    updateAdminSubjects();
    updateAdminVideoSubjects();
  }

  populateSubjectFilters();
  await loadData();
  switchTab('exams');
}
function populateSubjectFilters() {
  const subjects = userProfile.role === 'admin'
    ? BATCH_SUBJECTS.Medical
    : BATCH_SUBJECTS[userProfile.batch] || [];

  ['filter-exam-subject', 'filter-video-subject'].forEach(id => {
    const el = document.getElementById(id);
    el.innerHTML = '<option value="ALL">All Subjects</option>' +
      subjects.map(s => `<option value="${s}">${s}</option>`).join('');
  });
}

// ==========================================
// 3. DATA LOADING & NAVIGATION
// ==========================================
async function loadData() {
  const { data: exams } = await sb.from('exams').select('*').order('created_at', { ascending: false });
  allExams = exams || [];

  const { data: videos } = await sb.from('videos').select('*').order('created_at', { ascending: false });
  allVideos = videos || [];

  renderExams();
  renderVideos();
}

function switchTab(tab) {
  ['exams', 'take-exam', 'exam-result', 'videos', 'progress', 'admin'].forEach(v => {
    document.getElementById(`view-${v}`).classList.add('hidden');
  });
  document.getElementById(`view-${tab}`).classList.remove('hidden');
  if (tab === 'progress') loadProgress();
}

// ==========================================
// 4. EXAMS, TIMER & NEGATIVE MARKING ENGINE
// ==========================================
function renderExams() {
  const filter = document.getElementById('filter-exam-subject').value;
  const filtered = filter === 'ALL' ? allExams : allExams.filter(e => e.subject === filter);
  const grid = document.getElementById('exams-grid');

  if (!filtered.length) {
    grid.innerHTML = '<p class="text-slate-500">No exams available yet.</p>';
    return;
  }

  grid.innerHTML = filtered.map(exam => `
    <div class="bg-white p-5 rounded-xl shadow-sm border border-slate-200 flex flex-col justify-between">
      <div>
        <div class="flex justify-between items-center mb-2">
          <span class="text-xs font-bold px-2.5 py-1 rounded bg-indigo-100 text-indigo-700">${exam.subject}</span>
          <span class="text-xs text-slate-400">${exam.batch}</span>
        </div>
        <h3 class="text-lg font-bold mb-1">${exam.title}</h3>
        <p class="text-xs text-slate-500 mb-4">
          ${exam.questions.length} MCQs • ${exam.duration_minutes} Mins • +${exam.positive_mark} / -${exam.negative_mark}
        </p>
      </div>
      <div class="flex gap-2">
        <button onclick="startExam('${exam.id}')" class="w-full bg-indigo-600 hover:bg-indigo-700 text-white py-2 rounded-lg font-medium text-sm">Start Exam</button>
        ${userProfile.role === 'admin' ? `<button onclick="deleteExam('${exam.id}')" class="px-3 py-2 bg-rose-100 text-rose-600 rounded-lg text-sm">Delete</button>` : ''}
      </div>
    </div>
  `).join('');
}

function startExam(examId) {
  activeExam = allExams.find(e => e.id === examId);
  if (!activeExam) return;

  switchTab('take-exam');
  document.getElementById('active-exam-title').innerText = activeExam.title;
  document.getElementById('active-exam-rules').innerText =
    `Subject: ${activeExam.subject} | Correct: +${activeExam.positive_mark} | Wrong: -${activeExam.negative_mark}`;

  const container = document.getElementById('exam-questions-container');
  container.innerHTML = activeExam.questions.map((item, idx) => `
    <div class="p-4 rounded-lg border border-slate-200 bg-slate-50">
      <p class="font-semibold mb-3">${idx + 1}. ${item.q}</p>
      <div class="space-y-2">
        ${item.options.map((opt, oIdx) => `
          <label class="flex items-center gap-3 p-2.5 rounded-lg border bg-white hover:bg-indigo-50 cursor-pointer">
            <input type="radio" name="q_${idx}" value="${oIdx}" class="w-4 h-4 text-indigo-600" />
            <span class="text-sm">${opt}</span>
          </label>
        `).join('')}
      </div>
    </div>
  `).join('');

  // Start Countdown Timer
  let secondsLeft = activeExam.duration_minutes * 60;
  updateTimerDisplay(secondsLeft);
  clearInterval(timerInterval);
  timerInterval = setInterval(() => {
    secondsLeft--;
    updateTimerDisplay(secondsLeft);
    if (secondsLeft <= 0) {
      clearInterval(timerInterval);
      alert('Time is up! Submitting your exam automatically.');
      submitExam();
    }
  }, 1000);
}

function updateTimerDisplay(sec) {
  const m = String(Math.floor(sec / 60)).padStart(2, '0');
  const s = String(sec % 60).padStart(2, '0');
  document.getElementById('exam-timer').innerText = `${m}:${s}`;
}

function cancelExam() {
  clearInterval(timerInterval);
  switchTab('exams');
}

async function submitExam() {
  clearInterval(timerInterval);
  let correct = 0, wrong = 0, unanswered = 0;
  const userAnswers = [];

  activeExam.questions.forEach((item, idx) => {
    const selected = document.querySelector(`input[name="q_${idx}"]:checked`);
    if (!selected) {
      unanswered++;
      userAnswers.push(null);
    } else {
      const val = parseInt(selected.value);
      userAnswers.push(val);
      if (val === item.ans) correct++;
      else wrong++;
    }
  });

  const rawScore = (correct * activeExam.positive_mark) - (wrong * activeExam.negative_mark);
  const finalScore = Number(rawScore.toFixed(2));
  const maxScore = Number((activeExam.questions.length * activeExam.positive_mark).toFixed(2));

  // Save result to Supabase
  await sb.from('exam_results').insert([{
    student_id: currentUser.id,
    exam_id: activeExam.id,
    subject: activeExam.subject,
    total_questions: activeExam.questions.length,
    correct_count: correct,
    wrong_count: wrong,
    unanswered_count: unanswered,
    score: finalScore,
    max_score: maxScore
  }]);

  // Display Result & Explanations
  switchTab('exam-result');
  document.getElementById('result-summary-box').innerHTML = `
    <p class="text-sm text-indigo-600 font-semibold uppercase">Exam Completed</p>
    <h2 class="text-4xl font-extrabold text-slate-900 my-2">${finalScore} / ${maxScore}</h2>
    <div class="flex justify-center gap-6 text-sm mt-3">
      <span class="text-emerald-600 font-semibold">Correct: ${correct}</span>
      <span class="text-rose-600 font-semibold">Wrong: ${wrong} (-${(wrong * activeExam.negative_mark).toFixed(2)})</span>
      <span class="text-slate-500">Skipped: ${unanswered}</span>
    </div>
  `;

  document.getElementById('result-review-container').innerHTML = activeExam.questions.map((item, idx) => {
    const picked = userAnswers[idx];
    const isCorrect = picked === item.ans;
    const badge = picked === null
      ? '<span class="text-xs px-2 py-0.5 rounded bg-slate-200 text-slate-700">Skipped</span>'
      : isCorrect
        ? '<span class="text-xs px-2 py-0.5 rounded bg-emerald-100 text-emerald-700">Correct</span>'
        : '<span class="text-xs px-2 py-0.5 rounded bg-rose-100 text-rose-700">Wrong</span>';

    return `
      <div class="p-4 rounded-lg border ${isCorrect ? 'border-emerald-200 bg-emerald-50/30' : 'border-slate-200'}">
        <div class="flex justify-between items-start gap-2 mb-2">
          <p class="font-semibold text-sm">${idx + 1}. ${item.q}</p>
          ${badge}
        </div>
        <p class="text-xs text-slate-600">Your Answer: <b>${picked !== null ? item.options[picked] : 'None'}</b></p>
        <p class="text-xs text-emerald-700">Correct Answer: <b>${item.options[item.ans]}</b></p>
        ${item.exp ? `<p class="text-xs text-slate-500 mt-2 bg-white p-2 rounded border">💡 ${item.exp}</p>` : ''}
      </div>
    `;
  }).join('');
}

// ==========================================
// 5. UNLISTED YOUTUBE LECTURE PLAYER
// ==========================================
function renderVideos() {
  const filter = document.getElementById('filter-video-subject').value;
  const filtered = filter === 'ALL' ? allVideos : allVideos.filter(v => v.subject === filter);
  const grid = document.getElementById('videos-grid');

  if (!filtered.length) {
    grid.innerHTML = '<p class="text-slate-500">No lecture videos uploaded yet.</p>';
    return;
  }

  grid.innerHTML = filtered.map(v => `
    <div class="bg-white rounded-xl shadow-sm border overflow-hidden">
      <div class="aspect-video bg-black">
        <iframe class="w-full h-full" src="https://www.youtube-nocookie.com/embed/${v.youtube_id}?rel=0" frameborder="0" allowfullscreen></iframe>
      </div>
      <div class="p-4 flex justify-between items-center">
        <div>
          <span class="text-xs font-bold text-indigo-600">${v.subject} • ${v.batch}</span>
          <h3 class="font-bold text-slate-800">${v.title}</h3>
        </div>
        ${userProfile.role === 'admin' ? `<button onclick="deleteVideo('${v.id}')" class="text-xs text-rose-600 hover:underline">Delete</button>` : ''}
      </div>
    </div>
  `).join('');
}

// ==========================================
// 6. SUBJECT-WISE PROGRESS TRACKER
// ==========================================
async function loadProgress() {
  const { data: results } = await sb.from('exam_results')
    .select('*')
    .eq('student_id', currentUser.id)
    .order('submitted_at', { ascending: false });

  const stats = {};
  (results || []).forEach(r => {
    if (!stats[r.subject]) stats[r.subject] = { exams: 0, scored: 0, max: 0, correct: 0, wrong: 0 };
    stats[r.subject].exams++;
    stats[r.subject].scored += Number(r.score);
    stats[r.subject].max += Number(r.max_score);
    stats[r.subject].correct += r.correct_count;
    stats[r.subject].wrong += r.wrong_count;
  });

  const statsGrid = document.getElementById('subject-stats-grid');
  const subjects = Object.keys(stats);
  statsGrid.innerHTML = subjects.length ? subjects.map(sub => {
    const s = stats[sub];
    const pct = s.max > 0 ? Math.max(0, Math.round((s.scored / s.max) * 100)) : 0;
    return `
      <div class="bg-white p-5 rounded-xl shadow-sm border">
        <h4 class="font-bold text-indigo-700">${sub}</h4>
        <p class="text-3xl font-extrabold my-1">${pct}%</p>
        <p class="text-xs text-slate-500">${s.exams} Exams • ${s.correct} Correct • ${s.wrong} Wrong</p>
        <div class="w-full bg-slate-200 h-2 rounded-full mt-3 overflow-hidden">
          <div class="bg-indigo-600 h-full" style="width: ${pct}%"></div>
        </div>
      </div>
    `;
  }).join('') : '<p class="text-slate-500">Take an exam to see subject-wise analytics.</p>';

  document.getElementById('history-table-body').innerHTML = (results || []).map(r => `
    <tr class="border-b">
      <td class="p-3 font-medium">${r.subject}</td>
      <td class="p-3 text-emerald-600">${r.correct_count}</td>
      <td class="p-3 text-rose-600">${r.wrong_count}</td>
      <td class="p-3 font-bold">${r.score} / ${r.max_score}</td>
      <td class="p-3 text-slate-400 text-xs">${new Date(r.submitted_at).toLocaleDateString()}</td>
    </tr>
  `).join('');
}

// ==========================================
// 7. ADMIN PANEL (1-CLICK EXAM & VIDEO UPLOAD)
// ==========================================
function updateAdminSubjects() {
  const batch = document.getElementById('new-exam-batch').value;
  document.getElementById('new-exam-subject').innerHTML =
    BATCH_SUBJECTS[batch].map(s => `<option value="${s}">${s}</option>`).join('');
}

function updateAdminVideoSubjects() {
  const batch = document.getElementById('new-video-batch').value;
  document.getElementById('new-video-subject').innerHTML =
    BATCH_SUBJECTS[batch].map(s => `<option value="${s}">${s}</option>`).join('');
}

async function publishExam() {
  const title = document.getElementById('new-exam-title').value.trim();
  const batch = document.getElementById('new-exam-batch').value;
  const subject = document.getElementById('new-exam-subject').value;
  const duration_minutes = parseInt(document.getElementById('new-exam-duration').value);
  const positive_mark = parseFloat(document.getElementById('new-exam-pos').value);
  const negative_mark = parseFloat(document.getElementById('new-exam-neg').value);
  const rawJson = document.getElementById('new-exam-json').value.trim();

  if (!title || !rawJson) return alert('Please fill in the title and paste the JSON questions.');

  let questions;
  try {
    // Strip markdown backticks automatically in case Gemini includes ```json
    const cleaned = rawJson.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
    questions = JSON.parse(cleaned);
    if (!Array.isArray(questions) || !questions.length) throw new Error();
  } catch {
    return alert('Invalid JSON format. Make sure you copied the array from Gemini properly.');
  }

  const { error } = await sb.from('exams').insert([{
    title, batch, subject, duration_minutes, positive_mark, negative_mark, questions
  }]);

  if (error) alert(error.message);
  else {
    alert('Exam published successfully!');
    document.getElementById('new-exam-title').value = '';
    document.getElementById('new-exam-json').value = '';
    await loadData();
    switchTab('exams');
  }
}

function extractYouTubeId(urlOrId) {
  const regExp = /(?:youtube\.com\/(?:[^\/]+\/.+\/|(?:v|e(?:mbed)?)\/|.*[?&]v=)|youtu\.be\/)([^"&?\/\s]{11})/;
  const match = urlOrId.match(regExp);
  return match ? match[1] : urlOrId.trim();
}

async function publishVideo() {
  const title = document.getElementById('new-video-title').value.trim();
  const rawUrl = document.getElementById('new-video-url').value.trim();
  const batch = document.getElementById('new-video-batch').value;
  const subject = document.getElementById('new-video-subject').value;

  if (!title || !rawUrl) return alert('Enter video title and YouTube link.');
  const youtube_id = extractYouTubeId(rawUrl);

  const { error } = await sb.from('videos').insert([{ title, batch, subject, youtube_id }]);
  if (error) alert(error.message);
  else {
    alert('Lecture video added!');
    document.getElementById('new-video-title').value = '';
    document.getElementById('new-video-url').value = '';
    await loadData();
    switchTab('videos');
  }
}

async function deleteExam(id) {
  if (!confirm('Delete this exam?')) return;
  await sb.from('exams').delete().eq('id', id);
  loadData();
}

async function deleteVideo(id) {
  if (!confirm('Delete this video?')) return;
  await sb.from('videos').delete().eq('id', id);
  loadData();
}

// Auto-check existing session on page load
initSession();
