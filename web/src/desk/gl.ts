// SPDX-License-Identifier: MIT
// Copyright (C) 2026 neutro74
// The desktop's renderer: one WebGL2 canvas, drawn in device px with
// premultiplied alpha. Three kinds of quad: a rounded rect of colour (with
// an optional border), a texture clipped to a rounded rect (window
// contents in the apps' byte orders, and the shell's own canvases), and a
// soft shadow. Shapes are signed distance fields, so corners stay smooth
// at any scale.

const VS = `#version 300 es
precision highp float;
uniform vec4 u_rect;
uniform vec2 u_res;
uniform vec4 u_uv;
out vec2 v_p;
out vec2 v_uv;
void main() {
	vec2 q = vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1));
	v_p = q * u_rect.zw;
	v_uv = mix(u_uv.xy, u_uv.zw, q);
	vec2 p = (u_rect.xy + v_p) / u_res * 2.0 - 1.0;
	gl_Position = vec4(p.x, -p.y, 0.0, 1.0);
}`;

const SDF = `
float rrect(vec2 p, vec2 size, float r) {
	vec2 q = abs(p - size * 0.5) - size * 0.5 + r;
	return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}`;

const FS_RECT = `#version 300 es
precision highp float;
in vec2 v_p;
uniform vec4 u_rect;
uniform vec4 u_color;
uniform vec4 u_border;
uniform vec2 u_shape;
out vec4 o;
${SDF}
void main() {
	float d = rrect(v_p, u_rect.zw, u_shape.x);
	float inside = clamp(0.5 - d, 0.0, 1.0);
	vec4 c = u_color;
	if (u_shape.y > 0.0) c = mix(u_border, u_color, clamp(0.5 - (d + u_shape.y), 0.0, 1.0));
	o = c * inside;
}`;

const FS_TEX = `#version 300 es
precision highp float;
in vec2 v_p;
in vec2 v_uv;
uniform vec4 u_rect;
uniform sampler2D u_tex;
uniform vec4 u_params;
out vec4 o;
${SDF}
void main() {
	vec4 c = texture(u_tex, v_uv);
	if (u_params.z > 0.5) c = c.bgra;
	if (u_params.z > 1.5) c.a = 1.0;
	vec2 p = v_p, size = u_rect.zw;
	if (u_params.w > 0.5) { p.y += u_params.y; size.y += u_params.y; }
	float m = u_params.y > 0.0 ? clamp(0.5 - rrect(p, size, u_params.y), 0.0, 1.0) : 1.0;
	o = c * (u_params.x * m);
}`;

const FS_SHADOW = `#version 300 es
precision highp float;
in vec2 v_p;
uniform vec4 u_rect;
uniform vec4 u_params;
out vec4 o;
${SDF}
void main() {
	float blur = u_params.z;
	vec2 size = u_rect.zw - 2.0 * blur;
	float d = rrect(v_p - blur, size, u_params.y);
	float s = 1.0 - smoothstep(-blur * 0.5, blur, d);
	o = vec4(0.0, 0.0, 0.0, u_params.x * s * s);
}`;

export type Swizzle = 0 | 1 | 2; // as is, BGRA, BGRX

export interface Tex {
	t: WebGLTexture;
	w: number;
	h: number;
}

type Prog = { p: WebGLProgram; u: Record<string, WebGLUniformLocation | null> };

export class Renderer {
	readonly gl: WebGL2RenderingContext;
	private rect: Prog;
	private tex: Prog;
	private shadow: Prog;
	private w = 1;
	private h = 1;

	readonly canvas: HTMLCanvasElement;

	constructor(canvas: HTMLCanvasElement) {
		this.canvas = canvas;
		const gl = canvas.getContext("webgl2", { alpha: false, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, desynchronized: true });
		if (!gl) throw new Error("This browser has no WebGL2, which the desktop needs.");
		this.gl = gl;
		this.rect = this.program(FS_RECT, ["u_rect", "u_res", "u_uv", "u_color", "u_border", "u_shape"]);
		this.tex = this.program(FS_TEX, ["u_rect", "u_res", "u_uv", "u_tex", "u_params"]);
		this.shadow = this.program(FS_SHADOW, ["u_rect", "u_res", "u_uv", "u_params"]);
		gl.bindVertexArray(gl.createVertexArray());
		gl.enable(gl.BLEND);
		gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
	}

	private program(fs: string, names: string[]): Prog {
		const gl = this.gl;
		const p = gl.createProgram()!;
		for (const [type, src] of [[gl.VERTEX_SHADER, VS], [gl.FRAGMENT_SHADER, fs]] as const) {
			const s = gl.createShader(type)!;
			gl.shaderSource(s, src);
			gl.compileShader(s);
			if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(`shader: ${gl.getShaderInfoLog(s)}`);
			gl.attachShader(p, s);
		}
		gl.linkProgram(p);
		if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(`program: ${gl.getProgramInfoLog(p)}`);
		return { p, u: Object.fromEntries(names.map((n) => [n, gl.getUniformLocation(p, n)])) };
	}

	resize(w: number, h: number): void {
		this.w = w;
		this.h = h;
		this.canvas.width = w;
		this.canvas.height = h;
		this.gl.viewport(0, 0, w, h);
	}

