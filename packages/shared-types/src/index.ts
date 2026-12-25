export type ServiceStatus = "ok" | "degraded" | "unavailable";

/** Non-secret application configuration shape; credentials are intentionally excluded. */
export interface ServiceHealth { status: ServiceStatus; service: string; }

export type MonitoringCategory = "visual" | "uptime" | "domain" | "certificate";

export const VISUAL_CAPTURE_QUEUE = "visual-capture";
export const VISUAL_COMPARISON_QUEUE = "visual-comparison";
export const UPTIME_CHECK_QUEUE = "uptime-check";
export const DOMAIN_MONITORING_QUEUE = "domain-monitoring";
export const CERTIFICATE_MONITORING_QUEUE = "certificate-monitoring";
export const VISUAL_COMPARISON_EVENT_QUEUE = "visual-comparison-events";
export const NOTIFICATION_DELIVERY_QUEUE = "notification-delivery";
export const STORAGE_CLEANUP_QUEUE = "storage-cleanup";
export const MONITORING_HISTORY_CLEANUP_QUEUE = "monitoring-history-cleanup";

export type MonitoringJobType = "VISUAL" | "UPTIME" | "DOMAIN" | "CERTIFICATE";
export type MonitoringJobState = "PENDING" | "RUNNING" | "COMPLETED" | "FAILED" | "RETRYING" | "SKIPPED" | "MISSED" | "CANCELLED" | "QUEUED" | "ACTIVE";

export type NotificationEventType =
  | "WEBSITE_OFFLINE"
  | "WEBSITE_RECOVERED"
  | "VISUAL_CHANGE"
  | "KEYWORD_MISSING"
  | "DOMAIN_EXPIRING"
  | "DOMAIN_EXPIRED"
  | "SSL_EXPIRING"
  | "SSL_EXPIRED"
  | "SSL_INVALID"
  | "INCIDENT_RECOVERED"
  | "TEST";

export interface NotificationMessageData {
  eventType: NotificationEventType;
  title: string;
  summary: string;
  websiteName: string;
  websiteId: string | null;
  affectedUrl: string | null;
  incidentType: string | null;
  severity: string;
  detectedAt: string;
  dashboardUrl: string;
  values: Record<string, string | number | boolean | null>;
}

export interface NotificationDeliveryQueuePayload {
  deliveryId?: string;
  outboxEventId?: string;
  retryGeneration?: number;
  sweep?: boolean;
}

export interface MonitoringHistoryItem {
  id: string;
  type: MonitoringJobType;
  status: MonitoringJobState;
  scheduledFor: string;
  startedAt: string | null;
  finishedAt: string | null;
  durationMs: number | null;
  attemptCount: number;
  maxAttempts: number;
  errorCode: string | null;
  errorSummary: string | null;
  workerId: string | null;
  retryOfJobId: string | null;
  createdAt: string;
  nextScheduledAt: string | null;
  website: { id: string; name: string };
  page: { id: string; name: string; url: string } | null;
}

export interface MonitoringHistoryResponse {
  jobs: MonitoringHistoryItem[];
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
}

export type VisualComparisonResult = "NO_BASELINE" | "UNCHANGED" | "WITHIN_TOLERANCE" | "CHANGED" | "SIZE_MISMATCH" | "COMPARISON_FAILED";
export type VisualComparisonReviewStatus = "PENDING" | "ACKNOWLEDGED" | "BASELINE_ACCEPTED" | "BASELINE_REJECTED";
export type BaselineStatus = "PENDING" | "ACTIVE" | "REJECTED" | "ARCHIVED";

export interface VisualComparisonBoundingBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface VisualComparisonRecord {
  id: string;
  baselineId: string | null;
  actualScreenshotId: string;
  diffScreenshotId: string | null;
  overlayScreenshotId: string | null;
  diffScreenshotAvailable: boolean;
  overlayScreenshotAvailable: boolean;
  result: VisualComparisonResult;
  reviewStatus?: VisualComparisonReviewStatus;
  totalPixels: string | null;
  comparedPixels: string | null;
  ignoredPixels: string | null;
  changedPixels: string | null;
  changePercentage: number | null;
  pixelThreshold: number;
  alertThresholdPercent: number;
  comparisonDurationMs: number;
  boundingBoxes: VisualComparisonBoundingBox[];
  boundingBoxesTruncated: boolean;
  errorCode: string | null;
  errorSummary: string | null;
  completedAt: string;
}

