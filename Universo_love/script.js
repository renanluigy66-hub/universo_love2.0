/* ══════════════════════════════════════════════════════
   UNIVERSO DE AMOR — script.js  v4
   Fases: Intro → Túnel → Galáxia → Coração → Estrelas
   ══════════════════════════════════════════════════════ */

'use strict';

// ── SHADERS ──────────────────────────────────────────────────────────────────

const VERT = /* glsl */`
  attribute float aSize;
  attribute vec3  aColor;
  varying   vec3  vColor;
  varying   float vOpa;
  uniform   float uBaseSize;
  uniform   float uPixelRatio;
  uniform   float uOpacity;
  void main() {
    vColor = aColor;
    vOpa   = uOpacity;
    vec4  mv  = modelViewMatrix * vec4(position, 1.0);
    float dep = clamp(-mv.z, 0.1, 800.0);
    gl_PointSize = clamp(aSize * uBaseSize * uPixelRatio / dep, 0.5, 50.0);
    gl_Position  = projectionMatrix * mv;
  }
`;

const FRAG = /* glsl */`
  varying vec3  vColor;
  varying float vOpa;
  void main() {
    vec2  uv   = gl_PointCoord - 0.5;
    float d    = length(uv);
    if (d > 0.5) discard;
    float core  = 1.0 - smoothstep(0.00, 0.22, d);
    float mid   = 1.0 - smoothstep(0.00, 0.40, d);
    float outer = 1.0 - smoothstep(0.00, 0.50, d);
    float a = (core*0.88 + mid*0.55 + outer*0.22) * vOpa;
    gl_FragColor = vec4(vColor * (core*1.4 + 0.6), a);
  }
`;

const COMMON_VERT = /* glsl */`
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }
`;

const CHROM_FRAG = /* glsl */`
  uniform sampler2D tDiffuse;
  uniform float uStrength;
  varying vec2 vUv;
  void main() {
    vec2 d = (vUv - 0.5) * uStrength;
    float r = texture2D(tDiffuse, vUv + d).r;
    float g = texture2D(tDiffuse, vUv).g;
    float b = texture2D(tDiffuse, vUv - d).b;
    gl_FragColor = vec4(r, g, b, 1.0);
  }
`;

const GRAIN_FRAG = /* glsl */`
  uniform sampler2D tDiffuse;
  uniform float uTime;
  uniform float uGrain;
  uniform float uVignette;
  varying vec2 vUv;
  float rand(vec2 co) { return fract(sin(dot(co, vec2(12.9898,78.233))) * 43758.5453); }
  void main() {
    vec4 col = texture2D(tDiffuse, vUv);
    col.rgb += (rand(vUv + uTime * 0.01) - 0.5) * uGrain;
    float dist = length(vUv - 0.5);
    col.rgb *= 1.0 - uVignette * dist * dist;
    gl_FragColor = col;
  }
`;

// ── CONFIG DEFAULTS ───────────────────────────────────────────────────────────

