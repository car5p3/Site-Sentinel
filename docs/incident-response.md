# Security incident response guide

This guide is for incidents involving SiteSentinel itself, its data or deployment. It does not authorize scanning monitored websites.

## Prepare

- Assign an incident lead, infrastructure operator, application owner and communications owner.
- Keep encrypted off-host backups, a break-glass admin path, access to the host firewall and credential rotation procedures.
- Know where API authentication/audit events, worker logs, queue state and host/Docker logs are retained.
- Keep emergency replacement values for session, worker/browser, database, Redis, storage, SMTP and notification encryption credentials accessible only through protected recovery storage.

## Triage

1. Record discovery time, reporter, affected service and available evidence. Preserve logs and queue/audit data before cleanup.
2. Classify impact: account compromise, cross-tenant exposure, screenshot access, notification credential exposure, SSRF/egress bypass, container compromise, data integrity or availability.
3. Distinguish monitoring incidents about customer websites from incidents involving the SiteSentinel application. Do not use customer-site monitoring as a security testing target.
4. Identify the likely time window, affected workspaces/users, credentials, screenshot objects, jobs and notification channels.

## Contain

- For account compromise, suspend the account, revoke its sessions, rotate affected credentials and review administrator changes.
- For suspected SSRF or egress bypass, pause the affected monitoring worker/capture queue and apply host-level egress deny rules while preserving evidence.
- For browser compromise, stop the browser container, isolate its networks, preserve container/image IDs and logs, rotate browser/proxy tokens and rebuild from a reviewed image.
- For notification secret exposure, disable affected channels, rotate provider credentials, and follow the authenticated-encryption key migration procedure. Do not discard the old key before stored ciphertext has been migrated.
- For storage or database exposure, restrict network access, preserve access/audit logs, rotate credentials and determine which objects or records were accessed.
- Do not reset a database or remove persistent volumes as an incident shortcut. Preserve evidence and use a reviewed recovery plan.

## Eradicate and recover

1. Identify the code, configuration, credential or host cause and close the path with a reviewed fix.
2. Validate the fix with controlled unit/integration fixtures and deployment checks against SiteSentinel-owned infrastructure only.
3. Restore service from known-good images/data if integrity requires it; rotate secrets and sessions as appropriate.
4. Verify health, queues, storage access, audit recording and account ownership before resuming monitoring.
5. Reconcile scheduled jobs and review failed/retried work for duplicate incidents or notifications.

## Notify and learn

- Follow legal, contractual and jurisdictional obligations after confirming affected users and data. This guide does not determine notification deadlines.
- Record timeline, scope, evidence, decisions, impact, credential rotation and recovery checks without embedding secrets or private screenshot links.
- Add tests for the cause and update the threat model, production checklist and operator runbooks.
- Schedule a follow-up review for accepted risks and verify backup restoration after the incident.
