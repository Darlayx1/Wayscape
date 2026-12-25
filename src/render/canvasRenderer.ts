import {
  clamp,
  dist,
  evalQuadBezier,
  evalQuadBezierTangent,
  lerp,
  lerpVec,
  rightNormal,
  sampleOffsetQuadBezier,
  samplePolylineAt,
} from '../core/math';
import { PROP_SPECS } from '../core/propsCatalog';
import { CompiledRoadGraph } from '../core/roadGraph';
import {
  getRoadAsphaltWidth,
  getRoadTotalWidth,
  ROAD_PRESETS,
} from '../core/roadPresets';
import type {
  CreativeTool,
  EnvironmentProp,
  GamePhase,
  PropKind,
  RoadNode,
  RoadPresetId,
  RoadSegment,
  SelectionState,
  Vec2,
  WorldBounds,
  WorldData,
} from '../core/types';
import { TrafficEngine, Vehicle } from '../sim/trafficEngine';
import { VEHICLE_SPECS } from '../sim/vehicles';
import { CameraController } from '../input/cameraController';
import { AtmosphericPalette, computeAtmosphere } from './palette';

export interface RoadBuildPreview {
  start: Vec2;
  end: Vec2;
  control: Vec2;
  presetId: RoadPresetId;
  valid: boolean;
  lengthMeters: number;
  snapStart: boolean;
  snapEnd: boolean;
}

export interface PropPlacePreview {
  kind: PropKind;
  x: number;
  y: number;
  rotation: number;
  brushMode: boolean;
}

export interface RenderContextState {
  world: WorldData;
  graph: CompiledRoadGraph;
  traffic: TrafficEngine;
  camera: CameraController;
  phase: GamePhase;
  tool: CreativeTool;
  selection: SelectionState;
  showGrid: boolean;
  showFlowOverlay: boolean;
  showHeatmap: boolean;
  isMenuBackground: boolean;
  roadPreview: RoadBuildPreview | null;
  propPreview: PropPlacePreview | null;
  hoverWorldPos: Vec2 | null;
  hoveredExpandDir: 'north' | 'south' | 'east' | 'west' | null;
  elapsedSec: number;
}

interface RainDrop {
  u: number;
  v: number;
  speed: number;
  len: number;
}

export class CanvasRenderer {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private width = 1;
  private height = 1;
  private dpr = 1;
  private rainDrops: RainDrop[] = [];

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('Kanvas 2D tidak didukung pada peramban ini.');
    this.ctx = ctx;

