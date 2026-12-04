import type {
  ActionMotionContinuitySettings,
  ActiveAnimationReferenceBinding,
  AnimationReferenceStyleProfile,
  NovelProject,
  SceneRecord,
  ShotRecord,
  VisualRefinementConfig,
  VisualStyleConfig,
} from './types';
import {
  formatReferenceAttribution,
  getVisualReferenceEntry,
  getVisualReferenceImagePath,
} from './visualReferenceLibrary';
import {
  ANIMATION_STYLE_TO_ART_STYLES,
  ANIMATION_TYPE_TO_ANIMATION_STYLES,
  ANIMATION_TYPE_TO_ART_STYLES,
  getAnimationStyleCompatibility,
  getArtStyleCompatibility,
  getCompatibleAnimationStyleIds,
  getCompatibleArtStyleIds,
  revalidateVisualStyleCompatibility,
  type CompatibilityResult,
  type VisualStyleCompatibilityPatchResult,
} from './visualStyleCompatibility';

export {
  ANIMATION_STYLE_TO_ART_STYLES,
  ANIMATION_TYPE_TO_ANIMATION_STYLES,
  ANIMATION_TYPE_TO_ART_STYLES,
  getAnimationStyleCompatibility,
  getArtStyleCompatibility,
  getCompatibleAnimationStyleIds,
  getCompatibleArtStyleIds,
  revalidateVisualStyleCompatibility,
  type CompatibilityResult,
  type VisualStyleCompatibilityPatchResult,
};

export interface VisualStyleOption {
  id: string;
  label: string;
  subtitle: string;
  description: string;
  promptDescriptor: string;
  previewImage: string;
  badge?: string;
  isCustom?: boolean;
  visualCharacteristics?: string[];
  styleProfile?: AnimationReferenceStyleProfile;
}

export interface VisualRefinementOption {
  id: string;
  label: string;
  description: string;
  promptDescriptor: string;
  previewImage: string;
  swatchHex?: string[];
  isAuto?: boolean;
  isCustom?: boolean;
}

export interface VisualRefinementCategorySpec {
  key: keyof VisualRefinementConfig;
  title: string;
  subtitle: string;
  options: VisualRefinementOption[];
}

export interface ContinuityStoryboardFrame {
  stepNumber: number;
  label: string;
  poseState: string;
  objectState: string;
  description: string;
  previewImage: string;
}

function slugifyStyleId(label: string): string {
  return label
    .toLowerCase()
    .replace(/2\.5d/g, '2-5d')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');
}

// ============================================================================
// COMPONENT 01 — ANIMATION TYPE (9 FINALIZED VISUAL-REFERENCE OPTIONS + CUSTOM)
// ============================================================================

export const ANIMATION_TYPE_OPTIONS: VisualStyleOption[] = [
  {
    id: '2D Animation',
    label: '2D Animation',
    subtitle: 'Inked cel & painted 2D frames',
    description:
      'Classic 2D animation combining crisp inked character outlines, expressive flat cel color planes, and hand-painted scenic backdrops.',
    promptDescriptor:
      '2D animation with crisp hand-inked contours, expressive cel-shaded fills, and layered two-dimensional scenic composition',
    previewImage: getVisualReferenceImagePath('animation-types', '2D Animation'),
    badge: '2D',
    visualCharacteristics: [
      'Hand-inked and painted 2D cel contours layered over illustrated scenic backdrops',
      'Clean flat and two-tone cel color planes free of 3D specular gloss',
      'Classic keyframe appeal and clear two-dimensional silhouette readability',
    ],
    styleProfile: {
      artAndRenderingStyle: 'Classic 2D ink-and-paint cel animation over painted scenic backgrounds',
      lineArtAndOutline: 'Crisp hand-inked tapered contours enclosing clean color shapes',
      colorPalette: 'Vibrant cel pigments balanced against painterly scenic background washes',
      lightingAndShading: 'Clean graphic two-tone cel shadow planes preserving line clarity',
      textureAndMaterial: 'Smooth painted cel pigment paired with subtle painted backdrop texture',
      characterDesign: 'Expressive 2D proportions built around clear line-of-action silhouettes',
      dimensionalityAndDepth: 'Layered 2D foreground cel planes separated from painted backdrop depth',
      animationCharacteristics: 'Classic 2D keyframe acting, arcs, and clean pose transitions',
    },
  },
  {
    id: '3D Animation',
    label: '3D Animation',
    subtitle: 'Volumetric CGI character animation',
    description:
      'Full volumetric 3D CGI character animation with sculpted geometry, subsurface skin and fur shading, and global illumination.',
    promptDescriptor:
      'feature-quality 3D CGI animation with volumetric geometry, physically plausible materials, subsurface scattering, and cinema lighting',
    previewImage: getVisualReferenceImagePath('animation-types', '3D Animation'),
    badge: '3D CGI',
    visualCharacteristics: [
      'Full 3D volumetric form with sculpted character meshes, fur, and foliage depth',
      'Soft subsurface scattering and physically grounded studio/outdoor illumination',
      'Authentic 3D spatial depth, contact shadows, and cinematic camera parallax',
    ],
    styleProfile: {
      artAndRenderingStyle: 'Feature-film volumetric 3D CGI character and world animation',
      lineArtAndOutline: 'Lineless smooth 3D geometric silhouettes with natural edge falloff',
      colorPalette: 'Rich naturalistic studio hues with balanced global color bounce',
      lightingAndShading: 'Physically grounded 3D global illumination with soft rim separation',
      textureAndMaterial: 'Detailed surface shaders across fur, cloth weave, timber, and foliage',
      characterDesign: 'Appealing volumetric 3D proportions with expressive eyes and sculpted volume',
      dimensionalityAndDepth: 'Full 3D spatial camera depth with realistic focal roll-off',
      animationCharacteristics: 'Fluid 24fps volumetric 3D weight transfer and secondary overlap',
    },
  },
  {
    id: '2.5D Animation',
    label: '2.5D Animation',
    subtitle: 'Multi-plane 2D in 3D depth',
    description:
      'Multi-plane 2.5D animation staging layered flat illustrated cards across true Z-depth space for dynamic camera parallax.',
    promptDescriptor:
      '2.5D multi-plane animation staging layered 2D painted scenic planes inside genuine 3D camera parallax depth',
    previewImage: getVisualReferenceImagePath('animation-types', '2.5D Animation'),
    badge: '2.5D',
    visualCharacteristics: [
      'Distinct 2D illustrated foreground, midground, and sky planes arranged in Z-depth',
      'Multi-plane camera parallax revealing spatial separation across flat painted layers',
      'Harmonized storybook gouache lighting unified across stacked depth cards',
    ],
    styleProfile: {
      artAndRenderingStyle: '2.5D multi-plane camera projection of layered 2D illustrated cards',
      lineArtAndOutline: 'Crisp illustrated contours outlining stacked foreground and scenic planes',
      colorPalette: 'Atmospheric aerial-perspective hues separating near and far depth layers',
      lightingAndShading: 'Directional painted lighting with atmospheric haze across depth planes',
      textureAndMaterial: 'Painterly illustration brushwork staged across distinct Z-depth cards',
      characterDesign: 'Illustrated 2D scale integrated smoothly into multi-plane diorama depth',
      dimensionalityAndDepth: 'Explicit Z-axis multi-plane spacing creating rich camera parallax',
      animationCharacteristics: 'Sweeping multi-plane camera pushes and layered foreground parallax',
    },
  },
  {
    id: 'Stop Motion',
    label: 'Stop Motion',
    subtitle: 'Tactile miniature puppetry',
    description:
      'Physical handcrafted stop-motion puppets and miniature diorama sets photographed frame by frame under real studio lighting.',
    promptDescriptor:
      'tactile physical stop-motion animation featuring handcrafted miniature puppets, real fabric and clay textures, and tabletop lighting',
    previewImage: getVisualReferenceImagePath('animation-types', 'Stop Motion'),
    badge: 'Stop-Mo',
    visualCharacteristics: [
      'Tangible physical miniature puppets with real stitched textiles and sculpted details',
      'Authentic handcrafted diorama environments illuminated by practical studio lamps',
      'Distinct macro-lens tabletop depth-of-field and stepped frame-by-frame charm',
    ],
    styleProfile: {
      artAndRenderingStyle: 'Physical handcrafted stop-motion miniature diorama photography',
      lineArtAndOutline: 'No drawn outlines — real physical material edges of sculpted clay, wood, and fabric',
      colorPalette: 'Warm tactile earthen studio tones and rich handcrafted material pigments',
      lightingAndShading: 'Authentic miniature stage spotlights with crisp real contact shadows',
      textureAndMaterial: 'Visible handcrafted clay, wool, stitched cloth, and miniature wood grain',
      characterDesign: 'Expressive articulated miniature puppet proportions with tactile charm',
      dimensionalityAndDepth: 'Authentic macro-lens tabletop depth with natural optical falloff',
      animationCharacteristics: 'Stepped 12fps physical stop-motion cadence with real weight',
    },
  },
  {
    id: 'Hybrid Animation',
    label: 'Hybrid Animation',
    subtitle: '2D linework + 3D space',
    description:
      'Hybrid animation seamlessly uniting expressive 2D drawn linework and painted strokes inside volumetric 3D camera environments.',
    promptDescriptor:
      'hybrid 2D/3D animation blending expressive hand-drawn 2D ink strokes and stylized shading inside volumetric 3D camera space',
    previewImage: getVisualReferenceImagePath('animation-types', 'Hybrid Animation'),
    badge: 'Hybrid',
    visualCharacteristics: [
      'Expressive 2D drawn ink lines and stylized color fills anchored on 3D geometry',
      'Volumetric 3D camera movement combined with illustrated 2D Grease Pencil energy',
      'Cohesive fusion of flat graphic contours and dimensional cinematic lighting',
    ],
    styleProfile: {
      artAndRenderingStyle: 'Hybrid 2D hand-drawn illustration integrated inside 3D volumetric scenes',
      lineArtAndOutline: 'Expressive variable-weight 2D ink contours wrapping 3D dimensional forms',
      colorPalette: 'Cohesive stylized cinema palette bridging graphic cel and atmospheric depth',
      lightingAndShading: '3D directional illumination rendered through stylized graphic shadow bands',
      textureAndMaterial: 'Hand-painted brush strokes blended cleanly with dimensional shader gradients',
      characterDesign: 'Appealing graphic character silhouettes able to rotate cleanly in 3D space',
      dimensionalityAndDepth: 'Full 3D spatial perspective dressed in crisp 2D illustrative styling',
      animationCharacteristics: 'Dynamic fusion of fluid 3D camera motion and snappy 2D pose acting',
    },
  },
  {
    id: 'Hand-Drawn',
    label: 'Hand-Drawn',
    subtitle: 'Organic pen & paper animation',
    description:
      'Traditional hand-drawn paper animation preserving organic pen-and-pencil draftsmanship, expressive line weight, and artist touch.',
    promptDescriptor:
      'traditional hand-drawn animation on paper with organic pen-and-ink linework, expressive hatching, and classic line-of-action appeal',
    previewImage: getVisualReferenceImagePath('animation-types', 'Hand-Drawn'),
    badge: 'Hand-Drawn',
    visualCharacteristics: [
      'Organic hand-drawn ink and graphite strokes showing human artist draftsmanship',
      'Expressive fluctuating line weight and lively paper-grain texture',
      'Pure pose-driven visual storytelling anchored in classic drawn silhouettes',
    ],
    styleProfile: {
      artAndRenderingStyle: 'Classic hand-drawn pen, ink, and graphite paper animation',
      lineArtAndOutline: 'Expressive hand-inked contours with natural nib taper and sketch vitality',
      colorPalette: 'Paper-toned monochrome or restrained translucent watercolor washes',
      lightingAndShading: 'Hand-hatched tonal modeling and clean graphic shadow shapes',
      textureAndMaterial: 'Authentic drawing paper tooth, ink absorption, and pencil grain',
      characterDesign: 'Organic expressive character drawings prioritizing lively silhouette appeal',
      dimensionalityAndDepth: '2D drawn perspective grounded by overlapping contour depth',
      animationCharacteristics: 'Artisanal frame-by-frame drawn timing with subtle organic line boil',
    },
  },
  {
    id: 'Frame-by-Frame',
    label: 'Frame-by-Frame',
    subtitle: 'Sequential pose progression',
    description:
      'True sequential frame-by-frame animation crafting every action beat individually for crisp athletic weight, timing, and motion arcs.',
    promptDescriptor:
      'sequential frame-by-frame animation emphasizing clear pose-to-pose progression, kinetic motion arcs, and authentic physical weight',
    previewImage: getVisualReferenceImagePath('animation-types', 'Frame-by-Frame'),
    badge: 'Frame-by-Frame',
    visualCharacteristics: [
      'Individually crafted keyframe and breakdown poses capturing natural momentum',
      'Crisp limb spacing, recoil, follow-through, and clean silhouette readability',
      'Authentic timing rhythm across fast bursts and deliberate held beats',
    ],
    styleProfile: {
      artAndRenderingStyle: 'Sequential pose-driven frame-by-frame character animation',
      lineArtAndOutline: 'Crisp high-readability contours tracking every anatomical motion arc',
      colorPalette: 'Focused high-contrast tonal separation clarifying fast action poses',
      lightingAndShading: 'Consistent directional shading tracking limb and torso rotation',
      textureAndMaterial: 'Clean sequential frame finish emphasizing crisp motion readability',
      characterDesign: 'Anatomically clear proportions engineered for complex locomotion cycles',
      dimensionalityAndDepth: 'Orthographic and three-quarter action staging with clear ground contact',
      animationCharacteristics: 'True frame-by-frame key, breakdown, and in-between motion progression',
    },
  },
  {
    id: 'Rotoscoping',
    label: 'Rotoscoping',
    subtitle: 'Live-action traced motion',
    description:
      'Animation traced frame by frame over live-action cinematography, preserving authentic human posture, weight, and natural motion.',
    promptDescriptor:
      'rotoscoped animation traced from live-action footage with realistic human proportions, natural garment weight, and bold graphic ink contours',
    previewImage: getVisualReferenceImagePath('animation-types', 'Rotoscoping'),
    badge: 'Rotoscope',
    visualCharacteristics: [
      'True-to-life human biomechanics and posture traced directly from live footage',
      'Expressive ink contours and simplified graphic shading over photographic perspective',
      'Hypnotic realistic cadence paired with stylized illustrated surface finish',
    ],
    styleProfile: {
      artAndRenderingStyle: 'Live-action traced rotoscope animation',
      lineArtAndOutline: 'Confident traced ink contours capturing authentic clothing and body folds',
      colorPalette: 'Grounded naturalistic tones simplified into cohesive graphic color planes',
      lightingAndShading: 'High-contrast two-tone shadow bands derived from real-world lighting',
      textureAndMaterial: 'Clean traced ink-and-paint surface preserving real fabric weight',
      characterDesign: 'Authentic live-action human proportions and subtle natural gesture',
      dimensionalityAndDepth: 'Real photographic lens perspective translated into illustrated planes',
      animationCharacteristics: 'Natural live-action movement cadence with subtle traced line boil',
    },
  },
  {
    id: 'Silhouette Animation',
    label: 'Silhouette Animation',
    subtitle: 'Backlit cutout shadow drama',
    description:
      'Theatrical backlit silhouette animation casting intricate dark figure cutouts against glowing tinted atmospheric backgrounds.',
    promptDescriptor:
      'backlit silhouette cutout animation with crisp pitch-black articulated figures staged against luminous glowing tinted skies and backdrops',
    previewImage: getVisualReferenceImagePath('animation-types', 'Silhouette Animation'),
    badge: 'Silhouette',
    visualCharacteristics: [
      'Razor-sharp pitch-black articulated cutout silhouettes rich with filigree detail',
      'Luminous warm amber, twilight blue, or parchment backlit atmospheric grounds',
      'High-drama theatrical shadowplay prioritizing unmistakable posture and profile',
    ],
    styleProfile: {
      artAndRenderingStyle: 'Backlit cutout silhouette shadowplay animation',
      lineArtAndOutline: 'Sharp die-cut dark silhouette edges replacing interior linework',
      colorPalette: 'Deep ink-black foreground figures contrasted against luminous amber or indigo glows',
      lightingAndShading: 'Strong atmospheric backlighting creating crisp rim separation and shadow depth',
      textureAndMaterial: 'Articulated matte dark paper cutouts over translucent backlit tinted glass',
      characterDesign: 'Iconic profile-focused silhouettes with ornate costume and limb readability',
      dimensionalityAndDepth: 'Layered translucent tinted background planes fading into backlit mist',
      animationCharacteristics: 'Graceful articulated cutout motion reminiscent of shadow-puppet cinema',
    },
  },
];

