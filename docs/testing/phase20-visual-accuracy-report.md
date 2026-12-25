# Phase 20 Visual Accuracy Evaluation

The evaluation used two separate loopback demo servers, one normal reference capture, and seven labeled scenarios. Pixelmatch used pixel threshold `0.1`; dynamic banner and timestamp regions were masked. A size mismatch is classified as a detection regardless of percentage threshold because the app reports size mismatches separately.

## Labeled cases

| Case | Expected | Observed | Changed pixels | Change percentage |
| --- | --- | --- | ---: | ---: |
| Removed button | Change | `CHANGED` | 299 | 0.06173% |
| Changed text color | Change | `CHANGED` | 709 | 0.14637% |
| Shifted section | Change | `SIZE_MISMATCH` | Not comparable | Not comparable |
| Different page height | Change | `SIZE_MISMATCH` | Not comparable | Not comparable |
| Unchanged normal layout | No change | `UNCHANGED` | 0 | 0% |
| Dynamic banner with configured mask | No change | `UNCHANGED` | 0 | 0% |
| Changing timestamp with configured mask | No change | `UNCHANGED` | 0 | 0% |

The normal capture dimensions were 800 × 665. The shifted-section case returned 800 × 741; the longer full-page case returned 800 × 1385. Neither screenshot was resized to force a pixel comparison.

## Threshold metrics

| Alert threshold | TP | FP | TN | FN | Precision | Recall | False-positive rate |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 0% | 4 | 0 | 3 | 0 | 100% | 100% | 0% |
| 0.5% | 2 | 0 | 3 | 2 | 100% | 50% | 0% |
| 2% | 2 | 0 | 3 | 2 | 100% | 50% | 0% |
| 5% | 2 | 0 | 3 | 2 | 100% | 50% | 0% |

At a 0.5% threshold, both small pixel changes (button removal and text color) fall below threshold. The two dimension mismatches remain detected. The 0% result detects every labeled change in this small sample but is not enough evidence to recommend a production threshold: it has only three negative controls and does not represent varied real websites.

## Timing and memory from the full Playwright run

- Average capture: 481.88 ms across one reference plus seven labeled captures.
- Average comparison: 69.43 ms across seven cases.
- Peak observed Chromium process-tree RSS: 114,757,632 bytes, sampled after each capture.

These are single-run development-host measurements. The threshold sweep reuses the same captured comparisons, so it measures classification effects, not repeated comparison cost at each threshold.