    for (let i = 0; i < 110; i++) {
      this.rainDrops.push({
        u: Math.random(),
        v: Math.random(),
        speed: 0.75 + Math.random() * 0.65,
        len: 12 + Math.random() * 14,
      });
    }
  }

  resize(): { width: number; height: number } {
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = this.canvas.getBoundingClientRect();
    this.width = Math.max(1, Math.floor(rect.width));
    this.height = Math.max(1, Math.floor(rect.height));
    this.canvas.width = Math.floor(this.width * this.dpr);
    this.canvas.height = Math.floor(this.height * this.dpr);
    return { width: this.width, height: this.height };
  }

  getSize(): { width: number; height: number } {
    return { width: this.width, height: this.height };
  }

  /**
   * Capture a compact 320×180 PNG thumbnail for multi-world library cards.
   */
  captureThumbnail(): string {
    const thumbW = 320;
    const thumbH = 180;
    const off = document.createElement('canvas');
    off.width = thumbW;
    off.height = thumbH;
    const octx = off.getContext('2d');
    if (!octx) return '';

    const srcAspect = this.canvas.width / Math.max(1, this.canvas.height);
    const dstAspect = thumbW / thumbH;
    let sx = 0;
    let sy = 0;
    let sw = this.canvas.width;
    let sh = this.canvas.height;

    if (srcAspect > dstAspect) {
      sw = sh * dstAspect;
      sx = (this.canvas.width - sw) * 0.5;
    } else {
      sh = sw / dstAspect;
      sy = (this.canvas.height - sh) * 0.5;
    }

    octx.drawImage(this.canvas, sx, sy, sw, sh, 0, 0, thumbW, thumbH);
    try {
      return off.toDataURL('image/jpeg', 0.78);
    } catch {
      return '';
    }
  }

  /**
   * Capture full-resolution PNG for Photo Mode download.
   */
  capturePhotoDataUrl(): string {
    try {
      return this.canvas.toDataURL('image/png');
    } catch {
      return '';
    }
  }

  render(state: RenderContextState): AtmosphericPalette {
    const ctx = this.ctx;
    const { world, graph, traffic, camera } = state;
    const pal = computeAtmosphere(world.settings.timeOfDay, world.settings.weather);

    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    // 0. Outer drafting table backdrop
    ctx.fillStyle = pal.outerBg;
    ctx.fillRect(0, 0, this.width, this.height);

    // Apply camera transform
    ctx.save();
    ctx.translate(this.width * 0.5, this.height * 0.5);
    ctx.scale(camera.zoom, camera.zoom);
    ctx.translate(-camera.x, -camera.y);

    const viewHalfW = this.width / (2 * camera.zoom) + 60;
    const viewHalfH = this.height / (2 * camera.zoom) + 60;
    const viewBounds: WorldBounds = {
      minX: camera.x - viewHalfW,
      maxX: camera.x + viewHalfW,
      minY: camera.y - viewHalfH,
      maxY: camera.y + viewHalfH,
    };

    // 1. Playable Terrain Board
    this.drawTerrainBoard(ctx, world.bounds, pal, state);

    // 2. Ground-level Props (ponds, plazas, flower beds)
    for (const prop of world.props) {
      if (!this.isPropInView(prop, viewBounds)) continue;
      if (prop.kind === 'pond' || prop.kind === 'plaza_tile' || prop.kind === 'flower_bed') {
        this.drawProp(ctx, prop, pal, state.elapsedSec, state.selection.type === 'prop' && state.selection.id === prop.id);
      }
    }

    // 3. Road Network (layered for clean seamless junctions!)
    this.drawRoads(ctx, world, graph, traffic, pal, state);

    // 4. Traffic Signal Heads at signalized junctions
    this.drawTrafficSignals(ctx, graph, traffic, pal);

    // 5. Vehicles (Live Phase or Menu Diorama)
    if (state.phase === 'live' || state.isMenuBackground) {
      const vehicles = traffic.getVehicles();
      for (const v of vehicles) {
        if (
          v.x < viewBounds.minX ||
          v.x > viewBounds.maxX ||
          v.y < viewBounds.minY ||
          v.y > viewBounds.maxY
        ) {
          continue;
        }
        this.drawVehicle(
          ctx,
          v,
          pal,
          state.elapsedSec,
          state.selection.type === 'vehicle' && state.selection.id === v.id,
        );
      }
    }

    // 6. Elevated 2.5D Props (sorted by Y for pleasing depth overlap)
    const elevatedProps = world.props.filter(
      (p) =>
        p.kind !== 'pond' &&
        p.kind !== 'plaza_tile' &&
        p.kind !== 'flower_bed' &&
        this.isPropInView(p, viewBounds),
    );
    elevatedProps.sort((a, b) => a.y - b.y);
    for (const prop of elevatedProps) {
      this.drawProp(
        ctx,
        prop,
        pal,
        state.elapsedSec,
        state.selection.type === 'prop' && state.selection.id === prop.id,
      );
    }

    // 7. Creative Overlays: Road Build Preview, Prop Preview, Selected Handles, Portal Badges
    if (state.roadPreview) {
      this.drawRoadPreview(ctx, state.roadPreview, world.settings.drivingSide, pal);
    }
    if (state.propPreview) {
      this.drawPropPreview(ctx, state.propPreview, pal, state.elapsedSec);
    }

    if (!state.isMenuBackground) {
      this.drawSelectionHighlights(ctx, world, graph, state);
      if (state.phase === 'creative' || state.showFlowOverlay) {
        this.drawPortalBadges(ctx, world, graph, state);
      }
      if (state.phase === 'creative' && state.tool === 'expand') {
        this.drawExpandHandles(ctx, world.bounds, state.hoveredExpandDir, camera.zoom);
      }
    }

    ctx.restore(); // end world camera transform

    // 8. Screen-space Atmospheric Tint & Rain
    if (pal.ambientTint !== 'rgba(0,0,0,0)') {
      ctx.fillStyle = pal.ambientTint;
      ctx.fillRect(0, 0, this.width, this.height);
    }

    if (world.settings.weather === 'rain') {
      this.drawRainOverlay(ctx, state.elapsedSec, pal.nightFactor);
    }

    ctx.restore();
    return pal;
  }

  private isPropInView(prop: EnvironmentProp, vb: WorldBounds): boolean {
    const pad = 28;
    return (
      prop.x >= vb.minX - pad &&
      prop.x <= vb.maxX + pad &&
      prop.y >= vb.minY - pad &&
      prop.y <= vb.maxY + pad
    );
  }

  private drawTerrainBoard(
    ctx: CanvasRenderingContext2D,
    bounds: WorldBounds,
    pal: AtmosphericPalette,
    state: RenderContextState,
  ): void {
    const w = bounds.maxX - bounds.minX;
    const h = bounds.maxY - bounds.minY;

    // Soft elevated architectural board shadow
    ctx.save();
    ctx.shadowColor = 'rgba(15, 22, 26, 0.18)';
    ctx.shadowBlur = 24;
    ctx.shadowOffsetY = 8;
    ctx.fillStyle = pal.terrainBg;
    this.roundRectPath(ctx, bounds.minX, bounds.minY, w, h, 14);
    ctx.fill();
    ctx.restore();

    // Clip decorative terrain patches & grid inside board
    ctx.save();
    this.roundRectPath(ctx, bounds.minX, bounds.minY, w, h, 14);
    ctx.clip();

    // Subtle organic meadow contours (deterministic pseudo-random)
    ctx.fillStyle = pal.terrainPatch;
    const step = 96;
    const startX = Math.floor(bounds.minX / step) * step;
    const startY = Math.floor(bounds.minY / step) * step;
    for (let gx = startX; gx <= bounds.maxX; gx += step) {
      for (let gy = startY; gy <= bounds.maxY; gy += step) {
        const hash = Math.sin(gx * 12.9898 + gy * 78.233) * 43758.5453;
        const frac = hash - Math.floor(hash);
        if (frac > 0.45) {
          const rx = 22 + frac * 34;
          const ry = 18 + ((frac * 7) % 1) * 26;
          ctx.beginPath();
          ctx.ellipse(gx + (frac - 0.5) * 40, gy + ((frac * 3.1) % 1 - 0.5) * 40, rx, ry, frac * 3, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    // Subtle drafting grid during Creative Phase
    if (state.phase === 'creative' && state.showGrid && !state.isMenuBackground) {
      const gridStep = 20;
      ctx.strokeStyle = pal.gridLine;
      ctx.lineWidth = 1 / Math.max(0.5, state.camera.zoom);
      ctx.beginPath();
      const firstX = Math.ceil(bounds.minX / gridStep) * gridStep;
      for (let x = firstX; x < bounds.maxX; x += gridStep) {
        ctx.moveTo(x, bounds.minY);
        ctx.lineTo(x, bounds.maxY);
      }
      const firstY = Math.ceil(bounds.minY / gridStep) * gridStep;
      for (let y = firstY; y < bounds.maxY; y += gridStep) {
        ctx.moveTo(bounds.minX, y);
        ctx.lineTo(bounds.maxX, y);
      }
      ctx.stroke();
    }

    ctx.restore();

    // Crisp board border
    ctx.strokeStyle = pal.terrainBorder;
    ctx.lineWidth = 2;
    this.roundRectPath(ctx, bounds.minX, bounds.minY, w, h, 14);
    ctx.stroke();
  }

  private drawRoads(
    ctx: CanvasRenderingContext2D,
    world: WorldData,
    graph: CompiledRoadGraph,
    traffic: TrafficEngine,
    pal: AtmosphericPalette,
    state: RenderContextState,
  ): void {
    const segments = world.segments;
    if (segments.length === 0) return;

    const telemetry = state.showHeatmap ? traffic.getTelemetry(world, graph) : null;

    // Pass 1: Sidewalk curbs (all segments)
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const seg of segments) {
      const a = graph.nodeMap.get(seg.startNodeId);
      const b = graph.nodeMap.get(seg.endNodeId);
      if (!a || !b) continue;
      const preset = ROAD_PRESETS[seg.presetId];
      if (!seg.decor.sidewalks || preset.sidewalkWidth <= 0) continue;

      const totalW = getRoadTotalWidth(preset, true);
      // Soft curb drop shadow
      ctx.strokeStyle = pal.shadowColor;
      ctx.lineWidth = totalW + 1.2;
      this.strokeQuad(ctx, a, seg, b);

      // Sidewalk surface
      ctx.strokeStyle = pal.sidewalk;
      ctx.lineWidth = totalW;
      this.strokeQuad(ctx, a, seg, b);
    }

    // Pass 2: Asphalt / Highway / Cobble roadbed (all segments)
    for (const seg of segments) {
      const a = graph.nodeMap.get(seg.startNodeId);
      const b = graph.nodeMap.get(seg.endNodeId);
      if (!a || !b) continue;
      const preset = ROAD_PRESETS[seg.presetId];
      const asphaltW = getRoadAsphaltWidth(preset);

      ctx.strokeStyle =
        preset.surfaceStyle === 'highway'
          ? pal.highwayAsphalt
          : preset.surfaceStyle === 'cobble'
            ? pal.cobble
            : pal.asphalt;
      ctx.lineWidth = asphaltW;
      this.strokeQuad(ctx, a, seg, b);
    }

    // Pass 2b: Junction apron fills for smooth intersection centers
    for (const node of world.nodes) {
      const deg = graph.nodeDegree.get(node.id) ?? 0;
      if (deg < 2) continue;
      let maxW = 0;
      let hasSidewalk = false;
      let style: 'asphalt' | 'highway' | 'cobble' = 'asphalt';
      for (const seg of segments) {
        if (seg.startNodeId === node.id || seg.endNodeId === node.id) {
          const p = ROAD_PRESETS[seg.presetId];
          const aw = getRoadAsphaltWidth(p);
          if (aw > maxW) {
            maxW = aw;
            style = p.surfaceStyle;
          }
          if (seg.decor.sidewalks && p.sidewalkWidth > 0) hasSidewalk = true;
        }
      }
      if (maxW > 0) {
        if (hasSidewalk) {
          ctx.fillStyle = pal.sidewalk;
          ctx.beginPath();
          ctx.arc(node.x, node.y, maxW * 0.5 + 1.8, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.fillStyle =
          style === 'highway'
            ? pal.highwayAsphalt
            : style === 'cobble'
              ? pal.cobble
              : pal.asphalt;
        ctx.beginPath();
        ctx.arc(node.x, node.y, maxW * 0.5 + 0.3, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Pass 3: Lane markings, medians, crosswalks, one-way arrows, heatmap
    for (const seg of segments) {
      const a = graph.nodeMap.get(seg.startNodeId);
      const b = graph.nodeMap.get(seg.endNodeId);
      if (!a || !b) continue;
      const preset = ROAD_PRESETS[seg.presetId];
      const meta = graph.segmentMeta.get(seg.id);
      if (!meta) continue;

      const p0 = { x: a.x, y: a.y };
      const p1 = { x: seg.controlX, y: seg.controlY };
      const p2 = { x: b.x, y: b.y };

      // Heatmap overlay tint
      if (telemetry) {
        const cong = telemetry.segmentCongestion.get(seg.id) ?? 0;
        const heatColor =
          cong < 0.35
            ? `rgba(60, 179, 113, ${(0.22 + cong * 0.4).toFixed(2)})`
            : cong < 0.7
              ? `rgba(235, 174, 52, ${(0.34 + cong * 0.3).toFixed(2)})`
              : `rgba(218, 72, 62, ${(0.46 + cong * 0.35).toFixed(2)})`;
        ctx.save();
        ctx.strokeStyle = heatColor;
        ctx.lineWidth = getRoadAsphaltWidth(preset) * 0.92;
        this.strokeQuad(ctx, a, seg, b);
        ctx.restore();
      }

      // Median strip (for Boulevard & Highway)
      if (preset.medianWidth >= 1.2) {
        const trimmedCenter = this.trimCenterlineForSeg(meta);
        if (trimmedCenter.length >= 2) {
          ctx.save();
          ctx.lineCap = 'round';
          ctx.strokeStyle =
            preset.surfaceStyle === 'highway' ? pal.medianConcrete : pal.medianGrass;
          ctx.lineWidth = preset.medianWidth;
          this.strokePoints(ctx, trimmedCenter);
          ctx.restore();
        }
      } else if (preset.forwardLanes > 0 && preset.backwardLanes > 0) {
        // Centerline yellow double or dashed divider
        const trimmedCenter = this.trimCenterlineForSeg(meta);
        if (trimmedCenter.length >= 2) {
          ctx.save();
          ctx.strokeStyle = pal.centerMarking;
          ctx.lineWidth = 0.24;
          ctx.setLineDash([2.8, 2.4]);
          this.strokePoints(ctx, trimmedCenter);
          ctx.restore();
        }
      }

      // Dashed divider between parallel lanes in the same direction
      this.drawLaneDividers(ctx, p0, p1, p2, preset, meta, world.settings.drivingSide, pal);

      // Subtle outer road edge lines on highways
      if (preset.surfaceStyle === 'highway') {
        const edgeOffset = getRoadAsphaltWidth(preset) * 0.5 - 0.85;
        for (const sign of [-1, 1]) {
          const edgePoly = sampleOffsetQuadBezier(p0, p1, p2, sign * edgeOffset, 24);
          ctx.save();
          ctx.strokeStyle = pal.laneMarking;
          ctx.lineWidth = 0.24;
          this.strokePoints(ctx, edgePoly.points);
          ctx.restore();
        }
      }

      // One-way directional chevrons on asphalt
      if (preset.backwardLanes === 0 && meta.forwardLaneIds.length > 0) {
        this.drawOneWayArrows(ctx, graph, meta.forwardLaneIds, pal);
      }

      // Crosswalks near junctions (degree >= 3)
      if (seg.decor.crosswalks) {
        this.drawCrosswalks(ctx, seg, graph, meta, preset, pal);
      }

      // Roadside auto-decorations (street lights, roadside trees, median trees)
      this.drawRoadsideDecor(ctx, seg, p0, p1, p2, meta, preset, pal);
    }
  }

  private trimCenterlineForSeg(meta: {
    centerline: ReturnType<typeof sampleOffsetQuadBezier>;
    startSetback: number;
    endSetback: number;
  }): Vec2[] {
    const pts: Vec2[] = [];
    const total = meta.centerline.totalLength;
    const sMin = meta.startSetback + 0.5;
    const sMax = total - meta.endSetback - 0.5;
    if (sMax <= sMin + 1) return pts;
    const steps = Math.max(4, Math.ceil((sMax - sMin) / 4));
    for (let i = 0; i <= steps; i++) {
      const s = lerp(sMin, sMax, i / steps);
      pts.push(samplePolylineAt(meta.centerline, s).point);
    }
    return pts;
  }

  private drawLaneDividers(
    ctx: CanvasRenderingContext2D,
    p0: Vec2,
    p1: Vec2,
    p2: Vec2,
    preset: (typeof ROAD_PRESETS)[RoadPresetId],
    meta: { centerline: ReturnType<typeof sampleOffsetQuadBezier>; startSetback: number; endSetback: number },
    drivingSide: 'left' | 'right',
    pal: AtmosphericPalette,
  ): void {
    const dividerOffsets: number[] = [];
    if (preset.backwardLanes === 0) {
      for (let i = 1; i < preset.forwardLanes; i++) {
        dividerOffsets.push((i - preset.forwardLanes / 2) * preset.laneWidth);
      }
    } else {
      const sideSign = drivingSide === 'left' ? -1 : 1;
      for (let i = 1; i < preset.forwardLanes; i++) {
        dividerOffsets.push(sideSign * (preset.medianWidth * 0.5 + i * preset.laneWidth));
      }
      for (let j = 1; j < preset.backwardLanes; j++) {
        dividerOffsets.push(-sideSign * (preset.medianWidth * 0.5 + j * preset.laneWidth));
      }
    }

    if (dividerOffsets.length === 0) return;

    ctx.save();
    ctx.strokeStyle = pal.laneMarking;
    ctx.lineWidth = 0.22;
    ctx.setLineDash([2.4, 2.8]);
    const total = meta.centerline.totalLength;
    const sMin = meta.startSetback + 1.2;
    const sMax = total - meta.endSetback - 1.2;
    if (sMax > sMin + 2) {
      for (const off of dividerOffsets) {
        const poly = sampleOffsetQuadBezier(p0, p1, p2, off, 22);
        const pts: Vec2[] = [];
        const steps = Math.max(4, Math.ceil((sMax - sMin) / 5));
        for (let k = 0; k <= steps; k++) {
          const s = lerp(sMin, sMax, k / steps);
          pts.push(samplePolylineAt(poly, clamp(s, 0, poly.totalLength)).point);
        }
        this.strokePoints(ctx, pts);
      }
    }
    ctx.restore();
  }

  private drawOneWayArrows(
    ctx: CanvasRenderingContext2D,
    graph: CompiledRoadGraph,
    laneIds: string[],
    pal: AtmosphericPalette,
  ): void {
    ctx.save();
    ctx.fillStyle = pal.laneMarking;
    for (const lid of laneIds) {
      const lane = graph.lanes.get(lid);
      if (!lane || lane.length < 14) continue;
      const count = Math.max(1, Math.min(4, Math.floor(lane.length / 26)));
      for (let i = 1; i <= count; i++) {
        const s = (lane.length * i) / (count + 1);
        const sample = samplePolylineAt(lane.polyline, s);
        ctx.save();
        ctx.translate(sample.point.x, sample.point.y);
        ctx.rotate(sample.angle);
        ctx.beginPath();
        ctx.moveTo(1.7, 0);
        ctx.lineTo(-0.9, -1.05);
        ctx.lineTo(-0.35, 0);
        ctx.lineTo(-0.9, 1.05);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
    }
    ctx.restore();
  }

  private drawCrosswalks(
    ctx: CanvasRenderingContext2D,
    seg: RoadSegment,
    graph: CompiledRoadGraph,
    meta: { centerline: ReturnType<typeof sampleOffsetQuadBezier>; startSetback: number; endSetback: number },
    preset: (typeof ROAD_PRESETS)[RoadPresetId],
    pal: AtmosphericPalette,
  ): void {
    const startDeg = graph.nodeDegree.get(seg.startNodeId) ?? 0;
    const endDeg = graph.nodeDegree.get(seg.endNodeId) ?? 0;
    const halfW = getRoadAsphaltWidth(preset) * 0.5 - 0.9;

    const drawZebraAt = (s: number): void => {
      if (s < 2 || s > meta.centerline.totalLength - 2) return;
      const sample = samplePolylineAt(meta.centerline, s);
      ctx.save();
      ctx.translate(sample.point.x, sample.point.y);
      ctx.rotate(sample.angle);
      ctx.fillStyle = pal.laneMarking;
      const stripeSpacing = 1.25;
      for (let y = -halfW + 0.5; y <= halfW - 0.5; y += stripeSpacing) {
        ctx.fillRect(-1.1, y - 0.28, 2.2, 0.56);
      }
      ctx.restore();
    };

    if (startDeg >= 3 && meta.startSetback > 1) {
      drawZebraAt(meta.startSetback + 0.8);
    }
    if (endDeg >= 3 && meta.endSetback > 1) {
      drawZebraAt(meta.centerline.totalLength - meta.endSetback - 0.8);
    }
  }

  private drawRoadsideDecor(
    ctx: CanvasRenderingContext2D,
    seg: RoadSegment,
    p0: Vec2,
    p1: Vec2,
    p2: Vec2,
    meta: { centerline: ReturnType<typeof sampleOffsetQuadBezier>; startSetback: number; endSetback: number },
    preset: (typeof ROAD_PRESETS)[RoadPresetId],
    pal: AtmosphericPalette,
  ): void {
    const total = meta.centerline.totalLength;
    const sMin = meta.startSetback + 7;
    const sMax = total - meta.endSetback - 7;
    if (sMax <= sMin) return;

    const halfTotal = getRoadTotalWidth(preset, seg.decor.sidewalks) * 0.5;

    // Street lights along corridor
    if (seg.decor.streetLights) {
      const spacing = 26;
      const lampOffset = halfTotal - (seg.decor.sidewalks ? 0.8 : -1.0);
      for (let s = sMin; s <= sMax; s += spacing) {
        const t = clamp(s / total, 0.05, 0.95);
        const pt = evalQuadBezier(p0, p1, p2, t);
        const tang = evalQuadBezierTangent(p0, p1, p2, t);
        const norm = rightNormal(tang);

        const sides = preset.backwardLanes === 0 ? [1] : [-1, 1];
        for (const side of sides) {
          const lx = pt.x + norm.x * lampOffset * side;
          const ly = pt.y + norm.y * lampOffset * side;

          if (pal.nightFactor > 0.2) {
            const grad = ctx.createRadialGradient(lx, ly, 0.5, lx, ly, 12);
            grad.addColorStop(0, `rgba(255, 222, 148, ${(pal.nightFactor * 0.42).toFixed(3)})`);
            grad.addColorStop(1, 'rgba(255, 210, 120, 0)');
            ctx.fillStyle = grad;
            ctx.beginPath();
            ctx.arc(lx, ly, 12, 0, Math.PI * 2);
            ctx.fill();
          }

          ctx.fillStyle = pal.nightFactor > 0.3 ? '#FCE4A6' : '#566068';
          ctx.beginPath();
          ctx.arc(lx, ly, 0.65, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    // Roadside ornamental trees
    if (seg.decor.roadsideTrees) {
      const spacing = 28;
      const treeOffset = halfTotal + 3.4;
      for (let s = sMin + 9; s <= sMax; s += spacing) {
        const t = clamp(s / total, 0.06, 0.94);
        const pt = evalQuadBezier(p0, p1, p2, t);
        const tang = evalQuadBezierTangent(p0, p1, p2, t);
        const norm = rightNormal(tang);
        for (const side of [-1, 1]) {
          const tx = pt.x + norm.x * treeOffset * side;
          const ty = pt.y + norm.y * treeOffset * side;
          this.drawMiniRoadsideTree(ctx, tx, ty, 2.7, pal);
        }
      }
    }

    // Median trees on Boulevards
    if (seg.decor.medianTrees && preset.medianWidth >= 1.8) {
      const spacing = 22;
      for (let s = sMin + 4; s <= sMax; s += spacing) {
        const sample = samplePolylineAt(meta.centerline, s);
        this.drawMiniRoadsideTree(ctx, sample.point.x, sample.point.y, 1.85, pal);
      }
    }
  }

  private drawMiniRoadsideTree(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    r: number,
    pal: AtmosphericPalette,
  ): void {
    // Shadow
    ctx.fillStyle = pal.shadowColor;
    ctx.beginPath();
    ctx.arc(
      x + pal.sunDirX * r * 0.7 * pal.shadowScale,
      y + pal.sunDirY * r * 0.7 * pal.shadowScale,
      r * 0.95,
      0,
      Math.PI * 2,
    );
    ctx.fill();

    // Canopy
    ctx.fillStyle = pal.nightFactor > 0.5 ? '#28453B' : '#5F8F5C';
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();

    // Sunlit highlight
    ctx.fillStyle = pal.nightFactor > 0.5 ? '#355A4D' : '#7BA86F';
    ctx.beginPath();
    ctx.arc(x - r * 0.25, y - r * 0.25, r * 0.55, 0, Math.PI * 2);
    ctx.fill();
  }

  private drawTrafficSignals(
    ctx: CanvasRenderingContext2D,
    graph: CompiledRoadGraph,
    traffic: TrafficEngine,
    pal: AtmosphericPalette,
  ): void {
    for (const junction of graph.junctions.values()) {
      if (!junction.hasTrafficLight) continue;
      for (const [inLaneId, phaseIdx] of junction.incomingLanePhase) {
        const lane = graph.lanes.get(inLaneId);
        if (!lane || lane.laneIndex !== 0) continue;

        const sig = traffic.getJunctionSignalState(junction, phaseIdx);
        const endSample = samplePolylineAt(lane.polyline, Math.max(0, lane.length - 0.6));
        const norm = rightNormal(endSample.tangent);

        // Stop bar on asphalt
        ctx.save();
        ctx.translate(endSample.point.x, endSample.point.y);
        ctx.rotate(endSample.angle);
        ctx.fillStyle =
          sig.aspect === 'green'
            ? '#38B27A'
            : sig.aspect === 'yellow'
              ? '#E9B13D'
              : '#D94F48';
        ctx.fillRect(-0.55, -1.5, 0.7, 3.0);
        ctx.restore();

        // Compact signal beacon beside approach
        const bx = endSample.point.x + norm.x * 2.5;
        const by = endSample.point.y + norm.y * 2.5;
        ctx.fillStyle = '#20282F';
        ctx.beginPath();
        ctx.arc(bx, by, 1.35, 0, Math.PI * 2);
        ctx.fill();

        const lightColor =
          sig.aspect === 'green'
            ? '#42D98D'
            : sig.aspect === 'yellow'
              ? '#F7C64B'
              : '#F05B52';

        if (pal.nightFactor > 0.2) {
          ctx.fillStyle =
            sig.aspect === 'green'
              ? 'rgba(66, 217, 141, 0.32)'
              : sig.aspect === 'yellow'
                ? 'rgba(247, 198, 75, 0.32)'
                : 'rgba(240, 91, 82, 0.32)';
          ctx.beginPath();
          ctx.arc(bx, by, 3.4, 0, Math.PI * 2);
          ctx.fill();
        }

        ctx.fillStyle = lightColor;
        ctx.beginPath();
        ctx.arc(bx, by, 0.85, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  private drawVehicle(
    ctx: CanvasRenderingContext2D,
    v: Vehicle,
    pal: AtmosphericPalette,
    elapsedSec: number,
    isSelected: boolean,
  ): void {
    const spec = VEHICLE_SPECS[v.cls];
    const halfL = v.length * 0.5;
    const halfW = v.width * 0.5;

    ctx.save();
    ctx.translate(v.x, v.y);
    ctx.rotate(v.angle);

    // Selected / Followed vehicle ring
    if (isSelected) {
      ctx.strokeStyle = '#38B28B';
      ctx.lineWidth = 0.55;
      ctx.beginPath();
      ctx.ellipse(0, 0, halfL + 1.4, halfW + 1.2, 0, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Headlight cones at night or rain
    if (v.headlightsOn) {
      const coneLen = spec.bodyStyle === 'moto' ? 9 : 14;
      const grad = ctx.createLinearGradient(halfL, 0, halfL + coneLen, 0);
      grad.addColorStop(
        0,
        `rgba(255, 245, 210, ${(0.22 + pal.nightFactor * 0.34).toFixed(3)})`,
      );
      grad.addColorStop(1, 'rgba(255, 245, 210, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(halfL, -halfW * 0.55);
      ctx.lineTo(halfL + coneLen, -halfW * 1.9);
      ctx.lineTo(halfL + coneLen, halfW * 1.9);
      ctx.lineTo(halfL, halfW * 0.55);
      ctx.closePath();
      ctx.fill();
    }

    // Ground drop shadow
    ctx.fillStyle = pal.shadowColor;
    this.roundRectPath(ctx, -halfL + 0.35, -halfW + 0.45, v.length, v.width, 0.6);
    ctx.fill();

    // Vehicle body styling per class
    if (spec.bodyStyle === 'moto') {
      // Motorcycle frame + rider helmet
      ctx.fillStyle = v.color;
      this.roundRectPath(ctx, -halfL, -halfW * 0.65, v.length, v.width * 1.3, 0.45);
      ctx.fill();
      ctx.fillStyle = '#2A333B';
      ctx.beginPath();
      ctx.arc(-0.15, 0, halfW * 0.68, 0, Math.PI * 2);
      ctx.fill();
    } else if (spec.bodyStyle === 'semi') {
      // Trailer (rear) + tractor cab (front)
      const cabLen = 3.2;
      const trailerLen = v.length - cabLen - 0.5;
      ctx.fillStyle = v.color;
      this.roundRectPath(ctx, -halfL, -halfW, trailerLen, v.width, 0.35);
      ctx.fill();
      // Roof ribs on container
      ctx.fillStyle = 'rgba(255,255,255,0.16)';
      ctx.fillRect(-halfL + 0.5, -halfW + 0.35, trailerLen - 1.0, v.width - 0.7);
      // Hitch
      ctx.fillStyle = '#2B3136';
      ctx.fillRect(halfL - cabLen - 0.6, -0.45, 0.7, 0.9);
      // Tractor cab
      ctx.fillStyle = '#ECE8DF';
      this.roundRectPath(ctx, halfL - cabLen, -halfW * 0.94, cabLen, v.width * 0.94, 0.5);
      ctx.fill();
      // Windshield
      ctx.fillStyle = '#293945';
      ctx.fillRect(halfL - 1.15, -halfW * 0.75, 0.72, v.width * 0.75);
    } else if (spec.bodyStyle === 'truck') {
      const cabLen = 2.3;
      const boxLen = v.length - cabLen - 0.25;
      ctx.fillStyle = '#F2EFE8';
      this.roundRectPath(ctx, -halfL, -halfW, boxLen, v.width, 0.3);
      ctx.fill();
      ctx.fillStyle = v.color;
      this.roundRectPath(ctx, halfL - cabLen, -halfW * 0.92, cabLen, v.width * 0.92, 0.45);
      ctx.fill();
      ctx.fillStyle = '#293945';
      ctx.fillRect(halfL - 0.95, -halfW * 0.74, 0.6, v.width * 0.74);
    } else if (spec.bodyStyle === 'bus') {
      ctx.fillStyle = v.color;
      this.roundRectPath(ctx, -halfL, -halfW, v.length, v.width, 0.65);
      ctx.fill();
      // Crisp light roof panel + AC units
      ctx.fillStyle = 'rgba(250, 248, 242, 0.85)';
      this.roundRectPath(ctx, -halfL + 1.0, -halfW + 0.28, v.length - 2.3, v.width - 0.56, 0.35);
      ctx.fill();
      ctx.fillStyle = '#C9CFD4';
      ctx.fillRect(-1.4, -halfW + 0.5, 2.4, v.width - 1.0);
      // Front windshield
      ctx.fillStyle = '#253542';
      ctx.fillRect(halfL - 1.1, -halfW + 0.28, 0.75, v.width - 0.56);
    } else {
      // Car / SUV / Sport / Van
      ctx.fillStyle = v.color;
      this.roundRectPath(ctx, -halfL, -halfW, v.length, v.width, 0.65);
      ctx.fill();

      // Cabin glass & roof
      const roofStart = spec.bodyStyle === 'van' ? -halfL + 0.45 : -halfL + v.length * 0.2;
      const roofLen = spec.bodyStyle === 'van' ? v.length * 0.72 : v.length * 0.52;
      ctx.fillStyle = '#263642';
      this.roundRectPath(
        ctx,
        roofStart,
        -halfW * 0.78,
        roofLen,
        v.width * 0.78,
        0.4,
      );
      ctx.fill();

      // Roof cap
      ctx.fillStyle = v.color;
      this.roundRectPath(
        ctx,
        roofStart + 0.35,
        -halfW * 0.64,
        roofLen - 0.95,
        v.width * 0.64,
        0.3,
      );
      ctx.fill();

      if (spec.bodyStyle === 'sport') {
        ctx.fillStyle = 'rgba(255,255,255,0.45)';
        ctx.fillRect(-halfL + 0.3, -0.14, v.length - 0.6, 0.28);
      }
    }

    // Headlight dots
    ctx.fillStyle = v.headlightsOn ? '#FFF8D6' : '#DCE2E6';
    ctx.fillRect(halfL - 0.28, -halfW * 0.72, 0.28, 0.36);
    ctx.fillRect(halfL - 0.28, halfW * 0.36, 0.28, 0.36);

    // Brake lights
    if (v.braking) {
      ctx.fillStyle = '#FF4338';
      ctx.fillRect(-halfL, -halfW * 0.76, 0.32, 0.45);
      ctx.fillRect(-halfL, halfW * 0.31, 0.32, 0.45);
      if (pal.nightFactor > 0.2) {
        ctx.fillStyle = 'rgba(255, 67, 56, 0.35)';
        ctx.beginPath();
        ctx.arc(-halfL - 0.2, 0, halfW * 1.15, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Turn signal blinker
    const blinkOn = Math.floor(elapsedSec * 3.5) % 2 === 0;
    if (v.blinker !== 'none' && blinkOn) {
      const ySide = v.blinker === 'left' ? -halfW * 0.82 : halfW * 0.5;
      ctx.fillStyle = '#FFAE2B';
      ctx.fillRect(halfL - 0.35, ySide, 0.35, 0.32);
      ctx.fillRect(-halfL, ySide, 0.35, 0.32);
    }

    ctx.restore();
  }

  private drawProp(
    ctx: CanvasRenderingContext2D,
    prop: EnvironmentProp,
    pal: AtmosphericPalette,
    elapsedSec: number,
    isSelected: boolean,
  ): void {
    const spec = PROP_SPECS[prop.kind];
    if (!spec) return;

    ctx.save();
    ctx.translate(prop.x, prop.y);
    ctx.scale(prop.scale, prop.scale);

    // Selection ring
    if (isSelected) {
      ctx.save();
      ctx.strokeStyle = '#2E6B5E';
      ctx.lineWidth = 1.2 / prop.scale;
      ctx.setLineDash([2.5, 2]);
      ctx.beginPath();
      ctx.arc(0, 0, spec.radius + 2.4, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    const sx = pal.sunDirX * spec.elevation * 0.55 * pal.shadowScale;
    const sy = pal.sunDirY * spec.elevation * 0.55 * pal.shadowScale;
    const night = pal.nightFactor;

    switch (prop.kind) {
      case 'pond': {
        ctx.rotate(prop.rotation);
        // Stone bank
        ctx.fillStyle = night > 0.5 ? '#3C4646' : '#C6C1B2';
        ctx.beginPath();
        ctx.ellipse(0, 0, 11.2, 7.6, 0, 0, Math.PI * 2);
        ctx.fill();
        // Water body
        ctx.fillStyle = night > 0.5 ? '#20414E' : '#6AA3B2';
        ctx.beginPath();
        ctx.ellipse(0, 0, 9.8, 6.4, 0, 0, Math.PI * 2);
        ctx.fill();
        // Animated subtle water ripples
        const pulse = (elapsedSec * 0.45) % 1;
        ctx.strokeStyle = `rgba(235, 248, 252, ${(0.35 * (1 - pulse)).toFixed(3)})`;
        ctx.lineWidth = 0.45;
        ctx.beginPath();
        ctx.ellipse(-2, -1, 2 + pulse * 4.5, 1.3 + pulse * 3, 0, 0, Math.PI * 2);
        ctx.stroke();
        break;
      }

      case 'plaza_tile': {
        ctx.rotate(prop.rotation);
        ctx.fillStyle = night > 0.5 ? '#3A4348' : '#DDD6C7';
        this.roundRectPath(ctx, -9, -9, 18, 18, 2.2);
        ctx.fill();
        ctx.strokeStyle = night > 0.5 ? 'rgba(255,255,255,0.07)' : 'rgba(55,50,42,0.12)';
        ctx.lineWidth = 0.4;
        for (let i = -6; i <= 6; i += 3) {
          ctx.beginPath();
          ctx.moveTo(i, -9);
          ctx.lineTo(i, 9);
          ctx.moveTo(-9, i);
          ctx.lineTo(9, i);
          ctx.stroke();
        }
        break;
      }

      case 'flower_bed': {
        ctx.rotate(prop.rotation);
        ctx.fillStyle = night > 0.5 ? '#3C4440' : '#CBC2B0';
        this.roundRectPath(ctx, -4.6, -2.5, 9.2, 5.0, 1.4);
        ctx.fill();
        ctx.fillStyle = night > 0.5 ? '#2B4A38' : '#658F5C';
        this.roundRectPath(ctx, -4.0, -1.9, 8.0, 3.8, 1.0);
        ctx.fill();
        const blossoms = ['#E5806E', '#F0C65B', '#E9A5B7', '#FAF5E8'];
        for (let i = 0; i < 8; i++) {
          ctx.fillStyle = blossoms[(i + prop.variant) % blossoms.length];
          ctx.beginPath();
          ctx.arc(-2.8 + (i % 4) * 1.85, i < 4 ? -0.8 : 0.85, 0.55, 0, Math.PI * 2);
          ctx.fill();
        }
        break;
      }

      case 'tree_oak':
      case 'tree_sakura': {
        const isSakura = prop.kind === 'tree_sakura';
        // Shadow
        ctx.fillStyle = pal.shadowColor;
        ctx.beginPath();
        ctx.arc(sx, sy, 4.9, 0, Math.PI * 2);
        ctx.fill();
        // Multi-lobe organic crown
        const baseColor = isSakura
          ? night > 0.5
            ? '#6D4C56'
            : '#E09CA8'
          : night > 0.5
            ? '#2A4A3E'
            : '#598A57';
        const hiColor = isSakura
          ? night > 0.5
            ? '#88606C'
            : '#F1BCC6'
          : night > 0.5
            ? '#385F4E'
            : '#76A96C';

        ctx.fillStyle = baseColor;
        ctx.beginPath();
        ctx.arc(0, 0, 4.8, 0, Math.PI * 2);
        ctx.arc(-2.4, 1.6, 3.0, 0, Math.PI * 2);
        ctx.arc(2.5, -1.2, 3.1, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = hiColor;
        ctx.beginPath();
        ctx.arc(-1.1, -1.3, 2.9, 0, Math.PI * 2);
        ctx.fill();
        break;
      }

      case 'tree_pine': {
        ctx.fillStyle = pal.shadowColor;
        ctx.beginPath();
        ctx.arc(sx, sy, 4.3, 0, Math.PI * 2);
        ctx.fill();

        const layers = [
          { r: 4.5, col: night > 0.5 ? '#1D3933' : '#38634F' },
          { r: 3.1, col: night > 0.5 ? '#264941' : '#4A7B62' },
          { r: 1.7, col: night > 0.5 ? '#325D53' : '#659678' },
        ];
        for (const l of layers) {
          ctx.fillStyle = l.col;
          ctx.beginPath();
          for (let i = 0; i < 10; i++) {
            const ang = (i / 10) * Math.PI * 2 + prop.rotation;
            const rad = i % 2 === 0 ? l.r : l.r * 0.68;
            const px = Math.cos(ang) * rad;
            const py = Math.sin(ang) * rad;
            if (i === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          }
          ctx.closePath();
          ctx.fill();
        }
        break;
      }

      case 'tree_palm': {
        ctx.fillStyle = pal.shadowColor;
        ctx.beginPath();
        ctx.arc(sx, sy, 3.9, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle = night > 0.5 ? '#2D4E3B' : '#62934C';
        ctx.lineWidth = 1.35;
        ctx.lineCap = 'round';
        for (let i = 0; i < 6; i++) {
          const ang = prop.rotation + (i / 6) * Math.PI * 2;
          ctx.beginPath();
          ctx.moveTo(0, 0);
          ctx.quadraticCurveTo(
            Math.cos(ang + 0.25) * 2.5,
            Math.sin(ang + 0.25) * 2.5,
            Math.cos(ang) * 4.5,
            Math.sin(ang) * 4.5,
          );
          ctx.stroke();
        }
        ctx.fillStyle = '#8B6B45';
        ctx.beginPath();
        ctx.arc(0, 0, 0.9, 0, Math.PI * 2);
        ctx.fill();
        break;
      }

      case 'bush_cluster': {
        ctx.fillStyle = pal.shadowColor;
        ctx.beginPath();
        ctx.arc(sx * 0.8, sy * 0.8, 3.1, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = night > 0.5 ? '#2C4E3E' : '#6A9A5E';
        ctx.beginPath();
        ctx.arc(-1.1, 0.4, 2.2, 0, Math.PI * 2);
        ctx.arc(1.4, -0.5, 2.0, 0, Math.PI * 2);
        ctx.arc(0.4, 1.3, 1.7, 0, Math.PI * 2);
        ctx.fill();
        break;
      }

      case 'rock_garden': {
        ctx.rotate(prop.rotation);
        ctx.fillStyle = pal.shadowColor;
        ctx.beginPath();
        ctx.ellipse(sx * 0.6, sy * 0.6, 3.3, 2.4, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = night > 0.5 ? '#525A5E' : '#9E9F97';
        ctx.beginPath();
        ctx.ellipse(-0.8, 0, 2.4, 1.8, 0.3, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = night > 0.5 ? '#616A6F' : '#B5B5AC';
        ctx.beginPath();
        ctx.ellipse(1.5, 0.7, 1.6, 1.2, -0.4, 0, Math.PI * 2);
        ctx.fill();
        break;
      }

      case 'fountain': {
        ctx.fillStyle = pal.shadowColor;
        ctx.beginPath();
        ctx.arc(sx * 0.6, sy * 0.6, 6.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = night > 0.5 ? '#4C565B' : '#DFD9CB';
        ctx.beginPath();
        ctx.arc(0, 0, 6.0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = night > 0.5 ? '#265363' : '#73B2C2';
        ctx.beginPath();
        ctx.arc(0, 0, 4.9, 0, Math.PI * 2);
        ctx.fill();
        // Animated spray ring
        const rPulse = 1.5 + ((elapsedSec * 1.4) % 2.8);
        ctx.strokeStyle = 'rgba(240, 250, 255, 0.65)';
        ctx.lineWidth = 0.5;
        ctx.beginPath();
        ctx.arc(0, 0, rPulse, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = '#F5F4EE';
        ctx.beginPath();
        ctx.arc(0, 0, 1.3, 0, Math.PI * 2);
        ctx.fill();
        break;
      }

      case 'lamp_modern':
      case 'lamp_classic': {
        const isClassic = prop.kind === 'lamp_classic';
        if (night > 0.15) {
          const glow = ctx.createRadialGradient(0, 0, 0.5, 0, 0, 14);
          glow.addColorStop(
            0,
            isClassic
              ? `rgba(255, 198, 108, ${(night * 0.52).toFixed(3)})`
              : `rgba(255, 232, 168, ${(night * 0.48).toFixed(3)})`,
          );
          glow.addColorStop(1, 'rgba(255, 200, 110, 0)');
          ctx.fillStyle = glow;
          ctx.beginPath();
          ctx.arc(0, 0, 14, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.fillStyle = pal.shadowColor;
        ctx.beginPath();
        ctx.arc(sx * 0.7, sy * 0.7, 1.1, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#39434B';
        ctx.beginPath();
        ctx.arc(0, 0, 1.0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = night > 0.25 ? '#FFF0B8' : '#D2D6D9';
        ctx.beginPath();
        ctx.arc(0, 0, 0.55, 0, Math.PI * 2);
        ctx.fill();
        break;
      }

      case 'bus_stop': {
        ctx.rotate(prop.rotation);
        ctx.fillStyle = pal.shadowColor;
        this.roundRectPath(ctx, -4.2 + 0.8, -1.8 + 0.8, 8.4, 3.6, 0.6);
        ctx.fill();
        ctx.fillStyle = night > 0.5 ? '#2B4C45' : '#33655A';
        this.roundRectPath(ctx, -4.2, -1.8, 8.4, 3.6, 0.6);
        ctx.fill();
        ctx.fillStyle = night > 0.4 ? '#FDE49E' : '#EAE5DA';
        ctx.fillRect(-3.4, -0.5, 6.8, 1.0);
        break;
      }

      default: {
        // 2.5D Architectural Buildings!
        this.drawBuilding25D(ctx, prop, spec, pal, sx, sy);
        break;
      }
    }

    ctx.restore();
  }

  private drawBuilding25D(
    ctx: CanvasRenderingContext2D,
    prop: EnvironmentProp,
    spec: (typeof PROP_SPECS)[PropKind],
    pal: AtmosphericPalette,
    sx: number,
    sy: number,
  ): void {
    ctx.rotate(prop.rotation);
    const w = spec.width;
    const d = spec.depth;
    const hw = w * 0.5;
    const hd = d * 0.5;
    const night = pal.nightFactor;

    // Ground cast shadow
    ctx.fillStyle = pal.shadowColor;
    this.roundRectPath(ctx, -hw + sx * 0.85, -hd + sy * 0.85, w, d, 1.2);
    ctx.fill();

    // Extruded building base / facade (subtle 2.5D depth)
    const wallShift = clamp(spec.elevation * 0.16, 1.0, 3.4);
    ctx.fillStyle = night > 0.5 ? '#26323C' : '#C4BCAE';
    this.roundRectPath(ctx, -hw, -hd, w, d, 1.1);
    ctx.fill();

    // Elevated roof offset gently upward-left for tactile architectural diorama depth
    const rx = -hw - wallShift * 0.45;
    const ry = -hd - wallShift;

    let roofColor = spec.swatchColor;
    if (night > 0.5) {
      if (prop.kind === 'house_terracotta') roofColor = '#6B3D2D';
      else if (prop.kind === 'glass_tower') roofColor = '#2B4454';
      else if (prop.kind === 'charging_hub') roofColor = '#245247';
      else if (prop.kind === 'cafe_corner') roofColor = '#6E4E31';
      else roofColor = '#46525C';
    }

    ctx.fillStyle = roofColor;
    this.roundRectPath(ctx, rx, ry, w, d, 1.1);
    ctx.fill();

    // Crisp architectural roof detail
    if (prop.kind === 'house_terracotta' || prop.kind === 'house_modern') {
      // Pitched ridge line
      ctx.strokeStyle = 'rgba(255,255,255,0.28)';
      ctx.lineWidth = 0.7;
      ctx.beginPath();
      ctx.moveTo(rx + 1.5, ry + d * 0.5);
      ctx.lineTo(rx + w - 1.5, ry + d * 0.5);
      ctx.stroke();
    } else if (prop.kind === 'glass_tower') {
      // Architectural skylight cross-grid
      ctx.strokeStyle = night > 0.4 ? 'rgba(180, 224, 240, 0.35)' : 'rgba(240, 248, 252, 0.45)';
      ctx.lineWidth = 0.55;
      for (let i = 3; i < w; i += 4.5) {
        ctx.beginPath();
        ctx.moveTo(rx + i, ry + 1);
        ctx.lineTo(rx + i, ry + d - 1);
        ctx.stroke();
      }
      ctx.fillStyle = night > 0.4 ? '#426678' : '#7CA2B5';
      this.roundRectPath(ctx, rx + 3, ry + 3, w - 6, d - 6, 0.8);
      ctx.fill();
    } else if (prop.kind === 'apartment' || prop.kind === 'shophouse') {
      // Inner parapet terrace + rooftop HVAC units
      ctx.fillStyle = night > 0.5 ? '#354049' : '#DFD9CB';
      this.roundRectPath(ctx, rx + 1.4, ry + 1.4, w - 2.8, d - 2.8, 0.7);
      ctx.fill();
      ctx.fillStyle = night > 0.5 ? '#54606A' : '#B5AFA2';
      ctx.fillRect(rx + 3.0, ry + 3.0, 3.6, 2.5);
      ctx.fillRect(rx + w - 6.8, ry + d - 5.5, 3.2, 2.2);
    } else if (prop.kind === 'clock_tower') {
      // Pyramid spire & glowing clock face halo
      ctx.fillStyle = night > 0.5 ? '#5E5346' : '#D5C3A5';
      this.roundRectPath(ctx, rx + 1.6, ry + 1.6, w - 3.2, d - 3.2, 0.8);
      ctx.fill();
      ctx.fillStyle = night > 0.3 ? '#FFE7A3' : '#FAF6EE';
      ctx.beginPath();
      ctx.arc(rx + w * 0.5, ry + d * 0.5, 2.0, 0, Math.PI * 2);
      ctx.fill();
    } else if (prop.kind === 'charging_hub') {
      // Solar canopy stripes
      ctx.fillStyle = night > 0.5 ? '#203E47' : '#2C5C69';
      this.roundRectPath(ctx, rx + 1.5, ry + 1.5, w - 3, d - 3, 0.6);
      ctx.fill();
      ctx.fillStyle = '#5FD1B0';
      ctx.fillRect(rx + 2.5, ry + d * 0.5 - 0.5, w - 5, 1.0);
    }

    // Warm night-time illuminated window glow along south facade
    if (night > 0.25) {
      ctx.fillStyle = `rgba(255, 222, 138, ${(night * 0.88).toFixed(3)})`;
      const count = Math.max(2, Math.floor(w / 4.2));
      for (let i = 0; i < count; i++) {
        const wx = -hw + 2.2 + (i * (w - 4.4)) / Math.max(1, count - 1) - 0.7;
        ctx.fillRect(wx, hd - 1.35, 1.4, 0.9);
      }
      // Ambient warm spill on ground
      const glow = ctx.createRadialGradient(0, hd, 1, 0, hd, w * 0.65);
      glow.addColorStop(0, `rgba(255, 210, 128, ${(night * 0.2).toFixed(3)})`);
      glow.addColorStop(1, 'rgba(255, 210, 128, 0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(0, hd, w * 0.65, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  private drawRoadPreview(
    ctx: CanvasRenderingContext2D,
    preview: RoadBuildPreview,
    drivingSide: 'left' | 'right',
    pal: AtmosphericPalette,
  ): void {
    const preset = ROAD_PRESETS[preview.presetId];
    const width = getRoadAsphaltWidth(preset);

    ctx.save();
    ctx.lineCap = 'round';
    ctx.strokeStyle = preview.valid
      ? 'rgba(46, 107, 94, 0.36)'
      : 'rgba(191, 67, 66, 0.36)';
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.moveTo(preview.start.x, preview.start.y);
    ctx.quadraticCurveTo(preview.control.x, preview.control.y, preview.end.x, preview.end.y);
    ctx.stroke();

    // Dashed centerline guide
    ctx.strokeStyle = preview.valid ? '#2E6B5E' : '#BF4342';
    ctx.lineWidth = 0.7;
    ctx.setLineDash([2.2, 2.2]);
    ctx.beginPath();
    ctx.moveTo(preview.start.x, preview.start.y);
    ctx.quadraticCurveTo(preview.control.x, preview.control.y, preview.end.x, preview.end.y);
    ctx.stroke();
    ctx.setLineDash([]);

    // Direction arrows for one-way preview
    if (preset.backwardLanes === 0 && preview.lengthMeters > 10) {
      const mid = evalQuadBezier(preview.start, preview.control, preview.end, 0.5);
      const tang = evalQuadBezierTangent(preview.start, preview.control, preview.end, 0.5);
      ctx.save();
      ctx.translate(mid.x, mid.y);
      ctx.rotate(Math.atan2(tang.y, tang.x));
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.moveTo(2.4, 0);
      ctx.lineTo(-1.4, -1.5);
      ctx.lineTo(-0.5, 0);
      ctx.lineTo(-1.4, 1.5);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    // Snap indicator rings
    for (const [pt, snapped] of [
      [preview.start, preview.snapStart],
      [preview.end, preview.snapEnd],
    ] as [Vec2, boolean][]) {
      ctx.fillStyle = snapped ? '#2E6B5E' : '#FFFFFF';
      ctx.strokeStyle = preview.valid ? '#2E6B5E' : '#BF4342';
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, snapped ? 3.2 : 2.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    // Length & preset badge floating at midpoint
    const midPt = evalQuadBezier(preview.start, preview.control, preview.end, 0.5);
    const label = `${Math.round(preview.lengthMeters)} m • ${preset.shortName}`;
    ctx.font = '700 4px "Plus Jakarta Sans", sans-serif';
    const textW = ctx.measureText(label).width;
    ctx.fillStyle = pal.isNightUi ? 'rgba(22,30,38,0.92)' : 'rgba(252,250,245,0.94)';
    this.roundRectPath(ctx, midPt.x - textW * 0.5 - 3, midPt.y - 10, textW + 6, 6.6, 3.3);
    ctx.fill();
    ctx.fillStyle = preview.valid ? (pal.isNightUi ? '#EEF2F5' : '#1F272D') : '#BF4342';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, midPt.x, midPt.y - 6.6);
    void drivingSide;
    ctx.restore();
  }

  private drawPropPreview(
    ctx: CanvasRenderingContext2D,
    preview: PropPlacePreview,
    pal: AtmosphericPalette,
    elapsedSec: number,
  ): void {
    ctx.save();
    ctx.globalAlpha = 0.72;
    this.drawProp(
      ctx,
      {
        id: '__preview',
        kind: preview.kind,
        x: preview.x,
        y: preview.y,
        rotation: preview.rotation,
        scale: 1,
        variant: 0,
      },
      pal,
      elapsedSec,
      false,
    );
    if (preview.brushMode) {
      ctx.globalAlpha = 0.5;
      ctx.strokeStyle = '#2E6B5E';
      ctx.lineWidth = 0.8;
      ctx.setLineDash([2.5, 2]);
      ctx.beginPath();
      ctx.arc(preview.x, preview.y, 16, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawSelectionHighlights(
    ctx: CanvasRenderingContext2D,
    world: WorldData,
    graph: CompiledRoadGraph,
    state: RenderContextState,
  ): void {
    const { selection, phase } = state;

    if (selection.type === 'segment' && selection.id) {
      const seg = graph.segmentMap.get(selection.id);
      if (!seg) return;
      const a = graph.nodeMap.get(seg.startNodeId);
      const b = graph.nodeMap.get(seg.endNodeId);
      if (!a || !b) return;
      const preset = ROAD_PRESETS[seg.presetId];

      ctx.save();
      ctx.strokeStyle = 'rgba(46, 107, 94, 0.52)';
      ctx.lineWidth = getRoadAsphaltWidth(preset) + 2.4;
      ctx.lineCap = 'round';
      this.strokeQuad(ctx, a, seg, b);

      // Interactive Bézier curve control handle in Creative Phase!
      if (phase === 'creative') {
        const midLine = lerpVec(a, b, 0.5);
        ctx.strokeStyle = 'rgba(46, 107, 94, 0.75)';
        ctx.lineWidth = 0.75;
        ctx.setLineDash([2, 2]);
        ctx.beginPath();
        ctx.moveTo(midLine.x, midLine.y);
        ctx.lineTo(seg.controlX, seg.controlY);
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.fillStyle = '#FFFFFF';
        ctx.strokeStyle = '#2E6B5E';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(seg.controlX, seg.controlY, 4.4, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#2E6B5E';
        ctx.beginPath();
        ctx.arc(seg.controlX, seg.controlY, 1.8, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    } else if (selection.type === 'node' && selection.id) {
      const node = graph.nodeMap.get(selection.id);
      if (!node) return;
      ctx.save();
      ctx.strokeStyle = '#2E6B5E';
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.arc(node.x, node.y, Math.max(8, (graph.nodeRadius.get(node.id) ?? 6) + 2.5), 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // Subtle node snap dots when road-building or erasing
    if (phase === 'creative' && (state.tool === 'road' || state.tool === 'erase')) {
      for (const node of world.nodes) {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.78)';
        ctx.strokeStyle = state.tool === 'erase' ? '#BF4342' : '#2E6B5E';
        ctx.lineWidth = 0.7;
        ctx.beginPath();
        ctx.arc(node.x, node.y, 2.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    }
  }

  private drawPortalBadges(
    ctx: CanvasRenderingContext2D,
    world: WorldData,
    graph: CompiledRoadGraph,
    state: RenderContextState,
  ): void {
    const invZoom = clamp(1 / state.camera.zoom, 0.28, 1.15);

    for (const portal of graph.portals.values()) {
      const node = graph.nodeMap.get(portal.nodeId);
      if (!node) continue;
      if (!portal.isSpawn && !portal.isDestination) continue;

      const isSelected = state.selection.type === 'node' && state.selection.id === node.id;

      ctx.save();
      ctx.translate(node.x, node.y);
      ctx.scale(invZoom, invZoom);

      // Outer portal anchor halo
      ctx.fillStyle = isSelected ? '#2E6B5E' : 'rgba(252, 250, 246, 0.95)';
      ctx.strokeStyle = portal.isSpawn && portal.isDestination
        ? '#2E6B5E'
        : portal.isSpawn
          ? '#2F855A'
          : '#C96F40';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.arc(0, 0, 10, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Inner role dot(s)
      if (portal.isSpawn && portal.isDestination) {
        ctx.fillStyle = '#2F855A';
        ctx.beginPath();
        ctx.arc(-3.2, 0, 3.1, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#C96F40';
        ctx.beginPath();
        ctx.arc(3.2, 0, 3.1, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.fillStyle = portal.isSpawn ? '#2F855A' : '#C96F40';
        ctx.beginPath();
        ctx.arc(0, 0, 4.2, 0, Math.PI * 2);
        ctx.fill();
      }

      // Compact pill label below node
      const parts: string[] = [];
      if (portal.isSpawn) parts.push(`▲${node.portal.spawnIntensity}`);
      if (portal.isDestination) parts.push(`★${node.portal.destinationWeight}`);
      const subText = parts.join(' · ');

      ctx.font = '700 10.5px "Plus Jakarta Sans", sans-serif';
      const w1 = ctx.measureText(node.portal.name).width;
      ctx.font = '600 9.5px "JetBrains Mono", monospace';
      const w2 = ctx.measureText(subText).width;
      const boxW = Math.max(w1, w2) + 16;
      const boxH = 31;

      ctx.fillStyle = isSelected
        ? 'rgba(46, 107, 94, 0.96)'
        : 'rgba(250, 248, 243, 0.92)';
      ctx.strokeStyle = isSelected ? '#FFFFFF' : 'rgba(31, 39, 45, 0.14)';
      ctx.lineWidth = 1.2;
      this.roundRectPath(ctx, -boxW * 0.5, 14, boxW, boxH, 9);
      ctx.fill();
      ctx.stroke();

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = '700 10.5px "Plus Jakarta Sans", sans-serif';
      ctx.fillStyle = isSelected ? '#FFFFFF' : '#1F272D';
      ctx.fillText(node.portal.name, 0, 23.5);

      ctx.font = '600 9.5px "JetBrains Mono", monospace';
      ctx.fillStyle = isSelected ? 'rgba(255,255,255,0.88)' : '#546068';
      ctx.fillText(subText, 0, 36.5);

      ctx.restore();
    }
    void world;
  }

  private drawExpandHandles(
    ctx: CanvasRenderingContext2D,
    bounds: WorldBounds,
    hovered: 'north' | 'south' | 'east' | 'west' | null,
    zoom: number,
  ): void {
    const cx = (bounds.minX + bounds.maxX) * 0.5;
    const cy = (bounds.minY + bounds.maxY) * 0.5;
    const inv = clamp(1 / zoom, 0.35, 1.3);
    const pad = 22 * inv;

    const buttons: { dir: 'north' | 'south' | 'east' | 'west'; x: number; y: number; label: string }[] = [
      { dir: 'north', x: cx, y: bounds.minY - pad, label: '+ Lebarkan Utara' },
      { dir: 'south', x: cx, y: bounds.maxY + pad, label: '+ Lebarkan Selatan' },
      { dir: 'west', x: bounds.minX - pad, y: cy, label: '+ Barat' },
      { dir: 'east', x: bounds.maxX + pad, y: cy, label: '+ Timur' },
    ];

    for (const b of buttons) {
      const active = hovered === b.dir;
      ctx.save();
      ctx.translate(b.x, b.y);
      ctx.scale(inv, inv);
      ctx.font = '700 12px "Plus Jakarta Sans", sans-serif';
      const tw = ctx.measureText(b.label).width;
      const bw = tw + 24;
      const bh = 32;
      ctx.fillStyle = active ? '#2E6B5E' : 'rgba(250, 248, 243, 0.94)';
      ctx.strokeStyle = '#2E6B5E';
      ctx.lineWidth = 1.6;
      this.roundRectPath(ctx, -bw * 0.5, -bh * 0.5, bw, bh, 16);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = active ? '#FFFFFF' : '#2E6B5E';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(b.label, 0, 0.5);
      ctx.restore();
    }
  }

  private drawRainOverlay(
    ctx: CanvasRenderingContext2D,
    elapsedSec: number,
    nightFactor: number,
  ): void {
    ctx.save();
    ctx.strokeStyle =
      nightFactor > 0.5
        ? 'rgba(180, 212, 232, 0.25)'
        : 'rgba(220, 235, 245, 0.42)';
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    for (const d of this.rainDrops) {
      const y = ((d.v + elapsedSec * d.speed) % 1) * this.height;
      const x = ((d.u + elapsedSec * d.speed * 0.16) % 1) * this.width;
      ctx.moveTo(x, y);
      ctx.lineTo(x + d.len * 0.22, y + d.len);
    }
    ctx.stroke();
    ctx.restore();
  }

  private strokeQuad(
    ctx: CanvasRenderingContext2D,
    a: RoadNode,
    seg: RoadSegment,
    b: RoadNode,
  ): void {
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.quadraticCurveTo(seg.controlX, seg.controlY, b.x, b.y);
    ctx.stroke();
  }

  private strokePoints(ctx: CanvasRenderingContext2D, pts: Vec2[]): void {
    if (pts.length < 2) return;
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) {
      ctx.lineTo(pts[i].x, pts[i].y);
    }
    ctx.stroke();
  }

  private roundRectPath(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    r: number,
  ): void {
    const rad = Math.min(r, w * 0.5, h * 0.5);
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.arcTo(x + w, y, x + w, y + h, rad);
    ctx.arcTo(x + w, y + h, x, y + h, rad);
    ctx.arcTo(x, y + h, x, y, rad);
    ctx.arcTo(x, y, x + w, y, rad);
    ctx.closePath();
  }
}

/**
 * Helper to test if a world point hits one of the 4 edge map expansion handles.
 */
export function hitTestExpandHandle(
  worldPt: Vec2,
  bounds: WorldBounds,
  zoom: number,
): 'north' | 'south' | 'east' | 'west' | null {
  const cx = (bounds.minX + bounds.maxX) * 0.5;
  const cy = (bounds.minY + bounds.maxY) * 0.5;
  const inv = clamp(1 / zoom, 0.35, 1.3);
  const pad = 22 * inv;
  const hitR = 26 * inv;

  const targets: { dir: 'north' | 'south' | 'east' | 'west'; x: number; y: number }[] = [
    { dir: 'north', x: cx, y: bounds.minY - pad },
    { dir: 'south', x: cx, y: bounds.maxY + pad },
    { dir: 'west', x: bounds.minX - pad, y: cy },
    { dir: 'east', x: bounds.maxX + pad, y: cy },
  ];

  for (const t of targets) {
    if (dist(worldPt, t) < hitR) return t.dir;
  }
  return null;
}
