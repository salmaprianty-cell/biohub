// ==========================================
// 1. INITIALIZE SUPABASE (KEEP YOUR ANON KEY)
// ==========================================
const SUPABASE_URL = 'https://zrxoyoaqimxwpfthbffc.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_vyk7pNcFnv3JkuMDrR41Gg_pQXMDzsw';

const MAX_ATTEMPTS_PER_EXAM = 2;

const BATCH_SUBJECTS = {
  HSC: ['Biology', 'Chemistry'],
  Medical: ['Biology', 'Chemistry', 'Physics', 'General Knowledge', 'English']
};

let sb = null;
let currentUser = null;
let userProfile = null;
let allExams = [];
let allVideos = [];
let allStudents = [];
let myResults = [];
let adminInspectedResults = [];
let activeExam = null;
let currentReviewContext = null;
let examInProgress = false;
let isSubmittingExam = false;
let timerInterval = null;
let authMode = 'login';

function initSupabaseClient() {
  if (sb) return true;
  if (!window.supabase || typeof window.supabase.createClient !== 'function') {
    console.error('Supabase SDK not loaded on window.');
    return false;
  }
  if (!SUPABASE_URL || SUPABASE_URL.includes('YOUR_SUPABASE_PROJECT_URL') ||
      !SUPABASE_ANON_KEY || SUPABASE_ANON_KEY.includes('PASTE_YOUR_ANON_PUBLIC_KEY_HERE')) {
    console.error('Paste your valid Supabase anon public key at the top of script.js.');
    return false;
  }
  sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
  return true;
}

function isAdminUser(profile) {
  return String(profile?.role || '').trim().toLowerCase() === 'admin';
}

