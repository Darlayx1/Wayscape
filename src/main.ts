import './styles/tokens.css';
import './styles/base.css';
import './styles/components.css';
import './styles/mobile.css';

import { SoundEngine } from './audio/soundEngine';
import { dist, lerpVec, rightNormal, normalize, sub } from './core/math';
import { getPropsByCategory, PROP_CATEGORIES, PROP_SPECS } from './core/propsCatalog';
import { CompiledRoadGraph, compileRoadGraph } from './core/roadGraph';
import { ROAD_PRESET_ORDER, ROAD_PRESETS } from './core/roadPresets';
import {
  createMenuDioramaWorld,
  createWorldFromTemplate,
  StarterTemplateId,
} from './core/starterWorlds';
import type {
  AppPreferences,
  CreativeTool,
  DrivingSide,
  GamePhase,
  GameScreen,
  PropCategory,
  PropKind,
  RoadDrawShape,
  RoadPresetId,
  SelectionState,
  Vec2,
  WeatherType,
  WorldData,
  WorldSummary,
} from './core/types';
import { ExpandDirection, WorldManager } from './core/worldManager';
import { CameraController } from './input/cameraController';
import { GestureController } from './input/gestureController';
import {
  CanvasRenderer,
  hitTestExpandHandle,
  PropPlacePreview,
  RoadBuildPreview,
} from './render/canvasRenderer';
import {
  formatGameTime,
  getTimePhaseLabel,
  getWeatherLabel,
} from './sim/timeAndWeather';
import { TrafficEngine } from './sim/trafficEngine';
import {
  loadPreferences,
  savePreferences,
  validateWorldJson,
  WorldStorage,
} from './storage/worldStorage';
import { ICONS } from './ui/icons';
import { buildInspectorElement } from './ui/inspectorSheet';
import { buildMainMenu } from './ui/mainMenu';
import { escapeHtml, showToast } from './ui/toast';
import { createTrafficCurvePopover } from './ui/trafficCurveEditor';

class WayscapeApp {
  private canvas: HTMLCanvasElement;
  private uiRoot: HTMLDivElement;
  private renderer: CanvasRenderer;
  private camera: CameraController;
  private traffic: TrafficEngine;
  private sound: SoundEngine;
  private storage: WorldStorage;
  private worldManager: WorldManager;
  private graph: CompiledRoadGraph;

  private prefs: AppPreferences;
  private worldsList: WorldSummary[] = [];
  private screen: GameScreen = 'menu';
  private phase: GamePhase = 'creative';
  private photoMode = false;

  // Creative tool state
  private tool: CreativeTool = 'select';
  private roadPreset: RoadPresetId = 'twoway_1x1';
  private roadShape: RoadDrawShape = 'straight';
  private propCategory: PropCategory = 'nature';
  private selectedPropKind: PropKind = 'tree_oak';
  private propBrushMode = false;
  private propRotation = 0;
  private expandStepMeters = 100;

  // Live simulation controls
  private simSpeed: 0 | 1 | 2 | 4 = 1;
  private showHeatmap = false;
  private followedVehicleId: string | null = null;
  private curvePopoverOpen = false;
  private curvePopoverHandle: {
    element: HTMLElement;
    updateLiveHour: (h: number) => void;
  } | null = null;

  // Selection & pointer interaction
  private selection: SelectionState = { type: 'none', id: null };
  private dragMode:
    | 'none'
    | 'pan'
    | 'draw_road'
    | 'drag_curve_handle'
    | 'drag_node'
    | 'brush_prop' = 'none';
  private lastScreenPt: Vec2 = { x: 0, y: 0 };
  private hoverWorldPos: Vec2 | null = null;
  private hoveredExpandDir: 'north' | 'south' | 'east' | 'west' | null = null;
  private roadPreview: RoadBuildPreview | null = null;
  private lastBrushPos: Vec2 | null = null;

  // Loop & auto-save timers
  private lastFrameMs = performance.now();
  private elapsedSec = 0;
  private uiLiveTickTimer = 0;
  private autosaveTimer = 0;
  private dirtySinceSave = false;

  // Cached live DOM nodes for smooth 60fps updates without full DOM rebuilds
  private liveTimeEl: HTMLElement | null = null;
  private livePhaseEl: HTMLElement | null = null;
  private liveMultEl: HTMLElement | null = null;
  private liveStatVeh: HTMLElement | null = null;
  private liveStatSpd: HTMLElement | null = null;
  private liveStatFlow: HTMLElement | null = null;
  private liveStatTrips: HTMLElement | null = null;

  constructor() {
    this.canvas = document.getElementById('world-canvas') as HTMLCanvasElement;
    this.uiRoot = document.getElementById('ui-root') as HTMLDivElement;

    this.prefs = loadPreferences();
    this.sound = new SoundEngine();
    this.sound.setEnabled(this.prefs.soundEnabled);
    this.storage = new WorldStorage();
    this.renderer = new CanvasRenderer(this.canvas);
    this.camera = new CameraController();
    this.traffic = new TrafficEngine();

    // Start with live animated Menu Diorama behind Main Menu
    const diorama = createMenuDioramaWorld();
    this.worldManager = new WorldManager(diorama);
    this.graph = compileRoadGraph(this.worldManager.getWorld());
    this.traffic.prewarm(this.worldManager.getWorld(), this.graph, 14);

    this.worldManager.subscribe(() => {
      this.graph = compileRoadGraph(this.worldManager.getWorld());
      if (this.screen === 'world') {
        this.dirtySinceSave = true;
      }
    });

    new GestureController(this.canvas, this.camera, {
      onPrimaryDown: (s, w, btn) => this.onCanvasDown(s, w, btn),
      onPrimaryMove: (s, w, dragging) => this.onCanvasMove(s, w, dragging),
      onPrimaryUp: (s, w, wasTap) => this.onCanvasUp(s, w, wasTap),
      onCancel: () => this.cancelActiveDrag(),
    });

    window.addEventListener('resize', () => this.handleResize());
    window.addEventListener('keydown', (e) => this.handleKeyDown(e));

    this.handleResize();
    this.camera.fitToBounds(
      this.worldManager.getWorld().bounds,
      this.renderer.getSize().width,
      this.renderer.getSize().height,
      true,
    );

    void this.bootstrap();
    requestAnimationFrame((t) => this.loop(t));
  }

  private async bootstrap(): Promise<void> {
    this.worldsList = await this.storage.listWorlds();
    // Seed a welcome starter world on very first visit so players can jump right in
    if (this.worldsList.length === 0) {
      const starter = createWorldFromTemplate('garden_town', 'Kota Taman Nusantara', 'left');
      await this.storage.saveWorld(starter);
      this.worldsList = await this.storage.listWorlds();
    }
    this.renderUI();
  }

  private handleResize(): void {
    this.renderer.resize();
  }

