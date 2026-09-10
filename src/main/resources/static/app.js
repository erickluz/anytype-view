async function getJson(url, options) {
    const response = await fetch(url, options);
    const payload = await response.json().catch(() => null);
    if (!response.ok) {
        const message = payload && payload.message ? payload.message : `HTTP ${response.status}`;
        throw new Error(message);
    }
    return payload;
}

const PAGE_IDS = ['dashboard', 'checkpoints-page', 'topics-page', 'concepts-page', 'system-status'];
const knowledgeViews = {};
const CHECKPOINT_PROGRESS_PAGE_SIZE = 5;
const TOPIC_PROGRESS_PAGE_SIZE = 5;
let checkpointProgressState = { items: [], page: 1, direction: 'desc' };
let growthTrend = { month: [], day: [] };
let topicProgressViews = { micro: [], macro: [] };
let topicProgressState = { items: [], page: 1, direction: 'desc' };
let activityChartView = 'recent';
let studyPauseNotes = [];
let editingPauseNoteId = null;
const PAUSE_NOTE_COLORS = new Set(['#7c3aed', '#2563eb', '#d97706', '#db2777']);
const DASHBOARD_TIME_ZONE = 'America/Sao_Paulo';
let dashboardDate = currentDashboardDate();

function currentDashboardDate() {
    const parts = new Intl.DateTimeFormat('en-US', {
        timeZone: DASHBOARD_TIME_ZONE,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
    }).formatToParts();
    const valueByType = Object.fromEntries(parts.map(part => [part.type, part.value]));
    return `${valueByType.year}-${valueByType.month}-${valueByType.day}`;
}

async function refreshDashboardForNewDay() {
    const nextDate = currentDashboardDate();
    if (nextDate === dashboardDate) return;

    try {
        const [dashboard, pauseNotes] = await Promise.all([
            getJson('/api/dashboard/preview', { cache: 'no-store' }),
            getJson('/api/study-pause-notes', { cache: 'no-store' })
        ]);
        studyPauseNotes = pauseNotes;
        renderDashboard(dashboard);
        dashboardDate = nextDate;
    } catch (error) {
        console.warn('Não foi possível atualizar o painel ao virar o dia.', error);
    }
}

function applyTheme(theme) {
    const isDark = theme === 'dark';
    document.documentElement.dataset.theme = theme;
    document.documentElement.dataset.coreuiTheme = theme;
    document.querySelector('meta[name="theme-color"]').content = isDark ? '#090b12' : '#eef2fb';

    const button = document.getElementById('themeToggle');
    button.querySelector('.theme-toggle-icon').textContent = isDark ? '☀' : '☾';
    button.querySelector('.theme-toggle-label').textContent = isDark ? 'Claro' : 'Escuro';
    button.setAttribute('aria-label', isDark ? 'Ativar modo claro' : 'Ativar modo escuro');
}

function toggleTheme() {
    const nextTheme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    localStorage.setItem('av-theme', nextTheme);
    applyTheme(nextTheme);
}

async function loadStatus() {
    const [health, anytype, dashboard, pauseNotes] = await Promise.all([
        getJson('/api/health'),
        getJson('/api/anytype/status'),
        getJson('/api/dashboard/preview'),
        getJson('/api/study-pause-notes')
    ]);

    document.getElementById('healthStatus').textContent = health.status;
    document.getElementById('spaceName').textContent = anytype.spaceName;
    document.getElementById('configuredSpaceName').textContent = anytype.spaceName;
    document.getElementById('apiKeyStatus').textContent = anytype.apiKeyConfigured ? 'Configurada' : 'Nao configurada';
    studyPauseNotes = pauseNotes;
    renderDashboard(dashboard);
}

async function runSync() {
    const button = document.getElementById('syncButton');
    const message = document.getElementById('syncMessage');
    button.disabled = true;
    button.textContent = 'Sincronizando';
    message.textContent = 'Executando...';
    showSyncToast('Sincronização', 'Executando sincronização com o Anytype.', 'info');

    try {
        const result = await getJson('/api/sync', { method: 'POST' });
        if (result.snapshot) {
            message.textContent = `${result.status}: ${result.message} ${result.snapshot.objectCount} objetos, ${result.snapshot.activityDays} dias com atividade inferida.`;
            showSyncToast('Snapshot salvo', message.textContent, 'success');
            const dashboard = await getJson('/api/dashboard/preview');
            renderDashboard(dashboard);
            Object.keys(knowledgeViews).forEach(key => delete knowledgeViews[key]);
            const currentPage = window.location.hash.replace('#', '');
            if (['checkpoints-page', 'topics-page', 'concepts-page'].includes(currentPage)) {
                loadKnowledgeView(currentPage);
            }
        } else {
            message.textContent = `${result.status}: ${result.message}`;
            showSyncToast('Sincronização', message.textContent, result.status === 'SCHEMA_INVALID' ? 'warning' : 'info');
        }
    } catch (error) {
        message.textContent = `Erro ao executar sincronizacao: ${error.message}`;
        showSyncToast('Erro na sincronização', message.textContent, 'danger');
    } finally {
        button.disabled = false;
        button.textContent = 'Sincronizar';
    }
}

function showPage(pageId) {
    const targetPage = PAGE_IDS.includes(pageId) ? pageId : 'dashboard';
    document.querySelectorAll('.page-section').forEach(section => {
        section.classList.toggle('d-none', section.id !== targetPage);
    });
    document.querySelectorAll('[data-page-link]').forEach(link => {
        link.classList.toggle('active', link.dataset.pageLink === targetPage);
    });
    if (['checkpoints-page', 'topics-page', 'concepts-page'].includes(targetPage)) {
        loadKnowledgeView(targetPage);
    }
}

