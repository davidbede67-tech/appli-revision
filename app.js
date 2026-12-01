'use strict';

const $ = (id) => document.getElementById(id);
const BASE_KEY = 'revise-data-v3';
const OLD_KEYS = ['revise-data-v2'];
const CIRC = 2 * Math.PI * 54;
const AI_MODEL = 'claude-sonnet-5-5';

/* ---------- Configuration Supabase ---------- */
const SUPABASE_URL = 'https://tbciieieeyojgiatjdmz.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_au4g-F-ylvYgS3GPsNmEag_AscztoQA';

const sb = (window.supabase && typeof window.supabase.createClient === 'function')
  ? window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true
      }
    })
  : null;

let currentUser = null;
let cloudSyncTimer = null;
let isSyncingCloud = false;

function userStorageKey(userId) {
  return userId ? `${BASE_KEY}:${userId}` : `${BASE_KEY}:guest`;
}

const PALETTE = [
  { bar: '#16865e', bg: '#dff3ea', fg: '#0f6a49' },
  { bar: '#3b82f6', bg: '#e0ecff', fg: '#1d4fa8' },
  { bar: '#f59e0b', bg: '#fdf0d3', fg: '#9a6200' },
  { bar: '#ec4899', bg: '#fde2ef', fg: '#a3205f' },
  { bar: '#8b5cf6', bg: '#ece5ff', fg: '#5a35b0' },
  { bar: '#14b8a6', bg: '#d9f5f1', fg: '#0d7a6e' },
  { bar: '#ef4444', bg: '#fde4e4', fg: '#a82222' }
];

/* ---------- Utilitaires ---------- */
function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
function isObj(o) { return o && typeof o === 'object' && !Array.isArray(o); }
function num(v, min, max, fb) {
  const n = parseInt(v, 10);
  if (isNaN(n)) return fb;
  return Math.min(max, Math.max(min, n));
}

let toastTimer = null;
function toast(msg) {
  const t = $('toast');
  if (!t) return;
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2400);
}

/* ---------- Données (localStorage + Cloud Supabase par compte) ---------- */
function defaults() {
  return {
    subjects: ['Maths', 'Français', 'Anglais'],
    sessions: [],
    workMin: 25,
    breakMin: 5,
    dailyGoalMin: 120,
    lastSubject: 'Maths',
    chapters: {
      Maths: [{ id: 1, title: 'Suites numériques', done: false }],
      Français: [],
      Anglais: []
    },
    cards: {
      Maths: [{ q: 'Dérivée de x²', a: '2x' }, { q: 'Limite de (1/x) en +∞', a: '0' }],
      Français: [],
      Anglais: []
    },
    summaries: [],
    quiz: { ok: 0, total: 0 },
    loadedPacks: [],
    apiKey: '',
    updatedAt: new Date().toISOString()
  };
}

function normalize(raw) {
  const base = defaults();
  const d = Object.assign({}, base, isObj(raw) ? raw : {});
  d.subjects = Array.isArray(d.subjects) ? d.subjects.filter((s) => typeof s === 'string' && s.trim()) : [];
  if (!d.subjects.length) d.subjects = base.subjects.slice();
  d.sessions = Array.isArray(d.sessions)
    ? d.sessions.filter((s) => s && typeof s.minutes === 'number' && s.date && !isNaN(new Date(s.date).getTime()))
    : [];
  d.workMin = num(d.workMin, 1, 180, 25);
  d.breakMin = num(d.breakMin, 1, 60, 5);
  d.dailyGoalMin = num(d.dailyGoalMin, 10, 720, 120);
  d.chapters = isObj(d.chapters) ? d.chapters : {};
  d.cards = isObj(d.cards) ? d.cards : {};
  d.subjects.forEach((s) => {
    d.chapters[s] = Array.isArray(d.chapters[s])
      ? d.chapters[s].filter((c) => c && c.title).map((c) => ({ id: c.id !== undefined ? c.id : uid(), title: String(c.title), done: !!c.done }))
      : [];
    d.cards[s] = Array.isArray(d.cards[s])
      ? d.cards[s].filter((c) => c && c.q && c.a).map((c) => ({ q: String(c.q), a: String(c.a), ch: c.ch ? String(c.ch) : '' }))
      : [];
  });
  d.summaries = Array.isArray(d.summaries) ? d.summaries.filter((s) => s && s.text) : [];
  d.quiz = isObj(d.quiz) ? { ok: num(d.quiz.ok, 0, 1e9, 0), total: num(d.quiz.total, 0, 1e9, 0) } : { ok: 0, total: 0 };
  d.loadedPacks = Array.isArray(d.loadedPacks) ? d.loadedPacks : [];
  d.apiKey = typeof d.apiKey === 'string' ? d.apiKey : '';
  d.updatedAt = typeof d.updatedAt === 'string' ? d.updatedAt : new Date().toISOString();
  if (!d.subjects.includes(d.lastSubject)) d.lastSubject = d.subjects[0];
  return d;
}

function loadLocalForUser(userId) {
  try {
    const k = userStorageKey(userId);
    let raw = localStorage.getItem(k);
    if (!raw && userId) {
      raw = localStorage.getItem(BASE_KEY);
    }
    if (!raw) {
      for (const ok of OLD_KEYS) {
        raw = localStorage.getItem(ok);
        if (raw) break;
      }
    }
    return normalize(raw ? JSON.parse(raw) : null);
  } catch (e) {
    return normalize(null);
  }
}

function saveLocalForUser(userId, payload) {
  try {
    localStorage.setItem(userStorageKey(userId), JSON.stringify(payload));
  } catch (e) {}
}

function setSyncStatus(msg) {
  const el = $('syncStatusText');
  if (el) el.textContent = msg;
}

async function pushToCloud(force = false) {
  if (!sb || !currentUser || isSyncingCloud) return;
  if (!force) {
    clearTimeout(cloudSyncTimer);
    cloudSyncTimer = setTimeout(() => pushToCloud(true), 700);
    return;
  }

  isSyncingCloud = true;
  setSyncStatus('Synchronisation avec Supabase…');
  try {
    const cleanPayload = Object.assign({}, data);
    delete cleanPayload.apiKey;
    cleanPayload.updatedAt = new Date().toISOString();
    data.updatedAt = cleanPayload.updatedAt;
    saveLocalForUser(currentUser.id, data);

    const meta = currentUser.user_metadata || {};
    const { error } = await sb
      .from('user_data')
      .upsert({
        user_id: currentUser.id,
        first_name: meta.first_name || '',
        last_name: meta.last_name || '',
        payload: cleanPayload,
        updated_at: cleanPayload.updatedAt
      }, { onConflict: 'user_id' });

    if (error) throw error;
    setSyncStatus('Synchronisé sur le compte (' + new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) + ') ✅');
  } catch (err) {
    setSyncStatus('Sauvegarde locale active (cloud : ' + (err.message || 'hors ligne') + ')');
  } finally {
    isSyncingCloud = false;
  }
}

async function pullFromCloudAndMerge(user) {
  const localData = loadLocalForUser(user.id);
  data = localData;

  if (!sb || !user) {
    loadPacks();
    resetTimer();
    renderAll();
    return;
  }

  setSyncStatus('Chargement des données du compte…');
  try {
    const { data: row, error } = await sb
      .from('user_data')
      .select('payload, updated_at')
      .eq('user_id', user.id)
      .maybeSingle();

    if (error) throw error;

    if (row && row.payload && isObj(row.payload)) {
      const cloudNorm = normalize(row.payload);
      const localTime = new Date(localData.updatedAt || 0).getTime();
      const cloudTime = new Date(row.updated_at || cloudNorm.updatedAt || 0).getTime();

      if (cloudTime >= localTime || localData.sessions.length === 0) {
        cloudNorm.apiKey = localData.apiKey || '';
        data = cloudNorm;
        saveLocalForUser(user.id, data);
      } else {
        await pushToCloud(true);
      }
    } else {
      await pushToCloud(true);
    }
    setSyncStatus('Données liées à ' + (user.email || 'ton compte') + ' ✅');
  } catch (err) {
    setSyncStatus('Mode local actif (' + (err.message || 'connexion cloud indisponible') + ')');
  }

  loadPacks();
  resetTimer();
  renderAll();
}

