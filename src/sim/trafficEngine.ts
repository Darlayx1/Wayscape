import { clamp, lerp, lerpAngle, samplePolylineAt, wrapAngle } from '../core/math';
import {
  CompiledLane,
  CompiledRoadGraph,
  computeDestinationProbabilities,
  findLanePathToNode,
  JunctionSignalInfo,
} from '../core/roadGraph';
import type { VehicleClass, WorldData } from '../core/types';
import {
  evaluateTrafficCurve,
  getWeatherSpeedFactor,
  shouldHeadlightsBeOn,
} from './timeAndWeather';
import { pickVehicleClass, pickVehicleColor, VEHICLE_SPECS } from './vehicles';

export type SignalAspect = 'green' | 'yellow' | 'red';

export interface Vehicle {
  id: string;
  cls: VehicleClass;
  name: string;
  color: string;
  length: number;
  width: number;
  maxSpeedMs: number;
  maxAccel: number;
  comfortDecel: number;
  speedCompliance: number;

  // Route & position along compiled lanes
  originNodeId: string;
  destinationNodeId: string;
  destinationName: string;
  route: string[];
  routeIndex: number;
  laneId: string;
  s: number; // distance along current lane in meters

  // Lateral lane-change animation
  prevLaneId: string | null;
  laneChangeT: number; // 1 = settled, 0..1 = interpolating from prevLaneId

  // Kinematics
  speed: number; // m/s
  accel: number; // m/s^2
  x: number;
  y: number;
  angle: number;

  // Lights & state
  braking: boolean;
  blinker: 'none' | 'left' | 'right';
  headlightsOn: boolean;
  waitTime: number;
  age: number;
}

export interface TrafficTelemetry {
  activeVehicles: number;
  avgSpeedKmh: number;
  flowScore: number; // 0..100
  completedTrips: number;
  tripsPerMinute: number;
  currentSpawnMultiplier: number;
  segmentCongestion: Map<string, number>;
  historyVolume: number[]; // recent samples for sparkline
}

export class TrafficEngine {
  private vehicles: Vehicle[] = [];
  private nextVehicleSeq = 1;
  private simTime = 0;
  private spawnAccumulators = new Map<string, number>(); // key = `${nodeId}:${laneId}`
  private laneCongestion = new Map<string, number>();
  private segmentCongestion = new Map<string, number>();
  private completedTrips = 0;
  private completionTimestamps: number[] = [];
  private historyVolume: number[] = [];
  private historyTimer = 0;
  private weatherTimer = 0;

  private rng: () => number;

  constructor(rng: () => number = Math.random) {
    this.rng = rng;
  }

  reset(): void {
    this.vehicles = [];
    this.simTime = 0;
    this.spawnAccumulators.clear();
    this.laneCongestion.clear();
    this.segmentCongestion.clear();
    this.completedTrips = 0;
    this.completionTimestamps = [];
    this.historyVolume = [];
    this.historyTimer = 0;
  }

  getVehicles(): readonly Vehicle[] {
    return this.vehicles;
  }

  getVehicleById(id: string): Vehicle | undefined {
    return this.vehicles.find((v) => v.id === id);
  }

  getSimTime(): number {
    return this.simTime;
  }

  /**
   * Query active traffic light phase & aspect for a given junction and incoming phase index.
   */
  getJunctionSignalState(
    junction: JunctionSignalInfo,
    phaseIndex: number,
  ): { aspect: SignalAspect; remainingSec: number } {
    if (!junction.hasTrafficLight || junction.phaseCount <= 1) {
      return { aspect: 'green', remainingSec: 99 };
    }

    const slotDuration =
      junction.greenDurationSec + junction.yellowDurationSec + junction.allRedDurationSec;
    const totalCycle = slotDuration * junction.phaseCount;
    const tInCycle = this.simTime % totalCycle;
    const activePhase = Math.floor(tInCycle / slotDuration);
    const tInSlot = tInCycle - activePhase * slotDuration;

    if (activePhase !== phaseIndex) {
      return { aspect: 'red', remainingSec: slotDuration - tInSlot };
    }

    if (tInSlot < junction.greenDurationSec) {
      return { aspect: 'green', remainingSec: junction.greenDurationSec - tInSlot };
    }
    if (tInSlot < junction.greenDurationSec + junction.yellowDurationSec) {
      return {
        aspect: 'yellow',
        remainingSec: junction.greenDurationSec + junction.yellowDurationSec - tInSlot,
      };
    }
    return { aspect: 'red', remainingSec: slotDuration - tInSlot };
  }

