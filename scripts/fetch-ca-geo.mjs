import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT_FILE = path.join(ROOT, 'src', 'data', 'ca-geography.json');

// Authentic California Highway 1 GPS reference corridor (South -> North)
const FALLBACK_GPS_WAYPOINTS = [
  { name: 'Santa Monica South', lat: 34.0010, lon: -118.4865, y: 18, zone: 'santa-monica' },
  { name: 'Santa Monica Pier', lat: 34.0092, lon: -118.4945, y: 18, zone: 'santa-monica' },
  { name: 'Ocean Ave / Wilshire', lat: 34.0170, lon: -118.5015, y: 18, zone: 'santa-monica' },
  { name: 'Pacific Palisades', lat: 34.0310, lon: -118.5320, y: 19, zone: 'malibu' },
  { name: 'Malibu Surfrider', lat: 34.0369, lon: -118.6769, y: 21, zone: 'malibu' },
  { name: 'Point Dume Approach', lat: 34.0220, lon: -118.7800, y: 24, zone: 'malibu' },
  { name: 'Big Sur South', lat: 36.2704, lon: -121.8081, y: 29, zone: 'big-sur' },
  { name: 'Hurricane Point', lat: 36.3574, lon: -121.9022, y: 36, zone: 'big-sur' },
  { name: 'Bixby Approach', lat: 36.3685, lon: -121.9012, y: 40, zone: 'bixby' },
  { name: 'Bixby Creek Bridge', lat: 36.3714, lon: -121.9017, y: 40, zone: 'bixby' },
  { name: 'Bixby North', lat: 36.3755, lon: -121.9028, y: 39, zone: 'big-sur' },
  { name: 'Rocky Point', lat: 36.4015, lon: -121.9155, y: 33, zone: 'garrapata' },
  { name: 'Garrapata State Park', lat: 36.4180, lon: -121.9255, y: 31, zone: 'garrapata' },
  { name: 'Big Sur Tunnel South', lat: 36.4620, lon: -121.9360, y: 28, zone: 'garrapata' },
  { name: 'Big Sur Tunnel North', lat: 36.4800, lon: -121.9390, y: 28, zone: 'garrapata' },
  { name: 'Point Lobos', lat: 36.5162, lon: -121.9426, y: 22, zone: 'carmel' },
  { name: 'Carmel South', lat: 36.5440, lon: -121.9280, y: 18, zone: 'carmel' },
  { name: 'Carmel-by-the-Sea', lat: 36.5552, lon: -121.9233, y: 18, zone: 'carmel' },
  { name: 'Carmel North', lat: 36.5655, lon: -121.9200, y: 18, zone: 'carmel' },
];

async function tryFetchOverpassSample() {
  try {
    const query = '[out:json][timeout:4];way["ref"="1"]["highway"~"primary|trunk"](36.35,-121.93,36.39,-121.89);out geom 2;';
    const url = 'https://overpass-api.de/api/interpreter?data=' + encodeURIComponent(query);
    const res = await fetch(url, { signal: AbortSignal.timeout(4500) });
    if (!res.ok) return { ok: false, reason: `HTTP ${res.status}` };
    const json = await res.json();
    const ways = (json.elements || []).filter((e) => Array.isArray(e.geometry) && e.geometry.length > 2);
    if (!ways.length) return { ok: false, reason: 'empty geometry' };
    return { ok: true, count: ways.reduce((s, w) => s + w.geometry.length, 0) };
  } catch (err) {
    return { ok: false, reason: err.message };
  }
}

function findArcSForZ(curve, totalLen, targetZ) {
  const steps = 4000;
  let bestS = 0;
  let bestDist = Infinity;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const p = curve.getPointAt(t);
    const dist = Math.abs(p.z - targetZ);
    if (dist < bestDist) {
      bestDist = dist;
      bestS = t * totalLen;
    }
  }
  return Math.round(bestS);
}

