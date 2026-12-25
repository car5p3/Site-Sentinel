# User manual

## Sign in and account

Register from `/register`, sign in at `/login`, or use the password recovery pages. Registration creates a regular user and personal workspace; users cannot assign themselves administrator roles. In `/settings`, change your profile, request email verification, change a password after reauthentication, revoke sessions, adjust monitoring defaults, notification preferences, theme and sidebar state, and review storage limits. Account deletion requires reauthentication and a confirmation phrase.

## Add and configure a website

1. Open **Websites → Add website** and enter a public HTTP or HTTPS origin you own or are authorized to monitor. Confirm that authorization in the form.
2. Add only pages within that registered origin and root path. SiteSentinel does not crawl links.
3. Choose viewports and configure visual capture, uptime and keyword intervals. For visual checks, set the screenshot options, comparison threshold and any dynamic ignore selectors. Configuration is saved per page.
4. Use **Run Visual Check** or **Run Uptime Check** for an explicit manual run. Scheduled intervals are reconciled in the background; a manual check does not replace the saved schedule.
5. Review job state and results in website details and `/history`.

## Visual baselines and comparisons

The first compatible capture becomes a pending candidate. Open `/baselines`, inspect its screenshot and capture configuration, and add an approval or rejection note. Approval creates a version; replacement archives the previous active baseline. `/visual-changes` lists comparisons. Open a result to inspect before/after, slider, difference and overlay modes, boxes, percentage, changed pixels and dimensions. Accepting a candidate creates a version. Restoring history creates a new active version from the selected compatible screenshot; it does not rewrite history.

## Uptime, domain and TLS

`/uptime` shows current status, response history, failures and uptime definitions. Three consecutive failed logical checks open an outage; a retry of the same logical job does not count as another scheduled failure. Recovery is recorded on the next success. `/domain-ssl` shows registration and certificate information separately. RDAP is preferred, bounded allowlisted WHOIS is a fallback, and unknown dates are left unknown. If automatic domain information is missing, submit a manually verified expiry date and note. Manual **Refresh** actions enqueue a check and report progress; they do not invent a result.

## Incidents and notifications

Use `/incidents` to filter by state, severity and website. The detail page contains a timeline and related evidence; acknowledge or resolve only after reviewing the current condition. On `/notifications`, workspace writers can configure encrypted SMTP, Slack, Discord or generic webhook channels, websites and event preferences. A test message is sent only after you explicitly choose **Test send**. Review attempts and sanitized outcomes in delivery history. Real channel delivery requires your own provider credentials.

## Help and definitions

See [monitoring workflows](monitoring-workflows.md), [visual comparison](visual-comparison-algorithm.md), [API reference](api-reference.md) and [known limitations](known-limitations.md). Uptime calculation excludes maintenance and missed/unrecorded samples; percentage and visual thresholds are described in the linked workflow documentation.
