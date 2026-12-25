"use client";

import React, { useEffect, useRef } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { LANDMASK_BASE64, LANDMASK_COLS, LANDMASK_ROWS } from "./landmask";

const TEHRAN = { lat: 35.6892, lng: 51.389 };
const SYDNEY = { lat: -33.8688, lng: 151.2093 };

/** Turn that brings the Indian Ocean, and with it both cities, to the front. */
const VIEW_ROTATION = Math.PI * 0.915;
const ROUTE_DASHES = 26;
const TRIP_SECONDS = 5;

/** Point on the arc between the two cities: along the globe, lifted in the middle. */
function routePoint(from: THREE.Vector3, to: THREE.Vector3, t: number, radius: number) {
  const angle = from.angleTo(to);
  const point = from.clone().multiplyScalar(Math.sin((1 - t) * angle))
    .add(to.clone().multiplyScalar(Math.sin(t * angle)))
    .divideScalar(Math.sin(angle));
  return point.setLength(radius * (1 + 0.2 * Math.sin(Math.PI * t)));
}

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
    let dots: THREE.Points | null = null;
    let cityGroup: THREE.Group | null = null;

    let pulseMeshes: THREE.Mesh[] = [];
    let traveller: THREE.Mesh | null = null;
    let routeAt: ((t: number) => THREE.Vector3) | null = null;
    let elapsed = 0;
    let lastFrame = 0;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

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

      lastFrame = 0;
      const tick = (now: number) => {
        if (!runningRef.current) return;

        controls?.update();
        if (!still) elapsed += lastFrame ? Math.min((now - lastFrame) / 1000, 0.1) : 0;
        lastFrame = now;

        // The globe sways instead of spinning, so both countries stay in view.
        const turn = VIEW_ROTATION + Math.sin(elapsed * 0.3) * 0.12;
        for (const part of [sphere, dots, cityGroup]) if (part) part.rotation.y = turn;

        // Out and back again: transfers go both ways.
        if (traveller && routeAt) {
          const trip = (elapsed / TRIP_SECONDS) % 2;
          const t = trip < 1 ? trip : 2 - trip;
          traveller.position.copy(routeAt(0.5 - 0.5 * Math.cos(Math.PI * t)));
        }

        for (const m of still ? [] : pulseMeshes) {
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
      });
    };

    const init = () => {
      container.innerHTML = "";

      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
      renderer.setSize(container.clientWidth, container.clientHeight, false);
      renderer.sortObjects = false;
      // The canvas holds 2x pixels on sharp screens; pin its box to the wrapper,
      // or the globe shows at twice its size there.
      Object.assign(renderer.domElement.style, { display: "block", width: "100%", height: "100%" });
      container.appendChild(renderer.domElement);

      scene = new THREE.Scene();

      camera = new THREE.PerspectiveCamera(
        40,
        container.clientWidth / container.clientHeight,
        1,
        3000
      );
      camera.position.set(20, 100, 540);
      camera.lookAt(0, 0, 0);

      scene.add(new THREE.AmbientLight(0xffffff, 0.6));
      const dir = new THREE.DirectionalLight(0xffffff, 1.0);
      dir.position.set(-3, 2, 5);
      scene.add(dir);

      controls = new OrbitControls(camera, renderer.domElement);
      controls.enableDamping = true;
      controls.dampingFactor = 0.05;
      controls.enableZoom = false;

      const isLargeScreen = window.innerWidth > 900;
      controls.enabled = isLargeScreen;

      if (isLargeScreen) {
        renderer.domElement.style.touchAction = "none";
      }

      const R = 180;

      sphere = new THREE.Mesh(
        new THREE.SphereGeometry(R - 0.5, 64, 64),
        new THREE.MeshBasicMaterial({ color: 0x173bc4, transparent: true, opacity: 0.96 })
      );
      sphere.renderOrder = 1;
      scene.add(sphere);

      const dotPositions = buildLandmaskDots(R + 0.8);

      const dotGeom = new THREE.BufferGeometry();
      dotGeom.setAttribute("position", new THREE.BufferAttribute(dotPositions, 3));

      dots = new THREE.Points(
        dotGeom,
        new THREE.PointsMaterial({
          color: 0xa9c4ff,
          size: 2.0,
          transparent: true,
          opacity: 0.95,
          depthTest: false,
        })
      );
      dots.renderOrder = 0;
      scene.add(dots);

      cityGroup = new THREE.Group();
      cityGroup.renderOrder = 2;
      scene.add(cityGroup);

      pulseMeshes = [];

      [TEHRAN, SYDNEY].forEach((city) => {
        const pos = latLngToVec3(city.lat, city.lng, R + 1.2);

        const cityDot = new THREE.Mesh(
          new THREE.SphereGeometry(5, 20, 20),
          new THREE.MeshBasicMaterial({ color: 0xffffff })
        );
        cityDot.position.copy(pos);
        cityGroup!.add(cityDot);

        const ring = new THREE.Mesh(
          new THREE.RingGeometry(5, 12, 40),
          new THREE.MeshBasicMaterial({
            color: 0x8fdcf5,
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

      // The route itself, as a row of short dashes.
      const from = latLngToVec3(TEHRAN.lat, TEHRAN.lng, R);
      const to = latLngToVec3(SYDNEY.lat, SYDNEY.lng, R);
      routeAt = (t) => routePoint(from, to, t, R + 1.2);
      const dashMaterial = new THREE.MeshBasicMaterial({ color: 0xffffff });
      for (let i = 0; i < ROUTE_DASHES; i++) {
        const start = (i + 0.22) / ROUTE_DASHES;
        const points = [0, 0.5, 1].map((part) => routeAt!(start + (part * 0.56) / ROUTE_DASHES));
        cityGroup.add(new THREE.Mesh(
          new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), 4, 1.3, 6, false),
          dashMaterial
        ));
      }

      traveller = new THREE.Mesh(
        new THREE.SphereGeometry(5, 20, 20),
        new THREE.MeshBasicMaterial({ color: 0x8fdcf5 })
      );
      traveller.position.copy(routeAt(0));
      cityGroup.add(traveller);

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
