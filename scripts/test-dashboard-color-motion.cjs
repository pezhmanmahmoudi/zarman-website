/* eslint-disable @typescript-eslint/no-require-imports -- Offline pointer and motion preference checks. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { test } = require("node:test");
const React = require("react");
const { dashboardHarness } = require("./helpers/dashboard-harness.cjs");

function descendants(tree, predicate) {
  const result = [];
  const visit = node => {
    if (!React.isValidElement(node)) return;
    if (predicate(node)) result.push(node);
    React.Children.forEach(node.props.children, visit);
  };
  visit(tree);
  return result;
}
const motion = new Proxy({}, { get: (_, name) => `motion.${name}` });

function magicHarness({ reduced = false, enabled = true } = {}) {
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
  const windowListeners = new Map(), documentListeners = new Map();
  const listenable = listeners => ({
    addEventListener: (name, callback) => listeners.set(name, callback),
    removeEventListener: (name, callback) => { if (listeners.get(name) === callback) listeners.delete(name); },
  });
  const document = { ...listenable(documentListeners), visibilityState: "visible" };
  Object.defineProperty(globalThis, "window", { configurable: true, value: listenable(windowListeners) });
  Object.defineProperty(globalThis, "document", { configurable: true, value: document });
  const values = [];
  let valueIndex = 0, boundsReads = 0;
  const useMotionValue = initial => {
    const index = valueIndex++;
    return values[index] ||= { value: initial, get() { return this.value; }, set(next) { this.value = next; }, jump(next) { this.value = next; } };
  };
  const h = dashboardHarness({ mocks: { "motion/react": {
    motion, useReducedMotion: () => reduced, useMotionValue,
    useSpring: source => useMotionValue(source.value),
    useMotionTemplate: (strings, ...parts) => ({ strings, parts }),
  } } });
  const { MagicCard } = h.load("components/ui/magic-card.tsx");
  let props = { motionEnabled: enabled, children: React.createElement("button", { type: "button" }, "View transfer") };
  const render = updates => {
    props = { ...props, ...updates };
    valueIndex = 0;
    return h.render(MagicCard, props);
  };
  const event = pointerType => ({
    pointerType, clientX: 120, clientY: 95,
    currentTarget: { getBoundingClientRect() { boundsReads++; return { left: 20, top: 30 }; } },
  });
  return {
    render, event, values, h, document, windowListeners, documentListeners,
    reduced(value) { reduced = value; },
    get boundsReads() { return boundsReads; },
    cleanup() {
      h.cleanup();
      if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow); else delete globalThis.window;
      if (originalDocument) Object.defineProperty(globalThis, "document", originalDocument); else delete globalThis.document;
    },
  };
}

test("Magic Card keeps real controls on a light surface and tracks only mouse pointers", () => {
  const h = magicHarness();
  try {
    const events = [];
    const tree = h.render({ onPointerMove: event => events.push(event.pointerType), contentClassName: "p-6", "aria-label": "Current transfer" });
    assert.equal(tree.props["aria-label"], "Current transfer");
    assert.equal(tree.props["data-magic-motion"], "on");
    assert.match(tree.props.className, /bg-white/);
    assert.doesNotMatch(tree.props.className, /dark:/);
    assert.equal(descendants(tree, node => node.type === "button")[0].props.children, "View transfer");
    const overlay = descendants(tree, node => node.type === "motion.div" && node.props["aria-hidden"] === "true")[0];
    assert.match(overlay.props.className, /pointer-events-none/);
    for (const type of ["touch", "pen"]) tree.props.onPointerMove(h.event(type));
    assert.equal(h.boundsReads, 0, "Touch gestures must not read layout or trigger spring tracking");
    assert.equal(h.values[2].value, 0);
    tree.props.onPointerMove(h.event("mouse"));
    assert.equal(h.boundsReads, 1);
    assert.deepEqual(h.values.slice(0, 3).map(value => value.value), [100, 65, 1]);
    assert.deepEqual(events, ["touch", "pen", "mouse"], "Consumer pointer handlers remain intact");
    tree.props.onPointerLeave(h.event("mouse"));
    assert.equal(h.values[2].value, 0);
    assert.deepEqual(h.values.slice(0, 2).map(value => value.value), [100, 65], "the glow fades out where the pointer left");
  } finally { h.cleanup(); }
});

test("pause and system reduced motion remove Magic Card lighting without removing its content", () => {
  for (const options of [{ enabled: false }, { reduced: true }, { reduced: null }]) {
    const h = magicHarness(options);
    try {
      const tree = h.render(); h.h.effects();
      assert.equal(tree.props["data-magic-motion"], "off");
      assert.equal(descendants(tree, node => node.type === "motion.div").length, 0);
      tree.props.onPointerMove(h.event("mouse"));
      assert.equal(h.boundsReads, 0);
      assert.equal(descendants(tree, node => node.type === "button").length, 1);
      assert.equal(h.windowListeners.size + h.documentListeners.size, 0);
    } finally { h.cleanup(); }
  }
  const h = magicHarness();
  try {
    h.render().props.onPointerMove(h.event("mouse"));
    assert.equal(h.values[2].value, 1);
    h.render({ motionEnabled: false }); h.h.effects();
    assert.equal(h.values[2].value, 0, "Pausing clears an already visible glow");
  } finally { h.cleanup(); }
});

test("Magic Card clears stale lighting on background or blur and removes listeners on unmount", () => {
  const h = magicHarness();
  try {
    let tree = h.render({ mode: "orb" }); h.h.effects();
    tree.props.onPointerEnter(h.event("mouse"));
    assert.equal(h.values[2].value, 1);
    h.document.visibilityState = "hidden";
    h.documentListeners.get("visibilitychange")();
    assert.equal(h.values[2].value, 0);
    assert.ok(h.values[3].value < 0 && h.values[4].value < 0, "Orb springs jump offscreen immediately");
    h.document.visibilityState = "visible";
    tree.props.onPointerEnter(h.event("mouse"));
    h.windowListeners.get("blur")();
    assert.equal(h.values[2].value, 0);
    h.h.cleanup();
    assert.equal(h.windowListeners.size + h.documentListeners.size, 0);
  } finally { h.cleanup(); }
});

test("the light goes out while the page scrolls under a still mouse, and returns with the next move", async () => {
  const h = magicHarness();
  try {
    const tree = h.render(); h.h.effects();
    tree.props.onPointerMove(h.event("mouse"));
    assert.equal(h.values[2].value, 1);
    h.windowListeners.get("scroll")();
    assert.equal(h.values[2].value, 0);
    const reads = h.boundsReads;
    tree.props.onPointerEnter(h.event("mouse")); tree.props.onPointerMove(h.event("mouse"));
    assert.equal(h.values[2].value, 0); assert.equal(h.boundsReads, reads, "cards passing under the mouse are not measured or lit");
    await new Promise(resolve => setTimeout(resolve, 200));
    tree.props.onPointerMove(h.event("mouse"));
    assert.equal(h.values[2].value, 1);
  } finally { h.cleanup(); }
});

test("dashboard pointer lighting is restored but forms can opt out independently of Lottie motion", () => {
  for (const reduced of [false, true, null]) for (const enabled of [true, false]) {
    const h = dashboardHarness({ mocks: {
      "framer-motion": { useReducedMotion: () => reduced },
      "./DashboardMotion": { useDashboardMotion: () => enabled },
      "@/components/ui/magic-card": { MagicCard: () => null },
    } });
    const { DashboardMagicCard } = h.load("components/dashboard/dashboard-ui.tsx");
    for (const props of [{}, { motionEnabled: false }, { pointerEffect: false }]) {
      const tree = h.render(DashboardMagicCard, { ...props, tone: "amber", children: "Payment details", replayLottieOnHover: true });
      assert.equal(tree.props.motionEnabled, enabled && reduced === false && props.motionEnabled !== false && props.pointerEffect !== false);
      assert.equal(tree.props.pointerEffect, undefined, "do not leak custom props to the DOM");
      assert.equal(tree.props.children.props.children, "Payment details");
      assert.equal(tree.props["data-card-tone"], "amber");
    }
    h.cleanup();
  }
});

test("dashboard lighting retains the original palette and spread with slightly softer intensity", () => {
  const h = dashboardHarness({ mocks: {
    "framer-motion": { useReducedMotion: () => false },
    "./DashboardMotion": { useDashboardMotion: () => true },
    "@/components/ui/magic-card": { MagicCard: () => null },
  } });
  const { DashboardMagicCard } = h.load("components/dashboard/dashboard-ui.tsx");
  const { dashboardPalette } = h.load("lib/dashboard/palette.ts");
  for (const [tone, colors] of Object.entries(dashboardPalette)) {
    const { props } = h.render(DashboardMagicCard, { tone });
    assert.equal(props.mode, "gradient");
    assert.equal(props.gradientSize, 260);
    assert.equal(props.gradientOpacity, .20);
    assert.equal(props.edgeOpacity, .10);
    assert.equal(props.gradientColor, colors.glow);
    assert.equal(props.gradientFrom, colors.accent);
    assert.equal(props.gradientTo, colors.glow);
  }
  h.cleanup();
});

test("Aurora greeting keeps one accessible name and seven-second colour motion without moving letters", () => {
  for (const reduced of [false, true, null]) {
    const h = dashboardHarness({ mocks: { "framer-motion": { useReducedMotion: () => reduced } } });
    const { AuroraText } = h.load("components/ui/aurora-text.tsx");
    for (const name of ["Helloooo, Alex", "\u0633\u0644\u0627\u0645\u060c \u067e\u0698\u0645\u0627\u0646"]) {
      const tree = h.render(AuroraText.type, { children: name });
      const accessible = descendants(tree, node => node.props.className === "sr-only");
      const decorated = descendants(tree, node => node.props["aria-hidden"] === "true")[0];
      assert.equal(accessible.length, 1); assert.equal(accessible[0].props.children, name);
      assert.equal(decorated.props.children, name);
      assert.equal(decorated.props.style.animationDuration, "7s");
      assert.equal(decorated.props.style.animationName, reduced === false ? undefined : "none");
      const paused = h.render(AuroraText.type, { children: name, motionEnabled: false });
      assert.equal(descendants(paused, node => node.props["aria-hidden"] === "true")[0].props.style.animationName, "none");
    }
  }
  const css = fs.readFileSync("app/globals.css", "utf8");
  assert.match(css, /--animate-aurora:\s*aurora 7s ease-in-out 1 both/);
  const keyframes = css.slice(css.indexOf("@keyframes aurora"));
  assert.doesNotMatch(keyframes, /transform:\s*(?:rotate|scale)/);
});

function orbitHarness({ dashboardMotion = true, reduced = false, visible = true } = {}) {
  const h = dashboardHarness({ mocks: {
    react: { ...React, useId: () => "orbit-fixture", useRef: initial => ({ current: initial }) },
    "framer-motion": { motion, useReducedMotion: () => reduced, useInView: () => visible },
    "./DashboardMotion": { useDashboardMotion: () => dashboardMotion },
  } });
  const { default: TransferBrandMotif } = h.load("components/dashboard/TransferBrandMotif.tsx");
  const render = props => {
    const tree = h.render(TransferBrandMotif, { locale: "en", ...props });
    const orbit = tree.props.children;
    return { tree, orbit, art: h.render(orbit.type, orbit.props) };
  };
  return { render, visible(value) { visible = value; } };
}

test("the circular logo runs one flourish within seven seconds when visible and only stage, process or loading changes reset its key", () => {
  const h = orbitHarness({ visible: false });
  const hidden = h.render({ stage: 1, replayKey: "ZE19345" });
  assert.equal(hidden.art.props["data-orbit-motion"], "still");
  h.visible(true);
  const first = h.render({ stage: 1, replayKey: "ZE19345" });
  assert.equal(first.art.props["data-orbit-motion"], "playing");
  assert.equal(first.tree.props["data-duration"], 7);
  const animated = descendants(first.art, node => String(node.type).startsWith("motion."));
  assert.ok(animated.length > 0);
  for (const node of animated) {
    const { duration, delay = 0, repeat } = node.props.transition;
    assert.ok(duration > 0 && duration + delay <= 7, "the intro flourish settles within the seven-second budget");
    assert.equal(repeat, undefined);
  }
  // Loading is the only state allowed to loop.
  const loading = h.render({ stage: 1, replayKey: "ZE19345", loading: true });
  assert.equal(loading.art.props["data-orbit-motion"], "loading");
  assert.ok(descendants(loading.art, node => String(node.type).startsWith("motion.")).every(node => node.props.transition.repeat === Infinity));
  assert.notEqual(first.orbit.key, loading.orbit.key);
  assert.equal(first.orbit.key, h.render({ stage: 1, replayKey: "ZE19345" }).orbit.key);
  assert.notEqual(first.orbit.key, h.render({ stage: 2, replayKey: "ZE19345" }).orbit.key);
  assert.notEqual(first.orbit.key, h.render({ stage: 1, replayKey: "ZE88495" }).orbit.key);
  assert.equal(first.tree.props.dir, "ltr");
  assert.equal(first.tree.props["aria-hidden"], "true");
  const logo = descendants(first.art, node => node.props.src === "/images/brand/zarman-mark.svg");
  assert.equal(logo.length, 1);
  assert.equal(logo[0].props.style.transform, "none");
  assert.equal(logo[0].props.alt, "");
});

test("logo motion is decorative and respects every pause preference while retaining the original mark", () => {
  for (const options of [{ dashboardMotion: false }, { reduced: true }, { reduced: null }]) {
    const h = orbitHarness(options), { art } = h.render({ motionEnabled: true });
    assert.equal(art.props["data-orbit-motion"], "still");
    for (const node of descendants(art, node => String(node.type).startsWith("motion."))) assert.equal(node.props.transition.duration, 0);
    assert.equal(descendants(art, node => node.props.src === "/images/brand/zarman-mark.svg").length, 1);
  }
  for (const props of [{ motionEnabled: false }, { quiet: true }]) assert.equal(orbitHarness().render(props).art.props["data-orbit-motion"], "still");
  for (const [stage, safe] of [[-1, 0], [99, 4], [NaN, 0]]) assert.equal(orbitHarness().render({ stage }).tree.props["data-stage"], safe);
});

test("Persian monetary drafts use proper separators and round-trip without changing quoted values", () => {
  const { dashboardNumber, normaliseAmountDigits, localiseAmountDraft } = dashboardHarness().load("lib/dashboard/numbers.ts");
  assert.equal(dashboardNumber(104650000,"fa"),"۱۰۴٬۶۵۰٬۰۰۰");
  assert.equal(dashboardNumber(1000.05,"fa",2),"۱٬۰۰۰.۰۵");
  assert.equal(localiseAmountDraft("1,000.05","fa"),"۱٬۰۰۰.۰۵");
  assert.equal(localiseAmountDraft("۱٬۰۰۰٫۰۵","en"),"1,000.05");
  assert.equal(localiseAmountDraft("0.","fa"),"۰.");
  assert.equal(localiseAmountDraft("0.0","fa"),"۰.۰");
  assert.equal(localiseAmountDraft("","fa"),"");
  assert.equal(localiseAmountDraft("1.2.3","fa"),"1.2.3");
  for (const amount of [0,0.01,1.05,999.99,1000.05,104650000]) for(const locale of ["en","fa"]) {
    assert.equal(Number(normaliseAmountDigits(dashboardNumber(amount,locale,2))),amount);
  }
  assert.equal(normaliseAmountDigits("١٬٠٠٠٫٠٥"),"1000.05");
  assert.equal(normaliseAmountDigits("۱۰۴،۶۵۰،۰۰۰"),"104650000");
  assert.equal(localiseAmountDraft("۱٬۲۱۲٫۲۵","fa"),"۱٬۲۱۲.۲۵");
  assert.equal(localiseAmountDraft("1,212.50","fa"),"۱٬۲۱۲.۵۰");
  const { formatLocalizedNumber } = dashboardHarness().load("lib/numbers.ts");
  const { requestMoney, requestRate } = dashboardHarness().load("components/requests/request-labels.ts");
  for (const [locale, number] of [["fa", "۱٬۲۱۲.۲۵"], ["en", "1,212.25"]]) {
    assert.equal(formatLocalizedNumber(1212.25,locale),number);
    assert.equal(requestMoney(1212.25,"AUD",locale),`${number} AUD`);
    assert.equal(requestRate(1212.25,locale),`${number} ${locale === "fa" ? "تومان" : "Toman"}`);
  }
});

test("Persian number display does not localise English Gregorian audit dates or bank identifiers", () => {
  const h=dashboardHarness();
  const {requestDate}=h.load("components/requests/request-labels.ts");
  const at="2026-09-15T01:20:00Z";
  assert.equal(requestDate(at,"fa"),requestDate(at,"en"));
  assert.match(requestDate(at,"fa"),/2026/);
  // Bank-input validation has its own string-preserving normalization path.
  const source=fs.readFileSync("components/dashboard/RecipientModal.tsx","utf8");
  assert.doesNotMatch(source,/localiseAmountDraft/);
});

test("halo beams fade radially before the canvas edge instead of clipping a broad glow", () => {
  const {tree,art}=orbitHarness().render({stage:2});
  assert.doesNotMatch(tree.props.className,/overflow-hidden/);
  assert.match(art.props.className,/aspect-\[4\/3\]/);
  const beam=descendants(art,node=>node.props.style?.maskImage)[0];
  assert.match(beam.props.style.maskImage,/radial-gradient.*transparent 70%/);
  assert.equal(beam.props.style.WebkitMaskImage,beam.props.style.maskImage);
});
