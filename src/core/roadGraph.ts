import {
  buildPolyline,
  clamp,
  dist,
  estimateMaxCurvature,
  evalCubicBezier,
  polylineIntersection,
  reversePolyline,
  sampleOffsetQuadBezier,
  samplePolylineAt,
  trimPolyline,
  wrapAngle,
} from './math';
import type { PolylineSample } from './math';
import { getLaneLateralOffsets, getRoadAsphaltWidth, ROAD_PRESETS } from './roadPresets';
import type { RoadNode, RoadSegment, Vec2, WorldData } from './types';

export interface CompiledLane {
  id: string;
  kind: 'segment' | 'connector';
  segmentId?: string;
  nodeId?: string;
  direction?: 'forward' | 'backward';
  laneIndex: number;
  laneCountInGroup: number;
  startNodeId: string;
  endNodeId: string;
  speedLimitMs: number;
  effectiveSpeedMs: number;
  polyline: PolylineSample;
  length: number;
  nextLaneIds: string[];
  prevLaneIds: string[];
  /** Parallel adjacent lanes on the same segment and direction (for lane changing) */
  adjacentLaneIds: string[];
  /** Signal phase group index (only for connector lanes inside signalized junctions) */
  signalPhaseIndex: number;
  /** Entry approach angle in radians (used for grouping traffic light phases) */
  approachAngle: number;
  /** Conflict entries with other connector lanes inside the same junction */
  conflicts: LaneConflict[];
}

export interface LaneConflict {
  otherLaneId: string;
  myDist: number;
  otherDist: number;
  point: Vec2;
  /** True if this lane should yield to otherLaneId when unsignalized */
  mustYield: boolean;
}

export interface NodePortalInfo {
  nodeId: string;
  isEndpoint: boolean;
  isSpawn: boolean;
  isDestination: boolean;
  outgoingLaneIds: string[];
  incomingLaneIds: string[];
}

export interface JunctionSignalInfo {
  nodeId: string;
  hasTrafficLight: boolean;
  phaseCount: number;
  greenDurationSec: number;
  yellowDurationSec: number;
  allRedDurationSec: number;
  /** Which connector lane IDs belong to each phase index */
  phaseConnectorIds: string[][];
  /** Stop-line incoming lane IDs mapped to their phase index */
  incomingLanePhase: Map<string, number>;
}

export interface SegmentCompiledMeta {
  segmentId: string;
  centerline: PolylineSample;
  startSetback: number;
  endSetback: number;
  forwardLaneIds: string[];
  backwardLaneIds: string[];
}

export interface CompiledRoadGraph {
  lanes: Map<string, CompiledLane>;
  segmentMeta: Map<string, SegmentCompiledMeta>;
  portals: Map<string, NodePortalInfo>;
  junctions: Map<string, JunctionSignalInfo>;
  nodeMap: Map<string, RoadNode>;
  segmentMap: Map<string, RoadSegment>;
  nodeDegree: Map<string, number>;
  nodeRadius: Map<string, number>;
}

export interface DestinationChance {
  nodeId: string;
  name: string;
  weight: number;
  probability: number; // 0..1
  distanceMeters: number;
}

/**
 * Compile the entire world's RoadNodes and RoadSegments into a directed lane graph
 * with intersection setbacks, Bézier connectors, conflict zones, signal phases, and portals.
 */
