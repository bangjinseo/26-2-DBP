const legacyPage = Object.freeze({
  'student-management': 'student',
  'topcit-management': 'topcit'
});

let frame = null;

export default {
  id: 'student-topcit',
  label: '학생 및 성과',
  navItems: [
    { id: 'student-management', label: '학생 인적사항', group: '학생 및 성과', mark: '01' },
    { id: 'topcit-management', label: 'TOPCIT', group: '학생 및 성과', mark: '02' }
  ],
  async mount(container, context, route) {
    const url = new URL('../lecture-admin-service.html', import.meta.url);
    url.searchParams.set('embedded', '1');
    url.searchParams.set('page', legacyPage[route.id] || 'student');
    url.searchParams.set('budgetApi', context.apiBase);
    if (context.actorId) url.searchParams.set('actorId', context.actorId);
    frame = document.createElement('iframe');
    frame.className = 'portal-module-frame';
    frame.title = `${route.label} 기존 기능 호환 화면`;
    frame.src = url.href;
    container.append(frame);
  },
  unmount() {
    if (frame) frame.remove();
    frame = null;
  }
};