let C = {
  meetDate: '2026-06-23',
  ui: {
    introTitle:    'I LOVE YOU',
    introSubtitle: 'Clique para iniciar',
    startLabel:    'INICIAR',
    tapHint:       'Toque nas estrelas ✨',
  },
  destiny: 'Você é incrível. ❤️',
  stars: [
    { id:'s1', label:'Nebulosa de Beijos', emoji:'❤️', image:null, title:'Título', text:'Texto.', color:'#ff6eb4', phase:0.00, speed:0.18, rf:0.92 },
    { id:'s2', label:'Galáxias de Ti',    emoji:'✨', image:null, title:'Título', text:'Texto.', color:'#4cc9f0', phase:1.10, speed:0.14, rf:1.10 },
    { id:'s3', label:'Cada Latido',       emoji:'🌙', image:null, title:'Título', text:'Texto.', color:'#c77dff', phase:2.20, speed:0.22, rf:0.95 },
    { id:'s4', label:'Cruzamos el Tiempo',emoji:'💖', image:null, title:'Título', text:'Texto.', color:'#ffd60a', phase:3.30, speed:0.12, rf:1.20 },
    { id:'s5', label:'Nuestra Estrella',  emoji:'🌹', image:null, title:'Título', text:'Texto.', color:'#ff4d8f', phase:4.20, speed:0.16, rf:1.02 },
    { id:'s6', label:'Supernova Nuestra', emoji:'📖', image:null, title:'Título', text:'Texto.', color:'#80ffdb', phase:5.30, speed:0.13, rf:1.18 },
    { id:'destiny', label:'Destino', emoji:'⭐', image:null, title:'', text:'', color:'#ffe566', phase:1.57, speed:0.09, rf:1.36, isDestiny:true },
  ],
  visual: {
    bloomStrength:    4.5,
    bloomRadius:      0.85,
    bloomThreshold:   0.0,
    chromaticAb:      0.003,
    filmGrain:        0.020,
    vignette:         1.35,
    exposure:         1.80,
    particleBaseSize: 80,
  },
};

// ── STATE ─────────────────────────────────────────────────────────────────────

let renderer, scene, camera, composer, bloomPass, grainPass;
let phase = 'idle';
let parallaxOn = false;
const mouse = { x: 0, y: 0 };
let clock;

// Tunnel
let tunnelLines = null;
let tState      = [];
const T_COUNT   = 550;

// Galaxy / heart
let bgStarPts, galaxyPts, nebulaPts, accPts;
let bholeMesh, bglowMesh;
let heartPts, jetPts;

// Orbit
let orbitDivs = [];

// ── BOOT ─────────────────────────────────────────────────────────────────────

async function loadConfig() {
  try {
    const r = await fetch('config.json');
    if (!r.ok) return;
    const j = await r.json();
    if (j.meetDate)  C.meetDate  = j.meetDate;
    if (j.destiny)   C.destiny   = j.destiny;
    if (j.ui)        Object.assign(C.ui, j.ui);
    if (j.visual)    Object.assign(C.visual, j.visual);
    if (j.stars && j.stars.length) {
      C.stars = j.stars.map(s => ({
        ...s,
        rf:    s.rf    || s.radiusFactor || 1.0,
        phase: s.phase || 0,
        speed: s.speed || 0.15,
      }));
    }
  } catch(e) { /* use defaults */ }
}

window.addEventListener('load', async () => {
  await loadConfig();
  initUI();
  document.getElementById('loader').classList.add('hidden');
  document.getElementById('screen1').classList.add('active');
  initMusicBtn();
});

function initUI() {
  setText('introTitle',    C.ui.introTitle);
  setText('introSubtitle', C.ui.introSubtitle);
  setText('startBtn',      C.ui.startLabel);
  setText('tapHint',       C.ui.tapHint);
  setText('destinyText',   C.destiny);

  // Days counter (sem "juntos")
  const meet = new Date(C.meetDate);
  const days = Math.floor((Date.now() - meet.getTime()) / 86400000);
  if (!isNaN(days) && days >= 0) {
    document.getElementById('daysCounter').textContent = `${days} dias ❤️`;
  }

  document.getElementById('startBtn').addEventListener('click', startExperience);
  document.getElementById('cardClose').addEventListener('click', closeStarCard);
  document.getElementById('destinyClose').addEventListener('click', closeDestiny);
}

function setText(id, txt) {
  const el = document.getElementById(id);
  if (el && txt != null) el.textContent = txt;
}

// ── EXPERIENCE START ──────────────────────────────────────────────────────────

function startExperience() {
  const s1 = document.getElementById('screen1');
  const s2 = document.getElementById('screen2');

  gsap.to(s1, { opacity: 0, duration: 0.8, onComplete: () => {
    s1.classList.remove('active');
    s1.style.display = 'none';
  }});

  initThree();
  s2.classList.add('active');
  gsap.fromTo(s2, { opacity: 0 }, { opacity: 1, duration: 1.0, delay: 0.4 });

  setTimeout(startTunnelPhase, 700);
}

