import * as THREE from 'three';
import type { Scenario } from './data';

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
  selectBorder: string;
  atmosphere: string;
  label: string;
  labelHalo: string;
}

export interface GlobeEvents {
  onPick(countryCode: string | null): void;
}

/**
 * The 3D globe: country fills (coloured per map unit through a palette texture), border lines,
 * labels drawn on a 2D overlay, and touch/mouse controls. Rendering happens only when something
 * changes, to save battery.
 */
export class Globe {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(32, 1, 0.05, 50);
  private palette: THREE.DataTexture;
  private paletteData: Uint8Array;
  private landMat: THREE.ShaderMaterial;
  private oceanMat: THREE.ShaderMaterial;
  private atmoMat: THREE.ShaderMaterial;
  private borders: THREE.LineSegments;
  private selBorders: THREE.LineSegments | null = null;
  private labels: CanvasRenderingContext2D;
  private unitIndex = new Map<string, number>();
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
  labelFilter: (code: string) => boolean = () => true;

  constructor(private canvas: HTMLCanvasElement, labelCanvas: HTMLCanvasElement, private sc: Scenario, private theme: GlobeTheme, private ev: GlobeEvents) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    this.labels = labelCanvas.getContext('2d')!;
    sc.units.forEach((u, i) => this.unitIndex.set(u.id, i));

    // ---- Ocean and atmosphere
    this.oceanMat = new THREE.ShaderMaterial({
      uniforms: { uColor: { value: new THREE.Color(theme.ocean) }, uEdge: { value: new THREE.Color(theme.oceanEdge) } },
      vertexShader: `varying vec3 vN; varying vec3 vV;
        void main(){ vec4 mv = modelViewMatrix*vec4(position,1.); vN = normalize(normalMatrix*normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix*mv; }`,
      fragmentShader: `uniform vec3 uColor; uniform vec3 uEdge; varying vec3 vN; varying vec3 vV;
        void main(){ float f = pow(1.-max(dot(vN,vV),0.),2.2); gl_FragColor = vec4(mix(uColor,uEdge,f),1.); }`,
    });
    this.scene.add(new THREE.Mesh(new THREE.SphereGeometry(0.999, 128, 96), this.oceanMat));
    this.atmoMat = new THREE.ShaderMaterial({
      uniforms: { uColor: { value: new THREE.Color(theme.atmosphere) } },
      vertexShader: `varying vec3 vN; varying vec3 vV;
        void main(){ vec4 mv = modelViewMatrix*vec4(position,1.); vN = normalize(normalMatrix*normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix*mv; }`,
      fragmentShader: `uniform vec3 uColor; varying vec3 vN; varying vec3 vV;
        void main(){ float d = dot(vN, vV); float a = smoothstep(0.0, 0.55, -d) * smoothstep(-1.0, -0.62, d) ; gl_FragColor = vec4(uColor, a*0.55); }`,
      side: THREE.BackSide, transparent: true, depthWrite: false,
    });
    this.scene.add(new THREE.Mesh(new THREE.SphereGeometry(1.09, 96, 64), this.atmoMat));

