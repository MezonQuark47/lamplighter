export const vertex = `#version 300 es
out vec2 at;
void main() {
  at = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0;
  gl_Position = vec4(at * 2.0 - 1.0, 0.0, 1.0);
}`;

// Places are given in metres on the plane of the house fronts, x along the street and y up from the pavement.
// Everything below y = 0 is therefore the ground in front of the houses, or what the puddles mirror.
export const fragment = `#version 300 es
precision highp float;

in vec2 at;
out vec4 result;

uniform vec2 size;
uniform vec3 view;      // the middle of the picture and its width
uniform float sway;     // how far the eye has stepped to the side
uniform float time;
uniform float dusk;
uniform float lamp[7];
uniform float room[7];
uniform vec3 carried;   // the light in the visitor's hand
uniform vec2 hands;     // of the town clock, in turns
uniform float town;     // how brightly the clock is lit

uniform sampler2D duskMap, maskMap, tintMap, roomMap, farMap, nameMap;
uniform sampler2D lamp0, lamp1, lamp2, lamp3, lamp4, lamp5, lamp6;

const float FRAME = 46.0, TALL = 25.875, MIDDLE = 6.8202, EYE = 3.2, AWAY = 50.0;
const vec2 BOARD = vec2(3.47, 3.86);
const float EDGES[8] = float[8](-20.75, -14.95, -9.75, -2.95, 2.35, 8.55, 14.15, 20.75);
const vec2 LAMPS[7] = vec2[7](vec2(-18.69, 2.87), vec2(-12.12, 2.87), vec2(-5.05, 2.87), vec2(-0.73, 2.87), vec2(6.17, 2.87), vec2(11.04, 2.87), vec2(18.49, 2.87));
const vec2 CLOCK = vec2(7.742, 10.185);
const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);
const vec3 WARM = vec3(1.0, 0.52, 0.19);

float hash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}

vec2 hash2(vec2 p) {
  return vec2(hash(p), hash(p + 71.7));
}

float value(vec2 p) {
  vec2 cell = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(cell), hash(cell + vec2(1, 0)), f.x), mix(hash(cell + vec2(0, 1)), hash(cell + vec2(1, 1)), f.x), f.y);
}

float cloud(vec2 p) {
  float sum = 0.0, part = 0.5;
  for (int i = 0; i < 5; i++) {
    sum += part * value(p);
    p = mat2(1.6, 1.2, -1.2, 1.6) * p + 3.1;
    part *= 0.5;
  }
  return sum;
}

// The pictures hold light on a log curve, see studio/pack.py.
float open1(float v, float top, float k) {
  return (exp2(v * log2(1.0 + k * top)) - 1.0) / k;
}

vec3 open3(vec3 v, float top, float k) {
  return (exp2(v * log2(1.0 + k * top)) - 1.0) / k;
}

vec2 picture(vec2 p) {
  return vec2(p.x / FRAME + 0.5, 0.5 - (p.y - MIDDLE) / TALL);
}

// The same dips in the ground that studio/street.py filled with water.
float puddle(vec2 g) {
  float lie = 0.024 * sin(g.x * 0.55 + 1.3 * sin(g.y * 0.33)) + 0.020 * sin(g.y * 0.71 + g.x * 0.21 + 2.0) + 0.013 * sin(g.x * 1.7 - g.y * 1.1) - 0.016;
  return smoothstep(-0.026, -0.038, lie);
}

vec2 rings(vec2 g) {
  vec2 sum = vec2(0.0);
  vec2 q = g * 1.15, cell = floor(q);
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 c = cell + vec2(x, y);
    float clock = time * 0.42 + hash(c) * 7.0;
    vec2 off = q - c - 0.2 - 0.6 * hash2(c + floor(clock) * 13.7);
    float age = fract(clock), far = length(off), edge = far - age * 0.85;
    sum += off / max(far, 1e-3) * sin(edge * 44.0) * smoothstep(0.13, 0.0, abs(edge)) * (1.0 - age) * (1.0 - age);
  }
  return sum;
}

vec3 sky(vec2 s, float glow) {
  float up = clamp(s.y, 0.0, 1.0);
  vec3 color = mix(vec3(0.075, 0.112, 0.185), vec3(0.018, 0.040, 0.105), smoothstep(0.0, 0.42, up));
  color = mix(color, vec3(0.005, 0.013, 0.043), smoothstep(0.30, 1.0, up));

  vec2 drift = vec2(s.x * 1.5 + time * 0.0045, s.y * 4.2 - s.x * 0.25);
  float cover = cloud(drift + cloud(drift * 1.7 - time * 0.003) * 0.9);
  float veil = smoothstep(0.42, 0.78, cover);
  vec3 body = mix(vec3(0.028, 0.045, 0.086), vec3(0.075, 0.095, 0.135), smoothstep(0.5, 0.9, cover)) + WARM * glow * 0.010 * (1.0 - up);

  vec2 grid = s * 95.0, cell = floor(grid);
  vec2 star = hash2(cell);
  float twinkle = 0.65 + 0.35 * sin(time * (0.7 + 2.3 * star.x) + star.y * 40.0);
  float point = smoothstep(0.07, 0.0, length(fract(grid) - 0.25 - 0.5 * star)) * step(0.93, hash(cell + 5.5)) * twinkle;
  color += vec3(0.75, 0.84, 1.0) * point * smoothstep(0.12, 0.6, up) * 0.5;

  vec2 moon = (s - vec2(0.80, 0.76)) / 0.030;
  float disc = smoothstep(1.03, 0.97, length(moon)) * smoothstep(0.90, 1.06, length(moon - vec2(-0.40, 0.20)));
  color += vec3(0.95, 0.93, 0.84) * disc * 0.95 + vec3(0.30, 0.38, 0.55) * 0.035 / (0.6 + dot(moon, moon) * 0.35);

  return mix(color, body, veil * 0.80);
}

vec4 dial(vec2 p) {
  vec2 q = (p - CLOCK) / 0.665;
  float r = length(q);
  if (r > 1.0) return vec4(0.0);
  float turn = fract(atan(q.x, q.y) / 6.2831853), soft = 1.5 * view.z / size.x / 0.665;
  float twelfth = abs(fract(turn * 12.0 + 0.5) - 0.5) / 12.0 * 6.2831853 * r;
  float ink = smoothstep(0.035 + soft, 0.035, twelfth) * step(0.74, r) * step(r, 0.90);
  for (int i = 0; i < 2; i++) {
    float angle = (i == 0 ? hands.x : hands.y) * 6.2831853;
    vec2 along = vec2(sin(angle), cos(angle));
    float reach = i == 0 ? 0.50 : 0.76, thick = i == 0 ? 0.060 : 0.040;
    float t = clamp(dot(q, along), -0.12, reach);
    ink = max(ink, smoothstep(thick + soft, thick, length(q - along * t)));
  }
  vec3 face = vec3(1.0, 0.70, 0.36) * (0.62 - 0.22 * r * r);
  return vec4(mix(face, vec3(0.015, 0.012, 0.010), ink), smoothstep(1.0, 0.985, r));
}

float rain(vec2 p, float cells, float speed, float seed) {
  p.x += p.y * 0.10;
  vec2 q = vec2(p.x * cells, p.y * cells * 0.085 + time * speed);
  float column = floor(q.x);
  q.y += hash(vec2(column, seed)) * 31.0;
  float drop = hash(vec2(column, floor(q.y) + seed));
  float along = fract(q.y);
  return step(0.80, drop) * smoothstep(0.5, 0.0, abs(fract(q.x) - 0.5) * 2.6) * smoothstep(0.0, 0.25, along) * smoothstep(0.55, 0.30, along);
}

void main() {
  float metre = view.z / size.x;
  vec2 p = view.xy + (at - 0.5) * vec2(view.z, view.z * size.y / size.x);
  vec2 front = p;

  float wet = 0.0;
  if (p.y < -0.12) {
    float away = AWAY * EYE / (EYE - p.y);
    p.x += sway * -p.y / EYE;
    vec2 ground = vec2(p.x * away / AWAY, away - AWAY);
    wet = puddle(ground);
    vec2 stir = rings(ground) * wet;
    p += vec2(0.10, 0.22) * stir;
  }
  vec2 uv = picture(p);

  float wide = 0.0;
  vec3 halo = vec3(0.0);
  for (int i = 0; i < 7; i++) {
    vec2 off = front - LAMPS[i];
    float near = dot(off, off);
    wide += lamp[i] * exp(-near * 0.035);
    halo += WARM * lamp[i] * (0.010 / (near + 0.012) + 0.050 * exp(-near * 0.9) + 0.016 * exp(-near * 0.10));
    vec2 below = p - vec2(LAMPS[i].x, -LAMPS[i].y);
    halo += WARM * lamp[i] * wet * 0.05 * exp(-dot(below, below) * 2.2);
  }

  // The far town and the sky hang back when the view moves or closes in.
  float closer = FRAME / view.z;
  float lag = 86.0 / (36.0 + 50.0 / closer);
  vec2 farAt = vec2(view.x * 0.58 - sway * 0.42, mix(MIDDLE, view.y, 0.72)) + (at - 0.5) * vec2(1.0, size.y / size.x) * FRAME / lag;
  vec2 s = vec2((at.x - 0.5) * size.x / size.y + view.x * 0.006, at.y * (0.55 + 0.45 / closer) + (1.0 - 1.0 / closer) * 0.30 - 0.32) * vec2(1.0, 1.47);

  float mask = texture(maskMap, uv).r;
  vec3 color = vec3(0.0);
  if (mask < 0.999) {
    vec3 behind = sky(s, wide + 0.4) * dusk;
    vec2 fuv = picture(farAt);
    vec4 beyond = texture(farMap, fuv);
    vec3 haze = vec3(0.034, 0.052, 0.090) + WARM * wide * 0.004;
    behind = mix(behind, (open3(beyond.rgb, 0.16, 400.0) * 1.25 + haze * 0.45) * dusk, beyond.a);
    vec4 clock = dial(farAt);
    behind = mix(behind, clock.rgb * town, clock.a * beyond.a);
    vec2 off = farAt - CLOCK;
    behind += vec3(1.0, 0.62, 0.28) * town * (0.045 * exp(-dot(off, off) * 0.55) + 0.020 * exp(-dot(off, off) * 0.06));
    color = behind;
  }

  if (mask > 0.001) {
    vec3 day = open3(texture(duskMap, uv).rgb, 0.16, 400.0);
    float lit = lamp[0] * open1(texture(lamp0, uv).r, 4.0, 128.0) + lamp[1] * open1(texture(lamp1, uv).r, 4.0, 128.0)
      + lamp[2] * open1(texture(lamp2, uv).r, 4.0, 128.0) + lamp[3] * open1(texture(lamp3, uv).r, 4.0, 128.0)
      + lamp[4] * open1(texture(lamp4, uv).r, 4.0, 128.0) + lamp[5] * open1(texture(lamp5, uv).r, 4.0, 128.0)
      + lamp[6] * open1(texture(lamp6, uv).r, 4.0, 128.0);
    vec3 tint = texture(tintMap, uv).rgb;
    vec3 near = day * dusk + tint * tint * 4.0 * lit;

    float inside = open1(texture(roomMap, uv).r, 1.7, 64.0);
    if (inside > 0.0004) {
      // On the ground the light of neighbours runs together, on the fronts it stays in its own windows.
      float height = abs(p.y), storey = height < 3.45 ? 0.0 : height < 6.45 ? 1.0 : 2.0, share = 0.0;
      float soft = p.y < 0.0 ? mix(2.6, 0.12, wet) : 0.12;
      for (int i = 0; i < 7; i++) {
        float here = smoothstep(EDGES[i] - soft, EDGES[i] + soft, p.x) - smoothstep(EDGES[i + 1] - soft, EDGES[i + 1] + soft, p.x);
        share += here * smoothstep(storey * 0.28 + 0.04, storey * 0.28 + 0.34, room[i]);
      }
      near += mix(vec3(2.00, 0.79, 0.18), vec3(1.68, 0.86, 0.32), smoothstep(0.02, 1.1, inside)) * inside * share * 0.72;
    }

    // Skylight stands in for the colour of things when the visitor's own light falls on them.
    vec2 off = front - carried.xy;
    float reach = 1.0 / (1.0 + dot(off, off) * 0.42);
    near += day / vec3(0.045, 0.085, 0.165) * WARM * reach * reach * carried.z * 0.85;

    if (p.y > BOARD.x && p.y < BOARD.y) {
      float ink = texture(nameMap, vec2(p.x / FRAME + 0.5, (BOARD.y - p.y) / (BOARD.y - BOARD.x))).r;
      vec3 gilt = near * vec3(24.0, 19.0, 11.0) + vec3(0.020, 0.016, 0.011) * dusk;
      near = mix(near, min(gilt, vec3(1.6, 1.0, 0.42)), ink);
    }
    color = mix(color, near, mask);
  }

  float low = exp(-pow((front.y - 0.4) * 0.42, 2.0));
  float mist = low * smoothstep(0.30, 0.85, cloud(vec2(front.x * 0.16 + time * 0.022, front.y * 0.55)));
  color += mist * (vec3(0.012, 0.018, 0.030) * dusk + WARM * wide * 0.012);
  color += halo;

  float drops = rain(front, 3.2, 2.3, 1.0) * 0.8 + rain(front * 1.0 + 3.7, 5.6, 1.9, 9.0) * 0.45;
  color += drops * (WARM * wide * 0.060 + vec3(0.006, 0.009, 0.014) * dusk + WARM * carried.z * 0.05 * exp(-dot(front - carried.xy, front - carried.xy) * 0.25));

  color *= 1.0 - 0.38 * pow(length((at - vec2(0.5, 0.46)) * vec2(1.0, 0.82)) * 1.35, 3.0);

  // Film: burn towards white where it is brightest, roll off, then a grain that also hides the 8-bit steps.
  color *= 2.35;
  float bright = dot(color, LUMA);
  color = mix(color, vec3(bright), 0.42 * smoothstep(0.9, 7.0, bright));
  color = color * (2.51 * color + 0.03) / (color * (2.43 * color + 0.59) + 0.14);
  color = pow(clamp(color, 0.0, 1.0), vec3(1.0 / 2.2));
  color += (hash(gl_FragCoord.xy + fract(time) * 61.0) - 0.5) * 0.022;
  result = vec4(color, 1.0);
}`;
