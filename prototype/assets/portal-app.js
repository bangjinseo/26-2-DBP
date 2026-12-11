import budgetModule from '../modules/budget.js';
import engagementModule from '../modules/engagement.js';
import studentTopcitModule from '../modules/student-topcit.js';

const modules = [budgetModule, engagementModule, studentTopcitModule];
const moduleRoot = document.querySelector('#portal-module-root');
const navigation = document.querySelector('#portal-navigation');
const loading = document.querySelector('#portal-loading');
const overlay = document.querySelector('#portal-overlay');
const toastNode = document.querySelector('#portal-toast');
const params = new URLSearchParams(location.search);
const apiBase = (params.get('budgetApi') || params.get('api') || localStorage.getItem('budgetApi') || 'http://127.0.0.1:8787').replace(/\/$/, '');
const sessionToken = localStorage.getItem('pbl_session_token') || '';
const actorId = params.get('actorId') || localStorage.getItem('pbl_actor_id') || '';
let activeModule = null;
let activeRoute = '';

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>'"]/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;'
  })[character]);
}

function requestHeaders(extra = {}) {
  return {
    'content-type': 'application/json',
    ...(sessionToken ? { authorization: `Bearer ${sessionToken}` } : {}),
    ...(!sessionToken && actorId ? { 'x-actor-id': actorId } : {}),
    ...extra
  };
}

async function api(path, options = {}) {
  const response = await fetch(apiBase + path, {
    ...options,
    headers: requestHeaders(options.headers || {})
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || `HTTP ${response.status}`);
  return payload;
}

function toast(message, isError = false) {
  toastNode.textContent = message;
  toastNode.classList.toggle('error', isError);
  toastNode.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { toastNode.hidden = true; }, 3200);
}

function closeOverlay() {
  overlay.replaceChildren();
}

function surface(type, { title, body, footer = '' }) {
  closeOverlay();
  const backdrop = document.createElement('div');
  backdrop.className = type === 'drawer' ? 'portal-drawer-backdrop' : 'portal-modal-backdrop';
  const panel = document.createElement(type === 'drawer' ? 'aside' : 'section');
  panel.className = type === 'drawer' ? 'portal-drawer' : 'portal-modal';
  panel.innerHTML = `<div class="portal-surface-head"><strong>${escapeHtml(title)}</strong><button class="portal-button" data-portal-close type="button">닫기</button></div><div class="portal-surface-body">${body}</div>${footer ? `<div class="portal-surface-foot">${footer}</div>` : ''}`;
  backdrop.append(panel);
  overlay.append(backdrop);
  backdrop.addEventListener('click', event => {
    if (event.target === backdrop || event.target.closest('[data-portal-close]')) closeOverlay();
  });
  return panel;
}

const context = Object.freeze({
  apiBase,
  sessionToken,
  actorId,
  user: Object.freeze({ id: actorId || null, role: localStorage.getItem('pbl_role') || '로그인 권한' }),
  api,
  toast,
  openDrawer: options => surface('drawer', options),
  openModal: options => surface('modal', options),
  closeOverlay,
  format: Object.freeze({
    won: value => `₩${Number(value || 0).toLocaleString('ko-KR')}`,
    number: value => Number(value || 0).toLocaleString('ko-KR'),
    date: value => value ? String(value).slice(0, 10) : '-',
    escapeHtml
  })
});

function renderNavigation() {
  const groups = new Map();
  modules.forEach(module => module.navItems.forEach(item => {
    const group = item.group || module.label;
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push({ ...item, module });
  }));
  navigation.innerHTML = [...groups.entries()].map(([group, items]) => `
    <section class="portal-nav-group">
      <div class="portal-nav-title">${escapeHtml(group)}</div>
      ${items.map(item => `<button class="portal-nav-item" type="button" data-route="${escapeHtml(item.id)}"><span class="portal-nav-mark">${escapeHtml(item.mark || '·')}</span><span>${escapeHtml(item.label)}</span></button>`).join('')}
    </section>`).join('');
}

function resolveRoute(route) {
  for (const module of modules) {
    const item = module.navItems.find(candidate => candidate.id === route);
    if (item) return { module, item };
  }
  return { module: budgetModule, item: budgetModule.navItems[0] };
}

async function activate(route) {
  const resolved = resolveRoute(route);
  const nextRoute = resolved.item.id;
  if (activeModule) activeModule.unmount();
  activeModule = resolved.module;
  activeRoute = nextRoute;
  context.closeOverlay();
  moduleRoot.replaceChildren();
  loading.hidden = false;
  document.querySelectorAll('.portal-nav-item').forEach(button => button.classList.toggle('active', button.dataset.route === nextRoute));
  try {
    await activeModule.mount(moduleRoot, context, resolved.item);
  } catch (error) {
    moduleRoot.innerHTML = `<div class="portal-empty"><h1>화면을 열지 못함</h1><p>${escapeHtml(error.message)}</p></div>`;
    toast(error.message, true);
  } finally {
    loading.hidden = true;
    document.body.classList.remove('portal-menu-open');
    document.querySelector('#portal-main').focus();
  }
  if (location.hash.slice(1) !== nextRoute) history.replaceState(null, '', `#${nextRoute}`);
}

navigation.addEventListener('click', event => {
  const button = event.target.closest('[data-route]');
  if (button) activate(button.dataset.route);
});
document.querySelector('#portal-menu-button').addEventListener('click', () => document.body.classList.toggle('portal-menu-open'));
window.addEventListener('hashchange', () => {
  const route = location.hash.slice(1);
  if (route && route !== activeRoute) activate(route);
});

renderNavigation();
document.querySelector('#portal-user').textContent = actorId ? `사용자 ${actorId}` : '로그인 세션 필요';
document.querySelector('#portal-role').textContent = context.user.role;
document.querySelector('#portal-connection').textContent = apiBase.replace(/^https?:\/\//, '');
activate(location.hash.slice(1) || budgetModule.navItems[0].id);