function formatDateTime(isoStr) {
  if (!isoStr) return '';
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString([], {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
}

function toLocalDateTimeInputValue(isoOrDate) {
  const dateObj = isoOrDate ? new Date(isoOrDate) : new Date();
  if (Number.isNaN(dateObj.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${dateObj.getFullYear()}-${pad(dateObj.getMonth() + 1)}-${pad(dateObj.getDate())}T${pad(dateObj.getHours())}:${pad(dateObj.getMinutes())}`;
}

function getExamWindowStatus(exam) {
  const now = Date.now();
  const startMs = exam.available_from ? new Date(exam.available_from).getTime() : null;
  const endMs = exam.available_until ? new Date(exam.available_until).getTime() : null;

  if (startMs && now < startMs) {
    return { status: 'upcoming', startMs, endMs };
  }
  if (endMs && now > endMs) {
    return { status: 'closed', startMs, endMs };
  }
  return { status: 'open', startMs, endMs };
}

// ==========================================
// 2. AUTHENTICATION LOGIC
// ==========================================
function toggleAuthMode(mode) {
  authMode = mode;
  document.getElementById('signup-fields')?.classList.toggle('hidden', mode === 'login');
  const submitBtn = document.getElementById('auth-submit-btn');
  if (submitBtn) {
    submitBtn.innerText = mode === 'login' ? 'Login' : 'Create Account';
  }

  const loginTab = document.getElementById('tab-login');
  const signupTab = document.getElementById('tab-signup');
  if (loginTab) {
    loginTab.className = mode === 'login'
      ? 'w-1/2 py-2 font-semibold border-b-2 border-indigo-600 text-indigo-600'
      : 'w-1/2 py-2 font-semibold text-slate-400';
  }
  if (signupTab) {
    signupTab.className = mode === 'signup'
      ? 'w-1/2 py-2 font-semibold border-b-2 border-indigo-600 text-indigo-600'
      : 'w-1/2 py-2 font-semibold text-slate-400';
  }
}

async function handleAuthSubmit(e) {
  e.preventDefault();
  const msgEl = document.getElementById('auth-msg');

  if (!initSupabaseClient()) {
    if (msgEl) msgEl.innerText = 'Configuration error: paste your valid Supabase anon public key in script.js.';
    return;
  }

  const email = (document.getElementById('email')?.value || '').trim();
  const password = document.getElementById('password')?.value || '';
  if (msgEl) msgEl.innerText = 'Please wait...';

  try {
    if (authMode === 'signup') {
      const fullName = (document.getElementById('full-name')?.value || '').trim();
      const batch = document.getElementById('batch-select')?.value || 'HSC';
      if (!fullName) {
        if (msgEl) msgEl.innerText = 'Please enter your name.';
        return;
      }

      const { error } = await sb.auth.signUp({
        email,
        password,
        options: { data: { full_name: fullName, batch } }
      });
      if (error) throw error;

      if (msgEl) msgEl.innerText = '';
      await initSession();
    } else {
      const { error } = await sb.auth.signInWithPassword({ email, password });
      if (error) throw error;

      if (msgEl) msgEl.innerText = '';
      await initSession();
    }
  } catch (err) {
    console.error('Auth error:', err);
    if (msgEl) msgEl.innerText = err?.message || 'Authentication failed.';
  }
}

async function logout() {
  if (examInProgress) return;
  try {
    if (initSupabaseClient()) {
      await sb.auth.signOut();
    }
  } catch (err) {
    console.error('Logout error:', err);
  } finally {
    location.reload();
  }
}

async function initSession() {
  try {
    if (!initSupabaseClient()) return;

    const { data: { session }, error: sessionError } = await sb.auth.getSession();
    if (sessionError) throw sessionError;
    if (!session || !session.user) return;

    currentUser = session.user;

    const { data: profile, error: profileError } = await sb
      .from('profiles')
      .select('*')
      .eq('id', currentUser.id)
      .single();

    if (profileError) throw profileError;
    if (!profile) return;

    userProfile = profile;

    document.getElementById('auth-section')?.classList.add('hidden');
    document.getElementById('navbar')?.classList.remove('hidden');
    document.getElementById('portal-section')?.classList.remove('hidden');

    const admin = isAdminUser(profile);
    const badgeEl = document.getElementById('user-badge');
    if (badgeEl) {
      badgeEl.innerText = `${profile.full_name || 'User'} • ${admin ? 'Admin' : (profile.batch || 'Student') + ' Batch'}`;
    }

    const adminBtn = document.getElementById('admin-nav-btn');
    if (adminBtn) {
      adminBtn.classList.toggle('hidden', !admin);
    }

    populateSubjectFilters();
    await loadData();

    if (admin) {
      await loadStudentsForAdmin();
      onAdminBatchOrSubjectChange();
      updateAdminVideoSubjects();
      setDefaultExamScheduleInputs();
      renderAdminExamWindows();
    }

    switchTab('exams');
  } catch (err) {
    console.error('initSession failed:', err);
  }
}

function populateSubjectFilters() {
  const subjects = isAdminUser(userProfile)
    ? BATCH_SUBJECTS.Medical
    : (BATCH_SUBJECTS[userProfile?.batch] || []);

  ['filter-exam-subject', 'filter-video-subject'].forEach((id) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.innerHTML = '<option value="ALL">All Subjects</option>' +
      subjects.map((s) => `<option value="${s}">${s}</option>`).join('');
  });
}

// ==========================================
// 3. DATA LOADING & LOCKED NAVIGATION
// ==========================================
async function loadData() {
  try {
    if (!initSupabaseClient() || !currentUser) return;

    const { data: exams, error: examsError } = await sb
      .from('exams')
      .select('*')
      .order('created_at', { ascending: false });
    if (examsError) throw examsError;
    allExams = exams || [];

    const { data: videos, error: videosError } = await sb
      .from('videos')
      .select('*')
      .order('created_at', { ascending: false });
    if (videosError) throw videosError;
    allVideos = videos || [];

    const { data: results, error: resultsError } = await sb
      .from('exam_results')
      .select('*')
      .eq('student_id', currentUser.id)
      .order('submitted_at', { ascending: false });
    if (resultsError) throw resultsError;
    myResults = results || [];

    renderExams();
    renderVideos();
    if (isAdminUser(userProfile)) {
      renderAdminExamWindows();
    }
  } catch (err) {
    console.error('loadData failed:', err);
  }
}

function setNavLocked(locked) {
  document.querySelectorAll('[data-nav-btn]').forEach((btn) => {
    btn.disabled = locked;
    btn.style.opacity = locked ? '0.4' : '1';
    btn.style.pointerEvents = locked ? 'none' : 'auto';
  });
}

function switchTab(tab) {
  if (examInProgress && tab !== 'take-exam' && tab !== 'exam-result') {
    return;
  }

  ['exams', 'take-exam', 'exam-result', 'videos', 'progress', 'admin'].forEach((v) => {
    document.getElementById(`view-${v}`)?.classList.add('hidden');
  });
  document.getElementById(`view-${tab}`)?.classList.remove('hidden');

  if (tab === 'progress') {
    renderProgressDashboard(myResults, 'subject-stats-grid', 'history-table-body', 'mine');
  }
  if (tab === 'admin' && isAdminUser(userProfile)) {
    renderAdminExamWindows();
  }
}

// ==========================================
// 4. STRICT EXAM LOCK, SCHEDULE WINDOW & RETAKES
// ==========================================
function handlePopState() {
  if (examInProgress) {
    history.pushState({ examLocked: true }, '', location.href);
    void submitExam('violation: browser back/navigation detected');
  }
}

function handleVisibilityChange() {
  if (examInProgress && document.hidden) {
    void submitExam('violation: tab switch or window minimized');
  }
}

function handleWindowBlur() {
  if (examInProgress) {
    void submitExam('violation: left exam window');
  }
}

function enableExamLockListeners() {
  history.pushState({ examLocked: true }, '', location.href);
  window.addEventListener('popstate', handlePopState);
  document.addEventListener('visibilitychange', handleVisibilityChange);
  window.addEventListener('blur', handleWindowBlur);
  setNavLocked(true);
}

function disableExamLockListeners() {
  examInProgress = false;
  clearInterval(timerInterval);
  window.removeEventListener('popstate', handlePopState);
  document.removeEventListener('visibilitychange', handleVisibilityChange);
  window.removeEventListener('blur', handleWindowBlur);
  setNavLocked(false);
}

function getAttemptCountForExam(examId) {
  return myResults.filter((r) => r.exam_id === examId).length;
}

function renderExams() {
  const filter = document.getElementById('filter-exam-subject')?.value || 'ALL';
  const filtered = filter === 'ALL' ? allExams : allExams.filter((e) => e.subject === filter);
  const grid = document.getElementById('exams-grid');
  if (!grid) return;

  if (!filtered.length) {
    grid.innerHTML = '<p class="text-slate-500">No exams assigned to you yet.</p>';
    return;
  }

  const admin = isAdminUser(userProfile);
  grid.innerHTML = filtered.map((exam) => {
    const qCount = Array.isArray(exam.questions) ? exam.questions.length : 0;
    const duration = Number(exam.duration_minutes || 30);
    const attemptsUsed = getAttemptCountForExam(exam.id);
    const windowInfo = getExamWindowStatus(exam);

    let canTake = false;
    let actionLabel = '';
    let statusPill = '';

    if (admin) {
      canTake = true;
      actionLabel = 'Preview / Test Exam';
      statusPill = windowInfo.status === 'upcoming'
        ? '<span class="text-xs px-2 py-0.5 rounded bg-amber-500 text-slate-900">Scheduled</span>'
        : windowInfo.status === 'closed'
          ? '<span class="text-xs px-2 py-0.5 rounded bg-rose-100 text-rose-700">Closed</span>'
          : '<span class="text-xs px-2 py-0.5 rounded bg-emerald-100 text-emerald-700">Live</span>';
    } else if (windowInfo.status === 'upcoming') {
      canTake = false;
      actionLabel = `Opens ${formatDateTime(exam.available_from)}`;
      statusPill = '<span class="text-xs px-2 py-0.5 rounded bg-amber-500 text-slate-900">Not Started</span>';
    } else if (windowInfo.status === 'closed') {
      canTake = false;
      actionLabel = 'Exam Window Closed';
      statusPill = '<span class="text-xs px-2 py-0.5 rounded bg-rose-100 text-rose-700">Closed</span>';
    } else if (attemptsUsed >= MAX_ATTEMPTS_PER_EXAM) {
      canTake = false;
      actionLabel = `Completed (${MAX_ATTEMPTS_PER_EXAM}/${MAX_ATTEMPTS_PER_EXAM} Attempts Used)`;
      statusPill = '<span class="text-xs px-2 py-0.5 rounded bg-slate-200 text-slate-700">Completed</span>';
    } else {
      canTake = true;
      actionLabel = attemptsUsed === 0
        ? `Start Exam (Attempt 1/${MAX_ATTEMPTS_PER_EXAM})`
        : `Retake Exam (Attempt 2/${MAX_ATTEMPTS_PER_EXAM})`;
      statusPill = '<span class="text-xs px-2 py-0.5 rounded bg-emerald-100 text-emerald-700">Live Now</span>';
    }

    const assignedCount = Array.isArray(exam.assigned_students) ? exam.assigned_students.length : 0;
    const scheduleLine = (exam.available_from || exam.available_until)
      ? `<p class="text-xs text-slate-500 mb-3">
           Window: ${exam.available_from ? formatDateTime(exam.available_from) : 'Anytime'} → ${exam.available_until ? formatDateTime(exam.available_until) : 'No deadline'}
         </p>`
      : '';

    return `
      <div class="bg-white p-5 rounded-xl shadow-sm border border-slate-200 flex flex-col justify-between">
        <div>
          <div class="flex justify-between items-center mb-2">
            <span class="text-xs font-bold px-2.5 py-1 rounded bg-indigo-100 text-indigo-700">${exam.subject}</span>
            <div class="flex items-center gap-2">
              ${statusPill}
              <span class="text-xs text-slate-400">${exam.batch}${admin ? ` • ${assignedCount} student(s)` : ''}</span>
            </div>
          </div>
          <h3 class="text-lg font-bold mb-1">${exam.title}</h3>
          <p class="text-xs text-slate-500 mb-2">
            ${qCount} MCQs • ${duration} Mins • +${exam.positive_mark} / -${exam.negative_mark}
          </p>
          ${scheduleLine}
        </div>
        <div class="flex gap-2">
          <button
            onclick="startExam('${exam.id}')"
            ${canTake ? '' : 'disabled'}
            class="w-full ${canTake ? 'bg-indigo-600 hover:bg-indigo-700 text-white' : 'bg-slate-200 text-slate-500'} py-2 rounded-lg font-medium text-sm"
          >${actionLabel}</button>
          ${admin ? `<button onclick="deleteExam('${exam.id}')" class="px-3 py-2 bg-rose-100 text-rose-600 rounded-lg text-sm">Delete</button>` : ''}
        </div>
      </div>
    `;
  }).join('');
}

function startExam(examId) {
  if (examInProgress) return;
  activeExam = allExams.find((e) => e.id === examId);
  if (!activeExam || !Array.isArray(activeExam.questions)) return;

  const admin = isAdminUser(userProfile);
  const windowInfo = getExamWindowStatus(activeExam);

  if (!admin) {
    if (windowInfo.status === 'upcoming') {
      alert(`This exam has not started yet. It opens at ${formatDateTime(activeExam.available_from)}.`);
      return;
    }
    if (windowInfo.status === 'closed') {
      alert('The time window for this exam has already closed.');
      return;
    }
    const attemptsUsed = getAttemptCountForExam(examId);
    if (attemptsUsed >= MAX_ATTEMPTS_PER_EXAM) {
      alert(`You have already used all ${MAX_ATTEMPTS_PER_EXAM} attempts for this exam.`);
      return;
    }
  }

  examInProgress = true;
  isSubmittingExam = false;
  switchTab('take-exam');
  enableExamLockListeners();

  const duration = Number(activeExam.duration_minutes || 30);
  const attemptNum = getAttemptCountForExam(examId) + 1;

  const titleEl = document.getElementById('active-exam-title');
  const rulesEl = document.getElementById('active-exam-rules');
  const container = document.getElementById('exam-questions-container');

  if (titleEl) titleEl.innerText = `${activeExam.title} (Attempt ${attemptNum})`;
  if (rulesEl) {
    rulesEl.innerText =
      `Subject: ${activeExam.subject} | Duration: ${duration} Mins | Correct: +${activeExam.positive_mark} | Wrong: -${activeExam.negative_mark}`;
  }

  if (container) {
    container.innerHTML = activeExam.questions.map((item, idx) => `
      <div class="p-4 rounded-lg border border-slate-200 bg-slate-50">
        <p class="font-semibold mb-3">${idx + 1}. ${item.q}</p>
        <div class="space-y-2">
          ${(item.options || []).map((opt, oIdx) => `
            <label class="flex items-center gap-3 p-2.5 rounded-lg border bg-white hover:bg-indigo-50 cursor-pointer">
              <input type="radio" name="q_${idx}" value="${oIdx}" class="w-4 h-4 text-indigo-600" />
              <span class="text-sm">${opt}</span>
            </label>
          `).join('')}
        </div>
      </div>
    `).join('');
  }

  let secondsLeft = duration * 60;
  if (!admin && windowInfo.endMs) {
    const secsUntilDeadline = Math.floor((windowInfo.endMs - Date.now()) / 1000);
    secondsLeft = Math.min(secondsLeft, Math.max(1, secsUntilDeadline));
  }

  updateTimerDisplay(secondsLeft);
  clearInterval(timerInterval);
  timerInterval = setInterval(() => {
    secondsLeft--;
    updateTimerDisplay(Math.max(0, secondsLeft));
    if (secondsLeft <= 0) {
      void submitExam('time expired');
    }
  }, 1000);
}

function updateTimerDisplay(sec) {
  const timerEl = document.getElementById('exam-timer');
  if (!timerEl) return;
  const m = String(Math.floor(sec / 60)).padStart(2, '0');
  const s = String(sec % 60).padStart(2, '0');
  timerEl.innerText = `${m}:${s}`;
}

async function submitExam(reason = 'manual') {
  if (!activeExam || !currentUser || isSubmittingExam) return;
  isSubmittingExam = true;
  disableExamLockListeners();

  const finishedExam = activeExam;
  const attemptNumber = getAttemptCountForExam(finishedExam.id) + 1;

  try {
    let correct = 0;
    let wrong = 0;
    let unanswered = 0;
    const userAnswers = [];
    const posMark = Number(finishedExam.positive_mark || 1);
    const negMark = Number(finishedExam.negative_mark || 0);

    finishedExam.questions.forEach((item, idx) => {
      const selected = document.querySelector(`input[name="q_${idx}"]:checked`);
      if (!selected) {
        unanswered++;
        userAnswers.push(null);
      } else {
        const val = parseInt(selected.value, 10);
        userAnswers.push(val);
        if (val === item.ans) correct++;
        else wrong++;
      }
    });

    const rawScore = (correct * posMark) - (wrong * negMark);
    const finalScore = Number(rawScore.toFixed(2));
    const maxScore = Number((finishedExam.questions.length * posMark).toFixed(2));

    const resultRecord = {
      student_id: currentUser.id,
      exam_id: finishedExam.id,
      subject: finishedExam.subject,
      attempt_number: attemptNumber,
      total_questions: finishedExam.questions.length,
      correct_count: correct,
      wrong_count: wrong,
      unanswered_count: unanswered,
      score: finalScore,
      max_score: maxScore,
      user_answers: userAnswers,
      submitted_at: new Date().toISOString()
    };

    if (initSupabaseClient()) {
      const { error } = await sb.from('exam_results').insert([resultRecord]);
      if (error) console.error('Failed to save exam result:', error);
    }

    await loadData();

    openResultReviewView(finishedExam, resultRecord, reason);
  } catch (err) {
    console.error('submitExam failed:', err);
  } finally {
    activeExam = null;
    isSubmittingExam = false;
  }
}

// ==========================================
// 5. PAST EXAM & MISTAKE REVIEWER
// ==========================================
function openPastResultReview(resultId, source = 'mine') {
  const pool = source === 'admin' ? adminInspectedResults : myResults;
  const result = pool.find((r) => r.id === resultId);
  if (!result) return;

  const exam = allExams.find((e) => e.id === result.exam_id);
  if (!exam || !Array.isArray(exam.questions)) {
    alert('The original exam questions are no longer available for this record.');
    return;
  }

  openResultReviewView(exam, result, 'past_review');
}

function openResultReviewView(exam, result, mode = 'manual') {
  currentReviewContext = { exam, result, filter: 'all' };
  switchTab('exam-result');

  const negMark = Number(exam.negative_mark || 0);
  const isAuto = mode !== 'manual' && mode !== 'past_review';
  const headerText = mode === 'past_review'
    ? `Past Exam Review • ${exam.title} (Attempt #${result.attempt_number || 1})`
    : isAuto
      ? `Auto-Submitted (${mode}) • Attempt ${result.attempt_number || 1} of ${MAX_ATTEMPTS_PER_EXAM}`
      : `Exam Submitted • Attempt ${result.attempt_number || 1} of ${MAX_ATTEMPTS_PER_EXAM}`;

  const summaryBox = document.getElementById('result-summary-box');
  if (summaryBox) {
    summaryBox.innerHTML = `
      <p class="text-sm ${isAuto ? 'text-rose-600' : 'text-indigo-600'} font-semibold uppercase">${headerText}</p>
      <h2 class="text-4xl font-extrabold text-slate-900 my-2">${result.score} / ${result.max_score}</h2>
      <div class="flex justify-center gap-6 text-sm mt-3">
        <span class="text-emerald-600 font-semibold">Correct: ${result.correct_count}</span>
        <span class="text-rose-600 font-semibold">Wrong: ${result.wrong_count} (-${(Number(result.wrong_count) * negMark).toFixed(2)})</span>
        <span class="text-slate-500">Skipped: ${result.unanswered_count}</span>
      </div>
    `;
  }

  setReviewFilter('all');
}

function setReviewFilter(filterMode) {
  if (!currentReviewContext) return;
  currentReviewContext.filter = filterMode;

  const allBtn = document.getElementById('filter-review-all');
  const misBtn = document.getElementById('filter-review-mistakes');
  if (allBtn) {
    allBtn.className = filterMode === 'all'
      ? 'px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-medium'
      : 'px-3 py-1.5 rounded-lg border text-xs font-medium';
  }
  if (misBtn) {
    misBtn.className = filterMode === 'mistakes'
      ? 'px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-medium'
      : 'px-3 py-1.5 rounded-lg border text-xs font-medium';
  }

  const { exam, result } = currentReviewContext;
  const savedAnswers = Array.isArray(result.user_answers) ? result.user_answers : [];
  const hasSavedAnswers = savedAnswers.length > 0;
  const reviewContainer = document.getElementById('result-review-container');
  if (!reviewContainer) return;

  const items = exam.questions.map((item, idx) => {
    const picked = hasSavedAnswers && savedAnswers[idx] !== undefined ? savedAnswers[idx] : null;
    const isCorrect = hasSavedAnswers && picked === item.ans;
    const isWrongOrSkipped = !hasSavedAnswers || !isCorrect;
    return { item, idx, picked, isCorrect, isWrongOrSkipped };
  }).filter((entry) => filterMode === 'all' || entry.isWrongOrSkipped);

  if (!items.length) {
    reviewContainer.innerHTML = '<p class="text-sm text-emerald-700 font-medium">Zero mistakes or skipped questions on this attempt!</p>';
    return;
  }

  reviewContainer.innerHTML = items.map(({ item, idx, picked, isCorrect }) => {
    let badge = '<span class="text-xs px-2 py-0.5 rounded bg-slate-200 text-slate-700">Answer Key</span>';
    if (hasSavedAnswers) {
      badge = picked === null
        ? '<span class="text-xs px-2 py-0.5 rounded bg-slate-200 text-slate-700">Skipped</span>'
        : isCorrect
          ? '<span class="text-xs px-2 py-0.5 rounded bg-emerald-100 text-emerald-700">Correct</span>'
          : '<span class="text-xs px-2 py-0.5 rounded bg-rose-100 text-rose-700">Wrong</span>';
    }

    const yourAnswerLine = hasSavedAnswers
      ? `<p class="text-xs text-slate-600">Your Answer: <b>${picked !== null ? item.options[picked] : 'None (Skipped)'}</b></p>`
      : '';

    return `
      <div class="p-4 rounded-lg border ${isCorrect ? 'border-emerald-200 bg-emerald-50/30' : 'border-slate-200'}">
        <div class="flex justify-between items-start gap-2 mb-2">
          <p class="font-semibold text-sm">${idx + 1}. ${item.q}</p>
          ${badge}
        </div>
        ${yourAnswerLine}
        <p class="text-xs text-emerald-700">Correct Answer: <b>${item.options[item.ans]}</b></p>
        ${item.exp ? `<p class="text-xs text-slate-500 mt-2 bg-white p-2 rounded border">💡 ${item.exp}</p>` : ''}
      </div>
    `;
  }).join('');
}

// ==========================================
// 6. UNLISTED YOUTUBE LECTURE PLAYER
// ==========================================
function renderVideos() {
  const filter = document.getElementById('filter-video-subject')?.value || 'ALL';
  const filtered = filter === 'ALL' ? allVideos : allVideos.filter((v) => v.subject === filter);
  const grid = document.getElementById('videos-grid');
  if (!grid) return;

  if (!filtered.length) {
    grid.innerHTML = '<p class="text-slate-500">No lecture videos uploaded yet.</p>';
    return;
  }

  const admin = isAdminUser(userProfile);
  grid.innerHTML = filtered.map((v) => `
    <div class="bg-white rounded-xl shadow-sm border overflow-hidden">
      <div class="aspect-video bg-black">
        <iframe class="w-full h-full" src="https://www.youtube-nocookie.com/embed/${v.youtube_id}?rel=0" frameborder="0" allowfullscreen></iframe>
      </div>
      <div class="p-4 flex justify-between items-center">
        <div>
          <span class="text-xs font-bold text-indigo-600">${v.subject} • ${v.batch}</span>
          <h3 class="font-bold text-slate-800">${v.title}</h3>
        </div>
        ${admin ? `<button onclick="deleteVideo('${v.id}')" class="text-xs text-rose-600 hover:underline">Delete</button>` : ''}
      </div>
    </div>
  `).join('');
}

// ==========================================
// 7. SUBJECT-WISE PROGRESS RENDERER (STUDENT & ADMIN)
// ==========================================
function getExamTitleById(examId) {
  const found = allExams.find((e) => e.id === examId);
  return found ? found.title : 'Exam';
}

function renderProgressDashboard(results, statsGridId, historyBodyId, source = 'mine') {
  const stats = {};
  (results || []).forEach((r) => {
    if (!stats[r.subject]) {
      stats[r.subject] = { exams: 0, scored: 0, max: 0, correct: 0, wrong: 0 };
    }
    stats[r.subject].exams++;
    stats[r.subject].scored += Number(r.score || 0);
    stats[r.subject].max += Number(r.max_score || 0);
    stats[r.subject].correct += Number(r.correct_count || 0);
    stats[r.subject].wrong += Number(r.wrong_count || 0);
  });

  const statsGrid = document.getElementById(statsGridId);
  const subjects = Object.keys(stats);
  if (statsGrid) {
    statsGrid.innerHTML = subjects.length ? subjects.map((sub) => {
      const s = stats[sub];
      const pct = s.max > 0 ? Math.max(0, Math.min(100, Math.round((s.scored / s.max) * 100))) : 0;
      return `
        <div class="bg-white p-5 rounded-xl shadow-sm border">
          <h4 class="font-bold text-indigo-700">${sub}</h4>
          <p class="text-3xl font-extrabold my-1">${pct}%</p>
          <p class="text-xs text-slate-500">${s.exams} Attempt(s) • ${s.correct} Correct • ${s.wrong} Wrong</p>
          <div class="w-full bg-slate-200 h-2 rounded-full mt-3 overflow-hidden">
            <div class="bg-indigo-600 h-full" style="width: ${pct}%"></div>
          </div>
        </div>
      `;
    }).join('') : '<p class="text-slate-500">No exam attempts recorded yet.</p>';
  }

  const historyBody = document.getElementById(historyBodyId);
  if (historyBody) {
    historyBody.innerHTML = (results || []).map((r) => `
      <tr class="border-b">
        <td class="p-3 font-medium">${getExamTitleById(r.exam_id)}</td>
        <td class="p-3">${r.subject}</td>
        <td class="p-3 text-xs text-slate-500">#${r.attempt_number || 1}</td>
        <td class="p-3 text-emerald-600">${r.correct_count}</td>
        <td class="p-3 text-rose-600">${r.wrong_count}</td>
        <td class="p-3 font-bold">${r.score} / ${r.max_score}</td>
        <td class="p-3 text-slate-400 text-xs">${new Date(r.submitted_at).toLocaleDateString()}</td>
        <td class="p-3">
          <button onclick="openPastResultReview('${r.id}', '${source}')" class="px-2.5 py-1 rounded bg-indigo-100 text-indigo-700 text-xs font-medium">Review Mistakes</button>
        </td>
      </tr>
    `).join('');
  }
}

// ==========================================
// 8. ADMIN PANEL (WINDOWS, ASSIGNMENT, PROGRESS & PROMPT)
// ==========================================
function setDefaultExamScheduleInputs() {
  const startInput = document.getElementById('new-exam-start');
  const endInput = document.getElementById('new-exam-end');
  if (startInput && !startInput.value) {
    startInput.value = toLocalDateTimeInputValue(new Date());
  }
  if (endInput && !endInput.value) {
    const twoHoursLater = new Date(Date.now() + 2 * 60 * 60 * 1000);
    endInput.value = toLocalDateTimeInputValue(twoHoursLater);
  }
}

function renderAdminExamWindows() {
  const container = document.getElementById('admin-exam-windows-list');
  if (!container) return;

  if (!allExams.length) {
    container.innerHTML = '<p class="text-xs text-slate-500">No exams created yet.</p>';
    return;
  }

  container.innerHTML = allExams.map((exam) => {
    const win = getExamWindowStatus(exam);
    const badge = win.status === 'closed'
      ? '<span class="text-xs px-2 py-0.5 rounded bg-rose-100 text-rose-700">Closed</span>'
      : win.status === 'upcoming'
        ? '<span class="text-xs px-2 py-0.5 rounded bg-amber-500 text-slate-900">Upcoming</span>'
        : '<span class="text-xs px-2 py-0.5 rounded bg-emerald-100 text-emerald-700">Open</span>';

    const defaultStart = toLocalDateTimeInputValue(new Date());
    const defaultEnd = toLocalDateTimeInputValue(new Date(Date.now() + 2 * 60 * 60 * 1000));

    return `
      <div class="p-4 rounded-lg border bg-slate-50 flex flex-col gap-3">
        <div class="flex justify-between items-center gap-2">
          <div>
            <span class="font-bold text-sm">${exam.title}</span>
            <span class="text-xs text-slate-500 ml-2">${exam.batch} • ${exam.subject}</span>
          </div>
          ${badge}
        </div>
        <div class="grid sm:grid-cols-2 gap-3">
          <div>
            <label class="block text-xs text-slate-500 mb-1">New Start Time</label>
            <input type="datetime-local" id="reopen-start-${exam.id}" value="${exam.available_from ? toLocalDateTimeInputValue(exam.available_from) : defaultStart}" class="w-full border p-2 rounded-lg text-xs" />
          </div>
          <div>
            <label class="block text-xs text-slate-500 mb-1">New End Time</label>
            <input type="datetime-local" id="reopen-end-${exam.id}" value="${defaultEnd}" class="w-full border p-2 rounded-lg text-xs" />
          </div>
        </div>
        <div class="flex justify-end">
          <button type="button" onclick="reopenExamWindow('${exam.id}')" class="px-4 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold">Re-Open / Update Window</button>
        </div>
      </div>
    `;
  }).join('');
}

async function reopenExamWindow(examId) {
  try {
    if (!initSupabaseClient()) return;
    const startVal = document.getElementById(`reopen-start-${examId}`)?.value || '';
    const endVal = document.getElementById(`reopen-end-${examId}`)?.value || '';

    if (!startVal || !endVal) {
      alert('Please select both a new start time and new end time.');
      return;
    }

    const available_from = new Date(startVal).toISOString();
    const available_until = new Date(endVal).toISOString();

    if (new Date(available_until) <= new Date(available_from)) {
      alert('End time must be after start time.');
      return;
    }

    const { error } = await sb
      .from('exams')
      .update({ available_from, available_until })
      .eq('id', examId);

    if (error) throw error;

    alert('Exam window updated and re-opened for students!');
    await loadData();
  } catch (err) {
    console.error('reopenExamWindow failed:', err);
    alert(err?.message || 'Could not re-open exam window.');
  }
}

async function loadStudentsForAdmin() {
  try {
    if (!initSupabaseClient()) return;
    const { data, error } = await sb
      .from('profiles')
      .select('id, full_name, email, batch, role')
      .eq('role', 'student')
      .order('full_name', { ascending: true });
    if (error) throw error;

    allStudents = data || [];

    const studentSelect = document.getElementById('admin-student-select');
    if (studentSelect) {
      studentSelect.innerHTML = '<option value="">Select a student...</option>' +
        allStudents.map((s) => `<option value="${s.id}">${s.full_name} (${s.batch} • ${s.email})</option>`).join('');
    }
    renderStudentAssignmentChecklist();
  } catch (err) {
    console.error('loadStudentsForAdmin failed:', err);
  }
}

function renderStudentAssignmentChecklist() {
  const batch = document.getElementById('new-exam-batch')?.value || 'HSC';
  const container = document.getElementById('assign-students-list');
  if (!container) return;

  const matchingStudents = allStudents.filter((s) => s.batch === batch);
  if (!matchingStudents.length) {
    container.innerHTML = `<p class="text-xs text-slate-500">No students registered in ${batch} batch yet.</p>`;
    return;
  }

  container.innerHTML = matchingStudents.map((s) => `
    <label class="flex items-center gap-2 p-2 rounded border bg-white text-xs cursor-pointer">
      <input type="checkbox" class="assign-student-checkbox" value="${s.id}" />
      <span><b>${s.full_name}</b> (${s.email})</span>
    </label>
  `).join('');
}

function toggleSelectAllStudents(checked) {
  document.querySelectorAll('.assign-student-checkbox').forEach((cb) => {
    cb.checked = checked;
  });
}

async function loadAdminStudentProgress() {
  const studentId = document.getElementById('admin-student-select')?.value || '';
  const summaryEl = document.getElementById('admin-student-summary');
  const statsGrid = document.getElementById('admin-student-stats-grid');
  const historyWrapper = document.getElementById('admin-student-history-wrapper');

  if (!studentId) {
    adminInspectedResults = [];
    if (summaryEl) summaryEl.innerText = 'Choose a student above to inspect their subject-wise scores and exam attempts.';
    if (statsGrid) statsGrid.innerHTML = '';
    historyWrapper?.classList.add('hidden');
    return;
  }

  const student = allStudents.find((s) => s.id === studentId);
  try {
    const { data: results, error } = await sb
      .from('exam_results')
      .select('*')
      .eq('student_id', studentId)
      .order('submitted_at', { ascending: false });
    if (error) throw error;

    adminInspectedResults = results || [];
    if (summaryEl && student) {
      summaryEl.innerText = `Showing ${adminInspectedResults.length} total exam attempt(s) for ${student.full_name} (${student.batch} Batch).`;
    }
    historyWrapper?.classList.remove('hidden');
    renderProgressDashboard(adminInspectedResults, 'admin-student-stats-grid', 'admin-student-history-body', 'admin');
  } catch (err) {
    console.error('loadAdminStudentProgress failed:', err);
  }
}

function onAdminBatchOrSubjectChange() {
  const batch = document.getElementById('new-exam-batch')?.value || 'HSC';
  const selectEl = document.getElementById('new-exam-subject');
  if (selectEl) {
    selectEl.innerHTML = (BATCH_SUBJECTS[batch] || [])
      .map((s) => `<option value="${s}">${s}</option>`)
      .join('');
  }
  renderStudentAssignmentChecklist();
  updateGeneratedPrompt();
}

function buildJsonPromptText() {
  const batch = document.getElementById('new-exam-batch')?.value || 'HSC';
  const subject = document.getElementById('new-exam-subject')?.value || 'Biology';
  const chapter = (document.getElementById('new-exam-chapter')?.value || '').trim() || 'Specified Chapter';
  const count = parseInt(document.getElementById('new-exam-count')?.value || '25', 10) || 25;

  const isEnglish = subject.trim().toLowerCase() === 'english';
  const languageRule = isEnglish
    ? 'Write all questions ("q"), options ("options"), and explanations ("exp") in clear English.'
    : 'Write all questions ("q"), all 4 options ("options"), and all explanations ("exp") strictly in Bengali (বাংলা). Keep technical terms accurate.';

  const levelRule = batch === 'Medical'
    ? 'Target Bangladesh Medical Admission Test standard: high-yield textbook facts, exceptions, classifications, numerical values, and common admission traps.'
    : 'Target Bangladesh HSC exam standard: balanced mix of knowledge, understanding, and application/higher-order questions aligned with NCTB curriculum.';

  return [
    `Generate ${count} high-yield MCQs for Batch: ${batch}, Subject: ${subject}, Chapter/Topic: "${chapter}" based strictly on the provided source material.`,
    levelRule,
    languageRule,
    'Every item must have exactly 4 options ("options" array of length 4), "ans" as 0, 1, 2, or 3, and a concise "exp" explanation.',
    'Return ONLY a raw, valid JSON array with no markdown code fences and no extra text:',
    '[',
    '  {',
    '    "q": "Question text here?",',
    '    "options": ["Option 1", "Option 2", "Option 3", "Option 4"],',
    '    "ans": 0,',
    '    "exp": "Concise explanation here."',
    '  }',
    ']'
  ].join('\n');
}

function updateGeneratedPrompt() {
  const promptArea = document.getElementById('generated-json-prompt');
  if (promptArea) {
    promptArea.value = buildJsonPromptText();
  }
}

async function copyGeneratedPrompt() {
  const promptText = buildJsonPromptText();
  updateGeneratedPrompt();
  try {
    await navigator.clipboard.writeText(promptText);
    alert('Prompt copied to clipboard!');
  } catch {
    const promptArea = document.getElementById('generated-json-prompt');
    if (promptArea) {
      promptArea.select();
      document.execCommand('copy');
      alert('Prompt copied!');
    }
  }
}

function updateAdminVideoSubjects() {
  const batch = document.getElementById('new-video-batch')?.value || 'HSC';
  const selectEl = document.getElementById('new-video-subject');
  if (selectEl) {
    selectEl.innerHTML = (BATCH_SUBJECTS[batch] || [])
      .map((s) => `<option value="${s}">${s}</option>`)
      .join('');
  }
}

async function publishExam() {
  try {
    if (!initSupabaseClient()) return;

    const rawTitle = (document.getElementById('new-exam-title')?.value || '').trim();
    const chapter = (document.getElementById('new-exam-chapter')?.value || '').trim();
    const title = rawTitle || (chapter ? `${chapter} MCQ Exam` : '');
    const batch = document.getElementById('new-exam-batch')?.value || 'HSC';
    const subject = document.getElementById('new-exam-subject')?.value || 'Biology';
    const duration_minutes = parseInt(document.getElementById('new-exam-duration')?.value || '30', 10) || 30;
    const positive_mark = parseFloat(document.getElementById('new-exam-pos')?.value || '1');
    const negative_mark = parseFloat(document.getElementById('new-exam-neg')?.value || '0.25');
    const rawStart = document.getElementById('new-exam-start')?.value || '';
    const rawEnd = document.getElementById('new-exam-end')?.value || '';
    const rawJson = (document.getElementById('new-exam-json')?.value || '').trim();

    const assigned_students = Array.from(document.querySelectorAll('.assign-student-checkbox:checked'))
      .map((cb) => cb.value);

    if (!title || !rawJson) {
      alert('Please enter an exam title/chapter and paste the JSON questions.');
      return;
    }

    if (!rawStart || !rawEnd) {
      alert('Please set both the Exam Window Start and End date/time.');
      return;
    }

    const available_from = new Date(rawStart).toISOString();
    const available_until = new Date(rawEnd).toISOString();

    if (new Date(available_until) <= new Date(available_from)) {
      alert('Exam End date/time must be after the Start date/time.');
      return;
    }

    if (!assigned_students.length) {
      alert('Please select at least one student to assign this exam to.');
      return;
    }

    let questions;
    try {
      const cleaned = rawJson.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
      questions = JSON.parse(cleaned);
      if (!Array.isArray(questions) || !questions.length) throw new Error('Empty array');
    } catch {
      alert('Invalid JSON format. Make sure you pasted a valid JSON array from Gemini Plus.');
      return;
    }

    const { error } = await sb.from('exams').insert([{
      title,
      batch,
      subject,
      duration_minutes,
      positive_mark,
      negative_mark,
      available_from,
      available_until,
      assigned_students,
      questions
    }]);

    if (error) throw error;

    alert(`Exam published and assigned to ${assigned_students.length} student(s)!`);
    const titleInput = document.getElementById('new-exam-title');
    const jsonInput = document.getElementById('new-exam-json');
    if (titleInput) titleInput.value = '';
    if (jsonInput) jsonInput.value = '';
    toggleSelectAllStudents(false);

    await loadData();
    switchTab('exams');
  } catch (err) {
    console.error('publishExam failed:', err);
    alert(err?.message || 'Could not publish exam.');
  }
}

function extractYouTubeId(urlOrId) {
  const regExp = /(?:youtube\.com\/(?:[^\/]+\/.+\/|(?:v|e(?:mbed)?)\/|.*[?&]v=)|youtu\.be\/)([^"&?\/\s]{11})/;
  const match = urlOrId.match(regExp);
  return match ? match[1] : urlOrId.trim();
}

async function publishVideo() {
  try {
    if (!initSupabaseClient()) return;

    const title = (document.getElementById('new-video-title')?.value || '').trim();
    const rawUrl = (document.getElementById('new-video-url')?.value || '').trim();
    const batch = document.getElementById('new-video-batch')?.value || 'HSC';
    const subject = document.getElementById('new-video-subject')?.value || 'Biology';

    if (!title || !rawUrl) {
      alert('Enter video title and YouTube link.');
      return;
    }

    const youtube_id = extractYouTubeId(rawUrl);
    const { error } = await sb.from('videos').insert([{ title, batch, subject, youtube_id }]);
    if (error) throw error;

    alert('Lecture video added!');
    const titleInput = document.getElementById('new-video-title');
    const urlInput = document.getElementById('new-video-url');
    if (titleInput) titleInput.value = '';
    if (urlInput) urlInput.value = '';

    await loadData();
    switchTab('videos');
  } catch (err) {
    console.error('publishVideo failed:', err);
    alert(err?.message || 'Could not add video.');
  }
}

async function deleteExam(id) {
  try {
    if (!confirm('Delete this exam?')) return;
    if (!initSupabaseClient()) return;
    const { error } = await sb.from('exams').delete().eq('id', id);
    if (error) throw error;
    await loadData();
  } catch (err) {
    console.error('deleteExam failed:', err);
  }
}

async function deleteVideo(id) {
  try {
    if (!confirm('Delete this video?')) return;
    if (!initSupabaseClient()) return;
    const { error } = await sb.from('videos').delete().eq('id', id);
    if (error) throw error;
    await loadData();
  } catch (err) {
    console.error('deleteVideo failed:', err);
  }
}

// ==========================================
// 9. BOOTSTRAP LISTENERS & SESSION CHECK
// ==========================================
document.addEventListener('DOMContentLoaded', () => {
  const authForm = document.getElementById('auth-form');
  if (authForm) {
    authForm.addEventListener('submit', (e) => {
      void handleAuthSubmit(e);
    });
  }
  updateGeneratedPrompt();
  void initSession();
});