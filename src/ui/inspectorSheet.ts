import { PROP_SPECS } from '../core/propsCatalog';
import {
  CompiledRoadGraph,
  computeDestinationProbabilities,
} from '../core/roadGraph';
import { ROAD_PRESET_ORDER, ROAD_PRESETS } from '../core/roadPresets';
import type {
  CreativeTool,
  GamePhase,
  RoadPresetId,
  SelectionState,
  SignalMode,
  VehicleMixPresetId,
  WorldData,
} from '../core/types';
import { ExpandDirection, WorldManager } from '../core/worldManager';
import { evaluateTrafficCurve } from '../sim/timeAndWeather';
import { TrafficEngine } from '../sim/trafficEngine';
import { VEHICLE_MIX_ORDER, VEHICLE_MIX_PRESETS } from '../sim/vehicles';
import { ICONS } from './icons';
import { escapeHtml } from './toast';

export interface InspectorCallbacks {
  onClose: () => void;
  onExpandMap: (dir: ExpandDirection, amount: number) => void;
  onFollowVehicle: (vehicleId: string | null) => void;
  onDeleteSelection: () => void;
  onAfterMutate: () => void;
}

export interface InspectorRenderParams {
  world: WorldData;
  worldManager: WorldManager;
  graph: CompiledRoadGraph;
  traffic: TrafficEngine;
  phase: GamePhase;
  tool: CreativeTool;
  selection: SelectionState;
  followedVehicleId: string | null;
  expandStepMeters: number;
  onChangeExpandStep: (meters: number) => void;
  callbacks: InspectorCallbacks;
}

/**
 * Renders the right-side Inspector Panel (desktop) / Bottom Sheet (mobile)
 * for whichever entity is currently selected, or the Map Expansion panel.
 */
