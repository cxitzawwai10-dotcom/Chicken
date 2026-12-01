import type { VisualStyleConfig } from './types';

export interface CompatibilityResult {
  compatible: boolean;
  reason: string | null;
}

export interface VisualStyleCompatibilityPatchResult {
  config: VisualStyleConfig;
  resetFields: Array<'animationStyle' | 'artStyle'>;
  resetReasons: Partial<Record<'animationStyle' | 'artStyle', string>>;
}

// ============================================================================
// CENTRALIZED COMPATIBILITY MAPPING
// ============================================================================
// Grounded in actual production & generation capabilities across mediums:
// - 2D / Hand-Drawn / Frame-by-Frame / Silhouette mediums support 2D, 2.5D, Hybrid, Hand-Drawn, Comic Motion.
// - 3D Animation supports 3D, 2.5D, Hybrid, Realistic 3D, Soft / Stylized 3D.
// - Stop Motion supports Soft / Stylized 3D, 2.5D, Hybrid, Realistic 3D.
// - Rotoscoping supports Rotoscope, Hand-Drawn, 2D Animation, Hybrid, Comic Motion.
// - Hybrid Animation bridges all Animation Styles & Art Styles.
// - Legacy saved presets remain supported via fallback compatibility tables.

const ALL_NEW_ANIMATION_STYLES = [
  '2D Animation',
  '3D Animation',
  '2.5D Animation',
  'Hybrid Animation',
  'Hand-Drawn',
  'Realistic 3D',
  'Soft / Stylized 3D',
  'Rotoscope',
  'Comic Motion',
] as const;

const ALL_NEW_ART_STYLES = [
  'Anime',
  '3D Animation',
  '2.5D Style',
  'Hand-Drawn',
  'Oil Painting',
  'Acrylic Painting',
  'Cartoon',
  'Sketch',
  'Cyberpunk',
  'Steampunk',
  'Fantasy',
  'Sci-Fi',
  'Surrealism',
  'Impressionism',
  'Ink Wash',
  'Noir',
  'Photorealistic',
  'Colored Pencil',
  'Realistic CGI',
  'Realistic Anime',
  'Chinese Donghua',
  'Ligne Claire',
  'Lantern Rain Anime Painting',
  'Concept Character Sketch',
  'Bold Cartoon Caricature',
  'Photorealistic Sci-Fi Film',
] as const;

const TWO_D_ILLUSTRATIVE_ART_STYLES: readonly string[] = [
  'Anime',
  '2.5D Style',
  'Hand-Drawn',
  'Oil Painting',
  'Acrylic Painting',
  'Cartoon',
  'Sketch',
  'Cyberpunk',
  'Steampunk',
  'Fantasy',
  'Sci-Fi',
  'Surrealism',
  'Impressionism',
  'Ink Wash',
  'Noir',
  'Colored Pencil',
  'Realistic Anime',
  'Chinese Donghua',
  'Ligne Claire',
  'Lantern Rain Anime Painting',
  'Concept Character Sketch',
  'Bold Cartoon Caricature',
];

const THREE_D_COMPATIBLE_ART_STYLES: readonly string[] = [
  '3D Animation',
  '2.5D Style',
  'Cyberpunk',
  'Steampunk',
  'Fantasy',
  'Sci-Fi',
  'Surrealism',
  'Noir',
  'Photorealistic',
  'Realistic CGI',
  'Chinese Donghua',
  'Photorealistic Sci-Fi Film',
  'Anime',
  'Realistic Anime',
  'Cartoon',
  'Oil Painting',
  'Acrylic Painting',
  'Impressionism',
  'Lantern Rain Anime Painting',
  'Bold Cartoon Caricature',
];

const STOP_MOTION_COMPATIBLE_ART_STYLES: readonly string[] = [
  '3D Animation',
  '2.5D Style',
  'Hand-Drawn',
  'Oil Painting',
  'Acrylic Painting',
  'Cartoon',
  'Steampunk',
  'Fantasy',
  'Sci-Fi',
  'Surrealism',
  'Impressionism',
  'Noir',
  'Photorealistic',
  'Chinese Donghua',
  'Bold Cartoon Caricature',
  'Concept Character Sketch',
];