function showSyncToast(title, body, tone) {
    const toastElement = document.getElementById('syncToast');
    const dot = toastElement.querySelector('.sync-toast-dot');
    const toneClass = `sync-toast-${tone}`;
    dot.className = `rounded me-2 sync-toast-dot ${toneClass}`;
    document.getElementById('syncToastTitle').textContent = title;
    document.getElementById('syncToastBody').textContent = body;
    document.getElementById('syncToastTime').textContent = new Date().toLocaleTimeString('pt-BR', {
        hour: '2-digit',
        minute: '2-digit'
    });

    const toast = coreui.Toast.getOrCreateInstance(toastElement, { delay: 8000 });
    toast.show();
}

function renderDashboard(dashboard) {
    document.getElementById('previewNote').textContent = dashboard.note;
    renderProblemIndicators(dashboard.problemIndicators || []);
    renderSummary(dashboard.summary);
    renderBars('activityBars', dashboard.activity, '#2563eb');
    renderActivityHistory(dashboard.activityHistory || [], studyPauseNotes);
    renderActivitySixMonths(dashboard.activityHistory || [], studyPauseNotes);
    renderPauseNoteList(studyPauseNotes);
    renderActivityChartView();
    growthTrend = {
        month: dashboard.conceptTrend || [],
        day: dashboard.conceptTrendDaily || []
    };
    document.getElementById('growthGranularity').value = 'month';
    renderGrowthTrend();
    renderUnderstanding(dashboard.understanding);
    topicProgressViews = {
        micro: dashboard.topics || [],
        macro: dashboard.macroTopics || []
    };
    const topicProgressView = localStorage.getItem('av-topic-progress-view') || 'micro';
    document.getElementById('topicProgressView').value = topicProgressView;
    renderTopicProgressView();
    renderCheckpointProgress(dashboard.checkpointProgress);
    renderCheckpoints(dashboard.checkpoints);
}

function changeActivityChart(direction) {
    activityChartView = activityChartView === 'recent' ? 'six-months' : 'recent';
    renderActivityChartView();
}

function renderActivityChartView() {
    const showingRecent = activityChartView === 'recent';
    document.getElementById('activityRecentPanel').hidden = !showingRecent;
    document.getElementById('activitySixMonthsPanel').hidden = showingRecent;
    document.getElementById('activityChartCaption').textContent = showingRecent
        ? 'alterações inferidas nos últimos 7 dias'
        : 'alterações inferidas nos últimos 6 meses';
}

function renderGrowthTrend() {
    const granularity = document.getElementById('growthGranularity').value;
    renderBars('conceptTrend', growthTrend[granularity], '#0f766e');
}

function escapeHtml(value) {
    return String(value).replace(/[&<>'"]/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' })[character]);
}

function formatPausePeriod(note) {
    const start = new Date(`${note.startDate}T00:00:00`).toLocaleDateString('pt-BR');
    const end = new Date(`${note.endDate}T00:00:00`).toLocaleDateString('pt-BR');
    return note.startDate === note.endDate ? start : `${start} a ${end}`;
}

function pauseNotesForDate(notes, date) {
    return notes.filter(note => note.startDate <= date && note.endDate >= date);
}

function pauseNoteColor(note) {
    return PAUSE_NOTE_COLORS.has(note.color) ? note.color : '#7c3aed';
}

function togglePauseNoteList() {
    const panel = document.getElementById('pauseNotePanel');
    const isCollapsed = panel.classList.toggle('is-collapsed');
    document.getElementById('pauseNoteListToggle').setAttribute('aria-expanded', String(!isCollapsed));
}

function renderActivityHistory(points, pauseNotes) {
    const container = document.getElementById('activityHistory');
    if (!points.length) {
        container.innerHTML = '<p class="text-body-secondary mb-0">Ainda não há histórico de atividade.</p>';
        return;
    }

    const values = points.map(point => point.value).filter(value => value > 0).sort((a, b) => a - b);
    const levelFor = value => {
        if (value === 0 || values.length === 0) return 0;
        const percentile = values.indexOf(value) / values.length;
        return Math.min(4, Math.floor(percentile * 4) + 1);
    };
    const firstDate = new Date(`${points[0].date}T00:00:00`);
    const offset = firstDate.getDay();
    const cells = [...Array(offset).fill(null), ...points];
    const weeks = Array.from({ length: Math.ceil(cells.length / 7) }, (_, index) => cells.slice(index * 7, index * 7 + 7));
    const monthLabels = [];
    let previousMonth = -1;

    const grid = weeks.map((week, weekIndex) => `<div class="contribution-week">${week.map(point => {
        if (!point) return '<span class="contribution-day contribution-day-empty" aria-hidden="true"></span>';
        const date = new Date(`${point.date}T00:00:00`);
        const month = date.getMonth();
        if (month !== previousMonth) {
            monthLabels.push({ week: weekIndex, label: date.toLocaleDateString('pt-BR', { month: 'short' }).replace('.', '') });
            previousMonth = month;
        }
        const label = date.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });
        const count = point.value;
        const notes = pauseNotesForDate(pauseNotes, point.date);
        const noteText = notes.length ? ` · pausa: ${notes.map(note => note.reason).join(' / ')}` : '';
        const pauseColor = notes.length ? pauseNoteColor(notes[0]) : '';
        return `<span class="contribution-day contribution-level-${levelFor(count)}${notes.length ? ' contribution-day-noted' : ''}"${pauseColor ? ` style="--pause-note-color: ${pauseColor}"` : ''} tabindex="0" data-tooltip="${escapeHtml(`${label}: ${count} ${count === 1 ? 'alteração inferida' : 'alterações inferidas'}${noteText}`)}" aria-label="${escapeHtml(`${label}: ${count} alterações inferidas${noteText}`)}"></span>`;
    }).join('')}</div>`).join('');

    const labels = monthLabels.map(item => `<span style="grid-column: ${item.week + 1}">${item.label}</span>`).join('');
    container.innerHTML = `
        <div class="contribution-scroll">
            <div class="contribution-months">${labels}</div>
            <div class="contribution-content">
                <div class="contribution-weekdays" aria-hidden="true"><span></span><span>Seg</span><span></span><span>Qua</span><span></span><span>Sex</span><span></span></div>
                <div class="contribution-grid">${grid}</div>
            </div>
            <div class="contribution-footer"><span>Menos</span><i class="contribution-day contribution-level-0"></i><i class="contribution-day contribution-level-1"></i><i class="contribution-day contribution-level-2"></i><i class="contribution-day contribution-level-3"></i><i class="contribution-day contribution-level-4"></i><span>Mais</span></div>
        </div>
    `;
}