    // ---- Land: one mesh for every map unit; colour comes from the palette texture.
    const g = sc.geo;
    const nV = g.meshPos.length / 2;
    const pos = new Float32Array(nV * 3);
    const unitAttr = new Float32Array(nV);
    for (let i = 0; i < nV; i++) {
      const u = g.meshUnit[i];
      // Smaller units sit fractionally higher so enclaves (Lesotho, San Marino…) stay on top.
      const r = 1.0003 + 0.00022 * Math.floor(sc.units[u].layer / 50);
      const p = toXYZ(g.meshPos[2 * i], g.meshPos[2 * i + 1], r);
      pos[3 * i] = p.x; pos[3 * i + 1] = p.y; pos[3 * i + 2] = p.z;
      unitAttr[i] = u;
    }
    const land = new THREE.BufferGeometry();
    land.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    land.setAttribute('aUnit', new THREE.BufferAttribute(unitAttr, 1));
    land.setIndex(new THREE.BufferAttribute(g.meshIdx, 1));
    const PW = 256, PH = Math.ceil(sc.units.length / PW);
    this.paletteData = new Uint8Array(PW * PH * 4);
    this.palette = new THREE.DataTexture(this.paletteData, PW, PH, THREE.RGBAFormat);
    this.palette.magFilter = this.palette.minFilter = THREE.NearestFilter;
    this.landMat = new THREE.ShaderMaterial({
      uniforms: { uPalette: { value: this.palette }, uPW: { value: PW }, uPH: { value: PH }, uLight: { value: new THREE.Vector3() } },
      vertexShader: `attribute float aUnit; varying float vUnit; varying vec3 vN;
        void main(){ vUnit = aUnit; vN = normalize(position); gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
      fragmentShader: `uniform sampler2D uPalette; uniform float uPW; uniform float uPH; uniform vec3 uLight; varying float vUnit; varying vec3 vN;
        void main(){
          float u = floor(vUnit + 0.5);
          vec2 uv = vec2((mod(u, uPW) + 0.5) / uPW, (floor(u / uPW) + 0.5) / uPH);
          vec4 c = texture2D(uPalette, uv);
          float l = 0.86 + 0.16 * max(dot(normalize(vN), uLight), 0.0);
          gl_FragColor = vec4(c.rgb * l, 1.0);
        }`,
      side: THREE.DoubleSide,
    });
    this.scene.add(new THREE.Mesh(land, this.landMat));

    // ---- Borders from the polygon rings
    const nR = g.ringTable.length / 4;
    let segs = 0;
    for (let r = 0; r < nR; r++) segs += g.ringTable[4 * r + 1];
    const bpos = new Float32Array(segs * 6);
    let o = 0;
    for (let r = 0; r < nR; r++) {
      const start = g.ringTable[4 * r], count = g.ringTable[4 * r + 1], unit = g.ringTable[4 * r + 2];
      (this.ringsByUnit[unit] ||= []).push(r);
      for (let k = 0; k < count; k++) {
        const a = start + k, b = start + ((k + 1) % count);
        const p = toXYZ(g.ringCoords[2 * a], g.ringCoords[2 * a + 1], 1.0016);
        const q = toXYZ(g.ringCoords[2 * b], g.ringCoords[2 * b + 1], 1.0016);
        bpos.set([p.x, p.y, p.z, q.x, q.y, q.z], o); o += 6;
      }
    }
    const bg = new THREE.BufferGeometry();
    bg.setAttribute('position', new THREE.BufferAttribute(bpos, 3));
    this.borders = new THREE.LineSegments(bg, new THREE.LineBasicMaterial({ color: theme.border, transparent: true, opacity: 0.75 }));
    this.scene.add(this.borders);

    // Pick order: smallest units first, so enclaves win over the country around them.
    this.pickOrder = sc.units.map((_, i) => i).sort((a, b) => sc.units[b].layer - sc.units[a].layer);
    // Label anchor: the label point of each country's largest unit.
    for (const u of sc.units) {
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
    if (this.selBorders) (this.selBorders.material as THREE.LineBasicMaterial).color.set(theme.selectBorder);
    this.renderer.setClearColor(theme.background);
    this.dirty = true;
  }

  /** Set the fill colour of every map unit from a per-country colour function. */
  colorCountries(colorOf: (code: string) => string) {
    const cache = new Map<string, THREE.Color>();
    const tmp = new THREE.Color();
    this.sc.units.forEach((u, i) => {
      let c = cache.get(u.country);
      if (!c) { c = new THREE.Color(colorOf(u.country)); cache.set(u.country, c); }
      tmp.copy(c);
      if (u.country === this.selected) tmp.lerp(new THREE.Color('#ffffff'), 0.32);
      this.paletteData[4 * i] = Math.round(tmp.r * 255);
      this.paletteData[4 * i + 1] = Math.round(tmp.g * 255);
      this.paletteData[4 * i + 2] = Math.round(tmp.b * 255);
      this.paletteData[4 * i + 3] = 255;
    });
    this.palette.needsUpdate = true;
    this.dirty = true;
  }

  select(code: string | null) {
    this.selected = code;
    if (this.selBorders) { this.scene.remove(this.selBorders); this.selBorders.geometry.dispose(); this.selBorders = null; }
    if (code) {
      const g = this.sc.geo, pts: number[] = [];
      this.sc.units.forEach((u, ui) => {
        if (u.country !== code) return;
        for (const r of this.ringsByUnit[ui] || []) {
          const start = g.ringTable[4 * r], count = g.ringTable[4 * r + 1];
          for (let k = 0; k < count; k++) {
            const a = start + k, b = start + ((k + 1) % count);
            const p = toXYZ(g.ringCoords[2 * a], g.ringCoords[2 * a + 1], 1.0022), q = toXYZ(g.ringCoords[2 * b], g.ringCoords[2 * b + 1], 1.0022);
            pts.push(p.x, p.y, p.z, q.x, q.y, q.z);
          }
        }
      });
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
      this.selBorders = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: this.theme.selectBorder }));
      this.scene.add(this.selBorders);
    }
    this.dirty = true;
  }

  flyTo(code: string, ms = 900) {
    const l = this.sc.countries[code]?.capitalLonLat || (this.countryLabel.get(code) ? [this.countryLabel.get(code)!.lon, this.countryLabel.get(code)!.lat] : null);
    if (!l) return;
    const area = this.countryLabel.get(code)?.area || 1e5;
    const dist = Math.min(3.4, Math.max(1.5, 1.3 + Math.sqrt(area) / 1500));
    let toLon = l[0];
    while (toLon - this.lon > 180) toLon -= 360;
    while (toLon - this.lon < -180) toLon += 360;
    this.anim = { from: [this.lon, this.lat, this.dist], to: [toLon, Math.max(-70, Math.min(70, l[1])), dist], t0: performance.now(), ms };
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
  private clampDist(d: number) { return Math.max(1.12, Math.min(4.2, d)); }

  private resize() {
    const el = this.canvas.parentElement!;
    this.w = el.clientWidth; this.h = el.clientHeight;
    this.dpr = Math.min(window.devicePixelRatio || 1, 3);
    this.renderer.setPixelRatio(this.dpr);
    this.renderer.setSize(this.w, this.h, false);
    const lc = this.labels.canvas;
    lc.width = Math.round(this.w * this.dpr); lc.height = Math.round(this.h * this.dpr);
    this.applyView();
    this.dirty = true;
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
    } else if (Math.abs(this.vLon) > 0.001 || Math.abs(this.vLat) > 0.001) {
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
    // Soft light from the upper left of the view.
    const light = new THREE.Vector3(-0.5, 0.6, 1).normalize().applyQuaternion(this.camera.quaternion);
    (this.landMat.uniforms.uLight.value as THREE.Vector3).copy(light);
    (this.borders.material as THREE.LineBasicMaterial).opacity = this.dist > 2.6 ? 0.55 : 0.8;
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
    // Minimum country size to label at this zoom.
    const minArea = Math.pow((this.dist - 1) * 900, 2) * 0.9;
    const items = [...this.countryLabel.entries()]
      .filter(([code, l]) => (l.area >= minArea || code === this.selected || code === this.player) && this.labelFilter(code))
      .sort((a, b) => (b[0] === this.selected ? 1e12 : b[0] === this.player ? 1e11 : b[1].area) - (a[0] === this.selected ? 1e12 : a[0] === this.player ? 1e11 : a[1].area));
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const [code, l] of items) {
      const p = toXYZ(l.lon, l.lat, 1.003);
      const facing = p.clone().normalize().dot(camDir);
      if (facing < 0.35) continue;
      const s = p.project(this.camera);
      const x = (s.x * 0.5 + 0.5) * this.w, y = (-s.y * 0.5 + 0.5) * this.h;
      if (x < -50 || x > this.w + 50 || y < -20 || y > this.h + 20) continue;
      const big = Math.sqrt(l.area) / ((this.dist - 1) * 900);
      const size = Math.round(Math.max(10, Math.min(15, 9 + big * 1.6)));
      const name = this.sc.countries[code]?.name || code;
      const strong = code === this.selected || code === this.player;
      ctx.font = `${strong ? 700 : 600} ${size}px Inter, system-ui, sans-serif`;
      const tw = ctx.measureText(name).width;
      const box: [number, number, number, number] = [x - tw / 2 - 3, y - size / 2 - 2, x + tw / 2 + 3, y + size / 2 + 2];
      if (placed.some((b) => !(box[2] < b[0] || box[0] > b[2] || box[3] < b[1] || box[1] > b[3]))) continue;
      placed.push(box);
      ctx.globalAlpha = Math.min(1, (facing - 0.35) * 4);
      ctx.lineWidth = 3;
      ctx.strokeStyle = this.theme.labelHalo;
      ctx.strokeText(name, x, y);
      ctx.fillStyle = this.theme.label;
      ctx.fillText(name, x, y);
    }
    ctx.globalAlpha = 1;
  }

  // ---- Picking ----------------------------------------------------------------------------------
  private pick(px: number, py: number): string | null {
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
      if (inside) return this.sc.units[ui].country;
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
        if (now - lastTap < 300) { this.zoom(0.6); lastTap = 0; }
        else { lastTap = now; this.ev.onPick(this.pick(p.x, p.y)); }
      }
      if (performance.now() - lastMove.t > 80) { this.vLon = this.vLat = 0; }
      pts.delete(e.pointerId);
      if (pts.size < 2) pinch = null;
    };
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    el.addEventListener('wheel', (e) => { e.preventDefault(); this.zoom(e.deltaY > 0 ? 1.12 : 1 / 1.12); }, { passive: false });
  }
}