export const ANIMATION_TYPE_TO_ANIMATION_STYLES: Readonly<Record<string, readonly string[]>> = {
  // ---- Current 9 Animation Types -> Current 9 Animation Styles (+ Legacy 8 compatibility) ----
  '2D Animation': [
    '2D Animation',
    '2.5D Animation',
    'Hybrid Animation',
    'Hand-Drawn',
    'Comic Motion',
    // Legacy shared animation styles
    'Dynamic Anime Cel',
    'Theatrical Sunset Anime',
    'Ligne Claire Comic Motion',
    'Painterly Fantasy 2.5D',
    'Sketch & Ink Wash Motion',
  ],
  '3D Animation': [
    '3D Animation',
    '2.5D Animation',
    'Hybrid Animation',
    'Realistic 3D',
    'Soft / Stylized 3D',
    // Legacy shared animation styles
    'Expressive 3D Adventure',
    'Photorealistic 3D Feature',
    'Painterly Fantasy 2.5D',
  ],
  '2.5D Animation': [
    '2.5D Animation',
    '2D Animation',
    '3D Animation',
    'Hybrid Animation',
    'Soft / Stylized 3D',
    'Comic Motion',
    // Legacy shared animation styles
    'Painterly Fantasy 2.5D',
    'Theatrical Sunset Anime',
    'Miniature Stop-Motion Noir',
    'Dynamic Anime Cel',
    'Sketch & Ink Wash Motion',
  ],
  'Stop Motion': [
    'Soft / Stylized 3D',
    '2.5D Animation',
    'Hybrid Animation',
    'Realistic 3D',
    // Legacy
    'Miniature Stop-Motion Noir',
    'Expressive 3D Adventure',
    'Painterly Fantasy 2.5D',
  ],
  'Hybrid Animation': [
    ...ALL_NEW_ANIMATION_STYLES,
    // Legacy
    'Dynamic Anime Cel',
    'Expressive 3D Adventure',
    'Theatrical Sunset Anime',
    'Ligne Claire Comic Motion',
    'Painterly Fantasy 2.5D',
    'Miniature Stop-Motion Noir',
    'Photorealistic 3D Feature',
    'Sketch & Ink Wash Motion',
  ],
  'Hand-Drawn': [
    'Hand-Drawn',
    '2D Animation',
    '2.5D Animation',
    'Hybrid Animation',
    'Comic Motion',
    // Legacy
    'Dynamic Anime Cel',
    'Theatrical Sunset Anime',
    'Ligne Claire Comic Motion',
    'Sketch & Ink Wash Motion',
  ],
  'Frame-by-Frame': [
    '2D Animation',
    'Hand-Drawn',
    '2.5D Animation',
    'Hybrid Animation',
    'Rotoscope',
    'Comic Motion',
    // Legacy
    'Dynamic Anime Cel',
    'Ligne Claire Comic Motion',
    'Painterly Fantasy 2.5D',
    'Sketch & Ink Wash Motion',
  ],
  Rotoscoping: [
    'Rotoscope',
    'Hand-Drawn',
    '2D Animation',
    'Hybrid Animation',
    'Comic Motion',
    // Legacy
    'Sketch & Ink Wash Motion',
    'Ligne Claire Comic Motion',
    'Dynamic Anime Cel',
    'Theatrical Sunset Anime',
  ],
  'Silhouette Animation': [
    '2D Animation',
    '2.5D Animation',
    'Hand-Drawn',
    'Hybrid Animation',
    'Comic Motion',
    // Legacy
    'Miniature Stop-Motion Noir',
    'Painterly Fantasy 2.5D',
    'Sketch & Ink Wash Motion',
  ],

  // ---- Legacy Animation Types (for saved projects & ChatGPT Assistant) ----
  'Traditional 2D Animation': [
    '2D Animation',
    '2.5D Animation',
    'Hybrid Animation',
    'Hand-Drawn',
    'Comic Motion',
    'Dynamic Anime Cel',
    'Theatrical Sunset Anime',
    'Ligne Claire Comic Motion',
    'Painterly Fantasy 2.5D',
    'Sketch & Ink Wash Motion',
  ],
  'Digital 2D Animation': [
    '2D Animation',
    '2.5D Animation',
    'Hybrid Animation',
    'Hand-Drawn',
    'Comic Motion',
    'Dynamic Anime Cel',
    'Theatrical Sunset Anime',
    'Ligne Claire Comic Motion',
    'Painterly Fantasy 2.5D',
    'Sketch & Ink Wash Motion',
  ],
  '2D Frame-by-Frame Cycle': [
    '2D Animation',
    'Hand-Drawn',
    '2.5D Animation',
    'Hybrid Animation',
    'Comic Motion',
    'Dynamic Anime Cel',
    'Ligne Claire Comic Motion',
    'Painterly Fantasy 2.5D',
    'Sketch & Ink Wash Motion',
  ],
  'Stylized 3D': [
    'Soft / Stylized 3D',
    '3D Animation',
    '2.5D Animation',
    'Hybrid Animation',
    'Expressive 3D Adventure',
    'Painterly Fantasy 2.5D',
    'Miniature Stop-Motion Noir',
  ],
  Anime: [
    '2D Animation',
    '2.5D Animation',
    'Hybrid Animation',
    'Hand-Drawn',
    'Comic Motion',
    'Dynamic Anime Cel',
    'Theatrical Sunset Anime',
    'Ligne Claire Comic Motion',
    'Painterly Fantasy 2.5D',
    'Sketch & Ink Wash Motion',
  ],
  'Realistic Anime': [
    '2D Animation',
    '2.5D Animation',
    'Hybrid Animation',
    'Realistic 3D',
    'Dynamic Anime Cel',
    'Theatrical Sunset Anime',
    'Painterly Fantasy 2.5D',
    'Photorealistic 3D Feature',
    'Sketch & Ink Wash Motion',
  ],
  Cartoon: [
    '2D Animation',
    'Hand-Drawn',
    'Comic Motion',
    'Soft / Stylized 3D',
    'Ligne Claire Comic Motion',
    'Expressive 3D Adventure',
    'Sketch & Ink Wash Motion',
  ],
  Chibi: [
    '2D Animation',
    'Hand-Drawn',
    'Soft / Stylized 3D',
    'Comic Motion',
    'Dynamic Anime Cel',
    'Ligne Claire Comic Motion',
    'Expressive 3D Adventure',
    'Sketch & Ink Wash Motion',
  ],
  Claymation: [
    'Soft / Stylized 3D',
    '2.5D Animation',
    'Miniature Stop-Motion Noir',
    'Expressive 3D Adventure',
  ],
  'Puppet Stop Motion': [
    'Soft / Stylized 3D',
    '2.5D Animation',
    'Realistic 3D',
    'Miniature Stop-Motion Noir',
    'Expressive 3D Adventure',
    'Painterly Fantasy 2.5D',
  ],
  'Cut-out Animation': [
    '2D Animation',
    '2.5D Animation',
    'Comic Motion',
    'Miniature Stop-Motion Noir',
    'Ligne Claire Comic Motion',
    'Painterly Fantasy 2.5D',
    'Sketch & Ink Wash Motion',
  ],
  Rotoscope: [
    'Rotoscope',
    'Hand-Drawn',
    '2D Animation',
    'Comic Motion',
    'Sketch & Ink Wash Motion',
    'Ligne Claire Comic Motion',
    'Dynamic Anime Cel',
    'Theatrical Sunset Anime',
  ],
  'Motion Comic': [
    'Comic Motion',
    '2D Animation',
    '2.5D Animation',
    'Hand-Drawn',
    'Ligne Claire Comic Motion',
    'Dynamic Anime Cel',
    'Theatrical Sunset Anime',
    'Sketch & Ink Wash Motion',
  ],
  'Hybrid 2D/3D': [
    ...ALL_NEW_ANIMATION_STYLES,
    'Dynamic Anime Cel',
    'Expressive 3D Adventure',
    'Theatrical Sunset Anime',
    'Ligne Claire Comic Motion',
    'Painterly Fantasy 2.5D',
    'Miniature Stop-Motion Noir',
    'Photorealistic 3D Feature',
    'Sketch & Ink Wash Motion',
  ],
  'Motion Graphics': [
    '2D Animation',
    '2.5D Animation',
    'Comic Motion',
    'Ligne Claire Comic Motion',
    'Painterly Fantasy 2.5D',
    'Sketch & Ink Wash Motion',
  ],
  'Realistic CGI': [
    'Realistic 3D',
    '3D Animation',
    '2.5D Animation',
    'Photorealistic 3D Feature',
    'Expressive 3D Adventure',
    'Painterly Fantasy 2.5D',
  ],
  'Chinese Donghua': [
    '3D Animation',
    '2.5D Animation',
    'Realistic 3D',
    'Soft / Stylized 3D',
    '2D Animation',
    'Photorealistic 3D Feature',
    'Expressive 3D Adventure',
    'Painterly Fantasy 2.5D',
    'Theatrical Sunset Anime',
    'Dynamic Anime Cel',
  ],
  'Pop Vector 2D': [
    '2D Animation',
    'Comic Motion',
    '2.5D Animation',
    'Ligne Claire Comic Motion',
    'Dynamic Anime Cel',
    'Painterly Fantasy 2.5D',
    'Sketch & Ink Wash Motion',
  ],
  'Pixel Animation': [
    '2D Animation',
    '2.5D Animation',
    'Comic Motion',
    'Ligne Claire Comic Motion',
    'Dynamic Anime Cel',
    'Painterly Fantasy 2.5D',
    'Miniature Stop-Motion Noir',
  ],
};

