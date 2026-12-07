import * as THREE from 'three';
import type { Scenario } from './data';
import { TileLayer, IMAGERY } from './tiles';

const D2R = Math.PI / 180;
// Colours are given as CSS sRGB values and must come out unchanged, like the rest of the UI.
THREE.ColorManagement.enabled = false;

/** Longitude/latitude (degrees) to a point on a sphere. Longitude 0 faces +Z, north is +Y. */
export function toXYZ(lon: number, lat: number, r = 1): THREE.Vector3 {
  const la = lat * D2R, lo = lon * D2R;
  return new THREE.Vector3(r * Math.cos(la) * Math.sin(lo), r * Math.sin(la), r * Math.cos(la) * Math.cos(lo));
}
function toLonLat(p: THREE.Vector3): [number, number] {
  const r = p.length();
  return [Math.atan2(p.x, p.z) / D2R, Math.asin(p.y / r) / D2R];
}

export interface GlobeTheme {
  background: string;
  ocean: string;
  oceanEdge: string;
  border: string;
  front: string;
  selectBorder: string;
  atmosphere: string;
  label: string;
  labelHalo: string;
}

export interface GlobeEvents {
  /** A tap on the globe: the country (de jure) under the finger, and the map unit hit. */
  onPick(countryCode: string | null, unitIndex: number | null): void;
  /** In province-picking mode (territorial claims): the province tapped. */
  onRegionPick?(regionIndex: number | null): void;
  /** Satellite imagery is unavailable (blocked host or offline). */
  onImageryBlocked?(): void;
}

// Heights above the surface (globe radius = 1 ≈ 6,371 km). Kept tiny so the camera can come down
// close; the ocean sphere below writes depth so that far-side overlays stay hidden.
const R_FILL = 1 + 2e-6;
const R_FILL_STEP = 1.2e-6;
const R_LINE = 1 + 2.4e-5;

/**
 * The 3D globe: satellite imagery, country overlays (tints for the player, selection and data map
 * modes; hatching for occupied and contested areas), border and front lines, labels, and touch
 * controls. Rendering happens only when something changes, to save battery.
 */
export class Globe {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(32, 1, 0.01, 20);
  private palette: THREE.DataTexture;
  private paletteData: Uint8Array;
  private landMat: THREE.ShaderMaterial;
  private oceanMat: THREE.ShaderMaterial;
  private atmoMat: THREE.ShaderMaterial;
  private borders: THREE.LineSegments;
  private fronts: THREE.LineSegments;
  private selBorders: THREE.LineSegments | null = null;
  private regionPalette: THREE.DataTexture;
  private regionData: Uint8Array;
  private regionLines: THREE.LineSegments | null = null;
  private regionMat!: THREE.ShaderMaterial;
  private regionRings: number[][] = [];
  // Territory that changed hands in peace settlements: annexed region → new owner. Countries that
  // gained or lost land get their borders drawn from province outlines instead of Natural Earth admin-0.
  private owner = new Map<number, string>();
  /** Satellite imagery could not be loaded: the map falls back to plain colours. */
  imageryBlocked = false;
  /** When true, taps pick provinces instead of countries. */
  regionPick = false;
  private redrawn = new Set<string>();
  private hiddenControl = new Set<number>();
  private annexData: Uint8Array;
  private annexPalette: THREE.DataTexture;
  private edges: Map<string, { ri: number[]; a: number; b: number }> | null = null;
  private tiles: TileLayer;
  private labels: CanvasRenderingContext2D;
  private ringsByUnit: number[][] = [];
  private pickOrder: number[] = [];
  private countryLabel = new Map<string, { lon: number; lat: number; area: number }>();
  private w = 1; private h = 1; private dpr = 1;
  private dirty = true;
  private insetTop = 0; private insetBottom = 0;

  // Camera state: the point under the centre of the screen, and distance from the globe centre.
  lon = 20; lat = 25; dist = 3.4;
  private vLon = 0; private vLat = 0;
  private anim: { from: [number, number, number]; to: [number, number, number]; t0: number; ms: number } | null = null;

  selected: string | null = null;
  player: string | null = null;
  readonly attribution = IMAGERY.attribution;

  constructor(private canvas: HTMLCanvasElement, labelCanvas: HTMLCanvasElement, private sc: Scenario, private theme: GlobeTheme, private ev: GlobeEvents) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', logarithmicDepthBuffer: false, stencil: true });
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    this.labels = labelCanvas.getContext('2d')!;
    const g = sc.geo;