export function compileRoadGraph(world: WorldData): CompiledRoadGraph {
  const nodeMap = new Map<string, RoadNode>();
  const segmentMap = new Map<string, RoadSegment>();
  const nodeSegments = new Map<string, RoadSegment[]>();
  const nodeDegree = new Map<string, number>();
  const nodeRadius = new Map<string, number>();

  for (const n of world.nodes) {
    nodeMap.set(n.id, n);
    nodeSegments.set(n.id, []);
  }

  for (const s of world.segments) {
    if (!nodeMap.has(s.startNodeId) || !nodeMap.has(s.endNodeId)) continue;
    if (s.startNodeId === s.endNodeId) continue;
    segmentMap.set(s.id, s);
    nodeSegments.get(s.startNodeId)!.push(s);
    nodeSegments.get(s.endNodeId)!.push(s);
  }

  for (const [nodeId, segs] of nodeSegments) {
    nodeDegree.set(nodeId, segs.length);
    let maxHalfWidth = 3.2;
    for (const seg of segs) {
      const preset = ROAD_PRESETS[seg.presetId];
      maxHalfWidth = Math.max(maxHalfWidth, getRoadAsphaltWidth(preset) * 0.5);
    }
    // Setback radius for junctions (degree >= 2)
    if (segs.length <= 1) {
      nodeRadius.set(nodeId, 0);
    } else if (segs.length === 2) {
      nodeRadius.set(nodeId, Math.max(2.5, maxHalfWidth * 0.55));
    } else {
      nodeRadius.set(nodeId, maxHalfWidth + 2.8);
    }
  }

  const lanes = new Map<string, CompiledLane>();
  const segmentMeta = new Map<string, SegmentCompiledMeta>();
  const incomingAtNode = new Map<string, CompiledLane[]>();
  const outgoingAtNode = new Map<string, CompiledLane[]>();

  for (const n of world.nodes) {
    incomingAtNode.set(n.id, []);
    outgoingAtNode.set(n.id, []);
  }

  // 1. Build segment lanes
  for (const seg of segmentMap.values()) {
    const startNode = nodeMap.get(seg.startNodeId)!;
    const endNode = nodeMap.get(seg.endNodeId)!;
    const preset = ROAD_PRESETS[seg.presetId];
    const p0 = { x: startNode.x, y: startNode.y };
    const p1 = { x: seg.controlX, y: seg.controlY };
    const p2 = { x: endNode.x, y: endNode.y };

    const centerline = sampleOffsetQuadBezier(p0, p1, p2, 0, 32);
    const maxSetback = Math.max(0, centerline.totalLength * 0.34);
    const startSetback = Math.min(nodeRadius.get(seg.startNodeId) ?? 0, maxSetback);
    const endSetback = Math.min(nodeRadius.get(seg.endNodeId) ?? 0, maxSetback);

    const offsets = getLaneLateralOffsets(preset, world.settings.drivingSide);
    const speedLimitMs = Math.max(10, seg.speedLimitKmh) / 3.6;

    const forwardLaneIds: string[] = [];
    const backwardLaneIds: string[] = [];

    // Forward lanes: startNode -> endNode
    for (let i = 0; i < offsets.forward.length; i++) {
      const rawPoly = sampleOffsetQuadBezier(p0, p1, p2, offsets.forward[i], 28);
      const trimmed = trimPolyline(
        rawPoly,
        Math.min(startSetback, rawPoly.totalLength * 0.35),
        Math.max(
          rawPoly.totalLength * 0.65,
          rawPoly.totalLength - Math.min(endSetback, rawPoly.totalLength * 0.35),
        ),
      );
      const laneId = `${seg.id}:f:${i}`;
      const maxK = estimateMaxCurvature(trimmed);
      const curveCap = maxK > 0.004 ? Math.sqrt(3.2 / maxK) : speedLimitMs;
      const lane: CompiledLane = {
        id: laneId,
        kind: 'segment',
        segmentId: seg.id,
        direction: 'forward',
        laneIndex: i,
        laneCountInGroup: offsets.forward.length,
        startNodeId: seg.startNodeId,
        endNodeId: seg.endNodeId,
        speedLimitMs,
        effectiveSpeedMs: Math.min(speedLimitMs, Math.max(5.5, curveCap)),
        polyline: trimmed,
        length: trimmed.totalLength,
        nextLaneIds: [],
        prevLaneIds: [],
        adjacentLaneIds: [],
        signalPhaseIndex: 0,
        approachAngle: samplePolylineAt(trimmed, trimmed.totalLength).angle,
        conflicts: [],
      };
      lanes.set(laneId, lane);
      forwardLaneIds.push(laneId);
      outgoingAtNode.get(seg.startNodeId)!.push(lane);
      incomingAtNode.get(seg.endNodeId)!.push(lane);
    }

    // Backward lanes: endNode -> startNode
    for (let j = 0; j < offsets.backward.length; j++) {
      const rawForwardOffset = sampleOffsetQuadBezier(p0, p1, p2, offsets.backward[j], 28);
      const reversed = reversePolyline(rawForwardOffset);
      const trimmed = trimPolyline(
        reversed,
        Math.min(endSetback, reversed.totalLength * 0.35),
        Math.max(
          reversed.totalLength * 0.65,
          reversed.totalLength - Math.min(startSetback, reversed.totalLength * 0.35),
        ),
      );
      const laneId = `${seg.id}:b:${j}`;
      const maxK = estimateMaxCurvature(trimmed);
      const curveCap = maxK > 0.004 ? Math.sqrt(3.2 / maxK) : speedLimitMs;
      const lane: CompiledLane = {
        id: laneId,
        kind: 'segment',
        segmentId: seg.id,
        direction: 'backward',
        laneIndex: j,
        laneCountInGroup: offsets.backward.length,
        startNodeId: seg.endNodeId,
        endNodeId: seg.startNodeId,
        speedLimitMs,
        effectiveSpeedMs: Math.min(speedLimitMs, Math.max(5.5, curveCap)),
        polyline: trimmed,
        length: trimmed.totalLength,
        nextLaneIds: [],
        prevLaneIds: [],
        adjacentLaneIds: [],
        signalPhaseIndex: 0,
        approachAngle: samplePolylineAt(trimmed, trimmed.totalLength).angle,
        conflicts: [],
      };
      lanes.set(laneId, lane);
      backwardLaneIds.push(laneId);
      outgoingAtNode.get(seg.endNodeId)!.push(lane);
      incomingAtNode.get(seg.startNodeId)!.push(lane);
    }

    // Wire parallel adjacent lane links for lane changing
    linkAdjacentLanes(forwardLaneIds, lanes);
    linkAdjacentLanes(backwardLaneIds, lanes);

    segmentMeta.set(seg.id, {
      segmentId: seg.id,
      centerline,
      startSetback,
      endSetback,
      forwardLaneIds,
      backwardLaneIds,
    });
  }

  // 2. Build intersection connector lanes, conflict zones, and traffic light phases
  const junctions = new Map<string, JunctionSignalInfo>();

  for (const node of world.nodes) {
    const incoming = incomingAtNode.get(node.id) ?? [];
    const outgoing = outgoingAtNode.get(node.id) ?? [];
    const degree = nodeDegree.get(node.id) ?? 0;

    if (incoming.length === 0 || outgoing.length === 0) continue;

    // Group incoming lanes by approach segment to compute signal phases
    const approachAngles: { segId: string; angle: number }[] = [];
    const seenSeg = new Set<string>();
    for (const inLane of incoming) {
      if (inLane.segmentId && !seenSeg.has(inLane.segmentId)) {
        seenSeg.add(inLane.segmentId);
        approachAngles.push({ segId: inLane.segmentId, angle: inLane.approachAngle });
      }
    }

    // Pair opposite approaches (within 42 degrees of opposite) into the same green phase
    const segToPhase = new Map<string, number>();
    const phaseAxisAngles: number[] = [];
    for (const app of approachAngles) {
      let assigned = -1;
      for (let p = 0; p < phaseAxisAngles.length; p++) {
        const diffSame = Math.abs(wrapAngle(app.angle - phaseAxisAngles[p]));
        const diffOpp = Math.abs(wrapAngle(app.angle - (phaseAxisAngles[p] + Math.PI)));
        if (diffSame < 0.72 || diffOpp < 0.72) {
          assigned = p;
          break;
        }
      }
      if (assigned === -1) {
        assigned = phaseAxisAngles.length;
        phaseAxisAngles.push(app.angle);
      }
      segToPhase.set(app.segId, assigned);
    }

    const phaseCount = Math.max(1, phaseAxisAngles.length);
    const hasTrafficLight =
      node.signalMode === 'traffic_light' ||
      (node.signalMode === 'auto' && degree >= 3 && phaseCount >= 2);

    const phaseConnectorIds: string[][] = Array.from({ length: phaseCount }, () => []);
    const incomingLanePhase = new Map<string, number>();

    const createdConnectors: CompiledLane[] = [];

    for (const inLane of incoming) {
      const phaseIdx = segToPhase.get(inLane.segmentId ?? '') ?? 0;
      incomingLanePhase.set(inLane.id, phaseIdx);

      // Group outgoing lanes by segmentId (excluding U-turn back to same segment)
      const outBySegment = new Map<string, CompiledLane[]>();
      for (const outLane of outgoing) {
        if (outLane.segmentId === inLane.segmentId) continue;
        const key = outLane.segmentId ?? outLane.id;
        if (!outBySegment.has(key)) outBySegment.set(key, []);
        outBySegment.get(key)!.push(outLane);
      }

      for (const [, targetLanes] of outBySegment) {
        targetLanes.sort((a, b) => a.laneIndex - b.laneIndex);
        const chosenTargets = pickTargetLanes(inLane, targetLanes);

        for (const outLane of chosenTargets) {
          const endIn = samplePolylineAt(inLane.polyline, inLane.length);
          const startOut = samplePolylineAt(outLane.polyline, 0);
          const gap = dist(endIn.point, startOut.point);
          const handleLen = clamp(gap * 0.42, 1.4, 14);

          const c1 = {
            x: endIn.point.x + endIn.tangent.x * handleLen,
            y: endIn.point.y + endIn.tangent.y * handleLen,
          };
          const c2 = {
            x: startOut.point.x - startOut.tangent.x * handleLen,
            y: startOut.point.y - startOut.tangent.y * handleLen,
          };

          const pts: Vec2[] = [];
          const steps = 14;
          for (let k = 0; k <= steps; k++) {
            pts.push(evalCubicBezier(endIn.point, c1, c2, startOut.point, k / steps));
          }
          const poly = buildPolyline(pts);
          const turnAngle = Math.abs(wrapAngle(startOut.angle - endIn.angle));
          const maxK = estimateMaxCurvature(poly);
          const turnSpeedCap =
            turnAngle < 0.25
              ? Math.min(inLane.speedLimitMs, outLane.speedLimitMs)
              : Math.min(
                  Math.min(inLane.speedLimitMs, outLane.speedLimitMs),
                  Math.max(4.8, maxK > 0.005 ? Math.sqrt(2.8 / maxK) : 9.5),
                );

          const connId = `conn:${node.id}:${inLane.id}->${outLane.id}`;
          const conn: CompiledLane = {
            id: connId,
            kind: 'connector',
            nodeId: node.id,
            laneIndex: inLane.laneIndex,
            laneCountInGroup: inLane.laneCountInGroup,
            startNodeId: node.id,
            endNodeId: node.id,
            speedLimitMs: Math.min(inLane.speedLimitMs, outLane.speedLimitMs),
            effectiveSpeedMs: turnSpeedCap,
            polyline: poly,
            length: poly.totalLength,
            nextLaneIds: [outLane.id],
            prevLaneIds: [inLane.id],
            adjacentLaneIds: [],
            signalPhaseIndex: phaseIdx,
            approachAngle: inLane.approachAngle,
            conflicts: [],
          };

          lanes.set(connId, conn);
          inLane.nextLaneIds.push(connId);
          outLane.prevLaneIds.push(connId);
          phaseConnectorIds[phaseIdx].push(connId);
          createdConnectors.push(conn);
        }
      }
    }

    // 3. Detect conflict zones between connector lanes within the junction
    for (let i = 0; i < createdConnectors.length; i++) {
      for (let j = i + 1; j < createdConnectors.length; j++) {
        const a = createdConnectors[i];
        const b = createdConnectors[j];
        // Ignore connectors from the exact same incoming lane
        if (a.prevLaneIds[0] === b.prevLaneIds[0]) continue;

        const hit = polylineIntersection(a.polyline, b.polyline);
        if (hit) {
          // Priority: straighter connector has priority; tie-break by id
          const straightA = Math.abs(
            wrapAngle(
              samplePolylineAt(a.polyline, a.length).angle -
                samplePolylineAt(a.polyline, 0).angle,
            ),
          );
          const straightB = Math.abs(
            wrapAngle(
              samplePolylineAt(b.polyline, b.length).angle -
                samplePolylineAt(b.polyline, 0).angle,
            ),
          );
          const aYields =
            Math.abs(straightA - straightB) > 0.25 ? straightA > straightB : a.id > b.id;

          a.conflicts.push({
            otherLaneId: b.id,
            myDist: hit.distA,
            otherDist: hit.distB,
            point: hit.point,
            mustYield: aYields,
          });
          b.conflicts.push({
            otherLaneId: a.id,
            myDist: hit.distB,
            otherDist: hit.distA,
            point: hit.point,
            mustYield: !aYields,
          });
        } else if (a.nextLaneIds[0] === b.nextLaneIds[0]) {
          // Merge conflict at the shared target lane
          const aYields = a.length > b.length;
          const pt = samplePolylineAt(a.polyline, a.length).point;
          a.conflicts.push({
            otherLaneId: b.id,
            myDist: a.length * 0.85,
            otherDist: b.length * 0.85,
            point: pt,
            mustYield: aYields,
          });
          b.conflicts.push({
            otherLaneId: a.id,
            myDist: b.length * 0.85,
            otherDist: a.length * 0.85,
            point: pt,
            mustYield: !aYields,
          });
        }
      }
    }

    if (degree >= 3) {
      junctions.set(node.id, {
        nodeId: node.id,
        hasTrafficLight,
        phaseCount,
        greenDurationSec: clamp(node.signalGreenSec || 12, 5, 40),
        yellowDurationSec: 2.5,
        allRedDurationSec: 1.0,
        phaseConnectorIds,
        incomingLanePhase,
      });
    }
  }

  // 4. Identify Spawn & Destination Portals
  // Any node with open-ended outgoing lanes (degree === 1, OR no incoming lanes feeding them)
  // is a Spawn Portal. Any node with open-ended incoming lanes (degree === 1, OR no outgoing lanes leaving them)
  // is a Destination Portal.
  const portals = new Map<string, NodePortalInfo>();

  for (const node of world.nodes) {
    const degree = nodeDegree.get(node.id) ?? 0;
    const incoming = incomingAtNode.get(node.id) ?? [];
    const outgoing = outgoingAtNode.get(node.id) ?? [];
    const isEndpoint = degree === 1;

    const openOutgoing = outgoing.filter((l) => l.prevLaneIds.length === 0);
    const openIncoming = incoming.filter((l) => l.nextLaneIds.length === 0);

    const isSpawn = openOutgoing.length > 0;
    const isDestination = openIncoming.length > 0;

    if (isSpawn || isDestination || isEndpoint) {
      portals.set(node.id, {
        nodeId: node.id,
        isEndpoint,
        isSpawn,
        isDestination,
        outgoingLaneIds: openOutgoing.map((l) => l.id),
        incomingLaneIds: openIncoming.map((l) => l.id),
      });
    }
  }

  return {
    lanes,
    segmentMeta,
    portals,
    junctions,
    nodeMap,
    segmentMap,
    nodeDegree,
    nodeRadius,
  };
}

