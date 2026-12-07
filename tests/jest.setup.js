// Jest DOM & browser API mocks for AROHA Wheel Overlay tests
if (!global.ResizeObserver) {
  global.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

if (typeof HTMLCanvasElement !== "undefined") {
  HTMLCanvasElement.prototype.getContext = HTMLCanvasElement.prototype.getContext || function () {
    return {
      save: () => {},
      restore: () => {},
      clearRect: () => {},
      beginPath: () => {},
      arc: () => {},
      stroke: () => {},
      fill: () => {},
      fillText: () => {},
      setTransform: () => {},
      scale: () => {},
      translate: () => {}
    };
  };
}