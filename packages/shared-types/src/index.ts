export type ServiceStatus = "ok" | "degraded" | "unavailable";

/** Non-secret application configuration shape; credentials are intentionally excluded. */
export interface ServiceHealth { status: ServiceStatus; service: string; }

export type MonitoringCategory = "visual" | "uptime" | "domain" | "certificate";

export const VISUAL_CAPTURE_QUEUE = "visual-capture";
export const VISUAL_COMPARISON_EVENT_QUEUE = "visual-comparison-events";

export type VisualComparisonResult = "NO_BASELINE" | "UNCHANGED" | "WITHIN_TOLERANCE" | "CHANGED" | "SIZE_MISMATCH" | "COMPARISON_FAILED";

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

export type VisualCaptureJobStatus = "QUEUED" | "ACTIVE" | "COMPLETED" | "FAILED" | "CANCELLED";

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
  keywordEnabled: boolean;
  keywordIntervalMinutes: number;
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