function linkAdjacentLanes(laneIds: string[], lanes: Map<string, CompiledLane>): void {
  for (let i = 0; i < laneIds.length; i++) {
    const lane = lanes.get(laneIds[i]);
    if (!lane) continue;
    if (i > 0) lane.adjacentLaneIds.push(laneIds[i - 1]);
    if (i < laneIds.length - 1) lane.adjacentLaneIds.push(laneIds[i + 1]);
  }
}

/**
 * Match an incoming lane to 1 (or 2 when expanding) target lanes cleanly so every lane stays reachable.
 */
function pickTargetLanes(inLane: CompiledLane, targetLanes: CompiledLane[]): CompiledLane[] {
  const nIn = inLane.laneCountInGroup;
  const nOut = targetLanes.length;
  if (nOut === 0) return [];
  if (nIn === nOut) {
    return [targetLanes[Math.min(inLane.laneIndex, nOut - 1)]];
  }
  if (nIn === 1) {
    // Single incoming lane can fan out to all outgoing lanes on that branch
    return targetLanes;
  }
  if (nOut === 1) {
    return [targetLanes[0]];
  }
  // Map proportionally while ensuring full coverage
  const ratio = inLane.laneIndex / Math.max(1, nIn - 1);
  const mappedIdx = Math.round(ratio * (nOut - 1));
  const result = [targetLanes[clamp(mappedIdx, 0, nOut - 1)]];
  if (nOut > nIn && inLane.laneIndex === nIn - 1 && mappedIdx < nOut - 1) {
    result.push(targetLanes[nOut - 1]);
  }
  return result;
}

