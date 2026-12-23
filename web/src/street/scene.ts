import { fragment, vertex } from "./shader.ts";

export const HOUSES = 7;
export const EDGES = [-20.75, -14.95, -9.75, -2.95, 2.35, 8.55, 14.15, 20.75];
export const LAMPS = [-18.69, -12.12, -5.05, -0.73, 6.17, 11.04, 18.49];
const FRAME = 46;
const TALL = FRAME * (9 / 16);
const MIDDLE = 6.8202;
const BOARD = { low: 3.47, high: 3.86 };
const CLOCK = { x: 7.742, y: 10.185 };

const PICTURES = ["dusk", "mask", "far", "tint", "lamp3", "lamp2", "lamp4", "lamp1", "lamp5", "lamp0", "lamp6", "rooms"] as const;
const UNITS: Record<string, number> = { dusk: 0, mask: 1, tint: 2, rooms: 3, far: 4, names: 5, lamp0: 6, lamp1: 7, lamp2: 8, lamp3: 9, lamp4: 10, lamp5: 11, lamp6: 12 };
const SAMPLERS: Record<string, string> = { dusk: "duskMap", mask: "maskMap", tint: "tintMap", rooms: "roomMap", far: "farMap", names: "nameMap" };

/** Follows its goal like something with weight. `pace` is roughly how many times a second it closes the gap. */
class Follower {
  now: number;
  goal: number;
  pace: number;

  constructor(start: number, pace: number) {
    this.now = this.goal = start;
    this.pace = pace;
  }

  step(seconds: number) {
    this.now += (this.goal - this.now) * (1 - Math.exp(-this.pace * seconds));
  }
}

export interface View {
  x: number;
  y: number;
  width: number;
}

export class Street {
  readonly canvas: HTMLCanvasElement;
  /** How far the pictures have arrived, 0 to 1. */
  loaded = 0;
  onFrame: (() => void) | undefined;

  private readonly gl: WebGL2RenderingContext;
  private readonly program: WebGLProgram;
  private readonly where = new Map<string, WebGLUniformLocation | null>();
  private readonly arrived = new Set<string>();
  private readonly view = { x: new Follower(0, 2.4), y: new Follower(MIDDLE, 2.4), width: new Follower(FRAME, 2.4) };
  private readonly lamps = Array.from({ length: HOUSES }, () => new Follower(0, 3.2));
  private readonly rooms = Array.from({ length: HOUSES }, () => new Follower(0, 1.6));
  private readonly sway = new Follower(0, 1.8);
  private readonly dusk = new Follower(0, 1.1);
  private readonly town = new Follower(0, 0.9);
  private readonly carried = { x: new Follower(0, 7), y: new Follower(4, 7), strength: new Follower(0, 3) };
  private readonly still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  private last = 0;
  private slow = 0;
  private sharpness = Math.min(devicePixelRatio, 2);

  constructor(canvas: HTMLCanvasElement) {
    const gl = canvas.getContext("webgl2", { alpha: false, antialias: false, powerPreference: "high-performance" });
    if (!gl) throw new Error("This browser has no WebGL 2");
    this.canvas = canvas;
    this.gl = gl;
    this.program = build(gl);
    gl.useProgram(this.program);
    gl.bindVertexArray(gl.createVertexArray());
    for (const [name, unit] of Object.entries(UNITS)) {
      gl.uniform1i(gl.getUniformLocation(this.program, SAMPLERS[name] ?? name), unit);
      this.fill(name, null);
    }
    this.names(Array.from({ length: HOUSES }, () => ""), "serif");
    requestAnimationFrame(this.frame);
  }

  async load(folder: string) {
    // One upload per frame, so that the page stays smooth while they come in. The lamps come on as they arrive.
    const waiting = PICTURES.map(async (name) => {
      const response = await fetch(`${folder}${name}.avif`);
      if (!response.ok) throw new Error(`${name}.avif: ${response.status}`);
      return createImageBitmap(await response.blob(), { colorSpaceConversion: "none", premultiplyAlpha: "none" });
    });
    for (const [i, name] of PICTURES.entries()) {
      const bitmap = await waiting[i]!;
      await new Promise(requestAnimationFrame);
      this.fill(name, bitmap);
      bitmap.close();
      this.arrived.add(name);
      this.loaded = (i + 1) / PICTURES.length;
      if (name === "far") this.dusk.goal = 0.6;
      if (name === "tint") this.town.goal = 1;
    }
  }

