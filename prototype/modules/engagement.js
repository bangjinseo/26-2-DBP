const routes = Object.freeze({
  'engagement-program': 'programs',
  'engagement-lecture': 'lectures',
  'engagement-attendance': 'attendance',
  'engagement-mileage': 'mileage',
  'engagement-satisfaction': 'surveys'
});

const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const date = value => value ? String(value).replace('T', ' ').slice(0, 16) : '—';
const day = value => value ? String(value).slice(0, 10) : '';
const statusText = value => ({ RECRUITING: '모집 중', ATTENDANCE: '출석 확인 중', COMPLETED: '완료', CANCELLED: '취소', DRAFT: '초안', OPEN: '진행 중', CLOSED: '종료', PENDING: '승인대기', REJECTED: '반려', ERROR: '오류', CONFIRMED: '확정', APPROVED: '승인', REVOKED: '취소' })[value] || value || '—';
const statusClass = value => ['PENDING', 'REJECTED', 'ERROR'].includes(value) ? `engagement-status engagement-status-${value.toLowerCase()}` : 'engagement-status';
const query = values => new URLSearchParams(Object.entries(values).filter(([, value]) => value !== '' && value != null)).toString();

let root;
let ctx;
let route;
let styleLink;
let data = { lectures: [], programs: [], mileageStandards: [], surveys: [], selected: new Set(), busy: false, filters: {} };
let destroyed = false;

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
  async mount(container, context, selectedRoute) {
    root = container; ctx = context; route = routes[selectedRoute.id] || 'lectures'; destroyed = false;
    data = { lectures: [], programs: [], mileageStandards: [], surveys: [], selected: new Set(), busy: false, filters: {} };
    styleLink = document.createElement('link'); styleLink.rel = 'stylesheet'; styleLink.href = new URL('./engagement.css', import.meta.url).href; document.head.append(styleLink);
    root.innerHTML = `<section class="engagement"><header class="engagement-heading"><div><div class="engagement-eyebrow">통합 운영 포털 / 프로그램 운영</div><h1>${titleFor(route)}</h1><p class="engagement-description">프로그램 일정, 참가, 출석 및 만족도 운영</p></div><div class="engagement-heading-meta" data-summary></div></header><div class="engagement-tabs" role="tablist">${this.navItems.map(item => `<button type="button" role="tab" data-nav="${item.id}" class="${routes[item.id] === route ? 'active' : ''}">${esc(item.label)}</button>`).join('')}</div><div data-view></div></section>`;
    root.addEventListener('click', onClick);
    root.addEventListener('input', onFilterInput);
    root.addEventListener('change', onFilterChange);
    root.addEventListener('submit', onFilterSubmit);
    await load();
  },
  unmount() {
    destroyed = true;
    root?.removeEventListener('click', onClick); root?.removeEventListener('input', onFilterInput); root?.removeEventListener('change', onFilterChange); root?.removeEventListener('submit', onFilterSubmit);
    styleLink?.remove(); styleLink = null; root = null; ctx = null;
  }
};

function titleFor(view) { return ({ programs: '프로그램 관리', lectures: '강연 관리', attendance: '참가 신청자 및 출석', mileage: '마일리지 처리', surveys: '만족도 조사' })[view]; }
function currentView() { return root?.querySelector('[data-view]'); }
function setLoading(label = '불러오는 중…') { const view = currentView(); if (view) view.innerHTML = `<div class="engagement-state" role="status">${esc(label)}</div>`; }
function errorView(error) { const denied = /permission|권한|lacks required|forbidden/i.test(error.message); const view = currentView(); if (view) view.innerHTML = `<div class="engagement-state engagement-state-error"><strong>${denied ? '접근 권한이 없습니다.' : '데이터를 불러오지 못했습니다.'}</strong><p>${esc(error.message)}</p>${denied ? '' : '<button class="portal-button" data-action="reload">다시 시도</button>'}</div>`; }
async function api(path, options) { return ctx.api(path, options); }
async function load() {
  if (destroyed) return;
  setLoading();
  try {
    const [lecturePayload, surveyPayload, optionPayload] = await Promise.all([
      api(`/api/lectures?${query(data.filters)}`),
      api('/api/surveys'),
      api('/api/lectures/options')
    ]);
    data.lectures = lecturePayload.lectures || []; data.surveys = surveyPayload.surveys || [];
    data.programs = optionPayload.programs || []; data.mileageStandards = optionPayload.mileageStandards || [];
    if (!destroyed) render();
  } catch (error) { if (!destroyed) errorView(error); }
}

function render() {
  const view = currentView(); if (!view) return;
  const summary = root.querySelector('[data-summary]');
  if (summary) summary.textContent = `${data.lectures.length.toLocaleString('ko-KR')}개 강연 · ${data.programs.length.toLocaleString('ko-KR')}개 프로그램`;
  if (route === 'programs') renderPrograms(view);
  else if (route === 'lectures') renderLectures(view);
  else if (route === 'attendance') renderAttendance(view);
  else if (route === 'mileage') renderMileage(view);
  else renderSurveys(view);
}