  private loop(nowMs: number): void {
    const dt = Math.min(0.08, Math.max(0.001, (nowMs - this.lastFrameMs) / 1000));
    this.lastFrameMs = nowMs;
    this.elapsedSec += dt;

    const world = this.worldManager.getWorld();

    // Step simulation in Menu Diorama or Live World Phase
    if (this.screen === 'menu') {
      this.traffic.step(world, this.graph, dt * 1.1);
    } else if (this.phase === 'live' && this.simSpeed > 0) {
      this.traffic.step(world, this.graph, dt * this.simSpeed);
    }

    // Update vehicle follow camera
    if (this.screen === 'world' && this.phase === 'live' && this.followedVehicleId) {
      const veh = this.traffic.getVehicleById(this.followedVehicleId);
      if (veh) {
        this.camera.setFollowPoint({ x: veh.x, y: veh.y });
      } else {
        this.followedVehicleId = null;
        this.camera.setFollowPoint(null);
        if (this.selection.type === 'vehicle') {
          this.selection = { type: 'none', id: null };
          this.renderUI();
        }
      }
    }

    this.camera.update(dt, world.bounds);

    // Build prop hover preview if decorating
    let propPreview: PropPlacePreview | null = null;
    if (
      this.screen === 'world' &&
      this.phase === 'creative' &&
      this.tool === 'decorate' &&
      this.hoverWorldPos
    ) {
      propPreview = {
        kind: this.selectedPropKind,
        x: this.hoverWorldPos.x,
        y: this.hoverWorldPos.y,
        rotation: this.propRotation,
        brushMode: this.propBrushMode && PROP_SPECS[this.selectedPropKind].brushCapable,
      };
    }

    const pal = this.renderer.render({
      world,
      graph: this.graph,
      traffic: this.traffic,
      camera: this.camera,
      phase: this.screen === 'menu' ? 'live' : this.phase,
      tool: this.tool,
      selection: this.selection,
      showGrid: this.phase === 'creative',
      showFlowOverlay: this.prefs.showFlowOverlay,
      showHeatmap: this.phase === 'live' && this.showHeatmap,
      isMenuBackground: this.screen === 'menu',
      roadPreview: this.roadPreview,
      propPreview,
      hoverWorldPos: this.hoverWorldPos,
      hoveredExpandDir: this.hoveredExpandDir,
      elapsedSec: this.elapsedSec,
    });

    // Adaptive day/night UI glass theme
    const desiredTheme = pal.isNightUi ? 'night' : 'day';
    if (document.documentElement.getAttribute('data-theme') !== desiredTheme) {
      document.documentElement.setAttribute('data-theme', desiredTheme);
    }

    // Update live telemetry & clock smoothly (~5x/sec)
    if (this.screen === 'world' && this.phase === 'live') {
      this.uiLiveTickTimer += dt;
      if (this.uiLiveTickTimer >= 0.2) {
        this.uiLiveTickTimer = 0;
        this.refreshLiveHudValues();
      }
    }

    // Periodic autosave while inside a world
    if (this.screen === 'world' && this.dirtySinceSave) {
      this.autosaveTimer += dt;
      if (this.autosaveTimer >= 12) {
        this.autosaveTimer = 0;
        void this.saveCurrentWorld(false);
      }
    }

    requestAnimationFrame((t) => this.loop(t));
  }

  private refreshLiveHudValues(): void {
    const world = this.worldManager.getWorld();
    const tel = this.traffic.getTelemetry(world, this.graph);

    if (this.liveTimeEl) this.liveTimeEl.textContent = formatGameTime(world.settings.timeOfDay);
    if (this.livePhaseEl) this.livePhaseEl.textContent = getTimePhaseLabel(world.settings.timeOfDay);
    if (this.liveMultEl) {
      this.liveMultEl.textContent = `${tel.currentSpawnMultiplier.toFixed(1)}×`;
    }
    if (this.liveStatVeh) this.liveStatVeh.textContent = String(tel.activeVehicles);
    if (this.liveStatSpd) this.liveStatSpd.textContent = `${tel.avgSpeedKmh} km/j`;
    if (this.liveStatFlow) this.liveStatFlow.textContent = `${tel.flowScore}%`;
    if (this.liveStatTrips) this.liveStatTrips.textContent = String(tel.completedTrips);

    if (this.curvePopoverHandle) {
      this.curvePopoverHandle.updateLiveHour(world.settings.timeOfDay);
    }

    // Update selected vehicle speed inside inspector without tearing down DOM
    if (this.selection.type === 'vehicle' && this.selection.id) {
      const veh = this.traffic.getVehicleById(this.selection.id);
      if (veh) {
        const spEl = this.uiRoot.querySelector('[data-veh-speed]');
        const stEl = this.uiRoot.querySelector('[data-veh-status]');
        if (spEl) spEl.textContent = `${Math.round(veh.speed * 3.6)} km/jam`;
        if (stEl) {
          stEl.textContent =
            veh.speed < 0.8 ? 'Berhenti / Menunggu' : veh.braking ? 'Mengerem' : 'Melaju Lancar';
        }
      }
    }
  }

  // ============================================================
  // SCREEN & WORLD LIFECYCLE
  // ============================================================

  private async openWorldById(worldId: string, startPhase: GamePhase): Promise<void> {
    const data = await this.storage.loadWorld(worldId);
    if (!data) {
      showToast('Dunia tidak ditemukan.', 'danger');
      return;
    }
    this.enterWorld(data, startPhase);
  }

  private async createAndOpenWorld(
    name: string,
    templateId: StarterTemplateId,
    drivingSide: DrivingSide,
  ): Promise<void> {
    const world = createWorldFromTemplate(templateId, name, drivingSide);
    await this.storage.saveWorld(world);
    this.worldsList = await this.storage.listWorlds();
    this.enterWorld(world, 'creative');
    showToast(`Dunia "${world.name}" berhasil dibuat!`);
  }

  private enterWorld(world: WorldData, startPhase: GamePhase): void {
    this.screen = 'world';
    this.phase = startPhase;
    this.photoMode = false;
    this.tool = 'select';
    this.selection = { type: 'none', id: null };
    this.followedVehicleId = null;
    this.curvePopoverOpen = false;
    this.curvePopoverHandle = null;
    this.dirtySinceSave = false;

    this.worldManager.replaceWorld(world);
    this.graph = compileRoadGraph(this.worldManager.getWorld());
    this.traffic.reset();

    const { width, height } = this.renderer.getSize();
    this.camera.fitToBounds(world.bounds, width, height, true);

    if (startPhase === 'live') {
      this.simSpeed = 1;
      this.traffic.prewarm(this.worldManager.getWorld(), this.graph, 8);
      this.sound.playPhaseStartLive();
    }

    this.updateCanvasCursor();
    this.renderUI();
  }

  private async returnToMainMenu(): Promise<void> {
    await this.saveCurrentWorld(false);
    this.screen = 'menu';
    this.photoMode = false;
    this.selection = { type: 'none', id: null };
    this.followedVehicleId = null;
    this.curvePopoverOpen = false;
    this.curvePopoverHandle = null;
    this.uiRoot.classList.remove('photo-mode-hidden');

    const diorama = createMenuDioramaWorld();
    this.worldManager.replaceWorld(diorama);
    this.graph = compileRoadGraph(this.worldManager.getWorld());
    this.traffic.reset();
    this.traffic.prewarm(this.worldManager.getWorld(), this.graph, 14);

    const { width, height } = this.renderer.getSize();
    this.camera.fitToBounds(diorama.bounds, width, height, true);

    this.worldsList = await this.storage.listWorlds();
    this.updateCanvasCursor();
    this.renderUI();
  }