  /**
   * Advance the simulation by `realDt` seconds (scaled by game speed externally).
   * Internally sub-stepped to <= 0.05s for rock-solid IDM stability.
   */
  step(world: WorldData, graph: CompiledRoadGraph, dtSeconds: number): void {
    if (dtSeconds <= 0) return;
    const clampedTotal = Math.min(dtSeconds, 0.25);
    const steps = Math.max(1, Math.ceil(clampedTotal / 0.04));
    const subDt = clampedTotal / steps;

    for (let i = 0; i < steps; i++) {
      this.subStep(world, graph, subDt);
    }
  }

  /**
   * Pre-warm traffic immediately upon entering Live Phase or Menu Diorama so roads feel alive.
   */
  prewarm(world: WorldData, graph: CompiledRoadGraph, simulatedSeconds = 12): void {
    const stepSize = 0.05;
    const count = Math.floor(simulatedSeconds / stepSize);
    for (let i = 0; i < count; i++) {
      this.subStep(world, graph, stepSize);
    }
  }

  private subStep(world: WorldData, graph: CompiledRoadGraph, dt: number): void {
    this.simTime += dt;

    // 1. Advance 24h clock
    if (world.settings.dayNightCycle) {
      const hoursPerSec = 1 / Math.max(4, world.settings.realSecondsPerGameHour);
      world.settings.timeOfDay = (world.settings.timeOfDay + dt * hoursPerSec) % 24;
    }

    // 2. Optional dynamic weather drift
    if (world.settings.autoWeather) {
      this.weatherTimer += dt;
      if (this.weatherTimer > 45) {
        this.weatherTimer = 0;
        const r = this.rng();
        world.settings.weather = r < 0.62 ? 'clear' : r < 0.85 ? 'cloudy' : 'rain';
      }
    }

    // Prune any vehicles whose lanes vanished after a road edit
    this.vehicles = this.vehicles.filter((v) => graph.lanes.has(v.laneId));

    // Build spatial occupancy index by laneId sorted by ascending s
    const laneOccupancy = new Map<string, Vehicle[]>();
    for (const v of this.vehicles) {
      let arr = laneOccupancy.get(v.laneId);
      if (!arr) {
        arr = [];
        laneOccupancy.set(v.laneId, arr);
      }
      arr.push(v);
    }
    for (const arr of laneOccupancy.values()) {
      arr.sort((a, b) => a.s - b.s);
    }

    // 3. Spawn new vehicles at open Spawn Portals
    const timeMult = evaluateTrafficCurve(
      world.settings.trafficCurve,
      world.settings.timeOfDay,
    );
    const weatherSpeedFactor = getWeatherSpeedFactor(world.settings.weather);
    const headlightsOn = shouldHeadlightsBeOn(
      world.settings.timeOfDay,
      world.settings.weather,
    );

    this.processSpawns(world, graph, laneOccupancy, dt, timeMult, headlightsOn);

    // 4. Compute accelerations & update positions
    const finishedIds = new Set<string>();

    for (const v of this.vehicles) {
      v.age += dt;
      v.headlightsOn = headlightsOn;
      const lane = graph.lanes.get(v.laneId);
      if (!lane) {
        finishedIds.add(v.id);
        continue;
      }

      const nextLaneId =
        v.routeIndex + 1 < v.route.length ? v.route[v.routeIndex + 1] : null;
      const nextLane = nextLaneId ? graph.lanes.get(nextLaneId) ?? null : null;

      // Desired speed respects road speed limit, curve effective speed, vehicle class, and weather
      const desiredSpeed = Math.min(
        v.maxSpeedMs,
        lane.effectiveSpeedMs * v.speedCompliance * weatherSpeedFactor,
      );

      // Compute free-road IDM acceleration
      const speedRatio = desiredSpeed > 0.1 ? v.speed / desiredSpeed : 1;
      let accel = v.maxAccel * (1 - Math.pow(clamp(speedRatio, 0, 1.5), 4));

      // Constraint A: Lead vehicle on same lane or early on next lane
      const lead = this.findLeadVehicle(v, lane, nextLane, laneOccupancy);
      if (lead) {
        const netGap = Math.max(0.35, lead.gap);
        accel = Math.min(accel, this.idmInteraction(v, netGap, v.speed - lead.speed));
      }

      // Constraint B: Upcoming slower lane speed lookahead (e.g., turning or slower speed limit)
      if (nextLane) {
        const nextDesired = Math.min(
          v.maxSpeedMs,
          nextLane.effectiveSpeedMs * v.speedCompliance * weatherSpeedFactor,
        );
        const distToEnd = Math.max(0.1, lane.length - v.s);
        if (nextDesired < v.speed - 0.8 && distToEnd < 32) {
          const reqDecel = (nextDesired * nextDesired - v.speed * v.speed) / (2 * distToEnd);
          accel = Math.min(accel, clamp(reqDecel, -v.comfortDecel * 1.6, v.maxAccel));
        }
      }

      // Constraint C: Traffic light stop line before entering a signalized connector
      if (lane.kind === 'segment' && nextLane && nextLane.kind === 'connector' && nextLane.nodeId) {
        const junction = graph.junctions.get(nextLane.nodeId);
        if (junction && junction.hasTrafficLight) {
          const sig = this.getJunctionSignalState(junction, nextLane.signalPhaseIndex);
          const stopDist = lane.length - v.s - v.length * 0.5 - 1.0;
          const mustStop =
            sig.aspect === 'red' || (sig.aspect === 'yellow' && stopDist > Math.max(3, v.speed * 1.1));
          if (mustStop && stopDist > -0.5 && stopDist < 42) {
            accel = Math.min(accel, this.idmInteraction(v, Math.max(0.25, stopDist), v.speed));
          }
        }
      }

      // Constraint D: Intersection conflict yielding (both on approach to connector and inside connector)
      const conflictGap = this.findConflictYieldDistance(v, lane, nextLane, laneOccupancy, graph);
      if (conflictGap !== null && v.waitTime < 6.5) {
        accel = Math.min(
          accel,
          this.idmInteraction(v, Math.max(0.25, conflictGap), v.speed),
        );
      }

      // Constraint E: Consider overtaking / lane-changing on multi-lane segments when slowed
      if (
        lane.kind === 'segment' &&
        lane.adjacentLaneIds.length > 0 &&
        v.laneChangeT >= 1 &&
        v.s > 8 &&
        lane.length - v.s > 14 &&
        lead &&
        lead.gap < 14 &&
        v.speed < desiredSpeed * 0.72
      ) {
        this.tryLaneChange(v, lane, graph, laneOccupancy);
      }

      // Apply kinematics
      v.accel = clamp(accel, -v.comfortDecel * 2.4, v.maxAccel);
      v.speed = clamp(v.speed + v.accel * dt, 0, v.maxSpeedMs);
      if (v.speed < 0.05 && v.accel <= 0) {
        v.speed = 0;
        v.waitTime += dt;
      } else if (v.speed > 0.6) {
        v.waitTime = Math.max(0, v.waitTime - dt * 1.5);
      }

      let ds = v.speed * dt;
      if (lead) {
        const minSafeBumper = 1.2;
        const maxAllowedMove = Math.max(0, lead.gap - minSafeBumper);
        if (ds > maxAllowedMove) {
          ds = maxAllowedMove;
          v.speed = Math.min(v.speed, lead.speed);
        }
      }
      v.s += ds;
      if (v.laneChangeT < 1) {
        v.laneChangeT = Math.min(1, v.laneChangeT + dt * 1.6);
        if (v.laneChangeT >= 1) v.prevLaneId = null;
      }

      // Advance across lane boundaries
      let currentLane: CompiledLane | undefined = lane;
      while (currentLane && v.s >= currentLane.length) {
        const overflow = v.s - currentLane.length;
        v.routeIndex++;
        if (v.routeIndex >= v.route.length) {
          finishedIds.add(v.id);
          this.completedTrips++;
          this.completionTimestamps.push(this.simTime);
          break;
        }
        v.laneId = v.route[v.routeIndex];
        v.s = overflow;
        v.prevLaneId = null;
        v.laneChangeT = 1;
        currentLane = graph.lanes.get(v.laneId);
      }

      if (finishedIds.has(v.id) || !currentLane) continue;

      // Update world coordinates, heading, brake light, and turn signals
      const sample = samplePolylineAt(currentLane.polyline, v.s);
      if (v.laneChangeT < 1 && v.prevLaneId) {
        const prevLane = graph.lanes.get(v.prevLaneId);
        if (prevLane) {
          const prevSample = samplePolylineAt(
            prevLane.polyline,
            clamp(v.s, 0, prevLane.length),
          );
          const smoothT = v.laneChangeT * v.laneChangeT * (3 - 2 * v.laneChangeT);
          v.x = lerp(prevSample.point.x, sample.point.x, smoothT);
          v.y = lerp(prevSample.point.y, sample.point.y, smoothT);
          const dx = sample.point.x - prevSample.point.x;
          const dy = sample.point.y - prevSample.point.y;
          const lateralAng = Math.atan2(
            sample.tangent.y * 8 + dy * 1.2,
            sample.tangent.x * 8 + dx * 1.2,
          );
          v.angle = lerpAngle(v.angle, lateralAng, Math.min(1, dt * 10));
        } else {
          v.x = sample.point.x;
          v.y = sample.point.y;
          v.angle = sample.angle;
        }
      } else {
        v.x = sample.point.x;
        v.y = sample.point.y;
        v.angle = lerpAngle(v.angle, sample.angle, Math.min(1, dt * 14));
      }

      v.braking = v.accel < -1.1 || (v.speed < 0.7 && v.waitTime > 0.2);
      v.blinker = this.computeBlinker(v, currentLane, graph);
    }

    if (finishedIds.size > 0) {
      this.vehicles = this.vehicles.filter((v) => !finishedIds.has(v.id));
    }

    // 5. Update congestion stats & sparkline history
    this.updateCongestionAndHistory(graph, laneOccupancy, dt);
  }