export const ANIMATION_TYPE_TO_ART_STYLES: Readonly<Record<string, readonly string[]>> = {
  // ---- Current 9 Animation Types ----
  '2D Animation': [
    ...TWO_D_ILLUSTRATIVE_ART_STYLES,
    'Classical Sepia Ink Etching',
  ],
  '3D Animation': [
    ...THREE_D_COMPATIBLE_ART_STYLES,
    'Pop Surrealist 3D',
    '3D Xianxia Fantasy',
    'Concept Character Sketch',
  ],
  '2.5D Animation': [
    '2.5D Style',
    '3D Animation',
    'Anime',
    'Hand-Drawn',
    'Oil Painting',
    'Acrylic Painting',
    'Cartoon',
    'Cyberpunk',
    'Steampunk',
    'Fantasy',
    'Sci-Fi',
    'Surrealism',
    'Impressionism',
    'Ink Wash',
    'Noir',
    'Realistic Anime',
    'Chinese Donghua',
    'Ligne Claire',
    'Lantern Rain Anime Painting',
    'Concept Character Sketch',
    'Bold Cartoon Caricature',
    'Classical Sepia Ink Etching',
    '3D Xianxia Fantasy',
    'Pop Surrealist 3D',
  ],
  'Stop Motion': [
    ...STOP_MOTION_COMPATIBLE_ART_STYLES,
    'Pop Surrealist 3D',
    'Classical Sepia Ink Etching',
  ],
  'Hybrid Animation': [
    ...ALL_NEW_ART_STYLES,
    'Classical Sepia Ink Etching',
    'Pop Surrealist 3D',
    '3D Xianxia Fantasy',
  ],
  'Hand-Drawn': [
    'Anime',
    'Hand-Drawn',
    'Oil Painting',
    'Acrylic Painting',
    'Cartoon',
    'Sketch',
    'Cyberpunk',
    'Steampunk',
    'Fantasy',
    'Sci-Fi',
    'Surrealism',
    'Impressionism',
    'Ink Wash',
    'Noir',
    'Colored Pencil',
    'Realistic Anime',
    'Chinese Donghua',
    'Ligne Claire',
    'Lantern Rain Anime Painting',
    'Concept Character Sketch',
    'Bold Cartoon Caricature',
    'Classical Sepia Ink Etching',
  ],
  'Frame-by-Frame': [
    ...TWO_D_ILLUSTRATIVE_ART_STYLES,
    'Classical Sepia Ink Etching',
  ],
  Rotoscoping: [
    'Hand-Drawn',
    'Sketch',
    'Noir',
    'Oil Painting',
    'Acrylic Painting',
    'Impressionism',
    'Ink Wash',
    'Colored Pencil',
    'Realistic Anime',
    'Ligne Claire',
    'Lantern Rain Anime Painting',
    'Concept Character Sketch',
    'Cyberpunk',
    'Sci-Fi',
    'Surrealism',
    'Classical Sepia Ink Etching',
  ],
  'Silhouette Animation': [
    'Ink Wash',
    'Noir',
    'Hand-Drawn',
    'Sketch',
    'Fantasy',
    'Surrealism',
    'Steampunk',
    '2.5D Style',
    'Ligne Claire',
    'Lantern Rain Anime Painting',
    'Classical Sepia Ink Etching',
  ],

  // ---- Legacy Animation Types ----
  'Traditional 2D Animation': [
    ...TWO_D_ILLUSTRATIVE_ART_STYLES,
    'Classical Sepia Ink Etching',
  ],
  'Digital 2D Animation': [
    ...TWO_D_ILLUSTRATIVE_ART_STYLES,
    'Classical Sepia Ink Etching',
  ],
  '2D Frame-by-Frame Cycle': [
    ...TWO_D_ILLUSTRATIVE_ART_STYLES,
    'Classical Sepia Ink Etching',
  ],
  'Stylized 3D': [
    '3D Animation',
    '2.5D Style',
    'Cartoon',
    'Fantasy',
    'Sci-Fi',
    'Cyberpunk',
    'Steampunk',
    'Surrealism',
    'Chinese Donghua',
    'Bold Cartoon Caricature',
    'Concept Character Sketch',
    'Pop Surrealist 3D',
    '3D Xianxia Fantasy',
  ],
  Anime: [
    'Anime',
    'Realistic Anime',
    'Lantern Rain Anime Painting',
    'Concept Character Sketch',
    'Fantasy',
    'Cyberpunk',
    'Sci-Fi',
    'Steampunk',
    'Noir',
    'Ink Wash',
    'Hand-Drawn',
    'Chinese Donghua',
    'Classical Sepia Ink Etching',
  ],
  'Realistic Anime': [
    'Realistic Anime',
    'Anime',
    'Lantern Rain Anime Painting',
    'Concept Character Sketch',
    'Photorealistic Sci-Fi Film',
    'Cyberpunk',
    'Fantasy',
    'Sci-Fi',
    'Noir',
    'Chinese Donghua',
    'Classical Sepia Ink Etching',
    '3D Xianxia Fantasy',
  ],
  Cartoon: [
    'Cartoon',
    'Bold Cartoon Caricature',
    'Ligne Claire',
    'Hand-Drawn',
    'Sketch',
    'Colored Pencil',
    'Pop Surrealist 3D',
    'Concept Character Sketch',
  ],
  Chibi: [
    'Anime',
    'Cartoon',
    'Bold Cartoon Caricature',
    'Lantern Rain Anime Painting',
    'Pop Surrealist 3D',
    'Concept Character Sketch',
  ],
  Claymation: [
    '3D Animation',
    '2.5D Style',
    'Cartoon',
    'Bold Cartoon Caricature',
    'Fantasy',
    'Pop Surrealist 3D',
    'Concept Character Sketch',
  ],
  'Puppet Stop Motion': [
    ...STOP_MOTION_COMPATIBLE_ART_STYLES,
    'Pop Surrealist 3D',
    'Classical Sepia Ink Etching',
  ],
  'Cut-out Animation': [
    '2.5D Style',
    'Hand-Drawn',
    'Cartoon',
    'Bold Cartoon Caricature',
    'Ligne Claire',
    'Concept Character Sketch',
    'Lantern Rain Anime Painting',
    'Classical Sepia Ink Etching',
  ],
  Rotoscope: [
    'Hand-Drawn',
    'Sketch',
    'Noir',
    'Colored Pencil',
    'Realistic Anime',
    'Concept Character Sketch',
    'Classical Sepia Ink Etching',
    'Lantern Rain Anime Painting',
  ],
  'Motion Comic': [
    'Ligne Claire',
    'Cartoon',
    'Noir',
    'Cyberpunk',
    'Sci-Fi',
    'Concept Character Sketch',
    'Classical Sepia Ink Etching',
    'Bold Cartoon Caricature',
    'Lantern Rain Anime Painting',
  ],
  'Hybrid 2D/3D': [
    ...ALL_NEW_ART_STYLES,
    'Classical Sepia Ink Etching',
    'Pop Surrealist 3D',
    '3D Xianxia Fantasy',
  ],
  'Motion Graphics': [
    '2.5D Style',
    '3D Animation',
    'Cyberpunk',
    'Sci-Fi',
    'Surrealism',
    'Ligne Claire',
    'Pop Surrealist 3D',
    'Concept Character Sketch',
    'Bold Cartoon Caricature',
    'Classical Sepia Ink Etching',
  ],
  'Realistic CGI': [
    'Photorealistic',
    'Realistic CGI',
    'Photorealistic Sci-Fi Film',
    '3D Animation',
    'Cyberpunk',
    'Steampunk',
    'Fantasy',
    'Sci-Fi',
    'Noir',
    'Chinese Donghua',
    '3D Xianxia Fantasy',
    'Concept Character Sketch',
    'Pop Surrealist 3D',
  ],
  'Chinese Donghua': [
    'Chinese Donghua',
    '3D Animation',
    'Realistic Anime',
    'Anime',
    'Fantasy',
    'Ink Wash',
    'Lantern Rain Anime Painting',
    'Concept Character Sketch',
    'Photorealistic Sci-Fi Film',
    '3D Xianxia Fantasy',
  ],
  'Pop Vector 2D': [
    'Cartoon',
    'Bold Cartoon Caricature',
    'Ligne Claire',
    'Cyberpunk',
    'Pop Surrealist 3D',
    'Concept Character Sketch',
  ],
  'Pixel Animation': [
    '2.5D Style',
    'Cartoon',
    'Bold Cartoon Caricature',
    'Cyberpunk',
    'Fantasy',
    'Sci-Fi',
    'Concept Character Sketch',
    'Classical Sepia Ink Etching',
  ],
};

