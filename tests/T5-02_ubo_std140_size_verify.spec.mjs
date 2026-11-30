import fs from "node:fs";
import path from "node:path";
import { test, expect } from "@playwright/test";

test("ArohaTelemetryUBO std140 block compiles to exactly 48 bytes in WebGL2", async ({ page }) => {
  const fragSource = fs.readFileSync(
    path.resolve("public/shaders/aroha_chladni_ubo.frag"),
    "utf8"
  );

  await page.setContent("<canvas id='gl' width='64' height='64'></canvas>");

  const result = await page.evaluate((fragSrc) => {
    const canvas = document.getElementById("gl");
    const gl = canvas.getContext("webgl2");
    if (!gl) return { error: "WebGL2 context unavailable" };

    const vertSrc = `#version 300 es
precision highp float;
const vec2 POS[3] = vec2[3](vec2(-1.0, -1.0), vec2(3.0, -1.0), vec2(-1.0, 3.0));
out vec2 v_uv;
void main() {
  vec2 p = POS[gl_VertexID];
  v_uv = p * 0.5 + 0.5;
  gl_Position = vec4(p, 0.0, 1.0);
}`;

    const compile = (type, src) => {
      const sh = gl.createShader(type);
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        throw new Error(gl.getShaderInfoLog(sh) || "Shader compile failed");
      }
      return sh;
    };

    const program = gl.createProgram();
    gl.attachShader(program, compile(gl.VERTEX_SHADER, vertSrc));
    gl.attachShader(program, compile(gl.FRAGMENT_SHADER, fragSrc));
    gl.linkProgram(program);

    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      return { error: gl.getProgramInfoLog(program) || "Program link failed" };
    }

    const blockIndex = gl.getUniformBlockIndex(program, "ArohaTelemetryUBO");
    if (blockIndex === gl.INVALID_INDEX) {
      return { error: "ArohaTelemetryUBO not found" };
    }

    const blockSize = gl.getActiveUniformBlockParameter(
      program,
      blockIndex,
      gl.UNIFORM_BLOCK_DATA_SIZE
    );
    const activeUniforms = gl.getActiveUniformBlockParameter(
      program,
      blockIndex,
      gl.UNIFORM_BLOCK_ACTIVE_UNIFORMS
    );

    return { blockIndex, blockSize, activeUniforms };
  }, fragSource);

  expect(result.error).toBeUndefined();
  expect(result.blockSize).toBe(48);
  expect(result.activeUniforms).toBe(3);
});