  private idmInteraction(v: Vehicle, gap: number, deltaV: number): number {
    const s0 = 2.1; // minimum jam bumper-to-bumper distance
    const T = 1.25; // safe time headway (seconds)
    const sStar =
      s0 +
      Math.max(
        0,
        v.speed * T +
          (v.speed * deltaV) / (2 * Math.sqrt(v.maxAccel * v.comfortDecel)),
      );
    const ratio = sStar / Math.max(0.25, gap);
    return -v.maxAccel * ratio * ratio;
  }

  private findLeadVehicle(
    v: Vehicle,
    lane: CompiledLane,
    nextLane: CompiledLane | null,
    laneOccupancy: Map<string, Vehicle[]>,
  ): { gap: number; speed: number } | null {
    const sameLane = laneOccupancy.get(lane.id);
    if (sameLane) {
      for (const other of sameLane) {
        if (other.id === v.id) continue;
        if (other.s > v.s) {
          const gap = other.s - v.s - (v.length + other.length) * 0.5;
          return { gap, speed: other.speed };
        }
      }
    }

    // Look ahead onto next lane in route
    if (nextLane) {
      const nextOcc = laneOccupancy.get(nextLane.id);
      if (nextOcc && nextOcc.length > 0) {
        const first = nextOcc[0];
        if (first.id !== v.id) {
          const distAhead = lane.length - v.s + first.s;
          const gap = distAhead - (v.length + first.length) * 0.5;
          return { gap, speed: first.speed };
        }
      }
    }

    return null;
  }