// Preserved legacy Animation Type definitions so older saved projects, ChatGPT Assistant,
// and Reference Classifier bindings continue functioning seamlessly without UI clutter.
const LEGACY_ANIMATION_TYPE_OPTIONS: VisualStyleOption[] = [
  {
    id: 'Traditional 2D Animation',
    label: 'Traditional 2D Animation',
    subtitle: 'Hand-drawn pencil & cel',
    description:
      'Hand-sketched pencil keyframe linework paired with hand-inked acetate cel contours and clean flat pigment fills.',
    promptDescriptor:
      'traditional hand-drawn 2D animation with expressive pencil draftsmanship, crisp inked cel outlines, and flat painted fills',
    previewImage: '/assets/aistudio/1795360393837_ca1ff318.jpg',
    badge: '2D Cel',
    visualCharacteristics: [
      'Hand-drawn pencil construction lines paired with inked cel overlays',
      'Organic tapered line weight and expressive pose silhouettes',
      'Clean flat cel color fills without 3D specular gloss',
    ],
    styleProfile: {
      artAndRenderingStyle: 'Traditional 2D hand-drawn keyframe and painted acetate cel animation',
      lineArtAndOutline: 'Expressive hand-inked tapered contours over rough pencil underdrawing',
      colorPalette: 'Warm skin tones and muted cel-painted primaries on clean paper/acetate ground',
      lightingAndShading: 'Minimal graphic two-tone cel shadows preserving line clarity',
      textureAndMaterial: 'Subtle graphite paper grain and smooth hand-painted cel pigment',
      characterDesign: 'Classic expressive 2D proportions built around clear line-of-action readability',
      dimensionalityAndDepth: 'Flat 2D hand-drawn picture plane with overlapping anatomical foreshortening',
      animationCharacteristics: 'Classic keyframe-driven 2D hand-drawn timing and clean pose appeal',
    },
  },
  {
    id: 'Digital 2D Animation',
    label: 'Digital 2D Animation',
    subtitle: 'Rigged 2D vector & mesh',
    description:
      'Clean layered 2D character turnaround built for digital skeletal rigging, mesh deformation, and vector compositing.',
    promptDescriptor:
      'clean digital 2D rigged animation with uniform vector contours, modular mesh layers, and crisp flat color planes',
    previewImage: '/assets/aistudio/1795360396446_7cb6596c.jpg',
    badge: '2D Rig',
    visualCharacteristics: [
      'Clean digital vector contours with uniform stroke weights',
      'Modular 2D turnaround rigging layers with mesh-ready anatomy',
      'Crisp flat shading and smooth digital compositing clarity',
    ],
    styleProfile: {
      artAndRenderingStyle: 'Modern digital 2D rigged character and vector compositing animation',
      lineArtAndOutline: 'Uniform crisp digital ink outlines around clean closed vector shapes',
      colorPalette: 'Balanced clean studio hues with high-contrast silhouette readability',
      lightingAndShading: 'Soft clean digital cel gradients with controlled rim separation',
      textureAndMaterial: 'Smooth digital vector and raster fills free of rough physical paper tooth',
      characterDesign: 'Consistent turnaround model-sheet proportions suited for skeletal bone rigs',
      dimensionalityAndDepth: 'Layered 2D cut-and-rigged character planes with clean overlap',
      animationCharacteristics: 'Smooth digital tween interpolation and crisp rigged joint articulation',
    },
  },
  {
    id: '2D Frame-by-Frame Cycle',
    label: '2D Frame-by-Frame Cycle',
    subtitle: 'Sequential pose sprite sheet',
    description:
      'Sequential 2D locomotion study with crisp dark ink outlines, simplified shaded volumes, and clear stride breakdown poses.',
    promptDescriptor:
      'classic 2D frame-by-frame pose animation with crisp black outlines, athletic figure shading, and readable motion arcs',
    previewImage: '/assets/aistudio/1795360445185_d389f347.jpg',
    badge: '2D Cycle',
    visualCharacteristics: [
      'Crisp inked 2D full-body silhouettes across sequential action phases',
      'Clean directional cel shading on clothing folds and anatomy',
      'High-clarity gesture readability emphasizing weight and stride arcs',
    ],
    styleProfile: {
      artAndRenderingStyle: 'Sequential 2D frame-by-frame character animation and pose-breakdown art',
      lineArtAndOutline: 'Sharp dark ink contours defining clothing folds and athletic silhouette',
      colorPalette: 'Clean grounded primaries and neutral tones with clear shadow separation',
      lightingAndShading: 'Single-direction crisp cel shadow blocks across limbs and torso',
      textureAndMaterial: 'Clean smooth 2D digital ink-and-paint surface finish',
      characterDesign: 'Grounded human proportions engineered for clear full-body locomotion arcs',
      dimensionalityAndDepth: '2D side-and-three-quarter orthographic action staging',
      animationCharacteristics: 'Frame-by-frame key-to-breakdown athletic weight transfer and follow-through',
    },
  },

  {
    id: 'Stylized 3D',
    label: 'Stylized 3D',
    subtitle: 'Sculpted graphic 3D',
    description:
      'Sculpted stylized 3D character design featuring bold graphic proportions, expressive big eyes, and tactile matte-satin shading.',
    promptDescriptor:
      'stylized 3D theatrical animation with sculpted chunky hair silhouettes, appealing proportions, and tactile matte shaders',
    previewImage: '/assets/aistudio/1795360399450_ab5b8396.jpg',
    badge: '3D Art',
    visualCharacteristics: [
      'Intentionally stylized 3D figurine silhouette with chunky sculpted hair locks',
      'Expressive oversized eyes paired with simplified graphic surface shaders',
      'Soft ambient occlusion emphasizing crisp sculptural form edges',
    ],
    styleProfile: {
      artAndRenderingStyle: 'Stylized 3D character animation with graphic sculptural appeal',
      lineArtAndOutline: 'Lineless sculpted 3D bevels and crisp ambient-occlusion silhouette edges',
      colorPalette: 'Clean graphic contrast between dark expressive eyes, warm peach skin, and teal-grey accents',
      lightingAndShading: 'Soft wrap-around stylized key light with gentle sculptural falloff',
      textureAndMaterial: 'Matte tactile clay-vinyl 3D surface finish with clean stylized sheen',
      characterDesign: 'Exaggerated stylized 3D proportions with large eyes and simplified readable limbs',
      dimensionalityAndDepth: 'Volumetric 3D sculptural space with shallow theatrical staging',
      animationCharacteristics: 'Snappy sculptural pose-to-pose 3D timing preserving clean silhouette appeal',
    },
  },
  {
    id: 'Anime',
    label: 'Anime',
    subtitle: 'Classic anime cel & backdrop',
    description:
      'Classic Japanese anime studio cel featuring hand-inked contours and sharp shadow planes composited over a painterly forest backdrop.',
    promptDescriptor:
      'classic Japanese theatrical anime cel animation with hand-inked linework and painterly watercolor nature backgrounds',
    previewImage: '/assets/aistudio/1795360409769_ad447183.jpg',
    badge: 'Anime',
    visualCharacteristics: [
      'Hand-inked anime cel foreground with crisp two-tone facial shadows',
      'Painterly gouache and watercolor foliage backdrop behind clear cel planes',
      'Classic anime eye highlights, delicate nose shading, and expressive hair strands',
    ],
    styleProfile: {
      artAndRenderingStyle: 'Classic Japanese anime cel animation over painterly scenic background',
      lineArtAndOutline: 'Fine hand-inked dark cel contours with delicate eyelash and hair taper',
      colorPalette: 'Warm natural skin tones balanced against atmospheric misty forest greens and slate sky',
      lightingAndShading: 'Crisp hard-edged cel shadow plane across face and neck',
      textureAndMaterial: 'Smooth cel foreground contrasted against textured watercolor/gouache foliage',
      characterDesign: 'Classic theatrical anime proportions with expressive eyes and understated realism',
      dimensionalityAndDepth: 'Distinct foreground character cel plane separated from soft painted backdrop',
      animationCharacteristics: 'Dramatic anime held-pose framing with subtle hair and wind movement',
    },
  },
  {
    id: 'Realistic Anime',
    label: 'Realistic Anime',
    subtitle: 'Cinematic high-detail anime',
    description:
      'High-detail seinen anime cinema with fine windblown hair strands, warm golden rim light, glowing embers, and atmospheric bokeh.',
    promptDescriptor:
      'high-detail realistic anime cinema style with fine hair strands, dramatic golden rim glow, embers, and shallow bokeh depth',
    previewImage: '/assets/aistudio/1795360404290_55a0241b.jpg',
    badge: 'Seinen',
    visualCharacteristics: [
      'Anatomically grounded anime facial structure with fine detailed iris reflections',
      'Warm orange-gold backlight rimming individual windblown hair strands',
      'Rich atmospheric depth-of-field, drifting ember particles, and moody night sky',
    ],
    styleProfile: {
      artAndRenderingStyle: 'Cinematic realistic seinen anime film rendering',
      lineArtAndOutline: 'Ultra-fine delicate ink contours blended seamlessly into soft painted shading',
      colorPalette: 'Deep twilight indigo contrasted against fiery amber-gold rim highlights',
      lightingAndShading: 'Dramatic warm edge rim light, soft facial gradient shading, and optical bloom',
      textureAndMaterial: 'Silky multi-layered hair strands, crisp uniform fabric, and luminous atmospheric haze',
      characterDesign: 'Grounded semi-realistic anime proportions with refined facial bone structure',
      dimensionalityAndDepth: 'Deep multi-layered theatrical lens depth with foreground ember bokeh',
      animationCharacteristics: 'Cinematic high-budget anime motion with delicate hair/cloth micro-physics',
    },
  },
  {
    id: 'Cartoon',
    label: 'Cartoon',
    subtitle: 'Classic ink-and-paint cartoon',
    description:
      'Vintage rubber-hose cartoon aesthetic with bold black ink outlines, oversized gloved hands, and vibrant flat primary colors.',
    promptDescriptor:
      'classic ink-and-paint cartoon animation with bold black outlines, rubber-hose limbs, oversized gloves, and saturated flat fills',
    previewImage: '/assets/aistudio/1795360412523_5d4c962a.jpg',
    badge: 'Cartoon',
    visualCharacteristics: [
      'Bold uniform black ink outlines with lively rubber-hose limb curves',
      'Classic oversized cartoon gloves, large expressive shoes, and cheerful face',
      'Saturated flat primary color fills with minimal flat shading',
    ],
    styleProfile: {
      artAndRenderingStyle: 'Classic golden-age ink-and-paint theatrical cartoon animation',
      lineArtAndOutline: 'Thick bold clean black outlines separating every silhouette element',
      colorPalette: 'High-contrast saturated crimson red, sunshine yellow, stark white, and ink black',
      lightingAndShading: 'Flat graphic fills with clean crisp drop shadows beneath feet',
      textureAndMaterial: 'Clean matte vintage ink-and-paint finish on bright neutral stage',
      characterDesign: 'Playful rubber-hose cartoon proportions with exaggerated hands, shoes, and grin',
      dimensionalityAndDepth: 'Flat graphic 2D stage with simple ground contact shadow',
      animationCharacteristics: 'Bouncy elastic squash-and-stretch cartoon timing and lively pose readability',
    },
  },
  {
    id: 'Chibi',
    label: 'Chibi',
    subtitle: 'Miniature SD proportions',
    description:
      'Endearing super-deformed chibi proportions with an oversized head, gleaming big eyes, crisp sticker-like outline, and soft pastel foliage.',
    promptDescriptor:
      'cute chibi super-deformed animation style with oversized head, large sparkling eyes, thick crisp silhouette outline, and pastel scenery',
    previewImage: '/assets/aistudio/1795360416673_21d4ce16.jpg',
    badge: 'Chibi',
    visualCharacteristics: [
      'Super-deformed ~1:1.5 head-to-body miniature proportions with tiny limbs',
      'Thick white-and-ink sticker contour separating cute character from backdrop',
      'Oversized glossy eyes, soft blush cheeks, and whimsical rounded foliage',
    ],
    styleProfile: {
      artAndRenderingStyle: 'Super-deformed chibi 2D illustration and miniature character animation',
      lineArtAndOutline: 'Clean crisp dark character ink lines framed by bright sticker-like silhouette trim',
      colorPalette: 'Soft sunny cream blonde, warm crimson ribbon, teal eyes, and cheerful meadow greens',
      lightingAndShading: 'Gentle rounded pastel cel highlights with bright hair sheen',
      textureAndMaterial: 'Smooth clean digital cel foreground over soft painted storybook scenery',
      characterDesign: 'Compact super-deformed chibi anatomy with oversized head and tiny expressive stance',
      dimensionalityAndDepth: 'Soft blurred distant storybook hills behind sharp foreground chibi silhouette',
      animationCharacteristics: 'Playful snappy micro-bounces, blinking sparkles, and expressive cute gestures',
    },
  },
  {
    id: 'Claymation',
    label: 'Claymation',
    subtitle: 'Sculpted plasticine stop-motion',
    description:
      'Hand-sculpted plasticine clay characters and woven miniature props photographed under warm tabletop stop-motion studio lighting.',
    promptDescriptor:
      'tactile claymation stop-motion aesthetic with hand-sculpted plasticine clay figures, miniature woven props, and real tabletop lighting',
    previewImage: '/assets/aistudio/1795360426923_970ba5c8.jpg',
    badge: 'Clay',
    visualCharacteristics: [
      'Sculpted plasticine clay skin, oversized grin, and molded knit vest grooves',
      'Real tactile miniature props including woven baskets, ceramics, and patterned cloth',
      'Authentic physical tabletop stop-motion studio lighting and shallow depth',
    ],
    styleProfile: {
      artAndRenderingStyle: 'Physical hand-sculpted plasticine claymation stop-motion cinema',
      lineArtAndOutline: 'No drawn outlines — soft real-world edges from sculpted clay bevels',
      colorPalette: 'Warm earthy plasticine peach, forest knit green, terracotta orange, and cozy cream',
      lightingAndShading: 'Warm tactile physical miniature stage spotlighting with realistic shadow falloff',
      textureAndMaterial: 'Visible sculpted clay surface sheen, tool marks, woven twine, and miniature porcelain',
      characterDesign: 'Expressive caricatured plasticine proportions with prominent brow, nose, and wide grin',
      dimensionalityAndDepth: 'Authentic macro-lens tabletop miniature depth with soft background falloff',
      animationCharacteristics: 'Stepped frame-by-frame tactile clay stop-motion cadence with real physical presence',
    },
  },
  {
    id: 'Puppet Stop Motion',
    label: 'Puppet Stop Motion',
    subtitle: 'Tactile miniature puppet stage',
    description:
      'Articulated textile and yarn-hair stop-motion puppets holding miniature books inside a handcrafted brick diorama room.',
    promptDescriptor:
      'handcrafted puppet stop-motion animation featuring stitched fabric garments, yarn hair, and miniature brick diorama lighting',
    previewImage: '/assets/aistudio/1795360424355_2f19af30.jpg',
    badge: 'Puppet',
    visualCharacteristics: [
      'Handcrafted articulated puppets with yarn hair, stitched textile clothes, and sculpted heads',
      'Miniature handcrafted set featuring brick walls, framed paintings, and tiny bound books',
      'Warm moody practical room lighting and shallow macro diorama depth of field',
    ],
    styleProfile: {
      artAndRenderingStyle: 'Handcrafted articulated armature puppet stop-motion miniature photography',
      lineArtAndOutline: 'No drawn lines — tactile physical edges of wool yarn, stitched fabric, and sculpted heads',
      colorPalette: 'Warm amber ochre, terracotta brick brown, soft mint shirt, and cozy shadow tones',
      lightingAndShading: 'Intimate moody directional miniature stage light casting soft real shadows',
      textureAndMaterial: 'Fibrous yarn strands, stitched cotton cloth, miniature brick mortar, and paper books',
      characterDesign: 'Expressive tactile puppet heads with inset eyes and articulated padded hands',
      dimensionalityAndDepth: 'True physical miniature diorama set depth with soft foreground book blur',
      animationCharacteristics: 'Deliberate physical stop-motion armature movement with subtle textile micro-shifts',
    },
  },
  {
    id: 'Cut-out Animation',
    label: 'Cut-out Animation',
    subtitle: 'Articulated paper cutout rig',
    description:
      'Modular flat craft-paper limbs, curly hair piece, and torso arranged as an articulated 2D cutout animation puppet rig.',
    promptDescriptor:
      'articulated 2D cut-out paper animation with modular flat limb pieces, clean silhouette joints, and layered craft texture',
    previewImage: '/assets/aistudio/1795360430765_376ffbaf.jpg',
    badge: 'Cut-out',
    visualCharacteristics: [
      'Modular separated body limbs, head, hair, and clothing cutouts for joint pinning',
      'Clean flat paper silhouette edges with crisp layered graphic contrast',
      'Distinct overlapping 2D plane assembly around articulated shoulder/knee pivots',
    ],
    styleProfile: {
      artAndRenderingStyle: 'Articulated flat 2D paper cut-out puppet animation',
      lineArtAndOutline: 'Crisp die-cut paper edges with subtle hand-inked detail inside flat fills',
      colorPalette: 'Vibrant marigold orange dress, deep indigo hair, warm tan skin, and clean studio white',
      lightingAndShading: 'Flat matte cutout planes with minimal overlapping paper-layer drop shadow',
      textureAndMaterial: 'Clean matte cardstock and craft-paper surface finish',
      characterDesign: 'Stylized modular cutout proportions with rounded joints designed for pivot rotation',
      dimensionalityAndDepth: 'Flat layered Z-planes stacked closely like a physical cutout stage',
      animationCharacteristics: 'Charming hinged pivot articulation and crisp stepped 2D cutout motion',
    },
  },
  {
    id: 'Rotoscope',
    label: 'Rotoscope',
    subtitle: 'Live-action traced ink',
    description:
      'Realistic human movement traced directly from live-action footage into bold graphic black-ink contours and flat cel-shaded tones.',
    promptDescriptor:
      'rotoscoped animation with live-action traced human anatomy, bold black ink outlines, and simplified flat graphic color fills',
    previewImage: '/assets/aistudio/1795360432668_6628059b.jpg',
    badge: 'Rotoscope',
    visualCharacteristics: [
      'Authentic human posture and silhouette traced faithfully from live-action reference',
      'Bold uniform black ink outlines with simplified flat skin and clothing color blocks',
      'Graphic contrast shadows capturing real-world garment folds and hair motion',
    ],
    styleProfile: {
      artAndRenderingStyle: 'Live-action traced rotoscope 2D graphic animation',
      lineArtAndOutline: 'Bold confident black traced contours outlining realistic clothing and limb posture',
      colorPalette: 'Grounded realistic hair and denim hues simplified into clean flat graphic swatches',
      lightingAndShading: 'High-contrast graphic two-tone shadow bands traced from real photographic light',
      textureAndMaterial: 'Crisp flat posterized digital ink fills preserving natural fabric silhouettes',
      characterDesign: 'True-to-life human anatomical proportions derived directly from live photography',
      dimensionalityAndDepth: 'Real-world photographic perspective flattened into bold graphic 2D planes',
      animationCharacteristics: 'Organic live-action motion cadence translated into hypnotic traced ink frames',
    },
  },
  {
    id: 'Motion Comic',
    label: 'Motion Comic',
    subtitle: 'Animated graphic-novel panels',
    description:
      'Multi-panel graphic novel staging with diagonal black gutters, crisp speech balloons, dramatic angles, and luminous cyan energy accents.',
    promptDescriptor:
      'cinematic motion comic aesthetic with multi-panel graphic novel framing, heavy ink linework, speech balloons, and glowing energy FX',
    previewImage: '/assets/aistudio/1795360443196_254a3898.jpg',
    badge: 'Comic',
    visualCharacteristics: [
      'Dynamic comic-book panels separated by crisp diagonal black gutters',
      'Bold inked character contours, stylized speech bubbles, and glowing cyan energy highlights',
      'Layered foreground character art staged for parallax comic-panel motion',
    ],
    styleProfile: {
      artAndRenderingStyle: 'Layered animated graphic-novel motion comic production',
      lineArtAndOutline: 'Heavy crisp comic-book ink linework and dramatic panel border framing',
      colorPalette: 'Moody slate shadows contrasted with electric cyan energy glows and warm comic skin tones',
      lightingAndShading: 'High-contrast comic ink spotting with luminous digital energy rim light',
      textureAndMaterial: 'Graphic print ink texture paired with glowing sci-fi digital overlays',
      characterDesign: 'Expressive comic-book character styling with sharp silhouette clarity across panels',
      dimensionalityAndDepth: 'Parallax-separated comic illustration planes framed inside angled gutters',
      animationCharacteristics: 'Dynamic comic panel camera pushes, floating dialogue reveals, and glowing FX pulses',
    },
  },
  {
    id: 'Hybrid 2D/3D',
    label: 'Hybrid 2D/3D',
    subtitle: '2D illustration + 3D volume',
    description:
      'Sketchy hand-drawn 2D room and stylized character seamlessly interacting with a glowing volumetric 3D floating cube and light trails.',
    promptDescriptor:
      'hybrid 2D/3D animation combining expressive sketchy 2D character and room linework with volumetric 3D lighting and objects',
    previewImage: '/assets/aistudio/1795360447086_84b87c8a.jpg',
    badge: 'Hybrid',
    visualCharacteristics: [
      'Hand-sketched 2D character and library bookshelves merged with 3D volumetric form',
      'Glowing 3D energy trails casting real-time pink-gold radial light onto 2D surfaces',
      'Seamless spatial blend of painterly perspective lines and 3D camera staging',
    ],
    styleProfile: {
      artAndRenderingStyle: 'Hybrid 2D hand-drawn illustration integrated inside volumetric 3D lighting space',
      lineArtAndOutline: 'Loose expressive 2D pencil-ink lines juxtaposed against clean 3D geometric edges',
      colorPalette: 'Dreamy lavender-violet studio ambience lit by warm glowing golden-pink light trails',
      lightingAndShading: '3D volumetric emissive glow casting radial illumination across 2D painted floors',
      textureAndMaterial: 'Sketchbook illustration strokes blended with sleek luminous 3D particles',
      characterDesign: 'Stylized 2D character with expressive hair silhouette seated naturally in 3D perspective',
      dimensionalityAndDepth: 'Wide 3D architectural perspective anchoring flat-drawn character & props',
      animationCharacteristics: 'Dynamic interaction between 2D character acting and fluid 3D volumetric FX/camera',
    },
  },
  {
    id: 'Motion Graphics',
    label: 'Motion Graphics',
    subtitle: 'Kinetic vector & typography',
    description:
      'Bold geometric color-blocked typography, sharp vector shards, and rhythmic orbital motion paths on a stark black canvas.',
    promptDescriptor:
      'cinematic kinetic motion graphics featuring bold color-blocked geometric typography, crisp vector shapes, and orbital sweeps',
    previewImage: '/assets/aistudio/1795360451891_a5436f2c.jpg',
    badge: 'MoGraph',
    visualCharacteristics: [
      'Bold color-blocked Bauhaus-inspired geometric typography and negative space',
      'Crisp flat vector shards and sweeping orbital motion arcs against deep black',
      'High-contrast graphic design rhythm built around shape morphs and kinetic layout',
    ],
    styleProfile: {
      artAndRenderingStyle: 'Kinetic 2D vector motion graphics and bold graphic design animation',
      lineArtAndOutline: 'Razor-sharp lineless vector geometry and sweeping curved stroke ribbons',
      colorPalette: 'Punchy electric violet, warm marigold yellow, emerald green, coral orange, and pure black',
      lightingAndShading: 'Flat solid graphic color blocks with zero photographic shading clutter',
      textureAndMaterial: 'Ultra-crisp clean vector digital matte finish',
      characterDesign: 'Graphic symbolic geometry and expressive typographic staging',
      dimensionalityAndDepth: '2D graphic hierarchy layered via overlapping color blocks and orbital arcs',
      animationCharacteristics: 'Snappy rhythmic easing, geometric wipe transitions, and kinetic typography beats',
    },
  },
  {
    id: 'Realistic CGI',
    label: 'Realistic CGI',
    subtitle: 'Photoreal cinematic CGI',
    description:
      'Photorealistic digital human portrait with natural skin pores, backlit stray hair wisps, weathered fabric, and 35mm golden-hour bokeh.',
    promptDescriptor:
      'photorealistic cinematic CGI film look with true-to-life skin micro-texture, backlit hair wisps, weathered cloth, and 35mm bokeh',
    previewImage: '/assets/aistudio/1795360449718_e3c0450f.jpg',
    badge: 'Photoreal',
    visualCharacteristics: [
      'Authentic skin micro-texture, subtle blemishes, and natural optical eye catchlights',
      'Warm golden-hour rim light catching fine individual hair strands and denim collar weave',
      'Shallow 35mm cinema lens depth-of-field with soft natural outdoor bokeh',
    ],
    styleProfile: {
      artAndRenderingStyle: 'Photorealistic live-action-grade digital human CGI cinematography',
      lineArtAndOutline: 'Lineless optical film edges with natural lens focus roll-off',
      colorPalette: 'Naturalistic warm golden-hour amber highlights balanced against muted teal-slate shadow',
      lightingAndShading: 'Physically accurate ray-traced golden backlight with soft natural sky fill',
      textureAndMaterial: 'Photoreal skin pores, individual fine hair fibers, and authentic woven cotton denim',
      characterDesign: 'True-to-life human facial proportions and natural candid micro-expressions',
      dimensionalityAndDepth: 'Cinematic 35mm anamorphic depth-of-field separating subject from creamy bokeh',
      animationCharacteristics: 'Grounded live-action human biomechanics, subtle breath, and natural gaze shifts',
    },
  },
  {
    id: 'Chinese Donghua',
    label: 'Chinese Donghua',
    subtitle: 'Xianxia 3D martial cinema',
    description:
      'Chinese 3D Xianxia cultivator cinema featuring flowing silver-white silk hanfu robes, misty mountain spires, and luminous golden qi ribbons.',
    promptDescriptor:
      'Chinese Donghua 3D Xianxia animation with ornate embroidered silver-white hanfu robes, misty mountain cliffs, and golden qi aura',
    previewImage: '/assets/aistudio/1795278562292_e0d914a5.jpg',
    badge: 'Donghua',
    visualCharacteristics: [
      'Refined Eastern Xianxia aesthetics with intricate silver-white embroidered hanfu robes',
      'Floating martial stance poised amidst towering misty peaks and glowing golden energy trails',
      'Polished 3D Donghua character beauty with flowing dark hair and dramatic silk physics',
    ],
    styleProfile: {
      artAndRenderingStyle: 'High-budget Chinese 3D Donghua Xianxia fantasy cinema',
      lineArtAndOutline: 'Refined semi-realistic 3D silhouettes accented by delicate silver filigree details',
      colorPalette: 'Ethereal cloud white, cool misty jade-slate, metallic silver, and radiant golden qi',
      lightingAndShading: 'Atmospheric sunlit cliff mist paired with luminous golden aura rim glow',
      textureAndMaterial: 'Layered flowing silk gauze, embroidered brocade, and sculpted dark hair strands',
      characterDesign: 'Graceful idealized Xianxia cultivator proportions with serene poised expression',
      dimensionalityAndDepth: 'Epic vertical mountain vista depth veiled in drifting volumetric clouds',
      animationCharacteristics: 'Fluid weightless martial-arts silk billowing and luminous spirit-energy motion',
    },
  },
  {
    id: 'Pop Vector 2D',
    label: 'Pop Vector 2D',
    subtitle: 'Bold pop-art vector style',
    description:
      'Surreal pop-vector illustration featuring bold dark ink outlines, vibrant neon gradient liquid forms, and playful cartoon motifs.',
    promptDescriptor:
      'bold pop-art 2D vector animation with thick dark outlines, neon gradient liquid shapes, and surreal retro cartoon motifs',
    previewImage: '/assets/aistudio/1795360454760_dd0b69cf.jpg',
    badge: 'Pop 2D',
    visualCharacteristics: [
      'Vibrant neon pink, acid lime, and electric cyan pop-art color gradients',
      'Bold dark cartoon ink outlines wrapping playful melting surreal motifs',
      'High-energy retro-futuristic 2D vector illustration aesthetic',
    ],
    styleProfile: {
      artAndRenderingStyle: 'Surreal vibrant 2D pop-vector cartoon illustration and psychedelic animation',
      lineArtAndOutline: 'Crisp bold uniform black ink outlines defining playful pop-art iconography',
      colorPalette: 'Electric neon magenta, cyan, lemon yellow, acid green, and candy coral',
      lightingAndShading: 'Flat bold pop color blocks accented by smooth neon airbrush gradients',
      textureAndMaterial: 'Clean glossy digital sticker and silkscreen vector print surface',
      characterDesign: 'Expressive surreal pop-cartoon shapes, floating eyes, and stylized graphic silhouettes',
      dimensionalityAndDepth: 'Overlapping bold 2D graphic stickers and wavy psychedelic background stripes',
      animationCharacteristics: 'Energetic undulating liquid loops, snappy pop transitions, and rhythmic morphing',
    },
  },
];

