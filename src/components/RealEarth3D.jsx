import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { Sun, Moon, Play, Pause } from 'lucide-react';
import * as satellite from 'satellite.js';
import {
  computeSatelliteTracks,
  getSubSatellitePoint,
  getSubSolarPoint,
} from '../lib/orbitTracks.js';
import GlobeCanvas from './GlobeCanvas.jsx';

const EARTH_RADIUS = 1.0;

/**
 * Convert geographic latitude / longitude (degrees) + radius into Three.js
 * (x, y, z) coordinates aligned with SphereGeometry UV mapping.
 */
function latLonToVector3(latDeg, lonDeg, radius = EARTH_RADIUS) {
  const phi = (90 - latDeg) * (Math.PI / 180);
  const theta = (lonDeg + 180) * (Math.PI / 180);
  return new THREE.Vector3(
    -radius * Math.sin(phi) * Math.cos(theta),
    radius * Math.cos(phi),
    radius * Math.sin(phi) * Math.sin(theta)
  );
}

/**
 * Custom GLSL Day/Night Earth Shader:
 * Blends NASA Blue Marble on the sunlit hemisphere with warm glowing City
 * Night Lights on the dark side across a soft twilight terminator line driven
 * by the REAL UTC sun direction!
 */
function createEarthDayNightMaterial(dayTex, nightTex, waterTex, sunDir) {
  return new THREE.ShaderMaterial({
    uniforms: {
      dayTexture: { value: dayTex },
      nightTexture: { value: nightTex },
      waterTexture: { value: waterTex },
      sunDirection: { value: sunDir.clone().normalize() },
      forceNight: { value: 0.0 },
    },
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vWorldNormal;
      varying vec3 vNormalObj;
      varying vec3 vViewPos;
      void main() {
        vUv = uv;
        vNormalObj = normalize(normal);
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        vec4 mvPos = viewMatrix * worldPos;
        vViewPos = -mvPos.xyz;
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: `
      uniform sampler2D dayTexture;
      uniform sampler2D nightTexture;
      uniform sampler2D waterTexture;
      uniform vec3 sunDirection;
      uniform float forceNight;
      varying vec2 vUv;
      varying vec3 vNormalObj;
      varying vec3 vViewPos;

      void main() {
        vec3 dayColor = texture2D(dayTexture, vUv).rgb;
        vec3 nightColor = texture2D(nightTexture, vUv).rgb;
        float water = texture2D(waterTexture, vUv).r;

        // Real sunlight angle on Earth's surface (object space matches lat/lon).
        float ndl = dot(normalize(vNormalObj), normalize(sunDirection));
        float dayMix = smoothstep(-0.14, 0.22, ndl);
        if (forceNight > 0.5) {
          dayMix = 0.08;
        }

        // Subtle cyan-tinted ocean sheen on sunlit hemisphere.
        vec3 litDay = dayColor * (0.35 + 0.9 * max(ndl, 0.0));
        litDay += vec3(0.03, 0.14, 0.20) * water * max(ndl, 0.0);

        // Warm city lights boosted cleanly on the dark side.
        vec3 litNight = nightColor * 1.45 + dayColor * 0.07;

        // Faint twilight cyan scatter along the day/night terminator.
        float twilight = exp(-pow(ndl * 6.0, 2.0)) * (1.0 - forceNight);
        vec3 color = mix(litNight, litDay, dayMix) + vec3(0.04, 0.24, 0.30) * twilight * 0.45;

        gl_FragColor = vec4(color, 1.0);
      }
    `,
  });
}

function createAtmosphereMaterial(intensity = 0.72) {
  return new THREE.ShaderMaterial({
    uniforms: {
      glowColor: { value: new THREE.Color('#22d3ee') },
      intensity: { value: intensity },
    },
    vertexShader: `
      varying vec3 vNormal;
      varying vec3 vViewPosition;
      void main() {
        vNormal = normalize(normalMatrix * normal);
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        vViewPosition = -mvPosition.xyz;
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: `
      uniform vec3 glowColor;
      uniform float intensity;
      varying vec3 vNormal;
      varying vec3 vViewPosition;
      void main() {
        vec3 viewDir = normalize(vViewPosition);
        float fresnel = pow(1.0 - max(dot(vNormal, viewDir), 0.0), 3.2);
        gl_FragColor = vec4(glowColor, fresnel * intensity);
      }
    `,
    transparent: true,
    blending: THREE.AdditiveBlending,
    side: THREE.FrontSide,
    depthWrite: false,
  });
}

function createOuterHaloMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: {
      glowColor: { value: new THREE.Color('#0ea5b7') },
    },
    vertexShader: `
      varying vec3 vNormal;
      varying vec3 vViewPosition;
      void main() {
        vNormal = normalize(normalMatrix * normal);
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        vViewPosition = -mvPosition.xyz;
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: `
      uniform vec3 glowColor;
      varying vec3 vNormal;
      varying vec3 vViewPosition;
      void main() {
        vec3 viewDir = normalize(vViewPosition);
        float rim = pow(max(0.65 - dot(vNormal, viewDir), 0.0), 2.4);
        gl_FragColor = vec4(glowColor, rim * 0.55);
      }
    `,
    transparent: true,
    blending: THREE.AdditiveBlending,
    side: THREE.BackSide,
    depthWrite: false,
  });
}

/**
 * Upgraded Photorealistic WebGL 3D Earth (Three.js + local NASA textures).
 * Features:
 *   - Real-time UTC Day & Night terminator shader (Blue Marble + Night Lights)
 *   - Next-90-min ground tracks shaded SOLID cyan when visible by any online station
 *   - Clickable 3D satellites (Satellite Inspector) AND ground stations (Sky Radar)
 *   - Red expanding outage ripple when a station goes offline
 *   - Active booked station-to-satellite link beams synced to 24h Schedule Replay
 *   - Graceful fallback to 2D GlobeCanvas if WebGL is unavailable
 */
export default function RealEarth3D({
  satellites = [],
  stations = [],
  bookedPasses = [],
  referenceTime,
  activeTimeMs,
  mode = 'dashboard', // 'hero' | 'dashboard'
  scrollProgress = 0,
  selectedSatelliteName = null,
  selectedStationName = null,
  onSelectSatellite,
  onSelectStation,
  outageRippleEvent = null, // { stationName, id }
  rebookedHighlightIds = [],
}) {
  const isHero = mode === 'hero';
  const mountRef = useRef(null);
  const sceneRefs = useRef(null);
  const pointerDownRef = useRef({ x: 0, y: 0 });
  const rippleStateRef = useRef({ active: false, startTime: 0, stationName: null, lastId: null });
  const linkDrawStartRef = useRef(0);

  const [webglFailed, setWebglFailed] = useState(false);
  const [autoSpin, setAutoSpin] = useState(isHero);
  const [nightMode, setNightMode] = useState(false);
  const [hoveredLabel, setHoveredLabel] = useState(null);

  const effectiveTimeMs = activeTimeMs ?? (referenceTime ? referenceTime.getTime() : Date.now());

  // Refs read directly inside rAF loop so nothing rebuilds on every tick.
  const autoSpinRef = useRef(autoSpin);
  const scrollRef = useRef(scrollProgress);
  const onSelectSatRef = useRef(onSelectSatellite);
  const onSelectStaRef = useRef(onSelectStation);
  const selectedSatRef = useRef(selectedSatelliteName);
  const effectiveTimeRef = useRef(effectiveTimeMs);
  const bookedRef = useRef(bookedPasses);
  const stationsRef = useRef(stations);
  const satellitesRef = useRef(satellites);
  const rebookedSetRef = useRef(new Set(rebookedHighlightIds));

  useEffect(() => { autoSpinRef.current = autoSpin; }, [autoSpin]);
  useEffect(() => { scrollRef.current = scrollProgress; }, [scrollProgress]);
  useEffect(() => { onSelectSatRef.current = onSelectSatellite; }, [onSelectSatellite]);
  useEffect(() => { onSelectStaRef.current = onSelectStation; }, [onSelectStation]);
  useEffect(() => { selectedSatRef.current = selectedSatelliteName; }, [selectedSatelliteName]);
  useEffect(() => { effectiveTimeRef.current = effectiveTimeMs; }, [effectiveTimeMs]);
  useEffect(() => { bookedRef.current = bookedPasses; }, [bookedPasses]);
  useEffect(() => { stationsRef.current = stations; }, [stations]);
  useEffect(() => { satellitesRef.current = satellites; }, [satellites]);
  useEffect(() => {
    rebookedSetRef.current = new Set(rebookedHighlightIds);
    linkDrawStartRef.current = performance.now();
  }, [rebookedHighlightIds]);

  // Trigger a fresh red outage ripple whenever a station fails.
  useEffect(() => {
    if (outageRippleEvent && outageRippleEvent.id !== rippleStateRef.current.lastId) {
      rippleStateRef.current = {
        active: true,
        startTime: performance.now(),
        stationName: outageRippleEvent.stationName,
        lastId: outageRippleEvent.id,
      };
    }
  }, [outageRippleEvent]);

  // Build satrec lookup once per satellites change (fast position updates during replay).
  const satrecMap = useMemo(() => {
    const map = new Map();
    for (const sat of satellites) {
      const satrec = satellite.twoline2satrec(sat.tleLine1, sat.tleLine2);
      if (satrec && !satrec.error) {
        map.set(sat.name, { satrec, priority: sat.priority });
      }
    }
    return map;
  }, [satellites]);
  const satrecMapRef = useRef(satrecMap);
  useEffect(() => { satrecMapRef.current = satrecMap; }, [satrecMap]);

  // Compute next-90-min visibility-shaded ground tracks (recomputed when window/station status changes).
  const tracks = useMemo(() => {
    if (!satellites.length) return [];
    return computeSatelliteTracks(
      satellites,
      referenceTime || new Date(),
      90,
      2,
      stations
    );
  }, [satellites, referenceTime, stations]);

  // Initialize Three.js WebGL scene once.
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    let renderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        powerPreference: 'high-performance',
      });
    } catch {
      setWebglFailed(true);
      return;
    }

    const width = container.clientWidth || (isHero ? 600 : 480);
    const height = container.clientHeight || (isHero ? 600 : 380);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isHero ? 2 : 1.75));
    renderer.setSize(width, height);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;

    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(40, width / height, 0.1, 100);
    camera.position.set(0, 0.55, isHero ? 3.15 : 2.95);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.06;
    controls.enablePan = false;
    controls.enableZoom = !isHero;
    controls.minDistance = 1.85;
    controls.maxDistance = 4.5;
    controls.rotateSpeed = 0.6;

    const globeGroup = new THREE.Group();
    globeGroup.rotation.y = -2.2;
    globeGroup.rotation.x = 0.25;
    scene.add(globeGroup);

    const loader = new THREE.TextureLoader();
    const dayTex = loader.load('/textures/earth-blue-marble.jpg');
    const nightTex = loader.load('/textures/earth-night.jpg');
    const waterTex = loader.load('/textures/earth-water.png');
    dayTex.colorSpace = THREE.SRGBColorSpace;
    nightTex.colorSpace = THREE.SRGBColorSpace;

    const initSun = getSubSolarPoint(new Date(effectiveTimeRef.current));
    const initSunVec = latLonToVector3(initSun.lat, initSun.lon, 1);

    const earthGeo = new THREE.SphereGeometry(EARTH_RADIUS, 64, 64);
    const earthMat = createEarthDayNightMaterial(dayTex, nightTex, waterTex, initSunVec);
    globeGroup.add(new THREE.Mesh(earthGeo, earthMat));

    const atmoGeo = new THREE.SphereGeometry(EARTH_RADIUS * 1.018, 48, 48);
    const atmoMat = createAtmosphereMaterial(isHero ? 0.78 : 0.62);
    globeGroup.add(new THREE.Mesh(atmoGeo, atmoMat));

    const haloGeo = new THREE.SphereGeometry(EARTH_RADIUS * 1.19, 48, 48);
    const haloMat = createOuterHaloMaterial();
    globeGroup.add(new THREE.Mesh(haloGeo, haloMat));

    // Red outage shockwave ripple mesh (hidden until an outage happens).
    const rippleGeo = new THREE.RingGeometry(0.03, 0.048, 48);
    const rippleMat = new THREE.MeshBasicMaterial({
      color: '#f87171',
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const rippleMesh = new THREE.Mesh(rippleGeo, rippleMat);
    rippleMesh.visible = false;
    globeGroup.add(rippleMesh);

    // Subtle 3D starfield dome on hero
    let starPoints = null;
    if (isHero) {
      const starCount = 900;
      const positions = new Float32Array(starCount * 3);
      for (let i = 0; i < starCount; i++) {
        const r = 14 + Math.random() * 20;
        const theta = Math.random() * Math.PI * 2;
        const phi = Math.acos(2 * Math.random() - 1);
        positions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
        positions[i * 3 + 1] = r * Math.cos(phi);
        positions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
      }
      const starGeo = new THREE.BufferGeometry();
      starGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      starPoints = new THREE.Points(
        starGeo,
        new THREE.PointsMaterial({
          color: '#dbeafe',
          size: 0.06,
          transparent: true,
          opacity: 0.72,
          depthWrite: false,
        })
      );
      scene.add(starPoints);
    }

    const stationsGroup = new THREE.Group();
    const orbitsGroup = new THREE.Group();
    const linksGroup = new THREE.Group();
    globeGroup.add(stationsGroup);
    globeGroup.add(orbitsGroup);
    globeGroup.add(linksGroup);

    // Raycaster for clicking & hovering both satellites and ground stations.
    const raycaster = new THREE.Raycaster();
    const pointerNdc = new THREE.Vector2();

    function getHit(clientX, clientY) {
      const refs = sceneRefs.current;
      if (!refs || refs.hitTargets.length === 0) return null;
      const rect = renderer.domElement.getBoundingClientRect();
      pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointerNdc, camera);
      const hits = raycaster.intersectObjects(refs.hitTargets, false);
      return hits.length > 0 ? hits[0].object.userData : null;
    }

    function handlePointerDown(e) {
      pointerDownRef.current = { x: e.clientX, y: e.clientY };
    }

    function handlePointerMove(e) {
      if (isHero) return;
      const hit = getHit(e.clientX, e.clientY);
      if (hit?.satelliteName) {
        setHoveredLabel(`Click satellite: ${hit.satelliteName}`);
        renderer.domElement.style.cursor = 'pointer';
      } else if (hit?.stationName) {
        setHoveredLabel(`Click station radar: ${hit.stationName}`);
        renderer.domElement.style.cursor = 'pointer';
      } else {
        setHoveredLabel(null);
        renderer.domElement.style.cursor = 'grab';
      }
    }

    function handlePointerUp(e) {
      if (isHero) return;
      const moved = Math.hypot(
        e.clientX - pointerDownRef.current.x,
        e.clientY - pointerDownRef.current.y
      );
      if (moved > 6) return;
      const hit = getHit(e.clientX, e.clientY);
      if (hit?.satelliteName && onSelectSatRef.current) {
        onSelectSatRef.current(hit.satelliteName);
      } else if (hit?.stationName && onSelectStaRef.current) {
        onSelectStaRef.current(hit.stationName);
      }
    }

    if (!isHero) {
      renderer.domElement.addEventListener('pointerdown', handlePointerDown);
      renderer.domElement.addEventListener('pointermove', handlePointerMove);
      renderer.domElement.addEventListener('pointerup', handlePointerUp);
    }

    sceneRefs.current = {
      renderer,
      scene,
      camera,
      controls,
      globeGroup,
      stationsGroup,
      orbitsGroup,
      linksGroup,
      earthMat,
      rippleMesh,
      pulseRings: [],
      movingSats: [],
      hitTargets: [],
    };

    const resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = entry.contentRect.width;
        const h = entry.contentRect.height;
        if (w > 0 && h > 0) {
          camera.aspect = w / h;
          camera.updateProjectionMatrix();
          renderer.setSize(w, h);
        }
      }
    });
    resizeObserver.observe(container);

    let rafId;
    const clock = new THREE.Clock();

    function animate() {
      rafId = requestAnimationFrame(animate);
      const dt = Math.min(clock.getDelta(), 0.05);
      const elapsed = clock.getElapsedTime();
      const refs = sceneRefs.current;
      if (!refs) return;

      // Update real-time Day/Night terminator sun direction from active/replay UTC time.
      const nowDate = new Date(effectiveTimeRef.current);
      const solar = getSubSolarPoint(nowDate);
      refs.earthMat.uniforms.sunDirection.value.copy(
        latLonToVector3(solar.lat, solar.lon, 1).normalize()
      );

      if (isHero) {
        const s = scrollRef.current;
        camera.position.z += (3.15 - s * 0.65 - camera.position.z) * 0.08;
        globeGroup.rotation.x = 0.25 + s * 0.28;
      }

      if (autoSpinRef.current) {
        globeGroup.rotation.y += dt * (isHero ? 0.14 : 0.08);
      }

      if (starPoints) {
        starPoints.rotation.y += dt * 0.012;
      }

      // Pulse online station rings.
      for (let i = 0; i < refs.pulseRings.length; i++) {
        const ring = refs.pulseRings[i];
        const phase = (elapsed * 0.75 + i * 0.27) % 1;
        const scale = 1 + phase * 2.2;
        ring.scale.set(scale, scale, 1);
        ring.material.opacity = (1 - phase) * 0.72;
      }

      // Outage red shockwave ripple animation (spreads for 2.2s after a failure).
      if (rippleStateRef.current.active) {
        const age = (performance.now() - rippleStateRef.current.startTime) / 2200;
        if (age >= 1) {
          rippleStateRef.current.active = false;
          refs.rippleMesh.visible = false;
        } else {
          const st = stationsRef.current.find(
            (s) => s.name === rippleStateRef.current.stationName
          );
          if (st) {
            const normal = latLonToVector3(st.lat, st.lon, 1).normalize();
            refs.rippleMesh.position.copy(
              normal.clone().multiplyScalar(EARTH_RADIUS * 1.015)
            );
            refs.rippleMesh.lookAt(normal.clone().multiplyScalar(2));
            const s = 1 + age * 11;
            refs.rippleMesh.scale.set(s, s, 1);
            refs.rippleMesh.material.opacity = (1 - age) * 0.9;
            refs.rippleMesh.visible = true;
          }
        }
      }

      // Position satellites using exact satellite.js coordinates at activeTimeMs.
      const satPositions = new Map();
      const map = satrecMapRef.current;
      for (const item of refs.movingSats) {
        const entry = map.get(item.name);
        if (entry) {
          const pt = getSubSatellitePoint(entry.satrec, nowDate);
          if (pt) {
            const pos = latLonToVector3(pt.lat, pt.lon, EARTH_RADIUS * item.altRatio);
            item.group.position.copy(pos);
            satPositions.set(item.name, pos);
          }
        }
        if (item.halo) {
          const isSel = selectedSatRef.current === item.name;
          item.halo.visible = isSel;
          if (isSel) {
            const p = 1 + Math.sin(elapsed * 5) * 0.25;
            item.halo.scale.set(p, p, p);
          }
        }
      }

      // Draw active booked link beams (station -> satellite) in sync with replay time.
      while (refs.linksGroup.children.length > 0) {
        const c = refs.linksGroup.children.pop();
        if (c.geometry) c.geometry.dispose();
        if (c.material) c.material.dispose();
      }
      const nowMs = effectiveTimeRef.current;
      const drawAge = Math.min(1, (performance.now() - linkDrawStartRef.current) / 900);
      let activeIdx = 0;

      for (const b of bookedRef.current) {
        if (nowMs >= b.startMs && nowMs <= b.endMs) {
          const st = stationsRef.current.find((s) => s.name === b.stationName);
          const satPos = satPositions.get(b.satelliteName);
          if (st && satPos) {
            const stPos = latLonToVector3(st.lat, st.lon, EARTH_RADIUS * 1.006);
            // Newly rebooked links animate drawing outward one by one.
            const isNew = rebookedSetRef.current.has(b.id);
            const frac = isNew
              ? Math.max(0, Math.min(1, drawAge * 1.6 - activeIdx * 0.15))
              : 1;
            const targetPos = stPos.clone().lerp(satPos, frac);

            const beamGeo = new THREE.BufferGeometry().setFromPoints([stPos, targetPos]);
            const beamMat = new THREE.LineBasicMaterial({
              color: isNew ? '#a5f3fc' : '#22d3ee',
              transparent: true,
              opacity: isNew ? 0.98 : 0.85,
            });
            refs.linksGroup.add(new THREE.Line(beamGeo, beamMat));
            activeIdx++;
          }
        }
      }

      controls.update();
      renderer.render(scene, camera);
    }

    animate();

    return () => {
      cancelAnimationFrame(rafId);
      if (!isHero) {
        renderer.domElement.removeEventListener('pointerdown', handlePointerDown);
        renderer.domElement.removeEventListener('pointermove', handlePointerMove);
        renderer.domElement.removeEventListener('pointerup', handlePointerUp);
      }
      resizeObserver.disconnect();
      controls.dispose();
      earthGeo.dispose();
      earthMat.dispose();
      atmoGeo.dispose();
      atmoMat.dispose();
      haloGeo.dispose();
      haloMat.dispose();
      rippleGeo.dispose();
      rippleMat.dispose();
      dayTex.dispose();
      nightTex.dispose();
      waterTex.dispose();
      renderer.dispose();
      sceneRefs.current = null;
    };
  }, [isHero]);

  // Toggle Day/Night shader mode.
  useEffect(() => {
    const refs = sceneRefs.current;
    if (!refs) return;
    refs.earthMat.uniforms.forceNight.value = nightMode ? 1.0 : 0.0;
  }, [nightMode]);

  // Rebuild clickable 3D ground station markers.
  useEffect(() => {
    const refs = sceneRefs.current;
    if (!refs) return;

    while (refs.stationsGroup.children.length > 0) {
      const child = refs.stationsGroup.children.pop();
      child.traverse?.((n) => {
        if (n.geometry) n.geometry.dispose();
        if (n.material) n.material.dispose();
      });
    }
    refs.pulseRings = [];
    // Clear old station hit targets while preserving satellite hit targets.
    refs.hitTargets = refs.hitTargets.filter((h) => h.userData.satelliteName);

    const dotGeo = new THREE.SphereGeometry(0.022, 16, 16);
    const beamGeo = new THREE.CylinderGeometry(0.004, 0.008, 0.09, 8);
    const ringGeo = new THREE.RingGeometry(0.028, 0.036, 28);
    const hitGeo = new THREE.SphereGeometry(0.075, 8, 8);

    stations.forEach((st) => {
      const stGroup = new THREE.Group();
      const pos = latLonToVector3(st.lat, st.lon, EARTH_RADIUS * 1.005);
      const isSelected = selectedStationName === st.name;
      const color = st.online ? (isSelected ? '#a5f3fc' : '#22d3ee') : '#f08080';

      const dot = new THREE.Mesh(dotGeo, new THREE.MeshBasicMaterial({ color }));
      dot.position.copy(pos);
      stGroup.add(dot);

      const normal = pos.clone().normalize();
      const beam = new THREE.Mesh(
        beamGeo,
        new THREE.MeshBasicMaterial({
          color,
          transparent: true,
          opacity: st.online ? 0.85 : 0.45,
        })
      );
      beam.position.copy(normal.clone().multiplyScalar(EARTH_RADIUS + 0.045));
      beam.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), normal);
      stGroup.add(beam);

      if (st.online) {
        const ring = new THREE.Mesh(
          ringGeo,
          new THREE.MeshBasicMaterial({
            color: isSelected ? '#a5f3fc' : '#22d3ee',
            transparent: true,
            opacity: 0.7,
            side: THREE.DoubleSide,
            depthWrite: false,
          })
        );
        ring.position.copy(normal.clone().multiplyScalar(EARTH_RADIUS * 1.012));
        ring.lookAt(normal.clone().multiplyScalar(2));
        stGroup.add(ring);
        refs.pulseRings.push(ring);
      }

      if (!isHero) {
        const hitMesh = new THREE.Mesh(
          hitGeo,
          new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false })
        );
        hitMesh.position.copy(pos);
        hitMesh.userData.stationName = st.name;
        stGroup.add(hitMesh);
        refs.hitTargets.push(hitMesh);
      }

      refs.stationsGroup.add(stGroup);
    });
  }, [stations, selectedStationName, isHero]);

  // Rebuild visibility-shaded 90-min ground tracks & clickable satellite markers.
  useEffect(() => {
    const refs = sceneRefs.current;
    if (!refs) return;

    while (refs.orbitsGroup.children.length > 0) {
      const child = refs.orbitsGroup.children.pop();
      child.traverse?.((node) => {
        if (node.geometry) node.geometry.dispose();
        if (node.material) node.material.dispose();
      });
    }
    refs.movingSats = [];
    refs.hitTargets = refs.hitTargets.filter((h) => h.userData.stationName);

    const satGeo = new THREE.SphereGeometry(isHero ? 0.022 : 0.028, 14, 14);
    const hitGeo = new THREE.SphereGeometry(0.085, 8, 8);
    const haloGeo = new THREE.SphereGeometry(0.048, 12, 12);

    tracks.forEach((track, idx) => {
      if (track.points.length < 3) return;
      const altRatio = 1 + Math.min(0.28, 0.1 + (idx % 3) * 0.04);
      const isUrgent = track.priority === 3;
      const isSelected = selectedSatelliteName === track.name;
      const hasSelection = Boolean(selectedSatelliteName);

      // Split track into consecutive visible vs non-visible segments:
      // SOLID cyan where an online station can see it, FADED elsewhere!
      let segPts = [];
      let segVisible = track.points[0].visible;

      const flushSegment = () => {
        if (segPts.length < 2) return;
        const lineGeo = new THREE.BufferGeometry().setFromPoints(segPts);
        const opacity = segVisible
          ? isSelected
            ? 1.0
            : hasSelection
              ? 0.35
              : 0.92
          : isSelected
            ? 0.45
            : hasSelection
              ? 0.08
              : 0.2;
        const color = segVisible
          ? '#22d3ee'
          : isUrgent
            ? '#67e8f9'
            : '#8ea0b5';
        const lineMat = new THREE.LineBasicMaterial({ color, transparent: true, opacity });
        refs.orbitsGroup.add(new THREE.Line(lineGeo, lineMat));
      };

      for (const pt of track.points) {
        const v3 = latLonToVector3(pt.lat, pt.lon, EARTH_RADIUS * altRatio);
        if (pt.visible !== segVisible) {
          segPts.push(v3); // join segment seamlessly
          flushSegment();
          segPts = [v3];
          segVisible = pt.visible;
        } else {
          segPts.push(v3);
        }
      }
      flushSegment();

      const satGroup = new THREE.Group();
      const satMesh = new THREE.Mesh(
        satGeo,
        new THREE.MeshBasicMaterial({
          color: isSelected ? '#a5f3fc' : isUrgent ? '#67e8f9' : '#f1f5f9',
        })
      );
      satGroup.add(satMesh);

      const haloMesh = new THREE.Mesh(
        haloGeo,
        new THREE.MeshBasicMaterial({
          color: '#22d3ee',
          transparent: true,
          opacity: 0.32,
          depthWrite: false,
        })
      );
      haloMesh.visible = isSelected;
      satGroup.add(haloMesh);

      if (!isHero) {
        const hitMesh = new THREE.Mesh(
          hitGeo,
          new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false })
        );
        hitMesh.userData.satelliteName = track.name;
        satGroup.add(hitMesh);
        refs.hitTargets.push(hitMesh);
      }

      refs.orbitsGroup.add(satGroup);
      refs.movingSats.push({
        name: track.name,
        group: satGroup,
        halo: haloMesh,
        altRatio,
      });
    });
  }, [tracks, selectedSatelliteName, isHero]);

  if (webglFailed) {
    return (
      <GlobeCanvas
        satellites={satellites}
        stations={stations}
        referenceTime={new Date(effectiveTimeMs)}
        mode={mode}
      />
    );
  }

  if (isHero) {
    return (
      <div className="hero-earth-3d">
        <div ref={mountRef} className="earth-mount earth-mount--hero" />
      </div>
    );
  }

  return (
    <section className="panel globe-panel">
      <div className="panel-header">
        <div>
          <h2>3D Orbital Network</h2>
          <p className="muted" style={{ margin: '2px 0 0' }}>
            {hoveredLabel ||
              `Click satellites or stations · Solid cyan track = visible · Real UTC day/night`}
          </p>
        </div>

        <div className="btn-group">
          <button
            type="button"
            className="btn btn--ghost btn--sm icon-btn"
            onClick={() => setNightMode((v) => !v)}
            title="Switch between Real UTC Day/Night and Night Lights"
          >
            {nightMode ? <Sun size={14} /> : <Moon size={14} />}
            <span>{nightMode ? 'Solar' : 'Night'}</span>
          </button>
          <button
            type="button"
            className="btn btn--ghost btn--sm icon-btn"
            onClick={() => setAutoSpin((v) => !v)}
          >
            {autoSpin ? <Pause size={14} /> : <Play size={14} />}
            <span>{autoSpin ? 'Pause' : 'Spin'}</span>
          </button>
        </div>
      </div>

      <div className="globe-wrap globe-wrap--3d">
        <div ref={mountRef} className="earth-mount earth-mount--dashboard" />
      </div>

      <div className="legend-row">
        <span className="legend-item">
          <span className="legend-dot legend-dot--cyan" /> Online station (click for radar)
        </span>
        <span className="legend-item">
          <span className="legend-dot legend-dot--offline" /> Offline
        </span>
        <span className="legend-item">
          <span className="legend-sat legend-sat--cyan" /> P3 sat
        </span>
        <span className="legend-item">
          <span className="legend-sat" /> P1–P2 sat
        </span>
      </div>

      {/* Quick clickable satellite & station chips */}
      {(onSelectSatellite || onSelectStation) && (
        <div className="globe-sat-chips" aria-label="Select satellite or station">
          {satellites.map((sat) => {
            const active = selectedSatelliteName === sat.name;
            return (
              <button
                key={sat.name}
                type="button"
                className={`chip ${active ? 'chip--active' : ''}`}
                onClick={() => onSelectSatellite?.(active ? null : sat.name)}
              >
                {sat.name} · P{sat.priority}
              </button>
            );
          })}
          {stations.map((st) => {
            const active = selectedStationName === st.name;
            return (
              <button
                key={st.name}
                type="button"
                className={`chip chip--station ${active ? 'chip--active' : ''}`}
                onClick={() => onSelectStation?.(active ? null : st.name)}
              >
                ◎ {st.name}
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}