  private async saveCurrentWorld(notify = true): Promise<void> {
    if (this.screen !== 'world') return;
    const thumb = this.renderer.captureThumbnail();
    await this.storage.saveWorld(this.worldManager.getWorld(), thumb);
    this.dirtySinceSave = false;
    this.worldsList = await this.storage.listWorlds();
    if (notify) {
      showToast('Dunia berhasil disimpan!');
    }
  }

  private setPhase(nextPhase: GamePhase): void {
    if (this.phase === nextPhase) return;
    this.cancelActiveDrag();
    this.phase = nextPhase;
    this.photoMode = false;
    this.curvePopoverOpen = false;
    this.curvePopoverHandle = null;
    this.followedVehicleId = null;
    this.camera.setFollowPoint(null);
    this.selection = { type: 'none', id: null };
    this.uiRoot.classList.remove('photo-mode-hidden');

    if (nextPhase === 'live') {
      const world = this.worldManager.getWorld();
      if (world.segments.length === 0) {
        showToast('Bangun minimal satu jalan terlebih dahulu sebelum memulai dunia!', 'warn');
        this.phase = 'creative';
        return;
      }
      this.simSpeed = 1;
      this.traffic.reset();
      this.traffic.prewarm(world, this.graph, 6);
      this.sound.playPhaseStartLive();
      showToast('Fase Memulai Dunia aktif — lalu lintas hidup!');
    } else {
      this.traffic.reset();
      this.sound.playPhaseCreative();
      showToast('Kembali ke Fase Kreativitas.');
    }

    this.updateCanvasCursor();
    this.renderUI();
  }

  private setTool(nextTool: CreativeTool): void {
    this.cancelActiveDrag();
    this.tool = nextTool;
    if (nextTool !== 'select') {
      this.selection = { type: 'none', id: null };
    }
    this.updateCanvasCursor();
    this.renderUI();
  }

  private updateCanvasCursor(): void {
    this.canvas.className = '';
    if (this.screen === 'menu') return;
    if (this.phase === 'creative') {
      if (this.tool === 'road' || this.tool === 'decorate') {
        this.canvas.classList.add('cursor-build');
      } else if (this.tool === 'erase') {
        this.canvas.classList.add('cursor-erase');
      } else if (this.tool === 'expand') {
        this.canvas.classList.add('cursor-pointer');
      }
    }
  }

  // ============================================================
  // CANVAS POINTER & TOOL INTERACTIONS
  // ============================================================

  private snapPoint(pt: Vec2): { pt: Vec2; snapped: boolean } {
    const clamped = this.worldManager.clampToBounds(pt);
    const nearNode = this.worldManager.findNearestNode(clamped, 10);
    if (nearNode) return { pt: { x: nearNode.x, y: nearNode.y }, snapped: true };

    const nearSeg = this.worldManager.findNearestSegmentPoint(clamped, 8);
    if (nearSeg && nearSeg.t > 0.08 && nearSeg.t < 0.92) {
      return { pt: nearSeg.point, snapped: true };
    }

    if (this.prefs.snapToGrid) {
      const g = this.prefs.gridSize;
      return {
        pt: { x: Math.round(clamped.x / g) * g, y: Math.round(clamped.y / g) * g },
        snapped: false,
      };
    }
    return { pt: clamped, snapped: false };
  }

  private onCanvasDown(screenPt: Vec2, worldPt: Vec2, button: number): void {
    if (this.screen !== 'world' || button !== 0) return;
    this.lastScreenPt = { ...screenPt };

    // Close curve popover on canvas tap
    if (this.curvePopoverOpen) {
      this.curvePopoverOpen = false;
      this.curvePopoverHandle = null;
      this.renderUI();
    }

    if (this.phase === 'live') {
      this.dragMode = 'pan';
      return;
    }

    // Creative Phase tool dispatch
    if (this.tool === 'road') {
      const s = this.snapPoint(worldPt);
      this.dragMode = 'draw_road';
      this.roadPreview = {
        start: s.pt,
        end: s.pt,
        control: s.pt,
        presetId: this.roadPreset,
        valid: false,
        lengthMeters: 0,
        snapStart: s.snapped,
        snapEnd: false,
      };
      return;
    }

    if (this.tool === 'decorate') {
      const spec = PROP_SPECS[this.selectedPropKind];
      if (this.propBrushMode && spec.brushCapable) {
        this.dragMode = 'brush_prop';
        this.worldManager.snapshotForDrag();
        this.placeBrushProp(worldPt);
      } else {
        this.worldManager.addProp(
          this.selectedPropKind,
          worldPt.x,
          worldPt.y,
          this.propRotation,
          0.95 + Math.random() * 0.14,
        );
        this.sound.playPropPlace();
        this.renderUI();
      }
      return;
    }

    if (this.tool === 'erase') {
      this.eraseAt(worldPt);
      return;
    }

    if (this.tool === 'expand') {
      const hitDir = hitTestExpandHandle(
        worldPt,
        this.worldManager.getWorld().bounds,
        this.camera.zoom,
      );
      if (hitDir) {
        this.expandMap(hitDir, this.expandStepMeters);
        return;
      }
      this.dragMode = 'pan';
      return;
    }

    // Select tool: check Bézier curve handle of selected segment first!
    if (this.selection.type === 'segment' && this.selection.id) {
      const seg = this.graph.segmentMap.get(this.selection.id);
      if (seg && dist(worldPt, { x: seg.controlX, y: seg.controlY }) < 10) {
        this.worldManager.snapshotForDrag();
        this.dragMode = 'drag_curve_handle';
        return;
      }
    }

    // Check dragging a selected node
    if (this.selection.type === 'node' && this.selection.id) {
      const node = this.graph.nodeMap.get(this.selection.id);
      if (node && dist(worldPt, node) < 10) {
        this.worldManager.snapshotForDrag();
        this.dragMode = 'drag_node';
        return;
      }
    }

    this.dragMode = 'pan';
  }

  private onCanvasMove(screenPt: Vec2, worldPt: Vec2, isDragging: boolean): void {
    if (this.screen !== 'world') return;
    this.hoverWorldPos = worldPt;

    if (!isDragging) {
      if (this.phase === 'creative' && this.tool === 'expand') {
        this.hoveredExpandDir = hitTestExpandHandle(
          worldPt,
          this.worldManager.getWorld().bounds,
          this.camera.zoom,
        );
      } else {
        this.hoveredExpandDir = null;
      }
      return;
    }

    if (this.dragMode === 'pan') {
      const dx = screenPt.x - this.lastScreenPt.x;
      const dy = screenPt.y - this.lastScreenPt.y;
      this.lastScreenPt = { ...screenPt };
      if (Math.hypot(dx, dy) > 0.5) {
        this.followedVehicleId = null;
        this.camera.panByScreenDelta(dx, dy);
      }
      return;
    }

    if (this.dragMode === 'draw_road' && this.roadPreview) {
      const e = this.snapPoint(worldPt);
      const len = dist(this.roadPreview.start, e.pt);
      let control = lerpVec(this.roadPreview.start, e.pt, 0.5);
      if (this.roadShape === 'curve' && len > 12) {
        const dir = normalize(sub(e.pt, this.roadPreview.start));
        const norm = rightNormal(dir);
        const bend = Math.min(48, len * 0.28);
        control = {
          x: control.x + norm.x * bend,
          y: control.y + norm.y * bend,
        };
      }
      this.roadPreview = {
        ...this.roadPreview,
        end: e.pt,
        control,
        snapEnd: e.snapped,
        lengthMeters: len,
        valid: len >= 12,
      };
      return;
    }

    if (this.dragMode === 'drag_curve_handle' && this.selection.type === 'segment' && this.selection.id) {
      const clamped = this.worldManager.clampToBounds(worldPt, 4);
      this.worldManager.updateSegment(
        this.selection.id,
        { controlX: clamped.x, controlY: clamped.y },
        false,
      );
      return;
    }

    if (this.dragMode === 'drag_node' && this.selection.type === 'node' && this.selection.id) {
      this.worldManager.moveNode(this.selection.id, worldPt.x, worldPt.y, false);
      return;
    }

    if (this.dragMode === 'brush_prop') {
      if (!this.lastBrushPos || dist(this.lastBrushPos, worldPt) > 10) {
        this.placeBrushProp(worldPt);
      }
    }
  }

