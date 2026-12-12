# Design notes

What Commons took from the three required sources, and where it shows up.

## bilalgursen/liquid-glass

Read: README, `skills/liquid-glass/SKILL.md`, `references/components.md` (via the skill’s component contract), `src/styles.css`, `engine.ts` (the WebGL2 fragment shader, `SPRINGS`, `stepSpring`, `LIGHT`, `PULL`), `glass-layer.tsx`, `glass-card.tsx`, `dom-snapshot.ts`, and `controls/glass/refractionMap.ts`.

Copied verbatim into `web/vendor/liquid-glass/`:

- `engine.ts` — one WebGL2 context, the refraction / frost / fresnel / rim / caustic fragment shader, and the spring integrator (`omega` / `zeta`, slight overshoot when zeta is under 1).
- `glass-layer.tsx` and `dom-snapshot.ts` — the layer that paints the page into a texture and bends it. The tab bar host is `data-glass-host` with `<GlassLayer material="clear" blur={14} />`.
- `glass-card.tsx` and `refractionMap.ts` — the SVG `feDisplacementMap` recipe (`strength * ratio^8 * smoothstep`) stays in the tree for the same edge refraction the kit bakes for CSS.
- Motion from `styles.css`, copied into `web/app/globals.css`: `rise-in` (opacity, 10px blur, `translateY(var(--rise, 20%))`), `fade-in`, `fade-out`, the icon cross-fade (`scale 0.25`, `blur 4px`), press scale `0.98`, and `-webkit-tap-highlight-color: transparent` with a `:focus-visible` ring.

The sliding pill uses `SPRINGS.slide` (`omega: 14`, `zeta: 0.75`) through `stepSpring`. While velocity is high the pill’s `scaleX` grows and `scaleY` shrinks. Drag past the ends uses the kit’s rubber fraction `0.55` from `PULL.resistance`.

Android does not run that WebGL engine. `LiquidGlass.kt` is an AGSL `RuntimeShader` (API 33+) whose rim and bend follow the same ideas as the fragment shader: a rounded-rect distance, an inward bend that falls off with a power of the edge, fresnel rim light, and a warm caustic near the bottom. API 31–32 uses `RenderEffect` blur. Below that, a translucent scrim.

## floschu/distortion-waves

Read: README, `skills/distortion-waves/SKILL.md`, `WaveShaders.kt` (field, lens, blur mask, band), `WaveFront.kt`, and `DistortionWaveStyle.kt` (Vertical defaults and the Colorful palette).

The published Maven coordinate had no artifact when this was built, so the AGSL source is vendored rather than a Gradle dependency. Android `WaveShaders.kt` keeps the library’s field, lens taps (five spectral weights), and band/rim math. `DistortionWave.kt` drives it with `RenderEffect.createRuntimeShaderEffect` on API 33 and a crossfade otherwise, including when reduced motion is on. The wave opens from the control that started it (sign-in, opening a community).

The web splash (`components/commons/DistortionWave.tsx`) is the same field function and Colorful palette in WebGL2: spine, squash `1.4`, swell, and the smoothstep band in front of the front. Touch ripples on the tab bar are the pill’s velocity stretch, not a second full-screen wave, so phones are not asked to keep two live WebGL scenes.

## leonxlnx/taste-skill

Read: README, `SKILL.md`, and the references that govern a product UI rather than a marketing page: `system.md`, `motion.md`, `copy.md`. Landing-page rules (one section per screen, dealt heroes, photograph budgets) apply to the sign-in page’s restraint, not to chat.

Taken into the product:

- One type system. UI, body, and headings are Inter Tight. One accent word in a large headline is Instrument Serif Italic. CJK is Noto Sans TC, SC, JP, or KR from the active locale. OFL files are self-hosted with `next/font/local` and bundled in Android `res/font`.
- One ink (`#171715`), one warm paper ground (`#F2F0EB`), mute `#77746E`, hairline `rgba(23,23,21,.10)`. No green, no violet. The action is ink on paper. Colour lives in the glass, the washes, and the wave.
- Spacing on a 4/8/12/16/24 scale. Body 16px. Labels 13px. Controls at least 44px.
- Sentence-case copy. Buttons say what they do (“Continue with Google”, “Enter Commons”). Empty states say what to do next.
- Hover and press are short (150ms ease-out, press scale 0.98). The tab pill is the exception the owner asked for: a spring with a little overshoot. Reduced motion drops the stretch and uses a critically damped spring.
- Focus is a 2px action ring, offset 2px, with no transition. No blue tap highlight.

## Navigation

`SPEC.md` §4.1 used to describe a swipe-up sheet. The owner’s later decision replaces that with the floating pill tab bar (Chats, Friends, Communities, Discover, Me). The spec, this note, and both clients match that bar.
