/**
 * BE BETTER — Motor de Gráficos SVG Interactivos (Black & Blue Edition)
 * 100% JavaScript vanilla, sin librerías externas y compatible con uso offline.
 * Expuesto globalmente mediante window.BeBetterCharts.
 *
 * Gráficos incluidos:
 * - renderWeightChart(container, data, options)           -> Evolución del peso
 * - renderWeeklyProgressChart(container, data, options)   -> Progreso semanal
 * - renderWorkoutHistoryChart(container, data, options)   -> Historial de entrenamiento
 * - renderLoadEvolutionChart(container, data, options)    -> Evolución de cargas
 * - renderHabitsComplianceChart(container, data, options) -> Cumplimiento de hábitos
 * - renderHabitsHeatmap(container, habits, days, options) -> Matriz SVG de hábitos
 * - renderProgressRing(container, options)                -> Anillo de progreso diario
 * - createProgressRingMarkup(options)                     -> Markup HTML/SVG de anillo
 * - renderEmptyState(container, title, message)           -> Estado vacío reutilizable
 * - hideAllTooltips()                                     -> Cierre manual de tooltips
 */

(function (global) {
  'use strict';

  /* ------------------------------------------------------------------------
   * 1. PALETA BLACK & BLUE Y CONSTANTES
   * --------------------------------------------------------------------- */
  const COLORS = {
    bgBase: '#05070B',
    bgPanel: '#0D1420',
    bgCard: '#14243B',
    active: '#174A82',
    primary: '#2378CE',
    bright: '#78B9FF',
    success: '#45D1B6',
    warning: '#F5B951',
    danger: '#F06A78',
    textPrimary: '#F4F7FC',
    textSecondary: '#B4C2D6',
    textMuted: '#8EA3BE',
    gridLine: 'rgba(120, 185, 255, 0.12)',
    axisLine: 'rgba(120, 185, 255, 0.22)',
    track: '#0A101B'
  };

  const MONTH_SHORT = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  const DAY_SHORT = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
  const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

  let uidCounter = 0;
  let outsideClickBound = false;

  /* ------------------------------------------------------------------------
   * 2. UTILIDADES INTERNAS (SEGURAS Y SIN DEPENDENCIAS OBLIGATORIAS)
   * --------------------------------------------------------------------- */
  function nextId(prefix = 'bbc') {
    uidCounter += 1;
    return `${prefix}_${uidCounter}`;
  }

  function escapeHtml(value) {
    const ext = global.BeBetterServices && global.BeBetterServices.Utils && global.BeBetterServices.Utils.escapeHtml;
    if (typeof ext === 'function') return ext(value);
    if (value === null || value === undefined) return '';
    return String(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatNumber(val, decimals = 0) {
    const num = Number(val);
    if (!Number.isFinite(num)) return '0';
    return num.toLocaleString('es-ES', {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals
    });
  }

  function clamp(val, min, max) {
    return Math.min(max, Math.max(min, val));
  }

  function toNumber(val, fallback = null) {
    if (val === null || val === undefined || val === '') return fallback;
    const n = Number(val);
    return Number.isFinite(n) ? n : fallback;
  }

  function parseLocalDate(dateKey) {
    if (typeof dateKey !== 'string' || !DATE_KEY_RE.test(dateKey)) return null;
    const [y, m, d] = dateKey.split('-').map(Number);
    const dt = new Date(y, m - 1, d, 12, 0, 0, 0);
    return Number.isNaN(dt.getTime()) ? null : dt;
  }

  function toLocalDateKey(date) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  function formatShortDate(dateKey) {
    const dt = parseLocalDate(dateKey);
    if (!dt) return String(dateKey || '');
    return `${dt.getDate()} ${MONTH_SHORT[dt.getMonth()]}`;
  }

  function formatDayName(dateKey) {
    const dt = parseLocalDate(dateKey);
    if (!dt) return '';
    return DAY_SHORT[dt.getDay()];
  }

  function truncate(text, maxLen = 20) {
    const clean = String(text || '').trim();
    if (clean.length <= maxLen) return clean;
    return `${clean.slice(0, Math.max(1, maxLen - 1)).trimEnd()}…`;
  }

  function resolveContainer(target) {
    if (!target) return null;
    if (typeof target === 'string') return document.querySelector(target);
    if (target.nodeType === 1) return target;
    return null;
  }

  /** Calcula límites y marcas legibles para ejes numéricos sin ruido decimal. */
  function computeNiceScale(rawMin, rawMax, tickCount = 4, { zeroBase = false, minPadRatio = 0.12 } = {}) {
    let min = Number.isFinite(rawMin) ? rawMin : 0;
    let max = Number.isFinite(rawMax) ? rawMax : 100;

    if (min > max) {
      const tmp = min;
      min = max;
      max = tmp;
    }

    if (zeroBase) min = Math.min(0, min);

    if (min === max) {
      if (zeroBase && min === 0) {
        return { min: 0, max: 4, step: 1, ticks: [0, 1, 2, 3, 4] };
      }
      const delta = Math.max(1, Math.abs(min) * 0.05);
      min = zeroBase ? 0 : min - delta;
      max = max + delta;
    } else {
      const span = max - min;
      const pad = span * minPadRatio;
      min = zeroBase && min >= 0 ? 0 : min - pad;
      max = max + pad;
    }

    const roughStep = (max - min) / Math.max(1, tickCount - 1);
    const mag = Math.pow(10, Math.floor(Math.log10(roughStep)));
    const residual = roughStep / mag;
    let factor = 10;
    if (residual <= 1) factor = 1;
    else if (residual <= 2) factor = 2;
    else if (residual <= 2.5) factor = 2.5;
    else if (residual <= 5) factor = 5;

    const step = factor * mag;
    const niceMin = zeroBase && rawMin >= 0 ? 0 : Math.floor(min / step) * step;
    const niceMax = Math.ceil(max / step) * step;

    const ticks = [];
    for (let v = niceMin; v <= niceMax + step * 0.001; v += step) {
      ticks.push(Number(v.toFixed(6)));
    }

    return {
      min: ticks[0],
      max: ticks[ticks.length - 1],
      step,
      ticks
    };
  }

  function decimalsForStep(step) {
    if (!Number.isFinite(step) || step >= 1) return 0;
    if (step >= 0.1) return 1;
    return 2;
  }

  /** Interpolación cúbica monótona (Fritsch-Carlson): curvas suaves sin sobreimpulsos. */
  function buildLinePath(coords, smooth = true) {
    if (!Array.isArray(coords) || coords.length === 0) return '';
    if (coords.length === 1) return `M ${coords[0].x.toFixed(2)} ${coords[0].y.toFixed(2)}`;
    if (!smooth || coords.length === 2) {
      return coords
        .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p.x.toFixed(2)} ${p.y.toFixed(2)}`)
        .join(' ');
    }

    const n = coords.length;
    const dx = new Array(n - 1);
    const d = new Array(n - 1);
    for (let i = 0; i < n - 1; i++) {
      dx[i] = coords[i + 1].x - coords[i].x;
      d[i] = dx[i] === 0 ? 0 : (coords[i + 1].y - coords[i].y) / dx[i];
    }

    const m = new Array(n);
    m[0] = d[0];
    m[n - 1] = d[n - 2];
    for (let i = 1; i < n - 1; i++) {
      m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2;
    }

    for (let i = 0; i < n - 1; i++) {
      if (d[i] === 0) {
        m[i] = 0;
        m[i + 1] = 0;
      } else {
        const a = m[i] / d[i];
        const b = m[i + 1] / d[i];
        const sumSq = a * a + b * b;
        if (sumSq > 9) {
          const t = 3 / Math.sqrt(sumSq);
          m[i] = t * a * d[i];
          m[i + 1] = t * b * d[i];
        }
      }
    }

    let path = `M ${coords[0].x.toFixed(2)} ${coords[0].y.toFixed(2)}`;
    for (let i = 0; i < n - 1; i++) {
      const p0 = coords[i];
      const p1 = coords[i + 1];
      const h = dx[i] / 3;
      const cp1x = p0.x + h;
      const cp1y = p0.y + m[i] * h;
      const cp2x = p1.x - h;
      const cp2y = p1.y - m[i + 1] * h;
      path += ` C ${cp1x.toFixed(2)} ${cp1y.toFixed(2)}, ${cp2x.toFixed(2)} ${cp2y.toFixed(2)}, ${p1.x.toFixed(2)} ${p1.y.toFixed(2)}`;
    }
    return path;
  }

  function buildAreaPath(coords, baselineY, smooth = true) {
    if (!coords.length) return '';
    if (coords.length === 1) return '';
    const line = buildLinePath(coords, smooth);
    const last = coords[coords.length - 1];
    const first = coords[0];
    return `${line} L ${last.x.toFixed(2)} ${baselineY.toFixed(2)} L ${first.x.toFixed(2)} ${baselineY.toFixed(2)} Z`;
  }

  /** Decide qué etiquetas del eje X mostrar para evitar solapamientos. */
  function shouldShowXLabel(index, total, plotW, minLabelWidth = 64) {
    if (total <= 1) return true;
    const maxLabels = Math.max(2, Math.floor(plotW / minLabelWidth));
    if (total <= maxLabels) return true;
    const step = Math.ceil(total / maxLabels);
    if (index === 0 || index === total - 1) return true;
    if (index % step !== 0) return false;
    return total - 1 - index >= Math.ceil(step * 0.55);
  }

  function buildLegendHtml(items) {
    if (!Array.isArray(items) || items.length === 0) return '';
    const content = items
      .map((item) => {
        const dotStyle = item.dashed
          ? `background:transparent;border:2px dashed ${escapeHtml(item.color)};`
          : `background:${escapeHtml(item.color)};`;
        return `<span class="chart-legend-item"><span class="chart-legend-dot" style="${dotStyle}"></span><span>${escapeHtml(item.label)}</span></span>`;
      })
      .join('');
    return `<div class="chart-legend">${content}</div>`;
  }

  function renderEmptyState(container, title, message) {
    const el = resolveContainer(container);
    if (!el) return null;
    el.innerHTML =
      `<div class="chart-empty" role="status">` +
      `<strong style="color:${COLORS.textSecondary};font-size:0.86rem;">${escapeHtml(title || 'Sin datos suficientes')}</strong>` +
      `<span>${escapeHtml(message || 'Añade registros para visualizar este gráfico.')}</span>` +
      `</div>`;
    return el;
  }

  /* ------------------------------------------------------------------------
   * 3. GESTIÓN DE TOOLTIPS INTERACTIVOS (RATÓN, TECLADO Y TÁCTIL)
   * --------------------------------------------------------------------- */
  function ensureGlobalOutsideClick() {
    if (outsideClickBound || typeof document === 'undefined') return;
    outsideClickBound = true;
    document.addEventListener('click', (event) => {
      if (!event.target || !event.target.closest('.bb-chart-hit')) {
        hideAllTooltips();
      }
    });
  }

  function hideAllTooltips() {
    if (typeof document === 'undefined') return;
    document.querySelectorAll('.chart-tooltip').forEach((tip) => {
      tip.classList.add('hidden');
    });
  }

  function showTooltip(wrapper, target) {
    const tooltip = wrapper.querySelector('.chart-tooltip');
    if (!tooltip || !target) return;

    const title = target.getAttribute('data-tip-title') || '';
    const body = target.getAttribute('data-tip-body') || '';
    const note = target.getAttribute('data-tip-note') || '';
    if (!title && !body) return;

    // Construcción segura vía DOM (sin innerHTML) para impedir XSS
    tooltip.textContent = '';

    if (title) {
      const titleEl = document.createElement('div');
      titleEl.style.fontWeight = '700';
      titleEl.style.color = COLORS.textPrimary;
      titleEl.style.marginBottom = body || note ? '2px' : '0';
      titleEl.textContent = title;
      tooltip.appendChild(titleEl);
    }
    if (body) {
      const lines = body.split('\n');
      lines.forEach((line) => {
        const lineEl = document.createElement('div');
        lineEl.style.color = COLORS.textSecondary;
        lineEl.textContent = line;
        tooltip.appendChild(lineEl);
      });
    }
    if (note) {
      const noteEl = document.createElement('div');
      noteEl.style.color = COLORS.warning;
      noteEl.style.fontSize = '0.68rem';
      noteEl.style.fontWeight = '600';
      noteEl.style.marginTop = '3px';
      noteEl.textContent = note;
      tooltip.appendChild(noteEl);
    }

    tooltip.classList.remove('hidden');

    const wrapRect = wrapper.getBoundingClientRect();
    const targetRect = target.getBoundingClientRect();
    const tipWidth = tooltip.offsetWidth || 140;
    const tipHeight = tooltip.offsetHeight || 48;

    const rawCenterX = targetRect.left - wrapRect.left + targetRect.width / 2;
    const half = tipWidth / 2;
    const clampedX = clamp(rawCenterX, half + 8, Math.max(half + 8, wrapRect.width - half - 8));

    const anchorTopY = targetRect.top - wrapRect.top;
    const shouldFlipDown = anchorTopY < tipHeight + 14;

    tooltip.style.left = `${clampedX}px`;
    if (shouldFlipDown) {
      const anchorBottomY = targetRect.bottom - wrapRect.top;
      tooltip.style.top = `${Math.min(wrapRect.height - tipHeight - 4, anchorBottomY)}px`;
      tooltip.style.transform = 'translate(-50%, 10px)';
    } else {
      tooltip.style.top = `${anchorTopY}px`;
      tooltip.style.transform = 'translate(-50%, -112%)';
    }
  }

  function mountChartHtml(container, svgHtml, legendItems, { ariaLabel, onItemClick, items = [] } = {}) {
    const el = resolveContainer(container);
    if (!el) return null;

    ensureGlobalOutsideClick();
    el.innerHTML =
      `<div class="chart-container" aria-label="${escapeHtml(ariaLabel || 'Gráfico interactivo')}">` +
      svgHtml +
      `<div class="chart-tooltip hidden" role="tooltip"></div>` +
      `</div>` +
      buildLegendHtml(legendItems);

    const wrapper = el.querySelector('.chart-container');
    const tooltip = el.querySelector('.chart-tooltip');
    if (!wrapper || !tooltip) return el;

    const hide = () => tooltip.classList.add('hidden');

    wrapper.addEventListener('pointerover', (e) => {
      const hit = e.target.closest('.bb-chart-hit');
      if (hit && wrapper.contains(hit)) {
        showTooltip(wrapper, hit);
      }
    });

    wrapper.addEventListener('pointermove', (e) => {
      const hit = e.target.closest('.bb-chart-hit');
      if (hit && wrapper.contains(hit)) {
        showTooltip(wrapper, hit);
      }
    });

    wrapper.addEventListener('pointerleave', hide);

    wrapper.addEventListener('focusin', (e) => {
      const hit = e.target.closest('.bb-chart-hit');
      if (hit && wrapper.contains(hit)) {
        showTooltip(wrapper, hit);
      }
    });

    wrapper.addEventListener('focusout', (e) => {
      if (!wrapper.contains(e.relatedTarget)) hide();
    });

    wrapper.addEventListener('click', (e) => {
      const hit = e.target.closest('.bb-chart-hit');
      if (!hit || !wrapper.contains(hit)) return;
      showTooltip(wrapper, hit);
      if (typeof onItemClick === 'function') {
        const idx = parseInt(hit.getAttribute('data-index'), 10);
        if (Number.isInteger(idx) && items[idx] !== undefined) {
          onItemClick(items[idx], idx);
        }
      }
    });

    wrapper.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        hide();
        return;
      }
      if ((e.key === 'Enter' || e.key === ' ') && typeof onItemClick === 'function') {
        const hit = e.target.closest('.bb-chart-hit');
        if (!hit) return;
        e.preventDefault();
        const idx = parseInt(hit.getAttribute('data-index'), 10);
        if (Number.isInteger(idx) && items[idx] !== undefined) {
          onItemClick(items[idx], idx);
        }
      }
    });

    return wrapper;
  }

  /* ------------------------------------------------------------------------
   * 4. ANILLO DE PROGRESO DIARIO (COMPATIBLE CON .progress-ring-* EN styles.css)
   * --------------------------------------------------------------------- */
  function createProgressRingMarkup(options = {}) {
    const pct = clamp(Number(options.value) || 0, 0, 100);
    const size = Math.max(64, Number(options.size) || 128);
    const strokeWidth = clamp(Number(options.strokeWidth) || 10, 4, size / 4);
    const radius = (size - strokeWidth) / 2;
    const circumference = 2 * Math.PI * radius;
    const dashOffset = circumference * (1 - pct / 100);
    const gradId = nextId('bb_ring');
    const center = size / 2;
    const valueText = options.valueText !== undefined ? String(options.valueText) : `${Math.round(pct)}%`;
    const label = options.label !== undefined ? String(options.label) : '';
    const startColor = options.isRest ? COLORS.active : COLORS.primary;
    const endColor = options.color || (pct >= 100 ? COLORS.success : COLORS.bright);

    return (
      `<div class="progress-ring-wrap" style="width:${size}px;height:${size}px;">` +
      `<svg class="progress-ring-svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" role="img" aria-label="${escapeHtml(label ? `${label}: ${valueText}` : valueText)}">` +
      `<defs>` +
      `<linearGradient id="${gradId}" x1="0%" y1="0%" x2="100%" y2="100%">` +
      `<stop offset="0%" stop-color="${escapeHtml(startColor)}"/>` +
      `<stop offset="100%" stop-color="${escapeHtml(endColor)}"/>` +
      `</linearGradient>` +
      `</defs>` +
      `<circle cx="${center}" cy="${center}" r="${radius}" fill="none" stroke="${COLORS.track}" stroke-width="${strokeWidth}"/>` +
      `<circle cx="${center}" cy="${center}" r="${radius}" fill="none" stroke="url(#${gradId})" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-dasharray="${circumference.toFixed(2)}" stroke-dashoffset="${dashOffset.toFixed(2)}"/>` +
      `</svg>` +
      `<div class="progress-ring-center">` +
      `<span class="progress-ring-value">${escapeHtml(valueText)}</span>` +
      (label ? `<span class="progress-ring-label">${escapeHtml(label)}</span>` : '') +
      `</div>` +
      `</div>`
    );
  }

  function renderProgressRing(container, options = {}) {
    const el = resolveContainer(container);
    if (!el) return null;
    el.innerHTML = createProgressRingMarkup(options);
    return el;
  }

  /* ------------------------------------------------------------------------
   * 5. GRÁFICO: EVOLUCIÓN DEL PESO
   * --------------------------------------------------------------------- */
  function renderWeightChart(container, rawData, options = {}) {
    const unit = options.unit || 'kg';
    const targetWeight = toNumber(options.targetWeight, null);
    const smooth = options.smooth !== false;
    const width = Number(options.width) || 640;
    const height = Number(options.height) || 250;
    const pad = { top: 24, right: 26, bottom: 38, left: 52 };

    const points = (Array.isArray(rawData) ? rawData : [])
      .map((item) => {
        const val = toNumber(item && (item.weightKg !== undefined ? item.weightKg : item.value), null);
        if (val === null || val <= 0) return null;
        return {
          date: item.date || '',
          label: item.label || (item.date ? formatShortDate(item.date) : ''),
          value: val,
          note: item.notes || item.note || '',
          isDemo: Boolean(item.isDemo)
        };
      })
      .filter(Boolean)
      .sort((a, b) => {
        if (a.date && b.date) return a.date.localeCompare(b.date);
        return 0;
      });

    if (points.length === 0) {
      return renderEmptyState(
        container,
        options.emptyTitle || 'Sin registros de peso',
        options.emptyText || 'Añade tu primer peso corporal para visualizar la evolución.'
      );
    }

    const values = points.map((p) => p.value);
    if (targetWeight !== null && targetWeight > 0) values.push(targetWeight);

    const rawMin = Math.min(...values);
    const rawMax = Math.max(...values);
    const scale = computeNiceScale(rawMin, rawMax, 5, { zeroBase: false, minPadRatio: 0.14 });
    const yDecimals = decimalsForStep(scale.step);

    const plotW = width - pad.left - pad.right;
    const plotH = height - pad.top - pad.bottom;
    const baseLineY = pad.top + plotH;

    const getX = (idx) => (points.length === 1 ? pad.left + plotW / 2 : pad.left + (idx / (points.length - 1)) * plotW);
    const getY = (val) => baseLineY - ((val - scale.min) / (scale.max - scale.min || 1)) * plotH;

    const coords = points.map((p, idx) => ({ x: getX(idx), y: getY(p.value) }));
    const areaId = nextId('bb_w_area');
    const lineId = nextId('bb_w_line');
    const linePath = buildLinePath(coords, smooth);
    const areaPath = buildAreaPath(coords, baseLineY, smooth);
    const hasDemo = points.some((p) => p.isDemo);

    // Rejilla y eje Y
    let gridSvg = '';
    scale.ticks.forEach((tick) => {
      const y = getY(tick);
      gridSvg +=
        `<line class="chart-grid-line" x1="${pad.left}" y1="${y.toFixed(2)}" x2="${width - pad.right}" y2="${y.toFixed(2)}"/>` +
        `<text class="chart-axis-text" x="${pad.left - 8}" y="${(y + 4).toFixed(2)}" text-anchor="end">${escapeHtml(formatNumber(tick, yDecimals))}</text>`;
    });

    // Línea de objetivo opcional
    let targetSvg = '';
    if (targetWeight !== null && targetWeight > 0) {
      const ty = getY(targetWeight);
      const labelText = `Meta: ${formatNumber(targetWeight, 1)} ${unit}`;
      const labelY = ty < pad.top + 14 ? ty + 14 : ty - 6;
      targetSvg =
        `<line x1="${pad.left}" y1="${ty.toFixed(2)}" x2="${width - pad.right}" y2="${ty.toFixed(2)}" stroke="${COLORS.success}" stroke-width="1.6" stroke-dasharray="6 4" opacity="0.88"/>` +
        `<text x="${width - pad.right - 2}" y="${labelY.toFixed(2)}" fill="${COLORS.success}" font-size="10.5" font-weight="700" text-anchor="end">${escapeHtml(labelText)}</text>`;
    }

    // Etiquetas eje X
    let xAxisSvg = `<line x1="${pad.left}" y1="${baseLineY}" x2="${width - pad.right}" y2="${baseLineY}" stroke="${COLORS.axisLine}" stroke-width="1"/>`;
    points.forEach((p, idx) => {
      if (!shouldShowXLabel(idx, points.length, plotW, 66)) return;
      const anchor = idx === 0 && points.length > 1 ? 'start' : idx === points.length - 1 && points.length > 1 ? 'end' : 'middle';
      xAxisSvg += `<text class="chart-axis-text" x="${coords[idx].x.toFixed(2)}" y="${(baseLineY + 20).toFixed(2)}" text-anchor="${anchor}">${escapeHtml(p.label)}</text>`;
    });

    // Puntos interactivos
    let dotsSvg = '';
    points.forEach((p, idx) => {
      const { x, y } = coords[idx];
      const prev = idx > 0 ? points[idx - 1] : null;
      const delta = prev ? p.value - prev.value : null;
      const deltaStr = delta !== null
        ? `\nVariación: ${delta > 0 ? '+' : ''}${formatNumber(delta, 2)} ${unit}`
        : '';
      const tipBody = `${formatNumber(p.value, 1)} ${unit}${deltaStr}${p.note ? `\n${p.note}` : ''}`;
      const tipNote = p.isDemo ? 'Registro de demostración (DEMO)' : '';
      const ringColor = p.isDemo ? COLORS.warning : COLORS.bright;
      const isLast = idx === points.length - 1;
      const r = isLast ? 5.2 : 4;

      dotsSvg +=
        (isLast ? `<circle cx="${x.toFixed(2)}" cy="${y.toFixed(2)}" r="10" fill="${COLORS.bright}" opacity="0.16"/>` : '') +
        `<circle cx="${x.toFixed(2)}" cy="${y.toFixed(2)}" r="${r}" fill="${COLORS.bgBase}" stroke="${ringColor}" stroke-width="2.2"/>` +
        `<circle class="bb-chart-hit" data-index="${idx}" cx="${x.toFixed(2)}" cy="${y.toFixed(2)}" r="14" fill="transparent" cursor="pointer" tabindex="0" role="button" aria-label="${escapeHtml(`${p.label}: ${formatNumber(p.value, 1)} ${unit}${p.isDemo ? ' (Demo)' : ''}`)}" data-tip-title="${escapeHtml(p.label || `Registro ${idx + 1}`)}" data-tip-body="${escapeHtml(tipBody)}" data-tip-note="${escapeHtml(tipNote)}"/>`;
    });

    const svgHtml =
      `<svg class="chart-svg" viewBox="0 0 ${width} ${height}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Evolución del peso corporal">` +
      `<defs>` +
      `<linearGradient id="${areaId}" x1="0%" y1="0%" x2="0%" y2="100%">` +
      `<stop offset="0%" stop-color="${COLORS.primary}" stop-opacity="0.34"/>` +
      `<stop offset="100%" stop-color="${COLORS.bgBase}" stop-opacity="0.02"/>` +
      `</linearGradient>` +
      `<linearGradient id="${lineId}" x1="0%" y1="0%" x2="100%" y2="0%">` +
      `<stop offset="0%" stop-color="${COLORS.primary}"/>` +
      `<stop offset="100%" stop-color="${COLORS.bright}"/>` +
      `</linearGradient>` +
      `</defs>` +
      gridSvg +
      targetSvg +
      (areaPath ? `<path d="${areaPath}" fill="url(#${areaId})"/>` : '') +
      (points.length > 1 ? `<path d="${linePath}" fill="none" stroke="url(#${lineId})" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/>` : '') +
      xAxisSvg +
      dotsSvg +
      `</svg>`;

    const legendItems = [
      { color: COLORS.bright, label: `Peso registrado (${unit})` }
    ];
    if (targetWeight !== null && targetWeight > 0) {
      legendItems.push({ color: COLORS.success, label: 'Objetivo configurado', dashed: true });
    }
    if (hasDemo) {
      legendItems.push({ color: COLORS.warning, label: 'Registro DEMO' });
    }

    return mountChartHtml(container, svgHtml, legendItems, {
      ariaLabel: 'Gráfico de evolución del peso corporal',
      items: points,
      onItemClick: options.onPointClick
    });
  }

  /* ------------------------------------------------------------------------
   * 6. GRÁFICO: PROGRESO SEMANAL
   * --------------------------------------------------------------------- */
  function renderWeeklyProgressChart(container, rawData, options = {}) {
    const width = Number(options.width) || 640;
    const height = Number(options.height) || 230;
    const pad = { top: 26, right: 20, bottom: 40, left: 46 };

    const items = (Array.isArray(rawData) ? rawData : []).map((d) => {
      const completed = toNumber(d && d.completed, null);
      const total = toNumber(d && d.total, null);
      let pct = toNumber(d && (d.pct !== undefined ? d.pct : d.percent), null);
      if (pct === null && completed !== null && total !== null && total > 0) {
        pct = (completed / total) * 100;
      }
      const isRest = Boolean(d && d.isRest);
      return {
        date: d && d.date ? d.date : '',
        label: (d && (d.label || d.dayLabel)) || (d && d.date ? formatDayName(d.date) : ''),
        sublabel: d && d.date ? formatShortDate(d.date) : '',
        pct: pct === null ? (isRest ? 100 : 0) : clamp(pct, 0, 100),
        hasScore: pct !== null,
        completed,
        total,
        isRest,
        isToday: Boolean(d && d.isToday)
      };
    });

    if (items.length === 0) {
      return renderEmptyState(
        container,
        options.emptyTitle || 'Sin resumen semanal',
        options.emptyText || 'Completa actividades y hábitos para ver tu progreso de la semana.'
      );
    }

    const plotW = width - pad.left - pad.right;
    const plotH = height - pad.top - pad.bottom;
    const baseLineY = pad.top + plotH;
    const slotW = plotW / items.length;
    const barW = clamp(slotW * 0.56, 16, 46);
    const barGradId = nextId('bb_wk_bar');
    const todayGradId = nextId('bb_wk_today');

    const getY = (val) => baseLineY - (clamp(val, 0, 100) / 100) * plotH;

    let gridSvg = '';
    [0, 50, 100].forEach((tick) => {
      const y = getY(tick);
      gridSvg +=
        `<line class="chart-grid-line" x1="${pad.left}" y1="${y.toFixed(2)}" x2="${width - pad.right}" y2="${y.toFixed(2)}"/>` +
        `<text class="chart-axis-text" x="${pad.left - 8}" y="${(y + 4).toFixed(2)}" text-anchor="end">${tick}%</text>`;
    });

    let barsSvg = `<line x1="${pad.left}" y1="${baseLineY}" x2="${width - pad.right}" y2="${baseLineY}" stroke="${COLORS.axisLine}" stroke-width="1"/>`;
    items.forEach((item, idx) => {
      const cx = pad.left + slotW * idx + slotW / 2;
      const x = cx - barW / 2;
      const displayVal = item.isRest && !item.hasScore ? 100 : item.pct;
      const barH = Math.max(displayVal > 0 ? 6 : 0, (displayVal / 100) * plotH);
      const y = baseLineY - barH;

      // Fondo de pista sutil
      barsSvg += `<rect x="${x.toFixed(2)}" y="${pad.top}" width="${barW.toFixed(2)}" height="${plotH.toFixed(2)}" rx="7" fill="${COLORS.track}" opacity="0.65"/>`;

      if (item.isRest) {
        const restHeight = item.hasScore && item.pct > 0 ? barH : plotH * 0.45;
        const restY = baseLineY - restHeight;
        barsSvg +=
          `<rect x="${x.toFixed(2)}" y="${restY.toFixed(2)}" width="${barW.toFixed(2)}" height="${restHeight.toFixed(2)}" rx="7" fill="rgba(23, 74, 130, 0.28)" stroke="${COLORS.bright}" stroke-width="1.3" stroke-dasharray="4 3"/>` +
          `<text x="${cx.toFixed(2)}" y="${(restY - 7).toFixed(2)}" fill="${COLORS.bright}" font-size="10" font-weight="700" text-anchor="middle">${item.hasScore ? `${Math.round(item.pct)}%` : 'Desc.'}</text>`;
      } else {
        const fill = item.isToday ? `url(#${todayGradId})` : `url(#${barGradId})`;
        if (barH > 0) {
          barsSvg += `<rect x="${x.toFixed(2)}" y="${y.toFixed(2)}" width="${barW.toFixed(2)}" height="${barH.toFixed(2)}" rx="7" fill="${fill}"/>`;
        }
        barsSvg += `<text x="${cx.toFixed(2)}" y="${(Math.max(pad.top + 10, y) - 7).toFixed(2)}" fill="${item.isToday ? COLORS.bright : COLORS.textSecondary}" font-size="10.5" font-weight="700" text-anchor="middle">${Math.round(item.pct)}%</text>`;
      }

      // Etiqueta de día
      barsSvg +=
        `<text class="chart-axis-text" x="${cx.toFixed(2)}" y="${(baseLineY + 19).toFixed(2)}" text-anchor="middle" style="${item.isToday ? `fill:${COLORS.bright};font-weight:700;` : ''}">${escapeHtml(item.label)}</text>` +
        (item.isToday ? `<circle cx="${cx.toFixed(2)}" cy="${(baseLineY + 28).toFixed(2)}" r="2.6" fill="${COLORS.bright}"/>` : '');

      const tipTitle = item.sublabel ? `${item.label} · ${item.sublabel}` : item.label;
      const lines = [];
      if (item.isRest) {
        lines.push('Día de descanso (sin penalización)');
        if (item.hasScore) lines.push(`Cumplimiento hábitos: ${Math.round(item.pct)}%`);
      } else {
        lines.push(`Cumplimiento: ${Math.round(item.pct)}%`);
      }
      if (item.completed !== null && item.total !== null) {
        lines.push(`Completados: ${item.completed} / ${item.total}`);
      }
      if (item.isToday) lines.push('Día actual');

      barsSvg += `<rect class="bb-chart-hit" data-index="${idx}" x="${(pad.left + slotW * idx).toFixed(2)}" y="${pad.top - 10}" width="${slotW.toFixed(2)}" height="${(plotH + 38).toFixed(2)}" fill="transparent" cursor="pointer" tabindex="0" role="button" aria-label="${escapeHtml(`${tipTitle}: ${item.isRest ? 'Descanso' : `${Math.round(item.pct)}%`}`)}" data-tip-title="${escapeHtml(tipTitle)}" data-tip-body="${escapeHtml(lines.join('\n'))}"/>`;
    });

    const svgHtml =
      `<svg class="chart-svg" viewBox="0 0 ${width} ${height}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Progreso semanal">` +
      `<defs>` +
      `<linearGradient id="${barGradId}" x1="0%" y1="0%" x2="0%" y2="100%">` +
      `<stop offset="0%" stop-color="${COLORS.bright}" stop-opacity="0.9"/>` +
      `<stop offset="100%" stop-color="${COLORS.primary}"/>` +
      `</linearGradient>` +
      `<linearGradient id="${todayGradId}" x1="0%" y1="0%" x2="0%" y2="100%">` +
      `<stop offset="0%" stop-color="#A5D2FF"/>` +
      `<stop offset="100%" stop-color="${COLORS.primary}"/>` +
      `</linearGradient>` +
      `</defs>` +
      gridSvg +
      barsSvg +
      `</svg>`;

    const legendItems = [
      { color: COLORS.primary, label: 'Progreso diario' },
      { color: COLORS.bright, label: 'Hoy' }
    ];
    if (items.some((i) => i.isRest)) {
      legendItems.push({ color: COLORS.bright, label: 'Descanso (sin penalizar)', dashed: true });
    }

    return mountChartHtml(container, svgHtml, legendItems, {
      ariaLabel: 'Gráfico de progreso semanal',
      items,
      onItemClick: options.onDayClick
    });
  }

  /* ------------------------------------------------------------------------
   * 7. GRÁFICO: HISTORIAL DE ENTRENAMIENTO (FUERZA vs CARDIO / VOLUMEN)
   * --------------------------------------------------------------------- */
  function getWeekStartKey(dateKey) {
    const dt = parseLocalDate(dateKey);
    if (!dt) return dateKey;
    const dow = dt.getDay();
    const diff = dow === 0 ? -6 : 1 - dow;
    dt.setDate(dt.getDate() + diff);
    return toLocalDateKey(dt);
  }

  function normalizeWorkoutHistoryData(rawData, groupBy = 'week') {
    const arr = Array.isArray(rawData) ? rawData : [];
    if (!arr.length) return [];

    // Detectar si ya viene preagregado
    const isAggregated = arr.some(
      (item) => item && (item.strength !== undefined || item.cardio !== undefined || item.strengthMin !== undefined || item.cardioMin !== undefined)
    );
    if (isAggregated) {
      return arr.map((item) => ({
        key: item.date || item.label || '',
        label: item.label || (item.date ? formatShortDate(item.date) : ''),
        strength: Number(item.strength) || 0,
        cardio: Number(item.cardio) || 0,
        strengthMin: Number(item.strengthMin) || 0,
        cardioMin: Number(item.cardioMin) || 0,
        sessions: Number(item.sessions) || ((Number(item.strength) || 0) + (Number(item.cardio) || 0)),
        durationMin: Number(item.durationMin) || ((Number(item.strengthMin) || 0) + (Number(item.cardioMin) || 0)),
        totalVolumeKg: Number(item.totalVolumeKg) || 0,
        hasDemo: Boolean(item.hasDemo || item.isDemo)
      }));
    }

    // Agrupar workoutLogs crudos por semana (lunes) o día
    const bucketMap = new Map();
    arr.forEach((log) => {
      if (!log || !log.date) return;
      const key = groupBy === 'day' ? log.date : getWeekStartKey(log.date);
      if (!bucketMap.has(key)) {
        bucketMap.set(key, {
          key,
          label: groupBy === 'day' ? formatShortDate(key) : `Sem. ${formatShortDate(key)}`,
          strength: 0,
          cardio: 0,
          strengthMin: 0,
          cardioMin: 0,
          sessions: 0,
          durationMin: 0,
          totalVolumeKg: 0,
          hasDemo: false
        });
      }
      const b = bucketMap.get(key);
      const mins = Number(log.durationMin) || 0;
      const vol = Number(log.totalVolumeKg) || 0;
      b.sessions += 1;
      b.durationMin += mins;
      b.totalVolumeKg += vol;
      if (log.type === 'cardio') {
        b.cardio += 1;
        b.cardioMin += mins;
      } else {
        b.strength += 1;
        b.strengthMin += mins;
      }
      if (log.isDemo) b.hasDemo = true;
    });

    return Array.from(bucketMap.values()).sort((a, b) => a.key.localeCompare(b.key));
  }

  function renderWorkoutHistoryChart(container, rawData, options = {}) {
    const metric = options.metric || 'sessions'; // 'sessions' | 'duration' | 'volume'
    const groupBy = options.groupBy || 'week';
    const width = Number(options.width) || 640;
    const height = Number(options.height) || 245;
    const pad = { top: 24, right: 20, bottom: 40, left: metric === 'volume' ? 58 : 44 };

    const buckets = normalizeWorkoutHistoryData(rawData, groupBy);
    if (buckets.length === 0) {
      return renderEmptyState(
        container,
        options.emptyTitle || 'Sin historial de entrenamiento',
        options.emptyText || 'Completa tu primera sesión de fuerza o cardio para ver la evolución.'
      );
    }

    const totals = buckets.map((b) => {
      if (metric === 'duration') return b.durationMin;
      if (metric === 'volume') return b.totalVolumeKg;
      return b.sessions;
    });

    const maxVal = Math.max(...totals, 1);
    const scale = computeNiceScale(0, maxVal, 4, { zeroBase: true, minPadRatio: 0.1 });
    const plotW = width - pad.left - pad.right;
    const plotH = height - pad.top - pad.bottom;
    const baseLineY = pad.top + plotH;
    const slotW = plotW / buckets.length;
    const barW = clamp(slotW * 0.56, 12, 48);
    const volGradId = nextId('bb_vol');

    const getY = (val) => baseLineY - ((val - scale.min) / (scale.max - scale.min || 1)) * plotH;

    let gridSvg = '';
    scale.ticks.forEach((tick) => {
      const y = getY(tick);
      const label = metric === 'volume' && tick >= 1000
        ? `${formatNumber(tick / 1000, tick % 1000 === 0 ? 0 : 1)}k`
        : formatNumber(tick, 0);
      gridSvg +=
        `<line class="chart-grid-line" x1="${pad.left}" y1="${y.toFixed(2)}" x2="${width - pad.right}" y2="${y.toFixed(2)}"/>` +
        `<text class="chart-axis-text" x="${pad.left - 8}" y="${(y + 4).toFixed(2)}" text-anchor="end">${escapeHtml(label)}</text>`;
    });

    let barsSvg = `<line x1="${pad.left}" y1="${baseLineY}" x2="${width - pad.right}" y2="${baseLineY}" stroke="${COLORS.axisLine}" stroke-width="1"/>`;
    buckets.forEach((b, idx) => {
      const cx = pad.left + slotW * idx + slotW / 2;
      const x = cx - barW / 2;

      if (metric === 'volume') {
        const val = b.totalVolumeKg;
        const barH = val > 0 ? Math.max(4, baseLineY - getY(val)) : 0;
        const y = baseLineY - barH;
        if (barH > 0) {
          barsSvg += `<rect x="${x.toFixed(2)}" y="${y.toFixed(2)}" width="${barW.toFixed(2)}" height="${barH.toFixed(2)}" rx="6" fill="url(#${volGradId})"/>`;
        }
      } else {
        const vStrength = metric === 'duration' ? b.strengthMin : b.strength;
        const vCardio = metric === 'duration' ? b.cardioMin : b.cardio;
        const hStrength = vStrength > 0 ? Math.max(4, baseLineY - getY(vStrength)) : 0;
        const yStrength = baseLineY - hStrength;
        const hCardio = vCardio > 0 ? Math.max(4, baseLineY - getY(vStrength + vCardio) - (baseLineY - yStrength)) : 0;
        const yCardio = yStrength - hCardio;

        if (hStrength > 0) {
          barsSvg += `<rect x="${x.toFixed(2)}" y="${yStrength.toFixed(2)}" width="${barW.toFixed(2)}" height="${hStrength.toFixed(2)}" rx="${hCardio > 0 ? 3 : 6}" fill="${COLORS.primary}"/>`;
        }
        if (hCardio > 0) {
          barsSvg += `<rect x="${x.toFixed(2)}" y="${yCardio.toFixed(2)}" width="${barW.toFixed(2)}" height="${hCardio.toFixed(2)}" rx="6" fill="${COLORS.bright}"/>`;
        }
      }

      if (b.hasDemo) {
        const topVal = metric === 'volume' ? b.totalVolumeKg : metric === 'duration' ? b.durationMin : b.sessions;
        const dotY = Math.max(pad.top + 6, getY(topVal) - 8);
        barsSvg += `<circle cx="${cx.toFixed(2)}" cy="${dotY.toFixed(2)}" r="2.8" fill="${COLORS.warning}"/>`;
      }

      if (shouldShowXLabel(idx, buckets.length, plotW, 74)) {
        barsSvg += `<text class="chart-axis-text" x="${cx.toFixed(2)}" y="${(baseLineY + 20).toFixed(2)}" text-anchor="middle">${escapeHtml(b.label)}</text>`;
      }

      const lines = [
        `Sesiones: ${b.sessions} (${b.strength} fuerza · ${b.cardio} cardio)`,
        `Tiempo total: ${formatNumber(b.durationMin, 0)} min`
      ];
      if (b.totalVolumeKg > 0) {
        lines.push(`Volumen fuerza: ${formatNumber(b.totalVolumeKg, 0)} kg`);
      }

      barsSvg += `<rect class="bb-chart-hit" data-index="${idx}" x="${(pad.left + slotW * idx).toFixed(2)}" y="${pad.top}" width="${slotW.toFixed(2)}" height="${(plotH + 34).toFixed(2)}" fill="transparent" cursor="pointer" tabindex="0" role="button" aria-label="${escapeHtml(`${b.label}: ${b.sessions} sesiones`)}" data-tip-title="${escapeHtml(b.label)}" data-tip-body="${escapeHtml(lines.join('\n'))}" data-tip-note="${b.hasDemo ? 'Incluye sesiones DEMO' : ''}"/>`;
    });

    const svgHtml =
      `<svg class="chart-svg" viewBox="0 0 ${width} ${height}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Historial de entrenamiento">` +
      `<defs>` +
      `<linearGradient id="${volGradId}" x1="0%" y1="0%" x2="0%" y2="100%">` +
      `<stop offset="0%" stop-color="${COLORS.bright}"/>` +
      `<stop offset="100%" stop-color="${COLORS.active}"/>` +
      `</linearGradient>` +
      `</defs>` +
      gridSvg +
      barsSvg +
      `</svg>`;

    const legendItems = metric === 'volume'
      ? [{ color: COLORS.primary, label: 'Volumen de fuerza (kg)' }]
      : [
          { color: COLORS.primary, label: metric === 'duration' ? 'Fuerza (min)' : 'Fuerza (sesiones)' },
          { color: COLORS.bright, label: metric === 'duration' ? 'Cardio (min)' : 'Cardio (sesiones)' }
        ];

    if (buckets.some((b) => b.hasDemo)) {
      legendItems.push({ color: COLORS.warning, label: 'Incluye DEMO' });
    }

    return mountChartHtml(container, svgHtml, legendItems, {
      ariaLabel: 'Gráfico de historial de entrenamiento',
      items: buckets,
      onItemClick: options.onBucketClick
    });
  }

  /* ------------------------------------------------------------------------
   * 8. GRÁFICO: EVOLUCIÓN DE CARGAS (FUERZA / 1RM ESTIMADO / VOLUMEN)
   * --------------------------------------------------------------------- */
  function renderLoadEvolutionChart(container, rawData, options = {}) {
    const metric = options.metric || 'maxWeight'; // 'maxWeight' | 'estimated1RM' | 'volume'
    const unit = options.unit || 'kg';
    const smooth = options.smooth !== false;
    const showPR = options.showPR !== false;
    const exerciseName = options.exerciseName || '';
    const width = Number(options.width) || 640;
    const height = Number(options.height) || 250;
    const pad = { top: 28, right: 26, bottom: 38, left: 56 };

    const points = (Array.isArray(rawData) ? rawData : [])
      .map((item) => {
        if (!item) return null;
        const maxWeight = toNumber(item.maxWeightKg !== undefined ? item.maxWeightKg : item.weightKg !== undefined ? item.weightKg : item.value, null);
        const reps = toNumber(item.reps, null);
        const sets = toNumber(item.sets, null);
        const volume = toNumber(item.volumeKg, null);
        let est1RM = toNumber(item.estimated1RM, null);
        if (est1RM === null && maxWeight !== null && reps !== null && reps > 0) {
          est1RM = reps === 1 ? maxWeight : maxWeight * (1 + reps / 30);
        }

        let metricVal = maxWeight;
        if (metric === 'estimated1RM') metricVal = est1RM !== null ? est1RM : maxWeight;
        else if (metric === 'volume') metricVal = volume !== null ? volume : maxWeight;

        if (metricVal === null || metricVal < 0) return null;

        return {
          date: item.date || '',
          label: item.label || (item.date ? formatShortDate(item.date) : ''),
          value: Number(metricVal.toFixed(2)),
          maxWeight,
          reps,
          sets,
          volume,
          est1RM: est1RM !== null ? Number(est1RM.toFixed(1)) : null,
          exerciseName: item.exerciseName || exerciseName,
          isDemo: Boolean(item.isDemo)
        };
      })
      .filter(Boolean)
      .sort((a, b) => (a.date && b.date ? a.date.localeCompare(b.date) : 0));

    if (points.length === 0) {
      return renderEmptyState(
        container,
        options.emptyTitle || 'Sin registros de carga',
        options.emptyText || 'Completa series de fuerza con peso para seguir tu progresión.'
      );
    }

    const values = points.map((p) => p.value);
    const prValue = Math.max(...values);
    const prIndex = values.lastIndexOf(prValue);

    const scale = computeNiceScale(Math.min(...values), prValue, 5, {
      zeroBase: false,
      minPadRatio: 0.16
    });
    const yDecimals = decimalsForStep(scale.step);

    const plotW = width - pad.left - pad.right;
    const plotH = height - pad.top - pad.bottom;
    const baseLineY = pad.top + plotH;

    const getX = (idx) => (points.length === 1 ? pad.left + plotW / 2 : pad.left + (idx / (points.length - 1)) * plotW);
    const getY = (val) => baseLineY - ((val - scale.min) / (scale.max - scale.min || 1)) * plotH;

    const coords = points.map((p, idx) => ({ x: getX(idx), y: getY(p.value) }));
    const areaId = nextId('bb_ld_area');
    const lineId = nextId('bb_ld_line');
    const linePath = buildLinePath(coords, smooth);
    const areaPath = buildAreaPath(coords, baseLineY, smooth);

    let gridSvg = '';
    scale.ticks.forEach((tick) => {
      const y = getY(tick);
      gridSvg +=
        `<line class="chart-grid-line" x1="${pad.left}" y1="${y.toFixed(2)}" x2="${width - pad.right}" y2="${y.toFixed(2)}"/>` +
        `<text class="chart-axis-text" x="${pad.left - 8}" y="${(y + 4).toFixed(2)}" text-anchor="end">${escapeHtml(formatNumber(tick, yDecimals))}</text>`;
    });

    let xAxisSvg = `<line x1="${pad.left}" y1="${baseLineY}" x2="${width - pad.right}" y2="${baseLineY}" stroke="${COLORS.axisLine}" stroke-width="1"/>`;
    points.forEach((p, idx) => {
      if (!shouldShowXLabel(idx, points.length, plotW, 66)) return;
      const anchor = idx === 0 && points.length > 1 ? 'start' : idx === points.length - 1 && points.length > 1 ? 'end' : 'middle';
      xAxisSvg += `<text class="chart-axis-text" x="${coords[idx].x.toFixed(2)}" y="${(baseLineY + 20).toFixed(2)}" text-anchor="${anchor}">${escapeHtml(p.label)}</text>`;
    });

    let dotsSvg = '';
    points.forEach((p, idx) => {
      const { x, y } = coords[idx];
      const isPR = showPR && idx === prIndex && points.length > 1;
      const ringColor = p.isDemo ? COLORS.warning : isPR ? COLORS.success : COLORS.bright;

      const lines = [];
      if (p.exerciseName) lines.push(p.exerciseName);
      const metricLabel = metric === 'estimated1RM' ? '1RM est.' : metric === 'volume' ? 'Volumen' : 'Carga máx.';
      lines.push(`${metricLabel}: ${formatNumber(p.value, metric === 'volume' ? 0 : 1)} ${unit}`);
      if (p.maxWeight !== null && p.reps !== null) {
        lines.push(`Mejor serie: ${p.reps} rep × ${formatNumber(p.maxWeight, 1)} ${unit}`);
      }
      if (p.est1RM !== null && metric !== 'estimated1RM') {
        lines.push(`1RM estimado: ${formatNumber(p.est1RM, 1)} ${unit}`);
      }
      if (p.sets !== null) {
        lines.push(`Series completadas: ${p.sets}`);
      }

      dotsSvg +=
        (isPR
          ? `<circle cx="${x.toFixed(2)}" cy="${y.toFixed(2)}" r="10.5" fill="${COLORS.success}" opacity="0.16"/>` +
            `<text x="${x.toFixed(2)}" y="${(y - 12).toFixed(2)}" fill="${COLORS.success}" font-size="9.5" font-weight="800" text-anchor="middle">MÁX</text>`
          : '') +
        `<circle cx="${x.toFixed(2)}" cy="${y.toFixed(2)}" r="${isPR ? 5.2 : 4}" fill="${COLORS.bgBase}" stroke="${ringColor}" stroke-width="2.2"/>` +
        `<circle class="bb-chart-hit" data-index="${idx}" cx="${x.toFixed(2)}" cy="${y.toFixed(2)}" r="14" fill="transparent" cursor="pointer" tabindex="0" role="button" aria-label="${escapeHtml(`${p.label}: ${formatNumber(p.value, 1)} ${unit}`)}" data-tip-title="${escapeHtml(p.label)}" data-tip-body="${escapeHtml(lines.join('\n'))}" data-tip-note="${p.isDemo ? 'Registro de demostración (DEMO)' : ''}"/>`;
    });

    const svgHtml =
      `<svg class="chart-svg" viewBox="0 0 ${width} ${height}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Evolución de cargas">` +
      `<defs>` +
      `<linearGradient id="${areaId}" x1="0%" y1="0%" x2="0%" y2="100%">` +
      `<stop offset="0%" stop-color="${COLORS.bright}" stop-opacity="0.26"/>` +
      `<stop offset="100%" stop-color="${COLORS.bgBase}" stop-opacity="0.02"/>` +
      `</linearGradient>` +
      `<linearGradient id="${lineId}" x1="0%" y1="0%" x2="100%" y2="0%">` +
      `<stop offset="0%" stop-color="${COLORS.active}"/>` +
      `<stop offset="55%" stop-color="${COLORS.primary}"/>` +
      `<stop offset="100%" stop-color="${COLORS.bright}"/>` +
      `</linearGradient>` +
      `</defs>` +
      gridSvg +
      (areaPath ? `<path d="${areaPath}" fill="url(#${areaId})"/>` : '') +
      (points.length > 1 ? `<path d="${linePath}" fill="none" stroke="url(#${lineId})" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/>` : '') +
      xAxisSvg +
      dotsSvg +
      `</svg>`;

    const firstVal = points[0].value;
    const lastVal = points[points.length - 1].value;
    const diff = lastVal - firstVal;
    const legendItems = [
      {
        color: COLORS.bright,
        label: `Último: ${formatNumber(lastVal, 1)} ${unit} (${diff >= 0 ? '+' : ''}${formatNumber(diff, 1)} ${unit})`
      }
    ];
    if (showPR && points.length > 1) {
      legendItems.push({ color: COLORS.success, label: `Máximo: ${formatNumber(prValue, 1)} ${unit}` });
    }
    if (points.some((p) => p.isDemo)) {
      legendItems.push({ color: COLORS.warning, label: 'Registro DEMO' });
    }

    return mountChartHtml(container, svgHtml, legendItems, {
      ariaLabel: 'Gráfico de evolución de cargas',
      items: points,
      onItemClick: options.onPointClick
    });
  }

  /* ------------------------------------------------------------------------
   * 9. GRÁFICO: CUMPLIMIENTO DE HÁBITOS (DIARIO O POR HÁBITO)
   * --------------------------------------------------------------------- */
  function renderHabitsByItemChart(container, items, options = {}) {
    const width = Number(options.width) || 640;
    const rowH = 34;
    const pad = { top: 14, right: 56, bottom: 26, left: 158 };
    const height = Math.max(120, pad.top + pad.bottom + items.length * rowH);
    const plotW = width - pad.left - pad.right;

    let gridSvg = '';
    [0, 50, 100].forEach((tick) => {
      const x = pad.left + (tick / 100) * plotW;
      gridSvg +=
        `<line class="chart-grid-line" x1="${x.toFixed(2)}" y1="${pad.top}" x2="${x.toFixed(2)}" y2="${(height - pad.bottom).toFixed(2)}"/>` +
        `<text class="chart-axis-text" x="${x.toFixed(2)}" y="${(height - 8).toFixed(2)}" text-anchor="middle">${tick}%</text>`;
    });

    let rowsSvg = '';
    items.forEach((h, idx) => {
      const pct = clamp(Number(h.pct !== undefined ? h.pct : h.percent) || 0, 0, 100);
      const yCenter = pad.top + idx * rowH + rowH / 2;
      const barH = 14;
      const yBar = yCenter - barH / 2;
      const fillW = Math.max(pct > 0 ? 4 : 0, (pct / 100) * plotW);
      const barColor = h.isDemo ? COLORS.warning : pct >= 80 ? COLORS.bright : pct >= 50 ? COLORS.primary : COLORS.active;

      const lines = [`Cumplimiento: ${Math.round(pct)}%`];
      if (h.completed !== undefined && h.total !== undefined) {
        lines.push(`Días cumplidos: ${h.completed} / ${h.total}`);
      }
      if (h.streak !== undefined) {
        lines.push(`Racha actual: ${h.streak} día${h.streak === 1 ? '' : 's'}`);
      }
      if (h.category) lines.push(`Categoría: ${h.category}`);

      rowsSvg +=
        `<text class="chart-axis-text" x="${pad.left - 10}" y="${(yCenter + 4).toFixed(2)}" text-anchor="end" style="fill:${COLORS.textSecondary};font-size:11.5px;">${escapeHtml(truncate(h.name, 22))}</text>` +
        `<rect x="${pad.left}" y="${yBar.toFixed(2)}" width="${plotW.toFixed(2)}" height="${barH}" rx="7" fill="${COLORS.track}"/>` +
        (fillW > 0 ? `<rect x="${pad.left}" y="${yBar.toFixed(2)}" width="${fillW.toFixed(2)}" height="${barH}" rx="7" fill="${barColor}"/>` : '') +
        `<text x="${(width - pad.right + 8).toFixed(2)}" y="${(yCenter + 4).toFixed(2)}" fill="${COLORS.textPrimary}" font-size="11" font-weight="700">${Math.round(pct)}%</text>` +
        `<rect class="bb-chart-hit" data-index="${idx}" x="0" y="${(pad.top + idx * rowH).toFixed(2)}" width="${width}" height="${rowH}" fill="transparent" cursor="pointer" tabindex="0" role="button" aria-label="${escapeHtml(`${h.name}: ${Math.round(pct)}%`)}" data-tip-title="${escapeHtml(h.name)}" data-tip-body="${escapeHtml(lines.join('\n'))}" data-tip-note="${h.isDemo ? 'Hábito DEMO' : ''}"/>`;
    });

    const svgHtml =
      `<svg class="chart-svg" viewBox="0 0 ${width} ${height}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Cumplimiento por hábito">` +
      gridSvg +
      rowsSvg +
      `</svg>`;

    const legendItems = [
      { color: COLORS.bright, label: '80% – 100%' },
      { color: COLORS.primary, label: '50% – 79%' },
      { color: COLORS.active, label: 'Menos de 50%' }
    ];
    if (items.some((i) => i.isDemo)) {
      legendItems.push({ color: COLORS.warning, label: 'Hábito DEMO' });
    }

    return mountChartHtml(container, svgHtml, legendItems, {
      ariaLabel: 'Cumplimiento desglosado por hábito',
      items,
      onItemClick: options.onItemClick
    });
  }

  function renderHabitsComplianceChart(container, rawData, options = {}) {
    const arr = Array.isArray(rawData) ? rawData : [];
    if (arr.length === 0) {
      return renderEmptyState(
        container,
        options.emptyTitle || 'Sin datos de hábitos',
        options.emptyText || 'Crea hábitos y márcalos diariamente para medir tu cumplimiento.'
      );
    }

    const mode = options.mode || (arr.some((i) => i && i.name !== undefined) ? 'byHabit' : 'daily');
    if (mode === 'byHabit') {
      return renderHabitsByItemChart(container, arr, options);
    }

    const width = Number(options.width) || 640;
    const height = Number(options.height) || 235;
    const pad = { top: 24, right: 20, bottom: 38, left: 46 };

    const items = arr.map((d) => {
      const completed = toNumber(d && d.completed, null);
      const total = toNumber(d && d.total, null);
      let pct = toNumber(d && (d.pct !== undefined ? d.pct : d.percent), null);
      if (pct === null && completed !== null && total !== null && total > 0) {
        pct = (completed / total) * 100;
      }
      return {
        date: d && d.date ? d.date : '',
        label: (d && d.label) || (d && d.date ? formatShortDate(d.date) : ''),
        pct: pct === null ? 0 : clamp(pct, 0, 100),
        completed,
        total,
        isRest: Boolean(d && d.isRest),
        isToday: Boolean(d && d.isToday)
      };
    });

    const avg = items.reduce((sum, i) => sum + i.pct, 0) / items.length;
    const plotW = width - pad.left - pad.right;
    const plotH = height - pad.top - pad.bottom;
    const baseLineY = pad.top + plotH;
    const slotW = plotW / items.length;
    const barW = clamp(slotW * 0.62, 6, 34);
    const barGradId = nextId('bb_hb_bar');

    const getY = (val) => baseLineY - (clamp(val, 0, 100) / 100) * plotH;

    let gridSvg = '';
    [0, 50, 100].forEach((tick) => {
      const y = getY(tick);
      gridSvg +=
        `<line class="chart-grid-line" x1="${pad.left}" y1="${y.toFixed(2)}" x2="${width - pad.right}" y2="${y.toFixed(2)}"/>` +
        `<text class="chart-axis-text" x="${pad.left - 8}" y="${(y + 4).toFixed(2)}" text-anchor="end">${tick}%</text>`;
    });

    let barsSvg = `<line x1="${pad.left}" y1="${baseLineY}" x2="${width - pad.right}" y2="${baseLineY}" stroke="${COLORS.axisLine}" stroke-width="1"/>`;
    items.forEach((item, idx) => {
      const cx = pad.left + slotW * idx + slotW / 2;
      const x = cx - barW / 2;
      const barH = item.pct > 0 ? Math.max(4, (item.pct / 100) * plotH) : 0;
      const y = baseLineY - barH;

      if (barH > 0) {
        const fill = item.isRest ? 'rgba(120, 185, 255, 0.5)' : `url(#${barGradId})`;
        const strokeAttr = item.isToday ? ` stroke="${COLORS.bright}" stroke-width="1.5"` : item.isRest ? ` stroke="${COLORS.bright}" stroke-dasharray="3 2"` : '';
        barsSvg += `<rect x="${x.toFixed(2)}" y="${y.toFixed(2)}" width="${barW.toFixed(2)}" height="${barH.toFixed(2)}" rx="4" fill="${fill}"${strokeAttr}/>`;
      }

      if (shouldShowXLabel(idx, items.length, plotW, 60)) {
        barsSvg += `<text class="chart-axis-text" x="${cx.toFixed(2)}" y="${(baseLineY + 20).toFixed(2)}" text-anchor="middle">${escapeHtml(item.label)}</text>`;
      }

      const lines = [`Cumplimiento: ${Math.round(item.pct)}%`];
      if (item.completed !== null && item.total !== null) {
        lines.push(`Completados: ${item.completed} / ${item.total}`);
      }
      if (item.isRest) lines.push('Día de descanso (entreno exento)');
      if (item.isToday) lines.push('Hoy');

      barsSvg += `<rect class="bb-chart-hit" data-index="${idx}" x="${(pad.left + slotW * idx).toFixed(2)}" y="${pad.top}" width="${slotW.toFixed(2)}" height="${(plotH + 34).toFixed(2)}" fill="transparent" cursor="pointer" tabindex="0" role="button" aria-label="${escapeHtml(`${item.label}: ${Math.round(item.pct)}%`)}" data-tip-title="${escapeHtml(item.label)}" data-tip-body="${escapeHtml(lines.join('\n'))}"/>`;
    });

    const showAverage = options.showAverage !== false && items.length > 1;
    let avgSvg = '';
    if (showAverage) {
      const ay = getY(avg);
      avgSvg =
        `<line x1="${pad.left}" y1="${ay.toFixed(2)}" x2="${width - pad.right}" y2="${ay.toFixed(2)}" stroke="${COLORS.bright}" stroke-width="1.4" stroke-dasharray="5 4" opacity="0.82"/>` +
        `<text x="${width - pad.right - 2}" y="${(ay < pad.top + 14 ? ay + 13 : ay - 5).toFixed(2)}" fill="${COLORS.bright}" font-size="10" font-weight="700" text-anchor="end">Media: ${Math.round(avg)}%</text>`;
    }

    const svgHtml =
      `<svg class="chart-svg" viewBox="0 0 ${width} ${height}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Cumplimiento diario de hábitos">` +
      `<defs>` +
      `<linearGradient id="${barGradId}" x1="0%" y1="0%" x2="0%" y2="100%">` +
      `<stop offset="0%" stop-color="${COLORS.bright}"/>` +
      `<stop offset="100%" stop-color="${COLORS.active}"/>` +
      `</linearGradient>` +
      `</defs>` +
      gridSvg +
      barsSvg +
      avgSvg +
      `</svg>`;

    const legendItems = [
      { color: COLORS.primary, label: 'Cumplimiento diario (%)' }
    ];
    if (showAverage) {
      legendItems.push({ color: COLORS.bright, label: `Media (${Math.round(avg)}%)`, dashed: true });
    }
    if (items.some((i) => i.isRest)) {
      legendItems.push({ color: COLORS.bright, label: 'Día de descanso', dashed: true });
    }

    return mountChartHtml(container, svgHtml, legendItems, {
      ariaLabel: 'Gráfico de cumplimiento diario de hábitos',
      items,
      onItemClick: options.onDayClick
    });
  }

  /* ------------------------------------------------------------------------
   * 10. MATRIZ SVG INTERACTIVA DE HÁBITOS (HEATMAP)
   * --------------------------------------------------------------------- */
  function renderHabitsHeatmap(container, habits, days, options = {}) {
    const habitList = Array.isArray(habits) ? habits : [];
    const dayList = Array.isArray(days) ? days : [];
    if (!habitList.length || !dayList.length) {
      return renderEmptyState(
        container,
        options.emptyTitle || 'Sin hábitos registrados',
        options.emptyText || 'Añade hábitos para visualizar tu matriz de constancia.'
      );
    }

    const leftW = 148;
    const topH = 30;
    const rowH = 34;
    const cellGap = 6;
    const width = Number(options.width) || 640;
    const cellW = Math.max(22, (width - leftW - 14 - cellGap * (dayList.length - 1)) / dayList.length);
    const cellH = 22;
    const height = topH + habitList.length * rowH + 10;

    let svgBody = '';
    dayList.forEach((d, dIdx) => {
      const cx = leftW + dIdx * (cellW + cellGap) + cellW / 2;
      const lbl = d.label || formatDayName(d.date);
      svgBody += `<text class="chart-axis-text" x="${cx.toFixed(2)}" y="18" text-anchor="middle" style="${d.isToday ? `fill:${COLORS.bright};font-weight:700;` : ''}">${escapeHtml(lbl)}</text>`;
    });

    const flatItems = [];
    habitList.forEach((h, hIdx) => {
      const rowY = topH + hIdx * rowH;
      svgBody += `<text class="chart-axis-text" x="${leftW - 10}" y="${(rowY + cellH / 2 + 4).toFixed(2)}" text-anchor="end" style="fill:${COLORS.textSecondary};font-size:11.5px;">${escapeHtml(truncate(h.name, 20))}</text>`;

      dayList.forEach((d, dIdx) => {
        const x = leftW + dIdx * (cellW + cellGap);
        const status = typeof options.getStatus === 'function'
          ? options.getStatus(h, d)
          : (h.statuses && h.statuses[d.date]) || 'miss';

        let fill = COLORS.bgPanel;
        let stroke = 'rgba(120, 185, 255, 0.14)';
        let dash = '';
        let glyph = '';
        let statusText = 'Pendiente / no completado';

        if (status === 'done') {
          fill = COLORS.primary;
          stroke = COLORS.bright;
          glyph = '✓';
          statusText = 'Completado';
        } else if (status === 'rest') {
          fill = 'rgba(23, 74, 130, 0.34)';
          stroke = COLORS.bright;
          dash = ' stroke-dasharray="3 2"';
          glyph = 'D';
          statusText = 'Descanso (exento, no penaliza)';
        } else if (status === 'future' || status === 'empty') {
          fill = 'rgba(13, 20, 32, 0.45)';
          stroke = 'rgba(120, 185, 255, 0.08)';
          statusText = 'Sin registro';
        }

        const todayRing = d.isToday ? ' stroke-width="1.8"' : ' stroke-width="1"';
        const tipTitle = `${h.name} · ${d.sublabel || formatShortDate(d.date) || d.label}`;
        const itemIdx = flatItems.length;
        flatItems.push({ habit: h, day: d, status });

        svgBody +=
          `<rect x="${x.toFixed(2)}" y="${rowY.toFixed(2)}" width="${cellW.toFixed(2)}" height="${cellH}" rx="6" fill="${fill}" stroke="${d.isToday ? COLORS.bright : stroke}"${todayRing}${dash}/>` +
          (glyph ? `<text x="${(x + cellW / 2).toFixed(2)}" y="${(rowY + cellH / 2 + 4).toFixed(2)}" fill="${status === 'rest' ? COLORS.bright : '#FFFFFF'}" font-size="10.5" font-weight="800" text-anchor="middle">${glyph}</text>` : '') +
          `<rect class="bb-chart-hit" data-index="${itemIdx}" x="${x.toFixed(2)}" y="${rowY.toFixed(2)}" width="${cellW.toFixed(2)}" height="${cellH}" rx="6" fill="transparent" cursor="pointer" tabindex="0" role="button" aria-label="${escapeHtml(`${tipTitle}: ${statusText}`)}" data-tip-title="${escapeHtml(tipTitle)}" data-tip-body="${escapeHtml(statusText)}" data-tip-note="${h.isDemo ? 'Hábito DEMO' : ''}"/>`;
      });
    });

    const svgHtml = `<svg class="chart-svg" viewBox="0 0 ${width} ${height}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Matriz de hábitos">${svgBody}</svg>`;

    const legendItems = [
      { color: COLORS.primary, label: 'Completado' },
      { color: COLORS.bright, label: 'Descanso (sin penalizar)', dashed: true },
      { color: COLORS.bgPanel, label: 'Pendiente' }
    ];

    return mountChartHtml(container, svgHtml, legendItems, {
      ariaLabel: 'Matriz interactiva de cumplimiento de hábitos',
      items: flatItems,
      onItemClick: options.onCellClick
    });
  }

  /* ------------------------------------------------------------------------
   * 11. API PÚBLICA
   * --------------------------------------------------------------------- */
  global.BeBetterCharts = {
    COLORS,
    renderEmptyState,
    createProgressRingMarkup,
    renderProgressRing,
    renderWeightChart,
    renderWeeklyProgressChart,
    renderWorkoutHistoryChart,
    renderLoadEvolutionChart,
    renderHabitsComplianceChart,
    renderHabitsHeatmap,
    hideAllTooltips
  };
})(window);