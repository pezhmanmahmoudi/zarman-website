"use client";

import React, { useEffect, useRef } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { LANDMASK_BASE64, LANDMASK_COLS, LANDMASK_ROWS } from "./landmask";

const CITIES = [
  { name: "Sydney", lat: -33.8688, lng: 151.2093 },
  { name: "Tehran", lat: 35.6892, lng: 51.3890 },
  { name: "Dubai", lat: 25.2048, lng: 55.2708 },
  { name: "London", lat: 51.5074, lng: -0.1278 },
  { name: "Ottawa", lat: 45.4215, lng: -75.6972 },
  { name: "Washington D.C.", lat: 38.9072, lng: -77.0369 },
];

function latLngToVec3(lat: number, lng: number, radius: number) {
  const phi = (90 - lat) * (Math.PI / 180);
  const theta = (lng + 180) * (Math.PI / 180);
  return new THREE.Vector3(
    -(radius * Math.sin(phi) * Math.cos(theta)),
    radius * Math.cos(phi),
    radius * Math.sin(phi) * Math.sin(theta)
  );
}

// One dot per land cell of the precomputed 1° mask (see ./landmask.ts)
function buildLandmaskDots(radius: number): Float32Array {
  const bits = Uint8Array.from(atob(LANDMASK_BASE64), (c) => c.charCodeAt(0));
  const positions: number[] = [];

  for (let row = 0; row < LANDMASK_ROWS; row++) {
    for (let col = 0; col < LANDMASK_COLS; col++) {
      const bit = row * LANDMASK_COLS + col;
      if (!(bits[bit >> 3] & (0x80 >> (bit & 7)))) continue;

      const v = latLngToVec3(90 - row, col - 180, radius);
      positions.push(v.x, v.y, v.z);
    }
  }

  return new Float32Array(positions);
}

const R = 180;

// Each dot takes its colour from where it stands on screen, so the silk's sweep of
// colour stays still, like light, while the globe turns under it.
const DOT_VERTEX = `
uniform float uSize;
varying vec2 vAt;
varying float vFacing;
void main() {
  vec4 view = modelViewMatrix * vec4(position, 1.0);
  vec4 centre = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
  vAt = (view.xy - centre.xy) / ${R.toFixed(1)};
  vFacing = dot(normalize(view.xyz - centre.xyz), normalize(-view.xyz));
  gl_PointSize = uSize * smoothstep(-0.05, 0.5, vFacing);
  gl_Position = projectionMatrix * view;
}`;
const DOT_FRAGMENT = `
varying vec2 vAt;
varying float vFacing;
vec3 silk(float t) {
  vec3 cyan = vec3(0.024, 0.714, 0.831), indigo = vec3(0.310, 0.275, 0.898);
  vec3 fuchsia = vec3(0.753, 0.149, 0.827), rose = vec3(0.984, 0.443, 0.522);
  if (t < 0.38) return mix(cyan, indigo, smoothstep(0.0, 0.38, t));
  if (t < 0.72) return mix(indigo, fuchsia, smoothstep(0.38, 0.72, t));
  return mix(fuchsia, rose, smoothstep(0.72, 1.0, t));
}
void main() {
  if (vFacing < 0.0) discard;
  vec2 d = gl_PointCoord - 0.5;
  float disc = 1.0 - smoothstep(0.38, 0.5, length(d));
  float t = clamp(0.5 + 0.42 * vAt.x - 0.34 * vAt.y, 0.0, 1.0);
  gl_FragColor = vec4(silk(t), disc * smoothstep(0.0, 0.35, vFacing));
}`;

/** Points along the great circle from a to b, lifted off the surface in the middle. */
function buildArc(a: THREE.Vector3, b: THREE.Vector3, lift: number, steps = 96) {
  const from = a.clone().normalize();
  const to = b.clone().normalize();
  const angle = from.angleTo(to);
  const points: THREE.Vector3[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const p = from.clone().multiplyScalar(Math.sin((1 - t) * angle))
      .add(to.clone().multiplyScalar(Math.sin(t * angle)))
      .divideScalar(Math.sin(angle));
    points.push(p.multiplyScalar(R + 1 + lift * Math.sin(Math.PI * t)));
  }
  return new THREE.CatmullRomCurve3(points);
}