// ── THREE.JS INIT ─────────────────────────────────────────────────────────────

function initThree() {
  const canvas = document.getElementById('threeCanvas');
  const W = innerWidth, H = innerHeight;

  renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setSize(W, H);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = C.visual.exposure;
  renderer.outputEncoding = THREE.sRGBEncoding;

  scene = new THREE.Scene();
  scene.background = new THREE.Color(0x000000);

  // Camera starts inside tunnel looking toward origin (‑Z direction)
  camera = new THREE.PerspectiveCamera(62, W / H, 0.05, 2000);
  camera.position.set(0, 0, 8);
  camera.lookAt(0, 0, 0);

  clock = new THREE.Clock();

  // Post-processing
  const renderPass = new THREE.RenderPass(scene, camera);

  bloomPass = new THREE.UnrealBloomPass(
    new THREE.Vector2(W, H),
    1.5,    // start: moderate bloom for tunnel
    C.visual.bloomRadius,
    0.25    // moderate threshold for tunnel
  );

  const chromPass = new THREE.ShaderPass({
    uniforms: { tDiffuse:{ value:null }, uStrength:{ value:C.visual.chromaticAb } },
    vertexShader: COMMON_VERT, fragmentShader: CHROM_FRAG,
  });

  grainPass = new THREE.ShaderPass({
    uniforms: {
      tDiffuse:  { value:null },
      uTime:     { value:0 },
      uGrain:    { value:C.visual.filmGrain },
      uVignette: { value:C.visual.vignette },
    },
    vertexShader: COMMON_VERT, fragmentShader: GRAIN_FRAG,
  });

  const fxaaPass = new THREE.ShaderPass(THREE.FXAAShader);
  fxaaPass.uniforms['resolution'].value.set(1/W, 1/H);

  composer = new THREE.EffectComposer(renderer);
  composer.addPass(renderPass);
  composer.addPass(bloomPass);
  composer.addPass(chromPass);
  composer.addPass(grainPass);
  composer.addPass(fxaaPass);

  window.addEventListener('resize', onResize);
  window.addEventListener('mousemove', e => {
    mouse.x = (e.clientX/innerWidth  - 0.5) * 2;
    mouse.y = (e.clientY/innerHeight - 0.5) * 2;
  });
  window.addEventListener('touchmove', e => {
    if (!e.touches[0]) return;
    mouse.x = (e.touches[0].clientX/innerWidth  - 0.5) * 2;
    mouse.y = (e.touches[0].clientY/innerHeight - 0.5) * 2;
  }, { passive:true });

  animate();
}

function onResize() {
  const W = innerWidth, H = innerHeight;
  camera.aspect = W/H;
  camera.updateProjectionMatrix();
  renderer.setSize(W, H);
  composer.setSize(W, H);
}

// ── ANIMATE LOOP ──────────────────────────────────────────────────────────────