  private findConflictYieldDistance(
    v: Vehicle,
    lane: CompiledLane,
    nextLane: CompiledLane | null,
    laneOccupancy: Map<string, Vehicle[]>,
    graph: CompiledRoadGraph,
  ): number | null {
    let minStopDist: number | null = null;

    const inspectConnector = (conn: CompiledLane, distOffset: number): void => {
      if (conn.conflicts.length === 0) return;
      const junction = conn.nodeId ? graph.junctions.get(conn.nodeId) : undefined;
      const isSignalized = junction?.hasTrafficLight ?? false;

      for (const conf of conn.conflicts) {
        const myDistToConflict = distOffset + conf.myDist - v.length * 0.5 - 1.6;
        if (myDistToConflict < -1.0 || myDistToConflict > 24) continue;

        const others = laneOccupancy.get(conf.otherLaneId);
        if (!others || others.length === 0) continue;

        for (const other of others) {
          const otherDistToConflict = conf.otherDist - other.s;
          // If other vehicle is currently sitting inside or very close to crossing point
          const otherInBox = otherDistToConflict > -other.length * 0.7 && otherDistToConflict < 9;
          if (!otherInBox) continue;

          // On signalized junctions, only yield if other car is already physically in front of conflict
          if (isSignalized && otherDistToConflict > 3.5) continue;

          if (conf.mustYield || otherDistToConflict < 2.2) {
            if (minStopDist === null || myDistToConflict < minStopDist) {
              minStopDist = myDistToConflict;
            }
          }
        }
      }
    };

    if (lane.kind === 'connector') {
      inspectConnector(lane, -v.s);
    } else if (nextLane && nextLane.kind === 'connector') {
      inspectConnector(nextLane, lane.length - v.s);
    }

    return minStopDist;
  }