let data = loadLocalForUser(null);

function save() {
  data.updatedAt = new Date().toISOString();
  saveLocalForUser(currentUser ? currentUser.id : null, data);
  if (currentUser) pushToCloud(false);
}

function ensureSubject(name) {
  if (!data.subjects.includes(name)) data.subjects.push(name);
  if (!Array.isArray(data.chapters[name])) data.chapters[name] = [];
  if (!Array.isArray(data.cards[name])) data.cards[name] = [];
}

/* ---------- Authentification Supabase ---------- */
function setAuthMsg(msg, isError = false) {
  const el = $('authMessage');
  if (!el) return;
  el.textContent = msg || '';
  el.classList.toggle('err', !!isError);
  el.classList.toggle('ok', !!msg && !isError);
}

function switchAuthTab(tabName) {
  document.querySelectorAll('.auth-tab').forEach((b) => {
    b.classList.toggle('active', b.dataset.authTab === tabName);
  });
  $('loginForm')?.classList.toggle('hidden', tabName !== 'login');
  $('signupForm')?.classList.toggle('hidden', tabName !== 'signup');
  $('resetForm')?.classList.toggle('hidden', tabName !== 'reset');
  $('updatePassForm')?.classList.add('hidden');
  setAuthMsg('');
}

function updateUserHeaderUI(user) {
  const gate = $('authGate');
  const badge = $('userBadge');
  if (user) {
    gate?.classList.add('hidden');
    const meta = user.user_metadata || {};
    const fullName = [meta.first_name, meta.last_name].filter(Boolean).join(' ').trim();
    if (badge) badge.textContent = fullName || user.email || 'Compte';
  } else {
    gate?.classList.remove('hidden');
    if (badge) badge.textContent = 'Invité';
  }
}

document.querySelectorAll('.auth-tab').forEach((btn) => {
  btn.addEventListener('click', () => switchAuthTab(btn.dataset.authTab));
});

$('loginForm')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!sb) { setAuthMsg('SDK Supabase non chargé.', true); return; }
  const email = $('loginEmail').value.trim();
  const password = $('loginPassword').value;
  const btn = $('loginSubmitBtn');
  btn.disabled = true;
  setAuthMsg('Connexion en cours…');
  try {
    const { data: res, error } = await sb.auth.signInWithPassword({ email, password });
    if (error) throw error;
    currentUser = res.user;
    updateUserHeaderUI(currentUser);
    await pullFromCloudAndMerge(currentUser);
    toast('Connexion réussie 👋');
  } catch (err) {
    setAuthMsg(err.message || 'Échec de connexion.', true);
  } finally {
    btn.disabled = false;
  }
});

$('signupForm')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!sb) { setAuthMsg('SDK Supabase non chargé.', true); return; }
  const lastName = $('signupLastName').value.trim();
  const firstName = $('signupFirstName').value.trim();
  const email = $('signupEmail').value.trim();
  const password = $('signupPassword').value;
  const btn = $('signupSubmitBtn');
  btn.disabled = true;
  setAuthMsg('Création du compte…');
  try {
    const { data: res, error } = await sb.auth.signUp({
      email,
      password,
      options: {
        data: {
          first_name: firstName,
          last_name: lastName,
          full_name: `${firstName} ${lastName}`.trim()
        }
      }
    });
    if (error) throw error;
    if (res.session && res.user) {
      currentUser = res.user;
      updateUserHeaderUI(currentUser);
      await pullFromCloudAndMerge(currentUser);
      toast('Compte créé avec succès 🎉');
    } else {
      setAuthMsg('Inscription réussie ! Vérifie ta boîte e-mail pour confirmer ton compte, puis connecte-toi.', false);
    }
  } catch (err) {
    setAuthMsg(err.message || 'Impossible de créer le compte.', true);
  } finally {
    btn.disabled = false;
  }
});

$('resetForm')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!sb) { setAuthMsg('SDK Supabase non chargé.', true); return; }
  const email = $('resetEmail').value.trim();
  const btn = $('resetSubmitBtn');
  btn.disabled = true;
  setAuthMsg('Envoi du lien par e-mail…');
  try {
    const redirectTo = window.location.origin + window.location.pathname;
    const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo });
    if (error) throw error;
    setAuthMsg('Lien envoyé ! Vérifie ta boîte mail (et tes spams).', false);
  } catch (err) {
    setAuthMsg(err.message || 'Erreur lors de l’envoi du lien.', true);
  } finally {
    btn.disabled = false;
  }
});

$('updatePassForm')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!sb) return;
  const newPassword = $('newPasswordInput').value;
  const btn = $('updatePassBtn');
  btn.disabled = true;
  setAuthMsg('Mise à jour du mot de passe…');
  try {
    const { error } = await sb.auth.updateUser({ password: newPassword });
    if (error) throw error;
    $('newPasswordInput').value = '';
    $('updatePassForm').classList.add('hidden');
    setAuthMsg('Mot de passe mis à jour ✅', false);
    toast('Mot de passe modifié ✅');
    if (currentUser) {
      updateUserHeaderUI(currentUser);
      await pullFromCloudAndMerge(currentUser);
    }
  } catch (err) {
    setAuthMsg(err.message || 'Impossible de modifier le mot de passe.', true);
  } finally {
    btn.disabled = false;
  }
});

$('logoutBtn')?.addEventListener('click', async () => {
  if (currentUser) {
    await pushToCloud(true);
  }
  if (sb) {
    await sb.auth.signOut().catch(() => {});
  }
  currentUser = null;
  data = defaults();
  resetTimer();
  updateUserHeaderUI(null);
  switchAuthTab('login');
  toast('Déconnecté');
});

$('syncNowBtn')?.addEventListener('click', async () => {
  if (!currentUser) {
    toast('Connecte-toi pour synchroniser');
    return;
  }
  await pushToCloud(true);
  toast('Synchronisation terminée ☁️');
});

async function initAuth() {
  if (!sb) {
    updateUserHeaderUI(null);
    return;
  }

  sb.auth.onAuthStateChange(async (event, session) => {
    if (event === 'PASSWORD_RECOVERY') {
      currentUser = session?.user || null;
      $('authGate')?.classList.remove('hidden');
      document.querySelectorAll('.auth-tab').forEach((b) => b.classList.remove('active'));
      $('loginForm')?.classList.add('hidden');
      $('signupForm')?.classList.add('hidden');
      $('resetForm')?.classList.add('hidden');
      $('updatePassForm')?.classList.remove('hidden');
      setAuthMsg('Récupération de mot de passe activée.', false);
      return;
    }

    const nextUser = session?.user || null;
    const changed = (nextUser?.id || null) !== (currentUser?.id || null);
    currentUser = nextUser;
    updateUserHeaderUI(currentUser);
    if (currentUser && changed) {
      await pullFromCloudAndMerge(currentUser);
    }
  });

  try {
    const { data: sessData } = await sb.auth.getSession();
    currentUser = sessData?.session?.user || null;
    updateUserHeaderUI(currentUser);
    if (currentUser) {
      await pullFromCloudAndMerge(currentUser);
    }
  } catch (e) {
    updateUserHeaderUI(null);
  }
}