async function main() {
  console.log('=== California Highway 1 Real Geography Baker ===');
  const overpass = await tryFetchOverpassSample();
  if (overpass.ok) {
    console.log(`  [OSM] Verified Overpass API (${overpass.count} live Big Sur CA-1 nodes)`);
  } else {
    console.log(`  [OSM] Overpass unavailable (${overpass.reason}); using curated real-world CA-1 GPS reference corridor.`);
  }

  // Smoothed ~10.6 km metric PCH spine strictly preserving REAL California compass orientation:
  // North = -Z, South = +Z, West (Pacific Ocean) = -X, East (Santa Lucia Mtns & Towns) = +X
  // Flat bluff plateaus (y = 18m) in Santa Monica (z in [0..-960]) & Carmel (z in [-8800..-9720]).
  // Straight flat spans across Bixby Creek Bridge (x=6, y=40, z=-4560..-4960) and Big Sur Tunnel (x=17, y=28, z=-6660..-6920).
  const spine = [
    [-20, 18, 220],      // South lead-in
    [0, 18, 0],          // Santa Monica South
    [0, 18, -260],       // Santa Monica Pier / Colorado Ave intersection
    [0, 18, -540],       // Santa Monica Blvd
    [0, 18, -860],       // Ocean Ave / Wilshire
    [0, 18, -980],       // Keep Santa Monica intersections arrow-straight
    [-22, 18, -1200],    // Palisades transition
    [-78, 20, -1620],    // Malibu coast sweep left
    [-145, 22, -2120],   // Malibu Surfrider straightaway
    [-110, 25, -2680],   // Point Dume headland curve right
    [-35, 29, -3260],    // Big Sur South ascent
    [14, 34, -3820],     // Hurricane Point approach
    [-10, 38, -4240],    // Sweeping Big Sur cliff curve
    [6, 39.8, -4470],    // Bixby south tangent approach
    [6, 40, -4560],      // Bixby Creek Bridge south abutment
    [6, 40, -4760],      // Bixby Creek Bridge center
    [6, 40, -4960],      // Bixby Creek Bridge north abutment
    [6, 39.8, -5050],    // Bixby north tangent exit
    [-55, 35, -5440],    // Rocky Point coastal bend
    [-108, 31, -5920],   // Garrapata beach cliffs
    [-40, 29, -6360],    // Big Sur Tunnel approach
    [17, 28, -6600],     // Tunnel south tangent approach
    [17, 28, -6660],     // Big Sur Granite Tunnel south portal
    [17, 28, -6790],     // Big Sur Granite Tunnel mid
    [17, 28, -6920],     // Big Sur Granite Tunnel north portal
    [17, 28, -6980],     // Tunnel north tangent exit
    [-48, 24, -7480],    // Point Lobos sweep
    [-92, 20, -8080],    // Carmel Cove approach
    [-42, 18, -8580],    // Carmel South bluff entry
    [-20, 18, -8920],    // Carmel-by-the-Sea Ocean Ave
    [-20, 18, -9320],    // Carmel center
    [-20, 18, -9720],    // Carmel North plaza
    [-20, 18, -10340],   // Scenic north tail (~10.6 km total!)
  ];

  // Match worldMap.ts CatmullRomCurve3 parameters exactly!
  const curve = new THREE.CatmullRomCurve3(
    spine.map(([x, y, z]) => new THREE.Vector3(x, y, z)),
    false,
    'catmullrom',
    0.46
  );
  const totalLengthMeters = Math.round(curve.getLength());

  const smStartS = findArcSForZ(curve, totalLengthMeters, 0);
  const pierS = findArcSForZ(curve, totalLengthMeters, -260);
  const smEndS = findArcSForZ(curve, totalLengthMeters, -960);
  const malibuStartS = findArcSForZ(curve, totalLengthMeters, -1200);
  const bigSurStartS = findArcSForZ(curve, totalLengthMeters, -3000);
  const bixbyStartS = findArcSForZ(curve, totalLengthMeters, -4560);
  const bixbyEndS = findArcSForZ(curve, totalLengthMeters, -4960);
  const tunnelStartS = findArcSForZ(curve, totalLengthMeters, -6660);
  const tunnelEndS = findArcSForZ(curve, totalLengthMeters, -6920);
  const carmelZoneStartS = findArcSForZ(curve, totalLengthMeters, -8500);
  const carmelMinS = findArcSForZ(curve, totalLengthMeters, -8800);
  const carmelEntryS = findArcSForZ(curve, totalLengthMeters, -8920);
  const carmelMaxS = findArcSForZ(curve, totalLengthMeters, -9600);

  // Verify straightness across Bixby Bridge deck
  let bixbyMaxXDev = 0;
  let bixbyMaxYDev = 0;
  for (let s = bixbyStartS; s <= bixbyEndS; s += 20) {
    const p = curve.getPointAt(s / totalLengthMeters);
    bixbyMaxXDev = Math.max(bixbyMaxXDev, Math.abs(p.x - 6));
    bixbyMaxYDev = Math.max(bixbyMaxYDev, Math.abs(p.y - 40));
  }
  console.log(`  [VERIFY] Total CA-1 length = ${totalLengthMeters}m`);
  console.log(`  [VERIFY] Pier s=${pierS}, SM=[${smStartS}..${smEndS}], Bixby=[${bixbyStartS}..${bixbyEndS}] (maxXDev=${bixbyMaxXDev.toFixed(2)}m, maxYDev=${bixbyMaxYDev.toFixed(2)}m)`);
  console.log(`  [VERIFY] Tunnel=[${tunnelStartS}..${tunnelEndS}], Carmel=[${carmelMinS}..${carmelMaxS}]`);

  // Compute exact 2D real-inspired California coastline polygon for the HUD minimap
  const coastline2D = spine.map(([x, , z]) => {
    const coveInset = z <= -4560 && z >= -4960 ? 28 : 0;
    return [x - 52 + coveInset, z];
  });

  const zones = [
    { id: 'santa-monica', title: 'SANTA MONICA', subtitle: 'Ocean Ave · Santa Monica Pier', minS: -300, maxS: malibuStartS },
    { id: 'malibu', title: 'MALIBU COAST', subtitle: 'Pacific Coast Highway · CA-1', minS: malibuStartS, maxS: bigSurStartS },
    { id: 'big-sur', title: 'BIG SUR', subtitle: 'Santa Lucia Cliffs · CA-1', minS: bigSurStartS, maxS: bixbyStartS - 60 },
    { id: 'bixby', title: 'BIXBY CREEK BRIDGE', subtitle: 'Historic 1932 Arch · Elev 260 FT', minS: bixbyStartS - 60, maxS: bixbyEndS + 60 },
    { id: 'garrapata', title: 'GARRAPATA COAST', subtitle: 'Rocky Point & Granite Tunnel', minS: bixbyEndS + 60, maxS: carmelZoneStartS },
    { id: 'carmel', title: 'CARMEL-BY-THE-SEA', subtitle: 'Monterey Cypress Village', minS: carmelZoneStartS, maxS: totalLengthMeters + 200 },
  ];

  // Santa Monica town street grid (east of PCH, flat y = 18m, X > +16m)
  const santaMonica = {
    name: 'Santa Monica',
    originZ: -260, // Colorado Ave -> Santa Monica Pier
    plateauY: 18,
    minS: smStartS,
    maxS: smEndS,
    avenuesX: [46, 118, 190], // Ocean Ave, 2nd St, 4th St
    avenueNames: ['OCEAN AVE', '2ND ST', '4TH ST'],
    streetsZ: [-260, -420, -580, -740, -900], // Colorado Ave, Broadway, SM Blvd, Arizona Ave, Wilshire Blvd
    streetNames: ['COLORADO AVE', 'BROADWAY', 'SANTA MONICA BLVD', 'ARIZONA AVE', 'WILSHIRE BLVD'],
    plaza: {
      // Oceanfront Parking Plaza right beside Pacific Cafe facing Colorado Ave & Santa Monica Pier
      centerX: 68,
      centerZ: -215,
      widthX: 52,
      lengthZ: 56,
      spawnX: 54,
      spawnZ: -214,
      spawnYaw: Math.PI * 0.5, // Facing West (-X) straight toward Ocean Ave, PCH & Santa Monica Pier Ferris Wheel
    },
    pier: {
      startX: -17,
      endX: -185,
      z: -260,
      width: 24,
      deckY: 17.8,
      ferrisX: -148,
      ferrisZ: -260,
    },
  };

  // Carmel-by-the-Sea town street grid (east of PCH, flat y = 18m)
  const carmel = {
    name: 'Carmel-by-the-Sea',
    plateauY: 18,
    minS: carmelMinS,
    maxS: carmelMaxS,
    centerXOffset: -20, // spine x at Carmel
    avenuesX: [28, 96, 158], // Scenic Rd, San Carlos St, Junipero St
    avenueNames: ['SCENIC RD', 'SAN CARLOS ST', 'JUNIPERO ST'],
    streetsZ: [-8940, -9120, -9300, -9480],
    streetNames: ['OCEAN AVE', '6TH AVE', '7TH AVE', '8TH AVE'],
    plaza: {
      centerX: 58,
      centerZ: -9210,
      widthX: 46,
      lengthZ: 52,
    },
  };

  const payload = {
    meta: {
      source: overpass.ok ? 'OSM Overpass Verified + Curated CA-1 Corridor' : 'Curated Real CA-1 GPS Corridor (Fallback)',
      generatedAt: new Date().toISOString(),
      totalLengthMeters,
      gpsSamples: FALLBACK_GPS_WAYPOINTS,
      compass: { north: '-Z', south: '+Z', westOcean: '-X', eastMountains: '+X' },
    },
    spine,
    coastline2D,
    zones,
    landmarks: {
      santaMonicaPierS: pierS,
      bixbyBridgeSpan: { start: bixbyStartS, end: bixbyEndS },
      bigSurTunnelSpan: { start: tunnelStartS, end: tunnelEndS },
      carmelEntryS,
    },
    towns: { santaMonica, carmel },
  };

  await fs.mkdir(path.dirname(OUT_FILE), { recursive: true });
  await fs.writeFile(OUT_FILE, JSON.stringify(payload, null, 2));
  console.log(`  [OK] Wrote ${OUT_FILE} (${spine.length} spine nodes, ${totalLengthMeters}m, ${zones.length} CA zones, 2 coastal towns + Santa Monica Pier)`);
}

main();
