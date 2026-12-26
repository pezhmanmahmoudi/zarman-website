/*
 * The site's silk wrapped into a ball: four satin ribbons around a sphere, shaded as cloth.
 * One WebGL2 triangle, no libraries. SilkOrbCanvas draws the services' glass ball with it,
 * SmallSilkOrb the chat's.
 */

export type Rgb = [number, number, number];

/** `clear`: silk right up to the edge, with no glass around it, for the chat's small ball. */
const fragmentShader = (clear: boolean) => `#version 300 es
${clear ? "#define CLEAR\n" : ""}precision highp float;
out vec4 o;
uniform vec2 uRes;
uniform float uTime;
uniform vec3 uTone;   // colour of the service being looked at
uniform float uLive;  // 0 = the silk's own colours, 1 = that service's colour
uniform vec2 uLook;   // where the pointer is, -1 to 1

const vec3 CYAN = vec3(0.024, 0.714, 0.831);
const vec3 INDIGO = vec3(0.310, 0.275, 0.898);
const vec3 FUCHSIA = vec3(0.753, 0.149, 0.827);
const vec3 ROSE = vec3(0.992, 0.643, 0.686);
const vec3 LIGHT = vec3(-0.477, 0.649, 0.592);
const float CORE = 0.94; // the silk's radius inside the glass

float h1(float n) { return fract(sin(n * 127.1 + 31.7) * 43758.5453); }
float vn(float x) {
  float i = floor(x), f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(h1(i), h1(i + 1.0), f);
}
// Strands finer than two or three screen pixels would only shimmer: fade them out.
float strand(float x, float freq, float offset, float perPixel) {
  return mix(vn(x * freq + offset), 0.5, smoothstep(0.26, 0.50, freq * perPixel));
}
vec3 palette(float t) {
  t = clamp(t, 0.0, 1.0);
  vec3 one = t < 0.5 ? mix(uTone * uTone * vec3(0.86, 0.80, 0.96), uTone, t * 2.0)
                     : mix(uTone, mix(uTone, vec3(1.0), 0.62), t * 2.0 - 1.0);
  float s = t * 2.9999, f = fract(s);
  f = f * f * (3.0 - 2.0 * f);
  vec3 all = s < 1.0 ? mix(CYAN, INDIGO, f) : s < 2.0 ? mix(INDIGO, FUCHSIA, f) : mix(FUCHSIA, ROSE, f);
  return mix(all, one, uLive * 0.86);
}
mat2 turn(float a) { float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }

// One satin ribbon; returns premultiplied colour.
vec4 ribbon(vec2 p, float ph, float width, float c0, float c1, float px) {
  float y = p.x, T = uTime;
  float mid = 0.26 * sin(y * 1.6 + ph * 0.8 + T * 0.30) + 0.08 * sin(y * 3.4 - ph * 1.3 - T * 0.41);
  float w = width * (0.62 + 0.38 * sin(y * 1.5 + ph * 2.1 - T * 0.27)) + 0.02;
  float t = (p.y - mid) / w * 0.5 + 0.5;
  if (t < 0.0 || t > 1.0) return vec4(0.0);

  float u = t + 0.03 * sin(y * 5.0 + ph + T * 0.4), cpp = px / (2.0 * w);
  float s = 0.50 * strand(u, 26.0, ph * 9.0, cpp) + 0.32 * strand(u, 64.0, ph * 3.0, cpp) + 0.18 * strand(u, 140.0, ph * 5.0, cpp);
  float fold = 0.5 + 0.5 * cos(t * 6.6 + ph + y * 2.2 - T * 0.5);

  vec3 col = palette(mix(c0, c1, t) + 0.10 * sin(y * 1.4 + ph - T * 0.2) + 0.05 * (s - 0.5));
  col *= 1.0 + 0.55 * (s - 0.5);
  col = mix(col, col * col, 0.35 * (1.0 - fold));
  col = mix(col, vec3(1.0), 0.42 * pow(fold, 5.0) + 0.25 * pow(s, 6.0));
  float edge = 0.012 / w;
  col = mix(col, vec3(1.0), 0.7 * exp(-0.6 * t / edge)); // the lit edge of the cloth
  float a = 0.97 * smoothstep(0.0, edge, t) * (1.0 - smoothstep(0.65, 1.0, t));
  return vec4(col * a, a);
}

void main() {
  vec2 p = (gl_FragCoord.xy * 2.0 - uRes) / uRes * 1.01;
  float R = length(p), px = 2.02 / uRes.x;
  if (R > 1.0 + px) { o = vec4(0.0); return; }
  vec2 dir = p / max(R, 1e-4);

  // The glass shell bends the silk back on itself at the outline.
#ifdef CLEAR
  float r = min(R, 0.999);
#else
  float r = R < CORE ? R / CORE : max(0.0, 1.0 - (R / CORE - 1.0) * 4.2);
#endif
  float z = sqrt(max(0.0, 1.0 - r * r));
  vec2 w = dir * asin(r) * 0.86 + uLook * 0.10 * z;
  float wrap = px * 0.95 / max(z, 0.12);

  vec3 col = mix(palette(dot(w, vec2(0.34, -0.38)) + 0.44 + 0.06 * sin(w.x * 2.4 - w.y * 1.8 + uTime * 0.23)), vec3(1.0), 0.22);
  for (int i = 0; i < 4; i++) {
    float k = float(i) / 3.0;
    vec2 u = turn(-0.66 + 0.10 * sin(uTime * 0.13 + k * 2.4)) * w + vec2(0.0, 0.62 - 1.24 * k) + uLook * (k - 0.3) * 0.12;
    vec4 cloth = ribbon(u, 0.9 + k * 3.1, mix(0.62, 0.46, k), 0.60 * k, mix(0.44, 1.0, k), wrap);
    col = cloth.rgb + col * (1.0 - cloth.a);
  }

  // Round it: deeper away from the light, softer towards it.
  float lit = dot(vec3(dir * r, z), LIGHT);
  col = mix(col * col * mix(vec3(0.62, 0.52, 0.88), vec3(0.82), uLive), col, smoothstep(-0.75, 0.42, lit));
  col = mix(col, vec3(1.0), 0.42 * pow(smoothstep(0.25, 1.0, lit), 2.0));
  col = mix(col, col * col, 0.25 * (1.0 - uLive));

  vec3 n = vec3(p, sqrt(max(0.0, 1.0 - R * R)));
  float top = smoothstep(-0.5, 0.9, dot(n, LIGHT));
#ifdef CLEAR
  // The edge turns away from the eye: the silk's own colour, deeper, never a line.
  float away = smoothstep(0.62, 1.0, R);
  col = mix(col, col * mix(vec3(0.50, 0.42, 0.86), vec3(0.94, 0.92, 1.0), top), away * away);
  float window = smoothstep(0.62, 1.0, dot(n, vec3(-0.425, 0.780, 0.460)));
  col = mix(col, vec3(1.0), 0.62 * window * window);
  float bounce = pow(max(0.0, dot(n, vec3(0.505, -0.808, 0.303))), 9.0);
  col = mix(col, vec3(1.0, 0.72, 0.90), 0.42 * bounce);
#else
  // The glass: a pale shell, one bright line inside its edge, a tinted outline.
  vec3 shade = mix(vec3(0.62, 0.58, 0.98), uTone, uLive * 0.5);
  col = mix(col, mix(shade, vec3(0.97, 0.97, 1.0), top), 0.50 * smoothstep(CORE - 0.015, CORE + 0.03, R));
  col = mix(col, vec3(1.0), exp(-pow((R - 0.972) / 0.013, 2.0)) * mix(0.25, 0.95, top));
  col = mix(col, mix(vec3(0.42, 0.36, 0.93), uTone, uLive), smoothstep(0.982, 1.0, R) * 0.42);

  // Reflections: a soft window above, a warm bounce below.
  float window = smoothstep(0.50, 0.98, dot(n, vec3(-0.425, 0.810, 0.405)));
  window *= smoothstep(0.02, 0.10, CORE - 0.02 - R) * smoothstep(0.55, 0.80, length(p - vec2(0.20, -0.38)));
  col = mix(col, vec3(1.0), 0.50 * window);
  float bounce = exp(-pow((R - 0.90) / 0.045, 2.0)) * pow(smoothstep(0.15, 1.0, dot(dir, vec2(0.423, -0.906))), 2.2);
  col = mix(col, vec3(1.0, 0.93, 0.97), 0.8 * bounce);
#endif

  float a = 1.0 - smoothstep(1.0 - px, 1.0 + px, R);
  o = vec4(col * a, a);
}`;

const VERTEX_SHADER = `#version 300 es
in vec2 a;
void main() { gl_Position = vec4(a, 0.0, 1.0); }`;

/** Prepares a canvas to draw the ball: one triangle and its settings. */
export function buildSilkOrb(gl: WebGL2RenderingContext, clear = false) {
  const program = gl.createProgram();
  if (!program) return null;
  for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX_SHADER], [gl.FRAGMENT_SHADER, fragmentShader(clear)]] as const) {
    const shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const at = gl.getAttribLocation(program, "a");
  gl.enableVertexAttribArray(at);
  gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 0, 0);
  const place = (name: string) => gl.getUniformLocation(program, name);
  return { res: place("uRes"), time: place("uTime"), tone: place("uTone"), live: place("uLive"), look: place("uLook") };
}