function animate() {
  requestAnimationFrame(animate);
  const t = clock.getElapsedTime();

  grainPass.uniforms.uTime.value = t;

  // ─ Tunnel streak update ─
  if (tunnelLines && phase === 'tunnel') {
    const arr = tunnelLines.geometry.attributes.position.array;
    for (let i = 0; i < T_COUNT; i++) {
      const s = tState[i];
      s.z0 += s.speed;
      s.z1 += s.speed;
      if (s.z0 > 9.5) {          // leading end passed camera
        const len = s.z0 - s.z1;
        const ang = Math.random() * Math.PI * 2;
        const r   = 0.2 + Math.random() * 5.5;
        s.x  = Math.cos(ang) * r;
        s.y  = Math.sin(ang) * r;
        s.z0 = -38 + Math.random() * 8;
        s.z1 = s.z0 - len;
      }
      const b = i * 6;
      arr[b+0]=s.x; arr[b+1]=s.y; arr[b+2]=s.z1;
      arr[b+3]=s.x; arr[b+4]=s.y; arr[b+5]=s.z0;
    }
    tunnelLines.geometry.attributes.position.needsUpdate = true;
  }

  // ─ Galaxy rotation ─
  if (galaxyPts) galaxyPts.rotation.y += 0.00038;
  if (nebulaPts) nebulaPts.rotation.y += 0.00028;
  if (accPts)    accPts.rotation.y    += 0.00190;
  if (bgStarPts) bgStarPts.rotation.y += 0.000045;

  // ─ Black hole pulse ─
  if (bglowMesh) {
    const s = 1 + 0.065 * Math.sin(t * 1.9);
    bglowMesh.scale.set(s, s, s);
  }

  // ─ Jet: particles rise continuously ─
  if (jetPts && jetPts.geometry) {
    const pos = jetPts.geometry.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const ny = pos.getY(i) + 0.05 + Math.random() * 0.03;
      pos.setY(i, ny > 9.0 ? 0 : ny);
    }
    pos.needsUpdate = true;
  }

  // ─ Heart pulse ─
  if (heartPts) {
    const s = 1 + 0.014 * Math.sin(t * 2.1);
    heartPts.scale.set(s, s, s);
  }

  // ─ Parallax ─
  if (parallaxOn) {
    camera.position.x += (mouse.x * 0.40 - camera.position.x) * 0.010;
    camera.position.y += (7.0 + mouse.y * 0.22 - camera.position.y) * 0.010;
  }

  if (orbitDivs.length) updateOrbitPositions(t);

  camera.lookAt(0, 0, 0);
  composer.render();
}

// ── PHASE 1: TUNNEL ───────────────────────────────────────────────────────────
// Camera at (0,0,8) looking at origin = looking in ‑Z direction (default).
// Streaks fly from z=‑40 toward camera, appearing to warp past it.

function startTunnelPhase() {
  phase = 'tunnel';
  camera.position.set(0, 0, 8);

  tunnelLines = buildTunnel();
  scene.add(tunnelLines);

  // Pre-build galaxy (hidden) so it's ready when tunnel ends
  buildBgStars();
  buildGalaxy();
  buildNebula();
  buildAccretionDisk();
  buildBholeRing();
  buildBholeGlow();

  // Galaxy invisible during tunnel
  [galaxyPts, nebulaPts, accPts].forEach(p => { if(p) p.material.uniforms.uOpacity.value = 0; });
  if (bholeMesh) bholeMesh.visible = false;
  if (bglowMesh) bglowMesh.visible = false;

  // Fade tunnel in
  tunnelLines.material.opacity = 0;
  gsap.to(tunnelLines.material, { opacity: 1, duration: 1.0 });

  // After 4.2s → fade out tunnel, reveal galaxy
  setTimeout(endTunnel, 4200);
}