export function buildInspectorElement(params: InspectorRenderParams): HTMLElement | null {
  const {
    world,
    worldManager,
    graph,
    traffic,
    phase,
    tool,
    selection,
    followedVehicleId,
    callbacks,
  } = params;

  // Show Map Expansion panel when Expand tool is active and nothing specific selected
  if (phase === 'creative' && tool === 'expand' && selection.type === 'none') {
    return buildExpandInspector(params);
  }

  if (selection.type === 'none' || !selection.id) return null;

  const panel = document.createElement('aside');
  panel.className = `inspector-panel glass-strong ${phase === 'live' ? 'inspector-live' : ''}`;

  if (selection.type === 'node') {
    const node = graph.nodeMap.get(selection.id);
    if (!node) return null;
    const portal = graph.portals.get(node.id);
    const degree = graph.nodeDegree.get(node.id) ?? 0;
    const isPortal = Boolean(portal && (portal.isSpawn || portal.isDestination));
    const timeMult = evaluateTrafficCurve(
      world.settings.trafficCurve,
      world.settings.timeOfDay,
    );

    const roleLabel =
      portal?.isSpawn && portal?.isDestination
        ? 'Portal Awal & Tujuan'
        : portal?.isSpawn
          ? 'Portal Awal (Spawn)'
          : portal?.isDestination
            ? 'Portal Tujuan'
            : degree >= 3
              ? 'Persimpangan Jalan'
              : 'Titik Sambung Jalan';

    const kickerClass =
      portal?.isSpawn && !portal?.isDestination
        ? 'kicker-spawn'
        : portal?.isDestination && !portal?.isSpawn
          ? 'kicker-dest'
          : '';

    panel.innerHTML = `
      <div class="inspector-handle"></div>
      <div class="inspector-header">
        <div class="inspector-title-group">
          <span class="inspector-kicker ${kickerClass}">${roleLabel}</span>
          <h3 class="inspector-title">${escapeHtml(node.portal.name)}</h3>
        </div>
        <button class="btn btn-subtle btn-icon" data-close aria-label="Tutup">${ICONS.close}</button>
      </div>
      <div class="inspector-body" data-body></div>
    `;

    panel.querySelector('[data-close]')!.addEventListener('click', callbacks.onClose);
    const body = panel.querySelector<HTMLDivElement>('[data-body]')!;

    // Editable portal name
    if (isPortal) {
      const nameSec = document.createElement('div');
      nameSec.className = 'inspector-section';
      nameSec.innerHTML = `
        <div class="section-label"><span>Nama Gerbang / Titik</span></div>
        <input type="text" class="input-field" maxlength="28" value="${escapeHtml(node.portal.name)}" data-portal-name />
      `;
      const nameInput = nameSec.querySelector<HTMLInputElement>('[data-portal-name]')!;
      nameInput.addEventListener('change', () => {
        const val = nameInput.value.trim();
        if (val) {
          worldManager.updateNode(node.id, { portal: { name: val } });
          callbacks.onAfterMutate();
        }
      });
      body.appendChild(nameSec);
    }

    // Spawn Intensity Controls
    if (portal?.isSpawn) {
      const effectiveRate = Math.round(node.portal.spawnIntensity * timeMult);
      const spawnSec = document.createElement('div');
      spawnSec.className = 'inspector-section';
      spawnSec.innerHTML = `
        <div class="section-label">
          <span>Intensitas Spawn</span>
          <span class="section-value" data-spawn-val>${node.portal.spawnIntensity} kend/mnt</span>
        </div>
        <input type="range" class="range-slider slider-spawn" min="0" max="100" step="2" value="${node.portal.spawnIntensity}" data-spawn-slider />
        <p class="help-note" data-spawn-eff>Efektif saat ini (${timeMult.toFixed(2)}× jam): <strong>${effectiveRate} kend/mnt</strong></p>
      `;

      const slider = spawnSec.querySelector<HTMLInputElement>('[data-spawn-slider]')!;
      const valLabel = spawnSec.querySelector<HTMLSpanElement>('[data-spawn-val]')!;
      const effLabel = spawnSec.querySelector<HTMLParagraphElement>('[data-spawn-eff]')!;

      slider.addEventListener('input', () => {
        const v = Number(slider.value);
        valLabel.textContent = `${v} kend/mnt`;
        effLabel.innerHTML = `Efektif saat ini (${timeMult.toFixed(2)}× jam): <strong>${Math.round(v * timeMult)} kend/mnt</strong>`;
        worldManager.updateNode(node.id, { portal: { spawnIntensity: v } }, false);
        callbacks.onAfterMutate();
      });

      // Per-outgoing-lane multipliers if multiple outgoing lanes exist
      if (portal.outgoingLaneIds.length > 1) {
        const laneTitle = document.createElement('div');
        laneTitle.className = 'section-label';
        laneTitle.style.marginTop = '6px';
        laneTitle.innerHTML = `<span>Intensitas Per Lajur Keluar (${portal.outgoingLaneIds.length})</span>`;
        spawnSec.appendChild(laneTitle);

        const laneList = document.createElement('div');
        laneList.className = 'lane-list';
        for (let i = 0; i < portal.outgoingLaneIds.length; i++) {
          const curMult = node.portal.laneSpawnMultipliers[i] ?? 1;
          const row = document.createElement('div');
          row.className = 'lane-slider-row';
          row.innerHTML = `
            <span class="lane-tag">Lajur ${i + 1}</span>
            <input type="range" class="range-slider slider-spawn" min="0" max="2" step="0.1" value="${curMult}" />
            <span class="mono" style="text-align:right;font-weight:700;">${curMult.toFixed(1)}×</span>
          `;
          const inp = row.querySelector<HTMLInputElement>('input')!;
          const out = row.querySelector<HTMLSpanElement>('.mono')!;
          inp.addEventListener('input', () => {
            const mv = parseFloat(inp.value);
            out.textContent = `${mv.toFixed(1)}×`;
            const arr = [...node.portal.laneSpawnMultipliers];
            while (arr.length <= i) arr.push(1);
            arr[i] = mv;
            worldManager.updateNode(node.id, { portal: { laneSpawnMultipliers: arr } }, false);
            callbacks.onAfterMutate();
          });
          laneList.appendChild(row);
        }
        spawnSec.appendChild(laneList);
      }

      // Vehicle Mix selector
      const mixWrap = document.createElement('div');
      mixWrap.style.marginTop = '8px';
      mixWrap.innerHTML = `
        <div class="section-label" style="margin-bottom:6px;"><span>Variasi Kendaraan</span></div>
        <select class="select-field" data-mix-select>
          ${VEHICLE_MIX_ORDER.map(
            (id) =>
              `<option value="${id}" ${node.portal.vehicleMixPreset === id ? 'selected' : ''}>${VEHICLE_MIX_PRESETS[id].name}</option>`,
          ).join('')}
        </select>
        <p class="help-note" style="margin-top:4px;" data-mix-desc>${VEHICLE_MIX_PRESETS[node.portal.vehicleMixPreset].description}</p>
      `;
      const select = mixWrap.querySelector<HTMLSelectElement>('[data-mix-select]')!;
      const mixDesc = mixWrap.querySelector<HTMLParagraphElement>('[data-mix-desc]')!;
      select.addEventListener('change', () => {
        const nextMix = select.value as VehicleMixPresetId;
        mixDesc.textContent = VEHICLE_MIX_PRESETS[nextMix].description;
        worldManager.updateNode(node.id, { portal: { vehicleMixPreset: nextMix } });
        callbacks.onAfterMutate();
      });
      spawnSec.appendChild(mixWrap);

      // Reachable destinations live probability distribution
      const chances = computeDestinationProbabilities(graph, node.id);
      const destListWrap = document.createElement('div');
      destListWrap.style.marginTop = '8px';
      if (chances.length === 0) {
        destListWrap.innerHTML = `<p class="help-note" style="color:var(--accent-warm);">Belum ada titik tujuan yang terhubung dari lajur keluar ini.</p>`;
      } else {
        destListWrap.innerHTML = `
          <div class="section-label" style="margin-bottom:6px;"><span>Distribusi Tujuan Kendaraan</span></div>
          <div class="prob-list">
            ${chances
              .map(
                (c) => `
              <div class="prob-item">
                <div class="prob-item-head">
                  <span>${escapeHtml(c.name)} <small style="opacity:0.7">(${c.distanceMeters} m)</small></span>
                  <span class="mono">${Math.round(c.probability * 100)}%</span>
                </div>
                <div class="prob-bar-bg">
                  <div class="prob-bar-fill" style="width:${Math.max(2, Math.round(c.probability * 100))}%"></div>
                </div>
              </div>`,
              )
              .join('')}
          </div>
        `;
      }
      spawnSec.appendChild(destListWrap);
      body.appendChild(spawnSec);
    }

    // Destination Weight Controls
    if (portal?.isDestination) {
      const destSec = document.createElement('div');
      destSec.className = 'inspector-section';
      destSec.innerHTML = `
        <div class="section-label">
          <span>Bobot Tujuan Akhir</span>
          <span class="section-value" data-dest-val>${node.portal.destinationWeight}</span>
        </div>
        <input type="range" class="range-slider slider-warm" min="0" max="100" step="5" value="${node.portal.destinationWeight}" data-dest-slider />
        <p class="help-note">Semakin tinggi bobotnya, semakin banyak kendaraan dari seluruh portal awal yang memilih tujuan ke gerbang ini.</p>
      `;
      const slider = destSec.querySelector<HTMLInputElement>('[data-dest-slider]')!;
      const valLabel = destSec.querySelector<HTMLSpanElement>('[data-dest-val]')!;
      slider.addEventListener('input', () => {
        const w = Number(slider.value);
        valLabel.textContent = String(w);
        worldManager.updateNode(node.id, { portal: { destinationWeight: w } }, false);
        callbacks.onAfterMutate();
      });
      body.appendChild(destSec);
    }

    // Traffic Signal Controls for intersections (degree >= 3)
    if (degree >= 3) {
      const sigSec = document.createElement('div');
      sigSec.className = 'inspector-section';
      sigSec.innerHTML = `
        <div class="section-label"><span>Pengaturan Persimpangan</span></div>
        <div class="segmented" data-sig-mode>
          <button class="segmented-btn ${node.signalMode === 'auto' ? 'active' : ''}" data-mode="auto">Otomatis</button>
          <button class="segmented-btn ${node.signalMode === 'traffic_light' ? 'active' : ''}" data-mode="traffic_light">Lampu</button>
          <button class="segmented-btn ${node.signalMode === 'none' ? 'active' : ''}" data-mode="none">Prioritas</button>
        </div>
        <div class="section-label" style="margin-top:6px;">
          <span>Durasi Lampu Hijau</span>
          <span class="section-value" data-green-val>${node.signalGreenSec} dtk</span>
        </div>
        <input type="range" class="range-slider" min="6" max="32" step="1" value="${node.signalGreenSec}" data-green-slider />
      `;

      sigSec.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const mode = btn.dataset.mode as SignalMode;
          worldManager.updateNode(node.id, { signalMode: mode });
          callbacks.onAfterMutate();
        });
      });

      const greenSlider = sigSec.querySelector<HTMLInputElement>('[data-green-slider]')!;
      const greenVal = sigSec.querySelector<HTMLSpanElement>('[data-green-val]')!;
      greenSlider.addEventListener('input', () => {
        const sec = Number(greenSlider.value);
        greenVal.textContent = `${sec} dtk`;
        worldManager.updateNode(node.id, { signalGreenSec: sec }, false);
        callbacks.onAfterMutate();
      });
      body.appendChild(sigSec);
    }

    if (phase === 'creative') {
      const actSec = document.createElement('div');
      actSec.className = 'inspector-section';
      actSec.innerHTML = `
        <button class="btn btn-danger-soft" data-del>${ICONS.trash}<span>Hapus Titik & Jalan Terhubung</span></button>
      `;
      actSec.querySelector('[data-del]')!.addEventListener('click', callbacks.onDeleteSelection);
      body.appendChild(actSec);
    }

    return panel;
  }

  if (selection.type === 'segment') {
    const seg = graph.segmentMap.get(selection.id);
    if (!seg) return null;
    const preset = ROAD_PRESETS[seg.presetId];
    const meta = graph.segmentMeta.get(seg.id);
    const lengthM = Math.round(meta?.centerline.totalLength ?? 0);

    panel.innerHTML = `
      <div class="inspector-handle"></div>
      <div class="inspector-header">
        <div class="inspector-title-group">
          <span class="inspector-kicker">Segmen Jalan • ${lengthM} m</span>
          <h3 class="inspector-title">${preset.name}</h3>
        </div>
        <button class="btn btn-subtle btn-icon" data-close aria-label="Tutup">${ICONS.close}</button>
      </div>
      <div class="inspector-body" data-body></div>
    `;

    panel.querySelector('[data-close]')!.addEventListener('click', callbacks.onClose);
    const body = panel.querySelector<HTMLDivElement>('[data-body]')!;

    // Speed Limit Slider
    const speedSec = document.createElement('div');
    speedSec.className = 'inspector-section';
    speedSec.innerHTML = `
      <div class="section-label">
        <span>Batas Kecepatan Jalan</span>
        <span class="section-value" data-spd-val>${seg.speedLimitKmh} km/jam</span>
      </div>
      <input type="range" class="range-slider" min="20" max="120" step="5" value="${seg.speedLimitKmh}" data-spd-slider />
      <p class="help-note">Kendaraan otomatis menyesuaikan laju dengan batas kecepatan dan tikungan jalan.</p>
    `;
    const spdSlider = speedSec.querySelector<HTMLInputElement>('[data-spd-slider]')!;
    const spdVal = speedSec.querySelector<HTMLSpanElement>('[data-spd-val]')!;
    spdSlider.addEventListener('input', () => {
      const kmh = Number(spdSlider.value);
      spdVal.textContent = `${kmh} km/jam`;
      worldManager.updateSegment(seg.id, { speedLimitKmh: kmh }, false);
      callbacks.onAfterMutate();
    });
    body.appendChild(speedSec);

    if (phase === 'creative') {
      // Road Preset Switcher
      const presetSec = document.createElement('div');
      presetSec.className = 'inspector-section';
      presetSec.innerHTML = `
        <div class="section-label"><span>Tipe & Jumlah Lajur</span></div>
        <select class="select-field" data-preset-sel>
          ${ROAD_PRESET_ORDER.map(
            (id) =>
              `<option value="${id}" ${seg.presetId === id ? 'selected' : ''}>${ROAD_PRESETS[id].name}</option>`,
          ).join('')}
        </select>
        <div style="display:flex;gap:8px;margin-top:4px;">
          ${
            preset.backwardLanes === 0
              ? `<button class="btn btn-subtle btn-sm" style="flex:1;" data-rev>${ICONS.swap}<span>Balik Arah</span></button>`
              : ''
          }
          <button class="btn btn-subtle btn-sm" style="flex:1;" data-straighten>${ICONS.straight}<span>Luruskan</span></button>
        </div>
        <p class="help-note">Seret titik lingkaran hijau di tengah jalan pada kanvas untuk melengkungkan jalan.</p>
      `;

      const sel = presetSec.querySelector<HTMLSelectElement>('[data-preset-sel]')!;
      sel.addEventListener('change', () => {
        const nextId = sel.value as RoadPresetId;
        worldManager.updateSegment(seg.id, {
          presetId: nextId,
          speedLimitKmh: ROAD_PRESETS[nextId].defaultSpeedKmh,
          decor: { ...ROAD_PRESETS[nextId].defaultDecor },
        });
        callbacks.onAfterMutate();
      });

      presetSec.querySelector('[data-rev]')?.addEventListener('click', () => {
        worldManager.reverseSegment(seg.id);
        callbacks.onAfterMutate();
      });

      presetSec.querySelector('[data-straighten]')?.addEventListener('click', () => {
        const a = graph.nodeMap.get(seg.startNodeId);
        const b = graph.nodeMap.get(seg.endNodeId);
        if (a && b) {
          worldManager.updateSegment(seg.id, {
            controlX: (a.x + b.x) * 0.5,
            controlY: (a.y + b.y) * 0.5,
          });
          callbacks.onAfterMutate();
        }
      });
      body.appendChild(presetSec);

      // Roadside Decor Toggles
      const decorSec = document.createElement('div');
      decorSec.className = 'inspector-section';
      decorSec.innerHTML = `<div class="section-label"><span>Hiasan Sepanjang Jalan</span></div>`;

      const toggles: { key: keyof typeof seg.decor; label: string; sub: string; show?: boolean }[] = [
        { key: 'sidewalks', label: 'Trotoar Pejalan Kaki', sub: 'Tepian batu di sisi jalan', show: preset.sidewalkWidth > 0 },
        { key: 'streetLights', label: 'Lampu Penerangan Jalan', sub: 'Menyala hangat otomatis saat malam', show: true },
        { key: 'roadsideTrees', label: 'Pohon Peneduh Tepi', sub: 'Deretan pohon sepanjang koridor', show: true },
        { key: 'crosswalks', label: 'Zebra Cross Persimpangan', sub: 'Marka penyeberangan di simpang', show: true },
        { key: 'medianTrees', label: 'Tanaman Median Tengah', sub: 'Hiasan hijau di pulau tengah', show: preset.medianWidth >= 1.8 },
      ];

      for (const item of toggles) {
        if (!item.show) continue;
        const row = document.createElement('div');
        row.className = 'toggle-row';
        row.innerHTML = `
          <div class="toggle-label"><strong>${item.label}</strong><span>${item.sub}</span></div>
          <button class="switch" role="switch" aria-checked="${seg.decor[item.key]}"></button>
        `;
        const sw = row.querySelector<HTMLButtonElement>('.switch')!;
        sw.addEventListener('click', () => {
          const next = !seg.decor[item.key];
          sw.setAttribute('aria-checked', String(next));
          worldManager.updateSegment(seg.id, { decor: { [item.key]: next } });
          callbacks.onAfterMutate();
        });
        decorSec.appendChild(row);
      }
      body.appendChild(decorSec);

      const delSec = document.createElement('div');
      delSec.className = 'inspector-section';
      delSec.innerHTML = `<button class="btn btn-danger-soft" data-del>${ICONS.trash}<span>Hapus Segmen Jalan</span></button>`;
      delSec.querySelector('[data-del]')!.addEventListener('click', callbacks.onDeleteSelection);
      body.appendChild(delSec);
    }

    return panel;
  }

  if (selection.type === 'prop') {
    const prop = world.props.find((p) => p.id === selection.id);
    if (!prop) return null;
    const spec = PROP_SPECS[prop.kind];

    panel.innerHTML = `
      <div class="inspector-handle"></div>
      <div class="inspector-header">
        <div class="inspector-title-group">
          <span class="inspector-kicker">Hiasan Lingkungan</span>
          <h3 class="inspector-title">${spec.name}</h3>
        </div>
        <button class="btn btn-subtle btn-icon" data-close aria-label="Tutup">${ICONS.close}</button>
      </div>
      <div class="inspector-body" data-body></div>
    `;
    panel.querySelector('[data-close]')!.addEventListener('click', callbacks.onClose);
    const body = panel.querySelector<HTMLDivElement>('[data-body]')!;

    const ctrlSec = document.createElement('div');
    ctrlSec.className = 'inspector-section';
    ctrlSec.innerHTML = `
      <div class="section-label">
        <span>Skala Ukuran</span>
        <span class="section-value" data-scale-val>${Math.round(prop.scale * 100)}%</span>
      </div>
      <input type="range" class="range-slider" min="0.7" max="1.45" step="0.05" value="${prop.scale.toFixed(2)}" data-scale-slider />
      <div style="display:flex;gap:8px;margin-top:6px;">
        <button class="btn btn-subtle" style="flex:1;" data-rot>${ICONS.rotate}<span>Putar 45°</span></button>
        <button class="btn btn-danger-soft" data-del>${ICONS.trash}<span>Hapus</span></button>
      </div>
    `;

    const sSlider = ctrlSec.querySelector<HTMLInputElement>('[data-scale-slider]')!;
    const sVal = ctrlSec.querySelector<HTMLSpanElement>('[data-scale-val]')!;
    sSlider.addEventListener('input', () => {
      const sc = parseFloat(sSlider.value);
      sVal.textContent = `${Math.round(sc * 100)}%`;
      worldManager.updateProp(prop.id, { scale: sc }, false);
      callbacks.onAfterMutate();
    });
    ctrlSec.querySelector('[data-rot]')!.addEventListener('click', () => {
      worldManager.updateProp(prop.id, { rotation: prop.rotation + Math.PI / 4 });
      callbacks.onAfterMutate();
    });
    ctrlSec.querySelector('[data-del]')!.addEventListener('click', callbacks.onDeleteSelection);
    body.appendChild(ctrlSec);

    return panel;
  }

  if (selection.type === 'vehicle') {
    const v = traffic.getVehicleById(selection.id);
    if (!v) return null;
    const originName = graph.nodeMap.get(v.originNodeId)?.portal.name ?? 'Portal Awal';
    const isFollowing = followedVehicleId === v.id;
    const statusText =
      v.speed < 0.8 ? 'Berhenti / Menunggu' : v.braking ? 'Mengerem' : 'Melaju Lancar';

    panel.innerHTML = `
      <div class="inspector-handle"></div>
      <div class="inspector-header">
        <div class="inspector-title-group">
          <span class="inspector-kicker">Kendaraan Aktif</span>
          <h3 class="inspector-title">${escapeHtml(v.name)}</h3>
        </div>
        <button class="btn btn-subtle btn-icon" data-close aria-label="Tutup">${ICONS.close}</button>
      </div>
      <div class="inspector-body">
        <div class="inspector-section">
          <div class="section-label"><span>Kecepatan Saat Ini</span><span class="section-value" data-veh-speed>${Math.round(v.speed * 3.6)} km/jam</span></div>
          <div class="section-label"><span>Status</span><span class="section-value" data-veh-status>${statusText}</span></div>
          <div class="section-label"><span>Asal</span><span style="font-size:12px;font-weight:700;">${escapeHtml(originName)}</span></div>
          <div class="section-label"><span>Tujuan Akhir</span><span style="font-size:12px;font-weight:700;color:var(--accent-warm);">${escapeHtml(v.destinationName)}</span></div>
        </div>
        <div class="inspector-section">
          <button class="btn ${isFollowing ? 'btn-warm' : 'btn-primary'}" data-follow>
            ${ICONS.target}<span>${isFollowing ? 'Berhenti Mengikuti' : 'Ikuti Kamera'}</span>
          </button>
        </div>
      </div>
    `;

    panel.querySelector('[data-close]')!.addEventListener('click', () => {
      callbacks.onFollowVehicle(null);
      callbacks.onClose();
    });
    panel.querySelector('[data-follow]')!.addEventListener('click', () => {
      callbacks.onFollowVehicle(isFollowing ? null : v.id);
    });
    return panel;
  }

  return null;
}

