# Third-party assets

## Quaternius "Universal Animation Library" (3D character base)

- Files in this repo: `models/hero.glb` (stored in `assets/` as gzipped base64 and
  unpacked by `build.js`).
- Author: Quaternius (quaternius.com)
- Licence: **CC0 1.0 Universal (public domain)**. Attribution is not required; it is given
  here anyway, and the game credits Quaternius on the menu.
- Source: Quaternius "Universal Animation Library", as distributed at
  https://quaternius.itch.io/universal-animation-library
- Changes made: five clips of the 120-animation library were kept (`Idle_Loop`,
  `Walk_Loop`, `Punch_Jab`, `Death01`, `Hit_Chest`), the rest were removed, the mesh was
  simplified, unused data pruned and the file re-encoded as gzipped base64. The rig and the
  kept animations are unmodified.

## Kenney "Mini Characters" (retired)

The previous character rig. It is no longer loaded by the game; the files stay in `assets/`
only so old builds still resolve.

## Kenney "Mini Characters" (3D characters)

- Files in this repo: `models/assassin.glb`, `models/guard.glb`, `models/guard2.glb`,
  `models/captain.glb`, `models/colormap.png` (stored in `assets/` as gzipped base64 and
  unpacked by `build.js`).
- Author: Kenney (kenney.nl)
- Licence: **CC0 1.0 Universal (public domain)**. Attribution is not required; it is given
  here anyway, and the game credits Kenney on the menu.
- Source: Kenney "Mini Characters" pack, via the mirrored asset tree at
  https://github.com/shorepine/kenney (folder `3d/mini-characters`).
- Changes made: the animation list was trimmed to `idle`, `walk`, `sprint`, `crouch`, `die`,
  `attack-melee-right` and `attack-kick-right`, the texture reference was made relative, and
  the files are gzipped for storage. The meshes, rigs and animations are unmodified.

## three.js

- Version 0.137.0, MIT licence, https://threejs.org
- Inlined into `index.html` at build time from npm, together with `GLTFLoader` and
  `SkeletonUtils` from the same package.

## Everything else

The level layouts, game code, UI, tiles, props and effects are original to this project.
No other third-party art or audio is used.
