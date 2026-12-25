import { Module } from "@nestjs/common";
import { ConfigModule, ConfigService } from "@nestjs/config";
import { PrismaModule } from "@sitesentinel/database";
import { resolve } from "node:path";
import { WorkerRuntime } from "./worker.runtime";
import { VisualCaptureProcessor } from "./visual-capture.processor";
import { VisualComparisonProcessor } from "./visual-comparison.processor";
import { VisualComparisonQueueClient } from "./visual-comparison-queue.client";
import { VisualComparisonEventsPublisher } from "./visual-comparison-events.publisher";
import { UptimeCheckProcessor } from "./uptime-check.processor";
import { UptimeHttpChecker } from "@sitesentinel/monitoring";
import { DomainRegistryLookup } from "@sitesentinel/monitoring";
import { DomainCheckProcessor } from "./domain-check.processor";
import { CertificateCheckProcessor } from "./certificate-check.processor";
import { CertificateInspector } from "./certificate-inspector";
import { MonitoringScheduler } from "./monitoring-scheduler";
import { ScheduledMonitoringDispatcher } from "./scheduled-monitoring-dispatcher";
import { WebsiteConcurrencyGate } from "./website-concurrency-gate";
import { BackgroundJobProcessor } from "./background-job-processor";
import { NotificationProviderRegistry } from "./notifications/notification-provider";
import { NotificationDeliveryProcessor } from "./notifications/notification-delivery.processor";

@Module({
  imports: [
    ConfigModule.forRoot({ envFilePath: resolve(process.cwd(), "../../.env"), isGlobal: true }),
    PrismaModule,
  ],
  providers: [WorkerRuntime, MonitoringScheduler, ScheduledMonitoringDispatcher, WebsiteConcurrencyGate, BackgroundJobProcessor, VisualCaptureProcessor, VisualComparisonProcessor, VisualComparisonQueueClient, VisualComparisonEventsPublisher, UptimeHttpChecker, UptimeCheckProcessor, DomainCheckProcessor, CertificateCheckProcessor, NotificationDeliveryProcessor, { provide: NotificationProviderRegistry, useFactory: (config: ConfigService) => new NotificationProviderRegistry(undefined, config.get<string>("NODE_ENV") !== "production"), inject: [ConfigService] }, { provide: DomainRegistryLookup, useFactory: () => new DomainRegistryLookup() }, { provide: CertificateInspector, useFactory: () => new CertificateInspector() }],
})
export class WorkerModule {}
