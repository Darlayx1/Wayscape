import { clamp, lerp } from '../core/math';
import type { WeatherType } from '../core/types';
import { getGoldenHourFactor, getNightFactor } from '../sim/timeAndWeather';

export interface Rgb {
  r: number;
  g: number;
  b: number;
}

export interface AtmosphericPalette {
  outerBg: string;
  terrainBg: string;
  terrainPatch: string;
  terrainBorder: string;
  gridLine: string;
  asphalt: string;
  highwayAsphalt: string;
  cobble: string;
  sidewalk: string;
  medianGrass: string;
  medianConcrete: string;
  laneMarking: string;
  centerMarking: string;
  shadowColor: string;
  sunDirX: number;
  sunDirY: number;
  shadowScale: number;
  nightFactor: number;
  goldenFactor: number;
  ambientTint: string;
  isNightUi: boolean;
}

function rgb(r: number, g: number, b: number): Rgb {
  return { r, g, b };
}

function mixRgb(a: Rgb, b: Rgb, t: number): Rgb {
  const k = clamp(t, 0, 1);
  return {
    r: Math.round(lerp(a.r, b.r, k)),
    g: Math.round(lerp(a.g, b.g, k)),
    b: Math.round(lerp(a.b, b.b, k)),
  };
}

function toCss(c: Rgb, alpha = 1): string {
  if (alpha >= 0.999) return `rgb(${c.r}, ${c.g}, ${c.b})`;
  return `rgba(${c.r}, ${c.g}, ${c.b}, ${alpha.toFixed(3)})`;
}

export function computeAtmosphere(
  hourOfDay: number,
  weather: WeatherType,
): AtmosphericPalette {
  const night = getNightFactor(hourOfDay);
  const golden = getGoldenHourFactor(hourOfDay);
  const overcast = weather === 'rain' ? 0.32 : weather === 'cloudy' ? 0.16 : 0;

  const dayOuter = rgb(219, 214, 200);
  const nightOuter = rgb(19, 27, 33);

  const dayTerrain = rgb(212, 221, 196);
  const goldenTerrain = rgb(218, 206, 174);
  const nightTerrain = rgb(34, 47, 48);

  const dayPatch = rgb(199, 212, 181);
  const nightPatch = rgb(28, 40, 42);

  const dayAsphalt = rgb(66, 74, 82);
  const nightAsphalt = rgb(36, 44, 52);

  const dayHighway = rgb(55, 62, 70);
  const nightHighway = rgb(30, 37, 45);

  const dayCobble = rgb(146, 137, 122);
  const nightCobble = rgb(66, 65, 64);

  const daySidewalk = rgb(232, 226, 213);
  const nightSidewalk = rgb(78, 86, 92);

  const dayMedianGrass = rgb(143, 174, 126);
  const nightMedianGrass = rgb(38, 60, 52);

  const overcastTone = rgb(132, 142, 148);

  let terrain = mixRgb(dayTerrain, goldenTerrain, golden * 0.6);
  terrain = mixRgb(terrain, overcastTone, overcast * (1 - night * 0.7));
  terrain = mixRgb(terrain, nightTerrain, night);

  let outer = mixRgb(dayOuter, nightOuter, night);
  outer = mixRgb(outer, rgb(92, 102, 110), overcast * 0.35 * (1 - night));

  const patch = mixRgb(dayPatch, nightPatch, night);
  const asphalt = mixRgb(dayAsphalt, nightAsphalt, night);
  const highway = mixRgb(dayHighway, nightHighway, night);
  const cobble = mixRgb(dayCobble, nightCobble, night);
  const sidewalk = mixRgb(daySidewalk, nightSidewalk, night);
  const medianGrass = mixRgb(dayMedianGrass, nightMedianGrass, night);

  // Sun angle sweeps smoothly from East (morning) to West (evening)
  const h = ((hourOfDay % 24) + 24) % 24;
  const sunProgress = clamp((h - 6) / 12, 0, 1);
  const sunAngle = lerp(-2.35, -0.78, sunProgress);
  const sunDirX = Math.cos(sunAngle);
  const sunDirY = Math.sin(sunAngle) * -0.85 + 0.55;
  const shadowScale = lerp(1.35, 0.72, Math.sin(sunProgress * Math.PI)) * (1 - night * 0.55);

  const shadowAlpha = (0.22 - overcast * 0.08) * (1 - night * 0.55);

  let ambientTint = 'rgba(0,0,0,0)';
  if (golden > 0.08 && night < 0.85) {
    ambientTint = `rgba(235, 148, 72, ${(golden * 0.12).toFixed(3)})`;
  } else if (weather === 'rain') {
    ambientTint = `rgba(48, 72, 94, ${(0.14 - night * 0.06).toFixed(3)})`;
  } else if (weather === 'cloudy') {
    ambientTint = `rgba(110, 125, 138, ${(0.07 * (1 - night)).toFixed(3)})`;
  }

  return {
    outerBg: toCss(outer),
    terrainBg: toCss(terrain),
    terrainPatch: toCss(patch, 0.55),
    terrainBorder: night > 0.5 ? 'rgba(220, 232, 240, 0.18)' : 'rgba(42, 54, 48, 0.18)',
    gridLine: night > 0.5 ? 'rgba(210, 228, 236, 0.07)' : 'rgba(45, 58, 52, 0.075)',
    asphalt: toCss(asphalt),
    highwayAsphalt: toCss(highway),
    cobble: toCss(cobble),
    sidewalk: toCss(sidewalk),
    medianGrass: toCss(medianGrass),
    medianConcrete: night > 0.5 ? '#55616b' : '#b8b4aa',
    laneMarking: night > 0.5 ? 'rgba(232, 238, 242, 0.62)' : 'rgba(246, 244, 236, 0.78)',
    centerMarking: night > 0.5 ? 'rgba(232, 186, 86, 0.72)' : 'rgba(236, 186, 76, 0.88)',
    shadowColor: `rgba(16, 24, 28, ${Math.max(0.05, shadowAlpha).toFixed(3)})`,
    sunDirX,
    sunDirY,
    shadowScale,
    nightFactor: night,
    goldenFactor: golden,
    ambientTint,
    isNightUi: night > 0.52,
  };
}