export const ANIMATION_STYLE_TO_ART_STYLES: Readonly<Record<string, readonly string[]>> = {
  // ---- Current 9 Animation Styles -> Art Styles ----
  '2D Animation': [
    ...TWO_D_ILLUSTRATIVE_ART_STYLES,
    'Classical Sepia Ink Etching',
  ],
  '3D Animation': [
    ...THREE_D_COMPATIBLE_ART_STYLES,
    'Pop Surrealist 3D',
    '3D Xianxia Fantasy',
    'Concept Character Sketch',
  ],
  '2.5D Animation': [
    '2.5D Style',
    '3D Animation',
    'Anime',
    'Hand-Drawn',
    'Oil Painting',
    'Acrylic Painting',
    'Cartoon',
    'Cyberpunk',
    'Steampunk',
    'Fantasy',
    'Sci-Fi',
    'Surrealism',
    'Impressionism',
    'Ink Wash',
    'Noir',
    'Realistic Anime',
    'Chinese Donghua',
    'Ligne Claire',
    'Lantern Rain Anime Painting',
    'Concept Character Sketch',
    'Bold Cartoon Caricature',
    'Classical Sepia Ink Etching',
    '3D Xianxia Fantasy',
    'Pop Surrealist 3D',
  ],
  'Hybrid Animation': [
    ...ALL_NEW_ART_STYLES,
    'Classical Sepia Ink Etching',
    'Pop Surrealist 3D',
    '3D Xianxia Fantasy',
  ],
  'Hand-Drawn': [
    'Anime',
    'Hand-Drawn',
    'Oil Painting',
    'Acrylic Painting',
    'Cartoon',
    'Sketch',
    'Cyberpunk',
    'Steampunk',
    'Fantasy',
    'Sci-Fi',
    'Surrealism',
    'Impressionism',
    'Ink Wash',
    'Noir',
    'Colored Pencil',
    'Realistic Anime',
    'Chinese Donghua',
    'Ligne Claire',
    'Lantern Rain Anime Painting',
    'Concept Character Sketch',
    'Bold Cartoon Caricature',
    'Classical Sepia Ink Etching',
  ],
  'Realistic 3D': [
    'Photorealistic',
    'Realistic CGI',
    'Photorealistic Sci-Fi Film',
    '3D Animation',
    'Cyberpunk',
    'Steampunk',
    'Fantasy',
    'Sci-Fi',
    'Noir',
    'Surrealism',
    'Chinese Donghua',
    '3D Xianxia Fantasy',
  ],
  'Soft / Stylized 3D': [
    '3D Animation',
    '2.5D Style',
    'Cartoon',
    'Bold Cartoon Caricature',
    'Fantasy',
    'Sci-Fi',
    'Steampunk',
    'Cyberpunk',
    'Surrealism',
    'Impressionism',
    'Chinese Donghua',
    'Realistic Anime',
    'Lantern Rain Anime Painting',
    'Pop Surrealist 3D',
    '3D Xianxia Fantasy',
    'Concept Character Sketch',
  ],
  Rotoscope: [
    'Hand-Drawn',
    'Sketch',
    'Noir',
    'Oil Painting',
    'Acrylic Painting',
    'Impressionism',
    'Ink Wash',
    'Colored Pencil',
    'Realistic Anime',
    'Ligne Claire',
    'Lantern Rain Anime Painting',
    'Concept Character Sketch',
    'Cyberpunk',
    'Sci-Fi',
    'Surrealism',
    'Classical Sepia Ink Etching',
  ],
  'Comic Motion': [
    'Ligne Claire',
    'Cartoon',
    'Bold Cartoon Caricature',
    'Anime',
    'Realistic Anime',
    'Hand-Drawn',
    'Sketch',
    'Ink Wash',
    'Noir',
    'Cyberpunk',
    'Steampunk',
    'Fantasy',
    'Sci-Fi',
    'Colored Pencil',
    'Lantern Rain Anime Painting',
    'Concept Character Sketch',
    '2.5D Style',
    'Classical Sepia Ink Etching',
  ],

  // ---- Legacy Shared 8 Animation Styles ----
  'Dynamic Anime Cel': [
    'Anime',
    'Realistic Anime',
    'Lantern Rain Anime Painting',
    'Bold Cartoon Caricature',
    'Concept Character Sketch',
    'Classical Sepia Ink Etching',
    '3D Xianxia Fantasy',
  ],
  'Expressive 3D Adventure': [
    '3D Animation',
    'Pop Surrealist 3D',
    '3D Xianxia Fantasy',
    'Bold Cartoon Caricature',
    'Concept Character Sketch',
    'Photorealistic Sci-Fi Film',
  ],
  'Theatrical Sunset Anime': [
    'Anime',
    'Realistic Anime',
    'Lantern Rain Anime Painting',
    'Concept Character Sketch',
    'Classical Sepia Ink Etching',
    '3D Xianxia Fantasy',
  ],
  'Ligne Claire Comic Motion': [
    'Ligne Claire',
    'Bold Cartoon Caricature',
    'Concept Character Sketch',
    'Classical Sepia Ink Etching',
    'Lantern Rain Anime Painting',
    'Pop Surrealist 3D',
  ],
  'Painterly Fantasy 2.5D': [
    '2.5D Style',
    'Fantasy',
    'Lantern Rain Anime Painting',
    'Concept Character Sketch',
    'Classical Sepia Ink Etching',
    '3D Xianxia Fantasy',
    'Pop Surrealist 3D',
  ],
  'Miniature Stop-Motion Noir': [
    'Noir',
    'Classical Sepia Ink Etching',
    'Concept Character Sketch',
    'Pop Surrealist 3D',
    'Bold Cartoon Caricature',
  ],
  'Photorealistic 3D Feature': [
    'Photorealistic',
    'Realistic CGI',
    'Photorealistic Sci-Fi Film',
    '3D Xianxia Fantasy',
    'Concept Character Sketch',
    'Pop Surrealist 3D',
  ],
  'Sketch & Ink Wash Motion': [
    'Ink Wash',
    'Sketch',
    'Hand-Drawn',
    'Concept Character Sketch',
    'Classical Sepia Ink Etching',
    'Lantern Rain Anime Painting',
    'Bold Cartoon Caricature',
  ],
};

