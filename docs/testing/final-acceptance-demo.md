# Repeatable final acceptance demonstration

## Safety and repeatability

This demonstration starts two separate local HTTP fixture servers in the browser test process. Their exact loopback origins are allowed by a test-only injected resolver/policy in the test capture engine. Production URL validation and Docker egress controls are unchanged. No customer or public website is contacted and no real notification is delivered.

## Run

From the repository root, with the workspace dependencies installed:

```sh
npm run demo:acceptance
```

For route protection and other existing browser cases, run `npm run test:e2e`. The demo uses real Chromium captures and Pixelmatch through `PlaywrightCaptureEngine`. Each of the two independent demo sites is captured at desktop 1366×768, tablet 768×1024 and mobile 390×844. The fixture set includes normal layout, removed button, changed text color, shifted section, different page height, dynamic banner, ignored timestamp, missing keyword, HTTP 503 downtime and recovery.

## What this demonstrates

- Both site fixtures load and produce six viewport-specific capture responses.
- Labeled visual changes and dimension mismatches are classified; configured dynamic regions remain unchanged.
- Uptime and keyword checks use controlled local responses; the fixture can transition from 503 to recovery.
- Existing API integration tests separately verify baseline approval, replacement, rejection, ownership denial, history and rollback. Worker tests separately verify the third failure and next-success recovery transition. Domain/TLS fixtures and notification controlled receivers are also covered in their respective suites.

## What this does not demonstrate

The current suite is not a single interactive workflow from registration through the production API, scheduled worker, S3 screenshot retrieval, UI baseline review, incident and notification delivery. It does not prove production host network configuration, real external provider delivery, live registry access, deployment, or recovery on a VPS. Do not present those as demonstrated.