export interface BaselineRecord {
  id: string;
  websitePageId: string;
  viewportId: string;
  screenshotId: string;
  previousBaselineId: string | null;
  captureConfigHash: string;
  captureConfig: Record<string, unknown>;
  version: number;
  status: BaselineStatus;
  approvedById: string | null;
  approvedAt: string | null;
  approvalNote: string | null;
  rejectionReason: string | null;
  rejectedAt: string | null;
  createdAt: string;
  screenshot: { id: string; width: number; height: number; byteSize: string; capturedAt: string; storageDeletedAt: string | null; purpose: string };
  viewport: { id: string; name: string; key: string; width: number; height: number; deviceScaleFactor: number };
  page: { id: string; name: string; url: string };
  website: { id: string; name: string; workspaceId: string };
  approvedBy: { id: string; displayName: string; email: string } | null;
  previousBaseline: { id: string; version: number; screenshotId: string; status: BaselineStatus } | null;
}

export interface VisualComparisonEventPayload {
  eventId: string;
  comparisonId: string;
  monitoringJobId: string;
  workspaceId: string;
  websiteId: string;
  websitePageId: string;
  baselineId: string;
  result: "CHANGED";
  changedPixels: string;
  changePercentage: number;
  alertThresholdPercent: number;
  occurredAt: string;
}

export interface VisualCaptureQueuePayload {
  monitoringJobId: string;
}

export interface VisualComparisonWorkPayload {
  monitoringJobId: string;
  workspaceId: string;
  websiteId: string;
  websitePageId: string;
  viewportId: string;
  requestedById: string;
  screenshotId: string;
  captureConfigHash: string;
  captureConfig: Record<string, unknown>;
  pixelThreshold: number;
  alertThresholdPercent: number;
  maskedRegions: ReadonlyArray<readonly [number, number, number, number]>;
}

export type VisualCaptureJobStatus = "PENDING" | "RUNNING" | "RETRYING" | "SKIPPED" | "MISSED" | "QUEUED" | "ACTIVE" | "COMPLETED" | "FAILED" | "CANCELLED";

export interface VisualCaptureScreenshot {
  id: string;
  viewportId: string;
  width: number;
  height: number;
  byteSize: string;
  capturedAt: string;
  purpose: "ORDINARY" | "BASELINE" | "DIFFERENCE" | "TEMPORARY";
  storageDeletedAt: string | null;
}

export interface VisualCaptureHistoryItem {
  id: string;
  status: VisualCaptureJobStatus;
  attemptCount: number;
  maxAttempts: number;
  errorCode: string | null;
  errorSummary: string | null;
  durationMs: number | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  captureConfig: Record<string, unknown> | null;
  screenshots: VisualCaptureScreenshot[];
  comparisons: VisualComparisonRecord[];
}

export interface VisualCaptureHistoryResponse {
  jobs: VisualCaptureHistoryItem[];
}

export interface CaptureViewportSnapshot extends ViewportOption {}

export interface BrowserCaptureRequest {
  url: string;
  authorizedRootUrl: string;
  viewport: CaptureViewportSnapshot;
  fullPage: boolean;
  timezoneId: string;
  waitUntil: "load" | "domcontentloaded" | "networkidle" | "commit";
  navigationTimeoutMs: number;
  readinessSelector: string | null;
  dynamicMaskSelectors: string[];
  consentBannerSelectors: string[];
}

export interface BrowserCaptureMetadata {
  width: number;
  height: number;
  durationMs: number;
  capturedAt: string;
  finalUrl: string;
  responseStatus: number | null;
  maskedRegions: Array<readonly [x: number, y: number, width: number, height: number]>;
}

export interface BrowserCaptureErrorResponse {
  code: string;
  message: string;
}

export type UserRole = "USER" | "ADMIN";

export interface AuthenticatedUser {
  id: string;
  email: string;
  displayName: string;
  role: UserRole;
  createdAt: string;
}

export type WebsiteStatus = "ACTIVE" | "PAUSED" | "ARCHIVED";

export interface ViewportOption {
  id: string;
  key: string;
  name: string;
  width: number;
  height: number;
  deviceScaleFactor: number;
  isMobile: boolean;
  hasTouch: boolean;
  isBuiltIn: boolean;
}