/* ---------- Chargement automatique de packs.js ---------- */
function loadPacks() {
  if (typeof DEFAULT_PACKS === 'undefined' || !isObj(DEFAULT_PACKS)) return;
  let changed = false;
  Object.keys(DEFAULT_PACKS).forEach((subj) => {
    const chapters = DEFAULT_PACKS[subj];
    if (!isObj(chapters)) return;
    Object.keys(chapters).forEach((chTitle) => {
      const id = subj + '|' + chTitle;
      if (data.loadedPacks.includes(id)) return;
      data.loadedPacks.push(id);
      changed = true;
      ensureSubject(subj);
      if (!data.chapters[subj].some((c) => c.title === chTitle)) {
        data.chapters[subj].push({ id: uid(), title: chTitle, done: false });
      }
      const cards = Array.isArray(chapters[chTitle]) ? chapters[chTitle] : [];
      cards.forEach((c) => {
        if (c && c.q && c.a && !data.cards[subj].some((x) => x.q === String(c.q))) {
          data.cards[subj].push({ q: String(c.q), a: String(c.a), ch: chTitle });
        }
      });
    });
  });
  if (changed) save();
}

/* ---------- Dates & stats ---------- */
function dayKey(d) {
  const x = new Date(d);
  return x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0');
}

function fmtMin(min) {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return h > 0 ? h + 'h' + String(m).padStart(2, '0') : m + ' min';
}

function computeStreak() {
  const days = new Set(data.sessions.map((s) => dayKey(s.date)));
  const d = new Date();
  if (!days.has(dayKey(d))) d.setDate(d.getDate() - 1);
  let streak = 0;
  while (days.has(dayKey(d))) {
    streak++;
    d.setDate(d.getDate() - 1);
  }
  return streak;
}

function minsByDay() {
  const m = {};
  data.sessions.forEach((s) => {
    const k = dayKey(s.date);
    m[k] = (m[k] || 0) + s.minutes;
  });
  return m;
}

function lastDays(n) {
  const out = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    out.push({
      key: dayKey(d),
      label: d.toLocaleDateString('fr-FR', { weekday: 'short' }).replace('.', '').slice(0, 3)
    });
  }
  return out;
}

/* ---------- Courbe de progression (SVG fluide) ---------- */
function renderCurve(el, n) {
  if (!el) return;
  const days = lastDays(n);
  const m = minsByDay();
  const vals = days.map((d) => m[d.key] || 0);
  const W = 320, H = 160, PL = 16, PR = 16, PT = 22, PB = 28;
  const max = Math.max(30, ...vals);
  const step = (W - PL - PR) / (n - 1);
  const pts = vals.map((v, i) => ({
    x: PL + i * step,
    y: PT + (H - PT - PB) * (1 - v / max),
    v: v
  }));

  let d = 'M' + pts[0].x.toFixed(1) + ' ' + pts[0].y.toFixed(1);
  for (let i = 1; i < pts.length; i++) {
    const p = pts[i - 1], c = pts[i];
    const mx = ((p.x + c.x) / 2).toFixed(1);
    d += ' C' + mx + ' ' + p.y.toFixed(1) + ' ' + mx + ' ' + c.y.toFixed(1) + ' ' + c.x.toFixed(1) + ' ' + c.y.toFixed(1);
  }
  const base = (H - PB).toFixed(1);
  const area = d + ' L' + pts[pts.length - 1].x.toFixed(1) + ' ' + base + ' L' + pts[0].x.toFixed(1) + ' ' + base + ' Z';
  const gid = 'cg-' + el.id;
  const labelEvery = n > 7 ? 2 : 1;

  let svg = '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Courbe de progression">';
  svg += '<defs><linearGradient id="' + gid + '" x1="0" y1="0" x2="0" y2="1">' +
    '<stop offset="0%" stop-color="#16865e" stop-opacity="0.28"/>' +
    '<stop offset="100%" stop-color="#16865e" stop-opacity="0"/></linearGradient></defs>';
  [0, 0.5, 1].forEach((r) => {
    const y = (PT + (H - PT - PB) * r).toFixed(1);
    svg += '<line class="curve-grid" x1="' + PL + '" x2="' + (W - PR) + '" y1="' + y + '" y2="' + y + '"/>';
  });
  svg += '<path class="curve-area" d="' + area + '" fill="url(#' + gid + ')"/>';
  svg += '<path class="curve-line" d="' + d + '"/>';
  pts.forEach((p, i) => {
    const last = i === pts.length - 1;
    svg += '<circle class="curve-dot' + (last ? ' last' : '') + '" cx="' + p.x.toFixed(1) + '" cy="' + p.y.toFixed(1) + '" r="' + (last ? 5 : 3.5) + '"/>';
    if (n <= 7 && p.v > 0) {
      svg += '<text class="val" x="' + p.x.toFixed(1) + '" y="' + (p.y - 9).toFixed(1) + '">' + p.v + '</text>';
    }
    if (i % labelEvery === (n - 1) % labelEvery) {
      svg += '<text x="' + p.x.toFixed(1) + '" y="' + (H - 8) + '">' + days[i].label + '</text>';
    }
  });
  svg += '</svg>';
  el.innerHTML = svg;

  try {
    const path = el.querySelector('.curve-line');
    const len = path && path.getTotalLength ? path.getTotalLength() : 0;
    if (len > 0) {
      path.style.strokeDasharray = len;
      path.style.strokeDashoffset = len;
      path.getBoundingClientRect();
      path.style.transition = 'stroke-dashoffset 1.1s ease';
      path.style.strokeDashoffset = 0;
    }
  } catch (e) {}
}

/* ---------- Son de fin ---------- */
function beep() {
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = new AC();
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.value = 880;
    gain.gain.setValueAtTime(0.25, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.6);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.6);
    setTimeout(() => { try { ctx.close(); } catch (e) {} }, 900);
  } catch (e) {}
}

/* ---------- Timer ---------- */
let mode = 'work';
let running = false;
let remaining = 0;
let endAt = 0;
let tick = null;

function totalSeconds() {
  return (mode === 'work' ? data.workMin : data.breakMin) * 60;
}

function fmt(sec) {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
}

function renderTimer() {
  $('time').textContent = fmt(remaining);
  $('modeLabel').textContent = mode === 'work' ? 'Travail' : 'Pause';
  $('modeLabel').classList.toggle('pause', mode === 'pause');
  const ring = document.querySelector('.ring');
  ring.classList.toggle('pause', mode === 'pause');
  ring.classList.toggle('running', running);
  const total = totalSeconds();
  const ratio = total ? remaining / total : 0;
  $('progress').style.strokeDashoffset = CIRC * (1 - ratio);
  $('startBtn').textContent = running ? 'Pause' : (remaining < total ? 'Reprendre' : 'Démarrer');
  document.title = running ? fmt(remaining) + ' – Révise' : 'Révise';
}

function startTimer() {
  if (running) return;
  running = true;
  endAt = Date.now() + remaining * 1000;
  clearInterval(tick);
  tick = setInterval(update, 250);
  renderTimer();
}

function pauseTimer() {
  running = false;
  clearInterval(tick);
  renderTimer();
}

function update() {
  remaining = Math.max(0, Math.round((endAt - Date.now()) / 1000));
  renderTimer();
  if (remaining <= 0) finish();
}