function renderProblemIndicators(items) {
    const container = document.getElementById('problemIndicators');
    const currentReadings = items.slice(0, 3);
    const volatility = items[3];
    container.innerHTML = currentReadings.map(item => `
        <article class="current-reading current-reading-${item.tone}">
            <div class="d-flex align-items-baseline justify-content-between gap-3">
                <span class="problem-label">${item.label}</span>
                <strong class="current-reading-value">${item.value}</strong>
            </div>
            <p class="problem-context mb-0">${item.context}</p>
        </article>
    `).join('');

    const volatilityContainer = document.getElementById('volatilityIndicator');
    volatilityContainer.innerHTML = volatility ? `
        <span class="volatility-label">${volatility.label}: <strong>${volatility.value}</strong></span>
        <span>${volatility.context}</span>
    ` : '';
}

function renderSummary(items) {
    const container = document.getElementById('summaryGrid');
    container.innerHTML = items.map(item => `
        <div class="col-6">
            <article class="card summary-card">
                <div class="card-body">
                    <span class="summary-caption">${item.caption}</span>
                    <strong class="summary-value">${item.value}</strong>
                    <div>
                        <span class="summary-delta">${item.delta}</span>
                        <span class="summary-label d-block">${item.label}</span>
                    </div>
                </div>
            </article>
        </div>
    `).join('');
}

function renderBars(elementId, points, color) {
    const container = document.getElementById(elementId);
    if (!points.length) {
        container.innerHTML = '<p class="text-body-secondary mb-0">Não há datas de criação disponíveis para reconstruir o crescimento.</p>';
        return;
    }
    const max = Math.max(...points.map(point => point.value), 1);
    container.innerHTML = points.map(point => {
        const height = Math.max((point.value / max) * 170, 8);
        return `
            <div class="bar-group">
                <div class="bar-value">${point.value}</div>
                <div class="bar" style="height: ${height}px; background: ${color};"></div>
                <div class="bar-label">${point.label}</div>
            </div>
        `;
    }).join('');
}

function renderActivitySixMonths(points, pauseNotes) {
    const container = document.getElementById('activitySixMonths');
    const latestDate = points.at(-1) ? new Date(`${points.at(-1).date}T00:00:00`) : null;
    const startDate = latestDate ? new Date(latestDate) : null;
    startDate?.setMonth(startDate.getMonth() - 6);
    const sixMonthsOfActivity = startDate
        ? points.filter(point => new Date(`${point.date}T00:00:00`) >= startDate)
        : [];
    if (!sixMonthsOfActivity.length) {
        container.innerHTML = '<p class="text-body-secondary mb-0">Ainda não há histórico de atividade.</p>';
        return;
    }

    const width = 640;
    const height = 220;
    const padding = { top: 16, right: 12, bottom: 32, left: 30 };
    const max = Math.max(...sixMonthsOfActivity.map(point => point.value), 1);
    const plotWidth = width - padding.left - padding.right;
    const plotHeight = height - padding.top - padding.bottom;
    const xFor = index => padding.left + (index / Math.max(sixMonthsOfActivity.length - 1, 1)) * plotWidth;
    const yFor = value => padding.top + plotHeight - (value / max) * plotHeight;
    const pointsAttribute = sixMonthsOfActivity
        .map((point, index) => `${xFor(index).toFixed(2)},${yFor(point.value).toFixed(2)}`)
        .join(' ');
    const areaPath = `M ${xFor(0).toFixed(2)} ${height - padding.bottom} L ${pointsAttribute.replaceAll(' ', ' L ')} L ${xFor(sixMonthsOfActivity.length - 1).toFixed(2)} ${height - padding.bottom} Z`;
    const monthLabels = sixMonthsOfActivity.reduce((labels, point, index) => {
        const date = new Date(`${point.date}T00:00:00`);
        const previous = index > 0 ? new Date(`${sixMonthsOfActivity[index - 1].date}T00:00:00`) : null;
        if (!previous || date.getMonth() !== previous.getMonth()) {
            labels.push({ index, label: date.toLocaleDateString('pt-BR', { month: 'short' }).replace('.', '') });
        }
        return labels;
    }, []);
    const guides = [0, Math.round(max / 2), max].map(value => {
        const y = yFor(value).toFixed(2);
        return `<g><line class="activity-line-guide" x1="${padding.left}" x2="${width - padding.right}" y1="${y}" y2="${y}"></line><text class="activity-line-axis" x="0" y="${Number(y) + 4}">${value}</text></g>`;
    }).join('');
    const monthRegions = monthLabels.map(({ index }, monthIndex) => {
        const startX = xFor(index);
        const endX = monthIndex < monthLabels.length - 1
            ? xFor(monthLabels[monthIndex + 1].index)
            : width - padding.right;
        const divider = monthIndex === 0
            ? ''
            : `<line class="activity-line-month-divider" x1="${startX.toFixed(2)}" x2="${startX.toFixed(2)}" y1="${padding.top}" y2="${height - padding.bottom}"></line>`;
        const band = monthIndex % 2 === 0
            ? `<rect class="activity-line-month-band" x="${startX.toFixed(2)}" y="${padding.top}" width="${(endX - startX).toFixed(2)}" height="${plotHeight}"></rect>`
            : '';
        return `${band}${divider}`;
    }).join('');
    const labels = monthLabels.map(({ index, label }, monthIndex) => {
        const startX = xFor(index);
        const endX = monthIndex < monthLabels.length - 1
            ? xFor(monthLabels[monthIndex + 1].index)
            : width - padding.right;
        return `<text class="activity-line-month-label" text-anchor="middle" x="${((startX + endX) / 2).toFixed(2)}" y="${height - 7}">${label}</text>`;
    }).join('');
    const pauseBands = pauseNotes.map(note => {
        const startIndex = sixMonthsOfActivity.findIndex(point => point.date >= note.startDate);
        const endIndex = sixMonthsOfActivity.findLastIndex(point => point.date <= note.endDate);
        if (startIndex < 0 || endIndex < 0 || startIndex > endIndex) return '';
        const startX = xFor(startIndex);
        const endX = xFor(endIndex);
        const label = `${formatPausePeriod(note)}: ${note.reason}`;
        const color = pauseNoteColor(note);
        return `<g class="activity-pause-band" style="--pause-note-color: ${color}" tabindex="0" role="img" aria-label="${escapeHtml(label)}" data-pause-tooltip="${escapeHtml(label)}"><rect x="${startX.toFixed(2)}" y="${padding.top}" width="${Math.max(endX - startX, 3).toFixed(2)}" height="${plotHeight}"></rect><line x1="${startX.toFixed(2)}" x2="${startX.toFixed(2)}" y1="${padding.top}" y2="${height - padding.bottom}"></line></g>`;
    }).join('');
    const dots = sixMonthsOfActivity.map((point, index) => {
        const date = new Date(`${point.date}T00:00:00`).toLocaleDateString('pt-BR');
        const count = point.value;
        return `<circle class="activity-line-point" cx="${xFor(index).toFixed(2)}" cy="${yFor(count).toFixed(2)}" r="2.4"><title>${date}: ${count} ${count === 1 ? 'alteração inferida' : 'alterações inferidas'}</title></circle>`;
    }).join('');

    container.innerHTML = `<svg class="activity-line" viewBox="0 0 ${width} ${height}" role="img" aria-label="Atividade inferida diária dos últimos seis meses, de 0 a ${max} alterações por dia">${monthRegions}${guides}${pauseBands}<path class="activity-line-area" d="${areaPath}"></path><polyline class="activity-line-path" points="${pointsAttribute}"></polyline>${dots}${labels}</svg><div class="activity-pause-tooltip" role="tooltip" hidden></div>`;
    const tooltip = container.querySelector('.activity-pause-tooltip');
    const showTooltip = (target, clientX) => {
        tooltip.textContent = target.dataset.pauseTooltip;
        tooltip.hidden = false;
        const bounds = container.getBoundingClientRect();
        const desiredLeft = Number.isFinite(clientX) ? clientX - bounds.left : bounds.width / 2;
        tooltip.style.left = `${Math.max(8, Math.min(desiredLeft, bounds.width - 8))}px`;
    };
    container.querySelectorAll('[data-pause-tooltip]').forEach(band => {
        band.addEventListener('mouseenter', event => showTooltip(band, event.clientX));
        band.addEventListener('mousemove', event => showTooltip(band, event.clientX));
        band.addEventListener('mouseleave', () => { tooltip.hidden = true; });
        band.addEventListener('focus', () => showTooltip(band));
        band.addEventListener('blur', () => { tooltip.hidden = true; });
    });
}

