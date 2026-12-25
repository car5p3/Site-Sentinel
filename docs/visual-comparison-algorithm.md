# Visual comparison algorithm

## Inputs and compatibility

The worker captures each configured viewport as a PNG using a fresh Playwright context with fixed locale, timezone, scale factor, animation/caret and wait settings. It stores the capture's final URL, dimensions, capture configuration and bounded rectangles for configured dynamic-mask selectors.

Comparison requires the page, viewport and immutable capture-configuration hash to match the active baseline. If width or height differs, the result is `SIZE_MISMATCH`; neither image is resized. Invalid/oversized PNGs or a comparison with no comparable pixels return a classified failure.

## Pixel calculation

The `@sitesentinel/visual-comparison` package decodes both PNGs and compares RGBA pixels with Pixelmatch. A pixel is counted changed when its color distance exceeds the configured pixel sensitivity, after Pixelmatch's anti-alias handling. The denominator excludes pixels inside the union of bounded baseline/current ignore rectangles.

```text
change percentage = 100 × changed pixels ÷ compared pixels
```

If `compared pixels` is zero, the tool does not return a false 0% unchanged result. It records comparison failure. The per-pixel sensitivity and alert percentage are separate settings; default alert threshold is 0.5%.

The result stores total, ignored, compared and changed pixel counts, dimensions, percentage, threshold values, elapsed duration, classification and capped bounding boxes. Changed pixel runs are clustered into affected regions. A transparent difference image and a tinted before/after overlay are written to private object storage. Original screenshots remain separate and unchanged.

## Review and limitations

`UNCHANGED`, `CHANGED`, `NO_BASELINE`, `SIZE_MISMATCH` and `COMPARISON_FAILED` are explicit results. Above-threshold changes can create one incident per condition/target. Baseline approval is a separate user decision.

The labeled evaluation in [Phase 20](testing/phase20-visual-accuracy-report.md) and final local rerun uses seven scenarios. At 0% threshold it measured 4 true positives, 0 false positives, 3 true negatives and 0 false negatives. At 0.5%, 2% and 5%, two small changes fell below threshold (50% recall). The sample is too small to recommend a production threshold; results depend on page content, viewport and masks.