// Legacy motion preset compatibility for older saved projects or API payloads
const LEGACY_ANIMATION_TYPE_TO_MOTION: Readonly<Record<string, readonly string[]>> = {
  'Realistic CGI': ['Smooth Animation', 'Realistic Motion', 'Slow Motion', 'Fluid Motion', 'Custom Animation Style'],
  '3D Animation': ['Smooth Animation', 'Realistic Motion', 'Exaggerated Animation', 'Stylized Motion', 'Slow Motion', 'Snappy Motion', 'Fluid Motion', 'Custom Animation Style'],
  'Stylized 3D': ['Smooth Animation', 'Stylized Motion', 'Exaggerated Animation', 'Snappy Motion', 'Fluid Motion', 'Stop Motion Movement', 'Custom Animation Style'],
  Claymation: ['Stop Motion Movement', 'Exaggerated Animation', 'Stylized Motion', 'Snappy Motion', 'Custom Animation Style'],
  'Puppet Stop Motion': ['Stop Motion Movement', 'Limited Animation', 'Stylized Motion', 'Realistic Motion', 'Custom Animation Style'],
};

const KNOWN_SHARED_ANIMATION_STYLES = new Set<string>([
  ...ALL_NEW_ANIMATION_STYLES,
  'Dynamic Anime Cel',
  'Expressive 3D Adventure',
  'Theatrical Sunset Anime',
  'Ligne Claire Comic Motion',
  'Painterly Fantasy 2.5D',
  'Miniature Stop-Motion Noir',
  'Photorealistic 3D Feature',
  'Sketch & Ink Wash Motion',
]);

