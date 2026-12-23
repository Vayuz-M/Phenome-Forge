/* Sample learners plus your own progress, which is stored in this browser. */
const SAMPLES = [
  ['Priya S.', 820, 94], ['Rahul M.', 740, 91], ['Arjun K.', 680, 89], ['Sneha R.', 610, 87], ['Dev P.', 540, 85],
  ['Nisha T.', 480, 82], ['Amar J.', 410, 80], ['Kavya L.', 350, 77], ['Rohan B.', 240, 74], ['Meera D.', 180, 70],
].map(([name, xp, acc]) => ({ name, xp, acc, level: calcLevel(xp) }));

function show(by) {
  const me = window.PF.getStats();
  const rows = [...SAMPLES, {
    name: 'You', me: true, level: me.level, acc: me.avgAccuracy, xp: by === 'weekly' ? me.weekXP : me.xp,
  }].sort((a, b) => (by === 'level' ? b.level - a.level : 0) || b.xp - a.xp);

  document.getElementById('board').innerHTML = rows.map((r, i) => `<tr class="${r.me ? 'me' : ''}">
    <td>${i + 1}</td><td>${r.name}</td><td class="n">${r.level}</td>
    <td class="n opt">${r.acc || '–'}</td><td class="n">${r.xp}</td></tr>`).join('');
  document.querySelectorAll('[data-by]').forEach(b => b.setAttribute('aria-pressed', b.dataset.by === by));
}

document.querySelectorAll('[data-by]').forEach(b => b.addEventListener('click', () => show(b.dataset.by)));
show('weekly');
