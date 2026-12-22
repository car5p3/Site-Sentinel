-- Apply the same screenshot-pixel budget to CSS dimensions and device scale.
ALTER TABLE "viewports"
  DROP CONSTRAINT "viewports_safe_dimensions_check",
  ADD CONSTRAINT "viewports_safe_dimensions_check"
    CHECK (
      "width" BETWEEN 320 AND 2560
      AND "height" BETWEEN 480 AND 4000
      AND "width" * "height" * "device_scale_factor" * "device_scale_factor" <= 6000000
      AND "device_scale_factor" BETWEEN 1 AND 3
    );
