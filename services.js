(function (global) {
  'use strict';

  const STORAGE_KEY = 'be_better_data_v1';
  const SCHEMA_VERSION = 1;
  const DAY_NAMES_SHORT = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
  const DAY_NAMES_LONG = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
  const MONTH_NAMES_SHORT = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
  const ALLOWED_MEAL_TYPES = new Set(['breakfast', 'lunch', 'snack', 'dinner']);
  const ALLOWED_WORKOUT_TYPES = new Set(['strength', 'cardio']);
  const ALLOWED_WORKOUT_STATUS = new Set(['completed', 'partial', 'skipped']);
  const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

  /* ------------------------------------------------------------------------
   * 1. UTILIDADES GENERALES
   * --------------------------------------------------------------------- */
  const Utils = {
    uid(prefix = 'id') {
      const rand = Math.random().toString(36).slice(2, 8);
      return `${prefix}_${Date.now().toString(36)}_${rand}`;
    },

    /** Convierte un Date a clave local YYYY-MM-DD (evita desfases UTC). */
    toLocalDateKey(date = new Date()) {
      const d = date instanceof Date ? date : new Date(date);
      const year = d.getFullYear();
      const month = String(d.getMonth() + 1).padStart(2, '0');
      const day = String(d.getDate()).padStart(2, '0');
      return `${year}-${month}-${day}`;
    },

    parseLocalDateKey(dateKey) {
      if (!dateKey || typeof dateKey !== 'string' || !DATE_KEY_RE.test(dateKey)) return new Date();
      const [y, m, d] = dateKey.split('-').map(Number);
      return new Date(y, (m || 1) - 1, d || 1, 12, 0, 0, 0);
    },

    isValidCalendarDate(dateKey) {
      if (typeof dateKey !== 'string' || !DATE_KEY_RE.test(dateKey)) return false;
      const [y, m, d] = dateKey.split('-').map(Number);
      const test = new Date(y, m - 1, d, 12, 0, 0, 0);
      return test.getFullYear() === y && test.getMonth() === m - 1 && test.getDate() === d;
    },

    addDays(dateKey, deltaDays) {
      const d = this.parseLocalDateKey(dateKey);
      d.setDate(d.getDate() + deltaDays);
      return this.toLocalDateKey(d);
    },

    diffDays(fromKey, toKey) {
      const a = this.parseLocalDateKey(fromKey);
      const b = this.parseLocalDateKey(toKey);
      return Math.round((b.getTime() - a.getTime()) / 86400000);
    },

    getDayOfWeek(dateKey) {
      return this.parseLocalDateKey(dateKey).getDay(); // 0 = Dom ... 6 = Sáb
    },

    getDayShort(dateKey) {
      return DAY_NAMES_SHORT[this.getDayOfWeek(dateKey)];
    },

    getDayLong(dateKey) {
      return DAY_NAMES_LONG[this.getDayOfWeek(dateKey)];
    },

    formatShortDate(dateKey) {
      const d = this.parseLocalDateKey(dateKey);
      return `${d.getDate()} ${MONTH_NAMES_SHORT[d.getMonth()]}`;
    },

    formatDateHuman(dateKey) {
      const d = this.parseLocalDateKey(dateKey);
      try {
        return new Intl.DateTimeFormat('es-ES', {
          weekday: 'long',
          day: 'numeric',
          month: 'long',
          year: 'numeric'
        }).format(d);
      } catch (_) {
        return `${DAY_NAMES_LONG[d.getDay()]}, ${d.getDate()} ${MONTH_NAMES_SHORT[d.getMonth()]} ${d.getFullYear()}`;
      }
    },

    formatTimeNow() {
      const now = new Date();
      return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    },

    formatDuration(totalSeconds) {
      const safe = Math.max(0, Math.floor(Number(totalSeconds) || 0));
      const m = Math.floor(safe / 60);
      const s = safe % 60;
      return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    },

    formatNumber(val, decimals = 0) {
      const num = Number(val);
      if (!Number.isFinite(num)) return '0';
      return num.toLocaleString('es-ES', {
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals
      });
    },

    formatOptional(val, unit = '', decimals = 0, fallback = 'Sin configurar') {
      if (val === null || val === undefined || val === '') return fallback;
      const num = Number(val);
      if (!Number.isFinite(num)) return fallback;
      return `${this.formatNumber(num, decimals)}${unit ? ' ' + unit : ''}`;
    },

    clamp(val, min, max) {
      return Math.min(max, Math.max(min, val));
    },

    /** Escapa caracteres HTML para evitar inyección XSS en renderizados dinámicos. */
    escapeHtml(value) {
      if (value === null || value === undefined) return '';
      return String(value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    },

    isRestDay(state, dateKey) {
      if (!state || !state.profile) return false;
      const extra = Array.isArray(state.profile.extraRestDates) ? state.profile.extraRestDates : [];
      if (extra.includes(dateKey)) return true;
      const weekly = Array.isArray(state.profile.restDaysOfWeek) ? state.profile.restDaysOfWeek : [];
      return weekly.includes(this.getDayOfWeek(dateKey));
    },

    getGreeting() {
      const hour = new Date().getHours();
      if (hour < 6) return 'Buenas noches';
      if (hour < 13) return 'Buenos días';
      if (hour < 20) return 'Buenas tardes';
      return 'Buenas noches';
    },

    calculateWorkoutVolume(exercises) {
      if (!Array.isArray(exercises)) return 0;
      return exercises.reduce((total, ex) => {
        if (!Array.isArray(ex.sets)) return total;
        const exVol = ex.sets.reduce((acc, set) => {
          if (!set.completed) return acc;
          const reps = Number(set.reps) || 0;
          const weight = Number(set.weightKg) || 0;
          return acc + reps * weight;
        }, 0);
        return total + exVol;
      }, 0);
    },

    deepClone(obj) {
      return JSON.parse(JSON.stringify(obj));
    }
  };

  /* ------------------------------------------------------------------------
   * 2. VALIDACIÓN (FORMULARIOS + IMPORTACIÓN JSON SEGURA)
   * --------------------------------------------------------------------- */
  function isPlainObject(value) {
    return Boolean(value && typeof value === 'object' && !Array.isArray(value));
  }

  function hasForbiddenKeys(node, depth = 0) {
    if (depth > 14 || !node || typeof node !== 'object') return false;
    const keys = Object.keys(node);
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i];
      if (FORBIDDEN_KEYS.has(key)) return true;
      if (typeof node[key] === 'object' && node[key] !== null) {
        if (hasForbiddenKeys(node[key], depth + 1)) return true;
      }
    }
    return false;
  }

  function isValidOptionalNumber(val, min, max) {
    if (val === null || val === undefined || val === '') return true;
    return typeof val === 'number' && Number.isFinite(val) && val >= min && val <= max;
  }

  function isValidEndpointUrl(value) {
    const clean = String(value ?? '').trim();
    if (!clean) return { ok: true, value: '' };
    if (clean.startsWith('/')) return { ok: true, value: clean };
    try {
      const url = new URL(clean);
      if (url.protocol !== 'https:' && url.protocol !== 'http:') {
        return { ok: false, error: 'La URL del backend debe usar http://, https:// o una ruta relativa (/api/...).' };
      }
      if (url.hostname === 'api.openai.com' || url.hostname.endsWith('.openai.com')) {
        return {
          ok: false,
          error: 'No se permite conectar directamente con api.openai.com desde el navegador. Usa un backend proxy seguro.'
        };
      }
      return { ok: true, value: clean };
    } catch (_) {
      return { ok: false, error: 'La URL del backend no tiene un formato válido.' };
    }
  }

  const Validation = {
    isPlainObject,
    isValidEndpointUrl,

    text(value, { label = 'Campo', required = true, minLen = 1, maxLen = 160 } = {}) {
      const clean = String(value ?? '').trim();
      if (required && !clean) return { ok: false, error: `${label} es obligatorio.` };
      if (clean && clean.length < minLen) return { ok: false, error: `${label} debe tener al menos ${minLen} caracteres.` };
      if (clean.length > maxLen) return { ok: false, error: `${label} no puede superar ${maxLen} caracteres.` };
      return { ok: true, value: clean };
    },

    number(value, { label = 'Valor', required = true, min = -Infinity, max = Infinity, allowFloat = true, emptyAsNull = false } = {}) {
      const raw = String(value ?? '').trim().replace(',', '.');
      if (!raw) {
        if (required) return { ok: false, error: `${label} es obligatorio.` };
        return { ok: true, value: emptyAsNull ? null : 0 };
      }
      const num = allowFloat ? parseFloat(raw) : parseInt(raw, 10);
      if (!Number.isFinite(num)) return { ok: false, error: `${label} debe ser un número válido.` };
      if (num < min) return { ok: false, error: `${label} debe ser mayor o igual a ${min}.` };
      if (num > max) return { ok: false, error: `${label} debe ser menor o igual a ${max}.` };
      return { ok: true, value: allowFloat ? Math.round(num * 100) / 100 : num };
    },

    dateKey(value, label = 'Fecha') {
      const clean = String(value ?? '').trim();
      if (!Utils.isValidCalendarDate(clean)) {
        return { ok: false, error: `${label} no tiene una fecha válida (AAAA-MM-DD).` };
      }
      return { ok: true, value: clean };
    },

    /** Validación exhaustiva y no destructiva para archivos JSON importados. */
    backupSchema(parsed) {
      if (!isPlainObject(parsed)) {
        return { ok: false, error: 'El archivo JSON no contiene un objeto raíz válido.' };
      }
      if (hasForbiddenKeys(parsed)) {
        return { ok: false, error: 'El archivo contiene claves no permitidas por seguridad.' };
      }
      if (parsed.app !== undefined && parsed.app !== 'BE BETTER') {
        return { ok: false, error: `El archivo pertenece a otra aplicación ("${String(parsed.app).slice(0, 40)}").` };
      }

      const data = isPlainObject(parsed.data) ? parsed.data : parsed;
      const version = parsed.schemaVersion !== undefined ? parsed.schemaVersion : data.schemaVersion;
      if (version !== undefined) {
        if (!Number.isInteger(version) || version < 1 || version > SCHEMA_VERSION) {
          return {
            ok: false,
            error: `Versión de esquema incompatible (${String(version)}). Esta app admite hasta v${SCHEMA_VERSION}.`
          };
        }
      }

      const requiredKeys = ['profile', 'routines', 'workoutLogs', 'mealLogs', 'habits', 'weightLogs'];
      const missing = requiredKeys.filter((k) => !(k in data));
      if (missing.length > 0) {
        return { ok: false, error: `Estructura incompleta. Faltan secciones obligatorias: ${missing.join(', ')}.` };
      }

      if (!isPlainObject(data.profile)) {
        return { ok: false, error: 'La sección "profile" debe ser un objeto válido.' };
      }
      const p = data.profile;
      const profileNumericChecks = [
        ['heightCm', 100, 250],
        ['currentWeight', 0, 500],
        ['targetWeight', 0, 500],
        ['startWeight', 0, 500],
        ['dailyCaloriesTarget', 0, 15000],
        ['proteinTarget', 0, 2000],
        ['carbsTarget', 0, 2500],
        ['fatTarget', 0, 1000],
        ['waterTargetMl', 0, 20000],
        ['creatineTargetG', 0, 100],
        ['defaultRestTimerSec', 10, 900]
      ];
      for (let i = 0; i < profileNumericChecks.length; i++) {
        const [field, min, max] = profileNumericChecks[i];
        if (field in p && !isValidOptionalNumber(p[field], min, max)) {
          return { ok: false, error: `El campo "profile.${field}" tiene un valor fuera de rango o no numérico.` };
        }
      }
      if ('restDaysOfWeek' in p) {
        if (!Array.isArray(p.restDaysOfWeek) || p.restDaysOfWeek.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) {
          return { ok: false, error: 'El campo "profile.restDaysOfWeek" debe contener días enteros entre 0 y 6.' };
        }
      }
      if ('extraRestDates' in p) {
        if (!Array.isArray(p.extraRestDates) || p.extraRestDates.some((d) => !Utils.isValidCalendarDate(d))) {
          return { ok: false, error: 'El campo "profile.extraRestDates" contiene fechas inválidas.' };
        }
      }
      if ('aiEndpoint' in p && p.aiEndpoint) {
        const epCheck = isValidEndpointUrl(p.aiEndpoint);
        if (!epCheck.ok) {
          return { ok: false, error: `URL de IA inválida en el archivo: ${epCheck.error}` };
        }
      }

      // Validar arrays obligatorios y opcionales
      const arrayKeys = ['routines', 'workoutLogs', 'mealLogs', 'habits', 'weightLogs', 'measurements', 'activities', 'supplements', 'aiMessages'];
      for (let i = 0; i < arrayKeys.length; i++) {
        const k = arrayKeys[i];
        if (k in data && !Array.isArray(data[k])) {
          return { ok: false, error: `La sección "${k}" debe ser una lista (array).` };
        }
      }

      // Validar cada rutina
      for (let i = 0; i < data.routines.length; i++) {
        const r = data.routines[i];
        if (!isPlainObject(r) || typeof r.id !== 'string' || !r.id.trim() || typeof r.name !== 'string' || !r.name.trim()) {
          return { ok: false, error: `Rutina inválida en la posición ${i + 1} (falta id o nombre).` };
        }
        if (r.type !== undefined && !ALLOWED_WORKOUT_TYPES.has(r.type)) {
          return { ok: false, error: `Tipo de rutina inválido en "${r.name}".` };
        }
        if (r.exercises !== undefined && !Array.isArray(r.exercises)) {
          return { ok: false, error: `Lista de ejercicios inválida en la rutina "${r.name}".` };
        }
      }

      // Validar historial de entrenamientos
      for (let i = 0; i < data.workoutLogs.length; i++) {
        const w = data.workoutLogs[i];
        if (!isPlainObject(w) || typeof w.id !== 'string' || typeof w.name !== 'string' || !Utils.isValidCalendarDate(w.date)) {
          return { ok: false, error: `Entrenamiento inválido en la posición ${i + 1} (id, nombre o fecha).` };
        }
        if (w.type !== undefined && !ALLOWED_WORKOUT_TYPES.has(w.type)) {
          return { ok: false, error: `Tipo inválido en entrenamiento "${w.name}".` };
        }
        if (w.status !== undefined && !ALLOWED_WORKOUT_STATUS.has(w.status)) {
          return { ok: false, error: `Estado inválido en entrenamiento "${w.name}".` };
        }
        if (w.durationMin !== undefined && !isValidOptionalNumber(Number(w.durationMin), 0, 1440)) {
          return { ok: false, error: `Duración inválida en entrenamiento "${w.name}".` };
        }
      }

      // Validar registros de comidas
      for (let i = 0; i < data.mealLogs.length; i++) {
        const m = data.mealLogs[i];
        if (!isPlainObject(m) || typeof m.id !== 'string' || typeof m.name !== 'string' || !Utils.isValidCalendarDate(m.date)) {
          return { ok: false, error: `Comida inválida en la posición ${i + 1} (id, nombre o fecha).` };
        }
        if (!ALLOWED_MEAL_TYPES.has(m.mealType)) {
          return { ok: false, error: `Categoría de comida no válida en "${m.name}".` };
        }
        if (!isValidOptionalNumber(m.calories, 0, 15000) ||
            !isValidOptionalNumber(m.protein, 0, 1000) ||
            !isValidOptionalNumber(m.carbs, 0, 1500) ||
            !isValidOptionalNumber(m.fat, 0, 1000)) {
          return { ok: false, error: `Valores nutricionales fuera de rango en "${m.name}".` };
        }
      }

      // Validar hábitos
      for (let i = 0; i < data.habits.length; i++) {
        const h = data.habits[i];
        if (!isPlainObject(h) || typeof h.id !== 'string' || typeof h.name !== 'string' || !h.name.trim()) {
          return { ok: false, error: `Hábito inválido en la posición ${i + 1}.` };
        }
      }

      // Validar peso
      for (let i = 0; i < data.weightLogs.length; i++) {
        const wl = data.weightLogs[i];
        if (!isPlainObject(wl) || !Utils.isValidCalendarDate(wl.date) || typeof wl.weightKg !== 'number' || !Number.isFinite(wl.weightKg) || wl.weightKg <= 0 || wl.weightKg > 500) {
          return { ok: false, error: `Registro de peso inválido en la posición ${i + 1}.` };
        }
      }

      // Validar medidas corporales opcionales (fecha + campos numéricos).
      if (Array.isArray(data.measurements)) {
        for (let i = 0; i < data.measurements.length; i++) {
          const m = data.measurements[i];
          if (!isPlainObject(m) || !Utils.isValidCalendarDate(m.date)) {
            return { ok: false, error: `Medida corporal inválida en la posición ${i + 1} (fecha).` };
          }
          for (const [field, value] of Object.entries(m)) {
            if (['id', 'date', 'createdAt', 'updatedAt', 'notes', 'isDemo'].includes(field) || value === null || value === '') continue;
            if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1000) {
              return { ok: false, error: `Valor inválido en la medida corporal ${field} (registro ${i + 1}).` };
            }
          }
        }
      }

      // Validar objetos por fecha opcionales
      if ('waterLogs' in data) {
        if (!isPlainObject(data.waterLogs)) {
          return { ok: false, error: 'La sección "waterLogs" debe ser un objeto por fecha.' };
        }
        for (const [dateKey, ml] of Object.entries(data.waterLogs)) {
          if (!Utils.isValidCalendarDate(dateKey) || typeof ml !== 'number' || !Number.isFinite(ml) || ml < 0 || ml > 25000) {
            return { ok: false, error: `Registro de hidratación inválido para la fecha "${dateKey}".` };
          }
        }
      }
      if ('habitLogs' in data) {
        if (!isPlainObject(data.habitLogs)) {
          return { ok: false, error: 'La sección "habitLogs" debe ser un objeto por fecha.' };
        }
        for (const [dateKey, map] of Object.entries(data.habitLogs)) {
          if (!Utils.isValidCalendarDate(dateKey) || !isPlainObject(map)) {
            return { ok: false, error: `Registro de hábitos inválido para la fecha "${dateKey}".` };
          }
          for (const [hid, val] of Object.entries(map)) {
            if (typeof val !== 'boolean') {
              return { ok: false, error: `Estado booleano inválido para el hábito "${hid}" en "${dateKey}".` };
            }
          }
        }
      }
      if ('supplementLogs' in data) {
        if (!isPlainObject(data.supplementLogs)) {
          return { ok: false, error: 'La sección "supplementLogs" debe ser un objeto por fecha.' };
        }
        for (const [dateKey, list] of Object.entries(data.supplementLogs)) {
          if (!Utils.isValidCalendarDate(dateKey) || !Array.isArray(list) || list.some((s) => typeof s !== 'string')) {
            return { ok: false, error: `Registro de suplementos inválido para la fecha "${dateKey}".` };
          }
        }
      }
      if (Array.isArray(data.activities)) {
        for (let i = 0; i < data.activities.length; i++) {
          const act = data.activities[i];
          if (!isPlainObject(act) || typeof act.id !== 'string' || typeof act.title !== 'string' || !Utils.isValidCalendarDate(act.date)) {
            return { ok: false, error: `Actividad inválida en la posición ${i + 1}.` };
          }
        }
      }
      if (Array.isArray(data.supplements)) {
        for (let i = 0; i < data.supplements.length; i++) {
          const sup = data.supplements[i];
          if (!isPlainObject(sup) || typeof sup.id !== 'string' || typeof sup.name !== 'string') {
            return { ok: false, error: `Suplemento inválido en la posición ${i + 1}.` };
          }
        }
      }
      if (Array.isArray(data.aiMessages)) {
        for (let i = 0; i < data.aiMessages.length; i++) {
          const msg = data.aiMessages[i];
          if (!isPlainObject(msg) || (msg.role !== 'user' && msg.role !== 'assistant') || typeof msg.content !== 'string') {
            return { ok: false, error: `Mensaje de chat inválido en la posición ${i + 1}.` };
          }
        }
      }
      if (data.activeSession !== undefined && data.activeSession !== null) {
        if (!isPlainObject(data.activeSession) || typeof data.activeSession.name !== 'string' || !Array.isArray(data.activeSession.exercises)) {
          return { ok: false, error: 'La sesión activa guardada en el archivo tiene un formato inválido.' };
        }
      }

      const normalized = normalizeState(data);
      const summary = {
        exportedAt: typeof parsed.exportedAt === 'string' ? parsed.exportedAt : null,
        profileName: normalized.profile.name || 'Sin nombre',
        hasDemoData: Boolean(normalized.meta.hasDemoData),
        counts: {
          routines: normalized.routines.length,
          workoutLogs: normalized.workoutLogs.length,
          mealLogs: normalized.mealLogs.length,
          habits: normalized.habits.length,
          weightLogs: normalized.weightLogs.length,
          measurements: normalized.measurements.length,
          activities: normalized.activities.length,
          supplements: normalized.supplements.length,
          waterDays: Object.keys(normalized.waterLogs).length
        }
      };

      return { ok: true, value: normalized, summary };
    }
  };

  /* ------------------------------------------------------------------------
   * 3. PERFIL VACÍO (SIN OBJETIVOS FIJOS) Y DATOS DEMO OPTATIVOS
   * --------------------------------------------------------------------- */
  function createDefaultProfile() {
    return {
      name: '',
      isDemoProfile: false,
      goalSummary: '',
      heightCm: null,
      currentWeight: null,
      targetWeight: null,
      startWeight: null,
      dailyCaloriesTarget: null,
      proteinTarget: null,
      carbsTarget: null,
      fatTarget: null,
      waterTargetMl: null,
      creatineTargetG: null,
      restDaysOfWeek: [], // Sin días obligatorios: el usuario elige los suyos
      extraRestDates: [],
      defaultRestTimerSec: 90,
      aiEndpoint: '' // Solo proxy backend seguro (nunca clave OpenAI en el navegador)
    };
  }

  function createWelcomeMessage() {
    return {
      id: Utils.uid('msg'),
      role: 'assistant',
      type: 'text',
      isRealAI: false,
      sourceLabel: 'Mensaje del sistema local (no es OpenAI)',
      timestamp: new Date().toISOString(),
      content:
        'Soy Be Better AI. Mi enfoque es directo, cercano, exigente y analítico sobre tu entrenamiento, nutrición, hábitos y progreso.\n\n' +
        'Transparencia (v1): NO hay ninguna conexión activa con OpenAI ni con un modelo de IA real. ' +
        'Las respuestas de prueba que veas en modo local están generadas en tu dispositivo para mostrar el flujo de chat y nunca son recomendaciones reales de un modelo.\n\n' +
        'Regla permanente: aunque conectes un backend seguro en el futuro, jamás modificaré tus rutinas, objetivos ni registros sin tu aprobación expresa.'
    };
  }

  function buildDemoPayload() {
    const today = Utils.toLocalDateKey(new Date());

    const profile = {
      ...createDefaultProfile(),
      name: 'Carlos (Demo)',
      isDemoProfile: true,
      goalSummary: 'Ejemplo ilustrativo de fuerza, constancia y control nutricional (editable o eliminable).',
      currentWeight: 76.4,
      targetWeight: 74.0,
      startWeight: 78.2,
      dailyCaloriesTarget: 2350,
      proteinTarget: 165,
      carbsTarget: 240,
      fatTarget: 72,
      waterTargetMl: 2800,
      creatineTargetG: 5,
      restDaysOfWeek: [0, 3], // Solo ejemplo en modo Demo — el usuario puede cambiarlos
      extraRestDates: [],
      defaultRestTimerSec: 90,
      aiEndpoint: ''
    };

    const routines = [
      {
        id: 'rt_demo_upper_a',
        name: 'Fuerza Tren Superior',
        type: 'strength',
        scheduledDays: [1, 4],
        estimatedDurationMin: 55,
        notes: 'Ejemplo editable: enfoque en básicos pesados y control excéntrico.',
        isDemo: true,
        exercises: [
          { id: 'ex_demo_bp', name: 'Press banca con barra', muscleGroup: 'Pecho', targetSets: 4, targetReps: '6-8', targetWeightKg: 77.5, restSec: 120, notes: 'Pausa de 1 segundo abajo' },
          { id: 'ex_demo_row', name: 'Remo con barra', muscleGroup: 'Espalda', targetSets: 4, targetReps: '8-10', targetWeightKg: 70, restSec: 90, notes: 'Espalda neutra' },
          { id: 'ex_demo_ohp', name: 'Press militar mancuernas', muscleGroup: 'Hombro', targetSets: 3, targetReps: '8-10', targetWeightKg: 24, restSec: 90, notes: 'Peso por mancuerna' },
          { id: 'ex_demo_pull', name: 'Dominadas lastradas', muscleGroup: 'Espalda', targetSets: 3, targetReps: '6-8', targetWeightKg: 10, restSec: 120, notes: 'Rango completo' },
          { id: 'ex_demo_lat', name: 'Elevaciones laterales', muscleGroup: 'Hombro', targetSets: 3, targetReps: '12-15', targetWeightKg: 10, restSec: 60, notes: '' }
        ]
      },
      {
        id: 'rt_demo_lower_b',
        name: 'Fuerza Tren Inferior',
        type: 'strength',
        scheduledDays: [2, 5],
        estimatedDurationMin: 60,
        notes: 'Ejemplo editable: técnica en sentadilla y bisagra de cadera.',
        isDemo: true,
        exercises: [
          { id: 'ex_demo_sq', name: 'Sentadilla trasera', muscleGroup: 'Pierna', targetSets: 4, targetReps: '6-8', targetWeightKg: 95, restSec: 150, notes: 'Profundidad completa' },
          { id: 'ex_demo_rdl', name: 'Peso muerto rumano', muscleGroup: 'Isquios', targetSets: 4, targetReps: '8-10', targetWeightKg: 85, restSec: 120, notes: 'Tensión constante' },
          { id: 'ex_demo_lp', name: 'Prensa inclinada', muscleGroup: 'Pierna', targetSets: 3, targetReps: '10-12', targetWeightKg: 150, restSec: 90, notes: '' },
          { id: 'ex_demo_cal', name: 'Gemelo de pie', muscleGroup: 'Gemelo', targetSets: 4, targetReps: '12-15', targetWeightKg: 60, restSec: 60, notes: 'Pausa arriba y abajo' }
        ]
      },
      {
        id: 'rt_demo_cardio_c',
        name: 'Cardio Zona 2 & Core',
        type: 'cardio',
        scheduledDays: [6],
        estimatedDurationMin: 40,
        notes: 'Ejemplo editable: ritmo conversacional constante + estabilidad abdominal.',
        isDemo: true,
        exercises: [
          { id: 'ex_demo_plank', name: 'Plancha frontal', muscleGroup: 'Core', targetSets: 3, targetReps: '45-60 s', targetWeightKg: 0, restSec: 45, notes: 'Activación de glúteo' },
          { id: 'ex_demo_dead', name: 'Dead bug controlado', muscleGroup: 'Core', targetSets: 3, targetReps: '10/lado', targetWeightKg: 0, restSec: 45, notes: 'Zona lumbar pegada' }
        ]
      }
    ];

    const workoutLogs = [
      {
        id: 'wl_demo_1',
        routineId: 'rt_demo_upper_a',
        name: 'Fuerza Tren Superior',
        type: 'strength',
        date: Utils.addDays(today, -24),
        completedAt: `${Utils.addDays(today, -24)}T18:45:00`,
        durationMin: 56,
        status: 'completed',
        notes: 'Ejemplo de sesión inicial.',
        cardio: null,
        isDemo: true,
        exercises: [
          { name: 'Press banca con barra', muscleGroup: 'Pecho', completed: true, sets: [{ reps: 8, weightKg: 70, completed: true }, { reps: 8, weightKg: 70, completed: true }, { reps: 7, weightKg: 70, completed: true }, { reps: 6, weightKg: 70, completed: true }] },
          { name: 'Remo con barra', muscleGroup: 'Espalda', completed: true, sets: [{ reps: 10, weightKg: 62.5, completed: true }, { reps: 9, weightKg: 62.5, completed: true }, { reps: 8, weightKg: 62.5, completed: true }] }
        ],
        totalVolumeKg: 3717.5
      },
      {
        id: 'wl_demo_2',
        routineId: 'rt_demo_lower_b',
        name: 'Fuerza Tren Inferior',
        type: 'strength',
        date: Utils.addDays(today, -21),
        completedAt: `${Utils.addDays(today, -21)}T19:10:00`,
        durationMin: 58,
        status: 'completed',
        notes: '',
        cardio: null,
        isDemo: true,
        exercises: [
          { name: 'Sentadilla trasera', muscleGroup: 'Pierna', completed: true, sets: [{ reps: 8, weightKg: 85, completed: true }, { reps: 8, weightKg: 85, completed: true }, { reps: 7, weightKg: 85, completed: true }, { reps: 6, weightKg: 85, completed: true }] },
          { name: 'Peso muerto rumano', muscleGroup: 'Isquios', completed: true, sets: [{ reps: 10, weightKg: 75, completed: true }, { reps: 10, weightKg: 75, completed: true }, { reps: 9, weightKg: 75, completed: true }] }
        ],
        totalVolumeKg: 4640
      },
      {
        id: 'wl_demo_3',
        routineId: 'rt_demo_cardio_c',
        name: 'Cardio Zona 2 & Core',
        type: 'cardio',
        date: Utils.addDays(today, -18),
        completedAt: `${Utils.addDays(today, -18)}T10:30:00`,
        durationMin: 38,
        status: 'completed',
        notes: 'Carrera suave al aire libre (Demo).',
        cardio: { modality: 'Carrera', distanceKm: 6.2, durationMin: 38, avgPace: '6:07 /km', caloriesEst: 430 },
        isDemo: true,
        exercises: [],
        totalVolumeKg: 0
      },
      {
        id: 'wl_demo_4',
        routineId: 'rt_demo_upper_a',
        name: 'Fuerza Tren Superior',
        type: 'strength',
        date: Utils.addDays(today, -14),
        completedAt: `${Utils.addDays(today, -14)}T18:50:00`,
        durationMin: 54,
        status: 'completed',
        notes: 'Progresión en press banca (Demo).',
        cardio: null,
        isDemo: true,
        exercises: [
          { name: 'Press banca con barra', muscleGroup: 'Pecho', completed: true, sets: [{ reps: 8, weightKg: 72.5, completed: true }, { reps: 8, weightKg: 72.5, completed: true }, { reps: 7, weightKg: 72.5, completed: true }, { reps: 7, weightKg: 72.5, completed: true }] },
          { name: 'Remo con barra', muscleGroup: 'Espalda', completed: true, sets: [{ reps: 10, weightKg: 65, completed: true }, { reps: 10, weightKg: 65, completed: true }, { reps: 9, weightKg: 65, completed: true }] }
        ],
        totalVolumeKg: 4060
      },
      {
        id: 'wl_demo_5',
        routineId: 'rt_demo_lower_b',
        name: 'Fuerza Tren Inferior',
        type: 'strength',
        date: Utils.addDays(today, -11),
        completedAt: `${Utils.addDays(today, -11)}T19:05:00`,
        durationMin: 61,
        status: 'completed',
        notes: '',
        cardio: null,
        isDemo: true,
        exercises: [
          { name: 'Sentadilla trasera', muscleGroup: 'Pierna', completed: true, sets: [{ reps: 8, weightKg: 90, completed: true }, { reps: 7, weightKg: 90, completed: true }, { reps: 7, weightKg: 90, completed: true }, { reps: 6, weightKg: 90, completed: true }] },
          { name: 'Peso muerto rumano', muscleGroup: 'Isquios', completed: true, sets: [{ reps: 10, weightKg: 80, completed: true }, { reps: 9, weightKg: 80, completed: true }, { reps: 9, weightKg: 80, completed: true }] }
        ],
        totalVolumeKg: 4760
      },
      {
        id: 'wl_demo_6',
        routineId: 'rt_demo_cardio_c',
        name: 'Cardio Zona 2 & Core',
        type: 'cardio',
        date: Utils.addDays(today, -8),
        completedAt: `${Utils.addDays(today, -8)}T11:00:00`,
        durationMin: 42,
        status: 'completed',
        notes: 'Ejemplo de carrera progresiva.',
        cardio: { modality: 'Carrera', distanceKm: 7.0, durationMin: 42, avgPace: '6:00 /km', caloriesEst: 485 },
        isDemo: true,
        exercises: [],
        totalVolumeKg: 0
      },
      {
        id: 'wl_demo_7',
        routineId: 'rt_demo_upper_a',
        name: 'Fuerza Tren Superior',
        type: 'strength',
        date: Utils.addDays(today, -5),
        completedAt: `${Utils.addDays(today, -5)}T18:40:00`,
        durationMin: 57,
        status: 'completed',
        notes: 'Sesión ejemplo con 75 kg.',
        cardio: null,
        isDemo: true,
        exercises: [
          { name: 'Press banca con barra', muscleGroup: 'Pecho', completed: true, sets: [{ reps: 8, weightKg: 75, completed: true }, { reps: 8, weightKg: 75, completed: true }, { reps: 7, weightKg: 75, completed: true }, { reps: 6, weightKg: 75, completed: true }] },
          { name: 'Remo con barra', muscleGroup: 'Espalda', completed: true, sets: [{ reps: 10, weightKg: 67.5, completed: true }, { reps: 9, weightKg: 67.5, completed: true }, { reps: 9, weightKg: 67.5, completed: true }] }
        ],
        totalVolumeKg: 4065
      },
      {
        id: 'wl_demo_8',
        routineId: 'rt_demo_lower_b',
        name: 'Fuerza Tren Inferior',
        type: 'strength',
        date: Utils.addDays(today, -2),
        completedAt: `${Utils.addDays(today, -2)}T19:00:00`,
        durationMin: 59,
        status: 'completed',
        notes: 'Sentadilla sólida a 95 kg (Demo).',
        cardio: null,
        isDemo: true,
        exercises: [
          { name: 'Sentadilla trasera', muscleGroup: 'Pierna', completed: true, sets: [{ reps: 8, weightKg: 95, completed: true }, { reps: 7, weightKg: 95, completed: true }, { reps: 6, weightKg: 95, completed: true }, { reps: 6, weightKg: 95, completed: true }] },
          { name: 'Peso muerto rumano', muscleGroup: 'Isquios', completed: true, sets: [{ reps: 10, weightKg: 82.5, completed: true }, { reps: 9, weightKg: 82.5, completed: true }, { reps: 8, weightKg: 82.5, completed: true }] }
        ],
        totalVolumeKg: 4792.5
      },
      {
        id: 'wl_demo_9',
        routineId: 'rt_demo_cardio_c',
        name: 'Cinta inclinada recuperación',
        type: 'cardio',
        date: Utils.addDays(today, -1),
        completedAt: `${Utils.addDays(today, -1)}T17:30:00`,
        durationMin: 30,
        status: 'completed',
        notes: 'Inclinación 8% a paso vivo (Demo).',
        cardio: { modality: 'Cinta', distanceKm: 3.1, durationMin: 30, avgPace: '9:40 /km', caloriesEst: 260 },
        isDemo: true,
        exercises: [],
        totalVolumeKg: 0
      }
    ];

    const mealLogs = [
      { id: 'ml_demo_1', date: today, mealType: 'breakfast', name: 'Tostadas integrales con 3 huevos y aguacate', calories: 540, protein: 28, carbs: 42, fat: 26, isEstimate: true, notes: 'Café solo sin azúcar', time: '08:15', isDemo: true },
      { id: 'ml_demo_2', date: today, mealType: 'lunch', name: 'Pollo a la plancha, arroz basmati y brócoli', calories: 690, protein: 52, carbs: 76, fat: 16, isEstimate: true, notes: 'Ración aprox. 180 g pechuga', time: '14:10', isDemo: true },
      { id: 'ml_demo_3', date: today, mealType: 'snack', name: 'Yogur griego alto en proteína con arándanos', calories: 250, protein: 24, carbs: 26, fat: 5, isEstimate: false, notes: 'Etiqueta revisada', time: '17:30', isDemo: true },
      { id: 'ml_demo_4', date: Utils.addDays(today, -1), mealType: 'breakfast', name: 'Avena con proteína whey y plátano', calories: 480, protein: 34, carbs: 64, fat: 9, isEstimate: false, notes: '', time: '08:00', isDemo: true },
      { id: 'ml_demo_5', date: Utils.addDays(today, -1), mealType: 'lunch', name: 'Salmón al horno con patata asada y ensalada', calories: 740, protein: 46, carbs: 58, fat: 32, isEstimate: true, notes: '', time: '14:20', isDemo: true },
      { id: 'ml_demo_6', date: Utils.addDays(today, -1), mealType: 'snack', name: 'Puñado de almendras y manzana', calories: 280, protein: 7, carbs: 29, fat: 16, isEstimate: true, notes: '', time: '17:45', isDemo: true },
      { id: 'ml_demo_7', date: Utils.addDays(today, -1), mealType: 'dinner', name: 'Tortilla francesa con atún y pan integral', calories: 520, protein: 42, carbs: 36, fat: 22, isEstimate: true, notes: '', time: '21:15', isDemo: true },
      { id: 'ml_demo_8', date: Utils.addDays(today, -2), mealType: 'breakfast', name: 'Pan integral con pavo y queso fresco', calories: 430, protein: 30, carbs: 45, fat: 13, isEstimate: true, notes: '', time: '08:10', isDemo: true },
      { id: 'ml_demo_9', date: Utils.addDays(today, -2), mealType: 'lunch', name: 'Ternera magra con pasta integral y tomate', calories: 780, protein: 48, carbs: 88, fat: 22, isEstimate: true, notes: '', time: '14:30', isDemo: true },
      { id: 'ml_demo_10', date: Utils.addDays(today, -2), mealType: 'dinner', name: 'Merluza con verduras salteadas', calories: 460, protein: 40, carbs: 28, fat: 18, isEstimate: true, notes: '', time: '21:00', isDemo: true }
    ];

    const demoWaterAmounts = {
      [today]: 1900,
      [Utils.addDays(today, -1)]: 2800,
      [Utils.addDays(today, -2)]: 2500,
      [Utils.addDays(today, -3)]: 3000,
      [Utils.addDays(today, -4)]: 2250,
      [Utils.addDays(today, -5)]: 2900,
      [Utils.addDays(today, -6)]: 2600
    };

    const supplements = [
      { id: 'sup_demo_creatine', name: 'Creatina monohidrato', dose: '5 g', timeHint: 'Con una comida principal (ejemplo)', isCore: true, isDemo: true },
      { id: 'sup_demo_vitd', name: 'Vitamina D3', dose: '2000 UI', timeHint: 'Con el desayuno (ejemplo)', isCore: false, isDemo: true },
      { id: 'sup_demo_mag', name: 'Magnesio bisglicinato', dose: '300 mg', timeHint: 'Antes de dormir (ejemplo)', isCore: false, isDemo: true }
    ];

    const demoSupplementEntries = {
      [today]: ['sup_demo_creatine', 'sup_demo_vitd'],
      [Utils.addDays(today, -1)]: ['sup_demo_creatine', 'sup_demo_vitd', 'sup_demo_mag'],
      [Utils.addDays(today, -2)]: ['sup_demo_creatine', 'sup_demo_vitd'],
      [Utils.addDays(today, -3)]: ['sup_demo_creatine', 'sup_demo_mag']
    };

    const habits = [
      { id: 'hb_demo_breakfast', name: 'Desayunar', category: 'Nutrición', isTrainingHabit: false, active: true, order: 1, isDemo: true },
      { id: 'hb_demo_creatine', name: 'Tomar creatina', category: 'Suplementación', isTrainingHabit: false, active: true, order: 2, isDemo: true },
      { id: 'hb_demo_water', name: 'Beber suficiente agua', category: 'Hidratación', isTrainingHabit: false, active: true, order: 3, isDemo: true },
      { id: 'hb_demo_snack', name: 'Realizar la merienda', category: 'Nutrición', isTrainingHabit: false, active: true, order: 4, isDemo: true },
      { id: 'hb_demo_train', name: 'Entrenar', category: 'Entrenamiento', isTrainingHabit: true, active: true, order: 5, isDemo: true },
      { id: 'hb_demo_study', name: 'Estudiar', category: 'Desarrollo', isTrainingHabit: false, active: true, order: 6, isDemo: true },
      { id: 'hb_demo_sleep', name: 'Cumplir el horario de sueño', category: 'Recuperación', isTrainingHabit: false, active: true, order: 7, isDemo: true }
    ];

    const habitLogs = {};
    for (let i = 13; i >= 0; i--) {
      const key = Utils.addDays(today, -i);
      const isRest = profile.restDaysOfWeek.includes(Utils.getDayOfWeek(key));
      if (i === 0) {
        habitLogs[key] = {
          hb_demo_breakfast: true,
          hb_demo_creatine: true,
          hb_demo_water: false,
          hb_demo_snack: true,
          hb_demo_train: false,
          hb_demo_study: false,
          hb_demo_sleep: false
        };
      } else {
        habitLogs[key] = {
          hb_demo_breakfast: i !== 6,
          hb_demo_creatine: true,
          hb_demo_water: i !== 4 && i !== 9,
          hb_demo_snack: i !== 3 && i !== 10,
          hb_demo_train: isRest ? false : i !== 7,
          hb_demo_study: i !== 5 && i !== 11,
          hb_demo_sleep: i !== 2 && i !== 8
        };
      }
    }

    const weightPattern = [
      [29, 78.2], [26, 78.0], [23, 77.7], [20, 77.8], [17, 77.4],
      [14, 77.2], [11, 77.0], [8, 76.9], [5, 76.7], [2, 76.5], [0, 76.4]
    ];
    const weightLogs = weightPattern.map(([daysAgo, kg], idx) => ({
      id: `wt_demo_${idx + 1}`,
      date: Utils.addDays(today, -daysAgo),
      weightKg: kg,
      notes: idx === 0 ? 'Peso inicial de referencia (Demo)' : '',
      isDemo: true
    }));

    const activities = [
      { id: 'act_demo_1', title: 'Sesión Fuerza Tren Superior', date: today, time: '18:30', category: 'Entrenamiento', completed: false, isDemo: true },
      { id: 'act_demo_2', title: 'Preparar comidas de mañana', date: today, time: '21:30', category: 'Nutrición', completed: false, isDemo: true },
      { id: 'act_demo_3', title: 'Revisión semanal de peso y cargas', date: Utils.addDays(today, 2), time: '08:00', category: 'Progreso', completed: false, isDemo: true },
      { id: 'act_demo_4', title: 'Cardio Zona 2 al aire libre', date: Utils.addDays(today, 4), time: '10:30', category: 'Cardio', completed: false, isDemo: true }
    ];

    return {
      profile,
      routines,
      workoutLogs,
      mealLogs,
      demoWaterAmounts,
      supplements,
      demoSupplementEntries,
      habits,
      habitLogs,
      weightLogs,
      activities
    };
  }

  const DemoData = {
    createEmptyState() {
      const now = new Date().toISOString();
      return {
        schemaVersion: SCHEMA_VERSION,
        meta: {
          onboardingCompleted: false,
          hasDemoData: false,
          demoBannerDismissed: true,
          demoWaterAmounts: {},
          demoSupplementEntries: {},
          createdAt: now,
          updatedAt: now,
          lastSyncAt: null
        },
        profile: createDefaultProfile(),
        routines: [],
        activeSession: null,
        workoutLogs: [],
        mealLogs: [],
        waterLogs: {},
        supplements: [],
        supplementLogs: {},
        habits: [],
        habitLogs: {},
        weightLogs: [],
        measurements: [],
        activities: [],
        aiMessages: [createWelcomeMessage()]
      };
    },

    createPersonalState() {
      const now = new Date().toISOString();
      const profile = {
        ...createDefaultProfile(),
        name: 'Samuel',
        goalSummary: 'Ganar masa muscular de forma progresiva y mantener constancia.',
        heightCm: 189,
        currentWeight: 67.3,
        targetWeight: 77,
        restDaysOfWeek: [0, 2, 4, 6], // Martes, jueves, sábado y domingo
        defaultRestTimerSec: 90,
        creatineTargetG: 5
      };
      const routines = [
        {
          id: 'rt_personal_a', name: 'Rutina A · Cuerpo completo', type: 'strength',
          scheduledDays: [1, 3, 5], estimatedDurationMin: 55,
          notes: 'Sesión de cuerpo completo. Alternancia semanal: semana 1 A/B/A; semana 2 B/A/B. Repetir el ciclo. Mantener 1–3 repeticiones en reserva y priorizar técnica.',
          isDemo: false,
          exercises: [
            { id: 'ex_p_a_1', name: 'Sentadilla goblet con mancuerna', muscleGroup: 'Piernas', targetSets: 3, targetReps: '8-12', targetWeightKg: 0, restSec: 120, notes: '' },
            { id: 'ex_p_a_2', name: 'Press banca con mancuernas', muscleGroup: 'Pecho', targetSets: 3, targetReps: '8-12', targetWeightKg: 0, restSec: 120, notes: 'Banco plano.' },
            { id: 'ex_p_a_3', name: 'Remo con mancuerna a una mano', muscleGroup: 'Espalda', targetSets: 3, targetReps: '8-12 por lado', targetWeightKg: 0, restSec: 90, notes: '' },
            { id: 'ex_p_a_4', name: 'Peso muerto rumano con mancuernas', muscleGroup: 'Isquios y glúteos', targetSets: 3, targetReps: '8-12', targetWeightKg: 0, restSec: 120, notes: '' },
            { id: 'ex_p_a_5', name: 'Elevaciones laterales', muscleGroup: 'Hombros', targetSets: 2, targetReps: '12-20', targetWeightKg: 0, restSec: 60, notes: '' },
            { id: 'ex_p_a_6', name: 'Curl de bíceps con mancuernas', muscleGroup: 'Bíceps', targetSets: 2, targetReps: '10-15', targetWeightKg: 0, restSec: 60, notes: '' },
            { id: 'ex_p_a_7', name: 'Plancha', muscleGroup: 'Core', targetSets: 3, targetReps: '30-45 s', targetWeightKg: 0, restSec: 60, notes: '' }
          ]
        },
        {
          id: 'rt_personal_b', name: 'Rutina B · Cuerpo completo', type: 'strength',
          scheduledDays: [1, 3, 5], estimatedDurationMin: 55,
          notes: 'Sesión de cuerpo completo. Alternancia semanal: semana 1 A/B/A; semana 2 B/A/B. Repetir el ciclo. Mantener 1–3 repeticiones en reserva y priorizar técnica.',
          isDemo: false,
          exercises: [
            { id: 'ex_p_b_1', name: 'Sentadilla búlgara con mancuernas', muscleGroup: 'Piernas', targetSets: 3, targetReps: '8-12 por pierna', targetWeightKg: 0, restSec: 120, notes: '' },
            { id: 'ex_p_b_2', name: 'Press inclinado con mancuernas', muscleGroup: 'Pecho', targetSets: 3, targetReps: '8-12', targetWeightKg: 0, restSec: 120, notes: 'Si no es posible inclinar el banco, usar press plano.' },
            { id: 'ex_p_b_3', name: 'Remo con mancuerna a una mano', muscleGroup: 'Espalda', targetSets: 3, targetReps: '8-12 por lado', targetWeightKg: 0, restSec: 90, notes: '' },
            { id: 'ex_p_b_4', name: 'Hip thrust con barra o mancuerna', muscleGroup: 'Glúteos', targetSets: 3, targetReps: '10-15', targetWeightKg: 0, restSec: 90, notes: '' },
            { id: 'ex_p_b_5', name: 'Press militar con mancuernas', muscleGroup: 'Hombros', targetSets: 2, targetReps: '8-12', targetWeightKg: 0, restSec: 90, notes: '' },
            { id: 'ex_p_b_6', name: 'Curl martillo con mancuernas', muscleGroup: 'Bíceps y antebrazo', targetSets: 2, targetReps: '10-15', targetWeightKg: 0, restSec: 60, notes: '' },
            { id: 'ex_p_b_7', name: 'Extensión de tríceps con mancuerna', muscleGroup: 'Tríceps', targetSets: 2, targetReps: '10-15', targetWeightKg: 0, restSec: 60, notes: '' }
          ]
        }
      ];
      return {
        schemaVersion: SCHEMA_VERSION,
        meta: { onboardingCompleted: true, hasDemoData: false, demoBannerDismissed: true, demoWaterAmounts: {}, demoSupplementEntries: {}, createdAt: now, updatedAt: now, lastSyncAt: null, personalSetupVersion: 2 },
        profile, routines, activeSession: null, workoutLogs: [], mealLogs: [], waterLogs: {},
        supplements: [{ id: 'sup_creatine_personal', name: 'Creatina monohidrato', dose: '5 g', timeHint: 'A diario, con una comida o el batido', isCore: true, isDemo: false }],
        supplementLogs: {},
        habits: [
          { id: 'habit_personal_training', name: 'Entrenamiento o actividad planificada', description: 'Completar la sesión prevista o respetar el descanso.', frequency: 'daily', isDemo: false },
          { id: 'habit_personal_water', name: 'Cumplir objetivo de agua', description: 'Registrar el agua consumida durante el día.', frequency: 'daily', isDemo: false },
          { id: 'habit_personal_nutrition', name: 'Seguir la planificación de comidas', description: 'Mantener las comidas y cantidades acordadas.', frequency: 'daily', isDemo: false },
          { id: 'habit_personal_creatine', name: 'Tomar creatina', description: 'Registrar la toma diaria de creatina.', frequency: 'daily', isDemo: false }
        ],
        habitLogs: {}, weightLogs: [], measurements: [], activities: [], aiMessages: [createWelcomeMessage()]
      };
    },

    createSeedState() {
      const now = new Date().toISOString();
      const seed = buildDemoPayload();
      return {
        schemaVersion: SCHEMA_VERSION,
        meta: {
          onboardingCompleted: true,
          hasDemoData: true,
          demoBannerDismissed: false,
          demoWaterAmounts: Utils.deepClone(seed.demoWaterAmounts),
          demoSupplementEntries: Utils.deepClone(seed.demoSupplementEntries),
          createdAt: now,
          updatedAt: now,
          lastSyncAt: null
        },
        profile: seed.profile,
        routines: seed.routines,
        activeSession: null,
        workoutLogs: seed.workoutLogs,
        mealLogs: seed.mealLogs,
        waterLogs: Utils.deepClone(seed.demoWaterAmounts),
        supplements: seed.supplements,
        supplementLogs: Utils.deepClone(seed.demoSupplementEntries),
        habits: seed.habits,
        habitLogs: seed.habitLogs,
        weightLogs: seed.weightLogs,
        activities: seed.activities,
        aiMessages: [createWelcomeMessage()]
      };
    },

    /** Añade datos de demostración claramente etiquetados sin sobrescribir registros reales existentes. */
    mergeDemoData(existingState) {
      const next = Utils.deepClone(existingState);
      const seed = buildDemoPayload();

      const mergeById = (targetArr, sourceArr) => {
        const seen = new Set(targetArr.map((item) => item.id));
        sourceArr.forEach((item) => {
          if (!seen.has(item.id)) targetArr.push(item);
        });
      };

      mergeById(next.routines, seed.routines);
      mergeById(next.workoutLogs, seed.workoutLogs);
      mergeById(next.mealLogs, seed.mealLogs);
      mergeById(next.supplements, seed.supplements);
      mergeById(next.habits, seed.habits);
      mergeById(next.weightLogs, seed.weightLogs);
      mergeById(next.activities, seed.activities);

      // Sumar agua demo sin perder agua real y registrarlo para futura limpieza exacta
      next.meta.demoWaterAmounts = next.meta.demoWaterAmounts || {};
      Object.entries(seed.demoWaterAmounts).forEach(([dateKey, ml]) => {
        if (!next.meta.demoWaterAmounts[dateKey]) {
          next.waterLogs[dateKey] = (Number(next.waterLogs[dateKey]) || 0) + ml;
          next.meta.demoWaterAmounts[dateKey] = ml;
        }
      });

      // Combinar logs de suplementos demo sin duplicar
      next.meta.demoSupplementEntries = next.meta.demoSupplementEntries || {};
      Object.entries(seed.demoSupplementEntries).forEach(([dateKey, ids]) => {
        const currentList = Array.isArray(next.supplementLogs[dateKey]) ? next.supplementLogs[dateKey] : [];
        const addedDemo = [];
        ids.forEach((id) => {
          if (!currentList.includes(id)) {
            currentList.push(id);
            addedDemo.push(id);
          }
        });
        if (currentList.length) next.supplementLogs[dateKey] = currentList;
        if (addedDemo.length) {
          const prevDemo = Array.isArray(next.meta.demoSupplementEntries[dateKey]) ? next.meta.demoSupplementEntries[dateKey] : [];
          next.meta.demoSupplementEntries[dateKey] = Array.from(new Set([...prevDemo, ...addedDemo]));
        }
      });

      // Combinar logs de hábitos demo solo en claves demo
      Object.entries(seed.habitLogs).forEach(([dateKey, map]) => {
        next.habitLogs[dateKey] = { ...(next.habitLogs[dateKey] || {}), ...map };
      });

      // Solo completar el perfil si el usuario aún no configuró ninguno propio
      const userHasOwnProfile = Boolean(next.profile.name && !next.profile.isDemoProfile);
      if (!userHasOwnProfile) {
        next.profile = { ...next.profile, ...seed.profile };
      }

      next.meta.onboardingCompleted = true;
      next.meta.hasDemoData = true;
      next.meta.demoBannerDismissed = false;
      next.meta.updatedAt = new Date().toISOString();
      return next;
    },

    /** Elimina exclusivamente registros marcados como Demo, preservando todo lo creado por el usuario. */
    stripDemoData(state) {
      const clean = Utils.deepClone(state);
      const removedSupIds = new Set(clean.supplements.filter((s) => s.isDemo).map((s) => s.id));
      const removedHabitIds = new Set(clean.habits.filter((h) => h.isDemo).map((h) => h.id));

      clean.routines = clean.routines.filter((r) => !r.isDemo);
      clean.workoutLogs = clean.workoutLogs.filter((w) => !w.isDemo);
      clean.mealLogs = clean.mealLogs.filter((m) => !m.isDemo);
      clean.supplements = clean.supplements.filter((s) => !s.isDemo);
      clean.habits = clean.habits.filter((h) => !h.isDemo);
      clean.weightLogs = clean.weightLogs.filter((w) => !w.isDemo);
      clean.measurements = (Array.isArray(clean.measurements) ? clean.measurements : []).filter((m) => !m.isDemo);
      clean.activities = clean.activities.filter((a) => !a.isDemo);

      // Limpiar únicamente los ml de agua añadidos por el modo Demo
      const demoWater = clean.meta.demoWaterAmounts || {};
      Object.entries(demoWater).forEach(([dateKey, demoMl]) => {
        const remaining = (Number(clean.waterLogs[dateKey]) || 0) - (Number(demoMl) || 0);
        if (remaining > 0) {
          clean.waterLogs[dateKey] = remaining;
        } else {
          delete clean.waterLogs[dateKey];
        }
      });
      clean.meta.demoWaterAmounts = {};

      // Limpiar únicamente registros de suplementos demo
      const demoSups = clean.meta.demoSupplementEntries || {};
      Object.keys(clean.supplementLogs).forEach((dateKey) => {
        const toDrop = new Set([...removedSupIds, ...(demoSups[dateKey] || [])]);
        const kept = (clean.supplementLogs[dateKey] || []).filter((id) => !toDrop.has(id));
        if (kept.length > 0) {
          clean.supplementLogs[dateKey] = kept;
        } else {
          delete clean.supplementLogs[dateKey];
        }
      });
      clean.meta.demoSupplementEntries = {};

      // Limpiar logs de hábitos demo preservando los reales
      Object.keys(clean.habitLogs).forEach((dateKey) => {
        const filtered = {};
        Object.entries(clean.habitLogs[dateKey] || {}).forEach(([hid, val]) => {
          if (!removedHabitIds.has(hid)) filtered[hid] = val;
        });
        if (Object.keys(filtered).length > 0) {
          clean.habitLogs[dateKey] = filtered;
        } else {
          delete clean.habitLogs[dateKey];
        }
      });

      // Si la sesión activa venía de una rutina demo, desvincularla sin perder trabajo
      if (clean.activeSession && clean.activeSession.isDemoRoutine) {
        clean.activeSession.routineId = null;
        clean.activeSession.isDemoRoutine = false;
      }

      // Si el perfil era únicamente el de demostración (sin editar por el usuario), limpiarlo
      if (clean.profile && clean.profile.isDemoProfile) {
        clean.profile = {
          ...createDefaultProfile(),
          aiEndpoint: clean.profile.aiEndpoint || ''
        };
      }

      // Recalcular peso actual/inicial exclusivamente desde registros reales
      const sortedWeights = [...clean.weightLogs].sort((a, b) => a.date.localeCompare(b.date));
      clean.profile.currentWeight = sortedWeights.length ? sortedWeights[sortedWeights.length - 1].weightKg : null;
      clean.profile.startWeight = sortedWeights.length ? sortedWeights[0].weightKg : null;

      clean.meta.hasDemoData = false;
      clean.meta.demoBannerDismissed = true;
      clean.meta.updatedAt = new Date().toISOString();
      return clean;
    },

    clearDemoData(state) {
      return this.stripDemoData(state);
    }
  };

  /* ------------------------------------------------------------------------
   * 4. PERSISTENCIA LOCALSTORAGE + EXPORT/IMPORT JSON NO DESTRUCTIVO
   * --------------------------------------------------------------------- */
  function normalizeState(raw) {
    const empty = DemoData.createEmptyState();
    if (!isPlainObject(raw)) return empty;

    const mergedProfile = { ...createDefaultProfile(), ...(isPlainObject(raw.profile) ? raw.profile : {}) };
    mergedProfile.restDaysOfWeek = Array.isArray(mergedProfile.restDaysOfWeek)
      ? Array.from(new Set(mergedProfile.restDaysOfWeek.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))).sort()
      : [];
    mergedProfile.extraRestDates = Array.isArray(mergedProfile.extraRestDates)
      ? Array.from(new Set(mergedProfile.extraRestDates.filter((d) => Utils.isValidCalendarDate(d)))).sort()
      : [];

    const hasAnyUserData =
      (Array.isArray(raw.routines) && raw.routines.length > 0) ||
      (Array.isArray(raw.workoutLogs) && raw.workoutLogs.length > 0) ||
      (Array.isArray(raw.mealLogs) && raw.mealLogs.length > 0) ||
      (Array.isArray(raw.habits) && raw.habits.length > 0) ||
      (Array.isArray(raw.weightLogs) && raw.weightLogs.length > 0) ||
      (Array.isArray(raw.measurements) && raw.measurements.length > 0) ||
      Boolean(mergedProfile.name);

    const rawMeta = isPlainObject(raw.meta) ? raw.meta : {};
    const onboardingCompleted =
      typeof rawMeta.onboardingCompleted === 'boolean' ? rawMeta.onboardingCompleted : hasAnyUserData;

    return {
      schemaVersion: SCHEMA_VERSION,
      meta: {
        ...empty.meta,
        ...rawMeta,
        onboardingCompleted,
        demoWaterAmounts: isPlainObject(rawMeta.demoWaterAmounts) ? rawMeta.demoWaterAmounts : {},
        demoSupplementEntries: isPlainObject(rawMeta.demoSupplementEntries) ? rawMeta.demoSupplementEntries : {}
      },
      profile: mergedProfile,
      routines: Array.isArray(raw.routines) ? raw.routines : [],
      activeSession: isPlainObject(raw.activeSession) ? raw.activeSession : null,
      workoutLogs: Array.isArray(raw.workoutLogs) ? raw.workoutLogs : [],
      mealLogs: Array.isArray(raw.mealLogs) ? raw.mealLogs : [],
      waterLogs: isPlainObject(raw.waterLogs) ? raw.waterLogs : {},
      supplements: Array.isArray(raw.supplements) ? raw.supplements : [],
      supplementLogs: isPlainObject(raw.supplementLogs) ? raw.supplementLogs : {},
      habits: Array.isArray(raw.habits) ? raw.habits : [],
      habitLogs: isPlainObject(raw.habitLogs) ? raw.habitLogs : {},
      weightLogs: Array.isArray(raw.weightLogs) ? raw.weightLogs : [],
      measurements: Array.isArray(raw.measurements) ? raw.measurements : [],
      activities: Array.isArray(raw.activities) ? raw.activities : [],
      aiMessages: Array.isArray(raw.aiMessages) && raw.aiMessages.length ? raw.aiMessages : [createWelcomeMessage()]
    };
  }

  const StorageAdapter = {
    key: STORAGE_KEY,

    isAvailable() {
      try {
        const testKey = '__bb_ls_test__';
        localStorage.setItem(testKey, '1');
        localStorage.removeItem(testKey);
        return true;
      } catch (_) {
        return false;
      }
    },

    /** No carga datos de demostración ni Carlos automáticamente en primera apertura. */
    load() {
      if (!this.isAvailable()) {
        return {
          state: DemoData.createEmptyState(),
          persisted: false,
          isFirstRun: true,
          needsOnboarding: true,
          warning: 'LocalStorage no está disponible en este navegador.'
        };
      }
      try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (!raw) {
          const personal = DemoData.createPersonalState();
          this.save(personal);
          return {
            state: personal,
            persisted: true,
            isFirstRun: true,
            needsOnboarding: false,
            isPersonalSetup: true
          };
        }
        const parsed = JSON.parse(raw);
        let state = normalizeState(parsed);

        // Migración conservadora de las rutinas personales antiguas a la plantilla A/B.
        // Solo se ejecuta si detecta intactas las tres plantillas iniciales; no toca registros ni rutinas personalizadas.
        if (state.meta.personalSetupVersion === 1) {
          const legacySpecs = [
            { id: 'rt_personal_monday', name: 'Lunes · Tren superior A', exerciseIds: ['ex_p_mon_1','ex_p_mon_2','ex_p_mon_3','ex_p_mon_4','ex_p_mon_5'] },
            { id: 'rt_personal_wednesday', name: 'Miércoles · Tren inferior y core', exerciseIds: ['ex_p_wed_1','ex_p_wed_2','ex_p_wed_3','ex_p_wed_4','ex_p_wed_5'] },
            { id: 'rt_personal_friday', name: 'Viernes · Tren superior B', exerciseIds: ['ex_p_fri_1','ex_p_fri_2','ex_p_fri_3','ex_p_fri_4','ex_p_fri_5'] }
          ];
          const legacyRoutines = legacySpecs.map((spec) => state.routines.find((routine) => routine.id === spec.id));
          const legacyIsUntouched = legacyRoutines.every((routine, index) =>
            routine &&
            routine.name === legacySpecs[index].name &&
            Array.isArray(routine.exercises) &&
            routine.exercises.length === legacySpecs[index].exerciseIds.length &&
            routine.exercises.every((exercise, exerciseIndex) => exercise.id === legacySpecs[index].exerciseIds[exerciseIndex])
          );
          if (legacyIsUntouched) {
            const personalTemplate = DemoData.createPersonalState();
            const legacyIds = new Set(legacySpecs.map((spec) => spec.id));
            state.routines = state.routines.filter((routine) => !legacyIds.has(routine.id)).concat(personalTemplate.routines);
            state.meta.personalSetupVersion = 2;
            this.save(state);
          }
        }
        const hasUserContent = state.routines.length || state.workoutLogs.length || state.mealLogs.length ||
          state.habits.length || state.weightLogs.length || state.measurements.length ||
          Object.keys(state.waterLogs || {}).length || state.profile.name || state.profile.currentWeight !== null;
        // Migración segura: solo inicializa el perfil personal si el almacenamiento previo está realmente vacío.
        if (!state.meta.personalSetupVersion && !hasUserContent && !state.meta.hasDemoData) {
          state = DemoData.createPersonalState();
          this.save(state);
          return { state, persisted: true, isFirstRun: false, needsOnboarding: false, isPersonalSetup: true };
        }
        return {
          state,
          persisted: true,
          isFirstRun: false,
          needsOnboarding: !state.meta.onboardingCompleted
        };
      } catch (err) {
        console.error('[BE BETTER] Error al leer LocalStorage:', err);
        return {
          state: DemoData.createEmptyState(),
          persisted: false,
          isFirstRun: true,
          needsOnboarding: true,
          warning: 'No se pudo leer el almacenamiento local. Tus datos anteriores no fueron sobrescritos automáticamente.'
        };
      }
    },

    save(state) {
      if (!this.isAvailable()) {
        return { ok: false, error: 'LocalStorage no está disponible en este navegador.' };
      }
      try {
        state.meta.updatedAt = new Date().toISOString();
        localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
        return { ok: true };
      } catch (err) {
        console.error('[BE BETTER] Error al guardar en LocalStorage:', err);
        return { ok: false, error: 'No se pudo guardar (posible límite de almacenamiento alcanzado).' };
      }
    },

    /** Reemplaza los datos actuales solo tras confirmación del usuario, con rollback si falla. */
    replaceWithBackup(nextState, previousState) {
      if (!this.isAvailable()) {
        return { ok: false, error: 'LocalStorage no está disponible en este navegador.' };
      }
      const prevRaw = localStorage.getItem(STORAGE_KEY);
      try {
        const ready = normalizeState(nextState);
        ready.meta.onboardingCompleted = true;
        ready.meta.updatedAt = new Date().toISOString();
        localStorage.setItem(STORAGE_KEY, JSON.stringify(ready));
        return { ok: true, state: ready };
      } catch (err) {
        // Rollback seguro
        try {
          if (prevRaw !== null) localStorage.setItem(STORAGE_KEY, prevRaw);
          else if (previousState) localStorage.setItem(STORAGE_KEY, JSON.stringify(previousState));
        } catch (_) {
          // Nada adicional que hacer si el almacenamiento está completamente bloqueado
        }
        return { ok: false, error: `Error al aplicar la copia importada; se conservaron tus datos actuales (${err.message}).` };
      }
    },

    exportJson(state) {
      const payload = {
        app: 'BE BETTER',
        edition: 'Black & Blue v1',
        schemaVersion: SCHEMA_VERSION,
        exportedAt: new Date().toISOString(),
        data: state
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `be-better-backup-${Utils.toLocalDateKey(new Date())}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    },

    /** Lee y valida un archivo JSON SIN tocar el estado actual ni LocalStorage. */
    importJsonFile(file) {
      return new Promise((resolve) => {
        if (!file) {
          resolve({ ok: false, error: 'No se seleccionó ningún archivo.' });
          return;
        }
        if (file.size > 5 * 1024 * 1024) {
          resolve({ ok: false, error: 'El archivo supera el límite de seguridad de 5 MB.' });
          return;
        }
        const reader = new FileReader();
        reader.onload = () => {
          try {
            const text = String(reader.result || '').trim();
            if (!text) {
              resolve({ ok: false, error: 'El archivo seleccionado está vacío.' });
              return;
            }
            const parsed = JSON.parse(text);
            const validation = Validation.backupSchema(parsed);
            if (!validation.ok) {
              resolve(validation);
              return;
            }
            resolve({ ok: true, state: validation.value, summary: validation.summary });
          } catch (_) {
            resolve({ ok: false, error: 'El archivo seleccionado no contiene JSON válido o está corrupto.' });
          }
        };
        reader.onerror = () => resolve({ ok: false, error: 'No se pudo leer el archivo seleccionado.' });
        reader.readAsText(file);
      });
    }
  };

  /* ------------------------------------------------------------------------
   * 5. ADAPTADOR SUPABASE (ESTRUCTURA PREPARADA — INACTIVA EN V1)
   * --------------------------------------------------------------------- */
  const SupabaseAdapter = {
    config: {
      enabled: false,
      projectUrl: '',
      anonKey: ''
    },

    isConfigured() {
      return Boolean(this.config.enabled && this.config.projectUrl && this.config.anonKey);
    },

    async signInWithEmail(_email, _password) {
      if (!this.isConfigured()) {
        return { ok: false, reason: 'Supabase no está configurado en esta v1 (almacenamiento local activo).' };
      }
      return { ok: false, reason: 'Integración pendiente de despliegue en v2.' };
    },

    async pullState() {
      if (!this.isConfigured()) {
        return { ok: false, reason: 'Supabase no está configurado en esta v1.' };
      }
      return { ok: false, reason: 'Pendiente de conexión en v2.' };
    },

    async pushState(_state) {
      if (!this.isConfigured()) {
        return { ok: false, reason: 'Supabase no está configurado en esta v1.' };
      }
      return { ok: false, reason: 'Pendiente de conexión en v2.' };
    }
  };

  /* ------------------------------------------------------------------------
   * 6. SERVICIO DE IA (TRANSPARENCIA TOTAL: MODO LOCAL NO ES OPENAI)
   * --------------------------------------------------------------------- */
  const AIService = {
    /** Construye el resumen estructurado que se enviará al backend proxy en futuras versiones. */
    buildContextSnapshot(state) {
      const today = Utils.toLocalDateKey(new Date());
      const last7 = [];
      for (let i = 6; i >= 0; i--) last7.push(Utils.addDays(today, -i));

      const mealsToday = state.mealLogs.filter((m) => m.date === today);
      const totalsToday = mealsToday.reduce((acc, m) => ({
        calories: acc.calories + (Number(m.calories) || 0),
        protein: acc.protein + (Number(m.protein) || 0),
        carbs: acc.carbs + (Number(m.carbs) || 0),
        fat: acc.fat + (Number(m.fat) || 0),
        hasEstimates: acc.hasEstimates || Boolean(m.isEstimate)
      }), { calories: 0, protein: 0, carbs: 0, fat: 0, hasEstimates: false });

      const workouts7 = state.workoutLogs.filter((w) => w.date >= last7[0] && w.date <= today);
      const weights = [...state.weightLogs].sort((a, b) => a.date.localeCompare(b.date));
      const latestWeight = weights.length ? weights[weights.length - 1] : null;
      const firstWeight = weights.length ? weights[0] : null;

      return {
        generatedAt: new Date().toISOString(),
        containsDemoData: Boolean(state.meta.hasDemoData),
        profile: {
          currentWeightKg: latestWeight ? latestWeight.weightKg : null,
          targetWeightKg: state.profile.targetWeight,
          weightDeltaTotalKg: latestWeight && firstWeight ? Number((latestWeight.weightKg - firstWeight.weightKg).toFixed(2)) : null,
          dailyCaloriesTarget: state.profile.dailyCaloriesTarget,
          proteinTargetG: state.profile.proteinTarget,
          carbsTargetG: state.profile.carbsTarget,
          fatTargetG: state.profile.fatTarget,
          waterTargetMl: state.profile.waterTargetMl,
          creatineTargetG: state.profile.creatineTargetG,
          restDaysOfWeek: state.profile.restDaysOfWeek
        },
        todaySummary: {
          date: today,
          isRestDay: Utils.isRestDay(state, today),
          nutrition: totalsToday,
          waterMl: Number(state.waterLogs[today] || 0),
          supplementsTaken: (state.supplementLogs[today] || []).length
        },
        last7Days: {
          workoutsCompleted: workouts7.length,
          strengthSessions: workouts7.filter((w) => w.type === 'strength').length,
          cardioSessions: workouts7.filter((w) => w.type === 'cardio').length,
          totalVolumeKg: Math.round(workouts7.reduce((sum, w) => sum + (Number(w.totalVolumeKg) || 0), 0))
        },
        habitsCount: state.habits.filter((h) => h.active).length,
        safetyRule: 'Las recomendaciones no modifican datos automáticamente; siempre requieren aprobación explícita del usuario.'
      };
    },

    /**
     * Si no hay backend proxy configurado, NO llama ni simula a OpenAI:
     * responde con datos locales deterministas y lo declara explícitamente.
     */
    async sendPrompt({ endpoint, prompt, contextSnapshot, history = [] }) {
      const epCheck = isValidEndpointUrl(endpoint);
      if (!epCheck.ok) {
        return {
          ok: false,
          connected: false,
          isRealAI: false,
          mode: 'error',
          error: epCheck.error
        };
      }

      const cleanEndpoint = epCheck.value;

      if (!cleanEndpoint) {
        const targetKcal = contextSnapshot.profile.dailyCaloriesTarget !== null
          ? `${contextSnapshot.profile.dailyCaloriesTarget} kcal`
          : 'sin configurar';
        const targetWater = contextSnapshot.profile.waterTargetMl !== null
          ? `${contextSnapshot.profile.waterTargetMl} ml`
          : 'sin configurar';
        const targetWeight = contextSnapshot.profile.targetWeightKg !== null
          ? `${contextSnapshot.profile.targetWeightKg} kg`
          : 'sin configurar';
        const demoNote = contextSnapshot.containsDemoData
          ? '\n• Nota: hay registros de demostración activos en estos cálculos.'
          : '';

        return {
          ok: true,
          connected: false,
          isRealAI: false,
          mode: 'local_demo',
          sourceLabel: 'Respuesta local de demostración (no es OpenAI)',
          reply:
            'AVISO: Esta es una respuesta local de demostración. NO procede de OpenAI ni de ningún modelo real de IA, ni constituye una recomendación personalizada.\n\n' +
            'Resumen literal calculado en tu navegador a partir de los datos guardados:\n' +
            `• Entrenamientos (últimos 7 días): ${contextSnapshot.last7Days.workoutsCompleted} (${contextSnapshot.last7Days.strengthSessions} fuerza · ${contextSnapshot.last7Days.cardioSessions} cardio)\n` +
            `• Calorías hoy: ${Math.round(contextSnapshot.todaySummary.nutrition.calories)} kcal (objetivo: ${targetKcal}${contextSnapshot.todaySummary.nutrition.hasEstimates ? ', incluye estimaciones' : ''})\n` +
            `• Hidratación hoy: ${contextSnapshot.todaySummary.waterMl} ml (objetivo: ${targetWater})\n` +
            `• Peso objetivo: ${targetWeight}` +
            demoNote +
            '\n\nPara activar análisis real con IA en futuras versiones, configura la URL de un backend proxy seguro en "Configurar API".',
          proposal: this.buildOptionalDemoProposal(prompt, contextSnapshot)
        };
      }

      try {
        const res = await fetch(cleanEndpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            message: prompt,
            context: contextSnapshot,
            history: history.slice(-10).map((m) => ({ role: m.role, content: m.content })),
            rules: { requireExplicitApprovalForMutations: true }
          })
        });
        if (!res.ok) {
          throw new Error(`El servidor respondió con estado ${res.status}.`);
        }
        const payload = await res.json();
        return {
          ok: true,
          connected: true,
          isRealAI: true,
          mode: 'backend_proxy',
          sourceLabel: 'Backend IA conectado',
          reply: payload.reply || 'Respuesta recibida sin contenido de texto.',
          proposal: payload.proposal || null
        };
      } catch (err) {
        return {
          ok: false,
          connected: false,
          isRealAI: false,
          mode: 'error',
          error: `No se pudo contactar con el backend configurado (${err.message}).`
        };
      }
    },

    buildOptionalDemoProposal(prompt, snapshot) {
      const lower = String(prompt || '').toLowerCase();
      if (lower.includes('agua') || lower.includes('hidrat')) {
        const current = snapshot.profile.waterTargetMl;
        const suggested = current === null ? 2500 : Math.min(4000, current + 250);
        return {
          id: Utils.uid('prop'),
          isDemoPreview: true,
          isRealAI: false,
          sourceLabel: 'Vista previa local (no generada por OpenAI)',
          status: 'pending',
          title: 'Ejemplo de flujo de aprobación: objetivo de agua',
          description: 'Demostración de cómo la futura IA solicitará tu permiso antes de cambiar un valor. Este número no es una recomendación real.',
          field: 'waterTargetMl',
          currentValue: current !== null ? `${current} ml` : 'Sin configurar',
          suggestedValue: suggested,
          unit: 'ml'
        };
      }
      if (lower.includes('prote')) {
        const current = snapshot.profile.proteinTargetG;
        const baseWeight = snapshot.profile.currentWeightKg;
        const suggested = baseWeight ? Math.round(baseWeight * 1.8) : 120;
        return {
          id: Utils.uid('prop'),
          isDemoPreview: true,
          isRealAI: false,
          sourceLabel: 'Vista previa local (no generada por OpenAI)',
          status: 'pending',
          title: 'Ejemplo de flujo de aprobación: objetivo de proteína',
          description: baseWeight
            ? 'Ejemplo ilustrativo basado únicamente en tu peso registrado (1,8 g/kg). No procede de OpenAI ni sustituye criterio profesional.'
            : 'Ejemplo de interfaz para aprobar cambios manualmente. Configura primero tu peso y metas reales en tu perfil.',
          field: 'proteinTarget',
          currentValue: current !== null ? `${current} g` : 'Sin configurar',
          suggestedValue: suggested,
          unit: 'g'
        };
      }
      return null;
    }
  };

  global.BeBetterServices = {
    STORAGE_KEY,
    SCHEMA_VERSION,
    Utils,
    Validation,
    DemoData,
    StorageAdapter,
    SupabaseAdapter,
    AIService,
    createWelcomeMessage
  };
})(window);
