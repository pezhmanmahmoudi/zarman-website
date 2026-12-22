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

test("dashboard cards keep their colours and content but have no light that follows the mouse", () => {
  const h = dashboardHarness({ mocks: { "framer-motion": { useReducedMotion: () => false }, "./DashboardMotion": { useDashboardMotion: () => true } } });
  const { DashboardMagicCard } = h.load("components/dashboard/dashboard-ui.tsx");
  const { dashboardPalette } = h.load("lib/dashboard/palette.ts");
  for (const [tone, colors] of Object.entries(dashboardPalette)) {
    const tree = h.render(DashboardMagicCard, { tone, "aria-label": "Current transfer", contentClassName: "p-0", children: React.createElement("button", { type: "button" }, "View transfer") });
    assert.equal(tree.type, "div"); assert.equal(tree.props["data-card-tone"], tone); assert.equal(tree.props["aria-label"], "Current transfer");
    assert.equal(tree.props.style.borderColor, colors.border); assert.ok(tree.props.style.background.includes(colors.soft));
    assert.equal(tree.props.onPointerMove, undefined, "nothing runs while the mouse moves over a card");
    assert.equal(React.Children.count(tree.props.children), 1, "no decorative layer above or below the content");
    assert.equal(descendants(tree, node => node.type === "button")[0].props.children, "View transfer");
    assert.equal(tree.props.motionEnabled, undefined); assert.equal(tree.props.replayLottieOnHover, undefined);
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
