---
'@dilemma/app': patch
---

pr: #103

Motion paths and onion skins no longer freeze the viewport

Editing with motion paths or onion skins on keeps the app responsive, because the paths and ghosts are now worked out in the background and appear a moment later. The faster solver is also on for everything else.
