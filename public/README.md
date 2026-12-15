# Static assets

Files here are served from the site root (e.g. `public/x.png` → `/x.png`).

## The Arch

The app renders the navy and brass Arch inline through `src/components/Logo.tsx`.
Use `reversed` on dark backgrounds and `decorative` when the Seneschal name
is already visible. The browser icon in `src/app/icon.svg` uses simplified
geometry on a 16 px grid and adapts to the browser colour scheme.

`logo2.png` and `seneschal-logo.png` are legacy shield assets retained for
existing URLs. Changing those files does not affect the app logo.