/**
 * Shortest path search (Dijkstra over directed lane graph) from a specific starting lane
 * to any incoming destination lane belonging to `targetNodeId`.
 */
export function findLanePathToNode(
  graph: CompiledRoadGraph,
  startLaneId: string,
  targetNodeId: string,
  laneCongestion?: Map<string, number>,
): string[] | null {
  const targetPortal = graph.portals.get(targetNodeId);
  if (!targetPortal || targetPortal.incomingLaneIds.length === 0) return null;

  const targetLaneSet = new Set(targetPortal.incomingLaneIds);
  const distCost = new Map<string, number>();
  const prev = new Map<string, string>();
  const visited = new Set<string>();

  distCost.set(startLaneId, 0);
  // Simple priority array (graph size is typically < 500 lanes, very fast)
  const queue: { id: string; cost: number }[] = [{ id: startLaneId, cost: 0 }];

  while (queue.length > 0) {
    let bestIdx = 0;
    for (let i = 1; i < queue.length; i++) {
      if (queue[i].cost < queue[bestIdx].cost) bestIdx = i;
    }
    const curr = queue.splice(bestIdx, 1)[0];
    if (visited.has(curr.id)) continue;
    visited.add(curr.id);

    if (targetLaneSet.has(curr.id)) {
      const path: string[] = [];
      let curId: string | undefined = curr.id;
      while (curId) {
        path.push(curId);
        curId = prev.get(curId);
      }
      path.reverse();
      return path;
    }

    const lane = graph.lanes.get(curr.id);
    if (!lane) continue;

    // Expand next lanes + optional adjacent lane switch on same segment
    const neighbors: { id: string; extraPenalty: number }[] = lane.nextLaneIds.map((id) => ({
      id,
      extraPenalty: 0,
    }));
    if (lane.kind === 'segment' && lane.length > 18) {
      for (const adjId of lane.adjacentLaneIds) {
        neighbors.push({ id: adjId, extraPenalty: 2.2 });
      }
    }

    for (const nb of neighbors) {
      if (visited.has(nb.id)) continue;
      const nextLane = graph.lanes.get(nb.id);
      if (!nextLane) continue;

      const congestion = laneCongestion?.get(nb.id) ?? 0;
      const travelTime =
        (nextLane.length / Math.max(3, nextLane.effectiveSpeedMs)) * (1 + congestion * 1.4) +
        nb.extraPenalty;
      const alt = curr.cost + travelTime;
      if (alt < (distCost.get(nb.id) ?? Infinity)) {
        distCost.set(nb.id, alt);
        prev.set(nb.id, curr.id);
        queue.push({ id: nb.id, cost: alt });
      }
    }
  }

  return null;
}

