/* ══════════════════════════════════════════════════════════════════════════
   gamification.js — Phoneme Forge
   XP, levels, streaks, badges, lessons and the progress page.
══════════════════════════════════════════════════════════════════════════ */

/* ── XP / LEVEL TABLE ────────────────────────────────────────────────────── */
const LEVELS = [
  { level: 1,  xpMin: 0,    xpMax: 50,   title: 'Newcomer',     unlock: '' },
  { level: 2,  xpMin: 50,   xpMax: 120,  title: 'Beginner',     unlock: 'R clusters' },
  { level: 3,  xpMin: 120,  xpMax: 250,  title: 'Learner',      unlock: 'S, Z, SH and ZH' },
  { level: 4,  xpMin: 250,  xpMax: 450,  title: 'Practitioner', unlock: 'The quiet vowel' },
  { level: 5,  xpMin: 450,  xpMax: 700,  title: 'Intermediate', unlock: 'Word stress' },
  { level: 6,  xpMin: 700,  xpMax: 1000, title: 'Advanced',     unlock: 'Rising and falling' },
  { level: 7,  xpMin: 1000, xpMax: 1400, title: 'Expert',       unlock: 'Linking words' },
  { level: 8,  xpMin: 1400, xpMax: 1900, title: 'Master',       unlock: '' },
  { level: 9,  xpMin: 1900, xpMax: 2500, title: 'Legend',       unlock: '' },
  { level: 10, xpMin: 2500, xpMax: 9999, title: 'Grandmaster',  unlock: '' },
];

const LESSONS = [
  { id: 'th', title: 'TH sounds', desc: 'Think, then, both', glyph: 'th', minLevel: 1, sentences: [
    'I think the weather is better in the north.', 'They thanked their father for everything.', 'Three thin thieves thought of another theme.'] },
  { id: 'vowels', title: 'Long and short vowels', desc: 'Ship or sheep', glyph: 'ee, i', minLevel: 1, sentences: [
    'The sheep slept in the ship.', 'Please fill the bin with green beans.', 'He feels ill, so he still sits here.'] },
  { id: 'r', title: 'R clusters', desc: 'Bring, tree, street', glyph: 'r', minLevel: 2, sentences: [
    'Bring three green crates across the street.', 'The train crossed the bridge in the spring.', 'Fresh bread and fried shrimp taste great.'] },
  { id: 's', title: 'S, Z, SH and ZH', desc: 'Sea, zoo, shoe, measure', glyph: 's, sh', minLevel: 3, sentences: [
    'She sells seashells by the seashore.', 'The zoo closes when the sun sets.', 'We usually measure the garage on occasion.'] },
  { id: 'schwa', title: 'The quiet vowel', desc: 'About, banana, support', glyph: 'a', minLevel: 4, sentences: [
    'A banana and a tomato are on the table.', 'The problem was about a different animal.', 'Support from the community is essential.'] },
  { id: 'stress', title: 'Word stress', desc: 'Photo, photographer', glyph: 'PHO-to', minLevel: 5, sentences: [
    'The photographer took a photograph of the economy class.', 'We record a new record every October.', 'The hotel presented an interesting present.'] },
  { id: 'intonation', title: 'Rising and falling', desc: 'Questions and answers', glyph: 'Ready?', minLevel: 6, sentences: [
    'Are you coming with us, or are you staying here?', 'Where did you put my keys?', 'You have finished already, have you?'] },
  { id: 'linking', title: 'Linking words', desc: 'Pick it up', glyph: 'pick it', minLevel: 7, sentences: [
    'Pick it up and put it on.', 'An apple and an orange are in it.', 'I want to go out in an hour.'] },
];

const BADGES = [
  { id: 'first_attempt', label: 'First Attempt',  desc: 'Completed your first practice', condition: s => s.totalAttempts >= 1 },
  { id: 'streak_3',      label: '3-Day Streak',   desc: 'Practiced 3 days in a row',     condition: s => s.streak >= 3 },
  { id: 'streak_7',      label: 'Week Warrior',   desc: '7-day streak',                  condition: s => s.streak >= 7 },
  { id: 'score_80',      label: 'Sharp Ear',      desc: 'Scored 80+ on any attempt',     condition: s => s.bestScore >= 80 },
  { id: 'score_95',      label: 'Near Perfect',   desc: 'Scored 95+ on any attempt',     condition: s => s.bestScore >= 95 },
  { id: 'level_3',       label: 'Level 3',        desc: 'Reached Level 3',               condition: s => s.level >= 3 },
  { id: 'level_5',       label: 'Level 5',        desc: 'Reached Level 5',               condition: s => s.level >= 5 },
  { id: 'attempts_10',   label: 'Determined',     desc: '10 practice attempts',          condition: s => s.totalAttempts >= 10 },
  { id: 'attempts_50',   label: 'Dedicated',      desc: '50 practice attempts',          condition: s => s.totalAttempts >= 50 },
];

