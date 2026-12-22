/* === INICIO BLOQUE 1: INICIALIZACIÓN, ESTADO Y ALMACENAMIENTO (app.js) === */

(function (global) {
  'use strict';

  /* ------------------------------------------------------------------------
   * 1.1 DEPENDENCIAS Y CONSTANTES BASE
   * --------------------------------------------------------------------- */
  const Services = global.BeBetterServices;
  const Charts = global.BeBetterCharts;

  if (!Services || !Services.Utils || !Services.Validation || !Services.DemoData || !Services.StorageAdapter) {
    console.error('[BE BETTER] Error crítico: services.js no se cargó correctamente antes de app.js.');
    return;
  }

  const {
    Utils,
    Validation,
    DemoData,
    StorageAdapter
  } = Services;

  const VALID_VIEWS = new Set(['inicio', 'agenda', 'entrenamiento', 'nutricion', 'habitos', 'progreso', 'perfil', 'ai']);

  // Orden de visualización español (Lun -> Dom) mapeado a getDay() de JavaScript (0 = Dom ... 6 = Sáb)
  const DAY_ORDER_ES = [
    { dow: 1, short: 'Lun', long: 'Lunes' },
    { dow: 2, short: 'Mar', long: 'Martes' },
    { dow: 3, short: 'Mié', long: 'Miércoles' },
    { dow: 4, short: 'Jue', long: 'Jueves' },
    { dow: 5, short: 'Vie', long: 'Viernes' },
    { dow: 6, short: 'Sáb', long: 'Sábado' },
    { dow: 0, short: 'Dom', long: 'Domingo' }
  ];

  /* ------------------------------------------------------------------------
   * 1.2 ESTADO GLOBAL EN MEMORIA Y ESTADO EFÍMERO DE INTERFAZ
   * --------------------------------------------------------------------- */
  const todayKey = Utils.toLocalDateKey(new Date());

  let state = DemoData.createEmptyState();

  const storageStatus = {
    available: StorageAdapter.isAvailable(),
    persisted: false,
    isFirstRun: true,
    needsOnboarding: true,
    warning: '',
    lastError: '',
    loadFailed: false
  };

  const ui = {
    currentView: 'inicio',
    workoutTab: 'rutinas',
    workoutStatsMetric: 'sessions',
    nutritionDate: todayKey,
    habitsDate: todayKey,
    progressRangeDays: 7,
    selectedExercise: '',
    loadChartMetric: 'maxWeight',
    isAiLoading: false,
    sessionIntervalId: null,
    restTimer: {
      durationSec: 90,
      remainingSec: 90,
      running: false,
      intervalId: null,
      visible: false,
      finished: false
    },
    onboarding: {
      step: 'welcome', // 'welcome' | 'profile' | 'goals' | 'rest'
      draft: null
    }
  };

  /* ------------------------------------------------------------------------
   * 1.3 PUENTES SEGUROS HACIA OTROS BLOQUES (SIN DUPLICAR LÓGICA)
   * --------------------------------------------------------------------- */
  function notifyUser(message, type = 'info') {
    if (typeof showToast === 'function') {
      showToast(message, type);
      return;
    }
    if (type === 'error') console.error('[BE BETTER]', message);
    else if (type === 'warning') console.warn('[BE BETTER]', message);
    else console.info('[BE BETTER]', message);
  }

  function refreshAppUI() {
    syncDemoBanner();
    if (typeof renderAll === 'function') {
      renderAll();
      return;
    }
    if (typeof syncActiveSessionBar === 'function') syncActiveSessionBar();
    if (typeof syncAIStatusBadge === 'function') syncAIStatusBadge();
    if (typeof renderDashboard === 'function' && ui.currentView === 'inicio') renderDashboard();
    if (typeof renderWorkoutView === 'function' && ui.currentView === 'entrenamiento') renderWorkoutView();
    if (typeof renderNutritionView === 'function' && ui.currentView === 'nutricion') renderNutritionView();
    if (typeof renderHabitsView === 'function' && ui.currentView === 'habitos') renderHabitsView();
    if (typeof renderProgressView === 'function' && ui.currentView === 'progreso') renderProgressView();
    if (typeof renderAIView === 'function' && ui.currentView === 'ai') renderAIView();
  }

  function resolveInitialView() {
    const rawHash = String(global.location.hash || '').replace(/^#/, '').trim().toLowerCase();
    return VALID_VIEWS.has(rawHash) ? rawHash : 'inicio';
  }

  /* ------------------------------------------------------------------------
   * 1.4 CARGA DE ESTADO Y PERSISTENCIA EN LOCALSTORAGE
   * --------------------------------------------------------------------- */
  function loadAppState() {
    const result = StorageAdapter.load();
    state = result.state || DemoData.createEmptyState();

    storageStatus.available = StorageAdapter.isAvailable();
    storageStatus.persisted = Boolean(result.persisted);
    storageStatus.isFirstRun = Boolean(result.isFirstRun);
    storageStatus.needsOnboarding = Boolean(result.needsOnboarding);
    storageStatus.warning = result.warning || '';
    storageStatus.loadFailed = Boolean(!result.persisted && result.warning && storageStatus.available);
    storageStatus.lastError = '';

    // Sincronizar descanso por defecto del cronómetro con el perfil cargado
    const configuredRest = Number(state.profile && state.profile.defaultRestTimerSec);
    if (Number.isFinite(configuredRest) && configuredRest >= 10 && configuredRest <= 900) {
      ui.restTimer.durationSec = configuredRest;
      ui.restTimer.remainingSec = configuredRest;
    }

    return result;
  }

  function saveState(options = {}) {
    const { silent = false } = options;
    const result = StorageAdapter.save(state);

    if (result.ok) {
      storageStatus.persisted = true;
      storageStatus.lastError = '';
      storageStatus.loadFailed = false;
      return result;
    }

    storageStatus.persisted = false;
    storageStatus.lastError = result.error || 'No se pudo guardar en LocalStorage.';
    if (!silent) {
      notifyUser(storageStatus.lastError, 'error');
    }
    return result;
  }

  function replaceStateFromBackup(nextState) {
    const previousState = Utils.deepClone(state);
    const result = StorageAdapter.replaceWithBackup(nextState, previousState);

    if (!result.ok) {
      storageStatus.lastError = result.error || 'No se pudo importar la copia de seguridad.';
      notifyUser(storageStatus.lastError, 'error');
      return result;
    }

    state = result.state;
    storageStatus.persisted = true;
    storageStatus.isFirstRun = false;
    storageStatus.needsOnboarding = false;
    storageStatus.warning = '';
    storageStatus.loadFailed = false;
    storageStatus.lastError = '';

    // Reiniciar selecciones transitorias que podrían apuntar a datos anteriores
    ui.selectedExercise = '';
    ui.isAiLoading = false;

    const configuredRest = Number(state.profile && state.profile.defaultRestTimerSec);
    if (Number.isFinite(configuredRest) && configuredRest >= 10 && configuredRest <= 900 && !ui.restTimer.running) {
      ui.restTimer.durationSec = configuredRest;
      ui.restTimer.remainingSec = configuredRest;
    }

    closeOnboarding();
    refreshAppUI();
    notifyUser('Copia de seguridad importada y guardada correctamente.', 'success');
    return result;
  }

  function exportCurrentState() {
    try {
      StorageAdapter.exportJson(state);
      notifyUser('Copia de seguridad JSON exportada.', 'success');
      return { ok: true };
    } catch (err) {
      const msg = `No se pudo exportar la copia JSON (${err.message}).`;
      notifyUser(msg, 'error');
      return { ok: false, error: msg };
    }
  }

  /* ------------------------------------------------------------------------
   * 1.5 BANNER DEMO Y OPERACIONES SEGURAS DE DATOS DE DEMOSTRACIÓN
   * --------------------------------------------------------------------- */
  function syncDemoBanner() {
    const banner = document.getElementById('demo-banner');
    if (!banner) return;
    const shouldShow = Boolean(state.meta && state.meta.hasDemoData && !state.meta.demoBannerDismissed);
    banner.classList.toggle('hidden', !shouldShow);
  }

  function dismissDemoBanner() {
    state.meta.demoBannerDismissed = true;
    const res = saveState();
    syncDemoBanner();
    return res;
  }

  function applyDemoData(options = {}) {
    const { closeWizard = false } = options;
    const previousState = Utils.deepClone(state);
    state = DemoData.mergeDemoData(state);

    const res = saveState();
    if (!res.ok) {
      state = previousState;
      syncDemoBanner();
      return res;
    }

    storageStatus.isFirstRun = false;
    storageStatus.needsOnboarding = false;
    storageStatus.warning = '';

    if (closeWizard) {
      closeOnboarding();
    }
    refreshAppUI();
    notifyUser('Datos de demostración cargados (identificados con la etiqueta DEMO). Puedes eliminarlos cuando quieras.', 'info');
    return res;
  }

  function removeDemoDataOnly() {
    const previousState = Utils.deepClone(state);
    state = DemoData.stripDemoData(state);

    const res = saveState();
    if (!res.ok) {
      state = previousState;
      syncDemoBanner();
      return res;
    }

    ui.selectedExercise = '';
    refreshAppUI();
    notifyUser('Datos de demostración eliminados. Tus registros y datos personales reales se han conservado.', 'success');
    return res;
  }

  function resetAppToEmpty(options = {}) {
    const { reopenOnboarding = true } = options;
    const previousState = Utils.deepClone(state);
    state = DemoData.createEmptyState();

    const res = saveState();
    if (!res.ok) {
      state = previousState;
      syncDemoBanner();
      return res;
    }

    storageStatus.isFirstRun = true;
    storageStatus.needsOnboarding = true;
    storageStatus.warning = '';
    ui.selectedExercise = '';
    ui.isAiLoading = false;
    ui.nutritionDate = Utils.toLocalDateKey(new Date());
    ui.habitsDate = Utils.toLocalDateKey(new Date());
    ui.workoutTab = 'rutinas';
    ui.progressRangeDays = 7;

    refreshAppUI();
    if (reopenOnboarding) {
      openOnboarding();
    }
    notifyUser('Todos los datos locales se han reiniciado.', 'info');
    return res;
  }

  /* ------------------------------------------------------------------------
   * 1.6 ASISTENTE INICIAL (PRIMERA APERTURA: DESDE CERO O DEMO OPTATIVA)
   * --------------------------------------------------------------------- */
  function createOnboardingDraft() {
    const current = state.profile || {};
    return {
      name: current.isDemoProfile ? '' : (current.name || ''),
      goalSummary: current.isDemoProfile ? '' : (current.goalSummary || ''),
      currentWeight: current.isDemoProfile || current.currentWeight === null ? '' : String(current.currentWeight),
      targetWeight: current.isDemoProfile || current.targetWeight === null ? '' : String(current.targetWeight),
      dailyCaloriesTarget: current.isDemoProfile || current.dailyCaloriesTarget === null ? '' : String(current.dailyCaloriesTarget),
      proteinTarget: current.isDemoProfile || current.proteinTarget === null ? '' : String(current.proteinTarget),
      carbsTarget: current.isDemoProfile || current.carbsTarget === null ? '' : String(current.carbsTarget),
      fatTarget: current.isDemoProfile || current.fatTarget === null ? '' : String(current.fatTarget),
      waterTargetMl: current.isDemoProfile || current.waterTargetMl === null ? '' : String(current.waterTargetMl),
      creatineTargetG: current.isDemoProfile || current.creatineTargetG === null ? '' : String(current.creatineTargetG),
      restDaysOfWeek: current.isDemoProfile || !Array.isArray(current.restDaysOfWeek)
        ? []
        : [...current.restDaysOfWeek]
    };
  }

  function openOnboarding() {
    const backdrop = document.getElementById('onboarding-backdrop');
    if (!backdrop) return;
    ui.onboarding.step = 'welcome';
    ui.onboarding.draft = createOnboardingDraft();
    backdrop.classList.remove('hidden');
    document.body.style.overflow = 'hidden';
    renderOnboardingStep();
  }

  function closeOnboarding() {
    const backdrop = document.getElementById('onboarding-backdrop');
    if (!backdrop) return;
    backdrop.classList.add('hidden');
    document.body.style.overflow = '';
  }

  function renderOnboardingProgressDots(activeIndex) {
    return (
      `<div class="onboarding-steps-indicator" aria-label="Paso ${activeIndex + 1} de 3">` +
      `<span class="onboarding-step-dot${activeIndex === 0 ? ' active' : ''}"></span>` +
      `<span class="onboarding-step-dot${activeIndex === 1 ? ' active' : ''}"></span>` +
      `<span class="onboarding-step-dot${activeIndex === 2 ? ' active' : ''}"></span>` +
      `</div>`
    );
  }

  function showOnboardingFieldErrors(formEl, fieldErrors) {
    if (!formEl) return;
    formEl.querySelectorAll('.form-error').forEach((el) => el.remove());
    formEl.querySelectorAll('.input-invalid').forEach((el) => el.classList.remove('input-invalid'));

    Object.entries(fieldErrors).forEach(([fieldName, message]) => {
      if (!message) return;
      const input = formEl.querySelector(`[name="${fieldName}"]`);
      if (!input) return;
      input.classList.add('input-invalid');
      const err = document.createElement('span');
      err.className = 'form-error';
      err.textContent = message;
      input.insertAdjacentElement('afterend', err);
    });
  }

  function renderOnboardingStep() {
    const body = document.getElementById('onboarding-body');
    if (!body) return;

    if (ui.onboarding.step === 'welcome') {
      renderOnboardingWelcome(body);
    } else if (ui.onboarding.step === 'profile') {
      renderOnboardingProfileStep(body);
    } else if (ui.onboarding.step === 'goals') {
      renderOnboardingGoalsStep(body);
    } else if (ui.onboarding.step === 'rest') {
      renderOnboardingRestDaysStep(body);
    }

    const focusTarget = body.querySelector('input, button');
    if (focusTarget && ui.onboarding.step !== 'welcome') {
      focusTarget.focus({ preventScroll: true });
    }
  }

  function renderOnboardingWelcome(container) {
    const warningHtml = storageStatus.warning
      ? `<div class="estimate-note mb-md"><strong>Aviso de almacenamiento:</strong> ${Utils.escapeHtml(storageStatus.warning)}</div>`
      : '';

    container.innerHTML =
      `<div class="onboarding-hero">` +
      `<img src="./icon.svg" alt="BE BETTER" class="brand-logo" width="54" height="54">` +
      `<span class="onboarding-badge">BLACK &amp; BLUE EDITION</span>` +
      `<h2 class="onboarding-title" id="onboarding-heading">Bienvenido a BE BETTER</h2>` +
      `<p class="onboarding-subtitle">No se ha cargado ningún perfil ficticio ni objetivos predeterminados. Elige cómo quieres empezar.</p>` +
      `</div>` +
      warningHtml +
      `<div class="onboarding-options">` +
      `<button type="button" class="onboarding-option-card" id="btn-onb-start-empty">` +
      `<div class="onboarding-option-icon">+</div>` +
      `<div class="stack-xs">` +
      `<strong class="text-primary">Empezar desde cero</strong>` +
      `<span class="text-xs text-secondary">Configura opcionalmente tu nombre, metas y días de descanso en 3 pasos rápidos. Todo quedará vacío hasta que tú lo definas.</span>` +
      `</div>` +
      `</button>` +
      `<button type="button" class="onboarding-option-card" id="btn-onb-load-demo">` +
      `<div class="onboarding-option-icon">D</div>` +
      `<div class="stack-xs">` +
      `<strong class="text-primary">Cargar datos de demostración</strong>` +
      `<span class="text-xs text-secondary">Explora rutinas, comidas, hábitos y gráficos de ejemplo marcados con la etiqueta DEMO. Podrás borrarlos sin afectar a tus registros reales.</span>` +
      `</div>` +
      `</button>` +
      `</div>` +
      `<p class="form-hint text-center mt-md">Todos tus datos se guardan en el almacenamiento local de tu navegador (LocalStorage). La app funciona sin conexión y sin conexión activa con OpenAI ni Supabase en esta v1.</p>`;

    const startEmptyBtn = container.querySelector('#btn-onb-start-empty');
    const loadDemoBtn = container.querySelector('#btn-onb-load-demo');

    if (startEmptyBtn) {
      startEmptyBtn.addEventListener('click', () => {
        ui.onboarding.draft = createOnboardingDraft();
        ui.onboarding.step = 'profile';
        renderOnboardingStep();
      });
    }

    if (loadDemoBtn) {
      loadDemoBtn.addEventListener('click', () => {
        finishOnboardingDemo();
      });
    }
  }

  function renderOnboardingProfileStep(container) {
    const d = ui.onboarding.draft;
    container.innerHTML =
      renderOnboardingProgressDots(0) +
      `<div class="stack-xs mb-md">` +
      `<h2 class="onboarding-title text-center" id="onboarding-heading">Tu perfil inicial</h2>` +
      `<p class="text-sm text-secondary text-center">Todos los campos son opcionales. Podrás editarlos más adelante en <strong>Perfil y datos</strong>.</p>` +
      `</div>` +
      `<form class="form" id="onb-profile-form" novalidate>` +
      `<div class="form-group">` +
      `<label class="form-label" for="onb-name">Nombre o alias</label>` +
      `<input class="form-control" id="onb-name" name="name" type="text" maxlength="60" placeholder="Opcional" value="${Utils.escapeHtml(d.name)}">` +
      `</div>` +
      `<div class="form-group">` +
      `<label class="form-label" for="onb-goal">Objetivo principal</label>` +
      `<input class="form-control" id="onb-goal" name="goalSummary" type="text" maxlength="160" placeholder="Ej.: ganar fuerza, constancia diaria (opcional)" value="${Utils.escapeHtml(d.goalSummary)}">` +
      `</div>` +
      `<div class="form-row-2">` +
      `<div class="form-group">` +
      `<label class="form-label" for="onb-weight">Peso actual (kg)</label>` +
      `<input class="form-control" id="onb-weight" name="currentWeight" type="number" step="0.1" min="20" max="500" inputmode="decimal" placeholder="Sin configurar" value="${Utils.escapeHtml(d.currentWeight)}">` +
      `</div>` +
      `<div class="form-group">` +
      `<label class="form-label" for="onb-target-weight">Peso objetivo (kg)</label>` +
      `<input class="form-control" id="onb-target-weight" name="targetWeight" type="number" step="0.1" min="20" max="500" inputmode="decimal" placeholder="Sin configurar" value="${Utils.escapeHtml(d.targetWeight)}">` +
      `</div>` +
      `</div>` +
      `<div class="onboarding-footer">` +
      `<button type="button" class="btn btn-ghost btn-sm" id="btn-onb-back-welcome">← Atrás</button>` +
      `<button type="submit" class="btn btn-primary">Siguiente →</button>` +
      `</div>` +
      `</form>`;

    const form = container.querySelector('#onb-profile-form');
    const backBtn = container.querySelector('#btn-onb-back-welcome');

    if (backBtn) {
      backBtn.addEventListener('click', () => {
        ui.onboarding.step = 'welcome';
        renderOnboardingStep();
      });
    }

    if (form) {
      form.addEventListener('submit', (event) => {
        event.preventDefault();
        const fd = new FormData(form);
        const errors = {};

        const nameRes = Validation.text(fd.get('name'), { label: 'El nombre', required: false, minLen: 1, maxLen: 60 });
        if (!nameRes.ok) errors.name = nameRes.error;

        const goalRes = Validation.text(fd.get('goalSummary'), { label: 'El objetivo', required: false, minLen: 1, maxLen: 160 });
        if (!goalRes.ok) errors.goalSummary = goalRes.error;

        const weightRes = Validation.number(fd.get('currentWeight'), { label: 'El peso actual', required: false, min: 20, max: 500, emptyAsNull: true });
        if (!weightRes.ok) errors.currentWeight = weightRes.error;

        const targetRes = Validation.number(fd.get('targetWeight'), { label: 'El peso objetivo', required: false, min: 20, max: 500, emptyAsNull: true });
        if (!targetRes.ok) errors.targetWeight = targetRes.error;

        if (Object.keys(errors).length > 0) {
          showOnboardingFieldErrors(form, errors);
          return;
        }

        d.name = nameRes.value;
        d.goalSummary = goalRes.value;
        d.currentWeight = weightRes.value === null ? '' : String(weightRes.value);
        d.targetWeight = targetRes.value === null ? '' : String(targetRes.value);

        ui.onboarding.step = 'goals';
        renderOnboardingStep();
      });
    }
  }

  function renderOnboardingGoalsStep(container) {
    const d = ui.onboarding.draft;
    container.innerHTML =
      renderOnboardingProgressDots(1) +
      `<div class="stack-xs mb-md">` +
      `<h2 class="onboarding-title text-center" id="onboarding-heading">Objetivos diarios</h2>` +
      `<p class="text-sm text-secondary text-center">Sin valores fijos ni recomendaciones automáticas. Deja en blanco lo que prefieras configurar más tarde.</p>` +
      `</div>` +
      `<form class="form" id="onb-goals-form" novalidate>` +
      `<div class="onboarding-form-grid">` +
      `<div class="form-group">` +
      `<label class="form-label" for="onb-kcal">Calorías diarias (kcal)</label>` +
      `<input class="form-control" id="onb-kcal" name="dailyCaloriesTarget" type="number" step="10" min="1" max="15000" inputmode="numeric" placeholder="Sin configurar" value="${Utils.escapeHtml(d.dailyCaloriesTarget)}">` +
      `</div>` +
      `<div class="form-group">` +
      `<label class="form-label" for="onb-water">Agua diaria (ml)</label>` +
      `<input class="form-control" id="onb-water" name="waterTargetMl" type="number" step="50" min="1" max="20000" inputmode="numeric" placeholder="Sin configurar" value="${Utils.escapeHtml(d.waterTargetMl)}">` +
      `</div>` +
      `<div class="form-group">` +
      `<label class="form-label" for="onb-protein">Proteína (g)</label>` +
      `<input class="form-control" id="onb-protein" name="proteinTarget" type="number" step="1" min="0" max="2000" inputmode="numeric" placeholder="Sin configurar" value="${Utils.escapeHtml(d.proteinTarget)}">` +
      `</div>` +
      `<div class="form-group">` +
      `<label class="form-label" for="onb-carbs">Carbohidratos (g)</label>` +
      `<input class="form-control" id="onb-carbs" name="carbsTarget" type="number" step="1" min="0" max="2500" inputmode="numeric" placeholder="Sin configurar" value="${Utils.escapeHtml(d.carbsTarget)}">` +
      `</div>` +
      `<div class="form-group">` +
      `<label class="form-label" for="onb-fat">Grasas (g)</label>` +
      `<input class="form-control" id="onb-fat" name="fatTarget" type="number" step="1" min="0" max="1000" inputmode="numeric" placeholder="Sin configurar" value="${Utils.escapeHtml(d.fatTarget)}">` +
      `</div>` +
      `<div class="form-group">` +
      `<label class="form-label" for="onb-creatine">Creatina (g)</label>` +
      `<input class="form-control" id="onb-creatine" name="creatineTargetG" type="number" step="0.5" min="0" max="100" inputmode="decimal" placeholder="Sin configurar" value="${Utils.escapeHtml(d.creatineTargetG)}">` +
      `</div>` +
      `</div>` +
      `<div class="onboarding-footer">` +
      `<button type="button" class="btn btn-ghost btn-sm" id="btn-onb-back-profile">← Atrás</button>` +
      `<button type="submit" class="btn btn-primary">Siguiente →</button>` +
      `</div>` +
      `</form>`;

    const form = container.querySelector('#onb-goals-form');
    const backBtn = container.querySelector('#btn-onb-back-profile');

    if (backBtn) {
      backBtn.addEventListener('click', () => {
        ui.onboarding.step = 'profile';
        renderOnboardingStep();
      });
    }

    if (form) {
      form.addEventListener('submit', (event) => {
        event.preventDefault();
        const fd = new FormData(form);
        const errors = {};

        const kcalRes = Validation.number(fd.get('dailyCaloriesTarget'), { label: 'Las calorías', required: false, min: 1, max: 15000, allowFloat: false, emptyAsNull: true });
        if (!kcalRes.ok) errors.dailyCaloriesTarget = kcalRes.error;

        const waterRes = Validation.number(fd.get('waterTargetMl'), { label: 'El objetivo de agua', required: false, min: 1, max: 20000, allowFloat: false, emptyAsNull: true });
        if (!waterRes.ok) errors.waterTargetMl = waterRes.error;

        const protRes = Validation.number(fd.get('proteinTarget'), { label: 'La proteína', required: false, min: 0, max: 2000, allowFloat: false, emptyAsNull: true });
        if (!protRes.ok) errors.proteinTarget = protRes.error;

        const carbsRes = Validation.number(fd.get('carbsTarget'), { label: 'Los carbohidratos', required: false, min: 0, max: 2500, allowFloat: false, emptyAsNull: true });
        if (!carbsRes.ok) errors.carbsTarget = carbsRes.error;

        const fatRes = Validation.number(fd.get('fatTarget'), { label: 'Las grasas', required: false, min: 0, max: 1000, allowFloat: false, emptyAsNull: true });
        if (!fatRes.ok) errors.fatTarget = fatRes.error;

        const creatRes = Validation.number(fd.get('creatineTargetG'), { label: 'La creatina', required: false, min: 0, max: 100, allowFloat: true, emptyAsNull: true });
        if (!creatRes.ok) errors.creatineTargetG = creatRes.error;

        if (Object.keys(errors).length > 0) {
          showOnboardingFieldErrors(form, errors);
          return;
        }

        d.dailyCaloriesTarget = kcalRes.value === null ? '' : String(kcalRes.value);
        d.waterTargetMl = waterRes.value === null ? '' : String(waterRes.value);
        d.proteinTarget = protRes.value === null ? '' : String(protRes.value);
        d.carbsTarget = carbsRes.value === null ? '' : String(carbsRes.value);
        d.fatTarget = fatRes.value === null ? '' : String(fatRes.value);
        d.creatineTargetG = creatRes.value === null ? '' : String(creatRes.value);

        ui.onboarding.step = 'rest';
        renderOnboardingStep();
      });
    }
  }

  function renderOnboardingRestDaysStep(container) {
    const d = ui.onboarding.draft;
    const selected = new Set(Array.isArray(d.restDaysOfWeek) ? d.restDaysOfWeek : []);

    const daysHtml = DAY_ORDER_ES.map((day) => {
      const isActive = selected.has(day.dow);
      return `<button type="button" class="day-toggle${isActive ? ' active' : ''}" data-onb-dow="${day.dow}" aria-pressed="${isActive ? 'true' : 'false'}" title="${day.long}">${day.short}</button>`;
    }).join('');

    container.innerHTML =
      renderOnboardingProgressDots(2) +
      `<div class="stack-xs mb-md">` +
      `<h2 class="onboarding-title text-center" id="onboarding-heading">Días de descanso</h2>` +
      `<p class="text-sm text-secondary text-center">No hay días obligatorios. Selecciona los días en los que descansar no penalizará tus hábitos de entrenamiento (opcional).</p>` +
      `</div>` +
      `<div class="form-group mb-md">` +
      `<div class="day-selector" id="onb-rest-selector">${daysHtml}</div>` +
      `<span class="form-hint text-center">Podrás cambiar esta selección o añadir días puntuales en cualquier momento desde la sección Hábitos.</span>` +
      `</div>` +
      `<div class="onboarding-footer">` +
      `<button type="button" class="btn btn-ghost btn-sm" id="btn-onb-back-goals">← Atrás</button>` +
      `<div class="row-wrap">` +
      `<button type="button" class="btn btn-secondary btn-sm" id="btn-onb-skip-finish">Empezar sin días fijos</button>` +
      `<button type="button" class="btn btn-primary" id="btn-onb-finish">Finalizar y empezar</button>` +
      `</div>` +
      `</div>`;

    container.querySelectorAll('[data-onb-dow]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const dow = parseInt(btn.getAttribute('data-onb-dow'), 10);
        if (selected.has(dow)) selected.delete(dow);
        else selected.add(dow);
        const active = selected.has(dow);
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
        d.restDaysOfWeek = Array.from(selected).sort((a, b) => a - b);
      });
    });

    const backBtn = container.querySelector('#btn-onb-back-goals');
    const skipBtn = container.querySelector('#btn-onb-skip-finish');
    const finishBtn = container.querySelector('#btn-onb-finish');

    if (backBtn) {
      backBtn.addEventListener('click', () => {
        ui.onboarding.step = 'goals';
        renderOnboardingStep();
      });
    }

    if (skipBtn) {
      skipBtn.addEventListener('click', () => {
        d.restDaysOfWeek = [];
        finishOnboardingEmpty();
      });
    }

    if (finishBtn) {
      finishBtn.addEventListener('click', () => {
        finishOnboardingEmpty();
      });
    }
  }

  function parseDraftOptionalNumber(raw) {
    const clean = String(raw ?? '').trim().replace(',', '.');
    if (!clean) return null;
    const num = Number(clean);
    return Number.isFinite(num) ? num : null;
  }

  function finishOnboardingEmpty() {
    const d = ui.onboarding.draft || createOnboardingDraft();
    const previousState = Utils.deepClone(state);
    const today = Utils.toLocalDateKey(new Date());

    const currentWeight = parseDraftOptionalNumber(d.currentWeight);
    const targetWeight = parseDraftOptionalNumber(d.targetWeight);

    state.profile = {
      ...state.profile,
      name: String(d.name || '').trim(),
      isDemoProfile: false,
      goalSummary: String(d.goalSummary || '').trim(),
      currentWeight,
      targetWeight,
      startWeight: currentWeight !== null ? currentWeight : state.profile.startWeight,
      dailyCaloriesTarget: parseDraftOptionalNumber(d.dailyCaloriesTarget),
      proteinTarget: parseDraftOptionalNumber(d.proteinTarget),
      carbsTarget: parseDraftOptionalNumber(d.carbsTarget),
      fatTarget: parseDraftOptionalNumber(d.fatTarget),
      waterTargetMl: parseDraftOptionalNumber(d.waterTargetMl),
      creatineTargetG: parseDraftOptionalNumber(d.creatineTargetG),
      restDaysOfWeek: Array.from(new Set(d.restDaysOfWeek || [])).filter((n) => Number.isInteger(n) && n >= 0 && n <= 6).sort((a, b) => a - b)
    };

    // Si el usuario indicó un peso inicial real, registrar su punto base en el historial
    if (currentWeight !== null) {
      const hasTodayRealWeight = state.weightLogs.some((w) => w && !w.isDemo && w.date === today);
      if (!hasTodayRealWeight) {
        state.weightLogs.push({
          id: Utils.uid('wt'),
          date: today,
          weightKg: currentWeight,
          notes: 'Peso inicial configurado en el asistente',
          isDemo: false
        });
      }
    }

    state.meta.onboardingCompleted = true;
    state.meta.demoBannerDismissed = !state.meta.hasDemoData;

    const res = saveState();
    if (!res.ok) {
      state = previousState;
      return res;
    }

    storageStatus.isFirstRun = false;
    storageStatus.needsOnboarding = false;
    storageStatus.warning = '';

    closeOnboarding();
    refreshAppUI();
    notifyUser('BE BETTER listo. Tus datos se guardarán localmente en este dispositivo.', 'success');
    return res;
  }

  function finishOnboardingDemo() {
    return applyDemoData({ closeWizard: true });
  }

  /* ------------------------------------------------------------------------
   * 1.7 SERVICE WORKER (PWA) Y ARRANQUE DE LA APLICACIÓN
   * --------------------------------------------------------------------- */
  function registerServiceWorker() {
    if (!('serviceWorker' in navigator)) return;

    const { protocol, hostname } = global.location;
    const isSecureContext =
      protocol === 'https:' ||
      hostname === 'localhost' ||
      hostname === '127.0.0.1' ||
      hostname === '[::1]';

    if (!isSecureContext) {
      return;
    }

    navigator.serviceWorker
      .register('./service-worker.js')
      .then((registration) => {
        registration.addEventListener('updatefound', () => {
          const installing = registration.installing;
          if (!installing) return;
          installing.addEventListener('statechange', () => {
            if (installing.state === 'installed' && navigator.serviceWorker.controller) {
              notifyUser('Hay una nueva versión disponible de BE BETTER. Recarga para actualizar.', 'info');
            }
          });
        });
      })
      .catch((err) => {
        console.warn('[BE BETTER] No se pudo registrar el Service Worker:', err.message);
      });
  }

  function initApp() {
    loadAppState();

    ui.currentView = resolveInitialView();
    ui.nutritionDate = Utils.toLocalDateKey(new Date());
    ui.habitsDate = Utils.toLocalDateKey(new Date());

    syncDemoBanner();

    if (typeof bindEvents === 'function') {
      bindEvents();
    }

    if (typeof renderAll === 'function') {
      renderAll();
    } else {
      refreshAppUI();
    }

    if (storageStatus.warning) {
      notifyUser(storageStatus.warning, 'warning');
    }

    if (storageStatus.needsOnboarding) {
      openOnboarding();
    }

    registerServiceWorker();
  }

/* === FIN BLOQUE 1: INICIALIZACIÓN, ESTADO Y ALMACENAMIENTO (app.js) === */

/* === INICIO BLOQUE 2: NAVEGACIÓN Y DASHBOARD (app.js) === */

  /* ------------------------------------------------------------------------
   * 2.1 UTILIDADES LOCALES DE FECHA, ESTADO Y FORMATO
   * --------------------------------------------------------------------- */
  const DASH_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
  const DASH_TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

  const ACTIVITY_CATEGORY_LABELS = {
    entreno: 'Entreno',
    nutricion: 'Nutrición',
    salud: 'Salud',
    personal: 'Personal',
    otro: 'Otro'
  };

  function getTodayDateKey() {
    return Utils.toLocalDateKey(new Date());
  }

  function parseDateKeyLocal(dateKey) {
    if (typeof dateKey !== 'string' || !DASH_DATE_RE.test(dateKey)) {
      return null;
    }

    const [y, m, d] = dateKey.split('-').map(Number);
    const dt = new Date(y, m - 1, d, 12, 0, 0, 0);

    if (
      Number.isNaN(dt.getTime()) ||
      dt.getFullYear() !== y ||
      dt.getMonth() !== m - 1 ||
      dt.getDate() !== d
    ) {
      return null;
    }

    return dt;
  }

function shiftDateKey(dateKey, offsetDays) {
    const base = parseDateKeyLocal(dateKey) || new Date();
    const copy = new Date(base.getFullYear(), base.getMonth(), base.getDate(), 12, 0, 0, 0);
    copy.setDate(copy.getDate() + offsetDays);
    return Utils.toLocalDateKey(copy);
  }

  function formatDateDisplay(dateKey) {
    if (typeof Utils.formatDateHuman === 'function') {
      try {
        const formatted = Utils.formatDateHuman(dateKey);
        if (formatted) return formatted;
      } catch (_err) {
        // Usar formato local de respaldo si el helper espera un tipo distinto
      }
    }
    const dt = parseDateKeyLocal(dateKey);
    if (!dt) return String(dateKey || '');
    const raw = dt.toLocaleDateString('es-ES', {
      weekday: 'long',
      day: 'numeric',
      month: 'long'
    });
    return raw.charAt(0).toUpperCase() + raw.slice(1);
  }

  function formatShortDayEs(dateKey) {
    const dt = parseDateKeyLocal(dateKey);
    if (!dt) return '';
    const map = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
    return map[dt.getDay()];
  }

  function formatShortDateEs(dateKey) {
    const dt = parseDateKeyLocal(dateKey);
    if (!dt) return String(dateKey || '');
    return dt.toLocaleDateString('es-ES', { day: 'numeric', month: 'short' }).replace('.', '');
  }

  function getGreetingLabel() {
    let base = '';
    if (typeof Utils.getGreeting === 'function') {
      try {
        base = String(Utils.getGreeting() || '').trim();
      } catch (_err) {
        base = '';
      }
    }
    if (!base) {
      const hour = new Date().getHours();
      if (hour < 12) base = 'Buenos días';
      else if (hour < 20) base = 'Buenas tardes';
      else base = 'Buenas noches';
    }
    const name = String((state.profile && state.profile.name) || '').trim();
    return name ? `${base}, ${name}` : base;
  }

  function formatNumberEs(val, decimals = 0) {
    const num = Number(val);
    if (!Number.isFinite(num)) return '0';
    return num.toLocaleString('es-ES', {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals
    });
  }

  function getPositiveTarget(rawVal) {
    if (rawVal === null || rawVal === undefined || rawVal === '') return null;
    const num = Number(rawVal);
    return Number.isFinite(num) && num > 0 ? num : null;
  }

  function isDateRestDay(dateKey) {
    const profile = state.profile || {};
    const extraDates = Array.isArray(profile.extraRestDates) ? profile.extraRestDates : [];
    if (extraDates.includes(dateKey)) return true;
    const dt = parseDateKeyLocal(dateKey);
    if (!dt) return false;
    const restWeekDays = Array.isArray(profile.restDaysOfWeek) ? profile.restDaysOfWeek : [];
    return restWeekDays.includes(dt.getDay());
  }

  function applyInlineFormErrors(formEl, fieldErrors) {
    if (typeof setFormErrors === 'function') {
      setFormErrors(formEl, fieldErrors);
      return;
    }
    if (typeof showOnboardingFieldErrors === 'function') {
      showOnboardingFieldErrors(formEl, fieldErrors);
    }
  }

  function readMealMacros(meal) {
    const num = (val) => {
      const n = Number(val);
      return Number.isFinite(n) && n >= 0 ? n : 0;
    };
    return {
      calories: num(meal.calories !== undefined ? meal.calories : meal.kcal),
      protein: num(meal.protein !== undefined ? meal.protein : meal.proteinG),
      carbs: num(meal.carbs !== undefined ? meal.carbs : meal.carbsG),
      fat: num(meal.fat !== undefined ? meal.fat : meal.fatG)
    };
  }

  /* ------------------------------------------------------------------------
   * 2.2 NAVEGACIÓN ENTRE VISTAS Y SINCRONIZACIÓN DE INTERFAZ
   * --------------------------------------------------------------------- */
  function syncNavUI(viewId) {
    const activeView = VALID_VIEWS.has(viewId) ? viewId : 'inicio';
    ui.currentView = activeView;

    VALID_VIEWS.forEach((id) => {
      const section = document.getElementById(`view-${id}`);
      if (!section) return;
      const isActive = id === activeView;
      section.classList.toggle('hidden', !isActive);
      section.classList.toggle('active', isActive);
      section.setAttribute('aria-hidden', isActive ? 'false' : 'true');
    });

    document.querySelectorAll('[data-nav], .nav-item, .bnav-item').forEach((el) => {
      const target = String(el.getAttribute('data-nav') || el.getAttribute('data-view') || '')
        .trim()
        .toLowerCase();
      if (!target) return;
      const isCurrent = target === activeView;
      el.classList.toggle('active', isCurrent);
      if (isCurrent) {
        el.setAttribute('aria-current', 'page');
      } else {
        el.removeAttribute('aria-current');
      }
    });

    const mobileAiBtn = document.getElementById('btn-mobile-ai');
    if (mobileAiBtn) {
      const isAi = activeView === 'ai';
      mobileAiBtn.classList.toggle('active', isAi);
      if (isAi) mobileAiBtn.setAttribute('aria-current', 'page');
      else mobileAiBtn.removeAttribute('aria-current');
    }
  }

  function navigateTo(viewId, options = {}) {
    const {
      updateHash = true,
      scrollTop = true,
      render = true
    } = options;

    const normalized = String(viewId || 'inicio').replace(/^#/, '').trim().toLowerCase();
    const targetView = VALID_VIEWS.has(normalized) ? normalized : 'inicio';

    if (Charts && typeof Charts.hideAllTooltips === 'function') {
      Charts.hideAllTooltips();
    }

    syncNavUI(targetView);

    if (updateHash && global.location.hash !== `#${targetView}`) {
      try {
        if (global.history && typeof global.history.replaceState === 'function') {
          global.history.replaceState(null, '', `#${targetView}`);
        } else {
          global.location.hash = `#${targetView}`;
        }
      } catch (_err) {
        global.location.hash = `#${targetView}`;
      }
    }

    if (render) {
      if (targetView === 'inicio') {
        renderDashboard();
      } else if (targetView === 'entrenamiento' && typeof renderWorkoutView === 'function') {
        renderWorkoutView();
      } else if (targetView === 'nutricion' && typeof renderNutritionView === 'function') {
        renderNutritionView();
      } else if (targetView === 'habitos' && typeof renderHabitsView === 'function') {
        renderHabitsView();
      } else if (targetView === 'progreso' && typeof renderProgressView === 'function') {
        renderProgressView();
      } else if (targetView === 'perfil' && typeof renderProfileView === 'function') {
        renderProfileView();
      } else if (targetView === 'ai' && typeof renderAIView === 'function') {
        renderAIView();
      }
    }

    syncActiveSessionBar();

    if (scrollTop && typeof global.scrollTo === 'function') {
      global.scrollTo({ top: 0, behavior: 'auto' });
    }

    return targetView;
  }

function formatElapsedCompact(startedAt) {
    const startMs = typeof startedAt === 'number' ? startedAt : Date.parse(startedAt || '');
    if (!Number.isFinite(startMs)) return '0 min';
    const totalSec = Math.max(0, Math.floor((Date.now() - startMs) / 1000));
    const mins = Math.floor(totalSec / 60);
    const secs = totalSec % 60;
    if (mins >= 60) {
      const h = Math.floor(mins / 60);
      const remM = mins % 60;
      return `${h}h ${String(remM).padStart(2, '0')}m`;
    }
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }

  function countSessionSets(session) {
    const exercises = Array.isArray(session && session.exercises) ? session.exercises : [];
    let completed = 0;
    let total = 0;
    exercises.forEach((ex) => {
      const sets = Array.isArray(ex && ex.sets) ? ex.sets : [];
      sets.forEach((s) => {
        total += 1;
        if (s && s.completed) completed += 1;
      });
    });
    return { completed, total };
  }

  function syncActiveSessionBar() {
    const bar = document.getElementById('active-session-bar');
    if (!bar) return;

    const session = state.activeSession;
    const isViewingSessionTab = ui.currentView === 'entrenamiento' && ui.workoutTab === 'sesion';

    if (!session || isViewingSessionTab) {
      bar.classList.add('hidden');
      return;
    }

    const titleEl = document.getElementById('active-bar-title');
    const metaEl = document.getElementById('active-bar-meta');
    const resumeBtn = document.getElementById('btn-resume-session');

    if (titleEl) {
      titleEl.textContent = session.title || session.routineName || 'Sesión en curso';
    }

    if (metaEl) {
      const elapsed = formatElapsedCompact(session.startedAt);
      const { completed, total } = countSessionSets(session);
      metaEl.textContent = total > 0
        ? `${elapsed} · ${completed}/${total} series`
        : `${session.type === 'cardio' ? 'Cardio en curso' : 'Entrenamiento activo'} · ${elapsed}`;
    }

    if (resumeBtn && !resumeBtn.dataset.bbBound) {
      resumeBtn.dataset.bbBound = '1';
      resumeBtn.addEventListener('click', () => {
        ui.workoutTab = 'sesion';
        navigateTo('entrenamiento');
      });
    }

    bar.classList.remove('hidden');
  }

  /* ------------------------------------------------------------------------
   * 2.3 CÁLCULOS DEL DASHBOARD (DIARIO, RUTINAS, PESO Y RESUMEN SEMANAL)
   * --------------------------------------------------------------------- */
  function getTodayScheduledRoutines(dateKey = getTodayDateKey()) {
    const dt = parseDateKeyLocal(dateKey);
    if (!dt || !Array.isArray(state.routines)) return [];
    const dow = dt.getDay();

    return state.routines.filter((routine) => {
      if (!routine || routine.isActive === false) return false;
      const days = Array.isArray(routine.daysOfWeek)
        ? routine.daysOfWeek
        : (Array.isArray(routine.scheduledDays) ? routine.scheduledDays : []);
      return days.includes(dow);
    });
  }

  function getDashboardWeightSnapshot() {
    const logs = (Array.isArray(state.weightLogs) ? state.weightLogs : [])
      .filter((w) => w && typeof w.date === 'string' && w.date && w.weightKg !== null && w.weightKg !== '' && Number.isFinite(Number(w.weightKg)))
      .sort((a, b) => a.date.localeCompare(b.date));

    const targetWeight = getPositiveTarget(state.profile && state.profile.targetWeight);
    const manualCurrent = getPositiveTarget(state.profile && state.profile.currentWeight);
    const startWeight = getPositiveTarget(state.profile && state.profile.startWeight);

    if (logs.length > 0) {
      const latest = logs[logs.length - 1];
      const prev = logs.length > 1 ? logs[logs.length - 2] : null;
      const latestVal = Number(latest.weightKg);
      const delta = prev
        ? latestVal - Number(prev.weightKg)
        : (startWeight !== null ? latestVal - startWeight : null);

      return {
        value: latestVal,
        date: latest.date,
        delta,
        targetWeight,
        source: 'log',
        isDemo: Boolean(latest.isDemo)
      };
    }

    if (manualCurrent !== null) {
      return {
        value: manualCurrent,
        date: null,
        delta: startWeight !== null && startWeight !== manualCurrent ? manualCurrent - startWeight : null,
        targetWeight,
        source: 'profile',
        isDemo: Boolean(state.profile && state.profile.isDemoProfile)
      };
    }

    return {
      value: null,
      date: null,
      delta: null,
      targetWeight,
      source: 'none',
      isDemo: false
    };
  }

  function computeDailySummary(dateKey = getTodayDateKey()) {
    const isRest = isDateRestDay(dateKey);
    const workouts = (Array.isArray(state.workoutLogs) ? state.workoutLogs : []).filter((w) => w && w.date === dateKey);
    const scheduledRoutines = getTodayScheduledRoutines(dateKey);
    const workoutDone = workouts.length > 0;

    // Nutrición
    const meals = (Array.isArray(state.mealLogs) ? state.mealLogs : []).filter((m) => m && m.date === dateKey);
    const nutrition = meals.reduce((acc, meal) => {
      const macros = readMealMacros(meal);
      acc.calories += macros.calories;
      acc.protein += macros.protein;
      acc.carbs += macros.carbs;
      acc.fat += macros.fat;
      if (meal.isEstimate) acc.hasEstimates = true;
      if (meal.isDemo) acc.hasDemo = true;
      return acc;
    }, { calories: 0, protein: 0, carbs: 0, fat: 0, hasEstimates: false, hasDemo: false });

    const profile = state.profile || {};
    const caloriesTarget = getPositiveTarget(profile.dailyCaloriesTarget);
    const proteinTarget = getPositiveTarget(profile.proteinTarget);
    const carbsTarget = getPositiveTarget(profile.carbsTarget);
    const fatTarget = getPositiveTarget(profile.fatTarget);

    // Agua
    const waterMl = Math.max(0, Number(state.waterLogs && state.waterLogs[dateKey]) || 0);
    const waterTargetMl = getPositiveTarget(profile.waterTargetMl);

    // Suplementos
    const supplements = Array.isArray(state.supplements) ? state.supplements : [];
    const takenSupIds = new Set(Array.isArray(state.supplementLogs && state.supplementLogs[dateKey]) ? state.supplementLogs[dateKey] : []);
    const supplementsTaken = supplements.filter((s) => s && takenSupIds.has(s.id)).length;

    // Hábitos (los hábitos de entrenamiento quedan exentos en días de descanso)
    const habits = Array.isArray(state.habits) ? state.habits : [];
    const dayHabitMap = (state.habitLogs && state.habitLogs[dateKey]) || {};
    const requiredHabits = [];
    const exemptHabits = [];
    const pendingHabits = [];
    let habitsCompleted = 0;

    habits.forEach((h) => {
      if (!h) return;
      const done = Boolean(dayHabitMap[h.id]);
      if (isRest && h.isTrainingHabit) {
        exemptHabits.push(h);
        return;
      }
      requiredHabits.push({ ...h, completed: done });
      if (done) habitsCompleted += 1;
      else pendingHabits.push(h);
    });

    // Tareas medibles reales (sin penalizar días de descanso ni metas vacías)
    let completedTasks = 0;
    let totalTasks = 0;

    if (!isRest && (scheduledRoutines.length > 0 || workoutDone)) {
      totalTasks += 1;
      if (workoutDone) completedTasks += 1;
    }

    if (waterTargetMl !== null) {
      totalTasks += 1;
      if (waterMl >= waterTargetMl) completedTasks += 1;
    }

    if (caloriesTarget !== null) {
      totalTasks += 1;
      if (nutrition.calories >= caloriesTarget * 0.85) completedTasks += 1;
    }

    if (supplements.length > 0) {
      totalTasks += 1;
      if (supplementsTaken >= supplements.length) completedTasks += 1;
    }

    totalTasks += requiredHabits.length;
    completedTasks += habitsCompleted;

    const hasTargets = totalTasks > 0;
    const progressPct = hasTargets ? Math.round((completedTasks / totalTasks) * 100) : null;

    return {
      date: dateKey,
      isRest,
      workouts,
      scheduledRoutines,
      workoutDone,
      meals,
      nutrition,
      caloriesTarget,
      proteinTarget,
      carbsTarget,
      fatTarget,
      waterMl,
      waterTargetMl,
      supplementsTotal: supplements.length,
      supplementsTaken,
      habitsTotal: requiredHabits.length,
      habitsCompleted,
      habitsExempt: exemptHabits.length,
      requiredHabits,
      pendingHabits,
      completedTasks,
      totalTasks,
      hasTargets,
      progressPct
    };
  }

  function getWeeklySummaryData(daysCount = 7) {
    const today = getTodayDateKey();
    const rows = [];

    for (let i = daysCount - 1; i >= 0; i--) {
      const dateKey = shiftDateKey(today, -i);
      const summary = computeDailySummary(dateKey);
      rows.push({
        date: dateKey,
        label: formatShortDayEs(dateKey),
        pct: summary.progressPct,
        completed: summary.hasTargets ? summary.completedTasks : null,
        total: summary.hasTargets ? summary.totalTasks : null,
        isRest: summary.isRest,
        isToday: dateKey === today
      });
    }

    return rows;
  }

  /* ------------------------------------------------------------------------
   * 2.4 ACCIONES RÁPIDAS SEGURAS DESDE EL DASHBOARD
   * --------------------------------------------------------------------- */
  function dashboardAddWater(amountMl) {
    if (typeof addWater === 'function') {
      addWater(amountMl, getTodayDateKey());
      return;
    }
    const today = getTodayDateKey();
    const ml = Math.max(1, Math.round(Number(amountMl) || 0));
    state.waterLogs[today] = (Number(state.waterLogs[today]) || 0) + ml;
    const res = saveState();
    if (res.ok) {
      notifyUser(`+${ml} ml de agua registrados hoy.`, 'success');
      renderDashboard();
    }
  }

  function dashboardToggleHabit(habitId) {
    const today = getTodayDateKey();
    if (typeof toggleHabit === 'function') {
      toggleHabit(habitId, today);
      return;
    }
    const dayMap = { ...(state.habitLogs[today] || {}) };
    if (dayMap[habitId]) {
      delete dayMap[habitId];
    } else {
      dayMap[habitId] = true;
    }
    if (Object.keys(dayMap).length > 0) {
      state.habitLogs[today] = dayMap;
    } else {
      delete state.habitLogs[today];
    }
    const res = saveState();
    if (res.ok) {
      renderDashboard();
    }
  }

  function dashboardStartRoutine(routineId) {
    if (typeof startWorkoutSession === 'function') {
      startWorkoutSession(routineId);
      return;
    }
    ui.workoutTab = 'rutinas';
    navigateTo('entrenamiento');
    notifyUser('Abre una rutina en Entrenamiento para iniciar la sesión.', 'info');
  }

  /* ------------------------------------------------------------------------
   * 2.5 CRUD DE ACTIVIDADES Y REGISTRO RÁPIDO
   * --------------------------------------------------------------------- */
  function getSortedActivities() {
    const list = Array.isArray(state.activities) ? [...state.activities] : [];
    return list.sort((a, b) => {
      const doneA = a.completed ? 1 : 0;
      const doneB = b.completed ? 1 : 0;
      if (doneA !== doneB) return doneA - doneB;
      const keyA = `${a.date || '9999-99-99'}T${a.time || '23:59'}`;
      const keyB = `${b.date || '9999-99-99'}T${b.time || '23:59'}`;
      return keyA.localeCompare(keyB);
    });
  }

  function toggleActivity(activityId) {
    if (!Array.isArray(state.activities)) return;
    const item = state.activities.find((a) => a && a.id === activityId);
    if (!item) return;

    item.completed = !item.completed;
    const res = saveState();
    if (res.ok) {
      renderDashboard();
    }
  }

  function deleteActivity(activityId) {
    if (!Array.isArray(state.activities)) return;
    const item = state.activities.find((a) => a && a.id === activityId);
    if (!item) return;

    const performDelete = () => {
      state.activities = state.activities.filter((a) => a && a.id !== activityId);
      const res = saveState();
      if (res.ok) {
        notifyUser('Actividad eliminada.', 'info');
        renderDashboard();
      }
    };

    if (typeof showConfirm === 'function') {
      showConfirm(
        'Eliminar actividad',
        `¿Quieres eliminar "${item.title || 'esta actividad'}"?`,
        performDelete,
        { confirmLabel: 'Eliminar', danger: true }
      );
    } else if (global.confirm(`¿Eliminar "${item.title || 'esta actividad'}"?`)) {
      performDelete();
    }
  }

  function openActivityModal(activityId = null) {
    if (typeof openModal !== 'function') {
      notifyUser('El sistema de modales aún no está disponible.', 'warning');
      return;
    }

    const existing = activityId && Array.isArray(state.activities)
      ? state.activities.find((a) => a && a.id === activityId)
      : null;
    const isEdit = Boolean(existing);
    const defaultDate = existing && existing.date ? existing.date : getTodayDateKey();
    const defaultTime = existing && existing.time ? existing.time : '';
    const defaultCat = existing && existing.category ? existing.category : 'personal';

    const categoryOptions = Object.entries(ACTIVITY_CATEGORY_LABELS)
      .map(([value, label]) => `<option value="${value}"${defaultCat === value ? ' selected' : ''}>${Utils.escapeHtml(label)}</option>`)
      .join('');

    const html =
      `<form class="form" id="activity-form" novalidate>` +
      `<div class="form-group">` +
      `<label class="form-label" for="act-title">Título</label>` +
      `<input class="form-control" id="act-title" name="title" type="text" maxlength="100" required placeholder="Ej.: Comprar proteína, revisión física..." value="${Utils.escapeHtml(existing ? existing.title : '')}">` +
      `</div>` +
      `<div class="form-row-2">` +
      `<div class="form-group">` +
      `<label class="form-label" for="act-date">Fecha</label>` +
      `<input class="form-control" id="act-date" name="date" type="date" required value="${Utils.escapeHtml(defaultDate)}">` +
      `</div>` +
      `<div class="form-group">` +
      `<label class="form-label" for="act-time">Hora (opcional)</label>` +
      `<input class="form-control" id="act-time" name="time" type="time" value="${Utils.escapeHtml(defaultTime)}">` +
      `</div>` +
      `</div>` +
      `<div class="form-group">` +
      `<label class="form-label" for="act-category">Categoría</label>` +
      `<select class="form-control" id="act-category" name="category">${categoryOptions}</select>` +
      `</div>` +
      `<div class="form-group">` +
      `<label class="form-label" for="act-notes">Notas (opcional)</label>` +
      `<textarea class="form-control" id="act-notes" name="notes" rows="2" maxlength="300" placeholder="Detalles adicionales...">${Utils.escapeHtml(existing && existing.notes ? existing.notes : '')}</textarea>` +
      `</div>` +
      `<div class="row-wrap" style="justify-content:flex-end;margin-top:0.5rem;">` +
      `<button type="button" class="btn btn-ghost" id="btn-act-cancel">Cancelar</button>` +
      `<button type="submit" class="btn btn-primary">${isEdit ? 'Guardar cambios' : 'Añadir actividad'}</button>` +
      `</div>` +
      `</form>`;

    openModal(isEdit ? 'Editar actividad' : 'Nueva actividad', html);

    const form = document.getElementById('activity-form');
    const cancelBtn = document.getElementById('btn-act-cancel');

    if (cancelBtn && typeof closeModal === 'function') {
      cancelBtn.addEventListener('click', closeModal);
    }

    if (form) {
      form.addEventListener('submit', (event) => {
        event.preventDefault();
        const fd = new FormData(form);
        const errors = {};

        const titleRes = Validation.text(fd.get('title'), { label: 'El título', required: true, minLen: 1, maxLen: 100 });
        if (!titleRes.ok) errors.title = titleRes.error;

        const dateVal = String(fd.get('date') || '').trim();
        if (!DASH_DATE_RE.test(dateVal) || !parseDateKeyLocal(dateVal)) {
          errors.date = 'Introduce una fecha válida.';
        }

        const timeVal = String(fd.get('time') || '').trim();
        if (timeVal && !DASH_TIME_RE.test(timeVal)) {
          errors.time = 'Introduce una hora válida (HH:MM).';
        }

        const notesRes = Validation.text(fd.get('notes'), { label: 'Las notas', required: false, minLen: 0, maxLen: 300 });
        if (!notesRes.ok) errors.notes = notesRes.error;

        if (Object.keys(errors).length > 0) {
          applyInlineFormErrors(form, errors);
          return;
        }

        const rawCategory = String(fd.get('category') || 'personal');
        const category = Object.prototype.hasOwnProperty.call(ACTIVITY_CATEGORY_LABELS, rawCategory) ? rawCategory : 'personal';

        if (!Array.isArray(state.activities)) state.activities = [];

        if (isEdit) {
          existing.title = titleRes.value;
          existing.date = dateVal;
          existing.time = timeVal;
          existing.category = category;
          existing.notes = notesRes.value;
          existing.isDemo = false; // Proteger edición manual al limpiar datos Demo
        } else {
          state.activities.push({
            id: Utils.uid('act'),
            title: titleRes.value,
            date: dateVal,
            time: timeVal,
            category,
            notes: notesRes.value,
            completed: false,
            isDemo: false
          });
        }

        const res = saveState();
        if (res.ok) {
          if (typeof closeModal === 'function') closeModal();
          notifyUser(isEdit ? 'Actividad actualizada.' : 'Actividad añadida.', 'success');
          renderDashboard();
        }
      });
    }
  }

  function openQuickLogModal() {
    if (typeof openModal !== 'function') {
      openActivityModal();
      return;
    }

    const html =
      `<div class="stack-sm">` +
      `<p class="text-sm text-secondary">Elige qué quieres registrar rápidamente hoy:</p>` +
      `<div class="form-row-2">` +
      `<button type="button" class="btn btn-secondary" data-qlog="water-250">+250 ml agua</button>` +
      `<button type="button" class="btn btn-secondary" data-qlog="water-500">+500 ml agua</button>` +
      `<button type="button" class="btn btn-secondary" data-qlog="meal">Registrar comida</button>` +
      `<button type="button" class="btn btn-secondary" data-qlog="workout">Sesión rápida</button>` +
      `<button type="button" class="btn btn-secondary" data-qlog="weight">Registrar peso</button>` +
      `<button type="button" class="btn btn-secondary" data-qlog="activity">Nueva actividad</button>` +
      `</div>` +
      `</div>`;

    openModal('Registro rápido', html);

    const body = document.getElementById('modal-body');
    if (!body) return;

    body.querySelectorAll('[data-qlog]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const action = btn.getAttribute('data-qlog');
        if (typeof closeModal === 'function') closeModal();

        if (action === 'water-250') {
          dashboardAddWater(250);
        } else if (action === 'water-500') {
          dashboardAddWater(500);
        } else if (action === 'meal') {
          ui.nutritionDate = getTodayDateKey();
          navigateTo('nutricion');
          if (typeof openMealModal === 'function') openMealModal();
        } else if (action === 'workout') {
          if (typeof startQuickSession === 'function') {
            startQuickSession();
          } else {
            ui.workoutTab = 'sesion';
            navigateTo('entrenamiento');
          }
        } else if (action === 'weight') {
          navigateTo('progreso');
          if (typeof openWeightModal === 'function') openWeightModal();
        } else if (action === 'activity') {
          openActivityModal();
        }
      });
    });
  }

  /* ------------------------------------------------------------------------
   * 2.6 RENDERIZADO DEL DASHBOARD (#view-inicio)
   * --------------------------------------------------------------------- */
  function buildWorkoutCardHtml(summary) {
    if (summary.workoutDone) {
      const latest = summary.workouts[summary.workouts.length - 1];
      const mins = Number(latest && latest.durationMin) || 0;
      return (
        `<div class="card">` +
        `<div class="row-between mb-xs">` +
        `<span class="text-xs text-secondary">Entrenamiento hoy</span>` +
        `<span class="badge badge-success">Completado</span>` +
        `</div>` +
        `<strong class="text-primary">${Utils.escapeHtml((latest && (latest.title || latest.routineName)) || 'Sesión registrada')}</strong>` +
        `<p class="text-xs text-secondary mt-xs">${summary.workouts.length} sesión${summary.workouts.length === 1 ? '' : 'es'}${mins > 0 ? ` · ${mins} min` : ''}${latest && latest.isDemo ? ' · DEMO' : ''}</p>` +
        `<button type="button" class="btn btn-ghost btn-sm mt-sm" data-dash-nav="entrenamiento">Ver historial →</button>` +
        `</div>`
      );
    }

    if (summary.isRest) {
      return (
        `<div class="card">` +
        `<div class="row-between mb-xs">` +
        `<span class="text-xs text-secondary">Entrenamiento hoy</span>` +
        `<span class="badge">Descanso</span>` +
        `</div>` +
        `<strong class="text-primary">Día de recuperación</strong>` +
        `<p class="text-xs text-secondary mt-xs">No penaliza tus métricas ni rachas de entrenamiento.</p>` +
        `<button type="button" class="btn btn-ghost btn-sm mt-sm" data-dash-nav="habitos">Ver días de descanso</button>` +
        `</div>`
      );
    }

    if (state.activeSession) {
      return (
        `<div class="card">` +
        `<div class="row-between mb-xs">` +
        `<span class="text-xs text-secondary">Entrenamiento hoy</span>` +
        `<span class="badge badge-primary">En curso</span>` +
        `</div>` +
        `<strong class="text-primary">${Utils.escapeHtml(state.activeSession.title || state.activeSession.routineName || 'Sesión activa')}</strong>` +
        `<p class="text-xs text-secondary mt-xs">Tienes un entrenamiento abierto pendiente de guardar.</p>` +
        `<button type="button" class="btn btn-primary btn-sm mt-sm" id="btn-dash-resume">Reanudar sesión</button>` +
        `</div>`
      );
    }

    const nextRoutine = summary.scheduledRoutines[0] || null;
    if (nextRoutine) {
      const exCount = Array.isArray(nextRoutine.exercises) ? nextRoutine.exercises.length : 0;
      const demoTag = nextRoutine.isDemo ? ' <span class="badge badge-demo">DEMO</span>' : '';
      return (
        `<div class="card">` +
        `<div class="row-between mb-xs">` +
        `<span class="text-xs text-secondary">Programado hoy</span>` +
        `<span class="badge badge-primary">${nextRoutine.type === 'cardio' ? 'Cardio' : 'Fuerza'}</span>` +
        `</div>` +
        `<strong class="text-primary">${Utils.escapeHtml(nextRoutine.name || nextRoutine.title || 'Rutina')}${demoTag}</strong>` +
        `<p class="text-xs text-secondary mt-xs">${exCount > 0 ? `${exCount} ejercicio${exCount === 1 ? '' : 's'}` : 'Lista para iniciar'}${summary.scheduledRoutines.length > 1 ? ` · +${summary.scheduledRoutines.length - 1} más` : ''}</p>` +
        `<button type="button" class="btn btn-primary btn-sm mt-sm" data-dash-start-routine="${Utils.escapeHtml(nextRoutine.id)}">Iniciar entrenamiento</button>` +
        `</div>`
      );
    }

    return (
      `<div class="card">` +
      `<div class="row-between mb-xs">` +
      `<span class="text-xs text-secondary">Entrenamiento hoy</span>` +
      `<span class="badge">Libre</span>` +
      `</div>` +
      `<strong class="text-primary">Sin rutina programada</strong>` +
      `<p class="text-xs text-secondary mt-xs">Crea una rutina o inicia una sesión libre cuando quieras.</p>` +
      `<button type="button" class="btn btn-secondary btn-sm mt-sm" data-dash-nav="entrenamiento">Ir a Entrenamiento</button>` +
      `</div>`
    );
  }

  function buildWeightCardHtml(weightSnap) {
    const valStr = weightSnap.value !== null
      ? `${formatNumberEs(weightSnap.value, 1)} kg`
      : 'Sin registrar';

    let metaText = 'Añade tu peso para seguir tu evolución.';
    if (weightSnap.value !== null) {
      const parts = [];
      if (weightSnap.delta !== null && weightSnap.delta !== 0) {
        parts.push(`${weightSnap.delta > 0 ? '+' : ''}${formatNumberEs(weightSnap.delta, 1)} kg`);
      }
      if (weightSnap.targetWeight !== null) {
        parts.push(`Meta: ${formatNumberEs(weightSnap.targetWeight, 1)} kg`);
      }
      if (weightSnap.date) {
        parts.push(formatShortDateEs(weightSnap.date));
      } else if (weightSnap.source === 'profile') {
        parts.push('Valor del perfil');
      }
      metaText = parts.join(' · ') || 'Último registro guardado';
    }

    const demoBadge = weightSnap.isDemo ? ' <span class="badge badge-demo">DEMO</span>' : '';

    return (
      `<div class="card">` +
      `<div class="row-between mb-xs">` +
      `<span class="text-xs text-secondary">Peso corporal</span>` +
      `${demoBadge || '<span class="badge">Progreso</span>'}` +
      `</div>` +
      `<strong class="text-primary">${Utils.escapeHtml(valStr)}</strong>` +
      `<p class="text-xs text-secondary mt-xs">${Utils.escapeHtml(metaText)}</p>` +
      `<button type="button" class="btn btn-ghost btn-sm mt-sm" data-dash-nav="progreso">Ver evolución →</button>` +
      `</div>`
    );
  }

  function buildNutritionCardHtml(summary) {
    const kcal = Math.round(summary.nutrition.calories);
    const prot = Math.round(summary.nutrition.protein);
    const carbs = Math.round(summary.nutrition.carbs);
    const fat = Math.round(summary.nutrition.fat);

    const kcalText = summary.caloriesTarget !== null
      ? `${formatNumberEs(kcal, 0)} / ${formatNumberEs(summary.caloriesTarget, 0)} kcal`
      : (summary.meals.length > 0 ? `${formatNumberEs(kcal, 0)} kcal` : 'Sin configurar');

    const badges = [];
    if (summary.nutrition.hasEstimates) badges.push('<span class="badge badge-warning">Estimado</span>');
    if (summary.nutrition.hasDemo) badges.push('<span class="badge badge-demo">DEMO</span>');

    const macrosText = `P ${prot}g${summary.proteinTarget ? `/${Math.round(summary.proteinTarget)}` : ''} · C ${carbs}g${summary.carbsTarget ? `/${Math.round(summary.carbsTarget)}` : ''} · G ${fat}g${summary.fatTarget ? `/${Math.round(summary.fatTarget)}` : ''}`;

    return (
      `<div class="card">` +
      `<div class="row-between mb-xs">` +
      `<span class="text-xs text-secondary">Nutrición hoy</span>` +
      `<div class="row-wrap">${badges.join('') || '<span class="badge">Macros</span>'}</div>` +
      `</div>` +
      `<strong class="text-primary">${Utils.escapeHtml(kcalText)}</strong>` +
      `<p class="text-xs text-secondary mt-xs">${Utils.escapeHtml(macrosText)}</p>` +
      `<button type="button" class="btn btn-ghost btn-sm mt-sm" data-dash-nav="nutricion">Abrir Nutrición →</button>` +
      `</div>`
    );
  }

  function buildWaterCardHtml(summary) {
    const waterText = summary.waterTargetMl !== null
      ? `${formatNumberEs(summary.waterMl, 0)} / ${formatNumberEs(summary.waterTargetMl, 0)} ml`
      : `${formatNumberEs(summary.waterMl, 0)} ml`;

    const pct = summary.waterTargetMl !== null
      ? Math.min(100, Math.round((summary.waterMl / summary.waterTargetMl) * 100))
      : null;

    return (
      `<div class="card">` +
      `<div class="row-between mb-xs">` +
      `<span class="text-xs text-secondary">Hidratación hoy</span>` +
      `<span class="badge">${pct !== null ? `${pct}%` : 'Sin meta'}</span>` +
      `</div>` +
      `<strong class="text-primary">${Utils.escapeHtml(waterText)}</strong>` +
      (pct !== null
        ? `<div class="progress-bar mt-xs"><div class="progress-bar-fill" style="width:${pct}%"></div></div>`
        : `<p class="text-xs text-secondary mt-xs">Configura tu objetivo diario en Nutrición.</p>`) +
      `<div class="row-wrap mt-sm">` +
      `<button type="button" class="btn btn-secondary btn-sm" data-dash-water="250">+250 ml</button>` +
      `<button type="button" class="btn btn-secondary btn-sm" data-dash-water="500">+500 ml</button>` +
      `</div>` +
      `</div>`
    );
  }

  function buildHabitsCardHtml(summary) {
    let bodyHtml = '';

    if (summary.habitsTotal === 0 && summary.habitsExempt === 0) {
      bodyHtml = `<p class="text-sm text-secondary">Aún no has creado hábitos diarios.</p>`;
    } else if (summary.pendingHabits.length === 0) {
      bodyHtml =
        `<p class="text-sm text-primary">¡Todo al día! Has completado ${summary.habitsCompleted}/${summary.habitsTotal} hábito${summary.habitsTotal === 1 ? '' : 's'} de hoy.</p>` +
        (summary.habitsExempt > 0
          ? `<p class="text-xs text-secondary mt-xs">${summary.habitsExempt} hábito${summary.habitsExempt === 1 ? '' : 's'} de entrenamiento exento${summary.habitsExempt === 1 ? '' : 's'} por día de descanso.</p>`
          : '');
    } else {
      const visible = summary.pendingHabits.slice(0, 5);
      const extraCount = summary.pendingHabits.length - visible.length;
      bodyHtml =
        `<div class="stack-xs">` +
        visible.map((h) => {
          const demoTag = h.isDemo ? ' <span class="badge badge-demo">DEMO</span>' : '';
          return (
            `<div class="row-between" style="padding:0.45rem 0;border-bottom:1px solid rgba(120,185,255,0.08);">` +
            `<label class="row-wrap" style="gap:0.6rem;cursor:pointer;flex:1;">` +
            `<input type="checkbox" data-dash-habit="${Utils.escapeHtml(h.id)}">` +
            `<span class="text-sm text-primary">${Utils.escapeHtml(h.name || 'Hábito')}${demoTag}</span>` +
            `</label>` +
            (h.isTrainingHabit ? `<span class="badge">Entreno</span>` : '') +
            `</div>`
          );
        }).join('') +
        (extraCount > 0 ? `<span class="text-xs text-secondary">Y ${extraCount} hábito${extraCount === 1 ? '' : 's'} más en la vista Hábitos.</span>` : '') +
        `</div>`;
    }

    return (
      `<div class="card">` +
      `<div class="row-between mb-sm">` +
      `<h3 class="card-title">Hábitos pendientes</h3>` +
      `<span class="badge">${summary.habitsCompleted}/${summary.habitsTotal}</span>` +
      `</div>` +
      bodyHtml +
      `<div class="mt-sm">` +
      `<button type="button" class="btn btn-ghost btn-sm" data-dash-nav="habitos">Gestionar hábitos →</button>` +
      `</div>` +
      `</div>`
    );
  }

  function buildActivitiesCardHtml() {
    const allActivities = getSortedActivities();
    const visible = allActivities.slice(0, 6);
    const today = getTodayDateKey();

    let bodyHtml = '';
    if (visible.length === 0) {
      bodyHtml =
        `<p class="text-sm text-secondary mb-sm">No tienes actividades programadas.</p>` +
        `<button type="button" class="btn btn-secondary btn-sm" id="btn-dash-empty-add-act">+ Añadir actividad</button>`;
    } else {
      bodyHtml =
        `<div class="stack-xs">` +
        visible.map((act) => {
          const catLabel = ACTIVITY_CATEGORY_LABELS[act.category] || 'Otro';
          const whenParts = [];
          if (act.date === today) whenParts.push('Hoy');
          else if (act.date) whenParts.push(formatShortDateEs(act.date));
          if (act.time) whenParts.push(act.time);
          const demoTag = act.isDemo ? ' <span class="badge badge-demo">DEMO</span>' : '';
          const titleStyle = act.completed ? 'text-decoration:line-through;opacity:0.6;' : '';

          return (
            `<div class="row-between" style="padding:0.45rem 0;border-bottom:1px solid rgba(120,185,255,0.08);gap:0.5rem;">` +
            `<label class="row-wrap" style="gap:0.55rem;cursor:pointer;flex:1;min-width:0;">` +
            `<input type="checkbox" data-act-toggle="${Utils.escapeHtml(act.id)}"${act.completed ? ' checked' : ''}>` +
            `<span class="stack-xs" style="gap:0.1rem;min-width:0;">` +
            `<span class="text-sm text-primary" style="${titleStyle}">${Utils.escapeHtml(act.title || 'Actividad')}${demoTag}</span>` +
            `<span class="text-xs text-secondary">${Utils.escapeHtml(whenParts.join(' · ') || 'Sin fecha')} · ${Utils.escapeHtml(catLabel)}</span>` +
            `</span>` +
            `</label>` +
            `<div class="row-wrap" style="gap:0.25rem;flex-shrink:0;">` +
            `<button type="button" class="btn btn-ghost btn-sm" data-act-edit="${Utils.escapeHtml(act.id)}" title="Editar actividad" aria-label="Editar actividad">Editar</button>` +
            `<button type="button" class="btn btn-ghost btn-sm" data-act-delete="${Utils.escapeHtml(act.id)}" title="Eliminar actividad" aria-label="Eliminar actividad">×</button>` +
            `</div>` +
            `</div>`
          );
        }).join('') +
        `</div>`;
    }

    const pendingCount = allActivities.filter((a) => !a.completed).length;

    return (
      `<div class="card">` +
      `<div class="row-between mb-sm">` +
      `<h3 class="card-title">Próximas actividades</h3>` +
      `<span class="badge">${pendingCount} pendiente${pendingCount === 1 ? '' : 's'}</span>` +
      `</div>` +
      bodyHtml +
      `</div>`
    );
  }

  function renderWeeklyPlan() {
    const el = document.getElementById('weekly-plan-content');
    if (!el) return;
    const days = [
      {name:'Lunes',items:[['07:30','Levantarse y prepararse'],['08:00','Desayuno + batido, zumo y café'],['10:05–15:00','UFV · clases'],['15:40–16:10','Comida principal'],['16:50–17:40','Fuerza · A o B según rotación'],['17:40','Merienda postentreno para llevar'],['18:00–21:30','Casa de los abuelos · cena allí'],['21:45–22:45','Estudio / trabajos']]},
      {name:'Martes',items:[['07:00','Levantarse'],['07:15','Desayuno + batido y creatina'],['07:55','Salida hacia UFV · coche'],['08:15–14:10','UFV · clases'],['14:10–14:40','Vuelta · autobús'],['14:45–15:15','Comida principal'],['17:00–18:00','Estudio / trabajos'],['18:00','Merienda'],['20:30–22:00','Rocket League'],['22:00','Cena']]},
      {name:'Miércoles',items:[['07:30','Levantarse'],['08:00','Desayuno + batido y creatina'],['10:05–15:00','UFV · clases'],['15:00–15:30','Vuelta · autobús'],['15:40–16:10','Comida principal'],['17:00–18:00','Fuerza · A o B según rotación'],['18:10','Merienda postentreno'],['18:45–19:45','Estudio / trabajos'],['20:30–22:00','Rocket League'],['22:00','Cena']]},
      {name:'Jueves',items:[['07:45','Levantarse'],['08:15','Desayuno + batido y creatina'],['09:25','Salida hacia UFV · autobús'],['10:05–15:00','UFV · clases'],['15:00–15:30','Vuelta · autobús'],['15:40–16:10','Comida principal'],['16:45–17:45','Estudio / trabajos'],['18:00','Merienda'],['20:30–22:00','Rocket League'],['22:00','Cena']]},
      {name:'Viernes',items:[['08:00','Levantarse'],['08:30','Desayuno + batido y creatina'],['09:50','Salida hacia UFV · autobús'],['10:30–15:00','UFV · clases'],['15:00–15:30','Vuelta · autobús'],['15:40–16:10','Comida principal'],['17:00–18:00','Fuerza · A o B según rotación'],['18:10','Merienda postentreno'],['18:45–19:45','Estudio / trabajos'],['20:30–22:00','Rocket League'],['22:00','Cena']]},
      {name:'Sábado',items:[['09:00','Levantarse'],['09:15','Desayuno + batido y creatina'],['11:30','Fruta + frutos secos (si hay hambre)'],['14:30','Comida principal'],['16:00–17:00','Estudio / trabajos (ajustable)'],['17:30','Merienda'],['20:30–22:00','Rocket League solo fin de semana en casa de mamá'],['22:00','Cena']]},
      {name:'Domingo',items:[['09:00','Levantarse'],['09:15','Desayuno + batido y creatina'],['11:30','Fruta + frutos secos (si hay hambre)'],['14:30','Comida principal'],['16:00–17:00','Estudio / trabajos (ajustable)'],['17:30','Merienda'],['20:30–22:00','Rocket League solo fin de semana en casa de mamá'],['22:00','Cena']]}
    ];
    const water = [['09:00','400 ml'],['11:30','400 ml'],['14:30','400 ml'],['17:30','400 ml'],['20:00','400 ml']];
    const esc = (v) => Utils.escapeHtml(String(v));
    el.innerHTML = `<div class="card mb-md"><div class="row-between" style="gap:1rem;flex-wrap:wrap"><div><h2 class="card-title">Estructura de la semana</h2><p class="text-sm text-secondary">Horario de referencia recuperado de iCloud Calendar. Los horarios de clase y transporte pueden variar por festivos o cambios académicos.</p></div><span class="badge">Solo lectura · iCloud</span></div><p class="text-xs text-secondary mt-sm">Fuerza: tres sesiones semanales alternando los entrenamientos A y B. La rotación se mantiene como aparece en el calendario; los días puntuales de preparación para San Silvestre no se convierten en rutina permanente.</p></div>` +
      `<div class="grid-2" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:1rem">` + days.map(d=>`<article class="card"><h3 class="card-title mb-sm">${d.name}</h3><div class="stack-sm">${d.items.map(it=>`<div class="row-between" style="gap:.8rem;border-bottom:1px solid var(--border-subtle,#263244);padding:.45rem 0"><strong class="text-xs text-primary" style="min-width:88px">${esc(it[0])}</strong><span class="text-sm">${esc(it[1])}</span></div>`).join('')}</div></article>`).join('') + `</div>` +
      `<div class="card mt-md"><h3 class="card-title mb-sm">Hidratación orientativa</h3><p class="text-sm text-secondary mb-sm">Recordatorios distribuidos durante el día. Ajusta la cantidad a la sed, el calor y el ejercicio; no es necesario beber de golpe.</p><div class="row-wrap">${water.map(x=>`<span class="badge">${x[0]} · ${x[1]}</span>`).join('')}</div></div>` +
      `<div class="card mt-md"><h3 class="card-title mb-sm">Nutrición y recuperación</h3><div class="grid-2" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:1rem"><div><strong>Desayuno habitual</strong><p class="text-sm text-secondary">250 ml leche entera + 30 g proteína + 30–40 g crema de arroz + 1 plátano. Zumo y café; creatina 3–5 g cada día. En fin de semana, zumo opcional.</p></div><div><strong>Comidas principales</strong><p class="text-sm text-secondary">Mantén tu comida habitual: proteína, hidratos (arroz, pasta, patata o pan) y verdura. Ración suficiente, sin forzarte.</p></div><div><strong>Meriendas</strong><p class="text-sm text-secondary">Cambian por día: yogur griego con granola y nueces; tostadas con crema de cacahuete y plátano; o bocadillo de pavo/pollo y queso. Consulta la pauta del día en Nutrición.</p></div><div><strong>Cena y sueño</strong><p class="text-sm text-secondary">Cena habitual a las 22:00, salvo lunes en casa de tus abuelos. Objetivo de dormir: 00:00.</p></div></div></div>`;
  }

  function renderDashboard() {
    const greetingEl = document.getElementById('dash-greeting');
    const dateEl = document.getElementById('dash-date');
    const contentEl = document.getElementById('dash-content');

    const today = getTodayDateKey();
    if (greetingEl) greetingEl.textContent = getGreetingLabel();
    if (dateEl) dateEl.textContent = formatDateDisplay(today);
    if (!contentEl) return;

    const summary = computeDailySummary(today);
    const weightSnap = getDashboardWeightSnapshot();
    const goalSummary = String((state.profile && state.profile.goalSummary) || '').trim();

    const ringMarkup = Charts && typeof Charts.createProgressRingMarkup === 'function'
      ? Charts.createProgressRingMarkup({
          value: summary.progressPct !== null ? summary.progressPct : (summary.isRest ? 100 : 0),
          size: 128,
          strokeWidth: 10,
          valueText: summary.progressPct !== null ? `${summary.progressPct}%` : (summary.isRest ? 'Desc.' : '—'),
          label: summary.progressPct !== null ? 'Hoy' : (summary.isRest ? 'Descanso' : 'Sin metas'),
          isRest: summary.isRest
        })
      : `<strong class="text-primary">${summary.progressPct !== null ? `${summary.progressPct}%` : '—'}</strong>`;

    const heroCaption = summary.hasTargets
      ? `${summary.completedTasks} de ${summary.totalTasks} objetivos completados hoy${summary.isRest ? ' (día de descanso, entreno exento)' : ''}.`
      : (summary.isRest
          ? 'Hoy es día de descanso. Tus métricas de entrenamiento no se ven penalizadas.'
          : 'Configura rutinas, metas nutricionales o hábitos para calcular tu progreso diario.');

    contentEl.innerHTML =
      `<div class="card mb-md">` +
      `<div class="row-between" style="flex-wrap:wrap;gap:1.25rem;align-items:center;">` +
      `<div class="row-wrap" style="gap:1.25rem;align-items:center;">` +
      ringMarkup +
      `<div class="stack-xs">` +
      `<div class="row-wrap">` +
      `<h2 class="card-title">Resumen de hoy</h2>` +
      (summary.isRest ? `<span class="badge">Día de descanso</span>` : '') +
      (state.profile && state.profile.isDemoProfile ? `<span class="badge badge-demo">Perfil DEMO</span>` : '') +
      `</div>` +
      `<p class="text-sm text-secondary">${Utils.escapeHtml(heroCaption)}</p>` +
      (goalSummary ? `<p class="text-xs text-primary">Objetivo: ${Utils.escapeHtml(goalSummary)}</p>` : '') +
      `</div>` +
      `</div>` +
      `<div class="row-wrap">` +
      `<button type="button" class="btn btn-secondary btn-sm" data-dash-nav="ai">Abrir Be Better AI</button>` +
      `<button type="button" class="btn btn-ghost btn-sm" data-dash-nav="progreso">Ver Progreso</button>` +
      `</div>` +
      `</div>` +
      `</div>` +
      `<div class="grid-4 mb-md" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(215px,1fr));gap:1rem;">` +
      buildWorkoutCardHtml(summary) +
      buildWeightCardHtml(weightSnap) +
      buildNutritionCardHtml(summary) +
      buildWaterCardHtml(summary) +
      `</div>` +
      `<div class="grid-2 mb-md" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(290px,1fr));gap:1rem;">` +
      buildHabitsCardHtml(summary) +
      buildActivitiesCardHtml() +
      `</div>` +
      `<div class="card">` +
      `<div class="row-between mb-sm">` +
      `<h3 class="card-title">Progreso semanal</h3>` +
      `<span class="text-xs text-secondary">Últimos 7 días (descansos sin penalizar)</span>` +
      `</div>` +
      `<div id="dash-weekly-chart"></div>` +
      `</div>`;

    // Gráfico semanal SVG
    const weeklyContainer = contentEl.querySelector('#dash-weekly-chart');
    if (weeklyContainer && Charts && typeof Charts.renderWeeklyProgressChart === 'function') {
      Charts.renderWeeklyProgressChart(weeklyContainer, getWeeklySummaryData(7), {
        onDayClick: (dayItem) => {
          if (dayItem && dayItem.date) {
            ui.habitsDate = dayItem.date;
            navigateTo('habitos');
          }
        }
      });
    }

    // Enlaces internos de navegación
    contentEl.querySelectorAll('[data-dash-nav]').forEach((btn) => {
      btn.addEventListener('click', () => {
        navigateTo(btn.getAttribute('data-dash-nav'));
      });
    });

    // Acciones de entrenamiento
    const resumeBtn = contentEl.querySelector('#btn-dash-resume');
    if (resumeBtn) {
      resumeBtn.addEventListener('click', () => {
        ui.workoutTab = 'sesion';
        navigateTo('entrenamiento');
      });
    }

    contentEl.querySelectorAll('[data-dash-start-routine]').forEach((btn) => {
      btn.addEventListener('click', () => {
        dashboardStartRoutine(btn.getAttribute('data-dash-start-routine'));
      });
    });

    // Hidratación rápida
    contentEl.querySelectorAll('[data-dash-water]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const ml = parseInt(btn.getAttribute('data-dash-water'), 10);
        if (Number.isFinite(ml) && ml > 0) dashboardAddWater(ml);
      });
    });

    // Hábitos pendientes
    contentEl.querySelectorAll('[data-dash-habit]').forEach((checkbox) => {
      checkbox.addEventListener('change', () => {
        dashboardToggleHabit(checkbox.getAttribute('data-dash-habit'));
      });
    });

    // Actividades rápidas
    const emptyAddBtn = contentEl.querySelector('#btn-dash-empty-add-act');
    if (emptyAddBtn) {
      emptyAddBtn.addEventListener('click', () => openActivityModal());
    }

    contentEl.querySelectorAll('[data-act-toggle]').forEach((checkbox) => {
      checkbox.addEventListener('change', () => {
        toggleActivity(checkbox.getAttribute('data-act-toggle'));
      });
    });

    contentEl.querySelectorAll('[data-act-edit]').forEach((btn) => {
      btn.addEventListener('click', () => {
        openActivityModal(btn.getAttribute('data-act-edit'));
      });
    });

    contentEl.querySelectorAll('[data-act-delete]').forEach((btn) => {
      btn.addEventListener('click', () => {
        deleteActivity(btn.getAttribute('data-act-delete'));
      });
    });

    syncActiveSessionBar();
  }

/* === FIN BLOQUE 2: NAVEGACIÓN Y DASHBOARD (app.js) === */

/* === INICIO BLOQUE 3: ENTRENAMIENTO Y CRONÓMETRO DE DESCANSO (app.js) === */

  /* ------------------------------------------------------------------------
   * 3.1 CONSTANTES, HELPERS DE MODELO Y CÁLCULOS DE ENTRENAMIENTO
   * --------------------------------------------------------------------- */
  const WORKOUT_TABS = new Set(['rutinas', 'sesion', 'historial', 'estadisticas']);
  const WORKOUT_STATS_METRICS = new Set(['sessions', 'duration', 'volume']);

  const DAY_SHORT_MAP = {
    0: 'Dom',
    1: 'Lun',
    2: 'Mar',
    3: 'Mié',
    4: 'Jue',
    5: 'Vie',
    6: 'Sáb'
  };

  let audioCtx = null;

  function safeNonNegativeNum(raw, fallback = 0) {
    if (raw === null || raw === undefined || raw === '') return fallback;
    const n = Number(String(raw).replace(',', '.'));
    return Number.isFinite(n) && n >= 0 ? n : fallback;
  }

  function safePositiveInt(raw, fallback = 1) {
    const n = Math.round(Number(raw));
    return Number.isFinite(n) && n > 0 ? n : fallback;
  }

  function safeOptionalNumber(raw) {
    const clean = String(raw ?? '').trim().replace(',', '.');
    if (!clean) return null;
    const n = Number(clean);
    return Number.isFinite(n) && n >= 0 ? n : null;
  }

  function getRoutineDays(routine) {
    const list = Array.isArray(routine && routine.daysOfWeek)
      ? routine.daysOfWeek
      : (Array.isArray(routine && routine.scheduledDays) ? routine.scheduledDays : []);
    return Array.from(new Set(list))
      .map((n) => Number(n))
      .filter((n) => Number.isInteger(n) && n >= 0 && n <= 6);
  }

  function formatDaysShortList(days) {
    if (!Array.isArray(days) || days.length === 0) return 'Sin días fijos';
    const order = [1, 2, 3, 4, 5, 6, 0];
    return order
      .filter((dow) => days.includes(dow))
      .map((dow) => DAY_SHORT_MAP[dow])
      .join(' · ');
  }

  function getDefaultRestSec() {
    const configured = Number(state.profile && state.profile.defaultRestTimerSec);
    if (Number.isFinite(configured) && configured >= 10 && configured <= 900) {
      return Math.round(configured);
    }
    return 90;
  }

  function normalizeSessionSet(setObj) {
    return {
      id: (setObj && setObj.id) ? String(setObj.id) : Utils.uid('set'),
      reps: setObj && setObj.reps !== undefined && setObj.reps !== null && setObj.reps !== ''
        ? Math.max(0, Math.round(Number(setObj.reps) || 0))
        : '',
      weightKg: setObj && setObj.weightKg !== undefined && setObj.weightKg !== null && setObj.weightKg !== ''
        ? safeNonNegativeNum(setObj.weightKg, 0)
        : (setObj && setObj.weight !== undefined && setObj.weight !== null && setObj.weight !== ''
            ? safeNonNegativeNum(setObj.weight, 0)
            : ''),
      completed: Boolean(setObj && setObj.completed)
    };
  }

  function normalizeSessionCardio(cardioObj) {
    const c = cardioObj && typeof cardioObj === 'object' ? cardioObj : {};
    return {
      activity: String(c.activity || '').trim(),
      durationMin: c.durationMin !== undefined && c.durationMin !== null && c.durationMin !== ''
        ? safeNonNegativeNum(c.durationMin, 0)
        : '',
      distanceKm: c.distanceKm !== undefined && c.distanceKm !== null && c.distanceKm !== ''
        ? safeNonNegativeNum(c.distanceKm, 0)
        : '',
      caloriesEst: c.caloriesEst !== undefined && c.caloriesEst !== null && c.caloriesEst !== ''
        ? safeNonNegativeNum(c.caloriesEst, 0)
        : '',
      avgHr: c.avgHr !== undefined && c.avgHr !== null && c.avgHr !== ''
        ? safeNonNegativeNum(c.avgHr, 0)
        : ''
    };
  }

  function computeManualStrengthVolume(exercises) {
    if (!Array.isArray(exercises)) return 0;
    let total = 0;
    exercises.forEach((ex) => {
      if (!ex || !Array.isArray(ex.sets)) return;
      ex.sets.forEach((s) => {
        if (!s || !s.completed) return;
        const reps = safeNonNegativeNum(s.reps, 0);
        const weight = safeNonNegativeNum(s.weightKg !== undefined ? s.weightKg : s.weight, 0);
        if (reps > 0 && weight > 0) {
          total += reps * weight;
        }
      });
    });
    return Math.round(total);
  }

  function computeStrengthVolume(exercises) {
    const manual = computeManualStrengthVolume(exercises);
    if (typeof Utils.calculateWorkoutVolume === 'function') {
      try {
        const res = Utils.calculateWorkoutVolume(exercises);
        const num = Number(res);
        if (Number.isFinite(num) && num >= 0) {
          // Si devuelve 0 cuando sí hay series completadas con peso/reps, usar el cálculo local
          return num === 0 && manual > 0 ? manual : Math.round(num);
        }
      } catch (_err) {
        return manual;
      }
    }
    return manual;
  }

  function computeElapsedMinutes(startedAt) {
    const startMs = typeof startedAt === 'number' ? startedAt : Date.parse(startedAt || '');
    if (!Number.isFinite(startMs)) return 0;
    return Math.max(1, Math.round((Date.now() - startMs) / 60000));
  }

  function markTrainingHabitsForDate(dateKey) {
    if (!Array.isArray(state.habits) || state.habits.length === 0) return 0;

    const trainingHabits = state.habits.filter(
      (h) => h && h.isTrainingHabit === true && h.active !== false
    );

    if (trainingHabits.length === 0) return 0;

    if (!state.habitLogs || typeof state.habitLogs !== 'object') {
      state.habitLogs = {};
    }

    const dayMap = { ...(state.habitLogs[dateKey] || {}) };
    let markedCount = 0;

    trainingHabits.forEach((h) => {
      if (!dayMap[h.id]) {
        dayMap[h.id] = true;
        markedCount += 1;
      }
    });

    if (Object.keys(dayMap).length > 0) {
      state.habitLogs[dateKey] = dayMap;
    }

    return markedCount;
  }


  /* ------------------------------------------------------------------------
   * 3.2 TICKER DE SESIÓN ACTIVA Y SINCRONIZACIÓN DE PESTAÑAS
   * --------------------------------------------------------------------- */
  function stopSessionTicker() {
    if (ui.sessionIntervalId !== null) {
      global.clearInterval(ui.sessionIntervalId);
      ui.sessionIntervalId = null;
    }
  }

  function updateSessionTick() {
    if (!state.activeSession) {
      stopSessionTicker();
      syncActiveSessionBar();
      return;
    }

    const elapsedText = formatElapsedCompact(state.activeSession.startedAt);
    const liveClockEl = document.getElementById('active-session-elapsed');
    if (liveClockEl) {
      liveClockEl.textContent = elapsedText;
    }
    syncActiveSessionBar();
  }

  function ensureSessionTicker() {
    if (!state.activeSession) {
      stopSessionTicker();
      return;
    }
    if (ui.sessionIntervalId === null) {
      ui.sessionIntervalId = global.setInterval(updateSessionTick, 1000);
    }
    updateSessionTick();
  }

function getWorkoutTabValue(el) {
    if (!el || !el.getAttribute) return '';
    return (
      el.getAttribute('data-wtab') ||
      el.getAttribute('data-tab') ||
      el.getAttribute('data-workout-tab') ||
      ''
    ).trim();
  }

  function syncWorkoutTabsUI(activeTab) {
    const current = activeTab || (ui.workoutTab || 'rutinas');
    ui.workoutTab = WORKOUT_TABS.has(current) ? current : 'rutinas';
    const tabsWrap = document.getElementById('workout-tabs');
    if (!tabsWrap) return;
    tabsWrap.querySelectorAll('[data-wtab], [data-tab], [data-workout-tab], [role="tab"]').forEach((el) => {
      const tabName = getWorkoutTabValue(el).toLowerCase();
      if (!tabName) return;
      const isCurrent = tabName === ui.workoutTab;
      el.classList.toggle('active', isCurrent);
      el.classList.toggle('is-active', isCurrent);
      el.setAttribute('aria-selected', isCurrent ? 'true' : 'false');
    });
  }

  function switchWorkoutTab(tabName) {
    const normalized = String(tabName || 'rutinas').trim().toLowerCase();
    ui.workoutTab = WORKOUT_TABS.has(normalized) ? normalized : 'rutinas';
    if (Charts && typeof Charts.hideAllTooltips === 'function') {
      Charts.hideAllTooltips();
    }
    syncWorkoutTabsUI();
    renderWorkoutView();
    syncActiveSessionBar();
  }

  /* ------------------------------------------------------------------------
   * 3.3 CRONÓMETRO DE DESCANSO FLOTANTE (#rest-timer-widget)
   * --------------------------------------------------------------------- */
  function formatClockMMSS(totalSeconds) {
    const safeSec = Math.max(0, Math.ceil(Number(totalSeconds) || 0));
    const mins = Math.floor(safeSec / 60);
    const secs = safeSec % 60;
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }

  function playRestTimerChime() {
    try {
      const AudioCtor = global.AudioContext || global.webkitAudioContext;
      if (!AudioCtor) return;
      if (!audioCtx) audioCtx = new AudioCtor();
      if (audioCtx.state === 'suspended') {
        audioCtx.resume().catch(() => {});
      }

      const now = audioCtx.currentTime;
      [0, 0.24].forEach((offset, idx) => {
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(idx === 0 ? 660 : 880, now + offset);
        gain.gain.setValueAtTime(0.001, now + offset);
        gain.gain.exponentialRampToValueAtTime(0.14, now + offset + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.2);
        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.start(now + offset);
        osc.stop(now + offset + 0.21);
      });
    } catch (_err) {
      // Sin audio disponible o bloqueado por el navegador; no interrumpir la UI
    }
  }

  function stopRestTimerInterval() {
    if (ui.restTimer.intervalId !== null) {
      global.clearInterval(ui.restTimer.intervalId);
      ui.restTimer.intervalId = null;
    }
  }

  function updateRestTimerUI() {
    const widget = document.getElementById('rest-timer-widget');
    if (widget) {
      widget.classList.toggle('hidden', !ui.restTimer.visible);
      widget.classList.toggle('finished', Boolean(ui.restTimer.finished));
    }

    const display = document.getElementById('rest-timer-display');
    if (display) {
      display.textContent = formatClockMMSS(ui.restTimer.remainingSec);
    }

    const progress = document.getElementById('rest-timer-progress');
    if (progress) {
      const total = Math.max(1, Number(ui.restTimer.durationSec) || 1);
      const ratio = Math.max(0, Math.min(1, ui.restTimer.remainingSec / total));
      const tag = String(progress.tagName || '').toLowerCase();

      if (tag === 'circle') {
        const r = Number(progress.getAttribute('r')) || 28;
        const circumference = 2 * Math.PI * r;
        progress.style.strokeDasharray = `${circumference.toFixed(2)}`;
        progress.style.strokeDashoffset = `${(circumference * (1 - ratio)).toFixed(2)}`;
      } else if (tag === 'progress') {
        progress.max = 100;
        progress.value = Math.round(ratio * 100);
      } else {
        progress.style.width = `${(ratio * 100).toFixed(1)}%`;
      }
    }

    const toggleBtn = document.getElementById('btn-timer-toggle');
    if (toggleBtn) {
      if (ui.restTimer.running) {
        toggleBtn.textContent = 'Pausar';
        toggleBtn.setAttribute('aria-pressed', 'true');
      } else if (ui.restTimer.finished || ui.restTimer.remainingSec <= 0) {
        toggleBtn.textContent = 'Reiniciar';
        toggleBtn.setAttribute('aria-pressed', 'false');
      } else {
        toggleBtn.textContent = 'Iniciar';
        toggleBtn.setAttribute('aria-pressed', 'false');
      }
    }

    document.querySelectorAll('#rest-timer-widget [data-preset]').forEach((btn) => {
      const presetVal = parseInt(btn.getAttribute('data-preset'), 10);
      const isMatch = presetVal === Math.round(ui.restTimer.durationSec);
      btn.classList.toggle('active', isMatch);
      btn.setAttribute('aria-pressed', isMatch ? 'true' : 'false');
    });
  }

  function tickRestTimer() {
    if (!ui.restTimer.running) {
      stopRestTimerInterval();
      return;
    }

    const targetEnd = Number(ui.restTimer.endTimeMs) || Date.now();
    const remaining = Math.max(0, Math.ceil((targetEnd - Date.now()) / 1000));
    ui.restTimer.remainingSec = remaining;

    if (remaining <= 0) {
      ui.restTimer.running = false;
      ui.restTimer.finished = true;
      ui.restTimer.endTimeMs = null;
      stopRestTimerInterval();
      updateRestTimerUI();
      playRestTimerChime();
      notifyUser('Descanso finalizado. ¡Siguiente serie!', 'success');
      return;
    }

    updateRestTimerUI();
  }

  function openRestTimer() {
    ui.restTimer.visible = true;
    updateRestTimerUI();
  }

  function closeRestTimer() {
    pauseRestTimer();
    ui.restTimer.visible = false;
    updateRestTimerUI();
  }

  function startRestTimer() {
    if (ui.restTimer.remainingSec <= 0) {
      ui.restTimer.remainingSec = ui.restTimer.durationSec;
    }
    ui.restTimer.visible = true;
    ui.restTimer.finished = false;
    ui.restTimer.running = true;
    ui.restTimer.endTimeMs = Date.now() + ui.restTimer.remainingSec * 1000;

    stopRestTimerInterval();
    ui.restTimer.intervalId = global.setInterval(tickRestTimer, 250);
    updateRestTimerUI();
  }

  function pauseRestTimer() {
    if (ui.restTimer.running && Number.isFinite(ui.restTimer.endTimeMs)) {
      ui.restTimer.remainingSec = Math.max(0, Math.ceil((ui.restTimer.endTimeMs - Date.now()) / 1000));
    }
    ui.restTimer.running = false;
    ui.restTimer.endTimeMs = null;
    stopRestTimerInterval();
    updateRestTimerUI();
  }

  function toggleRestTimer() {
    if (ui.restTimer.running) {
      pauseRestTimer();
    } else if (ui.restTimer.finished || ui.restTimer.remainingSec <= 0) {
      resetRestTimer();
      startRestTimer();
    } else {
      startRestTimer();
    }
  }

  function resetRestTimer() {
    stopRestTimerInterval();
    ui.restTimer.running = false;
    ui.restTimer.finished = false;
    ui.restTimer.endTimeMs = null;
    ui.restTimer.remainingSec = ui.restTimer.durationSec;
    updateRestTimerUI();
  }

  function adjustRestTimer(deltaSeconds) {
    const delta = Math.round(Number(deltaSeconds) || 0);
    const nextRemaining = Math.max(0, Math.min(3600, ui.restTimer.remainingSec + delta));
    ui.restTimer.remainingSec = nextRemaining;

    if (nextRemaining > ui.restTimer.durationSec) {
      ui.restTimer.durationSec = nextRemaining;
    } else if (nextRemaining > 0 && !ui.restTimer.running && ui.restTimer.finished) {
      ui.restTimer.finished = false;
    }

    if (ui.restTimer.running) {
      if (nextRemaining <= 0) {
        ui.restTimer.running = false;
        ui.restTimer.finished = true;
        ui.restTimer.endTimeMs = null;
        stopRestTimerInterval();
      } else {
        ui.restTimer.endTimeMs = Date.now() + nextRemaining * 1000;
      }
    }

    updateRestTimerUI();
  }

  function setRestPreset(seconds) {
    const clean = Math.max(10, Math.min(3600, Math.round(Number(seconds) || getDefaultRestSec())));
    stopRestTimerInterval();
    ui.restTimer.running = false;
    ui.restTimer.finished = false;
    ui.restTimer.endTimeMs = null;
    ui.restTimer.durationSec = clean;
    ui.restTimer.remainingSec = clean;
    updateRestTimerUI();
  }

  /* ------------------------------------------------------------------------
   * 3.4 INICIO, GESTIÓN, GUARDADO Y DESCARTE DE SESIÓN ACTIVA
   * --------------------------------------------------------------------- */
  function buildSessionExercisesFromRoutine(routine) {
    const list = Array.isArray(routine && routine.exercises) ? routine.exercises : [];
    const defaultRest = getDefaultRestSec();

    return list.map((ex) => {
      const targetSets = safePositiveInt(ex && (ex.targetSets !== undefined ? ex.targetSets : ex.sets), 3);
      const rawReps = ex && (ex.targetReps !== undefined ? ex.targetReps : ex.reps);
      const parsedReps = rawReps !== undefined && rawReps !== null && rawReps !== ''
        ? Math.max(0, parseInt(String(rawReps), 10) || 0)
        : '';
      const rawWeight = ex && (ex.targetWeightKg !== undefined ? ex.targetWeightKg : (ex.targetWeight !== undefined ? ex.targetWeight : ex.weightKg));
      const parsedWeight = rawWeight !== undefined && rawWeight !== null && rawWeight !== ''
        ? safeNonNegativeNum(rawWeight, 0)
        : '';

      const sets = [];
      for (let i = 0; i < Math.min(20, targetSets); i++) {
        sets.push({
          id: Utils.uid('set'),
          reps: parsedReps,
          weightKg: parsedWeight,
          completed: false
        });
      }

      return {
        id: Utils.uid('sex'),
        name: String((ex && ex.name) || 'Ejercicio').trim(),
        restSec: Math.max(10, Math.min(900, Math.round(Number(ex && ex.restSec) || defaultRest))),
        notes: String((ex && ex.notes) || '').trim(),
        sets
      };
    });
  }

  function applyNewActiveSession(newSession) {
    const previousState = Utils.deepClone(state);
    state.activeSession = newSession;

    const res = saveState({ silent: true });
    if (!res || !res.ok) {
      state = previousState;
      notifyUser('No se pudo iniciar la sesión. No se han guardado los cambios.', 'error');
      return false;
    }

    ui.workoutTab = 'sesion';
    ensureSessionTicker();
    if (ui.currentView !== 'entrenamiento') {
      navigateTo('entrenamiento');
    } else {
      syncWorkoutTabsUI();
      renderWorkoutView();
      syncActiveSessionBar();
    }
    return true;
  }

  function startWorkoutSession(routineId) {
    if (!Array.isArray(state.routines)) return;
    const routine = state.routines.find((r) => r && r.id === routineId);
    if (!routine) {
      notifyUser('No se encontró la rutina seleccionada.', 'warning');
      return;
    }

    const launch = () => {
      const type = routine.type === 'cardio' ? 'cardio' : 'strength';
      const newSession = {
        id: Utils.uid('ses'),
        routineId: routine.id,
        routineName: routine.name || routine.title || 'Rutina',
        title: routine.name || routine.title || 'Sesión',
        type,
        date: getTodayDateKey(),
        startedAt: new Date().toISOString(),
        isDemoRoutine: Boolean(routine.isDemo),
        exercises: type === 'strength' ? buildSessionExercisesFromRoutine(routine) : [],
        cardio: normalizeSessionCardio({
          activity: type === 'cardio' ? (routine.name || routine.title || 'Cardio') : '',
          durationMin: '',
          distanceKm: '',
          caloriesEst: '',
          avgHr: ''
        }),
        notes: ''
      };

      if (applyNewActiveSession(newSession)) {
        notifyUser(`Sesión iniciada: ${newSession.title}.`, 'success');
      }
    };

    if (state.activeSession) {
      const msg = `Ya tienes una sesión abierta ("${state.activeSession.title || 'Sesión activa'}"). ¿Quieres sustituirla y perder sus cambios no guardados?`;
      if (typeof showConfirm === 'function') {
        showConfirm('Sustituir sesión activa', msg, launch, { confirmLabel: 'Sustituir', danger: true });
      } else if (global.confirm(msg)) {
        launch();
      }
      return;
    }

    launch();
  }

  function startQuickSession(type = 'strength') {
    const cleanType = type === 'cardio' ? 'cardio' : 'strength';
    const launch = () => {
      const newSession = {
        id: Utils.uid('ses'),
        routineId: null,
        routineName: cleanType === 'cardio' ? 'Cardio libre' : 'Entreno libre',
        title: cleanType === 'cardio' ? 'Cardio libre' : 'Entrenamiento libre',
        type: cleanType,
        date: getTodayDateKey(),
        startedAt: new Date().toISOString(),
        isDemoRoutine: false,
        exercises: [],
        cardio: normalizeSessionCardio({}),
        notes: ''
      };

      if (applyNewActiveSession(newSession)) {
        notifyUser('Sesión rápida iniciada.', 'success');
      }
    };

    if (state.activeSession) {
      const msg = `Ya tienes una sesión abierta ("${state.activeSession.title || 'Sesión activa'}"). ¿Quieres sustituirla?`;
      if (typeof showConfirm === 'function') {
        showConfirm('Sustituir sesión activa', msg, launch, { confirmLabel: 'Sustituir', danger: true });
      } else if (global.confirm(msg)) {
        launch();
      }
      return;
    }

    launch();
  }

  function parseSessionSetInput(inputEl, field) {
    if (inputEl && inputEl.validity && inputEl.validity.badInput) {
      return {
        ok: false,
        error: field === 'reps' ? 'Las repeticiones deben ser un número válido.' : 'El peso debe ser un número válido.'
      };
    }
    const raw = String(inputEl ? inputEl.value : '').trim();
    if (raw === '') return { ok: true, value: '' };
    const normalized = raw.replace(',', '.');
    if (field === 'reps') {
      const numericReps = Number(normalized);
      if (!Number.isFinite(numericReps) || !Number.isInteger(numericReps)) {
        return { ok: false, error: 'Las repeticiones deben ser un número entero válido.' };
      }
      const res = Validation.number(normalized, {
        label: 'Las repeticiones', required: false, min: 0, max: 200,
        allowFloat: false, emptyAsNull: true
      });
      if (!res.ok) return res;
      return { ok: true, value: res.value === null ? '' : res.value };
    }
    const res = Validation.number(normalized, {
      label: 'El peso', required: false, min: 0, max: 1000,
      allowFloat: true, emptyAsNull: true
    });
    if (!res.ok) return res;
    return { ok: true, value: res.value === null ? '' : Math.round(res.value * 100) / 100 };
  }

  /** Sincroniza cualquier valor todavía enfocado en los campos de la sesión activa antes de guardar. */
  function flushActiveSessionInputs(targetSession = state.activeSession) {
    const container = document.getElementById('workout-content');
    const errors = [];
    if (!targetSession || !container) {
      return { ok: true, errors };
    }

    const titleInput = container.querySelector('#active-session-title');
    if (titleInput) {
      const cleanTitle = String(titleInput.value || '').trim();
      if (cleanTitle) targetSession.title = cleanTitle.slice(0, 100);
    }

    const notesInput = container.querySelector('#active-session-notes');
    if (notesInput) {
      targetSession.notes = String(notesInput.value || '').trim().slice(0, 500);
    }

    const cardioAct = container.querySelector('#active-cardio-activity');
    const cardioMin = container.querySelector('#active-cardio-duration');
    const cardioDist = container.querySelector('#active-cardio-distance');
    const cardioCal = container.querySelector('#active-cardio-calories');
    const cardioHr = container.querySelector('#active-cardio-hr');

    if (cardioAct || cardioMin || cardioDist || cardioCal || cardioHr) {
      const baseCardio = targetSession.cardio && typeof targetSession.cardio === 'object'
        ? targetSession.cardio
        : {};
      targetSession.cardio = normalizeSessionCardio({
        activity: cardioAct ? cardioAct.value : baseCardio.activity,
        durationMin: cardioMin ? cardioMin.value : baseCardio.durationMin,
        distanceKm: cardioDist ? cardioDist.value : baseCardio.distanceKm,
        caloriesEst: cardioCal ? cardioCal.value : baseCardio.caloriesEst,
        avgHr: cardioHr ? cardioHr.value : baseCardio.avgHr
      });
    }

    if (Array.isArray(targetSession.exercises)) {
      container.querySelectorAll('[data-ses-set-field]').forEach((input) => {
        const exId = input.getAttribute('data-ex-id');
        const setId = input.getAttribute('data-set-id');
        const field = input.getAttribute('data-ses-set-field');
        const ex = targetSession.exercises.find((e) => e && e.id === exId);
        if (!ex || !Array.isArray(ex.sets)) return;
        const setObj = ex.sets.find((s) => s && s.id === setId);
        if (!setObj) return;
        if (field !== 'reps' && field !== 'weightKg') return;

        const parsed = parseSessionSetInput(input, field);
        if (parsed.ok) {
          input.classList.remove('input-invalid');
          input.removeAttribute('aria-invalid');
          input.removeAttribute('title');
          setObj[field] = parsed.value;
        } else {
          input.classList.add('input-invalid');
          input.setAttribute('aria-invalid', 'true');
          input.setAttribute('title', parsed.error);
          errors.push({ input, exId, setId, field, message: parsed.error });
        }
      });
    }

    return { ok: errors.length === 0, errors };
  }

function mutateActiveSession(mutator, options = {}) {
    const {
      rerender = false,
      syncInputs = true,
      allowInvalidSets = false,
      ignoreExId = null,
      ignoreSetId = null,
      errorMsg = 'No se pudo guardar la sesión activa.'
    } = options;

    if (!state.activeSession) return false;
    const previousState = Utils.deepClone(state);
    let syncRes = { ok: true, errors: [] };

    if (syncInputs) {
      syncRes = flushActiveSessionInputs(state.activeSession);
      if (!syncRes.ok && !allowInvalidSets) {
        state = previousState;
        notifyUser(syncRes.errors[0].message, 'warning');
        updateActiveSessionLiveMetrics();
        return false;
      }
    }

    if (typeof mutator === 'function') {
      mutator(state.activeSession);
    }

    const res = saveState({ silent: true });
    if (!res || !res.ok) {
      state = previousState;
      notifyUser(errorMsg, 'error');
      if (rerender) renderWorkoutView();
      syncActiveSessionBar();
      return false;
    }

    if (rerender) {
      renderWorkoutView();
    } else {
      updateActiveSessionLiveMetrics();
    }
    syncActiveSessionBar();

    if (allowInvalidSets && !syncRes.ok) {
      const remainingInvalid = syncRes.errors.filter((err) => {
        if (ignoreExId && err.exId === ignoreExId) return false;
        if (ignoreSetId && err.setId === ignoreSetId) return false;
        return true;
      });
      if (remainingInvalid.length > 0) {
        notifyUser('Se mantuvo el último valor válido en las series con datos incorrectos.', 'warning');
      }
    }

    return true;
  }

function updateActiveSessionLiveMetrics() {
    const session = state.activeSession;
    if (!session) return;
    const setsEl = document.getElementById('active-session-sets-count');
    const volEl = document.getElementById('active-session-volume');
    const { completed, total } = countSessionSets(session);
    if (setsEl) setsEl.textContent = `${completed}/${total}`;
    if (volEl) volEl.textContent = `${formatNumberEs(computeStrengthVolume(session.exercises), 0)} kg`;
  }

  function openAddSessionExerciseModal() {
    if (!state.activeSession || typeof openModal !== 'function') return;

    const defaultRest = getDefaultRestSec();
    const html =
      `<form class="form" id="ses-add-ex-form" novalidate>` +
      `<div class="form-group">` +
      `<label class="form-label" for="ses-ex-name">Nombre del ejercicio</label>` +
      `<input class="form-control" id="ses-ex-name" name="name" type="text" maxlength="80" required placeholder="Ej.: Press banca, Sentadilla, Dominadas">` +
      `</div>` +
      `<div class="form-row-2">` +
      `<div class="form-group">` +
      `<label class="form-label" for="ses-ex-sets">Series iniciales</label>` +
      `<input class="form-control" id="ses-ex-sets" name="sets" type="number" min="1" max="15" step="1" value="3">` +
      `</div>` +
      `<div class="form-group">` +
      `<label class="form-label" for="ses-ex-reps">Repeticiones orientativas</label>` +
      `<input class="form-control" id="ses-ex-reps" name="reps" type="number" min="0" max="200" step="1" placeholder="Opcional">` +
      `</div>` +
      `</div>` +
      `<div class="form-row-2">` +
      `<div class="form-group">` +
      `<label class="form-label" for="ses-ex-weight">Peso inicial (kg)</label>` +
      `<input class="form-control" id="ses-ex-weight" name="weightKg" type="number" min="0" max="1000" step="0.5" placeholder="Opcional">` +
      `</div>` +
      `<div class="form-group">` +
      `<label class="form-label" for="ses-ex-rest">Descanso (seg)</label>` +
      `<input class="form-control" id="ses-ex-rest" name="restSec" type="number" min="10" max="900" step="5" value="${defaultRest}">` +
      `</div>` +
      `</div>` +
      `<div class="row-wrap" style="justify-content:flex-end;margin-top:0.5rem;">` +
      `<button type="button" class="btn btn-ghost" id="btn-ses-ex-cancel">Cancelar</button>` +
      `<button type="submit" class="btn btn-primary">Añadir ejercicio</button>` +
      `</div>` +
      `</form>`;

    openModal('Añadir ejercicio a la sesión', html);

    const form = document.getElementById('ses-add-ex-form');
    const cancelBtn = document.getElementById('btn-ses-ex-cancel');
    if (cancelBtn && typeof closeModal === 'function') {
      cancelBtn.addEventListener('click', closeModal);
    }
    if (!form) return;

    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const fd = new FormData(form);
      const errors = {};

      const nameRes = Validation.text(fd.get('name'), { label: 'El ejercicio', required: true, minLen: 1, maxLen: 80 });
      if (!nameRes.ok) errors.name = nameRes.error;

      const setsRes = Validation.number(fd.get('sets'), { label: 'Las series', required: true, min: 1, max: 15, allowFloat: false });
      if (!setsRes.ok) errors.sets = setsRes.error;

      const repsRes = Validation.number(fd.get('reps'), { label: 'Las repeticiones', required: false, min: 0, max: 200, allowFloat: false, emptyAsNull: true });
      if (!repsRes.ok) errors.reps = repsRes.error;

      const weightRes = Validation.number(fd.get('weightKg'), { label: 'El peso', required: false, min: 0, max: 1000, emptyAsNull: true });
      if (!weightRes.ok) errors.weightKg = weightRes.error;

      const restRes = Validation.number(fd.get('restSec'), { label: 'El descanso', required: true, min: 10, max: 900, allowFloat: false });
      if (!restRes.ok) errors.restSec = restRes.error;

      if (Object.keys(errors).length > 0) {
        applyInlineFormErrors(form, errors);
        return;
      }

      const ok = mutateActiveSession((session) => {
        if (!Array.isArray(session.exercises)) session.exercises = [];
        const newSets = [];
        for (let i = 0; i < setsRes.value; i++) {
          newSets.push({
            id: Utils.uid('set'),
            reps: repsRes.value === null ? '' : repsRes.value,
            weightKg: weightRes.value === null ? '' : weightRes.value,
            completed: false
          });
        }
        session.exercises.push({
          id: Utils.uid('sex'),
          name: nameRes.value,
          restSec: restRes.value,
          notes: '',
          sets: newSets
        });
      }, { rerender: true, syncInputs: true });

      if (ok && typeof closeModal === 'function') {
        closeModal();
      }
    });
  }

function finishActiveSession() {
    if (!state.activeSession) return;

    // Inspeccionar sobre una copia para no mutar state si hay errores o se cancela la confirmación
    const previewSession = Utils.deepClone(state.activeSession);
    const previewSync = flushActiveSessionInputs(previewSession);
    if (!previewSync.ok) {
      notifyUser(previewSync.errors[0].message || 'Corrige los valores inválidos en las series antes de finalizar.', 'warning');
      if (previewSync.errors[0].input) previewSync.errors[0].input.focus();
      return;
    }

    const { completed: completedSets } = countSessionSets(previewSession);
    const previewCardio = normalizeSessionCardio(previewSession.cardio);
    const hasCardioData = Boolean(
      previewCardio.durationMin ||
      previewCardio.distanceKm ||
      previewCardio.caloriesEst ||
      previewCardio.avgHr ||
      previewCardio.activity
    );

    const commitFinish = () => {
      if (!state.activeSession) return;
      const previousState = Utils.deepClone(state);

      // Sincronizar y validar dentro de la transacción ya respaldada en previousState
      const syncRes = flushActiveSessionInputs(state.activeSession);
      if (!syncRes.ok) {
        state = previousState;
        notifyUser(syncRes.errors[0].message || 'Corrige los valores inválidos en las series antes de finalizar.', 'warning');
        if (syncRes.errors[0].input) syncRes.errors[0].input.focus();
        return;
      }

      const current = state.activeSession;
      const logDate = parseDateKeyLocal(current.date) ? current.date : getTodayDateKey();
      const cleanedExercises = (Array.isArray(current.exercises) ? current.exercises : [])
        .map((ex) => ({
          id: ex.id || Utils.uid('sex'),
          name: String(ex.name || 'Ejercicio').trim(),
          restSec: Math.max(10, Math.min(900, Math.round(Number(ex.restSec) || getDefaultRestSec()))),
          notes: String(ex.notes || '').trim(),
          sets: (Array.isArray(ex.sets) ? ex.sets : []).map(normalizeSessionSet)
        }))
        .filter((ex) => ex.sets.length > 0);

      const cleanedCardio = normalizeSessionCardio(current.cardio);
      const hasAnyCardio = Boolean(
        cleanedCardio.durationMin || cleanedCardio.distanceKm || cleanedCardio.caloriesEst || cleanedCardio.avgHr
      );
      const totalVolumeKg = computeStrengthVolume(cleanedExercises);

      const elapsedMin = computeElapsedMinutes(current.startedAt);
      const finalDurationMin = current.type === 'cardio' && cleanedCardio.durationMin
        ? Math.max(1, Math.round(Number(cleanedCardio.durationMin)))
        : elapsedMin;

      const workoutLog = {
        id: Utils.uid('wlog'),
        date: logDate,
        title: String(current.title || current.routineName || 'Entrenamiento').trim(),
        routineId: current.isDemoRoutine ? null : (current.routineId || null),
        routineName: String(current.routineName || '').trim(),
        type: current.type === 'cardio' ? 'cardio' : 'strength',
        durationMin: finalDurationMin,
        totalVolumeKg,
        exercises: cleanedExercises,
        cardio: (current.type === 'cardio' || hasAnyCardio)
          ? {
              activity: cleanedCardio.activity || (current.type === 'cardio' ? (current.title || 'Cardio') : 'Cardio adicional'),
              durationMin: cleanedCardio.durationMin === '' ? 0 : Number(cleanedCardio.durationMin),
              distanceKm: cleanedCardio.distanceKm === '' ? 0 : Number(cleanedCardio.distanceKm),
              caloriesEst: cleanedCardio.caloriesEst === '' ? 0 : Number(cleanedCardio.caloriesEst),
              avgHr: cleanedCardio.avgHr === '' ? 0 : Number(cleanedCardio.avgHr)
            }
          : null,
        notes: String(current.notes || '').trim(),
        isDemo: false
      };

      if (!Array.isArray(state.workoutLogs)) state.workoutLogs = [];
      state.workoutLogs.push(workoutLog);
      state.activeSession = null;

      const autoMarkedHabits = markTrainingHabitsForDate(logDate);

      const res = saveState({ silent: true });
      if (!res || !res.ok) {
        state = previousState;
        notifyUser('No se pudo guardar el entrenamiento. La sesión sigue abierta sin cambios sin persistir.', 'error');
        return;
      }

      stopSessionTicker();
      syncActiveSessionBar();
      ui.workoutTab = 'historial';
      syncWorkoutTabsUI();
      renderWorkoutView();
      if (ui.currentView === 'inicio') renderDashboard();

      const habitNote = autoMarkedHabits > 0
        ? ` · ${autoMarkedHabits} hábito${autoMarkedHabits === 1 ? '' : 's'} de entrenamiento marcado${autoMarkedHabits === 1 ? '' : 's'}.`
        : '';
      notifyUser(`Entrenamiento guardado (${finalDurationMin} min${totalVolumeKg > 0 ? ` · ${formatNumberEs(totalVolumeKg, 0)} kg` : ''})${habitNote}`, 'success');
    };

    if (previewSession.type === 'strength' && completedSets === 0 && !hasCardioData) {
      const msg = 'No has marcado ninguna serie como completada ni has registrado datos de cardio. ¿Quieres guardar la sesión igualmente?';
      if (typeof showConfirm === 'function') {
        showConfirm('Guardar sesión vacía', msg, commitFinish, { confirmLabel: 'Guardar igualmente', danger: false });
      } else if (global.confirm(msg)) {
        commitFinish();
      }
      return;
    }

    commitFinish();
  }

function discardActiveSession() {
    if (!state.activeSession) return;
    const title = state.activeSession.title || 'Sesión activa';

    const performDiscard = () => {
      const previousState = Utils.deepClone(state);
      state.activeSession = null;

      const res = saveState({ silent: true });
      if (!res || !res.ok) {
        state = previousState;
        notifyUser('No se pudo descartar la sesión.', 'error');
        return;
      }

      stopSessionTicker();
      syncActiveSessionBar();
      ui.workoutTab = 'rutinas';
      syncWorkoutTabsUI();
      renderWorkoutView();
      notifyUser('Sesión descartada.', 'info');
    };

    const msg = `¿Seguro que quieres descartar "${title}"? Se perderá el progreso de esta sesión.`;
    if (typeof showConfirm === 'function') {
      showConfirm('Descartar sesión', msg, performDiscard, { confirmLabel: 'Descartar', danger: true });
    } else if (global.confirm(msg)) {
      performDiscard();
    }
  }

  /* ------------------------------------------------------------------------
   * 3.5 CRUD DE RUTINAS (CON CONSTRUCTOR DINÁMICO DE EJERCICIOS)
   * --------------------------------------------------------------------- */
  function buildRoutineExerciseRowHtml(ex = {}) {
    const restVal = ex.restSec !== undefined && ex.restSec !== '' ? ex.restSec : getDefaultRestSec();
    return (
      `<div class="card mb-xs" data-routine-ex-row style="padding:0.75rem;background:rgba(13,20,32,0.75);">` +
      `<div class="row-between mb-xs" style="gap:0.5rem;">` +
      `<input class="form-control" type="text" data-rx-field="name" maxlength="80" placeholder="Nombre del ejercicio" value="${Utils.escapeHtml(ex.name || '')}" style="flex:1;">` +
      `<button type="button" class="btn btn-ghost btn-sm" data-rx-remove title="Quitar ejercicio" aria-label="Quitar ejercicio">×</button>` +
      `</div>` +
      `<div style="display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:0.45rem;">` +
      `<label class="stack-xs" style="gap:0.15rem;"><span class="text-xs text-secondary">Series</span><input class="form-control" type="number" min="1" max="20" step="1" data-rx-field="targetSets" value="${Utils.escapeHtml(ex.targetSets !== undefined ? ex.targetSets : 3)}"></label>` +
      `<label class="stack-xs" style="gap:0.15rem;"><span class="text-xs text-secondary">Reps</span><input class="form-control" type="number" min="0" max="200" step="1" data-rx-field="targetReps" placeholder="-" value="${Utils.escapeHtml(ex.targetReps !== undefined && ex.targetReps !== null ? ex.targetReps : '')}"></label>` +
      `<label class="stack-xs" style="gap:0.15rem;"><span class="text-xs text-secondary">Kg</span><input class="form-control" type="number" min="0" max="1000" step="0.5" data-rx-field="targetWeightKg" placeholder="-" value="${Utils.escapeHtml(ex.targetWeightKg !== undefined && ex.targetWeightKg !== null ? ex.targetWeightKg : '')}"></label>` +
      `<label class="stack-xs" style="gap:0.15rem;"><span class="text-xs text-secondary">Desc.(s)</span><input class="form-control" type="number" min="10" max="900" step="5" data-rx-field="restSec" value="${Utils.escapeHtml(restVal)}"></label>` +
      `</div>` +
      `</div>`
    );
  }

  function openRoutineModal(routineId = null) {
    if (typeof openModal !== 'function') {
      notifyUser('El sistema de modales aún no está disponible.', 'warning');
      return;
    }

    const existing = routineId && Array.isArray(state.routines)
      ? state.routines.find((r) => r && r.id === routineId)
      : null;
    const isEdit = Boolean(existing);
    const defaultType = existing && existing.type === 'cardio' ? 'cardio' : 'strength';
    const selectedDays = new Set(existing ? getRoutineDays(existing) : []);
    const initialExercises = existing && Array.isArray(existing.exercises) && existing.exercises.length > 0
      ? existing.exercises
      : [];

    const dayButtonsHtml = DAY_ORDER_ES.map((day) => {
      const active = selectedDays.has(day.dow);
      return `<button type="button" class="day-toggle${active ? ' active' : ''}" data-routine-dow="${day.dow}" aria-pressed="${active ? 'true' : 'false'}" title="${day.long}">${day.short}</button>`;
    }).join('');

    const html =
      `<form class="form" id="routine-form" novalidate>` +
      `<div class="form-row-2">` +
      `<div class="form-group">` +
      `<label class="form-label" for="rt-name">Nombre de la rutina</label>` +
      `<input class="form-control" id="rt-name" name="name" type="text" maxlength="80" required placeholder="Ej.: Torso A, Pierna, Running suave" value="${Utils.escapeHtml(existing ? (existing.name || existing.title || '') : '')}">` +
      `</div>` +
      `<div class="form-group">` +
      `<label class="form-label" for="rt-type">Tipo</label>` +
      `<select class="form-control" id="rt-type" name="type">` +
      `<option value="strength"${defaultType === 'strength' ? ' selected' : ''}>Fuerza</option>` +
      `<option value="cardio"${defaultType === 'cardio' ? ' selected' : ''}>Cardio</option>` +
      `</select>` +
      `</div>` +
      `</div>` +
      `<div class="form-group">` +
      `<span class="form-label">Días programados (opcional)</span>` +
      `<div class="day-selector" id="rt-days-selector">${dayButtonsHtml}</div>` +
      `</div>` +
      `<div class="form-group">` +
      `<label class="form-label" for="rt-notes">Notas (opcional)</label>` +
      `<textarea class="form-control" id="rt-notes" name="notes" rows="2" maxlength="300" placeholder="Enfoque, progresión o recordatorios...">${Utils.escapeHtml(existing && existing.notes ? existing.notes : '')}</textarea>` +
      `</div>` +
      `<div class="form-group${defaultType === 'cardio' ? ' hidden' : ''}" id="rt-exercises-section">` +
      `<div class="row-between mb-xs">` +
      `<span class="form-label" style="margin:0;">Ejercicios de la rutina</span>` +
      `<button type="button" class="btn btn-secondary btn-sm" id="btn-rt-add-ex">+ Añadir ejercicio</button>` +
      `</div>` +
      `<div id="rt-exercises-list">${initialExercises.map(buildRoutineExerciseRowHtml).join('')}</div>` +
      `<span class="form-hint">Puedes añadir ejercicios ahora o sobre la marcha durante la sesión.</span>` +
      `</div>` +
      `<div class="row-wrap" style="justify-content:flex-end;margin-top:0.5rem;">` +
      `<button type="button" class="btn btn-ghost" id="btn-rt-cancel">Cancelar</button>` +
      `<button type="submit" class="btn btn-primary">${isEdit ? 'Guardar cambios' : 'Crear rutina'}</button>` +
      `</div>` +
      `</form>`;

    openModal(isEdit ? 'Editar rutina' : 'Nueva rutina', html);

    const form = document.getElementById('routine-form');
    const typeSelect = document.getElementById('rt-type');
    const exSection = document.getElementById('rt-exercises-section');
    const exList = document.getElementById('rt-exercises-list');
    const addExBtn = document.getElementById('btn-rt-add-ex');
    const cancelBtn = document.getElementById('btn-rt-cancel');

    if (cancelBtn && typeof closeModal === 'function') {
      cancelBtn.addEventListener('click', closeModal);
    }

    if (typeSelect && exSection) {
      typeSelect.addEventListener('change', () => {
        exSection.classList.toggle('hidden', typeSelect.value === 'cardio');
      });
    }

    if (form) {
      form.querySelectorAll('[data-routine-dow]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const dow = parseInt(btn.getAttribute('data-routine-dow'), 10);
          if (selectedDays.has(dow)) selectedDays.delete(dow);
          else selectedDays.add(dow);
          const isActive = selectedDays.has(dow);
          btn.classList.toggle('active', isActive);
          btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
        });
      });

      const bindRemoveButtons = () => {
        if (!exList) return;
        exList.querySelectorAll('[data-rx-remove]').forEach((btn) => {
          if (btn.dataset.bbBound) return;
          btn.dataset.bbBound = '1';
          btn.addEventListener('click', () => {
            const row = btn.closest('[data-routine-ex-row]');
            if (row) row.remove();
          });
        });
      };
      bindRemoveButtons();

      if (addExBtn && exList) {
        addExBtn.addEventListener('click', () => {
          exList.insertAdjacentHTML('beforeend', buildRoutineExerciseRowHtml({}));
          bindRemoveButtons();
          const lastNameInput = exList.querySelector('[data-routine-ex-row]:last-child [data-rx-field="name"]');
          if (lastNameInput) lastNameInput.focus();
        });
      }

      form.addEventListener('submit', (event) => {
        event.preventDefault();
        const fd = new FormData(form);
        const errors = {};

        const nameRes = Validation.text(fd.get('name'), { label: 'El nombre de la rutina', required: true, minLen: 1, maxLen: 80 });
        if (!nameRes.ok) errors.name = nameRes.error;

        const notesRes = Validation.text(fd.get('notes'), { label: 'Las notas', required: false, minLen: 0, maxLen: 300 });
        if (!notesRes.ok) errors.notes = notesRes.error;

        if (Object.keys(errors).length > 0) {
          applyInlineFormErrors(form, errors);
          return;
        }

        const type = fd.get('type') === 'cardio' ? 'cardio' : 'strength';
        const parsedExercises = [];

        if (type === 'strength' && exList) {
          let exerciseError = '';
          exList.querySelectorAll('[data-routine-ex-row]').forEach((row, idx) => {
            const exName = String((row.querySelector('[data-rx-field="name"]') || {}).value || '').trim();
            if (!exName) {
              exerciseError = `Indica el nombre del ejercicio #${idx + 1} o elimínalo.`;
              return;
            }
            const setsVal = safePositiveInt((row.querySelector('[data-rx-field="targetSets"]') || {}).value, 3);
            const repsVal = safeOptionalNumber((row.querySelector('[data-rx-field="targetReps"]') || {}).value);
            const weightVal = safeOptionalNumber((row.querySelector('[data-rx-field="targetWeightKg"]') || {}).value);
            const restVal = Math.max(10, Math.min(900, Math.round(safeNonNegativeNum((row.querySelector('[data-rx-field="restSec"]') || {}).value, getDefaultRestSec()))));

            parsedExercises.push({
              id: Utils.uid('rex'),
              name: exName.slice(0, 80),
              targetSets: Math.min(20, setsVal),
              targetReps: repsVal === null ? '' : Math.min(200, Math.round(repsVal)),
              targetWeightKg: weightVal === null ? '' : Math.min(1000, weightVal),
              restSec: restVal,
              notes: ''
            });
          });

          if (exerciseError) {
            notifyUser(exerciseError, 'warning');
            return;
          }
        }

        const daysOfWeek = Array.from(selectedDays).sort((a, b) => a - b);
        const previousState = Utils.deepClone(state);
        if (!Array.isArray(state.routines)) state.routines = [];

        if (isEdit) {
          const target = state.routines.find((r) => r && r.id === routineId);
          if (!target) {
            state = previousState;
            notifyUser('La rutina ya no existe.', 'warning');
            if (typeof closeModal === 'function') closeModal();
            renderWorkoutView();
            return;
          }
          target.name = nameRes.value;
          target.type = type;
          target.daysOfWeek = daysOfWeek;
          target.notes = notesRes.value;
          target.exercises = parsedExercises;
          target.isActive = true;
          target.isDemo = false; // Proteger edición manual al limpiar datos Demo
        } else {
          state.routines.push({
            id: Utils.uid('rt'),
            name: nameRes.value,
            type,
            daysOfWeek,
            notes: notesRes.value,
            exercises: parsedExercises,
            isActive: true,
            isDemo: false
          });
        }

        const res = saveState({ silent: true });
        if (!res || !res.ok) {
          state = previousState;
          notifyUser('No se pudo guardar la rutina. No se han aplicado cambios.', 'error');
          return;
        }

        if (typeof closeModal === 'function') closeModal();
        notifyUser(isEdit ? 'Rutina actualizada.' : 'Rutina creada.', 'success');
        renderWorkoutView();
        if (ui.currentView === 'inicio') renderDashboard();
      });
    }
  }

  function deleteRoutine(routineId) {
    if (!Array.isArray(state.routines)) return;
    const target = state.routines.find((r) => r && r.id === routineId);
    if (!target) return;

    const performDelete = () => {
      const previousState = Utils.deepClone(state);
      state.routines = state.routines.filter((r) => r && r.id !== routineId);
      const res = saveState({ silent: true });
      if (!res || !res.ok) {
        state = previousState;
        notifyUser('No se pudo eliminar la rutina.', 'error');
        return;
      }
      notifyUser('Rutina eliminada.', 'info');
      renderWorkoutView();
      if (ui.currentView === 'inicio') renderDashboard();
    };

    const msg = `¿Quieres eliminar la rutina "${target.name || target.title || 'Rutina'}"? El historial previo no se borrará.`;
    if (typeof showConfirm === 'function') {
      showConfirm('Eliminar rutina', msg, performDelete, { confirmLabel: 'Eliminar', danger: true });
    } else if (global.confirm(msg)) {
      performDelete();
    }
  }

  /* ------------------------------------------------------------------------
   * 3.6 HISTORIAL DE ENTRENAMIENTOS (DETALLE, EDICIÓN Y ELIMINACIÓN)
   * --------------------------------------------------------------------- */
  function deleteWorkoutLog(logId) {
    if (!Array.isArray(state.workoutLogs)) return;
    const target = state.workoutLogs.find((w) => w && w.id === logId);
    if (!target) return;

    const performDelete = () => {
      const previousState = Utils.deepClone(state);
      state.workoutLogs = state.workoutLogs.filter((w) => w && w.id !== logId);
      const res = saveState({ silent: true });
      if (!res || !res.ok) {
        state = previousState;
        notifyUser('No se pudo eliminar la sesión del historial.', 'error');
        return;
      }
      if (typeof closeModal === 'function') closeModal();
      notifyUser('Entrenamiento eliminado del historial.', 'info');
      renderWorkoutView();
      if (ui.currentView === 'inicio') renderDashboard();
    };

    const msg = `¿Eliminar "${target.title || 'este entrenamiento'}" (${formatShortDateEs(target.date)})?`;
    if (typeof showConfirm === 'function') {
      showConfirm('Eliminar entrenamiento', msg, performDelete, { confirmLabel: 'Eliminar', danger: true });
    } else if (global.confirm(msg)) {
      performDelete();
    }
  }

  function openWorkoutDetailModal(logId) {
    if (typeof openModal !== 'function' || !Array.isArray(state.workoutLogs)) return;
    const existing = state.workoutLogs.find((w) => w && w.id === logId);
    if (!existing) {
      notifyUser('No se encontró la sesión solicitada.', 'warning');
      return;
    }

    const cardio = normalizeSessionCardio(existing.cardio);
    const displayPositiveOrEmpty = (val) => (val !== '' && Number(val) > 0 ? val : '');
    const exercises = Array.isArray(existing.exercises) ? existing.exercises : [];

    const exercisesHtml = exercises.length > 0
      ? `<div class="stack-sm mt-xs">` +
        exercises.map((ex, exIdx) => {
          const sets = Array.isArray(ex.sets) ? ex.sets : [];
          return (
            `<div class="card" style="padding:0.75rem;background:rgba(13,20,32,0.7);" data-log-ex-idx="${exIdx}">` +
            `<strong class="text-sm text-primary">${Utils.escapeHtml(ex.name || `Ejercicio ${exIdx + 1}`)}</strong>` +
            `<div class="stack-xs mt-xs">` +
            sets.map((s, sIdx) => {
              const normSet = normalizeSessionSet(s);
              return (
                `<div style="display:grid;grid-template-columns:42px 1fr 1fr auto;gap:0.45rem;align-items:center;" data-log-set-row data-ex-idx="${exIdx}" data-set-idx="${sIdx}">` +
                `<span class="text-xs text-secondary">#${sIdx + 1}</span>` +
                `<input class="form-control" type="number" min="0" max="200" step="1" inputmode="numeric" data-ls-field="reps" placeholder="Reps" value="${Utils.escapeHtml(normSet.reps)}">` +
                `<input class="form-control" type="number" min="0" max="1000" step="0.5" inputmode="decimal" data-ls-field="weightKg" placeholder="kg" value="${Utils.escapeHtml(normSet.weightKg)}">` +
                `<label class="row-wrap" style="gap:0.25rem;cursor:pointer;" title="Completada"><input type="checkbox" data-ls-field="completed"${normSet.completed ? ' checked' : ''}><span class="text-xs text-secondary">OK</span></label>` +
                `</div>`
              );
            }).join('') +
            `</div>` +
            `</div>`
          );
        }).join('') +
        `</div>`
      : '';

    const html =
      `<form class="form" id="workout-log-edit-form" novalidate>` +
      (existing.isDemo ? `<div class="estimate-note">Registro marcado como <strong>DEMO</strong>. Si guardas cambios, pasará a ser un registro personal protegido.</div>` : '') +
      `<div class="form-row-2">` +
      `<div class="form-group">` +
      `<label class="form-label" for="wl-title">Título</label>` +
      `<input class="form-control" id="wl-title" name="title" type="text" maxlength="100" required value="${Utils.escapeHtml(existing.title || existing.routineName || '')}">` +
      `</div>` +
      `<div class="form-group">` +
      `<label class="form-label" for="wl-date">Fecha</label>` +
      `<input class="form-control" id="wl-date" name="date" type="date" required value="${Utils.escapeHtml(existing.date || getTodayDateKey())}">` +
      `</div>` +
      `</div>` +
      `<div class="form-row-2">` +
      `<div class="form-group">` +
      `<label class="form-label" for="wl-type">Tipo</label>` +
      `<select class="form-control" id="wl-type" name="type">` +
      `<option value="strength"${existing.type !== 'cardio' ? ' selected' : ''}>Fuerza</option>` +
      `<option value="cardio"${existing.type === 'cardio' ? ' selected' : ''}>Cardio</option>` +
      `</select>` +
      `</div>` +
      `<div class="form-group">` +
      `<label class="form-label" for="wl-duration">Duración (min)</label>` +
      `<input class="form-control" id="wl-duration" name="durationMin" type="number" min="0" max="1440" step="1" inputmode="numeric" value="${Utils.escapeHtml(existing.durationMin !== undefined ? existing.durationMin : '')}">` +
      `</div>` +
      `</div>` +
      `<div class="card" style="padding:0.75rem;background:rgba(13,20,32,0.55);">` +
      `<span class="form-label mb-xs" style="display:block;">Datos de cardio (opcional)</span>` +
      `<div class="form-row-2">` +
      `<div class="form-group"><input class="form-control" name="cardioActivity" type="text" maxlength="60" placeholder="Actividad (correr, bici...)" value="${Utils.escapeHtml(cardio.activity)}"></div>` +
      `<div class="form-group"><input class="form-control" name="cardioDistanceKm" type="number" min="0" max="500" step="0.01" inputmode="decimal" placeholder="Distancia (km)" value="${Utils.escapeHtml(displayPositiveOrEmpty(cardio.distanceKm))}"></div>` +
      `<div class="form-group"><input class="form-control" name="cardioCaloriesEst" type="number" min="0" max="10000" step="1" inputmode="numeric" placeholder="Calorías est. (kcal)" value="${Utils.escapeHtml(displayPositiveOrEmpty(cardio.caloriesEst))}"></div>` +
      `<div class="form-group"><input class="form-control" name="cardioAvgHr" type="number" min="30" max="250" step="1" inputmode="numeric" placeholder="FC media (30–250 ppm)" value="${Utils.escapeHtml(displayPositiveOrEmpty(cardio.avgHr))}"></div>` +
      `</div>` +
      `</div>` +
      exercisesHtml +
      `<div class="form-group">` +
      `<label class="form-label" for="wl-notes">Notas</label>` +
      `<textarea class="form-control" id="wl-notes" name="notes" rows="2" maxlength="500">${Utils.escapeHtml(existing.notes || '')}</textarea>` +
      `</div>` +
      `<div class="row-between" style="flex-wrap:wrap;gap:0.5rem;margin-top:0.5rem;">` +
      `<button type="button" class="btn btn-ghost btn-sm" id="btn-wl-delete" style="color:var(--danger,#F06A78);">Eliminar</button>` +
      `<div class="row-wrap">` +
      `<button type="button" class="btn btn-ghost" id="btn-wl-cancel">Cancelar</button>` +
      `<button type="submit" class="btn btn-primary">Guardar cambios</button>` +
      `</div>` +
      `</div>` +
      `</form>`;

    openModal('Detalle del entrenamiento', html);

    const form = document.getElementById('workout-log-edit-form');
    const cancelBtn = document.getElementById('btn-wl-cancel');
    const delBtn = document.getElementById('btn-wl-delete');

    if (cancelBtn && typeof closeModal === 'function') {
      cancelBtn.addEventListener('click', closeModal);
    }
    if (delBtn) {
      delBtn.addEventListener('click', () => deleteWorkoutLog(logId));
    }
    if (!form) return;

    const validateNumberInput = (inputEl, opts) => {
      if (!inputEl) return { ok: true, value: null };
      if (inputEl.validity && inputEl.validity.badInput) {
        return { ok: false, error: `${opts.label} debe ser un número válido.` };
      }
      return Validation.number(inputEl.value, opts);
    };

    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const fd = new FormData(form);
      const errors = {};

      const titleRes = Validation.text(fd.get('title'), { label: 'El título', required: true, minLen: 1, maxLen: 100 });
      if (!titleRes.ok) errors.title = titleRes.error;

      const dateVal = String(fd.get('date') || '').trim();
      if (!DASH_DATE_RE.test(dateVal) || !parseDateKeyLocal(dateVal)) {
        errors.date = 'Introduce una fecha válida.';
      }

      const durRes = validateNumberInput(form.querySelector('[name="durationMin"]'), {
        label: 'La duración',
        required: false,
        min: 0,
        max: 1440,
        allowFloat: false,
        emptyAsNull: true
      });
      if (!durRes.ok) errors.durationMin = durRes.error;

      const cardioActRes = Validation.text(fd.get('cardioActivity'), {
        label: 'La actividad de cardio',
        required: false,
        minLen: 0,
        maxLen: 60
      });
      if (!cardioActRes.ok) errors.cardioActivity = cardioActRes.error;

      const distRes = validateNumberInput(form.querySelector('[name="cardioDistanceKm"]'), {
        label: 'La distancia',
        required: false,
        min: 0,
        max: 500,
        allowFloat: true,
        emptyAsNull: true
      });
      if (!distRes.ok) errors.cardioDistanceKm = distRes.error;

      const calRes = validateNumberInput(form.querySelector('[name="cardioCaloriesEst"]'), {
        label: 'Las calorías estimadas',
        required: false,
        min: 0,
        max: 10000,
        allowFloat: false,
        emptyAsNull: true
      });
      if (!calRes.ok) errors.cardioCaloriesEst = calRes.error;

      const hrRes = validateNumberInput(form.querySelector('[name="cardioAvgHr"]'), {
        label: 'La frecuencia cardíaca media',
        required: false,
        min: 0,
        max: 250,
        allowFloat: false,
        emptyAsNull: true
      });
      if (!hrRes.ok) {
        errors.cardioAvgHr = hrRes.error;
      } else if (hrRes.value !== null && hrRes.value < 30) {
        errors.cardioAvgHr = 'La frecuencia cardíaca media debe estar entre 30 y 250 ppm (o déjala vacía).';
      }

      const notesRes = Validation.text(fd.get('notes'), { label: 'Las notas', required: false, minLen: 0, maxLen: 500 });
      if (!notesRes.ok) errors.notes = notesRes.error;

      // Validar series antes de modificar state
      const validatedSets = new Map();
      const setErrors = [];
      form.querySelectorAll('[data-log-set-row]').forEach((row) => {
        const exIdx = parseInt(row.getAttribute('data-ex-idx'), 10);
        const setIdx = parseInt(row.getAttribute('data-set-idx'), 10);
        const repsInput = row.querySelector('[data-ls-field="reps"]');
        const weightInput = row.querySelector('[data-ls-field="weightKg"]');
        const doneInput = row.querySelector('[data-ls-field="completed"]');

        const repsRes = validateNumberInput(repsInput, {
          label: 'Las repeticiones',
          required: false,
          min: 0,
          max: 200,
          allowFloat: false,
          emptyAsNull: true
        });
        const weightRes = validateNumberInput(weightInput, {
          label: 'El peso',
          required: false,
          min: 0,
          max: 1000,
          allowFloat: true,
          emptyAsNull: true
        });

        const rowMessages = [];
        if (!repsRes.ok) rowMessages.push(repsRes.error);
        if (!weightRes.ok) rowMessages.push(weightRes.error);

        if (rowMessages.length > 0) {
          setErrors.push({
            row,
            repsInput: !repsRes.ok ? repsInput : null,
            weightInput: !weightRes.ok ? weightInput : null,
            message: rowMessages.join(' ')
          });
        } else {
          validatedSets.set(`${exIdx}:${setIdx}`, {
            reps: repsRes.value === null ? '' : repsRes.value,
            weightKg: weightRes.value === null ? '' : weightRes.value,
            completed: Boolean(doneInput && doneInput.checked)
          });
        }
      });

      // Aplicar primero errores de campos con name (esta función limpia .form-error e .input-invalid)
      applyInlineFormErrors(form, errors);

      // Aplicar después los errores de filas de series para no borrarlos
      setErrors.forEach((item) => {
        if (item.repsInput) item.repsInput.classList.add('input-invalid');
        if (item.weightInput) item.weightInput.classList.add('input-invalid');
        const errEl = document.createElement('span');
        errEl.className = 'form-error';
        errEl.style.gridColumn = '1 / -1';
        errEl.textContent = item.message;
        item.row.appendChild(errEl);
      });

      if (Object.keys(errors).length > 0 || setErrors.length > 0) {
        notifyUser('Revisa los campos marcados antes de guardar los cambios.', 'warning');
        const firstInvalid = form.querySelector('.input-invalid');
        if (firstInvalid) firstInvalid.focus();
        return;
      }

      const previousState = Utils.deepClone(state);
      const target = state.workoutLogs.find((w) => w && w.id === logId);
      if (!target) {
        state = previousState;
        notifyUser('El entrenamiento ya no existe.', 'warning');
        if (typeof closeModal === 'function') closeModal();
        renderWorkoutView();
        return;
      }

      const updatedType = fd.get('type') === 'cardio' ? 'cardio' : 'strength';
      const updatedDuration = durRes.value === null ? 0 : durRes.value;
      const updatedCardioAct = cardioActRes.value;
      const updatedCardioDist = distRes.value === null ? 0 : distRes.value;
      const updatedCardioCal = calRes.value === null ? 0 : calRes.value;
      const updatedCardioHr = hrRes.value === null ? 0 : hrRes.value;

      const clonedExercises = Utils.deepClone(Array.isArray(target.exercises) ? target.exercises : []);
      clonedExercises.forEach((ex, exIdx) => {
        if (!Array.isArray(ex.sets)) return;
        ex.sets.forEach((setObj, setIdx) => {
          const validated = validatedSets.get(`${exIdx}:${setIdx}`);
          if (validated) {
            ex.sets[setIdx] = {
              ...setObj,
              reps: validated.reps,
              weightKg: validated.weightKg,
              completed: validated.completed
            };
          }
        });
      });

      target.title = titleRes.value;
      target.date = dateVal;
      target.type = updatedType;
      target.durationMin = updatedDuration;
      target.notes = notesRes.value;
      target.exercises = clonedExercises;
      target.totalVolumeKg = computeStrengthVolume(clonedExercises);

      const hasCardioVals = Boolean(updatedCardioAct || updatedCardioDist > 0 || updatedCardioCal > 0 || updatedCardioHr > 0);
      target.cardio = (updatedType === 'cardio' || hasCardioVals)
        ? {
            activity: updatedCardioAct || (updatedType === 'cardio' ? titleRes.value : 'Cardio'),
            durationMin: updatedDuration,
            distanceKm: updatedCardioDist,
            caloriesEst: updatedCardioCal,
            avgHr: updatedCardioHr
          }
        : null;

      target.isDemo = false; // Proteger edición manual al limpiar datos Demo

      const res = saveState({ silent: true });
      if (!res || !res.ok) {
        state = previousState;
        notifyUser('No se pudieron guardar los cambios del entrenamiento.', 'error');
        return;
      }

      if (typeof closeModal === 'function') closeModal();
      notifyUser('Entrenamiento actualizado.', 'success');
      renderWorkoutView();
      if (ui.currentView === 'inicio') renderDashboard();
    });
  }


  /* ------------------------------------------------------------------------
   * 3.7 RENDERIZADO DE LAS 4 PESTAÑAS DE ENTRENAMIENTO (#workout-content)
   * --------------------------------------------------------------------- */
  function renderRoutinesTab(container) {
    const routines = Array.isArray(state.routines) ? state.routines.filter(Boolean) : [];
    const todayDow = new Date().getDay();

    const activeBanner = state.activeSession
      ? `<div class="card mb-md" style="border-color:rgba(120,185,255,0.45);">` +
        `<div class="row-between" style="flex-wrap:wrap;gap:0.75rem;">` +
        `<div class="stack-xs">` +
        `<span class="badge badge-primary">Sesión en curso</span>` +
        `<strong class="text-primary">${Utils.escapeHtml(state.activeSession.title || 'Sesión activa')}</strong>` +
        `</div>` +
        `<button type="button" class="btn btn-primary btn-sm" id="btn-rt-tab-resume">Reanudar ahora</button>` +
        `</div>` +
        `</div>`
      : '';

    if (routines.length === 0) {
      container.innerHTML =
        activeBanner +
        `<div class="card text-center" style="padding:2rem 1.25rem;">` +
        `<h3 class="card-title mb-xs">Aún no tienes rutinas</h3>` +
        `<p class="text-sm text-secondary mb-md">Crea tu primera rutina personalizada o arranca un entrenamiento libre de fuerza o cardio.</p>` +
        `<div class="row-wrap" style="justify-content:center;gap:0.6rem;">` +
        `<button type="button" class="btn btn-primary" id="btn-empty-new-routine">+ Nueva rutina</button>` +
        `<button type="button" class="btn btn-secondary" id="btn-empty-quick-strength">Entreno libre</button>` +
        `<button type="button" class="btn btn-secondary" id="btn-empty-quick-cardio">Cardio libre</button>` +
        `</div>` +
        `</div>`;

      const resumeBtn = container.querySelector('#btn-rt-tab-resume');
      if (resumeBtn) resumeBtn.addEventListener('click', () => switchWorkoutTab('sesion'));
      const newBtn = container.querySelector('#btn-empty-new-routine');
      if (newBtn) newBtn.addEventListener('click', () => openRoutineModal());
      const qsBtn = container.querySelector('#btn-empty-quick-strength');
      if (qsBtn) qsBtn.addEventListener('click', () => startQuickSession('strength'));
      const qcBtn = container.querySelector('#btn-empty-quick-cardio');
      if (qcBtn) qcBtn.addEventListener('click', () => startQuickSession('cardio'));
      return;
    }

    const cardsHtml = routines.map((rt) => {
      const days = getRoutineDays(rt);
      const isToday = days.includes(todayDow);
      const exList = Array.isArray(rt.exercises) ? rt.exercises : [];
      const demoTag = rt.isDemo ? ' <span class="badge badge-demo">DEMO</span>' : '';
      const previewExercises = exList.slice(0, 4).map((ex) => {
        const sets = ex.targetSets || ex.sets || '';
        const reps = ex.targetReps || ex.reps || '';
        const detail = sets && reps ? `${sets}×${reps}` : (sets ? `${sets} series` : '');
        return `<li class="row-between text-xs text-secondary" style="padding:0.2rem 0;"><span>${Utils.escapeHtml(ex.name || 'Ejercicio')}</span><span>${Utils.escapeHtml(detail)}</span></li>`;
      }).join('');

      return (
        `<div class="card">` +
        `<div class="row-between mb-xs" style="gap:0.5rem;">` +
        `<div class="row-wrap" style="gap:0.35rem;">` +
        `<span class="badge ${rt.type === 'cardio' ? '' : 'badge-primary'}">${rt.type === 'cardio' ? 'Cardio' : 'Fuerza'}</span>` +
        (isToday ? `<span class="badge badge-success">Hoy</span>` : '') +
        demoTag +
        `</div>` +
        `<span class="text-xs text-secondary">${Utils.escapeHtml(formatDaysShortList(days))}</span>` +
        `</div>` +
        `<h3 class="card-title mb-xs">${Utils.escapeHtml(rt.name || rt.title || 'Rutina')}</h3>` +
        (rt.notes ? `<p class="text-xs text-secondary mb-xs">${Utils.escapeHtml(rt.notes)}</p>` : '') +
        (exList.length > 0
          ? `<ul style="list-style:none;padding:0;margin:0.4rem 0 0.75rem;border-top:1px solid rgba(120,185,255,0.08);padding-top:0.4rem;">${previewExercises}` +
            (exList.length > 4 ? `<li class="text-xs text-secondary" style="padding-top:0.2rem;">+${exList.length - 4} ejercicio${exList.length - 4 === 1 ? '' : 's'} más</li>` : '') +
            `</ul>`
          : `<p class="text-xs text-secondary mb-sm">${rt.type === 'cardio' ? 'Sesión orientada a duración, distancia o FC.' : 'Sin ejercicios predefinidos aún.'}</p>`) +
        `<div class="row-between" style="flex-wrap:wrap;gap:0.45rem;margin-top:0.5rem;">` +
        `<button type="button" class="btn btn-primary btn-sm" data-rt-start="${Utils.escapeHtml(rt.id)}">Iniciar</button>` +
        `<div class="row-wrap" style="gap:0.25rem;">` +
        `<button type="button" class="btn btn-ghost btn-sm" data-rt-edit="${Utils.escapeHtml(rt.id)}">Editar</button>` +
        `<button type="button" class="btn btn-ghost btn-sm" data-rt-delete="${Utils.escapeHtml(rt.id)}" aria-label="Eliminar rutina">×</button>` +
        `</div>` +
        `</div>` +
        `</div>`
      );
    }).join('');

    container.innerHTML =
      activeBanner +
      `<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(270px,1fr));gap:1rem;">${cardsHtml}</div>`;

    const resumeBtn = container.querySelector('#btn-rt-tab-resume');
    if (resumeBtn) resumeBtn.addEventListener('click', () => switchWorkoutTab('sesion'));

    container.querySelectorAll('[data-rt-start]').forEach((btn) => {
      btn.addEventListener('click', () => startWorkoutSession(btn.getAttribute('data-rt-start')));
    });
    container.querySelectorAll('[data-rt-edit]').forEach((btn) => {
      btn.addEventListener('click', () => openRoutineModal(btn.getAttribute('data-rt-edit')));
    });
    container.querySelectorAll('[data-rt-delete]').forEach((btn) => {
      btn.addEventListener('click', () => deleteRoutine(btn.getAttribute('data-rt-delete')));
    });
  }

  function renderActiveSessionTab(container) {
    const session = state.activeSession;
    if (!session) {
      container.innerHTML =
        `<div class="card text-center" style="padding:2rem 1.25rem;">` +
        `<h3 class="card-title mb-xs">No hay ninguna sesión activa</h3>` +
        `<p class="text-sm text-secondary mb-md">Inicia una de tus rutinas o comienza una sesión libre ahora mismo.</p>` +
        `<div class="row-wrap" style="justify-content:center;gap:0.6rem;">` +
        `<button type="button" class="btn btn-primary" id="btn-ses-quick-strength">Fuerza libre</button>` +
        `<button type="button" class="btn btn-secondary" id="btn-ses-quick-cardio">Cardio libre</button>` +
        `<button type="button" class="btn btn-ghost" id="btn-ses-go-routines">Ver rutinas</button>` +
        `</div>` +
        `</div>`;

      const qs = container.querySelector('#btn-ses-quick-strength');
      const qc = container.querySelector('#btn-ses-quick-cardio');
      const gr = container.querySelector('#btn-ses-go-routines');
      if (qs) qs.addEventListener('click', () => startQuickSession('strength'));
      if (qc) qc.addEventListener('click', () => startQuickSession('cardio'));
      if (gr) gr.addEventListener('click', () => switchWorkoutTab('rutinas'));
      return;
    }

    ensureSessionTicker();
    const { completed, total } = countSessionSets(session);
    const exercises = Array.isArray(session.exercises) ? session.exercises : [];
    const cardio = normalizeSessionCardio(session.cardio);
    const volumeKg = computeStrengthVolume(exercises);

    const exercisesHtml = exercises.map((ex) => {
      const sets = Array.isArray(ex.sets) ? ex.sets : [];
      const restSec = Math.max(10, Math.min(900, Math.round(Number(ex.restSec) || getDefaultRestSec())));
      return (
        `<div class="card mb-sm" data-ses-ex="${Utils.escapeHtml(ex.id)}">` +
        `<div class="row-between mb-sm" style="flex-wrap:wrap;gap:0.5rem;">` +
        `<strong class="text-primary">${Utils.escapeHtml(ex.name || 'Ejercicio')}</strong>` +
        `<div class="row-wrap" style="gap:0.35rem;">` +
        `<button type="button" class="btn btn-secondary btn-sm" data-ses-start-rest="${restSec}">Descanso ${restSec}s</button>` +
        `<button type="button" class="btn btn-ghost btn-sm" data-ses-remove-ex="${Utils.escapeHtml(ex.id)}" aria-label="Quitar ejercicio">×</button>` +
        `</div>` +
        `</div>` +
        `<div style="display:grid;grid-template-columns:36px 1fr 1fr 48px 32px;gap:0.4rem;align-items:center;margin-bottom:0.35rem;">` +
        `<span class="text-xs text-secondary">#</span>` +
        `<span class="text-xs text-secondary">Reps</span>` +
        `<span class="text-xs text-secondary">Peso (kg)</span>` +
        `<span class="text-xs text-secondary text-center">Hecha</span>` +
        `<span></span>` +
        `</div>` +
        `<div class="stack-xs">` +
        sets.map((s, idx) => {
          const ns = normalizeSessionSet(s);
          return (
            `<div style="display:grid;grid-template-columns:36px 1fr 1fr 48px 32px;gap:0.4rem;align-items:center;${ns.completed ? 'opacity:0.85;' : ''}">` +
            `<span class="text-xs text-secondary">S${idx + 1}</span>` +
            `<input class="form-control" type="number" min="0" max="200" step="1" inputmode="numeric" data-ses-set-field="reps" data-ex-id="${Utils.escapeHtml(ex.id)}" data-set-id="${Utils.escapeHtml(ns.id)}" placeholder="0" value="${Utils.escapeHtml(ns.reps)}">` +
            `<input class="form-control" type="number" min="0" max="1000" step="0.5" inputmode="decimal" data-ses-set-field="weightKg" data-ex-id="${Utils.escapeHtml(ex.id)}" data-set-id="${Utils.escapeHtml(ns.id)}" placeholder="0" value="${Utils.escapeHtml(ns.weightKg)}">` +
            `<div style="display:flex;justify-content:center;"><input type="checkbox" data-ses-set-toggle data-ex-id="${Utils.escapeHtml(ex.id)}" data-set-id="${Utils.escapeHtml(ns.id)}" aria-label="Marcar serie ${idx + 1}"${ns.completed ? ' checked' : ''}></div>` +
            `<button type="button" class="btn btn-ghost btn-sm" data-ses-remove-set data-ex-id="${Utils.escapeHtml(ex.id)}" data-set-id="${Utils.escapeHtml(ns.id)}" aria-label="Eliminar serie">×</button>` +
            `</div>`
          );
        }).join('') +
        `</div>` +
        `<button type="button" class="btn btn-ghost btn-sm mt-xs" data-ses-add-set="${Utils.escapeHtml(ex.id)}">+ Añadir serie</button>` +
        `</div>`
      );
    }).join('');

    const cardioBlockHtml =
      `<div class="card mb-sm">` +
      `<div class="row-between mb-sm">` +
      `<h4 class="card-title">${session.type === 'cardio' ? 'Registro de cardio' : 'Cardio adicional (opcional)'}</h4>` +
      (session.type === 'cardio' ? `<span class="badge badge-primary">Cardio</span>` : '') +
      `</div>` +
      `<div class="form-row-2">` +
      `<div class="form-group"><label class="form-label" for="active-cardio-activity">Actividad</label><input class="form-control" id="active-cardio-activity" type="text" maxlength="60" placeholder="Correr, bici, caminar..." value="${Utils.escapeHtml(cardio.activity)}"></div>` +
      `<div class="form-group"><label class="form-label" for="active-cardio-duration">Duración (min)</label><input class="form-control" id="active-cardio-duration" type="number" min="0" max="1440" step="1" placeholder="Opcional" value="${Utils.escapeHtml(cardio.durationMin)}"></div>` +
      `<div class="form-group"><label class="form-label" for="active-cardio-distance">Distancia (km)</label><input class="form-control" id="active-cardio-distance" type="number" min="0" max="500" step="0.01" placeholder="Opcional" value="${Utils.escapeHtml(cardio.distanceKm)}"></div>` +
      `<div class="form-group"><label class="form-label" for="active-cardio-calories">Calorías est. (kcal)</label><input class="form-control" id="active-cardio-calories" type="number" min="0" max="10000" step="1" placeholder="Opcional" value="${Utils.escapeHtml(cardio.caloriesEst)}"></div>` +
      `</div>` +
      `<div class="form-group"><label class="form-label" for="active-cardio-hr">Frecuencia cardíaca media (ppm, opcional)</label><input class="form-control" id="active-cardio-hr" type="number" min="0" max="250" step="1" placeholder="Ej.: 145" value="${Utils.escapeHtml(cardio.avgHr)}"></div>` +
      `</div>`;

    container.innerHTML =
      `<div class="card mb-md">` +
      `<div class="row-between" style="flex-wrap:wrap;gap:0.75rem;margin-bottom:0.75rem;">` +
      `<div style="flex:1;min-width:200px;">` +
      `<label class="form-label" for="active-session-title">Título de la sesión</label>` +
      `<input class="form-control" id="active-session-title" type="text" maxlength="100" value="${Utils.escapeHtml(session.title || session.routineName || 'Entrenamiento')}">` +
      `</div>` +
      `<div class="row-wrap" style="gap:1rem;">` +
      `<div class="stack-xs text-center" style="gap:0.1rem;"><span class="text-xs text-secondary">Tiempo</span><strong class="text-primary" id="active-session-elapsed">${Utils.escapeHtml(formatElapsedCompact(session.startedAt))}</strong></div>` +
      `<div class="stack-xs text-center" style="gap:0.1rem;"><span class="text-xs text-secondary">Series</span><strong class="text-primary" id="active-session-sets-count">${completed}/${total}</strong></div>` +
      `<div class="stack-xs text-center" style="gap:0.1rem;"><span class="text-xs text-secondary">Volumen</span><strong class="text-primary" id="active-session-volume">${formatNumberEs(volumeKg, 0)} kg</strong></div>` +
      `</div>` +
      `</div>` +
      `<div class="row-wrap" style="gap:0.5rem;">` +
      `<button type="button" class="btn btn-secondary btn-sm" id="btn-ses-add-exercise">+ Añadir ejercicio</button>` +
      `<button type="button" class="btn btn-ghost btn-sm" id="btn-ses-open-timer">Cronómetro descanso</button>` +
      `</div>` +
      `</div>` +
      (exercisesHtml || (session.type !== 'cardio' ? `<p class="text-sm text-secondary mb-sm">Aún no has añadido ejercicios. Pulsa <strong>+ Añadir ejercicio</strong> o registra cardio abajo.</p>` : '')) +
      cardioBlockHtml +
      `<div class="card mb-md">` +
      `<label class="form-label" for="active-session-notes">Notas de la sesión</label>` +
      `<textarea class="form-control" id="active-session-notes" rows="2" maxlength="500" placeholder="Sensaciones, técnica, energía...">${Utils.escapeHtml(session.notes || '')}</textarea>` +
      `</div>` +
      `<div class="row-between" style="flex-wrap:wrap;gap:0.6rem;">` +
      `<button type="button" class="btn btn-ghost" id="btn-ses-discard">Descartar sesión</button>` +
      `<button type="button" class="btn btn-primary" id="btn-ses-finish">Finalizar y guardar</button>` +
      `</div>`;

    const titleEl = container.querySelector('#active-session-title');
    if (titleEl) {
      titleEl.addEventListener('change', () => {
        const val = String(titleEl.value || '').trim().slice(0, 100);
        if (val) {
          mutateActiveSession((s) => { s.title = val; }, { syncInputs: true });
        }
      });
    }

    const notesEl = container.querySelector('#active-session-notes');
    if (notesEl) {
      notesEl.addEventListener('change', () => {
        const val = String(notesEl.value || '').trim().slice(0, 500);
        mutateActiveSession((s) => { s.notes = val; }, { syncInputs: true });
      });
    }

    ['#active-cardio-activity', '#active-cardio-duration', '#active-cardio-distance', '#active-cardio-calories', '#active-cardio-hr'].forEach((sel) => {
      const el = container.querySelector(sel);
      if (!el) return;
      el.addEventListener('change', () => {
        mutateActiveSession(null, { syncInputs: true });
      });
    });

    container.querySelectorAll('[data-ses-set-field]').forEach((input) => {
      input.addEventListener('change', () => {
        mutateActiveSession(null, { syncInputs: true });
      });
    });

    container.querySelectorAll('[data-ses-set-toggle]').forEach((checkbox) => {
      checkbox.addEventListener('change', () => {
        const exId = checkbox.getAttribute('data-ex-id');
        const setId = checkbox.getAttribute('data-set-id');
        const ok = mutateActiveSession((s) => {
          const ex = (s.exercises || []).find((e) => e && e.id === exId);
          const setObj = ex && (ex.sets || []).find((st) => st && st.id === setId);
          if (setObj) setObj.completed = checkbox.checked;
        }, { rerender: true, syncInputs: true });

        if (!ok) {
          const ex = (state.activeSession && Array.isArray(state.activeSession.exercises))
            ? state.activeSession.exercises.find((e) => e && e.id === exId)
            : null;
          const setObj = ex && Array.isArray(ex.sets)
            ? ex.sets.find((st) => st && st.id === setId)
            : null;
          checkbox.checked = Boolean(setObj && setObj.completed);
        }
      });
    });

    container.querySelectorAll('[data-ses-add-set]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const exId = btn.getAttribute('data-ses-add-set');
        mutateActiveSession((s) => {
          const ex = (s.exercises || []).find((e) => e && e.id === exId);
          if (!ex) return;
          if (!Array.isArray(ex.sets)) ex.sets = [];
          const prev = ex.sets[ex.sets.length - 1];
          ex.sets.push({
            id: Utils.uid('set'),
            reps: prev ? prev.reps : '',
            weightKg: prev ? prev.weightKg : '',
            completed: false
          });
        }, { rerender: true, syncInputs: true });
      });
    });

    container.querySelectorAll('[data-ses-remove-set]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const exId = btn.getAttribute('data-ex-id');
        const setId = btn.getAttribute('data-set-id');
        mutateActiveSession((s) => {
          const ex = (s.exercises || []).find((e) => e && e.id === exId);
          if (!ex || !Array.isArray(ex.sets)) return;
          ex.sets = ex.sets.filter((st) => st && st.id !== setId);
        }, { rerender: true, syncInputs: true, allowInvalidSets: true, ignoreSetId: setId });
      });
    });

    container.querySelectorAll('[data-ses-remove-ex]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const exId = btn.getAttribute('data-ses-remove-ex');
        mutateActiveSession((s) => {
          s.exercises = (s.exercises || []).filter((e) => e && e.id !== exId);
        }, { rerender: true, syncInputs: true, allowInvalidSets: true, ignoreExId: exId });
      });
    });

    container.querySelectorAll('[data-ses-start-rest]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const secs = parseInt(btn.getAttribute('data-ses-start-rest'), 10);
        setRestPreset(secs || getDefaultRestSec());
        startRestTimer();
      });
    });

    const addExBtn = container.querySelector('#btn-ses-add-exercise');
    if (addExBtn) addExBtn.addEventListener('click', openAddSessionExerciseModal);

    const openTimerBtn = container.querySelector('#btn-ses-open-timer');
    if (openTimerBtn) openTimerBtn.addEventListener('click', openRestTimer);

    const discardBtn = container.querySelector('#btn-ses-discard');
    if (discardBtn) discardBtn.addEventListener('click', discardActiveSession);

    const finishBtn = container.querySelector('#btn-ses-finish');
    if (finishBtn) finishBtn.addEventListener('click', finishActiveSession);
  }

function renderHistoryTab(container) {
    const logs = (Array.isArray(state.workoutLogs) ? [...state.workoutLogs] : [])
      .filter(Boolean)
      .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));

    if (logs.length === 0) {
      container.innerHTML =
        `<div class="card text-center" style="padding:2rem 1.25rem;">` +
        `<h3 class="card-title mb-xs">Sin entrenamientos registrados</h3>` +
        `<p class="text-sm text-secondary mb-md">Cuando completes tu primera sesión aparecerá aquí con su volumen, duración y ejercicios.</p>` +
        `<button type="button" class="btn btn-primary btn-sm" id="btn-hist-start-free">Iniciar sesión libre</button>` +
        `</div>`;
      const btn = container.querySelector('#btn-hist-start-free');
      if (btn) btn.addEventListener('click', () => startQuickSession('strength'));
      return;
    }

    const listHtml = logs.map((log) => {
      const exCount = Array.isArray(log.exercises) ? log.exercises.length : 0;
      const vol = Number(log.totalVolumeKg) || 0;
      const dist = log.cardio && Number(log.cardio.distanceKm) > 0 ? Number(log.cardio.distanceKm) : 0;
      const metaParts = [formatShortDateEs(log.date)];
      if (log.durationMin) metaParts.push(`${log.durationMin} min`);
      if (vol > 0) metaParts.push(`${formatNumberEs(vol, 0)} kg`);
      if (dist > 0) metaParts.push(`${formatNumberEs(dist, 2)} km`);
      if (exCount > 0) metaParts.push(`${exCount} ejercicio${exCount === 1 ? '' : 's'}`);

      return (
        `<div class="card">` +
        `<div class="row-between" style="flex-wrap:wrap;gap:0.6rem;">` +
        `<div class="stack-xs" style="min-width:0;flex:1;">` +
        `<div class="row-wrap" style="gap:0.35rem;">` +
        `<strong class="text-primary">${Utils.escapeHtml(log.title || log.routineName || 'Entrenamiento')}</strong>` +
        `<span class="badge ${log.type === 'cardio' ? '' : 'badge-primary'}">${log.type === 'cardio' ? 'Cardio' : 'Fuerza'}</span>` +
        (log.isDemo ? `<span class="badge badge-demo">DEMO</span>` : '') +
        `</div>` +
        `<span class="text-xs text-secondary">${Utils.escapeHtml(metaParts.join(' · '))}</span>` +
        (log.notes ? `<p class="text-xs text-secondary">${Utils.escapeHtml(log.notes)}</p>` : '') +
        `</div>` +
        `<div class="row-wrap" style="gap:0.25rem;">` +
        `<button type="button" class="btn btn-secondary btn-sm" data-wlog-open="${Utils.escapeHtml(log.id)}">Ver / editar</button>` +
        `<button type="button" class="btn btn-ghost btn-sm" data-wlog-del="${Utils.escapeHtml(log.id)}" aria-label="Eliminar entrenamiento">×</button>` +
        `</div>` +
        `</div>` +
        `</div>`
      );
    }).join('');

    container.innerHTML = `<div class="stack-sm">${listHtml}</div>`;

    container.querySelectorAll('[data-wlog-open]').forEach((btn) => {
      btn.addEventListener('click', () => openWorkoutDetailModal(btn.getAttribute('data-wlog-open')));
    });
    container.querySelectorAll('[data-wlog-del]').forEach((btn) => {
      btn.addEventListener('click', () => deleteWorkoutLog(btn.getAttribute('data-wlog-del')));
    });
  }

  function renderWorkoutStatsTab(container) {
    const logs = (Array.isArray(state.workoutLogs) ? state.workoutLogs : []).filter(Boolean);
    const totalSessions = logs.length;
    const strengthSessions = logs.filter((w) => w.type !== 'cardio').length;
    const cardioSessions = logs.filter((w) => w.type === 'cardio').length;
    const totalMinutes = logs.reduce((sum, w) => sum + (Number(w.durationMin) || 0), 0);
    const totalVolume = logs.reduce((sum, w) => sum + (Number(w.totalVolumeKg) || 0), 0);
    const totalDistanceKm = logs.reduce((sum, w) => sum + ((w.cardio && Number(w.cardio.distanceKm)) || 0), 0);

    const bestByExercise = new Map();
    logs.forEach((log) => {
      (Array.isArray(log.exercises) ? log.exercises : []).forEach((ex) => {
        if (!ex || !ex.name) return;
        const key = String(ex.name).trim().toLowerCase();
        (Array.isArray(ex.sets) ? ex.sets : []).forEach((s) => {
          if (!s || !s.completed) return;
          const weight = safeNonNegativeNum(s.weightKg !== undefined ? s.weightKg : s.weight, 0);
          const reps = safeNonNegativeNum(s.reps, 0);
          if (weight <= 0) return;
          const prev = bestByExercise.get(key);
          if (!prev || weight > prev.weight || (weight === prev.weight && reps > prev.reps)) {
            bestByExercise.set(key, { name: String(ex.name).trim(), weight, reps, date: log.date, isDemo: Boolean(log.isDemo) });
          }
        });
      });
    });
    const topExercises = Array.from(bestByExercise.values())
      .sort((a, b) => b.weight - a.weight)
      .slice(0, 6);

    const metric = WORKOUT_STATS_METRICS.has(ui.workoutStatsMetric) ? ui.workoutStatsMetric : 'sessions';

    container.innerHTML =
      `<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(175px,1fr));gap:0.85rem;" class="mb-md">` +
      `<div class="card"><span class="text-xs text-secondary">Sesiones totales</span><strong class="text-primary" style="display:block;font-size:1.35rem;margin-top:0.2rem;">${totalSessions}</strong><span class="text-xs text-secondary">${strengthSessions} fuerza · ${cardioSessions} cardio</span></div>` +
      `<div class="card"><span class="text-xs text-secondary">Tiempo acumulado</span><strong class="text-primary" style="display:block;font-size:1.35rem;margin-top:0.2rem;">${formatNumberEs(totalMinutes, 0)} min</strong><span class="text-xs text-secondary">${totalSessions ? Math.round(totalMinutes / totalSessions) : 0} min/sesión</span></div>` +
      `<div class="card"><span class="text-xs text-secondary">Volumen de fuerza</span><strong class="text-primary" style="display:block;font-size:1.35rem;margin-top:0.2rem;">${formatNumberEs(totalVolume, 0)} kg</strong><span class="text-xs text-secondary">Carga levantada acumulada</span></div>` +
      `<div class="card"><span class="text-xs text-secondary">Distancia cardio</span><strong class="text-primary" style="display:block;font-size:1.35rem;margin-top:0.2rem;">${formatNumberEs(totalDistanceKm, 1)} km</strong><span class="text-xs text-secondary">Solo registros con distancia</span></div>` +
      `</div>` +
      `<div class="card mb-md">` +
      `<div class="row-between mb-sm" style="flex-wrap:wrap;gap:0.6rem;">` +
      `<h3 class="card-title">Actividad por semana</h3>` +
      `<div class="row-wrap" style="gap:0.35rem;">` +
      `<button type="button" class="btn btn-sm ${metric === 'sessions' ? 'btn-primary' : 'btn-ghost'}" data-wstat-metric="sessions">Sesiones</button>` +
      `<button type="button" class="btn btn-sm ${metric === 'duration' ? 'btn-primary' : 'btn-ghost'}" data-wstat-metric="duration">Minutos</button>` +
      `<button type="button" class="btn btn-sm ${metric === 'volume' ? 'btn-primary' : 'btn-ghost'}" data-wstat-metric="volume">Volumen</button>` +
      `</div>` +
      `</div>` +
      `<div id="workout-stats-chart"></div>` +
      `</div>` +
      `<div class="card">` +
      `<div class="row-between mb-sm">` +
      `<h3 class="card-title">Mejores cargas registradas</h3>` +
      `<button type="button" class="btn btn-ghost btn-sm" id="btn-wstat-go-progress">Ver curvas →</button>` +
      `</div>` +
      (topExercises.length === 0
        ? `<p class="text-sm text-secondary">Completa series con peso para ver tus mejores marcas aquí.</p>`
        : `<div class="stack-xs">` +
          topExercises.map((ex) => (
            `<div class="row-between" style="padding:0.4rem 0;border-bottom:1px solid rgba(120,185,255,0.08);">` +
            `<span class="text-sm text-primary">${Utils.escapeHtml(ex.name)}${ex.isDemo ? ' <span class="badge badge-demo">DEMO</span>' : ''}</span>` +
            `<span class="text-xs text-secondary"><strong class="text-primary">${formatNumberEs(ex.weight, 1)} kg</strong>${ex.reps ? ` × ${ex.reps}` : ''} · ${Utils.escapeHtml(formatShortDateEs(ex.date))}</span>` +
            `</div>`
          )).join('') +
          `</div>`) +
      `</div>`;

    const chartEl = container.querySelector('#workout-stats-chart');
    if (chartEl && Charts && typeof Charts.renderWorkoutHistoryChart === 'function') {
      Charts.renderWorkoutHistoryChart(chartEl, logs, {
        metric,
        groupBy: 'week',
        onBucketClick: () => switchWorkoutTab('historial')
      });
    }

    container.querySelectorAll('[data-wstat-metric]').forEach((btn) => {
      btn.addEventListener('click', () => {
        ui.workoutStatsMetric = btn.getAttribute('data-wstat-metric');
        renderWorkoutStatsTab(container);
      });
    });

    const goProgressBtn = container.querySelector('#btn-wstat-go-progress');
    if (goProgressBtn) {
      goProgressBtn.addEventListener('click', () => navigateTo('progreso'));
    }
  }

  function renderWorkoutView() {
    syncWorkoutTabsUI();
    const container = document.getElementById('workout-content');
    if (!container) return;

    if (ui.workoutTab === 'rutinas') {
      renderRoutinesTab(container);
    } else if (ui.workoutTab === 'sesion') {
      renderActiveSessionTab(container);
    } else if (ui.workoutTab === 'historial') {
      renderHistoryTab(container);
    } else if (ui.workoutTab === 'estadisticas') {
      renderWorkoutStatsTab(container);
    } else {
      renderRoutinesTab(container);
    }

    updateRestTimerUI();
    syncActiveSessionBar();
  }

/* === FIN BLOQUE 3: ENTRENAMIENTO Y CRONÓMETRO DE DESCANSO (app.js) === */

/* === INICIO BLOQUE 4: NUTRICIÓN E HIDRATACIÓN (app.js) === */

  /* ------------------------------------------------------------------------
   * 4.1 CONSTANTES, LÍMITES Y HELPERS DE MODELO DE NUTRICIÓN
   * --------------------------------------------------------------------- */
  const MEAL_TYPE_ORDER = ['desayuno', 'almuerzo', 'comida', 'merienda', 'cena', 'snack'];
const MEAL_TYPE_LABELS = {
    breakfast: 'Desayuno',
    lunch: 'Comida',
    snack: 'Merienda / Snack',
    dinner: 'Cena'
  };
const NUTRITION_LIMITS = {
    caloriesMax: 10000,
    proteinMaxG: 500,
    carbsMaxG: 1000,
    fatMaxG: 500,
    fiberMaxG: 200,
    waterEntryMinMl: 1,
    waterEntryMaxMl: 5000,
    waterDailyMaxMl: 20000,
    goalCaloriesMin: 800,
    goalCaloriesMax: 10000,
    goalProteinMaxG: 500,
    goalCarbsMaxG: 1000,
    goalFatMaxG: 400,
    goalWaterMinMl: 500,
    goalWaterMaxMl: 10000
  };

  function roundToOneDecimal(val) {
    const n = Number(val);
    if (!Number.isFinite(n)) return 0;
    return Math.round(n * 10) / 10;
  }

  function validateNutritionNumber(inputEl, opts) {
    if (!inputEl) return { ok: true, value: null };
    if (inputEl.validity && inputEl.validity.badInput) {
      return { ok: false, error: `${opts.label} debe ser un número válido.` };
    }
    const raw = String(inputEl.value ?? '').trim();
    if (raw === '') {
      if (!opts.required && opts.emptyAsNull) {
        return { ok: true, value: null };
      }
      return Validation.number(raw, opts);
    }

    const normalized = raw.replace(',', '.');
    if (opts.allowFloat === false && !/^[+-]?\d+$/.test(normalized)) {
      return { ok: false, error: `${opts.label} debe ser un número entero (sin decimales).` };
    }
    if (!/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(normalized)) {
      return { ok: false, error: `${opts.label} debe ser un número válido.` };
    }

    const res = Validation.number(normalized, opts);
    if (!res || !res.ok) return res;

    if (opts.allowFloat === false && !Number.isInteger(res.value)) {
      return { ok: false, error: `${opts.label} debe ser un número entero (sin decimales).` };
    }
    return res;
  }

function parseWaterInteger(rawAmount, minMl, maxMl, label = 'La cantidad de agua') {
    if (rawAmount === null || rawAmount === undefined) {
      return { ok: false, error: `${label} es obligatoria.` };
    }
    if (typeof rawAmount === 'number') {
      if (!Number.isFinite(rawAmount) || !Number.isSafeInteger(rawAmount)) {
        return { ok: false, error: `${label} debe ser un número entero en ml.` };
      }
      if (rawAmount < minMl || rawAmount > maxMl) {
        return { ok: false, error: `${label} debe estar entre ${minMl} y ${maxMl} ml.` };
      }
      return { ok: true, value: rawAmount };
    }

    const trimmed = String(rawAmount).trim();
    if (trimmed === '') {
      return { ok: false, error: `${label} es obligatoria.` };
    }
    if (!/^[+-]?\d+$/.test(trimmed)) {
      return { ok: false, error: `${label} debe ser un número entero en ml (sin decimales).` };
    }
    const num = Number(trimmed);
    if (!Number.isSafeInteger(num)) {
      return { ok: false, error: `${label} debe ser un número entero en ml.` };
    }
    if (num < minMl || num > maxMl) {
      return { ok: false, error: `${label} debe estar entre ${minMl} y ${maxMl} ml.` };
    }
    return { ok: true, value: num };
  }

function isCanonicalMealType(mealType) {
    return ['breakfast', 'lunch', 'snack', 'dinner'].includes(String(mealType || '').trim());
  }

  function getNutritionDateKey() {
    if (ui.nutritionDate && parseDateKeyLocal(ui.nutritionDate)) {
      return ui.nutritionDate;
    }
    return getTodayDateKey();
  }

  function setNutritionDate(dateKey) {
    const clean = String(dateKey || '').trim();
    if (!DASH_DATE_RE.test(clean) || !parseDateKeyLocal(clean)) {
      notifyUser('Introduce una fecha válida.', 'warning');
      return false;
    }
    ui.nutritionDate = clean;
    renderNutritionView();
    return true;
  }

  function getNutritionGoals() {
    const p = state.profile && typeof state.profile === 'object' ? state.profile : {};

    const pickOptionalTarget = (raw, min, max) => {
      if (raw === null || raw === undefined || String(raw).trim() === '') return null;
      const n = Number(raw);
      return Number.isFinite(n) && Number.isInteger(n) && n >= min && n <= max ? n : null;
    };

    return {
      dailyCaloriesTarget: pickOptionalTarget(
        p.dailyCaloriesTarget,
        NUTRITION_LIMITS.goalCaloriesMin,
        NUTRITION_LIMITS.goalCaloriesMax
      ),
      proteinTarget: pickOptionalTarget(
        p.proteinTarget,
        0,
        NUTRITION_LIMITS.goalProteinMaxG
      ),
      carbsTarget: pickOptionalTarget(
        p.carbsTarget,
        0,
        NUTRITION_LIMITS.goalCarbsMaxG
      ),
      fatTarget: pickOptionalTarget(
        p.fatTarget,
        0,
        NUTRITION_LIMITS.goalFatMaxG
      ),
      waterTargetMl: pickOptionalTarget(
        p.waterTargetMl,
        NUTRITION_LIMITS.goalWaterMinMl,
        NUTRITION_LIMITS.goalWaterMaxMl
      )
    };
  }

function getWaterForDate(dateKey) {
    if (!state.waterLogs || typeof state.waterLogs !== 'object') return 0;
    const raw = Number(state.waterLogs[dateKey]);
    return Number.isFinite(raw) && raw > 0 ? Math.round(raw) : 0;
  }

  function getMealsForDate(dateKey) {
    if (!Array.isArray(state.mealLogs)) return [];
    const orderIdx = (type) => {
      const i = MEAL_TYPE_ORDER.indexOf(type);
      return i === -1 ? MEAL_TYPE_ORDER.length : i;
    };

    return state.mealLogs
      .filter((m) => m && m.date === dateKey)
      .sort((a, b) => {
        const diffType = orderIdx(a.mealType) - orderIdx(b.mealType);
        if (diffType !== 0) return diffType;
        const aTime = String(a.time || '');
        const bTime = String(b.time || '');
        if (aTime !== bTime) {
          if (!aTime) return 1;
          if (!bTime) return -1;
          return aTime.localeCompare(bTime);
        }
        const aCreated = String(a.createdAt || '');
        const bCreated = String(b.createdAt || '');
        if (aCreated !== bCreated) return aCreated.localeCompare(bCreated);
        return String(a.name || '').localeCompare(String(b.name || ''), 'es');
      });
  }

function getNutritionTotalsForDate(dateKey) {
    const mealLogs = getMealsForDate(dateKey);
    const sumField = (key) => mealLogs.reduce((acc, m) => {
      const n = Number(m[key]);
      return Number.isFinite(n) && n > 0 ? acc + n : acc;
    }, 0);

    return {
      mealsCount: mealLogs.length,
      calories: Math.round(sumField('calories')),
      protein: roundToOneDecimal(sumField('protein')),
      carbs: roundToOneDecimal(sumField('carbs')),
      fat: roundToOneDecimal(sumField('fat')),
      fiber: roundToOneDecimal(sumField('fiber')),
      waterMl: getWaterForDate(dateKey)
    };
  }

function getWeeklyNutritionSummary(endDateKey) {
    const baseDate = parseDateKeyLocal(endDateKey) ? endDateKey : getTodayDateKey();
    const days = [];
    for (let offset = -6; offset <= 0; offset++) {
      const key = shiftDateKey(baseDate, offset);
      const totals = getNutritionTotalsForDate(key);
      days.push({
        date: key,
        label: formatShortDateEs(key),
        calories: totals.calories,
        waterMl: totals.waterMl,
        protein: totals.protein,
        mealsCount: totals.mealsCount
      });
    }
    return days;
  }

function refreshNutritionDependentViews() {
    if (ui.currentView === 'nutricion') renderNutritionView();
    if (ui.currentView === 'inicio' && typeof renderDashboard === 'function') renderDashboard();
  }

  /* ------------------------------------------------------------------------
   * 4.2 HIDRATACIÓN (COMPATIBLE CON dashboardAddWater() DEL BLOQUE 2)
   * --------------------------------------------------------------------- */
  function addWater(amountMl, dateKey = getNutritionDateKey()) {
    const targetDate = String(dateKey || '').trim();
    if (!DASH_DATE_RE.test(targetDate) || !parseDateKeyLocal(targetDate)) {
      notifyUser('No se pudo registrar el agua: la fecha no es válida.', 'warning');
      return false;
    }

    const parsed = parseWaterInteger(
      amountMl,
      NUTRITION_LIMITS.waterEntryMinMl,
      NUTRITION_LIMITS.waterEntryMaxMl,
      'La cantidad de agua'
    );
    if (!parsed.ok) {
      notifyUser(parsed.error, 'warning');
      return false;
    }

    const currentMl = getWaterForDate(targetDate);
    const nextTotal = currentMl + parsed.value;
    if (nextTotal > NUTRITION_LIMITS.waterDailyMaxMl) {
      notifyUser(
        `El total diario no puede superar ${formatNumberEs(NUTRITION_LIMITS.waterDailyMaxMl, 0)} ml.`,
        'warning'
      );
      return false;
    }

    const previousState = Utils.deepClone(state);
    if (!state.waterLogs || typeof state.waterLogs !== 'object') {
      state.waterLogs = {};
    }
    state.waterLogs[targetDate] = nextTotal;

    const res = saveState({ silent: true });
    if (!res || !res.ok) {
      state = previousState;
      notifyUser('No se pudo guardar el registro de agua. No se han aplicado los cambios.', 'error');
      return false;
    }

    const dateSuffix = targetDate === getTodayDateKey() ? 'hoy' : `el ${formatShortDateEs(targetDate)}`;
    notifyUser(`+${formatNumberEs(parsed.value, 0)} ml de agua registrados (${dateSuffix}).`, 'success');
    refreshNutritionDependentViews();
    return true;
  }

  function adjustWater(deltaMl, dateKey = getNutritionDateKey()) {
    const targetDate = String(dateKey || '').trim();
    if (!DASH_DATE_RE.test(targetDate) || !parseDateKeyLocal(targetDate)) {
      notifyUser('Fecha no válida para ajustar la hidratación.', 'warning');
      return false;
    }

    const delta = Number(deltaMl);
    if (!Number.isFinite(delta) || !Number.isInteger(delta) || delta === 0) {
      notifyUser('El ajuste de agua debe ser un entero distinto de cero.', 'warning');
      return false;
    }

    if (delta > 0) {
      return addWater(delta, targetDate);
    }

    const currentMl = getWaterForDate(targetDate);
    if (currentMl <= 0) {
      notifyUser('No hay agua registrada para descontar en esta fecha.', 'info');
      return false;
    }

    const nextTotal = Math.max(0, currentMl + delta);
    const previousState = Utils.deepClone(state);
    if (!state.waterLogs || typeof state.waterLogs !== 'object') {
      state.waterLogs = {};
    }

    if (nextTotal === 0) {
      delete state.waterLogs[targetDate];
    } else {
      state.waterLogs[targetDate] = nextTotal;
    }

    const res = saveState({ silent: true });
    if (!res || !res.ok) {
      state = previousState;
      notifyUser('No se pudo actualizar el registro de agua.', 'error');
      return false;
    }

    const removed = currentMl - nextTotal;
    notifyUser(`-${formatNumberEs(removed, 0)} ml descontados.`, 'info');
    refreshNutritionDependentViews();
    return true;
  }

  function setWaterForDate(totalMl, dateKey = getNutritionDateKey()) {
    const targetDate = String(dateKey || '').trim();
    if (!DASH_DATE_RE.test(targetDate) || !parseDateKeyLocal(targetDate)) {
      notifyUser('Fecha no válida para guardar el agua.', 'warning');
      return false;
    }

    const parsed = parseWaterInteger(
      totalMl,
      0,
      NUTRITION_LIMITS.waterDailyMaxMl,
      'El total diario de agua'
    );
    if (!parsed.ok) {
      notifyUser(parsed.error, 'warning');
      return false;
    }

    const previousState = Utils.deepClone(state);
    if (!state.waterLogs || typeof state.waterLogs !== 'object') {
      state.waterLogs = {};
    }

    if (parsed.value === 0) {
      delete state.waterLogs[targetDate];
    } else {
      state.waterLogs[targetDate] = parsed.value;
    }

    const res = saveState({ silent: true });
    if (!res || !res.ok) {
      state = previousState;
      notifyUser('No se pudo guardar el total de agua.', 'error');
      return false;
    }

    notifyUser(`Agua del día actualizada a ${formatNumberEs(parsed.value, 0)} ml.`, 'success');
    refreshNutritionDependentViews();
    return true;
  }

  function resetWaterForDate(dateKey = getNutritionDateKey()) {
    const targetDate = String(dateKey || '').trim();
    if (!DASH_DATE_RE.test(targetDate) || !parseDateKeyLocal(targetDate)) {
      notifyUser('Fecha no válida para reiniciar la hidratación.', 'warning');
      return false;
    }

    const currentMl = getWaterForDate(targetDate);
    if (currentMl <= 0) {
      notifyUser('El registro de agua ya está en 0 ml.', 'info');
      return false;
    }

    const performReset = () => {
      const previousState = Utils.deepClone(state);
      if (state.waterLogs && typeof state.waterLogs === 'object') {
        delete state.waterLogs[targetDate];
      }
      const res = saveState({ silent: true });
      if (!res || !res.ok) {
        state = previousState;
        notifyUser('No se pudo reiniciar el agua del día.', 'error');
        return;
      }
      notifyUser('Registro de agua reiniciado a 0 ml.', 'info');
      refreshNutritionDependentViews();
    };

    const msg = `¿Quieres reiniciar a 0 ml los ${formatNumberEs(currentMl, 0)} ml registrados el ${formatShortDateEs(targetDate)}?`;
    if (typeof showConfirm === 'function') {
      showConfirm('Reiniciar hidratación', msg, performReset, { confirmLabel: 'Reiniciar', danger: true });
    } else if (global.confirm(msg)) {
      performReset();
    }
    return true;
  }

function openCustomWaterModal(dateKey = getNutritionDateKey()) {
    if (typeof openModal !== 'function') {
      notifyUser('El sistema de modales aún no está disponible.', 'warning');
      return;
    }

    const targetDate = parseDateKeyLocal(dateKey) ? dateKey : getNutritionDateKey();
    const currentMl = getWaterForDate(targetDate);

    const html =
      `<form class="form" id="custom-water-form" novalidate>` +
      `<p class="text-xs text-secondary mb-xs">Fecha: <strong>${Utils.escapeHtml(formatShortDateEs(targetDate))}</strong> · Total actual: <strong>${formatNumberEs(currentMl, 0)} ml</strong></p>` +
      `<div class="form-group">` +
      `<label class="form-label" for="cw-mode">Acción</label>` +
      `<select class="form-control" id="cw-mode" name="mode">` +
      `<option value="add">Sumar al total del día</option>` +
      `<option value="set">Establecer total exacto del día</option>` +
      `</select>` +
      `</div>` +
      `<div class="form-group">` +
      `<label class="form-label" id="cw-amount-label" for="cw-amount">Cantidad a añadir (ml)</label>` +
      `<input class="form-control" id="cw-amount" name="amount" type="number" min="${NUTRITION_LIMITS.waterEntryMinMl}" max="${NUTRITION_LIMITS.waterEntryMaxMl}" step="1" inputmode="numeric" required placeholder="Ej.: 330">` +
      `<span class="form-hint" id="cw-hint">Rango permitido: ${NUTRITION_LIMITS.waterEntryMinMl}–${NUTRITION_LIMITS.waterEntryMaxMl} ml por registro.</span>` +
      `</div>` +
      `<div class="row-wrap" style="justify-content:flex-end;margin-top:0.5rem;">` +
      `<button type="button" class="btn btn-ghost" id="btn-cw-cancel">Cancelar</button>` +
      `<button type="submit" class="btn btn-primary">Guardar agua</button>` +
      `</div>` +
      `</form>`;

    openModal('Registrar agua', html);

    const form = document.getElementById('custom-water-form');
    const modeSelect = document.getElementById('cw-mode');
    const amountInput = document.getElementById('cw-amount');
    const amountLabel = document.getElementById('cw-amount-label');
    const hintEl = document.getElementById('cw-hint');
    const cancelBtn = document.getElementById('btn-cw-cancel');

    if (cancelBtn && typeof closeModal === 'function') {
      cancelBtn.addEventListener('click', closeModal);
    }

    if (modeSelect && amountInput && amountLabel && hintEl) {
      modeSelect.addEventListener('change', () => {
        const isSet = modeSelect.value === 'set';
        amountInput.min = String(isSet ? 0 : NUTRITION_LIMITS.waterEntryMinMl);
        amountInput.max = String(isSet ? NUTRITION_LIMITS.waterDailyMaxMl : NUTRITION_LIMITS.waterEntryMaxMl);
        amountLabel.textContent = isSet ? 'Total exacto del día (ml)' : 'Cantidad a añadir (ml)';
        hintEl.textContent = isSet
          ? `Rango permitido: 0–${formatNumberEs(NUTRITION_LIMITS.waterDailyMaxMl, 0)} ml.`
          : `Rango permitido: ${NUTRITION_LIMITS.waterEntryMinMl}–${formatNumberEs(NUTRITION_LIMITS.waterEntryMaxMl, 0)} ml por registro.`;
        applyInlineFormErrors(form, {});
      });
    }

    if (!form) return;

    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const mode = modeSelect && modeSelect.value === 'set' ? 'set' : 'add';
      const minMl = mode === 'set' ? 0 : NUTRITION_LIMITS.waterEntryMinMl;
      const maxMl = mode === 'set' ? NUTRITION_LIMITS.waterDailyMaxMl : NUTRITION_LIMITS.waterEntryMaxMl;

      const amountRes = validateNutritionNumber(amountInput, {
        label: mode === 'set' ? 'El total de agua' : 'La cantidad de agua',
        required: true,
        min: minMl,
        max: maxMl,
        allowFloat: false
      });

      const errors = {};
      if (!amountRes.ok) {
        errors.amount = amountRes.error;
      } else if (mode === 'add' && currentMl + amountRes.value > NUTRITION_LIMITS.waterDailyMaxMl) {
        errors.amount = `Superaría el máximo diario de ${formatNumberEs(NUTRITION_LIMITS.waterDailyMaxMl, 0)} ml.`;
      }

      if (Object.keys(errors).length > 0) {
        applyInlineFormErrors(form, errors);
        return;
      }

      const ok = mode === 'set'
        ? setWaterForDate(amountRes.value, targetDate)
        : addWater(amountRes.value, targetDate);

      if (ok && typeof closeModal === 'function') {
        closeModal();
      }
    });
  }

  /* ------------------------------------------------------------------------
   * 4.3 CRUD DE COMIDAS Y OBJETIVOS NUTRICIONALES
   * --------------------------------------------------------------------- */
  function openMealModal(mealId = null, defaultMealType = 'lunch', defaultDate = null) {
    if (typeof openModal !== 'function') {
      notifyUser('El sistema de modales aún no está disponible.', 'warning');
      return;
    }

    const existing = mealId && Array.isArray(state.mealLogs)
      ? state.mealLogs.find((m) => m && m.id === mealId)
      : null;
    const isEdit = Boolean(existing);

    const safeDefaultDate = existing && parseDateKeyLocal(existing.date)
      ? existing.date
      : (defaultDate && parseDateKeyLocal(defaultDate) ? defaultDate : getNutritionDateKey());

    const hasUnknownExistingType = isEdit && !isCanonicalMealType(existing.mealType);
    const safeDefaultType = isEdit
      ? (hasUnknownExistingType ? '' : existing.mealType)
      : (isCanonicalMealType(defaultMealType) ? defaultMealType : 'lunch');

    const unknownOptionHtml = hasUnknownExistingType
      ? `<option value="" selected>Sin clasificar (${Utils.escapeHtml(existing.mealType || 'vacío')}) — elige una opción</option>`
      : '';

    const mealTypeOptions = unknownOptionHtml + MEAL_TYPE_ORDER.map((type) =>
      `<option value="${type}"${safeDefaultType === type ? ' selected' : ''}>${Utils.escapeHtml(MEAL_TYPE_LABELS[type])}</option>`
    ).join('');

    const displayPositiveOrEmpty = (val) => (val !== '' && val !== null && val !== undefined && Number(val) > 0 ? val : '');
    const initialCalories = existing && existing.calories !== undefined && existing.calories !== null ? existing.calories : '';
    const initialTime = existing && existing.time ? String(existing.time) : '';

    const html =
      `<form class="form" id="meal-form" novalidate>` +
      (existing && existing.isDemo
        ? `<div class="estimate-note">Registro marcado como <strong>DEMO</strong>. Si guardas cambios, pasará a ser un registro personal protegido.</div>`
        : '') +
      (hasUnknownExistingType
        ? `<div class="estimate-note">Este registro tenía un tipo no reconocido (<strong>${Utils.escapeHtml(existing.mealType || 'vacío')}</strong>). Selecciona una categoría válida antes de guardar.</div>`
        : '') +
      `<div class="form-group">` +
      `<label class="form-label" for="meal-name">Nombre de la comida o alimento</label>` +
      `<input class="form-control" id="meal-name" name="name" type="text" maxlength="100" required placeholder="Ej.: Pechuga con arroz, yogur griego con fruta..." value="${Utils.escapeHtml(existing ? (existing.name || '') : '')}">` +
      `</div>` +
      `<div class="form-row-2">` +
      `<div class="form-group">` +
      `<label class="form-label" for="meal-date">Fecha</label>` +
      `<input class="form-control" id="meal-date" name="date" type="date" required value="${Utils.escapeHtml(safeDefaultDate)}">` +
      `</div>` +
      `<div class="form-group">` +
      `<label class="form-label" for="meal-type">Momento del día</label>` +
      `<select class="form-control" id="meal-type" name="mealType" required>${mealTypeOptions}</select>` +
      `</div>` +
      `</div>` +
      `<div class="form-row-2">` +
      `<div class="form-group">` +
      `<label class="form-label" for="meal-calories">Calorías (kcal)</label>` +
      `<input class="form-control" id="meal-calories" name="calories" type="number" min="0" max="${NUTRITION_LIMITS.caloriesMax}" step="1" inputmode="numeric" required placeholder="Ej.: 520" value="${Utils.escapeHtml(initialCalories)}">` +
      `</div>` +
      `<div class="form-group">` +
      `<label class="form-label" for="meal-time">Hora (opcional)</label>` +
      `<input class="form-control" id="meal-time" name="time" type="time" value="${Utils.escapeHtml(initialTime)}">` +
      `</div>` +
      `</div>` +
      `<label class="row-wrap mb-xs" style="gap:0.45rem;cursor:pointer;">` +
      `<input type="checkbox" id="meal-is-estimate" name="isEstimate"${existing && existing.isEstimate ? ' checked' : ''}>` +
      `<span class="text-xs text-secondary">Valor aproximado / estimación</span>` +
      `</label>` +
      `<div class="card" style="padding:0.75rem;background:rgba(13,20,32,0.55);">` +
      `<div class="row-between mb-xs" style="flex-wrap:wrap;gap:0.4rem;">` +
      `<span class="form-label" style="margin:0;">Macronutrientes (g, opcional)</span>` +
      `<button type="button" class="btn btn-ghost btn-sm" id="btn-meal-estimate-kcal">Estimar kcal (4/4/9)</button>` +
      `</div>` +
      `<div class="form-row-2">` +
      `<div class="form-group"><label class="form-label" for="meal-protein">Proteínas (g)</label><input class="form-control" id="meal-protein" name="protein" type="number" min="0" max="${NUTRITION_LIMITS.proteinMaxG}" step="0.1" inputmode="decimal" placeholder="0" value="${Utils.escapeHtml(existing ? displayPositiveOrEmpty(existing.protein) : '')}"></div>` +
      `<div class="form-group"><label class="form-label" for="meal-carbs">Carbohidratos (g)</label><input class="form-control" id="meal-carbs" name="carbs" type="number" min="0" max="${NUTRITION_LIMITS.carbsMaxG}" step="0.1" inputmode="decimal" placeholder="0" value="${Utils.escapeHtml(existing ? displayPositiveOrEmpty(existing.carbs) : '')}"></div>` +
      `<div class="form-group"><label class="form-label" for="meal-fat">Grasas (g)</label><input class="form-control" id="meal-fat" name="fat" type="number" min="0" max="${NUTRITION_LIMITS.fatMaxG}" step="0.1" inputmode="decimal" placeholder="0" value="${Utils.escapeHtml(existing ? displayPositiveOrEmpty(existing.fat) : '')}"></div>` +
      `<div class="form-group"><label class="form-label" for="meal-fiber">Fibra (g, opcional)</label><input class="form-control" id="meal-fiber" name="fiber" type="number" min="0" max="${NUTRITION_LIMITS.fiberMaxG}" step="0.1" inputmode="decimal" placeholder="0" value="${Utils.escapeHtml(existing ? displayPositiveOrEmpty(existing.fiber) : '')}"></div>` +
      `</div>` +
      `</div>` +
      `<div class="form-group">` +
      `<label class="form-label" for="meal-notes">Notas (opcional)</label>` +
      `<textarea class="form-control" id="meal-notes" name="notes" rows="2" maxlength="300" placeholder="Marca, preparación o detalles...">${Utils.escapeHtml(existing && existing.notes ? existing.notes : '')}</textarea>` +
      `</div>` +
      `<div class="row-between" style="flex-wrap:wrap;gap:0.5rem;margin-top:0.5rem;">` +
      (isEdit
        ? `<button type="button" class="btn btn-ghost btn-sm" id="btn-meal-delete" style="color:var(--danger,#F06A78);">Eliminar</button>`
        : `<span></span>`) +
      `<div class="row-wrap">` +
      `<button type="button" class="btn btn-ghost" id="btn-meal-cancel">Cancelar</button>` +
      `<button type="submit" class="btn btn-primary">${isEdit ? 'Guardar cambios' : 'Añadir comida'}</button>` +
      `</div>` +
      `</div>` +
      `</form>`;

    openModal(isEdit ? 'Editar comida' : 'Registrar comida', html);

    const form = document.getElementById('meal-form');
    const cancelBtn = document.getElementById('btn-meal-cancel');
    const delBtn = document.getElementById('btn-meal-delete');
    const estimateBtn = document.getElementById('btn-meal-estimate-kcal');
    const estimateCheckbox = document.getElementById('meal-is-estimate');

    if (cancelBtn && typeof closeModal === 'function') {
      cancelBtn.addEventListener('click', closeModal);
    }
    if (delBtn && isEdit) {
      delBtn.addEventListener('click', () => deleteMeal(mealId));
    }
    if (!form) return;

    if (estimateBtn) {
      estimateBtn.addEventListener('click', () => {
        const pInput = form.querySelector('#meal-protein');
        const cInput = form.querySelector('#meal-carbs');
        const fInput = form.querySelector('#meal-fat');
        const kcalInput = form.querySelector('#meal-calories');
        if (!kcalInput) return;

        const estErrors = {};
        const pRes = validateNutritionNumber(pInput, { label: 'Las proteínas', required: false, min: 0, max: NUTRITION_LIMITS.proteinMaxG, allowFloat: true, emptyAsNull: true });
        const cRes = validateNutritionNumber(cInput, { label: 'Los carbohidratos', required: false, min: 0, max: NUTRITION_LIMITS.carbsMaxG, allowFloat: true, emptyAsNull: true });
        const fRes = validateNutritionNumber(fInput, { label: 'Las grasas', required: false, min: 0, max: NUTRITION_LIMITS.fatMaxG, allowFloat: true, emptyAsNull: true });

        if (!pRes.ok) estErrors.protein = pRes.error;
        if (!cRes.ok) estErrors.carbs = cRes.error;
        if (!fRes.ok) estErrors.fat = fRes.error;

        if (Object.keys(estErrors).length > 0) {
          applyInlineFormErrors(form, estErrors);
          notifyUser('Corrige los macronutrientes antes de estimar las calorías.', 'warning');
          return;
        }

        const pVal = pRes.value === null ? 0 : pRes.value;
        const cVal = cRes.value === null ? 0 : cRes.value;
        const fVal = fRes.value === null ? 0 : fRes.value;

        if (pVal === 0 && cVal === 0 && fVal === 0) {
          notifyUser('Introduce al menos proteínas, carbohidratos o grasas para estimar las calorías.', 'info');
          return;
        }

        const estimated = Math.round(pVal * 4 + cVal * 4 + fVal * 9);
        if (estimated > NUTRITION_LIMITS.caloriesMax) {
          applyInlineFormErrors(form, {
            calories: `La estimación (${formatNumberEs(estimated, 0)} kcal) supera el límite de ${formatNumberEs(NUTRITION_LIMITS.caloriesMax, 0)} kcal.`
          });
          return;
        }

        applyInlineFormErrors(form, {});
        kcalInput.value = String(estimated);
        if (estimateCheckbox) estimateCheckbox.checked = true;
        notifyUser(`Calorías estimadas: ${formatNumberEs(estimated, 0)} kcal (4/4/9). Marcado como estimación.`, 'info');
      });
    }

    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const fd = new FormData(form);
      const errors = {};

      const nameRes = Validation.text(fd.get('name'), {
        label: 'El nombre',
        required: true,
        minLen: 1,
        maxLen: 100
      });
      if (!nameRes.ok) errors.name = nameRes.error;

      const dateVal = String(fd.get('date') || '').trim();
      if (!DASH_DATE_RE.test(dateVal) || !parseDateKeyLocal(dateVal)) {
        errors.date = 'Introduce una fecha válida.';
      }

      const rawType = String(fd.get('mealType') || '');
      const mealType = isCanonicalMealType(rawType) ? rawType : null;
      if (!mealType) {
        errors.mealType = 'Selecciona un momento del día válido.';
      }

      const kcalRes = validateNutritionNumber(form.querySelector('[name="calories"]'), {
        label: 'Las calorías',
        required: true,
        min: 0,
        max: NUTRITION_LIMITS.caloriesMax,
        allowFloat: false
      });
      if (!kcalRes.ok) errors.calories = kcalRes.error;

      const timeVal = String(fd.get('time') || '').trim();
      if (timeVal && !DASH_TIME_RE.test(timeVal)) {
        errors.time = 'Introduce una hora válida (HH:MM).';
      }

      const pRes = validateNutritionNumber(form.querySelector('[name="protein"]'), {
        label: 'Las proteínas',
        required: false,
        min: 0,
        max: NUTRITION_LIMITS.proteinMaxG,
        allowFloat: true,
        emptyAsNull: true
      });
      if (!pRes.ok) errors.protein = pRes.error;

      const cRes = validateNutritionNumber(form.querySelector('[name="carbs"]'), {
        label: 'Los carbohidratos',
        required: false,
        min: 0,
        max: NUTRITION_LIMITS.carbsMaxG,
        allowFloat: true,
        emptyAsNull: true
      });
      if (!cRes.ok) errors.carbs = cRes.error;

      const fRes = validateNutritionNumber(form.querySelector('[name="fat"]'), {
        label: 'Las grasas',
        required: false,
        min: 0,
        max: NUTRITION_LIMITS.fatMaxG,
        allowFloat: true,
        emptyAsNull: true
      });
      if (!fRes.ok) errors.fat = fRes.error;

      const fiberRes = validateNutritionNumber(form.querySelector('[name="fiber"]'), {
        label: 'La fibra',
        required: false,
        min: 0,
        max: NUTRITION_LIMITS.fiberMaxG,
        allowFloat: true,
        emptyAsNull: true
      });
      if (!fiberRes.ok) errors.fiber = fiberRes.error;

      const notesRes = Validation.text(fd.get('notes'), {
        label: 'Las notas',
        required: false,
        minLen: 0,
        maxLen: 300
      });
      if (!notesRes.ok) errors.notes = notesRes.error;

      if (Object.keys(errors).length > 0) {
        applyInlineFormErrors(form, errors);
        notifyUser('Revisa los campos marcados antes de guardar la comida.', 'warning');
        const firstInvalid = form.querySelector('.input-invalid');
        if (firstInvalid) firstInvalid.focus();
        return;
      }

      const previousState = Utils.deepClone(state);
      if (!Array.isArray(state.mealLogs)) state.mealLogs = [];

      const proteinVal = pRes.value === null ? 0 : roundToOneDecimal(pRes.value);
      const carbsVal = cRes.value === null ? 0 : roundToOneDecimal(cRes.value);
      const fatVal = fRes.value === null ? 0 : roundToOneDecimal(fRes.value);
      const hasFiberInput = fiberRes.value !== null;
      const isEstimateVal = Boolean(estimateCheckbox && estimateCheckbox.checked);

      if (isEdit) {
        const target = state.mealLogs.find((m) => m && m.id === mealId);
        if (!target) {
          state = previousState;
          notifyUser('La comida ya no existe.', 'warning');
          if (typeof closeModal === 'function') closeModal();
          refreshNutritionDependentViews();
          return;
        }
        target.name = nameRes.value;
        target.date = dateVal;
        target.mealType = mealType;
        target.calories = kcalRes.value;
        target.time = timeVal;
        target.protein = proteinVal;
        target.carbs = carbsVal;
        target.fat = fatVal;
        if (hasFiberInput) {
          target.fiber = roundToOneDecimal(fiberRes.value);
        } else {
          delete target.fiber;
        }
        target.isEstimate = isEstimateVal;
        target.notes = notesRes.value;
        target.isDemo = false; // Proteger edición manual al limpiar datos Demo
      } else {
        const newMeal = {
          id: Utils.uid('meal'),
          date: dateVal,
          mealType,
          name: nameRes.value,
          calories: kcalRes.value,
          time: timeVal,
          protein: proteinVal,
          carbs: carbsVal,
          fat: fatVal,
          isEstimate: isEstimateVal,
          notes: notesRes.value,
          createdAt: new Date().toISOString(),
          isDemo: false
        };
        if (hasFiberInput) {
          newMeal.fiber = roundToOneDecimal(fiberRes.value);
        }
        state.mealLogs.push(newMeal);
      }

      const res = saveState({ silent: true });
      if (!res || !res.ok) {
        state = previousState;
        notifyUser('No se pudo guardar la comida. No se han aplicado los cambios.', 'error');
        return;
      }

      ui.nutritionDate = dateVal;
      if (typeof closeModal === 'function') closeModal();
      notifyUser(isEdit ? 'Comida actualizada.' : 'Comida registrada.', 'success');
      refreshNutritionDependentViews();
    });
  }

function duplicateMeal(mealId, targetDate = getNutritionDateKey()) {
    if (!Array.isArray(state.mealLogs) || state.mealLogs.length === 0) {
      notifyUser('No se encontró la comida para duplicar.', 'warning');
      return false;
    }
    const source = state.mealLogs.find((m) => m && m.id === mealId);
    if (!source) {
      notifyUser('No se encontró la comida para duplicar.', 'warning');
      return false;
    }

    const cleanDate = String(targetDate || '').trim();
    if (!DASH_DATE_RE.test(cleanDate) || !parseDateKeyLocal(cleanDate)) {
      notifyUser('La fecha destino no es válida.', 'warning');
      return false;
    }

    const previousState = Utils.deepClone(state);
    if (!Array.isArray(state.mealLogs)) {
      state.mealLogs = [];
    }
    state.mealLogs.push({
      ...Utils.deepClone(source),
      id: Utils.uid('meal'),
      date: cleanDate,
      createdAt: new Date().toISOString(),
      isDemo: false
    });

    const res = saveState({ silent: true });
    if (!res || !res.ok) {
      state = previousState;
      notifyUser('No se pudo duplicar la comida.', 'error');
      return false;
    }

    const label = cleanDate === getTodayDateKey() ? 'hoy' : `el ${formatShortDateEs(cleanDate)}`;
    notifyUser(`"${source.name || 'Comida'}" copiada en ${label}.`, 'success');
    refreshNutritionDependentViews();
    return true;
  }

function deleteMeal(mealId) {
    if (!Array.isArray(state.mealLogs)) return;
    const target = state.mealLogs.find((m) => m && m.id === mealId);
    if (!target) return;

    const performDelete = () => {
      if (!Array.isArray(state.mealLogs)) return;
      const previousState = Utils.deepClone(state);
      state.mealLogs = state.mealLogs.filter((m) => m && m.id !== mealId);
      const res = saveState({ silent: true });
      if (!res || !res.ok) {
        state = previousState;
        notifyUser('No se pudo eliminar la comida. No se han aplicado los cambios.', 'error');
        return;
      }
      if (typeof closeModal === 'function') closeModal();
      notifyUser('Comida eliminada.', 'info');
      refreshNutritionDependentViews();
    };

    const msg = `¿Quieres eliminar "${target.name || 'esta comida'}" (${formatNumberEs(Number(target.calories) || 0, 0)} kcal)?`;
    if (typeof showConfirm === 'function') {
      showConfirm('Eliminar comida', msg, performDelete, { confirmLabel: 'Eliminar', danger: true });
    } else if (global.confirm(msg)) {
      performDelete();
    }
  }

function openNutritionGoalsModal() {
    if (typeof openModal !== 'function') {
      notifyUser('El sistema de modales aún no está disponible.', 'warning');
      return;
    }

    const goals = getNutritionGoals();
    const valOrEmpty = (val) => (val === null || val === undefined ? '' : val);

    const html =
      `<form class="form" id="nutrition-goals-form" novalidate>` +
      `<p class="text-xs text-secondary mb-xs">Deja en blanco cualquier objetivo que no quieras fijar; aparecerá como <strong>«Sin configurar»</strong>.</p>` +
      `<div class="form-row-2">` +
      `<div class="form-group">` +
      `<label class="form-label" for="ng-calories">Calorías diarias (kcal)</label>` +
      `<input class="form-control" id="ng-calories" name="dailyCaloriesTarget" type="number" min="${NUTRITION_LIMITS.goalCaloriesMin}" max="${NUTRITION_LIMITS.goalCaloriesMax}" step="10" inputmode="numeric" placeholder="Sin configurar" value="${Utils.escapeHtml(valOrEmpty(goals.dailyCaloriesTarget))}">` +
      `</div>` +
      `<div class="form-group">` +
      `<label class="form-label" for="ng-water">Agua diaria (ml)</label>` +
      `<input class="form-control" id="ng-water" name="waterTargetMl" type="number" min="${NUTRITION_LIMITS.goalWaterMinMl}" max="${NUTRITION_LIMITS.goalWaterMaxMl}" step="50" inputmode="numeric" placeholder="Sin configurar" value="${Utils.escapeHtml(valOrEmpty(goals.waterTargetMl))}">` +
      `</div>` +
      `</div>` +
      `<div class="form-row-2">` +
      `<div class="form-group">` +
      `<label class="form-label" for="ng-protein">Proteínas (g)</label>` +
      `<input class="form-control" id="ng-protein" name="proteinTarget" type="number" min="0" max="${NUTRITION_LIMITS.goalProteinMaxG}" step="1" inputmode="numeric" placeholder="Sin configurar" value="${Utils.escapeHtml(valOrEmpty(goals.proteinTarget))}">` +
      `</div>` +
      `<div class="form-group">` +
      `<label class="form-label" for="ng-carbs">Carbohidratos (g)</label>` +
      `<input class="form-control" id="ng-carbs" name="carbsTarget" type="number" min="0" max="${NUTRITION_LIMITS.goalCarbsMaxG}" step="1" inputmode="numeric" placeholder="Sin configurar" value="${Utils.escapeHtml(valOrEmpty(goals.carbsTarget))}">` +
      `</div>` +
      `</div>` +
      `<div class="form-group">` +
      `<label class="form-label" for="ng-fat">Grasas (g)</label>` +
      `<input class="form-control" id="ng-fat" name="fatTarget" type="number" min="0" max="${NUTRITION_LIMITS.goalFatMaxG}" step="1" inputmode="numeric" placeholder="Sin configurar" value="${Utils.escapeHtml(valOrEmpty(goals.fatTarget))}">` +
      `</div>` +
      `<div class="row-wrap" style="justify-content:flex-end;margin-top:0.5rem;">` +
      `<button type="button" class="btn btn-ghost" id="btn-ng-cancel">Cancelar</button>` +
      `<button type="submit" class="btn btn-primary">Guardar objetivos</button>` +
      `</div>` +
      `</form>`;

    openModal('Objetivos nutricionales', html);

    const form = document.getElementById('nutrition-goals-form');
    const cancelBtn = document.getElementById('btn-ng-cancel');
    if (cancelBtn && typeof closeModal === 'function') {
      cancelBtn.addEventListener('click', closeModal);
    }
    if (!form) return;

    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const errors = {};

      const calRes = validateNutritionNumber(form.querySelector('[name="dailyCaloriesTarget"]'), {
        label: 'El objetivo calórico',
        required: false,
        min: NUTRITION_LIMITS.goalCaloriesMin,
        max: NUTRITION_LIMITS.goalCaloriesMax,
        allowFloat: false,
        emptyAsNull: true
      });
      if (!calRes.ok) errors.dailyCaloriesTarget = calRes.error;

      const waterRes = validateNutritionNumber(form.querySelector('[name="waterTargetMl"]'), {
        label: 'El objetivo de agua',
        required: false,
        min: NUTRITION_LIMITS.goalWaterMinMl,
        max: NUTRITION_LIMITS.goalWaterMaxMl,
        allowFloat: false,
        emptyAsNull: true
      });
      if (!waterRes.ok) errors.waterTargetMl = waterRes.error;

      const pRes = validateNutritionNumber(form.querySelector('[name="proteinTarget"]'), {
        label: 'El objetivo de proteínas',
        required: false,
        min: 0,
        max: NUTRITION_LIMITS.goalProteinMaxG,
        allowFloat: false,
        emptyAsNull: true
      });
      if (!pRes.ok) errors.proteinTarget = pRes.error;

      const cRes = validateNutritionNumber(form.querySelector('[name="carbsTarget"]'), {
        label: 'El objetivo de carbohidratos',
        required: false,
        min: 0,
        max: NUTRITION_LIMITS.goalCarbsMaxG,
        allowFloat: false,
        emptyAsNull: true
      });
      if (!cRes.ok) errors.carbsTarget = cRes.error;

      const fRes = validateNutritionNumber(form.querySelector('[name="fatTarget"]'), {
        label: 'El objetivo de grasas',
        required: false,
        min: 0,
        max: NUTRITION_LIMITS.goalFatMaxG,
        allowFloat: false,
        emptyAsNull: true
      });
      if (!fRes.ok) errors.fatTarget = fRes.error;

      if (Object.keys(errors).length > 0) {
        applyInlineFormErrors(form, errors);
        notifyUser('Revisa los objetivos marcados antes de guardar.', 'warning');
        return;
      }

      const previousState = Utils.deepClone(state);
      if (!state.profile || typeof state.profile !== 'object') {
        state.profile = {};
      }
      state.profile.dailyCaloriesTarget = calRes.value;
      state.profile.waterTargetMl = waterRes.value;
      state.profile.proteinTarget = pRes.value;
      state.profile.carbsTarget = cRes.value;
      state.profile.fatTarget = fRes.value;

      const res = saveState({ silent: true });
      if (!res || !res.ok) {
        state = previousState;
        notifyUser('No se pudieron guardar los objetivos nutricionales.', 'error');
        return;
      }

      if (typeof closeModal === 'function') closeModal();
      notifyUser('Objetivos nutricionales actualizados.', 'success');
      refreshNutritionDependentViews();
    });
  }


  /* ------------------------------------------------------------------------
   * 4.4 RENDERIZADO DE LA VISTA DE NUTRICIÓN (#nutrition-content)
   * --------------------------------------------------------------------- */
  function buildNutritionProgressBarHtml(label, current, target, unit, decimals = 0, barColor = 'rgba(120,185,255,0.85)') {
    const safeCurrent = Math.max(0, Number(current) || 0);
    const hasTarget = target !== null && target !== undefined && Number.isFinite(Number(target)) && Number(target) >= 0;
    const safeTarget = hasTarget ? Number(target) : null;

    if (!hasTarget) {
      return (
        `<div class="stack-xs" style="gap:0.25rem;">` +
        `<div class="row-between text-xs">` +
        `<span class="text-primary"><strong>${Utils.escapeHtml(label)}</strong></span>` +
        `<span class="text-secondary">${formatNumberEs(safeCurrent, decimals)} ${unit} · Objetivo: Sin configurar</span>` +
        `</div>` +
        `<div style="height:8px;border-radius:999px;background:rgba(120,185,255,0.12);overflow:hidden;"></div>` +
        `</div>`
      );
    }

    const rawPct = safeTarget > 0 ? (safeCurrent / safeTarget) * 100 : (safeCurrent > 0 ? 100 : 0);
    const widthPct = Math.max(0, Math.min(100, rawPct));
    const exceeded = safeCurrent > safeTarget;
    const effectiveColor = exceeded ? 'rgba(245,185,81,0.9)' : barColor;
    const pctLabel = safeTarget > 0 ? ` (${Math.round(rawPct)}%)` : '';

    return (
      `<div class="stack-xs" style="gap:0.25rem;">` +
      `<div class="row-between text-xs">` +
      `<span class="text-primary"><strong>${Utils.escapeHtml(label)}</strong></span>` +
      `<span class="text-secondary">${formatNumberEs(safeCurrent, decimals)} / ${formatNumberEs(safeTarget, decimals)} ${unit}${pctLabel}</span>` +
      `</div>` +
      `<div style="height:8px;border-radius:999px;background:rgba(120,185,255,0.12);overflow:hidden;">` +
      `<div style="height:100%;width:${widthPct.toFixed(1)}%;border-radius:999px;background:${effectiveColor};transition:width 0.2s ease;"></div>` +
      `</div>` +
      `</div>`
    );
  }

function buildWeeklyNutritionCardHtml(endDateKey, goals) {
    const week = getWeeklyNutritionSummary(endDateKey);
    const targetCal = goals.dailyCaloriesTarget;
    const maxCal = Math.max(
      targetCal !== null && targetCal > 0 ? targetCal : 0,
      ...week.map((d) => d.calories),
      1
    );

    const rowsHtml = week.map((d) => {
      const pct = Math.max(0, Math.min(100, (d.calories / maxCal) * 100));
      const isSelected = d.date === endDateKey;
      const barColor = targetCal !== null && targetCal > 0 && d.calories > targetCal
        ? 'rgba(245,185,81,0.88)'
        : (isSelected ? 'rgba(120,185,255,0.95)' : 'rgba(120,185,255,0.55)');

      return (
        `<button type="button" data-nut-week-date="${Utils.escapeHtml(d.date)}" style="width:100%;display:grid;grid-template-columns:72px 1fr 125px;gap:0.6rem;align-items:center;padding:0.3rem 0.4rem;border:none;border-radius:8px;background:${isSelected ? 'rgba(120,185,255,0.1)' : 'transparent'};cursor:pointer;text-align:left;">` +
        `<span class="text-xs ${isSelected ? 'text-primary' : 'text-secondary'}">${Utils.escapeHtml(d.label)}</span>` +
        `<span style="display:block;height:8px;border-radius:999px;background:rgba(120,185,255,0.1);overflow:hidden;">` +
        `<span style="display:block;height:100%;width:${pct.toFixed(1)}%;border-radius:999px;background:${barColor};"></span>` +
        `</span>` +
        `<span class="text-xs text-secondary" style="text-align:right;">${formatNumberEs(d.calories, 0)} kcal · ${formatNumberEs(d.waterMl, 0)} ml</span>` +
        `</button>`
      );
    }).join('');

    return (
      `<div class="card">` +
      `<div class="row-between mb-sm">` +
      `<h3 class="card-title">Últimos 7 días</h3>` +
      `<span class="text-xs text-secondary">Pulsa un día para abrirlo</span>` +
      `</div>` +
      `<div class="stack-xs" style="gap:0.2rem;">${rowsHtml}</div>` +
      `</div>`
    );
  }

function renderNutritionView() {
    const container = document.getElementById('nutrition-content');
    if (!container) return;

    const dateKey = getNutritionDateKey();
    const today = getTodayDateKey();
    const isToday = dateKey === today;
    const goals = getNutritionGoals();
    const totals = getNutritionTotalsForDate(dateKey);
    const dayMeals = getMealsForDate(dateKey);

    // Plan nutricional previsto según la agenda semanal. No crea registros de comidas ni de agua.
    const weekday = parseDateKeyLocal(dateKey).getDay();
    const nutritionPlanByDay = {
      1: {
        breakfastTime: '08:00',
        breakfast: 'Batido: 250 ml de leche entera + 30 g de proteína en polvo + 30–40 g de crema de arroz + 1 plátano. Acompañar con zumo de naranja y café. Creatina: 3–5 g.',
        snackTime: '11:50',
        snack: '1 plátano + 20 g de almendras o nueces.',
        snackNote: 'Tentempié pequeño; no sustituye a la merienda.',
        snackPmTime: '17:40',
        snackPm: 'Después de entrenar y para llevar: 1 plátano + 250 ml de leche entera, o un pequeño bocadillo de 60 g de pan con pavo.'
      },
      2: {
        breakfastTime: '07:15',
        breakfast: 'Batido: 250 ml de leche entera + 30 g de proteína en polvo + 30–40 g de crema de arroz + 1 plátano. Acompañar con zumo de naranja y café. Creatina: 3–5 g.',
        snackTime: '10:55',
        snack: 'Mini bocadillo: 60 g de pan + 40–50 g de pavo y una loncha de queso.',
        snackNote: 'Fácil de llevar y comer durante el descanso.',
        snackPmTime: '18:00',
        snackPm: 'Yogur griego natural 200 g + 35–40 g de granola + 15–20 g de nueces.'
      },
      3: {
        breakfastTime: '08:00',
        breakfast: 'Batido: 250 ml de leche entera + 30 g de proteína en polvo + 30–40 g de crema de arroz + 1 plátano. Acompañar con zumo de naranja y café. Creatina: 3–5 g.',
        snackTime: '11:50',
        snack: 'Yogur griego natural 150–170 g + 25–30 g de granola.',
        snackNote: 'Llevar en bolsa térmica si no puedes refrigerarlo.',
        snackPmTime: '18:10',
        snackPm: 'Después de entrenar: bocadillo con 80 g de pan + 60–80 g de pavo o pollo + 1 loncha de queso. Añadir una pieza de fruta si sigues con hambre.'
      },
      4: {
        breakfastTime: '08:15',
        breakfast: 'Batido: 250 ml de leche entera + 30 g de proteína en polvo + 30–40 g de crema de arroz + 1 plátano. Acompañar con zumo de naranja y café. Creatina: 3–5 g.',
        snackTime: '11:50',
        snack: '1 plátano + 20 g de nueces o almendras.',
        snackNote: 'Tentempié de media mañana.',
        snackPmTime: '18:00',
        snackPm: '2 tostadas (unos 80 g de pan) + 15–20 g de crema de cacahuete + 1 plátano. Si resulta mucha cantidad, tomar la fruta aparte más tarde.'
      },
      5: {
        breakfastTime: '08:30',
        breakfast: 'Batido: 250 ml de leche entera + 30 g de proteína en polvo + 30–40 g de crema de arroz + 1 plátano. Acompañar con zumo de naranja y café. Creatina: 3–5 g.',
        snackTime: '11:50',
        snack: 'Mini bocadillo: 60 g de pan + 40–50 g de pavo o queso.',
        snackNote: 'Tentempié fácil de llevar.',
        snackPmTime: '18:10',
        snackPm: 'Después de entrenar: batido con 250 ml de leche entera + 1 plátano + 30 g de avena + 15 g de crema de cacahuete. No añadir proteína en polvo si ya alcanzas tu objetivo diario.'
      },
      6: {
        breakfastTime: '09:15',
        breakfast: 'Batido: 250 ml de leche + 30 g de proteína + 30–40 g de crema de arroz + 1 plátano. Zumo si apetece. Creatina: 3–5 g. Si no entra todo, dividir el batido.',
        snackTime: '11:30',
        snack: '1 pieza de fruta + 20 g de frutos secos, si tienes hambre entre desayuno y comida.',
        snackNote: 'Opcional según hambre.',
        snackPmTime: '17:30',
        snackPm: 'Yogur griego 200 g + 40 g de granola + 15 g de nueces. Si tienes más hambre, añadir una fruta.'
      },
      0: {
        breakfastTime: '09:15',
        breakfast: 'Batido: 250 ml de leche + 30 g de proteína + 30–40 g de crema de arroz + 1 plátano. Zumo si apetece. Creatina: 3–5 g. Si no entra todo, dividir el batido.',
        snackTime: '11:30',
        snack: '1 pieza de fruta + 20 g de frutos secos, si tienes hambre entre desayuno y comida.',
        snackNote: 'Opcional según hambre.',
        snackPmTime: '17:30',
        snackPm: 'Bocadillo de 70–80 g de pan con queso y pavo, más una pieza de fruta.'
      }
    };
    const nutritionPlan = nutritionPlanByDay[weekday];
    const waterPlan = [
      { time: '09:00', label: 'Mañana' },
      { time: '11:30', label: 'Media mañana' },
      { time: '14:30', label: 'Comida' },
      { time: '17:30', label: 'Tarde' },
      { time: '20:00', label: 'Noche' }
    ];
    const nutritionPlanHtml =
      `<div class="card mb-md">` +
      `<div class="row-between mb-sm" style="gap:0.5rem;flex-wrap:wrap;"><h3 class="card-title">Plan previsto para este día</h3><span class="badge">Según calendario · no registrado</span></div>` +
      `<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:0.75rem;">` +
      `<div class="card" style="padding:0.85rem;background:rgba(13,20,32,0.55);"><div class="row-between mb-xs"><strong class="text-sm text-primary">Desayuno</strong><span class="badge">${nutritionPlan.breakfastTime}</span></div><p class="text-xs text-secondary">${Utils.escapeHtml(nutritionPlan.breakfast)}</p></div>` +
      `<div class="card" style="padding:0.85rem;background:rgba(13,20,32,0.55);"><div class="row-between mb-xs"><strong class="text-sm text-primary">Tentempié de media mañana</strong><span class="badge">${nutritionPlan.snackTime}</span></div><p class="text-xs text-secondary">${Utils.escapeHtml(nutritionPlan.snack)}</p><p class="text-xs text-secondary">${Utils.escapeHtml(nutritionPlan.snackNote)}</p></div>` +
      `<div class="card" style="padding:0.85rem;background:rgba(13,20,32,0.55);"><div class="row-between mb-xs"><strong class="text-sm text-primary">Merienda de tarde</strong><span class="badge">${nutritionPlan.snackPmTime}</span></div><p class="text-xs text-secondary">${Utils.escapeHtml(nutritionPlan.snackPm)}</p></div>` +
      `<div class="card" style="padding:0.85rem;background:rgba(13,20,32,0.55);"><div class="row-between mb-xs"><strong class="text-sm text-primary">Recordatorios de agua</strong><span class="badge">400 ml cada toma</span></div><div class="row-wrap" style="gap:0.35rem;">${waterPlan.map((item) => `<span class="badge">${item.time} · ${item.label}</span>`).join('')}</div><p class="text-xs text-secondary mt-xs">Total orientativo: 2.000 ml repartidos. Ajustar según sed, calor y ejercicio; no hace falta beber de golpe.</p></div>` +
      `</div><p class="text-xs text-secondary mt-sm">La planificación es orientativa. Marca o registra en los controles inferiores únicamente lo que hayas consumido realmente.</p></div>`;

    let balanceBadge = '';
    if (goals.dailyCaloriesTarget === null) {
      balanceBadge = `<span class="badge">Objetivo: Sin configurar</span>`;
    } else {
      const calDiff = goals.dailyCaloriesTarget - totals.calories;
      balanceBadge = calDiff >= 0
        ? `<span class="badge badge-primary">Restan ${formatNumberEs(calDiff, 0)} kcal</span>`
        : `<span class="badge badge-warning">Exceso ${formatNumberEs(Math.abs(calDiff), 0)} kcal</span>`;
    }

    const waterBadge = goals.waterTargetMl !== null && goals.waterTargetMl > 0
      ? (() => {
          const waterPct = Math.round((totals.waterMl / goals.waterTargetMl) * 100);
          return `<span class="badge ${waterPct >= 100 ? 'badge-success' : ''}">${waterPct}%</span>`;
        })()
      : `<span class="badge">Sin configurar</span>`;

    const buildMealRowHtml = (m, showUnknownTypeBadge = false) => {
      const metaParts = [];
      if (m.time) metaParts.push(m.time);
      if (m.quantity) metaParts.push(m.quantity);
      if (Number(m.protein) > 0) metaParts.push(`P ${formatNumberEs(m.protein, 1)}g`);
      if (Number(m.carbs) > 0) metaParts.push(`C ${formatNumberEs(m.carbs, 1)}g`);
      if (Number(m.fat) > 0) metaParts.push(`G ${formatNumberEs(m.fat, 1)}g`);
      if (Number(m.fiber) > 0) metaParts.push(`F ${formatNumberEs(m.fiber, 1)}g`);

      const dupTarget = isToday ? dateKey : today;
      const dupLabel = isToday ? 'Duplicar' : 'Copiar a hoy';
      const unknownTag = showUnknownTypeBadge
        ? ` <span class="badge badge-warning">Tipo: ${Utils.escapeHtml(m.mealType || 'sin definir')}</span>`
        : '';
      const estimateTag = m.isEstimate ? ' <span class="badge">Estimación</span>' : '';
      const demoTag = m.isDemo ? ' <span class="badge badge-demo">DEMO</span>' : '';

      return (
        `<div class="row-between" style="padding:0.45rem 0;border-bottom:1px solid rgba(120,185,255,0.08);gap:0.5rem;flex-wrap:wrap;">` +
        `<div class="stack-xs" style="gap:0.1rem;min-width:0;flex:1;">` +
        `<span class="text-sm text-primary">${Utils.escapeHtml(m.name || 'Comida')}${unknownTag}${estimateTag}${demoTag}</span>` +
        `<span class="text-xs text-secondary">${formatNumberEs(Number(m.calories) || 0, 0)} kcal${metaParts.length > 0 ? ` · ${Utils.escapeHtml(metaParts.join(' · '))}` : ''}</span>` +
        (m.notes ? `<span class="text-xs text-secondary">${Utils.escapeHtml(m.notes)}</span>` : '') +
        `</div>` +
        `<div class="row-wrap" style="gap:0.25rem;flex-shrink:0;">` +
        `<button type="button" class="btn btn-ghost btn-sm" data-meal-dup="${Utils.escapeHtml(m.id)}" data-meal-dup-date="${Utils.escapeHtml(dupTarget)}">${dupLabel}</button>` +
        `<button type="button" class="btn btn-ghost btn-sm" data-meal-edit="${Utils.escapeHtml(m.id)}">Editar</button>` +
        `<button type="button" class="btn btn-ghost btn-sm" data-meal-del="${Utils.escapeHtml(m.id)}" aria-label="Eliminar comida">×</button>` +
        `</div>` +
        `</div>`
      );
    };

    const mealsByTypeHtml = MEAL_TYPE_ORDER.map((type) => {
      const slotMeals = dayMeals.filter((m) => m.mealType === type);
      const slotKcal = Math.round(slotMeals.reduce((acc, m) => acc + (Number(m.calories) || 0), 0));

      return (
        `<div class="card mb-xs" style="padding:0.85rem;background:rgba(13,20,32,0.55);">` +
        `<div class="row-between mb-xs" style="gap:0.5rem;">` +
        `<div class="row-wrap" style="gap:0.4rem;">` +
        `<strong class="text-sm text-primary">${Utils.escapeHtml(MEAL_TYPE_LABELS[type])}</strong>` +
        (slotMeals.length > 0 ? `<span class="badge">${formatNumberEs(slotKcal, 0)} kcal</span>` : '') +
        `</div>` +
        `<button type="button" class="btn btn-ghost btn-sm" data-meal-add-type="${type}">+ Añadir</button>` +
        `</div>` +
        (slotMeals.length > 0
          ? `<div class="stack-xs" style="gap:0;">${slotMeals.map((m) => buildMealRowHtml(m, false)).join('')}</div>`
          : `<p class="text-xs text-secondary">Sin registros.</p>`) +
        `</div>`
      );
    }).join('');

    const unknownTypeMeals = dayMeals.filter((m) => !isCanonicalMealType(m.mealType));
    const unknownTypeCardHtml = unknownTypeMeals.length > 0
      ? `<div class="card mb-xs" style="padding:0.85rem;background:rgba(13,20,32,0.55);border-color:rgba(245,185,81,0.45);">` +
        `<div class="row-between mb-xs" style="gap:0.5rem;">` +
        `<div class="row-wrap" style="gap:0.4rem;">` +
        `<strong class="text-sm text-primary">Sin clasificar (tipo no reconocido)</strong>` +
        `<span class="badge badge-warning">${unknownTypeMeals.length}</span>` +
        `</div>` +
        `</div>` +
        `<div class="stack-xs" style="gap:0;">${unknownTypeMeals.map((m) => buildMealRowHtml(m, true)).join('')}</div>` +
        `</div>`
      : '';

    container.innerHTML =
      `<div class="card mb-md">` +
      `<div class="row-between" style="flex-wrap:wrap;gap:0.65rem;">` +
      `<div class="row-wrap" style="gap:0.4rem;align-items:center;">` +
      `<button type="button" class="btn btn-ghost btn-sm" id="nut-date-prev" aria-label="Día anterior">‹</button>` +
      `<input class="form-control" id="nut-date-picker" type="date" value="${Utils.escapeHtml(dateKey)}" aria-label="Fecha de nutrición" style="width:auto;">` +
      `<button type="button" class="btn btn-ghost btn-sm" id="nut-date-next" aria-label="Día siguiente">›</button>` +
      (!isToday ? `<button type="button" class="btn btn-secondary btn-sm" id="nut-date-today">Hoy</button>` : `<span class="badge badge-success">Hoy</span>`) +
      `</div>` +
      `<div class="row-wrap" style="gap:0.45rem;">` +
      `<button type="button" class="btn btn-ghost btn-sm" id="btn-nut-goals">Objetivos</button>` +
      `<button type="button" class="btn btn-primary btn-sm" id="btn-nut-add-meal">+ Añadir comida</button>` +
      `</div>` +
      `</div>` +
      `</div>` +
      nutritionPlanHtml +
      `<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:1rem;" class="mb-md">` +
      `<div class="card">` +
      `<div class="row-between mb-sm" style="flex-wrap:wrap;gap:0.4rem;">` +
      `<h3 class="card-title">Balance diario</h3>` +
      balanceBadge +
      `</div>` +
      `<div class="stack-sm">` +
      buildNutritionProgressBarHtml('Calorías', totals.calories, goals.dailyCaloriesTarget, 'kcal', 0, 'rgba(120,185,255,0.92)') +
      buildNutritionProgressBarHtml('Proteínas', totals.protein, goals.proteinTarget, 'g', 1, 'rgba(72,209,165,0.88)') +
      buildNutritionProgressBarHtml('Carbohidratos', totals.carbs, goals.carbsTarget, 'g', 1, 'rgba(155,135,245,0.88)') +
      buildNutritionProgressBarHtml('Grasas', totals.fat, goals.fatTarget, 'g', 1, 'rgba(245,185,81,0.75)') +
      (totals.fiber > 0 ? `<span class="text-xs text-secondary">Fibra registrada: <strong class="text-primary">${formatNumberEs(totals.fiber, 1)} g</strong></span>` : '') +
      `</div>` +
      `</div>` +
      `<div class="card">` +
      `<div class="row-between mb-sm" style="flex-wrap:wrap;gap:0.4rem;">` +
      `<h3 class="card-title">Hidratación</h3>` +
      waterBadge +
      `</div>` +
      `<div class="mb-sm">` +
      buildNutritionProgressBarHtml('Agua', totals.waterMl, goals.waterTargetMl, 'ml', 0, 'rgba(76,195,255,0.92)') +
      `</div>` +
      `<div class="row-wrap" style="gap:0.4rem;">` +
      `<button type="button" class="btn btn-primary btn-sm" data-water-add="250">+250 ml</button>` +
      `<button type="button" class="btn btn-secondary btn-sm" data-water-add="500">+500 ml</button>` +
      `<button type="button" class="btn btn-ghost btn-sm" data-water-sub="250">-250 ml</button>` +
      `<button type="button" class="btn btn-ghost btn-sm" id="btn-water-custom">Personalizado</button>` +
      (totals.waterMl > 0 ? `<button type="button" class="btn btn-ghost btn-sm" id="btn-water-reset">Reiniciar</button>` : '') +
      `</div>` +
      `</div>` +
      `</div>` +
      `<div class="card mb-md">` +
      `<div class="row-between mb-sm">` +
      `<h3 class="card-title">Comidas de ${Utils.escapeHtml(isToday ? 'hoy' : formatShortDateEs(dateKey))}</h3>` +
      `<span class="badge">${totals.mealsCount} registro${totals.mealsCount === 1 ? '' : 's'}</span>` +
      `</div>` +
      mealsByTypeHtml +
      unknownTypeCardHtml +
      `</div>` +
      buildWeeklyNutritionCardHtml(dateKey, goals);

    const prevBtn = container.querySelector('#nut-date-prev');
    const nextBtn = container.querySelector('#nut-date-next');
    const todayBtn = container.querySelector('#nut-date-today');
    const picker = container.querySelector('#nut-date-picker');
    const goalsBtn = container.querySelector('#btn-nut-goals');
    const addMealBtn = container.querySelector('#btn-nut-add-meal');

    if (prevBtn) prevBtn.addEventListener('click', () => setNutritionDate(shiftDateKey(dateKey, -1)));
    if (nextBtn) nextBtn.addEventListener('click', () => setNutritionDate(shiftDateKey(dateKey, 1)));
    if (todayBtn) todayBtn.addEventListener('click', () => setNutritionDate(today));
    if (picker) {
      picker.addEventListener('change', () => {
        if (!setNutritionDate(picker.value)) {
          picker.value = dateKey;
        }
      });
    }
    if (goalsBtn) goalsBtn.addEventListener('click', openNutritionGoalsModal);
    if (addMealBtn) addMealBtn.addEventListener('click', () => openMealModal(null, 'lunch', dateKey));

    container.querySelectorAll('[data-water-add]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const parsed = parseWaterInteger(
          btn.getAttribute('data-water-add'),
          NUTRITION_LIMITS.waterEntryMinMl,
          NUTRITION_LIMITS.waterEntryMaxMl,
          'La cantidad de agua'
        );
        if (!parsed.ok) {
          notifyUser(parsed.error, 'warning');
          return;
        }
        addWater(parsed.value, dateKey);
      });
    });

    container.querySelectorAll('[data-water-sub]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const parsed = parseWaterInteger(
          btn.getAttribute('data-water-sub'),
          NUTRITION_LIMITS.waterEntryMinMl,
          NUTRITION_LIMITS.waterEntryMaxMl,
          'La cantidad a descontar'
        );
        if (!parsed.ok) {
          notifyUser(parsed.error, 'warning');
          return;
        }
        adjustWater(-parsed.value, dateKey);
      });
    });

    const customWaterBtn = container.querySelector('#btn-water-custom');
    if (customWaterBtn) customWaterBtn.addEventListener('click', () => openCustomWaterModal(dateKey));

    const resetWaterBtn = container.querySelector('#btn-water-reset');
    if (resetWaterBtn) resetWaterBtn.addEventListener('click', () => resetWaterForDate(dateKey));

    container.querySelectorAll('[data-meal-add-type]').forEach((btn) => {
      btn.addEventListener('click', () => {
        openMealModal(null, btn.getAttribute('data-meal-add-type'), dateKey);
      });
    });

    container.querySelectorAll('[data-meal-edit]').forEach((btn) => {
      btn.addEventListener('click', () => openMealModal(btn.getAttribute('data-meal-edit')));
    });

    container.querySelectorAll('[data-meal-dup]').forEach((btn) => {
      btn.addEventListener('click', () => {
        duplicateMeal(btn.getAttribute('data-meal-dup'), btn.getAttribute('data-meal-dup-date'));
      });
    });

    container.querySelectorAll('[data-meal-del]').forEach((btn) => {
      btn.addEventListener('click', () => deleteMeal(btn.getAttribute('data-meal-del')));
    });

    container.querySelectorAll('[data-nut-week-date]').forEach((btn) => {
      btn.addEventListener('click', () => setNutritionDate(btn.getAttribute('data-nut-week-date')));
    });
  }


/* === FIN BLOQUE 4: NUTRICIÓN E HIDRATACIÓN (app.js) === */

/* === INICIO BLOQUE 5: HÁBITOS Y SUPLEMENTOS (app.js) === */

  /* ------------------------------------------------------------------------
   * 5.1 CONSTANTES, HELPERS DE MODELO Y RACHAS DE HÁBITOS
   * --------------------------------------------------------------------- */
  const HABITS_SUPPS_TABS = new Set(['habitos', 'suplementos']);

  const SUPPLEMENT_TIME_LABELS = {
    morning: 'Mañana',
    pre_workout: 'Pre-entreno',
    post_workout: 'Post-entreno',
    with_meal: 'Con comida',
    evening: 'Noche',
    anytime: 'Cualquier momento'
  };

function getSupplementTimingLabel(supp) {
    if (!supp || typeof supp !== 'object') return 'Cualquier momento';
    if (typeof supp.timing === 'string' && Object.prototype.hasOwnProperty.call(SUPPLEMENT_TIME_LABELS, supp.timing)) {
      return SUPPLEMENT_TIME_LABELS[supp.timing];
    }
    if (typeof supp.timeHint === 'string' && supp.timeHint.trim() !== '') {
      return supp.timeHint.trim();
    }
    if (typeof supp.timing === 'string' && supp.timing.trim() !== '') {
      return supp.timing.trim();
    }
    return 'Cualquier momento';
  }

  function getHabitsDateKey() {
    if (ui.habitsDate && parseDateKeyLocal(ui.habitsDate)) {
      return ui.habitsDate;
    }
    return getTodayDateKey();
  }

  function setHabitsDate(dateKey) {
    const clean = String(dateKey || '').trim();
    if (!DASH_DATE_RE.test(clean) || !parseDateKeyLocal(clean)) {
      notifyUser('Introduce una fecha válida.', 'warning');
      return false;
    }
    ui.habitsDate = clean;
    renderHabitsView();
    return true;
  }

  function isHabitActive(habit) {
    return Boolean(habit) && habit.active !== false;
  }

  function isSupplementActive(supp) {
    return Boolean(supp) && supp.active !== false;
  }

  function getHabitDayMap(dateKey) {
    if (!state.habitLogs || typeof state.habitLogs !== 'object') return {};
    const map = state.habitLogs[dateKey];
    return map && typeof map === 'object' ? map : {};
  }

  function getSupplementDayMap(dateKey) {
    if (!state.supplementLogs || typeof state.supplementLogs !== 'object') return [];
    const list = state.supplementLogs[dateKey];
    if (!Array.isArray(list)) return [];
    return Array.from(
      new Set(
        list.filter((id) => typeof id === 'string' && id.trim() !== '')
      )
    );
  }

function isHabitCompletedOnDate(habitId, dateKey) {
    return Boolean(getHabitDayMap(dateKey)[habitId]);
  }

  function isSupplementTakenOnDate(suppId, dateKey) {
    if (typeof suppId !== 'string' || !suppId) return false;
    return getSupplementDayMap(dateKey).includes(suppId);
  }


  /** Racha actual (días consecutivos hacia atrás hasta endDateKey). */
  function computeHabitStreak(habitId, endDateKey = getTodayDateKey()) {
    const baseDate = parseDateKeyLocal(endDateKey) ? endDateKey : getTodayDateKey();
    let streak = 0;
    for (let offset = 0; offset < 365; offset++) {
      const key = shiftDateKey(baseDate, -offset);
      if (isHabitCompletedOnDate(habitId, key)) {
        streak += 1;
      } else {
        // Si hoy aún no se ha marcado, permitir continuar contando desde ayer
        if (offset === 0 && baseDate === getTodayDateKey()) {
          continue;
        }
        break;
      }
    }
    return streak;
  }

  function computeHabitWeeklyRate(habitId, endDateKey = getTodayDateKey()) {
    const baseDate = parseDateKeyLocal(endDateKey) ? endDateKey : getTodayDateKey();
    let done = 0;
    for (let offset = -6; offset <= 0; offset++) {
      if (isHabitCompletedOnDate(habitId, shiftDateKey(baseDate, offset))) {
        done += 1;
      }
    }
    return { done, total: 7, pct: Math.round((done / 7) * 100) };
  }

  function refreshHabitsDependentViews() {
    if (ui.currentView === 'habitos') renderHabitsView();
    if (ui.currentView === 'inicio' && typeof renderDashboard === 'function') renderDashboard();
  }

  /* ------------------------------------------------------------------------
   * 5.2 REGISTRO DIARIO (COMPATIBLE CON dashboardToggleHabit() DEL BLOQUE 2)
   * --------------------------------------------------------------------- */
  function toggleHabit(habitId, dateKey = getHabitsDateKey()) {
    const targetDate = String(dateKey || '').trim();
    if (!DASH_DATE_RE.test(targetDate) || !parseDateKeyLocal(targetDate)) {
      notifyUser('Fecha no válida para registrar el hábito.', 'warning');
      return false;
    }

    const habit = Array.isArray(state.habits)
      ? state.habits.find((h) => h && h.id === habitId)
      : null;
    if (!habit) {
      notifyUser('No se encontró el hábito seleccionado.', 'warning');
      return false;
    }

    if (!isHabitActive(habit)) {
      notifyUser('Este hábito está inactivo. Actívalo para registrar nuevos cumplimientos.', 'info');
      refreshHabitsDependentViews();
      return false;
    }

    const previousState = Utils.deepClone(state);
    if (!state.habitLogs || typeof state.habitLogs !== 'object') {
      state.habitLogs = {};
    }

    const dayMap = { ...getHabitDayMap(targetDate) };
    if (dayMap[habitId]) {
      delete dayMap[habitId];
    } else {
      dayMap[habitId] = true;
    }

    if (Object.keys(dayMap).length > 0) {
      state.habitLogs[targetDate] = dayMap;
    } else {
      delete state.habitLogs[targetDate];
    }

    const res = saveState({ silent: true });
    if (!res || !res.ok) {
      state = previousState;
      notifyUser('No se pudo guardar el estado del hábito. No se han aplicado cambios.', 'error');
      refreshHabitsDependentViews();
      return false;
    }

    refreshHabitsDependentViews();
    return true;
  }

function toggleSupplement(suppId, dateKey = getHabitsDateKey()) {
    const targetDate = String(dateKey || '').trim();
    if (!DASH_DATE_RE.test(targetDate) || !parseDateKeyLocal(targetDate)) {
      notifyUser('Fecha no válida para registrar el suplemento.', 'warning');
      return false;
    }

    const supp = Array.isArray(state.supplements)
      ? state.supplements.find((s) => s && s.id === suppId)
      : null;
    if (!supp) {
      notifyUser('No se encontró el suplemento seleccionado.', 'warning');
      return false;
    }

    if (!isSupplementActive(supp)) {
      notifyUser('Este suplemento está inactivo. Actívalo para registrar nuevas tomas.', 'info');
      refreshHabitsDependentViews();
      return false;
    }

    const previousState = Utils.deepClone(state);
    if (!state.supplementLogs || typeof state.supplementLogs !== 'object') {
      state.supplementLogs = {};
    }

    const currentIds = getSupplementDayMap(targetDate);
    const nextIds = currentIds.includes(suppId)
      ? currentIds.filter((id) => id !== suppId)
      : [...currentIds, suppId];

    if (nextIds.length > 0) {
      state.supplementLogs[targetDate] = nextIds;
    } else {
      delete state.supplementLogs[targetDate];
    }

    const res = saveState({ silent: true });
    if (!res || !res.ok) {
      state = previousState;
      notifyUser('No se pudo guardar el registro del suplemento. No se han aplicado cambios.', 'error');
      refreshHabitsDependentViews();
      return false;
    }

    refreshHabitsDependentViews();
    return true;
  }


  /* ------------------------------------------------------------------------
   * 5.3 CRUD DE HÁBITOS
   * --------------------------------------------------------------------- */
  function openHabitModal(habitId = null) {
    if (typeof openModal !== 'function') {
      notifyUser('El sistema de modales aún no está disponible.', 'warning');
      return;
    }

    const existing = habitId && Array.isArray(state.habits)
      ? state.habits.find((h) => h && h.id === habitId)
      : null;
    const isEdit = Boolean(existing);
    const activeChecked = existing ? existing.active !== false : true;
    const trainingChecked = Boolean(existing && existing.isTrainingHabit === true);

    const html =
      `<form class="form" id="habit-form" novalidate>` +
      (existing && existing.isDemo
        ? `<div class="estimate-note">Hábito marcado como <strong>DEMO</strong>. Si guardas cambios, pasará a ser un registro personal protegido.</div>`
        : '') +
      `<div class="form-group">` +
      `<label class="form-label" for="hab-name">Nombre del hábito</label>` +
      `<input class="form-control" id="hab-name" name="name" type="text" maxlength="80" required placeholder="Ej.: Caminar 8 000 pasos, dormir 7h+, entrenar..." value="${Utils.escapeHtml(existing ? (existing.name || '') : '')}">` +
      `</div>` +
      `<div class="form-group">` +
      `<label class="form-label" for="hab-notes">Notas / criterio (opcional)</label>` +
      `<textarea class="form-control" id="hab-notes" name="notes" rows="2" maxlength="250" placeholder="Detalles para considerarlo cumplido...">${Utils.escapeHtml(existing && existing.notes ? existing.notes : '')}</textarea>` +
      `</div>` +
      `<label class="row-wrap mb-xs" style="gap:0.5rem;cursor:pointer;">` +
      `<input type="checkbox" id="hab-is-training" name="isTrainingHabit"${trainingChecked ? ' checked' : ''}>` +
      `<span class="text-sm text-primary">Marcar automáticamente al finalizar un entrenamiento</span>` +
      `</label>` +
      `<label class="row-wrap mb-sm" style="gap:0.5rem;cursor:pointer;">` +
      `<input type="checkbox" id="hab-active" name="active"${activeChecked ? ' checked' : ''}>` +
      `<span class="text-sm text-secondary">Hábito activo</span>` +
      `</label>` +
      `<div class="row-between" style="flex-wrap:wrap;gap:0.5rem;margin-top:0.5rem;">` +
      (isEdit
        ? `<button type="button" class="btn btn-ghost btn-sm" id="btn-hab-delete" style="color:var(--danger,#F06A78);">Eliminar</button>`
        : `<span></span>`) +
      `<div class="row-wrap">` +
      `<button type="button" class="btn btn-ghost" id="btn-hab-cancel">Cancelar</button>` +
      `<button type="submit" class="btn btn-primary">${isEdit ? 'Guardar cambios' : 'Crear hábito'}</button>` +
      `</div>` +
      `</div>` +
      `</form>`;

    openModal(isEdit ? 'Editar hábito' : 'Nuevo hábito', html);

    const form = document.getElementById('habit-form');
    const cancelBtn = document.getElementById('btn-hab-cancel');
    const delBtn = document.getElementById('btn-hab-delete');

    if (cancelBtn && typeof closeModal === 'function') {
      cancelBtn.addEventListener('click', closeModal);
    }
    if (delBtn && isEdit) {
      delBtn.addEventListener('click', () => deleteHabit(habitId));
    }
    if (!form) return;

    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const fd = new FormData(form);
      const errors = {};

      const nameRes = Validation.text(fd.get('name'), {
        label: 'El nombre del hábito',
        required: true,
        minLen: 1,
        maxLen: 80
      });
      if (!nameRes.ok) errors.name = nameRes.error;

      const notesRes = Validation.text(fd.get('notes'), {
        label: 'Las notas',
        required: false,
        minLen: 0,
        maxLen: 250
      });
      if (!notesRes.ok) errors.notes = notesRes.error;

      if (Object.keys(errors).length > 0) {
        applyInlineFormErrors(form, errors);
        return;
      }

      const isTrainingHabit = Boolean(form.querySelector('#hab-is-training') && form.querySelector('#hab-is-training').checked);
      const active = Boolean(form.querySelector('#hab-active') && form.querySelector('#hab-active').checked);

      const previousState = Utils.deepClone(state);
      if (!Array.isArray(state.habits)) state.habits = [];

      if (isEdit) {
        const target = state.habits.find((h) => h && h.id === habitId);
        if (!target) {
          state = previousState;
          notifyUser('El hábito ya no existe.', 'warning');
          if (typeof closeModal === 'function') closeModal();
          refreshHabitsDependentViews();
          return;
        }
        target.name = nameRes.value;
        target.notes = notesRes.value;
        target.isTrainingHabit = isTrainingHabit;
        target.active = active;
        target.isDemo = false; // Proteger edición manual al limpiar datos Demo
      } else {
        state.habits.push({
          id: Utils.uid('hab'),
          name: nameRes.value,
          notes: notesRes.value,
          isTrainingHabit,
          active,
          isDemo: false
        });
      }

      const res = saveState({ silent: true });
      if (!res || !res.ok) {
        state = previousState;
        notifyUser('No se pudo guardar el hábito. No se han aplicado cambios.', 'error');
        return;
      }

      if (typeof closeModal === 'function') closeModal();
      notifyUser(isEdit ? 'Hábito actualizado.' : 'Hábito creado.', 'success');
      refreshHabitsDependentViews();
    });
  }

  function deleteHabit(habitId) {
    if (!Array.isArray(state.habits)) return;
    const target = state.habits.find((h) => h && h.id === habitId);
    if (!target) return;

    const performDelete = () => {
      const previousState = Utils.deepClone(state);
      state.habits = state.habits.filter((h) => h && h.id !== habitId);

      // Limpiar referencias del hábito eliminado en habitLogs
      if (state.habitLogs && typeof state.habitLogs === 'object') {
        Object.keys(state.habitLogs).forEach((dateKey) => {
          const dayMap = state.habitLogs[dateKey];
          if (dayMap && typeof dayMap === 'object' && Object.prototype.hasOwnProperty.call(dayMap, habitId)) {
            delete dayMap[habitId];
            if (Object.keys(dayMap).length === 0) {
              delete state.habitLogs[dateKey];
            }
          }
        });
      }

      const res = saveState({ silent: true });
      if (!res || !res.ok) {
        state = previousState;
        notifyUser('No se pudo eliminar el hábito.', 'error');
        return;
      }
      if (typeof closeModal === 'function') closeModal();
      notifyUser('Hábito eliminado.', 'info');
      refreshHabitsDependentViews();
    };

    const msg = `¿Quieres eliminar el hábito "${target.name || 'Hábito'}" y su historial de marcas?`;
    if (typeof showConfirm === 'function') {
      showConfirm('Eliminar hábito', msg, performDelete, { confirmLabel: 'Eliminar', danger: true });
    } else if (global.confirm(msg)) {
      performDelete();
    }
  }

  /* ------------------------------------------------------------------------
   * 5.4 CRUD DE SUPLEMENTOS
   * --------------------------------------------------------------------- */
  function openSupplementModal(suppId = null) {
    if (typeof openModal !== 'function') {
      notifyUser('El sistema de modales aún no está disponible.', 'warning');
      return;
    }

    const existing = suppId && Array.isArray(state.supplements)
      ? state.supplements.find((s) => s && s.id === suppId)
      : null;
    const isEdit = Boolean(existing);
    const activeChecked = existing ? existing.active !== false : true;
    const isCoreChecked = Boolean(existing && existing.isCore === true);
    const existingTimeHint = existing && typeof existing.timeHint === 'string'
      ? existing.timeHint.trim()
      : '';
    const hasKnownTiming = existing && typeof existing.timing === 'string' &&
      Object.prototype.hasOwnProperty.call(SUPPLEMENT_TIME_LABELS, existing.timing);
    const preserveLegacyOption = isEdit && !hasKnownTiming;

    const timingOptions =
      (preserveLegacyOption
        ? `<option value="" selected>${Utils.escapeHtml(existingTimeHint ? `Mantener: ${existingTimeHint}` : 'Mantener actual')}</option>`
        : '') +
      Object.entries(SUPPLEMENT_TIME_LABELS)
        .map(([value, label]) => {
          const isSelected = hasKnownTiming
            ? existing.timing === value
            : (!isEdit && value === 'anytime');
          return `<option value="${value}"${isSelected ? ' selected' : ''}>${Utils.escapeHtml(label)}</option>`;
        })
        .join('');

    const html =
      `<form class="form" id="supplement-form" novalidate>` +
      (existing && existing.isDemo
        ? `<div class="estimate-note">Suplemento marcado como <strong>DEMO</strong>. Si guardas cambios, pasará a ser un registro personal protegido.</div>`
        : '') +
      `<div class="form-group">` +
      `<label class="form-label" for="sup-name">Nombre del suplemento</label>` +
      `<input class="form-control" id="sup-name" name="name" type="text" maxlength="80" required placeholder="Ej.: Creatina monohidrato, Omega-3, Vitamina D..." value="${Utils.escapeHtml(existing ? (existing.name || '') : '')}">` +
      `</div>` +
      `<div class="form-row-2">` +
      `<div class="form-group">` +
      `<label class="form-label" for="sup-dose">Dosis (opcional)</label>` +
      `<input class="form-control" id="sup-dose" name="dose" type="text" maxlength="60" placeholder="Ej.: 5 g, 1 cápsula" value="${Utils.escapeHtml(existing && existing.dose ? existing.dose : '')}">` +
      `</div>` +
      `<div class="form-group">` +
      `<label class="form-label" for="sup-timing">Momento habitual</label>` +
      `<select class="form-control" id="sup-timing" name="timing">${timingOptions}</select>` +
      (existingTimeHint
        ? `<span class="form-hint">Referencia previa conservada: ${Utils.escapeHtml(existingTimeHint)}</span>`
        : '') +
      `</div>` +
      `</div>` +
      `<div class="form-group">` +
      `<label class="form-label" for="sup-notes">Notas (opcional)</label>` +
      `<textarea class="form-control" id="sup-notes" name="notes" rows="2" maxlength="250" placeholder="Indicaciones, marca, con agua o comida...">${Utils.escapeHtml(existing && existing.notes ? existing.notes : '')}</textarea>` +
      `</div>` +
      `<label class="row-wrap mb-xs" style="gap:0.5rem;cursor:pointer;">` +
      `<input type="checkbox" id="sup-is-core" name="isCore"${isCoreChecked ? ' checked' : ''}>` +
      `<span class="text-sm text-primary">Suplemento esencial (base)</span>` +
      `</label>` +
      `<label class="row-wrap mb-sm" style="gap:0.5rem;cursor:pointer;">` +
      `<input type="checkbox" id="sup-active" name="active"${activeChecked ? ' checked' : ''}>` +
      `<span class="text-sm text-secondary">Suplemento activo</span>` +
      `</label>` +
      `<div class="row-between" style="flex-wrap:wrap;gap:0.5rem;margin-top:0.5rem;">` +
      (isEdit
        ? `<button type="button" class="btn btn-ghost btn-sm" id="btn-sup-delete" style="color:var(--danger,#F06A78);">Eliminar</button>`
        : `<span></span>`) +
      `<div class="row-wrap">` +
      `<button type="button" class="btn btn-ghost" id="btn-sup-cancel">Cancelar</button>` +
      `<button type="submit" class="btn btn-primary">${isEdit ? 'Guardar cambios' : 'Añadir suplemento'}</button>` +
      `</div>` +
      `</div>` +
      `</form>`;

    openModal(isEdit ? 'Editar suplemento' : 'Nuevo suplemento', html);

    const form = document.getElementById('supplement-form');
    const cancelBtn = document.getElementById('btn-sup-cancel');
    const delBtn = document.getElementById('btn-sup-delete');

    if (cancelBtn && typeof closeModal === 'function') {
      cancelBtn.addEventListener('click', closeModal);
    }
    if (delBtn && isEdit) {
      delBtn.addEventListener('click', () => deleteSupplement(suppId));
    }
    if (!form) return;

    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const fd = new FormData(form);
      const errors = {};

      const nameRes = Validation.text(fd.get('name'), {
        label: 'El nombre del suplemento',
        required: true,
        minLen: 1,
        maxLen: 80
      });
      if (!nameRes.ok) errors.name = nameRes.error;

      const doseRes = Validation.text(fd.get('dose'), {
        label: 'La dosis',
        required: false,
        minLen: 0,
        maxLen: 60
      });
      if (!doseRes.ok) errors.dose = doseRes.error;

      const notesRes = Validation.text(fd.get('notes'), {
        label: 'Las notas',
        required: false,
        minLen: 0,
        maxLen: 250
      });
      if (!notesRes.ok) errors.notes = notesRes.error;

      if (Object.keys(errors).length > 0) {
        applyInlineFormErrors(form, errors);
        return;
      }

      const rawTiming = String(fd.get('timing') || '');
      const hasSelectedCanonical = Object.prototype.hasOwnProperty.call(SUPPLEMENT_TIME_LABELS, rawTiming);
      const active = Boolean(form.querySelector('#sup-active') && form.querySelector('#sup-active').checked);
      const isCore = Boolean(form.querySelector('#sup-is-core') && form.querySelector('#sup-is-core').checked);

      const previousState = Utils.deepClone(state);
      if (!Array.isArray(state.supplements)) state.supplements = [];

      if (isEdit) {
        const target = state.supplements.find((s) => s && s.id === suppId);
        if (!target) {
          state = previousState;
          notifyUser('El suplemento ya no existe.', 'warning');
          if (typeof closeModal === 'function') closeModal();
          refreshHabitsDependentViews();
          return;
        }
        target.name = nameRes.value;
        target.dose = doseRes.value;
        if (hasSelectedCanonical) {
          target.timing = rawTiming;
        }
        // Conservar timeHint y cualquier otra propiedad previa del modelo
        target.notes = notesRes.value;
        target.isCore = isCore;
        target.active = active;
        target.isDemo = false; // Proteger edición manual al limpiar datos Demo
      } else {
        state.supplements.push({
          id: Utils.uid('sup'),
          name: nameRes.value,
          dose: doseRes.value,
          timing: hasSelectedCanonical ? rawTiming : 'anytime',
          notes: notesRes.value,
          isCore,
          active,
          isDemo: false
        });
      }

      const res = saveState({ silent: true });
      if (!res || !res.ok) {
        state = previousState;
        notifyUser('No se pudo guardar el suplemento. No se han aplicado cambios.', 'error');
        return;
      }

      if (typeof closeModal === 'function') closeModal();
      notifyUser(isEdit ? 'Suplemento actualizado.' : 'Suplemento añadido.', 'success');
      refreshHabitsDependentViews();
    });
  }

function deleteSupplement(suppId) {
    if (!Array.isArray(state.supplements)) return;
    const target = state.supplements.find((s) => s && s.id === suppId);
    if (!target) return;

    const performDelete = () => {
      const previousState = Utils.deepClone(state);
      state.supplements = state.supplements.filter((s) => s && s.id !== suppId);

      // Limpiar referencias del suplemento eliminado en los arrays de supplementLogs
      if (state.supplementLogs && typeof state.supplementLogs === 'object') {
        Object.keys(state.supplementLogs).forEach((dateKey) => {
          const dayList = state.supplementLogs[dateKey];
          if (!Array.isArray(dayList)) return;
          const nextList = Array.from(
            new Set(
              dayList.filter((id) => typeof id === 'string' && id.trim() !== '' && id !== suppId)
            )
          );
          if (nextList.length > 0) {
            state.supplementLogs[dateKey] = nextList;
          } else {
            delete state.supplementLogs[dateKey];
          }
        });
      }

      const res = saveState({ silent: true });
      if (!res || !res.ok) {
        state = previousState;
        notifyUser('No se pudo eliminar el suplemento.', 'error');
        return;
      }
      if (typeof closeModal === 'function') closeModal();
      notifyUser('Suplemento eliminado.', 'info');
      refreshHabitsDependentViews();
    };

    const msg = `¿Quieres eliminar "${target.name || 'este suplemento'}" y su historial de tomas?`;
    if (typeof showConfirm === 'function') {
      showConfirm('Eliminar suplemento', msg, performDelete, { confirmLabel: 'Eliminar', danger: true });
    } else if (global.confirm(msg)) {
      performDelete();
    }
  }


  /* ------------------------------------------------------------------------
   * 5.5 RENDERIZADO DE LA VISTA DE HÁBITOS Y SUPLEMENTOS (#habits-content)
   * --------------------------------------------------------------------- */
  function buildHabitsSectionHtml(dateKey) {
    const allHabits = (Array.isArray(state.habits) ? state.habits : []).filter(Boolean);
    const activeHabits = allHabits.filter(isHabitActive);
    const inactiveHabits = allHabits.filter((h) => !isHabitActive(h));
    const completedActiveCount = activeHabits.filter((h) => isHabitCompletedOnDate(h.id, dateKey)).length;

    if (allHabits.length === 0) {
      return (
        `<div class="card text-center" style="padding:1.75rem 1.25rem;">` +
        `<h3 class="card-title mb-xs">Aún no tienes hábitos</h3>` +
        `<p class="text-sm text-secondary mb-md">Crea tus hábitos diarios para hacer seguimiento de rachas y cumplimiento semanal.</p>` +
        `<button type="button" class="btn btn-primary btn-sm" id="btn-empty-new-habit">+ Nuevo hábito</button>` +
        `</div>`
      );
    }

    const renderHabitRow = (h, isInactive = false) => {
      const checked = isHabitCompletedOnDate(h.id, dateKey);
      const streak = computeHabitStreak(h.id, dateKey);
      const weekly = computeHabitWeeklyRate(h.id, dateKey);
      const trainingBadge = h.isTrainingHabit ? ' <span class="badge badge-primary">Auto-entreno</span>' : '';
      const inactiveBadge = isInactive ? ' <span class="badge">Inactivo</span>' : '';
      const demoBadge = h.isDemo ? ' <span class="badge badge-demo">DEMO</span>' : '';
      const disabledAttr = isInactive ? ' disabled aria-disabled="true" title="Activa este hábito para registrar nuevos cumplimientos"' : '';
      const labelCursor = isInactive ? 'not-allowed' : 'pointer';

      return (
        `<div class="row-between" style="padding:0.55rem 0;border-bottom:1px solid rgba(120,185,255,0.08);gap:0.5rem;flex-wrap:wrap;${isInactive ? 'opacity:0.65;' : ''}">` +
        `<label class="row-wrap" style="gap:0.6rem;cursor:${labelCursor};flex:1;min-width:0;">` +
        `<input type="checkbox" data-hab-toggle="${Utils.escapeHtml(h.id)}"${checked ? ' checked' : ''}${disabledAttr}>` +
        `<span class="stack-xs" style="gap:0.12rem;min-width:0;">` +
        `<span class="text-sm text-primary" style="${checked ? 'text-decoration:line-through;opacity:0.75;' : ''}">${Utils.escapeHtml(h.name || 'Hábito')}${trainingBadge}${inactiveBadge}${demoBadge}</span>` +
        `<span class="text-xs text-secondary">Racha: ${streak} día${streak === 1 ? '' : 's'} · Últimos 7 días: ${weekly.done}/7 (${weekly.pct}%)</span>` +
        (h.notes ? `<span class="text-xs text-secondary">${Utils.escapeHtml(h.notes)}</span>` : '') +
        `</span>` +
        `</label>` +
        `<div class="row-wrap" style="gap:0.25rem;flex-shrink:0;">` +
        `<button type="button" class="btn btn-ghost btn-sm" data-hab-edit="${Utils.escapeHtml(h.id)}">Editar</button>` +
        `<button type="button" class="btn btn-ghost btn-sm" data-hab-del="${Utils.escapeHtml(h.id)}" aria-label="Eliminar hábito">×</button>` +
        `</div>` +
        `</div>`
      );
    };

    const pct = activeHabits.length > 0 ? Math.round((completedActiveCount / activeHabits.length) * 100) : 0;

    return (
      `<div class="card mb-md">` +
      `<div class="row-between mb-sm" style="flex-wrap:wrap;gap:0.45rem;">` +
      `<h3 class="card-title">Hábitos</h3>` +
      `<div class="row-wrap" style="gap:0.4rem;">` +
      `<span class="badge ${pct === 100 && activeHabits.length > 0 ? 'badge-success' : 'badge-primary'}">${completedActiveCount}/${activeHabits.length} activos (${pct}%)</span>` +
      `<button type="button" class="btn btn-primary btn-sm" id="btn-hab-new">+ Nuevo hábito</button>` +
      `</div>` +
      `</div>` +
      (activeHabits.length > 0
        ? `<div class="stack-xs" style="gap:0;">${activeHabits.map((h) => renderHabitRow(h, false)).join('')}</div>`
        : `<p class="text-xs text-secondary mb-sm">No hay hábitos activos actualmente.</p>`) +
      (inactiveHabits.length > 0
        ? `<div class="stack-xs mt-sm" style="gap:0;padding-top:0.5rem;border-top:1px dashed rgba(120,185,255,0.16);">` +
          `<span class="text-xs text-secondary mb-xs"><strong>Desactivados</strong> (${inactiveHabits.length})</span>` +
          inactiveHabits.map((h) => renderHabitRow(h, true)).join('') +
          `</div>`
        : '') +
      `</div>`
    );
  }

function buildSupplementsSectionHtml(dateKey) {
    const allSupps = (Array.isArray(state.supplements) ? state.supplements : []).filter(Boolean);
    const activeSupps = allSupps.filter(isSupplementActive);
    const inactiveSupps = allSupps.filter((s) => !isSupplementActive(s));
    const takenActiveCount = activeSupps.filter((s) => isSupplementTakenOnDate(s.id, dateKey)).length;

    if (allSupps.length === 0) {
      return (
        `<div class="card text-center" style="padding:1.75rem 1.25rem;">` +
        `<h3 class="card-title mb-xs">Sin suplementos registrados</h3>` +
        `<p class="text-sm text-secondary mb-md">Añade tu suplementación habitual para controlar tus tomas diarias.</p>` +
        `<button type="button" class="btn btn-primary btn-sm" id="btn-empty-new-supp">+ Nuevo suplemento</button>` +
        `</div>`
      );
    }

    const renderSuppRow = (s, isInactive = false) => {
      const checked = isSupplementTakenOnDate(s.id, dateKey);
      const timingLabel = getSupplementTimingLabel(s);
      const metaParts = [timingLabel];
      if (s.dose) metaParts.unshift(s.dose);
      const coreBadge = s.isCore === true ? ' <span class="badge badge-primary">Esencial</span>' : '';
      const inactiveBadge = isInactive ? ' <span class="badge">Inactivo</span>' : '';
      const demoBadge = s.isDemo ? ' <span class="badge badge-demo">DEMO</span>' : '';
      const disabledAttr = isInactive ? ' disabled aria-disabled="true" title="Activa este suplemento para registrar nuevas tomas"' : '';
      const labelCursor = isInactive ? 'not-allowed' : 'pointer';

      return (
        `<div class="row-between" style="padding:0.55rem 0;border-bottom:1px solid rgba(120,185,255,0.08);gap:0.5rem;flex-wrap:wrap;${isInactive ? 'opacity:0.65;' : ''}">` +
        `<label class="row-wrap" style="gap:0.6rem;cursor:${labelCursor};flex:1;min-width:0;">` +
        `<input type="checkbox" data-sup-toggle="${Utils.escapeHtml(s.id)}"${checked ? ' checked' : ''}${disabledAttr}>` +
        `<span class="stack-xs" style="gap:0.12rem;min-width:0;">` +
        `<span class="text-sm text-primary" style="${checked ? 'text-decoration:line-through;opacity:0.75;' : ''}">${Utils.escapeHtml(s.name || 'Suplemento')}${coreBadge}${inactiveBadge}${demoBadge}</span>` +
        `<span class="text-xs text-secondary">${Utils.escapeHtml(metaParts.join(' · '))}</span>` +
        (s.notes ? `<span class="text-xs text-secondary">${Utils.escapeHtml(s.notes)}</span>` : '') +
        `</span>` +
        `</label>` +
        `<div class="row-wrap" style="gap:0.25rem;flex-shrink:0;">` +
        `<button type="button" class="btn btn-ghost btn-sm" data-sup-edit="${Utils.escapeHtml(s.id)}">Editar</button>` +
        `<button type="button" class="btn btn-ghost btn-sm" data-sup-del="${Utils.escapeHtml(s.id)}" aria-label="Eliminar suplemento">×</button>` +
        `</div>` +
        `</div>`
      );
    };

    return (
      `<div class="card">` +
      `<div class="row-between mb-sm" style="flex-wrap:wrap;gap:0.45rem;">` +
      `<h3 class="card-title">Suplementos</h3>` +
      `<div class="row-wrap" style="gap:0.4rem;">` +
      `<span class="badge ${takenActiveCount === activeSupps.length && activeSupps.length > 0 ? 'badge-success' : ''}">${takenActiveCount}/${activeSupps.length} tomados</span>` +
      `<button type="button" class="btn btn-secondary btn-sm" id="btn-sup-new">+ Nuevo suplemento</button>` +
      `</div>` +
      `</div>` +
      (activeSupps.length > 0
        ? `<div class="stack-xs" style="gap:0;">${activeSupps.map((s) => renderSuppRow(s, false)).join('')}</div>`
        : `<p class="text-xs text-secondary mb-sm">No hay suplementos activos actualmente.</p>`) +
      (inactiveSupps.length > 0
        ? `<div class="stack-xs mt-sm" style="gap:0;padding-top:0.5rem;border-top:1px dashed rgba(120,185,255,0.16);">` +
          `<span class="text-xs text-secondary mb-xs"><strong>Desactivados</strong> (${inactiveSupps.length})</span>` +
          inactiveSupps.map((s) => renderSuppRow(s, true)).join('') +
          `</div>`
        : '') +
      `</div>`
    );
  }

function renderHabitsView() {
    const container = document.getElementById('habits-content');
    if (!container) return;

    const dateKey = getHabitsDateKey();
    const today = getTodayDateKey();
    const isToday = dateKey === today;

    container.innerHTML =
      `<div class="card mb-md">` +
      `<div class="row-between" style="flex-wrap:wrap;gap:0.65rem;">` +
      `<div class="row-wrap" style="gap:0.4rem;align-items:center;">` +
      `<button type="button" class="btn btn-ghost btn-sm" id="hab-date-prev" aria-label="Día anterior">‹</button>` +
      `<input class="form-control" id="hab-date-picker" type="date" value="${Utils.escapeHtml(dateKey)}" aria-label="Fecha de hábitos y suplementos" style="width:auto;">` +
      `<button type="button" class="btn btn-ghost btn-sm" id="hab-date-next" aria-label="Día siguiente">›</button>` +
      (!isToday ? `<button type="button" class="btn btn-secondary btn-sm" id="hab-date-today">Hoy</button>` : `<span class="badge badge-success">Hoy</span>`) +
      `</div>` +
      `<span class="text-xs text-secondary">${Utils.escapeHtml(isToday ? 'Registro de hoy' : formatShortDateEs(dateKey))}</span>` +
      `</div>` +
      `</div>` +
      buildHabitsSectionHtml(dateKey) +
      buildSupplementsSectionHtml(dateKey);

    const prevBtn = container.querySelector('#hab-date-prev');
    const nextBtn = container.querySelector('#hab-date-next');
    const todayBtn = container.querySelector('#hab-date-today');
    const picker = container.querySelector('#hab-date-picker');

    if (prevBtn) prevBtn.addEventListener('click', () => setHabitsDate(shiftDateKey(dateKey, -1)));
    if (nextBtn) nextBtn.addEventListener('click', () => setHabitsDate(shiftDateKey(dateKey, 1)));
    if (todayBtn) todayBtn.addEventListener('click', () => setHabitsDate(today));
    if (picker) {
      picker.addEventListener('change', () => {
        if (!setHabitsDate(picker.value)) {
          picker.value = dateKey;
        }
      });
    }

    const newHabBtn = container.querySelector('#btn-hab-new') || container.querySelector('#btn-empty-new-habit');
    if (newHabBtn) newHabBtn.addEventListener('click', () => openHabitModal());

    const newSupBtn = container.querySelector('#btn-sup-new') || container.querySelector('#btn-empty-new-supp');
    if (newSupBtn) newSupBtn.addEventListener('click', () => openSupplementModal());

    container.querySelectorAll('[data-hab-toggle]').forEach((checkbox) => {
      checkbox.addEventListener('change', () => {
        const habitId = checkbox.getAttribute('data-hab-toggle');
        toggleHabit(habitId, dateKey);
      });
    });

    container.querySelectorAll('[data-hab-edit]').forEach((btn) => {
      btn.addEventListener('click', () => openHabitModal(btn.getAttribute('data-hab-edit')));
    });

    container.querySelectorAll('[data-hab-del]').forEach((btn) => {
      btn.addEventListener('click', () => deleteHabit(btn.getAttribute('data-hab-del')));
    });

    container.querySelectorAll('[data-sup-toggle]').forEach((checkbox) => {
      checkbox.addEventListener('change', () => {
        const suppId = checkbox.getAttribute('data-sup-toggle');
        toggleSupplement(suppId, dateKey);
      });
    });

    container.querySelectorAll('[data-sup-edit]').forEach((btn) => {
      btn.addEventListener('click', () => openSupplementModal(btn.getAttribute('data-sup-edit')));
    });

    container.querySelectorAll('[data-sup-del]').forEach((btn) => {
      btn.addEventListener('click', () => deleteSupplement(btn.getAttribute('data-sup-del')));
    });
  }

/* === FIN BLOQUE 5: HÁBITOS Y SUPLEMENTOS (app.js) === */

/* === INICIO BLOQUE 6: PROGRESO Y MEDIDAS (app.js) === */

  /* ------------------------------------------------------------------------
   * 6.1 CONSTANTES, LÍMITES Y HELPERS DE MEDIDAS CORPORALES
   * --------------------------------------------------------------------- */
  const PROGRESS_LIMITS = {
    weightMinKg: 20,
    weightMaxKg: 400,
    bodyFatMinPct: 2,
    bodyFatMaxPct: 70,
    measureMinCm: 10,
    measureMaxCm: 250,
    notesMaxLen: 250
  };

  function validateProgressNumber(inputEl, opts) {
    if (!inputEl) return { ok: true, value: null };
    if (inputEl.validity && inputEl.validity.badInput) {
      return { ok: false, error: `${opts.label} debe ser un número válido.` };
    }
    const raw = String(inputEl.value ?? '').trim();
    if (raw === '') {
      if (!opts.required && opts.emptyAsNull) {
        return { ok: true, value: null };
      }
      return Validation.number(raw, opts);
    }

    const normalized = raw.replace(',', '.');
    if (opts.allowFloat === false && !/^[+-]?\d+$/.test(normalized)) {
      return { ok: false, error: `${opts.label} debe ser un número entero (sin decimales).` };
    }
    if (!/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(normalized)) {
      return { ok: false, error: `${opts.label} debe ser un número válido.` };
    }

    const res = Validation.number(normalized, opts);
    if (!res || !res.ok) return res;

    if (opts.allowFloat === false && !Number.isInteger(res.value)) {
      return { ok: false, error: `${opts.label} debe ser un número entero (sin decimales).` };
    }
    return res;
  }

  function getBodyMeasurementsSorted() {
    if (!Array.isArray(state.measurements)) return [];
    return state.measurements
      .filter((m) => m && typeof m === 'object' && m.date && parseDateKeyLocal(m.date))
      .slice()
      .sort((a, b) => {
        const diffDate = String(b.date).localeCompare(String(a.date));
        if (diffDate !== 0) return diffDate;
        return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
      });
  }

  function getLatestMeasurementWithField(fieldKey) {
    const list = getBodyMeasurementsSorted();
    return list.find((m) => {
      const n = Number(m[fieldKey]);
      return Number.isFinite(n) && n > 0;
    }) || null;
  }

  function getPreviousMeasurementWithField(fieldKey, excludeId) {
    const list = getBodyMeasurementsSorted();
    return list.find((m) => {
      if (excludeId && m.id === excludeId) return false;
      const n = Number(m[fieldKey]);
      return Number.isFinite(n) && n > 0;
    }) || null;
  }

  function getProfileHeightCm() {
    const p = state.profile && typeof state.profile === 'object' ? state.profile : {};
    const h = Number(p.heightCm);
    return Number.isFinite(h) && h >= 100 && h <= 250 ? h : null;
  }

  function computeBmi(weightKg, heightCm) {
    const w = Number(weightKg);
    const h = Number(heightCm);
    if (!Number.isFinite(w) || w <= 0 || !Number.isFinite(h) || h < 100) return null;
    const meters = h / 100;
    return Math.round((w / (meters * meters)) * 10) / 10;
  }

  function getProgressRangeDays() {
    const raw = Number(ui.progressRangeDays);
    return [7, 30, 90, 180].includes(raw) ? raw : 30;
  }

  function setProgressRangeDays(days) {
    const n = Number(days);
    if (![7, 30, 90, 180].includes(n)) return;
    ui.progressRangeDays = n;
    renderProgressView();
  }

  function refreshProgressDependentViews() {
    if (ui.currentView === 'progreso') renderProgressView();
    if (ui.currentView === 'inicio' && typeof renderDashboard === 'function') renderDashboard();
  }

  /* ------------------------------------------------------------------------
   * 6.2 CRUD DE MEDIDAS CORPORALES
   * --------------------------------------------------------------------- */
  function openMeasurementModal(measurementId = null) {
    if (typeof openModal !== 'function') {
      notifyUser('El sistema de modales aún no está disponible.', 'warning');
      return;
    }

    const existing = measurementId && Array.isArray(state.measurements)
      ? state.measurements.find((m) => m && m.id === measurementId)
      : null;
    const isEdit = Boolean(existing);

    const safeDate = existing && parseDateKeyLocal(existing.date)
      ? existing.date
      : getTodayDateKey();

    const valOrEmpty = (val) => (val !== null && val !== undefined && Number.isFinite(Number(val)) && Number(val) > 0 ? val : '');

    const html =
      `<form class="form" id="measurement-form" novalidate>` +
      (existing && existing.isDemo
        ? `<div class="estimate-note">Registro marcado como <strong>DEMO</strong>. Si guardas cambios, pasará a ser un registro personal protegido.</div>`
        : '') +
      `<div class="form-row-2">` +
      `<div class="form-group">` +
      `<label class="form-label" for="ms-date">Fecha</label>` +
      `<input class="form-control" id="ms-date" name="date" type="date" required value="${Utils.escapeHtml(safeDate)}">` +
      `</div>` +
      `<div class="form-group">` +
      `<label class="form-label" for="ms-weight">Peso (kg)</label>` +
      `<input class="form-control" id="ms-weight" name="weightKg" type="number" min="${PROGRESS_LIMITS.weightMinKg}" max="${PROGRESS_LIMITS.weightMaxKg}" step="0.1" inputmode="decimal" placeholder="Ej.: 76.4" value="${Utils.escapeHtml(existing ? valOrEmpty(existing.weightKg) : '')}">` +
      `</div>` +
      `</div>` +
      `<div class="form-row-2">` +
      `<div class="form-group">` +
      `<label class="form-label" for="ms-bodyfat">Grasa corporal (%, opcional)</label>` +
      `<input class="form-control" id="ms-bodyfat" name="bodyFatPct" type="number" min="${PROGRESS_LIMITS.bodyFatMinPct}" max="${PROGRESS_LIMITS.bodyFatMaxPct}" step="0.1" inputmode="decimal" placeholder="Ej.: 15.5" value="${Utils.escapeHtml(existing ? valOrEmpty(existing.bodyFatPct) : '')}">` +
      `</div>` +
      `<div class="form-group">` +
      `<label class="form-label" for="ms-waist">Cintura (cm, opcional)</label>` +
      `<input class="form-control" id="ms-waist" name="waistCm" type="number" min="${PROGRESS_LIMITS.measureMinCm}" max="${PROGRESS_LIMITS.measureMaxCm}" step="0.1" inputmode="decimal" placeholder="Ej.: 82.0" value="${Utils.escapeHtml(existing ? valOrEmpty(existing.waistCm) : '')}">` +
      `</div>` +
      `</div>` +
      `<div class="form-row-2">` +
      `<div class="form-group">` +
      `<label class="form-label" for="ms-chest">Pecho (cm, opcional)</label>` +
      `<input class="form-control" id="ms-chest" name="chestCm" type="number" min="${PROGRESS_LIMITS.measureMinCm}" max="${PROGRESS_LIMITS.measureMaxCm}" step="0.1" inputmode="decimal" placeholder="Ej.: 102.0" value="${Utils.escapeHtml(existing ? valOrEmpty(existing.chestCm) : '')}">` +
      `</div>` +
      `<div class="form-group">` +
      `<label class="form-label" for="ms-arm">Brazo (cm, opcional)</label>` +
      `<input class="form-control" id="ms-arm" name="armCm" type="number" min="${PROGRESS_LIMITS.measureMinCm}" max="${PROGRESS_LIMITS.measureMaxCm}" step="0.1" inputmode="decimal" placeholder="Ej.: 36.5" value="${Utils.escapeHtml(existing ? valOrEmpty(existing.armCm) : '')}">` +
      `</div>` +
      `</div>` +
      `<div class="form-group">` +
      `<label class="form-label" for="ms-hip">Cadera (cm, opcional)</label>` +
      `<input class="form-control" id="ms-hip" name="hipCm" type="number" min="${PROGRESS_LIMITS.measureMinCm}" max="${PROGRESS_LIMITS.measureMaxCm}" step="0.1" inputmode="decimal" placeholder="Ej.: 96.0" value="${Utils.escapeHtml(existing ? valOrEmpty(existing.hipCm) : '')}">` +
      `</div>` +
      `<div class="form-group">` +
      `<label class="form-label" for="ms-notes">Notas (opcional)</label>` +
      `<textarea class="form-control" id="ms-notes" name="notes" rows="2" maxlength="${PROGRESS_LIMITS.notesMaxLen}" placeholder="Condiciones de medición (ej.: en ayunas)...">${Utils.escapeHtml(existing && existing.notes ? existing.notes : '')}</textarea>` +
      `</div>` +
      `<div class="row-between" style="flex-wrap:wrap;gap:0.5rem;margin-top:0.5rem;">` +
      (isEdit
        ? `<button type="button" class="btn btn-ghost btn-sm" id="btn-ms-delete" style="color:var(--danger,#F06A78);">Eliminar</button>`
        : `<span></span>`) +
      `<div class="row-wrap">` +
      `<button type="button" class="btn btn-ghost" id="btn-ms-cancel">Cancelar</button>` +
      `<button type="submit" class="btn btn-primary">${isEdit ? 'Guardar cambios' : 'Registrar medida'}</button>` +
      `</div>` +
      `</div>` +
      `</form>`;

    openModal(isEdit ? 'Editar medida' : 'Registrar medidas', html);

    const form = document.getElementById('measurement-form');
    const cancelBtn = document.getElementById('btn-ms-cancel');
    const delBtn = document.getElementById('btn-ms-delete');

    if (cancelBtn && typeof closeModal === 'function') {
      cancelBtn.addEventListener('click', closeModal);
    }
    if (delBtn && isEdit) {
      delBtn.addEventListener('click', () => deleteMeasurement(measurementId));
    }
    if (!form) return;

    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const fd = new FormData(form);
      const errors = {};

      const dateVal = String(fd.get('date') || '').trim();
      if (!DASH_DATE_RE.test(dateVal) || !parseDateKeyLocal(dateVal)) {
        errors.date = 'Introduce una fecha válida.';
      }

      const weightRes = validateProgressNumber(form.querySelector('[name="weightKg"]'), {
        label: 'El peso',
        required: false,
        min: PROGRESS_LIMITS.weightMinKg,
        max: PROGRESS_LIMITS.weightMaxKg,
        allowFloat: true,
        emptyAsNull: true
      });
      if (!weightRes.ok) errors.weightKg = weightRes.error;

      const bodyFatRes = validateProgressNumber(form.querySelector('[name="bodyFatPct"]'), {
        label: 'La grasa corporal',
        required: false,
        min: PROGRESS_LIMITS.bodyFatMinPct,
        max: PROGRESS_LIMITS.bodyFatMaxPct,
        allowFloat: true,
        emptyAsNull: true
      });
      if (!bodyFatRes.ok) errors.bodyFatPct = bodyFatRes.error;

      const waistRes = validateProgressNumber(form.querySelector('[name="waistCm"]'), {
        label: 'La cintura',
        required: false,
        min: PROGRESS_LIMITS.measureMinCm,
        max: PROGRESS_LIMITS.measureMaxCm,
        allowFloat: true,
        emptyAsNull: true
      });
      if (!waistRes.ok) errors.waistCm = waistRes.error;

      const chestRes = validateProgressNumber(form.querySelector('[name="chestCm"]'), {
        label: 'El pecho',
        required: false,
        min: PROGRESS_LIMITS.measureMinCm,
        max: PROGRESS_LIMITS.measureMaxCm,
        allowFloat: true,
        emptyAsNull: true
      });
      if (!chestRes.ok) errors.chestCm = chestRes.error;

      const armRes = validateProgressNumber(form.querySelector('[name="armCm"]'), {
        label: 'El brazo',
        required: false,
        min: PROGRESS_LIMITS.measureMinCm,
        max: PROGRESS_LIMITS.measureMaxCm,
        allowFloat: true,
        emptyAsNull: true
      });
      if (!armRes.ok) errors.armCm = armRes.error;

      const hipRes = validateProgressNumber(form.querySelector('[name="hipCm"]'), {
        label: 'La cadera',
        required: false,
        min: PROGRESS_LIMITS.measureMinCm,
        max: PROGRESS_LIMITS.measureMaxCm,
        allowFloat: true,
        emptyAsNull: true
      });
      if (!hipRes.ok) errors.hipCm = hipRes.error;

      const notesRes = Validation.text(fd.get('notes'), {
        label: 'Las notas',
        required: false,
        minLen: 0,
        maxLen: PROGRESS_LIMITS.notesMaxLen
      });
      if (!notesRes.ok) errors.notes = notesRes.error;

      const hasAnyValue = [
        weightRes.value,
        bodyFatRes.value,
        waistRes.value,
        chestRes.value,
        armRes.value,
        hipRes.value
      ].some((v) => v !== null && v !== undefined);

      if (!hasAnyValue && Object.keys(errors).length === 0) {
        errors.weightKg = 'Introduce al menos una medida corporal o el peso.';
      }

      if (Object.keys(errors).length > 0) {
        applyInlineFormErrors(form, errors);
        notifyUser('Revisa los campos marcados antes de guardar.', 'warning');
        return;
      }

      const previousState = Utils.deepClone(state);
      if (!Array.isArray(state.measurements)) state.measurements = [];

      const applyOptionalMetric = (obj, key, val) => {
        if (val !== null && val !== undefined) {
          obj[key] = Math.round(val * 10) / 10;
        } else {
          delete obj[key];
        }
      };

      if (isEdit) {
        const target = state.measurements.find((m) => m && m.id === measurementId);
        if (!target) {
          state = previousState;
          notifyUser('El registro de medidas ya no existe.', 'warning');
          if (typeof closeModal === 'function') closeModal();
          refreshProgressDependentViews();
          return;
        }
        target.date = dateVal;
        applyOptionalMetric(target, 'weightKg', weightRes.value);
        applyOptionalMetric(target, 'bodyFatPct', bodyFatRes.value);
        applyOptionalMetric(target, 'waistCm', waistRes.value);
        applyOptionalMetric(target, 'chestCm', chestRes.value);
        applyOptionalMetric(target, 'armCm', armRes.value);
        applyOptionalMetric(target, 'hipCm', hipRes.value);
        target.notes = notesRes.value;
        target.isDemo = false; // Proteger edición manual al limpiar datos Demo
      } else {
        const newEntry = {
          id: Utils.uid('meas'),
          date: dateVal,
          notes: notesRes.value,
          createdAt: new Date().toISOString(),
          isDemo: false
        };
        applyOptionalMetric(newEntry, 'weightKg', weightRes.value);
        applyOptionalMetric(newEntry, 'bodyFatPct', bodyFatRes.value);
        applyOptionalMetric(newEntry, 'waistCm', waistRes.value);
        applyOptionalMetric(newEntry, 'chestCm', chestRes.value);
        applyOptionalMetric(newEntry, 'armCm', armRes.value);
        applyOptionalMetric(newEntry, 'hipCm', hipRes.value);
        state.measurements.push(newEntry);
      }

      const res = saveState({ silent: true });
      if (!res || !res.ok) {
        state = previousState;
        notifyUser('No se pudieron guardar las medidas. No se han aplicado cambios.', 'error');
        return;
      }

      if (typeof closeModal === 'function') closeModal();
      notifyUser(isEdit ? 'Medida actualizada.' : 'Medida registrada.', 'success');
      refreshProgressDependentViews();
    });
  }

  function deleteMeasurement(measurementId) {
    if (!Array.isArray(state.measurements)) return;
    const target = state.measurements.find((m) => m && m.id === measurementId);
    if (!target) return;

    const performDelete = () => {
      const previousState = Utils.deepClone(state);
      state.measurements = state.measurements.filter((m) => m && m.id !== measurementId);
      const res = saveState({ silent: true });
      if (!res || !res.ok) {
        state = previousState;
        notifyUser('No se pudo eliminar el registro de medidas.', 'error');
        return;
      }
      if (typeof closeModal === 'function') closeModal();
      notifyUser('Registro de medidas eliminado.', 'info');
      refreshProgressDependentViews();
    };

    const msg = `¿Quieres eliminar el registro de medidas del ${formatShortDateEs(target.date)}?`;
    if (typeof showConfirm === 'function') {
      showConfirm('Eliminar medida', msg, performDelete, { confirmLabel: 'Eliminar', danger: true });
    } else if (global.confirm(msg)) {
      performDelete();
    }
  }

  /* ------------------------------------------------------------------------
   * 6.3 RESUMEN Y RENDERIZADO DE LA VISTA DE PROGRESO (#progress-content)
   * --------------------------------------------------------------------- */
  function buildWeightHistoryCardHtml(rangeDays) {
    const cutoff = shiftDateKey(getTodayDateKey(), -(rangeDays - 1));
    const entries = getBodyMeasurementsSorted()
      .filter((m) => m.date >= cutoff && Number.isFinite(Number(m.weightKg)) && Number(m.weightKg) > 0)
      .slice()
      .reverse();

    if (entries.length === 0) {
      return (
        `<div class="card mb-md">` +
        `<h3 class="card-title mb-xs">Evolución de peso (${rangeDays} días)</h3>` +
        `<p class="text-sm text-secondary">Sin registros de peso en este periodo.</p>` +
        `</div>`
      );
    }

    const weights = entries.map((e) => Number(e.weightKg));
    const minW = Math.min(...weights);
    const maxW = Math.max(...weights);
    const span = Math.max(maxW - minW, 1);

    const barsHtml = entries.map((e) => {
      const w = Number(e.weightKg);
      const pct = Math.max(12, Math.min(100, ((w - minW) / span) * 80 + 20));
      return (
        `<div style="flex:1;min-width:26px;display:flex;flex-direction:column;align-items:center;gap:0.25rem;" title="${Utils.escapeHtml(formatShortDateEs(e.date))}: ${formatNumberEs(w, 1)} kg">` +
        `<span class="text-xs text-secondary">${formatNumberEs(w, 1)}</span>` +
        `<div style="width:100%;max-width:34px;height:100px;display:flex;align-items:flex-end;">` +
        `<div style="width:100%;height:${pct.toFixed(1)}%;border-radius:6px 6px 2px 2px;background:rgba(120,185,255,0.85);"></div>` +
        `</div>` +
        `<span class="text-xs text-secondary" style="font-size:0.65rem;">${Utils.escapeHtml(formatShortDateEs(e.date))}</span>` +
        `</div>`
      );
    }).join('');

    const delta = weights[weights.length - 1] - weights[0];
    const deltaText = delta === 0
      ? 'Sin variación'
      : `${delta > 0 ? '+' : ''}${formatNumberEs(delta, 1)} kg en el periodo`;

    return (
      `<div class="card mb-md">` +
      `<div class="row-between mb-sm" style="flex-wrap:wrap;gap:0.4rem;">` +
      `<h3 class="card-title">Evolución de peso (${rangeDays} días)</h3>` +
      `<span class="badge">${Utils.escapeHtml(deltaText)}</span>` +
      `</div>` +
      `<div style="display:flex;gap:0.4rem;align-items:flex-end;overflow-x:auto;padding-bottom:0.25rem;">${barsHtml}</div>` +
      `</div>`
    );
  }

  function renderProgressView() {
    const container = document.getElementById('progress-content');
    if (!container) return;

    const rangeDays = getProgressRangeDays();
    const allMeasurements = getBodyMeasurementsSorted();
    const latestWeight = getLatestMeasurementWithField('weightKg');
    const prevWeight = latestWeight ? getPreviousMeasurementWithField('weightKg', latestWeight.id) : null;
    const latestFat = getLatestMeasurementWithField('bodyFatPct');
    const latestWaist = getLatestMeasurementWithField('waistCm');
    const heightCm = getProfileHeightCm();
    const bmi = latestWeight && heightCm ? computeBmi(latestWeight.weightKg, heightCm) : null;

    const weightDiffText = latestWeight && prevWeight
      ? (() => {
          const diff = Number(latestWeight.weightKg) - Number(prevWeight.weightKg);
          if (diff === 0) return 'Igual que el anterior';
          return `${diff > 0 ? '+' : ''}${formatNumberEs(diff, 1)} kg respecto al anterior`;
        })()
      : 'Registra más datos para comparar';

    const rangeButtonsHtml = [7, 30, 90, 180].map((d) =>
      `<button type="button" class="btn ${rangeDays === d ? 'btn-primary' : 'btn-ghost'} btn-sm" data-prog-range="${d}">${d}d</button>`
    ).join('');

    const historyRowsHtml = allMeasurements.map((m) => {
      const parts = [];
      if (Number(m.weightKg) > 0) parts.push(`<strong>${formatNumberEs(m.weightKg, 1)} kg</strong>`);
      if (Number(m.bodyFatPct) > 0) parts.push(`${formatNumberEs(m.bodyFatPct, 1)}% grasa`);
      if (Number(m.waistCm) > 0) parts.push(`Cintura ${formatNumberEs(m.waistCm, 1)} cm`);
      if (Number(m.chestCm) > 0) parts.push(`Pecho ${formatNumberEs(m.chestCm, 1)} cm`);
      if (Number(m.armCm) > 0) parts.push(`Brazo ${formatNumberEs(m.armCm, 1)} cm`);
      if (Number(m.hipCm) > 0) parts.push(`Cadera ${formatNumberEs(m.hipCm, 1)} cm`);

      return (
        `<div class="row-between" style="padding:0.55rem 0;border-bottom:1px solid rgba(120,185,255,0.08);gap:0.5rem;flex-wrap:wrap;">` +
        `<div class="stack-xs" style="gap:0.12rem;min-width:0;flex:1;">` +
        `<span class="text-sm text-primary">${Utils.escapeHtml(formatShortDateEs(m.date))}${m.isDemo ? ' <span class="badge badge-demo">DEMO</span>' : ''}</span>` +
        `<span class="text-xs text-secondary">${parts.join(' · ')}</span>` +
        (m.notes ? `<span class="text-xs text-secondary">${Utils.escapeHtml(m.notes)}</span>` : '') +
        `</div>` +
        `<div class="row-wrap" style="gap:0.25rem;flex-shrink:0;">` +
        `<button type="button" class="btn btn-ghost btn-sm" data-ms-edit="${Utils.escapeHtml(m.id)}">Editar</button>` +
        `<button type="button" class="btn btn-ghost btn-sm" data-ms-del="${Utils.escapeHtml(m.id)}" aria-label="Eliminar medida">×</button>` +
        `</div>` +
        `</div>`
      );
    }).join('');

    container.innerHTML =
      `<div class="card mb-md">` +
      `<div class="row-between" style="flex-wrap:wrap;gap:0.65rem;">` +
      `<div class="row-wrap" style="gap:0.35rem;">${rangeButtonsHtml}</div>` +
      `<button type="button" class="btn btn-primary btn-sm" id="btn-prog-add-measurement">+ Registrar medida</button>` +
      `</div>` +
      `</div>` +
      `<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:0.85rem;" class="mb-md">` +
      `<div class="card">` +
      `<span class="text-xs text-secondary">Último peso</span>` +
      `<div class="text-lg text-primary" style="margin:0.2rem 0;"><strong>${latestWeight ? `${formatNumberEs(latestWeight.weightKg, 1)} kg` : 'Sin datos'}</strong></div>` +
      `<span class="text-xs text-secondary">${Utils.escapeHtml(weightDiffText)}</span>` +
      `</div>` +
      `<div class="card">` +
      `<span class="text-xs text-secondary">Grasa corporal</span>` +
      `<div class="text-lg text-primary" style="margin:0.2rem 0;"><strong>${latestFat ? `${formatNumberEs(latestFat.bodyFatPct, 1)}%` : 'Sin datos'}</strong></div>` +
      `<span class="text-xs text-secondary">${latestFat ? Utils.escapeHtml(formatShortDateEs(latestFat.date)) : 'Opcional'}</span>` +
      `</div>` +
      `<div class="card">` +
      `<span class="text-xs text-secondary">Cintura</span>` +
      `<div class="text-lg text-primary" style="margin:0.2rem 0;"><strong>${latestWaist ? `${formatNumberEs(latestWaist.waistCm, 1)} cm` : 'Sin datos'}</strong></div>` +
      `<span class="text-xs text-secondary">${latestWaist ? Utils.escapeHtml(formatShortDateEs(latestWaist.date)) : 'Opcional'}</span>` +
      `</div>` +
      `<div class="card">` +
      `<span class="text-xs text-secondary">IMC estimado</span>` +
      `<div class="text-lg text-primary" style="margin:0.2rem 0;"><strong>${bmi !== null ? formatNumberEs(bmi, 1) : 'Sin configurar'}</strong></div>` +
      `<span class="text-xs text-secondary">${heightCm ? `Altura: ${formatNumberEs(heightCm, 0)} cm` : 'Añade tu altura en Perfil'}</span>` +
      `</div>` +
      `</div>` +
      buildWeightHistoryCardHtml(rangeDays) +
      `<div class="card">` +
      `<div class="row-between mb-sm">` +
      `<h3 class="card-title">Historial de medidas</h3>` +
      `<span class="badge">${allMeasurements.length} registro${allMeasurements.length === 1 ? '' : 's'}</span>` +
      `</div>` +
      (allMeasurements.length > 0
        ? `<div class="stack-xs" style="gap:0;">${historyRowsHtml}</div>`
        : `<p class="text-sm text-secondary">Aún no hay medidas corporales registradas.</p>`) +
      `</div>`;

    const addBtn = container.querySelector('#btn-prog-add-measurement');
    if (addBtn) addBtn.addEventListener('click', () => openMeasurementModal());

    container.querySelectorAll('[data-prog-range]').forEach((btn) => {
      btn.addEventListener('click', () => setProgressRangeDays(btn.getAttribute('data-prog-range')));
    });

    container.querySelectorAll('[data-ms-edit]').forEach((btn) => {
      btn.addEventListener('click', () => openMeasurementModal(btn.getAttribute('data-ms-edit')));
    });

    container.querySelectorAll('[data-ms-del]').forEach((btn) => {
      btn.addEventListener('click', () => deleteMeasurement(btn.getAttribute('data-ms-del')));
    });
  }

/* === FIN BLOQUE 6: PROGRESO Y MEDIDAS (app.js) === */

function buildBackupSummary(fallbackState) {
    const s = fallbackState && typeof fallbackState === 'object' ? fallbackState : {};
    const profile = s.profile && typeof s.profile === 'object' ? s.profile : {};
    return {
      profileName: profile.name || 'Sin nombre',
      routines: Array.isArray(s.routines) ? s.routines.length : 0,
      workoutLogs: Array.isArray(s.workoutLogs) ? s.workoutLogs.length : 0,
      mealLogs: Array.isArray(s.mealLogs) ? s.mealLogs.length : 0,
      habits: Array.isArray(s.habits) ? s.habits.length : 0,
      supplements: Array.isArray(s.supplements) ? s.supplements.length : 0,
      measurements: Array.isArray(s.measurements) ? s.measurements.length : 0,
      weightLogs: Array.isArray(s.weightLogs) ? s.weightLogs.length : 0,
      waterDays: s.waterLogs && typeof s.waterLogs === 'object' ? Object.keys(s.waterLogs).length : 0
    };
  }

function formatImportSummaryText(summary, fallbackState) {
    if (typeof summary === 'string' && summary.trim() !== '') {
      return summary.trim();
    }
    const raw = summary && typeof summary === 'object' ? summary : buildBackupSummary(fallbackState);
    const s = raw.counts && typeof raw.counts === 'object' ? { ...raw, ...raw.counts } : raw;
    const lines = ['Resumen del archivo:'];
    if (s.profileName !== undefined) lines.push(`• Perfil: ${s.profileName}`);
    if (s.routines !== undefined || s.workoutLogs !== undefined) {
      lines.push(`• Rutinas: ${s.routines ?? 0} · Sesiones: ${s.workoutLogs ?? 0}`);
    }
    if (s.mealLogs !== undefined || s.waterDays !== undefined) {
      lines.push(`• Comidas: ${s.mealLogs ?? 0} · Agua (días): ${s.waterDays ?? 0}`);
    }
    if (s.habits !== undefined || s.supplements !== undefined) {
      lines.push(`• Hábitos: ${s.habits ?? 0} · Suplementos: ${s.supplements ?? 0}`);
    }
    if (s.measurements !== undefined || s.weightLogs !== undefined) {
      lines.push(`• Medidas: ${s.measurements ?? 0} · Peso (logs): ${s.weightLogs ?? 0}`);
    }
    return lines.join('\n');
  }

function validateAiEndpointUrl(rawEndpoint) {
    const value = String(rawEndpoint || '').trim();
    if (!value) return { ok: true, value: '' };
    if (value.length > PROFILE_LIMITS.aiEndpointMaxLen) {
      return { ok: false, error: `La URL no puede superar ${PROFILE_LIMITS.aiEndpointMaxLen} caracteres.` };
    }

    let parsed;
    try {
      parsed = new URL(value);
    } catch (_) {
      return { ok: false, error: 'Introduce una URL válida para el endpoint de IA.' };
    }

    if (parsed.username || parsed.password) {
      return { ok: false, error: 'No se permiten credenciales incrustadas en la URL del endpoint.' };
    }

    const host = parsed.hostname.toLowerCase();
    const isLocalDev = host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]';

    if (parsed.protocol !== 'https:' && !(isLocalDev && parsed.protocol === 'http:')) {
      return { ok: false, error: 'El endpoint debe usar HTTPS (solo se permite HTTP en localhost/127.0.0.1).' };
    }

    if (host === 'openai.com' || host.endsWith('.openai.com')) {
      return { ok: false, error: 'No se permiten endpoints directos de OpenAI desde el navegador.' };
    }

    return { ok: true, value: parsed.toString() };
  }

function getStorageAdapter() {
    if (
      typeof global !== 'undefined' &&
      global.BeBetterServices &&
      global.BeBetterServices.StorageAdapter
    ) {
      return global.BeBetterServices.StorageAdapter;
    }
    if (
      typeof window !== 'undefined' &&
      window.BeBetterServices &&
      window.BeBetterServices.StorageAdapter
    ) {
      return window.BeBetterServices.StorageAdapter;
    }
    return null;
  }

/* === INICIO BLOQUE 7: PERFIL Y CONFIGURACIÓN (app.js) === */

  /* ------------------------------------------------------------------------
   * 7.1 CONSTANTES, LÍMITES Y HELPERS DE PERFIL
   * --------------------------------------------------------------------- */
  const PROFILE_LIMITS = {
    nameMaxLen: 80,
    goalMaxLen: 200,
    heightMinCm: 100,
    heightMaxCm: 250,
    weightMinKg: 20,
    weightMaxKg: 400,
    restTimerMinSec: 10,
    restTimerMaxSec: 900,
    aiEndpointMaxLen: 300
  };

  const WEEKDAY_LABELS_ES = [
    { day: 0, short: 'Dom', label: 'Domingo' },
    { day: 1, short: 'Lun', label: 'Lunes' },
    { day: 2, short: 'Mar', label: 'Martes' },
    { day: 3, short: 'Mié', label: 'Miércoles' },
    { day: 4, short: 'Jue', label: 'Jueves' },
    { day: 5, short: 'Vie', label: 'Viernes' },
    { day: 6, short: 'Sáb', label: 'Sábado' }
  ];

  function validateProfileNumber(inputEl, opts) {
    if (!inputEl) return { ok: true, value: null };
    if (inputEl.validity && inputEl.validity.badInput) {
      return { ok: false, error: `${opts.label} debe ser un número válido.` };
    }
    const raw = String(inputEl.value ?? '').trim();
    if (raw === '') {
      if (!opts.required && opts.emptyAsNull) {
        return { ok: true, value: null };
      }
      return Validation.number(raw, opts);
    }

    const normalized = raw.replace(',', '.');
    if (opts.allowFloat === false && !/^[+-]?\d+$/.test(normalized)) {
      return { ok: false, error: `${opts.label} debe ser un número entero (sin decimales).` };
    }
    if (!/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(normalized)) {
      return { ok: false, error: `${opts.label} debe ser un número válido.` };
    }

    const res = Validation.number(normalized, opts);
    if (!res || !res.ok) return res;

    if (opts.allowFloat === false && !Number.isInteger(res.value)) {
      return { ok: false, error: `${opts.label} debe ser un número entero (sin decimales).` };
    }
    return res;
  }

  function getRestDaysSet() {
    const p = state.profile && typeof state.profile === 'object' ? state.profile : {};
    const list = Array.isArray(p.restDaysOfWeek) ? p.restDaysOfWeek : [];
    const set = new Set();
    list.forEach((d) => {
      const n = Number(d);
      if (Number.isInteger(n) && n >= 0 && n <= 6) set.add(n);
    });
    return set;
  }

  function getExtraRestDatesList() {
    const p = state.profile && typeof state.profile === 'object' ? state.profile : {};
    const list = Array.isArray(p.extraRestDates) ? p.extraRestDates : [];
    return Array.from(
      new Set(
        list.filter((d) => typeof d === 'string' && DASH_DATE_RE.test(d) && parseDateKeyLocal(d))
      )
    ).sort();
  }

  function refreshProfileDependentViews() {
    if (ui.currentView === 'perfil') renderProfileView();
    if (ui.currentView === 'inicio' && typeof renderDashboard === 'function') renderDashboard();
    if (ui.currentView === 'nutricion' && typeof renderNutritionView === 'function') renderNutritionView();
    if (ui.currentView === 'progreso' && typeof renderProgressView === 'function') renderProgressView();
  }

  /* ------------------------------------------------------------------------
   * 7.2 GUARDADO DE PERFIL Y DÍAS DE DESCANSO
   * --------------------------------------------------------------------- */
  function saveProfileForm(form) {
    if (!form) return false;
    const fd = new FormData(form);
    const errors = {};

    const nameRes = Validation.text(fd.get('name'), {
      label: 'El nombre',
      required: false,
      minLen: 0,
      maxLen: PROFILE_LIMITS.nameMaxLen
    });
    if (!nameRes.ok) errors.name = nameRes.error;

    const goalRes = Validation.text(fd.get('goal'), {
      label: 'El objetivo principal',
      required: false,
      minLen: 0,
      maxLen: PROFILE_LIMITS.goalMaxLen
    });
    if (!goalRes.ok) errors.goal = goalRes.error;

    const heightRes = validateProfileNumber(form.querySelector('[name="heightCm"]'), {
      label: 'La altura',
      required: false,
      min: PROFILE_LIMITS.heightMinCm,
      max: PROFILE_LIMITS.heightMaxCm,
      allowFloat: true,
      emptyAsNull: true
    });
    if (!heightRes.ok) errors.heightCm = heightRes.error;

    const currWeightRes = validateProfileNumber(form.querySelector('[name="currentWeight"]'), {
      label: 'El peso actual',
      required: false,
      min: PROFILE_LIMITS.weightMinKg,
      max: PROFILE_LIMITS.weightMaxKg,
      allowFloat: true,
      emptyAsNull: true
    });
    if (!currWeightRes.ok) errors.currentWeight = currWeightRes.error;

    const startWeightRes = validateProfileNumber(form.querySelector('[name="startWeight"]'), {
      label: 'El peso inicial',
      required: false,
      min: PROFILE_LIMITS.weightMinKg,
      max: PROFILE_LIMITS.weightMaxKg,
      allowFloat: true,
      emptyAsNull: true
    });
    if (!startWeightRes.ok) errors.startWeight = startWeightRes.error;

    const targetWeightRes = validateProfileNumber(form.querySelector('[name="targetWeight"]'), {
      label: 'El peso objetivo',
      required: false,
      min: PROFILE_LIMITS.weightMinKg,
      max: PROFILE_LIMITS.weightMaxKg,
      allowFloat: true,
      emptyAsNull: true
    });
    if (!targetWeightRes.ok) errors.targetWeight = targetWeightRes.error;

    const restTimerRes = validateProfileNumber(form.querySelector('[name="defaultRestTimerSec"]'), {
      label: 'El temporizador de descanso',
      required: false,
      min: PROFILE_LIMITS.restTimerMinSec,
      max: PROFILE_LIMITS.restTimerMaxSec,
      allowFloat: false,
      emptyAsNull: true
    });
    if (!restTimerRes.ok) errors.defaultRestTimerSec = restTimerRes.error;

    const calTargetRes = validateProfileNumber(form.querySelector('[name="dailyCaloriesTarget"]'), {
      label: 'El objetivo calórico',
      required: false,
      min: NUTRITION_LIMITS.goalCaloriesMin,
      max: NUTRITION_LIMITS.goalCaloriesMax,
      allowFloat: false,
      emptyAsNull: true
    });
    if (!calTargetRes.ok) errors.dailyCaloriesTarget = calTargetRes.error;

    const proteinTargetRes = validateProfileNumber(form.querySelector('[name="proteinTarget"]'), {
      label: 'El objetivo de proteínas',
      required: false,
      min: 0,
      max: NUTRITION_LIMITS.goalProteinMaxG,
      allowFloat: false,
      emptyAsNull: true
    });
    if (!proteinTargetRes.ok) errors.proteinTarget = proteinTargetRes.error;

    const carbsTargetRes = validateProfileNumber(form.querySelector('[name="carbsTarget"]'), {
      label: 'El objetivo de carbohidratos',
      required: false,
      min: 0,
      max: NUTRITION_LIMITS.goalCarbsMaxG,
      allowFloat: false,
      emptyAsNull: true
    });
    if (!carbsTargetRes.ok) errors.carbsTarget = carbsTargetRes.error;

    const fatTargetRes = validateProfileNumber(form.querySelector('[name="fatTarget"]'), {
      label: 'El objetivo de grasas',
      required: false,
      min: 0,
      max: NUTRITION_LIMITS.goalFatMaxG,
      allowFloat: false,
      emptyAsNull: true
    });
    if (!fatTargetRes.ok) errors.fatTarget = fatTargetRes.error;

    const waterTargetRes = validateProfileNumber(form.querySelector('[name="waterTargetMl"]'), {
      label: 'El objetivo de agua',
      required: false,
      min: NUTRITION_LIMITS.goalWaterMinMl,
      max: NUTRITION_LIMITS.goalWaterMaxMl,
      allowFloat: false,
      emptyAsNull: true
    });
    if (!waterTargetRes.ok) errors.waterTargetMl = waterTargetRes.error;

    const creatineTargetInput = form.querySelector('[name="creatineTargetG"]');
    const creatineTargetRes = creatineTargetInput
      ? validateProfileNumber(creatineTargetInput, {
          label: 'El objetivo de creatina',
          required: false,
          min: 0,
          max: 50,
          allowFloat: true,
          emptyAsNull: true
        })
      : { ok: true, value: undefined };
    if (!creatineTargetRes.ok) errors.creatineTargetG = creatineTargetRes.error;

    const endpointRes = validateAiEndpointUrl(fd.get('aiEndpoint'));
    if (!endpointRes.ok) errors.aiEndpoint = endpointRes.error;

    const restDays = Array.from(form.querySelectorAll('[data-rest-day]:checked'))
      .map((el) => Number(el.getAttribute('data-rest-day')))
      .filter((d) => Number.isInteger(d) && d >= 0 && d <= 6);

    if (Object.keys(errors).length > 0) {
      applyInlineFormErrors(form, errors);
      notifyUser('Revisa los campos marcados en Perfil.', 'warning');
      const firstInvalid = form.querySelector('.input-invalid');
      if (firstInvalid) firstInvalid.focus();
      return false;
    }

    const previousState = Utils.deepClone(state);
    if (!state.profile || typeof state.profile !== 'object') {
      state.profile = {};
    }

    // No se toca weightLogs aquí: queda pendiente integrar el criterio de sincronización con el historial del Bloque 6.
    state.profile.name = nameRes.value;
    state.profile.goalSummary = goalRes.value;
    delete state.profile.goal;
    state.profile.heightCm = heightRes.value === null ? null : Math.round(heightRes.value * 10) / 10;
    state.profile.currentWeight = currWeightRes.value === null ? null : Math.round(currWeightRes.value * 10) / 10;
    state.profile.startWeight = startWeightRes.value === null ? null : Math.round(startWeightRes.value * 10) / 10;
    state.profile.targetWeight = targetWeightRes.value === null ? null : Math.round(targetWeightRes.value * 10) / 10;
    state.profile.defaultRestTimerSec = restTimerRes.value === null ? 90 : restTimerRes.value;
    state.profile.dailyCaloriesTarget = calTargetRes.value;
    state.profile.proteinTarget = proteinTargetRes.value;
    state.profile.carbsTarget = carbsTargetRes.value;
    state.profile.fatTarget = fatTargetRes.value;
    state.profile.waterTargetMl = waterTargetRes.value;
    if (creatineTargetRes.value !== undefined) {
      state.profile.creatineTargetG = creatineTargetRes.value === null ? null : Math.round(creatineTargetRes.value * 10) / 10;
    }
    state.profile.restDaysOfWeek = restDays;
    state.profile.aiEndpoint = endpointRes.value;
    state.profile.isDemoProfile = false;

    const res = saveState({ silent: true });
    if (!res || !res.ok) {
      state = previousState;
      notifyUser('No se pudo guardar el perfil. No se han aplicado cambios.', 'error');
      return false;
    }

    notifyUser('Perfil y configuración guardados.', 'success');
    refreshProfileDependentViews();
    return true;
  }

function addExtraRestDate(dateKey) {
    const clean = String(dateKey || '').trim();
    if (!DASH_DATE_RE.test(clean) || !parseDateKeyLocal(clean)) {
      notifyUser('Introduce una fecha de descanso válida.', 'warning');
      return false;
    }

    const current = getExtraRestDatesList();
    if (current.includes(clean)) {
      notifyUser('Esa fecha ya está registrada como descanso puntual.', 'info');
      return false;
    }

    const previousState = Utils.deepClone(state);
    if (!state.profile || typeof state.profile !== 'object') state.profile = {};
    state.profile.extraRestDates = [...current, clean].sort();

    const res = saveState({ silent: true });
    if (!res || !res.ok) {
      state = previousState;
      notifyUser('No se pudo guardar la fecha de descanso.', 'error');
      return false;
    }

    notifyUser(`Descanso puntual añadido (${formatShortDateEs(clean)}).`, 'success');
    refreshProfileDependentViews();
    return true;
  }

  function removeExtraRestDate(dateKey) {
    const current = getExtraRestDatesList();
    if (!current.includes(dateKey)) return false;

    const previousState = Utils.deepClone(state);
    if (!state.profile || typeof state.profile !== 'object') state.profile = {};
    state.profile.extraRestDates = current.filter((d) => d !== dateKey);

    const res = saveState({ silent: true });
    if (!res || !res.ok) {
      state = previousState;
      notifyUser('No se pudo eliminar la fecha de descanso.', 'error');
      return false;
    }

    notifyUser('Fecha de descanso eliminada.', 'info');
    refreshProfileDependentViews();
    return true;
  }

  /* ------------------------------------------------------------------------
   * 7.3 EXPORTACIÓN, IMPORTACIÓN, DATOS DEMO Y REINICIO
   * --------------------------------------------------------------------- */
  function exportBackupJson() {
    const adapter = getStorageAdapter();
    if (!adapter || typeof adapter.exportJson !== 'function') {
      notifyUser('El adaptador de exportación no está disponible.', 'error');
      return;
    }

    try {
      const res = adapter.exportJson(state);
      if (res && typeof res === 'object' && res.ok === false) {
        notifyUser(res.error || 'No se pudo exportar la copia de seguridad.', 'error');
        return;
      }
      notifyUser('Copia de seguridad exportada.', 'success');
    } catch (_) {
      notifyUser('No se pudo exportar la copia de seguridad.', 'error');
    }
  }

function importBackupFromFile(file) {
    if (!file) return;
    const adapter = getStorageAdapter();
    if (
      !adapter ||
      typeof adapter.importJsonFile !== 'function' ||
      typeof adapter.replaceWithBackup !== 'function'
    ) {
      notifyUser('El adaptador de importación no está disponible.', 'error');
      return;
    }

    Promise.resolve()
      .then(() => adapter.importJsonFile(file))
      .then((result) => {
        if (!result || !result.ok || !result.state || typeof result.state !== 'object') {
          notifyUser((result && result.error) || 'El archivo de copia no es válido.', 'error');
          return;
        }

        const summaryText = formatImportSummaryText(result.summary, result.state);
        const confirmMsg = `${summaryText}\n\n¿Reemplazar los datos actuales con esta copia?`;

        const applyImport = () => {
          const previousState = Utils.deepClone(state);
          const replaceRes = adapter.replaceWithBackup(result.state, previousState);

          if (!replaceRes || !replaceRes.ok) {
            state = previousState;
            notifyUser(
              (replaceRes && replaceRes.error) || 'No se pudo importar la copia. Se restauró el estado anterior.',
              'error'
            );
            return;
          }

          state = replaceRes.state && typeof replaceRes.state === 'object'
            ? replaceRes.state
            : result.state;

          notifyUser('Copia de seguridad importada correctamente.', 'success');
          if (typeof renderAllViews === 'function') {
            renderAllViews();
          } else {
            refreshProfileDependentViews();
          }
        };

        if (typeof showConfirm === 'function') {
          showConfirm('Confirmar importación', confirmMsg, applyImport, {
            confirmLabel: 'Reemplazar datos',
            danger: true
          });
        } else if (global.confirm(confirmMsg)) {
          applyImport();
        }
      })
      .catch(() => {
        notifyUser('No se pudo leer o validar el archivo de copia.', 'error');
      });
  }

function handleClearDemoData() {
    const performClear = () => {
      const previousState = Utils.deepClone(state);
      if (typeof DemoData !== 'undefined' && typeof DemoData.clearDemoData === 'function') {
        state = DemoData.clearDemoData(state);
      } else {
        const isNotDemo = (item) => !(item && item.isDemo === true);
        if (Array.isArray(state.routines)) state.routines = state.routines.filter(isNotDemo);
        if (Array.isArray(state.workoutLogs)) state.workoutLogs = state.workoutLogs.filter(isNotDemo);
        if (Array.isArray(state.mealLogs)) state.mealLogs = state.mealLogs.filter(isNotDemo);
        if (Array.isArray(state.habits)) state.habits = state.habits.filter(isNotDemo);
        if (Array.isArray(state.supplements)) state.supplements = state.supplements.filter(isNotDemo);
        if (Array.isArray(state.measurements)) state.measurements = state.measurements.filter(isNotDemo);
        if (Array.isArray(state.weightLogs)) state.weightLogs = state.weightLogs.filter(isNotDemo);
      }

      const saved = saveState({ silent: true });
      if (!saved || !saved.ok) {
        state = previousState;
        notifyUser('No se pudieron limpiar los datos DEMO.', 'error');
        return;
      }

      notifyUser('Datos DEMO eliminados; tus registros personales se conservan.', 'success');
      if (typeof renderAllViews === 'function') {
        renderAllViews();
      } else {
        refreshProfileDependentViews();
      }
    };

    const msg = '¿Eliminar solo los registros marcados como DEMO? Tus datos personales y ediciones manuales se conservarán.';
    if (typeof showConfirm === 'function') {
      showConfirm('Limpiar datos DEMO', msg, performClear, { confirmLabel: 'Limpiar DEMO', danger: false });
    } else if (global.confirm(msg)) {
      performClear();
    }
  }

  function handleResetAllData() {
    const performReset = () => {
      const previousState = Utils.deepClone(state);
      if (typeof DemoData !== 'undefined' && typeof DemoData.createEmptyState === 'function') {
        state = DemoData.createEmptyState();
      } else if (typeof normalizeState === 'function') {
        state = normalizeState({});
      }

      const saved = saveState({ silent: true });
      if (!saved || !saved.ok) {
        state = previousState;
        notifyUser('No se pudo reiniciar la aplicación.', 'error');
        return;
      }

      notifyUser('Todos los datos se han reiniciado.', 'info');
      if (typeof renderAllViews === 'function') {
        renderAllViews();
      } else {
        refreshProfileDependentViews();
      }
    };

    const msg = '¿Borrar TODOS los entrenamientos, comidas, hábitos, suplementos, medidas y perfil? Esta acción no se puede deshacer.';
    if (typeof showConfirm === 'function') {
      showConfirm('Reiniciar todo', msg, performReset, { confirmLabel: 'Borrar todo', danger: true });
    } else if (global.confirm(msg)) {
      performReset();
    }
  }

  /* ------------------------------------------------------------------------
   * 7.4 RENDERIZADO DE LA VISTA DE PERFIL (#profile-content)
   * --------------------------------------------------------------------- */
  function renderProfileView() {
    const container = document.getElementById('profile-content');
    if (!container) return;

    const p = state.profile && typeof state.profile === 'object' ? state.profile : {};
    const valOrEmpty = (v) => (v === null || v === undefined ? '' : v);
    const restDaysSet = getRestDaysSet();
    const extraRestDates = getExtraRestDatesList();

    const weekdaysHtml = WEEKDAY_LABELS_ES.map((d) => {
      const checked = restDaysSet.has(d.day);
      return (
        `<label class="badge ${checked ? 'badge-primary' : ''}" style="cursor:pointer;padding:0.35rem 0.6rem;gap:0.35rem;">` +
        `<input type="checkbox" data-rest-day="${d.day}"${checked ? ' checked' : ''}>` +
        `<span>${Utils.escapeHtml(d.short)}</span>` +
        `</label>`
      );
    }).join('');

    const extraDatesHtml = extraRestDates.length > 0
      ? `<div class="row-wrap mt-xs" style="gap:0.35rem;">` +
        extraRestDates.map((d) =>
          `<span class="badge">${Utils.escapeHtml(formatShortDateEs(d))} ` +
          `<button type="button" data-remove-rest-date="${Utils.escapeHtml(d)}" aria-label="Quitar descanso" style="background:none;border:none;color:inherit;cursor:pointer;padding:0 0 0 0.2rem;">×</button>` +
          `</span>`
        ).join('') +
        `</div>`
      : `<p class="text-xs text-secondary mt-xs">Sin fechas de descanso puntuales.</p>`;

    container.innerHTML =
      `<form class="form" id="profile-form" novalidate>` +
      `<div class="card mb-md">` +
      `<h3 class="card-title mb-sm">Datos personales</h3>` +
      `<div class="form-row-2">` +
      `<div class="form-group">` +
      `<label class="form-label" for="prof-name">Nombre</label>` +
      `<input class="form-control" id="prof-name" name="name" type="text" maxlength="${PROFILE_LIMITS.nameMaxLen}" placeholder="Tu nombre" value="${Utils.escapeHtml(p.name || '')}">` +
      `</div>` +
      `<div class="form-group">` +
      `<label class="form-label" for="prof-goal">Objetivo principal</label>` +
      `<input class="form-control" id="prof-goal" name="goal" type="text" maxlength="${PROFILE_LIMITS.goalMaxLen}" placeholder="Ej.: Ganar masa muscular, recomposición..." value="${Utils.escapeHtml(p.goalSummary || '')}">` +
      `</div>` +
      `</div>` +
      `<div class="form-row-2">` +
      `<div class="form-group">` +
      `<label class="form-label" for="prof-height">Altura (cm)</label>` +
      `<input class="form-control" id="prof-height" name="heightCm" type="number" min="${PROFILE_LIMITS.heightMinCm}" max="${PROFILE_LIMITS.heightMaxCm}" step="0.1" inputmode="decimal" placeholder="Sin configurar" value="${Utils.escapeHtml(valOrEmpty(p.heightCm))}">` +
      `</div>` +
      `<div class="form-group">` +
      `<label class="form-label" for="prof-curr-weight">Peso actual (kg)</label>` +
      `<input class="form-control" id="prof-curr-weight" name="currentWeight" type="number" min="${PROFILE_LIMITS.weightMinKg}" max="${PROFILE_LIMITS.weightMaxKg}" step="0.1" inputmode="decimal" placeholder="Sin configurar" value="${Utils.escapeHtml(valOrEmpty(p.currentWeight))}">` +
      `</div>` +
      `</div>` +
      `<div class="form-row-2">` +
      `<div class="form-group">` +
      `<label class="form-label" for="prof-start-weight">Peso inicial (kg)</label>` +
      `<input class="form-control" id="prof-start-weight" name="startWeight" type="number" min="${PROFILE_LIMITS.weightMinKg}" max="${PROFILE_LIMITS.weightMaxKg}" step="0.1" inputmode="decimal" placeholder="Sin configurar" value="${Utils.escapeHtml(valOrEmpty(p.startWeight))}">` +
      `</div>` +
      `<div class="form-group">` +
      `<label class="form-label" for="prof-target-weight">Peso objetivo (kg)</label>` +
      `<input class="form-control" id="prof-target-weight" name="targetWeight" type="number" min="${PROFILE_LIMITS.weightMinKg}" max="${PROFILE_LIMITS.weightMaxKg}" step="0.1" inputmode="decimal" placeholder="Sin configurar" value="${Utils.escapeHtml(valOrEmpty(p.targetWeight))}">` +
      `</div>` +
      `</div>` +
      `</div>` +
      `<div class="card mb-md">` +
      `<h3 class="card-title mb-sm">Objetivos nutricionales diarios</h3>` +
      `<div class="form-row-2">` +
      `<div class="form-group">` +
      `<label class="form-label" for="prof-cal">Calorías (kcal)</label>` +
      `<input class="form-control" id="prof-cal" name="dailyCaloriesTarget" type="number" min="${NUTRITION_LIMITS.goalCaloriesMin}" max="${NUTRITION_LIMITS.goalCaloriesMax}" step="10" inputmode="numeric" placeholder="Sin configurar" value="${Utils.escapeHtml(valOrEmpty(p.dailyCaloriesTarget))}">` +
      `</div>` +
      `<div class="form-group">` +
      `<label class="form-label" for="prof-water">Agua (ml)</label>` +
      `<input class="form-control" id="prof-water" name="waterTargetMl" type="number" min="${NUTRITION_LIMITS.goalWaterMinMl}" max="${NUTRITION_LIMITS.goalWaterMaxMl}" step="50" inputmode="numeric" placeholder="Sin configurar" value="${Utils.escapeHtml(valOrEmpty(p.waterTargetMl))}">` +
      `</div>` +
      `</div>` +
      `<div class="form-row-2">` +
      `<div class="form-group">` +
      `<label class="form-label" for="prof-prot">Proteínas (g)</label>` +
      `<input class="form-control" id="prof-prot" name="proteinTarget" type="number" min="0" max="${NUTRITION_LIMITS.goalProteinMaxG}" step="1" inputmode="numeric" placeholder="Sin configurar" value="${Utils.escapeHtml(valOrEmpty(p.proteinTarget))}">` +
      `</div>` +
      `<div class="form-group">` +
      `<label class="form-label" for="prof-carbs">Carbohidratos (g)</label>` +
      `<input class="form-control" id="prof-carbs" name="carbsTarget" type="number" min="0" max="${NUTRITION_LIMITS.goalCarbsMaxG}" step="1" inputmode="numeric" placeholder="Sin configurar" value="${Utils.escapeHtml(valOrEmpty(p.carbsTarget))}">` +
      `</div>` +
      `</div>` +
      `<div class="form-group">` +
      `<label class="form-label" for="prof-fat">Grasas (g)</label>` +
      `<input class="form-control" id="prof-fat" name="fatTarget" type="number" min="0" max="${NUTRITION_LIMITS.goalFatMaxG}" step="1" inputmode="numeric" placeholder="Sin configurar" value="${Utils.escapeHtml(valOrEmpty(p.fatTarget))}">` +
      `</div>` +
      `</div>` +
      `<div class="card mb-md">` +
      `<h3 class="card-title mb-sm">Entrenamiento y descanso</h3>` +
      `<div class="form-group">` +
      `<label class="form-label" for="prof-rest-timer">Temporizador de descanso por defecto (seg)</label>` +
      `<input class="form-control" id="prof-rest-timer" name="defaultRestTimerSec" type="number" min="${PROFILE_LIMITS.restTimerMinSec}" max="${PROFILE_LIMITS.restTimerMaxSec}" step="5" inputmode="numeric" placeholder="Sin configurar" value="${Utils.escapeHtml(valOrEmpty(p.defaultRestTimerSec))}">` +
      `</div>` +
      `<div class="form-group">` +
      `<span class="form-label">Días fijos de descanso semanal</span>` +
      `<div class="row-wrap" style="gap:0.35rem;">${weekdaysHtml}</div>` +
      `</div>` +
      `<div class="form-group">` +
      `<label class="form-label" for="prof-extra-rest">Días de descanso puntuales</label>` +
      `<div class="row-wrap" style="gap:0.4rem;">` +
      `<input class="form-control" id="prof-extra-rest" type="date" style="width:auto;">` +
      `<button type="button" class="btn btn-secondary btn-sm" id="btn-add-extra-rest">Añadir fecha</button>` +
      `</div>` +
      extraDatesHtml +
      `</div>` +
      `</div>` +
      `<div class="card mb-md">` +
      `<h3 class="card-title mb-sm">Be Better AI (opcional)</h3>` +
      `<div class="form-group">` +
      `<label class="form-label" for="prof-ai-endpoint">Endpoint personalizado</label>` +
      `<input class="form-control" id="prof-ai-endpoint" name="aiEndpoint" type="url" maxlength="${PROFILE_LIMITS.aiEndpointMaxLen}" placeholder="https://..." value="${Utils.escapeHtml(p.aiEndpoint || '')}">` +
      `</div>` +
      `<div class="row-wrap" style="justify-content:flex-end;">` +
      `<button type="submit" class="btn btn-primary">Guardar perfil</button>` +
      `</div>` +
      `</div>` +
      `</form>` +
      `<div class="card">` +
      `<h3 class="card-title mb-sm">Datos y copia de seguridad</h3>` +
      `<div class="row-wrap" style="gap:0.5rem;flex-wrap:wrap;">` +
      `<button type="button" class="btn btn-secondary btn-sm" id="btn-export-backup">Exportar JSON</button>` +
      `<label class="btn btn-ghost btn-sm" style="cursor:pointer;margin:0;">` +
      `Importar JSON<input type="file" id="input-import-backup" accept="application/json,.json" style="display:none;">` +
      `</label>` +
      `<button type="button" class="btn btn-ghost btn-sm" id="btn-clear-demo">Limpiar datos DEMO</button>` +
      `<button type="button" class="btn btn-ghost btn-sm" id="btn-reset-all" style="color:var(--danger,#F06A78);">Reiniciar todo</button>` +
      `</div>` +
      `</div>`;

    const form = container.querySelector('#profile-form');
    if (form) {
      form.addEventListener('submit', (event) => {
        event.preventDefault();
        saveProfileForm(form);
      });
    }

    const addRestBtn = container.querySelector('#btn-add-extra-rest');
    const extraRestInput = container.querySelector('#prof-extra-rest');
    if (addRestBtn && extraRestInput) {
      addRestBtn.addEventListener('click', () => {
        if (addExtraRestDate(extraRestInput.value)) {
          extraRestInput.value = '';
        }
      });
    }

    container.querySelectorAll('[data-remove-rest-date]').forEach((btn) => {
      btn.addEventListener('click', () => {
        removeExtraRestDate(btn.getAttribute('data-remove-rest-date'));
      });
    });

    const exportBtn = container.querySelector('#btn-export-backup');
    if (exportBtn) exportBtn.addEventListener('click', exportBackupJson);

    const importInput = container.querySelector('#input-import-backup');
    if (importInput) {
      importInput.addEventListener('change', () => {
        const file = importInput.files && importInput.files[0];
        if (file) importBackupFromFile(file);
        importInput.value = '';
      });
    }

    const clearDemoBtn = container.querySelector('#btn-clear-demo');
    if (clearDemoBtn) clearDemoBtn.addEventListener('click', handleClearDemoData);

    const resetAllBtn = container.querySelector('#btn-reset-all');
    if (resetAllBtn) resetAllBtn.addEventListener('click', handleResetAllData);
  }

/* === FIN BLOQUE 7: PERFIL Y CONFIGURACIÓN (app.js) === */

/* === INICIO BLOQUE 8: INTEGRACIÓN, EVENTOS Y CIERRE (app.js) === */

function getServicesNamespace() {
    if (
      typeof global !== 'undefined' &&
      global.BeBetterServices &&
      typeof global.BeBetterServices === 'object'
    ) {
      return global.BeBetterServices;
    }
    if (
      typeof window !== 'undefined' &&
      window.BeBetterServices &&
      typeof window.BeBetterServices === 'object'
    ) {
      return window.BeBetterServices;
    }
    return null;
  }

function getStorageAdapterSafe() {
    if (typeof getStorageAdapter === 'function') {
      const adapter = getStorageAdapter();
      if (adapter && typeof adapter === 'object') return adapter;
    }
    const svc = getServicesNamespace();
    if (svc && svc.StorageAdapter && typeof svc.StorageAdapter === 'object') {
      return svc.StorageAdapter;
    }
    return null;
  }

function getViewContainerId(viewName) {
    const map = {
      inicio: 'view-inicio',
      agenda: 'view-agenda',
      entrenamiento: 'view-entrenamiento',
      nutricion: 'view-nutricion',
      habitos: 'view-habitos',
      progreso: 'view-progreso',
      perfil: 'view-perfil',
      ai: 'view-ai'
    };
    return map[viewName] || 'view-inicio';
  }



function openRestTimerDrawer() {
    if (typeof openRestTimer === 'function') {
      openRestTimer();
      return;
    }
    const drawer =
      document.getElementById('rest-timer-drawer') ||
      document.getElementById('rest-timer-modal');
    if (drawer) {
      drawer.hidden = false;
      drawer.classList.add('is-open', 'is-active');
    }
  }

function syncViewSections(viewName) {
    const target = VALID_VIEWS && VALID_VIEWS.has(viewName) ? viewName : 'inicio';
    const validList = VALID_VIEWS
      ? Array.from(VALID_VIEWS)
      : ['inicio', 'entrenamiento', 'nutricion', 'habitos', 'progreso', 'perfil', 'ai'];

    validList.forEach((name) => {
      const section = document.getElementById(getViewContainerId(name));
      if (!section) return;
      const isActive = name === target;
      section.classList.toggle('is-active', isActive);
      section.hidden = !isActive;
    });

    if (typeof syncNavUI === 'function') {
      syncNavUI(target);
    }
  }

function renderViewByName(viewName) {
    const target = VALID_VIEWS && VALID_VIEWS.has(viewName) ? viewName : 'inicio';

    if (target === 'inicio' && typeof renderDashboard === 'function') {
      renderDashboard();
    } else if (target === 'agenda' && typeof renderWeeklyPlan === 'function') {
      renderWeeklyPlan();
    } else if (target === 'entrenamiento' && typeof renderWorkoutView === 'function') {
      renderWorkoutView();
    } else if (target === 'nutricion' && typeof renderNutritionView === 'function') {
      renderNutritionView();
    } else if (target === 'habitos' && typeof renderHabitsView === 'function') {
      renderHabitsView();
    } else if (target === 'progreso' && typeof renderProgressView === 'function') {
      renderProgressView();
    } else if (target === 'perfil' && typeof renderProfileView === 'function') {
      renderProfileView();
    } else if (target === 'ai' && typeof renderAIView === 'function') {
      renderAIView();
    }

    if (typeof syncChartsForView === 'function') {
      syncChartsForView(target);
    }
  }

function renderCurrentView(viewName = ui.currentView) {
    const target = VALID_VIEWS && VALID_VIEWS.has(viewName) ? viewName : 'inicio';
    syncDemoBanner();
    if (typeof syncActiveSessionBar === 'function') syncActiveSessionBar();
    syncViewSections(target);
    renderViewByName(target);
  }

function renderAllViews() {
    renderCurrentView(ui.currentView);
  }

function handleStorageSyncEvent(event) {
    if (!event || event.storageArea !== global.localStorage) return;
    const adapter = getStorageAdapterSafe();
    if (!adapter || typeof adapter.load !== 'function') return;

    const expectedKey = typeof adapter.key === 'string' && adapter.key ? adapter.key : null;
    if (expectedKey && event.key && event.key !== expectedKey) return;

    const loaded = adapter.load();
    if (!loaded || typeof loaded !== 'object') return;
    if (loaded.ok === false) return;

    if (loaded.state && typeof loaded.state === 'object') {
      state = loaded.state;
    }

    renderAllViews();
  }

let eventsBound = false;

function bindEvents() {
    if (eventsBound) return;
    eventsBound = true;

    // Delegación de navegación: excluye secciones [data-view] para no capturar clics internos
    document.addEventListener('click', (event) => {
      const targetEl =
        event.target && event.target.closest
          ? event.target.closest('[data-nav], .nav-item, .bnav-item')
          : null;
      if (!targetEl) return;

      const viewName =
        targetEl.getAttribute('data-nav') ||
        targetEl.getAttribute('data-view') ||
        '';
      if (!VALID_VIEWS || !VALID_VIEWS.has(viewName)) return;

      if (targetEl.tagName === 'A') event.preventDefault();
      if (typeof navigateTo === 'function') {
        navigateTo(viewName);
      } else {
        ui.currentView = viewName;
        renderCurrentView(viewName);
      }
    });

    // Dashboard: acciones globales confirmadas
    const dashAddActivityBtn = document.getElementById('btn-dash-add-activity');
    if (dashAddActivityBtn && typeof openActivityModal === 'function') {
      dashAddActivityBtn.addEventListener('click', () => openActivityModal());
    }

    const dashQuickLogBtn = document.getElementById('btn-dash-quick-log');
    if (dashQuickLogBtn && typeof openQuickLogModal === 'function') {
      dashQuickLogBtn.addEventListener('click', () => openQuickLogModal());
    }

    // Entrenamiento: pestañas [data-wtab], rutinas y sesión libre
    const workoutTabs = document.getElementById('workout-tabs');
    if (workoutTabs) {
      workoutTabs.addEventListener('click', (event) => {
        const tabEl =
          event.target && event.target.closest
            ? event.target.closest('[data-wtab], [data-tab], [data-workout-tab]')
            : null;
        if (!tabEl) return;
        const tabName = getWorkoutTabValue(tabEl);
        if (!tabName) return;
        if (event.currentTarget !== event.target && tabEl.tagName === 'A') {
          event.preventDefault();
        }
        if (typeof switchWorkoutTab === 'function') {
          switchWorkoutTab(tabName);
        } else {
          ui.workoutTab = tabName;
          syncWorkoutTabsUI(tabName);
          if (typeof renderWorkoutView === 'function') renderWorkoutView();
        }
      });
    }

    const newRoutineBtn = document.getElementById('btn-new-routine');
    if (newRoutineBtn && typeof openRoutineModal === 'function') {
      newRoutineBtn.addEventListener('click', () => openRoutineModal());
    }

    const newQuickWorkoutBtn = document.getElementById('btn-new-quick-workout');
    if (newQuickWorkoutBtn) {
      newQuickWorkoutBtn.addEventListener('click', () => {
        if (typeof navigateTo === 'function') {
          navigateTo('entrenamiento');
        }
        if (typeof startQuickSession === 'function') {
          startQuickSession('strength');
        } else if (typeof renderWorkoutView === 'function') {
          renderWorkoutView();
        }
      });
    }

    // Temporizador de descanso: IDs reales del HTML y presets
    const openTimerBtn = document.getElementById('btn-open-rest-timer');
    if (openTimerBtn) {
      openTimerBtn.addEventListener('click', openRestTimerDrawer);
    }

    document.addEventListener('click', (event) => {
      const presetBtn =
        event.target && event.target.closest ? event.target.closest('[data-preset]') : null;
      if (presetBtn && typeof setRestPreset === 'function') {
        const presetVal = Number(presetBtn.getAttribute('data-preset'));
        setRestPreset(Number.isFinite(presetVal) ? presetVal : presetBtn.getAttribute('data-preset'));
        return;
      }

      const controlEl =
        event.target && event.target.closest
          ? event.target.closest(
              '#btn-timer-close, #btn-timer-minus, #btn-timer-toggle, #btn-timer-plus, #btn-timer-reset'
            )
          : null;
      if (!controlEl) return;

      if (controlEl.id === 'btn-timer-close' && typeof closeRestTimer === 'function') {
        closeRestTimer();
      } else if (controlEl.id === 'btn-timer-minus' && typeof adjustRestTimer === 'function') {
        adjustRestTimer(-15);
      } else if (controlEl.id === 'btn-timer-toggle' && typeof toggleRestTimer === 'function') {
        toggleRestTimer();
      } else if (controlEl.id === 'btn-timer-plus' && typeof adjustRestTimer === 'function') {
        adjustRestTimer(15);
      } else if (controlEl.id === 'btn-timer-reset' && typeof resetRestTimer === 'function') {
        resetRestTimer();
      }
    });

    // Banda DEMO: limpiar y descartar
    const clearDemoBtn = document.getElementById('btn-clear-demo');
    if (clearDemoBtn && typeof handleClearDemoData === 'function') {
      clearDemoBtn.addEventListener('click', handleClearDemoData);
    }

    const dismissDemoBtn = document.getElementById('btn-dismiss-demo');
    if (dismissDemoBtn && typeof dismissDemoBanner === 'function') {
      dismissDemoBtn.addEventListener('click', dismissDemoBanner);
    }

    // Nutrición: botones globales solo si existen realmente en index.html
    const globalMealBtn = document.getElementById('btn-global-new-meal');
    if (globalMealBtn && typeof openMealModal === 'function') {
      globalMealBtn.addEventListener('click', () => {
        if (typeof navigateTo === 'function') navigateTo('nutricion');
        openMealModal(null, 'lunch', getNutritionDateKey());
      });
    }

    const globalWaterBtn = document.getElementById('btn-global-water');
    if (globalWaterBtn && typeof openCustomWaterModal === 'function') {
      globalWaterBtn.addEventListener('click', () => {
        openCustomWaterModal(getNutritionDateKey());
      });
    }

    // Sincronización entre pestañas con StorageAdapter.key y StorageAdapter.load()
    global.addEventListener('storage', handleStorageSyncEvent);
  }

function exposeAppDebugHandle() {
    global.BeBetterApp = Object.freeze({
      renderCurrentView,
      renderAllViews,
      bindEvents,
      getState: () => state
    });
  }

  exposeAppDebugHandle();

  // Registro único del arranque: initApp() se define en el Bloque 1.
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initApp, { once: true });
  } else {
    initApp();
  }

/* === FIN BLOQUE 8: INTEGRACIÓN, EVENTOS Y CIERRE (app.js) === */

})(typeof window !== 'undefined' ? window : globalThis);