  private tryLaneChange(
    v: Vehicle,
    lane: CompiledLane,
    graph: CompiledRoadGraph,
    laneOccupancy: Map<string, Vehicle[]>,
  ): void {
    for (const adjId of lane.adjacentLaneIds) {
      const adj = graph.lanes.get(adjId);
      if (!adj) continue;

      // Verify safe clearance on adjacent lane
      const occ = laneOccupancy.get(adjId) ?? [];
      let safe = true;
      for (const other of occ) {
        const diff = other.s - v.s;
        if (diff > -8 && diff < 14) {
          safe = false;
          break;
        }
      }
      if (!safe) continue;

      // Re-route from adjacent lane to the same destination
      const newPath = findLanePathToNode(graph, adjId, v.destinationNodeId, this.laneCongestion);
      if (!newPath) continue;

      v.prevLaneId = v.laneId;
      v.laneId = adjId;
      v.route = newPath;
      v.routeIndex = 0;
      v.s = clamp(v.s, 0, adj.length - 1);
      v.laneChangeT = 0;
      break;
    }
  }

  private computeBlinker(
    v: Vehicle,
    currentLane: CompiledLane,
    graph: CompiledRoadGraph,
  ): 'none' | 'left' | 'right' {
    if (v.laneChangeT < 0.9 && v.prevLaneId) {
      const prev = graph.lanes.get(v.prevLaneId);
      if (prev) {
        return currentLane.laneIndex > prev.laneIndex ? 'right' : 'left';
      }
    }
    let conn: CompiledLane | undefined;
    if (currentLane.kind === 'connector') {
      conn = currentLane;
    } else if (
      currentLane.length - v.s < 24 &&
      v.routeIndex + 1 < v.route.length
    ) {
      const next = graph.lanes.get(v.route[v.routeIndex + 1]);
      if (next?.kind === 'connector') conn = next;
    }

    if (!conn) return 'none';
    const startAng = samplePolylineAt(conn.polyline, 0).angle;
    const endAng = samplePolylineAt(conn.polyline, conn.length).angle;
    const turn = wrapAngle(endAng - startAng);
    if (turn > 0.35) return 'right';
    if (turn < -0.35) return 'left';
    return 'none';
  }

