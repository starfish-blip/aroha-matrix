import { packTelemetryFrame } from "./aroha_telemetry_ubo.js";

const DEFAULT_STREAM_URL = "http://100.64.150.117:8000/api/v1/portal/telemetry/stream";

export function connectArohaTelemetryStream({
  url = DEFAULT_STREAM_URL,
  onFrame = null,
  onStatus = null,
  maxBackoffMs = 15000,
} = {}) {
  let es = null;
  let retryMs = 1000;
  let retryTimer = null;
  let closed = false;

  const setStatus = (state, detail = "") => {
    if (typeof onStatus === "function") onStatus(state, detail);
  };

  const connect = () => {
    if (closed) return;
    setStatus("connecting", url);

    es = new EventSource(url);

    es.onopen = () => {
      retryMs = 1000;
      setStatus("open", url);
    };

    es.addEventListener("telemetry", (event) => {
      try {
        const frame = JSON.parse(event.data);
        packTelemetryFrame(frame);
        if (typeof onFrame === "function") onFrame(frame);
      } catch (err) {
        setStatus("parse_error", String(err));
      }
    });

    es.onerror = () => {
      if (es) {
        es.close();
        es = null;
      }
      if (closed) return;
      setStatus("reconnecting", `retry in ${retryMs}ms`);
      retryTimer = setTimeout(() => {
        retryMs = Math.min(retryMs * 2, maxBackoffMs);
        connect();
      }, retryMs);
    };
  };

  connect();

  return {
    close() {
      closed = true;
      if (retryTimer) clearTimeout(retryTimer);
      if (es) {
        es.close();
        es = null;
      }
      setStatus("closed");
    },
  };
}