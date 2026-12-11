// Accounts (customers, tradies, office) via Supabase. Load after /vendor/supabase.js and /app.js.
// The publishable key is safe to expose: what each user can see is enforced by the database's security rules.
const SUPABASE_URL = 'https://aynhkquiqziiyzpadqme.supabase.co';
const SUPABASE_KEY = 'sb_publishable__WDdYGSR175rQKCWMEkbsQ_20hH5azp';
const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);

const Auth = {
  async session() { return (await sb.auth.getSession()).data.session; },
  async profile() {
    const s = await Auth.session();
    if (!s) return null;
    const { data } = await sb.from('profiles').select('*').eq('id', s.user.id).single();
    return data;
  },
  async signOut() { await sb.auth.signOut(); location.href = '/account'; },
};

// Turn database/auth errors into plain messages.
function friendlyError(e) {
  const m = (e && (e.message || e.error_description)) || String(e);
  if (/Invalid login credentials/i.test(m)) return 'Email/username or password is incorrect.';
  if (/Email not confirmed/i.test(m)) return 'Please confirm your email first — check your inbox for the link we sent.';
  if (/User already registered/i.test(m)) return 'An account with this email already exists. Try logging in instead.';
  if (/rate limit/i.test(m)) return 'Too many attempts. Please wait a few minutes and try again.';
  if (/Password should be/i.test(m)) return 'Password must be at least 6 characters.';
  if (/should be different from the old password/i.test(m)) return 'Choose a password that’s different from your current one.';
  return m;
}

// Login / sign-up form. Calls onDone() after a successful login.
const STAFF_LOGIN_DOMAIN = '@staff.bighandsbuildingsupplies.com.au';
function renderLogin(el, { title = 'Log in to your account', intro = '', onDone } = {}) {
  el.innerHTML = `
    <div class="contact-card" style="max-width:520px;margin:0 auto">
      <h2 style="margin-top:0" id="auth-title">${esc(title)}</h2>
      ${intro ? `<p class="muted">${intro}</p>` : ''}
      <div class="chips">
        <a href="#" class="chip active" data-mode="login">Log in</a>
        <a href="#" class="chip" data-mode="signup">Create account</a>
        <a href="#" class="chip" data-mode="reset">Forgot password</a>
      </div>
      <form class="form" id="auth-form" style="grid-template-columns:1fr">
        <div class="su" hidden><label for="a-name">Full name</label><input id="a-name" autocomplete="name"></div>
        <div class="su" hidden><label for="a-phone">Phone</label><input id="a-phone" type="tel" autocomplete="tel"></div>
        <div><label for="a-email" id="a-email-label">Email or username</label><input id="a-email" type="text" required autocomplete="username" autocapitalize="none" spellcheck="false"></div>
        <div class="pw"><label for="a-pass">Password</label><input id="a-pass" type="password" minlength="6" required autocomplete="current-password"></div>
        <p id="a-msg" class="error" role="alert" style="margin:0"></p>
        <button class="btn" id="a-btn">Log in</button>
      </form>
    </div>`;
  let mode = 'login';
  const $ = (s) => el.querySelector(s);
  el.querySelectorAll('[data-mode]').forEach((a) => a.onclick = (e) => {
    e.preventDefault(); mode = a.dataset.mode;
    el.querySelectorAll('[data-mode]').forEach((x) => x.classList.toggle('active', x === a));
    el.querySelectorAll('.su').forEach((x) => x.hidden = mode !== 'signup');
    $('.pw').hidden = mode === 'reset'; $('#a-pass').required = mode !== 'reset';
    $('#a-name').required = mode === 'signup';
    $('#a-pass').autocomplete = mode === 'signup' ? 'new-password' : 'current-password';
    $('#a-btn').textContent = { login: 'Log in', signup: 'Create account', reset: 'Email me a reset link' }[mode];
    $('#a-email-label').textContent = mode === 'login' ? 'Email or username' : 'Email';
    $('#a-msg').textContent = ''; $('#a-msg').className = 'error';
  });
  $('#auth-form').onsubmit = async (e) => {
    e.preventDefault();
    const btn = $('#a-btn'), msg = $('#a-msg'), label = btn.textContent;
    const typed = $('#a-email').value.trim(), password = $('#a-pass').value;
    // Staff without an email (e.g. the driver) log in with a username, which maps to an internal address.
    const email = mode === 'login' && !typed.includes('@') ? typed.toLowerCase() + STAFF_LOGIN_DOMAIN : typed;
    if (mode !== 'login' && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(typed)) { $('#a-msg').textContent = 'Please enter a valid email address.'; return; }
    btn.disabled = true; btn.textContent = 'Please wait…'; msg.textContent = ''; msg.className = 'error';
    try {
      if (mode === 'login') {
        const { error } = await sb.auth.signInWithPassword({ email, password });
        if (error) throw error;
        return onDone && onDone();
      }
      if (mode === 'signup') {
        const { data, error } = await sb.auth.signUp({ email, password, options: {
          emailRedirectTo: location.origin + '/account',
          data: { full_name: $('#a-name').value.trim(), phone: $('#a-phone').value.trim() } } });
        if (error) throw error;
        if (data.session) return onDone && onDone();
        if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
          msg.textContent = 'An account with this email already exists — log in, or use “Forgot password” to reset it.'; return;
        }
        msg.className = 'stock'; msg.textContent = 'Nearly done! We’ve emailed you a link to confirm your account. Click it, then log in here.';
      }
      if (mode === 'reset') {
        const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + '/account?reset=1' });
        if (error) throw error;
        msg.className = 'stock'; msg.textContent = 'If that email has an account, a reset link is on its way.';
      }
    } catch (err) { msg.textContent = friendlyError(err); }
    btn.disabled = false; btn.textContent = label;
  };
}

// Shows the account link in the header once the layout has rendered.
async function updateAccountLink() {
  const link = document.getElementById('account-link');
  if (!link) return;
  const s = await Auth.session();
  if (typeof accountLinkHtml === 'function') link.innerHTML = accountLinkHtml(!!s);
  else link.textContent = s ? 'My account' : 'Log in';
}
sb.auth.onAuthStateChange(() => updateAccountLink());