function buildTunnel() {
  tState = [];
  const pos = new Float32Array(T_COUNT * 6);
  const col = new Float32Array(T_COUNT * 6);

  const palette = [
    [1.0, 0.0, 1.0],  // magenta
    [0.7, 0.0, 1.0],  // purple
    [0.4, 0.0, 1.0],  // deep violet
    [0.0, 0.6, 1.0],  // cyan
    [1.0, 0.3, 0.8],  // hot pink
    [0.9, 0.9, 1.0],  // white-blue
    [1.0, 0.0, 0.5],  // pink-red
  ];

  for (let i = 0; i < T_COUNT; i++) {
    const ang   = Math.random() * Math.PI * 2;
    const r     = 0.2 + Math.random() * 5.8;
    const x     = Math.cos(ang) * r;
    const y     = Math.sin(ang) * r;
    const z0    = -40 + Math.random() * 48; // leading end (closer to cam)
    const len   = 0.8 + Math.random() * 4.5;
    const speed = 0.32 + Math.random() * 0.50;
    const c     = palette[Math.floor(Math.random() * palette.length)];

    tState.push({ x, y, z0, z1: z0 - len, speed });

    const b = i * 6;
    // trailing (far): projects near center on screen
    pos[b+0]=x; pos[b+1]=y; pos[b+2]=z0-len;
    // leading (near): projects far from center
    pos[b+3]=x; pos[b+4]=y; pos[b+5]=z0;
    col[b+0]=c[0]; col[b+1]=c[1]; col[b+2]=c[2];
    col[b+3]=c[0]; col[b+4]=c[1]; col[b+5]=c[2];
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color',    new THREE.Float32BufferAttribute(col, 3));

  return new THREE.LineSegments(geo, new THREE.LineBasicMaterial({
    vertexColors: true,
    transparent:  true,
    opacity:      1.0,
    blending:     THREE.AdditiveBlending,
    depthWrite:   false,
  }));
}

// ── PHASE 2: END TUNNEL → GALAXY REVEAL ──────────────────────────────────────

function endTunnel() {
  phase = 'galaxy-reveal';

  // Fade tunnel out
  gsap.to(tunnelLines.material, {
    opacity: 0, duration: 1.2,
    onComplete: () => { scene.remove(tunnelLines); tunnelLines.geometry.dispose(); tunnelLines.material.dispose(); tunnelLines = null; }
  });

  // Move camera from (0,0,8) to galaxy 3/4 position (0,7,16)
  gsap.to(camera.position, { x:0, y:7, z:16, duration:2.8, ease:'power2.inOut' });

  // Ramp up bloom for galaxy drama
  gsap.to(bloomPass, { strength: C.visual.bloomStrength, duration:3.0 });
  gsap.to(bloomPass, { threshold: C.visual.bloomThreshold, duration:2.5 });

  // Fade in galaxy pieces with stagger
  setTimeout(() => {
    if (bholeMesh) bholeMesh.visible = true;
    if (bglowMesh) bglowMesh.visible = true;

    const gObj = { v:0 };
    gsap.to(gObj, { v:1, duration:3.5, ease:'power1.in',
      onUpdate: () => {
        if (galaxyPts) galaxyPts.material.uniforms.uOpacity.value = gObj.v;
        if (nebulaPts) nebulaPts.material.uniforms.uOpacity.value = gObj.v * 0.65;
        if (accPts)    accPts.material.uniforms.uOpacity.value    = gObj.v;
      }
    });
  }, 600);

  // After galaxy has settled → build jet + heart
  setTimeout(startHeartPhase, 4200);
}

// ── PHASE 3: JET → HEART ─────────────────────────────────────────────────────

function startHeartPhase() {
  phase = 'heart';

  jetPts = buildJet();
  scene.add(jetPts);

  setTimeout(() => {
    heartPts = buildHeartPoints();
    scene.add(heartPts);

    const hObj = { v:0 };
    gsap.to(hObj, { v:1, duration:3.0, ease:'power2.out',
      onUpdate: () => { heartPts.material.uniforms.uOpacity.value = hObj.v; }
    });

    // Dim jet slightly once heart forms
    const jObj = { v:0.85 };
    gsap.to(jObj, { v:0.35, duration:3.5, delay:2,
      onUpdate: () => { if(jetPts) jetPts.material.uniforms.uOpacity.value = jObj.v; }
    });

    // Refine camera angle to show heart above galaxy
    gsap.to(camera.position, { y:6.2, z:18, duration:4.5, ease:'power1.inOut', delay:1.2 });

    setTimeout(startStarsPhase, 6000);
  }, 1400);
}

function buildJet() {
  const COUNT = 650;
  const pos=[], col=[], siz=[];
  for (let i = 0; i < COUNT; i++) {
    const t = Math.random();
    const h = t * 8.5;
    const sp = 0.16 * (1 - t * 0.75);
    pos.push((Math.random()-0.5)*sp, h, (Math.random()-0.5)*sp);
    // Wine red jet → lighter red at top
    col.push(0.75 + t*0.20, 0.03 + t*0.08, 0.10 + t*0.12);
    siz.push(0.45 + Math.random() * 1.1);
  }
  return buildPoints(pos, col, siz, 0.85);
}

function buildHeartPoints() {
  const COUNT = 13000;
  const SCALE = 0.22; // smaller than before
  const pos=[], col=[], siz=[];

  for (let i = 0; i < COUNT; i++) {
    const theta = Math.random() * Math.PI * 2;
    const x0 = 16 * Math.pow(Math.sin(theta), 3);
    const y0 = 13*Math.cos(theta) - 5*Math.cos(2*theta) - 2*Math.cos(3*theta) - Math.cos(4*theta);
    pos.push(
      x0 * SCALE + (Math.random()-0.5)*0.65,
      y0 * SCALE + (Math.random()-0.5)*0.65 + 1.8,
      (Math.random()-0.5)*0.65
    );

    // Vinho: vermelho escuro no centro → vermelho mais vivo nas bordas
    const t = Math.random();
    col.push(
      0.58 + t * 0.32,   // R: 0.58–0.90
      0.02 + t * 0.08,   // G: 0.02–0.10
      0.06 + t * 0.14    // B: 0.06–0.20
    );
    siz.push(0.45 + Math.random() * 0.85);
  }

  return buildPoints(pos, col, siz, 0);
}

// ── PHASE 4: STARS / ORBIT ────────────────────────────────────────────────────

function startStarsPhase() {
  phase = 'stars';

  createOrbitDivs();

  const tapEl = document.getElementById('tapHint');
  tapEl.classList.remove('hidden');
  gsap.fromTo(tapEl, { opacity:0 }, { opacity:1, duration:1.5 });

  const infEl = document.getElementById('infinityText');
  infEl.classList.remove('hidden');
  gsap.fromTo(infEl, { opacity:0 }, { opacity:1, duration:2.5, delay:1.0 });

  setTimeout(() => { parallaxOn = true; }, 600);
}

// ── GALAXY BUILDERS ───────────────────────────────────────────────────────────

function buildGalaxy() {
  const COUNT = 42000;
  const ARMS  = 3;
  const pos=[], col=[], siz=[];

  for (let i = 0; i < COUNT; i++) {
    const arm   = Math.floor(Math.random() * ARMS);
    // Concentrated toward center (power 1.6)
    const r     = Math.pow(Math.random(), 1.6) * 10.5;
    const sweep = r * 0.72;
    const scatter = 0.4 + r * 0.02;
    const angle = (arm / ARMS) * Math.PI * 2 + sweep + (Math.random()-0.5) * scatter;

    const x = Math.cos(angle) * r + (Math.random()-0.5) * 0.45;
    // Disc gets thinner toward edges (exponential fall-off)
    const y = (Math.random()-0.5) * 0.28 * Math.exp(-r * 0.28);
    const z = Math.sin(angle) * r + (Math.random()-0.5) * 0.45;
    pos.push(x, y, z);

    const d = r / 10.5; // 0=center 1=edge
    if (d < 0.12) {
      // Core: bright white-gold
      col.push(1.00, 0.96, 0.78);
    } else if (d < 0.35) {
      // Inner arms: warm gold → orange
      const t = (d - 0.12) / 0.23;
      col.push(1.0, 0.88 - t*0.20, 0.30 - t*0.22);
    } else if (d < 0.65) {
      // Mid: orange-pink → pink-purple
      const t = (d - 0.35) / 0.30;
      col.push(0.90 - t*0.35, 0.32 - t*0.20, 0.50 + t*0.35);
    } else {
      // Outer arms: blue-purple
      const t = (d - 0.65) / 0.35;
      col.push(0.25 + t*0.10, 0.12 - t*0.08, 0.82 + t*0.18);
    }

    // Size: larger at core, smaller at edges
    siz.push(0.35 + Math.random() * 0.80 + (1 - d) * 0.55);
  }

  galaxyPts = buildPoints(pos, col, siz, 1.0);
  scene.add(galaxyPts);
}

function buildNebula() {
  const COUNT = 5500;
  const pos=[], col=[], siz=[];
  for (let i = 0; i < COUNT; i++) {
    const a = Math.random() * Math.PI * 2;
    const r = Math.pow(Math.random(), 0.45) * 8.0;
    pos.push(
      Math.cos(a)*r + (Math.random()-0.5)*2.2,
      (Math.random()-0.5) * 0.95,
      Math.sin(a)*r + (Math.random()-0.5)*2.2
    );
    const t = Math.random();
    col.push(0.55 + t*0.35, 0.02, 0.38 + t*0.55);
    siz.push(1.6 + Math.random() * 3.2);
  }
  nebulaPts = buildPoints(pos, col, siz, 0.55);
  scene.add(nebulaPts);
}

function buildBgStars() {
  const COUNT = 5000;
  const pos=[], col=[], siz=[];
  for (let i = 0; i < COUNT; i++) {
    const theta = Math.random() * Math.PI * 2;
    const phi   = Math.acos(2*Math.random() - 1);
    const r     = 90 + Math.random() * 180;
    pos.push(r*Math.sin(phi)*Math.cos(theta), r*Math.sin(phi)*Math.sin(theta), r*Math.cos(phi));
    const t = Math.random();
    col.push(0.70+t*0.30, 0.70+t*0.10, 0.80+t*0.20);
    siz.push(1.5 + Math.random() * 2.8);
  }
  bgStarPts = buildPoints(pos, col, siz, 0.92);
  scene.add(bgStarPts);
}

function buildAccretionDisk() {
  const COUNT = 2800;
  const pos=[], col=[], siz=[];
  for (let i = 0; i < COUNT; i++) {
    const a = Math.random() * Math.PI * 2;
    const r = 0.55 + Math.random() * 1.85;
    pos.push(Math.cos(a)*r, (Math.random()-0.5)*0.10, Math.sin(a)*r);
    const t = r / 2.4;
    col.push(1.0, 0.62+t*0.38, t*0.25);
    siz.push(0.38 + Math.random() * 0.85);
  }
  accPts = buildPoints(pos, col, siz, 1.0);
  scene.add(accPts);
}

function buildBholeRing() {
  const geo = new THREE.TorusGeometry(0.56, 0.07, 16, 100);
  bholeMesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color:0x000000 }));
  bholeMesh.rotation.x = Math.PI * 0.28;
  scene.add(bholeMesh);
}

