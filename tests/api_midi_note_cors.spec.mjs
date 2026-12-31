import { test, expect } from "@playwright/test";

const FASTAPI_ENDPOINT = "http://127.0.0.1:8000/api/midi-note";
const LOCAL_ORIGINS = [
  "http://127.0.0.1:8080",
  "http://localhost:8080",
  "http://127.0.0.1:3013",
  "http://localhost:3013",
];

for (const origin of LOCAL_ORIGINS) {
  test(`OPTIONS /api/midi-note allows CORS preflight from ${origin}`, async ({ request }) => {
    const res = await request.fetch(FASTAPI_ENDPOINT, {
      method: "OPTIONS",
      headers: {
        Origin: origin,
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "content-type",
      },
    });

    expect(res.status(), `Preflight status for ${origin}`).toBe(200);
    const headers = res.headers();
    const acao = headers["access-control-allow-origin"];
    expect(
      acao === origin || acao === "*",
      `Expected access-control-allow-origin to match ${origin} or *, got: ${acao}`
    ).toBeTruthy();

    const acam = (headers["access-control-allow-methods"] || "").toUpperCase();
    expect(acam, `Expected POST in access-control-allow-methods, got: ${acam}`).toContain("POST");
  });
}