export const CUSTOM_ANIMATION_TYPE_OPTION: VisualStyleOption = {
  id: 'Custom Description',
  label: 'Custom Description',
  subtitle: 'Define bespoke medium',
  description:
    'Specify your own custom animation medium or hybrid visual style not covered by the 9 reference styles.',
  promptDescriptor: 'custom user-defined animation medium',
  previewImage: '/visual-styles/anim-type-custom-description.svg',
  badge: 'Custom',
  isCustom: true,
};

export const ANIMATION_TYPE_ALL_OPTIONS: VisualStyleOption[] = [
  ...ANIMATION_TYPE_OPTIONS,
  CUSTOM_ANIMATION_TYPE_OPTION,
];

const ALL_ANIMATION_TYPE_LOOKUP_OPTIONS: VisualStyleOption[] = [
  ...ANIMATION_TYPE_OPTIONS,
  ...LEGACY_ANIMATION_TYPE_OPTIONS,
  CUSTOM_ANIMATION_TYPE_OPTION,
];

const ANIMATION_TYPE_ALIASES: Record<string, string> = {
  'custom animation type': 'Custom Description',
  'custom description': 'Custom Description',
  'chinese dhounghua': 'Chinese Donghua',
  'chinese donghua': 'Chinese Donghua',
  donghua: 'Chinese Donghua',
  'pixel animation': 'Pixel Animation',
};