    // ---- Ocean sphere (also the depth occluder for the far side) and atmosphere
    this.oceanMat = new THREE.ShaderMaterial({
      uniforms: { uColor: { value: new THREE.Color(theme.ocean) }, uEdge: { value: new THREE.Color(theme.oceanEdge) } },
      vertexShader: `varying vec3 vN; varying vec3 vV;
        void main(){ vec4 mv = modelViewMatrix*vec4(position,1.); vN = normalize(normalMatrix*normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix*mv; }`,
      fragmentShader: `uniform vec3 uColor; uniform vec3 uEdge; varying vec3 vN; varying vec3 vV;
        void main(){ float f = pow(1.-max(dot(vN,vV),0.),2.2); gl_FragColor = vec4(mix(uColor,uEdge,f),1.); }`,
    });
    const ocean = new THREE.Mesh(new THREE.SphereGeometry(0.9985, 160, 120), this.oceanMat);
    ocean.renderOrder = 0;
    this.scene.add(ocean);
    this.atmoMat = new THREE.ShaderMaterial({
      uniforms: { uColor: { value: new THREE.Color(theme.atmosphere) } },
      vertexShader: `varying vec3 vN; varying vec3 vV;
        void main(){ vec4 mv = modelViewMatrix*vec4(position,1.); vN = normalize(normalMatrix*normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix*mv; }`,
      fragmentShader: `uniform vec3 uColor; varying vec3 vN; varying vec3 vV;
        void main(){ float d = dot(vN, vV); float a = smoothstep(0.0, 0.55, -d) * smoothstep(-1.0, -0.62, d) ; gl_FragColor = vec4(uColor, a*0.55); }`,
      side: THREE.BackSide, transparent: true, depthWrite: false,
    });
    this.scene.add(new THREE.Mesh(new THREE.SphereGeometry(1.09, 96, 64), this.atmoMat));

    // ---- Satellite imagery
    this.tiles = new TileLayer(this.scene, IMAGERY, this.renderer.capabilities.getMaxAnisotropy());
    this.tiles.onLoad = () => { this.dirty = true; };
    this.tiles.onBlocked = () => { this.imageryBlocked = true; this.ev.onImageryBlocked?.(); };

