/* Shows who is signed in. Pages keep working if Firebase cannot be reached. */
import { auth } from '/firebase-config.js';
import { onAuthStateChanged, signOut } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';

const SESSION_KEY = 'vs_user';
const signOutBtn = document.getElementById('navSignOut');

onAuthStateChanged(auth, user => {
  document.getElementById('navSignIn').hidden = !!user;
  signOutBtn.hidden = !user;
  document.getElementById('navUser').textContent =
    user ? user.displayName || user.email.split('@')[0] : '';
});

signOutBtn.addEventListener('click', async () => {
  await signOut(auth);
  sessionStorage.removeItem(SESSION_KEY);
  localStorage.removeItem(SESSION_KEY);
  window.location.href = '/login';
});
