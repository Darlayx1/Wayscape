import { clamp } from '../core/math';
import type { TrafficCurveConfig, TrafficCurvePresetId } from '../core/types';
import {
  evaluateTrafficCurve,
  formatGameTime,
  getPresetCurvePoints,
  TRAFFIC_CURVE_PRESETS,
} from '../sim/timeAndWeather';
import { ICONS } from './icons';

export interface TrafficCurveEditorOptions {
  curve: TrafficCurveConfig;
  currentHour: number;
  dayNightCycle: boolean;
  onChangeCurve: (next: TrafficCurveConfig) => void;
  onChangeHour: (hour: number) => void;
  onToggleCycle: (enabled: boolean) => void;
  onClose: () => void;
}

/**
 * Interactive 24-Hour Dynamic Traffic Spawn Curve Editor & Time Scrubber Popover.
 * Players can pick a preset or directly drag any of the 12 two-hour points with mouse or touch.
 */
export function createTrafficCurvePopover(opts: TrafficCurveEditorOptions): {
  element: HTMLElement;
  updateLiveHour: (hour: number) => void;
} {
  let curve: TrafficCurveConfig = {
    presetId: opts.curve.presetId,
    points: [...opts.curve.points],
  };
  let liveHour = opts.currentHour;
  let dayNightCycle = opts.dayNightCycle;

  const wrap = document.createElement('div');
  wrap.className = 'curve-popover glass-strong';
  wrap.innerHTML = `
    <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
      <div>
        <div class="inspector-kicker">Siklus Waktu 24 Jam</div>
        <h4 style="margin:2px 0 0;font-size:15px;font-weight:800;">Kurva Intensitas Spawn Dinamis</h4>
      </div>
      <button class="btn btn-subtle btn-icon" data-close aria-label="Tutup">${ICONS.close}</button>
    </div>

    <div class="curve-preset-row" data-presets></div>

    <div class="curve-canvas-box">
      <canvas data-curve-canvas></canvas>
    </div>
    <p class="help-note">Geser titik grafik di atas untuk mengatur pengali intensitas spawn (0.1× – 2.5×) di setiap rentang jam.</p>

    <div class="inspector-section" style="padding-top:10px;border-top:1px solid var(--border-hairline);">
      <div class="section-label">
        <span>Atur Jam Dunia</span>
        <span class="section-value" data-hour-val>${formatGameTime(liveHour)} (${evaluateTrafficCurve(curve, liveHour).toFixed(2)}×)</span>
      </div>
      <input type="range" class="range-slider" min="0" max="23.95" step="0.1" value="${liveHour.toFixed(2)}" data-hour-slider />
      <div class="toggle-row" style="padding:4px 0 0;">
        <div class="toggle-label">
          <strong>Siklus Siang–Malam Otomatis</strong>
          <span>Jam berjalan otomatis selama simulasi</span>
        </div>
        <button class="switch" role="switch" aria-checked="${dayNightCycle}" data-cycle-toggle></button>
      </div>
    </div>
  `;

  const closeBtn = wrap.querySelector<HTMLButtonElement>('[data-close]')!;
  const presetsRow = wrap.querySelector<HTMLDivElement>('[data-presets]')!;
  const canvas = wrap.querySelector<HTMLCanvasElement>('[data-curve-canvas]')!;
  const hourVal = wrap.querySelector<HTMLSpanElement>('[data-hour-val]')!;
  const hourSlider = wrap.querySelector<HTMLInputElement>('[data-hour-slider]')!;
  const cycleToggle = wrap.querySelector<HTMLButtonElement>('[data-cycle-toggle]')!;

  closeBtn.addEventListener('click', () => opts.onClose());

  // Render preset chips
  const presetIds: Exclude<TrafficCurvePresetId, 'custom'>[] = [
    'balanced',
    'rush_hour',
    'quiet_town',
    'constant',
  ];

  const renderPresetButtons = (): void => {
    presetsRow.innerHTML = '';
    for (const pid of presetIds) {
      const info = TRAFFIC_CURVE_PRESETS[pid];
      const btn = document.createElement('button');
      btn.className = `btn btn-sm ${curve.presetId === pid ? 'btn-primary' : 'btn-subtle'}`;
      btn.textContent = info.name;
      btn.title = info.description;
      btn.addEventListener('click', () => {
        curve = { presetId: pid, points: getPresetCurvePoints(pid) };
        opts.onChangeCurve({ presetId: curve.presetId, points: [...curve.points] });
        renderPresetButtons();
        drawCurve();
        updateHourLabel();
      });
      presetsRow.appendChild(btn);
    }
  };

  const updateHourLabel = (): void => {
    const mult = evaluateTrafficCurve(curve, liveHour);
    hourVal.textContent = `${formatGameTime(liveHour)} (${mult.toFixed(2)}×)`;
  };

  hourSlider.addEventListener('input', () => {
    liveHour = parseFloat(hourSlider.value);
    opts.onChangeHour(liveHour);
    updateHourLabel();
    drawCurve();
  });

  cycleToggle.addEventListener('click', () => {
    dayNightCycle = !dayNightCycle;
    cycleToggle.setAttribute('aria-checked', String(dayNightCycle));
    opts.onToggleCycle(dayNightCycle);
  });

  // Canvas drawing & pointer dragging
  const padL = 28;
  const padR = 14;
  const padT = 16;
  const padB = 24;
  const maxMult = 2.5;
  let dragIdx: number | null = null;

  const drawCurve = (): void => {
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(240, rect.width || 420);
    const h = Math.max(120, rect.height || 160);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.floor(w * dpr);
    canvas.height = Math.floor(h * dpr);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, w, h);

    const plotW = w - padL - padR;
    const plotH = h - padT - padB;
    const isNight = document.documentElement.getAttribute('data-theme') === 'night';

    // Horizontal guide lines (0.5x, 1.0x, 2.0x)
    ctx.font = '600 10px "JetBrains Mono", monospace';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (const val of [0.5, 1.0, 1.5, 2.0]) {
      const y = padT + plotH * (1 - val / maxMult);
      ctx.strokeStyle = isNight ? 'rgba(255,255,255,0.08)' : 'rgba(31,39,45,0.08)';
      ctx.lineWidth = val === 1.0 ? 1.2 : 1;
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(w - padR, y);
      ctx.stroke();

      ctx.fillStyle = isNight ? 'rgba(200,212,222,0.65)' : 'rgba(84,96,104,0.75)';
      ctx.fillText(`${val.toFixed(1)}×`, padL - 5, y);
    }

    // Hour axis ticks
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (const hr of [0, 6, 12, 18, 24]) {
      const x = padL + (hr / 24) * plotW;
      ctx.fillStyle = isNight ? 'rgba(200,212,222,0.65)' : 'rgba(84,96,104,0.75)';
      ctx.fillText(`${String(hr % 24).padStart(2, '0')}:00`, x, h - padB + 6);
    }

    // Filled smooth area under curve
    ctx.beginPath();
    const samples = 96;
    for (let i = 0; i <= samples; i++) {
      const hr = (i / samples) * 24;
      const mult = evaluateTrafficCurve(curve, hr);
      const x = padL + (hr / 24) * plotW;
      const y = padT + plotH * (1 - clamp(mult, 0, maxMult) / maxMult);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.lineTo(padL + plotW, padT + plotH);
    ctx.lineTo(padL, padT + plotH);
    ctx.closePath();

    const grad = ctx.createLinearGradient(0, padT, 0, padT + plotH);
    grad.addColorStop(0, isNight ? 'rgba(77, 166, 147, 0.42)' : 'rgba(46, 107, 94, 0.34)');
    grad.addColorStop(1, 'rgba(46, 107, 94, 0.02)');
    ctx.fillStyle = grad;
    ctx.fill();

    // Curve stroke
    ctx.beginPath();
    for (let i = 0; i <= samples; i++) {
      const hr = (i / samples) * 24;
      const mult = evaluateTrafficCurve(curve, hr);
      const x = padL + (hr / 24) * plotW;
      const y = padT + plotH * (1 - clamp(mult, 0, maxMult) / maxMult);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = isNight ? '#4DA693' : '#2E6B5E';
    ctx.lineWidth = 2.4;
    ctx.stroke();

    // Current time vertical marker
    const curX = padL + (((liveHour % 24) + 24) % 24) / 24 * plotW;
    const curY = padT + plotH * (1 - clamp(evaluateTrafficCurve(curve, liveHour), 0, maxMult) / maxMult);
    ctx.strokeStyle = '#C96F40';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(curX, padT);
    ctx.lineTo(curX, padT + plotH);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.fillStyle = '#C96F40';
    ctx.beginPath();
    ctx.arc(curX, curY, 4.5, 0, Math.PI * 2);
    ctx.fill();

    // 12 Draggable control points
    for (let i = 0; i < curve.points.length; i++) {
      const x = padL + ((i * 2) / 24) * plotW;
      const y = padT + plotH * (1 - clamp(curve.points[i], 0.1, maxMult) / maxMult);
      const active = dragIdx === i;
      ctx.fillStyle = active ? '#C96F40' : '#FFFFFF';
      ctx.strokeStyle = isNight ? '#4DA693' : '#2E6B5E';
      ctx.lineWidth = active ? 2.5 : 2;
      ctx.beginPath();
      ctx.arc(x, y, active ? 6.2 : 4.8, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    ctx.restore();
  };

  const getPointerLocal = (e: PointerEvent): { x: number; y: number; w: number; h: number } => {
    const rect = canvas.getBoundingClientRect();
    return {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
      w: Math.max(1, rect.width),
      h: Math.max(1, rect.height),
    };
  };

  canvas.addEventListener('pointerdown', (e) => {
    const { x, y, w, h } = getPointerLocal(e);
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;
    let best = -1;
    let bestD = 24;
    for (let i = 0; i < curve.points.length; i++) {
      const px = padL + ((i * 2) / 24) * plotW;
      const py = padT + plotH * (1 - clamp(curve.points[i], 0.1, maxMult) / maxMult);
      const d = Math.hypot(x - px, y - py);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    if (best !== -1) {
      dragIdx = best;
      try {
        canvas.setPointerCapture(e.pointerId);
      } catch {
        // ignore
      }
      drawCurve();
    }
  });

  canvas.addEventListener('pointermove', (e) => {
    if (dragIdx === null) return;
    const { y, h } = getPointerLocal(e);
    const plotH = h - padT - padB;
    const val = clamp((1 - (y - padT) / plotH) * maxMult, 0.1, maxMult);
    curve.points[dragIdx] = Math.round(val * 20) / 20;
    curve.presetId = 'custom';
    opts.onChangeCurve({ presetId: 'custom', points: [...curve.points] });
    renderPresetButtons();
    updateHourLabel();
    drawCurve();
  });

  const endDrag = (): void => {
    if (dragIdx !== null) {
      dragIdx = null;
      drawCurve();
    }
  };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);

  renderPresetButtons();
  requestAnimationFrame(drawCurve);

  return {
    element: wrap,
    updateLiveHour: (hour: number) => {
      liveHour = hour;
      if (document.activeElement !== hourSlider) {
        hourSlider.value = liveHour.toFixed(2);
      }
      updateHourLabel();
      drawCurve();
    },
  };
}
