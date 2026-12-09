# Shadowstep

A top-down stealth game. One self-contained `index.html`, built from the files in `src/`.

## How the build works

`index.html` is generated, never edited by hand.

- `src/index.tpl.html` is the page shell, styles and UI. It has two placeholders: `/*__THREE__*/` for three.js and `/*__JS__*/` for the game code.
- `src/game.js` is the game itself.
- `build.js` splices both into `index.html`.
- `.github/workflows/build.yml` runs that build on every push to `src/` or `build.js`, installs `three@0.149.0` from npm, and commits the result back to `main`. GitHub Pages then serves it.

The reason for a workflow instead of committing the built file: three.js alone is about 600KB, which is too large to write through the GitHub web editor.

## Run it locally

    npm install --no-save three@0.149.0
    node build.js
    # open index.html

## Notes

- No external requests at runtime except the Poki SDK script.
- The game keeps its save data in `localStorage`.
