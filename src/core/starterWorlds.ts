import { createId } from './math';
import { ROAD_PRESETS } from './roadPresets';
import { createDefaultPortalConfig, createEmptyWorld } from './worldManager';
import type {
  DrivingSide,
  EnvironmentProp,
  PropKind,
  RoadNode,
  RoadPresetId,
  RoadSegment,
  VehicleMixPresetId,
  WorldData,
} from './types';

export type StarterTemplateId =
  | 'blank'
  | 'garden_town'
  | 'harmony_roundabout'
  | 'express_corridor';

export interface StarterTemplateInfo {
  id: StarterTemplateId;
  name: string;
  description: string;
}

export const STARTER_TEMPLATES: StarterTemplateInfo[] = [
  {
    id: 'garden_town',
    name: 'Kota Taman',
    description: 'Simpang kota asri siap simulasi dengan taman, kafe, dan arus 4 arah.',
  },
  {
    id: 'harmony_roundabout',
    name: 'Bundaran Harmoni',
    description: 'Bundaran melingkar dari jalan 1 lajur yang terhubung ke 4 boulevard.',
  },
  {
    id: 'express_corridor',
    name: 'Koridor Ekspres',
    description: 'Jalan tol 3+3 lajur cepat dengan jalur ramp 1 lajur dan zona logistik.',
  },
  {
    id: 'blank',
    name: 'Kanvas Kosong',
    description: 'Lahan terbuka sepenuhnya untuk merancang dunia dari nol.',
  },
];

function makeNode(
  id: string,
  x: number,
  y: number,
  name: string,
  opts?: {
    spawn?: number;
    weight?: number;
    mix?: VehicleMixPresetId;
    signalMode?: RoadNode['signalMode'];
    signalGreenSec?: number;
  },
): RoadNode {
  const portal = createDefaultPortalConfig(1);
  portal.name = name;
  if (opts?.spawn !== undefined) portal.spawnIntensity = opts.spawn;
  if (opts?.weight !== undefined) portal.destinationWeight = opts.weight;
  if (opts?.mix !== undefined) portal.vehicleMixPreset = opts.mix;
  return {
    id,
    x,
    y,
    signalMode: opts?.signalMode ?? 'auto',
    signalGreenSec: opts?.signalGreenSec ?? 12,
    portal,
  };
}

function makeSeg(
  id: string,
  startNodeId: string,
  endNodeId: string,
  controlX: number,
  controlY: number,
  presetId: RoadPresetId,
  speedLimitKmh?: number,
): RoadSegment {
  const preset = ROAD_PRESETS[presetId];
  return {
    id,
    startNodeId,
    endNodeId,
    controlX,
    controlY,
    presetId,
    speedLimitKmh: speedLimitKmh ?? preset.defaultSpeedKmh,
    decor: { ...preset.defaultDecor },
  };
}

function makeProp(
  kind: PropKind,
  x: number,
  y: number,
  rotation = 0,
  scale = 1,
  variant = 0,
): EnvironmentProp {
  return {
    id: createId('prop'),
    kind,
    x,
    y,
    rotation,
    scale,
    variant,
  };
}