function buildBholeGlow() {
  bglowMesh = new THREE.Mesh(
    new THREE.SphereGeometry(0.42, 32, 32),
    new THREE.MeshBasicMaterial({ color:0x000000 })
  );
  scene.add(bglowMesh);
}

// ── PARTICLE HELPER ───────────────────────────────────────────────────────────

function buildPoints(positions, colors, sizes, opacity) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('aColor',   new THREE.Float32BufferAttribute(colors,    3));
  geo.setAttribute('aSize',    new THREE.Float32BufferAttribute(sizes,     1));

  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uBaseSize:   { value: C.visual.particleBaseSize },
      uPixelRatio: { value: Math.min(devicePixelRatio, 2) },
      uOpacity:    { value: opacity },
    },
    vertexShader:   VERT,
    fragmentShader: FRAG,
    transparent: true,
    depthWrite:  false,
    blending:    THREE.AdditiveBlending,
  });
  return new THREE.Points(geo, mat);
}

// ── ORBIT DIVS ────────────────────────────────────────────────────────────────

function createOrbitDivs() {
  const container = document.getElementById('orbitContainer');
  container.innerHTML = '';
  orbitDivs = [];

  C.stars.forEach((s, i) => {
    const el  = document.createElement('div');
    el.className = 'orbit-item';
    el.style.cssText = `--orbit-color:${s.color}; opacity:0`;

    const img = document.createElement('div');
    img.className = 'orbit-img';
    if (s.image) {
      const im = document.createElement('img'); im.src = s.image; im.alt = s.label;
      img.appendChild(im);
    } else {
      img.textContent = s.emoji;
    }

    const lbl = document.createElement('div');
    lbl.className = 'orbit-label';
    lbl.textContent = s.label;

    el.appendChild(img);
    el.appendChild(lbl);
    el.addEventListener('click', () => s.isDestiny ? openDestinyModal() : openStarCard(s));
    container.appendChild(el);

    orbitDivs.push({ el, phase:s.phase, speed:s.speed, rf:s.rf || 1.0 });
    gsap.to(el, { opacity:1, duration:1.2, delay:0.3 + i*0.20 });
  });
}