const LEGACY_ANIMATION_TYPE_IDS = new Set([
  'Pixel Animation',
  ...LEGACY_ANIMATION_TYPE_OPTIONS.map((o) => o.id),
]);

export function isCurrentAnimationTypeId(id?: string | null): boolean {
  if (!id) return false;
  if (id === 'Auto' || id === CUSTOM_ANIMATION_TYPE_OPTION.id) return true;
  return ANIMATION_TYPE_OPTIONS.some((o) => o.id === id);
}

export function isSupportedAnimationTypeId(id?: string | null): boolean {
  if (!id) return false;
  if (isCurrentAnimationTypeId(id)) return true;
  return LEGACY_ANIMATION_TYPE_IDS.has(id);
}

export function buildBuiltinAnimationReferenceBinding(
  animationTypeId?: string | null
): ActiveAnimationReferenceBinding | null {
  const canonical = canonicalizeAnimationTypeId(animationTypeId);
  if (!canonical || canonical === 'Auto' || canonical === CUSTOM_ANIMATION_TYPE_OPTION.id) {
    return null;
  }
  const opt =
    ANIMATION_TYPE_OPTIONS.find((o) => o.id === canonical) ??
    LEGACY_ANIMATION_TYPE_OPTIONS.find((o) => o.id === canonical);
  if (!opt) return null;
  const filename = opt.previewImage.split('/').pop() || null;
  return {
    animationTypeId: canonical,
    imageUrl: opt.previewImage,
    originalFilename: filename,
    customStyleLabel: null,
    visualCharacteristics: opt.visualCharacteristics
      ? [...opt.visualCharacteristics]
      : [opt.description],
    styleProfile: opt.styleProfile ?? null,
    approvedAt: null,
  };
}

export function canonicalizeAnimationTypeId(rawId?: string | null): string {
  if (!rawId || typeof rawId !== 'string') return '';
  const trimmed = rawId.trim();
  if (!trimmed) return '';
  if (trimmed.toLowerCase() === 'auto') return 'Auto';
  const aliasMatch = ANIMATION_TYPE_ALIASES[trimmed.toLowerCase()];
  if (aliasMatch) return aliasMatch;
  const exact = ALL_ANIMATION_TYPE_LOOKUP_OPTIONS.find(
    (opt) => opt.id.toLowerCase() === trimmed.toLowerCase() || opt.label.toLowerCase() === trimmed.toLowerCase()
  );
  return exact ? exact.id : trimmed;
}

// ============================================================================
// COMPONENT 02 — ART STYLE (29 CATEGORIES)
// ============================================================================

const ART_STYLE_DEFS: Array<{ label: string; subtitle: string; description: string; descriptor: string }> = [
  {
    label: 'Hand-drawn',
    subtitle: 'Organic graphite & ink',
    description: 'Expressive hand-sketched contours with natural pencil pressure.',
    descriptor: 'hand-drawn ink and graphite illustration style',
  },
  {
    label: 'Watercolor',
    subtitle: 'Translucent pigment blooms',
    description: 'Soft wet-on-wet pigment bleeds on textured cold-press cotton paper.',
    descriptor: 'delicate translucent watercolor painting with wet paper blooms',
  },
  {
    label: 'Oil Painting',
    subtitle: 'Rich impasto brushwork',
    description: 'Deep classical oil pigments with visible directional canvas strokes.',
    descriptor: 'classical oil painting art style with rich impasto texture',
  },
  {
    label: 'Gouache',
    subtitle: 'Matte opaque velvet paint',
    description: 'Velvety matte gouache layers beloved in classic animated backgrounds.',
    descriptor: 'opaque matte gouache background painting style',
  },
  {
    label: 'Ink Wash',
    subtitle: 'Sumi-e monochrome flow',
    description: 'Fluid calligraphic ink washes balancing atmospheric negative space.',
    descriptor: 'traditional ink wash painting with atmospheric brush gradients',
  },
  {
    label: 'Digital Painting',
    subtitle: 'Concept-art brushwork',
    description: 'Layered cinema concept art blending sharp focal detail and soft atmosphere.',
    descriptor: 'cinematic digital concept art painting style',
  },
  {
    label: 'Painterly',
    subtitle: 'Expressive visible strokes',
    description: 'Broad luminous brushstrokes emphasizing light, mood and color harmony.',
    descriptor: 'expressive painterly art style with visible luminous strokes',
  },
  {
    label: 'Cel-Shaded',
    subtitle: 'Crisp two-tone shadow bands',
    description: 'Clean graphic cel shadow shapes with razor-sharp rim highlights.',
    descriptor: 'crisp cel-shaded anime/animation art style with clean shadow planes',
  },
  {
    label: 'Photorealistic',
    subtitle: 'True-to-life optical detail',
    description: 'Authentic skin pores, natural fabric weave and physical optical refraction.',
    descriptor: 'photorealistic optical film fidelity',
  },
  {
    label: 'Semi-Realistic',
    subtitle: 'Grounded stylized beauty',
    description: 'Balanced blend of believable anatomy and refined artistic stylization.',
    descriptor: 'semi-realistic illustrated film art style',
  },
  {
    label: 'Cartoon Art',
    subtitle: 'Playful graphic appeal',
    description: 'Clean bold shapes and simplified appealing visual rhythm.',
    descriptor: 'stylized cartoon illustration art style',
  },
  {
    label: 'Flat Vector',
    subtitle: 'Geometric clean fills',
    description: 'Minimalist razor-clean vector geometry with crisp solid color planes.',
    descriptor: 'clean flat vector geometric illustration style',
  },
  {
    label: 'Vintage / Retro',
    subtitle: 'Nostalgic mid-century print',
    description: 'Warm nostalgic print hues, halftone paper grain and classic framing.',
    descriptor: 'vintage retro mid-century print and film color aesthetic',
  },
  {
    label: 'Pixel Art',
    subtitle: 'Crisp pixel mosaic',
    description: 'Deliberately placed pixel grid artistry and classic ordered dithering.',
    descriptor: 'high-craft detailed pixel art style',
  },
  {
    label: 'Paper Cut Art',
    subtitle: 'Shadow-box cardstock layers',
    description: 'Cut colored paper planes stacked for tangible diorama depth shadows.',
    descriptor: 'layered paper cut diorama shadow-box art style',
  },
  {
    label: 'Woodblock Print',
    subtitle: 'Carved relief ink lines',
    description: 'Ukiyo-e inspired carved wood grain impressions and bold keyblock outlines.',
    descriptor: 'traditional woodblock print carving and flat pigment style',
  },
  {
    label: 'Clay Texture',
    subtitle: 'Matte sculpted surfaces',
    description: 'Soft matte sculpted surface imperfections and warm miniature lighting.',
    descriptor: 'sculpted matte clay surface texture art style',
  },
  {
    label: 'Charcoal',
    subtitle: 'Smudged dramatic chiaroscuro',
    description: 'Deep velvety blacks, erased highlights and textured charcoal dust.',
    descriptor: 'dramatic smudged charcoal chiaroscuro drawing style',
  },
  {
    label: 'Pastel Art',
    subtitle: 'Soft chalky luminosity',
    description: 'Gentle chalk pastel strokes with powdery luminous color transitions.',
    descriptor: 'soft chalk pastel illustration with powdery texture',
  },
  {
    label: 'Colored Pencil',
    subtitle: 'Warm crosshatched grain',
    description: 'Layered wax-pencil hatching over fine-tooth sketchbook paper.',
    descriptor: 'textured colored pencil sketchbook illustration style',
  },
  {
    label: 'Engraving',
    subtitle: 'Etched copperplate hatching',
    description: 'Intricate parallel crosshatching lines evoking vintage bookplate etchings.',
    descriptor: 'classical copperplate engraving crosshatch etching style',
  },
  {
    label: 'Comic Book',
    subtitle: 'Bold ink & halftone drama',
    description: 'Dynamic black ink spotting, speed accents and graphic novel framing.',
    descriptor: 'graphic novel comic book ink and halftone art style',
  },
  {
    label: 'Low Poly',
    subtitle: 'Faceted angular geometry',
    description: 'Clean faceted triangles catching crisp directional specular planes.',
    descriptor: 'stylized faceted low-poly geometric art style',
  },
  {
    label: 'Isometric Art',
    subtitle: 'Architectural precision grid',
    description: 'Parallel axonometric dioramas rich with miniature environmental detail.',
    descriptor: 'detailed isometric architectural diorama art style',
  },
  {
    label: 'Surrealism',
    subtitle: 'Dreamlike symbolic imagery',
    description: 'Poetic dream logic, impossible architecture and uncanny visual metaphors.',
    descriptor: 'poetic surrealist fine-art aesthetic',
  },
  {
    label: 'Art Nouveau',
    subtitle: 'Organic flowing filigree',
    description: 'Whip-lash botanical curves, ornamental gold frames and muted jewel tones.',
    descriptor: 'ornate Art Nouveau flowing line and botanical gold-leaf style',
  },
  {
    label: 'Gothic Art',
    subtitle: 'Moody architectural shadow',
    description: 'Pointed arches, deep nocturnal shadows and dramatic atmospheric mist.',
    descriptor: 'moody Gothic architectural chiaroscuro art style',
  },
  {
    label: 'Stained Glass',
    subtitle: 'Luminous leaded mosaic',
    description: 'Backlit jewel-toned glass shards joined by bold dark lead came lines.',
    descriptor: 'backlit stained glass mosaic illustration with dark lead lines',
  },
  {
    label: 'Custom Art Style',
    subtitle: 'Define bespoke visual look',
    description: 'Enter your own custom surface treatment, medium or artistic reference.',
    descriptor: 'custom user-defined visual art style',
  },
];

export const ART_STYLE_OPTIONS: VisualStyleOption[] = ART_STYLE_DEFS.map((def) => ({
  id: def.label,
  label: def.label,
  subtitle: def.subtitle,
  description: def.description,
  promptDescriptor: def.descriptor,
  previewImage: `/visual-styles/art-style-${slugifyStyleId(def.label)}.svg`,
  isCustom: def.label === 'Custom Art Style',
}));

// ============================================================================
// COMPONENT 03 — ANIMATION STYLE (11 CATEGORIES — MOVEMENT & TIMING BEHAVIOR)
// ============================================================================

const ANIMATION_STYLE_DEFS: Array<{ label: string; subtitle: string; description: string; motionCue: string }> = [
  {
    label: 'Smooth Animation',
    subtitle: 'Silky 24fps continuous arcs',
    description: 'Continuous fluid interpolation on every frame with natural ease-in and ease-out.',
    motionCue: 'smooth continuous 24fps arc interpolation with gentle ease-in and ease-out',
  },
  {
    label: 'Limited Animation',
    subtitle: 'Held poses on twos/threes',
    description: 'Economical dramatic holds accented by purposeful pose transitions.',
    motionCue: 'deliberate limited-animation held key poses on twos and threes with crisp pose snaps',
  },
  {
    label: 'Exaggerated Animation',
    subtitle: 'Bold squash, stretch & smear',
    description: 'High-energy anticipation, elastic arcs and expressive silhouette exaggeration.',
    motionCue: 'exaggerated squash-and-stretch anticipation, expressive arcs and bold silhouette follow-through',
  },
  {
    label: 'Realistic Motion',
    subtitle: 'True physical weight & inertia',
    description: 'Grounded human biomechanics, believable center-of-gravity and cloth inertia.',
    motionCue: 'physically grounded realistic motion with authentic body weight, balance and cloth inertia',
  },
  {
    label: 'Stylized Motion',
    subtitle: 'Choreographed rhythmic beats',
    description: 'Intentional rhythmic pacing where poses hit crisp musical/dramatic accents.',
    motionCue: 'choreographed stylized motion hitting crisp sculptural silhouette beats',
  },
  {
    label: 'Dynamic Anime Motion',
    subtitle: 'Impact frames & speed smears',
    description: 'Explosive burst acceleration, subtle camera shake and high-tension held beats.',
    motionCue: 'dynamic anime motion with explosive acceleration, impact smear energy and dramatic stillness',
  },
  {
    label: 'Slow Motion',
    subtitle: 'Suspended high-speed grace',
    description: 'Stretched micro-moments highlighting drifting rain, hair, fabric and emotion.',
    motionCue: 'high-frame-rate slow motion capturing micro-expressions, drifting rain and suspended cloth movement',
  },
  {
    label: 'Snappy Motion',
    subtitle: 'Punchy fast pose-to-pose cuts',
    description: 'Rapid crisp transitions from anticipation straight into decisive key poses.',
    motionCue: 'snappy pose-to-pose motion with minimal transition frames and crisp settle',
  },
  {
    label: 'Fluid Motion',
    subtitle: 'Flowing unbroken choreography',
    description: 'Graceful water-like kinetic continuity carrying every gesture seamlessly forward.',
    motionCue: 'continuous flowing fluid choreography where every gesture melts into the next',
  },
  {
    label: 'Stop Motion Movement',
    subtitle: 'Tactile stepped 12fps jitter',
    description: 'Authentic stepped frame-by-frame miniature cadence with tactile micro-texture.',
    motionCue: 'tactile stepped 12fps stop-motion frame cadence with physical miniature weight',
  },
  {
    label: 'Custom Animation Style',
    subtitle: 'Define bespoke motion cadence',
    description: 'Describe your own custom frame cadence, physics or motion pacing.',
    motionCue: 'custom user-defined movement pacing and animation physics',
  },
];

export const ANIMATION_STYLE_OPTIONS: VisualStyleOption[] = ANIMATION_STYLE_DEFS.map((def) => ({
  id: def.label,
  label: def.label,
  subtitle: def.subtitle,
  description: def.description,
  promptDescriptor: def.motionCue,
  previewImage: `/visual-styles/anim-style-${slugifyStyleId(def.label)}.svg`,
  isCustom: def.label === 'Custom Animation Style',
}));

// ============================================================================
// COMPONENT 04 — VISUAL REFINEMENT (5 INDEPENDENT SUB-CATEGORIES)
// ============================================================================

function makeRefinementOption(
  categoryPrefix: string,
  label: string,
  description: string,
  promptDescriptor: string,
  swatchHex?: string[]
): VisualRefinementOption {
  return {
    id: label,
    label,
    description,
    promptDescriptor,
    previewImage: `/visual-styles/ref-${categoryPrefix}-${slugifyStyleId(label)}.svg`,
    swatchHex,
    isAuto: label === 'Auto',
    isCustom: label === 'Custom',
  };
}