function finish() {
  clearInterval(tick);
  running = false;
  try { if (navigator.vibrate) navigator.vibrate([300, 150, 300]); } catch (e) {}
  beep();

  if (mode === 'work') {
    data.sessions.push({
      subject: $('subject').value || data.lastSubject || 'Sans matière',
      minutes: data.workMin,
      date: new Date().toISOString()
    });
    save();
    toast('Session terminée ! Place à la pause 🎉');
  } else {
    toast('Pause terminée, on repart ? 💪');
  }

  mode = mode === 'work' ? 'pause' : 'work';
  remaining = totalSeconds();
  renderTimer();
  renderHome();
  renderStats();
}

function resetTimer() {
  clearInterval(tick);
  running = false;
  mode = 'work';
  remaining = totalSeconds();
  renderTimer();
}

function onSettings() {
  data.workMin = num($('workMin').value, 1, 180, 25);
  data.breakMin = num($('breakMin').value, 1, 60, 5);
  data.dailyGoalMin = num($('dailyGoalMin').value, 10, 720, 120);
  $('workMin').value = data.workMin;
  $('breakMin').value = data.breakMin;
  $('dailyGoalMin').value = data.dailyGoalMin;
  save();
  if (!running) { remaining = totalSeconds(); renderTimer(); }
  renderHome();
  renderStats();
}

$('workMin').onchange = onSettings;
$('breakMin').onchange = onSettings;
$('dailyGoalMin').onchange = onSettings;
$('startBtn').onclick = () => (running ? pauseTimer() : startTimer());
$('resetBtn').onclick = resetTimer;

/* ---------- Matières ---------- */
function renderSubjects() {
  ['subject', 'studySubject', 'sumSubject'].forEach((id) => {
    const sel = $(id);
    sel.innerHTML = '';
    data.subjects.forEach((name) => {
      const opt = document.createElement('option');
      opt.value = name;
      opt.textContent = name;
      sel.appendChild(opt);
    });
    sel.value = data.subjects.includes(data.lastSubject) ? data.lastSubject : data.subjects[0];
  });
}

function setSubject(name) {
  if (!data.subjects.includes(name)) return;
  data.lastSubject = name;
  flashIndex = 0;
  save();
  renderSubjects();
  renderChapters();
  renderFlashcard();
  renderHome();
}

['subject', 'studySubject', 'sumSubject'].forEach((id) => {
  $(id).onchange = () => setSubject($(id).value);
});

$('addSubject').onclick = () => {
  const name = (prompt('Nom de la nouvelle matière ?') || '').trim();
  if (!name) return;
  const exists = data.subjects.find((s) => s.toLowerCase() === name.toLowerCase());
  if (!exists) ensureSubject(name);
  setSubject(exists || name);
};

/* ---------- Accueil ---------- */
function renderHome() {
  const today = dayKey(new Date());
  const todaySessions = data.sessions.filter((s) => dayKey(s.date) === today);
  const todayMin = todaySessions.reduce((t, s) => t + s.minutes, 0);
  const pct = Math.min(100, Math.round((todayMin / data.dailyGoalMin) * 100));
  const streak = computeStreak();

  $('homeToday').textContent = fmtMin(todayMin);
  $('homeTodaySub').textContent = todaySessions.length
    ? todaySessions.length + ' session' + (todaySessions.length > 1 ? 's' : '')
    : 'Aucune session';
  $('homeGoalPct').textContent = pct + '%';
  $('homeGoalBar').style.width = pct + '%';
  $('homeGoalText').textContent = todayMin + ' / ' + data.dailyGoalMin + ' min';
  $('homeStreak').textContent = streak + (streak > 1 ? ' jours' : ' jour');
  $('headerStreak').textContent = '🔥 ' + streak + ' j';

  const q = data.quiz;
  $('homeQuiz').textContent = q.total ? Math.round((q.ok / q.total) * 100) + '%' : '–';
  $('homeQuizSub').textContent = q.total ? q.ok + ' / ' + q.total + ' bonnes réponses' : 'Lance un quiz';

  const weekAgo = Date.now() - 7 * 864e5;
  const wk = {};
  data.sessions.forEach((s) => {
    if (new Date(s.date).getTime() >= weekAgo) wk[s.subject] = (wk[s.subject] || 0) + s.minutes;
  });

  const list = $('homeSubjects');
  list.innerHTML = '';
  data.subjects.forEach((name, i) => {
    const c = PALETTE[i % PALETTE.length];
    const chs = data.chapters[name] || [];
    const done = chs.filter((x) => x.done).length;
    const nb = (data.cards[name] || []).length;

    const li = document.createElement('li');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'lesson';
    btn.style.setProperty('--bar', c.bar);

    const bar = document.createElement('span');
    bar.className = 'lesson-bar';

    const body = document.createElement('div');
    body.className = 'lesson-body';
    const strong = document.createElement('strong');
    strong.textContent = name;
    const small = document.createElement('small');
    small.textContent = nb + ' carte' + (nb > 1 ? 's' : '') + ' · ' + fmtMin(wk[name] || 0) + ' cette semaine';
    body.appendChild(strong);
    body.appendChild(small);

    const badge = document.createElement('span');
    badge.className = 'badge';
    badge.style.background = c.bg;
    badge.style.color = c.fg;
    badge.textContent = chs.length ? done + '/' + chs.length + ' chap.' : 'Aucun chap.';

    btn.appendChild(bar);
    btn.appendChild(body);
    btn.appendChild(badge);
    btn.onclick = () => { setSubject(name); show('study'); };
    li.appendChild(btn);
    list.appendChild(li);
  });

  if ($('view-home').classList.contains('active')) renderCurve($('homeCurve'), 7);
}

/* ---------- Chapitres ---------- */
function updateChapCount() {
  const items = data.chapters[data.lastSubject] || [];
  const done = items.filter((c) => c.done).length;
  $('chapCount').textContent = items.length ? done + '/' + items.length : '';
}

function renderChapters() {
  const subj = data.lastSubject;
  const list = $('chapterList');
  list.innerHTML = '';
  const items = data.chapters[subj] || [];
  updateChapCount();

  if (!items.length) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = 'Aucun chapitre pour cette matière.';
    list.appendChild(li);
    return;
  }

  items.forEach((ch) => {
    const li = document.createElement('li');
    li.className = 'task' + (ch.done ? ' done' : '');

    const label = document.createElement('label');
    label.className = 'check';

    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = !!ch.done;

    const circle = document.createElement('span');
    circle.className = 'circle';

    const txt = document.createElement('span');
    txt.className = 'txt';
    txt.textContent = ch.title;

    box.onchange = () => {
      ch.done = box.checked;
      li.classList.toggle('done', ch.done);
      save();
      updateChapCount();
      renderHome();
    };

    label.appendChild(box);
    label.appendChild(circle);
    label.appendChild(txt);

    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'del-btn';
    del.textContent = '✕';
    del.setAttribute('aria-label', 'Supprimer le chapitre');
    del.onclick = () => {
      data.chapters[subj] = (data.chapters[subj] || []).filter((x) => x.id !== ch.id);
      save();
      renderChapters();
      renderHome();
    };

    li.appendChild(label);
    li.appendChild(del);
    list.appendChild(li);
  });
}

function addChapter() {
  const title = $('chapterInput').value.trim();
  if (!title) return;
  const subj = data.lastSubject;
  ensureSubject(subj);
  data.chapters[subj].push({ id: uid(), title: title, done: false });
  $('chapterInput').value = '';
  save();
  renderChapters();
  renderHome();
}
$('addChapterBtn').onclick = addChapter;
$('chapterInput').onkeydown = (e) => { if (e.key === 'Enter') addChapter(); };

/* ---------- Flashcards & Quiz ---------- */
let flashIndex = 0;
let quizMode = false;
let answered = false;

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const t = a[i]; a[i] = a[j]; a[j] = t;
  }
  return a;
}