const KNOWN_SHARED_ART_STYLES = new Set<string>([
  ...ALL_NEW_ART_STYLES,
  'Classical Sepia Ink Etching',
  'Pop Surrealist 3D',
  '3D Xianxia Fantasy',
]);

function normalizeTypeForCompatibility(animationType?: string | null): string {
  const trimmed = (animationType ?? '').trim();
  if (!trimmed) return 'Auto';
  const lower = trimmed.toLowerCase();
  if (lower === 'auto') return 'Auto';
  if (lower === 'custom description' || lower === 'custom animation type') {
    return 'Custom Description';
  }
  return trimmed;
}

export function getAnimationStyleCompatibility(
  animationType: string | null | undefined,
  animationStyleId: string | null | undefined
): CompatibilityResult {
  const styleId = (animationStyleId ?? '').trim();
  if (!styleId || styleId === 'Auto' || styleId === 'Custom Animation Style') {
    return { compatible: true, reason: null };
  }

  const normType = normalizeTypeForCompatibility(animationType);
  if (normType === 'Auto' || normType === 'Custom Description') {
    return { compatible: true, reason: null };
  }

  if (KNOWN_SHARED_ANIMATION_STYLES.has(styleId)) {
    const allowed = ANIMATION_TYPE_TO_ANIMATION_STYLES[normType];
    if (!allowed) {
      return { compatible: true, reason: null };
    }
    if (allowed.includes(styleId)) {
      return { compatible: true, reason: null };
    }
    return {
      compatible: false,
      reason: `"${styleId}" is not compatible with Animation Type "${normType}".`,
    };
  }

  // Legacy motion preset ID
  const legacyAllowed = LEGACY_ANIMATION_TYPE_TO_MOTION[normType];
  if (legacyAllowed && !legacyAllowed.includes(styleId)) {
    return {
      compatible: false,
      reason: `"${styleId}" is not compatible with Animation Type "${normType}".`,
    };
  }
  return { compatible: true, reason: null };
}

