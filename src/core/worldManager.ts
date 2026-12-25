import {
  clamp,
  closestPointOnQuadBezier,
  createId,
  dist,
  lerpVec,
  splitQuadBezier,
} from './math';
import { ROAD_PRESETS } from './roadPresets';
import { getPresetCurvePoints } from '../sim/timeAndWeather';
import type {
  DrivingSide,
  EnvironmentProp,
  PortalConfig,
  PropKind,
  RoadDecorConfig,
  RoadNode,
  RoadPresetId,
  RoadSegment,
  SignalMode,
  Vec2,
  WorldData,
} from './types';

export const WORLD_SCHEMA_VERSION = 1;

const PORTAL_DIRECTIONS = ['Utara', 'Timur', 'Selatan', 'Barat', 'Sentral', 'Taman', 'Bukit', 'Pesisir'];

export function createDefaultPortalConfig(index = 1): PortalConfig {
  const dir = PORTAL_DIRECTIONS[(index - 1) % PORTAL_DIRECTIONS.length];
  return {
    name: `Gerbang ${dir} ${index}`,
    spawnIntensity: 24,
    laneSpawnMultipliers: [1, 1, 1],
    destinationWeight: 50,
    laneDestWeights: [1, 1, 1],
    vehicleMixPreset: 'balanced',
  };
}

export function createEmptyWorld(
  name: string,
  drivingSide: DrivingSide = 'left',
): WorldData {
  const now = Date.now();
  return {
    id: createId('world'),
    version: WORLD_SCHEMA_VERSION,
    name: name.trim() || 'Dunia Baru',
    createdAt: now,
    updatedAt: now,
    bounds: {
      minX: -180,
      maxX: 180,
      minY: -120,
      maxY: 120,
    },
    settings: {
      drivingSide,
      timeOfDay: 8.5,
      dayNightCycle: true,
      realSecondsPerGameHour: 18,
      weather: 'clear',
      autoWeather: false,
      trafficCurve: {
        presetId: 'balanced',
        points: getPresetCurvePoints('balanced'),
      },
    },
    nodes: [],
    segments: [],
    props: [],
  };
}

export function cloneWorld(world: WorldData): WorldData {
  return JSON.parse(JSON.stringify(world)) as WorldData;
}

export type ExpandDirection = 'north' | 'south' | 'east' | 'west' | 'all';

/**
 * Manages mutable edits on a WorldData instance with Undo/Redo snapshots
 * and smart topological operations (snapping, splitting segments, cleanup).
 */
export class WorldManager {
  private world: WorldData;
  private undoStack: WorldData[] = [];
  private redoStack: WorldData[] = [];
  private readonly maxHistory = 50;
  private listeners: Set<() => void> = new Set();

  constructor(initialWorld: WorldData) {
    this.world = cloneWorld(initialWorld);
  }

  getWorld(): WorldData {
    return this.world;
  }