export default function AboutGlobe() {
  const wrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const container = wrapRef.current;
    if (!container) return;

    let renderer: THREE.WebGLRenderer | null = null;
    let scene: THREE.Scene | null = null;
    let camera: THREE.PerspectiveCamera | null = null;
    let controls: OrbitControls | null = null;

    let sphere: THREE.Mesh | null = null;
    let courier: THREE.Mesh | null = null;
    let route: THREE.CatmullRomCurve3 | null = null;
    let dots: THREE.Points | null = null;
    let cityGroup: THREE.Group | null = null;

    let pulseMeshes: THREE.Mesh[] = [];

    let raf: number | null = null;
    const runningRef = { current: false };
    const readyRef = { current: false };

    let io: IntersectionObserver | null = null;

    const stopLoop = () => {
      runningRef.current = false;
      if (raf != null) {
        cancelAnimationFrame(raf);
        raf = null;
      }
    };

    const startLoop = () => {
      if (!readyRef.current) return;
      if (runningRef.current) return;
      runningRef.current = true;

      const tick = (now: number) => {
        if (!runningRef.current) return;

        // Sway gently around the Sydney–Tehran route instead of spinning it out of view.
        if (controls) controls.autoRotateSpeed = 0.75 * Math.cos(now / 9000);
        controls?.update();

        if (courier && route) {
          const t = (now / 5200) % 1.25; // a short pause after each arrival
          courier.visible = t <= 1;
          if (t <= 1) courier.position.copy(route.getPoint(t));
        }

        for (const m of pulseMeshes) {
          m.scale.addScalar(0.015);
          const mat = m.material as THREE.MeshBasicMaterial;
          mat.opacity -= 0.01;
          if (mat.opacity <= 0) {
            m.scale.set(1, 1, 1);
            mat.opacity = 1;
          }
        }

        renderer?.render(scene!, camera!);
        raf = requestAnimationFrame(tick);
      };

      raf = requestAnimationFrame(tick);
    };

    // One dot is about 0.42% of the globe's box, at any size and pixel density.
    const dotSize = () => Math.max(1.6, container.clientHeight * 0.0052) * Math.min(window.devicePixelRatio, 2);

    // Resize (throttled via rAF)
    let resizeRaf: number | null = null;
    const onResize = () => {
      if (!renderer || !camera) return;
      if (resizeRaf != null) return;

      resizeRaf = requestAnimationFrame(() => {
        resizeRaf = null;
        if (!renderer || !camera || !container) return;

        const w = container.clientWidth || 1;
        const h = container.clientHeight || 1;

        renderer.setSize(w, h, false);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        if (dots) (dots.material as THREE.ShaderMaterial).uniforms.uSize.value = dotSize();
      });
    };

    const init = () => {
      container.innerHTML = "";

      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
      renderer.setSize(container.clientWidth, container.clientHeight, false);
      // setSize(…, false) leaves the element's own size alone; without this it is drawn
      // at its pixel size, twice too large on phones and Retina screens.
      Object.assign(renderer.domElement.style, { display: "block", width: "100%", height: "100%" });
      container.appendChild(renderer.domElement);

      scene = new THREE.Scene();

      camera = new THREE.PerspectiveCamera(
        40,
        container.clientWidth / container.clientHeight,
        1,
        3000
      );
      // Look at the route from its southern side, so the arc shows its full curve with
      // Sydney lower right and Tehran upper left.
      const sydney = latLngToVec3(CITIES[0].lat, CITIES[0].lng, 1);
      const tehran = latLngToVec3(CITIES[1].lat, CITIES[1].lng, 1);
      const side = new THREE.Vector3().crossVectors(sydney, tehran).normalize();
      if (side.y > 0) side.negate();
      camera.position.copy(sydney.add(tehran).normalize().addScaledVector(side, 0.32).normalize().multiplyScalar(560));
      camera.lookAt(0, 0, 0);

      scene.add(new THREE.AmbientLight(0xffffff, 0.6));
      const dir = new THREE.DirectionalLight(0xffffff, 1.0);
      dir.position.set(-3, 2, 5);
      scene.add(dir);

      controls = new OrbitControls(camera, renderer.domElement);
      controls.enableDamping = true;
      controls.dampingFactor = 0.05;
      controls.autoRotate = true;
      controls.enableZoom = false;

      const isLargeScreen = window.innerWidth > 900;
      controls.enabled = isLargeScreen;

      if (isLargeScreen) {
        renderer.domElement.style.touchAction = "none";
      }

      // White in the middle, a breath of blue at the rim: enough to read as a ball.
      sphere = new THREE.Mesh(
        new THREE.SphereGeometry(R - 0.5, 64, 64),
        new THREE.ShaderMaterial({
          vertexShader: `
varying float vFacing;
void main() {
  vec4 view = modelViewMatrix * vec4(position, 1.0);
  vFacing = dot(normalize(normalMatrix * normal), normalize(-view.xyz));
  gl_Position = projectionMatrix * view;
}`,
          fragmentShader: `
varying float vFacing;
void main() {
  float rim = pow(1.0 - clamp(vFacing, 0.0, 1.0), 2.2);
  gl_FragColor = vec4(mix(vec3(1.0), vec3(0.90, 0.925, 0.985), rim), 1.0);
}`,
        })
      );
      scene.add(sphere);

      const dotGeom = new THREE.BufferGeometry();
      dotGeom.setAttribute("position", new THREE.BufferAttribute(buildLandmaskDots(R + 0.8), 3));
      dots = new THREE.Points(
        dotGeom,
        new THREE.ShaderMaterial({
          uniforms: { uSize: { value: dotSize() } },
          vertexShader: DOT_VERTEX,
          fragmentShader: DOT_FRAGMENT,
          transparent: true,
          depthWrite: false,
        })
      );
      scene.add(dots);

      cityGroup = new THREE.Group();
      scene.add(cityGroup);

      pulseMeshes = [];

      CITIES.forEach((city, index) => {
        const pos = latLngToVec3(city.lat, city.lng, R + 1.2);

        const cityDot = new THREE.Mesh(
          new THREE.SphereGeometry(index < 2 ? 3.6 : 2, 20, 20),
          new THREE.MeshBasicMaterial({ color: 0x0b1020 })
        );
        cityDot.position.copy(pos);
        cityGroup!.add(cityDot);

        // Only the two ends of the route send out a pulse.
        if (index > 1) return;
        const ring = new THREE.Mesh(
          new THREE.RingGeometry(5, 7, 48),
          new THREE.MeshBasicMaterial({
            color: 0x4f46e5,
            transparent: true,
            side: THREE.DoubleSide,
            opacity: 1,
          })
        );
        ring.position.copy(pos);
        ring.lookAt(0, 0, 0);
        cityGroup!.add(ring);
        pulseMeshes.push(ring);
      });

      route = buildArc(
        latLngToVec3(CITIES[0].lat, CITIES[0].lng, R),
        latLngToVec3(CITIES[1].lat, CITIES[1].lng, R),
        46
      );
      const tube = new THREE.TubeGeometry(route, 128, 1.15, 10, false);
      const stops = ["#c026d3", "#4f46e5", "#06b6d4"].map((c) => new THREE.Color(c));
      const uv = tube.getAttribute("uv");
      const colours = new Float32Array(uv.count * 3);
      for (let i = 0; i < uv.count; i++) {
        const t = uv.getX(i) * 2;
        const c = stops[Math.min(1, Math.floor(t))].clone().lerp(stops[Math.min(2, Math.floor(t) + 1)], t - Math.floor(t));
        colours.set([c.r, c.g, c.b], i * 3);
      }
      tube.setAttribute("color", new THREE.BufferAttribute(colours, 3));
      cityGroup.add(new THREE.Mesh(tube, new THREE.MeshBasicMaterial({ vertexColors: true })));

      courier = new THREE.Mesh(
        new THREE.SphereGeometry(3.2, 20, 20),
        new THREE.MeshBasicMaterial({ color: 0x0b1020 })
      );
      cityGroup.add(courier);

      readyRef.current = true;

      // Start loop only if currently visible
      const rect = container.getBoundingClientRect();
      const inView =
        rect.bottom > 0 &&
        rect.right > 0 &&
        rect.top < window.innerHeight &&
        rect.left < window.innerWidth;

      if (inView) startLoop();
    };

    // Pause/Resume based on viewport
    io = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (!entry) return;

        if (entry.isIntersecting) startLoop();
        else stopLoop();
      },
      { threshold: 0.15 }
    );

    io.observe(container);

    window.addEventListener("resize", onResize, { passive: true });

    init();

    return () => {
      stopLoop();

      window.removeEventListener("resize", onResize);
      if (resizeRaf != null) cancelAnimationFrame(resizeRaf);

      io?.disconnect();
      io = null;

      controls?.dispose();
      controls = null;

      if (sphere) {
        sphere.geometry.dispose();
        (sphere.material as THREE.Material).dispose();
        sphere = null;
      }

      if (dots) {
        dots.geometry.dispose();
        (dots.material as THREE.Material).dispose();
        dots = null;
      }

      if (cityGroup) {
        cityGroup.traverse((obj) => {
          if (!(obj instanceof THREE.Mesh)) return;
          obj.geometry.dispose();
          const materials: THREE.Material[] = Array.isArray(obj.material) ? obj.material : [obj.material];
          materials.forEach((m) => m.dispose());
        });
        scene?.remove(cityGroup);
        cityGroup = null;
      }

      scene = null;

      if (renderer) {
        renderer.dispose();
        renderer.domElement?.remove();
        renderer = null;
      }

      camera = null;
      pulseMeshes = [];
      readyRef.current = false;
    };
  }, []);

  return (
    <div
      ref={wrapRef}
      style={{ width: "100%", height: "100%", cursor: "grab", pointerEvents: "auto" }}
    />
  );
}