  private onCanvasUp(_screenPt: Vec2, worldPt: Vec2, wasTap: boolean): void {
    if (this.screen !== 'world') return;

    if (this.dragMode === 'draw_road' && this.roadPreview) {
      const p = this.roadPreview;
      this.roadPreview = null;
      this.dragMode = 'none';
      if (p.valid) {
        const created = this.worldManager.addRoad(p.start, p.end, p.presetId, p.control);
        if (created) {
          this.sound.playRoadPlace();
          this.selection = { type: 'segment', id: created.id };
          this.renderUI();
        }
      }
      return;
    }

    if (this.dragMode === 'drag_curve_handle' || this.dragMode === 'drag_node') {
      this.dragMode = 'none';
      this.renderUI();
      return;
    }

    if (this.dragMode === 'brush_prop') {
      this.dragMode = 'none';
      this.lastBrushPos = null;
      this.renderUI();
      return;
    }

    const prevDrag = this.dragMode;
    this.dragMode = 'none';

    if (wasTap && prevDrag === 'pan') {
      this.handleTapSelection(worldPt);
    }
  }

  private cancelActiveDrag(): void {
    this.dragMode = 'none';
    this.roadPreview = null;
    this.lastBrushPos = null;
  }

  private placeBrushProp(center: Vec2): void {
    this.lastBrushPos = { ...center };
    const jitterX = (Math.random() - 0.5) * 14;
    const jitterY = (Math.random() - 0.5) * 14;
    const pt = { x: center.x + jitterX, y: center.y + jitterY };
    // Avoid dropping trees right on top of asphalt
    if (this.worldManager.findNearestSegmentPoint(pt, 9)) return;
    this.worldManager.addProp(
      this.selectedPropKind,
      pt.x,
      pt.y,
      Math.random() * Math.PI * 2,
      0.85 + Math.random() * 0.35,
      false,
    );
    this.sound.playPropPlace();
  }

  private handleTapSelection(worldPt: Vec2): void {
    // 1. In Live Phase, prioritize tapping a moving vehicle
    if (this.phase === 'live') {
      let bestVehId: string | null = null;
      let bestVehDist = Math.max(6, 16 / this.camera.zoom);
      for (const v of this.traffic.getVehicles()) {
        const d = dist(worldPt, v);
        if (d < bestVehDist) {
          bestVehDist = d;
          bestVehId = v.id;
        }
      }
      if (bestVehId) {
        this.selection = { type: 'vehicle', id: bestVehId };
        this.sound.playSelect();
        this.renderUI();
        return;
      }
    }

    // 2. Check Portal / Intersection Node (generous touch hit radius!)
    const nodeHitR = Math.max(9, 22 / this.camera.zoom);
    const node = this.worldManager.findNearestNode(worldPt, nodeHitR);
    if (node) {
      this.selection = { type: 'node', id: node.id };
      this.sound.playSelect();
      this.renderUI();
      return;
    }

    // 3. Check Road Segment
    const segHit = this.worldManager.findNearestSegmentPoint(
      worldPt,
      Math.max(7, 16 / this.camera.zoom),
    );
    if (segHit) {
      this.selection = { type: 'segment', id: segHit.segment.id };
      this.sound.playSelect();
      this.renderUI();
      return;
    }

    // 4. Check Environment Prop (in Creative Phase)
    if (this.phase === 'creative') {
      const world = this.worldManager.getWorld();
      for (let i = world.props.length - 1; i >= 0; i--) {
        const p = world.props[i];
        const spec = PROP_SPECS[p.kind];
        if (dist(worldPt, p) < Math.max(spec.radius * p.scale, 6)) {
          this.selection = { type: 'prop', id: p.id };
          this.sound.playSelect();
          this.renderUI();
          return;
        }
      }
    }

    // Tap empty terrain clears selection
    if (this.selection.type !== 'none') {
      this.selection = { type: 'none', id: null };
      this.followedVehicleId = null;
      this.camera.setFollowPoint(null);
      this.renderUI();
    }
  }

  private eraseAt(worldPt: Vec2): void {
    // Erase nearest prop first if directly clicked
    const world = this.worldManager.getWorld();
    for (let i = world.props.length - 1; i >= 0; i--) {
      const p = world.props[i];
      const spec = PROP_SPECS[p.kind];
      if (dist(worldPt, p) < Math.max(spec.radius * p.scale, 6)) {
        this.worldManager.deleteProp(p.id);
        this.sound.playDelete();
        this.renderUI();
        return;
      }
    }

    // Erase nearest road segment
    const segHit = this.worldManager.findNearestSegmentPoint(worldPt, 10);
    if (segHit) {
      this.worldManager.deleteSegment(segHit.segment.id);
      this.sound.playDelete();
      this.renderUI();
      return;
    }

    // Erase node if tapped directly
    const node = this.worldManager.findNearestNode(worldPt, 10);
    if (node) {
      this.worldManager.deleteNode(node.id);
      this.sound.playDelete();
      this.renderUI();
    }
  }

  private deleteCurrentSelection(): void {
    if (this.selection.type === 'segment' && this.selection.id) {
      this.worldManager.deleteSegment(this.selection.id);
    } else if (this.selection.type === 'node' && this.selection.id) {
      this.worldManager.deleteNode(this.selection.id);
    } else if (this.selection.type === 'prop' && this.selection.id) {
      this.worldManager.deleteProp(this.selection.id);
    } else {
      return;
    }
    this.sound.playDelete();
    this.selection = { type: 'none', id: null };
    this.renderUI();
  }

  private expandMap(dir: ExpandDirection, amount: number): void {
    this.worldManager.expandBounds(dir, amount);
    this.sound.playExpand();
    const { width, height } = this.renderer.getSize();
    this.camera.fitToBounds(this.worldManager.getWorld().bounds, width, height, false);
    const labelMap: Record<ExpandDirection, string> = {
      north: 'Utara',
      south: 'Selatan',
      east: 'Timur',
      west: 'Barat',
      all: 'semua sisi',
    };
    showToast(`Lahan diperluas ke ${labelMap[dir]} (+${amount} m)`);
    this.renderUI();
  }

