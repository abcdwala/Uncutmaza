import { apiFetch, clearSession, initApp, saveSession, showToast } from './app.js';

export async function initAdminLoginPage() {
  await initApp();
  const form = document.getElementById('admin-login-form');
  form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = document.getElementById('login-email').value.trim();
    const password = document.getElementById('login-password').value;

    try {
      const res = await apiFetch('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });

      if (!res.permissions?.is_staff) {
        clearSession();
        showToast('Access denied. Admin privileges required.', 'error');
        return;
      }

      saveSession(res.session);
      showToast('Admin signed in!', 'success');
      window.location.href = '/admin';
    } catch (err) {
      showToast(err.message, 'error');
    }
  });
}

export async function initContactPage(defaultType = 'broken_link') {
  await initApp();
  const typeEl = document.getElementById('contact-type');
  if (typeEl && defaultType) typeEl.value = defaultType;

  document.getElementById('contact-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const reporter_email = document.getElementById('contact-email').value.trim();
    const report_type = document.getElementById('contact-type').value;
    const subject = document.getElementById('contact-subject').value.trim();
    const details = document.getElementById('contact-details').value.trim();

    try {
      await apiFetch('/api/reports', {
        method: 'POST',
        body: JSON.stringify({ reporter_email, report_type, subject, details }),
      });
      showToast('Your message has been submitted!', 'success');
      e.target.reset();
      if (typeEl && defaultType) typeEl.value = defaultType;
    } catch (err) {
      showToast(err.message, 'error');
    }
  });
}