export function getArtStyleCompatibility(
  animationType: string | null | undefined,
  animationStyle: string | null | undefined,
  artStyleId: string | null | undefined
): CompatibilityResult {
  const artId = (artStyleId ?? '').trim();
  if (!artId || artId === 'Auto' || artId === 'Custom Art Style') {
    return { compatible: true, reason: null };
  }

  const normType = normalizeTypeForCompatibility(animationType);
  const normAnimStyle = (animationStyle ?? '').trim() || 'Auto';

  if (KNOWN_SHARED_ART_STYLES.has(artId)) {
    if (normType !== 'Auto' && normType !== 'Custom Description') {
      const allowedByType = ANIMATION_TYPE_TO_ART_STYLES[normType];
      if (allowedByType && !allowedByType.includes(artId)) {
        return {
          compatible: false,
          reason: `"${artId}" is not compatible with Animation Type "${normType}".`,
        };
      }
    }

    if (normAnimStyle !== 'Auto' && normAnimStyle !== 'Custom Animation Style') {
      const allowedByAnimStyle = ANIMATION_STYLE_TO_ART_STYLES[normAnimStyle];
      if (allowedByAnimStyle && !allowedByAnimStyle.includes(artId)) {
        return {
          compatible: false,
          reason: `"${artId}" is not compatible with Animation Style "${normAnimStyle}".`,
        };
      }
    }

    return { compatible: true, reason: null };
  }

  // Legacy art style IDs remain broadly compatible unless explicitly photoreal mismatched
  if (
    artId === 'Photorealistic' &&
    normType !== 'Auto' &&
    normType !== 'Custom Description' &&
    normType !== 'Realistic CGI' &&
    normType !== '3D Animation' &&
    normType !== 'Hybrid Animation' &&
    normType !== 'Hybrid 2D/3D' &&
    normType !== 'Realistic Anime'
  ) {
    return {
      compatible: false,
      reason: `"${artId}" requires 3D Animation, Hybrid Animation, or Realistic CGI.`,
    };
  }

  return { compatible: true, reason: null };
}