  private handleKeyDown(e: KeyboardEvent): void {
    if (this.screen !== 'world') return;
    if (
      document.activeElement instanceof HTMLInputElement ||
      document.activeElement instanceof HTMLTextAreaElement ||
      document.activeElement instanceof HTMLSelectElement
    ) {
      return;
    }

    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (this.phase === 'creative') {
        if (e.shiftKey) this.worldManager.redo();
        else this.worldManager.undo();
        this.selection = { type: 'none', id: null };
        this.renderUI();
      }
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
      e.preventDefault();
      if (this.phase === 'creative') {
        this.worldManager.redo();
        this.selection = { type: 'none', id: null };
        this.renderUI();
      }
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      void this.saveCurrentWorld(true);
      return;
    }

    if (e.key === 'Escape') {
      if (this.photoMode) {
        this.togglePhotoMode(false);
      } else if (this.curvePopoverOpen) {
        this.curvePopoverOpen = false;
        this.curvePopoverHandle = null;
        this.renderUI();
      } else {
        this.selection = { type: 'none', id: null };
        this.followedVehicleId = null;
        this.camera.setFollowPoint(null);
        this.renderUI();
      }
      return;
    }

    if (this.phase === 'creative') {
      if (e.key === '1') this.setTool('select');
      else if (e.key === '2') this.setTool('road');
      else if (e.key === '3') this.setTool('decorate');
      else if (e.key === '4') this.setTool('expand');
      else if (e.key === '5') this.setTool('erase');
      else if (e.key.toLowerCase() === 'r' && this.tool === 'decorate') {
        this.propRotation += Math.PI / 4;
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        this.deleteCurrentSelection();
      }
    } else {
      if (e.key === ' ') {
        e.preventDefault();
        this.simSpeed = this.simSpeed === 0 ? 1 : 0;
        this.renderUI();
      } else if (e.key.toLowerCase() === 'h') {
        this.showHeatmap = !this.showHeatmap;
        this.renderUI();
      }
    }
  }

  private togglePhotoMode(enable: boolean): void {
    this.photoMode = enable;
    this.uiRoot.classList.toggle('photo-mode-hidden', enable);
    this.renderUI();
  }

  // ============================================================
  // UI RENDERING (MAIN MENU, CREATIVE HUD, LIVE HUD)
  // ============================================================

  private renderUI(): void {
    this.uiRoot.innerHTML = '';
    this.liveTimeEl = null;
    this.livePhaseEl = null;
    this.liveMultEl = null;
    this.liveStatVeh = null;
    this.liveStatSpd = null;
    this.liveStatFlow = null;
    this.liveStatTrips = null;

    if (this.screen === 'menu') {
      const menu = buildMainMenu(this.worldsList, this.prefs, {
        onCreateWorld: (name, tpl, side) => void this.createAndOpenWorld(name, tpl, side),
        onOpenWorld: (id, ph) => void this.openWorldById(id, ph),
        onDuplicateWorld: async (id) => {
          const copy = await this.storage.duplicateWorld(id);
          if (copy) {
            this.worldsList = await this.storage.listWorlds();
            showToast(`Dunia diduplikasi menjadi "${copy.name}"`);
            this.renderUI();
          }
        },
        onExportWorld: async (id) => {
          const data = await this.storage.loadWorld(id);
          if (data) {
            this.storage.exportWorldToFile(data);
            showToast('File dunia .wayscape.json diunduh!');
          }
        },
        onDeleteWorld: async (id) => {
          await this.storage.deleteWorld(id);
          this.worldsList = await this.storage.listWorlds();
          showToast('Dunia berhasil dihapus.');
          this.renderUI();
        },
        onImportJsonFile: async (file) => {
          try {
            const text = await file.text();
            const parsed = validateWorldJson(JSON.parse(text));
            if (!parsed) {
              showToast('Format file dunia tidak valid.', 'danger');
              return;
            }
            await this.storage.saveWorld(parsed);
            this.worldsList = await this.storage.listWorlds();
            showToast(`Dunia "${parsed.name}" berhasil diimpor!`);
            this.renderUI();
          } catch {
            showToast('Gagal membaca file JSON dunia.', 'danger');
          }
        },
        onUpdatePrefs: (patch) => {
          this.prefs = { ...this.prefs, ...patch };
          savePreferences(this.prefs);
          this.sound.setEnabled(this.prefs.soundEnabled);
        },
      });
      this.uiRoot.appendChild(menu);
      return;
    }

    const hud = document.createElement('div');
    hud.className = 'hud-layer';

    if (this.phase === 'creative') {
      this.mountCreativeHud(hud);
    } else {
      this.mountLiveHud(hud);
    }

    // Mount context-sensitive Inspector Sheet (Right Panel / Mobile Bottom Sheet)
    const inspector = buildInspectorElement({
      world: this.worldManager.getWorld(),
      worldManager: this.worldManager,
      graph: this.graph,
      traffic: this.traffic,
      phase: this.phase,
      tool: this.tool,
      selection: this.selection,
      followedVehicleId: this.followedVehicleId,
      expandStepMeters: this.expandStepMeters,
      onChangeExpandStep: (m) => {
        this.expandStepMeters = m;
        this.renderUI();
      },
      callbacks: {
        onClose: () => {
          this.selection = { type: 'none', id: null };
          if (this.tool === 'expand') this.tool = 'select';
          this.renderUI();
        },
        onExpandMap: (dir, amt) => this.expandMap(dir, amt),
        onFollowVehicle: (vid) => {
          this.followedVehicleId = vid;
          if (!vid) this.camera.setFollowPoint(null);
          this.renderUI();
        },
        onDeleteSelection: () => this.deleteCurrentSelection(),
        onAfterMutate: () => {
          // Rebuild inspector only if structure changed significantly (preset/node/signal)
          this.dirtySinceSave = true;
        },
      },
    });
    if (inspector) hud.appendChild(inspector);

    this.uiRoot.appendChild(hud);

    // Floating Photo Mode exit bar
    if (this.photoMode) {
      const bar = document.createElement('div');
      bar.className = 'photo-exit-bar glass-strong';
      bar.innerHTML = `
        <button class="btn btn-primary btn-pill btn-sm" data-snap>${ICONS.camera}<span>Unduh Foto PNG</span></button>
        <button class="btn btn-subtle btn-pill btn-sm" data-exit>${ICONS.close}<span>Tutup Mode Foto</span></button>
      `;
      bar.querySelector('[data-snap]')!.addEventListener('click', () => {
        const url = this.renderer.capturePhotoDataUrl();
        if (!url) return;
        const a = document.createElement('a');
        a.href = url;
        a.download = `wayscape-${Date.now()}.png`;
        a.click();
        showToast('Foto dunia berhasil diunduh!');
      });
      bar.querySelector('[data-exit]')!.addEventListener('click', () => this.togglePhotoMode(false));
      this.uiRoot.appendChild(bar);
    }
  }

  private mountCreativeHud(hud: HTMLElement): void {
    const world = this.worldManager.getWorld();

    // TOP BAR
    const topBar = document.createElement('div');
    topBar.className = 'top-bar';
    topBar.innerHTML = `
      <div class="top-group glass">
        <button class="btn btn-subtle btn-icon" data-menu title="Menu Utama">${ICONS.home}</button>
        <div class="world-pill-info">
          <span class="world-pill-name" title="${escapeHtml(world.name)}">${escapeHtml(world.name)}</span>
          <span class="world-pill-phase"><span class="phase-dot"></span>Fase Kreativitas</span>
        </div>
        <button class="btn btn-subtle btn-icon" data-save title="Simpan Dunia (Ctrl+S)">${ICONS.save}</button>
      </div>

      <div class="top-group glass">
        <button class="btn btn-subtle btn-icon" data-undo title="Urungkan (Ctrl+Z)" ${this.worldManager.canUndo() ? '' : 'disabled'}>${ICONS.undo}</button>
        <button class="btn btn-subtle btn-icon" data-redo title="Ulangi (Ctrl+Y)" ${this.worldManager.canRedo() ? '' : 'disabled'}>${ICONS.redo}</button>
        <button class="btn btn-subtle btn-icon hide-mobile" data-preview-time title="Pratinjau Siang / Senja / Malam">
          ${world.settings.timeOfDay >= 19 || world.settings.timeOfDay < 6 ? ICONS.moon : ICONS.sun}
        </button>
        <button class="btn btn-subtle btn-icon hide-mobile" data-sound-btn title="Suara">
          ${this.prefs.soundEnabled ? ICONS.soundOn : ICONS.soundOff}
        </button>
        <button class="btn btn-primary btn-pill" data-start-live>
          ${ICONS.play}<span>Mulai Dunia</span>
        </button>
      </div>
    `;

    topBar.querySelector('[data-menu]')!.addEventListener('click', () => void this.returnToMainMenu());
    topBar.querySelector('[data-save]')!.addEventListener('click', () => void this.saveCurrentWorld(true));
    topBar.querySelector('[data-undo]')!.addEventListener('click', () => {
      this.worldManager.undo();
      this.selection = { type: 'none', id: null };
      this.renderUI();
    });
    topBar.querySelector('[data-redo]')!.addEventListener('click', () => {
      this.worldManager.redo();
      this.selection = { type: 'none', id: null };
      this.renderUI();
    });
    topBar.querySelector('[data-preview-time]')?.addEventListener('click', () => {
      const h = world.settings.timeOfDay;
      const nextH = h < 15 ? 17.7 : h < 19.5 ? 21.5 : 9.0;
      this.worldManager.updateSettings({ timeOfDay: nextH });
      showToast(`Pratinjau suasana: ${getTimePhaseLabel(nextH)}`);
      this.renderUI();
    });
    topBar.querySelector('[data-sound-btn]')?.addEventListener('click', () => {
      this.prefs.soundEnabled = !this.prefs.soundEnabled;
      this.sound.setEnabled(this.prefs.soundEnabled);
      savePreferences(this.prefs);
      this.renderUI();
    });
    topBar.querySelector('[data-start-live]')!.addEventListener('click', () => this.setPhase('live'));
    hud.appendChild(topBar);

    // CONTEXTUAL TOOL HINT PILL
    const hintText =
      this.tool === 'road'
        ? 'Seret di kanvas untuk membangun jalan & menyambung titik'
        : this.tool === 'decorate'
          ? this.propBrushMode && PROP_SPECS[this.selectedPropKind].brushCapable
            ? 'Sapukan jari/mouse untuk menebar pepohonan secara alami'
            : 'Ketuk area lahan untuk meletakkan hiasan'
          : this.tool === 'erase'
            ? 'Ketuk jalan atau hiasan untuk menghapus'
            : this.tool === 'expand'
              ? 'Ketuk sisi lahan (+) untuk melebarkan peta sebebasnya'
              : null;

    if (hintText && this.selection.type === 'none') {
      const hint = document.createElement('div');
      hint.className = 'build-hint-pill glass';
      hint.textContent = hintText;
      hud.appendChild(hint);
    }

    // CAMERA QUICK CONTROLS (Bottom-Left)
    const camBar = document.createElement('div');
    camBar.className = 'camera-tools glass';
    camBar.innerHTML = `
      <button class="btn btn-subtle btn-icon" data-zin title="Perbesar">${ICONS.plus}</button>
      <button class="btn btn-subtle btn-icon" data-zout title="Perkecil">${ICONS.minus}</button>
      <button class="btn btn-subtle btn-icon" data-fit title="Paskan Seluruh Map">${ICONS.fit}</button>
    `;
    camBar.querySelector('[data-zin]')!.addEventListener('click', () => {
      const { width, height } = this.renderer.getSize();
      this.camera.zoomStep(1, width, height);
    });
    camBar.querySelector('[data-zout]')!.addEventListener('click', () => {
      const { width, height } = this.renderer.getSize();
      this.camera.zoomStep(-1, width, height);
    });
    camBar.querySelector('[data-fit]')!.addEventListener('click', () => {
      const { width, height } = this.renderer.getSize();
      this.camera.fitToBounds(world.bounds, width, height);
    });
    hud.appendChild(camBar);

    // BOTTOM DOCK + SUB-TRAY
    const dockWrap = document.createElement('div');
    dockWrap.className = 'bottom-dock-wrap';

    // Sub-tray for Road Builder
    if (this.tool === 'road') {
      const tray = document.createElement('div');
      tray.className = 'sub-tray glass-strong';

      // Shape toggle: Straight vs Curved
      const shapeSeg = document.createElement('div');
      shapeSeg.className = 'segmented';
      shapeSeg.style.flexShrink = '0';
      shapeSeg.innerHTML = `
        <button class="segmented-btn ${this.roadShape === 'straight' ? 'active' : ''}" data-shape="straight" title="Jalan Lurus">${ICONS.straight}<span>Lurus</span></button>
        <button class="segmented-btn ${this.roadShape === 'curve' ? 'active' : ''}" data-shape="curve" title="Jalan Lengkung">${ICONS.curve}<span>Lengkung</span></button>
      `;
      shapeSeg.querySelectorAll<HTMLButtonElement>('[data-shape]').forEach((b) => {
        b.addEventListener('click', () => {
          this.roadShape = b.dataset.shape as RoadDrawShape;
          this.renderUI();
        });
      });
      tray.appendChild(shapeSeg);

      const div = document.createElement('div');
      div.className = 'sub-tray-divider';
      tray.appendChild(div);

      for (const pid of ROAD_PRESET_ORDER) {
        const spec = ROAD_PRESETS[pid];
        const chip = document.createElement('button');
        chip.className = `preset-chip ${this.roadPreset === pid ? 'active' : ''}`;
        chip.innerHTML = `
          ${this.renderRoadSwatchSvg(pid)}
          <span class="preset-chip-title">${spec.shortName}</span>
          <span class="preset-chip-sub">${spec.defaultSpeedKmh} km/j</span>
        `;
        chip.addEventListener('click', () => {
          this.roadPreset = pid;
          this.renderUI();
        });
        tray.appendChild(chip);
      }
      dockWrap.appendChild(tray);
    }

    // Sub-tray for Environment Decorator
    if (this.tool === 'decorate') {
      const tray = document.createElement('div');
      tray.className = 'sub-tray glass-strong';

      // Category selector
      const catSeg = document.createElement('div');
      catSeg.className = 'segmented';
      catSeg.style.flexShrink = '0';
      for (const c of PROP_CATEGORIES) {
        const b = document.createElement('button');
        b.className = `segmented-btn ${this.propCategory === c.id ? 'active' : ''}`;
        b.textContent = c.id === 'nature' ? 'Alam' : c.id === 'building' ? 'Bangunan' : 'Taman';
        b.addEventListener('click', () => {
          this.propCategory = c.id;
          const items = getPropsByCategory(c.id);
          if (items.length > 0) this.selectedPropKind = items[0].kind;
          this.renderUI();
        });
        catSeg.appendChild(b);
      }
      tray.appendChild(catSeg);

      // Brush toggle & Auto-beautify button
      const specCur = PROP_SPECS[this.selectedPropKind];
      if (specCur.brushCapable) {
        const brushBtn = document.createElement('button');
        brushBtn.className = `btn btn-sm ${this.propBrushMode ? 'btn-primary' : 'btn-subtle'}`;
        brushBtn.style.flexShrink = '0';
        brushBtn.textContent = this.propBrushMode ? 'Kuas: Aktif' : 'Mode Kuas';
        brushBtn.addEventListener('click', () => {
          this.propBrushMode = !this.propBrushMode;
          this.renderUI();
        });
        tray.appendChild(brushBtn);
      }

      const beautifyBtn = document.createElement('button');
      beautifyBtn.className = 'btn btn-subtle btn-sm';
      beautifyBtn.style.flexShrink = '0';
      beautifyBtn.innerHTML = `${ICONS.sparkles}<span>Percantik</span>`;
      beautifyBtn.title = 'Tebar pepohonan otomatis di lahan kosong';
      beautifyBtn.addEventListener('click', () => {
        const placed = this.worldManager.autoBeautify(24);
        if (placed > 0) {
          this.sound.playPropPlace();
          showToast(`${placed} pohon & semak ditambahkan secara alami!`);
          this.renderUI();
        } else {
          showToast('Lahan kosong penuh — lebarkan map terlebih dahulu!', 'warn');
        }
      });
      tray.appendChild(beautifyBtn);

      const div = document.createElement('div');
      div.className = 'sub-tray-divider';
      tray.appendChild(div);

      // Prop items in active category
      for (const p of getPropsByCategory(this.propCategory)) {
        const chip = document.createElement('button');
        chip.className = `preset-chip ${this.selectedPropKind === p.kind ? 'active' : ''}`;
        chip.innerHTML = `
          <span style="width:18px;height:18px;border-radius:50%;background:${p.swatchColor};border:2px solid rgba(255,255,255,0.7);box-shadow:0 1px 4px rgba(0,0,0,0.18);"></span>
          <span class="preset-chip-title">${p.name}</span>
        `;
        chip.addEventListener('click', () => {
          this.selectedPropKind = p.kind;
          this.renderUI();
        });
        tray.appendChild(chip);
      }

      dockWrap.appendChild(tray);
    }

    // Main Creative Tool Dock
    const mainDock = document.createElement('nav');
    mainDock.className = 'main-dock glass-strong';
    mainDock.setAttribute('aria-label', 'Alat Kreatif');
    const tools: { id: CreativeTool; label: string; icon: string; extra?: string }[] = [
      { id: 'select', label: 'Pilih', icon: ICONS.cursor },
      { id: 'road', label: 'Jalan', icon: ICONS.road },
      { id: 'decorate', label: 'Hias', icon: ICONS.tree },
      { id: 'expand', label: 'Lebarkan', icon: ICONS.expand },
      { id: 'erase', label: 'Hapus', icon: ICONS.erase, extra: 'tool-erase' },
    ];
    for (const t of tools) {
      const btn = document.createElement('button');
      btn.className = `dock-tool ${t.extra ?? ''} ${this.tool === t.id ? 'active' : ''}`;
      btn.innerHTML = `${t.icon}<span>${t.label}</span>`;
      btn.addEventListener('click', () => this.setTool(t.id));
      mainDock.appendChild(btn);
    }
    dockWrap.appendChild(mainDock);
    hud.appendChild(dockWrap);
  }

  private mountLiveHud(hud: HTMLElement): void {
    const world = this.worldManager.getWorld();
    const tel = this.traffic.getTelemetry(world, this.graph);

    // TOP BAR
    const topBar = document.createElement('div');
    topBar.className = 'top-bar';

    const weatherIcon =
      world.settings.weather === 'rain'
        ? ICONS.rain
        : world.settings.weather === 'cloudy'
          ? ICONS.cloud
          : ICONS.sun;

    topBar.innerHTML = `
      <div class="top-group glass">
        <button class="btn btn-subtle btn-icon" data-menu title="Menu Utama">${ICONS.home}</button>
        <button class="btn btn-subtle btn-pill btn-sm" data-back-creative>
          ${ICONS.edit}<span>Mode Kreatif</span>
        </button>
        <button class="btn btn-subtle btn-icon" data-save title="Simpan Dunia">${ICONS.save}</button>
        <div class="world-pill-info hide-mobile">
          <span class="world-pill-name">${escapeHtml(world.name)}</span>
          <span class="world-pill-phase phase-badge-live"><span class="phase-dot"></span>Dunia Berjalan</span>
        </div>
      </div>

      <div class="clock-pill glass">
        <div class="clock-readout" data-open-curve title="Klik untuk atur jam & kurva intensitas spawn 24 jam">
          <span class="clock-time mono" data-live-time>${formatGameTime(world.settings.timeOfDay)}</span>
          <span class="clock-phase" data-live-phase>${getTimePhaseLabel(world.settings.timeOfDay)}</span>
        </div>
        <button class="intensity-badge mono" data-open-curve title="Kurva Intensitas Spawn Dinamis">
          ${ICONS.chart}<span data-live-mult>${tel.currentSpawnMultiplier.toFixed(1)}×</span>
        </button>
        <div class="speed-group">
          <button class="speed-btn ${this.simSpeed === 0 ? 'active' : ''}" data-spd="0" title="Jeda">${ICONS.pause}</button>
          <button class="speed-btn ${this.simSpeed === 1 ? 'active' : ''}" data-spd="1">1×</button>
          <button class="speed-btn ${this.simSpeed === 2 ? 'active' : ''}" data-spd="2">2×</button>
          <button class="speed-btn ${this.simSpeed === 4 ? 'active' : ''}" data-spd="4">4×</button>
        </div>
      </div>

      <div class="top-group glass hide-mobile">
        <button class="btn btn-subtle btn-sm" data-cycle-weather title="Ganti Cuaca">
          ${weatherIcon}<span>${getWeatherLabel(world.settings.weather)}</span>
        </button>
      </div>
    `;

    this.liveTimeEl = topBar.querySelector('[data-live-time]');
    this.livePhaseEl = topBar.querySelector('[data-live-phase]');
    this.liveMultEl = topBar.querySelector('[data-live-mult]');

    topBar.querySelector('[data-back-creative]')!.addEventListener('click', () => {
      this.setPhase('creative');
    });
    topBar.querySelectorAll('[data-open-curve]').forEach((el) => {
      el.addEventListener('click', () => {
        this.curvePopoverOpen = !this.curvePopoverOpen;
        this.renderUI();
      });
    });
    topBar.querySelectorAll<HTMLButtonElement>('[data-spd]').forEach((b) => {
      b.addEventListener('click', () => {
        this.simSpeed = Number(b.dataset.spd) as 0 | 1 | 2 | 4;
        this.renderUI();
      });
    });
    topBar.querySelector('[data-cycle-weather]')?.addEventListener('click', () => {
      this.cycleWeather();
    });
    topBar.querySelector('[data-save]')?.addEventListener('click', () => void this.saveCurrentWorld(true));
    topBar.querySelector('[data-menu]')?.addEventListener('click', () => void this.returnToMainMenu());
    hud.appendChild(topBar);

    // 24-HOUR DYNAMIC CURVE POPOVER
    if (this.curvePopoverOpen) {
      const pop = createTrafficCurvePopover({
        curve: world.settings.trafficCurve,
        currentHour: world.settings.timeOfDay,
        dayNightCycle: world.settings.dayNightCycle,
        onChangeCurve: (next) => {
          this.worldManager.updateSettings({ trafficCurve: next });
        },
        onChangeHour: (hr) => {
          this.worldManager.updateSettings({ timeOfDay: hr });
          this.refreshLiveHudValues();
        },
        onToggleCycle: (enabled) => {
          this.worldManager.updateSettings({ dayNightCycle: enabled });
        },
        onClose: () => {
          this.curvePopoverOpen = false;
          this.curvePopoverHandle = null;
          this.renderUI();
        },
      });
      this.curvePopoverHandle = pop;
      hud.appendChild(pop.element);
    }

    // BOTTOM-LEFT TELEMETRY STRIP
    const telemetryBar = document.createElement('div');
    telemetryBar.className = 'live-telemetry glass-strong';
    telemetryBar.innerHTML = `
      <div class="metric-cell">
        <span class="metric-label">Kendaraan</span>
        <span class="metric-val mono" data-st-veh>${tel.activeVehicles}</span>
      </div>
      <div class="metric-divider"></div>
      <div class="metric-cell">
        <span class="metric-label">Rata-rata</span>
        <span class="metric-val mono" data-st-spd>${tel.avgSpeedKmh} km/j</span>
      </div>
      <div class="metric-divider"></div>
      <div class="metric-cell">
        <span class="metric-label">Kelancaran</span>
        <span class="metric-val mono" data-st-flow>${tel.flowScore}%</span>
      </div>
      <div class="metric-divider"></div>
      <div class="metric-cell">
        <span class="metric-label">Tiba</span>
        <span class="metric-val mono" data-st-trips>${tel.completedTrips}</span>
      </div>
    `;
    this.liveStatVeh = telemetryBar.querySelector('[data-st-veh]');
    this.liveStatSpd = telemetryBar.querySelector('[data-st-spd]');
    this.liveStatFlow = telemetryBar.querySelector('[data-st-flow]');
    this.liveStatTrips = telemetryBar.querySelector('[data-st-trips]');
    hud.appendChild(telemetryBar);

    // BOTTOM-RIGHT LIVE OVERLAY & WEATHER CONTROLS
    const ctrlBottom = document.createElement('div');
    ctrlBottom.className = 'live-controls-bottom glass-strong';
    ctrlBottom.innerHTML = `
      <button class="btn btn-sm ${this.showHeatmap ? 'btn-warm' : 'btn-subtle'}" data-heat title="Peta Kepadatan Lalu Lintas (H)">
        ${ICONS.flame}<span>Kepadatan</span>
      </button>
      <button class="btn btn-sm ${this.prefs.showFlowOverlay ? 'btn-primary' : 'btn-subtle'}" data-portals title="Tampilkan Portal Spawn & Tujuan">
        ${ICONS.layers}<span>Portal</span>
      </button>
      <button class="btn btn-subtle btn-icon" data-weather-mob title="Ganti Cuaca">${weatherIcon}</button>
      <button class="btn btn-subtle btn-icon" data-fit title="Paskan Map">${ICONS.fit}</button>
      <button class="btn btn-subtle btn-icon" data-photo title="Mode Foto">${ICONS.camera}</button>
    `;

    ctrlBottom.querySelector('[data-heat]')!.addEventListener('click', () => {
      this.showHeatmap = !this.showHeatmap;
      this.renderUI();
    });
    ctrlBottom.querySelector('[data-portals]')!.addEventListener('click', () => {
      this.prefs.showFlowOverlay = !this.prefs.showFlowOverlay;
      savePreferences(this.prefs);
      this.renderUI();
    });
    ctrlBottom.querySelector('[data-weather-mob]')!.addEventListener('click', () => {
      this.cycleWeather();
    });
    ctrlBottom.querySelector('[data-fit]')!.addEventListener('click', () => {
      this.followedVehicleId = null;
      const { width, height } = this.renderer.getSize();
      this.camera.fitToBounds(world.bounds, width, height);
    });
    ctrlBottom.querySelector('[data-photo]')!.addEventListener('click', () => {
      this.togglePhotoMode(true);
    });
    hud.appendChild(ctrlBottom);
  }

  private cycleWeather(): void {
    const order: WeatherType[] = ['clear', 'cloudy', 'rain'];
    const cur = this.worldManager.getWorld().settings.weather;
    const next = order[(order.indexOf(cur) + 1) % order.length];
    this.worldManager.updateSettings({ weather: next });
    showToast(`Cuaca diubah ke: ${getWeatherLabel(next)}`);
    this.renderUI();
  }

  private renderRoadSwatchSvg(id: RoadPresetId): string {
    const spec = ROAD_PRESETS[id];
    const total = spec.forwardLanes + spec.backwardLanes;
    const roadFill =
      spec.surfaceStyle === 'cobble'
        ? '#92897A'
        : spec.surfaceStyle === 'highway'
          ? '#353D45'
          : '#434C54';
    const hasMedian = spec.medianWidth >= 1.2;
    return `
      <svg width="36" height="20" viewBox="0 0 36 20" style="border-radius:5px;overflow:hidden;">
        <rect width="36" height="20" fill="${roadFill}"/>
        ${
          hasMedian
            ? `<rect x="0" y="8.5" width="36" height="3" fill="${spec.surfaceStyle === 'highway' ? '#B8B4AA' : '#8FAE7E'}"/>`
            : spec.backwardLanes > 0
              ? `<line x1="0" y1="10" x2="36" y2="10" stroke="#ECBA4C" stroke-width="1.3" stroke-dasharray="4 3"/>`
              : `<path d="M13 10h10m-3-3 3 3-3 3" stroke="#F6F4EC" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" fill="none"/>`
        }
        ${
          total >= 4
            ? `<line x1="0" y1="4.8" x2="36" y2="4.8" stroke="rgba(255,255,255,0.65)" stroke-width="0.9" stroke-dasharray="3 3"/>
               <line x1="0" y1="15.2" x2="36" y2="15.2" stroke="rgba(255,255,255,0.65)" stroke-width="0.9" stroke-dasharray="3 3"/>`
            : ''
        }
      </svg>
    `;
  }
}

window.addEventListener('DOMContentLoaded', () => {
  new WayscapeApp();
});
