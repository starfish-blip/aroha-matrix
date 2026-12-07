const WheelOverlay = require("../public/js/wheel_overlay.js");

describe("AROHA Wheel Overlay Module", () => {
  test("computeWheelGeometry respects safe-area insets and returns concentric radii", () => {
    const geom = WheelOverlay.computeWheelGeometry(390, 844, {
      top: 47,
      right: 0,
      bottom: 34,
      left: 0
    });

    expect(geom.cx).toBe(195);
    expect(geom.cy).toBeCloseTo(428.5, 1);
    expect(geom.outerRadius).toBeGreaterThan(100);
    expect(geom.camelotRadius).toBeLessThan(geom.maramatakaRadius);
    expect(geom.spectrumRadius).toBeLessThan(geom.camelotRadius);
  });

  test("drawWheelOverlay renders rings and clears when hidden", () => {
    const calls = { clearRect: 0, arc: 0, fillText: 0 };
    const ctx = {
      save: () => {},
      restore: () => {},
      clearRect: () => { calls.clearRect++; },
      beginPath: () => {},
      arc: () => { calls.arc++; },
      stroke: () => {},
      fill: () => {},
      fillText: () => { calls.fillText++; }
    };

    const geom = WheelOverlay.drawWheelOverlay(ctx, 800, 600, { visible: true });
    expect(geom).not.toBeNull();
    expect(calls.clearRect).toBe(1);
    expect(calls.arc).toBeGreaterThan(12);
    expect(calls.fillText).toBeGreaterThan(12);

    const hidden = WheelOverlay.drawWheelOverlay(ctx, 800, 600, { visible: false });
    expect(hidden).toBeNull();
    expect(calls.clearRect).toBe(2);
  });

  test("mount binds canvas, updates options, and cleans up", () => {
    document.body.innerHTML = '<canvas id="wheelOverlay"></canvas>';
    const instance = WheelOverlay.mount("wheelOverlay");
    expect(instance).not.toBeNull();

    const updated = instance.setOptions({ showCamelot: false, opacity: 0.5 });
    expect(updated).not.toBeNull();
    expect(instance.state.showCamelot).toBe(false);
    expect(instance.state.opacity).toBe(0.5);

    instance.destroy();
  });
});