function renderPauseNoteList(notes) {
    const container = document.getElementById('pauseNoteList');
    container.innerHTML = notes.length ? notes.map(note => `
        <article class="pause-note-item"><i class="pause-note-color-dot" style="--pause-note-color: ${pauseNoteColor(note)}" aria-hidden="true"></i><div><strong>${escapeHtml(formatPausePeriod(note))}</strong><span>${escapeHtml(note.reason)}</span></div><div class="pause-note-actions"><button class="pause-note-icon-button" type="button" data-edit-pause-note="${note.id}" aria-label="Editar anotação de ${escapeHtml(formatPausePeriod(note))}" title="Editar anotação"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m14.7 5.3 4 4M4 20l4.2-1 10.5-10.5a2.8 2.8 0 0 0-4-4L4.2 15z"/></svg></button><button class="pause-note-icon-button" type="button" data-delete-pause-note="${note.id}" aria-label="Excluir anotação de ${escapeHtml(formatPausePeriod(note))}" title="Excluir anotação"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M10 11v5M14 11v5M9 7l1-2h4l1 2m-9 0 1 13h10l1-13"/></svg></button></div></article>
    `).join('') : '<p class="pause-note-empty mb-0">Nenhuma pausa anotada.</p>';
    container.querySelectorAll('[data-edit-pause-note]').forEach(button => button.addEventListener('click', () => openPauseNoteDialog(studyPauseNotes.find(note => note.id === button.dataset.editPauseNote))));
    container.querySelectorAll('[data-delete-pause-note]').forEach(button => button.addEventListener('click', () => deletePauseNote(button.dataset.deletePauseNote)));
}

function openPauseNoteDialog(note = null) {
    const dialog = document.getElementById('pauseNoteDialog');
    document.getElementById('pauseNoteError').textContent = '';
    editingPauseNoteId = note?.id || null;
    document.getElementById('pauseNoteDialogTitle').textContent = note ? 'Editar período sem estudo' : 'Registrar período sem estudo';
    document.getElementById('savePauseNoteButton').textContent = note ? 'Salvar alterações' : 'Salvar anotação';
    if (note) {
        document.getElementById('pauseStartDate').value = note.startDate;
        document.getElementById('pauseEndDate').value = note.endDate;
        document.getElementById('pauseReason').value = note.reason;
        document.querySelector(`input[name="pauseNoteColor"][value="${pauseNoteColor(note)}"]`).checked = true;
    } else {
        document.getElementById('pauseNoteForm').reset();
        const now = new Date();
        const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
        document.getElementById('pauseStartDate').value = today;
        document.getElementById('pauseEndDate').value = today;
    }
    dialog.showModal();
}

