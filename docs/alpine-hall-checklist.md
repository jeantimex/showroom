# Alpine Hall realism checklist

Items **01–10** have passed visual review. Keep the single skylight pane. Next up is **12. Exterior threshold**.

Keep the V-shaped supports, mountain view and daylight character. The car should remain the focal point. Work through one checkbox at a time. Compare the same views before and after, record the result below and check off the item once reviewed.

## P0 · Roof and structure

- [x] **01. Roof beam edges** · Try a 5–10 mm bevel on the main concrete beams. In Overview and Ceiling, look for thin highlights that move smoothly during orbit. Keep the grid spacing and clear openings unchanged.
- [x] **01a. Beam shadows** · Check diagonal shadows on adjacent beams, softer edges on V-shaped supports and diffuse shading at beam intersections with direct sunlight off.
- [x] **01b. Roof shadows across the hall** · Follow the glazing bar shadows across the paint, floor and V-shaped supports. Check the two fixture rows against the floor and compare with direct sunlight off.
- [x] **02. Beam intersections** · Resolve overlapping ends and distinguish primary beams from secondary framing. Check the corners and undersides for gaps, flicker and unsupported ends.
- [x] **03. Skylight and lighting** · Keep the existing full-size pane and the imported twin-tube fixtures on the two central beams. The segmented glazing trial was reverted after review.
- [x] **04. V-shaped supports** · Bevel the legs and resolve their connections to the roof and plinth. Inspect the bearing plate, anchors and joints up close and check the silhouette from Overview.
- [x] **05. Concrete finish** · Balance formwork seams, casting variation, pores and fine aggregate at their own scales. Compare adjacent supports for repeated marks. Keep distant faces free of grain shimmer.
- [x] **06. Contact shadows** · Ground the column feet and shade recessed joints at the roof. Check both sunlight settings for floating parts, dark outlines and double shadows.

## P1 · Floor and curtain wall

- [x] **07. Slab alignment** · Align the slab tint boundaries with the joints. Check for tint changes halfway across a slab (0.9 m). Inspect several adjoining slabs in Floor before changing the finish.
- [x] **08. Floor finish** · Test satin concrete with subtle roughness variation, fine aggregate and shallow joints. Check for soft car and window reflections, firm tyre contact and stable highlights at low angles.
- [x] **09. Window frames** · Add profile depth, narrow edge bevels, seals and sill details. Check that dark aluminium catches light along its edges without producing broken or shimmering lines.
- [x] **10. Glass reflections** · Compare the existing probe and projected ceiling grid with a local reflection of the nearest supports and lights. Orbit past two adjacent panes and check alignment, mountain visibility and GPU cost.
- [x] **11. Glass surface** · Evaluate subtle edge tint and small variations between panes. Keep straight mountain and roof lines stable. Check the sunny transition and the panorama seam.

## P2 · Exterior and finishing touches

- [ ] **12. Exterior threshold** · Test a narrow terrace, drainage edge and grass transition outside the glazing. Check parallax during orbit and avoid a hard boundary against the distant panorama.
- [ ] **13. Surface wear** · Try sparse dust at seals and plinths, faint cleaning marks on glass and fine floor scratches. Keep only details that improve the close view without making the showroom look dirty.

## Matched views

Baseline recorded on 2026-12-22 at `ce9c1e5`. Use `/?capture=1&car=aventador&hall=alpine`, Arancio Argos, doors closed, sunny daylight, 1100 × 650 CSS pixels and device pixel ratio 1. Wait for `window.__app.settled` after each camera or lighting change. The original JPEGs are local files in the ignored `screenshots/` directory.

| View     | Local baseline              | Camera position (m) | Target (m)    | Vertical FOV |
| -------- | --------------------------- | ------------------- | ------------- | ------------ |
| Overview | `alpine-study-overview.jpg` | Overview preset     | Preset        | Preset       |
| Ceiling  | `alpine-study-ceiling.jpg`  | 4.8, 2.65, 4.7      | −3, 2.35, −3  | 53°          |
| Pier     | `alpine-study-pier.jpg`     | 4.3, 2.2, 2.2       | 8.4, 2.05, 0  | 59°          |
| Window   | `alpine-study-window.jpg`   | 7.2, 1.75, −2.5     | 10.8, 1.6, 1  | 50°          |
| Floor    | `alpine-study-floor.jpg`    | 3.7, 1.95, 3.5      | 1.25, 0, 1.45 | 48°          |

For a custom view, pass the table values to the capture helper. For example, use this for Ceiling.

```js
window.__app.applyShot({
  state: { id: 'inspect' },
  camera: { position: [4.8, 2.65, 4.7], target: [-3, 2.35, -3], fov: 53 },
})
```

## Review log

Compare Overview and the relevant close-up. Repeat with direct sun off and orbit slowly. Check the paint, glass and floor reflections together. Record frame time and draw calls on the same device and viewport for changes that affect rendering cost. Check mobile framing and run `npm run test:halls` against the development server. For lighting or reflection changes, also run `npm run test:calibration` or `npm run test:reflection` as applicable. Check the other halls whenever shared code changes.

