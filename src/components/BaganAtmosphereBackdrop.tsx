import React from 'react';

/**
 * Subtle architectural Bagan twilight atmosphere backdrop:
 * warm terracotta sunset mist and distant ancient temple spire silhouettes
 * rendered cleanly at whisper-low opacity so Burmese prose remains crisp.
 */
export const BaganAtmosphereBackdrop: React.FC = () => {
  return (
    <div
      aria-hidden="true"
      data-testid="bagan-atmosphere-backdrop"
      className="pointer-events-none fixed inset-0 z-0 overflow-hidden select-none"
    >
      {/* Distant Bagan twilight horizon glow */}
      <div
        className="absolute inset-x-0 bottom-0 h-[44vh]"
        style={{
          background:
            'radial-gradient(ellipse 85% 70% at 50% 100%, rgba(176, 78, 36, 0.16) 0%, rgba(124, 52, 22, 0.07) 48%, transparent 78%)',
        }}
      />

      {/* Ancient Bagan Pagoda & Gu Temple Silhouette Horizon */}
      <svg
        viewBox="0 0 1440 280"
        preserveAspectRatio="xMidYMax slice"
        className="absolute inset-x-0 bottom-0 w-full h-[210px] sm:h-[260px] opacity-[0.22]"
      >
        <defs>
          <linearGradient id="baganSpireFar" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#A9582A" stopOpacity="0.34" />
            <stop offset="100%" stopColor="#1B0F09" stopOpacity="0.92" />
          </linearGradient>
          <linearGradient id="baganSpireNear" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#6B3117" stopOpacity="0.6" />
            <stop offset="100%" stopColor="#120B08" stopOpacity="0.98" />
          </linearGradient>
          <linearGradient id="baganSunGlow" x1="0.5" y1="0" x2="0.5" y2="1">
            <stop offset="0%" stopColor="#E6B966" stopOpacity="0.22" />
            <stop offset="100%" stopColor="#8F3F1E" stopOpacity="0" />
          </linearGradient>
        </defs>

        {/* Soft dusk sun halo behind the central Shikhara */}
        <ellipse cx="760" cy="215" rx="340" ry="110" fill="url(#baganSunGlow)" />

        {/* Distant mist ridge & minor stupas */}
        <path
          d="M0 242 L72 238 L86 218 L92 192 L95 168 L98 192 L104 218 L120 237 L218 236 L232 222 L238 202 L241 184 L244 202 L250 222 L268 237 L410 234 L430 212 L438 182 L442 150 L446 182 L454 212 L476 234 L630 235 L650 216 L656 196 L659 175 L662 196 L668 216 L686 236 L878 233 L898 208 L904 176 L908 142 L912 176 L918 208 L940 233 L1112 237 L1128 215 L1134 190 L1137 166 L1140 190 L1146 215 L1164 237 L1312 236 L1328 218 L1334 196 L1337 174 L1340 196 L1346 218 L1365 237 L1440 238 L1440 280 L0 280 Z"
          fill="url(#baganSpireFar)"
        />

        {/* Foreground major Bagan Gu-Temple tiered Shikhara & Bell Stupas */}
        <path
          d="M0 264 L145 262 L162 248 L168 234 L178 228 L182 204 L185 178 L188 204 L192 228 L202 234 L208 248 L226 262 L338 260 L356 246 L362 228 L374 222 L380 196 L385 162 L388 128 L391 162 L396 196 L402 222 L414 228 L420 246 L440 261 L596 262 L616 244 L624 226 L638 218 L644 194 L650 158 L654 114 L658 158 L664 194 L670 218 L684 226 L692 244 L712 262 L732 262 L746 240 L752 214 L768 206 L776 174 L782 132 L786 84 L790 132 L796 174 L804 206 L820 214 L826 240 L844 262 L1018 261 L1036 245 L1044 228 L1056 222 L1062 198 L1066 170 L1069 144 L1072 170 L1076 198 L1082 222 L1094 228 L1102 245 L1120 261 L1248 262 L1264 246 L1270 226 L1280 218 L1284 192 L1287 162 L1290 192 L1294 218 L1304 226 L1310 246 L1328 262 L1440 263 L1440 280 L0 280 Z"
          fill="url(#baganSpireNear)"
        />
      </svg>

      {/* Subtle 35mm film grain over the Bagan dusk */}
      <div className="absolute inset-0 studio-film-grain" />
    </div>
  );
};