async function savePauseNote(event) {
    event.preventDefault();
    const error = document.getElementById('pauseNoteError');
    const startDate = document.getElementById('pauseStartDate').value;
    const endDate = document.getElementById('pauseEndDate').value;
    const reason = document.getElementById('pauseReason').value.trim();
    const color = document.querySelector('input[name="pauseNoteColor"]:checked').value;
    if (endDate < startDate) {
        error.textContent = 'A data final deve ser igual ou posterior à data inicial.';
        return;
    }
    try {
        const method = editingPauseNoteId ? 'PUT' : 'POST';
        const url = editingPauseNoteId ? `/api/study-pause-notes/${editingPauseNoteId}` : '/api/study-pause-notes';
        const note = await getJson(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ startDate, endDate, reason, color }) });
        studyPauseNotes = editingPauseNoteId
            ? studyPauseNotes.map(existingNote => existingNote.id === note.id ? note : existingNote)
            : [note, ...studyPauseNotes];
        document.getElementById('pauseNoteDialog').close();
        document.getElementById('pauseNoteForm').reset();
        renderDashboard(await getJson('/api/dashboard/preview'));
        showSyncToast(editingPauseNoteId ? 'Pausa atualizada' : 'Pausa anotada', 'A justificativa foi adicionada aos gráficos de atividade.', 'success');
        editingPauseNoteId = null;
    } catch (saveError) {
        error.textContent = saveError.message;
    }
}

async function deletePauseNote(id) {
    await getJson(`/api/study-pause-notes/${id}`, { method: 'DELETE' });
    studyPauseNotes = studyPauseNotes.filter(note => note.id !== id);
    renderDashboard(await getJson('/api/dashboard/preview'));
}

function renderUnderstanding(items) {
    const total = items.reduce((sum, item) => sum + item.value, 0);
    let cursor = 0;
    const segments = items.map(item => {
        const start = cursor;
        const size = total === 0 ? 0 : (item.value / total) * 360;
        cursor += size;
        return `${item.color} ${start}deg ${cursor}deg`;
    });

    document.getElementById('understandingDonut').style.background = `conic-gradient(${segments.join(', ')})`;
    document.getElementById('understandingLegend').innerHTML = items.map(item => `
        <div class="legend-item">
            <span><i class="legend-dot" style="background: ${item.color};"></i>${item.label}</span>
            <strong>${item.value}</strong>
        </div>
    `).join('');
}

function renderTopics(topics) {
    document.getElementById('topicTable').innerHTML = topics.map(topic => `
        <div class="topic-row">
            <div class="topic-name">
                <strong>${topic.name}</strong>
                <span class="topic-meta">${topic.concepts} conceitos${topic.focused ? ' · tema em foco' : ''}</span>
            </div>
            <div class="topic-primary-progress">
                <div class="d-flex justify-content-between gap-2">
                    <span class="topic-progress-label">Maturidade</span>
                    <strong>${topic.progressPercent}%</strong>
                </div>
                <div class="progress">
                    <div class="progress-fill" style="width: ${topic.progressPercent}%;"></div>
                </div>
                <span class="topic-meta">${topic.matureConcepts} de ${topic.concepts} em nível intermediário ou forte</span>
            </div>
            <div class="topic-details">
                ${renderTopicDetail('Iniciado', topic.initiatedConcepts, topic.initiatedPercent)}
                ${renderTopicDetail('Forte', topic.strongConcepts, topic.strongPercent)}
                ${renderTopicDetail('Com checkpoint', topic.checkpointCoveredConcepts, topic.checkpointCoveragePercent)}
                <span class="topic-meta">${topic.lowUnderstanding} em nível baixo · ${checkpointRecency(topic.daysSinceCheckpoint)}</span>
                <span class="topic-meta">${topic.remainingToIntermediate} restantes para intermediário · ${completionEstimate(topic)}</span>
            </div>
        </div>
    `).join('');
}

function renderTopicProgressView() {
    const view = document.getElementById('topicProgressView').value;
    const isMacro = view === 'macro';
    document.getElementById('topicProgressDescription').textContent = isMacro
        ? 'temas; inclui conceitos diretos e de todos os descendentes'
        : 'subtemas; mostra conceitos ligados diretamente a cada item';
    topicProgressState = {
        items: topicProgressViews[view] || [],
        page: 1,
        direction: topicProgressState.direction
    };
    renderTopicProgressPage();
}

function renderTopicProgressPage() {
    const sortBy = document.getElementById('topicProgressSort').value;
    const direction = topicProgressState.direction === 'asc' ? 1 : -1;
    const sorted = [...topicProgressState.items].sort((left, right) => {
        const leftValue = topicSortValue(left, sortBy);
        const rightValue = topicSortValue(right, sortBy);
        const comparison = leftValue === rightValue
            ? left.name.localeCompare(right.name, 'pt-BR')
            : leftValue - rightValue;
        return comparison * direction;
    });
    const totalPages = Math.max(1, Math.ceil(sorted.length / TOPIC_PROGRESS_PAGE_SIZE));
    topicProgressState.page = Math.min(Math.max(topicProgressState.page, 1), totalPages);
    const start = (topicProgressState.page - 1) * TOPIC_PROGRESS_PAGE_SIZE;
    const pageItems = sorted.slice(start, start + TOPIC_PROGRESS_PAGE_SIZE);

    renderTopics(pageItems);
    document.getElementById('topicProgressResultCount').textContent = sorted.length === 0
        ? 'Nenhum tema disponível'
        : `${start + 1}–${start + pageItems.length} de ${sorted.length} temas`;
    document.getElementById('topicProgressPage').textContent = `Página ${topicProgressState.page} de ${totalPages}`;
    document.getElementById('topicProgressPrevious').disabled = topicProgressState.page === 1;
    document.getElementById('topicProgressNext').disabled = topicProgressState.page === totalPages;
}

function topicSortValue(topic, sortBy) {
    if (sortBy === 'daysSinceCheckpoint') {
        return topic.daysSinceCheckpoint < 0 ? Number.MAX_SAFE_INTEGER : topic.daysSinceCheckpoint;
    }
    return topic[sortBy];
}

function renderTopicDetail(label, count, percent) {
    return `
        <span>${label} <strong>${percent}%</strong> <small>(${count})</small></span>
    `;
}

function renderCheckpointProgress(checkpoints) {
    checkpointProgressState = { items: checkpoints || [], page: 1, direction: checkpointProgressState.direction };
    renderCheckpointProgressPage();
}