  private processSpawns(
    _world: WorldData,
    graph: CompiledRoadGraph,
    laneOccupancy: Map<string, Vehicle[]>,
    dt: number,
    timeMult: number,
    headlightsOn: boolean,
  ): void {
    // Hard cap to guarantee butter-smooth 60 FPS on mobile devices
    if (this.vehicles.length >= 220) return;

    for (const portal of graph.portals.values()) {
      if (!portal.isSpawn || portal.outgoingLaneIds.length === 0) continue;
      const node = graph.nodeMap.get(portal.nodeId);
      if (!node || node.portal.spawnIntensity <= 0) continue;

      const reachableDests = computeDestinationProbabilities(graph, portal.nodeId);
      if (reachableDests.length === 0) continue;

      const numOut = portal.outgoingLaneIds.length;
      const baseRatePerSec = (node.portal.spawnIntensity / 60) * timeMult;

      for (let i = 0; i < numOut; i++) {
        const outLaneId = portal.outgoingLaneIds[i];
        const laneMult = node.portal.laneSpawnMultipliers[i] ?? 1;
        if (laneMult <= 0.01) continue;

        const key = `${portal.nodeId}:${outLaneId}`;
        const laneRate = (baseRatePerSec * laneMult) / numOut;
        const acc = (this.spawnAccumulators.get(key) ?? this.rng() * 0.65) + laneRate * dt;

        if (acc >= 1) {
          const spawned = this.trySpawnVehicle(
            node.id,
            outLaneId,
            node.portal.vehicleMixPreset,
            reachableDests,
            graph,
            laneOccupancy,
            headlightsOn,
          );
          // If blocked by congestion, keep accumulator capped at 1.0 so it spawns once clear
          this.spawnAccumulators.set(key, spawned ? acc - 1 : 0.98);
        } else {
          this.spawnAccumulators.set(key, acc);
        }
      }
    }
  }

  private trySpawnVehicle(
    originNodeId: string,
    startLaneId: string,
    mixPreset: WorldData['nodes'][number]['portal']['vehicleMixPreset'],
    reachableDests: ReturnType<typeof computeDestinationProbabilities>,
    graph: CompiledRoadGraph,
    laneOccupancy: Map<string, Vehicle[]>,
    headlightsOn: boolean,
  ): boolean {
    const startLane = graph.lanes.get(startLaneId);
    if (!startLane || startLane.length < 4) return false;

    const cls = pickVehicleClass(mixPreset, this.rng);
    const spec = VEHICLE_SPECS[cls];

    const spawnS = Math.min(2.0, startLane.length * 0.15);

    // Check clear spawn runway including spawnS offset
    const occ = laneOccupancy.get(startLaneId);
    let nearestLead: Vehicle | null = null;
    if (occ && occ.length > 0) {
      nearestLead = occ[0];
      const bumperGap =
        nearestLead.s - spawnS - (spec.length * 0.5 + nearestLead.length * 0.5);
      if (bumperGap < 5.5) {
        return false;
      }
    }

    // Pick destination weighted strictly by destinationWeight probabilities
    const dest = this.pickWeightedDestination(reachableDests);
    if (!dest) return false;

    const route = findLanePathToNode(graph, startLaneId, dest.nodeId, this.laneCongestion);
    if (!route || route.length === 0) return false;

    const sample = samplePolylineAt(startLane.polyline, spawnS);
    let initialSpeed = Math.min(spec.maxSpeedMs, startLane.effectiveSpeedMs * 0.72);
    if (nearestLead && nearestLead.s - spawnS < 28) {
      initialSpeed = Math.min(initialSpeed, nearestLead.speed);
    }

    const vehicle: Vehicle = {
      id: `veh_${this.nextVehicleSeq++}`,
      cls,
      name: spec.name,
      color: pickVehicleColor(spec, this.rng),
      length: spec.length,
      width: spec.width,
      maxSpeedMs: spec.maxSpeedMs,
      maxAccel: spec.maxAccel,
      comfortDecel: spec.comfortDecel,
      speedCompliance: spec.speedCompliance * (0.94 + this.rng() * 0.12),
      originNodeId,
      destinationNodeId: dest.nodeId,
      destinationName: dest.name,
      route,
      routeIndex: 0,
      laneId: startLaneId,
      s: spawnS,
      prevLaneId: null,
      laneChangeT: 1,
      speed: initialSpeed,
      accel: 0,
      x: sample.point.x,
      y: sample.point.y,
      angle: sample.angle,
      braking: false,
      blinker: 'none',
      headlightsOn,
      waitTime: 0,
      age: 0,
    };

    this.vehicles.push(vehicle);
    if (!occ) {
      laneOccupancy.set(startLaneId, [vehicle]);
    } else {
      occ.unshift(vehicle);
    }
    return true;
  }

