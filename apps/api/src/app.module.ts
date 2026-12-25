import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { resolve } from "node:path";
import { AdminModule } from "./admin/admin.module";
import { AuthModule } from "./auth/auth.module";
import { validateEnvironment } from "./config/environment";
import { HealthModule } from "./health/health.module";
import { WorkspacesModule } from "./workspaces/workspaces.module";
import { WebsitesModule } from "./websites/websites.module";
import { StorageModule } from "./storage/storage.module";
import { InternalWorkerModule } from "./internal/internal-worker.module";
import { VisualCapturesModule } from "./visual-captures/visual-captures.module";
import { BaselinesModule } from "./baselines/baselines.module";
import { VisualComparisonsModule } from "./visual-comparisons/visual-comparisons.module";
import { UptimeModule } from "./uptime/uptime.module";
import { DomainExpirationModule } from "./domain-expiration/domain-expiration.module";
import { CertificatesModule } from "./certificates/certificates.module";
import { MonitoringJobsModule } from "./monitoring-jobs/monitoring-jobs.module";
import { IncidentsModule } from "./incidents/incidents.module";
import { NotificationsModule } from "./notifications/notifications.module";
import { AnalyticsModule } from "./analytics/analytics.module";
import { SettingsModule } from "./settings/settings.module";
import { SecurityModule } from "./security/security.module";

@Module({
  imports: [
    ConfigModule.forRoot({ envFilePath: resolve(process.cwd(), "../../.env"), isGlobal: true, validate: validateEnvironment }),
    AuthModule,
    WorkspacesModule,
    WebsitesModule,
    StorageModule,
    VisualCapturesModule,
    BaselinesModule,
    VisualComparisonsModule,
    UptimeModule,
    DomainExpirationModule,
    CertificatesModule,
    MonitoringJobsModule,
    IncidentsModule,
    NotificationsModule,
    AnalyticsModule,
    SettingsModule,
    SecurityModule,
    InternalWorkerModule,
    AdminModule,
    HealthModule,
  ],
})
export class AppModule {}