function filters({ status = true, program = false } = {}) {
  return `<form class="engagement-filters" data-filter-form><label class="engagement-search">검색<input name="q" type="search" value="${esc(data.filters.q || '')}" placeholder="이름, 제목, 장소 검색"></label>${status ? `<label>상태<select name="status"><option value="">전체</option>${[['RECRUITING','모집 중'],['ATTENDANCE','출석 확인 중'],['COMPLETED','완료'],['CANCELLED','취소']].map(([v,l]) => `<option value="${v}" ${data.filters.status === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>` : ''}<label>시작일<input name="from" type="date" value="${esc(data.filters.from || '')}"></label><label>종료일<input name="to" type="date" value="${esc(data.filters.to || '')}"></label>${program ? `<label>프로그램<select name="programId"><option value="">전체</option>${data.programs.map(p => `<option value="${p.PROGRAM_ID}" ${String(data.filters.programId) === String(p.PROGRAM_ID) ? 'selected' : ''}>${esc(p.PROGRAM_NAME)}</option>`).join('')}</select></label>` : ''}<button class="portal-button" type="submit">조회</button><button class="engagement-text-button" type="button" data-action="reset-filters">초기화</button></form>`;
}
function toolbar(label, actions = '') { return `<div class="engagement-toolbar"><div><strong>${esc(label)}</strong><span data-selected-count>${data.selected.size ? `${data.selected.size}개 선택` : ''}</span></div><div class="engagement-toolbar-actions">${actions}</div></div>`; }
function noRows(colspan, text = '조건에 맞는 데이터가 없습니다.') { return `<tr><td colspan="${colspan}" class="engagement-no-rows">${esc(text)}</td></tr>`; }
function checkbox(id, checked = false) { return `<input type="checkbox" data-select="${esc(id)}" aria-label="행 선택" ${checked ? 'checked' : ''}>`; }
function status(value) { return ['PENDING', 'REJECTED', 'ERROR'].includes(value) ? `<span class="${statusClass(value)}">${esc(statusText(value))}</span>` : esc(statusText(value)); }

function renderPrograms(view) {
  const counts = new Map(); for (const lecture of data.lectures) counts.set(lecture.PROGRAM_ID, (counts.get(lecture.PROGRAM_ID) || 0) + 1);
  const programs = data.programs.filter(p => (!data.filters.q || String(p.PROGRAM_NAME).toLowerCase().includes(data.filters.q.toLowerCase())) && (!data.filters.from || day(p.PROGRAM_DATE) >= data.filters.from) && (!data.filters.to || day(p.PROGRAM_DATE) <= data.filters.to));
  view.innerHTML = `${filters({ status: false })}${toolbar('프로그램 목록', '<span class="engagement-hint">프로그램 정보는 등록된 프로그램 원본에서 조회합니다.</span>')}<div class="engagement-table-wrap"><table><thead><tr><th>프로그램</th><th>프로그램 ID</th><th>시작일</th><th>강연 수</th><th>마일리지 기준</th></tr></thead><tbody>${programs.length ? programs.map(p => `<tr><td><button class="engagement-link" data-action="program-detail" data-id="${p.PROGRAM_ID}">${esc(p.PROGRAM_NAME)}</button></td><td>${esc(p.PROGRAM_ID)}</td><td>${esc(day(p.PROGRAM_DATE) || '—')}</td><td>${counts.get(p.PROGRAM_ID) || 0}</td><td>${data.mileageStandards.filter(m => m.PROGRAM_ID === p.PROGRAM_ID).map(m => `${esc(m.GRANT_MILEAGE)}점`).join(', ') || '—'}</td></tr>`).join('') : noRows(5, '프로그램 정보가 없습니다.')}</tbody></table></div>`;
}

function renderLectures(view) {
  const rows = visibleRows();
  view.innerHTML = `${filters({ program: true })}${toolbar('강연 목록', `<button class="portal-button" data-action="lecture-export" ${data.selected.size !== 1 ? 'disabled' : ''}>참가자 명단 다운로드</button><button class="portal-button" data-action="lecture-copy" ${data.selected.size !== 1 ? 'disabled' : ''}>복사</button><button class="portal-button" data-action="lecture-cancel" ${!data.selected.size ? 'disabled' : ''}>취소</button><button class="portal-button primary" data-action="lecture-new">강연 등록</button>`)}<div class="engagement-table-wrap"><table><thead><tr><th class="check-col">${checkbox('all')}</th><th>강연명</th><th>프로그램</th><th>강연자</th><th>일시</th><th>장소</th><th>신청 / 정원</th><th>상태</th></tr></thead><tbody>${rows.length ? rows.map(row => `<tr><td>${checkbox(row.LECTURE_ID, data.selected.has(String(row.LECTURE_ID)))}</td><td><button class="engagement-link" data-action="lecture-detail" data-id="${row.LECTURE_ID}">${esc(row.TITLE)}</button></td><td>${esc(row.PROGRAM_NAME)}</td><td>${esc(row.LECTURER_NAME)}</td><td>${esc(date(row.LECTURE_START_AT))}</td><td>${esc(row.LOCATION)}</td><td>${esc(row.REGISTRATION_COUNT ?? 0)} / ${esc(row.CAPACITY)}</td><td>${status(row.STATUS)}</td></tr>`).join('') : noRows(8)}</tbody></table></div>`;
}

function renderAttendance(view) {
  view.innerHTML = `${filters()}${toolbar('강연 선택', `<button class="portal-button" data-action="lecture-detail-selected" ${data.selected.size !== 1 ? 'disabled' : ''}>참가자·출석 열기</button>`)}<div class="engagement-table-wrap"><table><thead><tr><th class="check-col">${checkbox('all')}</th><th>강연명</th><th>프로그램</th><th>일시</th><th>신청 / 정원</th><th>상태</th></tr></thead><tbody>${data.lectures.length ? data.lectures.map(row => `<tr><td>${checkbox(row.LECTURE_ID, data.selected.has(String(row.LECTURE_ID)))}</td><td><button class="engagement-link" data-action="attendance-open" data-id="${row.LECTURE_ID}">${esc(row.TITLE)}</button></td><td>${esc(row.PROGRAM_NAME)}</td><td>${esc(date(row.LECTURE_START_AT))}</td><td>${esc(row.REGISTRATION_COUNT ?? 0)} / ${esc(row.CAPACITY)}</td><td>${status(row.STATUS)}</td></tr>`).join('') : noRows(6)}</tbody></table></div>`;
}

function renderMileage(view) {
  const eligible = data.lectures.filter(l => ['ATTENDANCE', 'COMPLETED'].includes(l.STATUS));
  view.innerHTML = `<form class="engagement-filters" data-filter-form><label>강연<select name="lectureId"><option value="">강연 선택</option>${eligible.map(l => `<option value="${l.LECTURE_ID}" ${String(data.filters.lectureId) === String(l.LECTURE_ID) ? 'selected' : ''}>${esc(l.TITLE)}</option>`).join('')}</select></label><label class="engagement-search">검색<input name="q" type="search" value="${esc(data.filters.q || '')}" placeholder="학번 또는 이름"></label><button class="portal-button" type="submit">조회</button></form>${toolbar('적립 처리함', `<button class="portal-button" data-action="mileage-history" ${data.selected.size !== 1 ? 'disabled' : ''}>변경 이력</button><button class="portal-button" data-action="mileage-revoke" ${!data.selected.size ? 'disabled' : ''}>적립 취소</button><button class="portal-button primary" data-action="mileage-create" ${!data.filters.lectureId ? 'disabled' : ''}>선택 적립</button>`)}<div class="engagement-table-wrap"><table><thead><tr><th class="check-col">${checkbox('all')}</th><th>학번</th><th>학생</th><th>강연명</th><th>예정 점수</th><th>신청 상태</th><th>적립 상태</th><th>처리일</th></tr></thead><tbody data-mileage-rows>${noRows(8, data.filters.lectureId ? '마일리지 내역을 불러오는 중입니다.' : '강연을 선택하면 출석 확정자의 적립 내역을 표시합니다.')}</tbody></table></div>`;
  if (data.filters.lectureId) loadMileageRows();
}

function renderSurveys(view) {
  const filtered = data.surveys.filter(s => (!data.filters.status || s.SURVEY_STATUS === data.filters.status) && (!data.filters.q || `${s.SURVEY_NAME} ${s.PROGRAM_NAME}`.toLowerCase().includes(data.filters.q.toLowerCase())) && (!data.filters.from || day(s.START_DATE) >= data.filters.from) && (!data.filters.to || day(s.START_DATE) <= data.filters.to));
  view.innerHTML = `<div class="engagement-survey-tabs"><button class="${data.surveyTab !== 'results' ? 'active' : ''}" data-survey-tab="list">설문 목록</button><button class="${data.surveyTab === 'results' ? 'active' : ''}" data-survey-tab="results">결과</button></div>${filters({ status: false })}${toolbar(data.surveyTab === 'results' ? '결과 조회' : '설문 목록', `<button class="portal-button" data-action="survey-copy" ${data.selected.size !== 1 || data.surveyTab === 'results' ? 'disabled' : ''}>설문 복사</button><button class="portal-button" data-action="survey-export" ${data.selected.size !== 1 ? 'disabled' : ''}>결과 CSV</button><button class="portal-button primary" data-action="survey-new" ${data.surveyTab === 'results' ? 'hidden' : ''}>설문 작성</button>`)}<div class="engagement-table-wrap"><table><thead><tr><th class="check-col">${checkbox('all')}</th><th>설문</th><th>프로그램 / 강연</th><th>기간</th><th>응답 수</th><th>상태</th><th></th></tr></thead><tbody>${filtered.length ? filtered.map(s => `<tr><td>${checkbox(s.SURVEY_ID, data.selected.has(String(s.SURVEY_ID)))}</td><td><button class="engagement-link" data-action="${data.surveyTab === 'results' ? 'survey-results' : 'survey-detail'}" data-id="${s.SURVEY_ID}">${esc(s.SURVEY_NAME)}</button></td><td>${esc(s.PROGRAM_NAME)}${s.LECTURE_ID ? `<div class="engagement-muted">강연 #${esc(s.LECTURE_ID)}</div>` : ''}</td><td>${esc(day(s.START_DATE))} — ${esc(day(s.END_DATE))}</td><td>${esc(s.RESPONSE_COUNT ?? 0)}</td><td>${status(s.SURVEY_STATUS)}</td><td>${data.surveyTab === 'results' ? `<button class="engagement-text-button" data-action="survey-results" data-id="${s.SURVEY_ID}">결과 보기</button>` : `<button class="engagement-text-button" data-action="survey-status" data-id="${s.SURVEY_ID}" data-status="${esc(s.SURVEY_STATUS)}">상태 변경</button>`}</td></tr>`).join('') : noRows(7)}</tbody></table></div>`;
}

async function loadMileageRows() {
  const host = root?.querySelector('[data-mileage-rows]'); if (!host) return;
  try {
    const result = await api(`/api/lectures/${encodeURIComponent(data.filters.lectureId)}/mileage`);
    data.mileageRows = result.mileageItems || [];
    const rows = data.mileageRows.filter(r => !data.filters.q || `${r.STUDENT_NO} ${r.STUDENT_NAME}`.toLowerCase().includes(data.filters.q.toLowerCase()));
    host.innerHTML = rows.length ? rows.map(r => `<tr><td>${checkbox(r.APPLICATION_ID || `student-${r.STUDENT_ID}`, data.selected.has(String(r.APPLICATION_ID || `student-${r.STUDENT_ID}`)))}</td><td>${esc(r.STUDENT_NO)}</td><td>${esc(r.STUDENT_NAME)}</td><td>${esc(r.TITLE)}</td><td>${esc(r.GRANT_MILEAGE ?? 0)}점</td><td>${status(r.APPLICATION_STATUS)}</td><td>${status(r.ACCRUAL_STATUS)}</td><td>${esc(date(r.EARNED_AT || r.APPLIED_AT))}</td></tr>`).join('') : noRows(8, '확정 출석자 또는 적립 내역이 없습니다.');
  } catch (error) { host.innerHTML = `<tr><td colspan="8" class="engagement-error">${esc(error.message)}</td></tr>`; }
}

async function onClick(event) {
  const nav = event.target.closest('[data-nav]');
  if (nav) { location.hash = nav.dataset.nav; return; }
  const tab = event.target.closest('[data-survey-tab]');
  if (tab) { data.surveyTab = tab.dataset.surveyTab === 'results' ? 'results' : 'list'; data.selected.clear(); render(); return; }
  const action = event.target.closest('[data-action]');
  if (!action) return;
  const id = action.dataset.id;
  try {
    switch (action.dataset.action) {
      case 'reload': await load(); break;
      case 'reset-filters': data.filters = {}; data.selected.clear(); await load(); break;
      case 'lecture-new': showLectureDrawer(); break;
      case 'lecture-detail': await showLectureDrawer(id); break;
      case 'lecture-copy': if (data.selected.size === 1) showLectureDrawer([...data.selected][0], true); break;
      case 'lecture-cancel': showCancelModal([...data.selected]); break;
      case 'lecture-export': if (chosenLecture()) await downloadApi(`/api/lectures/${chosenLecture()}/registrations?format=csv`); break;
      case 'attendance-open': await showAttendanceDrawer(id); break;
      case 'lecture-detail-selected': if (data.selected.size === 1) await showAttendanceDrawer([...data.selected][0]); break;
      case 'qr-create': await showQrModal(action.dataset.lecture); break;
      case 'qr-disable': await api(`/api/lectures/${action.dataset.lecture}/qr/${action.dataset.token}`, { method: 'PATCH', body: JSON.stringify({ active: false }) }); ctx.toast('QR을 비활성화했습니다.'); await showAttendanceDrawer(action.dataset.lecture); break;
      case 'attendance-review': showReviewModal(action.dataset.lecture, action.dataset.attendance); break;
      case 'attendance-confirm': showConfirmAttendanceModal(action.dataset.lecture); break;
      case 'registration-import': showImportModal(action.dataset.lecture); break;
      case 'registration-export': await downloadApi(`/api/lectures/${action.dataset.lecture}/registrations?format=csv`); break;
      case 'registration-link': showRegistrationLink(action.dataset.lecture); break;
      case 'copy-registration-link': await copyRegistrationLink(action.dataset.url); break;
      case 'mileage-create': await createMileage(); break;
      case 'mileage-revoke': showRevokeModal(); break;
      case 'mileage-history': await showMileageHistory(); break;
      case 'lecture-open': showOpenLectureModal(id); break;
      case 'start-attendance': showStartAttendanceModal(id); break;
      case 'program-detail': showProgramDrawer(id); break;
      case 'survey-new': showSurveyDrawer(); break;
      case 'survey-detail': await showSurveyDrawer(id); break;
      case 'survey-copy': if (data.selected.size === 1) await copySurvey([...data.selected][0]); break;
      case 'survey-status': showSurveyStatusModal(id, action.dataset.status); break;
      case 'survey-export': if (data.selected.size === 1) await downloadApi(`/api/surveys/${[...data.selected][0]}/results?format=csv`); break;
      case 'survey-results': await showSurveyResults(id); break;
      case 'survey-export-one': await downloadApi(`/api/surveys/${id}/results?format=csv`); break;
    }
  } catch (error) { ctx.toast(error.message, true); }
}

function onFilterInput(event) {
  if (event.target.name === 'q' && route !== 'mileage') { data.filters.q = event.target.value; render(); const input = root.querySelector('[name="q"]'); input?.focus(); input?.setSelectionRange(input.value.length, input.value.length); }
}
async function onFilterChange(event) {
  if (event.target.type === 'checkbox' && event.target.dataset.select) {
    const key = event.target.dataset.select;
    if (key === 'all') {
      const rows = currentRows(); const shouldSelect = event.target.checked;
      rows.forEach(row => shouldSelect ? data.selected.add(String(row.id)) : data.selected.delete(String(row.id)));
      render(); return;
    }
    event.target.checked ? data.selected.add(String(key)) : data.selected.delete(String(key)); updateToolbarSelection(); return;
  }
  if (event.target.name === 'lectureId' && route === 'mileage') { data.filters.lectureId = event.target.value; data.selected.clear(); render(); }
}
function currentRows() {
  if (route === 'mileage') return (data.mileageRows || []).map(r => ({ id: r.APPLICATION_ID || `student-${r.STUDENT_ID}` }));
  if (route === 'surveys') return data.surveys.map(r => ({ id: r.SURVEY_ID }));
  if (route === 'programs') return data.programs.map(r => ({ id: r.PROGRAM_ID }));
  return visibleRows().map(r => ({ id: r.LECTURE_ID }));
}
function visibleRows() { return data.lectures.filter(row => !data.filters.programId || String(row.PROGRAM_ID) === String(data.filters.programId)); }
function updateToolbarSelection() {
  const count = root?.querySelector('[data-selected-count]'); if (count) count.textContent = data.selected.size ? `${data.selected.size}개 선택` : '';
  root?.querySelectorAll('[data-action="lecture-copy"], [data-action="survey-copy"], [data-action="survey-export"], [data-action="mileage-history"]').forEach(b => b.disabled = data.selected.size !== 1);
  root?.querySelectorAll('[data-action="lecture-export"]').forEach(b => b.disabled = data.selected.size !== 1);
  root?.querySelectorAll('[data-action="lecture-cancel"], [data-action="mileage-revoke"]').forEach(b => b.disabled = !data.selected.size);
  root?.querySelectorAll('[data-action="mileage-create"]').forEach(b => b.disabled = !data.filters.lectureId);
}

function chosenLecture() { return data.selected.size === 1 ? [...data.selected][0] : data.filters.lectureId || data.lectures[0]?.LECTURE_ID; }
function openDrawer(title, body, footer = '') { const panel = ctx.openDrawer({ title, body, footer }); panel.addEventListener('click', onClick); return panel; }
function openModal(title, body, footer = '') { const panel = ctx.openModal({ title, body, footer }); panel.addEventListener('click', onClick); return panel; }
function input(label, name, value = '', type = 'text', required = true, attrs = '') { return `<label class="engagement-field">${esc(label)}<input name="${esc(name)}" type="${type}" value="${esc(value)}" ${required ? 'required' : ''} ${attrs}></label>`; }
function selectField(label, name, entries, selected = '', required = true) { return `<label class="engagement-field">${esc(label)}<select name="${esc(name)}" ${required ? 'required' : ''}><option value="">선택</option>${entries.map(([id, text]) => `<option value="${esc(id)}" ${String(selected) === String(id) ? 'selected' : ''}>${esc(text)}</option>`).join('')}</select></label>`; }
function fieldset(body) { return `<form class="engagement-form">${body}</form>`; }
function fieldgroup(body) { return `<div class="engagement-form" data-survey-form>${body}</div>`; }
function toLocalInput(value) { if (!value) return ''; const parsed = new Date(value); return Number.isNaN(parsed.getTime()) ? String(value).slice(0, 16) : new Date(parsed.getTime() - parsed.getTimezoneOffset() * 60000).toISOString().slice(0, 16); }

async function showLectureDrawer(lectureId, copy = false, edit = false) {
  let lecture = {};
  if (lectureId) lecture = (await api(`/api/lectures/${lectureId}`)).lecture || {};
  const readOnly = !!lectureId && !copy && !edit;
  const programList = data.programs.map(p => [p.PROGRAM_ID, p.PROGRAM_NAME]);
  const mileageList = data.mileageStandards.map(m => [m.STANDARD_ID, `${m.PROGRAM_NAME} · ${m.GRANT_MILEAGE}점`]);
  const body = readOnly ? `<dl class="engagement-detail-grid"><dt>프로그램</dt><dd>${esc(lecture.PROGRAM_NAME)}</dd><dt>강연자</dt><dd>${esc(lecture.LECTURER_NAME)}</dd><dt>일시</dt><dd>${esc(date(lecture.LECTURE_START_AT))} — ${esc(date(lecture.LECTURE_END_AT))}</dd><dt>장소</dt><dd>${esc(lecture.LOCATION)}</dd><dt>정원</dt><dd>${esc(lecture.CAPACITY)}</dd><dt>신청</dt><dd>${esc(lecture.REGISTRATION_COUNT ?? 0)}</dd><dt>상태</dt><dd>${status(lecture.STATUS)}</dd><dt>마일리지 기준</dt><dd>${esc(lecture.GRANT_MILEAGE ? `${lecture.GRANT_MILEAGE}점` : '없음')}</dd></dl><div class="engagement-drawer-actions">${lecture.STATUS === 'DRAFT' ? `<button class="portal-button primary" data-action="lecture-open" data-id="${lectureId}">모집 시작</button>` : ''}${['RECRUITING','ATTENDANCE','COMPLETED'].includes(lecture.STATUS) ? `<button class="portal-button" data-action="attendance-open" data-id="${lectureId}">신청자 및 출석</button>` : ''}${lecture.STATUS === 'DRAFT' ? `<button class="portal-button" data-action="lecture-edit" data-id="${lectureId}">수정</button>` : ''}</div>` : fieldset(`${selectField('프로그램','programId',programList,copy ? lecture.PROGRAM_ID : lecture.PROGRAM_ID)}${input('강연명','title',copy ? `복사본 - ${lecture.TITLE || ''}` : lecture.TITLE || '')}${input('강연자','lecturerName',lecture.LECTURER_NAME || '')}${input('장소','location',lecture.LOCATION || '')}${input('시작 일시','lectureStartAt',toLocalInput(lecture.LECTURE_START_AT), 'datetime-local')}${input('종료 일시','lectureEndAt',toLocalInput(lecture.LECTURE_END_AT), 'datetime-local')}${input('정원','capacity',lecture.CAPACITY || '', 'number', true, 'min="1"')}${selectField('마일리지 기준','mileageStandardId',mileageList,lecture.MILEAGE_STANDARD_ID || '',false)}`);
  const panel = openDrawer(copy ? '강연 복사' : readOnly ? '강연 상세' : edit ? '강연 수정' : '강연 등록', body, readOnly ? '' : `<button class="portal-button" data-portal-close>닫기</button><button class="portal-button primary" data-action="lecture-save" data-id="${edit ? lectureId : ''}">${copy ? '복사 등록' : edit ? '수정 저장' : '등록'}</button>`);
  if (readOnly) {
    panel.querySelector('[data-action="lecture-edit"]')?.addEventListener('click', async e => { ctx.closeOverlay(); await showLectureDrawer(e.currentTarget.dataset.id, false, true); });
  }
  panel.querySelector('[data-action="lecture-save"]')?.addEventListener('click', async event => {
    const form = panel.querySelector('form'); if (!form.reportValidity()) return;
    const values = Object.fromEntries(new FormData(form)); values.programId = Number(values.programId); values.capacity = Number(values.capacity); values.mileageStandardId = values.mileageStandardId ? Number(values.mileageStandardId) : null;
    try {
      if (edit) await api(`/api/lectures/${lectureId}`, { method: 'PATCH', body: JSON.stringify(values) });
      else await api('/api/lectures', { method: 'POST', body: JSON.stringify(values) });
      ctx.closeOverlay(); ctx.toast(copy ? '강연을 복사했습니다.' : '강연을 등록했습니다.'); data.selected.clear(); await load();
    } catch (error) { ctx.toast(error.message, true); }
  });
}

function showProgramDrawer(programId) {
  const program = data.programs.find(p => String(p.PROGRAM_ID) === String(programId));
  const list = data.lectures.filter(l => String(l.PROGRAM_ID) === String(programId));
  openDrawer('프로그램 상세', `<dl class="engagement-detail-grid"><dt>프로그램</dt><dd>${esc(program?.PROGRAM_NAME)}</dd><dt>프로그램 ID</dt><dd>${esc(programId)}</dd><dt>기준일</dt><dd>${esc(day(program?.PROGRAM_DATE) || '—')}</dd><dt>연결 강연</dt><dd>${list.length}개</dd></dl><div class="engagement-table-wrap"><table><thead><tr><th>강연</th><th>일시</th><th>상태</th></tr></thead><tbody>${list.map(l => `<tr><td>${esc(l.TITLE)}</td><td>${esc(date(l.LECTURE_START_AT))}</td><td>${status(l.STATUS)}</td></tr>`).join('') || noRows(3)}</tbody></table></div>`);
}

function showOpenLectureModal(id) {
  const modal = openModal('모집 시작', `<p>해당 강연의 참가 신청을 엽니다. 공개 신청 페이지에서 등록을 받을 수 있습니다.</p>`, `<button class="portal-button" data-portal-close>닫기</button><button class="portal-button primary" data-action="confirm-open" data-id="${id}">모집 시작</button>`);
  modal.querySelector('[data-action="confirm-open"]').addEventListener('click', async () => { try { await api(`/api/lectures/${id}/open`, { method: 'POST', body: JSON.stringify({}) }); ctx.closeOverlay(); ctx.toast('모집을 시작했습니다.'); await load(); } catch (e) { ctx.toast(e.message, true); } });
}
function showCancelModal(ids) {
  const modal = openModal('강연 취소', `<p>선택한 ${ids.length}개 강연을 취소합니다. 사유를 입력해 주세요.</p>${input('취소 사유','reason','','text')}`, `<button class="portal-button" data-portal-close>닫기</button><button class="portal-button primary" data-action="confirm-cancel">취소 확정</button>`);
  modal.querySelector('[data-action="confirm-cancel"]').addEventListener('click', async () => { const reason = modal.querySelector('[name="reason"]').value.trim(); if (!reason) return modal.querySelector('[name="reason"]').reportValidity(); try { for (const id of ids) await api(`/api/lectures/${id}/cancel`, { method: 'POST', body: JSON.stringify({ reason }) }); ctx.closeOverlay(); data.selected.clear(); ctx.toast('선택한 강연을 취소했습니다.'); await load(); } catch (e) { ctx.toast(e.message, true); } });
}

async function showAttendanceDrawer(lectureId) {
  const [regResult, attendanceResult, detailResult] = await Promise.all([
    api(`/api/lectures/${lectureId}/registrations`), api(`/api/lectures/${lectureId}/attendance`), api(`/api/lectures/${lectureId}`)
  ]);
  const regs = regResult.registrations || []; const attendance = attendanceResult.attendance || []; const lecture = detailResult.lecture || {};
  const body = `<div class="engagement-drawer-actions"><span>신청 ${regs.length}명 · 출석 ${attendance.length}명</span>${lecture.STATUS === 'RECRUITING' ? `<button class="portal-button" data-action="registration-link" data-lecture="${lectureId}">신청 링크</button>` : ''}<button class="portal-button" data-action="registration-import" data-lecture="${lectureId}">CSV 불러오기</button><button class="portal-button" data-action="registration-export" data-lecture="${lectureId}">명단 다운로드</button><button class="portal-button" data-action="qr-create" data-lecture="${lectureId}">QR 활성화</button>${lecture.STATUS === 'RECRUITING' ? `<button class="portal-button" data-action="start-attendance" data-id="${lectureId}">출석 확인 시작</button>` : ''}<button class="portal-button primary" data-action="attendance-confirm" data-lecture="${lectureId}">출석 확정</button></div><h3>참가 신청자</h3><div class="engagement-table-wrap"><table><thead><tr><th>참가자</th><th>구분</th><th>신청일</th><th>출석 상태</th></tr></thead><tbody>${regs.length ? regs.map(r => `<tr><td>${esc(r.PARTICIPANT_NAME || r.STUDENT_ID)}</td><td>${esc(r.PARTICIPANT_TYPE)}</td><td>${esc(date(r.REGISTERED_AT))}</td><td>${r.CONFIRMATION_STATUS ? status(r.CONFIRMATION_STATUS) : '미출석'}</td></tr>`).join('') : noRows(4, '신청자가 없습니다.')}</tbody></table></div><h3>출석 기록 및 검토</h3><div class="engagement-table-wrap"><table><thead><tr><th>참가자</th><th>출석 방식</th><th>체크인</th><th>검토 상태</th><th>작업</th></tr></thead><tbody>${attendance.length ? attendance.map(a => `<tr><td>${esc(a.PARTICIPANT_NAME || a.STUDENT_ID)}</td><td>${esc(a.ATTENDANCE_TYPE)}</td><td>${esc(date(a.CHECKED_AT))}</td><td>${status(a.CONFIRMATION_STATUS)}${a.IS_UNREGISTERED === 'Y' ? '<div class="engagement-muted">미신청 출석</div>' : ''}</td><td>${a.CONFIRMATION_STATUS === 'PENDING' ? `<button class="engagement-text-button" data-action="attendance-review" data-lecture="${lectureId}" data-attendance="${a.ATTENDANCE_ID}">검토</button>` : '—'}</td></tr>`).join('') : noRows(5, '출석 기록이 없습니다.')}</tbody></table></div>`;
  const panel = openDrawer(esc(lecture.TITLE || '참가 신청자 및 출석'), body);
}

function showStartAttendanceModal(id) {
  const modal = openModal('출석 확인 시작', '<p>강연을 출석 확인 상태로 전환합니다.</p>', `<button class="portal-button" data-portal-close>닫기</button><button class="portal-button primary" data-action="confirm-start">시작</button>`);
  modal.querySelector('[data-action="confirm-start"]').addEventListener('click', async () => { try { await api(`/api/lectures/${id}/start-attendance`, { method: 'POST', body: JSON.stringify({}) }); ctx.closeOverlay(); ctx.toast('출석 확인을 시작했습니다.'); await load(); await showAttendanceDrawer(id); } catch (e) { ctx.toast(e.message, true); } });
}

async function showQrModal(lectureId) {
  const modal = openModal('출석 QR', fieldset(input('유효 시간(분)','ttlMinutes','15','number',true,'min="1" max="120"')) + `<div data-qr-result></div>`, `<button class="portal-button" data-portal-close>닫기</button><button class="portal-button primary" data-action="issue-qr" data-lecture="${lectureId}">QR 생성</button>`);
  modal.querySelector('[data-action="issue-qr"]').addEventListener('click', async e => {
    const ttlMinutes = Number(modal.querySelector('[name="ttlMinutes"]').value); if (ttlMinutes < 1 || ttlMinutes > 120) return;
    try {
      const result = await api(`/api/lectures/${lectureId}/qr`, { method: 'POST', body: JSON.stringify({ ttlMinutes }) });
      modal.querySelector('[data-qr-result]').innerHTML = `<div class="engagement-qr"><img src="${esc(result.qrDataUrl)}" alt="강연 출석 QR"><a href="${esc(result.checkInUrl)}" target="_blank" rel="noopener">체크인 페이지 열기</a><p>유효 시간 ${esc(result.expiresInMinutes)}분</p><button class="portal-button" data-action="disable-qr" data-lecture="${lectureId}" data-token="${result.tokenId}">QR 비활성화</button></div>`;
      modal.querySelector('[data-action="disable-qr"]').addEventListener('click', async ev => { try { await api(`/api/lectures/${lectureId}/qr/${result.tokenId}`, { method: 'PATCH', body: JSON.stringify({ active: false }) }); ev.currentTarget.disabled = true; ctx.toast('QR을 비활성화했습니다.'); } catch (err) { ctx.toast(err.message, true); } });
    } catch (error) { ctx.toast(error.message, true); }
  });
}

function showRegistrationLink(lectureId) {
  const url = new URL('../lecture-registration.html', import.meta.url);
  url.searchParams.set('api', ctx.apiBase); url.searchParams.set('lectureId', lectureId);
  openModal('참가 신청 링크', `<label class="engagement-field">공개 신청 주소<input readonly value="${esc(url.href)}"></label><p class="engagement-hint">링크가 있는 참가자는 관리자 포털 로그인 없이 신청할 수 있습니다.</p>`, `<button class="portal-button" data-portal-close>닫기</button><button class="portal-button primary" data-action="copy-registration-link" data-url="${esc(url.href)}">링크 복사</button>`);
}
async function copyRegistrationLink(url) {
  try { await navigator.clipboard.writeText(url); ctx.toast('신청 링크를 복사했습니다.'); }
  catch { ctx.toast('클립보드에 접근하지 못했습니다. 신청 주소를 선택해 복사해 주세요.', true); }
}

function showReviewModal(lectureId, attendanceId) {
  const modal = openModal('출석 검토', `<p>출석 기록을 승인하거나 반려합니다. 반려 시 사유를 기록합니다.</p>${input('사유','reason','출석 확인')}`, `<button class="portal-button" data-portal-close>닫기</button><button class="portal-button" data-action="review" data-value="REJECTED">반려</button><button class="portal-button primary" data-action="review" data-value="CONFIRMED">승인</button>`);
  modal.querySelectorAll('[data-action="review"]').forEach(button => button.addEventListener('click', async e => { const reason = modal.querySelector('[name="reason"]').value.trim(); if (!reason) return modal.querySelector('[name="reason"]').reportValidity(); try { await api(`/api/lectures/${lectureId}/attendance/${attendanceId}/review`, { method: 'POST', body: JSON.stringify({ action: e.currentTarget.dataset.value, reason }) }); ctx.closeOverlay(); ctx.toast('출석을 검토했습니다.'); await showAttendanceDrawer(lectureId); } catch (error) { ctx.toast(error.message, true); } }));
}

function showConfirmAttendanceModal(lectureId) {
  const modal = openModal('출석 최종 확정', '<p>관리자 검토가 끝난 출석을 최종 확정합니다. 이 작업 후 확정 출석자가 마일리지 대상이 됩니다.</p>', `<button class="portal-button" data-portal-close>닫기</button><button class="portal-button primary" data-action="confirm-attendance">출석 확정</button>`);
  modal.querySelector('[data-action="confirm-attendance"]').addEventListener('click', async () => { try { await api(`/api/lectures/${lectureId}/confirm-attendance`, { method: 'POST', body: JSON.stringify({}) }); ctx.closeOverlay(); ctx.toast('출석을 확정했습니다.'); await load(); await showAttendanceDrawer(lectureId); } catch (e) { ctx.toast(e.message, true); } });
}

function showImportModal(lectureId) {
  const modal = openModal('신청자 CSV 불러오기', `<p>헤더 예시: <code>student_id</code> 또는 <code>participant_name,contact_info</code></p><label class="engagement-field">CSV 파일<input type="file" accept=".csv,text/csv" data-csv-file></label><label class="engagement-field">CSV 내용<textarea rows="8" data-csv-text placeholder="student_id\n10001"></textarea></label>`, `<button class="portal-button" data-portal-close>닫기</button><button class="portal-button primary" data-action="import-csv">불러오기</button>`);
  modal.querySelector('[data-action="import-csv"]').addEventListener('click', async () => { const file = modal.querySelector('[data-csv-file]').files[0]; const csv = file ? await file.text() : modal.querySelector('[data-csv-text]').value; if (!csv.trim()) return ctx.toast('CSV 파일 또는 내용을 입력해 주세요.', true); try { const result = await api(`/api/lectures/${lectureId}/registrations/import`, { method: 'POST', body: JSON.stringify({ csv }) }); const failed = (result.results || []).filter(r => r.status === 'REJECTED').length; ctx.closeOverlay(); ctx.toast(`신청자 ${result.results?.length || 0}건 처리, 실패 ${failed}건`); await showAttendanceDrawer(lectureId); } catch (e) { ctx.toast(e.message, true); } });
}

async function createMileage() {
  const rows = data.mileageRows || [];
  const selectedStudents = rows.filter(r => data.selected.has(String(r.APPLICATION_ID || `student-${r.STUDENT_ID}`)) && r.ACCRUAL_STATUS !== 'ACTIVE' && r.APPLICATION_STATUS !== 'REVOKED');
  if (!selectedStudents.length) return ctx.toast('적립할 확정 출석자를 선택해 주세요.', true);
  const modal = openModal('마일리지 일괄 적립', `<p>선택한 ${selectedStudents.length}명의 확정 출석자에게 적립을 신청합니다.</p>`, `<button class="portal-button" data-portal-close>닫기</button><button class="portal-button primary" data-action="confirm-mileage">적립 신청</button>`);
  modal.querySelector('[data-action="confirm-mileage"]').addEventListener('click', async () => {
    const button = modal.querySelector('[data-action="confirm-mileage"]'); button.disabled = true;
    let succeeded = 0; let failure = null;
    try {
      for (const row of selectedStudents) {
        try { await api(`/api/lectures/${data.filters.lectureId}/create-mileage`, { method: 'POST', body: JSON.stringify({ studentId: row.STUDENT_ID }) }); succeeded++; }
        catch (error) { failure ||= error; }
      }
      ctx.closeOverlay(); data.selected.clear();
      if (failure) ctx.toast(`${succeeded}건 적립 처리, 일부 실패: ${failure.message}`, true);
      else ctx.toast(`${succeeded}건 마일리지 적립을 처리했습니다.`);
      await loadMileageRows();
    } catch (error) { button.disabled = false; ctx.toast(error.message, true); }
  });
}

function showRevokeModal() {
  const selected = (data.mileageRows || []).filter(r => data.selected.has(String(r.APPLICATION_ID || `student-${r.STUDENT_ID}`)) && r.APPLICATION_ID && r.APPLICATION_STATUS !== 'REVOKED');
  if (!selected.length) return ctx.toast('취소할 마일리지 신청 내역을 선택해 주세요.', true);
  const modal = openModal('마일리지 적립 취소', `<p>선택한 ${selected.length}건을 취소합니다. 처리 사유를 남겨주세요.</p>${input('취소 사유','reason')}`, `<button class="portal-button" data-portal-close>닫기</button><button class="portal-button primary" data-action="confirm-revoke">취소 처리</button>`);
  modal.querySelector('[data-action="confirm-revoke"]').addEventListener('click', async () => {
    const reason = modal.querySelector('[name="reason"]').value.trim(); if (!reason) return modal.querySelector('[name="reason"]').reportValidity();
    let done = 0; let failure = null;
    for (const row of selected) { try { await api(`/api/mileage-applications/${row.APPLICATION_ID}/revoke`, { method: 'POST', body: JSON.stringify({ reason }) }); done++; } catch (error) { failure ||= error; } }
    ctx.closeOverlay(); data.selected.clear(); ctx.toast(failure ? `${done}건 취소, 일부 실패: ${failure.message}` : `${done}건을 취소했습니다.`, !!failure); await loadMileageRows();
  });
}

async function showMileageHistory() {
  const selected = (data.mileageRows || []).find(r => data.selected.has(String(r.APPLICATION_ID || `student-${r.STUDENT_ID}`)));
  if (!selected || !selected.APPLICATION_ID) return ctx.toast('변경 이력을 조회할 신청 내역을 선택해 주세요.', true);
  const result = await api(`/api/lectures/${data.filters.lectureId}/mileage/history?studentId=${selected.STUDENT_ID}`);
  const rows = result.history || [];
  openDrawer('마일리지 변경 이력', `<div class="engagement-table-wrap"><table><thead><tr><th>일시</th><th>이전 상태</th><th>처리 상태</th><th>담당자</th><th>사유</th></tr></thead><tbody>${rows.length ? rows.map(r => `<tr><td>${esc(date(r.PROCESSED_AT))}</td><td>${esc(statusText(r.OLD_STATUS))}</td><td>${esc(statusText(r.PROCESS_STATUS))}</td><td>${esc(r.PROCESSOR_ID)}</td><td>${esc(r.PROCESS_COMMENT)}</td></tr>`).join('') : noRows(5)}</tbody></table></div>`);
}

function showSurveyDrawer(surveyId = '') {
  const survey = data.surveys.find(s => String(s.SURVEY_ID) === String(surveyId)) || {};
  const isDraft = !surveyId || survey.SURVEY_STATUS === 'DRAFT';
  const body = fieldgroup(`${selectField('프로그램','programId',data.programs.map(p => [p.PROGRAM_ID,p.PROGRAM_NAME]),survey.PROGRAM_ID)}${selectField('연결 강연','lectureId',data.lectures.filter(l => String(l.PROGRAM_ID) === String(survey.PROGRAM_ID || data.programs[0]?.PROGRAM_ID)).map(l => [l.LECTURE_ID,l.TITLE]),survey.LECTURE_ID,false)}${input('설문명','name',survey.SURVEY_NAME || '')}${input('시작일','startDate',survey.START_DATE ? day(survey.START_DATE) : new Date().toISOString().slice(0,10),'date')}${input('종료일','endDate',survey.END_DATE ? day(survey.END_DATE) : new Date(Date.now()+7*86400000).toISOString().slice(0,10),'date')}`) + (surveyId ? `<section class="engagement-question-area"><h3>설문 문항</h3><div data-questions>불러오는 중…</div>${isDraft ? `<form data-question-form>${input('문항','questionText')}${selectField('유형','questionType',[['SCORE','점수'],['TEXT','주관식']],'SCORE')}<label class="engagement-field engagement-inline"><input name="isRequired" type="checkbox" checked> 필수 응답</label><button type="submit" class="portal-button">문항 추가</button></form>` : '<p class="engagement-hint">공개된 설문의 문항은 수정하거나 삭제할 수 없습니다.</p>'}</section>` : '');
  const footer = `<button class="portal-button" data-portal-close>닫기</button>${isDraft ? `<button class="portal-button primary" data-action="survey-save" data-id="${surveyId}">${surveyId ? '초안 저장' : '설문 생성'}</button>` : ''}${surveyId ? `<button class="portal-button" data-action="survey-results" data-id="${surveyId}">결과 조회</button>` : ''}`;
  const panel = openDrawer(surveyId ? `${esc(survey.SURVEY_NAME)} 상세` : '설문 작성', body, footer);
  if (!isDraft) panel.querySelectorAll('.engagement-form input, .engagement-form select').forEach(field => field.disabled = true);
  const programSelect = panel.querySelector('[name="programId"]'); const lectureSelect = panel.querySelector('[name="lectureId"]');
  programSelect?.addEventListener('change', () => { const programId = programSelect.value; lectureSelect.innerHTML = `<option value="">선택</option>${data.lectures.filter(l => String(l.PROGRAM_ID) === String(programId)).map(l => `<option value="${l.LECTURE_ID}">${esc(l.TITLE)}</option>`).join('')}`; });
  if (surveyId) loadSurveyQuestions(surveyId, panel);
  panel.querySelector('[data-question-form]')?.addEventListener('submit', async event => {
    event.preventDefault(); const form = event.currentTarget; if (!form.reportValidity()) return;
    const questionsNode = panel.querySelector('[data-questions]'); const count = Number(questionsNode.dataset.count || 0) + 1;
    const values = Object.fromEntries(new FormData(form));
    try { await api(`/api/surveys/${surveyId}/questions`, { method: 'POST', body: JSON.stringify({ questionOrder: count, questionText: values.questionText, questionType: values.questionType, isRequired: form.elements.isRequired.checked }) }); form.reset(); form.elements.questionType.value = 'SCORE'; form.elements.isRequired.checked = true; await loadSurveyQuestions(surveyId,panel); }
    catch (error) { ctx.toast(error.message, true); }
  });
  panel.querySelector('[data-action="survey-save"]')?.addEventListener('click', async () => {
    const form = panel.querySelector('[data-survey-form]'); const values = Object.fromEntries(new FormData(form));
    if (!values.programId || !values.name || !values.startDate || !values.endDate) return ctx.toast('필수 항목을 모두 입력해 주세요.', true);
    values.programId = Number(values.programId); values.lectureId = values.lectureId ? Number(values.lectureId) : null;
    try {
      if (surveyId) await api(`/api/surveys/${surveyId}`, { method: 'PATCH', body: JSON.stringify(values) });
      else await api('/api/surveys', { method: 'POST', body: JSON.stringify(values) });
      ctx.closeOverlay(); ctx.toast('설문을 저장했습니다.'); await load();
    } catch (error) { ctx.toast(error.message, true); }
  });
}

async function loadSurveyQuestions(surveyId, panel) {
  const node = panel.querySelector('[data-questions]'); if (!node) return;
  try { const result = await api(`/api/surveys/${surveyId}/questions`); const questions = result.questions || []; node.dataset.count = questions.length; node.innerHTML = questions.length ? `<ol>${questions.map(q => `<li>${esc(q.QUESTION_TEXT)} <span class="engagement-muted">${q.QUESTION_TYPE === 'SCORE' ? '점수' : '주관식'} · ${q.IS_REQUIRED === 'Y' ? '필수' : '선택'}</span></li>`).join('')}</ol>` : '<p class="engagement-muted">저장된 문항이 없습니다.</p>'; }
  catch (error) { node.innerHTML = `<p class="engagement-error">${esc(error.message)}</p>`; }
}

async function showSurveyResults(surveyId) {
  const result = await api(`/api/surveys/${surveyId}/results`);
  const survey = data.surveys.find(s => String(s.SURVEY_ID) === String(surveyId)); const rows = result.results || [];
  openDrawer(`${esc(survey?.SURVEY_NAME || '만족도 결과')} · 결과`, `<div class="engagement-drawer-actions"><span>응답 결과 ${rows.reduce((n,r)=>n+Number(r.RESPONSE_COUNT||0),0)}건</span><button class="portal-button" data-action="survey-export-one" data-id="${surveyId}">CSV 다운로드</button></div><div class="engagement-table-wrap"><table><thead><tr><th>문항</th><th>유형</th><th>평균 점수</th><th>응답 수</th></tr></thead><tbody>${rows.length ? rows.map(r => `<tr><td>${esc(r.QUESTION_TEXT)}</td><td>${esc(r.QUESTION_TYPE)}</td><td>${r.AVERAGE_SCORE == null ? '—' : esc(Number(r.AVERAGE_SCORE).toFixed(2))}</td><td>${esc(r.RESPONSE_COUNT)}</td></tr>`).join('') : noRows(4,'결과 데이터가 없습니다.')}</tbody></table></div>`);
}

function showSurveyStatusModal(surveyId, currentStatus) {
  const next = currentStatus === 'DRAFT' ? 'OPEN' : currentStatus === 'OPEN' ? 'CLOSED' : '';
  if (!next) return ctx.toast('변경 가능한 설문 상태가 아닙니다.', true);
  const modal = openModal(next === 'OPEN' ? '설문 진행 시작' : '설문 종료', `<p>${next === 'OPEN' ? '문항을 공개하고 응답을 시작합니다.' : '응답을 종료합니다.'}</p>${input('처리 사유','reason',next === 'OPEN' ? '설문 공개' : '설문 종료')}`, `<button class="portal-button" data-portal-close>닫기</button><button class="portal-button primary" data-action="confirm-survey-status">${next === 'OPEN' ? '진행 시작' : '종료'}</button>`);
  modal.querySelector('[data-action="confirm-survey-status"]').addEventListener('click', async () => { const reason = modal.querySelector('[name="reason"]').value.trim(); if (!reason) return modal.querySelector('[name="reason"]').reportValidity(); try { await api(`/api/surveys/${surveyId}/status`, { method: 'POST', body: JSON.stringify({ status: next, reason }) }); ctx.closeOverlay(); ctx.toast('설문 상태를 변경했습니다.'); await load(); } catch (error) { ctx.toast(error.message, true); } });
}

async function copySurvey(surveyId) {
  const source = data.surveys.find(s => String(s.SURVEY_ID) === String(surveyId));
  const name = `${source?.SURVEY_NAME || '설문'} 사본`;
  try { await api(`/api/surveys/${surveyId}/copy`, { method: 'POST', body: JSON.stringify({ name }) }); data.selected.clear(); ctx.toast('설문을 복사했습니다.'); await load(); }
  catch (error) { ctx.toast(error.message, true); }
}

async function downloadApi(path) {
  const headers = {};
  if (ctx.sessionToken) headers.authorization = `Bearer ${ctx.sessionToken}`;
  else if (ctx.actorId) headers['x-actor-id'] = ctx.actorId;
  const response = await fetch(ctx.apiBase + path, { headers });
  if (!response.ok) { const payload = await response.json().catch(() => ({})); throw new Error(payload.error || `HTTP ${response.status}`); }
  const blob = await response.blob(); const url = URL.createObjectURL(blob); const link = document.createElement('a'); link.href = url;
  const disposition = response.headers.get('content-disposition') || ''; const filename = disposition.match(/filename="?([^";]+)"?/i)?.[1] || 'download.csv';
  link.download = filename; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function onFilterSubmit(event) {
  const form = event.target.closest('[data-filter-form]'); if (!form) return;
  event.preventDefault(); const values = Object.fromEntries(new FormData(form));
  data.filters = Object.fromEntries(Object.entries(values).filter(([, value]) => value !== ''));
  data.selected.clear(); load();
}