function renderCheckpointProgressPage() {
    const sortBy = document.getElementById('checkpointProgressSort').value;
    const direction = checkpointProgressState.direction === 'asc' ? 1 : -1;
    const sorted = [...checkpointProgressState.items].sort((left, right) => {
        const leftValue = sortBy === 'lastModifiedAt' ? Date.parse(left.lastModifiedAt || '') || 0 : left[sortBy];
        const rightValue = sortBy === 'lastModifiedAt' ? Date.parse(right.lastModifiedAt || '') || 0 : right[sortBy];
        const comparison = leftValue === rightValue
            ? left.name.localeCompare(right.name, 'pt-BR')
            : leftValue - rightValue;
        return comparison * direction;
    });
    const totalPages = Math.max(1, Math.ceil(sorted.length / CHECKPOINT_PROGRESS_PAGE_SIZE));
    checkpointProgressState.page = Math.min(Math.max(checkpointProgressState.page, 1), totalPages);
    const start = (checkpointProgressState.page - 1) * CHECKPOINT_PROGRESS_PAGE_SIZE;
    const pageItems = sorted.slice(start, start + CHECKPOINT_PROGRESS_PAGE_SIZE);

    document.getElementById('checkpointProgressTable').innerHTML = pageItems.map(checkpoint => `
        <div class="checkpoint-progress-row">
            <div class="topic-name">
                <strong>${checkpoint.name}</strong>
                <span class="topic-meta">${checkpoint.topic} · ${checkpoint.concepts} conceitos</span>
            </div>
            <div class="checkpoint-progress-bars">
                ${renderCheckpointProgressBar('Entendimento', checkpoint.maturityPercent, checkpoint.matureConcepts, checkpoint.concepts, 'em nível intermediário ou forte')}
                ${renderCheckpointProgressBar('Concluídos ou para revisar', checkpoint.readyPercent, checkpoint.readyConcepts, checkpoint.concepts, 'com status concluído ou para revisar')}
            </div>
        </div>
    `).join('');
    document.getElementById('checkpointProgressResultCount').textContent = sorted.length === 0
        ? 'Nenhum checkpoint disponível'
        : `${start + 1}–${start + pageItems.length} de ${sorted.length} checkpoints`;
    document.getElementById('checkpointProgressPage').textContent = `Página ${checkpointProgressState.page} de ${totalPages}`;
    document.getElementById('checkpointProgressPrevious').disabled = checkpointProgressState.page === 1;
    document.getElementById('checkpointProgressNext').disabled = checkpointProgressState.page === totalPages;
}

function renderCheckpointProgressBar(label, percent, count, total, context) {
    return `
        <div class="checkpoint-progress-bar">
            <div class="d-flex justify-content-between gap-2">
                <span class="topic-progress-label">${label}</span>
                <strong>${percent}%</strong>
            </div>
            <div class="progress"><div class="progress-fill" style="width: ${percent}%;"></div></div>
            <span class="topic-meta">${count} de ${total} ${context}</span>
        </div>
    `;
}

function completionEstimate(topic) {
    if (topic.remainingToIntermediate === 0) {
        return 'meta intermediário concluída';
    }
    if (topic.estimatedCompletionDays === null || topic.estimatedCompletionWeeks === null) {
        return 'estimativa: histórico insuficiente';
    }
    const basis = topic.estimatedFromLastModification
        ? ' pelo ritmo inferido por última alteração'
        : topic.estimatedFromGeneralRate ? ' pelo ritmo geral' : ' pelo ritmo do tema';
    return `estimativa: ${topic.estimatedCompletionDays} dias (~${topic.estimatedCompletionWeeks} semanas)${basis}`;
}

function checkpointRecency(daysSinceCheckpoint) {
    if (daysSinceCheckpoint < 0) {
        return 'sem checkpoint encontrado';
    }
    if (daysSinceCheckpoint === 0) {
        return 'checkpoint trabalhado hoje';
    }
    return `${daysSinceCheckpoint} dias desde checkpoint`;
}

function renderCheckpoints(checkpoints) {
    document.getElementById('checkpointList').innerHTML = checkpoints.map(checkpoint => `
        <div class="checkpoint-item">
            <div>
                <strong>${checkpoint.topic}</strong>
                <span>Última atividade em ${checkpoint.workedAt} · ${checkpoint.perceivedLevel} · há ${checkpoint.age}</span>
            </div>
            <div class="checkpoint-score">
                <span>Vendabilidade</span>
                <strong>${checkpoint.sellability}/10</strong>
            </div>
        </div>
    `).join('');
}

async function loadKnowledgeView(pageId) {
    if (knowledgeViews[pageId]) {
        renderKnowledgeView(pageId, knowledgeViews[pageId]);
        return;
    }

    const endpoint = {
        'checkpoints-page': '/api/dashboard/checkpoints',
        'topics-page': '/api/dashboard/topics',
        'concepts-page': '/api/dashboard/concepts'
    }[pageId];
    try {
        const view = await getJson(endpoint);
        knowledgeViews[pageId] = view;
        renderKnowledgeView(pageId, view);
    } catch (error) {
        const note = document.getElementById({
            'checkpoints-page': 'checkpointsNote',
            'topics-page': 'topicsNote',
            'concepts-page': 'conceptsNote'
        }[pageId]);
        note.textContent = `Erro ao carregar dados: ${error.message}`;
        showSyncToast('Erro ao carregar dados', error.message, 'danger');
    }
}

function renderKnowledgeView(pageId, view) {
    if (pageId === 'checkpoints-page') {
        document.getElementById('checkpointsNote').textContent = view.note;
        renderDetailMetrics('checkpointMetrics', view.metrics);
        renderCheckpointDetails(view.items);
    }
    if (pageId === 'topics-page') {
        document.getElementById('topicsNote').textContent = view.note;
        renderDetailMetrics('topicMetrics', view.metrics);
        renderTopicDetails(view.items);
    }
    if (pageId === 'concepts-page') {
        document.getElementById('conceptsNote').textContent = view.note;
        renderDetailMetrics('conceptMetrics', view.metrics);
        renderConceptDetails(view.items);
    }
}