  private pickWeightedDestination<T extends { probability: number }>(items: T[]): T | null {
    if (items.length === 0) return null;
    let r = this.rng();
    for (const item of items) {
      r -= item.probability;
      if (r <= 0) return item;
    }
    return items[items.length - 1];
  }

  private updateCongestionAndHistory(
    graph: CompiledRoadGraph,
    laneOccupancy: Map<string, Vehicle[]>,
    dt: number,
  ): void {
    this.laneCongestion.clear();
    const segAccum = new Map<string, { sum: number; count: number }>();

    for (const lane of graph.lanes.values()) {
      const occ = laneOccupancy.get(lane.id);
      if (!occ || occ.length === 0) continue;

      let slowRatioSum = 0;
      for (const v of occ) {
        const ideal = Math.max(3, lane.effectiveSpeedMs);
        slowRatioSum += clamp(1 - v.speed / ideal, 0, 1);
      }
      const density = clamp((occ.length * 7.5) / Math.max(12, lane.length), 0, 1);
      const cong = clamp(density * 0.55 + (slowRatioSum / occ.length) * 0.65, 0, 1);
      this.laneCongestion.set(lane.id, cong);

      if (lane.segmentId) {
        const prev = segAccum.get(lane.segmentId) ?? { sum: 0, count: 0 };
        prev.sum += cong;
        prev.count += 1;
        segAccum.set(lane.segmentId, prev);
      }
    }

    this.segmentCongestion.clear();
    for (const [segId, val] of segAccum) {
      this.segmentCongestion.set(segId, val.sum / val.count);
    }

    // Trim completion timestamps to last 60 simulated seconds
    const cutoff = this.simTime - 60;
    while (this.completionTimestamps.length > 0 && this.completionTimestamps[0] < cutoff) {
      this.completionTimestamps.shift();
    }

    this.historyTimer += dt;
    if (this.historyTimer >= 2.0) {
      this.historyTimer = 0;
      this.historyVolume.push(this.vehicles.length);
      if (this.historyVolume.length > 36) this.historyVolume.shift();
    }
  }

  getTelemetry(world: WorldData, graph: CompiledRoadGraph): TrafficTelemetry {
    const count = this.vehicles.length;
    let speedSumKmh = 0;
    let efficiencySum = 0;

    for (const v of this.vehicles) {
      speedSumKmh += v.speed * 3.6;
      const lane = graph.lanes.get(v.laneId);
      const target = lane ? Math.max(3, lane.effectiveSpeedMs) : 12;
      efficiencySum += clamp(v.speed / target, 0, 1);
    }

    const avgSpeedKmh = count > 0 ? Math.round(speedSumKmh / count) : 0;
    const flowScore = count > 0 ? Math.round((efficiencySum / count) * 100) : 100;
    const windowSec = Math.min(60, Math.max(5, this.simTime));
    const tripsPerMinute = Math.round((this.completionTimestamps.length / windowSec) * 60);

    return {
      activeVehicles: count,
      avgSpeedKmh,
      flowScore,
      completedTrips: this.completedTrips,
      tripsPerMinute,
      currentSpawnMultiplier: evaluateTrafficCurve(
        world.settings.trafficCurve,
        world.settings.timeOfDay,
      ),
      segmentCongestion: this.segmentCongestion,
      historyVolume: this.historyVolume,
    };
  }
}