export function getCompatibleAnimationStyleIds(
  animationType: string | null | undefined,
  candidateIds: readonly string[]
): string[] {
  return candidateIds.filter(
    (id) => getAnimationStyleCompatibility(animationType, id).compatible
  );
}

export function getCompatibleArtStyleIds(
  animationType: string | null | undefined,
  animationStyle: string | null | undefined,
  candidateIds: readonly string[]
): string[] {
  return candidateIds.filter(
    (id) => getArtStyleCompatibility(animationType, animationStyle, id).compatible
  );
}

export function revalidateVisualStyleCompatibility(
  config: VisualStyleConfig
): VisualStyleCompatibilityPatchResult {
  let nextAnimationStyle = config.animationStyle;
  let nextArtStyle = config.artStyle;
  const resetFields: Array<'animationStyle' | 'artStyle'> = [];
  const resetReasons: Partial<Record<'animationStyle' | 'artStyle', string>> = {};

  const animStyleCheck = getAnimationStyleCompatibility(
    config.animationType,
    nextAnimationStyle
  );
  if (!animStyleCheck.compatible) {
    resetFields.push('animationStyle');
    if (animStyleCheck.reason) {
      resetReasons.animationStyle = animStyleCheck.reason;
    }
    nextAnimationStyle = 'Auto';
  }

  const artStyleCheck = getArtStyleCompatibility(
    config.animationType,
    nextAnimationStyle,
    nextArtStyle
  );
  if (!artStyleCheck.compatible) {
    resetFields.push('artStyle');
    if (artStyleCheck.reason) {
      resetReasons.artStyle = artStyleCheck.reason;
    }
    nextArtStyle = 'Auto';
  }

  if (resetFields.length === 0) {
    return { config, resetFields, resetReasons };
  }

  return {
    config: {
      ...config,
      animationStyle: nextAnimationStyle,
      artStyle: nextArtStyle,
    },
    resetFields,
    resetReasons,
  };
}