function renderDetailMetrics(elementId, metrics) {
    document.getElementById(elementId).innerHTML = metrics.map(metric => `
        <div class="col-6 col-md-3">
            <article class="card detail-metric">
                <div class="card-body">
                    <span>${metric.label}</span>
                    <strong>${metric.value}</strong>
                    <small>${metric.context}</small>
                </div>
            </article>
        </div>
    `).join('');
}

function renderCheckpointDetails(items) {
    const query = normalizeText(document.getElementById('checkpointSearch').value);
    const filter = document.getElementById('checkpointFilter').value;
    const filtered = items.filter(item => {
        const matchesQuery = !query || normalizeText(`${item.name} ${item.topic} ${item.status}`).includes(query);
        const matchesFilter = filter === 'all'
            || (filter === 'gaps' && item.hasGaps)
            || (filter === 'no-application' && !item.hasPracticalApplication);
        return matchesQuery && matchesFilter;
    });
    document.getElementById('checkpointResultCount').textContent = `${filtered.length} de ${items.length} checkpoints`;
    document.getElementById('checkpointDetailList').innerHTML = filtered.map(item => `
        <article class="detail-row checkpoint-detail-row">
            <div class="detail-main">
                <strong>${item.topic}</strong>
                <span>${item.name}</span>
            </div>
            <div class="detail-secondary">Trabalhado em ${item.workedAt} · ${activityAge(item.daysSinceWorked)}</div>
            <div class="detail-tags">
                <span class="insight-badge">${item.perceivedLevel}</span>
                <span class="insight-badge">Vendabilidade ${item.sellability}/10</span>
                <span class="insight-badge">${item.connectedConcepts} conceitos ligados</span>
                ${item.hasGaps ? '<span class="insight-badge insight-badge-warning">Com lacunas</span>' : ''}
                ${item.hasPracticalApplication ? '<span class="insight-badge insight-badge-success">Aplicação prática</span>' : ''}
            </div>
        </article>
    `).join('') || emptyListMessage('Nenhum checkpoint corresponde aos filtros atuais.');
}

function renderTopicDetails(items) {
    const query = normalizeText(document.getElementById('topicSearch').value);
    const filter = document.getElementById('topicFilter').value;
    const filtered = items.filter(item => {
        const matchesQuery = !query || normalizeText(item.name).includes(query);
        const matchesFilter = filter === 'all'
            || (filter === 'low' && item.lowUnderstanding > 0)
            || (filter === 'no-checkpoint' && item.concepts > 0 && item.checkpointCount === 0)
            || (filter === 'subtopic' && normalizeText(item.type) === 'subtema');
        return matchesQuery && matchesFilter;
    });
    document.getElementById('topicResultCount').textContent = `${filtered.length} de ${items.length} temas e subtemas`;
    document.getElementById('topicDetailList').innerHTML = filtered.map(item => `
        <article class="detail-row topic-detail-row">
            <div class="detail-main">
                <strong>${item.name}</strong>
                <span>${item.type}${item.priority === null ? '' : ` · prioridade ${item.priority}`}</span>
            </div>
            <div class="detail-progress">
                <div class="d-flex justify-content-between gap-2">
                    <span>Maturidade</span><strong>${item.maturityPercent}%</strong>
                </div>
                <div class="progress"><div class="progress-fill" style="width: ${item.maturityPercent}%;"></div></div>
                <small>${item.matureConcepts} de ${item.concepts} em nível intermediário ou forte</small>
            </div>
            <div class="detail-tags">
                <span class="insight-badge">${item.concepts} conceitos</span>
                <span class="insight-badge">${item.lowUnderstanding} em nível baixo</span>
                <span class="insight-badge">${item.checkpointCount} checkpoints</span>
                <span class="insight-badge">${item.subtopics} subtemas</span>
                <span class="insight-badge">${checkpointRecency(item.daysSinceCheckpoint)}</span>
            </div>
        </article>
    `).join('') || emptyListMessage('Nenhum tema corresponde aos filtros atuais.');
}

function renderConceptDetails(items) {
    const query = normalizeText(document.getElementById('conceptSearch').value);
    const understandingFilter = document.getElementById('conceptUnderstandingFilter').value;
    const checkpointFilter = document.getElementById('conceptCheckpointFilter').value;
    const filtered = items.filter(item => {
        const searchText = `${item.name} ${item.topics.join(' ')}`;
        const matchesQuery = !query || normalizeText(searchText).includes(query);
        const low = isLowUnderstanding(item.understanding);
        const mature = !low;
        const matchesUnderstanding = understandingFilter === 'all'
            || (understandingFilter === 'low' && low)
            || (understandingFilter === 'mature' && mature);
        const matchesCheckpoint = checkpointFilter === 'all'
            || (checkpointFilter === 'with' && item.hasCheckpoint)
            || (checkpointFilter === 'without' && !item.hasCheckpoint);
        return matchesQuery && matchesUnderstanding && matchesCheckpoint;
    });
    document.getElementById('conceptResultCount').textContent = `${filtered.length} de ${items.length} conceitos`;
    document.getElementById('conceptDetailList').innerHTML = filtered.map(item => `
        <article class="detail-row concept-detail-row">
            <div class="detail-main">
                <strong>${item.name}</strong>
                <span>${item.topics.length ? item.topics.join(' · ') : 'Sem tema associado'}</span>
            </div>
            <div class="detail-tags">
                <span class="insight-badge ${isLowUnderstanding(item.understanding) ? 'insight-badge-warning' : 'insight-badge-success'}">${item.understanding}</span>
                <span class="insight-badge">Veredito ${item.verdict}</span>
                ${item.priority === null ? '' : `<span class="insight-badge">Prioridade ${item.priority}</span>`}
                <span class="insight-badge">${item.hasCheckpoint ? 'Com checkpoint' : 'Sem checkpoint'}</span>
            </div>
            <div class="detail-secondary">Alterado em ${item.lastModifiedAt} · ${activityAge(item.daysSinceActivity)}</div>
        </article>
    `).join('') || emptyListMessage('Nenhum conceito corresponde aos filtros atuais.');
}