/* ── STORAGE KEY ─────────────────────────────────────────────────────────── */
const STORE_KEY = 'pf_gamification';

/* ── STATE ────────────────────────────────────────────────────────────────── */
function loadState() {
  try {
    return { ...defaultState(), ...JSON.parse(localStorage.getItem(STORE_KEY)) };
  } catch { return defaultState(); }
}

function defaultState() {
  return {
    xp: 0, level: 1, streak: 0,
    totalAttempts: 0, bestScore: 0, avgAccuracy: 0,
    weekXP: 0, lastPracticeDate: null,
    scores: [], weakWords: {},
    earnedBadges: [], lessonProgress: {},
    weekStart: getWeekStart(),
  };
}

function saveState(state) {
  localStorage.setItem(STORE_KEY, JSON.stringify(state));
}

function getWeekStart() {
  const d = new Date();
  d.setHours(0,0,0,0);
  d.setDate(d.getDate() - d.getDay());
  return d.toISOString();
}

/* A streak survives only if the last practice was today or yesterday */
function currentStreak(state) {
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  const alive = [new Date().toDateString(), yesterday.toDateString()];
  return alive.includes(state.lastPracticeDate) ? state.streak : 0;
}

function currentWeekXP(state) {
  return state.weekStart === getWeekStart() ? state.weekXP : 0;
}

/* ── PUBLIC API ──────────────────────────────────────────────────────────── */
window.PF = {

  /* Award XP after a practice attempt */
  awardXP(score, wordDiff) {
    const state = loadState();
    const today = new Date().toDateString();

    // Update streak
    if (state.lastPracticeDate !== today) {
      state.streak = currentStreak(state) + 1;
      state.lastPracticeDate = today;
    }

    // Calculate XP earned
    let earned = Math.round(score * 0.5); // base: half the score
    if (score >= 90) earned += 20;        // excellence bonus
    if (score >= 95) earned += 15;        // near-perfect bonus
    if (state.streak >= 7) earned = Math.round(earned * 1.25); // streak multiplier

    // Track weak words
    if (wordDiff && Array.isArray(wordDiff)) {
      wordDiff.forEach(w => {
        if (w.status === 'missed' || w.status === 'wrong') {
          state.weakWords[w.word] = (state.weakWords[w.word] || 0) + 1;
        }
      });
    }

    // Update week XP
    if (state.weekStart !== getWeekStart()) {
      state.weekXP   = 0;
      state.weekStart = getWeekStart();
    }
    state.weekXP += earned;

    // Update overall stats
    state.xp += earned;
    state.totalAttempts++;
    state.scores.push(score);
    if (state.scores.length > 100) state.scores = state.scores.slice(-100);
    state.bestScore    = Math.max(state.bestScore, score);
    state.avgAccuracy  = Math.round(state.scores.reduce((a,b)=>a+b,0) / state.scores.length);

    // Level up check
    const oldLevel = state.level;
    const newLevel = calcLevel(state.xp);
    state.level    = newLevel;

    saveState(state);
    checkBadges(state);

    // Show level up modal if leveled up
    if (newLevel > oldLevel) {
      setTimeout(() => triggerLevelUp(newLevel), 800);
    }

    return { earned, newLevel, leveled: newLevel > oldLevel };
  },

  getStats() {
    const state = loadState();
    return { ...state, streak: currentStreak(state), weekXP: currentWeekXP(state) };
  },

  getLevel()  { return loadState().level; },
  getXP()     { return loadState().xp; },
  getStreak() { return currentStreak(loadState()); },
};

/* ── LEVEL CALC ──────────────────────────────────────────────────────────── */
function calcLevel(xp) {
  for (let i = LEVELS.length - 1; i >= 0; i--) {
    if (xp >= LEVELS[i].xpMin) return LEVELS[i].level;
  }
  return 1;
}