$('addCardBtn').onclick = () => {
  const q = $('cardQ').value.trim();
  const a = $('cardA').value.trim();
  if (!q || !a) { toast('Remplis la question et la réponse'); return; }
  const subj = data.lastSubject;
  ensureSubject(subj);
  data.cards[subj].push({ q: q, a: a, ch: '' });
  $('cardQ').value = '';
  $('cardA').value = '';
  flashIndex = data.cards[subj].length - 1;
  save();
  renderFlashcard();
  renderHome();
  toast('Carte ajoutée ✅');
};

function renderFlashcard() {
  const subj = data.lastSubject;
  const deck = data.cards[subj] || [];
  answered = false;
  $('quizFeedback').textContent = '';
  $('quizFeedback').className = 'quiz-feedback';
  $('quizChoices').innerHTML = '';
  $('revealBtn').classList.toggle('hidden', quizMode);
  $('quizModeBtn').textContent = quizMode ? 'Mode Carte' : 'Mode Quiz';

  if (!deck.length) {
    $('flashCounter').textContent = '0 carte';
    $('flashPrompt').textContent = 'Aucune carte en ' + subj + '. Ajoutes-en une ci-dessus.';
    $('flashAnswer').classList.add('hidden');
    $('quizChoices').classList.add('hidden');
    $('delCardBtn').disabled = true;
    $('nextCardBtn').disabled = true;
    return;
  }

  $('delCardBtn').disabled = false;
  $('nextCardBtn').disabled = false;
  flashIndex = ((flashIndex % deck.length) + deck.length) % deck.length;
  const card = deck[flashIndex];
  $('flashCounter').textContent = 'Carte ' + (flashIndex + 1) + ' / ' + deck.length + ' · ' + subj + (card.ch ? ' · ' + card.ch : '');
  $('flashPrompt').textContent = card.q;
  $('flashAnswer').textContent = card.a;
  $('flashAnswer').classList.add('hidden');

  if (!quizMode) {
    $('quizChoices').classList.add('hidden');
    return;
  }

  $('quizChoices').classList.remove('hidden');
  const same = shuffle(deck.map((c) => c.a).filter((x) => x !== card.a));
  const others = [];
  Object.keys(data.cards).forEach((k) => {
    if (k !== subj) data.cards[k].forEach((c) => { if (c.a !== card.a) others.push(c.a); });
  });
  const generic = ['Je ne sais pas', 'Aucune de ces réponses', 'Cela dépend', 'Les deux'];

  const options = [card.a];
  [...same, ...shuffle(others), ...generic].forEach((item) => {
    if (!options.includes(item) && options.length < 4) options.push(item);
  });

  shuffle(options).forEach((opt) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'quiz-choice';
    btn.textContent = opt;
    btn.onclick = () => {
      if (answered) return;
      answered = true;
      const ok = opt === card.a;
      data.quiz.total++;
      if (ok) data.quiz.ok++;
      save();
      btn.classList.add(ok ? 'correct' : 'wrong');
      if (!ok) {
        Array.from($('quizChoices').children).forEach((b) => {
          if (b.textContent === card.a) b.classList.add('correct');
        });
      }
      $('quizFeedback').textContent = ok ? '✅ Bonne réponse !' : '❌ Raté, la réponse était : ' + card.a;
      $('quizFeedback').className = 'quiz-feedback ' + (ok ? 'ok' : 'ko');
      renderHome();
    };
    $('quizChoices').appendChild(btn);
  });
}

$('revealBtn').onclick = () => $('flashAnswer').classList.toggle('hidden');
$('nextCardBtn').onclick = () => { flashIndex++; renderFlashcard(); };
$('quizModeBtn').onclick = () => { quizMode = !quizMode; renderFlashcard(); };
$('delCardBtn').onclick = () => {
  const deck = data.cards[data.lastSubject] || [];
  if (!deck.length) return;
  if (!confirm('Supprimer cette carte ?')) return;
  const i = ((flashIndex % deck.length) + deck.length) % deck.length;
  deck.splice(i, 1);
  if (flashIndex >= deck.length) flashIndex = 0;
  save();
  renderFlashcard();
  renderHome();
  toast('Carte supprimée');
};

/* ---------- Résumé de sujet ---------- */
const STOP = new Set((
  'le la les un une des du de d l et ou mais donc or ni car que qui quoi dont où ce cet cette ces se sa son ses leur leurs ' +
  'mon ma mes ton ta tes notre nos votre vos à au aux en dans par pour sur sous avec sans entre vers chez comme si ne pas ' +
  'plus moins très trop aussi alors ainsi puis ensuite cela ça ceci celui celle ceux celles il elle ils elles on nous vous ' +
  'je tu me te lui est sont était étaient être été avoir ont avait avaient fait faire peut peuvent doit doivent tout tous ' +
  'toute toutes autre autres même chaque quel quelle quels quelles bien cette quand lors afin selon the and for with that this from'
).split(' '));

