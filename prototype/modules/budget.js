const tabByRoute = Object.freeze({
  'budget-overview': 'overview',
  'budget-planning': 'planning',
  'budget-expenses': 'expenses',
  'budget-simulation': 'simulation',
  'budget-history': 'history'
});

let frame = null;

export default {
  id: 'budget',
  label: '예산 운영',
  navItems: [
    { id: 'budget-overview', label: '예산 현황', group: '예산 수립 및 집행', mark: '01' },
    { id: 'budget-planning', label: '예산 수립', group: '예산 수립 및 집행', mark: '02' },
    { id: 'budget-expenses', label: '지출 관리', group: '예산 수립 및 집행', mark: '03' },
    { id: 'budget-simulation', label: '집행 시뮬레이션', group: '예산 수립 및 집행', mark: '04' },
    { id: 'budget-history', label: '변경 이력', group: '예산 수립 및 집행', mark: '05' }
  ],
  async mount(container, context, route) {
    const url = new URL('../budget-operations.html', import.meta.url);
    url.searchParams.set('embedded', '1');
    url.searchParams.set('tab', tabByRoute[route.id] || 'overview');
    url.searchParams.set('budgetApi', context.apiBase);
    if (context.actorId) url.searchParams.set('actorId', context.actorId);
    frame = document.createElement('iframe');
    frame.className = 'portal-module-frame';
    frame.title = route.label;
    frame.src = url.href;
    container.append(frame);
  },
  unmount() {
    if (frame) frame.remove();
    frame = null;
  }
};