  replaceWorld(newWorld: WorldData): void {
    this.world = cloneWorld(newWorld);
    this.undoStack = [];
    this.redoStack = [];
    this.emit();
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(): void {
    this.world.updatedAt = Date.now();
    for (const fn of this.listeners) fn();
  }

  private pushUndo(): void {
    this.undoStack.push(cloneWorld(this.world));
    if (this.undoStack.length > this.maxHistory) {
      this.undoStack.shift();
    }
    this.redoStack = [];
  }

  canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  undo(): boolean {
    const prev = this.undoStack.pop();
    if (!prev) return false;
    this.redoStack.push(cloneWorld(this.world));
    this.world = prev;
    this.emit();
    return true;
  }

  redo(): boolean {
    const next = this.redoStack.pop();
    if (!next) return false;
    this.undoStack.push(cloneWorld(this.world));
    this.world = next;
    this.emit();
    return true;
  }

  /**
   * Clamp a world point within the current playable bounds (with small inner padding).
   */
  clampToBounds(pt: Vec2, pad = 6): Vec2 {
    const b = this.world.bounds;
    return {
      x: clamp(pt.x, b.minX + pad, b.maxX - pad),
      y: clamp(pt.y, b.minY + pad, b.maxY - pad),
    };
  }

  /**
   * Freely expand the playable map boundary in any direction (or all 4 sides at once).
   */
  expandBounds(direction: ExpandDirection, amount = 100): void {
    this.pushUndo();
    const step = clamp(amount, 40, 400);
    const b = this.world.bounds;
    if (direction === 'north' || direction === 'all') b.minY -= step;
    if (direction === 'south' || direction === 'all') b.maxY += step;
    if (direction === 'west' || direction === 'all') b.minX -= step;
    if (direction === 'east' || direction === 'all') b.maxX += step;
    this.emit();
  }

  /**
   * Find an existing node within `radius` meters of point `pt`.
   */
  findNearestNode(pt: Vec2, radius = 9): RoadNode | null {
    let best: RoadNode | null = null;
    let bestDist = radius;
    for (const node of this.world.nodes) {
      const d = dist(node, pt);
      if (d < bestDist) {
        bestDist = d;
        best = node;
      }
    }
    return best;
  }

  /**
   * Find nearest point on any existing road segment within `radius` meters.
   */
  findNearestSegmentPoint(
    pt: Vec2,
    radius = 8,
  ): { segment: RoadSegment; t: number; point: Vec2; distance: number } | null {
    let best: { segment: RoadSegment; t: number; point: Vec2; distance: number } | null = null;
    const nodeMap = new Map(this.world.nodes.map((n) => [n.id, n]));

    for (const seg of this.world.segments) {
      const a = nodeMap.get(seg.startNodeId);
      const b = nodeMap.get(seg.endNodeId);
      if (!a || !b) continue;
      const hit = closestPointOnQuadBezier(a, { x: seg.controlX, y: seg.controlY }, b, pt);
      if (hit.distance < radius && (!best || hit.distance < best.distance)) {
        best = { segment: seg, t: hit.t, point: hit.point, distance: hit.distance };
      }
    }
    return best;
  }

  /**
   * Split an existing segment at parameter t in (0.08, 0.92), inserting a new RoadNode
   * with exact De Casteljau Bézier control points.
   */
  private splitSegmentInternal(segmentId: string, t: number): RoadNode | null {
    const idx = this.world.segments.findIndex((s) => s.id === segmentId);
    if (idx === -1) return null;
    const seg = this.world.segments[idx];
    const startNode = this.world.nodes.find((n) => n.id === seg.startNodeId);
    const endNode = this.world.nodes.find((n) => n.id === seg.endNodeId);
    if (!startNode || !endNode) return null;

    const clampedT = clamp(t, 0.08, 0.92);
    const { left, right, point } = splitQuadBezier(
      startNode,
      { x: seg.controlX, y: seg.controlY },
      endNode,
      clampedT,
    );

    const newNode: RoadNode = {
      id: createId('node'),
      x: Math.round(point.x * 10) / 10,
      y: Math.round(point.y * 10) / 10,
      signalMode: 'auto',
      signalGreenSec: 12,
      portal: createDefaultPortalConfig(this.world.nodes.length + 1),
    };

    const segA: RoadSegment = {
      ...seg,
      id: createId('seg'),
      startNodeId: seg.startNodeId,
      endNodeId: newNode.id,
      controlX: left[1].x,
      controlY: left[1].y,
      decor: { ...seg.decor },
    };

    const segB: RoadSegment = {
      ...seg,
      id: createId('seg'),
      startNodeId: newNode.id,
      endNodeId: seg.endNodeId,
      controlX: right[1].x,
      controlY: right[1].y,
      decor: { ...seg.decor },
    };

    this.world.nodes.push(newNode);
    this.world.segments.splice(idx, 1, segA, segB);
    return newNode;
  }

  /**
   * Resolve or create a RoadNode at a target position, automatically snapping to existing nodes
   * or splitting existing segments cleanly.
   */
  private resolveOrCreateNode(pt: Vec2, snapRadius = 8): RoadNode {
    const clamped = this.clampToBounds(pt);
    const existing = this.findNearestNode(clamped, snapRadius);
    if (existing) return existing;

    const segHit = this.findNearestSegmentPoint(clamped, snapRadius * 0.85);
    if (segHit && segHit.t > 0.08 && segHit.t < 0.92) {
      const splitNode = this.splitSegmentInternal(segHit.segment.id, segHit.t);
      if (splitNode) return splitNode;
    }

    const node: RoadNode = {
      id: createId('node'),
      x: Math.round(clamped.x * 10) / 10,
      y: Math.round(clamped.y * 10) / 10,
      signalMode: 'auto',
      signalGreenSec: 12,
      portal: createDefaultPortalConfig(this.world.nodes.length + 1),
    };
    this.world.nodes.push(node);
    return node;
  }

  /**
   * Add a new road segment from `startPt` to `endPt` (with optional curve control point).
   * Automatically snaps to existing nodes or splits segments at junctions.
   */
  addRoad(
    startPt: Vec2,
    endPt: Vec2,
    presetId: RoadPresetId,
    controlPt?: Vec2,
  ): RoadSegment | null {
    if (dist(startPt, endPt) < 10) return null;
    this.pushUndo();

    const startNode = this.resolveOrCreateNode(startPt);
    const endNode = this.resolveOrCreateNode(endPt);

    if (startNode.id === endNode.id) {
      this.undoStack.pop();
      return null;
    }

    // Prevent exact duplicate segment between same pair of nodes
    const dup = this.world.segments.find(
      (s) =>
        (s.startNodeId === startNode.id && s.endNodeId === endNode.id) ||
        (s.startNodeId === endNode.id && s.endNodeId === startNode.id),
    );
    if (dup) {
      this.undoStack.pop();
      return null;
    }

    const preset = ROAD_PRESETS[presetId];
    const mid = controlPt ?? lerpVec(startNode, endNode, 0.5);

    const seg: RoadSegment = {
      id: createId('seg'),
      startNodeId: startNode.id,
      endNodeId: endNode.id,
      controlX: mid.x,
      controlY: mid.y,
      presetId,
      speedLimitKmh: preset.defaultSpeedKmh,
      decor: { ...preset.defaultDecor },
    };

    this.world.segments.push(seg);
    this.emit();
    return seg;
  }

  /**
   * Reverse direction of a one-way (or any) segment cleanly.
   */
  reverseSegment(segmentId: string): boolean {
    const seg = this.world.segments.find((s) => s.id === segmentId);
    if (!seg) return false;
    this.pushUndo();
    const tmp = seg.startNodeId;
    seg.startNodeId = seg.endNodeId;
    seg.endNodeId = tmp;
    this.emit();
    return true;
  }

  /**
   * Update road segment properties (speed limit, preset, decorations, curve control point).
   */
  updateSegment(
    segmentId: string,
    patch: Partial<Pick<RoadSegment, 'presetId' | 'speedLimitKmh' | 'controlX' | 'controlY'>> & {
      decor?: Partial<RoadDecorConfig>;
    },
    recordUndo = true,
  ): boolean {
    const seg = this.world.segments.find((s) => s.id === segmentId);
    if (!seg) return false;
    if (recordUndo) this.pushUndo();

    if (patch.presetId !== undefined) {
      seg.presetId = patch.presetId;
    }
    if (patch.speedLimitKmh !== undefined) {
      seg.speedLimitKmh = clamp(Math.round(patch.speedLimitKmh), 20, 120);
    }
    if (patch.controlX !== undefined) seg.controlX = patch.controlX;
    if (patch.controlY !== undefined) seg.controlY = patch.controlY;
    if (patch.decor) {
      seg.decor = { ...seg.decor, ...patch.decor };
    }
    this.emit();
    return true;
  }

  /**
   * Move a node (and smoothly shift straight segment midpoints attached to it).
   */
  moveNode(nodeId: string, x: number, y: number, recordUndo = false): boolean {
    const node = this.world.nodes.find((n) => n.id === nodeId);
    if (!node) return false;
    if (recordUndo) this.pushUndo();

    const clamped = this.clampToBounds({ x, y });
    const dx = clamped.x - node.x;
    const dy = clamped.y - node.y;
    node.x = clamped.x;
    node.y = clamped.y;

    for (const seg of this.world.segments) {
      if (seg.startNodeId === nodeId || seg.endNodeId === nodeId) {
        seg.controlX += dx * 0.5;
        seg.controlY += dy * 0.5;
      }
    }
    this.emit();
    return true;
  }

  snapshotForDrag(): void {
    this.pushUndo();
  }

  /**
   * Update portal configuration or signal settings on a RoadNode.
   */
  updateNode(
    nodeId: string,
    patch: {
      signalMode?: SignalMode;
      signalGreenSec?: number;
      portal?: Partial<PortalConfig>;
    },
    recordUndo = true,
  ): boolean {
    const node = this.world.nodes.find((n) => n.id === nodeId);
    if (!node) return false;
    if (recordUndo) this.pushUndo();

    if (patch.signalMode !== undefined) node.signalMode = patch.signalMode;
    if (patch.signalGreenSec !== undefined) {
      node.signalGreenSec = clamp(Math.round(patch.signalGreenSec), 5, 40);
    }
    if (patch.portal) {
      node.portal = { ...node.portal, ...patch.portal };
    }
    this.emit();
    return true;
  }

  /**
   * Delete a road segment and prune any orphaned nodes left with 0 segments.
   */
  deleteSegment(segmentId: string): boolean {
    const idx = this.world.segments.findIndex((s) => s.id === segmentId);
    if (idx === -1) return false;
    this.pushUndo();
    this.world.segments.splice(idx, 1);
    this.pruneOrphanNodes();
    this.emit();
    return true;
  }

  /**
   * Delete a road node and all segments attached to it.
   */
  deleteNode(nodeId: string): boolean {
    const idx = this.world.nodes.findIndex((n) => n.id === nodeId);
    if (idx === -1) return false;
    this.pushUndo();
    this.world.segments = this.world.segments.filter(
      (s) => s.startNodeId !== nodeId && s.endNodeId !== nodeId,
    );
    this.world.nodes.splice(idx, 1);
    this.pruneOrphanNodes();
    this.emit();
    return true;
  }

  private pruneOrphanNodes(): void {
    const used = new Set<string>();
    for (const s of this.world.segments) {
      used.add(s.startNodeId);
      used.add(s.endNodeId);
    }
    this.world.nodes = this.world.nodes.filter((n) => used.has(n.id));
  }

  /**
   * Add a decorative prop (tree, building, street furniture) to the environment.
   */
  addProp(
    kind: PropKind,
    x: number,
    y: number,
    rotation = 0,
    scale = 1,
    recordUndo = true,
  ): EnvironmentProp {
    if (recordUndo) this.pushUndo();
    const clamped = this.clampToBounds({ x, y }, 3);
    const prop: EnvironmentProp = {
      id: createId('prop'),
      kind,
      x: clamped.x,
      y: clamped.y,
      rotation,
      scale: clamp(scale, 0.7, 1.45),
      variant: Math.floor(Math.random() * 4),
    };
    this.world.props.push(prop);
    this.emit();
    return prop;
  }

  updateProp(
    propId: string,
    patch: Partial<Pick<EnvironmentProp, 'x' | 'y' | 'rotation' | 'scale'>>,
    recordUndo = true,
  ): boolean {
    const prop = this.world.props.find((p) => p.id === propId);
    if (!prop) return false;
    if (recordUndo) this.pushUndo();
    if (patch.x !== undefined) prop.x = patch.x;
    if (patch.y !== undefined) prop.y = patch.y;
    if (patch.rotation !== undefined) prop.rotation = patch.rotation;
    if (patch.scale !== undefined) prop.scale = clamp(patch.scale, 0.7, 1.45);
    this.emit();
    return true;
  }

  deleteProp(propId: string): boolean {
    const idx = this.world.props.findIndex((p) => p.id === propId);
    if (idx === -1) return false;
    this.pushUndo();
    this.world.props.splice(idx, 1);
    this.emit();
    return true;
  }

  /**
   * Auto-Beautify: tastefully scatters groves of trees and bushes in open terrain
   * while maintaining generous clearance from all roads and existing props.
   */
  autoBeautify(count = 28): number {
    this.pushUndo();
    const b = this.world.bounds;
    const treeKinds: PropKind[] = [
      'tree_oak',
      'tree_oak',
      'tree_pine',
      'tree_sakura',
      'bush_cluster',
    ];
    let placed = 0;

    for (let attempt = 0; attempt < count * 8 && placed < count; attempt++) {
      const x = b.minX + 14 + Math.random() * (b.maxX - b.minX - 28);
      const y = b.minY + 14 + Math.random() * (b.maxY - b.minY - 28);
      const pt = { x, y };

      // Keep clear of roads
      const nearSeg = this.findNearestSegmentPoint(pt, 18);
      if (nearSeg) continue;

      // Keep clear of existing props
      let overlap = false;
      for (const existing of this.world.props) {
        if (dist(existing, pt) < 11) {
          overlap = true;
          break;
        }
      }
      if (overlap) continue;

      const kind = treeKinds[Math.floor(Math.random() * treeKinds.length)];
      this.world.props.push({
        id: createId('prop'),
        kind,
        x,
        y,
        rotation: Math.random() * Math.PI * 2,
        scale: 0.85 + Math.random() * 0.35,
        variant: Math.floor(Math.random() * 4),
      });
      placed++;
    }

    if (placed === 0) {
      this.undoStack.pop();
    } else {
      this.emit();
    }
    return placed;
  }

  updateSettings(patch: Partial<WorldData['settings']>): void {
    this.world.settings = { ...this.world.settings, ...patch };
    this.emit();
  }

  renameWorld(name: string): void {
    const trimmed = name.trim();
    if (!trimmed) return;
    this.world.name = trimmed;
    this.emit();
  }
}