export interface MonitorConfiguration {
  id: string;
  visualEnabled: boolean;
  visualIntervalMinutes: number;
  uptimeEnabled: boolean;
  uptimeIntervalMinutes: number;
  uptimeTimeoutMs: number;
  maxRedirects: number;
  maxResponseBytes: number;
  keywordEnabled: boolean;
  keywordIntervalMinutes: number;
  keywordCaseSensitive: boolean;
  keywordMatchMode: "ALL" | "ANY";
  fullPage: boolean;
  waitUntil: string;
  timeoutMs: number;
  pixelThreshold: number;
  diffThreshold: number;
  visualAlertPercent?: number;
  readinessSelector: string | null;
  consentBannerSelectors?: string[];
  expectedStatusCodes: number[];
  requiredKeywords: string[];
  notifyVisualChanges: boolean;
  notifyUptimeIncidents: boolean;
  notifyKeywordFailures: boolean;
  ignoreSelectors?: string[];
  viewports: Array<{ viewport: ViewportOption }>;
  createdAt: string;
  updatedAt: string;
}

export interface WebsitePageRecord {
  id: string;
  websiteId: string;
  name: string;
  url: string;
  normalizedUrl: string;
  enabled: boolean;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
  monitorConfig: MonitorConfiguration | null;
  ignoreRegions: Array<{ id: string; name: string; selector: string | null; enabled: boolean }>;
  _count?: { visualComparisons: number; uptimeChecks: number; screenshots: number };
}

export interface MaintenanceWindowRecord {
  id: string;
  name: string;
  startsAt: string;
  endsAt: string;
  timezone: string;
  enabled: boolean;
}

export type UptimeCheckStatus = "SUCCESS" | "FAILURE" | "ERROR" | "MAINTENANCE";

export interface UptimeCheckRecord {
  id: string;
  monitoringJobId: string | null;
  status: UptimeCheckStatus;
  httpStatusCode: number | null;
  responseTimeMs: number | null;
  keywordMatched: boolean | null;
  keywordErrorCode: string | null;
  errorCode: string | null;
  failureMessage: string | null;
  redirectCount: number;
  redirectChain: string[];
  checkedAt: string;
}

export interface UptimeWindowStats {
  uptimePercent: number | null;
  successfulChecks: number;
  totalChecks: number;
  downtimeMs: number;
}

export interface UptimePageStats {
  website: { id: string; name: string };
  page: { id: string; name: string; url: string };
  currentStatus: "UNKNOWN" | "UP" | "DOWN" | "MAINTENANCE";
  latestCheck: UptimeCheckRecord | null;
  uptime24h: UptimeWindowStats;
  uptime7d: UptimeWindowStats;
  uptime30d: UptimeWindowStats;
  averageResponseTimeMs: number | null;
  minimumResponseTimeMs: number | null;
  maximumResponseTimeMs: number | null;
  p95ResponseTimeMs: number | null;
  lastSuccessfulCheckAt: string | null;
  lastFailedCheckAt: string | null;
  recentChecks: UptimeCheckRecord[];
  outages: Array<{
    id: string;
    status: "OPEN" | "ACKNOWLEDGED" | "RESOLVED";
    detectedAt: string;
    lastSeenAt: string | null;
    resolvedAt: string | null;
    failureCount: number;
    details: string | null;
  }>;
  configuration: {
    uptimeEnabled: boolean;
    uptimeIntervalMinutes: number;
    uptimeTimeoutMs: number;
    maxRedirects: number;
    maxResponseBytes: number;
    expectedStatusCodes: number[];
    keywordEnabled: boolean;
    keywordIntervalMinutes: number;
    requiredKeywords: string[];
    keywordCaseSensitive: boolean;
    keywordMatchMode: "ALL" | "ANY";
  };
}

export interface UptimeCheckQueuePayload {
  monitoringJobId: string;
}

export type DomainLookupSource = "RDAP" | "WHOIS" | "MANUAL" | "UNKNOWN";
export type DomainExpirationStatus = "ACTIVE" | "EXPIRING" | "EXPIRED" | "UNKNOWN";

export interface DomainCheckRecord {
  id: string;
  domain: string;
  source: DomainLookupSource;
  status: UptimeCheckStatus;
  registrar: string | null;
  registeredAt: string | null;
  expiresAt: string | null;
  domainStatuses: string[];
  errorCode: string | null;
  checkedAt: string;
  verifiedBy: { id: string; displayName: string } | null;
  verificationNote: string | null;
}