  /** Light a house: 0 is dark, 1 as bright as a lamp gets. When a lamp is `spent`, only the windows stay warm. */
  light(house: number, level: number, spent = false) {
    this.lamps[house]!.goal = level <= 0 ? 0 : spent ? 0.05 : 0.10 + 1.25 * level ** 1.45;
    this.rooms[house]!.goal = level <= 0 ? 0 : 0.22 + 0.78 * level;
  }

  look(view: View) {
    this.view.x.goal = view.x;
    this.view.y.goal = view.y;
    this.view.width.goal = view.width;
  }

  /** The whole street, whatever the shape of the window. */
  whole(): View {
    const aspect = this.canvas.clientWidth / this.canvas.clientHeight;
    const width = Math.min(FRAME, TALL * aspect);
    const height = width / aspect;
    return { x: 0, y: Math.max(MIDDLE - TALL / 2 + height / 2, -4.6 + height / 2), width };
  }

  /** The same house from the pavement in front of its door. */
  near(house: number, aside: number): View {
    const far = this.close(house, aside);
    const width = far.width * 0.74;
    const middle = (EDGES[house]! + EDGES[house + 1]!) / 2;
    return { x: middle - (aside * width) / 2, y: far.y - (far.width - width) * 0.12, width };
  }

  /** The clock tower, standing `aside` of the middle. */
  tower(aside: number): View {
    const width = 25;
    // The tower is far away, so it moves less than the houses do. The same numbers are in the shader.
    const lag = 86 / (36 + (50 * width) / FRAME);
    return { x: (CLOCK.x - (aside / 2) * (FRAME / lag)) / 0.58, y: (CLOCK.y - 0.28 * MIDDLE) / 0.72, width };
  }

  /** One house, standing `aside` of the middle: -1 is the left edge of the window, 1 the right one. */
  close(house: number, aside: number): View {
    const aspect = this.canvas.clientWidth / this.canvas.clientHeight;
    const width = Math.min(21, 11.6 * aspect);
    const middle = (EDGES[house]! + EDGES[house + 1]!) / 2;
    const x = middle - (aside * width) / 2;
    const room = (FRAME + 2 - width) / 2;
    return { x: Math.max(-room, Math.min(room, x)), y: -2.0 + width / aspect / 2, width };
  }

  step(aside: number) {
    this.sway.goal = aside;
  }

  /** The light in the visitor's hand. */
  carry(x: number, y: number, strength: number) {
    this.carried.x.goal = x;
    this.carried.y.goal = y;
    this.carried.strength.goal = strength;
  }

  /** The town clock flares up when the bell rings. */
  toll() {
    this.town.now = 3.2;
  }

  toStreet(x: number, y: number) {
    const { clientWidth: w, clientHeight: h } = this.canvas;
    const metre = this.view.width.now / w;
    return { x: this.view.x.now + (x - w / 2) * metre, y: this.view.y.now - (y - h / 2) * metre };
  }

  toWindow(x: number, y: number) {
    const { clientWidth: w, clientHeight: h } = this.canvas;
    const metre = this.view.width.now / w;
    return { x: w / 2 + (x - this.view.x.now) / metre, y: h / 2 - (y - this.view.y.now) / metre };
  }

  /** Paint the builders' names on the boards above the doors. */
  names(names: string[], family: string) {
    const board = document.createElement("canvas");
    board.width = Math.min(8192, this.gl.getParameter(this.gl.MAX_TEXTURE_SIZE));
    board.height = Math.round((board.width * (BOARD.high - BOARD.low)) / FRAME);
    const metre = board.width / FRAME;
    const pen = board.getContext("2d")!;
    pen.fillStyle = "#000";
    pen.fillRect(0, 0, board.width, board.height);
    pen.fillStyle = "#fff";
    pen.textAlign = "center";
    pen.textBaseline = "alphabetic";
    names.forEach((name, i) => {
      if (!name) return;
      const [left, right] = [EDGES[i]! + 0.22, EDGES[i + 1]! - 0.3];
      let size = 0.325 * metre;
      const set = () => {
        pen.font = `500 ${size}px ${family}`;
        pen.letterSpacing = `${size * 0.09}px`;
      };
      set();
      const most = (right - left - 0.5) * metre;
      const wide = pen.measureText(name).width;
      if (wide > most) size *= most / wide;
      set();
      pen.fillText(name, ((left + right) / 2 + FRAME / 2) * metre, board.height / 2 + size * 0.33);
    });
    this.fill("names", board);
  }