function updateOrbitPositions(t) {
  const mob  = innerWidth < 600;
  const bRx  = innerWidth  * (mob ? 0.44 : 0.38);
  const bRy  = innerHeight * (mob ? 0.14 : 0.12);
  const cx   = innerWidth  * 0.50;
  const cy   = innerHeight * (mob ? 0.64 : 0.62);

  orbitDivs.forEach(d => {
    const ang = d.phase + t * d.speed;
    const x   = cx + Math.cos(ang) * bRx * d.rf;
    const y   = cy + Math.sin(ang) * bRy * d.rf;
    const sc  = 0.75 + 0.25 * Math.sin(ang);
    d.el.style.left      = x + 'px';
    d.el.style.top       = y + 'px';
    d.el.style.transform = `translate(-50%,-50%) scale(${sc.toFixed(3)})`;
    d.el.style.zIndex    = Math.round(sc * 100).toString();
  });
}

// ── STAR CARD ─────────────────────────────────────────────────────────────────

function openStarCard(star) {
  const card  = document.getElementById('starCard');
  const imgEl = document.getElementById('cardImage');
  const ttl   = document.getElementById('cardTitle');
  const txt   = document.getElementById('cardText');

  imgEl.innerHTML = '';
  if (star.image) {
    const im = document.createElement('img'); im.src = star.image; im.alt = star.title;
    imgEl.appendChild(im);
  } else {
    imgEl.textContent = star.emoji;
  }
  imgEl.style.background = `radial-gradient(circle at 40% 35%, ${star.color}cc, ${star.color}55 55%, #060006)`;
  ttl.textContent = star.title;
  txt.textContent = star.text;

  card.classList.remove('hidden');
  gsap.fromTo(card, { opacity:0 }, { opacity:1, duration:0.5 });
}

function closeStarCard() {
  const card = document.getElementById('starCard');
  gsap.to(card, { opacity:0, duration:0.4, onComplete:() => card.classList.add('hidden') });
}

function openDestinyModal() {
  const modal = document.getElementById('destinyModal');
  modal.classList.remove('hidden');
  gsap.fromTo(modal, { opacity:0 }, { opacity:1, duration:0.5 });
}

function closeDestiny() {
  const modal = document.getElementById('destinyModal');
  gsap.to(modal, { opacity:0, duration:0.4, onComplete:() => modal.classList.add('hidden') });
}

// ── MUSIC ─────────────────────────────────────────────────────────────────────

function initMusicBtn() {
  const btn   = document.getElementById('musicBtn');
  const audio = document.getElementById('bgMusic');
  let on = false;
  btn.addEventListener('click', () => {
    on ? audio.pause() : audio.play().catch(()=>{});
    on = !on;
    btn.textContent = on ? '🔊' : '🎵';
  });
}