function buildExpandInspector(params: InspectorRenderParams): HTMLElement {
  const { world, expandStepMeters, onChangeExpandStep, callbacks } = params;
  const w = Math.round(world.bounds.maxX - world.bounds.minX);
  const h = Math.round(world.bounds.maxY - world.bounds.minY);

  const panel = document.createElement('aside');
  panel.className = 'inspector-panel glass-strong';
  panel.innerHTML = `
    <div class="inspector-handle"></div>
    <div class="inspector-header">
      <div class="inspector-title-group">
        <span class="inspector-kicker">Ekspansi Lahan</span>
        <h3 class="inspector-title">Lebarkan Map Bebas</h3>
      </div>
      <button class="btn btn-subtle btn-icon" data-close aria-label="Tutup">${ICONS.close}</button>
    </div>
    <div class="inspector-body">
      <div class="inspector-section">
        <div class="section-label">
          <span>Ukuran Lahan Saat Ini</span>
          <span class="section-value">${w} × ${h} m</span>
        </div>
        <div class="section-label" style="margin-top:4px;"><span>Besaran Tambahan</span></div>
        <div class="segmented" data-step-seg>
          <button class="segmented-btn ${expandStepMeters === 80 ? 'active' : ''}" data-step="80">+80 m</button>
          <button class="segmented-btn ${expandStepMeters === 120 ? 'active' : ''}" data-step="120">+120 m</button>
          <button class="segmented-btn ${expandStepMeters === 200 ? 'active' : ''}" data-step="200">+200 m</button>
        </div>
      </div>

      <div class="inspector-section">
        <div class="expand-compass">
          <div></div>
          <button class="btn btn-subtle btn-sm" data-dir="north">+ Utara</button>
          <div></div>
          <button class="btn btn-subtle btn-sm" data-dir="west">+ Barat</button>
          <div class="expand-center-info mono">${w}×${h}</div>
          <button class="btn btn-subtle btn-sm" data-dir="east">+ Timur</button>
          <div></div>
          <button class="btn btn-subtle btn-sm" data-dir="south">+ Selatan</button>
          <div></div>
        </div>
        <button class="btn btn-primary" style="margin-top:6px;" data-dir="all">${ICONS.expand}<span>Lebarkan Semua Sisi (+${expandStepMeters} m)</span></button>
        <p class="help-note">Anda juga bisa langsung mengetuk tombol <strong>+ Lebarkan</strong> di keempat tepi lahan pada kanvas.</p>
      </div>
    </div>
  `;

  panel.querySelector('[data-close]')!.addEventListener('click', callbacks.onClose);
  panel.querySelectorAll<HTMLButtonElement>('[data-step]').forEach((b) => {
    b.addEventListener('click', () => onChangeExpandStep(Number(b.dataset.step)));
  });
  panel.querySelectorAll<HTMLButtonElement>('[data-dir]').forEach((b) => {
    b.addEventListener('click', () =>
      callbacks.onExpandMap(b.dataset.dir as ExpandDirection, expandStepMeters),
    );
  });

  return panel;
}
