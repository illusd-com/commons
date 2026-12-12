'use client';

import { useEffect, useRef } from 'react';

/** Field + band from floschu/distortion-waves WaveShaders.kt (AGSL), rewritten as WebGL2. */
const FRAG = `#version 300 es
precision highp float;
uniform vec2 uOrigin;
uniform float uSpine, uRadius, uSquash, uTime, uEnergy, uSwell, uGlow, uUnit;
uniform vec2 uSize;
out vec4 outColor;
const float PI = 3.14159265;
float fieldD(vec2 p, out vec2 n) {
  vec2 raw = p - uOrigin;
  vec2 q = raw;
  float mx = q.x * uSquash;
  vec2 v = vec2(max(abs(mx) - uSpine, 0.0), q.y);
  float l = max(length(v), 1e-3);
  vec2 grad = vec2(v.x * sign(q.x) * uSquash, v.y) / l;
  float g = max(length(grad), 1e-3);
  float s = mx * 0.0058;
  float bend = 0.62 * sin(s + uTime * 1.1) + 0.38 * sin(s * 2.1 - uTime * 1.5 + 1.7);
  n = grad / g;
  return (l - uRadius) / g + uSwell * bend;
}
vec3 palette(float u) {
  vec3 colors[7];
  colors[0] = vec3(1.0, 0.788, 0.082);
  colors[1] = vec3(0.494, 0.769, 1.0);
  colors[2] = vec3(0.706, 0.157, 0.902);
  colors[3] = vec3(0.922, 0.392, 0.627);
  colors[4] = vec3(1.0, 0.690, 0.478);
  colors[5] = vec3(0.604, 0.627, 1.0);
  colors[6] = vec3(0.498, 0.851, 0.933);
  float x = fract(u) * 7.0;
  int i = int(floor(x));
  float m = fract(x);
  m = m * m * (3.0 - 2.0 * m);
  return mix(colors[i], colors[(i + 1) % 7], m);
}
void main() {
  vec2 p = gl_FragCoord.xy / uUnit;
  vec2 n;
  float d = fieldD(p, n);
  float lead = 130.0;
  float tail = 300.0;
  float bandA = 0.0;
  if (uGlow > 0.0 && d < lead) {
    if (d >= 0.0) {
      float k = 1.0 - d / lead;
      bandA = k * k * k * (k * (k * 6.0 - 15.0) + 10.0);
    } else {
      bandA = pow(1.0 - clamp(-d / tail, 0.0, 1.0), 2.3);
    }
    bandA *= uGlow * 0.92 * uEnergy;
  }
  if (bandA < 0.004) { outColor = vec4(0.0); return; }
  float along = (p.x - uOrigin.x) * 0.0068;
  vec3 rgb = palette(0.62 + along * 0.2 + uTime * 0.13 + d * 0.0015);
  outColor = vec4(rgb, bandA);
}
`;

export function DistortionWave({ play }: { play: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (!play) return;
    const canvas = ref.current;
    if (!canvas) return;
    const gl = canvas.getContext('webgl2', { premultipliedAlpha: true, alpha: true });
    if (!gl) return;
    const vs = gl.createShader(gl.VERTEX_SHADER)!;
    gl.shaderSource(vs, `#version 300 es
in vec2 a; void main(){ gl_Position = vec4(a,0.0,1.0); }`);
    gl.compileShader(vs);
    const fs = gl.createShader(gl.FRAGMENT_SHADER)!;
    gl.shaderSource(fs, FRAG);
    gl.compileShader(fs);
    const prog = gl.createProgram()!;
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return;
    gl.useProgram(prog);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, 'a');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    const start = performance.now();
    let frame = 0;
    const draw = (now: number) => {
      const t = Math.min(1, (now - start) / 1800);
      const w = canvas.clientWidth * devicePixelRatio;
      const h = canvas.clientHeight * devicePixelRatio;
      canvas.width = w;
      canvas.height = h;
      gl.viewport(0, 0, w, h);
      const unit = devicePixelRatio;
      gl.uniform2f(gl.getUniformLocation(prog, 'uOrigin'), w / unit / 2, 80);
      gl.uniform1f(gl.getUniformLocation(prog, 'uSpine'), 40 * (1 - t));
      gl.uniform1f(gl.getUniformLocation(prog, 'uRadius'), 20 + t * (h / unit));
      gl.uniform1f(gl.getUniformLocation(prog, 'uSquash'), 1 + 0.4 * Math.min(1, t * 2));
      gl.uniform1f(gl.getUniformLocation(prog, 'uTime'), t * 2);
      gl.uniform1f(gl.getUniformLocation(prog, 'uEnergy'), Math.sin(Math.min(1, t) * Math.PI));
      gl.uniform1f(gl.getUniformLocation(prog, 'uSwell'), 22 * t);
      gl.uniform1f(gl.getUniformLocation(prog, 'uGlow'), 1 - t);
      gl.uniform1f(gl.getUniformLocation(prog, 'uUnit'), unit);
      gl.uniform2f(gl.getUniformLocation(prog, 'uSize'), w / unit, h / unit);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      if (t < 1) frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [play]);
  return <canvas ref={ref} aria-hidden style={{ position: 'fixed', inset: 0, width: '100%', height: '100%', pointerEvents: 'none', zIndex: 5 }} />;
}