	begin(r: number, g: number, b: number): void {
		const gl = this.gl;
		gl.clearColor(r, g, b, 1);
		gl.clear(gl.COLOR_BUFFER_BIT);
	}

	private use(pr: Prog, x: number, y: number, w: number, h: number, uv = [0, 0, 1, 1]): void {
		const gl = this.gl;
		gl.useProgram(pr.p);
		gl.uniform4f(pr.u.u_rect!, x, y, w, h);
		gl.uniform2f(pr.u.u_res!, this.w, this.h);
		gl.uniform4f(pr.u.u_uv!, uv[0]!, uv[1]!, uv[2]!, uv[3]!);
	}

	/** Colours are straight RGBA 0..1; drawn premultiplied. */
	fill(x: number, y: number, w: number, h: number, radius: number, color: number[], border = 0, borderColor: number[] = [0, 0, 0, 0]): void {
		if (w <= 0 || h <= 0) return;
		const gl = this.gl;
		this.use(this.rect, x, y, w, h);
		const pm = (c: number[]) => [c[0]! * c[3]!, c[1]! * c[3]!, c[2]! * c[3]!, c[3]!] as const;
		gl.uniform4f(this.rect.u.u_color!, ...pm(color));
		gl.uniform4f(this.rect.u.u_border!, ...pm(borderColor));
		gl.uniform2f(this.rect.u.u_shape!, Math.min(radius, w / 2, h / 2), border);
		gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
	}

	image(t: Tex, x: number, y: number, w: number, h: number, opts: { radius?: number; alpha?: number; swizzle?: Swizzle; uv?: number[]; bottomOnly?: boolean } = {}): void {
		if (w <= 0 || h <= 0) return;
		const gl = this.gl;
		this.use(this.tex, x, y, w, h, opts.uv);
		gl.activeTexture(gl.TEXTURE0);
		gl.bindTexture(gl.TEXTURE_2D, t.t);
		gl.uniform1i(this.tex.u.u_tex!, 0);
		gl.uniform4f(this.tex.u.u_params!, opts.alpha ?? 1, Math.min(opts.radius ?? 0, w / 2, h / 2), opts.swizzle ?? 0, opts.bottomOnly ? 1 : 0);
		gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
	}

	drawShadow(x: number, y: number, w: number, h: number, radius: number, blur: number, alpha: number, dy = 0): void {
		const gl = this.gl;
		this.use(this.shadow, x - blur, y - blur + dy, w + 2 * blur, h + 2 * blur);
		gl.uniform4f(this.shadow.u.u_params!, alpha, radius, blur, 0);
		gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
	}

	scissor(r: [number, number, number, number] | null): void {
		const gl = this.gl;
		if (!r) return gl.disable(gl.SCISSOR_TEST);
		gl.enable(gl.SCISSOR_TEST);
		gl.scissor(Math.floor(r[0]), Math.floor(this.h - r[1] - r[3]), Math.ceil(r[2]), Math.ceil(r[3]));
	}

	createTexture(): Tex {
		const gl = this.gl;
		const t = gl.createTexture()!;
		gl.bindTexture(gl.TEXTURE_2D, t);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
		return { t, w: 0, h: 0 };
	}

	/** A canvas or bitmap, whole. Canvases are straight alpha: premultiplied on upload. */
	upload(t: Tex, src: TexImageSource & { width: number; height: number }, premultiply: boolean): void {
		const gl = this.gl;
		gl.bindTexture(gl.TEXTURE_2D, t.t);
		gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, premultiply);
		gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
		gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
		t.w = src.width;
		t.h = src.height;
	}

	/** Raw pixels: `rows` with a stride (BGRA/BGRX buffers, whole) or rects packed tight (RGBA), per damage rect. */
	uploadDamage(t: Tex, w: number, h: number, pixels: Uint8Array, damage: Int32Array, stride: number): void {
		const gl = this.gl;
		gl.bindTexture(gl.TEXTURE_2D, t.t);
		if (t.w !== w || t.h !== h) {
			gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
			t.w = w;
			t.h = h;
		}
		if (stride) gl.pixelStorei(gl.UNPACK_ROW_LENGTH, stride / 4);
		let off = 0;
		for (let i = 0; i + 3 < damage.length; i += 4) {
			const x = damage[i]!, y = damage[i + 1]!, dw = damage[i + 2]!, dh = damage[i + 3]!;
			if (!(x >= 0 && y >= 0 && dw > 0 && dh > 0 && x + dw <= w && y + dh <= h)) continue;
			let src: Uint8Array;
			if (stride) {
				const start = y * stride + x * 4;
				src = pixels.subarray(start, start + (dh - 1) * stride + dw * 4);
			} else {
				src = pixels.subarray(off, off + dw * dh * 4);
				off += dw * dh * 4;
			}
			if (!(src.buffer instanceof ArrayBuffer)) src = src.slice();
			gl.texSubImage2D(gl.TEXTURE_2D, 0, x, y, dw, dh, gl.RGBA, gl.UNSIGNED_BYTE, src);
		}
		if (stride) gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0);
	}

	destroy(t: Tex): void {
		this.gl.deleteTexture(t.t);
	}
}