  private fill(name: string, source: ImageBitmap | HTMLCanvasElement | null) {
    const { gl } = this;
    const colour = name === "dusk" || name === "tint" || name === "far";
    gl.activeTexture(gl.TEXTURE0 + UNITS[name]!);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    const [inside, format] = colour ? [gl.RGBA8, gl.RGBA] : [gl.R8, gl.RED];
    if (source) gl.texImage2D(gl.TEXTURE_2D, 0, inside, format, gl.UNSIGNED_BYTE, source);
    else gl.texImage2D(gl.TEXTURE_2D, 0, inside, 1, 1, 0, format, gl.UNSIGNED_BYTE, new Uint8Array(4));
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    // Past its ends the street goes on as its own mirror image. A step aside shows a metre of that at most.
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.MIRRORED_REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }

  private at(name: string) {
    if (!this.where.has(name)) this.where.set(name, this.gl.getUniformLocation(this.program, name));
    return this.where.get(name)!;
  }

  private readonly frame = (ms: number) => {
    requestAnimationFrame(this.frame);
    const passed = Math.min((ms - this.last) / 1000, 0.1);
    this.last = ms;
    this.pace(passed);

    const { gl, canvas } = this;
    const [w, h] = [Math.round(canvas.clientWidth * this.sharpness), Math.round(canvas.clientHeight * this.sharpness)];
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
      gl.viewport(0, 0, w, h);
    }
    const { view, carried } = this;
    for (const follower of [view.x, view.y, view.width, carried.x, carried.y, carried.strength, this.sway, this.dusk, this.town, ...this.lamps, ...this.rooms]) follower.step(passed);
    this.onFrame?.();

    const time = this.still ? 0 : ms / 1000;
    const flame = (i: number) => (this.still ? 1 : 1 + 0.030 * Math.sin(time * 7.1 + i * 2.3) + 0.022 * Math.sin(time * 17.3 + i * 5.1) + 0.016 * Math.sin(time * 2.9 + i));
    gl.uniform2f(this.at("size"), w, h);
    gl.uniform3f(this.at("view"), view.x.now, view.y.now, view.width.now);
    gl.uniform1f(this.at("sway"), this.sway.now);
    gl.uniform1f(this.at("time"), time % 3600);
    gl.uniform1f(this.at("dusk"), this.dusk.now);
    gl.uniform1f(this.at("town"), this.town.now);
    gl.uniform1fv(this.at("lamp"), this.lamps.map((lamp, i) => (this.arrived.has(`lamp${i}`) ? lamp.now * flame(i) : 0)));
    gl.uniform1fv(this.at("room"), this.rooms.map((room) => (this.arrived.has("rooms") ? room.now : 0)));
    gl.uniform3f(this.at("carried"), carried.x.now, carried.y.now, carried.strength.now * flame(8) * this.dusk.now);
    const now = new Date();
    const minutes = now.getMinutes() + now.getSeconds() / 60;
    gl.uniform2f(this.at("hands"), ((now.getHours() % 12) + minutes / 60) / 12, minutes / 60);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };

  /** Trade sharpness for smoothness on slow machines. */
  private pace(passed: number) {
    if (document.hidden || this.loaded < 1) return;
    this.slow = passed > 0.026 ? this.slow + 1 : Math.max(0, this.slow - 0.5);
    if (this.slow > 40 && this.sharpness > 0.75) {
      this.sharpness = Math.max(0.75, this.sharpness * 0.8);
      this.slow = 0;
    }
  }
}

function build(gl: WebGL2RenderingContext) {
  const program = gl.createProgram()!;
  for (const [kind, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
    const shader = gl.createShader(kind)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) ?? "The shader does not compile");
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) ?? "The shader does not link");
  return program;
}