const DEF_RE = /\b(est (un|une|le|la|l['’]|les|des)\b|sont (des|les)\b|on appelle|appelle-t-on|est appelée?|désigne|se définit|est définie?|définition|signifie|correspond à|consiste à)/i;
const COLON_RE = /^[A-ZÀ-Ý][^:]{2,40}:\s+\S/;
const CUE_RE = /\b(important|importante|retenir|retiens|rappel|rappelons|attention|remarque|notons|théorème|propriété|règle|conclusion|en résumé|toujours|jamais|essentiel|essentielle|nécessaire|suffisante?|conséquence)\b/i;
const MATH_RE = /[=≈≠≤≥∑∫√±]|\blim\b|\^/;

let currentSummary = null;

function units(text) {
  return String(text || '')
    .replace(/\r/g, '')
    .replace(/([.!?…])\s+/g, '$1\n')
    .split(/\n+/)
    .map((s) => s.replace(/^[\s\-–•*#>]+/, '').replace(/^\d+[.)]\s+/, '').trim())
    .filter((s) => s.length >= 3);
}

function clip(s, n) {
  if (s.length <= n) return s;
  const cut = s.slice(0, n);
  const i = cut.lastIndexOf(' ');
  return (i > n * 0.6 ? cut.slice(0, i) : cut) + '…';
}

function wordsOf(s) {
  return (s.toLowerCase().match(/[a-zàâäçéèêëîïôöùûüÿœæ]{4,}/g) || []).filter((w) => !STOP.has(w));
}

function cap(w) { return w.charAt(0).toUpperCase() + w.slice(1); }

function buildSummary(text, title) {
  const all = units(text);
  const sentences = all.filter((s) => s.length >= 20);
  if (text.trim().length < 60 || sentences.length < 2) return null;

  const freq = {};
  sentences.forEach((s) => wordsOf(s).forEach((w) => { freq[w] = (freq[w] || 0) + 1; }));

  const used = new Set();
  const take = (arr, max) => {
    const out = [];
    for (const s of arr) {
      if (out.length >= max) break;
      if (used.has(s)) continue;
      used.add(s);
      out.push(clip(s, 260));
    }
    return out;
  };

  const formulas = take(all.filter((s) => s.length <= 120 && MATH_RE.test(s) && s.split(/\s+/).length <= 16), 8);
  const definitions = take(sentences.filter((s) => s.length <= 240 && (DEF_RE.test(s) || COLON_RE.test(s))), 6);
  const remember = take(sentences.filter((s) => CUE_RE.test(s)), 5);

  const k = Math.max(3, Math.min(8, Math.round(sentences.length * 0.12)));
  const ideas = sentences
    .map((s, i) => {
      const ws = wordsOf(s);
      let sc = 0;
      Array.from(new Set(ws)).forEach((w) => { sc += freq[w]; });
      sc = sc / Math.sqrt(ws.length + 4);
      if (i < 3) sc *= 1.15;
      return { s: s, i: i, sc: sc };
    })
    .filter((o) => !used.has(o.s) && o.s.length <= 300)
    .sort((a, b) => b.sc - a.sc)
    .slice(0, k)
    .sort((a, b) => a.i - b.i)
    .map((o) => clip(o.s, 260));

  const sortedWords = Object.keys(freq).sort((a, b) => freq[b] - freq[a]);
  let keywords = sortedWords.filter((w) => freq[w] >= 2).slice(0, 8);
  if (!keywords.length) keywords = sortedWords.slice(0, 5);

  const parts = ['# ' + (title || 'Résumé')];
  if (keywords.length) { parts.push('', '## Mots-clés', keywords.map(cap).join(', ')); }
  [['Idées clés', ideas], ['Définitions', definitions], ['Formules / relations', formulas], ['À retenir', remember]]
    .forEach((sec) => {
      if (sec[1].length) {
        parts.push('', '## ' + sec[0]);
        sec[1].forEach((x) => parts.push('- ' + x));
      }
    });
  return parts.join('\n');
}

function renderMarkdownLite(container, text) {
  container.innerHTML = '';
  let ul = null;
  String(text).split('\n').forEach((raw) => {
    const line = raw.trim();
    if (!line) { ul = null; return; }
    let m = line.match(/^#{1,4}\s+(.*)$/);
    if (m) {
      ul = null;
      const h = document.createElement('h3');
      h.textContent = m[1].replace(/\*\*/g, '');
      container.appendChild(h);
      return;
    }
    m = line.match(/^[-*•]\s+(.*)$/);
    if (m) {
      if (!ul) { ul = document.createElement('ul'); container.appendChild(ul); }
      const li = document.createElement('li');
      li.textContent = m[1].replace(/\*\*/g, '');
      ul.appendChild(li);
      return;
    }
    ul = null;
    const p = document.createElement('p');
    p.textContent = line.replace(/\*\*/g, '');
    container.appendChild(p);
  });
}

function getTitle(text) {
  const t = $('sumTitle').value.trim();
  if (t) return t;
  const first = units(text)[0] || '';
  return clip(first, 40) || 'Résumé';
}

function showSummary(title, text) {
  currentSummary = { title: title, text: text };
  renderMarkdownLite($('sumOut'), text);
  $('sumResult').classList.remove('hidden');
  setTimeout(() => $('sumResult').scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
}

function updateSumCount() {
  const n = ($('sumText').value.trim().match(/\S+/g) || []).length;
  $('sumCount').textContent = n + ' mot' + (n > 1 ? 's' : '');
}
$('sumText').oninput = updateSumCount;

$('sumFile').onchange = (e) => {
  const f = e.target.files && e.target.files[0];
  if (!f) return;
  if (f.size > 1.5 * 1024 * 1024) {
    toast('Fichier trop lourd (max 1,5 Mo)');
    e.target.value = '';
    return;
  }
  const reader = new FileReader();
  reader.onload = () => {
    $('sumText').value = String(reader.result || '');
    if (!$('sumTitle').value.trim()) $('sumTitle').value = f.name.replace(/\.[^.]+$/, '');
    updateSumCount();
    toast('Fichier importé ✅');
  };
  reader.onerror = () => toast('Lecture du fichier impossible');
  reader.readAsText(f);
  e.target.value = '';
};

$('sumBtn').onclick = () => {
  const text = $('sumText').value.trim();
  const out = buildSummary(text, getTitle(text));
  if (!out) { toast('Texte trop court pour faire un résumé'); return; }
  showSummary(getTitle(text), out);
};

$('sumClearBtn').onclick = () => {
  $('sumText').value = '';
  $('sumTitle').value = '';
  $('sumResult').classList.add('hidden');
  currentSummary = null;
  updateSumCount();
};

async function summarizeAI(text) {
  const prompt =
    "Tu es un assistant de révision. Résume le texte suivant pour un étudiant, en français, avec exactement cette structure Markdown :\n" +
    "## Idées clés\n- ...\n## Définitions\n- ...\n## Formules\n- ...\n## À retenir\n- ...\n" +
    "Sois concis et fidèle au texte, n'invente rien, et omets une section si elle est vide.\n\nTEXTE :\n" + text.slice(0, 20000);

  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': data.apiKey,
      'anthropic-version': '2023-06-01',
      'anthropic-dangerous-direct-browser-access': 'true'
    },
    body: JSON.stringify({
      model: AI_MODEL,
      max_tokens: 1500,
      messages: [{ role: 'user', content: prompt }]
    })
  });
  if (!res.ok) {
    let msg = 'Erreur ' + res.status;
    try {
      const j = await res.json();
      if (j && j.error && j.error.message) msg = j.error.message;
    } catch (e) {}
    throw new Error(msg);
  }
  const j = await res.json();
  const out = (j.content || []).map((b) => b.text || '').join('').trim();
  if (!out) throw new Error('Réponse vide');
  return out;
}

$('sumAiBtn').onclick = async () => {
  const text = $('sumText').value.trim();
  if (text.length < 60) { toast('Texte trop court'); return; }
  if (!data.apiKey) { toast('Ajoute ta clé dans les réglages IA'); return; }
  const btn = $('sumAiBtn');
  const old = btn.textContent;
  btn.disabled = true;
  btn.textContent = 'Analyse…';
  try {
    const out = await summarizeAI(text);
    showSummary(getTitle(text), '# ' + getTitle(text) + '\n\n' + out);
  } catch (e) {
    toast('IA indisponible : ' + (e && e.message ? e.message : 'erreur'));
  } finally {
    btn.disabled = false;
    btn.textContent = old;
  }
};

function copyText(text) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    return navigator.clipboard.writeText(text);
  }
  return new Promise((resolve, reject) => {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (e) {}
    ta.remove();
    ok ? resolve() : reject(new Error('copy'));
  });
}

function doCopy(text) {
  copyText(text).then(() => toast('Copié ✅')).catch(() => toast('Copie impossible'));
}

$('sumCopyBtn').onclick = () => { if (currentSummary) doCopy(currentSummary.text); };

$('sumSaveBtn').onclick = () => {
  if (!currentSummary) return;
  data.summaries.unshift({
    id: uid(),
    title: currentSummary.title,
    subject: data.lastSubject,
    date: new Date().toISOString(),
    text: currentSummary.text
  });
  if (data.summaries.length > 50) data.summaries.length = 50;
  save();
  renderSavedSummaries();
  toast('Résumé enregistré 💾');
};

function renderSavedSummaries() {
  const list = $('savedList');
  list.innerHTML = '';
  if (!data.summaries.length) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = 'Aucun résumé enregistré.';
    list.appendChild(li);
    return;
  }
  data.summaries.forEach((s) => {
    const li = document.createElement('li');
    li.className = 'saved-item';

    const info = document.createElement('div');
    info.className = 'info';
    const strong = document.createElement('strong');
    strong.textContent = s.title || 'Résumé';
    const small = document.createElement('small');
    small.textContent = (s.subject || '') + ' · ' +
      new Date(s.date).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' });
    info.appendChild(strong);
    info.appendChild(small);

    const view = document.createElement('button');
    view.type = 'button';
    view.textContent = 'Voir';
    view.onclick = () => showSummary(s.title, s.text);

    const copy = document.createElement('button');
    copy.type = 'button';
    copy.textContent = 'Copier';
    copy.onclick = () => doCopy(s.text);

    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'x';
    del.textContent = '✕';
    del.setAttribute('aria-label', 'Supprimer le résumé');
    del.onclick = () => {
      if (!confirm('Supprimer ce résumé ?')) return;
      data.summaries = data.summaries.filter((x) => x.id !== s.id);
      save();
      renderSavedSummaries();
    };

    li.appendChild(info);
    li.appendChild(view);
    li.appendChild(copy);
    li.appendChild(del);
    list.appendChild(li);
  });
}

function renderAiState() {
  $('sumAiBtn').classList.toggle('hidden', !data.apiKey);
  $('apiState').textContent = data.apiKey ? 'Clé enregistrée sur cet appareil ✅' : 'Aucune clé enregistrée';
}

$('apiSaveBtn').onclick = () => {
  const k = $('apiKeyInput').value.trim();
  if (!k) { toast('Colle ta clé d\'abord'); return; }
  data.apiKey = k;
  $('apiKeyInput').value = '';
  save();
  renderAiState();
  toast('Clé enregistrée');
};

$('apiClearBtn').onclick = () => {
  data.apiKey = '';
  save();
  renderAiState();
  toast('Clé supprimée');
};

/* ---------- Statistiques ---------- */
function addLi(list, left, right, muted) {
  const li = document.createElement('li');
  const a = document.createElement('span');
  const b = document.createElement('span');
  a.textContent = left;
  b.textContent = right;
  if (muted) b.className = 'muted';
  li.appendChild(a);
  li.appendChild(b);
  list.appendChild(li);
}

function renderStats() {
  const today = dayKey(new Date());
  const weekAgo = Date.now() - 7 * 864e5;
  let todayMin = 0, weekMin = 0;
  const per = {};

  data.sessions.forEach((s) => {
    if (dayKey(s.date) === today) todayMin += s.minutes;
    if (new Date(s.date).getTime() >= weekAgo) weekMin += s.minutes;
    per[s.subject] = (per[s.subject] || 0) + s.minutes;
  });

  $('statToday').textContent = fmtMin(todayMin);
  $('statWeek').textContent = fmtMin(weekMin);
  $('statStreak').textContent = computeStreak();

  const bySubject = $('bySubject');
  bySubject.innerHTML = '';
  Object.keys(per).forEach((name) => addLi(bySubject, name, fmtMin(per[name]), false));
  if (!Object.keys(per).length) addLi(bySubject, "Aucune session pour l'instant", '', true);

  const hist = $('history');
  hist.innerHTML = '';
  data.sessions.slice(-20).reverse().forEach((s) => {
    const when = new Date(s.date).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
    addLi(hist, s.subject + ' · ' + fmtMin(s.minutes), when, true);
  });
  if (!data.sessions.length) addLi(hist, 'Rien pour le moment', '', true);
  if ($('view-stats').classList.contains('active')) drawAxisCurveFromDays($('statCurve'), 14);
}

/* ---------- Export / Import / Reset ---------- */
function exportData() {
  const copy = Object.assign({}, data);
  delete copy.apiKey;
  const blob = new Blob([JSON.stringify(copy, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'revise-backup-' + dayKey(new Date()) + '.json';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  toast('Sauvegarde exportée 💾');
}
$('exportBtn').onclick = exportData;

$('importBtn').onclick = () => $('importFile').click();
$('importFile').onchange = (e) => {
  const file = e.target.files && e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const parsed = JSON.parse(reader.result);
      if (!isObj(parsed)) throw new Error('format');
      const key = data.apiKey;
      data = normalize(parsed);
      data.apiKey = key;
      save();
      loadPacks();
      resetTimer();
      renderAll();
      toast('Sauvegarde importée ✅');
    } catch (err) {
      toast('Fichier JSON invalide');
    }
  };
  reader.onerror = () => toast('Lecture du fichier impossible');
  reader.readAsText(file);
  e.target.value = '';
};

$('clearBtn').onclick = () => {
  if (!confirm("Effacer tout l'historique et toutes les données ?")) return;
  data = normalize(null);
  save();
  loadPacks();
  resetTimer();
  flashIndex = 0;
  currentSummary = null;
  $('sumResult').classList.add('hidden');
  renderAll();
  toast('Données effacées');
};

/* ---------- Navigation ---------- */
const VIEWS = ['home', 'timer', 'study', 'summary', 'stats'];

function show(view) {
  VIEWS.forEach((v) => {
    $('view-' + v).classList.toggle('active', v === view);
    const nb = document.querySelector('.bottom-nav [data-view="' + v + '"]');
    if (nb) nb.classList.toggle('active', v === view);
  });
  if (view === 'home') renderHome();
  if (view === 'study') { renderChapters(); renderFlashcard(); }
  if (view === 'summary') renderSavedSummaries();
  if (view === 'stats') renderStats();
  window.scrollTo({ top: 0 });
}

document.querySelectorAll('.bottom-nav [data-view]').forEach((btn) => {
  btn.onclick = () => show(btn.dataset.view);
});

document.querySelectorAll('.pill').forEach((btn) => {
  btn.onclick = () => {
    const a = btn.dataset.action;
    if (a === 'start') { show('timer'); startTimer(); }
    else if (a === 'cards') {
      show('study');
      setTimeout(() => $('cardsSection').scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
    }
    else if (a === 'summary') show('summary');
    else if (a === 'stats') show('stats');
    else if (a === 'export') exportData();
  };
});

/* ---------- Rendu global & démarrage ---------- */
function renderAll() {
  $('workMin').value = data.workMin;
  $('breakMin').value = data.breakMin;
  $('dailyGoalMin').value = data.dailyGoalMin;
  renderSubjects();
  renderTimer();
  renderChapters();
  renderFlashcard();
  renderSavedSummaries();
  renderAiState();
  renderHome();
  renderStats();
  updateSumCount();
}

loadPacks();
remaining = totalSeconds();
try {
  $('headerDate').textContent = new Date().toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
} catch (e) {}
renderAll();
initAuth();

if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

/* ---------- Courbe avec ordonnée / abscisse ---------- */
function drawAxisCurveFromDays(container, days = 7) {
  if (!container) return;
  const sessions = (typeof data !== 'undefined' && Array.isArray(data.sessions)) ? data.sessions : [];
  const now = new Date();
  const buckets = [];

  for (let d = days - 1; d >= 0; d--) {
    const dt = new Date(now.getFullYear(), now.getMonth(), now.getDate() - d);
    const key = dt.toISOString().slice(0, 10);
    const label = dt.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' });
    const totalMin = sessions
      .filter(s => typeof s.date === 'string' && s.date.slice(0, 10) === key)
      .reduce((acc, s) => acc + (Number(s.minutes) || 0), 0);
    buckets.push({ label, val: totalMin });
  }

  const W = 360, H = 185, padL = 38, padR = 12, padT = 14, padB = 26;
  const pw = W - padL - padR, ph = H - padT - padB;
  const vals = buckets.map(b => b.val);
  const rawMax = Math.max(...vals, 30);
  const stepUnit = rawMax <= 120 ? 30 : 50;
  const maxV = Math.ceil(rawMax / stepUnit) * stepUnit;

  const xPos = i => buckets.length === 1 ? padL + pw / 2 : padL + (i / (buckets.length - 1)) * pw;
  const yPos = v => padT + ph - (v / (maxV || 1)) * ph;

  let grid = '';
  for (let i = 0; i <= 5; i++) {
    const v = Math.round((i / 5) * maxV);
    const y = yPos(v).toFixed(1);
    grid += `<line class="curve-grid-h" x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}"/>`
         + `<text class="curve-y" x="${padL - 6}" y="${Number(y) + 3}">${v}</text>`;
  }
  const stepX = Math.max(1, Math.ceil((buckets.length - 1) / 5));
  const last = buckets.length - 1;
  buckets.forEach((b, i) => {
    if (i === 0 || i === last || (i % stepX === 0 && last - i >= stepX)) {
      const x = xPos(i).toFixed(1);
      grid += `<line class="curve-grid-v" x1="${x}" y1="${padT}" x2="${x}" y2="${padT + ph}"/>`
           + `<text class="curve-x" x="${x}" y="${H - 7}">${b.label}</text>`;
    }
  });

  const pts = buckets.map((b, i) => `${xPos(i).toFixed(1)},${yPos(b.val).toFixed(1)}`).join(' ');
  container.innerHTML = `<svg viewBox="0 0 ${W} ${H}">`
    + grid
    + `<line class="curve-axis" x1="${padL}" y1="${padT}" x2="${padL}" y2="${padT + ph}"/>`
    + `<line class="curve-axis" x1="${padL}" y1="${padT + ph}" x2="${W - padR}" y2="${padT + ph}"/>`
    + `<polyline class="curve-line" points="${pts}"/>`
    + `</svg>`;
}

/* ---------- Atelier Devoirs (Créer devoir & Corriger) ---------- */
(function initAtelierDevoirs() {
  const tabs = document.querySelectorAll('.atelier-tab');
  const panelLesson = document.getElementById('panel-lesson');
  const panelCorriger = document.getElementById('panel-corriger');
  const actResume = document.getElementById('actions-resume');
  const actDevoir = document.getElementById('actions-devoir');
  let generatedExos = [];

  tabs.forEach(btn => {
    btn.addEventListener('click', () => {
      tabs.forEach(t => t.classList.remove('active'));
      btn.classList.add('active');
      const mode = btn.dataset.atelier;
      panelLesson?.classList.toggle('hidden', mode === 'corriger');
      panelCorriger?.classList.toggle('hidden', mode !== 'corriger');
      actResume?.classList.toggle('hidden', mode !== 'resume');
      actDevoir?.classList.toggle('hidden', mode !== 'devoir');
    });
  });

  document.getElementById('makeExoBtn')?.addEventListener('click', () => {
    const raw = (document.getElementById('sumText')?.value || '').trim();
    if (!raw) return alert('Colle d’abord le texte de ta leçon.');
    const lines = raw.split(/\n+/).map(l => l.trim()).filter(l => l.length > 20 && !/^[-=]+$/.test(l));
    generatedExos = [];

    lines.forEach(line => {
      if (line.includes(':')) {
        const [notion, def] = line.split(/:(.+)/);
        if (notion && def && def.trim().length > 8) {
          generatedExos.push({
            type: 'Définition / Propriété',
            q: `Explique ou définis précisément : ${notion.replace(/^[-*•\d.]+\s*/, '').trim()}`,
            a: def.trim()
          });
        }
      } else if (/[=≤≥∈⊂√]/.test(line)) {
        generatedExos.push({
          type: 'Application / Formule',
          q: `Énonce et explique la relation suivante vue dans le cours : "${line.slice(0, 70)}..."`,
          a: line
        });
      }
    });

    if (!generatedExos.length) {
      lines.slice(0, 5).forEach((l, idx) => {
        generatedExos.push({
          type: `Question ${idx + 1}`,
          q: `Résume avec tes propres mots le point suivant de la leçon : "${l.slice(0, 65)}..."`,
          a: l
        });
      });
    }

    generatedExos = generatedExos.slice(0, 6);
    const out = document.getElementById('exoOut');
    const card = document.getElementById('exoResult');
    const cnt = document.getElementById('exoCount');
    if (out && card) {
      if (cnt) cnt.textContent = `${generatedExos.length} exercice(s)`;
      out.innerHTML = generatedExos.map((ex, i) => `
        <div class="exo-card">
          <span class="exo-tag">${ex.type}</span>
          <div class="exo-q">${i + 1}. ${ex.q}</div>
          <div class="exo-corr"><strong>Corrigé :</strong> ${ex.a}</div>
        </div>
      `).join('');
      card.classList.remove('hidden');
    }
  });

  document.getElementById('sendToQuizBtn')?.addEventListener('click', () => {
    if (!generatedExos.length) return alert('Génère d’abord des exercices avec le bouton vert.');
    const subj = document.getElementById('sumSubject')?.value || data.lastSubject || data.subjects[0] || 'Général';
    ensureSubject(subj);
    generatedExos.forEach(ex => data.cards[subj].push({ q: ex.q, a: ex.a, ch: 'Atelier Devoirs' }));
    save();
    renderFlashcard();
    renderHome();
    toast(`${generatedExos.length} exercice(s) envoyé(s) dans tes Flashcards (${subj}) ✅`);
  });

  document.getElementById('corrBtn')?.addEventListener('click', () => {
    const q = (document.getElementById('corrQuestion')?.value || '').trim();
    const ans = (document.getElementById('corrAnswer')?.value || '').trim();
    const lesson = (document.getElementById('sumText')?.value || '').trim();
    if (!q || !ans) return alert('Remplis l’énoncé et la réponse de l’élève.');

    const stopWords = new Set(['dans', 'pour', 'avec', 'sans', 'plus', 'tout', 'tous', 'cette', 'sont', 'être', 'avoir', 'faire', 'comme', 'donc', 'mais', 'alors']);
    const refText = (lesson + ' ' + q).toLowerCase();
    const keywords = [...new Set(refText.match(/[a-zàâäéèêëîïôöùûüç0-9√=≤≥]+/g) || [])]
      .filter(w => w.length >= 4 && !stopWords.has(w))
      .slice(0, 14);

    const ansLow = ans.toLowerCase();
    const found = keywords.filter(k => ansLow.includes(k));
    const missing = keywords.filter(k => !ansLow.includes(k)).slice(0, 5);
    const hasSteps = /(donc|or|ainsi|car|par conséquent|d'où|on a|soit|étape|=)/i.test(ans);

    const out = document.getElementById('corrOut');
    const card = document.getElementById('corrResult');
    if (out && card) {
      out.innerHTML = `
        <div class="corr-item corr-ok">
          <strong>✅ Points justes & notions repérées</strong>
          ${found.length ? `Notions bien mobilisées : <b>${found.join(', ')}</b>.` : 'Réponse rédigée, pense à citer explicitement les termes clés du cours.'}
          ${hasSteps ? ' Bonne structure logique avec connecteurs/étapes de raisonnement.' : ''}
        </div>
        <div class="corr-item corr-warn">
          <strong>⚠️ Éléments manquants ou à préciser</strong>
          ${missing.length ? `Mots-clés ou étapes attendus non détectés : <b>${missing.join(', ')}</b>.` : 'Tous les termes principaux de l’énoncé sont présents.'}
          ${!hasSteps ? ' Ajoute des connecteurs logiques (<i>Or, Donc, Par conséquent</i>) pour justifier chaque étape.' : ''}
        </div>
        <div class="corr-item corr-tip">
          <strong>💡 Conseil méthode</strong>
          Vérifie toujours les hypothèses de départ (ensemble de définition, signe, unités) avant d’appliquer une formule et encadre clairement le résultat final.
        </div>
      `;
      card.classList.remove('hidden');
    }
  });

  document.getElementById('corrClearBtn')?.addEventListener('click', () => {
    ['corrQuestion', 'corrAnswer'].forEach(id => { const el = document.getElementById(id); if (el) el.value = ''; });
    document.getElementById('corrResult')?.classList.add('hidden');
  });
})();