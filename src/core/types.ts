export type DrivingSide = 'left' | 'right';

export type GameScreen = 'menu' | 'world';
export type GamePhase = 'creative' | 'live';

export type CreativeTool =
  | 'select'
  | 'road'
  | 'decorate'
  | 'erase'
  | 'expand';

export type RoadDrawShape = 'straight' | 'curve';

export type RoadPresetId =
  | 'oneway_1'
  | 'oneway_2'
  | 'twoway_1x1'
  | 'twoway_2x2'
  | 'highway_3x3'
  | 'avenue_cobble';

export type VehicleClass =
  | 'compact'
  | 'sedan'
  | 'suv'
  | 'sport'
  | 'motorcycle'
  | 'van'
  | 'bus'
  | 'truck'
  | 'semi';

export type VehicleMixPresetId =
  | 'balanced'
  | 'commuter'
  | 'logistics'
  | 'express'
  | 'scooter_city';

export type WeatherType = 'clear' | 'cloudy' | 'rain';

export type SignalMode = 'auto' | 'none' | 'traffic_light';

export type TrafficCurvePresetId = 'balanced' | 'rush_hour' | 'quiet_town' | 'constant' | 'custom';

export type PropCategory = 'nature' | 'building' | 'street';

export type PropKind =
  | 'tree_oak'
  | 'tree_pine'
  | 'tree_sakura'
  | 'tree_palm'
  | 'bush_cluster'
  | 'rock_garden'
  | 'pond'
  | 'house_modern'
  | 'house_terracotta'
  | 'cafe_corner'
  | 'shophouse'
  | 'apartment'
  | 'glass_tower'
  | 'charging_hub'
  | 'clock_tower'
  | 'lamp_modern'
  | 'lamp_classic'
  | 'bus_stop'
  | 'fountain'
  | 'plaza_tile'
  | 'flower_bed';

export interface Vec2 {
  x: number;
  y: number;
}

export interface WorldBounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

export interface PortalConfig {
  name: string;
  /** Baseline spawn rate in vehicles per minute (at 1.0x time-of-day multiplier) */
  spawnIntensity: number;
  /** Per-outgoing-lane relative multiplier (0.0 to 2.0) */
  laneSpawnMultipliers: number[];
  /** Relative attraction weight when chosen as a destination (0 to 100) */
  destinationWeight: number;
  /** Per-incoming-lane relative attraction weight (0.1 to 2.0) */
  laneDestWeights: number[];
  /** Preset vehicle type composition */
  vehicleMixPreset: VehicleMixPresetId;
}

export interface RoadNode {
  id: string;
  x: number;
  y: number;
  signalMode: SignalMode;
  signalGreenSec: number;
  portal: PortalConfig;
}

export interface RoadDecorConfig {
  sidewalks: boolean;
  streetLights: boolean;
  roadsideTrees: boolean;
  crosswalks: boolean;
  medianTrees: boolean;
}

export interface RoadSegment {
  id: string;
  startNodeId: string;
  endNodeId: string;
  controlX: number;
  controlY: number;
  presetId: RoadPresetId;
  speedLimitKmh: number;
  decor: RoadDecorConfig;
}

export interface EnvironmentProp {
  id: string;
  kind: PropKind;
  x: number;
  y: number;
  rotation: number;
  scale: number;
  variant: number;
}

export interface TrafficCurveConfig {
  presetId: TrafficCurvePresetId;
  /** 12 control points representing hours 0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22. Values 0.1 to 2.5 */
  points: number[];
}

export interface WorldSettings {
  drivingSide: DrivingSide;
  /** Time of day in hours [0, 24) */
  timeOfDay: number;
  /** Whether the 24h clock advances automatically in live phase */
  dayNightCycle: boolean;
  /** Real seconds per in-game hour at 1x speed */
  realSecondsPerGameHour: number;
  weather: WeatherType;
  autoWeather: boolean;
  trafficCurve: TrafficCurveConfig;
}

export interface WorldData {
  id: string;
  version: number;
  name: string;
  createdAt: number;
  updatedAt: number;
  bounds: WorldBounds;
  settings: WorldSettings;
  nodes: RoadNode[];
  segments: RoadSegment[];
  props: EnvironmentProp[];
}

export interface WorldSummary {
  id: string;
  name: string;
  updatedAt: number;
  createdAt: number;
  drivingSide: DrivingSide;
  roadCount: number;
  propCount: number;
  widthMeters: number;
  heightMeters: number;
  thumbnailDataUrl?: string;
}

export interface AppPreferences {
  soundEnabled: boolean;
  showFlowOverlay: boolean;
  snapToGrid: boolean;
  gridSize: number;
}

export interface SelectionState {
  type: 'none' | 'node' | 'segment' | 'prop' | 'vehicle';
  id: string | null;
}