/**
 * Compute all reachable destination portals from a given Spawn Portal node,
 * along with exact normalized route probabilities based on `destinationWeight`.
 */
export function computeDestinationProbabilities(
  graph: CompiledRoadGraph,
  spawnNodeId: string,
): DestinationChance[] {
  const spawnPortal = graph.portals.get(spawnNodeId);
  if (!spawnPortal || !spawnPortal.isSpawn) return [];

  // BFS/Dijkstra from all outgoing lanes of this spawn portal to find shortest distance to every lane
  const laneDist = new Map<string, number>();
  const queue: { id: string; d: number }[] = [];

  for (const outId of spawnPortal.outgoingLaneIds) {
    laneDist.set(outId, 0);
    queue.push({ id: outId, d: 0 });
  }

  while (queue.length > 0) {
    let bestIdx = 0;
    for (let i = 1; i < queue.length; i++) {
      if (queue[i].d < queue[bestIdx].d) bestIdx = i;
    }
    const curr = queue.splice(bestIdx, 1)[0];
    const lane = graph.lanes.get(curr.id);
    if (!lane) continue;

    const nextIds = [...lane.nextLaneIds, ...lane.adjacentLaneIds];
    for (const nid of nextIds) {
      const nl = graph.lanes.get(nid);
      if (!nl) continue;
      const alt = curr.d + nl.length;
      if (alt < (laneDist.get(nid) ?? Infinity)) {
        laneDist.set(nid, alt);
        queue.push({ id: nid, d: alt });
      }
    }
  }

  const reachable: DestinationChance[] = [];
  let totalWeight = 0;

  for (const portal of graph.portals.values()) {
    if (!portal.isDestination || portal.nodeId === spawnNodeId) continue;
    let bestDist = Infinity;
    for (const inId of portal.incomingLaneIds) {
      const d = laneDist.get(inId);
      if (d !== undefined && d < bestDist) bestDist = d;
    }
    if (!Number.isFinite(bestDist)) continue;

    const node = graph.nodeMap.get(portal.nodeId);
    if (!node) continue;
    const weight = Math.max(0, node.portal.destinationWeight);
    totalWeight += weight;
    reachable.push({
      nodeId: portal.nodeId,
      name: node.portal.name,
      weight,
      probability: 0,
      distanceMeters: Math.round(bestDist),
    });
  }

  for (const item of reachable) {
    item.probability =
      totalWeight > 0
        ? item.weight / totalWeight
        : reachable.length > 0
          ? 1 / reachable.length
          : 0;
  }

  reachable.sort((a, b) => b.probability - a.probability);
  return reachable;
}
