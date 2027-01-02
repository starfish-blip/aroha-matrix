// Offscreen ping-pong framebuffer for 1+1=3 temporal knot accumulation
const QUAD_VERT = `#version 300 es
layout(location = 0) in vec2 aPos;
out vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

const DECAY_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uPrev;
uniform float uDecay;
out vec4 fragColor;
void main() {
  vec4 c = texture(uPrev, vUv);
  fragColor = vec4(c.rgb * uDecay, 1.0);
}`;

const PRESENT_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uTex;
out vec4 fragColor;
void main() {
  vec3 c = texture(uTex, vUv).rgb;
  // Subtle filmic tone curve so bright 1+1=3 knots do not hard-clip
  c = c / (vec3(1.0) + c * 0.65);
  fragColor = vec4(c, 1.0);
}`;

export class ArohaTrailBuffer {
  constructor(gl) {
    this.gl = gl;
    this.width = 0;
    this.height = 0;
    this.readIdx = 0;
    this.textures = [null, null];
    this.fbos = [null, null];
    this.quadVao = null;
    this.decayProg = null;
    this.presentProg = null;
    this.isReady = false;
    if (gl) this._initPrograms();
  }

  _compile(type, src) {
    const gl = this.gl;
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      throw new Error(gl.getShaderInfoLog(sh) || 'Trail shader compile error');
    }
    return sh;
  }

  _link(vs, fs) {
    const gl = this.gl;
    const p = gl.createProgram();
    gl.attachShader(p, this._compile(gl.VERTEX_SHADER, vs));
    gl.attachShader(p, this._compile(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(p) || 'Trail program link error');
    }
    return p;
  }

  _initPrograms() {
    const gl = this.gl;
    this.decayProg = this._link(QUAD_VERT, DECAY_FRAG);
    this.presentProg = this._link(QUAD_VERT, PRESENT_FRAG);
    this.uPrev = gl.getUniformLocation(this.decayProg, 'uPrev');
    this.uDecay = gl.getUniformLocation(this.decayProg, 'uDecay');
    this.uTex = gl.getUniformLocation(this.presentProg, 'uTex');

    const verts = new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]);
    this.quadVao = gl.createVertexArray();
    gl.bindVertexArray(this.quadVao);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
  }

  resize(w, h) {
    const gl = this.gl;
    if (!gl || w < 2 || h < 2) return;
    if (w === this.width && h === this.height && this.isReady) return;

    this.width = w;
    this.height = h;
    let allComplete = true;

    for (let i = 0; i < 2; i++) {
      if (this.textures[i]) gl.deleteTexture(this.textures[i]);
      if (this.fbos[i]) gl.deleteFramebuffer(this.fbos[i]);

      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

      const fbo = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);

      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
        allComplete = false;
      } else {
        gl.viewport(0, 0, w, h);
        gl.clearColor(0.02, 0.03, 0.05, 1.0);
        gl.clear(gl.COLOR_BUFFER_BIT);
      }

      this.textures[i] = tex;
      this.fbos[i] = fbo;
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.isReady = allComplete;
  }

  clear() {
    const gl = this.gl;
    if (!gl || !this.isReady) return;
    for (let i = 0; i < 2; i++) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbos[i]);
      gl.viewport(0, 0, this.width, this.height);
      gl.clearColor(0.02, 0.03, 0.05, 1.0);
      gl.clear(gl.COLOR_BUFFER_BIT);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  beginDecayPass(decay = 0.96) {
    const gl = this.gl;
    const writeIdx = 1 - this.readIdx;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbos[writeIdx]);
    gl.viewport(0, 0, this.width, this.height);
    gl.disable(gl.BLEND);
    gl.useProgram(this.decayProg);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.textures[this.readIdx]);
    gl.uniform1i(this.uPrev, 0);
    gl.uniform1f(this.uDecay, decay);
    gl.bindVertexArray(this.quadVao);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
    gl.bindVertexArray(null);
    return writeIdx;
  }

  bindWriteTarget(writeIdx) {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbos[writeIdx]);
    gl.viewport(0, 0, this.width, this.height);
  }

  presentToScreen(writeIdx) {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.width, this.height);
    gl.disable(gl.BLEND);
    gl.useProgram(this.presentProg);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.textures[writeIdx]);
    gl.uniform1i(this.uTex, 0);
    gl.bindVertexArray(this.quadVao);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
    gl.bindVertexArray(null);
    this.readIdx = writeIdx;
  }
}