export const VISUAL_REFINEMENT_CATEGORIES: VisualRefinementCategorySpec[] = [
  {
    key: 'lighting',
    title: 'A. Lighting',
    subtitle: 'Key light, contrast ratio & atmosphere',
    options: [
      makeRefinementOption('lighting', 'Auto', 'AI selects lighting per scene mood and time of day.', ''),
      makeRefinementOption('lighting', 'Natural Lighting', 'Authentic daylight or practical ambient bounce.', 'naturalistic ambient daylight'),
      makeRefinementOption('lighting', 'Cinematic Lighting', 'Balanced key-to-fill cinematic film modeling.', 'cinematic sculpted key and rim lighting'),
      makeRefinementOption('lighting', 'Dramatic Lighting', 'High-contrast chiaroscuro pools of light and shadow.', 'high-contrast dramatic chiaroscuro lighting'),
      makeRefinementOption('lighting', 'Soft Lighting', 'Gentle diffused wrap-around illumination.', 'soft diffused wrap-around lighting'),
      makeRefinementOption('lighting', 'High-Key Lighting', 'Bright luminous scenes with minimal deep shadows.', 'bright airy high-key illumination'),
      makeRefinementOption('lighting', 'Low-Key Lighting', 'Deep noir shadows carved by sharp practical highlights.', 'moody low-key noir lighting with deep shadows'),
      makeRefinementOption('lighting', 'Volumetric Lighting', 'Visible god-rays, atmospheric haze and backlit dust.', 'volumetric atmospheric light beams and haze'),
      makeRefinementOption('lighting', 'Custom', 'Specify custom lighting setup.', ''),
    ],
  },
  {
    key: 'colorPalette',
    title: 'B. Color Palette',
    subtitle: 'Dominant hue & emotional grade',
    options: [
      makeRefinementOption('palette', 'Auto', 'AI harmonizes palette per scene beat.', '', ['#D4AF37', '#1E2436', '#64748B']),
      makeRefinementOption('palette', 'Warm', 'Golden amber, ochre, terracotta and warm practicals.', 'warm golden-amber color palette', ['#F59E0B', '#B45309', '#451A03']),
      makeRefinementOption('palette', 'Cool', 'Slate blue, teal dusk and silver moonlight.', 'cool slate-blue and silver color palette', ['#38BDF8', '#1E3A8A', '#0F172A']),
      makeRefinementOption('palette', 'Neutral', 'Balanced earthy stone, linen and natural tones.', 'balanced neutral earth-tone palette', ['#D6D3D1', '#78716C', '#292524']),
      makeRefinementOption('palette', 'Vibrant', 'Saturated jewel tones and lively chromatic contrast.', 'rich vibrant saturated color palette', ['#F43F5E', '#10B981', '#3B82F6']),
      makeRefinementOption('palette', 'Muted', 'Restrained dusty pastels and softened saturation.', 'muted desaturated filmic color grading', ['#94A3B8', '#A8A29E', '#475569']),
      makeRefinementOption('palette', 'Monochromatic', 'Single-hue tonal variations or silver-halide B&W.', 'monochromatic tonal contrast palette', ['#F4F4F5', '#71717A', '#18181B']),
      makeRefinementOption('palette', 'Pastel', 'Airy soft tints with gentle highlights.', 'soft luminous pastel color palette', ['#FBCFE8', '#BAE6FD', '#FDE68A']),
      makeRefinementOption('palette', 'Dark / Desaturated', 'Brooding charcoal, weathered slate and bleak highlights.', 'dark desaturated atmospheric palette', ['#3F3F46', '#1E293B', '#09090B']),
      makeRefinementOption('palette', 'Custom', 'Specify custom color palette.', '', ['#D4AF37', '#F5D061', '#141722']),
    ],
  },
  {
    key: 'texture',
    title: 'C. Texture',
    subtitle: 'Surface grain & material finish',
    options: [
      makeRefinementOption('texture', 'Auto', 'AI matches texture density to chosen medium.', ''),
      makeRefinementOption('texture', 'Smooth', 'Clean sleek surfaces with minimal grain.', 'smooth sleek surface finish'),
      makeRefinementOption('texture', 'Detailed', 'Crisp micro-detail across props, skin and architecture.', 'intricate high-frequency surface detail'),
      makeRefinementOption('texture', 'Rough', 'Organic weathered stone, grit and raw tactile tooth.', 'rough weathered tactile surface texture'),
      makeRefinementOption('texture', 'Film Grain', 'Authentic 35mm organic celluloid silver grain.', 'subtle 35mm celluloid film grain'),
      makeRefinementOption('texture', 'Painterly Texture', 'Visible canvas weave and expressive pigment ridges.', 'tactile painterly canvas and brush texture'),
      makeRefinementOption('texture', 'Fabric / Material Detail', 'Noticeable silk, cotton weave, wood grain and patina.', 'authentic woven fabric, timber and aged metal material detail'),
      makeRefinementOption('texture', 'Custom', 'Specify custom texture finish.', ''),
    ],
  },
  {
    key: 'lineArt',
    title: 'D. Line Art',
    subtitle: 'Contour weight & outline treatment',
    options: [
      makeRefinementOption('lineart', 'Auto', 'AI matches line treatment to Animation & Art Style.', ''),
      makeRefinementOption('lineart', 'No Visible Outlines', 'Lineless painted or photographic edge transitions.', 'lineless form edges with no visible outlines'),
      makeRefinementOption('lineart', 'Thin Lines', 'Fine delicate ink contours and crisp detail lines.', 'delicate fine-weight ink line art'),
      makeRefinementOption('lineart', 'Bold Outlines', 'Strong graphic outer contours separating silhouette.', 'bold expressive outer contour outlines'),
      makeRefinementOption('lineart', 'Clean Vector Lines', 'Uniform razor-sharp geometric linework.', 'clean uniform vector linework'),
      makeRefinementOption('lineart', 'Sketch-like Lines', 'Organic multi-stroke graphite and lively sketch marks.', 'expressive loose sketch-like linework'),
      makeRefinementOption('lineart', 'Custom', 'Specify custom line art style.', ''),
    ],
  },
  {
    key: 'rendering',
    title: 'E. Rendering',
    subtitle: 'Final polish & depth fidelity',
    options: [
      makeRefinementOption('rendering', 'Auto', 'AI selects optimal final render pipeline.', ''),
      makeRefinementOption('rendering', 'Clean Render', 'Balanced clarity without visual clutter.', 'clean crisp production rendering'),
      makeRefinementOption('rendering', 'Stylized Render', 'Artistic shader choices prioritizing mood over realism.', 'cohesive stylized shader rendering'),
      makeRefinementOption('rendering', 'High Detail', 'Rich multi-layered depth, reflections and fine highlights.', 'ultra-detailed high-fidelity rendering'),
      makeRefinementOption('rendering', 'Cinematic Render', 'Anamorphic depth-of-field, subtle bloom and filmic tone.', 'cinematic anamorphic film rendering with shallow depth of field'),
      makeRefinementOption('rendering', 'Photorealistic Render', 'Physically accurate ray-traced light transport.', 'physically accurate photorealistic rendering'),
      makeRefinementOption('rendering', 'Soft Render', 'Gentle atmospheric bloom and dreamy edge diffusion.', 'soft atmospheric diffused rendering'),
      makeRefinementOption('rendering', 'Custom', 'Specify custom render pipeline.', ''),
    ],
  },
];

// ============================================================================
// COMPONENT 05 — ACTION & MOTION CONTINUITY VISUAL STRIP
// ============================================================================

export const CONTINUITY_STORYBOARD_FRAMES: ContinuityStoryboardFrame[] = [
  {
    stepNumber: 1,
    label: '01 · Seated -> Stands Up -> Approaches Door',
    poseState: 'Seated -> Standing -> Walking',
    objectState: 'Door closed · Handle untouched',
    description: 'Breaks compound prose into ordered physical prerequisite beats without skipping posture.',
    previewImage: '/visual-styles/continuity-seq-01.svg',
  },
  {
    stepNumber: 2,
    label: '02 · Reaches -> Grasps -> Turns Handle',
    poseState: 'Standing at doorway · Right hand on handle',
    objectState: 'Door closed · Latch disengaged',
    description: 'Tracks hand-object interaction, body orientation and latch state before door swings.',
    previewImage: '/visual-styles/continuity-seq-02.svg',
  },
  {
    stepNumber: 3,
    label: '03 · Pushes Door Open -> Steps Through',
    poseState: 'Stepping across threshold',
    objectState: 'Door open (inherited to next shot)',
    description: 'Next shot Start Frame inherits the open door & character position automatically.',
    previewImage: '/visual-styles/continuity-seq-03.svg',
  },
];

// ============================================================================
// VISUAL STYLE LIBRARIES (9 ANIMATION STYLES + 26 UNIQUE ART STYLES)
// ============================================================================

export const SHARED_ANIMATION_STYLE_LIBRARY: VisualStyleOption[] = [
  {
    id: '2D Animation',
    label: '2D Animation',
    subtitle: 'Expressive inked 2D motion',
    description:
      'Clean expressive 2D ink linework, warm watercolor-cel color washes, and classic keyframe pose appeal.',
    promptDescriptor:
      'expressive 2D animated film style with crisp ink contours, warm painted color washes, and classic pose-driven timing',
    previewImage: getVisualReferenceImagePath('animation-styles', '2D Animation'),
    badge: '2D',
  },
  {
    id: '3D Animation',
    label: '3D Animation',
    subtitle: 'Theatrical volumetric 3D CGI',
    description:
      'Polished theatrical 3D CGI animation with sculpted character anatomy, dramatic rim lighting, and deep spatial staging.',
    promptDescriptor:
      'theatrical 3D CGI animation style with volumetric sculpted anatomy, atmospheric depth lighting, and smooth filmic motion',
    previewImage: getVisualReferenceImagePath('animation-styles', '3D Animation'),
    badge: '3D',
  },
  {
    id: '2.5D Animation',
    label: '2.5D Animation',
    subtitle: 'Layered isometric & parallax',
    description:
      'Staged 2.5D perspective combining flat illustrated planes, isometric depth layering, and dynamic directional lighting.',
    promptDescriptor:
      '2.5D isometric and multi-plane animation style with layered depth planes, crisp stylized geometry, and dramatic light',
    previewImage: getVisualReferenceImagePath('animation-styles', '2.5D Animation'),
    badge: '2.5D',
  },
  {
    id: 'Hybrid Animation',
    label: 'Hybrid Animation',
    subtitle: '2D strokes over 3D rigs',
    description:
      'Blended 2D hand-drawn Grease Pencil strokes and painted shading layered directly over dimensional 3D animated geometry.',
    promptDescriptor:
      'hybrid animation style blending hand-drawn 2D strokes and painterly shading seamlessly over dimensional 3D forms',
    previewImage: getVisualReferenceImagePath('animation-styles', 'Hybrid Animation'),
    badge: 'Hybrid',
  },
  {
    id: 'Hand-Drawn',
    label: 'Hand-Drawn',
    subtitle: 'Artisanal paper & ink cadence',
    description:
      'Expressive hand-drawn pen-and-ink illustration preserving organic stroke rhythm and artisanal frame-to-frame vitality.',
    promptDescriptor:
      'artisanal hand-drawn ink animation style preserving expressive pen linework, paper character, and organic frame vitality',
    previewImage: getVisualReferenceImagePath('animation-styles', 'Hand-Drawn'),
    badge: 'Hand-Drawn',
  },
  {
    id: 'Realistic 3D',
    label: 'Realistic 3D',
    subtitle: 'Physically-based cinema CGI',
    description:
      'High-fidelity realistic 3D CGI rendering with physically-based skin, weathered fabric weave, and cinematic lighting.',
    promptDescriptor:
      'photorealistic high-fidelity 3D CGI cinema style with physically accurate skin, cloth weave, and dramatic film lighting',
    previewImage: getVisualReferenceImagePath('animation-styles', 'Realistic 3D'),
    badge: 'Real 3D',
  },
  {
    id: 'Soft / Stylized 3D',
    label: 'Soft / Stylized 3D',
    subtitle: 'Warm tactile sculpted 3D',
    description:
      'Appealing soft-sculpted stylized 3D character animation with tactile matte textures, gentle falloff, and playful proportions.',
    promptDescriptor:
      'soft stylized 3D character animation with warm matte tactile surfaces, gentle sculptural lighting, and appealing proportions',
    previewImage: getVisualReferenceImagePath('animation-styles', 'Soft / Stylized 3D'),
    badge: 'Soft 3D',
  },
  {
    id: 'Rotoscope',
    label: 'Rotoscope',
    subtitle: 'Live-action weight & ink',
    description:
      'Classic rotoscoped motion aesthetic grounding animated characters in authentic human proportions, posture, and weight.',
    promptDescriptor:
      'rotoscoped animation style grounded in realistic live-action human proportions, natural weight, and crisp traced contours',
    previewImage: getVisualReferenceImagePath('animation-styles', 'Rotoscope'),
    badge: 'Rotoscope',
  },
  {
    id: 'Comic Motion',
    label: 'Comic Motion',
    subtitle: 'Kinetic graphic-novel panels',
    description:
      'Sequential graphic-novel motion staging with bold ink outlines, vibrant panel color, and kinetic storytelling rhythm.',
    promptDescriptor:
      'kinetic comic-book motion style with bold ink outlines, crisp graphic-novel color blocks, and punchy panel staging',
    previewImage: getVisualReferenceImagePath('animation-styles', 'Comic Motion'),
    badge: 'Comic',
  },
];

// Preserved legacy Animation Style presets (8 previous items) for backward compatibility
const LEGACY_SHARED_ANIMATION_STYLE_LIBRARY: VisualStyleOption[] = [
  {
    id: 'Dynamic Anime Cel',
    label: 'Dynamic Anime Cel',
    subtitle: 'Crisp anime dialogue & rim light',
    description:
      'Clean dark ink contours, expressive eyes, and dramatic warm-orange vs cool-blue rim lighting.',
    promptDescriptor:
      'dynamic anime cel animation with crisp ink linework, expressive character acting, and warm-against-cool split rim lighting',
    previewImage: '/assets/style-library/animation/animation-style-01_c391d627.png',
    badge: 'Anime 01',
  },
  {
    id: 'Expressive 3D Adventure',
    label: 'Expressive 3D Adventure',
    subtitle: 'Sculpted 3D character acting',
    description:
      'Large expressive 3D eyes, tactile skin and stone textures, and warm emissive edge light.',
    promptDescriptor:
      'expressive stylized 3D adventure animation with sculpted facial acting, textured organic materials, and warm rim glow',
    previewImage: '/assets/style-library/animation/animation-style-02_34354eee.png',
    badge: '3D 02',
  },
  {
    id: 'Theatrical Sunset Anime',
    label: 'Theatrical Sunset Anime',
    subtitle: 'Golden sky cel cinema',
    description:
      'Dramatic twilight cloudscapes, warm golden horizon flare, and lyrical 2D anime framing.',
    promptDescriptor:
      'theatrical 2D anime film animation with painted twilight cloudscapes, golden sunset lens glow, and lyrical silhouette framing',
    previewImage: '/assets/style-library/animation/animation-style-03_f012a028.png',
    badge: 'Anime 03',
  },
  {
    id: 'Ligne Claire Comic Motion',
    label: 'Ligne Claire Comic Motion',
    subtitle: 'Inked comic-strip adventure',
    description:
      'Bold uniform black ink outlines, flat sunlit colors, and lively classic animated action.',
    promptDescriptor:
      'ligne claire inked comic animation with crisp black contours, flat vibrant colors, and energetic classic adventure timing',
    previewImage: '/assets/style-library/animation/animation-style-04_fb8aa549.png',
    badge: 'Comic 04',
  },
  {
    id: 'Painterly Fantasy 2.5D',
    label: 'Painterly Fantasy 2.5D',
    subtitle: 'Luminous misty color fields',
    description:
      'Stylized painted characters framed by vibrant violet flora, soft mist, and crisp cloud skies.',
    promptDescriptor:
      'painterly 2.5D fantasy animation with luminous color-key foliage, atmospheric depth mist, and stylized painted silhouettes',
    previewImage: '/assets/style-library/animation/animation-style-05_24260d6f.png',
    badge: '2.5D 05',
  },
  {
    id: 'Miniature Stop-Motion Noir',
    label: 'Miniature Stop-Motion Noir',
    subtitle: 'Atmospheric diorama shadows',
    description:
      'Moody miniature diorama scale, misty olive fog, tiny torchlight, and eerie carved silhouettes.',
    promptDescriptor:
      'atmospheric stop-motion miniature diorama animation with foggy depth vignette, tactile carved scale, and single-flame silhouettes',
    previewImage: '/assets/style-library/animation/animation-style-06_dc3b5068.png',
    badge: 'Stop-Mo 06',
  },
  {
    id: 'Photorealistic 3D Feature',
    label: 'Photorealistic 3D Feature',
    subtitle: 'Detailed hair, skin & scales CGI',
    description:
      'Fine individual hair strands, lifelike skin and scale textures, and warm firelit depth.',
    promptDescriptor:
      'high-detail 3D CGI feature animation with realistic skin and scale micro-texture, fine hair strands, and shallow firelit depth',
    previewImage: '/assets/style-library/animation/animation-style-07_46761d02.png',
    badge: 'CGI 07',
  },
  {
    id: 'Sketch & Ink Wash Motion',
    label: 'Sketch & Ink Wash Motion',
    subtitle: 'Hand-drawn watercolor linework',
    description:
      'Loose pen-and-charcoal outlines, muted watercolor washes, and hand-drawn diagonal rain streaks.',
    promptDescriptor:
      'hand-drawn sketch and watercolor wash animation with loose ink outlines, textured paper feel, and expressive motion lines',
    previewImage: '/assets/style-library/animation/animation-style-08_cda024f8.png',
    badge: 'Sketch 08',
  },
];