export interface DomainExpirationRecord {
  website: { id: string; name: string; rootUrl: string; status: WebsiteStatus };
  domain: string;
  registrar: string | null;
  registeredAt: string | null;
  expiresAt: string | null;
  daysRemaining: number | null;
  source: DomainLookupSource;
  status: DomainExpirationStatus;
  lastCheckedAt: string | null;
  lastLookupStatus: UptimeCheckStatus | null;
  lastErrorCode: string | null;
  domainStatuses: string[];
  manualVerification: { verifiedAt: string; verifiedBy: { id: string; displayName: string } | null } | null;
  reminderDays: number[];
  history: DomainCheckRecord[];
}

export interface DomainCheckQueuePayload { monitoringJobId: string; }

export type CertificateStatus = "VALID" | "EXPIRING_SOON" | "EXPIRED" | "NOT_YET_VALID" | "HOSTNAME_MISMATCH" | "UNTRUSTED" | "CONNECTION_FAILED" | "UNKNOWN";

export interface CertificateCheckRecord {
  id: string;
  hostname: string;
  status: CertificateStatus;
  issuer: string | null;
  subject: string | null;
  serialNumber: string | null;
  notBefore: string | null;
  notAfter: string | null;
  daysRemaining: number | null;
  fingerprint: string | null;
  subjectAltNames: string[];
  tlsProtocol: string | null;
  verified: boolean;
  verificationError: string | null;
  checkedAt: string;
}

export interface CertificateExpirationRecord {
  website: { id: string; name: string; rootUrl: string; status: WebsiteStatus };
  hostname: string;
  enabled: boolean;
  status: CertificateStatus;
  issuer: string | null;
  subject: string | null;
  serialNumber: string | null;
  notBefore: string | null;
  notAfter: string | null;
  daysRemaining: number | null;
  fingerprint: string | null;
  subjectAltNames: string[];
  tlsProtocol: string | null;
  verified: boolean;
  verificationError: string | null;
  lastCheckedAt: string | null;
  reminderDays: number[];
  history: CertificateCheckRecord[];
}

export interface CertificateCheckQueuePayload { monitoringJobId: string; }

export interface WebsiteRecord {
  id: string;
  workspaceId: string;
  name: string;
  rootUrl: string;
  normalizedHost: string;
  description: string | null;
  authorizationRecord: string | null;
  authorizationAcknowledgedAt: string | null;
  status: WebsiteStatus;
  monitoringEnabled: boolean;
  monitoringTimezone: string;
  domainMonitoringEnabled: boolean;
  domainIntervalMinutes: number;
  certificateMonitoringEnabled: boolean;
  certificateIntervalMinutes: number;
  notifyDomainExpiry: boolean;
  notifyCertificateExpiry: boolean;
  domainReminderDays: number[];
  manualDomainExpiresAt?: string | null;
  manualDomainExpiryVerifiedAt?: string | null;
  createdAt: string;
  updatedAt: string;
  pages?: WebsitePageRecord[];
  maintenanceWindows?: MaintenanceWindowRecord[];
  _count?: { pages?: number; uptimeChecks?: number; domainChecks?: number; certificateChecks?: number };
}

export interface WebsiteListResponse {
  websites: WebsiteRecord[];
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
}

export type IncidentType = "WEBSITE_DOWN" | "KEYWORD_MISSING" | "VISUAL_CHANGE" | "SCREENSHOT_SIZE_MISMATCH" | "DOMAIN_EXPIRING" | "DOMAIN_EXPIRED" | "SSL_EXPIRING" | "SSL_EXPIRED" | "SSL_INVALID";
export type IncidentSeverity = "INFO" | "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
export type IncidentStatus = "OPEN" | "ACKNOWLEDGED" | "RESOLVED";

export interface IncidentRecord {
  id: string;
  type: IncidentType;
  severity: IncidentSeverity;
  status: IncidentStatus;
  title: string;
  details: string | null;
  occurrenceCount: number;
  failureCount: number;
  detectedAt: string;
  lastDetectedAt: string;
  lastSeenAt: string | null;
  acknowledgedAt: string | null;
  resolvedAt: string | null;
  durationMs: number;
  website: { id: string; name: string; rootUrl: string };
  page: { id: string; name: string; url: string } | null;
}

export interface IncidentListResponse {
  incidents: IncidentRecord[];
  websites: Array<{ id: string; name: string }>;
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
}
