# @dilemma/app

## 2026.2.0

Skeletons and views, Wrapping and collisions

### New

- **View cube and a rigged skeleton you can edit joint by joint** <!-- headline: Skeletons and views -->

  Click a side of the view cube to look from the front, side or top, and switch between perspective and orthographic from the viewport bar. Add Humanoid Skeleton gives you a rigged skeleton, and the joint tools in the top toolbar add, insert, remove, mirror and orient its joints. ([#93](https://github.com/handlemotion/dilemma/pull/93))

- **Fingers wrap around objects and feet stay on the ground** <!-- headline: Wrapping and collisions -->

  Pick the fingers and use Wrap Around Object to close them around a ball or a box, or pick the feet and use Collide with Ground. Set the weight to 0 to let them pass through. Arms and fingers fit on HumanIK characters, too. ([#91](https://github.com/handlemotion/dilemma/pull/91))

### Improved and fixed

- **Motion paths and key edits refresh faster** <!-- headline: performance improvements -->

  Motion paths, the curve timeline and posing no longer rebuild the rig and clip on every refresh, so heavy scenes stay smoother while you edit. ([#97](https://github.com/handlemotion/dilemma/pull/97))

- **Every tool icon now comes from the same icon set**

  The camera, joint, collision, onion skin and projection buttons use matching icons from the set the rest of the toolbar uses. ([#95](https://github.com/handlemotion/dilemma/pull/95))

- **Motion paths follow collisions, and collisions solve faster**

  Motion paths now bend around the ground and objects the same way the viewport does. Posing with collisions on takes about a third of the time it did. ([#108](https://github.com/handlemotion/dilemma/pull/108))

- **Posing and motion paths solve about twice as fast** <!-- headline: Faster posing -->

  When a hand or foot target is out of reach, the body now settles in fewer steps. Poses can differ from before by less than a thousandth of a millimeter. ([#106](https://github.com/handlemotion/dilemma/pull/106))

- **Motion paths update faster after you edit**

  Paths start refreshing the moment you change a key, only the frames you changed are solved again, and picking other joints shows their paths right away. ([#104](https://github.com/handlemotion/dilemma/pull/104))

- **Playback and edits take less work**

  The toolbars, menus and timeline rows no longer redraw on every playhead step, and an edit redraws only what it changed, so playback and editing feel lighter on big scenes. ([#105](https://github.com/handlemotion/dilemma/pull/105))

- **Camera lock and collision wrap show their state with the icon**

  The camera lock shows an open or closed lock, and a collision shows a wrap or push icon, without a highlight behind them. ([#94](https://github.com/handlemotion/dilemma/pull/94))

- **Edits finish sooner on big rigs**

  Changing a key on a rig with many joints does less work before the viewport redraws, so motion paths show up a little faster. ([#107](https://github.com/handlemotion/dilemma/pull/107))

- **Motion paths and onion skins no longer freeze the viewport**

  Editing with motion paths or onion skins on keeps the app responsive, because the paths and ghosts are now worked out in the background and appear a moment later. The faster solver is also on for everything else. ([#103](https://github.com/handlemotion/dilemma/pull/103))

## 2026.1.1

Updates inside the app

### Improved and fixed

- **Dilemma updates itself** <!-- headline: Updates inside the app -->

  Choose Dilemma > Check for Updates… to get the newest release. It downloads in the background and installs when you quit, or choose Restart to Update… to install it now and reopen your project. ([#84](https://github.com/handlemotion/dilemma/pull/84))

## 2026.1.0

Full-body IK, animation layers, shots and FBX import

### New

- Full-body IK, contacts on the timeline, and animation curves you can edit.
- Curve controls, smooth switching between FK and IK, and a history bar. ([#13](https://github.com/handlemotion/dilemma/pull/13))
- Preview any step of your undo history in the viewport. ([#15](https://github.com/handlemotion/dilemma/pull/15))
- Animation layers, and cubes and spheres you can animate. ([#16](https://github.com/handlemotion/dilemma/pull/16))
- Add shots, edit them into a scene, and move between scene and shot with the bar above the timeline. ([#35](https://github.com/handlemotion/dilemma/pull/35))
- Drag keys to move them, and click a property row to select its keys. ([#38](https://github.com/handlemotion/dilemma/pull/38))
- Drag the edge of a layer's bar to stretch or squash its keys. ([#40](https://github.com/handlemotion/dilemma/pull/40))
- Tween adds an in-between key for the control or property you pick. ([#44](https://github.com/handlemotion/dilemma/pull/44))
- Edit motion paths right in the viewport, with a view that shows only the paths. ([#49](https://github.com/handlemotion/dilemma/pull/49))
- Rig chains for fingers, toes, tails and any FK chain you pick. ([#50](https://github.com/handlemotion/dilemma/pull/50))
- Create cameras, place them and look through them from the viewport bar. ([#53](https://github.com/handlemotion/dilemma/pull/53))
- Dilemma autosaves, recovers your work after a crash, and asks to save before closing. ([#59](https://github.com/handlemotion/dilemma/pull/59))
- Onion skinning shows the poses before and after the current frame. ([#60](https://github.com/handlemotion/dilemma/pull/60))
- Copy, paste and mirror poses, match one object to another, and hold a pose. ([#61](https://github.com/handlemotion/dilemma/pull/61))
- Hips, chest, head, hand and foot controls now key as curves you can edit in the graph editor. ([#63](https://github.com/handlemotion/dilemma/pull/63))
- Euler Filter fixes rotation curves that flip or jump a full turn. ([#64](https://github.com/handlemotion/dilemma/pull/64))
- A dial next to Tween adds an overshoot past a key or a wind-up before it. ([#65](https://github.com/handlemotion/dilemma/pull/65))
- Import FBX characters. ([#66](https://github.com/handlemotion/dilemma/pull/66))
- Layers can add on top of the layers below, and each layer has a weight from 0 to 1. ([#67](https://github.com/handlemotion/dilemma/pull/67))
- Contacts have their own blend in and out times, and the head can look at a target. ([#68](https://github.com/handlemotion/dilemma/pull/68))
- Props can ride on a character's hand or any joint, and pass from one hand to the other. ([#69](https://github.com/handlemotion/dilemma/pull/69))
- Rigs can have any number of arms and legs. ([#71](https://github.com/handlemotion/dilemma/pull/71))
- A chain you pick can work as an IK arm or leg that ends in a hand or a foot. ([#77](https://github.com/handlemotion/dilemma/pull/77))

### Improved and fixed

- Rigs fit as parts, such as a spine, a neck and limbs, and keep their controls when you refit them. ([#12](https://github.com/handlemotion/dilemma/pull/12))
- Drags no longer snap back, selected objects get an outline, and W and E work on controls. ([#14](https://github.com/handlemotion/dilemma/pull/14))
- Space keeps playing and pausing after you click a button. ([#17](https://github.com/handlemotion/dilemma/pull/17))
- Cleaner timeline controls, toolbar colors and undo previews. ([#18](https://github.com/handlemotion/dilemma/pull/18))
- Clearer workspace icons and timeline rows. ([#21](https://github.com/handlemotion/dilemma/pull/21))
- Object edits, camera framing and the timeline stay steady when you change the selection. ([#22](https://github.com/handlemotion/dilemma/pull/22))
- Drag a box to select in the timeline, and undo deleting an object. ([#23](https://github.com/handlemotion/dilemma/pull/23))
- Each object shows its animation as layers on the timeline. ([#24](https://github.com/handlemotion/dilemma/pull/24))
- Layer shortcuts work the same everywhere, pose edits undo correctly, and the timeline is bigger. ([#25](https://github.com/handlemotion/dilemma/pull/25))
- Zoom the keys timeline. ([#26](https://github.com/handlemotion/dilemma/pull/26))
- The graph editor keeps the layer list and shows the properties you select. ([#27](https://github.com/handlemotion/dilemma/pull/27))
- A layer's handles line up with its first and last keys. ([#28](https://github.com/handlemotion/dilemma/pull/28))
- Select several timeline layers at once. ([#30](https://github.com/handlemotion/dilemma/pull/30))
- Timeline rows show live property values, and the timeline footer fits on one row. ([#31](https://github.com/handlemotion/dilemma/pull/31))
- A smaller toolbar with its tools grouped, and faster tooltips. ([#32](https://github.com/handlemotion/dilemma/pull/32))
- Frame with a margin, step from key to key, and resize the layer list. ([#33](https://github.com/handlemotion/dilemma/pull/33))
- One Reset Transforms button replaces the separate reset buttons. ([#34](https://github.com/handlemotion/dilemma/pull/34))
- Toolbar tooltips show a short looping demo of each tool. ([#36](https://github.com/handlemotion/dilemma/pull/36))
- Set Key keys only the properties you animate, and each property row has a key button. ([#37](https://github.com/handlemotion/dilemma/pull/37))
- The timeline always lists Position, Rotation and Scale. Press U to show only animated ones. ([#39](https://github.com/handlemotion/dilemma/pull/39))
- Move and scale a group of selected keys with one bracket. ([#41](https://github.com/handlemotion/dilemma/pull/41))
- Timeline rows line up, the whole object row highlights on hover, and inspector headers stay in view. ([#43](https://github.com/handlemotion/dilemma/pull/43))
- Selection stays the same across the outliner, timeline and viewport. ([#45](https://github.com/handlemotion/dilemma/pull/45))
- The viewport redraws only when something changes, curves play faster, and motion trails are thinner. ([#46](https://github.com/handlemotion/dilemma/pull/46))
- The property you select stays selected in the timeline, inspector and viewport. ([#47](https://github.com/handlemotion/dilemma/pull/47))
- The timeline lists every object you select. ([#48](https://github.com/handlemotion/dilemma/pull/48))
- Drag across any number field to change its value. ([#51](https://github.com/handlemotion/dilemma/pull/51))
- Tools stay clickable, and a message says why when one can't run yet. ([#52](https://github.com/handlemotion/dilemma/pull/52))
- Older viewport messages fade behind the newest one. ([#54](https://github.com/handlemotion/dilemma/pull/54))
- New toolbar icons, and Import Character moves to the File menu. ([#55](https://github.com/handlemotion/dilemma/pull/55))
- A more solid, tactile look across the app. ([#56](https://github.com/handlemotion/dilemma/pull/56))
- Menu buttons show a focus outline when you use the keyboard. ([#57](https://github.com/handlemotion/dilemma/pull/57))
- Playback shows every frame and the frame rate it is playing at. ([#58](https://github.com/handlemotion/dilemma/pull/58))
- Reaching with the whole body solves faster. ([#62](https://github.com/handlemotion/dilemma/pull/62))
- Keys hold exactly the pose you see in the viewport, on every layer. ([#72](https://github.com/handlemotion/dilemma/pull/72))
- Posing and playback stay fast with every feature on. ([#73](https://github.com/handlemotion/dilemma/pull/73))
- Exported GLB files keep the clip's frame rate, such as 23.976 or 29.97 fps. ([#74](https://github.com/handlemotion/dilemma/pull/74))
- Overshoot and anticipation keys ease in and out instead of meeting in a sharp point. ([#75](https://github.com/handlemotion/dilemma/pull/75))
- Setting a key on a hand no longer moves the body, and the same keys always give the same pose. ([#79](https://github.com/handlemotion/dilemma/pull/79))
- Downloads are signed and notarized by Apple, so macOS opens them without a warning. ([#80](https://github.com/handlemotion/dilemma/pull/80))