function emptyListMessage(message) {
    return `<p class="detail-empty mb-0">${message}</p>`;
}

function normalizeText(value) {
    return (value || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .trim()
        .toLowerCase();
}

function isLowUnderstanding(value) {
    const normalized = normalizeText(value);
    return normalized.includes('desconhecido') || normalized.includes('basico');
}

function activityAge(days) {
    if (days < 0) {
        return 'sem data de atividade';
    }
    if (days === 0) {
        return 'trabalhado hoje';
    }
    return `há ${days} dias`;
}

document.getElementById('syncButton').addEventListener('click', runSync);
document.getElementById('themeToggle').addEventListener('click', toggleTheme);
document.getElementById('growthGranularity').addEventListener('change', renderGrowthTrend);
document.getElementById('checkpointProgressSort').addEventListener('change', () => {
    checkpointProgressState.page = 1;
    renderCheckpointProgressPage();
});
document.querySelectorAll('[data-checkpoint-sort-direction]').forEach(button => button.addEventListener('click', () => {
    checkpointProgressState.direction = button.dataset.checkpointSortDirection;
    checkpointProgressState.page = 1;
    document.querySelectorAll('[data-checkpoint-sort-direction]').forEach(directionButton => {
        const active = directionButton === button;
        directionButton.classList.toggle('active', active);
        directionButton.setAttribute('aria-pressed', String(active));
    });
    renderCheckpointProgressPage();
}));
document.getElementById('checkpointProgressPrevious').addEventListener('click', () => {
    checkpointProgressState.page--;
    renderCheckpointProgressPage();
});
document.getElementById('checkpointProgressNext').addEventListener('click', () => {
    checkpointProgressState.page++;
    renderCheckpointProgressPage();
});
document.getElementById('topicProgressView').addEventListener('change', event => {
    localStorage.setItem('av-topic-progress-view', event.target.value);
    renderTopicProgressView();
});
document.getElementById('topicProgressSort').addEventListener('change', () => {
    topicProgressState.page = 1;
    renderTopicProgressPage();
});
document.querySelectorAll('[data-topic-sort-direction]').forEach(button => button.addEventListener('click', () => {
    topicProgressState.direction = button.dataset.topicSortDirection;
    topicProgressState.page = 1;
    document.querySelectorAll('[data-topic-sort-direction]').forEach(directionButton => {
        const active = directionButton === button;
        directionButton.classList.toggle('active', active);
        directionButton.setAttribute('aria-pressed', String(active));
    });
    renderTopicProgressPage();
}));
document.getElementById('topicProgressPrevious').addEventListener('click', () => {
    topicProgressState.page--;
    renderTopicProgressPage();
});
document.getElementById('topicProgressNext').addEventListener('click', () => {
    topicProgressState.page++;
    renderTopicProgressPage();
});
document.getElementById('activityChartPrevious').addEventListener('click', () => changeActivityChart('previous'));
document.getElementById('activityChartNext').addEventListener('click', () => changeActivityChart('next'));
document.getElementById('addPauseNoteButton').addEventListener('click', openPauseNoteDialog);
document.getElementById('pauseNoteListToggle').addEventListener('click', togglePauseNoteList);
document.getElementById('pauseNoteForm').addEventListener('submit', savePauseNote);
document.getElementById('closePauseNoteDialog').addEventListener('click', () => document.getElementById('pauseNoteDialog').close());
document.getElementById('cancelPauseNote').addEventListener('click', () => document.getElementById('pauseNoteDialog').close());
document.querySelectorAll('[data-page-link]').forEach(link => {
    link.addEventListener('click', event => {
        event.preventDefault();
        const pageId = event.currentTarget.dataset.pageLink;
        history.replaceState(null, '', `#${pageId}`);
        showPage(pageId);
    });
});

[
    ['checkpointSearch', 'input', () => renderCheckpointDetails(knowledgeViews['checkpoints-page'].items)],
    ['checkpointFilter', 'change', () => renderCheckpointDetails(knowledgeViews['checkpoints-page'].items)],
    ['topicSearch', 'input', () => renderTopicDetails(knowledgeViews['topics-page'].items)],
    ['topicFilter', 'change', () => renderTopicDetails(knowledgeViews['topics-page'].items)],
    ['conceptSearch', 'input', () => renderConceptDetails(knowledgeViews['concepts-page'].items)],
    ['conceptUnderstandingFilter', 'change', () => renderConceptDetails(knowledgeViews['concepts-page'].items)],
    ['conceptCheckpointFilter', 'change', () => renderConceptDetails(knowledgeViews['concepts-page'].items)]
].forEach(([elementId, eventName, handler]) => {
    document.getElementById(elementId).addEventListener(eventName, () => {
        const pageId = elementId.startsWith('checkpoint')
            ? 'checkpoints-page'
            : elementId.startsWith('topic')
                ? 'topics-page'
                : 'concepts-page';
        if (knowledgeViews[pageId]) {
            handler();
        }
    });
});

const initialHash = window.location.hash.replace('#', '');
applyTheme(document.documentElement.dataset.theme === 'light' ? 'light' : 'dark');
showPage(PAGE_IDS.includes(initialHash) ? initialHash : 'dashboard');
window.addEventListener('hashchange', () => {
    const pageId = window.location.hash.replace('#', '');
    showPage(PAGE_IDS.includes(pageId) ? pageId : 'dashboard');
});
loadStatus().catch(error => {
    document.getElementById('healthStatus').textContent = 'Erro';
    document.getElementById('syncMessage').textContent = `Erro ao carregar status: ${error.message}`;
    showSyncToast('Erro ao carregar status', error.message, 'danger');
});

window.setInterval(refreshDashboardForNewDay, 60_000);
document.addEventListener('visibilitychange', () => {
    if (!document.hidden) refreshDashboardForNewDay();
});