| Item                | Evidence                                                                                               | Result                                                                                                                                                                                                                                                                   | Decision                          |
| ------------------- | ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------- |
| Baseline            | Five views above                                                                                       | Existing geometry, materials and lighting inspected                                                                                                                                                                                                                      | Start with 01                     |
| 01                  | Local `screenshots/alpine-beam-compare.png` and `beam-after-mobile.png`                                | 10 mm rounded corners on 26 beams. Thin highlights at the skylights, subtle at Overview distance. Chrome at 1100 × 650, 36 moving frames per run, median frame interval 8.4 → 8.3 ms, 222 draw calls in both runs. Hall tests passed.                                    | Approved                          |
| 01a                 | Local `screenshots/roof-shadow-comparison.png` and `screenshots/softer-columns.png`                    | Full-depth beam and glazing bar occlusion, softer penumbra on concrete. Initial shadow pass measured 222 draw calls before and after. Car and floor keep their previous shadow widths.                                                                                   | Approved                          |
| 03 · Lighting       | Local `screenshots/alpine-lamp.png` and `screenshots/roof-fixture-mobile.png`                          | Ten Poly Haven twin-tube fixtures replace the two central strips. 1.39 MB GLB, 226 vs 222 draw calls, median moving frame interval 8.3 ms. Calibrated the probe against gray, white and chrome.                                                                          | Approved. Retain the single pane. |
| 01b                 | Local `screenshots/roof-{fixture,unified}-overview-sun.png` and `roof-unified-mobile.png`              | Shared glazing bar projection and approximate fixture silhouettes. Soft daylight Overview unchanged. Chrome at 1100 × 650, median frame interval 8.4 ms, 226 draw calls.                                                                                                 | Approved                          |
| 02                  | Local `screenshots/alpine-joints.png` and `screenshots/roof-joint-after-mobile.png`                    | Continuous girders support 1.66 m cross beams on steel angles. Cross beam soffits raised 60 mm. Chrome at 1100 × 650, median frame interval 8.3 ms and 226 draw calls before and after. Hall and calibration tests passed.                                               | Approved                          |
| 04 (heads)          | Local `screenshots/alpine-bearing.png` and `screenshots/roof-seat-overview-sun.png`                    | 24 level column heads with flared steel ribs, plates and bearing pads at both beam heights. Median frame interval 8.3 ms, 226 draw calls.                                                                                                                                | Approved.                         |
| 04 (legs and bases) | Local `screenshots/alpine-plinth.png`, `roof-leg-final-front-soft.png` and `roof-leg-final-mobile.png` | Single V profile with 12 mm bevels, rounded plinth, steel plate, four anchors per base and tighter contact shadows. Chrome at 1100 x 650, median frame interval 8.3 ms, 226 draw calls.                                                                                  | Approved                          |
| 05                  | Local `screenshots/alpine-concrete.png`, `roof-concrete-front-soft.png` and `roof-concrete-mobile.png` | Offset the formwork per casting and reuse the floor scan for fine aggregate, relief and roughness. Detail fades with distance. Chrome at 1100 x 650, median frame interval 8.2 ms, 226 draw calls.                                                                       | Approved                          |
| 06                  | Local `screenshots/alpine-contact.png` and `roof-contact-final-mobile.png`                             | Soft occlusion at both bearing plates and a projected shadow below the steel overhang. Matched plinth views changed by at most one level per channel. Chrome at 1100 x 650, median frame interval 8.4 ms, 226 draw calls.                                                | Approved                          |
| 07                  | Local `screenshots/alpine-slab-alignment.png` and `roof-slabs-after-floor-soft.png`                    | Aligned tint boundaries with 1.8 m joints. Checked eight slab interiors on both sides of the origin with isolated tint and joint channels. Chrome at 1100 x 650, median frame interval 8.4 to 8.3 ms, 226 draw calls.                                                    | Approved                          |
| 08                  | Local `screenshots/alpine-satin.png`, `roof-satin2-low-sun.png` and `roof-satin2-mobile.png`           | Filtered 5 mm joints with sloping edges, fine aggregate, varying roughness and softer detail in the distance. Checked wheel contact and grazing reflections in both light modes. Chrome at 1100 x 650, 8.3 ms median frame interval and 226 draw calls before and after. | Approved                          |
| 09                  | Local `screenshots/alpine-window-frames.png`, `roof-fixed-pier.png` and `roof-frames-mobile.png`       | Stepped aluminium profiles, 2 mm bevels, recessed seals and mitred sills. Fixed the cutaway near interior corners. Chrome at 1100 x 650, median frame interval 8.4 to 8.3 ms, 226 draw calls.                                                                            | Approved                          |
| 10                  | Local `screenshots/alpine-pane-reflections.png`, `roof-g2-along2.png` and `roof-pane2-mobile.png`      | Approximate the nearest supports, perimeter strip and two fixture rows in the side glass. Checked two positions along the wall and both daylight modes. Chrome at 1100 x 650, median frame interval 8.4 to 8.3 ms, 226 draw calls.                                       | Approved                          |
| 11                  | Local `screenshots/alpine-gloss.png`, `alpine-fresnel.png` and `roof-angle-lit.png`                    | Brightened the shaded landscape and daylight reflections on the side panes. Strengthened oblique reflections and concentrated the sun highlight under the roof grid. Chrome at 1100 x 650, median frame interval 8.3 ms, 226 draw calls.                                 | Approved                          |