export const SHARED_ART_STYLE_LIBRARY: VisualStyleOption[] = [
  {
    id: 'Anime',
    label: 'Anime',
    subtitle: 'Crisp Japanese cel illustration',
    description:
      'Japanese anime art style featuring crisp cel contours, expressive eyes, and vibrant painted shading.',
    promptDescriptor:
      'Japanese anime art style with crisp inked cel contours, expressive anime eyes, and luminous painted shading',
    previewImage: getVisualReferenceImagePath('art-styles', 'Anime'),
    badge: 'Anime',
  },
  {
    id: '3D Animation',
    label: '3D Animation',
    subtitle: 'Feature 3D stylized render',
    description:
      'Theatrical 3D animated film art style with sculpted stylized silhouettes, tactile foliage, and rich rim lighting.',
    promptDescriptor:
      'theatrical 3D animated feature art style with sculpted stylized silhouettes, soft subsurface shaders, and rich rim light',
    previewImage: getVisualReferenceImagePath('art-styles', '3D Animation'),
    badge: '3D Art',
  },
  {
    id: '2.5D Style',
    label: '2.5D Style',
    subtitle: 'Axonometric faceted diorama',
    description:
      'Clean 2.5D isometric diorama aesthetic combining angled planar depth with crisp directional highlights.',
    promptDescriptor:
      '2.5D isometric diorama art style with layered angular planes, crisp directional lighting, and tactile depth',
    previewImage: getVisualReferenceImagePath('art-styles', '2.5D Style'),
    badge: '2.5D',
  },
  {
    id: 'Hand-Drawn',
    label: 'Hand-Drawn',
    subtitle: 'Master pen & ink linework',
    description:
      'Expressive hand-drawn pen and ink draftsmanship with organic hatching and classic artist line weight.',
    promptDescriptor:
      'hand-drawn pen-and-ink illustration style with organic hatching and expressive human contour linework',
    previewImage: getVisualReferenceImagePath('art-styles', 'Hand-Drawn'),
    badge: 'Ink',
  },
  {
    id: 'Oil Painting',
    label: 'Oil Painting',
    subtitle: 'Rich impasto brushwork',
    description:
      'Classical oil painting with rich impasto brushwork, swirling pigment ridges, and luminous color contrast.',
    promptDescriptor:
      'classical oil painting art style with thick impasto brushstrokes, layered pigment texture, and rich chiaroscuro contrast',
    previewImage: getVisualReferenceImagePath('art-styles', 'Oil Painting'),
    badge: 'Oil',
  },
  {
    id: 'Acrylic Painting',
    label: 'Acrylic Painting',
    subtitle: 'Vibrant opaque canvas strokes',
    description:
      'Expressive acrylic on canvas brushwork blending opaque saturated strokes and atmospheric wet-street reflections.',
    promptDescriptor:
      'expressive acrylic canvas painting art style with vibrant opaque brushwork and atmospheric color reflections',
    previewImage: getVisualReferenceImagePath('art-styles', 'Acrylic Painting'),
    badge: 'Acrylic',
  },
  {
    id: 'Cartoon',
    label: 'Cartoon',
    subtitle: 'Classic inked cartoon appeal',
    description:
      'Classic ink cartoon aesthetic featuring playful exaggerated silhouettes and crisp high-readability line art.',
    promptDescriptor:
      'classic inked cartoon art style with clean bold contours and playful expressive character silhouettes',
    previewImage: getVisualReferenceImagePath('art-styles', 'Cartoon'),
    badge: 'Cartoon',
  },
  {
    id: 'Sketch',
    label: 'Sketch',
    subtitle: 'Raw pencil & ink study',
    description:
      'Loose exploratory sketchbook pencil and ink study capturing gesture, construction lines, and raw draftsmanship.',
    promptDescriptor:
      'exploratory sketchbook pencil and ink art style with loose construction lines and raw graphite texture',
    previewImage: getVisualReferenceImagePath('art-styles', 'Sketch'),
    badge: 'Sketch',
  },
  {
    id: 'Cyberpunk',
    label: 'Cyberpunk',
    subtitle: 'Neon dystopian cityscape',
    description:
      'High-contrast futuristic urban cyberpunk vista drenched in neon magenta-cyan signage and nocturnal mist.',
    promptDescriptor:
      'high-contrast neon cyberpunk art style with glowing magenta-cyan holographic signage, rain-slick alleys, and nocturnal haze',
    previewImage: getVisualReferenceImagePath('art-styles', 'Cyberpunk'),
    badge: 'Cyberpunk',
  },
  {
    id: 'Steampunk',
    label: 'Steampunk',
    subtitle: 'Victorian brass & clockwork',
    description:
      'Ornate Victorian brass gears, steam-era architecture, and warm amber lantern-lit fantasy craftsmanship.',
    promptDescriptor:
      'ornate Victorian steampunk art style with aged brass clockwork, riveted ironwork, steam haze, and warm lantern glow',
    previewImage: getVisualReferenceImagePath('art-styles', 'Steampunk'),
    badge: 'Steampunk',
  },
  {
    id: 'Fantasy',
    label: 'Fantasy',
    subtitle: 'Mythic epic concept art',
    description:
      'Mythic fantasy concept illustration depicting towering creatures, dramatic skies, and richly painted folklore worlds.',
    promptDescriptor:
      'epic mythic fantasy concept-art painting style with dramatic skies, atmospheric scale, and painterly lore detail',
    previewImage: getVisualReferenceImagePath('art-styles', 'Fantasy'),
    badge: 'Fantasy',
  },
  {
    id: 'Sci-Fi',
    label: 'Sci-Fi',
    subtitle: 'Speculative futuristic design',
    description:
      'Speculative science-fiction concept illustration showcasing orbital stations, sleek hulls, and deep-space vistas.',
    promptDescriptor:
      'speculative science-fiction concept art style with sleek spacecraft engineering, cosmic vistas, and clean futuristic scale',
    previewImage: getVisualReferenceImagePath('art-styles', 'Sci-Fi'),
    badge: 'Sci-Fi',
  },
  {
    id: 'Surrealism',
    label: 'Surrealism',
    subtitle: 'Dreamlike symbolic metaphor',
    description:
      'Dreamlike surrealist composition pairing uncanny symbolic objects, elongated shadows, and poetic spatial logic.',
    promptDescriptor:
      'poetic surrealist fine-art style with dreamlike symbolic imagery, elongated metaphysical shadows, and uncanny geometry',
    previewImage: getVisualReferenceImagePath('art-styles', 'Surrealism'),
    badge: 'Surreal',
  },
  {
    id: 'Impressionism',
    label: 'Impressionism',
    subtitle: 'Dappled daylight brushwork',
    description:
      'Impressionist brushwork dissolving forms into shimmering dabs of reflected daylight and luminous outdoor color.',
    promptDescriptor:
      'impressionist fine-art painting style with shimmering broken brushwork, dappled daylight, and poetic atmospheric color',
    previewImage: getVisualReferenceImagePath('art-styles', 'Impressionism'),
    badge: 'Impress.',
  },
  {
    id: 'Ink Wash',
    label: 'Ink Wash',
    subtitle: 'Monochrome sumi-e mist',
    description:
      'Traditional monochrome sumi-e ink wash painting balancing misty atmospheric gradients and bold brush calligraphy.',
    promptDescriptor:
      'traditional East Asian monochrome sumi-e ink wash art style with misty negative space and fluid calligraphic brushwork',
    previewImage: getVisualReferenceImagePath('art-styles', 'Ink Wash'),
    badge: 'Ink Wash',
  },
  {
    id: 'Noir',
    label: 'Noir',
    subtitle: 'Stark monochrome chiaroscuro',
    description:
      'High-contrast monochrome film noir chiaroscuro lighting with deep ink-black shadows and stark practical highlights.',
    promptDescriptor:
      'high-contrast monochrome film noir art style with stark Venetian-blind shadows and moody silver-halide contrast',
    previewImage: getVisualReferenceImagePath('art-styles', 'Noir'),
    badge: 'Noir',
  },
  {
    id: 'Photorealistic',
    label: 'Photorealistic',
    subtitle: 'Optical ray-traced fidelity',
    description:
      'Photorealistic optical fidelity showcasing true-to-life reflections, physical material refraction, and natural lens focus.',
    promptDescriptor:
      'photorealistic optical film fidelity with physically accurate light transport, natural surface imperfections, and lens bokeh',
    previewImage: getVisualReferenceImagePath('art-styles', 'Photorealistic'),
    badge: 'Photoreal',
  },
  {
    id: 'Colored Pencil',
    label: 'Colored Pencil',
    subtitle: 'Warm textured wax hatching',
    description:
      'Textured colored pencil illustration featuring layered wax-pigment crosshatching and visible sketchbook paper tooth.',
    promptDescriptor:
      'textured colored pencil illustration style with layered wax-pigment crosshatching and tactile paper tooth',
    previewImage: getVisualReferenceImagePath('art-styles', 'Colored Pencil'),
    badge: 'Pencil',
  },
  {
    id: 'Realistic CGI',
    label: 'Realistic CGI',
    subtitle: 'Live-action VFX cinema CGI',
    description:
      'Photorealistic VFX CGI cinema rendering fine surface grain, optical bokeh, and physically accurate film lighting.',
    promptDescriptor:
      'photorealistic VFX CGI cinema art style with intricate micro-surface detail, natural lens bokeh, and real-world lighting',
    previewImage: getVisualReferenceImagePath('art-styles', 'Realistic CGI'),
    badge: 'Real CGI',
  },
  {
    id: 'Realistic Anime',
    label: 'Realistic Anime',
    subtitle: 'Painterly high-detail anime',
    description:
      'High-detail painterly anime illustration blending refined anime facial appeal with soft realistic lighting and depth.',
    promptDescriptor:
      'high-detail realistic seinen anime painting style combining refined anime features with luminous atmospheric depth',
    previewImage: getVisualReferenceImagePath('art-styles', 'Realistic Anime'),
    badge: 'Real Anime',
  },
  {
    id: 'Chinese Donghua',
    label: 'Chinese Donghua',
    subtitle: 'Xianxia silk & misty peaks',
    description:
      'Classical Chinese Xuanhuan and Xianxia aesthetic with flowing silk robes, misty mountain clouds, and refined Eastern composition.',
    promptDescriptor:
      'Chinese Donghua Xianxia art style with flowing embroidered hanfu silk, misty mountain clouds, and refined Eastern elegance',
    previewImage: getVisualReferenceImagePath('art-styles', 'Chinese Donghua'),
    badge: 'Donghua',
  },
  {
    id: 'Ligne Claire',
    label: 'Ligne Claire',
    subtitle: 'Uniform ink & clean flat color',
    description:
      'Franco-Belgian Ligne Claire comic aesthetic defined by crisp uniform black outlines and clean flat unshaded colors.',
    promptDescriptor:
      'Franco-Belgian Ligne Claire art style with crisp uniform black ink outlines and clean flat unshaded color fields',
    previewImage: getVisualReferenceImagePath('art-styles', 'Ligne Claire'),
    badge: 'Ligne Claire',
  },
  {
    id: 'Lantern Rain Anime Painting',
    label: 'Lantern Rain Anime Painting',
    subtitle: 'Glowing amber rain reflections',
    description:
      'Atmospheric rainy night streets illuminated by warm glowing amber paper lanterns against deep indigo twilight tones.',
    promptDescriptor:
      'luminous painted anime art style with glowing amber lanterns, rain-slicked street reflections, and warm-cool night contrast',
    previewImage: getVisualReferenceImagePath('art-styles', 'Lantern Rain Anime Painting'),
    badge: 'Lantern',
  },
  {
    id: 'Concept Character Sketch',
    label: 'Concept Character Sketch',
    subtitle: 'Production turnaround study',
    description:
      'Production character concept design study illustrating clean silhouette, proportions, and costume construction details.',
    promptDescriptor:
      'production concept character sketch art style with expressive ink contours, clean tonal wash, and neutral design framing',
    previewImage: getVisualReferenceImagePath('art-styles', 'Concept Character Sketch'),
    badge: 'Concept',
  },
  {
    id: 'Bold Cartoon Caricature',
    label: 'Bold Cartoon Caricature',
    subtitle: 'Exaggerated vibrant toon',
    description:
      'Expressive bold cartoon caricature artwork featuring exaggerated proportions, vibrant colors, and theatrical silhouette.',
    promptDescriptor:
      'bold stylized cartoon caricature art style with exaggerated silhouette proportions and vibrant graphic contrast',
    previewImage: getVisualReferenceImagePath('art-styles', 'Bold Cartoon Caricature'),
    badge: 'Caricature',
  },
  {
    id: 'Photorealistic Sci-Fi Film',
    label: 'Photorealistic Sci-Fi Film',
    subtitle: 'Live-action 35mm sci-fi realism',
    description:
      'Live-action-grade photorealistic 35mm sci-fi cinema look with weathered metallic surfaces, urban haze, and optical depth.',
    promptDescriptor:
      'photorealistic 35mm live-action sci-fi film aesthetic with weathered metal texture, atmospheric haze, and optical depth of field',
    previewImage: getVisualReferenceImagePath('art-styles', 'Photorealistic Sci-Fi Film'),
    badge: 'Sci-Fi Film',
  },
];

// Preserved legacy Art Style presets (not shown in the 26-item active list)
const LEGACY_SHARED_ART_STYLE_LIBRARY: VisualStyleOption[] = [
  {
    id: 'Classical Sepia Ink Etching',
    label: 'Classical Sepia Ink Etching',
    subtitle: 'Fine pen crosshatching on paper',
    description:
      'Traditional monochrome sepia pen-and-ink crosshatching with organic foliage strokes on antique paper.',
    promptDescriptor:
      'classical sepia pen-and-ink etching art style with fine parallel crosshatching and aged textured parchment tone',
    previewImage: '/assets/style-library/art/art-style-05_ea4bceb5.png',
    badge: 'Art 05',
  },
  {
    id: 'Pop Surrealist 3D',
    label: 'Pop Surrealist 3D',
    subtitle: 'Sculptural pastel & neon forms',
    description:
      'Playful smooth 3D sculpture geometry, curling pastel wave forms, and saturated pink-orange blooms.',
    promptDescriptor:
      'pop surrealist 3D art style with smooth sculpted matte-gloss surfaces, playful curved forms, and saturated pastel-neon color blocks',
    previewImage: '/assets/style-library/art/art-style-06_c2170561.png',
    badge: 'Art 06',
  },
  {
    id: '3D Xianxia Fantasy',
    label: '3D Xianxia Fantasy',
    subtitle: 'Ornate silver robes & misty peaks',
    description:
      'Refined semi-realistic 3D character elegance, silver filigree silk robes, cloudy cliffs, and qi trails.',
    promptDescriptor:
      'polished 3D Xianxia fantasy art style with intricate embroidered silk, silver armor filigree, misty mountain spires, and golden energy trails',
    previewImage: '/assets/style-library/art/art-style-07_88465924.png',
    badge: 'Art 07',
  },
];

