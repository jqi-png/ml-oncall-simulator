// Shared star effects: a turbulent plasma photosphere, and a filament corona billboard.
// Used by the ML sun, the NET stars and the DATA sky sun.
import * as THREE from 'three';

export const NOISE = `vec3 h3(vec3 p){ p = vec3(dot(p,vec3(127.1,311.7,74.7)), dot(p,vec3(269.5,183.3,246.1)), dot(p,vec3(113.5,271.9,124.6))); return -1.+2.*fract(sin(p)*43758.5453); }
  float n3(vec3 p){ vec3 i=floor(p), f=fract(p), u=f*f*(3.-2.*f); return mix(mix(mix(dot(h3(i),f),dot(h3(i+vec3(1,0,0)),f-vec3(1,0,0)),u.x),mix(dot(h3(i+vec3(0,1,0)),f-vec3(0,1,0)),dot(h3(i+vec3(1,1,0)),f-vec3(1,1,0)),u.x),u.y),
    mix(mix(dot(h3(i+vec3(0,0,1)),f-vec3(0,0,1)),dot(h3(i+vec3(1,0,1)),f-vec3(1,0,1)),u.x),mix(dot(h3(i+vec3(0,1,1)),f-vec3(0,1,1)),dot(h3(i+vec3(1,1,1)),f-vec3(1,1,1)),u.x),u.y),u.z); }
  float fbm(vec3 p){ float s=0., a=.5; for(int i=0;i<6;i++){ s+=a*n3(p); p=p*2.02+vec3(1.7,-3.1,2.3); a*=.5; } return s; }
  float fbm4(vec3 p){ float s=0., a=.5; for(int i=0;i<4;i++){ s+=a*n3(p); p=p*2.03+vec3(1.7,-3.1,2.3); a*=.5; } return s; }
  float hash12(vec2 p){ vec3 q = fract(vec3(p.xyx)*.1031); q += dot(q, q.yzx+33.33); return fract((q.x+q.y)*q.z); }`;

// plasma(p, t, mu, seed) -> linear colour. Domain-warped fBm cells, ridged magnetic veins and fine speckle, mapped
// through a dark-red -> orange -> yellow -> white-hot ramp; the disc brightens toward the limb (optically thin glow).
// Colours are authored in linear space (OutputPass converts to sRGB).
export const PLASMA = `vec3 plasmaRamp(float v){ vec3 c = mix(vec3(.11,.008,0.), vec3(.8,.12,.004), smoothstep(.1,.45,v));
    c = mix(c, vec3(1.,.36,.02), smoothstep(.5,.78,v)); return mix(c, vec3(1.,.68,.16), smoothstep(.8,.98,v)); }
  float plasmaV(vec3 p, float t, float seed){ vec3 q = p*2.3 + seed;
    vec3 w = vec3(fbm4(q + vec3(0.,0.,t*.04)), fbm4(q + vec3(5.2,1.3,-t*.035)), fbm4(q + vec3(2.1,7.7,t*.03)));
    float f = fbm4(p*4.6 + w*2.4 + vec3(0.,t*.03,seed));
    float r = 1. - abs(n3(p*19. + w*4. + t*.05)); r *= r;
    float g = n3(p*80. + w*7. - t*.09)*.5 + .5, g2 = n3(p*190. + w*9. + t*.12)*.5 + .5;
    return clamp(.44 + f*1.05 + (r - .45)*.42 + (g - .5)*.36 + (g2 - .5)*.2, 0., 1.); }
  vec3 plasma(vec3 p, float t, float mu, float seed){ float v = plasmaV(p, t, seed), rim = pow(1. - mu, 1.7);
    v = clamp(v + rim*.38, 0., 1.); return plasmaRamp(v)*(.8 + .45*rim); }`;

// Filament corona: a camera-facing plane; fine hair-like strands leave the limb, bend and flow outward, over a soft glow.
// Uniforms: t, rs (disc radius in plane units 0..1), amp, c1 (inner colour), c2 (outer), heat.
const COR_V = 'varying vec2 vU; void main(){ vU = uv; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }';
const COR_F = `uniform float t; uniform float rs; uniform float amp; uniform float heat; uniform float seed; uniform vec3 c1; uniform vec3 c2; varying vec2 vU; ${NOISE}
  void main(){ vec2 p = vU*2. - 1.; float r = length(p), a = atan(p.y, p.x), d = max(0., r - rs)/rs;
    vec2 cs = vec2(cos(a), sin(a));
    float ab = a + n3(vec3(cs*2.5, d*1.6 - t*.04 + seed))*.5*d; vec2 cb = vec2(cos(ab), sin(ab));
    float s1 = pow(1. - abs(n3(vec3(cb*26., d*1.1 - t*.12 + seed))), 16.);
    float s2 = pow(1. - abs(n3(vec3(cb*58., d*2.2 - t*.2 + seed + 3.))), 26.);
    float s3 = pow(1. - abs(n3(vec3(cb*11., d*.7 - t*.07 + seed + 7.))), 10.);
    float reach = .5 + .5*n3(vec3(cs*4., t*.03 + seed)), fall = exp(-d*(8. - 4.5*reach - heat*1.5));
    float glowI = exp(-d*11.)*1.1 + exp(-d*3.5)*.16;
    float I = (glowI + (s1*.9 + s2*.6 + s3*.6)*fall)*smoothstep(rs*.95, rs*1.005, r)*(1. + heat*.35);
    vec3 col = mix(c2, c1, exp(-d*5.))*I*amp;
    col += (hash12(gl_FragCoord.xy + fract(t)*53.) - .5)*(2./255.); gl_FragColor = vec4(max(col, 0.), 1.); }`;

// radius: star radius; size: plane half-extent as a multiple of radius.
export function coronaPlane(radius, { size = 3.2, c1 = '#ffb347', c2 = '#ff4a0a', amp = 1, seed = 0 } = {}) {
  const mat = new THREE.ShaderMaterial({ uniforms: { t: { value: 0 }, rs: { value: 1 / size }, amp: { value: amp }, heat: { value: 0 }, seed: { value: seed }, c1: { value: new THREE.Color(c1) }, c2: { value: new THREE.Color(c2) } },
    vertexShader: COR_V, fragmentShader: COR_F, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
  const m = new THREE.Mesh(new THREE.PlaneGeometry(radius * size * 2, radius * size * 2), mat); m.frustumCulled = false; return m;
}