export function createWorldFromTemplate(
  templateId: StarterTemplateId,
  name: string,
  drivingSide: DrivingSide = 'left',
): WorldData {
  const world = createEmptyWorld(name, drivingSide);
  if (templateId === 'blank') return world;

  if (templateId === 'garden_town') {
    world.settings.timeOfDay = 8.4;
    world.nodes = [
      makeNode('n_center', 0, 0, 'Simpang Sentral', { signalMode: 'traffic_light', signalGreenSec: 12 }),
      makeNode('n_e_mid', 72, 0, 'Simpang Taman Timur', { signalMode: 'none' }),
      makeNode('n_west', -150, 0, 'Gerbang Barat', { spawn: 34, weight: 65, mix: 'commuter' }),
      makeNode('n_east', 150, 0, 'Distrik Bisnis', { spawn: 38, weight: 90, mix: 'balanced' }),
      makeNode('n_north', 0, -96, 'Perbukitan Utara', { spawn: 22, weight: 45, mix: 'scooter_city' }),
      makeNode('n_south', 0, 96, 'Taman Selatan', { spawn: 24, weight: 55, mix: 'balanced' }),
      makeNode('n_ne', 112, -82, 'Kafe & Plaza', { spawn: 16, weight: 45, mix: 'commuter' }),
    ];

    world.segments = [
      makeSeg('s_w', 'n_west', 'n_center', -75, 0, 'twoway_2x2', 65),
      makeSeg('s_e1', 'n_center', 'n_e_mid', 36, 0, 'twoway_2x2', 65),
      makeSeg('s_e2', 'n_e_mid', 'n_east', 111, 0, 'twoway_2x2', 65),
      makeSeg('s_n', 'n_north', 'n_center', 0, -48, 'twoway_1x1', 50),
      makeSeg('s_s', 'n_center', 'n_south', 0, 48, 'twoway_1x1', 50),
      makeSeg('s_ne', 'n_e_mid', 'n_ne', 72, -62, 'avenue_cobble', 35),
    ];

    world.props = [
      // Park & Pond SW
      makeProp('pond', -78, 56, 0.2, 1.15),
      makeProp('fountain', -42, 46, 0, 1.0),
      makeProp('flower_bed', -42, 62, 0, 1.0),
      makeProp('tree_sakura', -62, 34, 0.4, 1.1),
      makeProp('tree_oak', -96, 36, 1.2, 1.15),
      makeProp('tree_oak', -112, 68, 0.2, 1.05),
      makeProp('tree_pine', -58, 78, 0.5, 1.0),
      makeProp('bush_cluster', -84, 76, 0, 1.0),

      // Architectural buildings NW
      makeProp('apartment', -66, -48, 0, 1.0),
      makeProp('shophouse', -36, -42, 0, 1.0),
      makeProp('cafe_corner', -100, -40, 0, 1.0),
      makeProp('tree_sakura', -118, -36, 0.3, 1.05),
      makeProp('tree_oak', -48, -74, 0.8, 1.1),
      makeProp('house_terracotta', -86, -78, 0, 1.0),
      makeProp('house_modern', -124, -74, 0, 1.0),

      // Business District SE
      makeProp('glass_tower', 56, 46, 0, 1.05),
      makeProp('apartment', 94, 48, 0, 1.0),
      makeProp('charging_hub', 128, 42, 0, 1.0),
      makeProp('plaza_tile', 56, 76, 0, 1.0),
      makeProp('clock_tower', 56, 76, 0, 1.0),
      makeProp('tree_palm', 32, 44, 0.2, 1.0),
      makeProp('tree_palm', 32, 74, 0.8, 1.0),
      makeProp('tree_oak', 112, 82, 0.1, 1.1),

      // Cozy NE quarter
      makeProp('cafe_corner', 38, -42, 0.08, 1.0),
      makeProp('house_terracotta', 34, -74, 0, 1.0),
      makeProp('house_modern', 124, -42, -0.15, 1.0),
      makeProp('tree_sakura', 58, -74, 0.5, 1.15),
      makeProp('tree_pine', 142, -82, 0.2, 1.1),
      makeProp('tree_oak', 152, -54, 1.1, 1.0),
      makeProp('bus_stop', -36, -15, 0, 1.0),
      makeProp('bus_stop', 36, 15, Math.PI, 1.0),
    ];

    return world;
  }

  if (templateId === 'harmony_roundabout') {
    world.settings.timeOfDay = 16.2;
    const R = 36;
    const K = 36; // quadratic bezier outer corner for smooth circular arc
    // Roundabout direction matches drivingSide!
    // Left-hand traffic circulates clockwise (N -> E -> S -> W -> N in Y-down coordinates!)
    // Wait: East is +X, South is +Y. Clockwise in screen Y-down: N(0,-R) -> E(R,0) -> S(0,R) -> W(-R,0).
    // Right-hand traffic circulates counter-clockwise: N -> W -> S -> E -> N.
    const clockwise = drivingSide === 'left';

    world.nodes = [
      makeNode('r_n', 0, -R, 'Lingkar Utara', { signalMode: 'none' }),
      makeNode('r_e', R, 0, 'Lingkar Timur', { signalMode: 'none' }),
      makeNode('r_s', 0, R, 'Lingkar Selatan', { signalMode: 'none' }),
      makeNode('r_w', -R, 0, 'Lingkar Barat', { signalMode: 'none' }),

      makeNode('p_n', 0, -104, 'Gerbang Utara', { spawn: 28, weight: 60, mix: 'commuter' }),
      makeNode('p_e', 152, 0, 'Gerbang Timur', { spawn: 34, weight: 85, mix: 'balanced' }),
      makeNode('p_s', 0, 104, 'Gerbang Selatan', { spawn: 26, weight: 55, mix: 'scooter_city' }),
      makeNode('p_w', -152, 0, 'Gerbang Barat', { spawn: 32, weight: 75, mix: 'balanced' }),
    ];

    const ringSegs: RoadSegment[] = clockwise
      ? [
          makeSeg('ring_1', 'r_n', 'r_e', K, -K, 'oneway_2', 40),
          makeSeg('ring_2', 'r_e', 'r_s', K, K, 'oneway_2', 40),
          makeSeg('ring_3', 'r_s', 'r_w', -K, K, 'oneway_2', 40),
          makeSeg('ring_4', 'r_w', 'r_n', -K, -K, 'oneway_2', 40),
        ]
      : [
          makeSeg('ring_1', 'r_n', 'r_w', -K, -K, 'oneway_2', 40),
          makeSeg('ring_2', 'r_w', 'r_s', -K, K, 'oneway_2', 40),
          makeSeg('ring_3', 'r_s', 'r_e', K, K, 'oneway_2', 40),
          makeSeg('ring_4', 'r_e', 'r_n', K, -K, 'oneway_2', 40),
        ];

    world.segments = [
      ...ringSegs,
      makeSeg('arm_n', 'p_n', 'r_n', 0, -70, 'twoway_2x2', 60),
      makeSeg('arm_e', 'p_e', 'r_e', 94, 0, 'twoway_2x2', 65),
      makeSeg('arm_s', 'p_s', 'r_s', 0, 70, 'twoway_2x2', 60),
      makeSeg('arm_w', 'p_w', 'r_w', -94, 0, 'twoway_2x2', 65),
    ];

    world.props = [
      // Centerpiece island inside roundabout
      makeProp('plaza_tile', 0, 0, 0, 1.35),
      makeProp('fountain', 0, 0, 0, 1.15),
      makeProp('flower_bed', -15, 0, Math.PI / 2, 0.9),
      makeProp('flower_bed', 15, 0, Math.PI / 2, 0.9),
      makeProp('tree_sakura', 0, -16, 0, 0.9),
      makeProp('tree_sakura', 0, 16, 0.4, 0.9),

      // Four scenic quadrants
      makeProp('glass_tower', 74, -56, 0, 1.0),
      makeProp('apartment', 112, -52, 0, 1.0),
      makeProp('tree_palm', 54, -76, 0, 1.05),
      makeProp('tree_oak', 96, -84, 0.3, 1.1),

      makeProp('shophouse', -78, -56, 0, 1.0),
      makeProp('cafe_corner', -116, -48, 0, 1.0),
      makeProp('tree_sakura', -54, -74, 0.6, 1.1),
      makeProp('tree_pine', -130, -82, 0.2, 1.15),

      makeProp('pond', -86, 64, -0.15, 1.15),
      makeProp('tree_oak', -56, 78, 0.1, 1.1),
      makeProp('tree_oak', -118, 56, 0.7, 1.05),
      makeProp('house_terracotta', -126, 86, 0, 1.0),

      makeProp('clock_tower', 74, 58, 0, 1.0),
      makeProp('house_modern', 106, 56, 0, 1.0),
      makeProp('house_terracotta', 132, 62, 0, 1.0),
      makeProp('tree_pine', 54, 82, 0.4, 1.1),
      makeProp('tree_oak', 92, 86, 1.2, 1.05),
    ];

    return world;
  }

  // express_corridor
  world.bounds = { minX: -220, maxX: 220, minY: -130, maxY: 130 };
  world.settings.timeOfDay = 17.6; // Golden hour rush!
  world.nodes = [
    makeNode('h_w', -200, -18, 'Tol Barat', { spawn: 58, weight: 85, mix: 'express' }),
    makeNode('h_m1', -58, -18, 'Akses Barat', { signalMode: 'none' }),
    makeNode('h_m2', 64, -18, 'Akses Timur', { signalMode: 'none' }),
    makeNode('h_e', 200, -18, 'Tol Timur', { spawn: 52, weight: 95, mix: 'logistics' }),
    makeNode('c_hub', 4, 54, 'Bundaran Kota', { signalMode: 'traffic_light', signalGreenSec: 11 }),
    makeNode('c_south', 4, 114, 'Kawasan Industri', { spawn: 30, weight: 70, mix: 'logistics' }),
    makeNode('c_east', 152, 74, 'Permukiman Timur', { spawn: 24, weight: 60, mix: 'commuter' }),
  ];

  world.segments = [
    makeSeg('hw_1', 'h_w', 'h_m1', -129, -18, 'highway_3x3', 100),
    makeSeg('hw_2', 'h_m1', 'h_m2', 3, -18, 'highway_3x3', 100),
    makeSeg('hw_3', 'h_m2', 'h_e', 132, -18, 'highway_3x3', 100),
    // One-way ramps connecting highway & city hub
    makeSeg('ramp_in', 'h_m1', 'c_hub', -44, 34, 'oneway_1', 55),
    makeSeg('ramp_out', 'c_hub', 'h_m2', 52, 34, 'oneway_1', 55),
    makeSeg('city_s', 'c_hub', 'c_south', 4, 84, 'twoway_2x2', 60),
    makeSeg('city_e', 'c_hub', 'c_east', 78, 66, 'twoway_1x1', 50),
  ];

  world.props = [
    makeProp('glass_tower', -118, -74, 0, 1.15),
    makeProp('apartment', -76, -76, 0, 1.05),
    makeProp('apartment', 82, -78, 0, 1.05),
    makeProp('charging_hub', 2, -68, 0, 1.0),
    makeProp('tree_pine', -158, -72, 0.2, 1.2),
    makeProp('tree_pine', -174, -56, 0.5, 1.1),
    makeProp('tree_oak', -32, -76, 0.3, 1.15),
    makeProp('tree_oak', 42, -74, 1.0, 1.1),
    makeProp('tree_pine', 136, -74, 0.2, 1.15),
    makeProp('tree_pine', 162, -66, 0.9, 1.2),

    makeProp('pond', -124, 58, 0.1, 1.3),
    makeProp('tree_sakura', -94, 48, 0.3, 1.1),
    makeProp('tree_oak', -154, 72, 0.6, 1.15),
    makeProp('shophouse', 68, 102, 0, 1.0),
    makeProp('house_modern', 112, 104, 0, 1.0),
    makeProp('house_terracotta', 152, 104, 0, 1.0),
    makeProp('cafe_corner', 120, 34, 0.1, 1.0),
    makeProp('tree_palm', 92, 34, 0.2, 1.0),
  ];

  return world;
}

/**
 * Scenic animated diorama world rendered softly behind the Main Menu.
 */
export function createMenuDioramaWorld(): WorldData {
  const world = createWorldFromTemplate('harmony_roundabout', 'Diorama Menu', 'left');
  world.settings.timeOfDay = 9.2;
  world.settings.realSecondsPerGameHour = 24;
  return world;
}