export const SHARED_VISUAL_STYLE_LIBRARY = {
  animation: SHARED_ANIMATION_STYLE_LIBRARY,
  art: SHARED_ART_STYLE_LIBRARY,
} as const;

export const SHARED_STYLE_AUTO_OPTIONS = {
  animationStyle: {
    id: 'Auto',
    label: 'Auto',
    subtitle: 'AI adaptive animation style',
    description: 'AI automatically selects the most fitting animation visual approach for the story and scene mood.',
  },
  artStyle: {
    id: 'Auto',
    label: 'Auto',
    subtitle: 'AI adaptive art direction',
    description: 'AI automatically harmonizes surface treatment, lighting brushwork, and atmosphere per scene.',
  },
  animationType: {
    id: 'Auto',
    label: 'Auto',
    subtitle: 'AI adaptive medium',
    description: 'AI chooses the production medium automatically based on genre and selected reference styles.',
  },
} as const;

export function isSharedAnimationStyleId(id?: string | null): boolean {
  return Boolean(id && SHARED_ANIMATION_STYLE_LIBRARY.some((o) => o.id === id));
}

export function isSharedArtStyleId(id?: string | null): boolean {
  return Boolean(id && SHARED_ART_STYLE_LIBRARY.some((o) => o.id === id));
}

export function getVisualStyleAttributionNote(
  category: 'animation-types' | 'animation-styles' | 'art-styles',
  optionName: string
): string {
  return formatReferenceAttribution(getVisualReferenceEntry(category, optionName));
}

// ============================================================================
// DEFAULTS, NORMALIZATION & VALIDATION
// ============================================================================

export function createDefaultContinuitySettings(): ActionMotionContinuitySettings {
  return {
    enabled: true,
    actionDecomposition: true,
    characterStateTracking: true,
    objectStateTracking: true,
    environmentStateTracking: true,
    shotToShotInheritance: true,
    startEndFrameValidation: true,
    autoRepairMissingSteps: true,
  };
}

export function createDefaultVisualStyleConfig(): VisualStyleConfig {
  const defaultType = 'Auto';
  return {
    animationType: defaultType,
    artStyle: 'Auto',
    animationStyle: 'Auto',
    visualRefinementEnabled: true,
    visualRefinement: {
      lighting: 'Auto',
      colorPalette: 'Auto',
      texture: 'Auto',
      lineArt: 'Auto',
      rendering: 'Auto',
    },
    lighting: 'Auto',
    colorPalette: 'Auto',
    rendering: 'Auto',
    textureAndDetail: 'Auto',
    customInstructions: '',
    customStyleValues: {},
    continuitySettings: createDefaultContinuitySettings(),
    activeAnimationReference: buildBuiltinAnimationReferenceBinding(defaultType),
    configurationVersion: 1,
    updated_at: null,
  };
}

export function normalizeVisualStyleConfig(
  raw?: Partial<VisualStyleConfig> | null
): VisualStyleConfig {
  const base = createDefaultVisualStyleConfig();
  if (!raw || typeof raw !== 'object') return base;

  const canonicalAnimType = canonicalizeAnimationTypeId(raw.animationType);
  const validAnimType = isSupportedAnimationTypeId(canonicalAnimType)
    ? canonicalAnimType
    : base.animationType;
  const validArtStyle =
    raw.artStyle === 'Auto' ||
    SHARED_ART_STYLE_LIBRARY.some((o) => o.id === raw.artStyle) ||
    LEGACY_SHARED_ART_STYLE_LIBRARY.some((o) => o.id === raw.artStyle) ||
    ART_STYLE_OPTIONS.some((o) => o.id === raw.artStyle)
      ? (raw.artStyle as string)
      : base.artStyle;
  const validAnimStyle =
    raw.animationStyle === 'Auto' ||
    SHARED_ANIMATION_STYLE_LIBRARY.some((o) => o.id === raw.animationStyle) ||
    LEGACY_SHARED_ANIMATION_STYLE_LIBRARY.some((o) => o.id === raw.animationStyle) ||
    ANIMATION_STYLE_OPTIONS.some((o) => o.id === raw.animationStyle)
      ? (raw.animationStyle as string)
      : base.animationStyle;

  const vr = raw.visualRefinement ?? ({} as Partial<VisualRefinementConfig>);
  const pickRef = (
    key: keyof VisualRefinementConfig,
    topLevelOverride?: string
  ): string => {
    const spec = VISUAL_REFINEMENT_CATEGORIES.find((c) => c.key === key)!;
    const nestedVal = vr[key];
    if (
      typeof topLevelOverride === 'string' &&
      spec.options.some((o) => o.id === topLevelOverride) &&
      (!nestedVal || nestedVal === 'Auto')
    ) {
      return topLevelOverride;
    }
    if (typeof nestedVal === 'string' && spec.options.some((o) => o.id === nestedVal)) {
      return nestedVal;
    }
    if (
      typeof topLevelOverride === 'string' &&
      spec.options.some((o) => o.id === topLevelOverride)
    ) {
      return topLevelOverride;
    }
    return 'Auto';
  };

  const lighting = pickRef('lighting', raw.lighting);
  const colorPalette = pickRef('colorPalette', raw.colorPalette);
  const texture = pickRef('texture', raw.textureAndDetail);
  const lineArt = pickRef('lineArt');
  const rendering = pickRef('rendering', raw.rendering);
  const customInstructions =
    typeof raw.customInstructions === 'string' ? raw.customInstructions : '';

  const rawRef = raw.activeAnimationReference;
  const builtinRef = buildBuiltinAnimationReferenceBinding(validAnimType);
  const normalizedRef: ActiveAnimationReferenceBinding | null =
    rawRef &&
    typeof rawRef === 'object' &&
    canonicalizeAnimationTypeId(rawRef.animationTypeId) === validAnimType &&
    rawRef.imageUrl
      ? {
          animationTypeId: validAnimType,
          imageUrl: rawRef.imageUrl ?? builtinRef?.imageUrl ?? null,
          originalFilename: rawRef.originalFilename ?? builtinRef?.originalFilename ?? null,
          customStyleLabel: rawRef.customStyleLabel ?? null,
          visualCharacteristics: Array.isArray(rawRef.visualCharacteristics)
            ? rawRef.visualCharacteristics
            : builtinRef?.visualCharacteristics ?? [],
          styleProfile: rawRef.styleProfile ?? builtinRef?.styleProfile ?? null,
          approvedAt: rawRef.approvedAt ?? null,
        }
      : builtinRef;

  const visualRefinementEnabled =
    typeof raw.visualRefinementEnabled === 'boolean' ? raw.visualRefinementEnabled : true;

  return {
    animationType: validAnimType,
    artStyle: validArtStyle,
    animationStyle: validAnimStyle,
    visualRefinementEnabled,
    visualRefinement: {
      lighting,
      colorPalette,
      texture,
      lineArt,
      rendering,
    },
    lighting,
    colorPalette,
    rendering,
    textureAndDetail: texture,
    customInstructions,
    customStyleValues: {
      ...(raw.customStyleValues ?? {}),
    },
    continuitySettings: {
      ...base.continuitySettings,
      ...(raw.continuitySettings ?? {}),
    },
    activeAnimationReference: normalizedRef,
    configurationVersion:
      typeof raw.configurationVersion === 'number' && raw.configurationVersion >= 1
        ? raw.configurationVersion
        : 1,
    updated_at: raw.updated_at ?? null,
  };
}

export function validateVisualStyleConfig(
  config: VisualStyleConfig
): { valid: boolean; issues: string[] } {
  const issues: string[] = [];
  const canonicalAnimType = canonicalizeAnimationTypeId(config.animationType);
  if (!isSupportedAnimationTypeId(canonicalAnimType)) {
    issues.push(`Unsupported animationType: ${config.animationType}`);
  }
  if (canonicalAnimType === 'Custom Description' && !config.customStyleValues.animationType?.trim()) {
    issues.push('Custom Description selected without a custom description.');
  }
  if (
    config.artStyle !== 'Auto' &&
    !SHARED_ART_STYLE_LIBRARY.some((o) => o.id === config.artStyle) &&
    !LEGACY_SHARED_ART_STYLE_LIBRARY.some((o) => o.id === config.artStyle) &&
    !ART_STYLE_OPTIONS.some((o) => o.id === config.artStyle)
  ) {
    issues.push(`Unsupported artStyle: ${config.artStyle}`);
  }
  if (config.artStyle === 'Custom Art Style' && !config.customStyleValues.artStyle?.trim()) {
    issues.push('Custom Art Style selected without a custom description.');
  }
  if (
    config.animationStyle !== 'Auto' &&
    !SHARED_ANIMATION_STYLE_LIBRARY.some((o) => o.id === config.animationStyle) &&
    !LEGACY_SHARED_ANIMATION_STYLE_LIBRARY.some((o) => o.id === config.animationStyle) &&
    !ANIMATION_STYLE_OPTIONS.some((o) => o.id === config.animationStyle)
  ) {
    issues.push(`Unsupported animationStyle: ${config.animationStyle}`);
  }
  if (config.animationStyle === 'Custom Animation Style' && !config.customStyleValues.animationStyle?.trim()) {
    issues.push('Custom Animation Style selected without a custom description.');
  }
  const animStyleCompat = getAnimationStyleCompatibility(canonicalAnimType, config.animationStyle);
  if (!animStyleCompat.compatible && animStyleCompat.reason) {
    issues.push(animStyleCompat.reason);
  }
  const artStyleCompat = getArtStyleCompatibility(
    canonicalAnimType,
    config.animationStyle,
    config.artStyle
  );
  if (!artStyleCompat.compatible && artStyleCompat.reason) {
    issues.push(artStyleCompat.reason);
  }
  return { valid: issues.length === 0, issues };
}

export function getCompatibleAnimationStyles(
  animationType: string | null | undefined
): VisualStyleOption[] {
  const allowedIds = new Set(
    getCompatibleAnimationStyleIds(
      animationType,
      SHARED_ANIMATION_STYLE_LIBRARY.map((o) => o.id)
    )
  );
  return SHARED_ANIMATION_STYLE_LIBRARY.filter((o) => allowedIds.has(o.id));
}

export function getCompatibleArtStyles(
  animationType: string | null | undefined,
  animationStyle: string | null | undefined
): VisualStyleOption[] {
  const allowedIds = new Set(
    getCompatibleArtStyleIds(
      animationType,
      animationStyle,
      SHARED_ART_STYLE_LIBRARY.map((o) => o.id)
    )
  );
  return SHARED_ART_STYLE_LIBRARY.filter((o) => allowedIds.has(o.id));
}

export function applyVisualStylePatchWithCompatibility(
  current: Partial<VisualStyleConfig> | null | undefined,
  patch: Partial<VisualStyleConfig>
): VisualStyleCompatibilityPatchResult {
  const base = normalizeVisualStyleConfig(current);
  const candidateAnimType = patch.animationType ?? base.animationType;
  const autoBinding =
    patch.animationType !== undefined || patch.activeAnimationReference !== undefined
      ? patch.activeAnimationReference ??
        buildBuiltinAnimationReferenceBinding(candidateAnimType)
      : base.activeAnimationReference;

  const merged = normalizeVisualStyleConfig({
    ...base,
    ...patch,
    activeAnimationReference: autoBinding,
    visualRefinement: {
      ...base.visualRefinement,
      ...(patch.visualRefinement ?? {}),
    },
    customStyleValues: {
      ...base.customStyleValues,
      ...(patch.customStyleValues ?? {}),
    },
    continuitySettings: {
      ...base.continuitySettings,
      ...(patch.continuitySettings ?? {}),
    },
    updated_at: patch.updated_at ?? new Date().toISOString(),
  });

  // Never keep an invalid direct selection if someone tried passing an incompatible option
  if (patch.animationStyle !== undefined && patch.animationType === undefined) {
    const styleCompat = getAnimationStyleCompatibility(
      merged.animationType,
      merged.animationStyle
    );
    if (!styleCompat.compatible) {
      merged.animationStyle = base.animationStyle;
    }
  }
  if (patch.artStyle !== undefined && patch.animationType === undefined && patch.animationStyle === undefined) {
    const artCompat = getArtStyleCompatibility(
      merged.animationType,
      merged.animationStyle,
      merged.artStyle
    );
    if (!artCompat.compatible) {
      merged.artStyle = base.artStyle;
    }
  }

  return revalidateVisualStyleCompatibility(merged);
}

// ============================================================================
// UNIFIED PROMPT ASSEMBLY HELPERS (REUSED BY PROCESS 01, PROCESS 02 & BOX 1-3)
// ============================================================================

export interface ResolvedEffectiveVisualStyle {
  animationTypeLabel: string;
  animationTypePrompt: string;
  artStyleLabel: string;
  artStylePrompt: string;
  animationStyleLabel: string;
  motionGuidance: string;
  lightingPrompt: string | null;
  colorPalettePrompt: string | null;
  texturePrompt: string | null;
  lineArtPrompt: string | null;
  renderingPrompt: string | null;
  customInstructions: string | null;
  referenceStylePrompt: string | null;
  referenceImageUrl: string | null;
  refinementSummaryList: string[];
}

export function buildReferenceStyleProfileClause(
  binding?: ActiveAnimationReferenceBinding | null
): string | null {
  if (!binding?.styleProfile) return null;
  const p = binding.styleProfile;
  const parts = [
    p.artAndRenderingStyle ? `Rendering: ${p.artAndRenderingStyle}` : null,
    p.lineArtAndOutline ? `Line art: ${p.lineArtAndOutline}` : null,
    p.colorPalette ? `Palette: ${p.colorPalette}` : null,
    p.lightingAndShading ? `Shading: ${p.lightingAndShading}` : null,
    p.textureAndMaterial ? `Material: ${p.textureAndMaterial}` : null,
    p.dimensionalityAndDepth ? `Depth: ${p.dimensionalityAndDepth}` : null,
  ].filter((v): v is string => Boolean(v && v.trim()));
  if (parts.length === 0) return null;
  return `${parts.join('; ')} (style reference only — preserve story events, character facial identity, clothing, proportions, and environment identity unchanged)`;
}