    // ---- Country and control-area overlays: colour and opacity per map unit from a palette.
    const nV = g.meshPos.length / 2;
    const pos = new Float32Array(nV * 3);
    const unitAttr = new Float32Array(nV);
    const hatch = new Float32Array(nV);
    for (let i = 0; i < nV; i++) {
      const ui = g.meshUnit[i], u = sc.units[ui];
      const isControl = u.status === 'control';
      // Smaller units sit fractionally higher so enclaves stay on top; control areas above all.
      const r = R_FILL + R_FILL_STEP * (isControl ? 8 : Math.min(6, Math.floor(u.layer / 50)));
      const p = toXYZ(g.meshPos[2 * i], g.meshPos[2 * i + 1], r);
      pos[3 * i] = p.x; pos[3 * i + 1] = p.y; pos[3 * i + 2] = p.z;
      unitAttr[i] = ui;
      hatch[i] = isControl ? 1 : 0;
    }
    const land = new THREE.BufferGeometry();
    land.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    land.setAttribute('aUnit', new THREE.BufferAttribute(unitAttr, 1));
    land.setAttribute('aHatch', new THREE.BufferAttribute(hatch, 1));
    land.setIndex(new THREE.BufferAttribute(g.meshIdx, 1));
    const PW = 256, PH = Math.ceil(sc.units.length / PW);
    this.paletteData = new Uint8Array(PW * PH * 4);
    this.palette = new THREE.DataTexture(this.paletteData, PW, PH, THREE.RGBAFormat);
    this.palette.magFilter = this.palette.minFilter = THREE.NearestFilter;
    this.landMat = new THREE.ShaderMaterial({
      uniforms: { uPalette: { value: this.palette }, uPW: { value: PW }, uPH: { value: PH }, uStripe: { value: 10 } },
      vertexShader: `attribute float aUnit; attribute float aHatch; varying float vUnit; varying float vHatch;
        void main(){ vUnit = aUnit; vHatch = aHatch; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
      fragmentShader: `uniform sampler2D uPalette; uniform float uPW; uniform float uPH; uniform float uStripe; varying float vUnit; varying float vHatch;
        void main(){
          float u = floor(vUnit + 0.5);
          vec4 c = texture2D(uPalette, vec2((mod(u, uPW) + 0.5) / uPW, (floor(u / uPW) + 0.5) / uPH));
          float a = c.a;
          if (vHatch > 0.5) { a *= fract((gl_FragCoord.x + gl_FragCoord.y) / uStripe) < 0.38 ? 1.0 : 0.08; }
          if (a < 0.01) discard;
          gl_FragColor = vec4(c.rgb, a);
        }`,
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
    });
    const landMesh = new THREE.Mesh(land, this.landMat);
    landMesh.renderOrder = 2;
    landMesh.frustumCulled = false;
    this.scene.add(landMesh);

    // ---- Regions (provinces) for occupation during wars: transparent unless painted.
    const rg = sc.regionGeo;
    const rnV = rg.meshPos.length / 2;
    const rpos = new Float32Array(rnV * 3), runit = new Float32Array(rnV), rhatch = new Float32Array(rnV).fill(1);
    for (let i = 0; i < rnV; i++) {
      const p = toXYZ(rg.meshPos[2 * i], rg.meshPos[2 * i + 1], R_FILL + R_FILL_STEP * 9);
      rpos[3 * i] = p.x; rpos[3 * i + 1] = p.y; rpos[3 * i + 2] = p.z; runit[i] = rg.meshUnit[i];
    }
    const rgeo = new THREE.BufferGeometry();
    rgeo.setAttribute('position', new THREE.BufferAttribute(rpos, 3));
    rgeo.setAttribute('aUnit', new THREE.BufferAttribute(runit, 1));
    rgeo.setAttribute('aHatch', new THREE.BufferAttribute(rhatch, 1));
    rgeo.setIndex(new THREE.BufferAttribute(rg.meshIdx, 1));
    const RPW = 256, RPH = Math.ceil(sc.regions.length / RPW);
    this.regionData = new Uint8Array(RPW * RPH * 4);
    this.regionPalette = new THREE.DataTexture(this.regionData, RPW, RPH, THREE.RGBAFormat);
    this.regionPalette.magFilter = this.regionPalette.minFilter = THREE.NearestFilter;
    const rmat = this.landMat.clone();
    rmat.uniforms = { ...this.landMat.uniforms, uPalette: { value: this.regionPalette }, uPW: { value: RPW }, uPH: { value: RPH }, uStripe: this.landMat.uniforms.uStripe, uSolid: { value: 0 } };
    // Province map modes fill regions solid instead of hatched.
    rmat.fragmentShader = rmat.fragmentShader.replace('uniform float uStripe;', 'uniform float uStripe; uniform float uSolid;').replace('if (vHatch > 0.5)', 'if (vHatch > 0.5 && uSolid < 0.5)');
    this.regionMat = rmat;
    const rmesh = new THREE.Mesh(rgeo, rmat);
    rmesh.renderOrder = 2;
    rmesh.frustumCulled = false;
    this.scene.add(rmesh);
    // Annexed regions: solid fill in the new owner's colour. They mark the stencil buffer so the
    // old country's overlay is not drawn underneath (the land overlay skips marked pixels).
    this.annexData = new Uint8Array(RPW * RPH * 4);
    this.annexPalette = new THREE.DataTexture(this.annexData, RPW, RPH, THREE.RGBAFormat);
    this.annexPalette.magFilter = this.annexPalette.minFilter = THREE.NearestFilter;
    const amat = new THREE.ShaderMaterial({
      uniforms: { uPalette: { value: this.annexPalette }, uPW: { value: RPW }, uPH: { value: RPH } },
      vertexShader: `attribute float aUnit; varying float vUnit;
        void main(){ vUnit = aUnit; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
      fragmentShader: `uniform sampler2D uPalette; uniform float uPW; uniform float uPH; varying float vUnit;
        void main(){
          float u = floor(vUnit + 0.5);
          vec4 c = texture2D(uPalette, vec2((mod(u, uPW) + 0.5) / uPW, (floor(u / uPW) + 0.5) / uPH));
          if (c.a < 0.5 / 255.0) discard; // not annexed
          gl_FragColor = vec4(c.rgb, c.a);
        }`,
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
      stencilWrite: true, stencilRef: 1, stencilFunc: THREE.AlwaysStencilFunc, stencilZPass: THREE.ReplaceStencilOp,
    });
    const amesh = new THREE.Mesh(rgeo, amat);
    amesh.renderOrder = 1.5;
    amesh.frustumCulled = false;
    this.scene.add(amesh);
    Object.assign(this.landMat, { stencilWrite: true, stencilWriteMask: 0, stencilRef: 1, stencilFunc: THREE.NotEqualStencilFunc });
    const rnR = rg.ringTable.length / 4;
    for (let r = 0; r < rnR; r++) (this.regionRings[rg.ringTable[4 * r + 2]] ||= []).push(r);

    // ---- Borders (countries) and front lines (control areas)
    const nR = g.ringTable.length / 4;
    for (let r = 0; r < nR; r++) (this.ringsByUnit[g.ringTable[4 * r + 2]] ||= []).push(r);
    const lines = (color: string, opacity: number, order: number) => {
      const m = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color, transparent: true, opacity, depthWrite: false }));
      m.renderOrder = order;
      m.frustumCulled = false;
      this.scene.add(m);
      return m;
    };
    this.borders = lines(theme.border, 0.7, 3);
    this.fronts = lines(theme.front, 0.95, 4);
    this.buildBorders();

    // Pick order: control areas first, then smallest units, so enclaves win.
    this.pickOrder = sc.units.map((_, i) => i).sort((a, b) => sc.units[b].layer - sc.units[a].layer);
    // Label anchor: the label point of each country's largest unit (not control overlays).
    for (const u of sc.units) {
      if (u.status === 'control') continue;
      const cur = this.countryLabel.get(u.country);
      if (!cur || u.areaKm2 > cur.area) this.countryLabel.set(u.country, { lon: u.label[0], lat: u.label[1], area: u.areaKm2 });
    }
    for (const c of Object.values(sc.countries)) {
      const l = this.countryLabel.get(c.code);
      if (l) l.area = Math.max(l.area, c.areaKm2 || 0);
    }

    this.bindInput();
    this.resize();
    new ResizeObserver(() => this.resize()).observe(canvas.parentElement!);
    const loop = () => { this.frame(); requestAnimationFrame(loop); };
    requestAnimationFrame(loop);
  }

  setTheme(theme: GlobeTheme) {
    this.theme = theme;
    (this.oceanMat.uniforms.uColor.value as THREE.Color).set(theme.ocean);
    (this.oceanMat.uniforms.uEdge.value as THREE.Color).set(theme.oceanEdge);
    (this.atmoMat.uniforms.uColor.value as THREE.Color).set(theme.atmosphere);
    (this.borders.material as THREE.LineBasicMaterial).color.set(theme.border);
    (this.fronts.material as THREE.LineBasicMaterial).color.set(theme.front);
    if (this.selBorders) (this.selBorders.material as THREE.LineBasicMaterial).color.set(theme.selectBorder);
    this.dirty = true;
  }

  /** Set colour and opacity (0–1) of every map unit. */
  paint(style: (unitIndex: number) => [string, number]) {
    const tmp = new THREE.Color();
    this.sc.units.forEach((_, i) => {
      const [c, a] = style(i);
      tmp.set(c);
      this.paletteData[4 * i] = Math.round(tmp.r * 255);
      this.paletteData[4 * i + 1] = Math.round(tmp.g * 255);
      this.paletteData[4 * i + 2] = Math.round(tmp.b * 255);
      this.paletteData[4 * i + 3] = Math.round(Math.max(0, Math.min(1, a)) * 255);
    });
    this.palette.needsUpdate = true;
    this.dirty = true;
  }

  /** Colour and opacity (0–1) of every region; drawn hatched over the countries. */
  paintRegions(style: (i: number) => [string, number]) {
    const tmp = new THREE.Color();
    this.sc.regions.forEach((_, i) => {
      const [c, a] = style(i);
      tmp.set(c);
      this.regionData[4 * i] = Math.round(tmp.r * 255); this.regionData[4 * i + 1] = Math.round(tmp.g * 255);
      this.regionData[4 * i + 2] = Math.round(tmp.b * 255); this.regionData[4 * i + 3] = Math.round(Math.max(0, Math.min(1, a)) * 255);
    });
    this.regionPalette.needsUpdate = true;
    this.dirty = true;
  }

  /** Add or move a country label (states created during the game). */
  setLabel(code: string, lon: number, lat: number, area: number) {
    const cur = this.countryLabel.get(code);
    if (cur && cur.lon === lon && cur.lat === lat) return;
    this.countryLabel.set(code, { lon, lat, area });
    this.dirty = true;
  }

  /** Remove a country's label (a country absorbed by another during the game). */
  removeLabel(code: string) { if (this.countryLabel.delete(code)) this.dirty = true; }

  /** Fill provinces solid (province map modes) or hatched (occupation, claims). */
  setRegionSolid(solid: boolean) { this.regionMat.uniforms.uSolid.value = solid ? 1 : 0; this.dirty = true; }

  /** Draw province borders for these countries (those at war). */
  showRegionBorders(codes: string[]) {
    if (this.regionLines) { this.scene.remove(this.regionLines); this.regionLines.geometry.dispose(); this.regionLines = null; }
    if (!codes.length) { this.dirty = true; return; }
    const set = new Set(codes), g = this.sc.regionGeo, pts: number[] = [];
    this.sc.regions.forEach((r, ri) => {
      if (!set.has(r.country)) return;
      for (const k of this.regionRings[ri] || []) {
        const start = g.ringTable[4 * k], count = g.ringTable[4 * k + 1];
        for (let j = 0; j < count; j++) {
          const a = start + j, b = start + ((j + 1) % count);
          const p = toXYZ(g.ringCoords[2 * a], g.ringCoords[2 * a + 1], R_LINE * 0.9999995), q = toXYZ(g.ringCoords[2 * b], g.ringCoords[2 * b + 1], R_LINE * 0.9999995);
          pts.push(p.x, p.y, p.z, q.x, q.y, q.z);
        }
      }
    });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    this.regionLines = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: this.theme.border, transparent: true, opacity: 0.35, depthWrite: false }));
    this.regionLines.renderOrder = 3;
    this.regionLines.frustumCulled = false;
    this.scene.add(this.regionLines);
    this.dirty = true;
  }

  /** Who owns each annexed region (region index → country), and control areas no longer shown. */
  setTerritory(owner: Record<number, string>, hiddenControl: number[]) {
    this.owner = new Map(Object.entries(owner).map(([k, v]) => [Number(k), v]));
    this.redrawn = new Set();
    for (const [ri, c] of this.owner) { this.redrawn.add(c); this.redrawn.add(this.sc.regions[ri].country); }
    this.hiddenControl = new Set(hiddenControl);
    this.buildBorders();
    if (this.selected) this.select(this.selected);
    this.dirty = true;
  }
  /** Fill annexed regions in their new owner's style (colour and opacity per country). */
  paintTerritory(style: (code: string) => [string, number]) {
    const tmp = new THREE.Color();
    this.annexData.fill(0);
    for (const [ri, c] of this.owner) {
      const [col, a] = style(c);
      tmp.set(col);
      this.annexData[4 * ri] = Math.round(tmp.r * 255); this.annexData[4 * ri + 1] = Math.round(tmp.g * 255);
      this.annexData[4 * ri + 2] = Math.round(tmp.b * 255); this.annexData[4 * ri + 3] = Math.max(1, Math.round(Math.max(0, Math.min(1, a)) * 255));
    }
    this.annexPalette.needsUpdate = true;
    this.dirty = true;
  }
  regionOwner(ri: number) { return this.owner.get(ri) ?? this.sc.regions[ri].country; }

  /** Region edges keyed by their two end points; shared edges list both regions. */
  private regionEdges() {
    if (this.edges) return this.edges;
    const g = this.sc.regionGeo, m = new Map<string, { ri: number[]; a: number; b: number }>();
    const key = (i: number) => `${Math.round(g.ringCoords[2 * i] * 1e4)},${Math.round(g.ringCoords[2 * i + 1] * 1e4)}`;
    const nR = g.ringTable.length / 4;
    for (let r = 0; r < nR; r++) {
      const start = g.ringTable[4 * r], count = g.ringTable[4 * r + 1], ri = g.ringTable[4 * r + 2];
      for (let j = 0; j < count; j++) {
        const a = start + j, b = start + ((j + 1) % count);
        const ka = key(a), kb = key(b);
        if (ka === kb) continue;
        const k = ka < kb ? ka + '|' + kb : kb + '|' + ka;
        const e = m.get(k);
        if (e) { if (!e.ri.includes(ri)) e.ri.push(ri); } else m.set(k, { ri: [ri], a, b });
      }
    }
    return (this.edges = m);
  }
  /** Segments along region edges where `keep(ownerA, ownerB)` holds (ownerB null on coasts). */
  private regionSegments(keep: (a: string, b: string | null) => boolean, r = R_LINE) {
    const g = this.sc.regionGeo, pts: number[] = [];
    for (const e of this.regionEdges().values()) {
      const a = this.regionOwner(e.ri[0]), b = e.ri.length > 1 ? this.regionOwner(e.ri[1]) : null;
      if (!keep(a, b)) continue;
      const p = toXYZ(g.ringCoords[2 * e.a], g.ringCoords[2 * e.a + 1], r), q = toXYZ(g.ringCoords[2 * e.b], g.ringCoords[2 * e.b + 1], r);
      pts.push(p.x, p.y, p.z, q.x, q.y, q.z);
    }
    return pts;
  }
  private buildBorders() {
    const g = this.sc.geo, bpts: number[] = [], fpts: number[] = [];
    this.sc.units.forEach((u, unit) => {
      const control = u.status === 'control';
      if (control ? this.hiddenControl.has(unit) : this.redrawn.has(u.country)) return;
      const out = control ? fpts : bpts;
      for (const r of this.ringsByUnit[unit] || []) {
        const start = g.ringTable[4 * r], count = g.ringTable[4 * r + 1];
        for (let k = 0; k < count; k++) {
          const a = start + k, b = start + ((k + 1) % count);
          const p = toXYZ(g.ringCoords[2 * a], g.ringCoords[2 * a + 1], R_LINE), q = toXYZ(g.ringCoords[2 * b], g.ringCoords[2 * b + 1], R_LINE);
          out.push(p.x, p.y, p.z, q.x, q.y, q.z);
        }
      }
    });
    // Countries whose land changed: borders and coasts from province outlines. Borders with
    // unaffected countries are left to those countries' own admin-0 lines.
    if (this.redrawn.size) bpts.push(...this.regionSegments((a, b) => b === null ? this.redrawn.has(a) : a !== b && this.redrawn.has(a) && this.redrawn.has(b)));
    for (const [m, pts] of [[this.borders, bpts], [this.fronts, fpts]] as const) {
      m.geometry.dispose();
      m.geometry = new THREE.BufferGeometry();
      m.geometry.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    }
  }

  select(code: string | null) {
    this.selected = code;
    if (this.selBorders) { this.scene.remove(this.selBorders); this.selBorders.geometry.dispose(); this.selBorders = null; }
    if (code && this.redrawn.has(code)) {
      const pts = this.regionSegments((a, b) => (a === code) !== (b === code), R_LINE * 1.000001);
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
      this.selBorders = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: this.theme.selectBorder, transparent: true, depthWrite: false }));
      this.selBorders.renderOrder = 5;
      this.selBorders.frustumCulled = false;
      this.scene.add(this.selBorders);
    } else if (code) {
      const g = this.sc.geo, pts: number[] = [];
      this.sc.units.forEach((u, ui) => {
        if (u.country !== code || u.status === 'control') return;
        for (const r of this.ringsByUnit[ui] || []) {
          const start = g.ringTable[4 * r], count = g.ringTable[4 * r + 1];
          for (let k = 0; k < count; k++) {
            const a = start + k, b = start + ((k + 1) % count);
            const p = toXYZ(g.ringCoords[2 * a], g.ringCoords[2 * a + 1], R_LINE * 1.000002), q = toXYZ(g.ringCoords[2 * b], g.ringCoords[2 * b + 1], R_LINE * 1.000002);
            pts.push(p.x, p.y, p.z, q.x, q.y, q.z);
          }
        }
      });
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
      this.selBorders = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: this.theme.selectBorder, transparent: true, depthWrite: false }));
      this.selBorders.renderOrder = 5;
      this.selBorders.frustumCulled = false;
      this.scene.add(this.selBorders);
    }
    this.dirty = true;
  }

  flyTo(code: string, ms = 900) {
    const l = this.sc.countries[code]?.capitalLonLat || (this.countryLabel.get(code) ? [this.countryLabel.get(code)!.lon, this.countryLabel.get(code)!.lat] : null);
    if (!l) return;
    const area = this.countryLabel.get(code)?.area || 1e5;
    this.flyToPoint(l[0], l[1], Math.min(3.4, Math.max(1.12, 1.06 + Math.sqrt(area) / 1500)), ms);
  }

  flyToPoint(lon: number, lat: number, dist: number, ms = 900) {
    let toLon = lon;
    while (toLon - this.lon > 180) toLon -= 360;
    while (toLon - this.lon < -180) toLon += 360;
    this.anim = { from: [this.lon, this.lat, this.dist], to: [toLon, Math.max(-75, Math.min(75, lat)), dist], t0: performance.now(), ms };
    this.vLon = this.vLat = 0;
  }

  /** Screen space covered by panels; the globe centres itself in what is left. */
  setInsets(top: number, bottom: number) {
    if (Math.abs(top - this.insetTop) < 1 && Math.abs(bottom - this.insetBottom) < 1) return;
    this.insetTop = top; this.insetBottom = bottom;
    this.applyView();
  }

  zoom(f: number) { this.dist = this.clampDist(1 + (this.dist - 1) * f); this.dirty = true; }
  invalidate() { this.dirty = true; }

  // ---------------------------------------------------------------------------------------------
  private clampDist(d: number) { return Math.max(1.0013, Math.min(4.2, d)); }

  private resize() {
    const el = this.canvas.parentElement!;
    this.w = el.clientWidth; this.h = el.clientHeight;
    this.dpr = Math.min(window.devicePixelRatio || 1, 3);
    this.renderer.setPixelRatio(this.dpr);
    this.renderer.setSize(this.w, this.h, false);
    const lc = this.labels.canvas;
    lc.width = Math.round(this.w * this.dpr); lc.height = Math.round(this.h * this.dpr);
    this.landMat.uniforms.uStripe.value = 9 * this.dpr;
    this.applyView();
  }

  private applyView() {
    this.camera.aspect = this.w / this.h;
    // Fit the whole globe across narrow portrait screens: keep at least ~37° horizontally.
    const tanV = Math.max(Math.tan(16 * D2R), Math.tan(18.5 * D2R) * (this.h / this.w));
    this.camera.fov = (2 * Math.atan(tanV)) / D2R;
    // Shift the image so the globe centre sits in the middle of the uncovered area.
    const visibleMid = this.insetTop + (this.h - this.insetTop - this.insetBottom) / 2;
    const shift = Math.round(this.h / 2 - visibleMid);
    if (shift) this.camera.setViewOffset(this.w, this.h, 0, shift, this.w, this.h);
    else this.camera.clearViewOffset();
    this.camera.updateProjectionMatrix();
    this.dirty = true;
  }

  private frame() {
    const now = performance.now();
    if (this.anim) {
      const t = Math.min(1, (now - this.anim.t0) / this.anim.ms);
      const e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
      const [a, b, c] = this.anim.from, [x, y, z] = this.anim.to;
      // Pull back mid-flight for long hops.
      const hop = Math.min(1, Math.hypot(x - a, y - b) / 90) * 0.9 * Math.sin(Math.PI * e);
      this.lon = a + (x - a) * e; this.lat = b + (y - b) * e; this.dist = c + (z - c) * e + hop;
      if (t >= 1) this.anim = null;
      this.dirty = true;
    } else if (Math.abs(this.vLon) > 0.0001 || Math.abs(this.vLat) > 0.0001) {
      this.lon += this.vLon; this.lat = Math.max(-85, Math.min(85, this.lat + this.vLat));
      this.vLon *= 0.92; this.vLat *= 0.92;
      this.dirty = true;
    }
    if (!this.dirty) return;
    this.dirty = false;
    const cp = toXYZ(this.lon, this.lat, this.dist);
    this.camera.position.copy(cp);
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(0, 0, 0);
    // Keep depth precision where it is needed when close to the ground.
    const alt = this.dist - 1;
    this.camera.near = Math.max(alt * 0.25, 0.00008);
    this.camera.far = this.dist + 1.2;
    this.camera.updateProjectionMatrix();
    this.tiles.light.set(-0.5, 0.6, 1).normalize().applyQuaternion(this.camera.quaternion);
    if (this.tiles.update(this.camera, this.h * this.dpr)) { /* more tiles on the way; onLoad redraws */ }
    (this.borders.material as THREE.LineBasicMaterial).opacity = this.dist > 2.6 ? 0.5 : 0.75;
    this.renderer.setClearColor(this.theme.background);
    this.renderer.render(this.scene, this.camera);
    this.drawLabels();
  }

  private drawLabels() {
    const ctx = this.labels, dpr = this.dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, this.w, this.h);
    const camDir = this.camera.position.clone().normalize();
    const placed: [number, number, number, number][] = [];
    const alt = this.dist - 1;
    // Minimum country size to label at this zoom.
    const minArea = Math.pow(alt * 900, 2) * 0.9;
    const horizon = 1 / this.dist; // cos of the angle to the horizon
    const items = [...this.countryLabel.entries()]
      .filter(([code, l]) => l.area >= minArea || code === this.selected || code === this.player)
      .sort((a, b) => (b[0] === this.selected ? 1e12 : b[0] === this.player ? 1e11 : b[1].area) - (a[0] === this.selected ? 1e12 : a[0] === this.player ? 1e11 : a[1].area));
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const [code, l] of items) {
      const p = toXYZ(l.lon, l.lat, 1.0);
      const facing = p.clone().dot(camDir);
      if (facing < horizon + (1 - horizon) * 0.25) continue;
      const s = p.project(this.camera);
      if (s.z > 1) continue;
      const x = (s.x * 0.5 + 0.5) * this.w, y = (-s.y * 0.5 + 0.5) * this.h;
      if (x < -50 || x > this.w + 50 || y < -20 || y > this.h + 20) continue;
      const big = Math.sqrt(l.area) / (alt * 900);
      const size = Math.round(Math.max(10, Math.min(16, 9 + big * 1.6)));
      const name = this.sc.countries[code]?.name || code;
      const strong = code === this.selected || code === this.player;
      ctx.font = `${strong ? 700 : 600} ${size}px Inter, system-ui, sans-serif`;
      const tw = ctx.measureText(name).width;
      const box: [number, number, number, number] = [x - tw / 2 - 3, y - size / 2 - 2, x + tw / 2 + 3, y + size / 2 + 2];
      if (placed.some((b) => !(box[2] < b[0] || box[0] > b[2] || box[3] < b[1] || box[1] > b[3]))) continue;
      placed.push(box);
      ctx.globalAlpha = Math.min(1, (facing - horizon) * 6);
      ctx.lineWidth = 3;
      ctx.lineJoin = 'round';
      ctx.strokeStyle = this.theme.labelHalo;
      ctx.strokeText(name, x, y);
      ctx.fillStyle = this.theme.label;
      ctx.fillText(name, x, y);
    }
    ctx.globalAlpha = 1;
  }

  // ---- Picking ----------------------------------------------------------------------------------
  /** Inside region `ri`'s rings (even-odd over outer rings and holes)? */
  private inRegion(ri: number, lon: number, lat: number) {
    const g = this.sc.regionGeo, b = this.sc.regions[ri].bbox;
    if (lon < b[0] - 0.01 || lon > b[2] + 0.01 || lat < b[1] - 0.01 || lat > b[3] + 0.01) return false;
    let inside = false;
    for (const r of this.regionRings[ri] || []) {
      const start = g.ringTable[4 * r], count = g.ringTable[4 * r + 1];
      for (let i = 0, j = count - 1; i < count; j = i++) {
        const xi = g.ringCoords[2 * (start + i)], yi = g.ringCoords[2 * (start + i) + 1];
        const xj = g.ringCoords[2 * (start + j)], yj = g.ringCoords[2 * (start + j) + 1];
        if ((yi > lat) !== (yj > lat) && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
      }
    }
    return inside;
  }
  /** Province under a screen point. */
  private regionAtScreen(px: number, py: number): number | null {
    const ndc = new THREE.Vector2((px / this.w) * 2 - 1, -(py / this.h) * 2 + 1);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, this.camera);
    const hit = new THREE.Vector3();
    if (!ray.ray.intersectSphere(new THREE.Sphere(new THREE.Vector3(), 1), hit)) return null;
    const [lon, lat] = toLonLat(hit);
    // Smallest match first, so enclaves win over the province around them.
    let best: number | null = null;
    this.sc.regions.forEach((r, i) => { if (this.inRegion(i, lon, lat) && (best === null || r.areaKm2 < this.sc.regions[best].areaKm2)) best = i; });
    return best;
  }
  private pickCountry(px: number, py: number): { code: string | null; ui: number | null } {
    const ndc = new THREE.Vector2((px / this.w) * 2 - 1, -(py / this.h) * 2 + 1);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, this.camera);
    const hit = new THREE.Vector3();
    if (this.owner.size && ray.ray.intersectSphere(new THREE.Sphere(new THREE.Vector3(), 1), hit)) {
      const [lon, lat] = toLonLat(hit);
      for (const [ri, c] of this.owner) if (this.inRegion(ri, lon, lat)) return { code: c, ui: null };
    }
    const ui = this.pick(px, py);
    if (ui !== null && this.hiddenControl.has(ui)) {
      // A control area that a peace settlement replaced: the country underneath.
      return { code: this.sc.units[ui].country, ui: null };
    }
    return { code: ui === null ? null : this.sc.units[ui].country, ui };
  }
  private pick(px: number, py: number): number | null {
    const ndc = new THREE.Vector2((px / this.w) * 2 - 1, -(py / this.h) * 2 + 1);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, this.camera);
    const hit = new THREE.Vector3();
    if (!ray.ray.intersectSphere(new THREE.Sphere(new THREE.Vector3(), 1), hit)) return null;
    const [lon, lat] = toLonLat(hit);
    const g = this.sc.geo;
    for (const ui of this.pickOrder) {
      const b = this.sc.units[ui].bbox;
      if (lon < b[0] - 0.01 || lon > b[2] + 0.01 || lat < b[1] - 0.01 || lat > b[3] + 0.01) continue;
      let inside = false;
      for (const r of this.ringsByUnit[ui] || []) {
        const start = g.ringTable[4 * r], count = g.ringTable[4 * r + 1];
        let c = false;
        for (let i = 0, j = count - 1; i < count; j = i++) {
          const xi = g.ringCoords[2 * (start + i)], yi = g.ringCoords[2 * (start + i) + 1];
          const xj = g.ringCoords[2 * (start + j)], yj = g.ringCoords[2 * (start + j) + 1];
          if ((yi > lat) !== (yj > lat) && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) c = !c;
        }
        if (c) inside = !inside; // holes flip the result back
      }
      if (inside) return ui;
    }
    return null;
  }

  // ---- Input ------------------------------------------------------------------------------------
  private bindInput() {
    const el = this.canvas;
    const pts = new Map<number, { x: number; y: number }>();
    let moved = 0, downT = 0, pinch: { d: number; dist: number } | null = null, lastTap = 0;
    let lastMove = { x: 0, y: 0, t: 0 };
    const rel = (e: PointerEvent) => { const r = el.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    const degPerPx = () => ((this.dist - 1) / this.h) * 62;

    el.addEventListener('pointerdown', (e) => {
      el.setPointerCapture(e.pointerId);
      pts.set(e.pointerId, rel(e));
      this.anim = null; this.vLon = this.vLat = 0;
      if (pts.size === 1) { moved = 0; downT = performance.now(); lastMove = { ...rel(e), t: downT }; }
      if (pts.size === 2) {
        const [a, b] = [...pts.values()];
        pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, dist: this.dist };
        moved = 99;
      }
    });
    el.addEventListener('pointermove', (e) => {
      const prev = pts.get(e.pointerId);
      if (!prev) return;
      const p = rel(e);
      pts.set(e.pointerId, p);
      if (pts.size === 1 && !pinch) {
        const dx = p.x - prev.x, dy = p.y - prev.y;
        moved += Math.abs(dx) + Math.abs(dy);
        if (moved < 6) return;
        const k = degPerPx() / Math.max(0.35, Math.cos(this.lat * D2R) * 0.6 + 0.4);
        this.lon -= dx * k;
        this.lat = Math.max(-85, Math.min(85, this.lat + dy * degPerPx()));
        const now = performance.now(), dt = Math.max(8, now - lastMove.t);
        this.vLon = (-(p.x - lastMove.x) * k / dt) * 16;
        this.vLat = ((p.y - lastMove.y) * degPerPx() / dt) * 16;
        lastMove = { ...p, t: now };
        this.dirty = true;
      } else if (pts.size === 2 && pinch) {
        const [a, b] = [...pts.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y) || 1;
        this.dist = this.clampDist(1 + (pinch.dist - 1) * (pinch.d / d));
        this.dirty = true;
      }
    });
    const up = (e: PointerEvent) => {
      if (!pts.has(e.pointerId)) return;
      const p = pts.get(e.pointerId)!;
      if (e.type === 'pointerup' && pts.size === 1 && moved < 6 && performance.now() - downT < 500) {
        const now = performance.now();
        if (now - lastTap < 300) { this.zoom(0.5); lastTap = 0; }
        else {
          lastTap = now;
          if (this.regionPick) this.ev.onRegionPick?.(this.regionAtScreen(p.x, p.y));
          else { const { code, ui } = this.pickCountry(p.x, p.y); this.ev.onPick(code, ui); }
        }
      }
      if (performance.now() - lastMove.t > 80) { this.vLon = this.vLat = 0; }
      pts.delete(e.pointerId);
      if (pts.size < 2) pinch = null;
    };
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    el.addEventListener('wheel', (e) => { e.preventDefault(); this.zoom(e.deltaY > 0 ? 1.15 : 1 / 1.15); }, { passive: false });
  }
}
