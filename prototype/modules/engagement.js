const legacyPage = Object.freeze({
  'engagement-program': 'lecture',
  'engagement-lecture': 'lecture',
  'engagement-attendance': 'lecture',
  'engagement-mileage': 'mileage',
  'engagement-satisfaction': 'satisfaction'
});

let frame = null;

export default {
  id: 'engagement',
  label: '프로그램 운영',
  navItems: [
    { id: 'engagement-program', label: '프로그램', group: '프로그램 및 강연', mark: '01' },
    { id: 'engagement-lecture', label: '강연', group: '프로그램 및 강연', mark: '02' },
    { id: 'engagement-attendance', label: '출석', group: '프로그램 및 강연', mark: '03' },
    { id: 'engagement-mileage', label: '마일리지', group: '프로그램 및 강연', mark: '04' },
    { id: 'engagement-satisfaction', label: '만족도', group: '프로그램 및 강연', mark: '05' }
  ],
  async mount(container, context, route) {
    const url = new URL('../lecture-admin-service.html', import.meta.url);
    url.searchParams.set('embedded', '1');
    url.searchParams.set('page', legacyPage[route.id] || 'lecture');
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