function getLevelData(xp) {
  const level = calcLevel(xp);
  const info  = LEVELS.find(l => l.level === level) || LEVELS[0];
  const next  = LEVELS.find(l => l.level === level + 1);
  const pct   = next
    ? Math.round((xp - info.xpMin) / (info.xpMax - info.xpMin) * 100)
    : 100;
  return { level, info, next, pct, xpToNext: next ? info.xpMax - xp : 0 };
}

/* ── BADGE CHECK ─────────────────────────────────────────────────────────── */
function checkBadges(state) {
  BADGES.forEach(badge => {
    if (!state.earnedBadges.includes(badge.id) && badge.condition(state)) {
      state.earnedBadges.push(badge.id);
      saveState(state);
      setTimeout(() => showBadgeToast(badge), 1600);
    }
  });
}

function showBadgeToast(badge) {
  showToast(`New badge: ${badge.label}`, 'success');
}

/* ── LEVEL UP ────────────────────────────────────────────────────────────── */
function triggerLevelUp(level) {
  const info = LEVELS.find(l => l.level === level);
  const box = document.createElement('dialog');
  box.innerHTML = `<h2>You reached level</h2><div class="num">${level}</div>
    <p>${info.unlock ? `New lesson unlocked: <b>${info.unlock}</b>` : `You are now a ${info.title}.`}</p>
    <form method="dialog"><button class="btn main">Keep going</button></form>`;
  box.addEventListener('close', () => box.remove());
  document.body.append(box);
  box.showModal();
}

/* ── PROGRESS PAGE ───────────────────────────────────────────────────────── */
window.initDashboard = function () {
  const state = window.PF.getStats();
  const ld = getLevelData(state.xp);
  const set = (id, value) => { document.getElementById(id).textContent = value; };
  const fill = (id, html) => { if (html) document.getElementById(id).innerHTML = html; };

  set('level', ld.level);
  set('levelTitle', ld.info.title);
  set('levelNext', ld.next ? `${ld.xpToNext} XP to level ${ld.next.level}` : 'Top level reached');
  document.getElementById('levelBar').style.width = ld.pct + '%';

  set('streak', `${state.streak} day${state.streak === 1 ? '' : 's'} in a row`);
  // Last seven days, ending on the most recent practice day
  const end = new Date(state.lastPracticeDate || Date.now()).getDay();
  fill('days', Array.from({ length: 7 }, (_, i) =>
    `<li class="${i >= 7 - Math.min(state.streak, 7) ? 'on' : ''}">${'SMTWTFS'[(end + 1 + i) % 7]}</li>`).join(''));

  set('statAvg', state.totalAttempts ? state.avgAccuracy : '–');
  set('statBest', state.totalAttempts ? state.bestScore : '–');
  set('statAttempts', state.totalAttempts);
  set('statWeek', state.weekXP);

  fill('trend', state.scores.slice(-14).map(n =>
    `<li style="height:${n * .86}%"><span>${n}</span></li>`).join(''));
  document.getElementById('trendEmpty').hidden = state.scores.length > 0;
  document.getElementById('trend').hidden = !state.scores.length;

  const weak = Object.entries(state.weakWords).sort((a, b) => b[1] - a[1]).slice(0, 6);
  fill('weak', weak.map(([word, n]) => `<li><span>${escapeHtml(word)}</span><span>missed ${n}×</span>
    <div class="bar"><i style="width:${n / weak[0][1] * 100}%"></i></div></li>`).join(''));

  fill('lessons', LESSONS.map(l => {
    const text = `<span class="glyph" aria-hidden="true">${l.glyph}</span><h3>${l.title}</h3>`;
    return l.minLevel > ld.level
      ? `<div class="lesson locked">${text}<span class="small">Unlocks at level ${l.minLevel}</span></div>`
      : `<a class="lesson" href="app.html?lesson=${l.id}">${text}<span class="small">${l.desc}</span></a>`;
  }).join(''));

  fill('badges', BADGES.map(b => `<li class="${state.earnedBadges.includes(b.id) ? 'on' : ''}">
    <b>${b.label}</b><span class="small">${b.desc}${state.earnedBadges.includes(b.id) ? '' : ' (not yet)'}</span></li>`).join(''));
};
