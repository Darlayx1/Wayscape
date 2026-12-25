import { describe, expect, it } from 'vitest';
import { compileRoadGraph } from '../src/core/roadGraph';
import { createWorldFromTemplate } from '../src/core/starterWorlds';
import { createEmptyWorld, WorldManager } from '../src/core/worldManager';
import { evaluateTrafficCurve, getPresetCurvePoints } from '../src/sim/timeAndWeather';
import { TrafficEngine } from '../src/sim/trafficEngine';

describe('Traffic Simulation, 24h Curve & Weighted Routing', () => {
  it('varies spawn multiplier dynamically across the 24-hour cycle', () => {
    const curve = { presetId: 'rush_hour' as const, points: getPresetCurvePoints('rush_hour') };
    const midnight = evaluateTrafficCurve(curve, 2.0);
    const morningRush = evaluateTrafficCurve(curve, 8.0);
    const eveningRush = evaluateTrafficCurve(curve, 18.0);

    expect(morningRush).toBeGreaterThan(midnight * 8);
    expect(eveningRush).toBeGreaterThan(2.0);
    expect(midnight).toBeLessThan(0.25);
  });

  it('spawns vehicles respecting road speed limits and completes trips cleanly', () => {
    const wm = new WorldManager(createEmptyWorld('Speed Limit Test', 'left'));
    const seg = wm.addRoad({ x: -120, y: 0 }, { x: 120, y: 0 }, 'oneway_1')!;
    wm.updateSegment(seg.id, { speedLimitKmh: 40 });
    wm.updateNode(seg.startNodeId, { portal: { spawnIntensity: 60 } });

    const world = wm.getWorld();
    world.settings.dayNightCycle = false;
    world.settings.timeOfDay = 12;
    const graph = compileRoadGraph(world);
    const engine = new TrafficEngine();

    for (let i = 0; i < 400; i++) {
      engine.step(world, graph, 0.05);
    }

    const vehicles = engine.getVehicles();
    expect(vehicles.length).toBeGreaterThan(0);

    // Every vehicle must stay within a sensible bound around the 40 km/h speed limit
    const maxObservedKmh = Math.max(...vehicles.map((v) => v.speed * 3.6));
    expect(maxObservedKmh).toBeLessThanOrEqual(52); // 40 * sport compliance (~1.25)

    // Ensure vehicles on the same lane never physically overlap
    const sorted = [...vehicles].sort((a, b) => a.s - b.s);
    for (let i = 1; i < sorted.length; i++) {
      const gap = sorted[i].s - sorted[i - 1].s - (sorted[i].length + sorted[i - 1].length) * 0.5;
      expect(gap).toBeGreaterThan(0.5);
    }
  });

  it('distributes vehicle routes proportionally to destination portal weights', () => {
    const world = createWorldFromTemplate('garden_town', 'Weight Sim Test', 'left');
    // Only spawn from West, send almost everything to East (95) vs North (5) vs South (0)
    for (const n of world.nodes) {
      n.portal.spawnIntensity = n.id === 'n_west' ? 90 : 0;
    }
    world.nodes.find((n) => n.id === 'n_east')!.portal.destinationWeight = 95;
    world.nodes.find((n) => n.id === 'n_north')!.portal.destinationWeight = 5;
    world.nodes.find((n) => n.id === 'n_south')!.portal.destinationWeight = 0;
    world.nodes.find((n) => n.id === 'n_ne')!.portal.destinationWeight = 0;

    const graph = compileRoadGraph(world);
    const engine = new TrafficEngine();
    engine.prewarm(world, graph, 25);

    const vehicles = engine.getVehicles();
    const toEast = vehicles.filter((v) => v.destinationNodeId === 'n_east').length;
    const toSouth = vehicles.filter((v) => v.destinationNodeId === 'n_south').length;

    expect(vehicles.length).toBeGreaterThan(5);
    expect(toEast).toBeGreaterThan(vehicles.length * 0.65);
    expect(toSouth).toBe(0);
  });
});