export function resolveEffectiveVisualStyle(
  rawConfig?: Partial<VisualStyleConfig> | null
): ResolvedEffectiveVisualStyle {
  const cfg = normalizeVisualStyleConfig(rawConfig);

  const animTypeOpt =
    ANIMATION_TYPE_ALL_OPTIONS.find((o) => o.id === cfg.animationType) ??
    LEGACY_ANIMATION_TYPE_OPTIONS.find((o) => o.id === cfg.animationType);
  const animationTypeLabel =
    cfg.animationType === 'Auto'
      ? 'Auto'
      : cfg.animationType === 'Custom Description' && cfg.customStyleValues.animationType?.trim()
      ? cfg.customStyleValues.animationType.trim()
      : cfg.animationType === 'Custom Description' && cfg.activeAnimationReference?.customStyleLabel?.trim()
      ? cfg.activeAnimationReference.customStyleLabel.trim()
      : cfg.animationType;
  const animationTypePrompt =
    cfg.animationType === 'Auto'
      ? 'story-adaptive animation medium'
      : cfg.animationType === 'Custom Description' && cfg.customStyleValues.animationType?.trim()
      ? cfg.customStyleValues.animationType.trim()
      : cfg.animationType === 'Custom Description' && cfg.activeAnimationReference?.customStyleLabel?.trim()
      ? cfg.activeAnimationReference.customStyleLabel.trim()
      : animTypeOpt?.promptDescriptor || cfg.animationType;

  const artOpt =
    SHARED_ART_STYLE_LIBRARY.find((o) => o.id === cfg.artStyle) ??
    LEGACY_SHARED_ART_STYLE_LIBRARY.find((o) => o.id === cfg.artStyle) ??
    ART_STYLE_OPTIONS.find((o) => o.id === cfg.artStyle);
  const artStyleLabel =
    cfg.artStyle === 'Auto'
      ? 'Auto'
      : cfg.artStyle === 'Custom Art Style' && cfg.customStyleValues.artStyle?.trim()
      ? cfg.customStyleValues.artStyle.trim()
      : cfg.artStyle;
  const artStylePrompt =
    cfg.artStyle === 'Auto'
      ? 'story-adaptive visual art direction'
      : cfg.artStyle === 'Custom Art Style' && cfg.customStyleValues.artStyle?.trim()
      ? cfg.customStyleValues.artStyle.trim()
      : artOpt?.promptDescriptor || cfg.artStyle;

  const animStyleOpt =
    SHARED_ANIMATION_STYLE_LIBRARY.find((o) => o.id === cfg.animationStyle) ??
    LEGACY_SHARED_ANIMATION_STYLE_LIBRARY.find((o) => o.id === cfg.animationStyle) ??
    ANIMATION_STYLE_OPTIONS.find((o) => o.id === cfg.animationStyle);
  const animationStyleLabel =
    cfg.animationStyle === 'Auto'
      ? 'Auto'
      : cfg.animationStyle === 'Custom Animation Style' && cfg.customStyleValues.animationStyle?.trim()
      ? cfg.customStyleValues.animationStyle.trim()
      : cfg.animationStyle;
  const motionGuidance =
    cfg.animationStyle === 'Auto'
      ? 'adaptive movement pacing matched to scene tension and genre'
      : cfg.animationStyle === 'Custom Animation Style' && cfg.customStyleValues.animationStyle?.trim()
      ? cfg.customStyleValues.animationStyle.trim()
      : animStyleOpt?.promptDescriptor || cfg.animationStyle;

  const resolveRef = (key: keyof VisualRefinementConfig): string | null => {
    if (cfg.visualRefinementEnabled === false) return null;
    const val = cfg.visualRefinement[key];
    if (!val || val === 'Auto') return null;
    if (val === 'Custom') {
      const customText = cfg.customStyleValues[key]?.trim();
      return customText || null;
    }
    const spec = VISUAL_REFINEMENT_CATEGORIES.find((c) => c.key === key);
    const opt = spec?.options.find((o) => o.id === val);
    return opt?.promptDescriptor || val;
  };

  const lightingPrompt = resolveRef('lighting');
  const colorPalettePrompt = resolveRef('colorPalette');
  const texturePrompt = resolveRef('texture');
  const lineArtPrompt = resolveRef('lineArt');
  const renderingPrompt = resolveRef('rendering');
  const customInstructions = cfg.customInstructions?.trim() || null;
  const referenceStylePrompt = buildReferenceStyleProfileClause(cfg.activeAnimationReference);
  const referenceImageUrl = cfg.activeAnimationReference?.imageUrl ?? null;

  const refinementSummaryList = [
    lightingPrompt ? `Lighting: ${lightingPrompt}` : null,
    colorPalettePrompt ? `Palette: ${colorPalettePrompt}` : null,
    texturePrompt ? `Texture: ${texturePrompt}` : null,
    lineArtPrompt ? `Line Art: ${lineArtPrompt}` : null,
    renderingPrompt ? `Rendering: ${renderingPrompt}` : null,
    referenceStylePrompt ? `Reference Style Profile: ${referenceStylePrompt}` : null,
    customInstructions ? `Director Style Notes: ${customInstructions}` : null,
  ].filter((x): x is string => Boolean(x));

  return {
    animationTypeLabel,
    animationTypePrompt,
    artStyleLabel,
    artStylePrompt,
    animationStyleLabel,
    motionGuidance,
    lightingPrompt,
    colorPalettePrompt,
    texturePrompt,
    lineArtPrompt,
    renderingPrompt,
    customInstructions,
    referenceStylePrompt,
    referenceImageUrl,
    refinementSummaryList,
  };
}

export function buildGlobalVisualDirectionPrompt(
  rawConfig?: Partial<VisualStyleConfig> | null
): string {
  const eff = resolveEffectiveVisualStyle(rawConfig);
  const baseParts = [
    `Medium: ${eff.animationTypeLabel} (${eff.animationTypePrompt})`,
    `Art Style: ${eff.artStyleLabel} (${eff.artStylePrompt})`,
    `Animation Style: ${eff.animationStyleLabel} (${eff.motionGuidance})`,
  ];
  if (eff.refinementSummaryList.length > 0) {
    baseParts.push(...eff.refinementSummaryList);
  }
  return baseParts.join(' · ');
}

export function buildCompactFrameStyleClause(
  rawConfig?: Partial<VisualStyleConfig> | null
): string {
  const cfg = normalizeVisualStyleConfig(rawConfig);
  const eff = resolveEffectiveVisualStyle(cfg);
  const isPhotorealAnimStyle =
    cfg.animationStyle === 'Realistic 3D' || cfg.animationStyle === 'Photorealistic 3D Feature';
  const isPhotorealArtStyle =
    cfg.artStyle === 'Photorealistic' ||
    cfg.artStyle === 'Realistic CGI' ||
    cfg.artStyle === 'Photorealistic Sci-Fi Film';
  const hasStylizedSharedLibrary =
    ((isSharedAnimationStyleId(cfg.animationStyle) ||
      LEGACY_SHARED_ANIMATION_STYLE_LIBRARY.some((o) => o.id === cfg.animationStyle)) &&
      !isPhotorealAnimStyle) ||
    ((isSharedArtStyleId(cfg.artStyle) ||
      LEGACY_SHARED_ART_STYLE_LIBRARY.some((o) => o.id === cfg.artStyle)) &&
      !isPhotorealArtStyle);
  const includeAnimationTypePrompt =
    eff.animationTypeLabel !== 'Auto' &&
    !(cfg.animationType === 'Realistic CGI' && hasStylizedSharedLibrary);

  const clauses = [
    eff.animationStyleLabel !== 'Auto' ? eff.motionGuidance : null,
    includeAnimationTypePrompt ? eff.animationTypePrompt : null,
    eff.artStyleLabel !== 'Auto' ? eff.artStylePrompt : null,
    includeAnimationTypePrompt ? eff.referenceStylePrompt : null,
    eff.lightingPrompt,
    eff.colorPalettePrompt,
    eff.texturePrompt,
    eff.lineArtPrompt,
    eff.renderingPrompt,
    eff.customInstructions,
  ].filter((x): x is string => Boolean(x));
  if (clauses.length === 0) {
    return `${eff.animationTypePrompt}, ${eff.artStylePrompt}`;
  }
  return clauses.join(', ');
}

export function applyVisualStyleToShotRecord(
  shot: ShotRecord,
  project: Pick<NovelProject, 'visualStyleConfig'>,
  _scene?: SceneRecord
): ShotRecord {
  const cfg = normalizeVisualStyleConfig(project.visualStyleConfig);
  const eff = resolveEffectiveVisualStyle(cfg);
  const frameStyleClause = buildCompactFrameStyleClause(cfg);
  const styleMarker = `[Visual Style: ${eff.animationTypeLabel} · ${eff.artStyleLabel}]`;
  const animStyleTag = `[Animation Style: ${eff.animationStyleLabel}]`;
  const motionMarker = `[Animation Motion: ${eff.animationStyleLabel}]`;

  const openingSceneStateBlock = [
    'COMPLETE OPENING SCENE STATE:',
    `OPENING STATE — CHARACTER IDENTITY: ${shot.character_identity_lock?.trim() || (shot.character_ids?.length ? `Canonical Character IDs: ${shot.character_ids.join(', ')}; preserve each assigned identity exactly.` : 'Use only the characters explicitly established by the shot; do not invent or substitute identities.')}`,
    `OPENING STATE — INITIAL POSE & POSITION: ${shot.character_position?.trim() || 'Explicitly show the character in the exact pre-motion starting pose and position established by the First Frame description; do not show the action already underway or completed.'}`,
    `OPENING STATE — FACIAL EXPRESSION & GAZE: ${shot.facial_expression?.trim() || 'Explicitly state the opening facial expression and eye direction from the established shot context; do not invent a contradictory emotion.'}`,
    `OPENING STATE — ENVIRONMENT & BACKGROUND: ${shot.environment?.trim() || 'Show the established scene location and background without adding unrelated elements.'}`,
    'OPENING STATE — PROPS & OBJECT STATES: Explicitly identify each relevant visible prop and its exact opening location, orientation, holder, and state (for example open/closed or held/placed). If no relevant prop exists, state that clearly. Do not invent props or show a later state.',
    `OPENING STATE — CAMERA & COMPOSITION: Shot size/type: ${shot.shot_type || 'specify from the shot'}; angle: ${shot.camera_angle || 'specify from the shot'}; lens: ${shot.lens || 'specify from the shot'}; composition: ${shot.composition || 'specify the exact framing and subject placement'}.`,
    `OPENING STATE — LIGHTING & COLOR: Lighting: ${shot.lighting?.trim() || 'preserve the established scene lighting'}; color palette: ${shot.color_palette?.trim() || 'preserve the established visual palette'}.`,
    `OPENING STATE — VISUAL STYLE: ${frameStyleClause || 'Use the project-approved visual style consistently.'}`,
    'OPENING STATE — EXACT MOMENT: A single still image at the shot’s first instant, before motion begins. All listed details must describe the same instant and remain compatible with the Motion Prompt. Resolve details only from approved story, scene, character, and shot context; never fabricate canon.',
  ].join('\n');
  const firstFrameStateRule =
    'FRAME TIMING: this image is the exact first instant of this shot, immediately before the described motion begins; show the true starting pose, position, expression, and prop state. Do not depict an action that has not started.';
  const lastFrameStateRule =
    'FRAME TIMING: this image is the exact final instant of this same shot, after every action in the Motion Prompt has completed; show the resulting end pose, position, expression, and prop state. Do not introduce an unprompted action or a different moment.';
  const motionBridgeRule =
    'FRAME-TO-MOTION CONTINUITY: begin from the exact state shown in the First Frame, animate the described actions in chronological order with physically plausible intermediate movement, and finish at the exact state shown in the Last Frame. No teleporting, skipped state changes, unexplained pose/prop changes, or unrelated cut.';

  const motionExecutionBlock = [
    'MOTION EXECUTION BREAKDOWN:',
    'MOTION STARTING STATE: Begin on the exact opening pose, character placement, expression, gaze, environment, and prop states shown in the First Frame. Do not begin an action before this instant.',
    `CHARACTER MOVEMENT: ${shot.character_action?.trim() || 'Animate only the character actions explicitly established by the shot description; do not invent additional actions.'} Preserve every assigned canonical Character ID and its visual identity.`,
    `FACIAL EXPRESSION & GAZE MOVEMENT: ${shot.facial_expression?.trim() || 'Animate facial expression and eye direction only when supported by the established action and emotional context; otherwise keep them naturally consistent.'}`,
    `BODY & GESTURE MOVEMENT: ${shot.character_position?.trim() || 'Maintain anatomically plausible body posture, balance, weight shift, and gestures consistent with the stated action; do not invent gestures.'}`,
    'PROP & OBJECT MOVEMENT: Animate only props explicitly established by the First Frame, shot action, or approved scene context. Preserve exact object identity, ownership, grip, orientation, and state; describe intermediate changes in order and do not create new props.',
    `ENVIRONMENT MOVEMENT: ${shot.environment?.trim() || 'Keep the established environment stable; animate environmental elements only when the shot context explicitly requires it.'} Preserve spatial and lighting continuity.`,
    `CAMERA MOVEMENT & FRAMING: ${shot.camera_movement?.trim() || 'Use a static camera unless movement is specified.'} Keep the stated shot type, angle, lens, and composition coherent throughout; no unintended reframing or cuts.`,
    `TIMING & ACTION ORDER: Fit all actions within the stated ${shot.shot_duration || 'shot duration'}. Describe a clear chronological progression with readable intermediate states, natural acceleration/deceleration, and no simultaneous actions unless physically plausible. Do not add events to fill time.`,
    'MOTION ENDING STATE: Complete every described action and settle on the exact final pose, position, expression, gaze, and prop state shown in the Last Frame. Hold that final state through the final instant.',
  ].join('\\n');

  let nextFirst = shot.first_frame_prompt.trim();
  if (nextFirst && !nextFirst.includes('[Visual Style:')) {
    nextFirst = `${nextFirst} ${styleMarker} ${animStyleTag} ${frameStyleClause}.`;
  } else if (nextFirst && !nextFirst.includes('[Animation Style:')) {
    nextFirst = `${nextFirst} ${animStyleTag} ${frameStyleClause}.`;
  }
  if (nextFirst && frameStyleClause && !nextFirst.includes(frameStyleClause)) {
    nextFirst = `${nextFirst} ${frameStyleClause}.`;
  }
  if (nextFirst && !nextFirst.includes('COMPLETE OPENING SCENE STATE:')) {
    nextFirst = `${nextFirst}\n\n${openingSceneStateBlock}`;
  }
  if (nextFirst && !nextFirst.includes('FRAME TIMING: this image is the exact first instant')) {
    nextFirst = `${nextFirst} ${firstFrameStateRule}`;
  }

  let nextLast = shot.last_frame_prompt.trim();
  if (nextLast && !nextLast.includes('[Visual Style:')) {
    nextLast = `${nextLast} ${styleMarker} ${animStyleTag} ${frameStyleClause}.`;
  } else if (nextLast && !nextLast.includes('[Animation Style:')) {
    nextLast = `${nextLast} ${animStyleTag} ${frameStyleClause}.`;
  }
  if (nextLast && frameStyleClause && !nextLast.includes(frameStyleClause)) {
    nextLast = `${nextLast} ${frameStyleClause}.`;
  }
  if (nextLast && !nextLast.includes('FRAME TIMING: this image is the exact final instant')) {
    nextLast = `${nextLast} ${lastFrameStateRule}`;
  }

  let nextMotion = shot.motion_prompt.trim();
  if (nextMotion && !nextMotion.includes('[Animation Motion:')) {
    const animTypeMotionClause =
      eff.animationTypeLabel && eff.animationTypeLabel !== 'Auto'
        ? ` Visual medium: ${eff.animationTypeLabel}.`
        : '';
    const extraCustom = eff.customInstructions ? ` Style notes: ${eff.customInstructions}.` : '';
    nextMotion = `${nextMotion} ${motionMarker} Movement & visual timing: ${eff.motionGuidance}.${animTypeMotionClause}${extraCustom}`;
  }
  if (nextMotion && !nextMotion.includes('FRAME-TO-MOTION CONTINUITY:')) {
    nextMotion = `${nextMotion} ${motionBridgeRule}`;
  }
  if (nextMotion && !nextMotion.includes('MOTION EXECUTION BREAKDOWN:')) {
    nextMotion = `${nextMotion}\\n\\n${motionExecutionBlock}`;
  }

  const nextLighting = eff.lightingPrompt
    ? `${eff.lightingPrompt}${shot.lighting && !shot.lighting.toLowerCase().includes(eff.lightingPrompt.toLowerCase()) ? ` (${shot.lighting})` : ''}`
    : shot.lighting;

  const nextPalette = eff.colorPalettePrompt
    ? `${eff.colorPalettePrompt}${shot.color_palette && !shot.color_palette.toLowerCase().includes(eff.colorPalettePrompt.toLowerCase()) ? ` · ${shot.color_palette}` : ''}`
    : shot.color_palette;

  return {
    ...shot,
    first_frame_prompt: nextFirst,
    last_frame_prompt: nextLast,
    motion_prompt: nextMotion,
    lighting: nextLighting,
    color_palette: nextPalette,
  };
}
